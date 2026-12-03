import { env } from "cloudflare:test";
import { AppError, errorResponseSchema } from "@shared/errors";
import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { createApp } from "../../src/index";
import {
	type AppEnvConfig,
	appRequestId,
	createSafeLogger,
	handleAppError,
	sanitizeRequestPathForLog,
} from "../../src/middleware/common";
import { validateRequest } from "../../src/middleware/validate";

function assertSecurityHeaders(headers: Headers): void {
	const csp = headers.get("content-security-policy") ?? "";
	expect(csp).toContain("default-src 'self'");
	expect(csp).toContain("https://*.googleusercontent.com");
	expect(csp).toContain("frame-ancestors 'none'");
	expect(csp).toContain("object-src 'none'");
	expect(headers.get("x-content-type-options")).toBe("nosniff");
	expect(headers.get("x-frame-options")).toBe("DENY");
	expect(headers.get("referrer-policy")).toBe(
		"strict-origin-when-cross-origin",
	);
	expect(headers.get("x-request-id")).toBeTruthy();
}

function buildTestHarness() {
	const testApp = createApp();

	testApp.post(
		"/api/test-validate",
		validateRequest(
			"json",
			z.object({
				display_name: z.string().trim().min(2).max(40),
			}),
		),
		(c) => {
			const data = c.req.valid("json");
			return c.json({ saved: data.display_name }, 201);
		},
	);

	testApp.get("/api/test-zod-throw", () => {
		z.object({ page: z.number() }).parse({ page: "invalid" });
		return new Response("unreachable");
	});

	testApp.get("/api/test-app-error/:kind", (c) => {
		const kind = c.req.param("kind");
		if (kind === "unauth") {
			throw new AppError("UNAUTHENTICATED", 401, "Session required");
		}
		if (kind === "forbidden") {
			throw new AppError("FORBIDDEN", 403, "Admin access required");
		}
		if (kind === "ratelimit") {
			throw new AppError("RATE_LIMITED", 429, "Strava rate limit reached");
		}
		throw new AppError("CONFIG_ERROR", 500, "Missing upstream setting");
	});

	testApp.get("/api/test-http-exception/:status", (c) => {
		const status = Number(c.req.param("status")) as 401 | 404 | 429 | 502;
		throw new HTTPException(status, { message: `HTTP ${status} detail` });
	});

	testApp.get("/api/test-crash", () => {
		throw new Error("SQLITE_ERROR: secret table internal stack trace");
	});

	testApp.get("/api/test-throw-primitive", () => {
		throw "unexpected-primitive-string-leak";
	});

	return testApp;
}

describe("T1.4 Error handling & standard error envelope (unit)", () => {
	afterEach(() => {
		vi.restoreAllMocks();
	});

	it("1) Not Found: returns 404 NOT_FOUND JSON envelope with security headers", async () => {
		vi.spyOn(console, "info").mockImplementation(() => {});
		const testApp = buildTestHarness();

		const res = await testApp.request(
			"http://localhost/api/does-not-exist",
			{ method: "GET" },
			env,
		);

		expect(res.status).toBe(404);
		assertSecurityHeaders(res.headers);
		expect(errorResponseSchema.parse(await res.json())).toEqual({
			error: {
				code: "NOT_FOUND",
				message: "Route not found",
			},
		});
	});

	it("2) Validation error: returns 400 VALIDATION_ERROR for invalid schema, malformed JSON, and direct ZodError", async () => {
		vi.spyOn(console, "info").mockImplementation(() => {});
		const testApp = buildTestHarness();

		// 2a. Schema validation failure via validateRequest
		const invalidRes = await testApp.request(
			"http://localhost/api/test-validate",
			{
				method: "POST",
				headers: {
					"Content-Type": "application/json",
					Origin: "http://localhost",
				},
				body: JSON.stringify({ display_name: "A" }),
			},
			env,
		);
		expect(invalidRes.status).toBe(400);
		assertSecurityHeaders(invalidRes.headers);
		const invalidBody = errorResponseSchema.parse(await invalidRes.json());
		expect(invalidBody.error.code).toBe("VALIDATION_ERROR");
		expect(invalidBody.error.message).toContain("display_name");

		// 2b. Malformed JSON body
		const malformedRes = await testApp.request(
			"http://localhost/api/test-validate",
			{
				method: "POST",
				headers: {
					"Content-Type": "application/json",
					Origin: "http://localhost",
				},
				body: "{broken-json",
			},
			env,
		);
		expect(malformedRes.status).toBe(400);
		expect(
			errorResponseSchema.parse(await malformedRes.json()).error.code,
		).toBe("VALIDATION_ERROR");

		// 2c. Direct ZodError thrown inside route
		const directZodRes = await testApp.request(
			"http://localhost/api/test-zod-throw",
			{ method: "GET" },
			env,
		);
		expect(directZodRes.status).toBe(400);
		expect(
			errorResponseSchema.parse(await directZodRes.json()).error.code,
		).toBe("VALIDATION_ERROR");
	});

	it.each([
		["unauth", 401, "UNAUTHENTICATED", "Session required"],
		["forbidden", 403, "FORBIDDEN", "Admin access required"],
		["ratelimit", 429, "RATE_LIMITED", "Strava rate limit reached"],
		["config", 500, "CONFIG_ERROR", "Missing upstream setting"],
	])(
		"3) Domain AppError (%s): returns %i %s with standard envelope",
		async (kind, expectedStatus, expectedCode, expectedMessage) => {
			vi.spyOn(console, "info").mockImplementation(() => {});
			vi.spyOn(console, "error").mockImplementation(() => {});
			const testApp = buildTestHarness();

			const res = await testApp.request(
				`http://localhost/api/test-app-error/${kind}`,
				{ method: "GET" },
				env,
			);

			expect(res.status).toBe(expectedStatus);
			assertSecurityHeaders(res.headers);
			expect(errorResponseSchema.parse(await res.json())).toEqual({
				error: {
					code: expectedCode,
					message: expectedMessage,
				},
			});
		},
	);

	it("4) Unhandled 500 error & primitive throw: returns generic INTERNAL without leaking stack or message", async () => {
		vi.spyOn(console, "info").mockImplementation(() => {});
		const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
		const testApp = buildTestHarness();

		const res = await testApp.request(
			"http://localhost/api/test-crash",
			{ method: "GET" },
			env,
		);

		expect(res.status).toBe(500);
		assertSecurityHeaders(res.headers);
		const rawBody = await res.text();
		expect(errorResponseSchema.parse(JSON.parse(rawBody))).toEqual({
			error: {
				code: "INTERNAL",
				message: "Internal server error",
			},
		});
		expect(rawBody).not.toContain("SQLITE_ERROR");
		expect(rawBody).not.toContain("stack");
		expect(rawBody).not.toContain(".ts");
		expect(errorSpy).toHaveBeenCalledOnce();

		// Non-Error primitive thrown
		const primRes = await testApp.request(
			"http://localhost/api/test-throw-primitive",
			{ method: "GET" },
			env,
		);
		expect(primRes.status).toBe(500);
		const primText = await primRes.text();
		expect(primText).not.toContain("unexpected-primitive-string-leak");
		expect(JSON.parse(primText)).toEqual({
			error: {
				code: "INTERNAL",
				message: "Internal server error",
			},
		});
	});

	it.each([
		[401, "UNAUTHENTICATED"],
		[404, "NOT_FOUND"],
		[429, "RATE_LIMITED"],
		[502, "INTERNAL"],
	])(
		"maps Hono HTTPException(%i) to %s envelope",
		async (status, expectedCode) => {
			vi.spyOn(console, "info").mockImplementation(() => {});
			const testApp = buildTestHarness();

			const res = await testApp.request(
				`http://localhost/api/test-http-exception/${status}`,
				{ method: "GET" },
				env,
			);

			expect(res.headers.get("content-type")).toContain("application/json");
			const parsed = errorResponseSchema.parse(await res.json());
			expect(parsed.error.code).toBe(expectedCode);
			if (status >= 500) {
				expect(res.status).toBe(500);
				expect(parsed.error.message).toBe("Internal server error");
			} else {
				expect(res.status).toBe(status);
			}
		},
	);
});

describe("T1.4 Common middlewares: requestId, safeLogger, csrf, etag (unit)", () => {
	afterEach(() => {
		vi.restoreAllMocks();
	});

	it("preserves valid client X-Request-Id and regenerates unsafe/oversized values", async () => {
		vi.spyOn(console, "info").mockImplementation(() => {});
		const testApp = buildTestHarness();

		const kept = await testApp.request(
			"http://localhost/api/health",
			{
				method: "GET",
				headers: { "X-Request-Id": "req-client-abc-123" },
			},
			env,
		);
		expect(kept.headers.get("x-request-id")).toBe("req-client-abc-123");

		const sanitized = await testApp.request(
			"http://localhost/api/health",
			{
				method: "GET",
				headers: { "X-Request-Id": "bad header with spaces!" },
			},
			env,
		);
		expect(sanitized.headers.get("x-request-id")).not.toBe(
			"bad header with spaces!",
		);
		expect(sanitized.headers.get("x-request-id")?.length).toBeGreaterThan(10);
	});

	it("safeLogger never logs Cookie, Authorization, Set-Cookie, or OAuth query secrets", async () => {
		const logs: string[] = [];
		const loggerApp = new Hono<AppEnvConfig>();
		loggerApp.use("*", appRequestId);
		loggerApp.use(
			"*",
			createSafeLogger((line) => logs.push(line)),
		);
		loggerApp.onError(handleAppError);
		loggerApp.get("/auth/strava/callback", (c) => {
			c.header("Set-Cookie", "sid=SET_COOKIE_SECRET_999; HttpOnly");
			return c.json({ ok: true });
		});

		const res = await loggerApp.request(
			"http://localhost/auth/strava/callback?code=OAUTH_CODE_SECRET_111&state=STATE_SECRET_222&scope=read",
			{
				method: "GET",
				headers: {
					Cookie: "sid=COOKIE_SECRET_333",
					Authorization: "Bearer BEARER_SECRET_444",
				},
			},
			env,
		);

		expect(res.status).toBe(200);
		expect(logs).toHaveLength(1);
		const combined = logs.join("\n");

		for (const secret of [
			"OAUTH_CODE_SECRET_111",
			"STATE_SECRET_222",
			"COOKIE_SECRET_333",
			"BEARER_SECRET_444",
			"SET_COOKIE_SECRET_999",
		]) {
			expect(combined).not.toContain(secret);
		}

		const parsedLog = JSON.parse(logs[0] ?? "{}") as Record<string, unknown>;
		expect(parsedLog.method).toBe("GET");
		expect(parsedLog.status).toBe(200);
		expect(parsedLog.path).toBe(
			"/auth/strava/callback?code=%5BREDACTED%5D&state=%5BREDACTED%5D&scope=read",
		);
		expect(sanitizeRequestPathForLog("not-a-valid-url")).toBe("[invalid-url]");
	});

	it("CSRF blocks cross-origin and untrusted form mutations, allows same-origin/APP_URL, and exempts /webhooks/*", async () => {
		vi.spyOn(console, "info").mockImplementation(() => {});
		const testApp = buildTestHarness();

		// 1. Cross-origin JSON POST -> 403 FORBIDDEN
		const crossOriginJson = await testApp.request(
			"http://localhost/api/test-validate",
			{
				method: "POST",
				headers: {
					"Content-Type": "application/json",
					Origin: "https://evil.example.com",
				},
				body: JSON.stringify({ display_name: "Runner" }),
			},
			env,
		);
		expect(crossOriginJson.status).toBe(403);
		expect(
			errorResponseSchema.parse(await crossOriginJson.json()).error.code,
		).toBe("FORBIDDEN");

		// 2. Sec-Fetch-Site: cross-site -> 403 FORBIDDEN
		const crossSiteFetch = await testApp.request(
			"http://localhost/api/test-validate",
			{
				method: "POST",
				headers: {
					"Content-Type": "application/json",
					"Sec-Fetch-Site": "cross-site",
				},
				body: JSON.stringify({ display_name: "Runner" }),
			},
			env,
		);
		expect(crossSiteFetch.status).toBe(403);

		// 3. Form POST without Origin / Sec-Fetch-Site -> 403 FORBIDDEN
		const untrustedForm = await testApp.request(
			"http://localhost/api/test-validate",
			{
				method: "POST",
				headers: {
					"Content-Type": "application/x-www-form-urlencoded",
				},
				body: "display_name=Runner",
			},
			env,
		);
		expect(untrustedForm.status).toBe(403);

		// 4. Trusted APP_URL origin (https://race.tenclb.vn) -> 201
		const trustedAppUrl = await testApp.request(
			"http://localhost/api/test-validate",
			{
				method: "POST",
				headers: {
					"Content-Type": "application/json",
					Origin: "https://race.tenclb.vn",
				},
				body: JSON.stringify({ display_name: "Nguyễn Văn A" }),
			},
			env,
		);
		expect(trustedAppUrl.status).toBe(201);
		expect(await trustedAppUrl.json()).toEqual({ saved: "Nguyễn Văn A" });

		// 5. Server-to-server Strava webhook POST without Origin -> 200
		const webhookRes = await testApp.request(
			"http://localhost/webhooks/strava",
			{
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({
					object_type: "activity",
					object_id: 1,
					aspect_type: "create",
					owner_id: 1,
					subscription_id: 1,
					event_time: 1_796_000_000,
				}),
			},
			env,
		);
		expect(webhookRes.status).toBe(200);
	});

	it("ETag attaches digest on GET /api/* and returns 304 Not Modified with security headers when If-None-Match matches", async () => {
		vi.spyOn(console, "info").mockImplementation(() => {});
		const testApp = buildTestHarness();

		const first = await testApp.request(
			"http://localhost/api/health",
			{ method: "GET" },
			env,
		);
		expect(first.status).toBe(200);
		const etagValue = first.headers.get("etag");
		expect(etagValue).toMatch(/^"[a-f0-9]+"$/);

		const cached = await testApp.request(
			"http://localhost/api/health",
			{
				method: "GET",
				headers: { "If-None-Match": etagValue ?? "" },
			},
			env,
		);
		expect(cached.status).toBe(304);
		expect(await cached.text()).toBe("");
		expect(cached.headers.get("etag")).toBe(etagValue);
		assertSecurityHeaders(cached.headers);
	});
});
