import { z } from "zod";
import { AppError, formatZodErrorMessage } from "./errors.ts";
import {
	isoDateSchema,
	type LeaderboardVisibility,
	leaderboardVisibilitySchema,
} from "./primitives.ts";

export {
	isoDateSchema,
	type LeaderboardVisibility,
	leaderboardVisibilitySchema,
};

const WEEKDAY_KEY_RE = /^[0-6]$/;

export const weekdayKeySchema = z
	.string({ error: "Weekday key must be a string '0'..'6'" })
	.regex(WEEKDAY_KEY_RE, {
		error: "Weekday key must be '0'..'6' (0 = Sunday)",
	});

const nonEmptyTrimmed = z
	.string({ error: "Must be a non-empty string" })
	.trim()
	.min(1, { error: "Must not be empty" });

export const sportRuleSchema = z
	.object({
		sport_types: z.array(nonEmptyTrimmed).min(1, {
			error: "sport_types must contain at least one sport type",
		}),
		enabled: z.boolean(),
		pace_min_s: z.number().positive({ error: "pace_min_s must be > 0" }),
		pace_max_s: z.number().positive({ error: "pace_max_s must be > 0" }),
		min_distance_km: z
			.number()
			.positive({ error: "min_distance_km must be > 0" }),
	})
	.strict()
	.refine((s) => s.pace_min_s < s.pace_max_s, {
		error: "pace_min_s must be strictly less than pace_max_s",
		path: ["pace_max_s"],
	});

export type SportRule = z.infer<typeof sportRuleSchema>;

export const sportsMapSchema = z
	.record(nonEmptyTrimmed, sportRuleSchema)
	.refine((m) => Object.keys(m).length > 0, {
		error: "sports must define at least one sport group",
	})
	.refine((m) => Object.values(m).some((g) => g.enabled), {
		error: "At least one sport group must have enabled = true",
	})
	.superRefine((m, ctx) => {
		const seenEnabledTypes = new Map<string, string>();
		for (const [groupKey, group] of Object.entries(m)) {
			if (!group.enabled) continue;
			for (let i = 0; i < group.sport_types.length; i++) {
				const st = group.sport_types[i];
				if (!st) continue;
				const prevGroup = seenEnabledTypes.get(st);
				if (prevGroup !== undefined) {
					ctx.addIssue({
						code: "custom",
						path: [groupKey, "sport_types", i],
						message: `sport_type '${st}' is already enabled in group '${prevGroup}'`,
					});
				} else {
					seenEnabledTypes.set(st, groupKey);
				}
			}
		}
	});

export const paceBasisSchema = z.enum(["moving_time", "elapsed_time"]);
export type PaceBasis = z.infer<typeof paceBasisSchema>;

export const dedupeSchema = z
	.object({
		enabled: z.boolean(),
		overlap_ratio: z
			.number()
			.gt(0, { error: "overlap_ratio must be > 0" })
			.lte(1, { error: "overlap_ratio must be <= 1" }),
		device_priority: z.array(nonEmptyTrimmed),
	})
	.strict();

export type DedupeRules = z.infer<typeof dedupeSchema>;

export const splitCheckSchema = z
	.object({
		enabled: z.boolean(),
		fastest_split_pace_s: z.number().positive(),
		max_speed_kmh: z.number().positive(),
		min_split_distance_m: z.number().positive(),
	})
	.strict();

export type SplitCheckRules = z.infer<typeof splitCheckSchema>;

export const multipliersSchema = z
	.object({
		weekday: z.record(weekdayKeySchema, z.number().positive()),
		dates: z.record(isoDateSchema, z.number().positive()),
	})
	.strict();

export type MultipliersRules = z.infer<typeof multipliersSchema>;

export const finishMinKmSchema = z
	.object({
		M: z.number().nonnegative().optional(),
		F: z.number().nonnegative().optional(),
		default: z.number().nonnegative(),
	})
	.strict();

export const finishSchema = z
	.object({
		min_days: z.number().int().nonnegative(),
		min_km: finishMinKmSchema,
		km_basis: z.enum(["total_km", "points_km"]),
	})
	.strict();

export type FinishRules = z.infer<typeof finishSchema>;

export const activityLogSchema = z
	.object({
		visibility: z.enum(["off", "summary", "full"]),
		map_hr_cadence: z.literal("owner_and_admin"),
	})
	.strict();

export type ActivityLogRules = z.infer<typeof activityLogSchema>;

export const leaderboardRulesSchema = z
	.object({
		visibility: leaderboardVisibilitySchema,
	})
	.strict();

export type LeaderboardRules = z.infer<typeof leaderboardRulesSchema>;

export const fetchStreamsModeSchema = z.enum(["always", "on_risk", "off"]);
export type FetchStreamsMode = z.infer<typeof fetchStreamsModeSchema>;

export const antiCheatHardSchema = z
	.object({
		reject_gear_prefix: z.array(nonEmptyTrimmed),
		reject_device_watts: z.boolean(),
		max_peak_speed_60s_ms: z.number().positive(),
		max_speed_ms: z.number().positive().default(12),
		copied_route_min_gap_s: z.number().nonnegative().default(300),
		reject_retyped_from: z.array(nonEmptyTrimmed),
	})
	.strict();

export const antiCheatSoftSchema = z
	.object({
		speed_share_threshold_ms: z.number().positive(),
		speed_share_pct: z.number().gt(0).lte(1),
		cadence_zero_pct: z.number().gt(0).lte(1),
		uniform_speed_cv: z.number().gt(0),
		uniform_speed_min_km: z.number().positive().default(3),
		gps_jump_speed_ms: z.number().positive(),
		gps_jump_count: z.number().int().positive(),
		min_moving_ratio: z.number().gt(0).lt(1),
		hr_floor_bpm: z.number().positive(),
		hr_floor_pace_s: z.number().positive(),
	})
	.strict();

export const hrPolicySchema = z
	.object({
		mode: z.enum(["off", "top_n", "threshold", "all"]),
		top_n: z.number().int().positive(),
		min_hr_coverage: z.number().gt(0).lte(1),
		threshold_km_per_day: z.number().positive(),
		baseline_min_activities: z.number().int().positive(),
		baseline_deviation_pct: z.number().gt(0).lt(1),
		min_hr_speed_corr: z.number().min(-1).max(1),
		min_warmup_rise_bpm: z.number().nonnegative(),
	})
	.strict();

export const homeAreaSchema = z
	.object({
		lat: z.number().min(-90).max(90),
		lng: z.number().min(-180).max(180),
		radius_km: z.number().positive(),
	})
	.strict();

export const antiCheatSchema = z
	.object({
		enabled: z.boolean(),
		fetch_streams: fetchStreamsModeSchema,
		hard: antiCheatHardSchema,
		soft: antiCheatSoftSchema,
		hr_policy: hrPolicySchema,
		risk_review_threshold: z.number().positive(),
		risk_priority_threshold: z.number().positive(),
		home_area: homeAreaSchema.nullable().optional(),
	})
	.strict()
	.refine((ac) => ac.risk_review_threshold <= ac.risk_priority_threshold, {
		error: "risk_review_threshold must be <= risk_priority_threshold",
		path: ["risk_priority_threshold"],
	});

export type AntiCheatRules = z.infer<typeof antiCheatSchema>;

/**
 * Cấu hình điểm nghi vấn cấp VĐV (docs/10 §2).
 * Chỉ khai báo kiểu cho Sprint 4 theo quyết định T2.1 (docs/18).
 */
export interface SuspicionRules {
	enabled: boolean;
	watch_at: number;
	suspect_at: number;
	decay_half_life_days: number;
	action_on_suspect: "flag_only" | "hold_new";
	notify_admin: boolean;
	keep_syncing_when_blocked: boolean;
	public_display: "badge" | "hidden";
}

export const suspicionSchema: z.ZodType<SuspicionRules> = z
	.object({
		enabled: z.boolean(),
		watch_at: z.number().nonnegative(),
		suspect_at: z.number().positive(),
		decay_half_life_days: z.number().positive(),
		action_on_suspect: z.enum(["flag_only", "hold_new"]),
		notify_admin: z.boolean(),
		keep_syncing_when_blocked: z.boolean(),
		public_display: z.enum(["badge", "hidden"]),
	})
	.strict()
	.refine((s) => s.watch_at < s.suspect_at, {
		error: "watch_at must be strictly less than suspect_at",
		path: ["suspect_at"],
	});

export const DEFAULT_ACTIVITY_LOG: ActivityLogRules = {
	visibility: "summary",
	map_hr_cadence: "owner_and_admin",
};

export const DEFAULT_LEADERBOARD_RULES: LeaderboardRules = {
	visibility: "members",
};

export const DEFAULT_ANTI_CHEAT: AntiCheatRules = {
	enabled: true,
	fetch_streams: "off",
	hard: {
		reject_gear_prefix: ["b"],
		reject_device_watts: true,
		max_peak_speed_60s_ms: 8,
		max_speed_ms: 12,
		copied_route_min_gap_s: 300,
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
		uniform_speed_min_km: 3,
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
};

export const DEFAULT_SUSPICION: SuspicionRules = {
	enabled: true,
	watch_at: 30,
	suspect_at: 60,
	decay_half_life_days: 7,
	action_on_suspect: "flag_only",
	notify_admin: true,
	keep_syncing_when_blocked: true,
	public_display: "badge",
};

export const rulesSchema = z
	.object({
		sports: sportsMapSchema,
		pace_basis: paceBasisSchema,
		reject_manual: z.boolean(),
		require_gps: z.boolean(),
		allow_trainer: z.boolean(),
		sync_deadline_hours: z.number().positive(),
		dedupe: dedupeSchema,
		split_check: splitCheckSchema,
		review_counts: z.boolean(),
		multipliers: multipliersSchema,
		daily_cap_km: z.number().positive().nullable(),
		finish: finishSchema,
		wearable_required_above_km: z.number().positive().nullable(),
		count_before_join: z.boolean(),
		activity_log: activityLogSchema.default(DEFAULT_ACTIVITY_LOG),
		leaderboard: leaderboardRulesSchema.default(DEFAULT_LEADERBOARD_RULES),
		anti_cheat: antiCheatSchema.default(DEFAULT_ANTI_CHEAT),
		suspicion: suspicionSchema.default(DEFAULT_SUSPICION),
	})
	.strict();

export type Rules = z.infer<typeof rulesSchema>;

/** Cấu hình luật mặc định theo docs/06 §2 + docs/09 §10 (`fetch_streams: "off"`). */
export const DEFAULT_RULES: Rules = {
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
		dates: {},
	},
	daily_cap_km: null,
	finish: {
		min_days: 12,
		min_km: { M: 60, F: 60, default: 60 },
		km_basis: "total_km",
	},
	wearable_required_above_km: null,
	count_before_join: true,
	activity_log: DEFAULT_ACTIVITY_LOG,
	leaderboard: DEFAULT_LEADERBOARD_RULES,
	anti_cheat: DEFAULT_ANTI_CHEAT,
	suspicion: DEFAULT_SUSPICION,
};

/**
 * Trích xuất danh sách `sport_type` duy nhất từ các nhóm môn đang bật (`enabled = true`).
 * Dùng chung cho `GET /api/events/:slug/me` (`strava_km`) và báo cáo đối soát quản trị (`T5.1`)
 * để hai phía luôn khớp tuyệt đối tập bộ môn hợp lệ.
 */
export function extractEnabledSportTypes(rules: Rules): string[] {
	const out: string[] = [];
	for (const group of Object.values(rules.sports)) {
		if (!group.enabled) continue;
		for (const sportType of group.sport_types) {
			if (!out.includes(sportType)) {
				out.push(sportType);
			}
		}
	}
	return out;
}

/**
 * Parse và validate `rules_json` (chuỗi JSON từ D1 hoặc object).
 * Ném `AppError("VALIDATION_ERROR", 400, ...)` kèm đường dẫn từng trường khi không hợp lệ.
 */
export function parseRules(input: unknown): Rules {
	let raw = input;
	if (typeof input === "string") {
		try {
			raw = JSON.parse(input.replace(/^\uFEFF/, ""));
		} catch {
			throw new AppError(
				"VALIDATION_ERROR",
				400,
				"rules_json: Invalid JSON syntax",
			);
		}
	}

	const parsed = rulesSchema.safeParse(raw);
	if (!parsed.success) {
		throw new AppError(
			"VALIDATION_ERROR",
			400,
			formatZodErrorMessage(parsed.error),
		);
	}
	return parsed.data;
}
