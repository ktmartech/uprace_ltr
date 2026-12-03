import { AppError } from "@shared/errors";
import {
	type LeaderboardResponse,
	leaderboardQuerySchema,
	leaderboardResponseSchema,
	type TeamDetailResponse,
	teamDetailResponseSchema,
} from "@shared/leaderboard";
import {
	type BackfillStatus,
	type DailyProgressPoint,
	type MyEventBlockBanner,
	type MyProgress,
	myProgressSchema,
} from "@shared/me";
import {
	extractEnabledSportTypes,
	parseRules,
	type Rules,
} from "@shared/rules";
import { type Context, Hono, type MiddlewareHandler } from "hono";
import type { z } from "zod";
import { type AuthUser, requireAuth } from "../auth/session";
import {
	getLeaderboardRoomStub,
	type SnapshotEndpointResponse,
} from "../do/leaderboard-room";
import type { AppEnvConfig } from "../middleware/common";
import { requireConsent } from "../middleware/consent";
import { validateRequest } from "../middleware/validate";
import { localDate } from "../rules/evaluate";
import {
	findActiveUserBlock,
	loadVisibleEvent,
} from "../services/event-access";
import {
	type LeaderboardViewer,
	projectIndividualLeaderboard,
	projectTeamLeaderboard,
	queryDailyLeaderboard,
	queryEventBoardsD1,
	queryIndividualLeaderboardD1,
	queryTeamDetail,
	queryTeamLeaderboardD1,
	resolveEffectiveBoards,
	roundKm,
} from "../services/leaderboard";

export interface LeaderboardRouteOptions {
	/** Thời gian hiện tại (epoch giây); mặc định `Math.floor(Date.now() / 1000)`. */
	now?: () => number;
}

const DAILY_PROGRESS_WINDOW_DAYS = 14;
const POSITIVE_INT_PARAM_RE = /^[1-9]\d*$/;

interface ParticipantTeamDbRow {
	user_id: number;
	team_id: number | null;
	team_name: string | null;
}

interface MeStatsDbRow {
	points_km: number;
	total_km: number;
	valid_days: number;
	valid_activities: number;
	finished: number;
	blocked: number;
	reached_at: number | null;
}

interface MeRankDbRow {
	rank: number;
}

interface MeReviewCountDbRow {
	review_count: number;
}

interface MeBackfillDbRow {
	status: BackfillStatus;
}

interface MeDailyPointsDbRow {
	date: string;
	points_km: number;
}

interface MeStravaKmDbRow {
	strava_km: number | null;
}

const ME_PARTICIPANT_SQL = `
SELECT
	ep.user_id,
	t.id AS team_id,
	t.name AS team_name
FROM event_participants ep
LEFT JOIN teams t ON t.id = ep.team_id AND t.event_id = ep.event_id
WHERE ep.event_id = ?1 AND ep.user_id = ?2
`;

const ME_STATS_SQL = `
SELECT
	ROUND(points_km, 3) AS points_km,
	ROUND(total_km, 3) AS total_km,
	valid_days,
	valid_activities,
	finished,
	blocked,
	reached_at
FROM user_event_stats
WHERE event_id = ?1 AND user_id = ?2
`;

/**
 * Tính hạng `RANK()` chuẩn của `user_id = ?2` trong `event_id = ?1` theo đúng BR-12, BR-15, BR-19:
 * `1 + COUNT(*)` số VĐV không bị chặn (và chưa `revoked` nếu giải chưa chốt) xếp строго trên
 * bộ khoá `(ROUND(points_km, 3) DESC, valid_days DESC, reached_at IS NULL ASC, reached_at ASC)`.
 */
const ME_TRUE_RANK_SQL = `
WITH active_blocks AS MATERIALIZED (
	SELECT ub.user_id
	FROM user_blocks ub
	WHERE ?3 = 0
		AND ub.event_id = ?1
		AND ub.status = 'active'
		AND (ub.expires_at IS NULL OR ub.expires_at > ?4)
	UNION
	SELECT ub.user_id
	FROM user_blocks ub
	WHERE ?3 = 0
		AND ub.event_id IS NULL
		AND ub.status = 'active'
		AND (ub.expires_at IS NULL OR ub.expires_at > ?4)
),
me AS MATERIALIZED (
	SELECT
		ROUND(COALESCE(MAX(points_km), 0), 3) AS points_km,
		COALESCE(MAX(valid_days), 0) AS valid_days,
		MAX(reached_at) AS reached_at
	FROM user_event_stats
	WHERE event_id = ?1 AND user_id = ?2
)
SELECT 1 + COUNT(*) AS rank
FROM me
CROSS JOIN user_event_stats ues INDEXED BY idx_stats_rank
JOIN users u ON u.id = ues.user_id
LEFT JOIN active_blocks ab ON ab.user_id = ues.user_id
WHERE ues.event_id = ?1
	AND ues.points_km > me.points_km - 0.001
	AND ues.user_id != ?2
	AND ues.blocked = 0
	AND ab.user_id IS NULL
	AND (
		ROUND(ues.points_km, 3) > me.points_km
		OR (
			ROUND(ues.points_km, 3) = me.points_km
			AND ues.valid_days > me.valid_days
		)
		OR (
			ROUND(ues.points_km, 3) = me.points_km
			AND ues.valid_days = me.valid_days
			AND ues.reached_at IS NOT NULL
			AND (me.reached_at IS NULL OR ues.reached_at < me.reached_at)
		)
	)
	AND (?3 = 1 OR (
		u.status != 'revoked'
		AND u.strava_athlete_hash IS NULL
	))
`;

const ME_REVIEW_COUNT_SQL = `
SELECT COUNT(*) AS review_count
FROM activity_results ar
JOIN activities a ON a.id = ar.activity_id
WHERE ar.event_id = ?1
	AND ar.user_id = ?2
	AND ar.final_status = 'review'
	AND a.deleted_at IS NULL
`;

const ME_BACKFILL_STATUS_SQL = `
SELECT status
FROM backfill_jobs
WHERE user_id = ?1
`;

const ME_DAILY_WINDOW_SQL = `
SELECT
	ar.local_date AS date,
	ROUND(COALESCE(SUM(ar.points_km), 0), 3) AS points_km
FROM activity_results ar
JOIN activities a ON a.id = ar.activity_id
WHERE ar.event_id = ?1
	AND ar.user_id = ?2
	AND ar.final_status = 'valid'
	AND ar.local_date >= ?3
	AND ar.local_date <= ?4
	AND a.deleted_at IS NULL
GROUP BY ar.local_date
`;

const MAX_DIRECT_SPORT_BINDS = 90;

/**
 * Tính tổng km trên Strava cùng môn trong cửa sổ sự kiện của chính VĐV (`GET /api/events/:slug/me`, T5.1).
 * Luôn đi qua `idx_activities_user_start(user_id, start_at)`, 0 quét toàn bảng, giữ ≤ 93 biến bind D1.
 */
export function buildMeStravaKmSql(sportCount: number): string {
	const sportClause =
		sportCount <= MAX_DIRECT_SPORT_BINDS
			? `a.sport_type IN (${Array.from(
					{ length: sportCount },
					(_, idx) => `?${idx + 4}`,
				).join(", ")})`
			: "a.sport_type IN (SELECT value FROM json_each(?4))";
	return `
SELECT COALESCE(SUM(MAX(a.distance_m, 0)), 0) / 1000.0 AS strava_km
FROM activities a INDEXED BY idx_activities_user_start
WHERE a.user_id = ?1
	AND a.start_at >= ?2
	AND a.start_at <= ?3
	AND a.deleted_at IS NULL
	AND ${sportClause}
`;
}

function bindSportTypesArgs(enabledSports: readonly string[]): string[] {
	return enabledSports.length <= MAX_DIRECT_SPORT_BINDS
		? [...enabledSports]
		: [JSON.stringify(enabledSports)];
}

const noStoreHeader: MiddlewareHandler<AppEnvConfig> = async (c, next) => {
	c.header("Cache-Control", "private, no-store");
	await next();
};

const leaderboardGuard = [noStoreHeader, requireAuth, requireConsent] as const;

function currentUser(c: Context<AppEnvConfig>): AuthUser {
	const user = c.get("user");
	if (!user) {
		throw new AppError("UNAUTHENTICATED", 401, "Authentication required");
	}
	return user;
}

function parseStoredRules(rawRulesJson: string): Rules {
	try {
		return parseRules(rawRulesJson);
	} catch {
		throw new AppError(
			"INTERNAL",
			500,
			"Leaderboard response projection failed",
		);
	}
}

function formatDateInTimezone(epochSeconds: number, timezone: string): string {
	try {
		return localDate(epochSeconds, timezone);
	} catch {
		throw new AppError("INTERNAL", 500, "Invalid event timezone configuration");
	}
}

function shiftIsoDate(isoDate: string, deltaDays: number): string {
	const parts = isoDate.split("-");
	const year = Number(parts[0]);
	const month = Number(parts[1]);
	const day = Number(parts[2]);
	const utcMs = Date.UTC(year, month - 1, day + deltaDays);
	return new Date(utcMs).toISOString().slice(0, 10);
}

function build14DayWindowDates(refDate: string): string[] {
	const dates: string[] = [];
	for (let offset = -(DAILY_PROGRESS_WINDOW_DAYS - 1); offset <= 0; offset++) {
		dates.push(shiftIsoDate(refDate, offset));
	}
	return dates;
}

function parsePositiveSafeIntParam(
	raw: string | undefined,
	paramName: string,
): number {
	if (typeof raw !== "string" || !POSITIVE_INT_PARAM_RE.test(raw)) {
		throw new AppError(
			"VALIDATION_ERROR",
			400,
			`${paramName}: Must be a positive integer`,
		);
	}
	const parsed = Number(raw);
	if (!Number.isSafeInteger(parsed) || parsed <= 0) {
		throw new AppError(
			"VALIDATION_ERROR",
			400,
			`${paramName}: Must be a positive safe integer`,
		);
	}
	return parsed;
}

function isValidSnapshotResponse(
	raw: unknown,
	expectedEventId: number,
): raw is SnapshotEndpointResponse {
	if (typeof raw !== "object" || raw === null) {
		return false;
	}
	const record = raw as Record<string, unknown>;
	if (
		typeof record.version !== "number" ||
		!Number.isInteger(record.version) ||
		record.version < 0
	) {
		return false;
	}
	if (typeof record.snapshot !== "object" || record.snapshot === null) {
		return false;
	}
	const snap = record.snapshot as Record<string, unknown>;
	return (
		snap.event_id === expectedEventId &&
		typeof snap.event_slug === "string" &&
		typeof snap.updated_at === "number" &&
		(snap.visibility === "members" || snap.visibility === "self_only") &&
		(snap.public_display === "badge" || snap.public_display === "hidden") &&
		typeof snap.total_km_event === "number" &&
		Array.isArray(snap.individuals) &&
		Array.isArray(snap.teams) &&
		(snap.boards === undefined || Array.isArray(snap.boards))
	);
}

function logDoFallbackWarning(
	eventId: number,
	reason: "binding_missing" | "non_200" | "invalid_payload" | "rpc_error",
): void {
	console.warn(
		JSON.stringify({
			level: "warn",
			event: "leaderboard_do_fallback",
			eventId,
			reason,
		}),
	);
}

async function readRoomSnapshot(
	namespace: DurableObjectNamespace | undefined,
	eventId: number,
): Promise<SnapshotEndpointResponse | null> {
	if (!namespace) {
		logDoFallbackWarning(eventId, "binding_missing");
		return null;
	}

	let res: Response;
	try {
		const stub = getLeaderboardRoomStub(namespace, eventId);
		res = await stub.fetch(`https://do.internal/snapshot?event_id=${eventId}`);
	} catch {
		logDoFallbackWarning(eventId, "rpc_error");
		return null;
	}

	if (res.status !== 200) {
		logDoFallbackWarning(eventId, "non_200");
		return null;
	}

	let rawBody: unknown;
	try {
		rawBody = await res.json();
	} catch {
		logDoFallbackWarning(eventId, "invalid_payload");
		return null;
	}

	if (!isValidSnapshotResponse(rawBody, eventId)) {
		logDoFallbackWarning(eventId, "invalid_payload");
		return null;
	}

	return rawBody;
}

function respondProjectedJson<T>(
	c: Context<AppEnvConfig>,
	schema: z.ZodType<T>,
	payload: unknown,
) {
	const parsed = schema.safeParse(payload);
	if (!parsed.success) {
		throw new AppError(
			"INTERNAL",
			500,
			"Leaderboard response projection failed",
		);
	}
	c.header("Cache-Control", "private, no-store");
	return c.json(parsed.data);
}

/**
 * Router cho BXH, chi tiết đội và tiến độ cá nhân (`T3.6`, mount tại `/api/events`):
 * - `GET /:slug/leaderboard`
 * - `GET /:slug/teams/:id`
 * - `GET /:slug/me`
 */
export function createLeaderboardRoutes(
	options: LeaderboardRouteOptions = {},
): Hono<AppEnvConfig> {
	const routes = new Hono<AppEnvConfig>();
	const nowFn = options.now ?? (() => Math.floor(Date.now() / 1000));

	routes.get(
		"/:slug/leaderboard",
		...leaderboardGuard,
		validateRequest("query", leaderboardQuerySchema),
		async (c) => {
			const user = currentUser(c);
			const query = c.req.valid("query");
			const db = c.env.DB;
			const nowSec = nowFn();

			const event = await loadVisibleEvent(db, c.req.param("slug"), user);
			const rules = parseStoredRules(event.rules_json);

			const viewer: LeaderboardViewer = { id: user.id, role: user.role };

			if (query.board !== undefined) {
				const canUseRoomSnapshot =
					event.published === 1 && event.status !== "draft";
				const roomSnapshot = canUseRoomSnapshot
					? await readRoomSnapshot(c.env.LEADERBOARD, event.id)
					: null;

				if (
					roomSnapshot !== null &&
					Array.isArray(roomSnapshot.snapshot.boards)
				) {
					const effectiveBoards = resolveEffectiveBoards(
						roomSnapshot.snapshot.boards,
					);
					const board = effectiveBoards.find((b) => b.slug === query.board);
					if (!board) {
						throw new AppError("NOT_FOUND", 404, "Board not found");
					}

					try {
						const effectiveSnapshot = {
							...roomSnapshot.snapshot,
							visibility: rules.leaderboard.visibility,
							public_display: rules.suspicion?.public_display ?? "badge",
						};
						const projected: LeaderboardResponse =
							board.format === "team"
								? projectTeamLeaderboard(effectiveSnapshot, {
										sort: query.sort,
										viewer,
										version: roomSnapshot.version,
									})
								: projectIndividualLeaderboard(effectiveSnapshot, {
										sex:
											board.sex_filter === "all" ? undefined : board.sex_filter,
										team: query.team,
										q: query.q,
										viewer,
										version: roomSnapshot.version,
										finishPolicy: {
											rulesFinish: rules.finish,
											boardGoalKm: board.goal_km,
											boardGoalDays: board.goal_days,
										},
									});
						return respondProjectedJson(
							c,
							leaderboardResponseSchema,
							projected,
						);
					} catch (err) {
						if (err instanceof AppError) {
							throw err;
						}
						logDoFallbackWarning(event.id, "invalid_payload");
					}
				}

				const dbBoards = await queryEventBoardsD1(db, event.id);
				const board = resolveEffectiveBoards(dbBoards).find(
					(b) => b.slug === query.board,
				);
				if (!board) {
					throw new AppError("NOT_FOUND", 404, "Board not found");
				}

				const boardFallback: LeaderboardResponse =
					board.format === "team"
						? await queryTeamLeaderboardD1(db, event, {
								sort: query.sort,
								viewer,
								version: 0,
								nowSec,
							})
						: await queryIndividualLeaderboardD1(db, event, {
								sex: board.sex_filter === "all" ? undefined : board.sex_filter,
								team: query.team,
								q: query.q,
								viewer,
								version: 0,
								nowSec,
								finishPolicy: {
									rulesFinish: rules.finish,
									boardGoalKm: board.goal_km,
									boardGoalDays: board.goal_days,
								},
							});

				return respondProjectedJson(
					c,
					leaderboardResponseSchema,
					boardFallback,
				);
			}

			if (query.type === "daily") {
				const date = query.date ?? formatDateInTimezone(nowSec, event.timezone);
				const dailyPayload: LeaderboardResponse = await queryDailyLeaderboard(
					db,
					event,
					date,
					{
						sex: query.sex,
						team: query.team,
						q: query.q,
						viewer,
						version: 0,
						nowSec,
					},
				);
				return respondProjectedJson(c, leaderboardResponseSchema, dailyPayload);
			}

			const canUseRoomSnapshot =
				event.published === 1 && event.status !== "draft";
			const roomSnapshot = canUseRoomSnapshot
				? await readRoomSnapshot(c.env.LEADERBOARD, event.id)
				: null;

			if (roomSnapshot !== null) {
				try {
					const effectiveSnapshot = {
						...roomSnapshot.snapshot,
						visibility: rules.leaderboard.visibility,
						public_display: rules.suspicion?.public_display ?? "badge",
					};
					const projected: LeaderboardResponse =
						query.type === "individual"
							? projectIndividualLeaderboard(effectiveSnapshot, {
									sex: query.sex,
									team: query.team,
									q: query.q,
									viewer,
									version: roomSnapshot.version,
								})
							: projectTeamLeaderboard(effectiveSnapshot, {
									sort: query.sort,
									viewer,
									version: roomSnapshot.version,
								});
					return respondProjectedJson(c, leaderboardResponseSchema, projected);
				} catch {
					logDoFallbackWarning(event.id, "invalid_payload");
				}
			}

			const fallbackPayload: LeaderboardResponse =
				query.type === "individual"
					? await queryIndividualLeaderboardD1(db, event, {
							sex: query.sex,
							team: query.team,
							q: query.q,
							viewer,
							version: 0,
							nowSec,
						})
					: await queryTeamLeaderboardD1(db, event, {
							sort: query.sort,
							viewer,
							version: 0,
							nowSec,
						});

			return respondProjectedJson(
				c,
				leaderboardResponseSchema,
				fallbackPayload,
			);
		},
	);

	routes.get("/:slug/teams/:id", ...leaderboardGuard, async (c) => {
		const user = currentUser(c);
		const teamId = parsePositiveSafeIntParam(c.req.param("id"), "id");
		const db = c.env.DB;
		const nowSec = nowFn();

		const event = await loadVisibleEvent(db, c.req.param("slug"), user);
		parseStoredRules(event.rules_json);

		if (event.has_teams === 0) {
			throw new AppError("NOT_FOUND", 404, "Team not found");
		}

		const detail: TeamDetailResponse | null = await queryTeamDetail(
			db,
			event,
			teamId,
			{
				viewer: { id: user.id, role: user.role },
				nowSec,
			},
		);

		if (detail === null) {
			throw new AppError("NOT_FOUND", 404, "Team not found");
		}

		return respondProjectedJson(c, teamDetailResponseSchema, detail);
	});

	routes.get("/:slug/me", ...leaderboardGuard, async (c) => {
		const user = currentUser(c);
		const db = c.env.DB;
		const nowSec = nowFn();

		const event = await loadVisibleEvent(db, c.req.param("slug"), user);
		const rules = parseStoredRules(event.rules_json);
		const isFinalized = event.status === "finalized" ? 1 : 0;

		const [activeBlock, participant] = await Promise.all([
			findActiveUserBlock(db, user.id, event.id, nowSec),
			db
				.prepare(ME_PARTICIPANT_SQL)
				.bind(event.id, user.id)
				.first<ParticipantTeamDbRow>(),
		]);

		const liveBlockBanner: MyEventBlockBanner | null = activeBlock
			? {
					reason_public: activeBlock.reason_public,
					expires_at: activeBlock.expires_at,
				}
			: null;

		if (!participant) {
			const notJoinedPayload: MyProgress = {
				joined: false,
				blocked: isFinalized === 1 ? null : liveBlockBanner,
			};
			return respondProjectedJson(c, myProgressSchema, notJoinedPayload);
		}

		const todayInEventTz = formatDateInTimezone(nowSec, event.timezone);
		const endDateInEventTz = formatDateInTimezone(event.end_at, event.timezone);
		const refDate =
			todayInEventTz.localeCompare(endDateInEventTz) <= 0
				? todayInEventTz
				: endDateInEventTz;
		const windowDates = build14DayWindowDates(refDate);
		const windowStart = windowDates[0] ?? refDate;
		const windowEnd = windowDates[windowDates.length - 1] ?? refDate;

		const enabledSports = extractEnabledSportTypes(rules);
		const batchStmts: D1PreparedStatement[] = [
			db.prepare(ME_STATS_SQL).bind(event.id, user.id),
			db.prepare(ME_TRUE_RANK_SQL).bind(event.id, user.id, isFinalized, nowSec),
			db.prepare(ME_REVIEW_COUNT_SQL).bind(event.id, user.id),
			db.prepare(ME_BACKFILL_STATUS_SQL).bind(user.id),
			db
				.prepare(ME_DAILY_WINDOW_SQL)
				.bind(event.id, user.id, windowStart, windowEnd),
		];
		if (enabledSports.length > 0) {
			batchStmts.push(
				db
					.prepare(buildMeStravaKmSql(enabledSports.length))
					.bind(
						user.id,
						event.start_at,
						event.end_at,
						...bindSportTypesArgs(enabledSports),
					),
			);
		}

		const [statsRes, rankRes, reviewRes, backfillRes, dailyRes, stravaKmRes] =
			await db.batch(batchStmts);

		const statsRow = (statsRes?.results[0] ?? null) as MeStatsDbRow | null;
		const rankRow = (rankRes?.results[0] ?? null) as MeRankDbRow | null;
		const reviewRow = (reviewRes?.results[0] ??
			null) as MeReviewCountDbRow | null;
		const backfillRow = (backfillRes?.results[0] ??
			null) as MeBackfillDbRow | null;
		const dailyRows = (dailyRes?.results ?? []) as MeDailyPointsDbRow[];
		const stravaKmRow = (stravaKmRes?.results[0] ??
			null) as MeStravaKmDbRow | null;

		// BR-15: giải đã chốt (`isFinalized === 1`) giữ nguyên trạng thái `statsRow.blocked` lúc chốt, không để `user_blocks` mới phát sinh sau chốt làm mất hạng cũ
		const isBlocked =
			isFinalized === 1
				? statsRow?.blocked === 1
				: liveBlockBanner !== null || statsRow?.blocked === 1;
		const effectiveBlockBanner: MyEventBlockBanner | null =
			isFinalized === 1
				? isBlocked
					? liveBlockBanner
					: null
				: liveBlockBanner;
		const pointsByDate = new Map<string, number>();
		for (const row of dailyRows) {
			pointsByDate.set(row.date, roundKm(Number(row.points_km ?? 0)));
		}

		const daily: DailyProgressPoint[] = windowDates.map((date) => ({
			date,
			points_km: pointsByDate.get(date) ?? 0,
		}));

		const rawTargetKm = user.sex
			? (rules.finish.min_km[user.sex] ?? rules.finish.min_km.default)
			: rules.finish.min_km.default;

		const joinedPayload: MyProgress = {
			joined: true,
			team_id: event.has_teams === 1 ? (participant.team_id ?? null) : null,
			team_name: event.has_teams === 1 ? (participant.team_name ?? null) : null,
			points_km: roundKm(Number(statsRow?.points_km ?? 0)),
			total_km: roundKm(Number(statsRow?.total_km ?? 0)),
			strava_km: Math.max(0, roundKm(Number(stravaKmRow?.strava_km ?? 0))),
			valid_days: Number(statsRow?.valid_days ?? 0),
			valid_activities: Number(statsRow?.valid_activities ?? 0),
			review_activities: Number(reviewRow?.review_count ?? 0),
			target_km: roundKm(rawTargetKm),
			target_days: rules.finish.min_days,
			km_basis: rules.finish.km_basis,
			rank: isBlocked ? null : Number(rankRow?.rank ?? 1),
			finished: isBlocked ? false : statsRow?.finished === 1,
			blocked: effectiveBlockBanner,
			backfill_status: backfillRow?.status ?? null,
			daily,
		};

		return respondProjectedJson(c, myProgressSchema, joinedPayload);
	});

	return routes;
}
