import {
	type ActivityChangeItem,
	type AdminAppealRow,
	type AdminAppealsListResponse,
	type AdminBlockRow,
	type AdminBlocksListResponse,
	adminAppealRowSchema,
	adminAppealsListResponseSchema,
	adminAppealsQuerySchema,
	adminBlockRowSchema,
	adminBlocksListResponseSchema,
	adminBlocksQuerySchema,
	adminDeleteUserSchema,
	adminResyncUserSchema,
	type BlockReasonCode,
	blockUserSchema,
	DEFAULT_PUBLIC_BLOCK_REASONS,
	type RiskActivityTimelineItem,
	resolveAppealSchema,
	type SuspectRow,
	type SuspectsListResponse,
	type SuspicionLevel,
	type SuspicionReasonEntry,
	type SuspicionReviewStatus,
	suspectsListResponseSchema,
	suspectsQuerySchema,
	suspicionReviewSchema,
	type UserRiskResponse,
	unblockSchema,
	userRiskQuerySchema,
	userRiskResponseSchema,
} from "@shared/admin";
import { AppError } from "@shared/errors";
import type { MyActivityReason, MyActivityStatus } from "@shared/me";
import { parseRules, type Rules } from "@shared/rules";
import { type Context, Hono, type MiddlewareHandler } from "hono";
import type { z } from "zod";
import {
	prepareHardDeleteUserActivities,
	prepareHardDeleteUserActivityChanges,
} from "../../activities/repo";
import { prepareAnonymizeUser } from "../../auth/anonymize";
import { decrypt } from "../../auth/crypto";
import { parseAdminAthleteIds } from "../../auth/oauth";
import { type AuthUser, requireAdmin } from "../../auth/session";
import type { Env } from "../../env";
import type { AppEnvConfig } from "../../middleware/common";
import { validateWithReason } from "../../middleware/reason";
import { validateRequest } from "../../middleware/validate";
import { formatMultiplierLabelVi, resolveReason } from "../../rules/reasons";
import {
	evaluateUser,
	evaluateUserAllEvents,
} from "../../scoring/evaluate-user";
import { loadAdminEvent, parsePositiveIntId } from "../../services/admin-event";
import { prepareAuditInsert } from "../../services/audit";
import { isBlocked } from "../../services/event-access";
import {
	notifyLeaderboard,
	purgeRevokedFromLeaderboardRooms,
} from "../../services/notify-leaderboard";
import { runUserBackfill } from "../../strava/backfill";
import { StravaClient } from "../../strava/client";
import type { AdminRouteOptions } from "./index";

export const STRAVA_DEAUTHORIZE_URL =
	"https://www.strava.com/oauth/deauthorize";

const SAFE_ERROR_CODE_RE = /^[A-Za-z0-9_:-]{1,64}$/;
const MAX_IN_IDS = 90;
const CLEAR_PATTERN_TTL_SECONDS = 14 * 86_400;
const METERS_PER_KM = 1000;

function toSafeDeauthErrorCode(err: unknown): string {
	if (err instanceof AppError) {
		return err.code;
	}
	if (
		err instanceof Error &&
		err.name !== "Error" &&
		SAFE_ERROR_CODE_RE.test(err.name)
	) {
		return err.name;
	}
	return "STRAVA_DEAUTH_ERROR";
}

function emitDeauthWarnLog(
	logSink: (line: string) => void,
	userId: number,
	errorCode: string,
): void {
	try {
		logSink(
			JSON.stringify({
				level: "warn",
				event: "strava_deauthorize_failed",
				userId,
				errorCode,
			}),
		);
	} catch {
		// Không để lỗi logSink làm gãy luồng xoá tài khoản
	}
}

async function bestEffortDeauthorizeStrava(params: {
	env: Env;
	userId: number;
	now: () => number;
	fetchImpl: typeof fetch;
	logSink: (line: string) => void;
}): Promise<void> {
	const { env, userId, now, fetchImpl, logSink } = params;

	const tokenRow = await env.DB.prepare(
		"SELECT access_token_enc, expires_at FROM strava_tokens WHERE user_id = ?1",
	)
		.bind(userId)
		.first<{ access_token_enc: string; expires_at: number }>();

	if (!tokenRow) {
		return;
	}

	let accessToken: string | null = null;
	try {
		const client = new StravaClient({
			db: env.DB,
			clientId: env.STRAVA_CLIENT_ID,
			clientSecret: env.STRAVA_CLIENT_SECRET,
			tokenEncKey: env.TOKEN_ENC_KEY,
			fetch: fetchImpl,
			now,
			sleep: async () => {},
		});
		accessToken = await client.getAccessToken(userId);
	} catch (err) {
		emitDeauthWarnLog(logSink, userId, toSafeDeauthErrorCode(err));
		try {
			accessToken = await decrypt(tokenRow.access_token_enc, env.TOKEN_ENC_KEY);
		} catch {
			accessToken = null;
		}
	}

	if (!accessToken) {
		return;
	}

	try {
		const res = await fetchImpl(STRAVA_DEAUTHORIZE_URL, {
			method: "POST",
			headers: {
				"Content-Type": "application/x-www-form-urlencoded",
				Accept: "application/json",
			},
			body: new URLSearchParams({ access_token: accessToken }).toString(),
		});
		await res.body?.cancel().catch(() => {});
		if (!res.ok) {
			emitDeauthWarnLog(logSink, userId, `STRAVA_HTTP_${res.status}`);
		}
	} catch (err) {
		emitDeauthWarnLog(logSink, userId, toSafeDeauthErrorCode(err));
	}
}

const adminModerationNoStore: MiddlewareHandler<AppEnvConfig> = async (
	c,
	next,
) => {
	c.header("Cache-Control", "private, no-store");
	await next();
};

function currentAdmin(c: Context<AppEnvConfig>): AuthUser {
	const user = c.get("user");
	if (!user) {
		throw new AppError("UNAUTHENTICATED", 401, "Authentication required");
	}
	if (user.role !== "admin") {
		throw new AppError("FORBIDDEN", 403, "Admin access required");
	}
	return user;
}

function round3(value: number): number {
	const rounded = Math.round((value + Number.EPSILON) * 1000) / 1000;
	return rounded === 0 ? 0 : rounded;
}

function round2(value: number): number {
	const rounded = Math.round((value + Number.EPSILON) * 100) / 100;
	return rounded === 0 ? 0 : rounded;
}

function respondProjectedJson<T>(
	c: Context<AppEnvConfig>,
	schema: z.ZodType<T>,
	payload: unknown,
	status: 200 | 201 = 200,
) {
	const parsed = schema.safeParse(payload);
	if (!parsed.success) {
		throw new AppError(
			"INTERNAL",
			500,
			"Admin moderation response projection failed",
		);
	}
	c.header("Cache-Control", "private, no-store");
	return c.json(parsed.data, status);
}

function parseSuspicionReasonsJson(raw: string | null): SuspicionReasonEntry[] {
	if (!raw) return [];
	try {
		const parsed: unknown = JSON.parse(raw);
		if (!Array.isArray(parsed)) return [];
		const out: SuspicionReasonEntry[] = [];
		for (const item of parsed) {
			if (!item || typeof item !== "object") continue;
			const rec = item as Record<string, unknown>;
			if (typeof rec.code !== "string" || rec.code.trim().length === 0) {
				continue;
			}
			const points =
				typeof rec.points === "number" &&
				Number.isFinite(rec.points) &&
				rec.points >= 0
					? round2(rec.points)
					: 0;
			const entry: SuspicionReasonEntry =
				typeof rec.activity_id === "number" &&
				Number.isSafeInteger(rec.activity_id) &&
				rec.activity_id > 0
					? { code: rec.code, points, activity_id: rec.activity_id }
					: { code: rec.code, points };
			out.push(entry);
		}
		return out;
	} catch {
		return [];
	}
}

function parseClearedPatternsJson(raw: string | null): Record<string, number> {
	if (!raw) return {};
	try {
		const parsed: unknown = JSON.parse(raw);
		if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
			return {};
		}
		const out: Record<string, number> = {};
		for (const [key, val] of Object.entries(parsed)) {
			if (
				key.trim().length > 0 &&
				typeof val === "number" &&
				Number.isSafeInteger(val)
			) {
				out[key] = val;
			}
		}
		return out;
	} catch {
		return {};
	}
}

function parseMetricsObject(
	raw: string | null,
): Record<string, unknown> | null {
	if (!raw) return null;
	try {
		const parsed: unknown = JSON.parse(raw);
		return parsed && typeof parsed === "object" && !Array.isArray(parsed)
			? (parsed as Record<string, unknown>)
			: null;
	} catch {
		return null;
	}
}

function mapActivityReasons(
	reasonsJson: string,
	row: { multiplier: number; local_date: string },
	rules: Rules,
): MyActivityReason[] {
	let parsedRaw: unknown;
	try {
		parsedRaw = JSON.parse(reasonsJson);
	} catch {
		return [];
	}
	if (!Array.isArray(parsedRaw)) {
		return [];
	}

	const isSpecialDate = Object.hasOwn(rules.multipliers.dates, row.local_date);
	const out: MyActivityReason[] = [];

	for (const entry of parsedRaw) {
		if (typeof entry !== "string" || entry.length === 0) continue;
		const resolved = resolveReason(entry);
		if (resolved) {
			const label =
				resolved.baseCode === "MULTIPLIER"
					? formatMultiplierLabelVi(row.multiplier, {
							localDate: row.local_date,
							isSpecialDate,
						})
					: resolved.labelVi;
			out.push({
				code: resolved.raw,
				kind: resolved.kind,
				label,
			});
		} else {
			out.push({
				code: entry,
				kind: "info",
				label: entry,
			});
		}
	}

	return out;
}

function computeLevelFromScore(score: number, rules: Rules): SuspicionLevel {
	if (score >= rules.suspicion.suspect_at) return "suspect";
	if (score >= rules.suspicion.watch_at) return "watch";
	return "ok";
}

async function ensureUserExists(
	db: D1Database,
	userId: number,
): Promise<{ id: number; status: string }> {
	const row = await db
		.prepare("SELECT id, status FROM users WHERE id = ?1")
		.bind(userId)
		.first<{ id: number; status: string }>();
	if (!row) {
		throw new AppError("NOT_FOUND", 404, "User not found");
	}
	return row;
}

/** BR-41: không tự chặn mình, không chặn chủ hệ thống; admin phải bị thu hồi quyền trước. */
async function assertBlockable(
	db: D1Database,
	targetUserId: number,
	actorUserId: number,
	ownerAthleteIds: ReadonlySet<number>,
): Promise<void> {
	if (targetUserId === actorUserId) {
		throw new AppError("SELF_BLOCK", 403, "You cannot block yourself");
	}
	const target = await db
		.prepare("SELECT strava_athlete_id, role FROM users WHERE id = ?1")
		.bind(targetUserId)
		.first<{ strava_athlete_id: number; role: string }>();
	if (!target) {
		throw new AppError("NOT_FOUND", 404, "User not found");
	}
	if (ownerAthleteIds.has(target.strava_athlete_id)) {
		throw new AppError(
			"OWNER_PROTECTED",
			403,
			"System owner cannot be blocked",
		);
	}
	if (target.role === "admin") {
		throw new AppError(
			"ADMIN_PROTECTED",
			409,
			"Revoke the admin role before blocking this user",
		);
	}
}

async function listNonFinalizedUserEventIds(
	db: D1Database,
	userId: number,
): Promise<number[]> {
	const { results } = await db
		.prepare(
			`SELECT DISTINCT e.id
			 FROM events e
			 WHERE e.status != 'finalized'
			   AND (
			     EXISTS (
			       SELECT 1 FROM event_participants ep
			       WHERE ep.event_id = e.id AND ep.user_id = ?1
			     )
			     OR EXISTS (
			       SELECT 1 FROM user_event_stats ues
			       WHERE ues.event_id = e.id AND ues.user_id = ?1
			     )
			   )
			 ORDER BY e.id ASC`,
		)
		.bind(userId)
		.all<{ id: number }>();
	return results.map((r) => r.id);
}

async function emitLeaderboardChanged(
	c: Context<AppEnvConfig>,
	options: AdminRouteOptions,
	eventIds: readonly number[],
	userIds: readonly number[],
): Promise<void> {
	const uniqueIds = [...new Set(eventIds.filter((id) => id > 0))];
	if (uniqueIds.length === 0) return;

	if (options.onLeaderboardChanged) {
		await options.onLeaderboardChanged(c.env, uniqueIds, userIds);
		return;
	}
	await notifyLeaderboard(c.env, uniqueIds, userIds, {
		logSink: options.logSink,
	});
}

function prepareResetUnblockedStatsStmt(
	db: D1Database,
	params: {
		userId: number;
		liftedBlockId: number;
		eventId: number | null;
		now: number;
	},
): D1PreparedStatement {
	if (params.eventId !== null) {
		return db
			.prepare(
				`UPDATE user_event_stats
				 SET blocked = 0, updated_at = ?1
				 WHERE event_id = ?2
				   AND user_id = ?3
				   AND NOT EXISTS (
				     SELECT 1 FROM user_blocks ub
				     WHERE ub.user_id = ?3
				       AND ub.id != ?4
				       AND ub.status = 'active'
				       AND (ub.event_id = ?2 OR ub.event_id IS NULL)
				       AND (ub.expires_at IS NULL OR ub.expires_at > ?1)
				   )`,
			)
			.bind(params.now, params.eventId, params.userId, params.liftedBlockId);
	}

	return db
		.prepare(
			`UPDATE user_event_stats
			 SET blocked = 0, updated_at = ?1
			 WHERE user_id = ?2
			   AND event_id IN (SELECT id FROM events WHERE status != 'finalized')
			   AND NOT EXISTS (
			     SELECT 1 FROM user_blocks ub
			     WHERE ub.user_id = ?2
			       AND ub.id != ?3
			       AND ub.status = 'active'
			       AND (ub.event_id = user_event_stats.event_id OR ub.event_id IS NULL)
			       AND (ub.expires_at IS NULL OR ub.expires_at > ?1)
			   )`,
		)
		.bind(params.now, params.userId, params.liftedBlockId);
}

interface RawAdminBlockDbRow {
	id: number;
	user_id: number;
	user_display_name: string;
	user_avatar_url: string | null;
	event_id: number | null;
	event_slug: string | null;
	event_name: string | null;
	status: "active" | "lifted" | "expired";
	reason_code: BlockReasonCode;
	reason_public: string;
	reason_internal: string;
	blocked_by: number;
	blocked_by_name: string | null;
	blocked_at: number;
	expires_at: number | null;
	lifted_by: number | null;
	lifted_by_name: string | null;
	lifted_at: number | null;
	lift_note: string | null;
	open_appeal_id: number | null;
}

const SELECT_ADMIN_BLOCKS_BASE_SQL = `
SELECT
	ub.id,
	ub.user_id,
	u.display_name AS user_display_name,
	u.avatar_url AS user_avatar_url,
	ub.event_id,
	e.slug AS event_slug,
	e.name AS event_name,
	ub.status,
	ub.reason_code,
	ub.reason_public,
	ub.reason_internal,
	ub.blocked_by,
	ab.display_name AS blocked_by_name,
	ub.blocked_at,
	ub.expires_at,
	ub.lifted_by,
	lb.display_name AS lifted_by_name,
	ub.lifted_at,
	ub.lift_note,
	(
		SELECT ba.id
		FROM block_appeals ba
		WHERE ba.block_id = ub.id AND ba.status = 'open'
		LIMIT 1
	) AS open_appeal_id
FROM user_blocks ub
JOIN users u ON u.id = ub.user_id
LEFT JOIN events e ON e.id = ub.event_id
LEFT JOIN users ab ON ab.id = ub.blocked_by
LEFT JOIN users lb ON lb.id = ub.lifted_by`;

function mapAdminBlockRow(row: RawAdminBlockDbRow): AdminBlockRow {
	return {
		id: row.id,
		user_id: row.user_id,
		user_display_name: row.user_display_name,
		user_avatar_url: row.user_avatar_url ?? null,
		event_id: row.event_id ?? null,
		event_slug: row.event_slug ?? null,
		event_name: row.event_name ?? null,
		status: row.status,
		reason_code: row.reason_code,
		reason_public: row.reason_public,
		reason_internal: row.reason_internal,
		blocked_by: row.blocked_by,
		blocked_by_name: row.blocked_by_name ?? null,
		blocked_at: row.blocked_at,
		expires_at: row.expires_at ?? null,
		lifted_by: row.lifted_by ?? null,
		lifted_by_name: row.lifted_by_name ?? null,
		lifted_at: row.lifted_at ?? null,
		lift_note: row.lift_note ?? null,
		open_appeal_id: row.open_appeal_id ?? null,
	};
}

async function loadAdminBlockById(
	db: D1Database,
	blockId: number,
): Promise<AdminBlockRow> {
	const row = await db
		.prepare(`${SELECT_ADMIN_BLOCKS_BASE_SQL} WHERE ub.id = ?1`)
		.bind(blockId)
		.first<RawAdminBlockDbRow>();
	if (!row) {
		throw new AppError("NOT_FOUND", 404, "Block not found");
	}
	return mapAdminBlockRow(row);
}

interface RawAdminAppealDbRow {
	id: number;
	block_id: number;
	user_id: number;
	user_display_name: string;
	user_avatar_url: string | null;
	event_id: number | null;
	event_slug: string | null;
	event_name: string | null;
	block_reason_code: BlockReasonCode;
	block_reason_public: string;
	block_reason_internal: string;
	blocked_by: number;
	blocked_by_name: string | null;
	blocked_at: number;
	message: string;
	status: "open" | "accepted" | "rejected";
	created_at: number;
	resolved_by: number | null;
	resolved_by_name: string | null;
	resolved_at: number | null;
	resolution_note: string | null;
}

const SELECT_ADMIN_APPEALS_BASE_SQL = `
SELECT
	ba.id,
	ba.block_id,
	ba.user_id,
	u.display_name AS user_display_name,
	u.avatar_url AS user_avatar_url,
	ub.event_id,
	e.slug AS event_slug,
	e.name AS event_name,
	ub.reason_code AS block_reason_code,
	ub.reason_public AS block_reason_public,
	ub.reason_internal AS block_reason_internal,
	ub.blocked_by,
	ab.display_name AS blocked_by_name,
	ub.blocked_at,
	ba.message,
	ba.status,
	ba.created_at,
	ba.resolved_by,
	rb.display_name AS resolved_by_name,
	ba.resolved_at,
	ba.resolution_note
FROM block_appeals ba
JOIN user_blocks ub ON ub.id = ba.block_id
JOIN users u ON u.id = ba.user_id
LEFT JOIN events e ON e.id = ub.event_id
LEFT JOIN users ab ON ab.id = ub.blocked_by
LEFT JOIN users rb ON rb.id = ba.resolved_by`;

function mapAdminAppealRow(row: RawAdminAppealDbRow): AdminAppealRow {
	return {
		id: row.id,
		block_id: row.block_id,
		user_id: row.user_id,
		user_display_name: row.user_display_name,
		user_avatar_url: row.user_avatar_url ?? null,
		event_id: row.event_id ?? null,
		event_slug: row.event_slug ?? null,
		event_name: row.event_name ?? null,
		block_reason_code: row.block_reason_code,
		block_reason_public: row.block_reason_public,
		block_reason_internal: row.block_reason_internal,
		blocked_by: row.blocked_by,
		blocked_by_name: row.blocked_by_name ?? null,
		blocked_at: row.blocked_at,
		message: row.message,
		status: row.status,
		created_at: row.created_at,
		resolved_by: row.resolved_by ?? null,
		resolved_by_name: row.resolved_by_name ?? null,
		resolved_at: row.resolved_at ?? null,
		resolution_note: row.resolution_note ?? null,
	};
}

async function loadAdminAppealById(
	db: D1Database,
	appealId: number,
): Promise<AdminAppealRow> {
	const row = await db
		.prepare(`${SELECT_ADMIN_APPEALS_BASE_SQL} WHERE ba.id = ?1`)
		.bind(appealId)
		.first<RawAdminAppealDbRow>();
	if (!row) {
		throw new AppError("NOT_FOUND", 404, "Appeal not found");
	}
	return mapAdminAppealRow(row);
}

interface RawSuspectDbRow {
	user_id: number;
	display_name: string;
	avatar_url: string | null;
	team_id: number | null;
	team_name: string | null;
	score: number;
	level: SuspicionLevel;
	reasons_json: string;
	review_count: number;
	rejected_count: number;
	review_status: SuspicionReviewStatus;
	admin_note: string | null;
	is_blocked: number;
	last_level_change_at: number | null;
	reviewed_at: number | null;
	updated_at: number;
}

interface RawRiskActivityDbRow {
	activity_id: number;
	sport_type: string;
	name: string | null;
	start_at: number;
	local_date: string;
	distance_m: number;
	distance_km: number;
	moving_time_s: number;
	elapsed_time_s: number;
	device_name: string | null;
	gear_id: string | null;
	avg_hr: number | null;
	max_hr: number | null;
	avg_cadence: number | null;
	polyline_hash: string | null;
	stream_hash: string | null;
	metrics_json: string | null;
	auto_status: MyActivityStatus;
	final_status: MyActivityStatus;
	override_status: "valid" | "rejected" | null;
	override_reason: string | null;
	risk_score: number;
	reasons_json: string;
	multiplier: number;
}

function scheduleAdminWaitUntil(
	c: Context<AppEnvConfig>,
	runTask: () => Promise<unknown>,
	logSink?: (line: string) => void,
): void {
	let executionCtx: { waitUntil(promise: Promise<unknown>): void } | undefined;
	try {
		executionCtx = c.executionCtx;
	} catch {
		executionCtx = undefined;
	}
	if (!executionCtx) return;

	const sink = logSink ?? ((line: string) => console.warn(line));
	const guarded = (async () => {
		await runTask();
	})().catch((err: unknown) => {
		try {
			sink(
				JSON.stringify({
					level: "error",
					event: "admin_resync_backfill_error",
					errorName: err instanceof Error ? err.name : "UnknownError",
				}),
			);
		} catch {
			// Bỏ qua lỗi ghi log
		}
	});
	executionCtx.waitUntil(guarded);
}

/**
 * Các route giám sát nghi vấn, chặn, gỡ chặn, kháng nghị & đồng bộ lại cho admin (`T4.8` & `T4.13`, mount tại `/api/admin`).
 */
export function createAdminModerationRoutes(options: AdminRouteOptions = {}) {
	const routes = new Hono<AppEnvConfig>();
	const nowFn = options.now ?? (() => Math.floor(Date.now() / 1000));

	routes.use("*", adminModerationNoStore);
	routes.use("*", requireAdmin);

	// ───────────── 1. GET /events/:id/suspects ─────────────
	routes.get(
		"/events/:id/suspects",
		validateRequest("query", suspectsQuerySchema),
		async (c) => {
			const db = c.env.DB;
			const now = nowFn();
			const eventId = parsePositiveIntId(c.req.param("id"), "id");
			await loadAdminEvent(db, eventId);

			const query = c.req.valid("query");

			const { results } = await db
				.prepare(
					`SELECT
					   us.user_id,
					   u.display_name,
					   u.avatar_url,
					   t.id AS team_id,
					   t.name AS team_name,
					   us.score,
					   us.level,
					   us.reasons_json,
					   (
					     SELECT COUNT(*)
					     FROM activity_results ar
					     JOIN activities a ON a.id = ar.activity_id
					     WHERE ar.event_id = us.event_id
					       AND ar.user_id = us.user_id
					       AND a.deleted_at IS NULL
					       AND ar.final_status = 'review'
					   ) AS review_count,
					   (
					     SELECT COUNT(*)
					     FROM activity_results ar
					     JOIN activities a ON a.id = ar.activity_id
					     WHERE ar.event_id = us.event_id
					       AND ar.user_id = us.user_id
					       AND a.deleted_at IS NULL
					       AND ar.final_status = 'rejected'
					   ) AS rejected_count,
					   us.review_status,
					   us.admin_note,
					   EXISTS (
					     SELECT 1 FROM user_blocks ub
					     WHERE ub.user_id = us.user_id
					       AND ub.status = 'active'
					       AND (ub.event_id = us.event_id OR ub.event_id IS NULL)
					       AND (ub.expires_at IS NULL OR ub.expires_at > ?4)
					   ) AS is_blocked,
					   us.last_level_change_at,
					   us.reviewed_at,
					   us.updated_at
					 FROM user_suspicion us
					 JOIN users u ON u.id = us.user_id
					 LEFT JOIN event_participants ep ON ep.event_id = us.event_id AND ep.user_id = us.user_id
					 LEFT JOIN user_event_stats ues ON ues.event_id = us.event_id AND ues.user_id = us.user_id
					 LEFT JOIN teams t ON t.id = COALESCE(ep.team_id, ues.team_id) AND t.event_id = us.event_id
					 WHERE us.event_id = ?1
					   AND u.status != 'revoked'
					   AND (
					     (?2 IS NULL AND us.level IN ('suspect', 'watch'))
					     OR (?2 IS NOT NULL AND us.level = ?2)
					   )
					   AND (?3 IS NULL OR us.review_status = ?3)
					 ORDER BY
					   CASE WHEN us.level = 'suspect' THEN 0 WHEN us.level = 'watch' THEN 1 ELSE 2 END ASC,
					   us.score DESC,
					   us.updated_at DESC,
					   us.user_id ASC`,
				)
				.bind(eventId, query.level ?? null, query.review_status ?? null, now)
				.all<RawSuspectDbRow>();

			const items: SuspectRow[] = results.map((row) => {
				const allReasons = parseSuspicionReasonsJson(row.reasons_json);
				const topReasons = [...allReasons]
					.sort((a, b) => b.points - a.points)
					.slice(0, 3);
				const isNew =
					row.reviewed_at === null ||
					(row.last_level_change_at !== null &&
						row.last_level_change_at > row.reviewed_at);

				return {
					user_id: row.user_id,
					display_name: row.display_name,
					avatar_url: row.avatar_url ?? null,
					team_id: row.team_id ?? null,
					team_name: row.team_name ?? null,
					score: Math.min(100, Math.max(0, round2(row.score))),
					level: row.level,
					top_reasons: topReasons,
					review_count: Number(row.review_count ?? 0),
					rejected_count: Number(row.rejected_count ?? 0),
					review_status: row.review_status,
					admin_note: row.admin_note ?? null,
					is_blocked: row.is_blocked === 1,
					is_new: isNew,
					updated_at: row.updated_at,
				};
			});

			const payload: SuspectsListResponse = { items };
			return respondProjectedJson(c, suspectsListResponseSchema, payload);
		},
	);

	// ───────────── 2. GET /users/:id/risk ─────────────
	routes.get(
		"/users/:id/risk",
		validateRequest("query", userRiskQuerySchema),
		async (c) => {
			const db = c.env.DB;
			const now = nowFn();
			const targetUserId = parsePositiveIntId(c.req.param("id"), "id");
			const { event_id: eventId } = c.req.valid("query");

			const event = await loadAdminEvent(db, eventId);
			const rules = parseRules(event.rules_json);

			const [userRes, suspRes, actRes] = await db.batch([
				db
					.prepare(
						`SELECT
						   u.id,
						   u.display_name,
						   u.avatar_url,
						   u.role,
						   u.status,
						   u.strava_athlete_id,
						   t.id AS team_id,
						   t.name AS team_name,
						   COALESCE(ues.points_km, 0) AS points_km,
						   COALESCE(ues.total_km, 0) AS total_km
						 FROM users u
						 LEFT JOIN event_participants ep ON ep.event_id = ?2 AND ep.user_id = u.id
						 LEFT JOIN user_event_stats ues ON ues.event_id = ?2 AND ues.user_id = u.id
						 LEFT JOIN teams t ON t.id = COALESCE(ep.team_id, ues.team_id) AND t.event_id = ?2
						 WHERE u.id = ?1`,
					)
					.bind(targetUserId, eventId),
				db
					.prepare(
						`SELECT
						   score, level, reasons_json, review_status, cleared_patterns_json,
						   admin_note, first_flagged_at, reviewed_at
						 FROM user_suspicion
						 WHERE event_id = ?1 AND user_id = ?2`,
					)
					.bind(eventId, targetUserId),
				db
					.prepare(
						`SELECT
						   a.id AS activity_id,
						   a.sport_type,
						   a.name,
						   a.start_at,
						   ar.local_date,
						   a.distance_m,
						   ar.distance_km,
						   a.moving_time_s,
						   a.elapsed_time_s,
						   a.device_name,
						   a.gear_id,
						   a.avg_hr,
						   a.max_hr,
						   a.avg_cadence,
						   a.polyline_hash,
						   a.stream_hash,
						   a.metrics_json,
						   ar.auto_status,
						   ar.final_status,
						   ar.override_status,
						   ar.override_reason,
						   ar.risk_score,
						   ar.reasons_json,
						   ar.multiplier
						 FROM activity_results ar
						 JOIN activities a ON a.id = ar.activity_id
						 WHERE ar.event_id = ?1
						   AND ar.user_id = ?2
						   AND a.deleted_at IS NULL
						 ORDER BY a.start_at DESC, a.id DESC`,
					)
					.bind(eventId, targetUserId),
			]);

			const userRow = (userRes?.results[0] ?? null) as {
				id: number;
				display_name: string;
				avatar_url: string | null;
				role: "member" | "admin";
				status: string;
				strava_athlete_id: number;
				team_id: number | null;
				team_name: string | null;
				points_km: number;
				total_km: number;
			} | null;

			if (!userRow) {
				throw new AppError("NOT_FOUND", 404, "User not found");
			}

			const userBlocked = await isBlocked(db, targetUserId, eventId, now);

			const suspRow = (suspRes?.results[0] ?? null) as {
				score: number;
				level: SuspicionLevel;
				reasons_json: string;
				review_status: SuspicionReviewStatus;
				cleared_patterns_json: string;
				admin_note: string | null;
				first_flagged_at: number | null;
				reviewed_at: number | null;
			} | null;

			const rawActivities = (actRes?.results ?? []) as RawRiskActivityDbRow[];
			const halfLifeDays = rules.suspicion.decay_half_life_days;

			const activities: RiskActivityTimelineItem[] = rawActivities.map(
				(row) => {
					const basisTimeS =
						rules.pace_basis === "elapsed_time"
							? row.elapsed_time_s
							: row.moving_time_s;
					const paceSPerKm =
						row.distance_m > 0
							? Math.max(
									0,
									Math.round(basisTimeS / (row.distance_m / METERS_PER_KM)),
								)
							: null;

					const effectiveRisk =
						row.override_status === "valid" ? 0 : Math.max(0, row.risk_score);
					const ageDays = Math.max(0, (now - row.start_at) / 86_400);
					const decayedPoints =
						effectiveRisk > 0
							? round2(effectiveRisk * 0.5 ** (ageDays / halfLifeDays))
							: 0;

					return {
						activity_id: row.activity_id,
						sport_type: row.sport_type,
						name: row.name ?? null,
						start_at: row.start_at,
						local_date: row.local_date,
						distance_km: round3(row.distance_km),
						moving_time_s: row.moving_time_s,
						elapsed_time_s: row.elapsed_time_s,
						pace_s_per_km: paceSPerKm,
						device_name: row.device_name ?? null,
						gear_id: row.gear_id ?? null,
						avg_hr: row.avg_hr ?? null,
						max_hr: row.max_hr ?? null,
						avg_cadence: row.avg_cadence ?? null,
						polyline_hash: row.polyline_hash ?? null,
						stream_hash: row.stream_hash ?? null,
						metrics: parseMetricsObject(row.metrics_json),
						auto_status: row.auto_status,
						final_status: row.final_status,
						override_status: row.override_status ?? null,
						override_reason: row.override_reason ?? null,
						risk_score: Math.max(0, Math.round(row.risk_score)),
						decayed_points: decayedPoints,
						reasons: mapActivityReasons(row.reasons_json, row, rules),
						strava_url: `https://www.strava.com/activities/${row.activity_id}`,
					};
				},
			);

			const activityIds = activities.map((a) => a.activity_id);
			const changes: ActivityChangeItem[] = [];

			for (let offset = 0; offset < activityIds.length; offset += MAX_IN_IDS) {
				const chunk = activityIds.slice(offset, offset + MAX_IN_IDS);
				const placeholders = chunk.map((_, idx) => `?${idx + 1}`).join(", ");
				const { results: changeRows } = await db
					.prepare(
						`SELECT id, activity_id, field, old_value, new_value, changed_at
						 FROM activity_changes
						 WHERE activity_id IN (${placeholders})
						 ORDER BY changed_at DESC, id DESC`,
					)
					.bind(...chunk)
					.all<ActivityChangeItem>();
				changes.push(...changeRows);
			}
			changes.sort((a, b) =>
				b.changed_at !== a.changed_at
					? b.changed_at - a.changed_at
					: b.id - a.id,
			);

			const payload: UserRiskResponse = {
				user: {
					id: userRow.id,
					display_name: userRow.display_name,
					avatar_url: userRow.avatar_url ?? null,
					team_id: userRow.team_id ?? null,
					team_name: userRow.team_name ?? null,
					points_km: Math.max(0, round3(Number(userRow.points_km ?? 0))),
					total_km: Math.max(0, round3(Number(userRow.total_km ?? 0))),
					is_blocked: userBlocked,
					role: userRow.role,
					is_deleted:
						userRow.strava_athlete_id < 0 || userRow.status === "revoked",
				},
				suspicion: suspRow
					? {
							score: Math.min(100, Math.max(0, round2(suspRow.score))),
							level: suspRow.level,
							reasons: parseSuspicionReasonsJson(suspRow.reasons_json),
							review_status: suspRow.review_status,
							cleared_patterns: parseClearedPatternsJson(
								suspRow.cleared_patterns_json,
							),
							admin_note: suspRow.admin_note ?? null,
							first_flagged_at: suspRow.first_flagged_at ?? null,
							reviewed_at: suspRow.reviewed_at ?? null,
						}
					: {
							score: 0,
							level: "ok",
							reasons: [],
							review_status: "open",
							cleared_patterns: {},
							admin_note: null,
							first_flagged_at: null,
							reviewed_at: null,
						},
				activities,
				changes,
			};

			return respondProjectedJson(c, userRiskResponseSchema, payload);
		},
	);

	// ───────────── 3. POST /users/:id/suspicion/review ─────────────
	routes.post(
		"/users/:id/suspicion/review",
		validateWithReason("json", suspicionReviewSchema),
		async (c) => {
			const admin = currentAdmin(c);
			const db = c.env.DB;
			const now = nowFn();
			const targetUserId = parsePositiveIntId(c.req.param("id"), "id");
			const body = c.req.valid("json");

			await ensureUserExists(db, targetUserId);
			const event = await loadAdminEvent(db, body.event_id);
			if (event.status === "finalized") {
				throw new AppError(
					"EVENT_FINALIZED",
					409,
					"Cannot review suspicion on a finalized event",
				);
			}
			const rules = parseRules(event.rules_json);

			const existingSusp = await db
				.prepare(
					`SELECT score, level, reasons_json, cleared_patterns_json, first_flagged_at, last_level_change_at
					 FROM user_suspicion
					 WHERE event_id = ?1 AND user_id = ?2`,
				)
				.bind(body.event_id, targetUserId)
				.first<{
					score: number;
					level: SuspicionLevel;
					reasons_json: string;
					cleared_patterns_json: string;
					first_flagged_at: number | null;
					last_level_change_at: number | null;
				}>();

			if (body.status === "cleared") {
				const existingReasons = parseSuspicionReasonsJson(
					existingSusp?.reasons_json ?? null,
				);
				const mergedCleared = parseClearedPatternsJson(
					existingSusp?.cleared_patterns_json ?? null,
				);
				const codesToClear =
					body.clear_patterns !== undefined
						? [...new Set(body.clear_patterns)]
						: [...new Set(existingReasons.map((r) => r.code))];
				const clearedUntil = now + CLEAR_PATTERN_TTL_SECONDS;
				for (const code of codesToClear) {
					mergedCleared[code] = clearedUntil;
				}

				const remainingReasons = existingReasons.filter((r) => {
					const until = mergedCleared[r.code];
					return until === undefined || until <= now;
				});
				const recomputedScore = Math.min(
					100,
					Math.max(
						0,
						round2(remainingReasons.reduce((sum, r) => sum + r.points, 0)),
					),
				);
				const recomputedLevel = computeLevelFromScore(recomputedScore, rules);
				const nextLastLevelChangeAt =
					existingSusp && existingSusp.level !== recomputedLevel
						? now
						: (existingSusp?.last_level_change_at ?? null);

				await db.batch([
					db
						.prepare(
							`INSERT INTO user_suspicion (
							   event_id, user_id, score, level, reasons_json, review_status,
							   cleared_patterns_json, admin_note, first_flagged_at, last_level_change_at,
							   reviewed_by, reviewed_at, updated_at
							 ) VALUES (?1, ?2, ?3, ?4, ?5, 'cleared', ?6, ?7, ?8, ?9, ?10, ?11, ?11)
							 ON CONFLICT (event_id, user_id) DO UPDATE SET
							   score                 = excluded.score,
							   level                 = excluded.level,
							   reasons_json          = excluded.reasons_json,
							   review_status         = 'cleared',
							   cleared_patterns_json = excluded.cleared_patterns_json,
							   admin_note            = excluded.admin_note,
							   last_level_change_at  = excluded.last_level_change_at,
							   reviewed_by           = excluded.reviewed_by,
							   reviewed_at           = excluded.reviewed_at,
							   updated_at            = excluded.updated_at`,
						)
						.bind(
							body.event_id,
							targetUserId,
							recomputedScore,
							recomputedLevel,
							JSON.stringify(remainingReasons),
							JSON.stringify(mergedCleared),
							body.note,
							existingSusp?.first_flagged_at ?? null,
							nextLastLevelChangeAt,
							admin.id,
							now,
						),
					prepareAuditInsert(db, {
						eventId: body.event_id,
						actor: { id: admin.id, role: "admin" },
						action: "clear_suspect",
						targetType: "user",
						targetId: targetUserId,
						reason: body.note,
						result: "cleared",
						payload: {
							review_status: "cleared",
							cleared_patterns: codesToClear,
							cleared_until: clearedUntil,
						},
						nowSec: now,
					}),
				]);

				const evalRes = await evaluateUser(
					db,
					body.event_id,
					targetUserId,
					now,
				);
				if (evalRes.rowsWritten > 0) {
					await emitLeaderboardChanged(
						c,
						options,
						[body.event_id],
						[targetUserId],
					);
				}

				const latest = await db
					.prepare(
						`SELECT score, level, review_status, cleared_patterns_json, admin_note, reviewed_at
						 FROM user_suspicion
						 WHERE event_id = ?1 AND user_id = ?2`,
					)
					.bind(body.event_id, targetUserId)
					.first<{
						score: number;
						level: SuspicionLevel;
						review_status: SuspicionReviewStatus;
						cleared_patterns_json: string;
						admin_note: string | null;
						reviewed_at: number | null;
					}>();

				return c.json({
					event_id: body.event_id,
					user_id: targetUserId,
					score: latest ? Math.min(100, Math.max(0, round2(latest.score))) : 0,
					level: latest?.level ?? "ok",
					review_status: latest?.review_status ?? "cleared",
					cleared_patterns: parseClearedPatternsJson(
						latest?.cleared_patterns_json ?? null,
					),
					admin_note: latest?.admin_note ?? body.note,
					reviewed_at: latest?.reviewed_at ?? now,
				});
			}

			// status === "confirmed" — chỉ ghi nhận, TUYỆT ĐỐI KHÔNG tự tạo user_blocks!
			await db.batch([
				db
					.prepare(
						`INSERT INTO user_suspicion (
						   event_id, user_id, score, level, reasons_json, review_status,
						   cleared_patterns_json, admin_note, first_flagged_at, last_level_change_at,
						   reviewed_by, reviewed_at, updated_at
						 ) VALUES (?1, ?2, ?3, ?4, ?5, 'confirmed', ?6, ?7, ?8, ?9, ?10, ?11, ?11)
						 ON CONFLICT (event_id, user_id) DO UPDATE SET
						   review_status = 'confirmed',
						   admin_note    = excluded.admin_note,
						   reviewed_by   = excluded.reviewed_by,
						   reviewed_at   = excluded.reviewed_at,
						   updated_at    = excluded.updated_at`,
					)
					.bind(
						body.event_id,
						targetUserId,
						existingSusp?.score ?? 0,
						existingSusp?.level ?? "ok",
						existingSusp?.reasons_json ?? "[]",
						existingSusp?.cleared_patterns_json ?? "{}",
						body.note,
						existingSusp?.first_flagged_at ?? null,
						existingSusp?.last_level_change_at ?? null,
						admin.id,
						now,
					),
				prepareAuditInsert(db, {
					eventId: body.event_id,
					actor: { id: admin.id, role: "admin" },
					action: "clear_suspect",
					targetType: "user",
					targetId: targetUserId,
					reason: body.note,
					result: "confirmed",
					payload: {
						review_status: "confirmed",
					},
					nowSec: now,
				}),
			]);

			return c.json({
				event_id: body.event_id,
				user_id: targetUserId,
				score: existingSusp
					? Math.min(100, Math.max(0, round2(existingSusp.score)))
					: 0,
				level: existingSusp?.level ?? "ok",
				review_status: "confirmed" as const,
				cleared_patterns: parseClearedPatternsJson(
					existingSusp?.cleared_patterns_json ?? null,
				),
				admin_note: body.note,
				reviewed_at: now,
			});
		},
	);

	// ───────────── 4. POST /users/:id/block ─────────────
	routes.post(
		"/users/:id/block",
		validateWithReason("json", blockUserSchema),
		async (c) => {
			const admin = currentAdmin(c);
			const db = c.env.DB;
			const now = nowFn();
			const targetUserId = parsePositiveIntId(c.req.param("id"), "id");
			const body = c.req.valid("json");

			if (
				body.expires_at !== undefined &&
				body.expires_at !== null &&
				body.expires_at <= now
			) {
				throw new AppError(
					"VALIDATION_ERROR",
					400,
					"expires_at: Must be greater than current timestamp",
				);
			}

			await assertBlockable(
				db,
				targetUserId,
				admin.id,
				parseAdminAthleteIds(c.env.ADMIN_ATHLETE_IDS),
			);

			if (body.event_id !== null) {
				const event = await loadAdminEvent(db, body.event_id);
				if (event.status === "finalized") {
					throw new AppError(
						"EVENT_FINALIZED",
						409,
						"Cannot block user on a finalized event",
					);
				}
			}

			const existingActiveSameScope =
				body.event_id !== null
					? await db
							.prepare(
								`SELECT id FROM user_blocks
								 WHERE user_id = ?1
								   AND event_id = ?2
								   AND status = 'active'
								   AND (expires_at IS NULL OR expires_at > ?3)
								 LIMIT 1`,
							)
							.bind(targetUserId, body.event_id, now)
							.first<{ id: number }>()
					: await db
							.prepare(
								`SELECT id FROM user_blocks
								 WHERE user_id = ?1
								   AND event_id IS NULL
								   AND status = 'active'
								   AND (expires_at IS NULL OR expires_at > ?2)
								 LIMIT 1`,
							)
							.bind(targetUserId, now)
							.first<{ id: number }>();

			if (existingActiveSameScope !== null) {
				throw new AppError(
					"ALREADY_BLOCKED",
					409,
					"User already has an active block in this scope",
				);
			}

			const reasonPublic =
				body.reason_public && body.reason_public.length > 0
					? body.reason_public
					: DEFAULT_PUBLIC_BLOCK_REASONS[body.reason_code];
			const expiresAt = body.expires_at ?? null;

			const statsUpdateStmt =
				body.event_id !== null
					? db
							.prepare(
								`UPDATE user_event_stats
								 SET blocked = 1, updated_at = ?1
								 WHERE event_id = ?2 AND user_id = ?3`,
							)
							.bind(now, body.event_id, targetUserId)
					: db
							.prepare(
								`UPDATE user_event_stats
								 SET blocked = 1, updated_at = ?1
								 WHERE user_id = ?2
								   AND event_id IN (SELECT id FROM events WHERE status != 'finalized')`,
							)
							.bind(now, targetUserId);

			const [insertRes] = await db.batch([
				db
					.prepare(
						`INSERT INTO user_blocks (
						   user_id, event_id, status, reason_code, reason_public, reason_internal,
						   blocked_by, blocked_at, expires_at
						 ) VALUES (?1, ?2, 'active', ?3, ?4, ?5, ?6, ?7, ?8)
						 RETURNING id`,
					)
					.bind(
						targetUserId,
						body.event_id,
						body.reason_code,
						reasonPublic,
						body.reason_internal,
						admin.id,
						now,
						expiresAt,
					),
				statsUpdateStmt,
				prepareAuditInsert(db, {
					eventId: body.event_id,
					actor: { id: admin.id, role: "admin" },
					action: "block_user",
					targetType: "user",
					targetId: targetUserId,
					reason: body.reason_internal,
					result: "blocked",
					payload: {
						scope: body.event_id === null ? "global" : "event",
						reason_code: body.reason_code,
						reason_public: reasonPublic,
						expires_at: expiresAt,
					},
					nowSec: now,
				}),
			]);

			const insertedBlock = (insertRes?.results[0] ?? null) as {
				id: number;
			} | null;
			if (!insertedBlock) {
				throw new AppError("INTERNAL", 500, "Failed to create block record");
			}

			const affectedEventIds =
				body.event_id !== null
					? [body.event_id]
					: await listNonFinalizedUserEventIds(db, targetUserId);
			await emitLeaderboardChanged(c, options, affectedEventIds, [
				targetUserId,
			]);

			const createdRow = await loadAdminBlockById(db, insertedBlock.id);
			return respondProjectedJson(c, adminBlockRowSchema, createdRow, 201);
		},
	);

	// ───────────── 5. POST /blocks/:id/unblock ─────────────
	routes.post(
		"/blocks/:id/unblock",
		validateWithReason("json", unblockSchema),
		async (c) => {
			const admin = currentAdmin(c);
			const db = c.env.DB;
			const now = nowFn();
			const blockId = parsePositiveIntId(c.req.param("id"), "id");
			const body = c.req.valid("json");

			const block = await db
				.prepare(
					"SELECT id, user_id, event_id, status FROM user_blocks WHERE id = ?1",
				)
				.bind(blockId)
				.first<{
					id: number;
					user_id: number;
					event_id: number | null;
					status: "active" | "lifted" | "expired";
				}>();

			if (!block) {
				throw new AppError("NOT_FOUND", 404, "Block not found");
			}
			if (block.status !== "active") {
				throw new AppError("VALIDATION_ERROR", 409, "Block is not active");
			}

			if (block.event_id !== null) {
				const event = await loadAdminEvent(db, block.event_id);
				if (event.status === "finalized") {
					throw new AppError(
						"EVENT_FINALIZED",
						409,
						"Cannot unblock user on a finalized event",
					);
				}
			}

			await db.batch([
				db
					.prepare(
						`UPDATE user_blocks
						 SET status = 'lifted', lifted_by = ?1, lifted_at = ?2, lift_note = ?3
						 WHERE id = ?4`,
					)
					.bind(admin.id, now, body.note, block.id),
				prepareResetUnblockedStatsStmt(db, {
					userId: block.user_id,
					liftedBlockId: block.id,
					eventId: block.event_id,
					now,
				}),
				prepareAuditInsert(db, {
					eventId: block.event_id,
					actor: { id: admin.id, role: "admin" },
					action: "unblock_user",
					targetType: "user",
					targetId: block.user_id,
					reason: body.note,
					result: "lifted",
					payload: { block_id: block.id },
					nowSec: now,
				}),
			]);

			if (block.event_id !== null) {
				await evaluateUser(db, block.event_id, block.user_id, now);
				await emitLeaderboardChanged(
					c,
					options,
					[block.event_id],
					[block.user_id],
				);
			} else {
				const evalAll = await evaluateUserAllEvents(db, block.user_id, now);
				const userEvents = await listNonFinalizedUserEventIds(
					db,
					block.user_id,
				);
				await emitLeaderboardChanged(
					c,
					options,
					[...evalAll.evaluatedEventIds, ...userEvents],
					[block.user_id],
				);
			}

			const updatedRow = await loadAdminBlockById(db, block.id);
			return respondProjectedJson(c, adminBlockRowSchema, updatedRow);
		},
	);

	// ───────────── 6. GET /blocks ─────────────
	routes.get(
		"/blocks",
		validateRequest("query", adminBlocksQuerySchema),
		async (c) => {
			const db = c.env.DB;
			const query = c.req.valid("query");

			const { results } = await db
				.prepare(
					`${SELECT_ADMIN_BLOCKS_BASE_SQL}
					 WHERE (?1 IS NULL OR ub.status = ?1)
					   AND (?2 IS NULL OR ub.event_id = ?2)
					 ORDER BY ub.blocked_at DESC, ub.id DESC`,
				)
				.bind(query.status ?? null, query.event_id ?? null)
				.all<RawAdminBlockDbRow>();

			const payload: AdminBlocksListResponse = {
				items: results.map(mapAdminBlockRow),
			};
			return respondProjectedJson(c, adminBlocksListResponseSchema, payload);
		},
	);

	// ───────────── 7. GET /appeals ─────────────
	routes.get(
		"/appeals",
		validateRequest("query", adminAppealsQuerySchema),
		async (c) => {
			const db = c.env.DB;
			const query = c.req.valid("query");

			const { results } = await db
				.prepare(
					`${SELECT_ADMIN_APPEALS_BASE_SQL}
					 WHERE ba.status = ?1
					   AND (?2 IS NULL OR ub.event_id = ?2)
					 ORDER BY ba.created_at DESC, ba.id DESC`,
				)
				.bind(query.status, query.event_id ?? null)
				.all<RawAdminAppealDbRow>();

			const payload: AdminAppealsListResponse = {
				items: results.map(mapAdminAppealRow),
			};
			return respondProjectedJson(c, adminAppealsListResponseSchema, payload);
		},
	);

	// ───────────── 8. POST /appeals/:id/resolve ─────────────
	routes.post(
		"/appeals/:id/resolve",
		validateWithReason("json", resolveAppealSchema),
		async (c) => {
			const admin = currentAdmin(c);
			const db = c.env.DB;
			const now = nowFn();
			const appealId = parsePositiveIntId(c.req.param("id"), "id");
			const body = c.req.valid("json");

			const row = await db
				.prepare(
					`SELECT
					   ba.id,
					   ba.block_id,
					   ba.user_id,
					   ba.status AS appeal_status,
					   ub.event_id,
					   ub.status AS block_status,
					   ub.blocked_by
					 FROM block_appeals ba
					 JOIN user_blocks ub ON ub.id = ba.block_id
					 WHERE ba.id = ?1`,
				)
				.bind(appealId)
				.first<{
					id: number;
					block_id: number;
					user_id: number;
					appeal_status: "open" | "accepted" | "rejected";
					event_id: number | null;
					block_status: "active" | "lifted" | "expired";
					blocked_by: number;
				}>();

			if (!row) {
				throw new AppError("NOT_FOUND", 404, "Appeal not found");
			}

			// BR-20: Admin đã ban hành lệnh chặn KHÔNG ĐƯỢC tự xử lý kháng nghị của chính quyết định đó
			if (admin.id === row.blocked_by) {
				throw new AppError(
					"APPEAL_SAME_ADMIN",
					403,
					"Admin who issued the block cannot resolve its appeal",
				);
			}

			if (row.appeal_status !== "open") {
				throw new AppError(
					"VALIDATION_ERROR",
					409,
					"Appeal has already been resolved",
				);
			}

			if (row.event_id !== null) {
				const event = await loadAdminEvent(db, row.event_id);
				if (event.status === "finalized") {
					throw new AppError(
						"EVENT_FINALIZED",
						409,
						"Cannot resolve appeal on a finalized event",
					);
				}
			}

			if (body.decision === "accepted") {
				await db.batch([
					db
						.prepare(
							`UPDATE block_appeals
							 SET status = 'accepted', resolved_by = ?1, resolved_at = ?2, resolution_note = ?3
							 WHERE id = ?4 AND status = 'open'`,
						)
						.bind(admin.id, now, body.note, row.id),
					db
						.prepare(
							`UPDATE user_blocks
							 SET status = 'lifted', lifted_by = ?1, lifted_at = ?2, lift_note = ?3
							 WHERE id = ?4`,
						)
						.bind(admin.id, now, body.note, row.block_id),
					prepareResetUnblockedStatsStmt(db, {
						userId: row.user_id,
						liftedBlockId: row.block_id,
						eventId: row.event_id,
						now,
					}),
					prepareAuditInsert(db, {
						eventId: row.event_id,
						actor: { id: admin.id, role: "admin" },
						action: "resolve_appeal",
						targetType: "appeal",
						targetId: row.id,
						reason: body.note,
						result: "accepted",
						payload: {
							block_id: row.block_id,
							user_id: row.user_id,
							decision: "accepted",
						},
						nowSec: now,
					}),
					prepareAuditInsert(db, {
						eventId: row.event_id,
						actor: { id: admin.id, role: "admin" },
						action: "unblock_user",
						targetType: "user",
						targetId: row.user_id,
						reason: body.note,
						result: "lifted",
						payload: {
							block_id: row.block_id,
							appeal_id: row.id,
						},
						nowSec: now,
					}),
				]);

				if (row.event_id !== null) {
					await evaluateUser(db, row.event_id, row.user_id, now);
					await emitLeaderboardChanged(
						c,
						options,
						[row.event_id],
						[row.user_id],
					);
				} else {
					const evalAll = await evaluateUserAllEvents(db, row.user_id, now);
					const userEvents = await listNonFinalizedUserEventIds(
						db,
						row.user_id,
					);
					await emitLeaderboardChanged(
						c,
						options,
						[...evalAll.evaluatedEventIds, ...userEvents],
						[row.user_id],
					);
				}
			} else {
				await db.batch([
					db
						.prepare(
							`UPDATE block_appeals
							 SET status = 'rejected', resolved_by = ?1, resolved_at = ?2, resolution_note = ?3
							 WHERE id = ?4 AND status = 'open'`,
						)
						.bind(admin.id, now, body.note, row.id),
					prepareAuditInsert(db, {
						eventId: row.event_id,
						actor: { id: admin.id, role: "admin" },
						action: "resolve_appeal",
						targetType: "appeal",
						targetId: row.id,
						reason: body.note,
						result: "rejected",
						payload: {
							block_id: row.block_id,
							user_id: row.user_id,
							decision: "rejected",
						},
						nowSec: now,
					}),
				]);
			}

			const updatedAppeal = await loadAdminAppealById(db, row.id);
			return respondProjectedJson(c, adminAppealRowSchema, updatedAppeal);
		},
	);

	// ───────────── 9. POST /users/:id/resync ─────────────
	routes.post(
		"/users/:id/resync",
		validateRequest("json", adminResyncUserSchema),
		async (c) => {
			const admin = currentAdmin(c);
			const db = c.env.DB;
			const now = nowFn();
			const targetUserId = parsePositiveIntId(c.req.param("id"), "id");
			const body = c.req.valid("json");

			await ensureUserExists(db, targetUserId);
			const event = await loadAdminEvent(db, body.event_id);
			if (event.status === "finalized") {
				throw new AppError(
					"EVENT_FINALIZED",
					409,
					"Cannot resync user on a finalized event",
				);
			}

			const afterTs = event.start_at;
			const beforeTs = Math.min(now, event.end_at);

			await db.batch([
				db
					.prepare(
						`INSERT INTO backfill_jobs (
						   user_id, after_ts, before_ts, next_page, pending_detail_ids_json, status, last_error, updated_at
						 ) VALUES (?1, ?2, ?3, 1, '[]', 'pending', NULL, ?4)
						 ON CONFLICT(user_id) DO UPDATE SET
						   after_ts                = excluded.after_ts,
						   before_ts               = excluded.before_ts,
						   next_page               = 1,
						   pending_detail_ids_json = '[]',
						   status                  = 'pending',
						   last_error              = NULL,
						   updated_at              = excluded.updated_at`,
					)
					.bind(targetUserId, afterTs, beforeTs, now),
				prepareAuditInsert(db, {
					eventId: event.id,
					actor: { id: admin.id, role: "admin" },
					action: "resync_user",
					targetType: "user",
					targetId: targetUserId,
					reason: null,
					result: "queued",
					payload: {
						event_id: event.id,
						after_ts: afterTs,
						before_ts: beforeTs,
					},
					nowSec: now,
				}),
			]);

			scheduleAdminWaitUntil(
				c,
				() =>
					runUserBackfill(targetUserId, c.env, {
						stravaFetch: options.stravaFetch,
						now: () => now,
						logSink: options.logSink,
					}),
				options.logSink,
			);

			return c.json({ queued: true });
		},
	);

	// ───────────── 10. DELETE /users/:id (Admin xoá & ẩn danh tài khoản) ─────────────
	routes.delete(
		"/users/:id",
		validateWithReason("json", adminDeleteUserSchema),
		async (c) => {
			const admin = currentAdmin(c);
			const db = c.env.DB;
			const now = nowFn();
			const fetchImpl: typeof fetch =
				options.stravaFetch ?? ((input, init) => fetch(input, init));
			const logSink = options.logSink ?? ((line: string) => console.warn(line));
			const targetUserId = parsePositiveIntId(c.req.param("id"), "id");
			const body = c.req.valid("json");

			const resolvedEventId = body.event_id ?? null;
			if (resolvedEventId !== null) {
				await loadAdminEvent(db, resolvedEventId);
			}

			const targetUser = await db
				.prepare(
					"SELECT id, strava_athlete_id, role, status FROM users WHERE id = ?1",
				)
				.bind(targetUserId)
				.first<{
					id: number;
					strava_athlete_id: number;
					role: "member" | "admin";
					status: string;
				}>();

			if (!targetUser || targetUser.strava_athlete_id < 0) {
				throw new AppError(
					"NOT_FOUND",
					404,
					"User not found or already deleted",
				);
			}

			if (targetUser.role === "admin" || targetUser.id === admin.id) {
				throw new AppError("FORBIDDEN", 403, "Cannot delete an admin account");
			}

			await bestEffortDeauthorizeStrava({
				env: c.env,
				userId: targetUser.id,
				now: nowFn,
				fetchImpl,
				logSink,
			});

			const anonymizeStmt = await prepareAnonymizeUser(db, {
				userId: targetUser.id,
				stravaAthleteId: targetUser.strava_athlete_id,
				athleteHashKey: c.env.ATHLETE_HASH_KEY,
				now,
			});

			await db.batch([
				db
					.prepare("DELETE FROM strava_tokens WHERE user_id = ?1")
					.bind(targetUser.id),
				db
					.prepare("DELETE FROM backfill_jobs WHERE user_id = ?1")
					.bind(targetUser.id),
				db
					.prepare("DELETE FROM user_suspicion WHERE user_id = ?1")
					.bind(targetUser.id),
				db
					.prepare("DELETE FROM rate_limits WHERE user_id = ?1")
					.bind(targetUser.id),
				prepareHardDeleteUserActivityChanges(db, targetUser.id),
				prepareHardDeleteUserActivities(db, targetUser.id),
				db
					.prepare("DELETE FROM sessions WHERE user_id = ?1")
					.bind(targetUser.id),
				anonymizeStmt,
				prepareAuditInsert(db, {
					eventId: resolvedEventId,
					actor: { id: admin.id, role: "admin" },
					action: "delete_account",
					targetType: "user",
					targetId: targetUser.id,
					reason: body.reason,
					result: "deleted",
					payload: null,
					nowSec: now,
				}),
			]);

			const evalAll = await evaluateUserAllEvents(db, targetUser.id, now);
			await purgeRevokedFromLeaderboardRooms(c.env, targetUser.id, {
				logSink,
			});
			if (
				options.onLeaderboardChanged &&
				evalAll.evaluatedEventIds.length > 0
			) {
				await options.onLeaderboardChanged(c.env, evalAll.evaluatedEventIds, [
					targetUser.id,
				]);
			}

			c.header("Cache-Control", "private, no-store");
			return c.body(null, 204);
		},
	);

	return routes;
}
