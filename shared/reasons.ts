/**
 * Danh mục mã lý do chấm điểm dành cho chủ hoạt động (`tier = owner` & trang `/help`, T5.4 — rule 07).
 *
 * Bảo mật & riêng tư (rule 07 §Privacy ý 2–3):
 * - Chỉ chứa `{ code, kind, labelVi }` phục vụ hiển thị giải thích tiếng Việt cho chính chủ hoạt động.
 * - TUYỆT ĐỐI KHÔNG chứa trọng số điểm rủi ro nội bộ (`points`, `directReview`, `risk_score`);
 *   các thông số chấm chống gian lận chỉ nằm trong `src/rules/reasons.ts` ở phía Worker.
 */

export const REASON_KINDS = ["reject", "review", "duplicate", "info"] as const;
export type ReasonKind = (typeof REASON_KINDS)[number];

export interface OwnerReasonGuideEntry {
	readonly code: string;
	readonly kind: ReasonKind;
	readonly labelVi: string;
}

export const OWNER_REASON_DEFINITIONS = {
	// ─── Luật cứng cơ bản (docs/06 §3, BR-02..07) ───
	SPORT_NOT_ALLOWED: {
		code: "SPORT_NOT_ALLOWED",
		kind: "reject",
		labelVi: "Môn thể thao không thuộc sự kiện",
	},
	MANUAL: {
		code: "MANUAL",
		kind: "reject",
		labelVi: "Hoạt động nhập tay không được tính",
	},
	NO_GPS: {
		code: "NO_GPS",
		kind: "reject",
		labelVi: "Không có dữ liệu GPS",
	},
	TREADMILL: {
		code: "TREADMILL",
		kind: "reject",
		labelVi: "Máy chạy bộ không được tính",
	},
	TOO_SHORT: {
		code: "TOO_SHORT",
		kind: "reject",
		labelVi: "Dưới cự ly tối thiểu của sự kiện",
	},
	PACE_TOO_FAST: {
		code: "PACE_TOO_FAST",
		kind: "reject",
		labelVi: "Pace trung bình nhanh hơn ngưỡng quy định",
	},
	PACE_TOO_SLOW: {
		code: "PACE_TOO_SLOW",
		kind: "reject",
		labelVi: "Pace trung bình chậm hơn ngưỡng quy định",
	},
	LATE_SYNC: {
		code: "LATE_SYNC",
		kind: "reject",
		labelVi: "Đồng bộ quá thời hạn quy định hoặc sau khi giải kết thúc",
	},
	BEFORE_JOIN: {
		code: "BEFORE_JOIN",
		kind: "reject",
		labelVi: "Hoạt động diễn ra trước thời điểm tham gia sự kiện",
	},

	// ─── Luật cứng chống gian lận (docs/09 §5) ───
	RETYPED: {
		code: "RETYPED",
		kind: "reject",
		labelVi: "Môn thể thao bị đổi từ phương tiện khác sang chạy/đi bộ",
	},
	SPEED_IMPOSSIBLE: {
		code: "SPEED_IMPOSSIBLE",
		kind: "reject",
		labelVi: "Tốc độ vượt mức khả dĩ của người chạy",
	},
	GEAR_IS_BIKE: {
		code: "GEAR_IS_BIKE",
		kind: "reject",
		labelVi: "Hoạt động được gắn thiết bị xe đạp trên Strava",
	},
	COPIED_ROUTE: {
		code: "COPIED_ROUTE",
		kind: "reject",
		labelVi: "Tuyến đường trùng khớp với hoạt động của người khác",
	},
	POWER_METER: {
		code: "POWER_METER",
		kind: "reject",
		labelVi: "Có cảm biến công suất đặc trưng của xe đạp",
	},

	// ─── Chuyển `review` kiểm tra thủ công (docs/06 §3, docs/09 §6–7) ───
	SPLIT_TOO_FAST: {
		code: "SPLIT_TOO_FAST",
		kind: "review",
		labelVi: "Có km chạy nhanh bất thường; chuyển chờ duyệt",
	},
	MAX_SPEED: {
		code: "MAX_SPEED",
		kind: "review",
		labelVi: "Tốc độ tối đa bất thường; chuyển chờ duyệt",
	},
	NO_WEARABLE: {
		code: "NO_WEARABLE",
		kind: "review",
		labelVi: "Vượt ngưỡng tổng km yêu cầu thiết bị đồng hồ đeo tay",
	},
	HR_REQUIRED: {
		code: "HR_REQUIRED",
		kind: "review",
		labelVi: "Thiếu dữ liệu nhịp tim theo yêu cầu của sự kiện",
	},
	SHARED_DEVICE: {
		code: "SHARED_DEVICE",
		kind: "review",
		labelVi: "Thiết bị ghi nhận trùng thời điểm với tài khoản khác",
	},
	PACE_FASTER_THAN_HR: {
		code: "PACE_FASTER_THAN_HR",
		kind: "review",
		labelVi: "Pace nhanh bất thường so với nhịp tim trung bình",
	},
	HR_NOT_FOLLOWING_SPEED: {
		code: "HR_NOT_FOLLOWING_SPEED",
		kind: "review",
		labelVi: "Nhịp tim không biến đổi tương ứng với tốc độ chạy",
	},
	HR_BELOW_BASELINE: {
		code: "HR_BELOW_BASELINE",
		kind: "review",
		labelVi: "Nhịp tim thấp bất thường so với mức nền cá nhân",
	},
	CADENCE_ZERO: {
		code: "CADENCE_ZERO",
		kind: "review",
		labelVi: "Thiếu nhịp bước chân trong phần lớn thời gian di chuyển",
	},
	HIGH_SPEED_SHARE: {
		code: "HIGH_SPEED_SHARE",
		kind: "review",
		labelVi: "Tỷ lệ thời gian di chuyển ở tốc độ cao vượt ngưỡng",
	},
	SPEED_TOO_UNIFORM: {
		code: "SPEED_TOO_UNIFORM",
		kind: "review",
		labelVi: "Tốc độ ổn định bất thường trên quãng đường dài",
	},
	GPS_JUMPS: {
		code: "GPS_JUMPS",
		kind: "review",
		labelVi: "Có nhiều điểm GPS nhảy bất thường",
	},
	AUTO_PAUSE_ABUSE: {
		code: "AUTO_PAUSE_ABUSE",
		kind: "review",
		labelVi: "Thời gian tạm dừng chiếm tỷ lệ lớn bất thường",
	},
	FILE_UPLOAD: {
		code: "FILE_UPLOAD",
		kind: "review",
		labelVi: "Hoạt động tải lên từ tệp ngoài không rõ thiết bị",
	},
	STRAVA_FLAGGED: {
		code: "STRAVA_FLAGGED",
		kind: "review",
		labelVi: "Hoạt động bị Strava gắn cờ bất thường",
	},
	SPORT_MISMATCH_HINT: {
		code: "SPORT_MISMATCH_HINT",
		kind: "review",
		labelVi: "Công suất ước tính không khớp với pace chạy trên đường bằng",
	},

	// ─── Trùng lặp (mã gốc của `DUPLICATE_OF:<id>`, docs/06 §3) ───
	DUPLICATE_OF: {
		code: "DUPLICATE_OF",
		kind: "duplicate",
		labelVi: "Trùng thời gian với hoạt động khác đã được tính",
	},

	// ─── Mã thông tin (docs/06 §3, docs/09 §6, docs/18 §8 ý 4 & 9) ───
	UNUSUAL_START: {
		code: "UNUSUAL_START",
		kind: "info",
		labelVi: "Điểm xuất phát ngoài khu vực thường chạy của CLB",
	},
	DAILY_CAP: {
		code: "DAILY_CAP",
		kind: "info",
		labelVi: "Một phần quãng đường vượt giới hạn km trong ngày",
	},
	OVERRIDE: {
		code: "OVERRIDE",
		kind: "info",
		labelVi: "Kết quả đã được BTC phê duyệt thủ công",
	},
	MULTIPLIER: {
		code: "MULTIPLIER",
		kind: "info",
		labelVi: "Ngày áp dụng hệ số nhân điểm",
	},
	PENDING_CHECKS: {
		code: "PENDING_CHECKS",
		kind: "info",
		labelVi:
			"Đang chờ kiểm tra dữ liệu chi tiết; được tính tạm, có thể điều chỉnh",
	},
	HELD_SUSPECT: {
		code: "HELD_SUSPECT",
		kind: "info",
		labelVi: "Hoạt động mới đang chờ BTC kiểm tra thủ công",
	},
} as const satisfies Record<string, OwnerReasonGuideEntry>;

export type StaticReasonCode = keyof typeof OWNER_REASON_DEFINITIONS;

export interface OwnerReasonGuideItem {
	readonly code: StaticReasonCode;
	readonly kind: ReasonKind;
	readonly labelVi: string;
}

/**
 * Danh sách bất biến dùng trực tiếp trên trang `/help` cho VĐV:
 * chỉ gồm `{ code, kind, labelVi }`, không lộ bất kỳ trọng số chấm điểm nội bộ nào.
 */
export const OWNER_REASON_GUIDE: readonly OwnerReasonGuideItem[] =
	Object.freeze(
		(Object.keys(OWNER_REASON_DEFINITIONS) as StaticReasonCode[]).map(
			(code) => {
				const item = OWNER_REASON_DEFINITIONS[code];
				return Object.freeze({
					code,
					kind: item.kind,
					labelVi: item.labelVi,
				});
			},
		),
	);
