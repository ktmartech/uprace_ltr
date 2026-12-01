import { env } from "cloudflare:test";
import { errorResponseSchema } from "@shared/errors";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
	buildSessionCookieOptions,
	clearSessionCookie,
	createSession,
	destroySession,
	getSession,
	optionalAuth,
	purgeExpiredSessions,
	readSessionIdFromCookie,
	requireAdmin,
	requireAuth,
	SESSION_TTL_SECONDS,
	setSessionCookie,
	shouldUseSecureCookie,
	type UserRole,
	type UserStatus,
} from "../src/auth/session";
import type { Env } from "../src/env";
import { createApp } from "../src/index";

async function seedUser(opts: {
	athleteId: number;
	name: string;
	role?: UserRole;
	status?: UserStatus;
}): Promise<number> {
	const row = await env.DB.prepare(
		"INSERT INTO users (strava_athlete_id, display_name, role, status) VALUES (?, ?, ?, ?) RETURNING id",
	)
		.bind(
			opts.athleteId,
			opts.name,
			opts.role ?? "member",
			opts.status ?? "active",
		)
		.first<{ id: number }>();

	if (!row) {
		throw new Error("Failed to seed test user");
	}
	return row.id;
}

function extractCookiePair(setCookieHeader: string | null): string {
	expect(setCookieHeader).toBeTruthy();
	return (setCookieHeader ?? "").split(";")[0] ?? "";
}

function buildAuthTestApp() {
	const app = createApp();

	app.post("/auth/test-login/:userId", async (c) => {
		const userId = Number(c.req.param("userId"));
		const session = await createSession(c.env.DB, userId);
		await setSessionCookie(c, session.id);
		return c.json({ sessionId: session.id });
	});

	app.post("/auth/logout", optionalAuth, async (c) => {
		const sid = c.get("sessionId") ?? (await readSessionIdFromCookie(c));
		if (sid) {
			await destroySession(c.env.DB, sid);
		}
		clearSessionCookie(c);
		return c.json({ ok: true });
	});

	app.get("/api/me-test", requireAuth, (c) => {
		const user = c.get("user");
		return c.json({
			id: user?.id,
			role: user?.role,
			display_name: user?.display_name,
		});
	});

	app.get("/api/public-feed", optionalAuth, (c) => {
		const user = c.get("user");
		return c.json({
			viewer: user ? { id: user.id, role: user.role } : null,
		});
	});

	app.get("/api/admin/panel", requireAdmin, (c) => {
		const user = c.get("user");
		return c.json({ adminId: user?.id });
	});

	app.get("/api/admin/chained", requireAuth, requireAdmin, (c) => {
		const user = c.get("user");
		return c.json({ adminId: user?.id });
	});

	return app;
}

describe("T1.6 Session store & cookie flags (unit + D1)", () => {
	afterEach(() => {
		vi.restoreAllMocks();
	});

	it("1) creates 32-byte base64url session (30-day TTL) and reads back user via getSession", async () => {
		const userId = await seedUser({
			athleteId: 60001,
			name: "Nguyễn Minh",
			role: "member",
		});
		const now = 1_796_000_000;

		const created = await createSession(env.DB, userId, now);
		expect(created.id).toMatch(/^[A-Za-z0-9_-]{43}$/);
		expect(created.user_id).toBe(userId);
		expect(created.created_at).toBe(now);
		expect(created.expires_at).toBe(now + SESSION_TTL_SECONDS);

		const loaded = await getSession(env.DB, created.id, now + 60);
		expect(loaded).not.toBeNull();
		expect(loaded?.session).toEqual(created);
		expect(loaded?.user).toMatchObject({
			id: userId,
			strava_athlete_id: 60001,
			display_name: "Nguyễn Minh",
			role: "member",
			status: "active",
		});

		expect(await getSession(env.DB, "")).toBeNull();
		expect(await getSession(env.DB, "x".repeat(200))).toBeNull();
	});

	it("2) rejects expired sessions on read and purges only expired rows via purgeExpiredSessions", async () => {
		const userId = await seedUser({ athleteId: 60002, name: "Trần Lan" });
		const t0 = 1_796_000_000;

		const expiredSession = await createSession(env.DB, userId, t0);
		const boundaryTime = t0 + SESSION_TTL_SECONDS;
		const activeSession = await createSession(env.DB, userId, boundaryTime);

		// At exact expiry timestamp (`expires_at <= nowSec`), expiredSession is rejected
		expect(
			await getSession(env.DB, expiredSession.id, boundaryTime),
		).toBeNull();
		expect(
			await getSession(env.DB, activeSession.id, boundaryTime),
		).not.toBeNull();

		const deletedCount = await purgeExpiredSessions(env.DB, boundaryTime);
		expect(deletedCount).toBeGreaterThanOrEqual(1);

		// Active session remains intact
		expect(
			await getSession(env.DB, activeSession.id, boundaryTime + 1),
		).not.toBeNull();
	});

	it("3) configures HttpOnly, SameSite=Lax, Path=/, and toggles Secure flag accurately between prod and localhost dev", async () => {
		vi.spyOn(console, "info").mockImplementation(() => {});

		expect(
			shouldUseSecureCookie({
				APP_URL: "https://race.tenclb.vn",
				COOKIE_SECURE: undefined,
			}),
		).toBe(true);
		expect(
			shouldUseSecureCookie({
				APP_URL: "http://localhost:8787",
				COOKIE_SECURE: undefined,
			}),
		).toBe(false);
		expect(
			shouldUseSecureCookie({
				APP_URL: "http://127.0.0.1:8787",
				COOKIE_SECURE: undefined,
			}),
		).toBe(false);
		expect(
			shouldUseSecureCookie({
				APP_URL: "http://localhost:8787",
				COOKIE_SECURE: "true",
			}),
		).toBe(true);
		expect(
			shouldUseSecureCookie({
				APP_URL: "https://race.tenclb.vn",
				COOKIE_SECURE: "false",
			}),
		).toBe(false);

		const prodOpts = buildSessionCookieOptions({
			APP_URL: "https://race.tenclb.vn",
			COOKIE_SECURE: undefined,
		});
		expect(prodOpts).toEqual({
			httpOnly: true,
			secure: true,
			sameSite: "Lax",
			path: "/",
			maxAge: SESSION_TTL_SECONDS,
		});

		const userId = await seedUser({ athleteId: 60003, name: "Cookie User" });
		const app = buildAuthTestApp();

		// Prod env -> Set-Cookie includes Secure
		const prodLogin = await app.request(
			`https://race.tenclb.vn/auth/test-login/${userId}`,
			{
				method: "POST",
				headers: { Origin: "https://race.tenclb.vn" },
			},
			env,
		);
		const prodSetCookie = prodLogin.headers.get("set-cookie") ?? "";
		expect(prodSetCookie).toContain("sid=");
		expect(prodSetCookie).toContain("HttpOnly");
		expect(prodSetCookie).toContain("SameSite=Lax");
		expect(prodSetCookie).toContain("Path=/");
		expect(prodSetCookie).toContain("Secure");

		// Localhost HTTP dev env -> Set-Cookie omits Secure
		const devEnv: Env = {
			...env,
			APP_URL: "http://localhost:8787",
		};
		const devLogin = await app.request(
			`http://localhost:8787/auth/test-login/${userId}`,
			{
				method: "POST",
				headers: { Origin: "http://localhost:8787" },
			},
			devEnv,
		);
		const devSetCookie = devLogin.headers.get("set-cookie") ?? "";
		expect(devSetCookie).toContain("HttpOnly");
		expect(devSetCookie).toContain("SameSite=Lax");
		expect(devSetCookie).not.toContain("Secure");
	});
});

describe("T1.6 Auth & RBAC middlewares: requireAuth, requireAdmin, optionalAuth, logout", () => {
	afterEach(() => {
		vi.restoreAllMocks();
	});

	it("4) authenticates active user, then invalidates session & cookie after logout", async () => {
		vi.spyOn(console, "info").mockImplementation(() => {});
		const userId = await seedUser({
			athleteId: 60004,
			name: "Lê Hoàng",
			role: "member",
		});
		const app = buildAuthTestApp();

		const loginRes = await app.request(
			`http://localhost/auth/test-login/${userId}`,
			{
				method: "POST",
				headers: { Origin: "http://localhost" },
			},
			env,
		);
		const cookieHeader = extractCookiePair(loginRes.headers.get("set-cookie"));

		// Authenticated access succeeds
		const meRes = await app.request(
			"http://localhost/api/me-test",
			{ method: "GET", headers: { Cookie: cookieHeader } },
			env,
		);
		expect(meRes.status).toBe(200);
		expect(await meRes.json()).toEqual({
			id: userId,
			role: "member",
			display_name: "Lê Hoàng",
		});

		// Logout destroys D1 session and clears cookie (Max-Age=0)
		const logoutRes = await app.request(
			"http://localhost/auth/logout",
			{
				method: "POST",
				headers: {
					Origin: "http://localhost",
					Cookie: cookieHeader,
				},
			},
			env,
		);
		expect(logoutRes.status).toBe(200);
		expect(logoutRes.headers.get("set-cookie")).toContain("Max-Age=0");

		// Replaying old signed cookie after logout must fail with 401 UNAUTHENTICATED
		const replayRes = await app.request(
			"http://localhost/api/me-test",
			{ method: "GET", headers: { Cookie: cookieHeader } },
			env,
		);
		expect(replayRes.status).toBe(401);
		expect(errorResponseSchema.parse(await replayRes.json()).error.code).toBe(
			"UNAUTHENTICATED",
		);
	});

	it("5) rejects unsigned or HMAC-tampered sid cookies with 401 UNAUTHENTICATED", async () => {
		vi.spyOn(console, "info").mockImplementation(() => {});
		const userId = await seedUser({ athleteId: 60005, name: "Tamper Test" });
		const session = await createSession(env.DB, userId);
		const app = buildAuthTestApp();

		// Raw unsigned session ID in cookie
		const unsignedRes = await app.request(
			"http://localhost/api/me-test",
			{ method: "GET", headers: { Cookie: `sid=${session.id}` } },
			env,
		);
		expect(unsignedRes.status).toBe(401);

		// Forged HMAC signature
		const forgedRes = await app.request(
			"http://localhost/api/me-test",
			{
				method: "GET",
				headers: { Cookie: `sid=${session.id}.forgedSignature123` },
			},
			env,
		);
		expect(forgedRes.status).toBe(401);
	});

	it("6) rejects expired session cookie at middleware boundary with 401 UNAUTHENTICATED", async () => {
		vi.spyOn(console, "info").mockImplementation(() => {});
		const userId = await seedUser({ athleteId: 60006, name: "Expired User" });
		const app = buildAuthTestApp();

		const loginRes = await app.request(
			`http://localhost/auth/test-login/${userId}`,
			{ method: "POST", headers: { Origin: "http://localhost" } },
			env,
		);
		const { sessionId } = (await loginRes.json()) as { sessionId: string };
		const cookieHeader = extractCookiePair(loginRes.headers.get("set-cookie"));

		// Force session expiry in D1
		await env.DB.prepare("UPDATE sessions SET expires_at = ? WHERE id = ?")
			.bind(Math.floor(Date.now() / 1000) - 10, sessionId)
			.run();

		const res = await app.request(
			"http://localhost/api/me-test",
			{ method: "GET", headers: { Cookie: cookieHeader } },
			env,
		);
		expect(res.status).toBe(401);
		expect(errorResponseSchema.parse(await res.json()).error.code).toBe(
			"UNAUTHENTICATED",
		);
	});

	it.each([
		["revoked", 401, "UNAUTHENTICATED"],
		["banned", 403, "FORBIDDEN"],
	] as const)(
		"7) rejects user with status='%s' (%i %s) on requireAuth/requireAdmin and treats as guest on optionalAuth",
		async (badStatus, expectedHttp, expectedCode) => {
			vi.spyOn(console, "info").mockImplementation(() => {});
			const userId = await seedUser({
				athleteId: badStatus === "revoked" ? 60007 : 60008,
				name: `User ${badStatus}`,
				role: "admin",
				status: badStatus,
			});
			const app = buildAuthTestApp();

			const loginRes = await app.request(
				`http://localhost/auth/test-login/${userId}`,
				{ method: "POST", headers: { Origin: "http://localhost" } },
				env,
			);
			const cookieHeader = extractCookiePair(
				loginRes.headers.get("set-cookie"),
			);

			const authRes = await app.request(
				"http://localhost/api/me-test",
				{ method: "GET", headers: { Cookie: cookieHeader } },
				env,
			);
			expect(authRes.status).toBe(expectedHttp);
			expect(errorResponseSchema.parse(await authRes.json()).error.code).toBe(
				expectedCode,
			);

			const adminRes = await app.request(
				"http://localhost/api/admin/panel",
				{ method: "GET", headers: { Cookie: cookieHeader } },
				env,
			);
			expect(adminRes.status).toBe(expectedHttp);

			// optionalAuth treats non-active user as guest instead of exposing session
			const guestRes = await app.request(
				"http://localhost/api/public-feed",
				{ method: "GET", headers: { Cookie: cookieHeader } },
				env,
			);
			expect(guestRes.status).toBe(200);
			expect(await guestRes.json()).toEqual({ viewer: null });
		},
	);

	it("8) enforces RBAC: requireAdmin blocks member (403 FORBIDDEN), blocks guest (401), allows admin (200)", async () => {
		vi.spyOn(console, "info").mockImplementation(() => {});
		const memberId = await seedUser({
			athleteId: 60009,
			name: "Member Runner",
			role: "member",
		});
		const adminId = await seedUser({
			athleteId: 60010,
			name: "BTC Admin",
			role: "admin",
		});
		const app = buildAuthTestApp();

		// Guest -> 401 UNAUTHENTICATED
		const guestAdminRes = await app.request(
			"http://localhost/api/admin/panel",
			{ method: "GET" },
			env,
		);
		expect(guestAdminRes.status).toBe(401);

		// Member login -> 403 FORBIDDEN on both standalone and chained requireAdmin
		const memberLogin = await app.request(
			`http://localhost/auth/test-login/${memberId}`,
			{ method: "POST", headers: { Origin: "http://localhost" } },
			env,
		);
		const memberCookie = extractCookiePair(
			memberLogin.headers.get("set-cookie"),
		);

		for (const adminPath of ["/api/admin/panel", "/api/admin/chained"]) {
			const res = await app.request(
				`http://localhost${adminPath}`,
				{ method: "GET", headers: { Cookie: memberCookie } },
				env,
			);
			expect(res.status).toBe(403);
			expect(errorResponseSchema.parse(await res.json())).toEqual({
				error: {
					code: "FORBIDDEN",
					message: "Admin access required",
				},
			});
		}

		// Admin login -> 200 on both standalone and chained requireAdmin + optionalAuth
		const adminLogin = await app.request(
			`http://localhost/auth/test-login/${adminId}`,
			{ method: "POST", headers: { Origin: "http://localhost" } },
			env,
		);
		const adminCookie = extractCookiePair(adminLogin.headers.get("set-cookie"));

		for (const adminPath of ["/api/admin/panel", "/api/admin/chained"]) {
			const res = await app.request(
				`http://localhost${adminPath}`,
				{ method: "GET", headers: { Cookie: adminCookie } },
				env,
			);
			expect(res.status).toBe(200);
			expect(await res.json()).toEqual({ adminId });
		}

		const optionalWithAdmin = await app.request(
			"http://localhost/api/public-feed",
			{ method: "GET", headers: { Cookie: adminCookie } },
			env,
		);
		expect(await optionalWithAdmin.json()).toEqual({
			viewer: { id: adminId, role: "admin" },
		});

		expect(await destroySession(env.DB, "")).toBe(false);
	});
});
