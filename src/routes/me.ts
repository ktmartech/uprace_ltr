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
import { hasActivityReadScope } from "../auth/oauth";
import { type AuthUser, requireAuth } from "../auth/session";
import type { Env } from "../env";
import type { AppEnvConfig } from "../middleware/common";
import { requireConsent } from "../middleware/consent";
import { validateRequest } from "../middleware/validate";
import { runUserBackfill } from "../strava/backfill";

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

function isUniqueConstraintError(err: unknown): boolean {
	return err instanceof Error && /UNIQUE constraint failed/i.test(err.message);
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

export function createMeRoutes(options: MeRouteOptions = {}) {
	const routes = new Hono<AppEnvConfig>();
	const nowFn = options.now ?? (() => Math.floor(Date.now() / 1000));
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

	return routes;
}
