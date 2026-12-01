import {
	createExecutionContext,
	env,
	waitOnExecutionContext,
} from "cloudflare:test";
import { errorResponseSchema } from "@shared/errors";
import { healthResponseSchema } from "@shared/health";
import { describe, expect, it } from "vitest";
import worker, { app } from "../../src/index";

describe("Hono app & Worker entrypoint (unit)", () => {
	it("GET /api/health returns 200 JSON { ok: true } via app.request", async () => {
		const res = await app.request(
			"http://localhost/api/health",
			{ method: "GET" },
			env,
		);

		expect(res.status).toBe(200);
		expect(res.headers.get("content-type")).toContain("application/json");
		expect(res.headers.get("x-content-type-options")).toBe("nosniff");
		expect(res.headers.get("content-security-policy")).toContain(
			"default-src 'self'",
		);
		expect(healthResponseSchema.parse(await res.json())).toEqual({ ok: true });
	});

	it("HEAD /api/health returns 200 with empty body", async () => {
		const res = await app.request(
			"http://localhost/api/health",
			{ method: "HEAD" },
			env,
		);

		expect(res.status).toBe(200);
		expect(await res.text()).toBe("");
	});

	it.each(["POST", "PUT", "PATCH", "DELETE"])(
		"rejects same-origin %s /api/health with 404 NOT_FOUND envelope",
		async (method) => {
			const res = await app.request(
				"http://localhost/api/health",
				{
					method,
					headers: { Origin: "http://localhost" },
				},
				env,
			);

			expect(res.status).toBe(404);
			expect(errorResponseSchema.parse(await res.json())).toEqual({
				error: {
					code: "NOT_FOUND",
					message: "Route not found",
				},
			});
		},
	);

	it("delegates default Worker export fetch() to Hono app", async () => {
		const req = new Request("http://localhost/api/health");
		const ctx = createExecutionContext();

		const res = await worker.fetch(req, env, ctx);
		await waitOnExecutionContext(ctx);

		expect(res.status).toBe(200);
		expect(await res.json()).toEqual({ ok: true });
	});
});
