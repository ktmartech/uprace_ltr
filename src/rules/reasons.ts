/**
 * Bảng mã lý do chấm điểm & chống gian lận (T2.1 — docs/06 §3, docs/09 §5–7, docs/18 §8).
 * Thuần dữ liệu + hàm thuần: KHÔNG I/O, KHÔNG `Date.now()`, KHÔNG `env`.
 *
 * Nhãn tiếng Việt và phân loại `{ code, kind, labelVi }` đọc từ nguồn chuẩn duy nhất `@shared/reasons`
 * để đồng bộ 100% với trang `/help`, trong khi trọng số `points` / `directReview` chỉ giữ ở Worker (rule 07).
 */

import {
	OWNER_REASON_DEFINITIONS,
	type OwnerReasonGuideItem,
	REASON_KINDS,
	type ReasonKind,
	type StaticReasonCode,
} from "@shared/reasons";

export {
	type OwnerReasonGuideItem,
	REASON_KINDS,
	type ReasonKind,
	type StaticReasonCode,
};

export interface ReasonDefinition {
	readonly code: string;
	readonly kind: ReasonKind;
	/** Điểm rủi ro cộng vào `risk_score` (tín hiệu mềm, docs/09 §6). Luật cứng/duplicate/info không tính điểm = 0. */
	readonly points: number;
	/** Chuyển thẳng sang `review` mà không cần chờ tổng `risk_score >= risk_review_threshold`. */
	readonly directReview: boolean;
	/** Nhãn tiếng Việt hiển thị cho chủ hoạt động và admin. */
	readonly labelVi: string;
}

interface ServerScoringRuleMeta {
	readonly points: number;
	readonly directReview: boolean;
}

const SERVER_REASON_SCORING: Record<StaticReasonCode, ServerScoringRuleMeta> = {
	// ─── Luật cứng cơ bản (docs/06 §3, BR-02..07) ───
	SPORT_NOT_ALLOWED: { points: 0, directReview: false },
	MANUAL: { points: 0, directReview: false },
	NO_GPS: { points: 0, directReview: false },
	TREADMILL: { points: 0, directReview: false },
	TOO_SHORT: { points: 0, directReview: false },
	PACE_TOO_FAST: { points: 0, directReview: false },
	PACE_TOO_SLOW: { points: 0, directReview: false },
	LATE_SYNC: { points: 0, directReview: false },
	BEFORE_JOIN: { points: 0, directReview: false },

	// ─── Luật cứng chống gian lận (docs/09 §5) ───
	RETYPED: { points: 0, directReview: false },
	SPEED_IMPOSSIBLE: { points: 0, directReview: false },
	GEAR_IS_BIKE: { points: 0, directReview: false },
	/**
	 * Khớp tuyệt đối `stream_hash` khác người (cách > 5 phút) → `rejected`;
	 * chỉ trùng `polyline_hash` (khi tắt streams hoặc `stream_hash` khác) → `evaluate()` hạ xuống `review` (docs/18 §8.8).
	 */
	COPIED_ROUTE: { points: 0, directReview: false },
	POWER_METER: { points: 0, directReview: false },

	// ─── Chuyển `review` trực tiếp (docs/06 §3, docs/09 §6–7) ───
	SPLIT_TOO_FAST: { points: 15, directReview: true },
	MAX_SPEED: { points: 0, directReview: true },
	NO_WEARABLE: { points: 0, directReview: true },
	HR_REQUIRED: { points: 0, directReview: true },
	SHARED_DEVICE: { points: 0, directReview: true },

	// ─── Tín hiệu mềm cộng `risk_score` (docs/09 §6) ───
	PACE_FASTER_THAN_HR: { points: 20, directReview: false },
	HR_NOT_FOLLOWING_SPEED: { points: 25, directReview: false },
	HR_BELOW_BASELINE: { points: 15, directReview: false },
	CADENCE_ZERO: { points: 25, directReview: false },
	HIGH_SPEED_SHARE: { points: 25, directReview: false },
	SPEED_TOO_UNIFORM: { points: 15, directReview: false },
	GPS_JUMPS: { points: 20, directReview: false },
	AUTO_PAUSE_ABUSE: { points: 15, directReview: false },
	FILE_UPLOAD: { points: 15, directReview: false },
	STRAVA_FLAGGED: { points: 30, directReview: false },
	SPORT_MISMATCH_HINT: { points: 10, directReview: false },

	// ─── Trùng lặp (mã gốc của `DUPLICATE_OF:<id>`, docs/06 §3) ───
	DUPLICATE_OF: { points: 0, directReview: false },

	// ─── Mã thông tin (docs/06 §3, docs/09 §6, docs/18 §8 ý 4 & 9) ───
	UNUSUAL_START: { points: 5, directReview: false },
	DAILY_CAP: { points: 0, directReview: false },
	OVERRIDE: { points: 0, directReview: false },
	MULTIPLIER: { points: 0, directReview: false },
	PENDING_CHECKS: { points: 0, directReview: false },
	HELD_SUSPECT: { points: 0, directReview: false },
};

type ReasonDefinitionsMap = {
	readonly [K in StaticReasonCode]: ReasonDefinition & {
		readonly code: K;
		readonly kind: (typeof OWNER_REASON_DEFINITIONS)[K]["kind"];
		readonly labelVi: (typeof OWNER_REASON_DEFINITIONS)[K]["labelVi"];
	};
};

function buildReasonDefinitions(): ReasonDefinitionsMap {
	const entries = (
		Object.keys(OWNER_REASON_DEFINITIONS) as StaticReasonCode[]
	).map((code) => [
		code,
		Object.freeze({
			...OWNER_REASON_DEFINITIONS[code],
			...SERVER_REASON_SCORING[code],
		}),
	]);
	return Object.freeze(Object.fromEntries(entries)) as ReasonDefinitionsMap;
}

export const REASON_DEFINITIONS: ReasonDefinitionsMap =
	buildReasonDefinitions();

export type DuplicateOfReasonCode = `DUPLICATE_OF:${number}`;
export type ReasonCode =
	| Exclude<StaticReasonCode, "DUPLICATE_OF">
	| DuplicateOfReasonCode;

export const DUPLICATE_OF_PREFIX = "DUPLICATE_OF:" as const;
const DUPLICATE_OF_RE = /^DUPLICATE_OF:([1-9]\d*)$/;

/** Tạo mã `DUPLICATE_OF:<winnerActivityId>` cho hoạt động bị loại do chồng lấn. */
export function makeDuplicateOfReason(
	winnerActivityId: number,
): DuplicateOfReasonCode {
	if (!Number.isSafeInteger(winnerActivityId) || winnerActivityId <= 0) {
		throw new RangeError(
			`winnerActivityId must be a positive safe integer, received: ${String(winnerActivityId)}`,
		);
	}
	return `${DUPLICATE_OF_PREFIX}${winnerActivityId}`;
}

/** Tách `winnerActivityId` từ mã `DUPLICATE_OF:<id>`; trả `null` nếu không khớp. */
export function parseDuplicateOfReason(reason: string): number | null {
	const match = DUPLICATE_OF_RE.exec(reason);
	if (!match?.[1]) return null;
	const id = Number(match[1]);
	return Number.isSafeInteger(id) && id > 0 ? id : null;
}

export interface ParsedReason {
	readonly raw: string;
	readonly baseCode: StaticReasonCode;
	readonly kind: ReasonKind;
	readonly points: number;
	readonly directReview: boolean;
	readonly labelVi: string;
	readonly duplicateOfId: number | null;
}

/**
 * Tra cứu metadata + nhãn tiếng Việt cho cả mã tĩnh và mã có tham số (`DUPLICATE_OF:<id>`).
 * Trả `null` nếu mã không thuộc bảng `REASON_DEFINITIONS`.
 */
export function resolveReason(raw: string): ParsedReason | null {
	const duplicateOfId = parseDuplicateOfReason(raw);
	if (duplicateOfId !== null) {
		const def = REASON_DEFINITIONS.DUPLICATE_OF;
		return {
			raw,
			baseCode: "DUPLICATE_OF",
			kind: def.kind,
			points: def.points,
			directReview: def.directReview,
			labelVi: `Trùng thời gian với hoạt động #${duplicateOfId} (đã được tính)`,
			duplicateOfId,
		};
	}

	if (raw === "DUPLICATE_OF") return null;
	if (!Object.hasOwn(REASON_DEFINITIONS, raw)) return null;

	const baseCode = raw as StaticReasonCode;
	const def = REASON_DEFINITIONS[baseCode];
	return {
		raw,
		baseCode,
		kind: def.kind,
		points: def.points,
		directReview: def.directReview,
		labelVi: def.labelVi,
		duplicateOfId: null,
	};
}

const WEEKDAY_NAMES_VI: readonly string[] = [
	"Chủ nhật",
	"Thứ hai",
	"Thứ ba",
	"Thứ tư",
	"Thứ năm",
	"Thứ sáu",
	"Thứ bảy",
];

const LOCAL_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * Sinh nhãn hiển thị cho mã `MULTIPLIER` từ ngày địa phương `YYYY-MM-DD` và hệ số (docs/18 §8.4, vd `"Chủ nhật ×2"`).
 */
export function formatMultiplierLabelVi(
	multiplier: number,
	options?: { localDate?: string; isSpecialDate?: boolean },
): string {
	const multText = `×${Number(multiplier.toFixed(2))}`;
	const localDate = options?.localDate;
	if (localDate) {
		const m = LOCAL_DATE_RE.exec(localDate);
		if (m) {
			const year = Number(m[1]);
			const month = Number(m[2]);
			const day = Number(m[3]);
			const dt = new Date(Date.UTC(year, month - 1, day));
			if (
				dt.getUTCFullYear() === year &&
				dt.getUTCMonth() + 1 === month &&
				dt.getUTCDate() === day
			) {
				if (options?.isSpecialDate) {
					return `Ngày ${m[3]}/${m[2]} ${multText}`;
				}
				const dayName = WEEKDAY_NAMES_VI[dt.getUTCDay()];
				if (dayName) {
					return `${dayName} ${multText}`;
				}
			}
		}
	}
	return `Hệ số ${multText}`;
}
