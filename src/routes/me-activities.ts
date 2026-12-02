import { AppError } from "@shared/errors";
import {
	type MyActivitiesResponse,
	type MyActivityReason,
	type MyActivityRow,
	type MyActivityStatus,
	myActivitiesQuerySchema,
	myActivitiesResponseSchema,
} from "@shared/me";
import { parseRules, type Rules } from "@shared/rules";
import { Hono } from "hono";
import { requireAuth } from "../auth/session";
import type { AppEnvConfig } from "../middleware/common";
import { requireConsent } from "../middleware/consent";
import { validateRequest } from "../middleware/validate";
import { formatMultiplierLabelVi, resolveReason } from "../rules/reasons";
import { loadVisibleEvent } from "../services/event-access";
import {
	enforceUserRateLimit,
	MY_ACTIVITIES_RATE_LIMIT_SCOPE,
	RateLimitError,
} from "../services/rate-limit";

export interface MeActivitiesRouteOptions {
	/** Thời gian hiện tại (epoch giây); mặc định `Math.floor(Date.now() / 1000)`. */
	now?: () => number;
	/** Giới hạn request/phút/user; mặc định `MY_ACTIVITIES_RATE_LIMIT_PER_MIN` (60). */
	maxPerMinute?: number;
}

interface ParsedActivitiesCursor {
	readonly startAt: number;
	readonly activityId: number;
}

/**
 * Chỉ chọn các cột thuộc tier `owner` (`docs/13 §3`, `BR-26`, `BR-27`).
 * Tuyệt đối KHÔNG đọc `ar.risk_score`, `a.polyline_hash`, `a.stream_hash`, `a.metrics_json`, `a.gear_id`.
 */
interface OwnerActivityDbRow {
	id: number;
	sport_type: string;
	start_at: number;
	distance_m: number;
	moving_time_s: number;
	elapsed_time_s: number;
	device_name: string | null;
	visibility: string | null;
	local_date: string;
	distance_km: number;
	counted_km: number;
	auto_status: MyActivityStatus;
	final_status: MyActivityStatus;
	reasons_json: string;
	override_reason: string | null;
	points_km: number;
	multiplier: number;
}

const OWNER_ACTIVITY_COLUMNS_SQL = `
	a.id,
	a.sport_type,
	a.start_at,
	a.distance_m,
	a.moving_time_s,
	a.elapsed_time_s,
	a.device_name,
	a.visibility,
	ar.local_date,
	ar.distance_km,
	ar.counted_km,
	ar.auto_status,
	ar.final_status,
	ar.reasons_json,
	ar.override_reason,
	ar.points_km,
	ar.multiplier`;

const LIST_MY_ACTIVITIES_FIRST_PAGE_SQL = `SELECT ${OWNER_ACTIVITY_COLUMNS_SQL}
FROM activity_results ar
JOIN activities a ON a.id = ar.activity_id
WHERE ar.event_id = ?1
  AND ar.user_id = ?2
  AND a.deleted_at IS NULL
ORDER BY a.start_at DESC, a.id DESC
LIMIT ?3`;

const LIST_MY_ACTIVITIES_CURSOR_PAGE_SQL = `SELECT ${OWNER_ACTIVITY_COLUMNS_SQL}
FROM activity_results ar
JOIN activities a ON a.id = ar.activity_id
WHERE ar.event_id = ?1
  AND ar.user_id = ?2
  AND a.deleted_at IS NULL
  AND (a.start_at < ?3 OR (a.start_at = ?3 AND a.id < ?4))
ORDER BY a.start_at DESC, a.id DESC
LIMIT ?5`;

const CURSOR_RE = /^(-?\d+):([1-9]\d*)$/;
const METERS_PER_KM = 1000;

function round3(value: number): number {
	const rounded = Math.round((value + Number.EPSILON) * 1000) / 1000;
	return rounded === 0 ? 0 : rounded;
}

export function parseActivitiesCursor(raw: string): ParsedActivitiesCursor {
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

function mapOwnerReasons(
	reasonsJson: string,
	row: Pick<OwnerActivityDbRow, "multiplier" | "local_date">,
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

function projectOwnerActivityRow(
	row: OwnerActivityDbRow,
	rules: Rules,
): MyActivityRow {
	const basisTimeS =
		rules.pace_basis === "elapsed_time"
			? row.elapsed_time_s
			: row.moving_time_s;
	const paceSPerKm =
		row.distance_m > 0
			? Math.max(0, Math.round(basisTimeS / (row.distance_m / METERS_PER_KM)))
			: null;

	return {
		id: row.id,
		sport_type: row.sport_type,
		start_time: row.start_at,
		local_date: row.local_date,
		distance_km: round3(row.distance_km),
		counted_km: round3(row.counted_km),
		moving_time_s: row.moving_time_s,
		pace_s_per_km: paceSPerKm,
		device_name: row.device_name,
		is_private: row.visibility === "only_me",
		auto_status: row.auto_status,
		final_status: row.final_status,
		reasons: mapOwnerReasons(row.reasons_json, row, rules),
		override_reason: row.override_reason,
		points_km: round3(row.points_km),
		multiplier: round3(row.multiplier),
		strava_url: `https://www.strava.com/activities/${row.id}`,
	};
}

/**
 * Router `GET /:slug/me/activities` (mount tại `/api/events` -> `GET /api/events/:slug/me/activities`, `T3.10`).
 */
export function createMeActivitiesRoutes(
	options: MeActivitiesRouteOptions = {},
): Hono<AppEnvConfig> {
	const routes = new Hono<AppEnvConfig>();
	const now = options.now ?? (() => Math.floor(Date.now() / 1000));

	routes.get(
		"/:slug/me/activities",
		async (c, next) => {
			c.header("Cache-Control", "private, no-store");
			await next();
		},
		requireAuth,
		requireConsent,
		async (c, next) => {
			const user = c.get("user");
			if (!user) {
				throw new AppError("UNAUTHENTICATED", 401, "Authentication required");
			}
			try {
				await enforceUserRateLimit(c.env.DB, {
					userId: user.id,
					scope: MY_ACTIVITIES_RATE_LIMIT_SCOPE,
					maxPerMinute: options.maxPerMinute,
					nowSec: now(),
				});
			} catch (err) {
				if (err instanceof RateLimitError) {
					c.header("Retry-After", String(err.retryAfterSec));
				}
				throw err;
			}
			await next();
		},
		validateRequest("query", myActivitiesQuerySchema),
		async (c) => {
			const user = c.get("user");
			if (!user) {
				throw new AppError("UNAUTHENTICATED", 401, "Authentication required");
			}

			const query = c.req.valid("query");
			const cursor =
				query.cursor !== undefined ? parseActivitiesCursor(query.cursor) : null;

			const event = await loadVisibleEvent(c.env.DB, c.req.param("slug"), user);
			let rules: Rules;
			try {
				rules = parseRules(event.rules_json);
			} catch {
				throw new AppError(
					"INTERNAL",
					500,
					"Owner activities data is inconsistent",
				);
			}
			const fetchLimit = query.limit + 1;

			const { results: rows } = cursor
				? await c.env.DB.prepare(LIST_MY_ACTIVITIES_CURSOR_PAGE_SQL)
						.bind(
							event.id,
							user.id,
							cursor.startAt,
							cursor.activityId,
							fetchLimit,
						)
						.all<OwnerActivityDbRow>()
				: await c.env.DB.prepare(LIST_MY_ACTIVITIES_FIRST_PAGE_SQL)
						.bind(event.id, user.id, fetchLimit)
						.all<OwnerActivityDbRow>();

			const hasMore = rows.length > query.limit;
			const pageRows = hasMore ? rows.slice(0, query.limit) : rows;
			const lastRow = hasMore ? pageRows[pageRows.length - 1] : undefined;
			const nextCursor = lastRow ? `${lastRow.start_at}:${lastRow.id}` : null;

			const payload: MyActivitiesResponse = {
				items: pageRows.map((row) => projectOwnerActivityRow(row, rules)),
				next_cursor: nextCursor,
			};

			const validated = myActivitiesResponseSchema.safeParse(payload);
			if (!validated.success) {
				throw new AppError(
					"INTERNAL",
					500,
					"Owner activities data is inconsistent",
				);
			}

			return c.json(validated.data);
		},
	);

	return routes;
}
