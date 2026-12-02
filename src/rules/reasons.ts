/**
 * Bảng mã lý do chấm điểm & chống gian lận (T2.1 — docs/06 §3, docs/09 §5–7, docs/18 §8).
 * Thuần dữ liệu + hàm thuần: KHÔNG I/O, KHÔNG `Date.now()`, KHÔNG `env`.
 */

export const REASON_KINDS = ["reject", "review", "duplicate", "info"] as const;
export type ReasonKind = (typeof REASON_KINDS)[number];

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

export const REASON_DEFINITIONS = {
	// ─── Luật cứng cơ bản (docs/06 §3, BR-02..07) ───
	SPORT_NOT_ALLOWED: {
		code: "SPORT_NOT_ALLOWED",
		kind: "reject",
		points: 0,
		directReview: false,
		labelVi: "Môn thể thao không thuộc sự kiện",
	},
	MANUAL: {
		code: "MANUAL",
		kind: "reject",
		points: 0,
		directReview: false,
		labelVi: "Hoạt động nhập tay không được tính",
	},
	NO_GPS: {
		code: "NO_GPS",
		kind: "reject",
		points: 0,
		directReview: false,
		labelVi: "Không có dữ liệu GPS",
	},
	TREADMILL: {
		code: "TREADMILL",
		kind: "reject",
		points: 0,
		directReview: false,
		labelVi: "Máy chạy bộ không được tính",
	},
	TOO_SHORT: {
		code: "TOO_SHORT",
		kind: "reject",
		points: 0,
		directReview: false,
		labelVi: "Dưới cự ly tối thiểu của sự kiện",
	},
	PACE_TOO_FAST: {
		code: "PACE_TOO_FAST",
		kind: "reject",
		points: 0,
		directReview: false,
		labelVi: "Pace trung bình nhanh hơn ngưỡng quy định",
	},
	PACE_TOO_SLOW: {
		code: "PACE_TOO_SLOW",
		kind: "reject",
		points: 0,
		directReview: false,
		labelVi: "Pace trung bình chậm hơn ngưỡng quy định",
	},
	LATE_SYNC: {
		code: "LATE_SYNC",
		kind: "reject",
		points: 0,
		directReview: false,
		labelVi: "Đồng bộ quá thời hạn quy định hoặc sau khi giải kết thúc",
	},
	BEFORE_JOIN: {
		code: "BEFORE_JOIN",
		kind: "reject",
		points: 0,
		directReview: false,
		labelVi: "Hoạt động diễn ra trước thời điểm tham gia sự kiện",
	},

	// ─── Luật cứng chống gian lận (docs/09 §5) ───
	RETYPED: {
		code: "RETYPED",
		kind: "reject",
		points: 0,
		directReview: false,
		labelVi: "Môn thể thao bị đổi từ phương tiện khác sang chạy/đi bộ",
	},
	SPEED_IMPOSSIBLE: {
		code: "SPEED_IMPOSSIBLE",
		kind: "reject",
		points: 0,
		directReview: false,
		labelVi: "Tốc độ vượt mức khả dĩ của người chạy",
	},
	GEAR_IS_BIKE: {
		code: "GEAR_IS_BIKE",
		kind: "reject",
		points: 0,
		directReview: false,
		labelVi: "Hoạt động được gắn thiết bị xe đạp trên Strava",
	},
	/**
	 * Khớp tuyệt đối `stream_hash` khác người (cách > 5 phút) → `rejected`;
	 * chỉ trùng `polyline_hash` (khi tắt streams hoặc `stream_hash` khác) → `evaluate()` hạ xuống `review` (docs/18 §8.8).
	 */
	COPIED_ROUTE: {
		code: "COPIED_ROUTE",
		kind: "reject",
		points: 0,
		directReview: false,
		labelVi: "Tuyến đường trùng khớp với hoạt động của người khác",
	},
	POWER_METER: {
		code: "POWER_METER",
		kind: "reject",
		points: 0,
		directReview: false,
		labelVi: "Có cảm biến công suất đặc trưng của xe đạp",
	},

	// ─── Chuyển `review` trực tiếp (docs/06 §3, docs/09 §6–7) ───
	SPLIT_TOO_FAST: {
		code: "SPLIT_TOO_FAST",
		kind: "review",
		points: 15,
		directReview: true,
		labelVi: "Có km chạy nhanh bất thường; chuyển chờ duyệt",
	},
	MAX_SPEED: {
		code: "MAX_SPEED",
		kind: "review",
		points: 0,
		directReview: true,
		labelVi: "Tốc độ tối đa bất thường; chuyển chờ duyệt",
	},
	NO_WEARABLE: {
		code: "NO_WEARABLE",
		kind: "review",
		points: 0,
		directReview: true,
		labelVi: "Vượt ngưỡng tổng km yêu cầu thiết bị đồng hồ đeo tay",
	},
	HR_REQUIRED: {
		code: "HR_REQUIRED",
		kind: "review",
		points: 0,
		directReview: true,
		labelVi: "Thiếu dữ liệu nhịp tim theo yêu cầu của sự kiện",
	},
	SHARED_DEVICE: {
		code: "SHARED_DEVICE",
		kind: "review",
		points: 0,
		directReview: true,
		labelVi: "Thiết bị ghi nhận trùng thời điểm với tài khoản khác",
	},

	// ─── Tín hiệu mềm cộng `risk_score` (docs/09 §6) ───
	PACE_FASTER_THAN_HR: {
		code: "PACE_FASTER_THAN_HR",
		kind: "review",
		points: 20,
		directReview: false,
		labelVi: "Pace nhanh bất thường so với nhịp tim trung bình",
	},
	HR_NOT_FOLLOWING_SPEED: {
		code: "HR_NOT_FOLLOWING_SPEED",
		kind: "review",
		points: 25,
		directReview: false,
		labelVi: "Nhịp tim không biến đổi tương ứng với tốc độ chạy",
	},
	HR_BELOW_BASELINE: {
		code: "HR_BELOW_BASELINE",
		kind: "review",
		points: 15,
		directReview: false,
		labelVi: "Nhịp tim thấp bất thường so với mức nền cá nhân",
	},
	CADENCE_ZERO: {
		code: "CADENCE_ZERO",
		kind: "review",
		points: 25,
		directReview: false,
		labelVi: "Thiếu nhịp bước chân trong phần lớn thời gian di chuyển",
	},
	HIGH_SPEED_SHARE: {
		code: "HIGH_SPEED_SHARE",
		kind: "review",
		points: 25,
		directReview: false,
		labelVi: "Tỷ lệ thời gian di chuyển ở tốc độ cao vượt ngưỡng",
	},
	SPEED_TOO_UNIFORM: {
		code: "SPEED_TOO_UNIFORM",
		kind: "review",
		points: 15,
		directReview: false,
		labelVi: "Tốc độ ổn định bất thường trên quãng đường dài",
	},
	GPS_JUMPS: {
		code: "GPS_JUMPS",
		kind: "review",
		points: 20,
		directReview: false,
		labelVi: "Có nhiều điểm GPS nhảy bất thường",
	},
	AUTO_PAUSE_ABUSE: {
		code: "AUTO_PAUSE_ABUSE",
		kind: "review",
		points: 15,
		directReview: false,
		labelVi: "Thời gian tạm dừng chiếm tỷ lệ lớn bất thường",
	},
	FILE_UPLOAD: {
		code: "FILE_UPLOAD",
		kind: "review",
		points: 15,
		directReview: false,
		labelVi: "Hoạt động tải lên từ tệp ngoài không rõ thiết bị",
	},
	STRAVA_FLAGGED: {
		code: "STRAVA_FLAGGED",
		kind: "review",
		points: 30,
		directReview: false,
		labelVi: "Hoạt động bị Strava gắn cờ bất thường",
	},
	SPORT_MISMATCH_HINT: {
		code: "SPORT_MISMATCH_HINT",
		kind: "review",
		points: 10,
		directReview: false,
		labelVi: "Công suất ước tính không khớp với pace chạy trên đường bằng",
	},

	// ─── Trùng lặp (mã gốc của `DUPLICATE_OF:<id>`, docs/06 §3) ───
	DUPLICATE_OF: {
		code: "DUPLICATE_OF",
		kind: "duplicate",
		points: 0,
		directReview: false,
		labelVi: "Trùng thời gian với hoạt động khác đã được tính",
	},

	// ─── Mã thông tin (docs/06 §3, docs/09 §6, docs/18 §8 ý 4 & 9) ───
	UNUSUAL_START: {
		code: "UNUSUAL_START",
		kind: "info",
		points: 5,
		directReview: false,
		labelVi: "Điểm xuất phát ngoài khu vực thường chạy của CLB",
	},
	DAILY_CAP: {
		code: "DAILY_CAP",
		kind: "info",
		points: 0,
		directReview: false,
		labelVi: "Một phần quãng đường vượt giới hạn km trong ngày",
	},
	OVERRIDE: {
		code: "OVERRIDE",
		kind: "info",
		points: 0,
		directReview: false,
		labelVi: "Kết quả đã được BTC phê duyệt thủ công",
	},
	MULTIPLIER: {
		code: "MULTIPLIER",
		kind: "info",
		points: 0,
		directReview: false,
		labelVi: "Ngày áp dụng hệ số nhân điểm",
	},
	PENDING_CHECKS: {
		code: "PENDING_CHECKS",
		kind: "info",
		points: 0,
		directReview: false,
		labelVi:
			"Đang chờ kiểm tra dữ liệu chi tiết; được tính tạm, có thể điều chỉnh",
	},
	HELD_SUSPECT: {
		code: "HELD_SUSPECT",
		kind: "info",
		points: 0,
		directReview: false,
		labelVi: "Hoạt động mới đang chờ BTC kiểm tra thủ công",
	},
} as const satisfies Record<string, ReasonDefinition>;

export type StaticReasonCode = keyof typeof REASON_DEFINITIONS;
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
