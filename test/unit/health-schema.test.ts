import {
	type HealthResponse,
	healthResponseSchema,
	OPS_HEALTH_CHECK_CODES,
	type OpsHealthResponse,
	opsHealthCheckCodeSchema,
	opsHealthFailSchema,
	opsHealthOkSchema,
	opsHealthResponseSchema,
} from "@shared/health";
import * as sharedBarrel from "@shared/index";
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
		expect(sharedBarrel.healthResponseSchema).toBe(healthResponseSchema);
	});
});

describe("opsHealthResponseSchema (unit — T5.2)", () => {
	it("accepts { ok: true } and { ok: false, checks: [...] } with strict check codes", () => {
		const okParsed = opsHealthResponseSchema.parse({ ok: true });
		expect(okParsed).toEqual({ ok: true });
		expectTypeOf(okParsed).toEqualTypeOf<OpsHealthResponse>();

		const failParsed = opsHealthResponseSchema.parse({
			ok: false,
			checks: [...OPS_HEALTH_CHECK_CODES],
		});
		expect(failParsed).toEqual({
			ok: false,
			checks: [
				"webhook_backlog",
				"cron_stale",
				"strava_quota_high",
				"finalize_overdue",
			],
		});
	});

	it.each([
		["ok:true with extra checks", { ok: true, checks: [] }],
		["ok:true with user count", { ok: true, users: 10 }],
		["ok:false with empty checks", { ok: false, checks: [] }],
		["ok:false with unknown check code", { ok: false, checks: ["db_down"] }],
		[
			"ok:false with extra detail field",
			{ ok: false, checks: ["cron_stale"], checked_at: 1796000000 },
		],
		[
			"ok:false with count leak",
			{ ok: false, checks: ["webhook_backlog"], pending_count: 25 },
		],
	])(
		"enforces .strict() zero-leak contract by rejecting %s",
		(_label, input) => {
			expect(opsHealthResponseSchema.safeParse(input).success).toBe(false);
		},
	);

	it("re-exports opsHealth schemas and constants from @shared/index", () => {
		expect(sharedBarrel.OPS_HEALTH_CHECK_CODES).toBe(OPS_HEALTH_CHECK_CODES);
		expect(sharedBarrel.opsHealthCheckCodeSchema).toBe(
			opsHealthCheckCodeSchema,
		);
		expect(sharedBarrel.opsHealthOkSchema).toBe(opsHealthOkSchema);
		expect(sharedBarrel.opsHealthFailSchema).toBe(opsHealthFailSchema);
		expect(sharedBarrel.opsHealthResponseSchema).toBe(opsHealthResponseSchema);
	});
});
