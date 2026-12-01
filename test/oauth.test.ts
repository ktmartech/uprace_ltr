import { env } from "cloudflare:test";
import { errorResponseSchema } from "@shared/errors";
import { describe, expect, it } from "vitest";
import { prepareAnonymizeUser } from "../src/auth/anonymize";
import { decrypt } from "../src/auth/crypto";
import {
	hasActivityReadScope,
	OAUTH_STATE_COOKIE,
	parseAdminAthleteIds,
	STRAVA_AUTHORIZE_URL,
	STRAVA_OAUTH_SCOPE,
} from "../src/auth/oauth";
import { SESSION_COOKIE_NAME } from "../src/auth/session";
import type { Env } from "../src/env";
import { createApp } from "../src/index";
import { STRAVA_TOKEN_URL } from "../src/strava/client";

const ORIGIN = "https://race.tenclb.vn";
const NOW = 1_800_000_000;
const KEY = env.TOKEN_ENC_KEY;

// ───────────── Helpers ─────────────

interface FakeStrava {
	fetch: typeof fetch;
	calls: { url: string; body: string }[];
}

interface AthletePayload {
	id: number;
	firstname?: string | null;
	lastname?: string | null;
	profile?: string | null;
	sex?: string | null;
}

/** Giả lập POST /oauth/token của Strava. */
function fakeStrava(
	athlete: AthletePayload,
	opts: { status?: number; access?: string; refresh?: string } = {},
): FakeStrava {
	const calls: FakeStrava["calls"] = [];
	const impl = async (input: RequestInfo | URL, init?: RequestInit) => {
		const req = new Request(input, init);
		calls.push({ url: req.url, body: await req.text() });
		if (req.url !== STRAVA_TOKEN_URL) {
			throw new Error(`Unexpected fetch ${req.url}`);
		}
		if (opts.status && opts.status !== 200) {
			return new Response('{"message":"Bad Request"}', {
				status: opts.status,
			});
		}
		return Response.json({
			token_type: "Bearer",
			access_token: opts.access ?? "plain-access-token",
			refresh_token: opts.refresh ?? "plain-refresh-token",
			expires_at: NOW + 21_600,
			expires_in: 21_600,
			athlete,
		});
	};
	return { fetch: impl as typeof fetch, calls };
}

function cookieValue(setCookies: string[], name: string): string | null {
	for (const raw of setCookies) {
		const [pair] = raw.split(";");
		const idx = pair?.indexOf("=") ?? -1;
		if (pair && idx > 0 && pair.slice(0, idx) === name) {
			return pair.slice(idx + 1);
		}
	}
	return null;
}

function findSetCookie(setCookies: string[], name: string): string {
	return setCookies.find((c) => c.startsWith(`${name}=`)) ?? "";
}

let athleteSeq = 30_000_000 + Math.floor(Math.random() * 1_000_000);
const nextAthleteId = () => {
	athleteSeq += 1;
	return athleteSeq;
};

/** Gọi /auth/strava để lấy state + cookie, rồi gọi callback. */
async function login(opts: {
	strava: FakeStrava;
	envOverride?: Partial<Env>;
	scope?: string | null;
	extraQuery?: Record<string, string>;
	stateOverride?: string | null;
	sendStateCookie?: boolean;
	extraCookie?: string;
}) {
	const app = createApp({ stravaFetch: opts.strava.fetch, now: () => NOW });
	const testEnv = { ...env, ...opts.envOverride };

	const start = await app.request(`${ORIGIN}/auth/strava`, {}, testEnv);
	const state = cookieValue(start.headers.getSetCookie(), OAUTH_STATE_COOKIE);
	expect(state).toBeTruthy();

	const q = new URLSearchParams({ code: "auth-code-123" });
	const stateParam =
		opts.stateOverride === undefined ? state : opts.stateOverride;
	if (stateParam !== null && stateParam !== undefined)
		q.set("state", stateParam);
	const scope =
		opts.scope === undefined ? "read,activity:read_all" : opts.scope;
	if (scope !== null) q.set("scope", scope);
	for (const [k, v] of Object.entries(opts.extraQuery ?? {})) q.set(k, v);

	const cookies: string[] = [];
	if (opts.sendStateCookie !== false)
		cookies.push(`${OAUTH_STATE_COOKIE}=${state}`);
	if (opts.extraCookie) cookies.push(opts.extraCookie);

	const res = await app.request(
		`${ORIGIN}/auth/strava/callback?${q}`,
		{ headers: cookies.length ? { Cookie: cookies.join("; ") } : {} },
		testEnv,
	);
	return { app, res, testEnv, setCookies: res.headers.getSetCookie() };
}

const findUser = (athleteId: number) =>
	env.DB.prepare(
		"SELECT id, firstname, lastname, display_name, avatar_url, sex, role, status FROM users WHERE strava_athlete_id = ?",
	)
		.bind(athleteId)
		.first<{
			id: number;
			firstname: string | null;
			lastname: string | null;
			display_name: string;
			avatar_url: string | null;
			sex: string | null;
			role: string;
			status: string;
		}>();

const countSessions = async (userId: number) =>
	(
		await env.DB.prepare("SELECT COUNT(*) AS n FROM sessions WHERE user_id = ?")
			.bind(userId)
			.first<{ n: number }>()
	)?.n ?? 0;

// ───────────── Pure helpers ─────────────

describe("oauth helpers", () => {
	it("accepts activity:read or activity:read_all only", () => {
		expect(hasActivityReadScope("read,activity:read_all")).toBe(true);
		expect(hasActivityReadScope("read, activity:read")).toBe(true);
		expect(hasActivityReadScope("read")).toBe(false);
		expect(hasActivityReadScope("")).toBe(false);
		expect(hasActivityReadScope("activity:write")).toBe(false);
	});

	it("parses ADMIN_ATHLETE_IDS, ignoring blanks and junk", () => {
		expect([...parseAdminAthleteIds(" 123, 456 ,,abc,7e3,-1 ")]).toEqual([
			123, 456,
		]);
		expect(parseAdminAthleteIds(undefined).size).toBe(0);
	});
});

// ───────────── GET /auth/strava ─────────────

describe("GET /auth/strava", () => {
	it("redirects to Strava with state, scope and callback URL, and sets a short-lived state cookie", async () => {
		const app = createApp();
		const res = await app.request(`${ORIGIN}/auth/strava`, {}, env);
		expect(res.status).toBe(302);

		const location = new URL(res.headers.get("Location") ?? "");
		expect(`${location.origin}${location.pathname}`).toBe(STRAVA_AUTHORIZE_URL);
		expect(location.searchParams.get("client_id")).toBe(env.STRAVA_CLIENT_ID);
		expect(location.searchParams.get("response_type")).toBe("code");
		expect(location.searchParams.get("approval_prompt")).toBe("auto");
		expect(location.searchParams.get("scope")).toBe(STRAVA_OAUTH_SCOPE);
		expect(location.searchParams.get("redirect_uri")).toBe(
			`${ORIGIN}/auth/strava/callback`,
		);

		const setCookies = res.headers.getSetCookie();
		const state = cookieValue(setCookies, OAUTH_STATE_COOKIE);
		expect(state).toBe(location.searchParams.get("state"));
		expect(state?.length ?? 0).toBeGreaterThanOrEqual(43);
		const raw = findSetCookie(setCookies, OAUTH_STATE_COOKIE);
		expect(raw).toContain("HttpOnly");
		expect(raw).toContain("Max-Age=600");
		expect(raw).toContain("SameSite=Lax");
		expect(raw).toContain("Secure");
	});

	it("generates a different state on every request", async () => {
		const app = createApp();
		const a = await app.request(`${ORIGIN}/auth/strava`, {}, env);
		const b = await app.request(`${ORIGIN}/auth/strava`, {}, env);
		expect(cookieValue(a.headers.getSetCookie(), OAUTH_STATE_COOKIE)).not.toBe(
			cookieValue(b.headers.getSetCookie(), OAUTH_STATE_COOKIE),
		);
	});
});

// ───────────── GET /auth/strava/callback ─────────────

describe("GET /auth/strava/callback", () => {
	it("creates the user, stores ENCRYPTED tokens, opens a session and redirects to /", async () => {
		const athleteId = nextAthleteId();
		const strava = fakeStrava({
			id: athleteId,
			firstname: "Lan",
			lastname: "Nguyen",
			profile:
				"https://dgalywyr863hv.cloudfront.net/pictures/athletes/1/large.jpg",
			sex: "F",
		});
		const { res, setCookies } = await login({ strava });

		expect(res.status).toBe(302);
		expect(res.headers.get("Location")).toBe("/");

		// Đổi code bằng client credentials
		expect(strava.calls).toHaveLength(1);
		const form = new URLSearchParams(strava.calls[0]?.body);
		expect(form.get("grant_type")).toBe("authorization_code");
		expect(form.get("code")).toBe("auth-code-123");

		const user = await findUser(athleteId);
		expect(user).toMatchObject({
			firstname: "Lan",
			lastname: "Nguyen",
			display_name: "Lan Nguyen",
			sex: "F",
			role: "member",
			status: "active",
		});
		expect(user?.avatar_url).toContain("cloudfront.net");
		if (!user) return;

		const tokens = await env.DB.prepare(
			"SELECT access_token_enc, refresh_token_enc, scope FROM strava_tokens WHERE user_id = ?",
		)
			.bind(user.id)
			.first<{
				access_token_enc: string;
				refresh_token_enc: string;
				scope: string;
			}>();
		expect(tokens).not.toBeNull();
		if (!tokens) return;
		expect(tokens.access_token_enc).not.toContain("plain-access-token");
		expect(tokens.refresh_token_enc).not.toContain("plain-refresh-token");
		await expect(decrypt(tokens.access_token_enc, KEY)).resolves.toBe(
			"plain-access-token",
		);
		await expect(decrypt(tokens.refresh_token_enc, KEY)).resolves.toBe(
			"plain-refresh-token",
		);
		expect(tokens.scope).toBe("read,activity:read_all");

		expect(await countSessions(user.id)).toBe(1);
		const sid = findSetCookie(setCookies, SESSION_COOKIE_NAME);
		expect(sid).toContain("HttpOnly");
		expect(sid).toContain("SameSite=Lax");
		expect(sid).toContain("Secure");
		// state cookie dùng một lần → bị xoá
		expect(findSetCookie(setCookies, OAUTH_STATE_COOKIE)).toContain(
			"Max-Age=0",
		);
	});

	it.each([
		["mismatched state", { stateOverride: "forged-state" }],
		["missing state param", { stateOverride: null }],
		["missing state cookie", { sendStateCookie: false }],
	] as const)(
		"rejects %s with 400 OAUTH_STATE_INVALID",
		async (_label, extra) => {
			const athleteId = nextAthleteId();
			const strava = fakeStrava({ id: athleteId });
			const { res } = await login({ strava, ...extra });

			expect(res.status).toBe(400);
			const body = errorResponseSchema.parse(await res.json());
			expect(body.error.code).toBe("OAUTH_STATE_INVALID");
			expect(strava.calls).toHaveLength(0);
			expect(await findUser(athleteId)).toBeNull();
		},
	);

	it("handles error=access_denied without creating a session", async () => {
		const athleteId = nextAthleteId();
		const strava = fakeStrava({ id: athleteId });
		const { res, setCookies } = await login({
			strava,
			extraQuery: { error: "access_denied" },
		});
		expect(res.status).toBe(302);
		expect(res.headers.get("Location")).toBe("/?auth_error=access_denied");
		expect(strava.calls).toHaveLength(0);
		expect(cookieValue(setCookies, SESSION_COOKIE_NAME)).toBeNull();
	});

	it("asks to re-grant when activity scope is missing — no token exchange, no session", async () => {
		const athleteId = nextAthleteId();
		const strava = fakeStrava({ id: athleteId });
		const { res, setCookies } = await login({ strava, scope: "read" });

		expect(res.status).toBe(302);
		expect(res.headers.get("Location")).toBe("/?auth_error=scope_missing");
		expect(strava.calls).toHaveLength(0);
		expect(await findUser(athleteId)).toBeNull();
		expect(cookieValue(setCookies, SESSION_COOKIE_NAME)).toBeNull();
	});

	it("returns 400 when the code is missing", async () => {
		const strava = fakeStrava({ id: nextAthleteId() });
		const app = createApp({ stravaFetch: strava.fetch, now: () => NOW });
		const start = await app.request(`${ORIGIN}/auth/strava`, {}, env);
		const state =
			cookieValue(start.headers.getSetCookie(), OAUTH_STATE_COOKIE) ?? "";
		const res = await app.request(
			`${ORIGIN}/auth/strava/callback?state=${state}&scope=read,activity:read_all`,
			{ headers: { Cookie: `${OAUTH_STATE_COOKIE}=${state}` } },
			env,
		);
		expect(res.status).toBe(400);
		expect(strava.calls).toHaveLength(0);
	});

	it("updates an existing user on re-login without duplicating it", async () => {
		const athleteId = nextAthleteId();
		await login({
			strava: fakeStrava({ id: athleteId, firstname: "Old", lastname: "Name" }),
		});
		const first = await findUser(athleteId);
		// Người dùng tự đổi tên hiển thị (T1.9) → không bị ghi đè khi đăng nhập lại.
		await env.DB.prepare("UPDATE users SET display_name = ? WHERE id = ?")
			.bind("Custom Name", first?.id)
			.run();

		await login({
			strava: fakeStrava(
				{ id: athleteId, firstname: "New", lastname: "Name", sex: "M" },
				{ access: "access-2", refresh: "refresh-2" },
			),
		});

		const count = await env.DB.prepare(
			"SELECT COUNT(*) AS n FROM users WHERE strava_athlete_id = ?",
		)
			.bind(athleteId)
			.first<{ n: number }>();
		expect(count?.n).toBe(1);
		const second = await findUser(athleteId);
		expect(second?.id).toBe(first?.id);
		expect(second?.firstname).toBe("New");
		expect(second?.sex).toBe("M");
		expect(second?.display_name).toBe("Custom Name");

		const tok = await env.DB.prepare(
			"SELECT refresh_token_enc FROM strava_tokens WHERE user_id = ?",
		)
			.bind(second?.id)
			.first<{ refresh_token_enc: string }>();
		await expect(decrypt(tok?.refresh_token_enc ?? "", KEY)).resolves.toBe(
			"refresh-2",
		);
	});

	it("grants admin to athletes listed in ADMIN_ATHLETE_IDS only", async () => {
		const adminId = nextAthleteId();
		const memberId = nextAthleteId();
		const envOverride = { ADMIN_ATHLETE_IDS: `999, ${adminId}` };

		await login({ strava: fakeStrava({ id: adminId }), envOverride });
		await login({ strava: fakeStrava({ id: memberId }), envOverride });

		expect((await findUser(adminId))?.role).toBe("admin");
		expect((await findUser(memberId))?.role).toBe("member");
	});

	it("reactivates a previously revoked user and keeps a banned user banned", async () => {
		const revokedId = nextAthleteId();
		const bannedId = nextAthleteId();
		for (const [id, status] of [
			[revokedId, "revoked"],
			[bannedId, "banned"],
		] as const) {
			await env.DB.prepare(
				"INSERT INTO users (strava_athlete_id, display_name, status) VALUES (?, ?, ?)",
			)
				.bind(id, `U${id}`, status)
				.run();
		}
		await login({ strava: fakeStrava({ id: revokedId }) });
		await login({ strava: fakeStrava({ id: bannedId }) });

		expect((await findUser(revokedId))?.status).toBe("active");
		expect((await findUser(bannedId))?.status).toBe("banned");
	});

	it("relinks an anonymized (revoked) athlete to the SAME users.id on re-login, restoring profile and keeping a ban [docs/18 §8 ý 14]", async () => {
		const returningId = nextAthleteId();
		const bannedReturningId = nextAthleteId();
		const userIds: Record<number, number> = {};
		for (const [athleteId, status] of [
			[returningId, "active"],
			[bannedReturningId, "banned"],
		] as const) {
			const row = await env.DB.prepare(
				"INSERT INTO users (strava_athlete_id, firstname, display_name, status) VALUES (?, 'Cũ', ?, ?) RETURNING id",
			)
				.bind(athleteId, `U${athleteId}`, status)
				.first<{ id: number }>();
			const userId = row?.id ?? 0;
			userIds[athleteId] = userId;
			await (
				await prepareAnonymizeUser(env.DB, {
					userId,
					stravaAthleteId: athleteId,
					athleteHashKey: env.ATHLETE_HASH_KEY,
					now: NOW - 100,
				})
			).run();
		}
		expect(await findUser(returningId)).toBeNull();

		await login({
			strava: fakeStrava({
				id: returningId,
				firstname: "Lan",
				lastname: "Anh",
			}),
		});
		await login({ strava: fakeStrava({ id: bannedReturningId }) });

		const relinked = await findUser(returningId);
		expect(relinked?.id).toBe(userIds[returningId]);
		expect(relinked?.firstname).toBe("Lan");
		expect(relinked?.display_name).toBe("Lan Anh");
		expect(relinked?.status).toBe("active");

		const bannedRelinked = await findUser(bannedReturningId);
		expect(bannedRelinked?.id).toBe(userIds[bannedReturningId]);
		expect(bannedRelinked?.status).toBe("banned");

		const hashes = await env.DB.prepare(
			"SELECT COUNT(*) AS n FROM users WHERE id IN (?, ?) AND strava_athlete_hash IS NOT NULL",
		)
			.bind(userIds[returningId], userIds[bannedReturningId])
			.first<{ n: number }>();
		expect(hashes?.n).toBe(0);
	});

	it("falls back to a safe display name and drops non-URL avatars / unknown sex", async () => {
		const athleteId = nextAthleteId();
		await login({
			strava: fakeStrava({
				id: athleteId,
				firstname: null,
				lastname: null,
				profile: "avatar/athlete/large.png",
				sex: "",
			}),
		});
		const user = await findUser(athleteId);
		expect(user?.display_name).toBe(`Athlete ${athleteId}`);
		expect(user?.avatar_url).toBeNull();
		expect(user?.sex).toBeNull();
	});

	it("replaces a pre-existing session on login (no session fixation)", async () => {
		const athleteId = nextAthleteId();
		const first = await login({ strava: fakeStrava({ id: athleteId }) });
		const oldSid = cookieValue(first.setCookies, SESSION_COOKIE_NAME);
		const user = await findUser(athleteId);

		await login({
			strava: fakeStrava({ id: athleteId }),
			extraCookie: `${SESSION_COOKIE_NAME}=${oldSid}`,
		});
		expect(await countSessions(user?.id ?? 0)).toBe(1);
	});

	it("maps a failed token exchange to 502 UPSTREAM_ERROR and creates nothing", async () => {
		const athleteId = nextAthleteId();
		const { res, setCookies } = await login({
			strava: fakeStrava({ id: athleteId }, { status: 400 }),
		});
		expect(res.status).toBe(502);
		const body = errorResponseSchema.parse(await res.json());
		expect(body.error.code).toBe("UPSTREAM_ERROR");
		expect(await findUser(athleteId)).toBeNull();
		expect(cookieValue(setCookies, SESSION_COOKIE_NAME)).toBeNull();
	});
});

// ───────────── POST /auth/logout ─────────────

describe("POST /auth/logout", () => {
	it("destroys the server session and clears the cookie", async () => {
		const athleteId = nextAthleteId();
		const { app, setCookies, testEnv } = await login({
			strava: fakeStrava({ id: athleteId }),
		});
		const sid = cookieValue(setCookies, SESSION_COOKIE_NAME);
		const user = await findUser(athleteId);
		expect(await countSessions(user?.id ?? 0)).toBe(1);

		const res = await app.request(
			`${ORIGIN}/auth/logout`,
			{
				method: "POST",
				headers: { Origin: ORIGIN, Cookie: `${SESSION_COOKIE_NAME}=${sid}` },
			},
			testEnv,
		);
		expect(res.status).toBe(204);
		expect(await countSessions(user?.id ?? 0)).toBe(0);
		expect(
			findSetCookie(res.headers.getSetCookie(), SESSION_COOKIE_NAME),
		).toContain("Max-Age=0");
	});

	it("is idempotent for guests", async () => {
		const res = await createApp().request(
			`${ORIGIN}/auth/logout`,
			{ method: "POST", headers: { Origin: ORIGIN } },
			env,
		);
		expect(res.status).toBe(204);
	});

	it("rejects cross-site logout (CSRF)", async () => {
		const res = await createApp().request(
			`${ORIGIN}/auth/logout`,
			{ method: "POST", headers: { Origin: "https://evil.example" } },
			env,
		);
		expect(res.status).toBe(403);
	});
});
