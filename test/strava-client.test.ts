import { env } from "cloudflare:test";
import { AppError } from "@shared/errors";
import { afterEach, describe, expect, it, vi } from "vitest";
import { decrypt, encrypt } from "../src/auth/crypto";
import {
	backoffDelayMs,
	isNearLimit,
	parseRateLimit,
	RateLimitedError,
	REFRESH_LEEWAY_SECONDS,
	STRAVA_API_BASE,
	STRAVA_TOKEN_URL,
	StravaApiError,
	StravaClient,
	type StravaClientOptions,
	StravaReauthRequiredError,
} from "../src/strava/client";

const KEY = env.TOKEN_ENC_KEY;
const NOW = 1_800_000_000;

// ───────────── Helpers ─────────────

interface RecordedCall {
	url: string;
	method: string;
	authorization: string | null;
	body: string;
}

type Responder = (call: RecordedCall) => Response | Promise<Response>;

/** `fetch` giả: trả lần lượt theo `responders`, ghi lại mọi lời gọi. */
function scriptedFetch(responders: Responder[]) {
	const calls: RecordedCall[] = [];
	const impl = async (
		input: RequestInfo | URL,
		init?: RequestInit,
	): Promise<Response> => {
		const req = new Request(input, init);
		const call: RecordedCall = {
			url: req.url,
			method: req.method,
			authorization: req.headers.get("Authorization"),
			body: await req.text(),
		};
		calls.push(call);
		const responder = responders[calls.length - 1];
		if (!responder) {
			throw new Error(`Unexpected fetch #${calls.length}: ${call.url}`);
		}
		return responder(call);
	};
	return { fetch: impl as typeof fetch, calls };
}

const json =
	(body: unknown, status = 200, headers: HeadersInit = {}) =>
	() =>
		new Response(JSON.stringify(body), {
			status,
			headers: { "Content-Type": "application/json", ...headers },
		});

const status =
	(code: number, headers: HeadersInit = {}) =>
	() =>
		new Response(`{"message":"status ${code}"}`, { status: code, headers });

const tokenResponse = (access: string, refresh: string, expiresAt: number) =>
	json({
		token_type: "Bearer",
		access_token: access,
		refresh_token: refresh,
		expires_at: expiresAt,
		expires_in: expiresAt - NOW,
	});

let athleteSeq = 7_000_000 + Math.floor(Math.random() * 1_000_000);

async function seedUserWithToken(opts: {
	access: string;
	refresh: string;
	expiresAt: number;
	updatedAt?: number;
}): Promise<number> {
	athleteSeq += 1;
	const user = await env.DB.prepare(
		"INSERT INTO users (strava_athlete_id, display_name) VALUES (?, ?) RETURNING id",
	)
		.bind(athleteSeq, `Runner ${athleteSeq}`)
		.first<{ id: number }>();
	if (!user) throw new Error("seed user failed");
	await env.DB.prepare(
		"INSERT INTO strava_tokens (user_id, access_token_enc, refresh_token_enc, expires_at, scope, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
	)
		.bind(
			user.id,
			await encrypt(opts.access, KEY),
			await encrypt(opts.refresh, KEY),
			opts.expiresAt,
			"read,activity:read_all",
			opts.updatedAt ?? NOW - 3600,
		)
		.run();
	return user.id;
}

interface TokenRow {
	access_token_enc: string;
	refresh_token_enc: string;
	expires_at: number;
	scope: string;
	updated_at: number;
}

function readTokenRow(userId: number) {
	return env.DB.prepare(
		"SELECT access_token_enc, refresh_token_enc, expires_at, scope, updated_at FROM strava_tokens WHERE user_id = ?",
	)
		.bind(userId)
		.first<TokenRow>();
}

function makeClient(
	fetchImpl: typeof fetch,
	extra: Partial<StravaClientOptions> = {},
) {
	const sleep = vi.fn(async (_ms: number) => {});
	const client = new StravaClient({
		db: env.DB,
		clientId: env.STRAVA_CLIENT_ID,
		clientSecret: env.STRAVA_CLIENT_SECRET,
		tokenEncKey: KEY,
		fetch: fetchImpl,
		now: () => NOW,
		sleep,
		random: () => 0.5,
		...extra,
	});
	return { client, sleep };
}

const VALID_EXPIRY = NOW + 6 * 3600;
const NEAR_EXPIRY = NOW + REFRESH_LEEWAY_SECONDS - 1;

afterEach(() => {
	vi.restoreAllMocks();
});

// ───────────── Rate limit headers ─────────────

describe("parseRateLimit / isNearLimit", () => {
	it("parses X-RateLimit-Limit and X-RateLimit-Usage", () => {
		const info = parseRateLimit(
			new Headers({
				"X-RateLimit-Limit": "200,2000",
				"X-RateLimit-Usage": "12, 345",
			}),
		);
		expect(info).toEqual({
			limit15min: 200,
			limitDaily: 2000,
			usage15min: 12,
			usageDaily: 345,
		});
	});

	it("returns null when headers are missing or malformed", () => {
		expect(parseRateLimit(new Headers())).toBeNull();
		expect(
			parseRateLimit(
				new Headers({
					"X-RateLimit-Limit": "200",
					"X-RateLimit-Usage": "1,2",
				}),
			),
		).toBeNull();
		expect(
			parseRateLimit(
				new Headers({
					"X-RateLimit-Limit": "abc,2000",
					"X-RateLimit-Usage": "1,2",
				}),
			),
		).toBeNull();
	});

	it("flags usage at or above 80% of either window", () => {
		const base = {
			limit15min: 200,
			limitDaily: 2000,
			usage15min: 0,
			usageDaily: 0,
		};
		expect(isNearLimit({ ...base, usage15min: 159 })).toBe(false);
		expect(isNearLimit({ ...base, usage15min: 160 })).toBe(true);
		expect(isNearLimit({ ...base, usageDaily: 1600 })).toBe(true);
		expect(isNearLimit(null)).toBe(false);
		expect(isNearLimit({ ...base, usage15min: 100 }, 0.5)).toBe(true);
	});

	it("computes exponential backoff with bounded jitter", () => {
		expect(backoffDelayMs(0, 0, 250)).toBe(250);
		expect(backoffDelayMs(1, 0, 250)).toBe(500);
		expect(backoffDelayMs(2, 0, 250)).toBe(1000);
		expect(backoffDelayMs(2, 0.999, 250)).toBeLessThan(1250);
	});
});

// ───────────── Access token & refresh ─────────────

describe("StravaClient.getAccessToken", () => {
	it("returns the stored token without refreshing when it is still valid", async () => {
		const userId = await seedUserWithToken({
			access: "access-valid",
			refresh: "refresh-valid",
			expiresAt: VALID_EXPIRY,
		});
		const { fetch, calls } = scriptedFetch([]);
		const { client } = makeClient(fetch);

		await expect(client.getAccessToken(userId)).resolves.toBe("access-valid");
		expect(calls).toHaveLength(0);
	});

	it("refreshes near expiry and always stores the NEW refresh_token encrypted", async () => {
		const userId = await seedUserWithToken({
			access: "access-old",
			refresh: "refresh-old",
			expiresAt: NEAR_EXPIRY,
		});
		const newExpiry = NOW + 6 * 3600;
		const { fetch, calls } = scriptedFetch([
			tokenResponse("access-new", "refresh-new", newExpiry),
		]);
		const { client } = makeClient(fetch);

		await expect(client.getAccessToken(userId)).resolves.toBe("access-new");

		expect(calls).toHaveLength(1);
		const [call] = calls;
		expect(call?.url).toBe(STRAVA_TOKEN_URL);
		expect(call?.method).toBe("POST");
		const form = new URLSearchParams(call?.body);
		expect(form.get("grant_type")).toBe("refresh_token");
		expect(form.get("refresh_token")).toBe("refresh-old");
		expect(form.get("client_id")).toBe(env.STRAVA_CLIENT_ID);
		expect(form.get("client_secret")).toBe(env.STRAVA_CLIENT_SECRET);

		const row = await readTokenRow(userId);
		expect(row).not.toBeNull();
		if (!row) return;
		expect(row.access_token_enc).not.toContain("access-new");
		expect(row.refresh_token_enc).not.toContain("refresh-new");
		await expect(decrypt(row.access_token_enc, KEY)).resolves.toBe(
			"access-new",
		);
		await expect(decrypt(row.refresh_token_enc, KEY)).resolves.toBe(
			"refresh-new",
		);
		expect(row.expires_at).toBe(newExpiry);
		expect(row.scope).toBe("read,activity:read_all");
		expect(row.updated_at).toBeGreaterThan(NOW - 3600);
	});

	it("performs only ONE refresh for two concurrent calls", async () => {
		const userId = await seedUserWithToken({
			access: "access-old",
			refresh: "refresh-old",
			expiresAt: NEAR_EXPIRY,
		});
		const { fetch, calls } = scriptedFetch([
			tokenResponse("access-new", "refresh-new", VALID_EXPIRY),
		]);
		const clientA = makeClient(fetch).client;
		const clientB = makeClient(fetch).client;

		const [a, b] = await Promise.all([
			clientA.getAccessToken(userId),
			clientB.getAccessToken(userId),
		]);
		expect(a).toBe("access-new");
		expect(b).toBe("access-new");
		expect(calls.filter((c) => c.url === STRAVA_TOKEN_URL)).toHaveLength(1);
	});

	it("loses the CAS race gracefully: keeps the other writer's token and re-reads it", async () => {
		const userId = await seedUserWithToken({
			access: "access-old",
			refresh: "refresh-old",
			expiresAt: NEAR_EXPIRY,
			updatedAt: NOW - 100,
		});
		const { fetch } = scriptedFetch([
			async () => {
				// Một isolate khác refresh xong trước khi request này trả về.
				await env.DB.prepare(
					"UPDATE strava_tokens SET access_token_enc = ?, refresh_token_enc = ?, expires_at = ?, updated_at = ? WHERE user_id = ?",
				)
					.bind(
						await encrypt("access-other", KEY),
						await encrypt("refresh-other", KEY),
						VALID_EXPIRY,
						NOW - 99,
						userId,
					)
					.run();
				return tokenResponse("access-mine", "refresh-mine", VALID_EXPIRY)();
			},
		]);
		const { client } = makeClient(fetch);

		await expect(client.getAccessToken(userId)).resolves.toBe("access-other");
		const row = await readTokenRow(userId);
		if (!row) throw new Error("row missing");
		await expect(decrypt(row.refresh_token_enc, KEY)).resolves.toBe(
			"refresh-other",
		);
	});

	it("bumps updated_at even when two refreshes land in the same second", async () => {
		const userId = await seedUserWithToken({
			access: "a0",
			refresh: "r0",
			expiresAt: NEAR_EXPIRY,
			updatedAt: NOW,
		});
		const { fetch } = scriptedFetch([tokenResponse("a1", "r1", VALID_EXPIRY)]);
		const { client } = makeClient(fetch);
		await client.getAccessToken(userId);
		const row = await readTokenRow(userId);
		expect(row?.updated_at).toBe(NOW + 1);
	});

	it("requires reconnecting when the user has no stored token", async () => {
		const { fetch } = scriptedFetch([]);
		const { client } = makeClient(fetch);
		await expect(client.getAccessToken(987_654_321)).rejects.toBeInstanceOf(
			StravaReauthRequiredError,
		);
	});

	it("marks reconnect required when Strava rejects the refresh token (400)", async () => {
		const userId = await seedUserWithToken({
			access: "access-old",
			refresh: "refresh-revoked",
			expiresAt: NEAR_EXPIRY,
		});
		const { fetch } = scriptedFetch([status(400)]);
		const { client } = makeClient(fetch);

		const err = await client.getAccessToken(userId).catch((e: unknown) => e);
		expect(err).toBeInstanceOf(StravaReauthRequiredError);
		expect((err as AppError).code).toBe("STRAVA_REAUTH_REQUIRED");
		await expect(readTokenRow(userId)).resolves.toBeNull();
	});
});

// ───────────── API requests ─────────────

describe("StravaClient.request", () => {
	it("calls the API with a Bearer token and returns data + rate limit info", async () => {
		const userId = await seedUserWithToken({
			access: "access-valid",
			refresh: "refresh-valid",
			expiresAt: VALID_EXPIRY,
		});
		const { fetch, calls } = scriptedFetch([
			json([{ id: 1 }], 200, {
				"X-RateLimit-Limit": "200,2000",
				"X-RateLimit-Usage": "170,300",
			}),
		]);
		const { client } = makeClient(fetch);

		const res = await client.request(userId, "/athlete/activities", {
			query: { after: 1700000000, per_page: 100 },
		});
		expect(res.status).toBe(200);
		expect(res.data).toEqual([{ id: 1 }]);
		expect(res.rateLimit?.usage15min).toBe(170);
		expect(isNearLimit(res.rateLimit)).toBe(true);
		expect(calls[0]?.url).toBe(
			`${STRAVA_API_BASE}/athlete/activities?after=1700000000&per_page=100`,
		);
		expect(calls[0]?.authorization).toBe("Bearer access-valid");
	});

	it("on 401 refreshes exactly once and retries successfully", async () => {
		const userId = await seedUserWithToken({
			access: "access-stale",
			refresh: "refresh-ok",
			expiresAt: VALID_EXPIRY,
		});
		const { fetch, calls } = scriptedFetch([
			status(401),
			tokenResponse("access-fresh", "refresh-fresh", VALID_EXPIRY),
			json({ id: 42 }),
		]);
		const { client } = makeClient(fetch);

		const res = await client.request(userId, "/athlete");
		expect(res.data).toEqual({ id: 42 });
		expect(calls.map((c) => c.url)).toEqual([
			`${STRAVA_API_BASE}/athlete`,
			STRAVA_TOKEN_URL,
			`${STRAVA_API_BASE}/athlete`,
		]);
		expect(calls[2]?.authorization).toBe("Bearer access-fresh");
	});

	it("on 401 twice reports reconnect required and removes the stored token", async () => {
		const userId = await seedUserWithToken({
			access: "access-stale",
			refresh: "refresh-ok",
			expiresAt: VALID_EXPIRY,
		});
		const { fetch, calls } = scriptedFetch([
			status(401),
			tokenResponse("access-fresh", "refresh-fresh", VALID_EXPIRY),
			status(401),
		]);
		const { client } = makeClient(fetch);

		await expect(client.request(userId, "/athlete")).rejects.toBeInstanceOf(
			StravaReauthRequiredError,
		);
		expect(calls).toHaveLength(3);
		await expect(readTokenRow(userId)).resolves.toBeNull();
	});

	it("on 429 throws RateLimitedError immediately without retrying and emits structured strava_rate_limited log", async () => {
		const userId = await seedUserWithToken({
			access: "access-valid",
			refresh: "refresh-valid",
			expiresAt: VALID_EXPIRY,
		});
		const emittedLogs: string[] = [];
		const { fetch, calls } = scriptedFetch([
			status(429, {
				"X-RateLimit-Limit": "200,2000",
				"X-RateLimit-Usage": "201,900",
			}),
			status(429),
		]);
		const { client, sleep } = makeClient(fetch, {
			logSink: (line) => emittedLogs.push(line),
		});

		const err = await client
			.request(userId, "/athlete")
			.catch((e: unknown) => e);
		expect(err).toBeInstanceOf(RateLimitedError);
		expect((err as RateLimitedError).code).toBe("RATE_LIMITED");
		expect((err as RateLimitedError).status).toBe(429);
		expect((err as RateLimitedError).rateLimit?.usage15min).toBe(201);
		expect(calls).toHaveLength(1);
		expect(sleep).not.toHaveBeenCalled();

		await expect(client.request(userId, "/athlete")).rejects.toBeInstanceOf(
			RateLimitedError,
		);
		expect(emittedLogs).toHaveLength(2);
		expect(JSON.parse(emittedLogs[0] ?? "{}")).toEqual({
			level: "warn",
			event: "strava_rate_limited",
			status: 429,
			usage15min: 201,
			limit15min: 200,
			usageDaily: 900,
			limitDaily: 2000,
		});
		expect(JSON.parse(emittedLogs[1] ?? "{}")).toEqual({
			level: "warn",
			event: "strava_rate_limited",
			status: 429,
		});
		expect(emittedLogs.join("\n")).not.toContain(String(userId));
		expect(emittedLogs.join("\n")).not.toContain("access-valid");
	});

	it("retries 503 with backoff and then succeeds", async () => {
		const userId = await seedUserWithToken({
			access: "access-valid",
			refresh: "refresh-valid",
			expiresAt: VALID_EXPIRY,
		});
		const { fetch, calls } = scriptedFetch([
			status(503),
			status(502),
			json({ ok: true }),
		]);
		const { client, sleep } = makeClient(fetch, { random: () => 0 });

		const res = await client.request(userId, "/athlete");
		expect(res.data).toEqual({ ok: true });
		expect(calls).toHaveLength(3);
		expect(sleep.mock.calls.map(([ms]) => ms)).toEqual([250, 500]);
	});

	it("retries network errors, then gives up after 3 retries with UPSTREAM_ERROR", async () => {
		const userId = await seedUserWithToken({
			access: "access-valid",
			refresh: "refresh-valid",
			expiresAt: VALID_EXPIRY,
		});
		const boom = () => {
			throw new TypeError("network down");
		};
		const { fetch, calls } = scriptedFetch([boom, status(500), boom, boom]);
		const { client, sleep } = makeClient(fetch);

		const err = await client
			.request(userId, "/athlete")
			.catch((e: unknown) => e);
		expect(err).toBeInstanceOf(StravaApiError);
		expect((err as StravaApiError).code).toBe("UPSTREAM_ERROR");
		expect((err as StravaApiError).status).toBe(502);
		expect(calls).toHaveLength(4);
		expect(sleep).toHaveBeenCalledTimes(3);
	});

	it("surfaces other 4xx as StravaApiError with the upstream status (no retry)", async () => {
		const userId = await seedUserWithToken({
			access: "access-valid",
			refresh: "refresh-valid",
			expiresAt: VALID_EXPIRY,
		});
		const { fetch, calls } = scriptedFetch([status(404)]);
		const { client } = makeClient(fetch);

		const err = await client
			.request(userId, "/activities/1")
			.catch((e: unknown) => e);
		expect(err).toBeInstanceOf(StravaApiError);
		expect((err as StravaApiError).upstreamStatus).toBe(404);
		expect(calls).toHaveLength(1);
	});
});

// ───────────── OAuth code exchange (dùng ở T1.8) ─────────────

describe("StravaClient.exchangeAuthorizationCode", () => {
	it("posts the code with client credentials and returns validated tokens", async () => {
		const { fetch, calls } = scriptedFetch([
			json({
				token_type: "Bearer",
				access_token: "a",
				refresh_token: "r",
				expires_at: VALID_EXPIRY,
				athlete: { id: 123, firstname: "An" },
			}),
		]);
		const { client } = makeClient(fetch);

		const result = await client.exchangeAuthorizationCode("the-code");
		expect(result.access_token).toBe("a");
		expect(result.athlete).toMatchObject({ id: 123 });
		const form = new URLSearchParams(calls[0]?.body);
		expect(form.get("grant_type")).toBe("authorization_code");
		expect(form.get("code")).toBe("the-code");
	});

	it("rejects a malformed token response", async () => {
		const { fetch } = scriptedFetch([json({ access_token: "a" })]);
		const { client } = makeClient(fetch);
		await expect(client.exchangeAuthorizationCode("x")).rejects.toBeInstanceOf(
			StravaApiError,
		);
	});

	it("stores tokens encrypted via storeTokens (upsert)", async () => {
		athleteSeq += 1;
		const user = await env.DB.prepare(
			"INSERT INTO users (strava_athlete_id, display_name) VALUES (?, ?) RETURNING id",
		)
			.bind(athleteSeq, "New")
			.first<{ id: number }>();
		if (!user) throw new Error("seed failed");
		const { client } = makeClient(scriptedFetch([]).fetch);

		await client.storeTokens(user.id, {
			access_token: "a1",
			refresh_token: "r1",
			expires_at: VALID_EXPIRY,
			scope: "read,activity:read_all",
		});
		await client.storeTokens(user.id, {
			access_token: "a2",
			refresh_token: "r2",
			expires_at: VALID_EXPIRY,
			scope: "read",
		});
		const row = await readTokenRow(user.id);
		if (!row) throw new Error("row missing");
		await expect(decrypt(row.access_token_enc, KEY)).resolves.toBe("a2");
		expect(row.scope).toBe("read");
	});
});

// ───────────── Không lộ token ─────────────

describe("token secrecy", () => {
	it("never puts tokens or secrets into logs or error payloads", async () => {
		const logs: string[] = [];
		for (const level of ["log", "info", "warn", "error", "debug"] as const) {
			vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
				logs.push(args.map((a) => String(a)).join(" "));
			});
		}
		const secrets = [
			"access-SECRET-1",
			"refresh-SECRET-1",
			"access-SECRET-2",
			"refresh-SECRET-2",
			env.STRAVA_CLIENT_SECRET,
		];
		const errors: unknown[] = [];

		const u1 = await seedUserWithToken({
			access: "access-SECRET-1",
			refresh: "refresh-SECRET-1",
			expiresAt: NEAR_EXPIRY,
		});
		await makeClient(scriptedFetch([status(401)]).fetch)
			.client.getAccessToken(u1)
			.catch((e: unknown) => errors.push(e));

		const u2 = await seedUserWithToken({
			access: "access-SECRET-2",
			refresh: "refresh-SECRET-2",
			expiresAt: VALID_EXPIRY,
		});
		await makeClient(
			scriptedFetch([
				status(401),
				tokenResponse("access-SECRET-3", "refresh-SECRET-3", VALID_EXPIRY),
				status(401),
			]).fetch,
		)
			.client.request(u2, "/athlete")
			.catch((e: unknown) => errors.push(e));

		await makeClient(scriptedFetch([status(429), status(500)]).fetch)
			.client.request(u2, "/athlete")
			.catch((e: unknown) => errors.push(e));

		expect(errors.length).toBeGreaterThanOrEqual(2);
		const dump = [
			...logs,
			...errors.map((e) =>
				e instanceof AppError
					? `${e.message} ${JSON.stringify(e.toJSON())} ${e.stack ?? ""}`
					: String(e),
			),
		].join("\n");
		for (const s of [...secrets, "access-SECRET-3", "refresh-SECRET-3"]) {
			expect(dump).not.toContain(s);
		}
	});
});
