import { AppError } from "@shared/errors";
import * as sharedBarrel from "@shared/index";
import {
	DEFAULT_ANTI_CHEAT,
	DEFAULT_LEADERBOARD_RULES,
	DEFAULT_RULES,
	leaderboardRulesSchema,
	leaderboardVisibilitySchema,
	parseRules,
	type Rules,
	rulesSchema,
} from "@shared/rules";
import { describe, expect, expectTypeOf, it } from "vitest";

function cloneRules(): Record<string, unknown> {
	return structuredClone(DEFAULT_RULES) as unknown as Record<string, unknown>;
}

describe("rulesSchema & parseRules (T2.0 / T2.1, docs/06 §2 & docs/09 §10)", () => {
	it("validates DEFAULT_RULES with fetch_streams = 'off' and infers Rules type", () => {
		const parsed = parseRules(DEFAULT_RULES);
		expect(parsed).toEqual(DEFAULT_RULES);
		expect(parsed.anti_cheat.fetch_streams).toBe("off");
		expectTypeOf(parsed).toEqualTypeOf<Rules>();
	});

	it("accepts JSON string input (e.g. events.rules_json from D1) and docs/09 §10 sample config", () => {
		const sampleFromDocs = {
			sports: {
				run: {
					sport_types: ["Run", "TrailRun"],
					enabled: true,
					pace_min_s: 210,
					pace_max_s: 900,
					min_distance_km: 1,
				},
				walk: {
					sport_types: ["Walk", "Hike"],
					enabled: false,
					pace_min_s: 360,
					pace_max_s: 1200,
					min_distance_km: 1,
				},
			},
			pace_basis: "moving_time",
			reject_manual: true,
			require_gps: true,
			allow_trainer: false,
			sync_deadline_hours: 72,
			dedupe: {
				enabled: true,
				overlap_ratio: 0.5,
				device_priority: [
					"garmin",
					"coros",
					"suunto",
					"polar",
					"apple watch",
					"amazfit",
					"wahoo",
					"huawei",
				],
			},
			split_check: {
				enabled: true,
				fastest_split_pace_s: 180,
				max_speed_kmh: 25,
				min_split_distance_m: 500,
			},
			review_counts: false,
			multipliers: {
				weekday: { "0": 2 },
				dates: { "2026-12-24": 1.5 },
			},
			daily_cap_km: 42.195,
			finish: {
				min_days: 12,
				min_km: { M: 60, F: 60, default: 60 },
				km_basis: "total_km",
			},
			wearable_required_above_km: 500,
			count_before_join: true,
			activity_log: {
				visibility: "summary",
				map_hr_cadence: "owner_and_admin",
			},
			anti_cheat: {
				enabled: true,
				fetch_streams: "off",
				hard: {
					reject_gear_prefix: ["b"],
					reject_device_watts: true,
					max_peak_speed_60s_ms: 8,
					reject_retyped_from: [
						"Ride",
						"EBikeRide",
						"VirtualRide",
						"Handcycle",
						"Velomobile",
					],
				},
				soft: {
					speed_share_threshold_ms: 6,
					speed_share_pct: 0.1,
					cadence_zero_pct: 0.3,
					uniform_speed_cv: 0.05,
					gps_jump_speed_ms: 12,
					gps_jump_count: 3,
					min_moving_ratio: 0.6,
					hr_floor_bpm: 100,
					hr_floor_pace_s: 300,
				},
				hr_policy: {
					mode: "top_n",
					top_n: 10,
					min_hr_coverage: 0.7,
					threshold_km_per_day: 15,
					baseline_min_activities: 3,
					baseline_deviation_pct: 0.25,
					min_hr_speed_corr: 0.2,
					min_warmup_rise_bpm: 15,
				},
				risk_review_threshold: 25,
				risk_priority_threshold: 50,
				home_area: { lat: 10.78, lng: 106.7, radius_km: 80 },
			},
			suspicion: {
				enabled: true,
				watch_at: 30,
				suspect_at: 60,
				decay_half_life_days: 7,
				action_on_suspect: "flag_only",
				notify_admin: true,
				keep_syncing_when_blocked: true,
				public_display: "badge",
			},
		};

		const parsed = parseRules(JSON.stringify(sampleFromDocs));
		expect(parsed.multipliers.dates["2026-12-24"]).toBe(1.5);
		expect(parsed.anti_cheat.hard.max_speed_ms).toBe(12);
		expect(parsed.anti_cheat.hard.copied_route_min_gap_s).toBe(300);
		expect(parsed.suspicion?.watch_at).toBe(30);
	});

	it("fills DEFAULT_ANTI_CHEAT, DEFAULT_ACTIVITY_LOG, and DEFAULT_LEADERBOARD_RULES when omitted in legacy seed rules_json", () => {
		const raw = cloneRules();
		delete raw.anti_cheat;
		delete raw.activity_log;
		delete raw.leaderboard;

		const parsed = parseRules(raw);
		expect(parsed.anti_cheat).toEqual(DEFAULT_ANTI_CHEAT);
		expect(parsed.activity_log.visibility).toBe("summary");
		expect(parsed.leaderboard).toEqual(DEFAULT_LEADERBOARD_RULES);
		expect(parsed.leaderboard.visibility).toBe("members");
	});

	it.each(["members", "self_only"] as const)(
		"[BR-25] [BR-27] accepts leaderboard.visibility = '%s' and rejects unknown fields/values (docs/19 §8.1)",
		(visibility) => {
			const raw = cloneRules();
			raw.leaderboard = { visibility };
			expect(parseRules(raw).leaderboard.visibility).toBe(visibility);

			expect(
				leaderboardRulesSchema.safeParse({
					visibility,
					extra: true,
				}).success,
			).toBe(false);
			expect(leaderboardVisibilitySchema.safeParse("public").success).toBe(
				false,
			);
		},
	);

	it.each(["always", "on_risk", "off"] as const)(
		"accepts anti_cheat.fetch_streams = '%s'",
		(mode) => {
			const raw = cloneRules();
			(raw.anti_cheat as Record<string, unknown>).fetch_streams = mode;
			expect(parseRules(raw).anti_cheat.fetch_streams).toBe(mode);
		},
	);

	it("rejects reversed or equal pace thresholds (pace_min_s >= pace_max_s) with field path", () => {
		const raw = cloneRules();
		((raw.sports as Record<string, unknown>).run as Record<string, unknown>) = {
			sport_types: ["Run"],
			enabled: true,
			pace_min_s: 900,
			pace_max_s: 210,
			min_distance_km: 1,
		};

		expect(() => parseRules(raw)).toThrowError(AppError);
		try {
			parseRules(raw);
		} catch (err) {
			expect(err).toBeInstanceOf(AppError);
			expect((err as AppError).code).toBe("VALIDATION_ERROR");
			expect((err as AppError).message).toContain("sports.run.pace_max_s");
		}
	});

	it.each([0, -0.2, 1.01])(
		"rejects invalid dedupe.overlap_ratio = %s",
		(val) => {
			const raw = cloneRules();
			(raw.dedupe as Record<string, unknown>).overlap_ratio = val;
			expect(rulesSchema.safeParse(raw).success).toBe(false);
		},
	);

	it.each([
		"2026/12/24",
		"24-12-2026",
		"2026-2-5",
		"2026-02-30",
		"2026-13-01",
		"not-a-date",
	])("rejects invalid multipliers.dates key '%s'", (badDate) => {
		const raw = cloneRules();
		(raw.multipliers as Record<string, unknown>).dates = { [badDate]: 2 };
		expect(rulesSchema.safeParse(raw).success).toBe(false);
	});

	it.each(["7", "-1", "sun", ""])(
		"rejects invalid multipliers.weekday key '%s'",
		(badDay) => {
			const raw = cloneRules();
			(raw.multipliers as Record<string, unknown>).weekday = { [badDay]: 2 };
			expect(rulesSchema.safeParse(raw).success).toBe(false);
		},
	);

	it("rejects sport with empty sport_types, all sports disabled, or duplicate sport_type across enabled groups", () => {
		const emptyTypes = cloneRules();
		(
			(emptyTypes.sports as Record<string, unknown>).run as Record<
				string,
				unknown
			>
		).sport_types = [];
		expect(rulesSchema.safeParse(emptyTypes).success).toBe(false);

		const noneEnabled = cloneRules();
		(
			(noneEnabled.sports as Record<string, unknown>).run as Record<
				string,
				unknown
			>
		).enabled = false;
		expect(rulesSchema.safeParse(noneEnabled).success).toBe(false);

		const overlapEnabled = cloneRules();
		(overlapEnabled.sports as Record<string, unknown>).trail = {
			sport_types: ["TrailRun"],
			enabled: true,
			pace_min_s: 240,
			pace_max_s: 1200,
			min_distance_km: 2,
		};
		expect(() => parseRules(overlapEnabled)).toThrow(
			/sports\.trail\.sport_types\.0/,
		);
	});

	it("rejects reversed risk thresholds in anti_cheat and suspicion", () => {
		const badAntiCheat = cloneRules();
		(badAntiCheat.anti_cheat as Record<string, unknown>).risk_review_threshold =
			60;
		(
			badAntiCheat.anti_cheat as Record<string, unknown>
		).risk_priority_threshold = 50;
		expect(() => parseRules(badAntiCheat)).toThrow(
			/anti_cheat\.risk_priority_threshold/,
		);

		const badSuspicion = cloneRules();
		badSuspicion.suspicion = {
			enabled: true,
			watch_at: 60,
			suspect_at: 60,
			decay_half_life_days: 7,
			action_on_suspect: "flag_only",
			notify_admin: true,
			keep_syncing_when_blocked: true,
			public_display: "badge",
		};
		expect(() => parseRules(badSuspicion)).toThrow(/suspicion\.suspect_at/);
	});

	it("rejects finish.min_km missing default and unknown extra fields", () => {
		const noDefault = cloneRules();
		(noDefault.finish as Record<string, unknown>).min_km = { M: 60, F: 60 };
		expect(rulesSchema.safeParse(noDefault).success).toBe(false);

		const extraField = cloneRules();
		extraField.unknown_rule = true;
		expect(rulesSchema.safeParse(extraField).success).toBe(false);
	});

	it("rejects malformed JSON strings cleanly", () => {
		expect(() => parseRules("{not-json")).toThrow(/Invalid JSON syntax/);
	});

	it("re-exports rules utilities from @shared/index", () => {
		expect(sharedBarrel.rulesSchema).toBe(rulesSchema);
		expect(sharedBarrel.DEFAULT_RULES).toBe(DEFAULT_RULES);
		expect(sharedBarrel.DEFAULT_LEADERBOARD_RULES).toBe(
			DEFAULT_LEADERBOARD_RULES,
		);
		expect(sharedBarrel.leaderboardVisibilitySchema).toBe(
			leaderboardVisibilitySchema,
		);
		expect(sharedBarrel.leaderboardRulesSchema).toBe(leaderboardRulesSchema);
		expect(sharedBarrel.parseRules).toBe(parseRules);
	});
});
