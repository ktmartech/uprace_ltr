import { AppError } from "@shared/errors";
import type { Context, MiddlewareHandler } from "hono";
import { deleteCookie, getSignedCookie, setSignedCookie } from "hono/cookie";
import type { CookieOptions } from "hono/utils/cookie";
import type { Env } from "../env";
import type { AppEnvConfig } from "../middleware/common";
import { randomId } from "./crypto";

export const SESSION_COOKIE_NAME = "sid";
export const SESSION_ID_BYTES = 32;
export const SESSION_TTL_SECONDS = 30 * 24 * 60 * 60; // 30 ngày
const MAX_SESSION_ID_LENGTH = 128;

export type UserRole = "member" | "admin";
export type UserStatus = "active" | "revoked" | "banned";
export type UserSex = "M" | "F" | null;

export interface AuthUser {
	id: number;
	strava_athlete_id: number;
	display_name: string;
	avatar_url: string | null;
	sex: UserSex;
	role: UserRole;
	status: UserStatus;
	consent_at: number | null;
	consent_version?: number | null;
}

export interface SessionRecord {
	id: string;
	user_id: number;
	expires_at: number;
	created_at: number;
}

export interface SessionWithUser {
	session: SessionRecord;
	user: AuthUser;
}

interface SessionJoinRow {
	session_id: string;
	session_user_id: number;
	session_expires_at: number;
	session_created_at: number;
	id: number;
	strava_athlete_id: number;
	display_name: string;
	avatar_url: string | null;
	sex: UserSex;
	role: UserRole;
	status: UserStatus;
	consent_at: number | null;
	consent_version?: number | null;
}

/**
 * Quyết định bật cờ `Secure` trên cookie:
 * - Ưu tiên cờ cấu hình tường minh `COOKIE_SECURE` ('true' | 'false').
 * - Nếu không đặt, tự bỏ `Secure` khi `APP_URL` là `http://localhost` hoặc `http://127.0.0.1` (dev);
 *   mọi trường hợp còn lại (prod HTTPS, tunnel...) đều bật `Secure = true` (fail-secure).
 */
export function shouldUseSecureCookie(
	env: Pick<Env, "APP_URL" | "COOKIE_SECURE">,
): boolean {
	if (env.COOKIE_SECURE === "true") {
		return true;
	}
	if (env.COOKIE_SECURE === "false") {
		return false;
	}
	try {
		const parsed = new URL(env.APP_URL);
		if (
			parsed.protocol === "http:" &&
			(parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1")
		) {
			return false;
		}
		return true;
	} catch {
		return true;
	}
}

export function buildSessionCookieOptions(
	env: Pick<Env, "APP_URL" | "COOKIE_SECURE">,
): CookieOptions {
	return {
		httpOnly: true,
		secure: shouldUseSecureCookie(env),
		sameSite: "Lax",
		path: "/",
		maxAge: SESSION_TTL_SECONDS,
	};
}

/**
 * Tạo phiên đăng nhập mới trong bảng `sessions` (id 32 byte base64url, hết hạn 30 ngày).
 */
export async function createSession(
	db: D1Database,
	userId: number,
	nowSec = Math.floor(Date.now() / 1000),
): Promise<SessionRecord> {
	const id = randomId(SESSION_ID_BYTES);
	const expiresAt = nowSec + SESSION_TTL_SECONDS;

	await db
		.prepare(
			"INSERT INTO sessions (id, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)",
		)
		.bind(id, userId, expiresAt, nowSec)
		.run();

	return {
		id,
		user_id: userId,
		expires_at: expiresAt,
		created_at: nowSec,
	};
}

/**
 * Như `createSession` nhưng trả câu INSERT (chưa chạy) với `user_id` lấy theo `strava_athlete_id`,
 * để gom vào cùng `db.batch` với upsert user khi đăng nhập OAuth (rule 03).
 */
export function prepareSessionForAthlete(
	db: D1Database,
	stravaAthleteId: number,
	nowSec = Math.floor(Date.now() / 1000),
): { sessionId: string; statement: D1PreparedStatement } {
	const sessionId = randomId(SESSION_ID_BYTES);
	const statement = db
		.prepare(
			"INSERT INTO sessions (id, user_id, expires_at, created_at) VALUES (?1, (SELECT id FROM users WHERE strava_athlete_id = ?2), ?3, ?4)",
		)
		.bind(sessionId, stravaAthleteId, nowSec + SESSION_TTL_SECONDS, nowSec);
	return { sessionId, statement };
}

/**
 * Đọc phiên còn hạn (`expires_at > nowSec`) kèm thông tin `users` trong 1 truy vấn JOIN.
 * Trả `null` nếu không tồn tại hoặc đã hết hạn.
 */
export async function getSession(
	db: D1Database,
	sessionId: string,
	nowSec = Math.floor(Date.now() / 1000),
): Promise<SessionWithUser | null> {
	if (
		typeof sessionId !== "string" ||
		sessionId.length === 0 ||
		sessionId.length > MAX_SESSION_ID_LENGTH
	) {
		return null;
	}

	const row = await db
		.prepare(
			`SELECT
				s.id AS session_id,
				s.user_id AS session_user_id,
				s.expires_at AS session_expires_at,
				s.created_at AS session_created_at,
				u.id,
				u.strava_athlete_id,
				u.display_name,
				u.avatar_url,
				u.sex,
				u.role,
				u.status,
				u.consent_at,
				u.consent_version
			FROM sessions s
			JOIN users u ON u.id = s.user_id
			WHERE s.id = ? AND s.expires_at > ?`,
		)
		.bind(sessionId, nowSec)
		.first<SessionJoinRow>();

	if (!row) {
		return null;
	}

	return {
		session: {
			id: row.session_id,
			user_id: row.session_user_id,
			expires_at: row.session_expires_at,
			created_at: row.session_created_at,
		},
		user: {
			id: row.id,
			strava_athlete_id: row.strava_athlete_id,
			display_name: row.display_name,
			avatar_url: row.avatar_url,
			sex: row.sex,
			role: row.role,
			status: row.status,
			consent_at: row.consent_at,
			consent_version: row.consent_version ?? null,
		},
	};
}

/**
 * Huỷ phiên đăng nhập trong D1. Trả `true` nếu có bản ghi bị xoá.
 */
export async function destroySession(
	db: D1Database,
	sessionId: string,
): Promise<boolean> {
	if (!sessionId || sessionId.length > MAX_SESSION_ID_LENGTH) {
		return false;
	}
	const result = await db
		.prepare("DELETE FROM sessions WHERE id = ?")
		.bind(sessionId)
		.run();
	return (result.meta.changes ?? 0) > 0;
}

/**
 * Dọn các phiên đã hết hạn (`expires_at <= nowSec`) — sẵn sàng gọi từ cron ở Sprint 4.
 */
export async function purgeExpiredSessions(
	db: D1Database,
	nowSec = Math.floor(Date.now() / 1000),
): Promise<number> {
	const result = await db
		.prepare("DELETE FROM sessions WHERE expires_at <= ?")
		.bind(nowSec)
		.run();
	return result.meta.changes ?? 0;
}

/**
 * Ghi cookie `sid` đã ký HMAC-SHA256 bằng `SESSION_SECRET`.
 */
export async function setSessionCookie(
	c: Context<AppEnvConfig>,
	sessionId: string,
): Promise<void> {
	await setSignedCookie(
		c,
		SESSION_COOKIE_NAME,
		sessionId,
		c.env.SESSION_SECRET,
		buildSessionCookieOptions(c.env),
	);
}

/**
 * Đọc và kiểm tra chữ ký HMAC của cookie `sid`. Trả `null` nếu thiếu hoặc sai chữ ký.
 */
export async function readSessionIdFromCookie(
	c: Context<AppEnvConfig>,
): Promise<string | null> {
	const verified = await getSignedCookie(
		c,
		c.env.SESSION_SECRET,
		SESSION_COOKIE_NAME,
	);
	if (typeof verified !== "string" || verified.length === 0) {
		return null;
	}
	return verified;
}

/**
 * Xoá cookie `sid` ở phía trình duyệt (`Max-Age=0`).
 */
export function clearSessionCookie(c: Context<AppEnvConfig>): void {
	deleteCookie(c, SESSION_COOKIE_NAME, {
		path: "/",
		httpOnly: true,
		sameSite: "Lax",
		secure: shouldUseSecureCookie(c.env),
	});
}

async function resolveActiveSession(
	c: Context<AppEnvConfig>,
): Promise<SessionWithUser | "revoked" | "banned" | null> {
	const sessionId = await readSessionIdFromCookie(c);
	if (!sessionId) {
		return null;
	}

	const found = await getSession(c.env.DB, sessionId);
	if (!found) {
		return null;
	}

	if (found.user.status === "revoked") {
		return "revoked";
	}
	if (found.user.status === "banned") {
		return "banned";
	}

	return found;
}

/**
 * Yêu cầu người dùng đã đăng nhập và có `status = 'active'`.
 */
export const requireAuth: MiddlewareHandler<AppEnvConfig> = async (c, next) => {
	const resolved = await resolveActiveSession(c);
	if (resolved === null) {
		throw new AppError("UNAUTHENTICATED", 401, "Authentication required");
	}
	if (resolved === "revoked") {
		throw new AppError(
			"UNAUTHENTICATED",
			401,
			"Strava connection revoked; please sign in again",
		);
	}
	if (resolved === "banned") {
		throw new AppError("FORBIDDEN", 403, "User account is suspended");
	}

	c.set("user", resolved.user);
	c.set("sessionId", resolved.session.id);
	await next();
};

/**
 * Yêu cầu người dùng đang đăng nhập (`status = 'active'`) VÀ có `role = 'admin'`.
 */
export const requireAdmin: MiddlewareHandler<AppEnvConfig> = async (
	c,
	next,
) => {
	let user = c.get("user");
	if (!user) {
		const resolved = await resolveActiveSession(c);
		if (resolved === null) {
			throw new AppError("UNAUTHENTICATED", 401, "Authentication required");
		}
		if (resolved === "revoked") {
			throw new AppError(
				"UNAUTHENTICATED",
				401,
				"Strava connection revoked; please sign in again",
			);
		}
		if (resolved === "banned") {
			throw new AppError("FORBIDDEN", 403, "User account is suspended");
		}
		user = resolved.user;
		c.set("user", user);
		c.set("sessionId", resolved.session.id);
	}

	if (user.role !== "admin") {
		throw new AppError("FORBIDDEN", 403, "Admin access required");
	}

	await next();
};

/**
 * Nạp `user` vào context nếu có phiên hợp lệ (`status = 'active'`), ngược lại coi như khách (không ném lỗi).
 */
export const optionalAuth: MiddlewareHandler<AppEnvConfig> = async (
	c,
	next,
) => {
	const resolved = await resolveActiveSession(c);
	if (resolved !== null && resolved !== "revoked" && resolved !== "banned") {
		c.set("user", resolved.user);
		c.set("sessionId", resolved.session.id);
	}
	await next();
};
