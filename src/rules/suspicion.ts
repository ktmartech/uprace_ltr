/**
 * Điểm nghi vấn cấp VĐV — hàm thuần 100% (T4.7 — docs/10 §2, docs/20 §8.9, rule 05, rule 08, BR-17).
 * Nguyên tắc bất biến:
 * - KHÔNG I/O, KHÔNG `Date.now()`, KHÔNG `env`, KHÔNG ngưỡng hard-code ngoài `rules.suspicion`.
 * - Máy chỉ gợi ý (`ok` | `watch` | `suspect`), KHÔNG BAO GIỜ tự chặn VĐV (BR-17).
 */

import type { SuspicionLevel, SuspicionReasonEntry } from "@shared/admin";
import type { Rules } from "@shared/rules";
import type {
	EvaluatedActivityResult,
	OverrideStatus,
	RuleActivityInput,
} from "./evaluate.ts";
import { REASON_DEFINITIONS, type StaticReasonCode } from "./reasons.ts";

const SECONDS_PER_DAY = 86_400;
const REPEATED_REVIEW_WINDOW_DAYS = 7;
const REPEATED_REVIEW_MIN_COUNT = 3;

/**
 * Trọng số pattern nghi vấn cấp VĐV trong phạm vi Sprint 4 (docs/10 §2, docs/20 §8.9).
 * Lưu ý phạm vi đã chốt:
 * - `SHARED_DEVICE` (+40), `HR_BASELINE_BREAK` (+15), `ONBOARD_SPIKE` (+15) để sau pilot
 *   vì cần dữ liệu thiết bị chéo / baseline toàn CLB chưa thu thập (prod đang `fetch_streams: "off"`);
 *   trong lúc chưa có dữ liệu, các pattern này KHÔNG cộng điểm.
 */
export const SUSPICION_PATTERN_POINTS = {
	COPIED_ROUTE: 50,
	RETYPED: 40,
	SPEED_IMPOSSIBLE: 30,
	REPEATED_REVIEW: 20,
	DUPLICATE_SELF: 20,
} as const;

export type ActiveSuspicionPattern = keyof typeof SUSPICION_PATTERN_POINTS;

export interface ComputeSuspicionInput {
	readonly results: readonly EvaluatedActivityResult[];
	readonly activities: readonly RuleActivityInput[];
	readonly overrides?: ReadonlyMap<number, OverrideStatus>;
	readonly clearedPatterns?: Readonly<Record<string, number>>;
	readonly rules: Pick<Rules, "suspicion">;
	readonly now: number;
}

export interface ComputeSuspicionOutput {
	readonly score: number;
	readonly level: SuspicionLevel;
	readonly reasons: SuspicionReasonEntry[];
}

function round2(value: number): number {
	return Math.round((value + Number.EPSILON) * 100) / 100;
}

function isPatternCleared(
	clearedPatterns: Readonly<Record<string, number>> | undefined,
	code: string,
	now: number,
): boolean {
	if (!clearedPatterns || !Object.hasOwn(clearedPatterns, code)) {
		return false;
	}
	const until = clearedPatterns[code];
	return typeof until === "number" && until > now;
}

function isApprovedValidByAdmin(
	result: EvaluatedActivityResult,
	overrides: ReadonlyMap<number, OverrideStatus> | undefined,
): boolean {
	if (overrides?.get(result.activity_id) === "valid") {
		return true;
	}
	return result.final_status === "valid" && result.reasons.includes("OVERRIDE");
}

function resolveActivityEffectiveRisk(
	result: EvaluatedActivityResult,
	clearedPatterns: Readonly<Record<string, number>> | undefined,
	now: number,
): { effectiveRisk: number; code: string } {
	if (result.risk_score <= 0) {
		return { effectiveRisk: 0, code: "ACTIVITY_RISK" };
	}

	const softCodes: { code: StaticReasonCode; points: number }[] = [];
	for (const raw of result.reasons) {
		if (!Object.hasOwn(REASON_DEFINITIONS, raw)) continue;
		const def = REASON_DEFINITIONS[raw as StaticReasonCode];
		if (def.points > 0) {
			softCodes.push({
				code: def.code as StaticReasonCode,
				points: def.points,
			});
		}
	}

	if (softCodes.length > 0) {
		let totalSoft = 0;
		let unclearedSoft = 0;
		let topUncleared: { code: string; points: number } | null = null;

		for (const item of softCodes) {
			totalSoft += item.points;
			if (!isPatternCleared(clearedPatterns, item.code, now)) {
				unclearedSoft += item.points;
				if (!topUncleared || item.points > topUncleared.points) {
					topUncleared = item;
				}
			}
		}

		const residual = Math.max(0, result.risk_score - totalSoft);
		const unclearedResidual = isPatternCleared(
			clearedPatterns,
			"ACTIVITY_RISK",
			now,
		)
			? 0
			: residual;
		const effectiveRisk = unclearedSoft + unclearedResidual;

		return {
			effectiveRisk,
			code: topUncleared?.code ?? "ACTIVITY_RISK",
		};
	}

	const nonInfoReasons = result.reasons.filter((raw) => {
		if (!Object.hasOwn(REASON_DEFINITIONS, raw)) return true;
		return REASON_DEFINITIONS[raw as StaticReasonCode].kind !== "info";
	});

	const firstUncleared = nonInfoReasons.find(
		(code) => !isPatternCleared(clearedPatterns, code, now),
	);
	if (nonInfoReasons.length > 0 && firstUncleared === undefined) {
		return { effectiveRisk: 0, code: "ACTIVITY_RISK" };
	}
	if (isPatternCleared(clearedPatterns, "ACTIVITY_RISK", now)) {
		return { effectiveRisk: 0, code: "ACTIVITY_RISK" };
	}

	return {
		effectiveRisk: result.risk_score,
		code: firstUncleared ?? "ACTIVITY_RISK",
	};
}

/**
 * Tính điểm nghi vấn cấp VĐV từ kết quả chấm từng hoạt động + lịch sử hoạt động trong sự kiện.
 */
export function computeSuspicion(
	input: ComputeSuspicionInput,
): ComputeSuspicionOutput {
	const { results, activities, overrides, clearedPatterns, rules, now } = input;
	const suspicionRules = rules.suspicion;

	if (!suspicionRules.enabled) {
		return { score: 0, level: "ok", reasons: [] };
	}

	const liveActivities = activities.filter((a) => a.deleted_at === null);
	const activityById = new Map<number, RuleActivityInput>();
	for (const a of liveActivities) {
		activityById.set(a.id, a);
	}

	const halfLifeDays = suspicionRules.decay_half_life_days;
	let rawSum = 0;
	const reasons: SuspicionReasonEntry[] = [];

	// 1. Σ decay(age_days) × risk_i (hoạt động đã được admin duyệt 'valid' có risk_i = 0)
	for (const r of results) {
		if (isApprovedValidByAdmin(r, overrides)) {
			continue;
		}
		if (r.risk_score <= 0) {
			continue;
		}

		const { effectiveRisk, code } = resolveActivityEffectiveRisk(
			r,
			clearedPatterns,
			now,
		);
		if (effectiveRisk <= 0) {
			continue;
		}

		const act = activityById.get(r.activity_id);
		const ageDays = act
			? Math.max(0, (now - act.start_at) / SECONDS_PER_DAY)
			: 0;
		const decay = 0.5 ** (ageDays / halfLifeDays);
		const decayedPoints = round2(decay * effectiveRisk);

		if (decayedPoints > 0) {
			rawSum += decayedPoints;
			reasons.push({
				code,
				points: decayedPoints,
				activity_id: r.activity_id,
			});
		}
	}

	// 2. Pattern bonus (cộng tối đa 1 lần / sự kiện cho 5 pattern có dữ liệu ở Sprint 4)
	const singleActivityPatterns: readonly (
		| "COPIED_ROUTE"
		| "RETYPED"
		| "SPEED_IMPOSSIBLE"
	)[] = ["COPIED_ROUTE", "RETYPED", "SPEED_IMPOSSIBLE"];

	for (const patternCode of singleActivityPatterns) {
		if (isPatternCleared(clearedPatterns, patternCode, now)) {
			continue;
		}
		const matched = results.find(
			(r) =>
				!isApprovedValidByAdmin(r, overrides) &&
				r.reasons.includes(patternCode),
		);
		if (matched) {
			const pts = SUSPICION_PATTERN_POINTS[patternCode];
			rawSum += pts;
			reasons.push({
				code: patternCode,
				points: pts,
				activity_id: matched.activity_id,
			});
		}
	}

	// REPEATED_REVIEW: ≥ 3 hoạt động final_status === 'review' trong cửa sổ 7 ngày [now - 7*86400, now]
	if (!isPatternCleared(clearedPatterns, "REPEATED_REVIEW", now)) {
		const windowStart = now - REPEATED_REVIEW_WINDOW_DAYS * SECONDS_PER_DAY;
		let reviewCount7d = 0;

		for (const r of results) {
			if (r.final_status !== "review") continue;
			// Không đếm hoạt động sạch chỉ bị giữ tạm do chính cơ chế hold_new (tránh vòng lặp tự cộng điểm)
			if (
				r.risk_score === 0 &&
				r.reasons.length === 1 &&
				r.reasons[0] === "HELD_SUSPECT"
			) {
				continue;
			}
			const act = activityById.get(r.activity_id);
			const inWindow = act
				? act.start_at >= windowStart && act.start_at <= now
				: true;
			if (inWindow) {
				reviewCount7d += 1;
			}
		}

		if (reviewCount7d >= REPEATED_REVIEW_MIN_COUNT) {
			const pts = SUSPICION_PATTERN_POINTS.REPEATED_REVIEW;
			rawSum += pts;
			reasons.push({
				code: "REPEATED_REVIEW",
				points: pts,
			});
		}
	}

	// DUPLICATE_SELF: ≥ 2 hoạt động chưa xoá của chính VĐV có cùng stream_hash !== null
	if (!isPatternCleared(clearedPatterns, "DUPLICATE_SELF", now)) {
		const seenStreamHashes = new Set<string>();
		let hasDuplicateSelf = false;
		for (const a of liveActivities) {
			if (a.stream_hash === null || a.stream_hash.length === 0) continue;
			if (seenStreamHashes.has(a.stream_hash)) {
				hasDuplicateSelf = true;
				break;
			}
			seenStreamHashes.add(a.stream_hash);
		}
		if (hasDuplicateSelf) {
			const pts = SUSPICION_PATTERN_POINTS.DUPLICATE_SELF;
			rawSum += pts;
			reasons.push({
				code: "DUPLICATE_SELF",
				points: pts,
			});
		}
	}

	reasons.sort(
		(a, b) =>
			b.points - a.points ||
			a.code.localeCompare(b.code) ||
			(a.activity_id ?? 0) - (b.activity_id ?? 0),
	);

	const score = Math.min(100, round2(rawSum));
	const level: SuspicionLevel =
		score >= suspicionRules.suspect_at
			? "suspect"
			: score >= suspicionRules.watch_at
				? "watch"
				: "ok";

	return { score, level, reasons };
}

/**
 * Tìm mốc `first_seen_at` sớm nhất mà tại đó tập hoạt động của VĐV đạt mức `suspect`
 * (dùng khi VĐV vừa vượt ngưỡng `suspect` ngay trong lượt chấm có nhiều hoạt động).
 */
export function inferFirstSuspectSeenAt(
	input: ComputeSuspicionInput,
): number | null {
	const full = computeSuspicion(input);
	if (full.level !== "suspect") {
		return null;
	}

	const liveActivities = input.activities.filter((a) => a.deleted_at === null);
	const sortedCutoffs = [
		...new Set(liveActivities.map((a) => a.first_seen_at)),
	].sort((a, b) => a - b);

	for (const cutoff of sortedCutoffs) {
		const subActivities = liveActivities.filter(
			(a) => a.first_seen_at <= cutoff,
		);
		const subIds = new Set(subActivities.map((a) => a.id));
		const subResults = input.results.filter((r) => subIds.has(r.activity_id));
		const subOut = computeSuspicion({
			...input,
			results: subResults,
			activities: subActivities,
		});
		if (subOut.level === "suspect") {
			return cutoff;
		}
	}

	return null;
}
