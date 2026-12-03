import { env } from "cloudflare:test";
import { envSchema } from "@shared/env";
import { Hono } from "hono";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	type Env,
	envConfigMiddleware,
	resetEnvValidationCacheForTests,
	validateEnvOnce,
} from "../../src/env";
import { app } from "../../src/index";

function createTestEnv(
	overrides: Partial<Record<keyof Env, unknown>> = {},
): Env {
	return {
		DB: env.DB,
		STRAVA_CLIENT_ID: "cid-test",
		STRAVA_CLIENT_SECRET: "SUPER_SECRET_STRAVA_VALUE_NEVER_LEAK",
		STRAVA_VERIFY_TOKEN: "SUPER_SECRET_VERIFY_VALUE_NEVER_LEAK",
		SESSION_SECRET: "SUPER_SECRET_SESSION_VALUE_NEVER_LEAK",
		TOKEN_ENC_KEY: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=",
		ATHLETE_HASH_KEY: "//////////////////////////////////////////8=",
		APP_URL: "http://localhost:8787",
		DEFAULT_TZ: "Asia/Ho_Chi_Minh",
		...overrides,
	} as Env;
}

describe("validateEnvOnce (unit)", () => {
	beforeEach(() => {
		resetEnvValidationCacheForTests();
	});

	afterEach(() => {
		vi.restoreAllMocks();
	});

	it.each([
		["null", null],
		["undefined", undefined],
		["primitive string", "env"],
		["number", 42],
	])(
		"rejects non-object rawEnv (%s) with invalidKeys=['env']",
		(_label, raw) => {
			expect(validateEnvOnce(raw)).toEqual({
				ok: false,
				invalidKeys: ["env"],
			});
		},
	);

	it.each([
		["undefined DB", undefined],
		["null DB", null],
		["empty object without prepare()", {}],
		["prepare is not a function", { prepare: "invalid" }],
	])("rejects invalid D1 DB binding (%s)", (_label, badDb) => {
		const result = validateEnvOnce(createTestEnv({ DB: badDb }));
		expect(result).toEqual({
			ok: false,
			invalidKeys: ["DB"],
		});
	});

	it("returns deduplicated, sorted invalidKeys when multiple bindings fail simultaneously", () => {
		const result = validateEnvOnce(
			createTestEnv({
				DB: null,
				TOKEN_ENC_KEY: "short",
				STRAVA_CLIENT_ID: "",
				DEFAULT_TZ: "Invalid/Zone",
			}),
		);

		expect(result).toEqual({
			ok: false,
			invalidKeys: ["DB", "DEFAULT_TZ", "STRAVA_CLIENT_ID", "TOKEN_ENC_KEY"],
		});
	});

	it("re-parses when any tracked env binding changes and does not cache failures", () => {
		const spy = vi.spyOn(envSchema, "safeParse");
		const baseEnv = createTestEnv();

		// 1. Failed call must not populate cache
		expect(validateEnvOnce(createTestEnv({ SESSION_SECRET: "" })).ok).toBe(
			false,
		);
		expect(spy).toHaveBeenCalledTimes(1);

		// 2. Valid call parses and caches
		expect(validateEnvOnce(baseEnv).ok).toBe(true);
		expect(spy).toHaveBeenCalledTimes(2);

		// 3. Identical snapshot hits isolate cache (no new safeParse call)
		expect(validateEnvOnce({ ...baseEnv }).ok).toBe(true);
		expect(spy).toHaveBeenCalledTimes(2);

		// 4. Changing an optional or required binding invalidates snapshot cache
		expect(validateEnvOnce({ ...baseEnv, ADMIN_ATHLETE_IDS: "42" }).ok).toBe(
			true,
		);
		expect(spy).toHaveBeenCalledTimes(3);

		// 5. Changing OPS_TOKEN invalidates snapshot cache across test cases (T5.2)
		expect(
			validateEnvOnce({
				...baseEnv,
				ADMIN_ATHLETE_IDS: "42",
				OPS_TOKEN: "test-ops-token-vitest-123456",
			}).ok,
		).toBe(true);
		expect(spy).toHaveBeenCalledTimes(4);
	});
});

describe("envConfigMiddleware (unit)", () => {
	beforeEach(() => {
		resetEnvValidationCacheForTests();
	});

	afterEach(() => {
		vi.restoreAllMocks();
	});

	it("parses envSchema only once across multiple requests in the same isolate", async () => {
		const spy = vi.spyOn(envSchema, "safeParse");
		const validEnv = createTestEnv();

		const res1 = await app.request("/api/health", { method: "GET" }, validEnv);
		const res2 = await app.request("/api/health", { method: "GET" }, validEnv);
		const res3 = await app.request(
			"/api/health",
			{ method: "GET" },
			{ ...validEnv },
		);

		expect(res1.status).toBe(200);
		expect(res2.status).toBe(200);
		expect(res3.status).toBe(200);
		expect(spy).toHaveBeenCalledTimes(1);
	});

	it("short-circuits downstream handlers (fail-closed) when config is invalid", async () => {
		vi.spyOn(console, "error").mockImplementation(() => {});
		const downstreamSpy = vi.fn();

		const isolatedApp = new Hono<{ Bindings: Env }>();
		isolatedApp.use("*", envConfigMiddleware);
		isolatedApp.post("/webhooks/strava", (c) => {
			downstreamSpy();
			return c.json({ ok: true });
		});

		const res = await isolatedApp.request(
			"/webhooks/strava",
			{ method: "POST" },
			createTestEnv({ STRAVA_VERIFY_TOKEN: "" }),
		);

		expect(res.status).toBe(500);
		expect(downstreamSpy).not.toHaveBeenCalled();
		expect(await res.json()).toEqual({
			error: {
				code: "CONFIG_ERROR",
				message: "Invalid or missing server configuration: STRAVA_VERIFY_TOKEN",
			},
		});
	});

	it("returns 500 CONFIG_ERROR when a required secret is missing", async () => {
		const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
		const brokenEnv = createTestEnv({ STRAVA_CLIENT_SECRET: undefined });

		const res = await app.request("/api/health", { method: "GET" }, brokenEnv);

		expect(res.status).toBe(500);
		const body = (await res.json()) as {
			error: { code: string; message: string };
		};
		expect(body.error.code).toBe("CONFIG_ERROR");
		expect(body.error.message).toContain("STRAVA_CLIENT_SECRET");
		expect(errorSpy).toHaveBeenCalledOnce();
	});

	it("returns 500 CONFIG_ERROR for wrong TOKEN_ENC_KEY length and never leaks any secret values", async () => {
		const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
		const invalidShortKey = "LEAK_CANARY_SHORT_KEY_123456";
		const brokenEnv = createTestEnv({ TOKEN_ENC_KEY: invalidShortKey });

		const res = await app.request("/api/health", { method: "GET" }, brokenEnv);

		expect(res.status).toBe(500);
		const rawText = await res.text();
		const loggedText = JSON.stringify(errorSpy.mock.calls);

		expect(JSON.parse(rawText)).toEqual({
			error: {
				code: "CONFIG_ERROR",
				message: "Invalid or missing server configuration: TOKEN_ENC_KEY",
			},
		});

		for (const sensitive of [
			invalidShortKey,
			"SUPER_SECRET_STRAVA_VALUE_NEVER_LEAK",
			"SUPER_SECRET_VERIFY_VALUE_NEVER_LEAK",
			"SUPER_SECRET_SESSION_VALUE_NEVER_LEAK",
		]) {
			expect(rawText).not.toContain(sensitive);
			expect(loggedText).not.toContain(sensitive);
		}
	});

	it("returns 500 CONFIG_ERROR when D1 DB binding is missing", async () => {
		vi.spyOn(console, "error").mockImplementation(() => {});
		const noDbEnv = createTestEnv({ DB: undefined });

		const res = await app.request("/api/health", { method: "GET" }, noDbEnv);

		expect(res.status).toBe(500);
		const body = (await res.json()) as {
			error: { code: string; message: string };
		};
		expect(body.error.code).toBe("CONFIG_ERROR");
		expect(body.error.message).toContain("DB");
	});
});
