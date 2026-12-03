import * as sharedBarrel from "@shared/index";
import * as sharedReasonsModule from "@shared/reasons";
import { OWNER_REASON_DEFINITIONS, OWNER_REASON_GUIDE } from "@shared/reasons";
import { describe, expect, it, vi } from "vitest";
import {
	DUPLICATE_OF_PREFIX,
	formatMultiplierLabelVi,
	makeDuplicateOfReason,
	parseDuplicateOfReason,
	REASON_DEFINITIONS,
	REASON_KINDS,
	resolveReason,
	type StaticReasonCode,
} from "../../../src/rules/reasons";

const DOC_06_AND_09_CODES: readonly StaticReasonCode[] = [
	// docs/06 §3 + BR-02..10
	"SPORT_NOT_ALLOWED",
	"MANUAL",
	"NO_GPS",
	"TREADMILL",
	"TOO_SHORT",
	"PACE_TOO_FAST",
	"PACE_TOO_SLOW",
	"LATE_SYNC",
	"BEFORE_JOIN",
	"SPLIT_TOO_FAST",
	"MAX_SPEED",
	"NO_WEARABLE",
	"DUPLICATE_OF",
	"DAILY_CAP",
	"OVERRIDE",
	"MULTIPLIER",
	"PENDING_CHECKS",
	"HELD_SUSPECT",
	// docs/09 §5 (luật cứng chống gian lận)
	"RETYPED",
	"SPEED_IMPOSSIBLE",
	"GEAR_IS_BIKE",
	"COPIED_ROUTE",
	"POWER_METER",
	// docs/09 §6–7 (tín hiệu mềm & review trực tiếp)
	"PACE_FASTER_THAN_HR",
	"HR_NOT_FOLLOWING_SPEED",
	"HR_BELOW_BASELINE",
	"HR_REQUIRED",
	"CADENCE_ZERO",
	"HIGH_SPEED_SHARE",
	"SPEED_TOO_UNIFORM",
	"GPS_JUMPS",
	"AUTO_PAUSE_ABUSE",
	"FILE_UPLOAD",
	"STRAVA_FLAGGED",
	"UNUSUAL_START",
	"SPORT_MISMATCH_HINT",
	"SHARED_DEVICE",
];

describe("src/rules/reasons.ts (T2.1 — docs/06 §3, docs/09 §5–6, docs/18 §8)", () => {
	it("defines every required code with valid kind, non-empty Vietnamese label, and consistent metadata", () => {
		expect(Object.keys(REASON_DEFINITIONS).sort()).toEqual(
			[...DOC_06_AND_09_CODES].sort(),
		);

		for (const [key, def] of Object.entries(REASON_DEFINITIONS)) {
			expect(def.code).toBe(key);
			expect(REASON_KINDS).toContain(def.kind);
			expect(def.labelVi.trim().length).toBeGreaterThanOrEqual(8);
			expect(Number.isInteger(def.points)).toBe(true);
			expect(def.points).toBeGreaterThanOrEqual(0);

			if (def.kind === "reject" || def.kind === "duplicate") {
				expect(def.points).toBe(0);
				expect(def.directReview).toBe(false);
			}
		}
	});

	it("matches exact soft risk point weights from docs/09 §6", () => {
		const expectedSoftPoints: Record<string, number> = {
			PACE_FASTER_THAN_HR: 20,
			HR_NOT_FOLLOWING_SPEED: 25,
			HR_BELOW_BASELINE: 15,
			CADENCE_ZERO: 25,
			HIGH_SPEED_SHARE: 25,
			SPEED_TOO_UNIFORM: 15,
			GPS_JUMPS: 20,
			AUTO_PAUSE_ABUSE: 15,
			SPLIT_TOO_FAST: 15,
			FILE_UPLOAD: 15,
			STRAVA_FLAGGED: 30,
			UNUSUAL_START: 5,
			SPORT_MISMATCH_HINT: 10,
		};

		for (const [code, points] of Object.entries(expectedSoftPoints)) {
			expect(REASON_DEFINITIONS[code as StaticReasonCode].points).toBe(points);
		}

		// Direct review rules that do not add soft points on their own
		expect(REASON_DEFINITIONS.HR_REQUIRED.directReview).toBe(true);
		expect(REASON_DEFINITIONS.MAX_SPEED.directReview).toBe(true);
		expect(REASON_DEFINITIONS.NO_WEARABLE.directReview).toBe(true);
		expect(REASON_DEFINITIONS.SHARED_DEVICE.directReview).toBe(true);
	});

	it("builds and parses parameterized DUPLICATE_OF:<id> codes safely", () => {
		const code = makeDuplicateOfReason(1360619802);
		expect(code).toBe("DUPLICATE_OF:1360619802");
		expect(code.startsWith(DUPLICATE_OF_PREFIX)).toBe(true);
		expect(parseDuplicateOfReason(code)).toBe(1360619802);

		for (const badId of [
			0,
			-1,
			1.5,
			Number.NaN,
			Number.POSITIVE_INFINITY,
			Number.MAX_SAFE_INTEGER + 1,
		]) {
			expect(() => makeDuplicateOfReason(badId)).toThrow(RangeError);
		}

		for (const badRaw of [
			"DUPLICATE_OF",
			"DUPLICATE_OF:",
			"DUPLICATE_OF:0",
			"DUPLICATE_OF:0123",
			"DUPLICATE_OF:-5",
			"DUPLICATE_OF:12.3",
			"DUPLICATE_OF:abc",
			"DUPLICATE_OF:99999999999999999999",
			"MANUAL",
			"",
		]) {
			expect(parseDuplicateOfReason(badRaw)).toBeNull();
		}
	});

	it("resolves both static codes and parameterized DUPLICATE_OF:<id>, rejecting unknown/prototype keys", () => {
		expect(resolveReason("PACE_TOO_SLOW")).toEqual({
			raw: "PACE_TOO_SLOW",
			baseCode: "PACE_TOO_SLOW",
			kind: "reject",
			points: 0,
			directReview: false,
			labelVi: REASON_DEFINITIONS.PACE_TOO_SLOW.labelVi,
			duplicateOfId: null,
		});

		expect(resolveReason("PENDING_CHECKS")?.kind).toBe("info");
		expect(resolveReason("MULTIPLIER")?.kind).toBe("info");

		expect(resolveReason("DUPLICATE_OF:42")).toEqual({
			raw: "DUPLICATE_OF:42",
			baseCode: "DUPLICATE_OF",
			kind: "duplicate",
			points: 0,
			directReview: false,
			labelVi: "Trùng thời gian với hoạt động #42 (đã được tính)",
			duplicateOfId: 42,
		});

		expect(resolveReason("DUPLICATE_OF")).toBeNull();
		expect(resolveReason("SUNDAY_X2")).toBeNull();
		expect(resolveReason("__proto__")).toBeNull();
		expect(resolveReason("toString")).toBeNull();
	});

	it("formats dynamic Vietnamese labels for MULTIPLIER without calling Date.now()", () => {
		const dateNowSpy = vi.spyOn(Date, "now");
		try {
			// 2026-12-06 is Sunday; 2026-12-05 is Saturday
			expect(formatMultiplierLabelVi(2, { localDate: "2026-12-06" })).toBe(
				"Chủ nhật ×2",
			);
			expect(formatMultiplierLabelVi(1.5, { localDate: "2026-12-05" })).toBe(
				"Thứ bảy ×1.5",
			);
			expect(
				formatMultiplierLabelVi(1.5, {
					localDate: "2026-12-24",
					isSpecialDate: true,
				}),
			).toBe("Ngày 24/12 ×1.5");
			expect(formatMultiplierLabelVi(2)).toBe("Hệ số ×2");
			expect(formatMultiplierLabelVi(2, { localDate: "2026-02-30" })).toBe(
				"Hệ số ×2",
			);
			expect(dateNowSpy).not.toHaveBeenCalled();
		} finally {
			dateNowSpy.mockRestore();
		}
	});

	it("[BR-26] [BR-27] keeps OWNER_REASON_GUIDE 100% synced with REASON_DEFINITIONS while exposing ZERO internal points or directReview fields (T5.4, rule 07)", () => {
		expect(sharedBarrel.OWNER_REASON_GUIDE).toBe(OWNER_REASON_GUIDE);
		expect(OWNER_REASON_GUIDE.map((item) => item.code)).toEqual(
			Object.keys(REASON_DEFINITIONS),
		);

		for (const item of OWNER_REASON_GUIDE) {
			expect(Object.keys(item).sort()).toEqual(["code", "kind", "labelVi"]);
			expect("points" in item).toBe(false);
			expect("directReview" in item).toBe(false);
			expect("risk_score" in item).toBe(false);

			const serverDef = REASON_DEFINITIONS[item.code];
			expect(item.kind).toBe(serverDef.kind);
			expect(item.labelVi).toBe(serverDef.labelVi);
		}

		for (const def of Object.values(OWNER_REASON_DEFINITIONS)) {
			expect(Object.keys(def).sort()).toEqual(["code", "kind", "labelVi"]);
			expect("points" in def).toBe(false);
			expect("directReview" in def).toBe(false);
		}

		// Ensure the entire @shared/reasons module serializes zero `points` / `directReview` keys or numeric weights
		const serializedShared = JSON.stringify(sharedReasonsModule);
		expect(serializedShared).not.toMatch(
			/"points"|"directReview"|"risk_score"/,
		);
	});
});
