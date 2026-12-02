/**
 * Chuỗi giao diện tiếng Việt cho Nhật ký hoạt động CLB (`/activities`)
 * và Chi tiết hoạt động 3 tier (`/activities/:id`) (`T4.15`, `docs/13`, rule 11 §i18n).
 */

const HASH_PREFIX = "#";

export function formatActivityIdBadge(id: number): string {
	return `${HASH_PREFIX}${id}`;
}

export function formatDurationHms(totalSeconds: number | null): string {
	if (
		totalSeconds === null ||
		!Number.isFinite(totalSeconds) ||
		totalSeconds < 0
	) {
		return "—";
	}
	const sec = Math.round(totalSeconds);
	const hours = Math.floor(sec / 3600);
	const minutes = Math.floor((sec % 3600) / 60);
	const seconds = sec % 60;
	const mm = String(minutes).padStart(2, "0");
	const ss = String(seconds).padStart(2, "0");
	if (hours > 0) {
		return `${hours}:${mm}:${ss}`;
	}
	return `${minutes}:${ss}`;
}

export function formatPaceMmSs(paceSecPerKm: number | null): string {
	if (
		paceSecPerKm === null ||
		!Number.isFinite(paceSecPerKm) ||
		paceSecPerKm <= 0
	) {
		return "—";
	}
	const rounded = Math.round(paceSecPerKm);
	const minutes = Math.floor(rounded / 60);
	const seconds = rounded % 60;
	return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

export function formatSportLabelVi(sport: string): string {
	const normalized = sport.trim().toLowerCase();
	if (normalized === "run" || normalized === "virtualrun") {
		return "Chạy bộ";
	}
	if (normalized === "trailrun" || normalized === "trail") {
		return "Chạy địa hình (Trail)";
	}
	if (normalized === "walk" || normalized === "hike") {
		return "Đi bộ";
	}
	return sport;
}

export const activitiesCopy = {
	common: {
		dash: "—",
		kmUnit: "km",
		paceUnit: "/km",
		loading: "Đang tải dữ liệu hoạt động…",
		loadFailed: "Không tải được dữ liệu hoạt động. Vui lòng thử lại.",
		retry: "Thử lại",
		privateBadge: "Hoạt động riêng tư",
		freeAthlete: "Tự do",
	},
	status: {
		valid: "Hợp lệ",
		processing: "Đang xử lý",
		review: "Chờ duyệt",
		rejected: "Không hợp lệ",
		duplicate: "Trùng lặp",
	},
	log: {
		title: "Nhật ký hoạt động CLB",
		subtitlePrefix: "Sự kiện đang xem:",
		privacyNotice:
			"Thành viên CLB chỉ thấy chỉ số tổng hợp (ngày, cự ly, thời gian, pace, trạng thái); bản đồ GPS, nhịp tim và giờ xuất phát chỉ chủ hoạt động và Ban Tổ Chức xem được.",
		eventSelectAriaLabel: "Chọn sự kiện xem nhật ký",
		searchPlaceholder: "Tìm theo tên VĐV hoặc mã bài...",
		searchAriaLabel: "Tìm kiếm theo tên vận động viên hoặc mã bài",
		teamSelectAriaLabel: "Lọc theo đội thi đấu",
		teamAll: "Mọi đội",
		statusSelectAriaLabel: "Lọc theo trạng thái hoạt động",
		statusOptions: {
			all: "Mọi trạng thái",
			valid: "Hợp lệ",
			processing: "Đang xử lý",
			review: "Chờ duyệt",
			rejected: "Không hợp lệ",
			duplicate: "Trùng lặp",
		},
		noEventsTitle: "Chưa có sự kiện nào đang mở",
		noEventsDescription:
			"Nhật ký hoạt động sẽ hiển thị ngay khi CLB có sự kiện công khai.",
		logOffTitle: "Ban Tổ Chức chưa mở nhật ký hoạt động cho sự kiện này.",
		logOffDescription:
			"Bạn vẫn xem được đầy đủ tiến độ và nhật ký hoạt động của chính mình trong trang sự kiện.",
		tableAriaLabel: "Bảng nhật ký hoạt động CLB",
		columns: {
			athlete: "Vận động viên",
			activity: "Hoạt động",
			distanceTime: "Cự ly · Thời gian",
			pace: "Pace TB",
			points: "Km điểm",
			status: "Trạng thái",
			risk: "Rủi ro",
		},
		openRowAriaLabel: (athleteName: string, dateText: string) =>
			`Xem chi tiết hoạt động của ${athleteName} ngày ${dateText}`,
		multiplierBadge: (mult: number) => `×${Number(mult.toFixed(2))}`,
		pointsPositive: (km: string) => `+${km} km`,
		pointsZero: "0.0 km",
		emptyTitle: "Không có hoạt động phù hợp",
		emptyDescription:
			"Thử đổi bộ lọc trạng thái, đội thi đấu hoặc xoá từ khoá tìm kiếm.",
		resetFilters: "Đặt lại bộ lọc",
		loadMore: "Xem thêm",
		loadingMore: "Đang tải thêm…",
	},
	detail: {
		backToLog: "Quay lại nhật ký hoạt động",
		backToEvents: "Về danh sách sự kiện",
		notFoundTitle: "Không tìm thấy hoạt động",
		notFoundDescription:
			"Hoạt động không tồn tại hoặc đang đặt ở chế độ riêng tư chỉ chủ sở hữu mới xem được.",
		viewOnStrava: "Xem trên Strava",
		memberBanner:
			"Bạn đang xem với tư cách thành viên CLB: chỉ hiển thị các chỉ số tổng hợp được phép chia sẻ.",
		kpi: {
			distance: "Quãng đường",
			distanceUnit: " km",
			movingTime: "Thời gian di chuyển",
			avgPace: "Pace TB",
			avgPaceUnit: " /km",
			elevGain: "Độ cao đạt",
			elevUnit: " m",
			avgHr: "Nhịp tim TB",
			hrUnit: " bpm",
			cadence: "Cadence",
			cadenceUnit: " spm",
			hiddenTitle: "Chỉ chủ hoạt động và Ban Tổ Chức xem được",
		},
		lockedMap: {
			title: "Bản đồ & dữ liệu chi tiết đang ẩn",
			description:
				"Theo quy định quyền riêng tư của Strava, tuyến đường GPS, nhịp tim, cadence, độ cao và giờ xuất phát là dữ liệu riêng tư của vận động viên — chỉ chính chủ sở hữu hoạt động và Ban Tổ Chức được phép xem.",
		},
		routeCard: {
			title: "Tuyến đường hoạt động",
			svgAriaLabel: "Tuyến đường GPS chuẩn hoá của hoạt động",
			startLabel: "Điểm xuất phát",
			endLabel: "Điểm kết thúc",
			loading: "Đang tải tuyến đường từ Strava…",
			emptyPoints:
				"Hoạt động này không có dữ liệu tuyến đường GPS (ví dụ: chạy trên máy hoặc trong nhà).",
			quotaHigh:
				"Tạm hoãn tải tuyến đường chi tiết để bảo toàn hạn mức kết nối Strava. Vui lòng thử lại sau ít phút.",
			unavailable: "Không tải được dữ liệu tuyến đường từ Strava lúc này.",
			stravaNote:
				"Tuyến đường lấy trực tiếp từ Strava lúc xem, không lưu toạ độ thô trên máy chủ.",
		},
		charts: {
			title: "Biểu đồ theo từng km",
			paceTitle: "Pace theo km (/km)",
			paceAriaLabel: "Biểu đồ pace theo từng km",
			hrTitle: "Nhịp tim theo km (bpm)",
			hrAriaLabel: "Biểu đồ nhịp tim theo từng km",
			elevTitle: "Độ cao theo km (m)",
			elevAriaLabel: "Biểu đồ độ cao theo từng km",
		},
		splits: {
			title: "Chi tiết từng km (Splits)",
			colKm: "Km",
			colDistance: "Cự ly",
			colTime: "Thời gian",
			colPace: "Pace",
			colVisual: "Nhịp độ",
			colHr: "Nhịp tim",
			colElev: "Độ cao",
		},
		scoring: {
			title: "Kết quả chấm điểm",
			unscoredNote:
				"Hoạt động này chưa có kết quả chấm điểm cho sự kiện đang chọn.",
			countedKmLabel: "Cự ly tính điểm",
			multiplierLabel: "Hệ số áp dụng",
			pointsKmLabel: "Km điểm ghi nhận",
			reasonsHeading: "Ghi chú & mã kiểm tra",
			noReasonsNote: "Đạt đầy đủ điều kiện hợp lệ theo thể lệ giải.",
			overridePrefix: "Lý do BTC ghi đè:",
			memberSummaryValid:
				"Hoạt động hợp lệ và đã được tính vào kết quả xếp hạng.",
			memberSummaryProcessing:
				"Hoạt động đang được hệ thống hoặc Ban Tổ Chức đối soát.",
			memberSummaryRejected:
				"Hoạt động không được tính điểm theo thể lệ sự kiện.",
		},
		timeline: {
			title: "Dòng xử lý hoạt động",
			empty: "Chưa có lịch sử xử lý chi tiết.",
			actorPrefix: "Thực hiện:",
			reasonPrefix: "Lý do:",
		},
		adminCard: {
			title: "Phân tích chống gian lận (BTC)",
			riskScoreFormat: (score: number) => `${score} / 100`,
			elapsedLabel: "Tổng thời gian (Elapsed)",
			stoppedLabel: "Thời gian dừng",
			gearLabel: "Thiết bị / Giày (Gear)",
			polylineHashLabel: "Mã băm tuyến (polyline_hash)",
			streamHashLabel: "Mã băm chuỗi (stream_hash)",
			metricsHeading: "Chỉ số dẫn xuất (Metrics)",
			approveCta: "Duyệt hợp lệ",
			rejectCta: "Từ chối",
			overrideDialog: {
				approveTitle: "Xác nhận duyệt hợp lệ hoạt động",
				rejectTitle: "Xác nhận từ chối hoạt động",
				description:
					"Quyết định ghi đè của Ban Tổ Chức sẽ được ghi vào nhật ký kiểm toán và cập nhật Bảng xếp hạng ngay lập tức (BR-14, BR-29).",
				reasonLabel: "Lý do quyết định (tối thiểu 10 ký tự)",
				reasonPlaceholder:
					"Nhập rõ căn cứ đối chiếu (vd: đã kiểm tra đồng hồ gốc / phát hiện đi phương tiện cơ giới)...",
				reasonError:
					"Vui lòng nhập lý do tối thiểu 10 ký tự sau khi cắt khoảng trắng.",
				cancel: "Huỷ",
				confirmApprove: "Xác nhận duyệt hợp lệ",
				confirmReject: "Xác nhận từ chối",
				submitting: "Đang lưu…",
				successApproveToast: "Đã duyệt hợp lệ hoạt động.",
				successRejectToast: "Đã từ chối hoạt động.",
				errorDefault: "Không thể lưu quyết định ghi đè. Vui lòng thử lại.",
			},
		},
		attributionNote: "Dữ liệu hoạt động đồng bộ từ Strava",
	},
} as const;
