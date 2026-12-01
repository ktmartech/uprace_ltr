/**
 * Rule engine thuần chấm hoạt động theo sự kiện (docs/06 §4–5, docs/09 §5–6, docs/18 T2.2–T2.3).
 * T2.2 chỉ khai báo kiểu hợp đồng và stub chưa cài đặt để bộ test TDD đỏ trước khi viết T2.3.
 * Nguyên tắc bất biến: KHÔNG I/O, KHÔNG `Date.now()`, KHÔNG `env`.
 */

import type { Rules } from "@shared/rules";
import type { ReasonCode } from "./reasons.ts";

export type ActivityStatus = "valid" | "review" | "rejected" | "duplicate";
export type OverrideStatus = "valid" | "rejected";

export interface ActivitySplit {
	/** Quãng đường của split (mét). */
	readonly d: number;
	/** Thời gian của split (giây). */
	readonly t: number;
}

export interface StreamDerivedMetrics {
	readonly peak_speed_60s?: number | null;
	readonly pct_time_over_x?: number | null;
	readonly speed_cv?: number | null;
	readonly cadence_zero_pct?: number | null;
	readonly gps_jump_count?: number | null;
	readonly stationary_pct?: number | null;
}

export interface RuleActivityInput {
	readonly id: number;
	readonly sport_type: string;
	readonly distance_m: number;
	readonly moving_time_s: number;
	readonly elapsed_time_s: number;
	readonly start_at: number;
	readonly manual: boolean;
	readonly trainer: boolean;
	readonly has_gps: boolean;
	readonly device_name: string | null;
	readonly average_speed: number | null;
	readonly max_speed: number | null;
	readonly splits: readonly ActivitySplit[] | null;
	readonly visibility: string | null;
	readonly gear_id: string | null;
	readonly external_id: string | null;
	readonly flagged: boolean;
	readonly elev_gain_m: number | null;
	readonly avg_cadence: number | null;
	readonly avg_watts: number | null;
	readonly device_watts: boolean | null;
	readonly has_heartrate: boolean;
	readonly avg_hr: number | null;
	readonly max_hr: number | null;
	readonly hr_coverage: number | null;
	readonly hr_speed_corr: number | null;
	readonly hr_warmup_rise: number | null;
	readonly hr_efficiency: number | null;
	readonly start_lat: number | null;
	readonly start_lng: number | null;
	readonly polyline_hash: string | null;
	readonly stream_hash: string | null;
	readonly streams_checked_at: number | null;
	readonly metrics: StreamDerivedMetrics | null;
	/** Lịch sử `old_value` của trường `sport_type` từ bảng `activity_changes` (phát hiện `RETYPED`). */
	readonly previous_sport_types?: readonly string[];
	readonly first_seen_at: number;
	readonly deleted_at: number | null;
}

export interface RuleEventInput {
	readonly id: number;
	readonly timezone: string;
	readonly start_at: number;
	readonly end_at: number;
	readonly grace_hours: number;
}

export interface RuleParticipantInput {
	readonly user_id: number;
	readonly joined_at: number;
	readonly sex: "M" | "F" | null;
	readonly hr_exempt?: boolean;
	readonly in_top_n?: boolean;
}

export interface PeerRouteHash {
	readonly user_id: number;
	readonly activity_id: number;
	readonly start_at: number;
	readonly stream_hash: string | null;
	readonly polyline_hash: string | null;
}

export interface EvaluateInput {
	readonly event: RuleEventInput;
	readonly rules: Rules;
	readonly activities: readonly RuleActivityInput[];
	readonly overrides?: ReadonlyMap<number, OverrideStatus>;
	readonly participant: RuleParticipantInput | null;
	readonly otherAthleteHashes?: readonly PeerRouteHash[];
	readonly now: number;
}

export interface EvaluatedActivityResult {
	readonly activity_id: number;
	readonly auto_status: ActivityStatus;
	readonly final_status: ActivityStatus;
	readonly reasons: ReasonCode[];
	readonly risk_score: number;
	readonly local_date: string;
	readonly distance_km: number;
	readonly counted_km: number;
	readonly multiplier: number;
	readonly points_km: number;
}

export interface EvaluatedUserStats {
	readonly total_km: number;
	readonly points_km: number;
	readonly valid_days: number;
	readonly valid_activities: number;
	readonly finished: boolean;
	readonly reached_at: number | null;
}

export interface EvaluateOutput {
	readonly results: EvaluatedActivityResult[];
	readonly stats: EvaluatedUserStats | null;
}

export function localDate(_epochSeconds: number, _timezone: string): string {
	throw new Error("Not implemented yet (T2.3)");
}

export function evaluate(_input: EvaluateInput): EvaluateOutput {
	throw new Error("Not implemented yet (T2.3)");
}
