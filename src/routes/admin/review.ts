import {
	type OverrideResponse,
	overrideResponseSchema,
	overrideSchema,
	type ReviewQueueItem,
	type ReviewQueueResponse,
	reviewQueueQuerySchema,
	reviewQueueResponseSchema,
} from "@shared/admin";
import { AppError } from "@shared/errors";
import type { MyActivityReason, MyActivityStatus } from "@shared/me";
import { parseRules, type Rules } from "@shared/rules";
import { Hono, type MiddlewareHandler } from "hono";
import { requireAdmin } from "../../auth/session";
import type { AppEnvConfig } from "../../middleware/common";
import { validateWithReason } from "../../middleware/reason";
import { validateRequest } from "../../middleware/validate";
import { formatMultiplierLabelVi, resolveReason } from "../../rules/reasons";
import { evaluateUser } from "../../scoring/evaluate-user";
import { loadAdminEvent, parsePositiveIntId } from "../../services/admin-event";
import { prepareAuditInsert } from "../../services/audit";
import { notifyLeaderboard } from "../../services/notify-leaderboard";
import type { AdminRouteOptions } from "./index";

interface ParsedReviewCursor {
	readonly startAt: number;
	readonly activityId: number;
}

interface ReviewQueueDbRow {
	activity_id: number;
	user_id: number;
	display_name: string;
	avatar_url: string | null;
	team_name: string | null;
	sport_type: string;
	name: string | null;
	start_at: number;
	distance_m: number;
	moving_time_s: number;
	elapsed_time_s: number;
	device_name: string | null;
	local_date: string;
	distance_km: number;
	multiplier: number;
	auto_status: MyActivityStatus;
	final_status: MyActivityStatus;
	risk_score: number;
	reasons_json: string;
}

interface ExistingActivityResultRow {
	user_id: number;
	auto_status: MyActivityStatus;
	override_status: "valid" | "rejected" | null;
	final_status: MyActivityStatus;
}

interface UpdatedActivityResultRow {
	activity_id: number;
	override_status: "valid" | "rejected" | null;
	final_status: MyActivityStatus;
}

const CURSOR_RE = /^(-?\d+):([1-9]\d*)$/;
const METERS_PER_KM = 1000;

const REVIEW_QUEUE_COLUMNS_SQL = `
	ar.activity_id,
	ar.user_id,
	u.display_name,
	u.avatar_url,
	t.name AS team_name,
	a.sport_type,
	a.name,
	a.start_at,
	a.distance_m,
	a.moving_time_s,
	a.elapsed_time_s,
	a.device_name,
	ar.local_date,
	ar.distance_km,
	ar.multiplier,
	ar.auto_status,
	ar.final_status,
	ar.risk_score,
	ar.reasons_json`;

const LIST_REVIEW_QUEUE_FIRST_PAGE_SQL = `SELECT ${REVIEW_QUEUE_COLUMNS_SQL}
FROM activity_results ar
JOIN activities a ON a.id = ar.activity_id
JOIN users u ON u.id = ar.user_id
LEFT JOIN event_participants ep ON ep.event_id = ar.event_id AND ep.user_id = ar.user_id
LEFT JOIN teams t ON t.id = ep.team_id AND t.event_id = ar.event_id
WHERE ar.event_id = ?1
  AND ar.final_status = 'review'
  AND ar.override_status IS NULL
  AND a.deleted_at IS NULL
ORDER BY a.start_at ASC, a.id ASC
LIMIT ?2`;

const LIST_REVIEW_QUEUE_CURSOR_PAGE_SQL = `SELECT ${REVIEW_QUEUE_COLUMNS_SQL}
FROM activity_results ar
JOIN activities a ON a.id = ar.activity_id
JOIN users u ON u.id = ar.user_id
LEFT JOIN event_participants ep ON ep.event_id = ar.event_id AND ep.user_id = ar.user_id
LEFT JOIN teams t ON t.id = ep.team_id AND t.event_id = ar.event_id
WHERE ar.event_id = ?1
  AND ar.final_status = 'review'
  AND ar.override_status IS NULL
  AND a.deleted_at IS NULL
  AND a.start_at >= ?2
  AND (a.start_at > ?2 OR (a.start_at = ?2 AND a.id > ?3))
ORDER BY a.start_at ASC, a.id ASC
LIMIT ?4`;

const SELECT_EXISTING_ACTIVITY_RESULT_SQL = `SELECT
	ar.user_id,
	ar.auto_status,
	ar.override_status,
	ar.final_status
FROM activity_results ar
JOIN activities a ON a.id = ar.activity_id
WHERE ar.event_id = ?1
  AND ar.activity_id = ?2
  AND a.deleted_at IS NULL`;

const UPDATE_OVERRIDE_SQL = `UPDATE activity_results
SET override_status = ?1,
    override_reason = ?2,
    override_by = ?3,
    override_at = ?4,
    final_status = COALESCE(?1, auto_status)
WHERE event_id = ?5 AND activity_id = ?6`;

const SELECT_UPDATED_OVERRIDE_SQL = `SELECT
	activity_id,
	override_status,
	final_status
FROM activity_results
WHERE event_id = ?1 AND activity_id = ?2`;

const adminNoStoreHeader: MiddlewareHandler<AppEnvConfig> = async (c, next) => {
	c.header("Cache-Control", "private, no-store");
	await next();
};

function round3(value: number): number {
	const rounded = Math.round((value + Number.EPSILON) * 1000) / 1000;
	return rounded === 0 ? 0 : rounded;
}

export function parseReviewQueueCursor(raw: string): ParsedReviewCursor {
	const match = CURSOR_RE.exec(raw);
	if (!match || match[1] === undefined || match[2] === undefined) {
		throw new AppError(
			"VALIDATION_ERROR",
			400,
			"cursor: Invalid pagination cursor",
		);
	}

	const startAt = Number(match[1]);
	const activityId = Number(match[2]);
	if (
		!Number.isSafeInteger(startAt) ||
		String(startAt) !== match[1] ||
		!Number.isSafeInteger(activityId) ||
		activityId <= 0
	) {
		throw new AppError(
			"VALIDATION_ERROR",
			400,
			"cursor: Invalid pagination cursor",
		);
	}

	return { startAt, activityId };
}

function mapReviewReasons(
	reasonsJson: string,
	row: Pick<ReviewQueueDbRow, "multiplier" | "local_date">,
	rules: Rules,
): MyActivityReason[] {
	let parsedRaw: unknown;
	try {
		parsedRaw = JSON.parse(reasonsJson);
	} catch {
		throw new AppError("INTERNAL", 500, "Corrupted activity reasons data");
	}

	if (!Array.isArray(parsedRaw)) {
		throw new AppError("INTERNAL", 500, "Corrupted activity reasons data");
	}

	const mapped: MyActivityReason[] = [];
	const isSpecialDate = Object.hasOwn(rules.multipliers.dates, row.local_date);

	for (const entry of parsedRaw) {
		if (typeof entry !== "string") {
			continue;
		}
		const resolved = resolveReason(entry);
		if (!resolved) {
			continue;
		}
		const label =
			resolved.baseCode === "MULTIPLIER"
				? formatMultiplierLabelVi(row.multiplier, {
						localDate: row.local_date,
						isSpecialDate,
					})
				: resolved.labelVi;

		mapped.push({
			code: resolved.raw,
			kind: resolved.kind,
			label,
		});
	}

	return mapped;
}

function projectReviewQueueRow(
	row: ReviewQueueDbRow,
	rules: Rules,
): ReviewQueueItem {
	const basisTimeS =
		rules.pace_basis === "elapsed_time"
			? row.elapsed_time_s
			: row.moving_time_s;
	const distanceKmRaw =
		row.distance_m > 0 ? row.distance_m / METERS_PER_KM : row.distance_km;
	const paceSPerKm =
		distanceKmRaw > 0
			? Math.max(0, Math.round(basisTimeS / distanceKmRaw))
			: null;

	return {
		activity_id: row.activity_id,
		user_id: row.user_id,
		display_name: row.display_name,
		avatar_url: row.avatar_url,
		team_name: row.team_name,
		sport_type: row.sport_type,
		name: row.name,
		start_at: row.start_at,
		local_date: row.local_date,
		distance_km: round3(row.distance_km),
		moving_time_s: row.moving_time_s,
		pace_s_per_km: paceSPerKm,
		device_name: row.device_name,
		auto_status: row.auto_status,
		final_status: row.final_status,
		risk_score: row.risk_score,
		reasons: mapReviewReasons(row.reasons_json, row, rules),
		strava_url: `https://www.strava.com/activities/${row.activity_id}`,
	};
}

/**
 * Router hàng chờ duyệt & override hoạt động (`T4.5`, mount tại `/api/admin/events`):
 * - `GET /:id/review-queue`
 * - `POST /:id/activities/:activityId/override`
 */
export function createAdminReviewRoutes(
	options: AdminRouteOptions = {},
): Hono<AppEnvConfig> {
	const routes = new Hono<AppEnvConfig>();
	const now = options.now ?? (() => Math.floor(Date.now() / 1000));
	const notifyChanged =
		options.onLeaderboardChanged ??
		(async (env, eventIds, userIds) => {
			await notifyLeaderboard(env, eventIds, userIds, {
				logSink: options.logSink,
			});
		});

	routes.use("*", adminNoStoreHeader);
	routes.use("*", requireAdmin);

	routes.get(
		"/:id/review-queue",
		validateRequest("query", reviewQueueQuerySchema),
		async (c) => {
			const eventId = parsePositiveIntId(c.req.param("id"), "id");
			const query = c.req.valid("query");
			const cursor =
				query.cursor !== undefined
					? parseReviewQueueCursor(query.cursor)
					: null;

			const event = await loadAdminEvent(c.env.DB, eventId);
			let rules: Rules;
			try {
				rules = parseRules(event.rules_json);
			} catch {
				throw new AppError(
					"INTERNAL",
					500,
					"Event rules configuration is corrupted",
				);
			}

			const fetchLimit = query.limit + 1;
			const { results: rows } = cursor
				? await c.env.DB.prepare(LIST_REVIEW_QUEUE_CURSOR_PAGE_SQL)
						.bind(eventId, cursor.startAt, cursor.activityId, fetchLimit)
						.all<ReviewQueueDbRow>()
				: await c.env.DB.prepare(LIST_REVIEW_QUEUE_FIRST_PAGE_SQL)
						.bind(eventId, fetchLimit)
						.all<ReviewQueueDbRow>();

			const hasMore = rows.length > query.limit;
			const pageRows = hasMore ? rows.slice(0, query.limit) : rows;
			const lastRow = hasMore ? pageRows[pageRows.length - 1] : undefined;
			const nextCursor = lastRow
				? `${lastRow.start_at}:${lastRow.activity_id}`
				: null;

			const payload: ReviewQueueResponse = {
				items: pageRows.map((row) => projectReviewQueueRow(row, rules)),
				next_cursor: nextCursor,
			};

			const validated = reviewQueueResponseSchema.safeParse(payload);
			if (!validated.success) {
				throw new AppError(
					"INTERNAL",
					500,
					"Review queue data is inconsistent",
				);
			}

			return c.json(validated.data);
		},
	);

	routes.post(
		"/:id/activities/:activityId/override",
		validateWithReason("json", overrideSchema),
		async (c) => {
			const admin = c.get("user");
			if (!admin) {
				throw new AppError("UNAUTHENTICATED", 401, "Authentication required");
			}

			const eventId = parsePositiveIntId(c.req.param("id"), "id");
			const activityId = parsePositiveIntId(
				c.req.param("activityId"),
				"activityId",
			);
			const body = c.req.valid("json");

			const event = await loadAdminEvent(c.env.DB, eventId);
			if (event.status === "finalized") {
				throw new AppError(
					"EVENT_FINALIZED",
					409,
					"Cannot override activities on a finalized event",
				);
			}

			const existing = await c.env.DB.prepare(
				SELECT_EXISTING_ACTIVITY_RESULT_SQL,
			)
				.bind(eventId, activityId)
				.first<ExistingActivityResultRow>();

			if (!existing) {
				throw new AppError(
					"NOT_FOUND",
					404,
					"Activity result not found in this event",
				);
			}

			const nowSec = now();
			const nextOverrideStatus = body.status;
			const nextOverrideReason = body.status !== null ? body.reason : null;
			const nextOverrideBy = body.status !== null ? admin.id : null;
			const nextOverrideAt = body.status !== null ? nowSec : null;
			const nextFinalPreview = body.status ?? existing.auto_status;

			await c.env.DB.batch([
				c.env.DB.prepare(UPDATE_OVERRIDE_SQL).bind(
					nextOverrideStatus,
					nextOverrideReason,
					nextOverrideBy,
					nextOverrideAt,
					eventId,
					activityId,
				),
				prepareAuditInsert(c.env.DB, {
					eventId,
					actor: { id: admin.id, role: "admin" },
					action: "override_activity",
					targetType: "activity",
					targetId: activityId,
					reason: body.reason,
					result: nextFinalPreview,
					payload: {
						prev_override: existing.override_status,
						next_override: body.status,
						prev_final: existing.final_status,
						next_final: nextFinalPreview,
					},
					nowSec,
				}),
			]);

			await evaluateUser(c.env.DB, eventId, existing.user_id, nowSec);
			await notifyChanged(c.env, [eventId], [existing.user_id]);

			const updatedRow = await c.env.DB.prepare(SELECT_UPDATED_OVERRIDE_SQL)
				.bind(eventId, activityId)
				.first<UpdatedActivityResultRow>();

			const responsePayload: OverrideResponse = updatedRow
				? {
						activity_id: updatedRow.activity_id,
						override_status: updatedRow.override_status,
						final_status: updatedRow.final_status,
					}
				: {
						activity_id: activityId,
						override_status: nextOverrideStatus,
						final_status: nextFinalPreview,
					};

			const validated = overrideResponseSchema.safeParse(responsePayload);
			if (!validated.success) {
				throw new AppError(
					"INTERNAL",
					500,
					"Override response data is inconsistent",
				);
			}

			return c.json(validated.data);
		},
	);

	return routes;
}
