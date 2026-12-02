import {
	type ActivityLogAdminRow,
	type ActivityLogMemberRow,
	type ActivityLogResponse,
	type ActivityLogRow,
	activityLogAdminRowSchema,
	activityLogMemberRowSchema,
	activityLogQuerySchema,
	activityLogResponseSchema,
} from "@shared/activities";
import { AppError } from "@shared/errors";
import type { MyActivityReason, MyActivityStatus } from "@shared/me";
import { parseRules, type Rules } from "@shared/rules";
import { Hono } from "hono";
import { decrypt, encrypt } from "../auth/crypto";
import { requireAuth } from "../auth/session";
import type { AppEnvConfig } from "../middleware/common";
import { requireConsent } from "../middleware/consent";
import { validateRequest } from "../middleware/validate";
import { formatMultiplierLabelVi, resolveReason } from "../rules/reasons";
import { loadVisibleEvent } from "../services/event-access";
import { enforceUserRateLimit, RateLimitError } from "../services/rate-limit";
import { parseActivitiesCursor } from "./me-activities";

export const CLUB_ACTIVITIES_RATE_LIMIT_PER_MIN = 60;
export const CLUB_ACTIVITIES_RATE_LIMIT_SCOPE = "club_activities";

export interface EventActivitiesRouteOptions {
	/** Thời gian hiện tại (epoch giây); mặc định `Math.floor(Date.now() / 1000)`. */
	now?: () => number;
	/** Giới hạn request/phút/user cho nhật ký CLB; mặc định `60`. */
	maxPerMinute?: number;
}

interface MemberClubActivityDbRow {
	id: number;
	user_id: number;
	display_name: string;
	avatar_url: string | null;
	team_id: number | null;
	team_name: string | null;
	local_date: string;
	sport_type: string;
	start_at: number;
	distance_m: number;
	moving_time_s: number;
	elapsed_time_s: number;
	visibility: string | null;
	distance_km: number;
	counted_km: number;
	multiplier: number;
	points_km: number;
	final_status: MyActivityStatus;
	is_blocked: number;
}

interface AdminClubActivityDbRow extends MemberClubActivityDbRow {
	name: string | null;
	device_name: string | null;
	risk_score: number;
	reasons_json: string;
}

const METERS_PER_KM = 1000;
const NUMERIC_ACTIVITY_CODE_RE = /^#?([1-9]\d*)$/;
const UNICODE_SCAN_CHUNK_MIN = 100;
const MAX_UNICODE_SCAN_CHUNKS = 5;

async function encodeOpaqueClubCursor(
	startAt: number,
	activityId: number,
	tokenEncKey: string,
): Promise<string> {
	const cipherB64 = await encrypt(`${startAt}:${activityId}`, tokenEncKey);
	return cipherB64.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

async function decodeOpaqueClubCursor(
	rawCursor: string,
	tokenEncKey: string,
): Promise<{ readonly startAt: number; readonly activityId: number }> {
	const b64 = rawCursor.replace(/-/g, "+").replace(/_/g, "/");
	const padded = b64.padEnd(Math.ceil(b64.length / 4) * 4, "=");
	let decrypted: string;
	try {
		decrypted = await decrypt(padded, tokenEncKey);
	} catch {
		throw new AppError("VALIDATION_ERROR", 400, "cursor: Invalid cursor");
	}
	return parseActivitiesCursor(decrypted);
}

const IS_BLOCKED_SQL_EXPR = `CASE
	WHEN COALESCE(ues.blocked, 0) = 1 THEN 1
	WHEN ?2 = 0 AND EXISTS (
		SELECT 1
		FROM user_blocks ub
		WHERE ub.user_id = ar.user_id
			AND ub.status = 'active'
			AND (ub.event_id = ar.event_id OR ub.event_id IS NULL)
			AND (ub.expires_at IS NULL OR ub.expires_at > ?3)
	) THEN 1
	ELSE 0
END`;

const IS_NOT_BLOCKED_SQL_COND = `(
	COALESCE(ues.blocked, 0) = 0
	AND (
		?2 = 1
		OR NOT EXISTS (
			SELECT 1
			FROM user_blocks ub
			WHERE ub.user_id = ar.user_id
				AND ub.status = 'active'
				AND (ub.event_id = ar.event_id OR ub.event_id IS NULL)
				AND (ub.expires_at IS NULL OR ub.expires_at > ?3)
		)
	)
)`;

/**
 * Cột cho tier `member` (`BR-25`, `BR-26`, `BR-27`):
 * Tuyệt đối KHÔNG SELECT `a.name`, `a.device_name`, `ar.reasons_json`, `ar.risk_score`,
 * `ar.override_reason`, `a.polyline_hash`, `a.stream_hash`, `a.metrics_json`, `a.gear_id`.
 * (`a.start_at` chỉ dùng nội bộ để tạo `next_cursor`, bị loại bỏ hoàn toàn khi chiếu sang JSON).
 */
const MEMBER_CLUB_COLUMNS_SQL = `
	a.id,
	ar.user_id,
	u.display_name,
	u.avatar_url,
	t.id AS team_id,
	t.name AS team_name,
	ar.local_date,
	a.sport_type,
	a.start_at,
	a.distance_m,
	a.moving_time_s,
	a.elapsed_time_s,
	a.visibility,
	ar.distance_km,
	ar.counted_km,
	ar.multiplier,
	ar.points_km,
	ar.final_status,
	${IS_BLOCKED_SQL_EXPR} AS is_blocked`;

const ADMIN_CLUB_COLUMNS_SQL = `${MEMBER_CLUB_COLUMNS_SQL},
	a.name,
	a.device_name,
	ar.risk_score,
	ar.reasons_json`;

function buildClubActivitiesSql(opts: {
	readonly adminColumns: boolean;
	readonly filterByAthlete: boolean;
}): string {
	const cols = opts.adminColumns
		? ADMIN_CLUB_COLUMNS_SQL
		: MEMBER_CLUB_COLUMNS_SQL;
	const athleteClause = opts.filterByAthlete
		? "AND ar.user_id = ?4"
		: "AND (?4 IS NULL OR ar.user_id = ?4)";

	return `SELECT ${cols}
FROM activity_results ar
CROSS JOIN activities a ON a.id = ar.activity_id
CROSS JOIN users u ON u.id = ar.user_id
LEFT JOIN event_participants ep ON ep.event_id = ar.event_id AND ep.user_id = ar.user_id
LEFT JOIN user_event_stats ues ON ues.event_id = ar.event_id AND ues.user_id = ar.user_id
LEFT JOIN teams t ON ?13 = 1 AND t.id = COALESCE(ep.team_id, ues.team_id) AND t.event_id = ar.event_id
WHERE ar.event_id = ?1
	${athleteClause}
	AND a.deleted_at IS NULL
	AND (?2 = 1 OR (u.status != 'revoked' AND u.strava_athlete_hash IS NULL))
	AND (?5 IS NULL OR t.id = ?5)
	AND (
		?6 IS NULL
		OR (?6 = 'valid' AND ar.final_status = 'valid' AND ${IS_NOT_BLOCKED_SQL_COND})
		OR (?6 = 'processing' AND ar.final_status = 'review' AND ${IS_NOT_BLOCKED_SQL_COND})
		OR (?6 = 'review_admin' AND ar.final_status = 'review')
		OR (?6 = 'duplicate' AND ar.final_status = 'duplicate' AND ${IS_NOT_BLOCKED_SQL_COND})
		OR (
			?6 = 'rejected'
			AND (
				ar.final_status = 'rejected'
				OR NOT ${IS_NOT_BLOCKED_SQL_COND}
			)
		)
	)
	AND (
		?7 = 0
		OR (?8 IS NOT NULL AND a.id = ?8)
		OR (?9 IS NOT NULL AND u.display_name LIKE ?9 ESCAPE '\\')
	)
	AND (
		?10 IS NULL
		OR a.start_at < ?10
		OR (a.start_at = ?10 AND a.id < ?11)
	)
ORDER BY a.start_at DESC, a.id DESC
LIMIT ?12`;
}

export const CLUB_ACTIVITIES_MEMBER_SQL = buildClubActivitiesSql({
	adminColumns: false,
	filterByAthlete: false,
});

export const CLUB_ACTIVITIES_MEMBER_BY_USER_SQL = buildClubActivitiesSql({
	adminColumns: false,
	filterByAthlete: true,
});

export const CLUB_ACTIVITIES_ADMIN_SQL = buildClubActivitiesSql({
	adminColumns: true,
	filterByAthlete: false,
});

export const CLUB_ACTIVITIES_ADMIN_BY_USER_SQL = buildClubActivitiesSql({
	adminColumns: true,
	filterByAthlete: true,
});

function round3(value: number): number {
	const rounded = Math.round((value + Number.EPSILON) * 1000) / 1000;
	return rounded === 0 ? 0 : rounded;
}

function escapeLikePattern(raw: string): string {
	return raw.replace(/[\\%_]/g, "\\$&");
}

function hasNonAsciiCasedChar(value: string): boolean {
	for (let i = 0; i < value.length; i++) {
		if (value.charCodeAt(i) > 0x7f) {
			return value.toLocaleLowerCase("vi") !== value.toLocaleUpperCase("vi");
		}
	}
	return false;
}

function parseNumericActivityId(qNorm: string): number | null {
	const m = NUMERIC_ACTIVITY_CODE_RE.exec(qNorm);
	if (!m?.[1]) return null;
	const parsed = Number(m[1]);
	return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

function matchesClubSearchQuery(
	row: Pick<MemberClubActivityDbRow, "id" | "display_name">,
	qNorm: string,
	exactActivityId: number | null,
): boolean {
	if (exactActivityId !== null && row.id === exactActivityId) {
		return true;
	}
	const needle = qNorm.toLocaleLowerCase("vi");
	if (needle.length === 0) return true;
	return row.display_name
		.normalize("NFC")
		.toLocaleLowerCase("vi")
		.includes(needle);
}

export function mapActivityReasonsForDisplay(
	reasonsJson: string,
	row: { readonly multiplier: number; readonly local_date: string },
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
		if (typeof entry !== "string") continue;
		const resolved = resolveReason(entry);
		if (!resolved) continue;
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

function computeDisplayPaceSPerKm(
	row: Pick<
		MemberClubActivityDbRow,
		"distance_m" | "moving_time_s" | "elapsed_time_s"
	>,
	rules: Rules,
): number | null {
	const basisTimeS =
		rules.pace_basis === "elapsed_time"
			? row.elapsed_time_s
			: row.moving_time_s;
	return row.distance_m > 0
		? Math.max(0, Math.round(basisTimeS / (row.distance_m / METERS_PER_KM)))
		: null;
}

function mapPublicStatus(
	finalStatus: MyActivityStatus,
	isBlocked: boolean,
): ActivityLogMemberRow["status"] {
	if (isBlocked) return "rejected";
	if (finalStatus === "review") return "processing";
	return finalStatus;
}

function projectMemberRow(
	row: MemberClubActivityDbRow,
	rules: Rules,
): ActivityLogMemberRow {
	const isPrivate = row.visibility === "only_me";
	const isBlocked = row.is_blocked === 1;
	const paceSPerKm = computeDisplayPaceSPerKm(row, rules);

	const projected: ActivityLogMemberRow = {
		id: row.id,
		user_id: row.user_id,
		display_name: row.display_name,
		avatar_url: row.avatar_url,
		team_id: row.team_id ?? null,
		team_name: row.team_name ?? null,
		local_date: row.local_date,
		sport_type: row.sport_type,
		is_private: isPrivate,
		distance_km: isPrivate ? null : round3(row.distance_km),
		moving_time_s: isPrivate ? null : row.moving_time_s,
		pace_s_per_km: isPrivate ? null : paceSPerKm,
		counted_km: isPrivate ? null : isBlocked ? 0 : round3(row.counted_km),
		multiplier: isPrivate ? null : round3(row.multiplier),
		points_km: isPrivate ? null : isBlocked ? 0 : round3(row.points_km),
		status: mapPublicStatus(row.final_status, isBlocked),
	};

	return activityLogMemberRowSchema.parse(projected);
}

function projectAdminRow(
	row: AdminClubActivityDbRow,
	rules: Rules,
): ActivityLogAdminRow {
	const isPrivate = row.visibility === "only_me";
	const isBlocked = row.is_blocked === 1;
	const paceSPerKm = computeDisplayPaceSPerKm(row, rules);

	const projected: ActivityLogAdminRow = {
		id: row.id,
		user_id: row.user_id,
		display_name: row.display_name,
		avatar_url: row.avatar_url,
		team_id: row.team_id ?? null,
		team_name: row.team_name ?? null,
		local_date: row.local_date,
		sport_type: row.sport_type,
		is_private: isPrivate,
		distance_km: round3(row.distance_km),
		moving_time_s: row.moving_time_s,
		pace_s_per_km: paceSPerKm,
		counted_km: isBlocked ? 0 : round3(row.counted_km),
		multiplier: round3(row.multiplier),
		points_km: isBlocked ? 0 : round3(row.points_km),
		status: mapPublicStatus(row.final_status, isBlocked),
		start_time: row.start_at,
		name: row.name ?? null,
		device_name: row.device_name ?? null,
		final_status: row.final_status,
		risk_score: row.risk_score,
		reasons: mapActivityReasonsForDisplay(row.reasons_json, row, rules),
	};

	return activityLogAdminRowSchema.parse(projected);
}

/**
 * Router `GET /:slug/activities` (mount tại `/api/events` -> `GET /api/events/:slug/activities`, `T4.10`).
 */
export function createEventActivitiesRoutes(
	options: EventActivitiesRouteOptions = {},
): Hono<AppEnvConfig> {
	const routes = new Hono<AppEnvConfig>();
	const nowFn = options.now ?? (() => Math.floor(Date.now() / 1000));

	routes.get(
		"/:slug/activities",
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
					scope: CLUB_ACTIVITIES_RATE_LIMIT_SCOPE,
					maxPerMinute:
						options.maxPerMinute ?? CLUB_ACTIVITIES_RATE_LIMIT_PER_MIN,
					nowSec: nowFn(),
				});
			} catch (err) {
				if (err instanceof RateLimitError) {
					c.header("Retry-After", String(err.retryAfterSec));
				}
				throw err;
			}
			await next();
		},
		validateRequest("query", activityLogQuerySchema),
		async (c) => {
			const user = c.get("user");
			if (!user) {
				throw new AppError("UNAUTHENTICATED", 401, "Authentication required");
			}

			const db = c.env.DB;
			const now = nowFn();
			const query = c.req.valid("query");
			const cursor =
				query.cursor !== undefined
					? await decodeOpaqueClubCursor(query.cursor, c.env.TOKEN_ENC_KEY)
					: null;

			const event = await loadVisibleEvent(db, c.req.param("slug"), user);
			let rules: Rules;
			try {
				rules = parseRules(event.rules_json);
			} catch {
				throw new AppError(
					"INTERNAL",
					500,
					"Club activities data is inconsistent",
				);
			}

			const visibility = rules.activity_log.visibility;
			if (visibility === "off" && user.role !== "admin") {
				throw new AppError(
					"ACTIVITY_LOG_OFF",
					403,
					"Club activity log is disabled for this event",
				);
			}

			const isAdmin = user.role === "admin";
			const tier = isAdmin ? "admin" : "member";
			const isFinalized = event.status === "finalized" ? 1 : 0;
			const hasTeams = event.has_teams === 1 ? 1 : 0;

			if (query.team !== undefined && hasTeams === 0) {
				const emptyPayload: ActivityLogResponse = {
					event: event.slug,
					visibility,
					tier,
					items: [],
					next_cursor: null,
				};
				return c.json(activityLogResponseSchema.parse(emptyPayload));
			}

			const effectiveStatusFilter =
				query.status === undefined
					? null
					: query.status === "review"
						? isAdmin
							? "review_admin"
							: "processing"
						: query.status;

			const qNorm =
				query.q !== undefined ? query.q.normalize("NFC").trim() : "";
			const hasSearch = qNorm.length > 0;
			const exactActivityId = hasSearch ? parseNumericActivityId(qNorm) : null;
			const requiresJsUnicodeFilter = hasSearch && hasNonAsciiCasedChar(qNorm);

			const sql = isAdmin
				? query.athlete !== undefined
					? CLUB_ACTIVITIES_ADMIN_BY_USER_SQL
					: CLUB_ACTIVITIES_ADMIN_SQL
				: query.athlete !== undefined
					? CLUB_ACTIVITIES_MEMBER_BY_USER_SQL
					: CLUB_ACTIVITIES_MEMBER_SQL;

			const fetchTarget = query.limit + 1;
			let matchedRows: (MemberClubActivityDbRow | AdminClubActivityDbRow)[] =
				[];

			if (!requiresJsUnicodeFilter) {
				const sqlHasQ = hasSearch ? 1 : 0;
				const sqlLikePattern = hasSearch
					? `%${escapeLikePattern(qNorm)}%`
					: null;

				const { results } = await db
					.prepare(sql)
					.bind(
						event.id,
						isFinalized,
						now,
						query.athlete ?? null,
						query.team ?? null,
						effectiveStatusFilter,
						sqlHasQ,
						exactActivityId,
						sqlLikePattern,
						cursor ? cursor.startAt : null,
						cursor ? cursor.activityId : null,
						fetchTarget,
						hasTeams,
					)
					.all<MemberClubActivityDbRow | AdminClubActivityDbRow>();
				matchedRows = results;
			} else {
				const chunkSize = Math.max(fetchTarget * 4, UNICODE_SCAN_CHUNK_MIN);
				let chunkStartAt: number | null = cursor ? cursor.startAt : null;
				let chunkActivityId: number | null = cursor ? cursor.activityId : null;
				let chunksScanned = 0;

				while (
					matchedRows.length < fetchTarget &&
					chunksScanned < MAX_UNICODE_SCAN_CHUNKS
				) {
					chunksScanned += 1;
					const { results } = await db
						.prepare(sql)
						.bind(
							event.id,
							isFinalized,
							now,
							query.athlete ?? null,
							query.team ?? null,
							effectiveStatusFilter,
							0,
							null,
							null,
							chunkStartAt,
							chunkActivityId,
							chunkSize,
							hasTeams,
						)
						.all<MemberClubActivityDbRow | AdminClubActivityDbRow>();

					if (results.length === 0) {
						break;
					}

					for (const row of results) {
						if (matchesClubSearchQuery(row, qNorm, exactActivityId)) {
							matchedRows.push(row);
							if (matchedRows.length >= fetchTarget) {
								break;
							}
						}
					}

					if (results.length < chunkSize) {
						break;
					}
					const tail = results[results.length - 1];
					if (!tail) {
						break;
					}
					chunkStartAt = tail.start_at;
					chunkActivityId = tail.id;
				}
			}

			const hasMore = matchedRows.length > query.limit;
			const pageRows = hasMore
				? matchedRows.slice(0, query.limit)
				: matchedRows;
			const lastRow = hasMore ? pageRows[pageRows.length - 1] : undefined;
			const nextCursor = lastRow
				? await encodeOpaqueClubCursor(
						lastRow.start_at,
						lastRow.id,
						c.env.TOKEN_ENC_KEY,
					)
				: null;

			const items: ActivityLogRow[] = isAdmin
				? (pageRows as AdminClubActivityDbRow[]).map((row) =>
						projectAdminRow(row, rules),
					)
				: pageRows.map((row) => projectMemberRow(row, rules));

			const payload: ActivityLogResponse = {
				event: event.slug,
				visibility,
				tier,
				items,
				next_cursor: nextCursor,
			};

			const validated = activityLogResponseSchema.safeParse(payload);
			if (!validated.success) {
				throw new AppError(
					"INTERNAL",
					500,
					"Club activities data is inconsistent",
				);
			}

			return c.json(validated.data);
		},
	);

	return routes;
}
