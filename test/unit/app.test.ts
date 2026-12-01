import {
	createExecutionContext,
	env,
	waitOnExecutionContext,
} from "cloudflare:test";
import { healthResponseSchema } from "@shared/health";
import { describe, expect, it } from "vitest";
import worker, { app } from "../../src/index";

describe("Hono app & Worker entrypoint (unit)", () => {
	it("GET /api/health returns 200 JSON { ok: true } via app.request", async () => {
		const res = await app.request("/api/health", { method: "GET" }, env);

		expect(res.status).toBe(200);
		expect(res.headers.get("content-type")).toContain("application/json");
		expect(healthResponseSchema.parse(await res.json())).toEqual({ ok: true });
	});

	it("HEAD /api/health returns 200 with empty body", async () => {
		const res = await app.request("/api/health", { method: "HEAD" }, env);

		expect(res.status).toBe(200);
		expect(await res.text()).toBe("");
	});

	it.each(["POST", "PUT", "PATCH", "DELETE"])(
		"rejects %s /api/health with 404",
		async (method) => {
			const res = await app.request("/api/health", { method }, env);

			expect(res.status).toBe(404);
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
