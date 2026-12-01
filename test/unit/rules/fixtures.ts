import { DEFAULT_RULES, type Rules } from "@shared/rules";
import type {
	PeerRouteHash,
	RuleActivityInput,
	RuleEventInput,
	RuleParticipantInput,
} from "../../../src/rules/evaluate";

/** 2026-12-01 00:00:00 +07:00 (Thứ Ba) */
export const EVENT_START_AT = 1796058000;
/** 2026-12-31 23:59:59 +07:00 (Thứ Năm) */
export const EVENT_END_AT = 1798736399;
/** 2026-12-02 06:00:00 +07:00 (Thứ Tư — hệ số mặc định ×1) */
export const WED_MORNING_START = 1796166000;
/** 2026-12-06 23:30:00 +07:00 (Chủ nhật 16:30 UTC — hệ số mặc định ×2) */
export const SUN_LATE_NIGHT_VN = 1796574600;
/** Thời điểm `now` mặc định truyền tường minh vào `evaluate()` (không dùng `Date.now()`). */
export const DEFAULT_NOW = 1797000000;

export function makeEvent(
	overrides: Partial<RuleEventInput> = {},
): RuleEventInput {
	return {
		id: 1,
		timezone: "Asia/Ho_Chi_Minh",
		start_at: EVENT_START_AT,
		end_at: EVENT_END_AT,
		grace_hours: 72,
		...overrides,
	};
}

export interface RulesOverrides {
	sports?: Rules["sports"];
	pace_basis?: Rules["pace_basis"];
	reject_manual?: boolean;
	require_gps?: boolean;
	allow_trainer?: boolean;
	sync_deadline_hours?: number;
	dedupe?: Partial<Rules["dedupe"]>;
	split_check?: Partial<Rules["split_check"]>;
	review_counts?: boolean;
	multipliers?: Partial<Rules["multipliers"]>;
	daily_cap_km?: number | null;
	finish?: Partial<Rules["finish"]>;
	wearable_required_above_km?: number | null;
	count_before_join?: boolean;
	activity_log?: Partial<Rules["activity_log"]>;
	anti_cheat?: {
		enabled?: boolean;
		fetch_streams?: Rules["anti_cheat"]["fetch_streams"];
		hard?: Partial<Rules["anti_cheat"]["hard"]>;
		soft?: Partial<Rules["anti_cheat"]["soft"]>;
		hr_policy?: Partial<Rules["anti_cheat"]["hr_policy"]>;
		risk_review_threshold?: number;
		risk_priority_threshold?: number;
		home_area?: Rules["anti_cheat"]["home_area"];
	};
}

export function makeRules(overrides: RulesOverrides = {}): Rules {
	const base = structuredClone(DEFAULT_RULES);
	return {
		...base,
		...overrides,
		sports: overrides.sports ?? base.sports,
		dedupe: { ...base.dedupe, ...overrides.dedupe },
		split_check: { ...base.split_check, ...overrides.split_check },
		multipliers: {
			weekday: overrides.multipliers?.weekday ?? base.multipliers.weekday,
			dates: overrides.multipliers?.dates ?? base.multipliers.dates,
		},
		finish: {
			...base.finish,
			...overrides.finish,
			min_km: overrides.finish?.min_km ?? base.finish.min_km,
		},
		activity_log: { ...base.activity_log, ...overrides.activity_log },
		anti_cheat: {
			...base.anti_cheat,
			...overrides.anti_cheat,
			hard: { ...base.anti_cheat.hard, ...overrides.anti_cheat?.hard },
			soft: { ...base.anti_cheat.soft, ...overrides.anti_cheat?.soft },
			hr_policy: {
				...base.anti_cheat.hr_policy,
				...overrides.anti_cheat?.hr_policy,
			},
			home_area:
				overrides.anti_cheat && "home_area" in overrides.anti_cheat
					? overrides.anti_cheat.home_area
					: base.anti_cheat.home_area,
		},
	};
}

export function makeParticipant(
	overrides: Partial<RuleParticipantInput> = {},
): RuleParticipantInput {
	return {
		user_id: 101,
		joined_at: EVENT_START_AT,
		sex: "M",
		...overrides,
	};
}

/**
 * Mặc định tạo hoạt động chạy bộ ngoài trời hợp lệ 5 km trong 30 phút (pace 6:00/km) bằng đồng hồ Garmin,
 * xuất phát tại TP.HCM (trong bán kính `home_area` mặc định 80 km để `risk_score = 0`).
 */
export function makeActivity(
	overrides: Partial<RuleActivityInput> = {},
): RuleActivityInput {
	const startAt = overrides.start_at ?? WED_MORNING_START;
	const movingTime = overrides.moving_time_s ?? 1800;
	const elapsedTime = overrides.elapsed_time_s ?? movingTime;
	const distanceM = overrides.distance_m ?? 5000;

	return {
		id: 1001,
		sport_type: "Run",
		distance_m: distanceM,
		moving_time_s: movingTime,
		elapsed_time_s: elapsedTime,
		start_at: startAt,
		manual: false,
		trainer: false,
		has_gps: true,
		device_name: "Garmin Forerunner 265",
		average_speed: distanceM > 0 && movingTime > 0 ? distanceM / movingTime : 0,
		max_speed: 4.2,
		splits: [
			{ d: 1000, t: 360 },
			{ d: 1000, t: 360 },
			{ d: 1000, t: 360 },
			{ d: 1000, t: 360 },
			{ d: 1000, t: 360 },
		],
		visibility: "everyone",
		gear_id: "g12345",
		external_id: "garmin_push_1001.fit",
		flagged: false,
		elev_gain_m: 15,
		avg_cadence: 86,
		avg_watts: null,
		device_watts: null,
		has_heartrate: true,
		avg_hr: 152,
		max_hr: 168,
		hr_coverage: 0.98,
		hr_speed_corr: 0.72,
		hr_warmup_rise: 24,
		hr_efficiency: 54.7,
		start_lat: 10.78,
		start_lng: 106.7,
		polyline_hash: "poly_default_1001",
		stream_hash: null,
		streams_checked_at: null,
		metrics: null,
		previous_sport_types: [],
		first_seen_at: startAt + elapsedTime + 120,
		deleted_at: null,
		...overrides,
	};
}

export function makePeerHash(
	overrides: Partial<PeerRouteHash> = {},
): PeerRouteHash {
	return {
		user_id: 202,
		activity_id: 9001,
		start_at: WED_MORNING_START - 3600,
		stream_hash: "stream_copied_abc",
		polyline_hash: "poly_copied_abc",
		...overrides,
	};
}
