import { env, SELF } from "cloudflare:test";
import { errorResponseSchema } from "@shared/errors";
import { healthResponseSchema } from "@shared/health";
import { describe, expect, it } from "vitest";

describe("Worker runtime & routing boundaries (integration)", () => {
	it("GET /api/health returns { ok: true } with 200 JSON, ETag, Request-Id, and security headers", async () => {
		const res = await SELF.fetch("http://localhost/api/health");

		expect(res.status).toBe(200);
		expect(res.headers.get("content-type")).toContain("application/json");
		expect(res.headers.get("x-content-type-options")).toBe("nosniff");
		expect(res.headers.get("content-security-policy")).toContain(
			"default-src 'self'",
		);
		expect(res.headers.get("x-request-id")).toBeTruthy();
		expect(res.headers.get("etag")).toBeTruthy();

		const body = await res.json();
		expect(healthResponseSchema.parse(body)).toEqual({ ok: true });
	});

	it.each([
		"/api/unknown-route",
		"/auth/unknown-route",
		"/webhooks/unknown-route",
	])(
		"routes %s to Worker first (404 NOT_FOUND JSON, not SPA HTML)",
		async (path) => {
			const res = await SELF.fetch(`http://localhost${path}`);

			expect(res.status).toBe(404);
			expect(res.headers.get("content-type")).toContain("application/json");
			expect(errorResponseSchema.parse(await res.json())).toEqual({
				error: {
					code: "NOT_FOUND",
					message: "Route not found",
				},
			});
		},
	);

	it.each(["/", "/leaderboard"])(
		"serves SPA HTML fallback for client route %s via ASSETS binding",
		async (path) => {
			expect(env.ASSETS).toBeDefined();
			const res = await env.ASSETS?.fetch(`http://localhost${path}`);

			expect(res?.status).toBe(200);
			expect(res?.headers.get("content-type")).toContain("text/html");
		},
	);

	it("binds D1 database and configured vars in Worker env", async () => {
		const row = await env.DB.prepare("SELECT 1 AS ok").first<{ ok: number }>();

		expect(row).toEqual({ ok: 1 });
		expect(env.APP_URL).toBe("https://race.tenclb.vn");
		expect(env.DEFAULT_TZ).toBe("Asia/Ho_Chi_Minh");
	});
});
