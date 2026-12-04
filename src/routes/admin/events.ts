import {
	type AdminEventDetail,
	type AdminEventListItem,
	type AdminEventsListResponse,
	type AdminEventsTabCounts,
	adminEventDetailSchema,
	adminEventsListResponseSchema,
	adminEventsQuerySchema,
	adminParticipantUpdateSchema,
	createEventSchema,
	reasonBodySchema,
	reevaluateEventResponseSchema,
	updateEventSchema,
} from "@shared/admin";
import { AppError } from "@shared/errors";
import type { EventStatus } from "@shared/events";
import { parseRules } from "@shared/rules";
import { generateEventSlug, type RandomBytesSource } from "@shared/slug";
import {
	epochToZonedIsoDate,
	zonedDayEndToEpoch,
	zonedDayStartToEpoch,
} from "@shared/time";
import { type Context, Hono, type MiddlewareHandler } from "hono";
import { z } from "zod";
import { type AuthUser, requireAdmin, requireAuth } from "../../auth/session";
import { getLeaderboardRoomStub } from "../../do/leaderboard-room";
import type { Env } from "../../env";
import type { AppEnvConfig } from "../../middleware/common";
import { validateWithReason } from "../../middleware/reason";
import { validateRequest } from "../../middleware/validate";
import { evaluateUser } from "../../scoring/evaluate-user";
import {
	type AdminEventRow,
	deriveAdminEventDisplayStatus,
	isAdminEventEnded,
	loadAdminEvent,
	parsePositiveIntId,
} from "../../services/admin-event";
import { prepareAuditInsert } from "../../services/audit";
import { loadCoverVersion } from "../../services/event-cover";
import {
	INDIVIDUAL_LEADERBOARD_SQL,
	matchesSearchQuery,
	resolveEffectiveBoards,
	roundKm,
	SNAPSHOT_BOARDS_SQL,
	type SnapshotBoardEntry,
} from "../../services/leaderboard";
import { notifyLeaderboard } from "../../services/notify-leaderboard";
import { reevaluateEvent } from "../../services/reevaluate-event";
import {
	createAdminBoardsRoutes,
	loadAdminEventBoardsAndTeams,
	verifyCaptainUserIdsExist,
} from "./boards";
import type { AdminRouteOptions } from "./index";

export interface AdminEventsRouteOptions extends AdminRouteOptions {
	readonly randomBytes?: RandomBytesSource;
}

const MAX_SLUG_RETRIES = 3;
const CSV_FORMULA_PREFIX_RE = /^\s*[=+\-@\t\r]/;

const participantUpdateResponseSchema = z
	.object({
		event_id: z.number().int().positive(),
		user_id: z.number().int().positive(),
		removed: z.boolean(),
		team_id: z.number().int().positive().nullable(),
	})
	.strict();

interface EventGroupCountRow {
	event_id: number | null;
	cnt: number;
}

interface EventGroupKmRow {
	event_id: number;
	total_km: number;
}

interface RawCsvLeaderboardRow {
	rank: number | null;
	user_id: number;
	display_name: string;
	avatar_url: string | null;
	sex: "M" | "F" | null;
	team_id: number | null;
	team: string | null;
	points_km: number | null;
	total_km: number | null;
	valid_days: number | null;
	finished: number;
	reached_at: number | null;
	is_blocked: number;
	block_public_reason: string | null;
}

interface RawCsvDailyKmRow {
	user_id: number;
	local_date: string;
	total_km: number;
	points_km: number;
}

const EXPORT_DAILY_USER_KM_SQL = `
SELECT
	ar.user_id,
	ar.local_date,
	ROUND(COALESCE(SUM(ar.counted_km), 0), 3) AS total_km,
	ROUND(COALESCE(SUM(ar.points_km), 0), 3) AS points_km
FROM activity_results ar INDEXED BY idx_results_event_final
JOIN activities a ON a.id = ar.activity_id
WHERE ar.event_id = ?1
	AND ar.final_status = 'valid'
	AND a.deleted_at IS NULL
GROUP BY ar.user_id, ar.local_date
`;

const CSV_EMPTY_MARKER = "-";
const MAX_CSV_DATE_COLUMNS = 366;

function buildEventDateColumns(
	startAt: number,
	endAt: number,
	timezone: string,
): Array<{ readonly isoDate: string; readonly headerLabel: string }> {
	const startIso = epochToZonedIsoDate(startAt, timezone);
	const endIso = epochToZonedIsoDate(endAt, timezone);
	const sameYear = startIso.slice(0, 4) === endIso.slice(0, 4);

	const [sy, sm, sd] = startIso.split("-").map(Number);
	const [ey, em, ed] = endIso.split("-").map(Number);
	const startUtcMs = Date.UTC(sy ?? 1970, (sm ?? 1) - 1, sd ?? 1);
	const endUtcMs = Date.UTC(ey ?? 1970, (em ?? 1) - 1, ed ?? 1);

	const cols: Array<{
		readonly isoDate: string;
		readonly headerLabel: string;
	}> = [];
	for (
		let curMs = startUtcMs, count = 0;
		curMs <= endUtcMs && count < MAX_CSV_DATE_COLUMNS;
		curMs += 86_400_000, count += 1
	) {
		const isoDate = new Date(curMs).toISOString().slice(0, 10);
		const [yyyy, mm, dd] = isoDate.split("-");
		const headerLabel = sameYear ? `${dd}/${mm}` : `${dd}/${mm}/${yyyy}`;
		cols.push({ isoDate, headerLabel });
	}

	if (cols.length === 0) {
		const [yyyy, mm, dd] = startIso.split("-");
		cols.push({
			isoDate: startIso,
			headerLabel: `${dd}/${mm}/${yyyy}`,
		});
	}

	return cols;
}

const LIST_ALL_ADMIN_EVENTS_SQL = `
SELECT
	id, slug, name, description, category, timezone,
	registration_open_at, start_at, end_at, team_lock_at,
	grace_hours, has_teams, status, rules_json,
	published, featured, blocked_at, blocked_reason, blocked_by,
	ended_early_at, finalized_at, created_at
FROM events
ORDER BY start_at DESC, id DESC
`;

const GROUP_PARTICIPANTS_SQL = `
SELECT ep.event_id, COUNT(*) AS cnt
FROM event_participants ep
JOIN events e ON e.id = ep.event_id
JOIN users u ON u.id = ep.user_id
WHERE (e.status = 'finalized' OR (u.status != 'revoked' AND u.strava_athlete_hash IS NULL))
GROUP BY ep.event_id
`;

const GROUP_TOTAL_KM_SQL = `
SELECT
	ues.event_id,
	ROUND(COALESCE(SUM(ROUND(ues.total_km, 3)), 0), 3) AS total_km
FROM user_event_stats ues
JOIN events e ON e.id = ues.event_id
JOIN users u ON u.id = ues.user_id
WHERE ues.blocked = 0
	AND (e.status = 'finalized' OR NOT EXISTS (
		SELECT 1 FROM user_blocks ub
		WHERE ub.user_id = ues.user_id
			AND ub.status = 'active'
			AND (ub.event_id = ues.event_id OR ub.event_id IS NULL)
			AND (ub.expires_at IS NULL OR ub.expires_at > ?1)
	))
	AND (e.status = 'finalized' OR (u.status != 'revoked' AND u.strava_athlete_hash IS NULL))
GROUP BY ues.event_id
`;

const GROUP_BOARDS_COUNT_SQL = `
SELECT event_id, COUNT(*) AS cnt
FROM event_boards
GROUP BY event_id
`;

const GROUP_PENDING_REVIEW_SQL = `
SELECT ar.event_id, COUNT(*) AS cnt
FROM activity_results ar
JOIN activities a ON a.id = ar.activity_id
WHERE ar.final_status = 'review'
	AND a.deleted_at IS NULL
GROUP BY ar.event_id
`;

const GROUP_OPEN_SUSPECTS_SQL = `
SELECT event_id, COUNT(*) AS cnt
FROM user_suspicion
WHERE level = 'suspect'
	AND review_status = 'open'
GROUP BY event_id
`;

const GROUP_OPEN_APPEALS_SQL = `
SELECT ub.event_id, COUNT(*) AS cnt
FROM block_appeals ba
JOIN user_blocks ub ON ub.id = ba.block_id
WHERE ba.status = 'open'
GROUP BY ub.event_id
`;

const EVENT_TOTAL_REAL_KM_SQL = `
SELECT
	ROUND(COALESCE(SUM(ROUND(ues.total_km, 3)), 0), 3) AS total_km
FROM user_event_stats ues
JOIN users u ON u.id = ues.user_id
WHERE ues.event_id = ?1
	AND ues.blocked = 0
	AND (?2 = 1 OR NOT EXISTS (
		SELECT 1 FROM user_blocks ub
		WHERE ub.user_id = ues.user_id
			AND ub.status = 'active'
			AND (ub.event_id = ues.event_id OR ub.event_id IS NULL)
			AND (ub.expires_at IS NULL OR ub.expires_at > ?3)
	))
	AND (?2 = 1 OR (u.status != 'revoked' AND u.strava_athlete_hash IS NULL))
`;

const DETAIL_COUNTS_SQL = `
SELECT
	(
		SELECT COUNT(*)
		FROM activity_results ar
		JOIN activities a ON a.id = ar.activity_id
		WHERE ar.event_id = ?1
			AND ar.final_status = 'review'
			AND a.deleted_at IS NULL
	) AS review_cnt,
	(
		SELECT COUNT(*)
		FROM user_suspicion us
		WHERE us.event_id = ?1
			AND us.level = 'suspect'
			AND us.review_status = 'open'
	) AS suspects_cnt,
	(
		SELECT COUNT(*)
		FROM user_blocks ub
		WHERE ub.status = 'active'
			AND (ub.expires_at IS NULL OR ub.expires_at > ?2)
			AND (
				ub.event_id = ?1
				OR (
					ub.event_id IS NULL
					AND EXISTS (
						SELECT 1 FROM event_participants ep
						WHERE ep.event_id = ?1 AND ep.user_id = ub.user_id
					)
				)
			)
	) AS blocks_cnt,
	(
		SELECT COUNT(*)
		FROM block_appeals ba
		JOIN user_blocks ub ON ub.id = ba.block_id
		WHERE ba.status = 'open'
			AND (
				ub.event_id = ?1
				OR (
					ub.event_id IS NULL
					AND EXISTS (
						SELECT 1 FROM event_participants ep
						WHERE ep.event_id = ?1 AND ep.user_id = ub.user_id
					)
				)
			)
	) AS appeals_cnt,
	(
		SELECT COUNT(*)
		FROM audit_logs al
		WHERE al.event_id = ?1
	) AS audit_cnt
`;

const REVIEW_QUEUE_COUNT_SQL = `
SELECT COUNT(*) AS cnt
FROM activity_results ar
JOIN activities a ON a.id = ar.activity_id
WHERE ar.event_id = ?1
	AND ar.final_status = 'review'
	AND a.deleted_at IS NULL
`;

const adminNoStoreHeader: MiddlewareHandler<AppEnvConfig> = async (c, next) => {
	c.header("Cache-Control", "private, no-store");
	await next();
};

function currentAdmin(c: Context<AppEnvConfig>): AuthUser {
	const user = c.get("user");
	if (!user) {
		throw new AppError("UNAUTHENTICATED", 401, "Authentication required");
	}
	return user;
}

function isUniqueSlugError(err: unknown): boolean {
	return (
		err instanceof Error &&
		/UNIQUE constraint failed:\s*events\.slug/i.test(err.message)
	);
}

function canonicalizeJson(value: unknown): string {
	if (value === null || typeof value !== "object") {
		return JSON.stringify(value);
	}
	if (Array.isArray(value)) {
		return `[${value.map((item) => canonicalizeJson(item)).join(",")}]`;
	}
	const keys = Object.keys(value as Record<string, unknown>).sort();
	const entries = keys.map(
		(k) =>
			`${JSON.stringify(k)}:${canonicalizeJson((value as Record<string, unknown>)[k])}`,
	);
	return `{${entries.join(",")}}`;
}

function computePublishedStatus(
	startAt: number,
	endAt: number,
	graceHours: number,
	nowSec: number,
): EventStatus {
	if (nowSec < startAt) {
		return "upcoming";
	}
	if (nowSec <= endAt) {
		return "running";
	}
	if (nowSec <= endAt + graceHours * 3600) {
		return "grace";
	}
	return "awaiting_finalize";
}

function computeInitialPublishStatus(
	startAt: number,
	endAt: number,
	nowSec: number,
): EventStatus {
	if (nowSec < startAt) {
		return "upcoming";
	}
	if (nowSec <= endAt) {
		return "running";
	}
	return "grace";
}

async function safeInvalidateLeaderboardRoom(
	namespace: DurableObjectNamespace | undefined,
	eventId: number,
): Promise<void> {
	if (!namespace) {
		return;
	}
	try {
		const res = await getLeaderboardRoomStub(namespace, eventId).fetch(
			"https://do.internal/invalidate",
			{
				method: "POST",
				headers: { "x-event-id": String(eventId) },
			},
		);
		await res.body?.cancel().catch(() => {});
	} catch {
		// Lỗi DO không bao giờ làm hỏng thao tác quản trị (rule 02, DoD §3.4)
	}
}

async function notifyEventChanged(
	env: Env,
	options: AdminRouteOptions,
	eventId: number,
	userIds?: readonly number[],
): Promise<void> {
	if (options.onLeaderboardChanged) {
		await options.onLeaderboardChanged(env, [eventId], userIds);
		return;
	}
	await notifyLeaderboard(env, [eventId], userIds, {
		logSink: options.logSink,
	});
}

export function escapeCsvCell(
	rawValue: string | number | null | undefined,
): string {
	if (rawValue === null || rawValue === undefined) {
		return "";
	}
	if (typeof rawValue === "number") {
		return Number.isFinite(rawValue) ? String(rawValue) : "";
	}

	let text = rawValue;
	const prefixedForFormula = CSV_FORMULA_PREFIX_RE.test(text);
	if (prefixedForFormula) {
		text = `'${text}`;
	}

	if (
		prefixedForFormula ||
		text.includes(",") ||
		text.includes('"') ||
		text.includes("\n") ||
		text.includes("\r")
	) {
		return `"${text.replace(/"/g, '""')}"`;
	}

	return text;
}

function resolveRunnerBoardLabels(
	sex: "M" | "F" | null,
	boards: readonly SnapshotBoardEntry[],
): string {
	const matching = boards.filter((b) => {
		if (b.format === "team") {
			return false;
		}
		if (b.sex_filter === "all") {
			return true;
		}
		return sex !== null && b.sex_filter === sex;
	});

	if (matching.length > 0) {
		return matching.map((b) => b.name).join(" | ");
	}
	return boards[0]?.name ?? "Bảng chung toàn CLB";
}

async function buildAdminEventDetail(
	db: D1Database,
	eventId: number,
	nowSec: number,
): Promise<AdminEventDetail> {
	const ev = await loadAdminEvent(db, eventId);
	const rules = parseRules(ev.rules_json);
	const isFinalized: 0 | 1 = ev.status === "finalized" ? 1 : 0;

	const [boardsAndTeams, metaBatch] = await Promise.all([
		loadAdminEventBoardsAndTeams(db, ev.id, isFinalized),
		db.batch([
			db.prepare(EVENT_TOTAL_REAL_KM_SQL).bind(ev.id, isFinalized, nowSec),
			db.prepare(DETAIL_COUNTS_SQL).bind(ev.id, nowSec),
		]),
	]);

	const kmRow = (metaBatch[0]?.results[0] ?? null) as {
		total_km: number | null;
	} | null;
	const countsRow = (metaBatch[1]?.results[0] ?? null) as {
		review_cnt: number | null;
		suspects_cnt: number | null;
		blocks_cnt: number | null;
		appeals_cnt: number | null;
		audit_cnt: number | null;
	} | null;

	return adminEventDetailSchema.parse({
		id: ev.id,
		slug: ev.slug,
		name: ev.name,
		description: ev.description,
		category: ev.category,
		status: ev.status,
		display_status: deriveAdminEventDisplayStatus(ev, nowSec),
		published: Boolean(ev.published),
		featured: Boolean(ev.featured),
		timezone: ev.timezone,
		registration_open_at: ev.registration_open_at,
		start_at: ev.start_at,
		end_at: ev.end_at,
		team_lock_at: ev.team_lock_at,
		start_date: epochToZonedIsoDate(ev.start_at, ev.timezone),
		end_date: epochToZonedIsoDate(ev.end_at, ev.timezone),
		registration_open_date: epochToZonedIsoDate(
			ev.registration_open_at,
			ev.timezone,
		),
		team_lock_date:
			ev.team_lock_at !== null
				? epochToZonedIsoDate(ev.team_lock_at, ev.timezone)
				: null,
		grace_hours: ev.grace_hours,
		has_teams: Boolean(ev.has_teams),
		blocked_at: ev.blocked_at,
		blocked_reason: ev.blocked_reason,
		ended_early_at: ev.ended_early_at,
		finalized_at: ev.finalized_at,
		created_at: ev.created_at,
		participant_count: boardsAndTeams.participantCount,
		total_km: Math.max(0, roundKm(Number(kmRow?.total_km ?? 0))),
		rules,
		cover_version: await loadCoverVersion(db, ev.id),
		boards: boardsAndTeams.boards,
		teams: boardsAndTeams.teams,
		counts: {
			review: Number(countsRow?.review_cnt ?? 0),
			suspects: Number(countsRow?.suspects_cnt ?? 0),
			blocks: Number(countsRow?.blocks_cnt ?? 0),
			appeals: Number(countsRow?.appeals_cnt ?? 0),
			audit: Number(countsRow?.audit_cnt ?? 0),
		},
	});
}

function prepareAuditInsertBySlug(
	db: D1Database,
	params: {
		slug: string;
		actorId: number;
		action: "create_event" | "publish_event" | "duplicate_event";
		result: string;
		payload: Record<string, unknown>;
		nowSec: number;
	},
): D1PreparedStatement {
	return db
		.prepare(
			`INSERT INTO audit_logs (
				event_id, actor_user_id, actor_role, action,
				target_type, target_id, reason, result, payload_json, created_at
			) VALUES (
				(SELECT id FROM events WHERE slug = ?1),
				?2, 'admin', ?3,
				'event', CAST((SELECT id FROM events WHERE slug = ?1) AS TEXT),
				NULL, ?4, ?5, ?6
			)`,
		)
		.bind(
			params.slug,
			params.actorId,
			params.action,
			params.result,
			JSON.stringify(params.payload),
			params.nowSec,
		);
}

/**
 * Router con `/api/admin/events` (T4.3 + T4.4 + T4.6, docs/12, docs/16, docs/20).
 * TUYỆT ĐỐI không tạo `DELETE /:id` (BR-21).
 */
export function createAdminEventsRoutes(
	options: AdminEventsRouteOptions = {},
): Hono<AppEnvConfig> {
	const events = new Hono<AppEnvConfig>();
	const nowFn = options.now ?? (() => Math.floor(Date.now() / 1000));

	events.use("*", adminNoStoreHeader);
	events.use("*", requireAuth);
	events.use("*", requireAdmin);

	// Mount `PUT /:id/boards` (T4.4)
	events.route("/", createAdminBoardsRoutes(options));

	events.get(
		"/",
		validateRequest("query", adminEventsQuerySchema),
		async (c) => {
			const db = c.env.DB;
			const now = nowFn();
			const query = c.req.valid("query");

			const [
				eventsRes,
				partRes,
				kmRes,
				boardsRes,
				reviewRes,
				suspectsRes,
				appealsRes,
			] = await db.batch([
				db.prepare(LIST_ALL_ADMIN_EVENTS_SQL),
				db.prepare(GROUP_PARTICIPANTS_SQL),
				db.prepare(GROUP_TOTAL_KM_SQL).bind(now),
				db.prepare(GROUP_BOARDS_COUNT_SQL),
				db.prepare(GROUP_PENDING_REVIEW_SQL),
				db.prepare(GROUP_OPEN_SUSPECTS_SQL),
				db.prepare(GROUP_OPEN_APPEALS_SQL),
			]);

			const allEvents = (eventsRes?.results ?? []) as AdminEventRow[];
			const partMap = new Map<number, number>();
			for (const r of (partRes?.results ?? []) as EventGroupCountRow[]) {
				if (r.event_id !== null) {
					partMap.set(Number(r.event_id), Number(r.cnt));
				}
			}

			const kmMap = new Map<number, number>();
			for (const r of (kmRes?.results ?? []) as EventGroupKmRow[]) {
				kmMap.set(
					Number(r.event_id),
					Math.max(0, roundKm(Number(r.total_km ?? 0))),
				);
			}

			const boardsCountMap = new Map<number, number>();
			for (const r of (boardsRes?.results ?? []) as EventGroupCountRow[]) {
				if (r.event_id !== null) {
					boardsCountMap.set(Number(r.event_id), Number(r.cnt));
				}
			}

			const reviewMap = new Map<number, number>();
			for (const r of (reviewRes?.results ?? []) as EventGroupCountRow[]) {
				if (r.event_id !== null) {
					reviewMap.set(Number(r.event_id), Number(r.cnt));
				}
			}

			const suspectsMap = new Map<number, number>();
			for (const r of (suspectsRes?.results ?? []) as EventGroupCountRow[]) {
				if (r.event_id !== null) {
					suspectsMap.set(Number(r.event_id), Number(r.cnt));
				}
			}

			const appealsMap = new Map<number, number>();
			let globalOpenAppeals = 0;
			for (const r of (appealsRes?.results ?? []) as EventGroupCountRow[]) {
				if (r.event_id === null) {
					globalOpenAppeals += Number(r.cnt);
				} else {
					appealsMap.set(Number(r.event_id), Number(r.cnt));
				}
			}

			let pendingBadgeTotal = globalOpenAppeals;
			const mappedAll: AdminEventListItem[] = allEvents.map((ev) => {
				const pendingReview = reviewMap.get(ev.id) ?? 0;
				const pendingSuspects = suspectsMap.get(ev.id) ?? 0;
				const pendingAppeals = appealsMap.get(ev.id) ?? 0;
				pendingBadgeTotal += pendingReview + pendingSuspects + pendingAppeals;

				return {
					id: ev.id,
					slug: ev.slug,
					name: ev.name,
					category: ev.category,
					status: ev.status,
					display_status: deriveAdminEventDisplayStatus(ev, now),
					published: Boolean(ev.published),
					featured: Boolean(ev.featured),
					timezone: ev.timezone,
					start_at: ev.start_at,
					end_at: ev.end_at,
					grace_hours: ev.grace_hours,
					has_teams: Boolean(ev.has_teams),
					blocked_at: ev.blocked_at,
					blocked_reason: ev.blocked_reason,
					ended_early_at: ev.ended_early_at,
					finalized_at: ev.finalized_at,
					participant_count: partMap.get(ev.id) ?? 0,
					total_km: kmMap.get(ev.id) ?? 0,
					boards_count: boardsCountMap.get(ev.id) ?? 0,
					pending: {
						review: pendingReview,
						suspects: pendingSuspects,
						appeals: pendingAppeals,
					},
				};
			});

			const searchMatched =
				query.q !== undefined && query.q.length > 0
					? mappedAll.filter(
							(item) =>
								matchesSearchQuery(item.name, query.q ?? "") ||
								matchesSearchQuery(item.slug, query.q ?? ""),
						)
					: mappedAll;

			const tabCounts: AdminEventsTabCounts = {
				all: searchMatched.length,
				running: 0,
				upcoming: 0,
				grace: 0,
				ended: 0,
				draft: 0,
				blocked: 0,
			};
			for (const item of searchMatched) {
				tabCounts[item.display_status] += 1;
			}

			const filteredEvents =
				query.tab === "all"
					? searchMatched
					: searchMatched.filter((item) => item.display_status === query.tab);

			const response: AdminEventsListResponse =
				adminEventsListResponseSchema.parse({
					events: filteredEvents,
					tab_counts: tabCounts,
					pending_badge_total: pendingBadgeTotal,
				});

			return c.json(response);
		},
	);

	events.get("/:id/export.csv", async (c) => {
		const user = currentAdmin(c);
		const db = c.env.DB;
		const now = nowFn();
		const eventId = parsePositiveIntId(c.req.param("id"), "id");
		const rawMetric = c.req.query("metric");
		if (
			rawMetric !== undefined &&
			rawMetric !== "actual" &&
			rawMetric !== "points"
		) {
			throw new AppError(
				"VALIDATION_ERROR",
				400,
				"metric must be 'actual' or 'points'",
			);
		}
		const metric: "actual" | "points" = rawMetric ?? "actual";

		const ev = await loadAdminEvent(db, eventId);
		const isFinalized = ev.status === "finalized" ? 1 : 0;

		const [rowsRes, boardsRes, dailyRes] = await db.batch([
			db
				.prepare(INDIVIDUAL_LEADERBOARD_SQL)
				.bind(ev.id, now, isFinalized, null, null, null, 0, null),
			db.prepare(SNAPSHOT_BOARDS_SQL).bind(ev.id),
			db.prepare(EXPORT_DAILY_USER_KM_SQL).bind(ev.id),
			prepareAuditInsert(db, {
				eventId: ev.id,
				actor: { id: user.id, role: "admin" },
				action: "export_event_csv",
				targetType: "event",
				targetId: ev.id,
				reason: null,
				result: "exported",
				payload: { slug: ev.slug, metric },
				nowSec: now,
			}),
		]);

		const rawRows = (rowsRes?.results ?? []) as RawCsvLeaderboardRow[];
		const rawDailyRows = (dailyRes?.results ?? []) as RawCsvDailyKmRow[];
		const rawBoards = (boardsRes?.results ?? []) as Array<{
			id: number;
			slug: string;
			name: string;
			format: "individual" | "team" | "open";
			sex_filter: "all" | "M" | "F";
			goal_km: number | null;
			goal_days: number | null;
			sort_order: number;
		}>;

		const effectiveBoards = resolveEffectiveBoards(
			rawBoards.map((b) => ({
				id: Number(b.id),
				slug: b.slug,
				name: b.name,
				format: b.format,
				sex_filter: b.sex_filter,
				goal_km: b.goal_km === null ? null : roundKm(Number(b.goal_km)),
				goal_days: b.goal_days === null ? null : Number(b.goal_days),
				sort_order: Number(b.sort_order ?? 0),
			})),
		);

		const dailyByUser = new Map<
			number,
			Map<string, { total_km: number; points_km: number }>
		>();
		for (const d of rawDailyRows) {
			const uid = Number(d.user_id);
			let dateMap = dailyByUser.get(uid);
			if (!dateMap) {
				dateMap = new Map();
				dailyByUser.set(uid, dateMap);
			}
			dateMap.set(d.local_date, {
				total_km: Number(d.total_km),
				points_km: Number(d.points_km),
			});
		}

		const dateCols = buildEventDateColumns(ev.start_at, ev.end_at, ev.timezone);

		const headerCols = [
			"Hạng",
			"Tên hiển thị",
			"Đội",
			"Bảng",
			"Tổng km thực",
			"Tổng km điểm",
			"Ngày hợp lệ",
			"Hoàn thành",
			"Trạng thái chặn",
			...dateCols.map((d) => d.headerLabel),
		];

		const csvLines: string[] = [
			headerCols.map((col) => escapeCsvCell(col)).join(","),
		];

		for (const r of rawRows) {
			const isBlocked = r.is_blocked === 1;
			const boardLabel = resolveRunnerBoardLabels(r.sex, effectiveBoards);
			const completedLabel =
				!isBlocked && r.finished === 1 ? "Hoàn thành" : "Chưa hoàn thành";
			const blockLabel = isBlocked
				? r.block_public_reason
					? `Bị chặn (${r.block_public_reason})`
					: "Bị chặn"
				: "Hợp lệ";

			const totalActual =
				!isBlocked && r.total_km !== null ? roundKm(r.total_km) : 0;
			const totalPoints =
				!isBlocked && r.points_km !== null ? roundKm(r.points_km) : 0;
			const validDays =
				!isBlocked && r.valid_days !== null ? Number(r.valid_days) : 0;

			const userDateMap = dailyByUser.get(r.user_id);
			const dailyCells = dateCols.map(({ isoDate }) => {
				if (isBlocked || !userDateMap) return CSV_EMPTY_MARKER;
				const entry = userDateMap.get(isoDate);
				if (!entry) return CSV_EMPTY_MARKER;
				const val = roundKm(
					metric === "points" ? entry.points_km : entry.total_km,
				);
				return val > 0 ? escapeCsvCell(val) : CSV_EMPTY_MARKER;
			});

			const fixedCells = [
				isBlocked || r.rank === null ? CSV_EMPTY_MARKER : escapeCsvCell(r.rank),
				escapeCsvCell(r.display_name),
				r.team && r.team.trim().length > 0
					? escapeCsvCell(r.team)
					: CSV_EMPTY_MARKER,
				boardLabel.length > 0 ? escapeCsvCell(boardLabel) : CSV_EMPTY_MARKER,
				totalActual > 0 ? escapeCsvCell(totalActual) : CSV_EMPTY_MARKER,
				totalPoints > 0 ? escapeCsvCell(totalPoints) : CSV_EMPTY_MARKER,
				validDays > 0 ? escapeCsvCell(validDays) : CSV_EMPTY_MARKER,
				escapeCsvCell(completedLabel),
				escapeCsvCell(blockLabel),
			];

			csvLines.push([...fixedCells, ...dailyCells].join(","));
		}

		const filenamePrefix = metric === "points" ? "results-points" : "results";
		const csvBody = `\uFEFF${csvLines.join("\r\n")}\r\n`;
		return new Response(csvBody, {
			status: 200,
			headers: {
				"Content-Type": "text/csv; charset=utf-8",
				"Content-Disposition": `attachment; filename="${filenamePrefix}-${ev.slug}.csv"`,
				"Cache-Control": "private, no-store",
			},
		});
	});

	events.get("/:id", async (c) => {
		const db = c.env.DB;
		const now = nowFn();
		const eventId = parsePositiveIntId(c.req.param("id"), "id");
		const detail = await buildAdminEventDetail(db, eventId, now);
		return c.json(detail);
	});

	events.post("/", validateRequest("json", createEventSchema), async (c) => {
		const user = currentAdmin(c);
		const db = c.env.DB;
		const now = nowFn();
		const body = c.req.valid("json");

		const teamsInput = body.teams ?? [];
		const captainIds = teamsInput
			.map((t) => t.captain_user_id)
			.filter((id): id is number => typeof id === "number");
		await verifyCaptainUserIdsExist(db, captainIds);

		const startAt = zonedDayStartToEpoch(body.start_date, body.timezone);
		const endAt = zonedDayEndToEpoch(body.end_date, body.timezone);
		const registrationOpenAt = body.registration_open_date
			? zonedDayStartToEpoch(body.registration_open_date, body.timezone)
			: startAt - 7 * 86_400;
		const teamLockAt = body.team_lock_date
			? zonedDayEndToEpoch(body.team_lock_date, body.timezone)
			: null;

		const published = body.publish_now ? 1 : 0;
		const status: EventStatus = body.publish_now
			? computeInitialPublishStatus(startAt, endAt, now)
			: "draft";
		const featured = body.featured ? 1 : 0;
		const hasTeams = teamsInput.length > 0 || body.has_teams === true ? 1 : 0;
		const rulesJson = JSON.stringify(body.rules);

		let createdId: number | null = null;

		for (let attempt = 0; attempt <= MAX_SLUG_RETRIES; attempt++) {
			const slug = generateEventSlug(body.name, options.randomBytes);

			const batchStmts: D1PreparedStatement[] = [
				db
					.prepare(
						`INSERT INTO events (
								slug, name, description, category, timezone,
								registration_open_at, start_at, end_at, team_lock_at,
								grace_hours, has_teams, status, rules_json,
								published, featured, created_at
							) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16)`,
					)
					.bind(
						slug,
						body.name,
						body.description ?? null,
						body.category,
						body.timezone,
						registrationOpenAt,
						startAt,
						endAt,
						teamLockAt,
						body.grace_hours,
						hasTeams,
						status,
						rulesJson,
						published,
						featured,
						now,
					),
				// BR-33: tự động tạo 1 bảng chung mặc định trong cùng db.batch
				db
					.prepare(
						`INSERT INTO event_boards (
								event_id, slug, name, format, sex_filter, goal_km, goal_days, sort_order
							) VALUES (
								(SELECT id FROM events WHERE slug = ?1),
								'bang-chung',
								'Bảng chung toàn CLB',
								'open',
								'all',
								NULL,
								NULL,
								0
							)`,
					)
					.bind(slug),
			];

			for (const t of teamsInput) {
				batchStmts.push(
					db
						.prepare(
							`INSERT INTO teams (event_id, name, captain_user_id, created_at)
								 VALUES ((SELECT id FROM events WHERE slug = ?1), ?2, ?3, ?4)`,
						)
						.bind(slug, t.name, t.captain_user_id ?? null, now),
				);
			}

			batchStmts.push(
				prepareAuditInsertBySlug(db, {
					slug,
					actorId: user.id,
					action: "create_event",
					result: status,
					payload: {
						slug,
						category: body.category,
						published: Boolean(published),
						has_teams: Boolean(hasTeams),
					},
					nowSec: now,
				}),
			);

			if (body.publish_now) {
				batchStmts.push(
					prepareAuditInsertBySlug(db, {
						slug,
						actorId: user.id,
						action: "publish_event",
						result: status,
						payload: {
							slug,
							status,
							published: true,
						},
						nowSec: now,
					}),
				);
			}

			batchStmts.push(
				db.prepare("SELECT id FROM events WHERE slug = ?1").bind(slug),
			);

			try {
				const results = await db.batch(batchStmts);
				const idRes = results[results.length - 1];
				const idRow = (idRes?.results[0] ?? null) as { id: number } | null;
				createdId = idRow ? Number(idRow.id) : null;
				break;
			} catch (err) {
				if (isUniqueSlugError(err) && attempt < MAX_SLUG_RETRIES) {
					continue;
				}
				throw err;
			}
		}

		if (createdId === null) {
			throw new AppError(
				"INTERNAL",
				500,
				"Failed to generate a unique slug after retries",
			);
		}

		const detail = await buildAdminEventDetail(db, createdId, now);
		return c.json(detail, 201);
	});

	events.patch(
		"/:id",
		validateRequest("json", updateEventSchema),
		async (c) => {
			const user = currentAdmin(c);
			const db = c.env.DB;
			const now = nowFn();
			const eventId = parsePositiveIntId(c.req.param("id"), "id");
			const body = c.req.valid("json");

			const ev = await loadAdminEvent(db, eventId);
			const oldRules = parseRules(ev.rules_json);

			// BR-24: sự kiện đang khoá hoặc đã kết thúc không đổi được `published`
			if (
				body.published !== undefined &&
				body.published !== Boolean(ev.published)
			) {
				if (ev.blocked_at !== null) {
					throw new AppError(
						"EVENT_LOCKED",
						409,
						"Cannot change published state while event is locked",
					);
				}
				if (isAdminEventEnded(ev, now)) {
					throw new AppError(
						"EVENT_ENDED",
						409,
						"Cannot change published state after event has ended",
					);
				}
			}

			const rulesChanged =
				body.rules !== undefined &&
				canonicalizeJson(body.rules) !== canonicalizeJson(oldRules);

			// BR-15: sự kiện đã chốt không đổi được luật
			if (ev.status === "finalized" && rulesChanged) {
				throw new AppError(
					"EVENT_FINALIZED",
					409,
					"Cannot modify rules of a finalized event",
				);
			}

			const nextTimezone = body.timezone ?? ev.timezone;
			const currentStartDate = epochToZonedIsoDate(ev.start_at, ev.timezone);
			const currentEndDate = epochToZonedIsoDate(ev.end_at, ev.timezone);

			const nextStartAt =
				body.start_date !== undefined
					? zonedDayStartToEpoch(body.start_date, nextTimezone)
					: body.timezone !== undefined
						? zonedDayStartToEpoch(currentStartDate, nextTimezone)
						: ev.start_at;

			const nextEndAt =
				body.end_date !== undefined
					? zonedDayEndToEpoch(body.end_date, nextTimezone)
					: body.timezone !== undefined && ev.ended_early_at === null
						? zonedDayEndToEpoch(currentEndDate, nextTimezone)
						: ev.end_at;

			if (
				(body.start_date !== undefined || body.end_date !== undefined) &&
				nextEndAt < nextStartAt
			) {
				throw new AppError(
					"VALIDATION_ERROR",
					400,
					"end_date: end_date must be on or after start_date",
				);
			}

			const nextRegOpenAt =
				body.registration_open_date === null
					? nextStartAt - 7 * 86_400
					: body.registration_open_date !== undefined
						? zonedDayStartToEpoch(body.registration_open_date, nextTimezone)
						: ev.registration_open_at;

			const nextTeamLockAt =
				body.team_lock_date === null
					? null
					: body.team_lock_date !== undefined
						? zonedDayEndToEpoch(body.team_lock_date, nextTimezone)
						: ev.team_lock_at;

			const nextName = body.name ?? ev.name;
			const nextDescription =
				body.description !== undefined ? body.description : ev.description;
			const nextCategory = body.category ?? ev.category;
			const nextGraceHours = body.grace_hours ?? ev.grace_hours;
			const nextHasTeams =
				body.has_teams !== undefined ? (body.has_teams ? 1 : 0) : ev.has_teams;
			const nextFeatured =
				body.featured !== undefined ? (body.featured ? 1 : 0) : ev.featured;
			const nextPublished =
				body.published !== undefined ? (body.published ? 1 : 0) : ev.published;
			const nextRulesJson = rulesChanged
				? JSON.stringify(body.rules)
				: ev.rules_json;

			const nextStatus: EventStatus =
				nextPublished === 0
					? "draft"
					: ev.status === "finalized" || ev.status === "awaiting_finalize"
						? ev.status
						: computePublishedStatus(
								nextStartAt,
								nextEndAt,
								nextGraceHours,
								now,
							);

			const changedKeys: string[] = [];
			if (nextName !== ev.name) changedKeys.push("name");
			if (nextDescription !== ev.description) changedKeys.push("description");
			if (nextCategory !== ev.category) changedKeys.push("category");
			if (nextTimezone !== ev.timezone) changedKeys.push("timezone");
			if (nextStartAt !== ev.start_at) changedKeys.push("start_at");
			if (nextEndAt !== ev.end_at) changedKeys.push("end_at");
			if (nextRegOpenAt !== ev.registration_open_at) {
				changedKeys.push("registration_open_at");
			}
			if (nextTeamLockAt !== ev.team_lock_at) changedKeys.push("team_lock_at");
			if (nextGraceHours !== ev.grace_hours) changedKeys.push("grace_hours");
			if (nextHasTeams !== ev.has_teams) changedKeys.push("has_teams");
			if (nextFeatured !== ev.featured) changedKeys.push("featured");
			if (nextPublished !== ev.published) changedKeys.push("published");
			if (rulesChanged) changedKeys.push("rules");

			await db.batch([
				db
					.prepare(
						`UPDATE events SET
							name = ?1,
							description = ?2,
							category = ?3,
							timezone = ?4,
							registration_open_at = ?5,
							start_at = ?6,
							end_at = ?7,
							team_lock_at = ?8,
							grace_hours = ?9,
							has_teams = ?10,
							featured = ?11,
							published = ?12,
							status = ?13,
							rules_json = ?14
						 WHERE id = ?15`,
					)
					.bind(
						nextName,
						nextDescription,
						nextCategory,
						nextTimezone,
						nextRegOpenAt,
						nextStartAt,
						nextEndAt,
						nextTeamLockAt,
						nextGraceHours,
						nextHasTeams,
						nextFeatured,
						nextPublished,
						nextStatus,
						nextRulesJson,
						ev.id,
					),
				prepareAuditInsert(db, {
					eventId: ev.id,
					actor: { id: user.id, role: "admin" },
					action: "update_event",
					targetType: "event",
					targetId: ev.id,
					reason: null,
					result: "updated",
					payload: { changed_keys: changedKeys },
					nowSec: now,
				}),
			]);

			const leaderboardProjectionChanged =
				rulesChanged &&
				body.rules !== undefined &&
				(body.rules.leaderboard.visibility !==
					oldRules.leaderboard.visibility ||
					(body.rules.suspicion?.public_display ?? "badge") !==
						(oldRules.suspicion?.public_display ?? "badge"));

			// Xoá ngay snapshot DO khi gỡ công bố hoặc đổi chế độ hiển thị BXH (`members` <-> `self_only`, `badge` <-> `hidden`)
			// để kết nối WebSocket `/live` không bao giờ nhận bản chụp cũ trong cửa sổ debounce 2s (docs/21 §8 ý 2, BR-25/BR-27).
			if (
				(ev.published === 1 && nextPublished === 0) ||
				leaderboardProjectionChanged
			) {
				await safeInvalidateLeaderboardRoom(c.env.LEADERBOARD, ev.id);
			}

			const scoringRelevantChange =
				rulesChanged ||
				nextStartAt !== ev.start_at ||
				nextEndAt !== ev.end_at ||
				nextTimezone !== ev.timezone ||
				nextGraceHours !== ev.grace_hours;

			if (
				scoringRelevantChange &&
				ev.status !== "finalized" &&
				ev.blocked_at === null
			) {
				const partCountRow = await db
					.prepare(
						"SELECT COUNT(*) AS cnt FROM event_participants WHERE event_id = ?1",
					)
					.bind(ev.id)
					.first<{ cnt: number }>();

				if (Number(partCountRow?.cnt ?? 0) > 0) {
					await reevaluateEvent(c.env, ev.id, {
						nowSec: now,
						forceNotify: true,
						logSink: options.logSink,
					});
					if (options.onLeaderboardChanged) {
						await options.onLeaderboardChanged(c.env, [ev.id]);
					}
				} else if (nextPublished === 1) {
					await notifyEventChanged(c.env, options, ev.id);
				}
			} else if (
				ev.published === 0 &&
				nextPublished === 1 &&
				ev.blocked_at === null
			) {
				await notifyEventChanged(c.env, options, ev.id);
			}

			const detail = await buildAdminEventDetail(db, ev.id, now);
			return c.json(detail);
		},
	);

	events.post("/:id/publish", async (c) => {
		const user = currentAdmin(c);
		const db = c.env.DB;
		const now = nowFn();
		const eventId = parsePositiveIntId(c.req.param("id"), "id");

		const ev = await loadAdminEvent(db, eventId);
		if (ev.blocked_at !== null) {
			throw new AppError("EVENT_LOCKED", 409, "Cannot publish a locked event");
		}
		if (isAdminEventEnded(ev, now)) {
			throw new AppError(
				"EVENT_ENDED",
				409,
				"Cannot publish an event that has already ended",
			);
		}

		const nextStatus = computeInitialPublishStatus(ev.start_at, ev.end_at, now);

		await db.batch([
			db
				.prepare("UPDATE events SET published = 1, status = ?1 WHERE id = ?2")
				.bind(nextStatus, ev.id),
			prepareAuditInsert(db, {
				eventId: ev.id,
				actor: { id: user.id, role: "admin" },
				action: "publish_event",
				targetType: "event",
				targetId: ev.id,
				reason: null,
				result: nextStatus,
				payload: {
					previous_status: ev.status,
					status: nextStatus,
					published: true,
				},
				nowSec: now,
			}),
		]);

		await notifyEventChanged(c.env, options, ev.id);

		const detail = await buildAdminEventDetail(db, ev.id, now);
		return c.json(detail);
	});

	events.post("/:id/unpublish", async (c) => {
		const user = currentAdmin(c);
		const db = c.env.DB;
		const now = nowFn();
		const eventId = parsePositiveIntId(c.req.param("id"), "id");

		const ev = await loadAdminEvent(db, eventId);
		if (ev.status === "finalized") {
			throw new AppError(
				"EVENT_FINALIZED",
				409,
				"Cannot unpublish a finalized event",
			);
		}
		if (ev.blocked_at !== null) {
			throw new AppError(
				"EVENT_LOCKED",
				409,
				"Cannot unpublish a locked event",
			);
		}
		if (isAdminEventEnded(ev, now)) {
			throw new AppError(
				"EVENT_ENDED",
				409,
				"Cannot unpublish an event that has already ended",
			);
		}

		await db.batch([
			db
				.prepare(
					"UPDATE events SET published = 0, status = 'draft' WHERE id = ?1",
				)
				.bind(ev.id),
			prepareAuditInsert(db, {
				eventId: ev.id,
				actor: { id: user.id, role: "admin" },
				action: "unpublish_event",
				targetType: "event",
				targetId: ev.id,
				reason: null,
				result: "draft",
				payload: {
					previous_status: ev.status,
					status: "draft",
					published: false,
				},
				nowSec: now,
			}),
		]);

		await safeInvalidateLeaderboardRoom(c.env.LEADERBOARD, ev.id);

		const detail = await buildAdminEventDetail(db, ev.id, now);
		return c.json(detail);
	});

	events.post("/:id/duplicate", async (c) => {
		const user = currentAdmin(c);
		const db = c.env.DB;
		const now = nowFn();
		const eventId = parsePositiveIntId(c.req.param("id"), "id");

		const ev = await loadAdminEvent(db, eventId);

		const [boardsRes, teamsRes] = await db.batch([
			db.prepare(SNAPSHOT_BOARDS_SQL).bind(ev.id),
			db
				.prepare("SELECT name FROM teams WHERE event_id = ?1 ORDER BY id ASC")
				.bind(ev.id),
		]);

		const sourceBoards = (boardsRes?.results ?? []) as Array<{
			slug: string;
			name: string;
			format: "individual" | "team" | "open";
			sex_filter: "all" | "M" | "F";
			goal_km: number | null;
			goal_days: number | null;
			sort_order: number;
		}>;
		const sourceTeams = (teamsRes?.results ?? []) as Array<{ name: string }>;

		const newName = `${ev.name} (Bản sao)`.slice(0, 120);
		const safeEndAt = Math.max(ev.end_at, ev.start_at);
		let duplicatedId: number | null = null;

		for (let attempt = 0; attempt <= MAX_SLUG_RETRIES; attempt++) {
			const slug = generateEventSlug(newName, options.randomBytes);

			const batchStmts: D1PreparedStatement[] = [
				db
					.prepare(
						`INSERT INTO events (
							slug, name, description, category, timezone,
							registration_open_at, start_at, end_at, team_lock_at,
							grace_hours, has_teams, status, rules_json,
							published, featured, created_at
						) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, 'draft', ?12, 0, 0, ?13)`,
					)
					.bind(
						slug,
						newName,
						ev.description,
						ev.category,
						ev.timezone,
						ev.registration_open_at,
						ev.start_at,
						safeEndAt,
						ev.team_lock_at,
						ev.grace_hours,
						ev.has_teams,
						ev.rules_json,
						now,
					),
			];

			if (sourceBoards.length > 0) {
				for (const b of sourceBoards) {
					batchStmts.push(
						db
							.prepare(
								`INSERT INTO event_boards (
									event_id, slug, name, format, sex_filter, goal_km, goal_days, sort_order
								) VALUES ((SELECT id FROM events WHERE slug = ?1), ?2, ?3, ?4, ?5, ?6, ?7, ?8)`,
							)
							.bind(
								slug,
								b.slug,
								b.name,
								b.format,
								b.sex_filter,
								b.goal_km,
								b.goal_days,
								b.sort_order,
							),
					);
				}
			} else {
				batchStmts.push(
					db
						.prepare(
							`INSERT INTO event_boards (
								event_id, slug, name, format, sex_filter, goal_km, goal_days, sort_order
							) VALUES (
								(SELECT id FROM events WHERE slug = ?1),
								'bang-chung',
								'Bảng chung toàn CLB',
								'open',
								'all',
								NULL,
								NULL,
								0
							)`,
						)
						.bind(slug),
				);
			}

			for (const t of sourceTeams) {
				batchStmts.push(
					db
						.prepare(
							`INSERT INTO teams (event_id, name, captain_user_id, created_at)
							 VALUES ((SELECT id FROM events WHERE slug = ?1), ?2, NULL, ?3)`,
						)
						.bind(slug, t.name, now),
				);
			}

			batchStmts.push(
				prepareAuditInsertBySlug(db, {
					slug,
					actorId: user.id,
					action: "duplicate_event",
					result: "draft",
					payload: {
						source_event_id: ev.id,
						source_slug: ev.slug,
						slug,
					},
					nowSec: now,
				}),
				db.prepare("SELECT id FROM events WHERE slug = ?1").bind(slug),
			);

			try {
				const results = await db.batch(batchStmts);
				const idRes = results[results.length - 1];
				const idRow = (idRes?.results[0] ?? null) as { id: number } | null;
				duplicatedId = idRow ? Number(idRow.id) : null;
				break;
			} catch (err) {
				if (isUniqueSlugError(err) && attempt < MAX_SLUG_RETRIES) {
					continue;
				}
				throw err;
			}
		}

		if (duplicatedId === null) {
			throw new AppError(
				"INTERNAL",
				500,
				"Failed to generate unique slug for duplicated event",
			);
		}

		const detail = await buildAdminEventDetail(db, duplicatedId, now);
		return c.json(detail, 201);
	});

	events.post(
		"/:id/block",
		validateWithReason("json", reasonBodySchema),
		async (c) => {
			const user = currentAdmin(c);
			const db = c.env.DB;
			const now = nowFn();
			const eventId = parsePositiveIntId(c.req.param("id"), "id");
			const body = c.req.valid("json");

			const ev = await loadAdminEvent(db, eventId);
			if (ev.blocked_at !== null) {
				throw new AppError("EVENT_LOCKED", 409, "Event is already locked");
			}
			if (isAdminEventEnded(ev, now)) {
				throw new AppError(
					"EVENT_ENDED",
					409,
					"Cannot lock an event that has already ended",
				);
			}

			await db.batch([
				db
					.prepare(
						"UPDATE events SET blocked_at = ?1, blocked_by = ?2, blocked_reason = ?3 WHERE id = ?4",
					)
					.bind(now, user.id, body.reason, ev.id),
				prepareAuditInsert(db, {
					eventId: ev.id,
					actor: { id: user.id, role: "admin" },
					action: "block_event",
					targetType: "event",
					targetId: ev.id,
					reason: body.reason,
					result: "blocked",
					payload: { previous_status: ev.status },
					nowSec: now,
				}),
			]);

			const detail = await buildAdminEventDetail(db, ev.id, now);
			return c.json(detail);
		},
	);

	events.post(
		"/:id/unblock",
		validateWithReason("json", reasonBodySchema),
		async (c) => {
			const user = currentAdmin(c);
			const db = c.env.DB;
			const now = nowFn();
			const eventId = parsePositiveIntId(c.req.param("id"), "id");
			const body = c.req.valid("json");

			const ev = await loadAdminEvent(db, eventId);
			if (ev.blocked_at === null) {
				throw new AppError(
					"VALIDATION_ERROR",
					400,
					"Event is not currently locked",
				);
			}

			const nextStatus: EventStatus =
				ev.published === 0
					? "draft"
					: ev.status === "finalized" || ev.status === "awaiting_finalize"
						? ev.status
						: computePublishedStatus(
								ev.start_at,
								ev.end_at,
								ev.grace_hours,
								now,
							);

			await db.batch([
				db
					.prepare(
						"UPDATE events SET blocked_at = NULL, blocked_by = NULL, blocked_reason = NULL, status = ?1 WHERE id = ?2",
					)
					.bind(nextStatus, ev.id),
				prepareAuditInsert(db, {
					eventId: ev.id,
					actor: { id: user.id, role: "admin" },
					action: "unblock_event",
					targetType: "event",
					targetId: ev.id,
					reason: body.reason,
					result: nextStatus,
					payload: {
						previous_blocked_at: ev.blocked_at,
						status: nextStatus,
					},
					nowSec: now,
				}),
			]);

			await reevaluateEvent(c.env, ev.id, {
				nowSec: now,
				forceNotify: true,
				logSink: options.logSink,
			});
			if (options.onLeaderboardChanged) {
				await options.onLeaderboardChanged(c.env, [ev.id]);
			}

			const detail = await buildAdminEventDetail(db, ev.id, now);
			return c.json(detail);
		},
	);

	events.post(
		"/:id/end-now",
		validateWithReason("json", reasonBodySchema),
		async (c) => {
			const user = currentAdmin(c);
			const db = c.env.DB;
			const now = nowFn();
			const eventId = parsePositiveIntId(c.req.param("id"), "id");
			const body = c.req.valid("json");

			const ev = await loadAdminEvent(db, eventId);
			if (ev.blocked_at !== null) {
				throw new AppError(
					"EVENT_LOCKED",
					409,
					"Cannot end a locked event early",
				);
			}
			if (ev.ended_early_at !== null || isAdminEventEnded(ev, now)) {
				throw new AppError("EVENT_ENDED", 409, "Event has already ended");
			}

			const nextEndedStatus: EventStatus =
				ev.grace_hours > 0 ? "grace" : "awaiting_finalize";

			await db.batch([
				db
					.prepare(
						"UPDATE events SET end_at = ?1, ended_early_at = ?1, status = ?2 WHERE id = ?3",
					)
					.bind(now, nextEndedStatus, ev.id),
				prepareAuditInsert(db, {
					eventId: ev.id,
					actor: { id: user.id, role: "admin" },
					action: "end_event_early",
					targetType: "event",
					targetId: ev.id,
					reason: body.reason,
					result: nextEndedStatus,
					payload: {
						previous_end_at: ev.end_at,
						ended_early_at: now,
						status: nextEndedStatus,
					},
					nowSec: now,
				}),
			]);

			await notifyEventChanged(c.env, options, ev.id);

			const detail = await buildAdminEventDetail(db, ev.id, now);
			return c.json(detail);
		},
	);

	events.put(
		"/:id/participants/:userId",
		validateWithReason("json", adminParticipantUpdateSchema),
		async (c) => {
			const user = currentAdmin(c);
			const db = c.env.DB;
			const now = nowFn();
			const eventId = parsePositiveIntId(c.req.param("id"), "id");
			const targetUserId = parsePositiveIntId(c.req.param("userId"), "userId");
			const body = c.req.valid("json");

			const ev = await loadAdminEvent(db, eventId);
			if (ev.status === "finalized") {
				throw new AppError(
					"EVENT_FINALIZED",
					409,
					"Cannot modify participants of a finalized event",
				);
			}

			const existingParticipant = await db
				.prepare(
					"SELECT user_id, team_id FROM event_participants WHERE event_id = ?1 AND user_id = ?2",
				)
				.bind(ev.id, targetUserId)
				.first<{ user_id: number; team_id: number | null }>();

			if (!existingParticipant) {
				throw new AppError(
					"NOT_FOUND",
					404,
					"Participant not found in this event",
				);
			}

			if (body.remove === true) {
				// Gỡ VĐV sẽ xoá `activity_results` kèm quyết định override → chặn khi giải đã bắt đầu (BR-39).
				if (now >= ev.start_at) {
					const overrides = await db
						.prepare(
							"SELECT COUNT(*) AS cnt FROM activity_results WHERE event_id = ?1 AND user_id = ?2 AND override_status IS NOT NULL",
						)
						.bind(ev.id, targetUserId)
						.first<{ cnt: number }>();
					if (Number(overrides?.cnt ?? 0) > 0) {
						throw new AppError(
							"HAS_OVERRIDES",
							409,
							"Participant has admin override decisions and cannot be removed",
						);
					}
				}

				await db.batch([
					db
						.prepare(
							"DELETE FROM event_participants WHERE event_id = ?1 AND user_id = ?2",
						)
						.bind(ev.id, targetUserId),
					prepareAuditInsert(db, {
						eventId: ev.id,
						actor: { id: user.id, role: "admin" },
						action: "remove_participant",
						targetType: "user",
						targetId: targetUserId,
						reason: body.reason,
						result: "removed",
						payload: {
							previous_team_id: existingParticipant.team_id,
						},
						nowSec: now,
					}),
				]);

				await evaluateUser(db, ev.id, targetUserId, now);
				await notifyEventChanged(c.env, options, ev.id, [targetUserId]);

				return c.json(
					participantUpdateResponseSchema.parse({
						event_id: ev.id,
						user_id: targetUserId,
						removed: true,
						team_id: null,
					}),
				);
			}

			const nextTeamId = body.team_id ?? null;
			if (nextTeamId !== null) {
				const teamRow = await db
					.prepare("SELECT id FROM teams WHERE id = ?1 AND event_id = ?2")
					.bind(nextTeamId, ev.id)
					.first<{ id: number }>();
				if (!teamRow) {
					throw new AppError(
						"VALIDATION_ERROR",
						400,
						"team_id does not belong to this event",
					);
				}
			}

			await db.batch([
				db
					.prepare(
						"UPDATE event_participants SET team_id = ?1 WHERE event_id = ?2 AND user_id = ?3",
					)
					.bind(nextTeamId, ev.id, targetUserId),
				prepareAuditInsert(db, {
					eventId: ev.id,
					actor: { id: user.id, role: "admin" },
					action: "admin_change_team",
					targetType: "user",
					targetId: targetUserId,
					reason: body.reason,
					result: nextTeamId !== null ? String(nextTeamId) : "unassigned",
					payload: {
						previous_team_id: existingParticipant.team_id,
						team_id: nextTeamId,
					},
					nowSec: now,
				}),
			]);

			await evaluateUser(db, ev.id, targetUserId, now);
			await notifyEventChanged(c.env, options, ev.id, [targetUserId]);

			return c.json(
				participantUpdateResponseSchema.parse({
					event_id: ev.id,
					user_id: targetUserId,
					removed: false,
					team_id: nextTeamId,
				}),
			);
		},
	);

	events.post(
		"/:id/reevaluate",
		validateWithReason("json", reasonBodySchema),
		async (c) => {
			const user = currentAdmin(c);
			const db = c.env.DB;
			const now = nowFn();
			const eventId = parsePositiveIntId(c.req.param("id"), "id");
			const body = c.req.valid("json");

			const ev = await loadAdminEvent(db, eventId);
			if (ev.status === "finalized") {
				throw new AppError(
					"EVENT_FINALIZED",
					409,
					"Cannot reevaluate a finalized event",
				);
			}

			// Ghi audit trước khi chạy theo T4.6
			await db.batch([
				prepareAuditInsert(db, {
					eventId: ev.id,
					actor: { id: user.id, role: "admin" },
					action: "reevaluate_event",
					targetType: "event",
					targetId: ev.id,
					reason: body.reason,
					result: "reevaluated",
					payload: null,
					nowSec: now,
				}),
			]);

			const res = await reevaluateEvent(c.env, ev.id, {
				nowSec: now,
				forceNotify: true,
				logSink: options.logSink,
			});
			if (options.onLeaderboardChanged) {
				await options.onLeaderboardChanged(c.env, [ev.id]);
			}

			return c.json(
				reevaluateEventResponseSchema.parse({
					event_id: ev.id,
					evaluated_count: res.evaluatedCount,
					rows_written: res.rowsWritten,
				}),
			);
		},
	);

	events.post(
		"/:id/finalize",
		validateWithReason("json", reasonBodySchema),
		async (c) => {
			const user = currentAdmin(c);
			const db = c.env.DB;
			const now = nowFn();
			const eventId = parsePositiveIntId(c.req.param("id"), "id");
			const body = c.req.valid("json");

			const ev = await loadAdminEvent(db, eventId);
			if (ev.status !== "awaiting_finalize") {
				throw new AppError(
					"EVENT_NOT_FINALIZABLE",
					409,
					"Event must be in 'awaiting_finalize' status to finalize",
				);
			}

			const reviewRow = await db
				.prepare(REVIEW_QUEUE_COUNT_SQL)
				.bind(ev.id)
				.first<{ cnt: number }>();

			if (Number(reviewRow?.cnt ?? 0) > 0) {
				throw new AppError(
					"REVIEW_QUEUE_NOT_EMPTY",
					409,
					"Cannot finalize event while review queue has pending activities",
				);
			}

			await db.batch([
				db
					.prepare(
						"UPDATE events SET status = 'finalized', finalized_at = ?1 WHERE id = ?2",
					)
					.bind(now, ev.id),
				prepareAuditInsert(db, {
					eventId: ev.id,
					actor: { id: user.id, role: "admin" },
					action: "finalize_event",
					targetType: "event",
					targetId: ev.id,
					reason: body.reason,
					result: "finalized",
					payload: {
						previous_status: ev.status,
						finalized_at: now,
					},
					nowSec: now,
				}),
			]);

			const detail = await buildAdminEventDetail(db, ev.id, now);
			return c.json(detail);
		},
	);

	events.post(
		"/:id/unfinalize",
		validateWithReason("json", reasonBodySchema),
		async (c) => {
			const user = currentAdmin(c);
			const db = c.env.DB;
			const now = nowFn();
			const eventId = parsePositiveIntId(c.req.param("id"), "id");
			const body = c.req.valid("json");

			const ev = await loadAdminEvent(db, eventId);
			if (ev.status !== "finalized") {
				throw new AppError(
					"EVENT_NOT_FINALIZABLE",
					409,
					"Event must be in 'finalized' status to unfinalize",
				);
			}

			await db.batch([
				db
					.prepare(
						"UPDATE events SET status = 'awaiting_finalize', finalized_at = NULL WHERE id = ?1",
					)
					.bind(ev.id),
				prepareAuditInsert(db, {
					eventId: ev.id,
					actor: { id: user.id, role: "admin" },
					action: "unfinalize_event",
					targetType: "event",
					targetId: ev.id,
					reason: body.reason,
					result: "awaiting_finalize",
					payload: {
						previous_finalized_at: ev.finalized_at,
					},
					nowSec: now,
				}),
			]);

			await reevaluateEvent(c.env, ev.id, {
				nowSec: now,
				forceNotify: true,
				logSink: options.logSink,
			});
			if (options.onLeaderboardChanged) {
				await options.onLeaderboardChanged(c.env, [ev.id]);
			}

			const detail = await buildAdminEventDetail(db, ev.id, now);
			return c.json(detail);
		},
	);

	return events;
}
