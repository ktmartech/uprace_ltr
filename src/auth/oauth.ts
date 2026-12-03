import { AppError } from "@shared/errors";
import { sanitizeNextPath } from "@shared/redirect";
import { type Context, Hono } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { z } from "zod";
import type { Env } from "../env";
import type { AppEnvConfig } from "../middleware/common";
import { runUserBackfill } from "../strava/backfill";
import { StravaApiError, StravaClient } from "../strava/client";
import { findAnonymizedUserId, prepareRelinkAnonymizedUser } from "./anonymize";
import { constantTimeEqual, randomId } from "./crypto";
import {
	clearSessionCookie,
	destroySession,
	prepareSessionForAthlete,
	readSessionIdFromCookie,
	setSessionCookie,
	shouldUseSecureCookie,
} from "./session";

export const STRAVA_AUTHORIZE_URL = "https://www.strava.com/oauth/authorize";
/** `activity:read_all` để thấy cả hoạt động "Only me" (docs/05 §2). */
export const STRAVA_OAUTH_SCOPE = "read,activity:read_all";
export const OAUTH_STATE_COOKIE = "oauth_state";
export const OAUTH_STATE_TTL_SECONDS = 600;
/** Trang quay về sau đăng nhập; đã qua `sanitizeNextPath` (docs/24 §5.1). */
export const OAUTH_NEXT_COOKIE = "oauth_next";
const OAUTH_STATE_BYTES = 32;
const CALLBACK_PATH = "/auth/strava/callback";

/** Mã lỗi gửi về trang chủ qua `?auth_error=` để giao diện (T1.10) hiển thị thông báo. */
export type AuthErrorReason = "access_denied" | "scope_missing";

export interface AuthRouteOptions {
	/** Inject `fetch` để test (Strava mock). */
	stravaFetch?: typeof fetch;
	/** Thời gian hiện tại, giây. */
	now?: () => number;
	/** Inject bộ chạy backfill để test callback (mặc định `runUserBackfill`). */
	runBackfill?: (userId: number, env: Env) => Promise<unknown>;
}

// ───────────── Helpers thuần ─────────────

/** Strava trả `scope` dạng "read,activity:read_all"; cần ít nhất quyền đọc hoạt động. */
export function hasActivityReadScope(scope: string): boolean {
	const granted = new Set(scope.split(",").map((s) => s.trim()));
	return granted.has("activity:read") || granted.has("activity:read_all");
}

/** `ADMIN_ATHLETE_IDS="123, 456"` → Set{123, 456}; bỏ qua mục rỗng/không phải số nguyên dương. */
export function parseAdminAthleteIds(raw: string | undefined): Set<number> {
	const ids = new Set<number>();
	for (const part of (raw ?? "").split(",")) {
		const trimmed = part.trim();
		if (/^\d+$/.test(trimmed)) ids.add(Number(trimmed));
	}
	return ids;
}

const nullableText = z
	.string()
	.nullish()
	.transform((v) => {
		const t = v?.trim();
		return t ? t : null;
	});

const athleteSchema = z.object({
	id: z.number().int().positive(),
	firstname: nullableText,
	lastname: nullableText,
	// Strava trả đường dẫn tương đối ("avatar/athlete/large.png") khi chưa có ảnh → bỏ.
	profile: nullableText.transform((v) =>
		v?.startsWith("https://") ? v : null,
	),
	sex: z
		.string()
		.nullish()
		.transform((v) => (v === "M" || v === "F" ? v : null)),
});

type StravaAthlete = z.infer<typeof athleteSchema>;

function displayNameOf(athlete: StravaAthlete): string {
	const name = [athlete.firstname, athlete.lastname]
		.filter(Boolean)
		.join(" ")
		.slice(0, 40);
	return name || `Athlete ${athlete.id}`;
}

/**
 * Upsert `users` theo `strava_athlete_id`. Đăng nhập lại: cập nhật tên/ảnh/giới tính từ Strava,
 * GIỮ `display_name` người dùng đã tự đặt, `revoked` → `active`, `banned` giữ nguyên.
 * Có trong `ADMIN_ATHLETE_IDS` → `admin`; không có thì không hạ quyền (admin có thể được cấp cách khác).
 */
function prepareUpsertUser(
	db: D1Database,
	athlete: StravaAthlete,
	isAdmin: boolean,
): D1PreparedStatement {
	return db
		.prepare(
			`INSERT INTO users (strava_athlete_id, firstname, lastname, display_name, avatar_url, sex, role, status)
			 VALUES (?1, ?2, ?3, ?4, ?5, ?6, CASE WHEN ?7 = 1 THEN 'admin' ELSE 'member' END, 'active')
			 ON CONFLICT(strava_athlete_id) DO UPDATE SET
			   firstname  = excluded.firstname,
			   lastname   = excluded.lastname,
			   avatar_url = excluded.avatar_url,
			   sex        = COALESCE(excluded.sex, users.sex),
			   role       = CASE WHEN ?7 = 1 THEN 'admin' ELSE users.role END,
			   status     = CASE WHEN users.status = 'revoked' THEN 'active' ELSE users.status END,
			   updated_at = unixepoch()`,
		)
		.bind(
			athlete.id,
			athlete.firstname,
			athlete.lastname,
			displayNameOf(athlete),
			athlete.profile,
			athlete.sex,
			isAdmin ? 1 : 0,
		);
}

function stateCookieOptions(c: Context<AppEnvConfig>) {
	return {
		httpOnly: true,
		secure: shouldUseSecureCookie(c.env),
		sameSite: "Lax" as const,
		path: "/auth",
	};
}

function scheduleOAuthWaitUntil(
	c: Context<AppEnvConfig>,
	runTask: () => Promise<unknown>,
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
		console.error(
			JSON.stringify({
				level: "error",
				event: "oauth_backfill_error",
				errorName: err instanceof Error ? err.name : "UnknownError",
			}),
		);
	});
	executionCtx.waitUntil(guarded);
}

// ───────────── Routes ─────────────

export function createAuthRoutes(opts: AuthRouteOptions = {}) {
	const routes = new Hono<AppEnvConfig>();
	const now = opts.now ?? (() => Math.floor(Date.now() / 1000));
	const backfillRunner =
		opts.runBackfill ??
		((userId: number, env: Env) =>
			runUserBackfill(userId, env, {
				stravaFetch: opts.stravaFetch,
				now,
			}));

	routes.get("/strava", (c) => {
		const state = randomId(OAUTH_STATE_BYTES);
		setCookie(c, OAUTH_STATE_COOKIE, state, {
			...stateCookieOptions(c),
			maxAge: OAUTH_STATE_TTL_SECONDS,
		});

		const next = sanitizeNextPath(c.req.query("next"));
		if (next) {
			setCookie(c, OAUTH_NEXT_COOKIE, next, {
				...stateCookieOptions(c),
				maxAge: OAUTH_STATE_TTL_SECONDS,
			});
		} else {
			deleteCookie(c, OAUTH_NEXT_COOKIE, stateCookieOptions(c));
		}

		const url = new URL(STRAVA_AUTHORIZE_URL);
		url.searchParams.set("client_id", c.env.STRAVA_CLIENT_ID);
		url.searchParams.set(
			"redirect_uri",
			new URL(CALLBACK_PATH, c.env.APP_URL).toString(),
		);
		url.searchParams.set("response_type", "code");
		url.searchParams.set("approval_prompt", "auto");
		url.searchParams.set("scope", STRAVA_OAUTH_SCOPE);
		url.searchParams.set("state", state);
		return c.redirect(url.toString(), 302);
	});

	routes.get("/strava/callback", async (c) => {
		// state dùng một lần: luôn xoá cookie, kể cả khi lỗi.
		const expectedState = getCookie(c, OAUTH_STATE_COOKIE);
		deleteCookie(c, OAUTH_STATE_COOKIE, stateCookieOptions(c));
		// Kiểm tra lại giá trị cookie: không tin dữ liệu phía trình duyệt.
		const nextPath = sanitizeNextPath(getCookie(c, OAUTH_NEXT_COOKIE));
		deleteCookie(c, OAUTH_NEXT_COOKIE, stateCookieOptions(c));

		const { state, error, code, scope } = c.req.query();
		if (
			!expectedState ||
			!state ||
			!(await constantTimeEqual(state, expectedState))
		) {
			throw new AppError(
				"OAUTH_STATE_INVALID",
				400,
				"OAuth state is missing or does not match, please try signing in again",
			);
		}

		const failWith = (reason: AuthErrorReason) =>
			c.redirect(`/?auth_error=${reason}`, 302);
		if (error) return failWith("access_denied");
		if (!code) {
			throw new AppError("VALIDATION_ERROR", 400, "Missing authorization code");
		}
		// Người dùng có thể bỏ tick quyền → phải kiểm tra trước khi tạo gì.
		const grantedScope = scope ?? "";
		if (!hasActivityReadScope(grantedScope)) return failWith("scope_missing");

		const client = new StravaClient({
			db: c.env.DB,
			clientId: c.env.STRAVA_CLIENT_ID,
			clientSecret: c.env.STRAVA_CLIENT_SECRET,
			tokenEncKey: c.env.TOKEN_ENC_KEY,
			fetch: opts.stravaFetch,
			now,
		});
		const tokens = await client.exchangeAuthorizationCode(code);
		const athlete = athleteSchema.safeParse(tokens.athlete);
		if (!athlete.success) {
			throw new StravaApiError(200, "Strava returned no valid athlete profile");
		}

		const isAdmin = parseAdminAthleteIds(c.env.ADMIN_ATHLETE_IDS).has(
			athlete.data.id,
		);
		const athleteId = athlete.data.id;
		const existingUser = await c.env.DB.prepare(
			"SELECT id, status FROM users WHERE strava_athlete_id = ?1",
		)
			.bind(athleteId)
			.first<{ id: number; status: string }>();
		// VĐV từng huỷ kết nối đã bị ẩn danh (athlete id gốc bị xoá): tìm lại qua HMAC để nối đúng users.id cũ
		// → giữ lệnh chặn và lịch sử giải đã chốt, thay vì tạo tài khoản mới (docs/18 §8 ý 14).
		const relinkUserId =
			existingUser === null
				? await findAnonymizedUserId(
						c.env.DB,
						athleteId,
						c.env.ATHLETE_HASH_KEY,
					)
				: null;
		const isFirstOrReconnectedLogin =
			existingUser === null || existingUser.status === "revoked";

		const tokenStatement = await client.prepareStoreTokens(
			{ stravaAthleteId: athleteId },
			{
				access_token: tokens.access_token,
				refresh_token: tokens.refresh_token,
				expires_at: tokens.expires_at,
				scope: grantedScope,
			},
		);
		// Chống session fixation: huỷ phiên cũ (nếu có) rồi cấp id mới.
		const previous = await readSessionIdFromCookie(c);
		const session = prepareSessionForAthlete(c.env.DB, athleteId, now());

		// Một batch (D1 chạy như transaction): [nối lại tài khoản ẩn danh] + upsert user + token + đổi phiên — lỗi giữa chừng
		// không để lại user thiếu token hay phiên mồ côi (rule 03).
		await c.env.DB.batch([
			...(relinkUserId !== null
				? [
						prepareRelinkAnonymizedUser(c.env.DB, {
							userId: relinkUserId,
							stravaAthleteId: athleteId,
							displayName: displayNameOf(athlete.data),
						}),
					]
				: []),
			prepareUpsertUser(c.env.DB, athlete.data, isAdmin),
			tokenStatement,
			...(previous
				? [c.env.DB.prepare("DELETE FROM sessions WHERE id = ?").bind(previous)]
				: []),
			session.statement,
		]);
		await setSessionCookie(c, session.sessionId);

		// Kích hoạt backfill sau lần đăng nhập đầu tiên (hoặc kết nối lại sau khi revoke) qua waitUntil (T2.10)
		if (isFirstOrReconnectedLogin) {
			const savedUser = await c.env.DB.prepare(
				"SELECT id FROM users WHERE strava_athlete_id = ?1",
			)
				.bind(athleteId)
				.first<{ id: number }>();
			if (savedUser) {
				scheduleOAuthWaitUntil(c, () => backfillRunner(savedUser.id, c.env));
			}
		}

		return c.redirect(nextPath ?? "/", 302);
	});

	routes.post("/logout", async (c) => {
		const sessionId = await readSessionIdFromCookie(c);
		if (sessionId) await destroySession(c.env.DB, sessionId);
		clearSessionCookie(c);
		return c.body(null, 204);
	});

	return routes;
}
