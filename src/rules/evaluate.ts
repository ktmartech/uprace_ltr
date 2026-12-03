/**
 * Rule engine thuần chấm hoạt động theo sự kiện (docs/06 §4–5, docs/09 §5–7, docs/18 T2.3).
 * Nguyên tắc bất biến: KHÔNG I/O, KHÔNG `Date.now()`, KHÔNG `env`, KHÔNG ngưỡng hard-code ngoài `rules_json`.
 */

import type { Rules, SportRule } from "@shared/rules";
import { isFootSportType } from "../../shared/sports.ts";
import {
	makeDuplicateOfReason,
	REASON_DEFINITIONS,
	type ReasonCode,
	type StaticReasonCode,
} from "./reasons.ts";
import { inferFirstSuspectSeenAt } from "./suspicion.ts";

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
	readonly climb_descent_ratio?: number | null;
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
	/**
	 * Mốc `first_flagged_at` khi VĐV đang ở mức `suspect` và `rules.suspicion.action_on_suspect === "hold_new"` (T4.7).
	 * - Truyền số `epoch`: giữ các hoạt động mới (`first_seen_at > suspicionHoldAfter`) sang `review` (`HELD_SUSPECT`).
	 * - Truyền `null`: tường minh không áp `hold_new` trong lượt này.
	 * - Bỏ trống (`undefined`): tự suy ra mốc vượt `suspect` nếu các hoạt động trong lượt chấm đạt mức `suspect`.
	 */
	readonly suspicionHoldAfter?: number | null;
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

// Hệ số quy đổi đơn vị vật lý (không phải ngưỡng luật).
const METERS_PER_KM = 1000;
const SECONDS_PER_HOUR = 3600;
const KMH_PER_MS = 3.6;
const EARTH_RADIUS_KM = 6371;
const FILE_UPLOAD_EXT_RE = /\.(?:gpx|fit|tcx)(?:\.gz)?$/i;

// Cache Intl.DateTimeFormat theo timezone để 100 hoạt động chạy < 0.2 ms thay vì khởi tạo lại ICU mỗi vòng lặp.
const formatterCache = new Map<string, Intl.DateTimeFormat>();

function getDateFormatter(timezone: string): Intl.DateTimeFormat {
	let fmt = formatterCache.get(timezone);
	if (!fmt) {
		fmt = new Intl.DateTimeFormat("en-CA", {
			timeZone: timezone,
			year: "numeric",
			month: "2-digit",
			day: "2-digit",
		});
		formatterCache.set(timezone, fmt);
	}
	return fmt;
}

/** Chuyển Unix epoch giây (UTC) sang ngày địa phương `YYYY-MM-DD` theo `timezone`. */
export function localDate(epochSeconds: number, timezone: string): string {
	return getDateFormatter(timezone).format(new Date(epochSeconds * 1000));
}

function weekdayIndex(isoDate: string): number {
	return new Date(`${isoDate}T00:00:00Z`).getUTCDay();
}

/**
 * Phân bậc thiết bị cho dedupe & wearable check (docs/06 §4–5, T2.3):
 * `2` = đồng hồ đeo tay trong `device_priority` > `1` = app có tên thiết bị > `0` = không rõ.
 */
function getDeviceRank(
	activity: RuleActivityInput,
	devicePriority: readonly string[],
): 0 | 1 | 2 {
	const raw = activity.device_name?.trim();
	if (!raw) return 0;
	const lower = raw.toLowerCase();
	for (const keyword of devicePriority) {
		if (lower.includes(keyword.toLowerCase())) {
			return 2;
		}
	}
	return 1;
}

function haversineDistanceKm(
	lat1: number,
	lng1: number,
	lat2: number,
	lng2: number,
): number {
	const toRad = Math.PI / 180;
	const dLat = (lat2 - lat1) * toRad;
	const dLng = (lng2 - lng1) * toRad;
	const sinLat = Math.sin(dLat / 2);
	const sinLng = Math.sin(dLng / 2);
	const a =
		sinLat * sinLat +
		Math.cos(lat1 * toRad) * Math.cos(lat2 * toRad) * sinLng * sinLng;
	return 2 * EARTH_RADIUS_KM * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function findMatchingSportRule(
	sportType: string,
	rules: Rules,
): SportRule | null {
	for (const group of Object.values(rules.sports)) {
		if (group.enabled && group.sport_types.includes(sportType)) {
			return group;
		}
	}
	return null;
}

function computeMedian(values: readonly number[]): number | null {
	if (values.length === 0) return null;
	const sorted = [...values].sort((a, b) => a - b);
	const mid = Math.floor(sorted.length / 2);
	if (sorted.length % 2 === 1) {
		return sorted[mid] ?? null;
	}
	const left = sorted[mid - 1];
	const right = sorted[mid];
	return left !== undefined && right !== undefined ? (left + right) / 2 : null;
}

interface WorkingResult {
	readonly activity: RuleActivityInput;
	auto_status: ActivityStatus;
	final_status: ActivityStatus;
	readonly baseReasons: ReasonCode[];
	reasons: ReasonCode[];
	readonly risk_score: number;
	readonly local_date: string;
	readonly distance_km: number;
	counted_km: number;
	multiplier: number;
	points_km: number;
}

function pushUniqueCode(
	list: StaticReasonCode[],
	code: StaticReasonCode,
): void {
	if (!list.includes(code)) {
		list.push(code);
	}
}

function evaluateSingleActivity(params: {
	activity: RuleActivityInput;
	event: RuleEventInput;
	rules: Rules;
	participant: RuleParticipantInput;
	otherAthleteHashes: readonly PeerRouteHash[];
	baselineHrEfficiency: number | null;
}): {
	autoStatus: ActivityStatus;
	reasons: Exclude<StaticReasonCode, "DUPLICATE_OF">[];
	riskScore: number;
} {
	const {
		activity: a,
		event,
		rules,
		participant,
		otherAthleteHashes,
		baselineHrEfficiency,
	} = params;

	const codes: StaticReasonCode[] = [];
	let hasHardReject = false;
	let hasDirectReview = false;

	const addHard = (code: Exclude<StaticReasonCode, "DUPLICATE_OF">) => {
		pushUniqueCode(codes, code);
		hasHardReject = true;
	};
	const addDirectReview = (code: Exclude<StaticReasonCode, "DUPLICATE_OF">) => {
		pushUniqueCode(codes, code);
		hasDirectReview = true;
	};
	const addSoftOrInfo = (code: Exclude<StaticReasonCode, "DUPLICATE_OF">) => {
		pushUniqueCode(codes, code);
	};

	// ─── B1: Luật cơ bản (docs/06 §4–5) ───
	const sport = findMatchingSportRule(a.sport_type, rules);
	if (!sport) {
		addHard("SPORT_NOT_ALLOWED");
	}

	if (!rules.count_before_join && a.start_at < participant.joined_at) {
		addHard("BEFORE_JOIN");
	}

	const km = a.distance_m / METERS_PER_KM;
	const paceTime =
		rules.pace_basis === "elapsed_time" ? a.elapsed_time_s : a.moving_time_s;
	const pace = km > 0 ? paceTime / km : Number.POSITIVE_INFINITY;

	if (sport) {
		if (rules.reject_manual && a.manual) addHard("MANUAL");
		if (rules.require_gps && !a.has_gps) addHard("NO_GPS");
		if (!rules.allow_trainer && a.trainer) addHard("TREADMILL");
		if (km < sport.min_distance_km) addHard("TOO_SHORT");
		if (pace < sport.pace_min_s) addHard("PACE_TOO_FAST");
		if (pace > sport.pace_max_s) addHard("PACE_TOO_SLOW");

		const syncDeadlineSec = rules.sync_deadline_hours * SECONDS_PER_HOUR;
		const graceDeadlineAt = event.end_at + event.grace_hours * SECONDS_PER_HOUR;
		if (
			a.first_seen_at - a.start_at > syncDeadlineSec ||
			a.first_seen_at > graceDeadlineAt
		) {
			addHard("LATE_SYNC");
		}

		if (rules.split_check.enabled) {
			const splits = a.splits ?? [];
			const hasFastSplit = splits.some(
				(s) =>
					s.d >= rules.split_check.min_split_distance_m &&
					s.t / (s.d / METERS_PER_KM) < rules.split_check.fastest_split_pace_s,
			);
			if (hasFastSplit) {
				addDirectReview("SPLIT_TOO_FAST");
			}
			if (
				a.max_speed !== null &&
				a.max_speed * KMH_PER_MS > rules.split_check.max_speed_kmh
			) {
				addDirectReview("MAX_SPEED");
			}
		}
	}

	// ─── B1b: Luật chống gian lận cứng + điểm rủi ro mềm (docs/09 §5–6) ───
	const ac = rules.anti_cheat;
	if (ac.enabled) {
		const prevTypes = a.previous_sport_types ?? [];
		if (prevTypes.some((prev) => ac.hard.reject_retyped_from.includes(prev))) {
			addHard("RETYPED");
		}

		if (
			a.gear_id !== null &&
			ac.hard.reject_gear_prefix.some((prefix) => a.gear_id?.startsWith(prefix))
		) {
			addHard("GEAR_IS_BIKE");
		}

		// Đồng hồ chạy bộ (Garmin, Coros, Apple, Stryd…) cũng đo công suất → chỉ loại với môn không đi bằng chân.
		if (
			ac.hard.reject_device_watts &&
			a.device_watts === true &&
			!isFootSportType(a.sport_type)
		) {
			addHard("POWER_METER");
		}

		// Chỉ loại khi tốc độ được duy trì (đỉnh 60s từ streams); một điểm tức thời có thể do GPS nhảy.
		const peak60 = a.metrics?.peak_speed_60s ?? null;
		if (peak60 !== null && peak60 > ac.hard.max_peak_speed_60s_ms) {
			addHard("SPEED_IMPOSSIBLE");
		}
		if (a.max_speed !== null && a.max_speed > ac.hard.max_speed_ms) {
			addDirectReview("MAX_SPEED");
		}

		// COPIED_ROUTE so với người khác trong cùng sự kiện, bắt đầu cách nhau > copied_route_min_gap_s
		let copiedStreamExact = false;
		let copiedPolylineOnly = false;
		for (const peer of otherAthleteHashes) {
			if (peer.user_id === participant.user_id) continue;
			if (
				Math.abs(a.start_at - peer.start_at) <= ac.hard.copied_route_min_gap_s
			)
				continue;

			if (a.stream_hash !== null && peer.stream_hash === a.stream_hash) {
				copiedStreamExact = true;
				break;
			}
			if (a.polyline_hash !== null && peer.polyline_hash === a.polyline_hash) {
				copiedPolylineOnly = true;
			}
		}
		if (copiedStreamExact) {
			addHard("COPIED_ROUTE");
		} else if (copiedPolylineOnly) {
			addDirectReview("COPIED_ROUTE");
		}

		// Tín hiệu mềm (chỉ kích hoạt khi có dữ liệu tương ứng — thiếu stream/HR không bị phạt)
		if (
			a.elapsed_time_s > 0 &&
			a.moving_time_s / a.elapsed_time_s < ac.soft.min_moving_ratio
		) {
			addSoftOrInfo("AUTO_PAUSE_ABUSE");
		}

		if (a.flagged) {
			addSoftOrInfo("STRAVA_FLAGGED");
		}

		if (
			(!a.device_name || a.device_name.trim().length === 0) &&
			a.external_id !== null &&
			FILE_UPLOAD_EXT_RE.test(a.external_id)
		) {
			addSoftOrInfo("FILE_UPLOAD");
		}

		const hrExempt = participant.hr_exempt === true;
		if (!hrExempt && a.has_heartrate) {
			if (
				a.avg_hr !== null &&
				pace < ac.soft.hr_floor_pace_s &&
				a.avg_hr < ac.soft.hr_floor_bpm
			) {
				addSoftOrInfo("PACE_FASTER_THAN_HR");
			}

			if (
				a.hr_speed_corr !== null &&
				a.hr_warmup_rise !== null &&
				a.hr_speed_corr < ac.hr_policy.min_hr_speed_corr &&
				a.hr_warmup_rise < ac.hr_policy.min_warmup_rise_bpm
			) {
				addSoftOrInfo("HR_NOT_FOLLOWING_SPEED");
			}

			if (
				baselineHrEfficiency !== null &&
				baselineHrEfficiency > 0 &&
				a.hr_efficiency !== null &&
				a.hr_efficiency <
					baselineHrEfficiency * (1 - ac.hr_policy.baseline_deviation_pct)
			) {
				addSoftOrInfo("HR_BELOW_BASELINE");
			}
		}

		// Chính sách bắt buộc HR (chuyển review trực tiếp, không bao giờ tự loại)
		if (!hrExempt && ac.hr_policy.mode !== "off") {
			const lacksSufficientHr =
				!a.has_heartrate ||
				(a.hr_coverage !== null &&
					a.hr_coverage < ac.hr_policy.min_hr_coverage);
			const policyApplies =
				ac.hr_policy.mode === "all" ||
				(ac.hr_policy.mode === "threshold" &&
					km > ac.hr_policy.threshold_km_per_day) ||
				(ac.hr_policy.mode === "top_n" && participant.in_top_n === true);

			if (policyApplies && lacksSufficientHr) {
				addDirectReview("HR_REQUIRED");
			}
		}

		const isWatch = getDeviceRank(a, rules.dedupe.device_priority) === 2;
		if (
			isWatch &&
			a.metrics?.cadence_zero_pct != null &&
			a.metrics.cadence_zero_pct > ac.soft.cadence_zero_pct
		) {
			addSoftOrInfo("CADENCE_ZERO");
		}

		if (
			a.metrics?.pct_time_over_x != null &&
			a.metrics.pct_time_over_x > ac.soft.speed_share_pct
		) {
			addSoftOrInfo("HIGH_SPEED_SHARE");
		}

		if (
			km > ac.soft.uniform_speed_min_km &&
			a.metrics?.speed_cv != null &&
			a.metrics.speed_cv < ac.soft.uniform_speed_cv
		) {
			addSoftOrInfo("SPEED_TOO_UNIFORM");
		}

		if (
			a.metrics?.gps_jump_count != null &&
			a.metrics.gps_jump_count >= ac.soft.gps_jump_count
		) {
			addSoftOrInfo("GPS_JUMPS");
		}

		if (
			ac.home_area != null &&
			a.start_lat !== null &&
			a.start_lng !== null &&
			haversineDistanceKm(
				a.start_lat,
				a.start_lng,
				ac.home_area.lat,
				ac.home_area.lng,
			) > ac.home_area.radius_km
		) {
			addSoftOrInfo("UNUSUAL_START");
		}

		if (
			!a.trainer &&
			a.avg_watts !== null &&
			a.device_watts === false &&
			pace < ac.soft.hr_floor_pace_s &&
			(a.elev_gain_m ?? 0) <= km * 5
		) {
			addSoftOrInfo("SPORT_MISMATCH_HINT");
		}
	}

	let riskScore = 0;
	for (const c of codes) {
		riskScore += REASON_DEFINITIONS[c].points;
	}

	let autoStatus: ActivityStatus;
	if (hasHardReject) {
		autoStatus = "rejected";
	} else if (
		hasDirectReview ||
		(ac.enabled && riskScore >= ac.risk_review_threshold)
	) {
		autoStatus = "review";
	} else {
		autoStatus = "valid";
	}

	// Mã thông tin PENDING_CHECKS khi cấu hình cần streams nhưng hoạt động chưa kiểm streams
	if (
		ac.enabled &&
		autoStatus !== "rejected" &&
		a.streams_checked_at === null
	) {
		const needsStreams =
			ac.fetch_streams === "always" ||
			(ac.fetch_streams === "on_risk" &&
				(riskScore > 0 || km > ac.hr_policy.threshold_km_per_day));
		if (needsStreams) {
			addSoftOrInfo("PENDING_CHECKS");
		}
	}

	return {
		autoStatus,
		reasons: codes as Exclude<StaticReasonCode, "DUPLICATE_OF">[],
		riskScore,
	};
}

function isBetterActivity(
	x: RuleActivityInput,
	y: RuleActivityInput,
	devicePriority: readonly string[],
): boolean {
	const rx = getDeviceRank(x, devicePriority);
	const ry = getDeviceRank(y, devicePriority);
	if (rx !== ry) return rx > ry;
	if (x.distance_m !== y.distance_m) return x.distance_m > y.distance_m;
	return x.id < y.id;
}

export function evaluate(input: EvaluateInput): EvaluateOutput {
	const {
		event,
		rules,
		activities,
		overrides = new Map<number, OverrideStatus>(),
		participant,
		otherAthleteHashes = [],
		suspicionHoldAfter,
		now,
	} = input;

	if (!participant) {
		return { results: [], stats: null };
	}

	const candidates = activities
		.filter(
			(a) =>
				a.deleted_at === null &&
				a.start_at >= event.start_at &&
				a.start_at <= event.end_at,
		)
		.sort((a, b) => a.start_at - b.start_at || a.id - b.id);

	// Baseline hr_efficiency cá nhân (trung vị từ các hoạt động trước đó khi đủ số lượng tối thiểu)
	const priorHrEfficiencies: number[] = [];
	const minBaselineCount = rules.anti_cheat.hr_policy.baseline_min_activities;

	const working = new Map<number, WorkingResult>();
	for (const a of candidates) {
		const baselineHrEfficiency =
			priorHrEfficiencies.length >= minBaselineCount
				? computeMedian(priorHrEfficiencies)
				: null;

		const { autoStatus, reasons, riskScore } = evaluateSingleActivity({
			activity: a,
			event,
			rules,
			participant,
			otherAthleteHashes,
			baselineHrEfficiency,
		});

		if (
			autoStatus === "valid" &&
			a.has_heartrate &&
			a.hr_efficiency !== null &&
			a.hr_efficiency > 0
		) {
			priorHrEfficiencies.push(a.hr_efficiency);
		}

		working.set(a.id, {
			activity: a,
			auto_status: autoStatus,
			final_status: autoStatus,
			baseReasons: [...reasons],
			reasons: [...reasons],
			risk_score: riskScore,
			local_date: localDate(a.start_at, event.timezone),
			distance_km: a.distance_m / METERS_PER_KM,
			counted_km: 0,
			multiplier: 1,
			points_km: 0,
		});
	}

	// ─── B2: Dedupe trên các hoạt động valid / review (docs/06 §4–5, docs/09 §7) ───
	const isLive = (status: ActivityStatus) =>
		status === "valid" || status === "review";

	for (let i = 0; i < candidates.length; i++) {
		const a = candidates[i];
		if (!a) continue;
		const ra = working.get(a.id);
		if (!ra || !isLive(ra.auto_status)) continue;

		for (let j = i + 1; j < candidates.length; j++) {
			const b = candidates[j];
			if (!b) continue;
			const rb = working.get(b.id);
			if (!rb || !isLive(rb.auto_status)) continue;
			if (!isLive(ra.auto_status)) break;

			const sameSelfStream =
				a.stream_hash !== null && a.stream_hash === b.stream_hash;

			let overlapsInTime = false;
			if (rules.dedupe.enabled) {
				const aEnd = a.start_at + a.elapsed_time_s;
				const bEnd = b.start_at + b.elapsed_time_s;
				const overlap = Math.min(aEnd, bEnd) - Math.max(a.start_at, b.start_at);
				const shorter = Math.min(a.elapsed_time_s, b.elapsed_time_s);
				overlapsInTime =
					overlap > 0 &&
					shorter > 0 &&
					overlap / shorter >= rules.dedupe.overlap_ratio;
			}

			if (overlapsInTime || sameSelfStream) {
				const [winner, loser] = isBetterActivity(
					a,
					b,
					rules.dedupe.device_priority,
				)
					? [a, b]
					: [b, a];
				const rLoser = working.get(loser.id);
				if (rLoser) {
					rLoser.auto_status = "duplicate";
					rLoser.final_status = "duplicate";
					rLoser.baseReasons.push(makeDuplicateOfReason(winner.id));
				}
			}
		}
	}

	const holdNewEnabled =
		rules.suspicion.enabled && rules.suspicion.action_on_suspect === "hold_new";

	const applyHoldNew = (holdAfter: number): boolean => {
		let heldAny = false;
		for (const a of candidates) {
			if (a.first_seen_at <= holdAfter) continue;
			const r = working.get(a.id);
			if (r?.auto_status !== "valid") continue;
			r.auto_status = "review";
			if (!r.baseReasons.includes("HELD_SUSPECT")) {
				r.baseReasons.push("HELD_SUSPECT");
			}
			heldAny = true;
		}
		return heldAny;
	};

	if (holdNewEnabled && typeof suspicionHoldAfter === "number") {
		applyHoldNew(suspicionHoldAfter);
	}

	// ─── B3–B5: Override, daily_cap (trước hệ số), multiplier & tổng hợp stats ───
	const settle = (): EvaluatedUserStats => {
		const usedByDate = new Map<string, number>();
		let totalKm = 0;
		let pointsKm = 0;
		const validDateSet = new Set<string>();
		let validActivities = 0;
		let reachedAt: number | null = null;

		for (const a of candidates) {
			const r = working.get(a.id);
			if (!r) continue;

			const nextReasons: ReasonCode[] = [...r.baseReasons];
			const override = overrides.get(r.activity.id);
			r.final_status = override ?? r.auto_status;
			if (override !== undefined && !nextReasons.includes("OVERRIDE")) {
				nextReasons.push("OVERRIDE");
			}

			const shouldCount =
				r.final_status === "valid" ||
				(r.final_status === "review" && rules.review_counts);

			if (!shouldCount) {
				r.counted_km = 0;
				r.multiplier = 1;
				r.points_km = 0;
				r.reasons = nextReasons;
				continue;
			}

			const usedToday = usedByDate.get(r.local_date) ?? 0;
			const counted =
				rules.daily_cap_km === null
					? r.distance_km
					: Math.max(
							0,
							Math.min(r.distance_km, rules.daily_cap_km - usedToday),
						);

			if (counted < r.distance_km && !nextReasons.includes("DAILY_CAP")) {
				nextReasons.push("DAILY_CAP");
			}
			usedByDate.set(r.local_date, usedToday + counted);

			const dateMult = rules.multipliers.dates[r.local_date];
			const dowMult =
				rules.multipliers.weekday[String(weekdayIndex(r.local_date))];
			const mult = dateMult ?? dowMult ?? 1;

			if (mult !== 1 && !nextReasons.includes("MULTIPLIER")) {
				nextReasons.push("MULTIPLIER");
			}

			r.counted_km = counted;
			r.multiplier = mult;
			r.points_km = counted * mult;
			r.reasons = nextReasons;

			if (counted > 0) {
				totalKm += counted;
				pointsKm += r.points_km;
				validDateSet.add(r.local_date);
				validActivities += 1;
				reachedAt = a.start_at;
			}
		}

		const validDays = validDateSet.size;
		const sexMinKm = participant.sex
			? rules.finish.min_km[participant.sex]
			: undefined;
		const minKm = sexMinKm ?? rules.finish.min_km.default;
		const basisKm = rules.finish.km_basis === "points_km" ? pointsKm : totalKm;

		return {
			total_km: totalKm,
			points_km: pointsKm,
			valid_days: validDays,
			valid_activities: validActivities,
			finished: validDays >= rules.finish.min_days && basisKm >= minKm,
			reached_at: reachedAt,
		};
	};

	let stats = settle();

	// ─── B6: wearable_required_above_km (docs/06 §4–5, tối đa 1 lần chấm lại B3–B5) ───
	if (
		rules.wearable_required_above_km !== null &&
		stats.total_km > rules.wearable_required_above_km
	) {
		let changed = false;
		for (const a of candidates) {
			const r = working.get(a.id);
			if (!r) continue;
			const isWearable = getDeviceRank(a, rules.dedupe.device_priority) === 2;
			if (r.auto_status === "valid" && !isWearable) {
				r.auto_status = "review";
				if (!r.baseReasons.includes("NO_WEARABLE")) {
					r.baseReasons.push("NO_WEARABLE");
				}
				changed = true;
			}
		}
		if (changed) {
			stats = settle();
		}
	}

	// ─── B7: Tự suy ra mốc hold_new khi không truyền tường minh suspicionHoldAfter (T4.7, docs/10 §2) ───
	if (holdNewEnabled && suspicionHoldAfter === undefined) {
		const snapshotResults: EvaluatedActivityResult[] = [];
		for (const a of candidates) {
			const r = working.get(a.id);
			if (!r) continue;
			snapshotResults.push({
				activity_id: r.activity.id,
				auto_status: r.auto_status,
				final_status: r.final_status,
				reasons: r.reasons,
				risk_score: r.risk_score,
				local_date: r.local_date,
				distance_km: r.distance_km,
				counted_km: r.counted_km,
				multiplier: r.multiplier,
				points_km: r.points_km,
			});
		}
		const inferredHoldAfter = inferFirstSuspectSeenAt({
			results: snapshotResults,
			activities: candidates,
			overrides,
			rules,
			now,
		});
		if (inferredHoldAfter !== null && applyHoldNew(inferredHoldAfter)) {
			stats = settle();
		}
	}

	const results: EvaluatedActivityResult[] = [];
	for (const a of candidates) {
		const r = working.get(a.id);
		if (!r) continue;
		results.push({
			activity_id: r.activity.id,
			auto_status: r.auto_status,
			final_status: r.final_status,
			reasons: r.reasons,
			risk_score: r.risk_score,
			local_date: r.local_date,
			distance_km: r.distance_km,
			counted_km: r.counted_km,
			multiplier: r.multiplier,
			points_km: r.points_km,
		});
	}

	return { results, stats };
}
