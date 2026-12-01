import { SELF } from "cloudflare:test";
import { healthResponseSchema } from "@shared/health";
import { describe, expect, it } from "vitest";

describe("GET /api/health", () => {
	it("returns { ok: true } with 200 JSON response", async () => {
		const res = await SELF.fetch("http://localhost/api/health");

		expect(res.status).toBe(200);
		expect(res.headers.get("content-type")).toContain("application/json");

		const body = await res.json();
		expect(healthResponseSchema.parse(body)).toEqual({ ok: true });
	});

	it("returns 404 for unknown API routes", async () => {
		const res = await SELF.fetch("http://localhost/api/unknown-route");

		expect(res.status).toBe(404);
	});
});
