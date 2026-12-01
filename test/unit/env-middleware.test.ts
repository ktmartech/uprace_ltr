import { env } from "cloudflare:test";
import { envSchema } from "@shared/env";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type Env, resetEnvValidationCacheForTests } from "../../src/env";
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
		APP_URL: "http://localhost:8787",
		DEFAULT_TZ: "Asia/Ho_Chi_Minh",
		...overrides,
	} as Env;
}

describe("envConfigMiddleware & isolate cache (unit)", () => {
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
