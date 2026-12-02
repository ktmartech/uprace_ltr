import { AppError } from "@shared/errors";
import {
	type AppealCreatedResponse,
	type AppealStatus,
	appealCreatedResponseSchema,
	appealCreateSchema,
	CONSENT_VERSION,
	type MeResponse,
	type MyBlockItem,
	meResponseSchema,
	patchMeSchema,
	type ResyncResponse,
	resyncResponseSchema,
} from "@shared/me";
import { type Context, Hono } from "hono";
import {
	prepareHardDeleteUserActivities,
	prepareHardDeleteUserActivityChanges,
} from "../activities/repo";
import { prepareAnonymizeUser } from "../auth/anonymize";
import { decrypt } from "../auth/crypto";
import { hasActivityReadScope } from "../auth/oauth";
import {
	type AuthUser,
	clearSessionCookie,
	requireAuth,
} from "../auth/session";
import type { Env } from "../env";
import type { AppEnvConfig } from "../middleware/common";
import { requireConsent } from "../middleware/consent";
import { validateRequest } from "../middleware/validate";
import { evaluateUserAllEvents } from "../scoring/evaluate-user";
import { prepareAuditInsert } from "../services/audit";
import { purgeRevokedFromLeaderboardRooms } from "../services/notify-leaderboard";
import { runUserBackfill } from "../strava/backfill";
import { StravaClient } from "../strava/client";

export const STRAVA_DEAUTHORIZE_URL =
	"https://www.strava.com/oauth/deauthorize";
export const ME_RESYNC_WINDOW_SECONDS = 600; // 10 phút
export const ME_RESYNC_WINDOW_DAYS = 7;

export interface MeRouteOptions {
	readonly now?: () => number;
	readonly stravaFetch?: typeof fetch;
	readonly logSink?: (line: string) => void;
	readonly runBackfill?: (userId: number, env: Env) => Promise<unknown>;
}

interface MeRow {
	id: number;
	display_name: string;
	avatar_url: string | null;
	sex: "M" | "F" | null;
	role: "member" | "admin";
	consent_at: number | null;
	consent_version: number | null;
	scope: string | null;
}

interface MeActiveBlockDbRow {
	id: number;
	event_id: number | null;
	event_slug: string | null;
	event_name: string | null;
	reason_public: string;
	expires_at: number | null;
	appeal_status: AppealStatus | null;
}

const SAFE_ERROR_CODE_RE = /^[A-Za-z0-9_:-]{1,64}$/;

function isUniqueConstraintError(err: unknown): boolean {
	return err instanceof Error && /UNIQUE constraint failed/i.test(err.message);
}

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

function scheduleMeWaitUntil(
	c: Context<AppEnvConfig>,
	runTask: () => Promise<unknown>,
	logSink: (line: string) => void,
): void {
	let executionCtx: { waitUntil(promise: Promise<unknown>): void } | undefined;
	try {
		executionCtx = c.executionCtx;
	} catch {
		executionCtx = undefined;
	}
	if (!executionCtx) return;

	const guarded = (async () => {
		await runTask();
	})().catch((err: unknown) => {
		try {
			logSink(
				JSON.stringify({
					level: "error",
					event: "me_resync_backfill_error",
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
 * Chỉ đọc đúng các cột công khai của hợp đồng `GET /api/me` + `blocks[]` (projection ở server, rule 07).
 * Tuyệt đối KHÔNG đọc `reason_internal` hay `blocked_by`.
 */
async function loadMe(
	db: D1Database,
	userId: number,
	nowSec: number,
): Promise<MeResponse> {
	const [userRes, blocksRes] = await db.batch([
		db
			.prepare(
				`SELECT u.id, u.display_name, u.avatar_url, u.sex, u.role, u.consent_at, u.consent_version, t.scope
				 FROM users u
				 LEFT JOIN strava_tokens t ON t.user_id = u.id
				 WHERE u.id = ?1`,
			)
			.bind(userId),
		db
			.prepare(
				`SELECT
				   ub.id,
				   ub.event_id,
				   e.slug AS event_slug,
				   e.name AS event_name,
				   ub.reason_public,
				   ub.expires_at,
				   (
				     SELECT ba.status
				     FROM block_appeals ba
				     WHERE ba.block_id = ub.id
				     ORDER BY ba.created_at DESC, ba.id DESC
				     LIMIT 1
				   ) AS appeal_status
				 FROM user_blocks ub
				 LEFT JOIN events e ON e.id = ub.event_id
				 WHERE ub.user_id = ?1
				   AND ub.status = 'active'
				   AND (ub.expires_at IS NULL OR ub.expires_at > ?2)
				 ORDER BY CASE WHEN ub.event_id IS NULL THEN 0 ELSE 1 END ASC, ub.blocked_at DESC, ub.id DESC`,
			)
			.bind(userId, nowSec),
	]);

	const row = (userRes?.results[0] ?? null) as MeRow | null;
	if (!row) {
		throw new AppError("UNAUTHENTICATED", 401, "Authentication required");
	}

	const rawBlocks = (blocksRes?.results ?? []) as MeActiveBlockDbRow[];
	const blocks: MyBlockItem[] = rawBlocks.map((b) => ({
		id: b.id,
		scope: b.event_id === null ? "global" : "event",
		event_slug: b.event_slug ?? null,
		event_name: b.event_name ?? null,
		reason_public: b.reason_public,
		expires_at: b.expires_at ?? null,
		appeal_status: b.appeal_status ?? null,
	}));

	// Parse qua schema strict: trường nào ngoài hợp đồng lọt vào sẽ lỗi ngay ở đây.
	// Lệch schema là lỗi SERVER → 500 INTERNAL (không để handler chung biến ZodError thành 400 kèm tên trường).
	const parsed = meResponseSchema.safeParse({
		id: row.id,
		display_name: row.display_name,
		avatar_url: row.avatar_url,
		sex: row.sex,
		role: row.role,
		// Đồng ý bản consent cũ coi như chưa đồng ý → giao diện tự hỏi lại bản mới
		consent_at: row.consent_version === CONSENT_VERSION ? row.consent_at : null,
		scope_ok: row.scope !== null && hasActivityReadScope(row.scope),
		blocks,
	});
	if (!parsed.success) {
		throw new AppError("INTERNAL", 500, "Profile data is inconsistent");
	}
	return parsed.data;
}

function currentUser(c: Context<AppEnvConfig>): AuthUser {
	const user = c.get("user");
	if (!user) {
		throw new AppError("UNAUTHENTICATED", 401, "Authentication required");
	}
	return user;
}

function currentUserId(c: Context<AppEnvConfig>): number {
	return currentUser(c).id;
}

function respondMe(c: Context<AppEnvConfig>, me: MeResponse) {
	// Dữ liệu cá nhân: không cho proxy/trình duyệt chia sẻ cache.
	c.header("Cache-Control", "private, no-store");
	return c.json(me);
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

export function createMeRoutes(options: MeRouteOptions = {}) {
	const routes = new Hono<AppEnvConfig>();
	const nowFn = options.now ?? (() => Math.floor(Date.now() / 1000));
	const fetchImpl: typeof fetch =
		options.stravaFetch ?? ((input, init) => fetch(input, init));
	const logSink = options.logSink ?? ((line: string) => console.warn(line));
	const backfillRunner =
		options.runBackfill ??
		((userId: number, env: Env) =>
			runUserBackfill(userId, env, {
				stravaFetch: options.stravaFetch,
				now: nowFn,
				logSink: options.logSink,
			}));

	routes.use("*", requireAuth);

	routes.get("/", async (c) =>
		respondMe(c, await loadMe(c.env.DB, currentUserId(c), nowFn())),
	);

	/**
	 * Ghi nhận đồng ý bản consent hiện hành (kèm `consent_version` làm bằng chứng thoả thuận, Strava API Policy §7.4).
	 * Idempotent trong cùng phiên bản: lần sau giữ nguyên mốc đầu tiên; đồng ý bản mới thì ghi mốc mới.
	 */
	routes.post("/consent", async (c) => {
		const userId = currentUserId(c);
		const now = nowFn();
		await c.env.DB.prepare(
			`UPDATE users
			 SET consent_at = ?3, consent_version = ?1, updated_at = ?3
			 WHERE id = ?2 AND (consent_version IS NULL OR consent_version <> ?1)`,
		)
			.bind(CONSENT_VERSION, userId, now)
			.run();
		return respondMe(c, await loadMe(c.env.DB, userId, now));
	});

	routes.patch("/", validateRequest("json", patchMeSchema), async (c) => {
		const userId = currentUserId(c);
		const now = nowFn();
		const body = c.req.valid("json");

		// Một câu UPDATE nguyên tử (rule 03): `sex` chỉ đặt được khi đang NULL (docs/07);
		// nếu `sex` bị từ chối thì `display_name` gửi kèm cũng không đổi.
		const result = await c.env.DB.prepare(
			`UPDATE users
			 SET display_name = COALESCE(?1, display_name),
			     sex          = COALESCE(?2, sex),
			     updated_at   = ?4
			 WHERE id = ?3 AND (?2 IS NULL OR sex IS NULL)`,
		)
			.bind(body.display_name ?? null, body.sex ?? null, userId, now)
			.run();
		if ((result.meta.changes ?? 0) === 0) {
			throw new AppError(
				"VALIDATION_ERROR",
				400,
				"sex: already provided by Strava and cannot be changed",
			);
		}
		return respondMe(c, await loadMe(c.env.DB, userId, now));
	});

	/**
	 * Gửi kháng nghị cho bản ghi chặn đang hiệu lực của chính VĐV (`T4.8`, `docs/10 §4`, `BR-19`).
	 * VĐV đang bị chặn VẪN ĐƯỢC PHÉP gọi (chỉ cần đăng nhập + consent).
	 */
	routes.post(
		"/appeals",
		requireConsent,
		validateRequest("json", appealCreateSchema),
		async (c) => {
			const userId = currentUserId(c);
			const db = c.env.DB;
			const now = nowFn();
			const body = c.req.valid("json");

			const activeBlock = await db
				.prepare(
					`SELECT id
					 FROM user_blocks
					 WHERE id = ?1
					   AND user_id = ?2
					   AND status = 'active'
					   AND (expires_at IS NULL OR expires_at > ?3)`,
				)
				.bind(body.block_id, userId, now)
				.first<{ id: number }>();

			if (!activeBlock) {
				throw new AppError("NOT_FOUND", 404, "Active block not found");
			}

			const existingOpen = await db
				.prepare(
					"SELECT id FROM block_appeals WHERE block_id = ?1 AND status = 'open' LIMIT 1",
				)
				.bind(body.block_id)
				.first<{ id: number }>();

			if (existingOpen) {
				throw new AppError(
					"APPEAL_EXISTS",
					409,
					"An open appeal already exists for this block",
				);
			}

			let inserted: {
				id: number;
				block_id: number;
				status: "open";
				created_at: number;
			} | null = null;

			try {
				inserted = await db
					.prepare(
						`INSERT INTO block_appeals (block_id, user_id, message, status, created_at)
						 VALUES (?1, ?2, ?3, 'open', ?4)
						 RETURNING id, block_id, status, created_at`,
					)
					.bind(body.block_id, userId, body.message, now)
					.first<{
						id: number;
						block_id: number;
						status: "open";
						created_at: number;
					}>();
			} catch (err) {
				if (isUniqueConstraintError(err)) {
					throw new AppError(
						"APPEAL_EXISTS",
						409,
						"An open appeal already exists for this block",
					);
				}
				throw err;
			}

			const parsed = appealCreatedResponseSchema.safeParse(inserted);
			if (!parsed.success) {
				throw new AppError("INTERNAL", 500, "Appeal creation failed");
			}

			c.header("Cache-Control", "private, no-store");
			return c.json<AppealCreatedResponse>(parsed.data, 201);
		},
	);

	/**
	 * Đồng bộ lại hoạt động 7 ngày gần nhất theo yêu cầu VĐV (`T4.13`, `docs/07 §3`).
	 * Giới hạn 1 lần / 10 phút / user qua bảng `rate_limits` (`me_resync:<window10m>`).
	 */
	routes.post("/resync", requireConsent, async (c) => {
		const userId = currentUserId(c);
		const db = c.env.DB;
		const now = nowFn();

		const window10m = Math.floor(now / ME_RESYNC_WINDOW_SECONDS);
		const bucket = `me_resync:${window10m}`;
		const mod =
			((now % ME_RESYNC_WINDOW_SECONDS) + ME_RESYNC_WINDOW_SECONDS) %
			ME_RESYNC_WINDOW_SECONDS;
		const retryAfterSec = ME_RESYNC_WINDOW_SECONDS - mod;

		const rlRow = await db
			.prepare(
				`INSERT INTO rate_limits (user_id, bucket, count)
				 VALUES (?1, ?2, 1)
				 ON CONFLICT(user_id, bucket) DO UPDATE SET count = rate_limits.count + 1
				 WHERE rate_limits.count < 1
				 RETURNING count`,
			)
			.bind(userId, bucket)
			.first<{ count: number }>();

		if (rlRow === null) {
			c.header("Retry-After", String(retryAfterSec));
			throw new AppError(
				"RESYNC_TOO_SOON",
				429,
				`Please wait ${retryAfterSec} seconds before syncing again`,
			);
		}

		const afterTs = now - ME_RESYNC_WINDOW_DAYS * 86_400;
		const beforeTs = now;

		await db.batch([
			db
				.prepare(
					`DELETE FROM rate_limits
					 WHERE user_id = ?1
					   AND bucket LIKE 'me_resync:%'
					   AND CAST(SUBSTR(bucket, 11) AS INTEGER) < ?2`,
				)
				.bind(userId, window10m),
			db
				.prepare(
					`INSERT INTO backfill_jobs (
					   user_id, after_ts, before_ts, next_page, pending_detail_ids_json, status, last_error, updated_at
					 ) VALUES (?1, ?2, ?3, 1, '[]', 'pending', NULL, ?4)
					 ON CONFLICT(user_id) DO UPDATE SET
					   after_ts = CASE
					     WHEN backfill_jobs.status != 'done' AND backfill_jobs.after_ts IS NULL THEN NULL
					     WHEN backfill_jobs.status != 'done' AND backfill_jobs.after_ts < excluded.after_ts THEN backfill_jobs.after_ts
					     ELSE excluded.after_ts
					   END,
					   before_ts               = excluded.before_ts,
					   next_page               = 1,
					   pending_detail_ids_json = '[]',
					   status                  = 'pending',
					   last_error              = NULL,
					   updated_at              = excluded.updated_at`,
				)
				.bind(userId, afterTs, beforeTs, now),
		]);

		scheduleMeWaitUntil(c, () => backfillRunner(userId, c.env), logSink);

		const payload: ResyncResponse = resyncResponseSchema.parse({
			queued: true,
			window_days: ME_RESYNC_WINDOW_DAYS,
		});
		c.header("Cache-Control", "private, no-store");
		return c.json(payload);
	});

	/**
	 * Xoá tài khoản + thu hồi kết nối Strava (`T4.13`, Strava API Policy §7.4, rule 04, rule 07):
	 * - Gọi `POST https://www.strava.com/oauth/deauthorize` best-effort (lỗi Strava không bao giờ chặn xoá cục bộ).
	 * - Xoá cứng dữ liệu Strava + phiên + ẩn danh `users` + ghi `audit_logs(action='delete_account')` trong 1 `db.batch`.
	 * - Giữ `users.id` ẩn danh ("VĐV đã rời #id") để kết quả giải đã chốt, `user_blocks` và `audit_logs` còn khoá ngoại.
	 */
	routes.delete("/", async (c) => {
		const user = currentUser(c);
		const db = c.env.DB;
		const now = nowFn();

		await bestEffortDeauthorizeStrava({
			env: c.env,
			userId: user.id,
			now: nowFn,
			fetchImpl,
			logSink,
		});

		const anonymizeStmt = await prepareAnonymizeUser(db, {
			userId: user.id,
			stravaAthleteId: user.strava_athlete_id,
			athleteHashKey: c.env.ATHLETE_HASH_KEY,
			now,
		});

		await db.batch([
			db.prepare("DELETE FROM strava_tokens WHERE user_id = ?1").bind(user.id),
			db.prepare("DELETE FROM backfill_jobs WHERE user_id = ?1").bind(user.id),
			db.prepare("DELETE FROM user_suspicion WHERE user_id = ?1").bind(user.id),
			db.prepare("DELETE FROM rate_limits WHERE user_id = ?1").bind(user.id),
			prepareHardDeleteUserActivityChanges(db, user.id),
			prepareHardDeleteUserActivities(db, user.id),
			db.prepare("DELETE FROM sessions WHERE user_id = ?1").bind(user.id),
			anonymizeStmt,
			prepareAuditInsert(db, {
				eventId: null,
				actor: { id: user.id, role: user.role },
				action: "delete_account",
				targetType: "user",
				targetId: user.id,
				reason: null,
				result: "deleted",
				payload: null,
				nowSec: now,
			}),
		]);

		await evaluateUserAllEvents(db, user.id, now);
		await purgeRevokedFromLeaderboardRooms(c.env, user.id, {
			logSink,
		});
		clearSessionCookie(c);

		c.header("Cache-Control", "private, no-store");
		return c.body(null, 204);
	});

	return routes;
}
