import { type HealthResponse, healthResponseSchema } from "@shared/health";
import { healthResponseSchema as barrelHealthSchema } from "@shared/index";
import { describe, expect, expectTypeOf, it } from "vitest";

describe("healthResponseSchema (unit)", () => {
	it("accepts { ok: true }", () => {
		const parsed = healthResponseSchema.parse({ ok: true });
		expect(parsed).toEqual({ ok: true });
		expectTypeOf(parsed).toEqualTypeOf<HealthResponse>();
		expectTypeOf<HealthResponse>().toEqualTypeOf<{ ok: true }>();
	});

	it("strips undeclared fields to prevent accidental field leakage", () => {
		const parsed = healthResponseSchema.parse({
			ok: true,
			internalSecret: "do-not-expose",
		});
		expect(parsed).toEqual({ ok: true });
		expect("internalSecret" in parsed).toBe(false);
	});

	it.each([
		["false boolean", { ok: false }],
		["string 'true'", { ok: "true" }],
		["number 1", { ok: 1 }],
		["missing ok", {}],
		["explicit null field", { ok: null }],
		["null root", null],
		["array", []],
		["primitive string", "ok"],
	])("rejects invalid payload: %s", (_label, input) => {
		const result = healthResponseSchema.safeParse(input);
		expect(result.success).toBe(false);
	});

	it("re-exports healthResponseSchema from @shared/index", () => {
		expect(barrelHealthSchema).toBe(healthResponseSchema);
	});
});
