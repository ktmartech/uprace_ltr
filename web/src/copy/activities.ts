/**
 * Chuỗi giao diện tiếng Việt cho Nhật ký hoạt động CLB (`/activities`)
 * và Chi tiết hoạt động 3 tier (`/activities/:id`) (`T4.15` + Gói B Strava Telemetry, `docs/13`, rule 11 §i18n).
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

export function formatPaceMmSs(
	paceSecPerKm: number | null | undefined,
): string {
	if (
		paceSecPerKm === null ||
		paceSecPerKm === undefined ||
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

export function formatSignedElevM(
	elevDiffM: number | null | undefined,
): string {
	if (
		elevDiffM === null ||
		elevDiffM === undefined ||
		!Number.isFinite(elevDiffM)
	) {
		return "—";
	}
	const rounded = Math.round(elevDiffM);
	if (rounded > 0) return `+${rounded} m`;
	return `${rounded} m`;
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
		joinedSuffix: "Đã tham gia",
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
		backToMyLog: "Quay lại nhật ký của tôi",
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
			elapsedSub: (hms: string) => `Tổng: ${hms}`,
			avgPace: "Pace TB",
			avgPaceUnit: " /km",
			maxPaceSub: (pace: string) => `Đỉnh: ${pace}/km`,
			elevGain: "Độ cao đạt",
			elevUnit: " m",
			elevRangeSub: (low: number, high: number) =>
				`Đáy ${low}m · Đỉnh ${high}m`,
			avgHr: "Nhịp tim TB",
			hrUnit: " bpm",
			maxHrSub: (maxHr: number) => `Tối đa: ${maxHr} bpm`,
			cadence: "Cadence",
			cadenceUnit: " spm",
			strideSub: (strideM: string) => `Sải chân: ${strideM} m`,
			avgWatts: "Công suất TB",
			wattsUnit: " W",
			weightedWattsSub: (np: number) => `Chuẩn hoá: ${np} W`,
			maxWattsSub: (maxW: number) => `Đỉnh: ${maxW} W`,
			sensorPowerBadge: "Cảm biến",
			estimatedPowerBadge: "Ước tính",
			calories: "Năng lượng",
			caloriesUnit: " kcal",
			kilojoulesSub: (kj: number) => `Công cơ học: ${kj} kJ`,
			hiddenTitle: "Chỉ chủ hoạt động và Ban Tổ Chức xem được",
		},
		lockedMap: {
			title: "Bản đồ & dữ liệu chi tiết đang ẩn",
			description:
				"Theo quy định quyền riêng tư của Strava, tuyến đường GPS, nhịp tim, cadence, công suất, độ cao và giờ xuất phát là dữ liệu riêng tư của vận động viên — chỉ chính chủ sở hữu hoạt động và Ban Tổ Chức được phép xem.",
		},
		routeCard: {
			title: "Tuyến đường hoạt động",
			svgAriaLabel: "Bản đồ tuyến đường GPS của hoạt động",
			startLabel: "Điểm xuất phát",
			endLabel: "Điểm kết thúc",
			cursorLabel: "Vị trí đang trỏ",
			kmMarkersToggle: "Cọc km",
			resetViewLabel: "Toàn tuyến",
			styleLabel: "Nền bản đồ",
			styles: {
				street: "Đường phố",
				light: "Sáng rõ",
				dark: "Nền tối",
			},
			colorByLabel: "Tô màu tuyến",
			colorModes: {
				solid: "Mặc định",
				pace: "Theo Pace",
				hr: "Theo Nhịp tim",
				elev: "Theo Độ cao",
			},
			legendSlowFast: "Chậm → Nhanh",
			legendLowHigh: "Thấp → Cao",
			loading: "Đang tải bản đồ tuyến đường từ Strava…",
			emptyPoints:
				"Hoạt động này không có dữ liệu tuyến đường GPS (ví dụ: chạy trên máy hoặc trong nhà).",
			quotaHigh:
				"Hệ thống đang tạm giới hạn tải bản đồ chi tiết do lượng truy cập Strava tăng cao. Vui lòng thử lại sau ít phút.",
			unavailable: "Không tải được dữ liệu tuyến đường từ Strava lúc này.",
			stravaNote:
				"Bản đồ và thông số cảm biến hiển thị trực tiếp từ Strava cho chính bạn và Ban Tổ Chức, không lưu trữ lộ trình riêng tư.",
		},
		charts: {
			title: "Biểu đồ phân tích chi tiết",
			legacyTitle: "Biểu đồ theo từng km",
			xAxisDistance: "Theo km",
			xAxisTime: "Theo thời gian",
			scrubberHint:
				"Di chuột hoặc chạm kéo trên từng biểu đồ để xem thông số tức thời ngay tại điểm đó & vị trí tương ứng trên bản đồ.",
			pausedBadge: "Đang dừng",
			statsSummary: (minText: string, avgText: string, maxText: string) =>
				`Thấp: ${minText} · TB: ${avgText} · Cao: ${maxText}`,
			paceStatsSummary: (slowText: string, avgText: string, fastText: string) =>
				`Chậm: ${slowText} · TB: ${avgText} · Nhanh: ${fastText}`,
			paceTitle: "Pace & GAP (/km)",
			paceLegend: "Pace thực",
			gapLegend: "GAP (đường bằng)",
			paceAriaLabel: "Biểu đồ pace và GAP theo hành trình",
			hrTitle: "Nhịp tim (bpm)",
			hrAriaLabel: "Biểu đồ nhịp tim liên tục",
			elevTitle: "Độ cao (m) & Độ dốc (%)",
			elevAriaLabel: "Biểu đồ độ cao và độ dốc",
			cadenceTitle: "Guồng chân (spm) & Sải chân",
			cadenceAriaLabel: "Biểu đồ cadence liên tục",
			wattsTitle: "Công suất (W)",
			wattsAriaLabel: "Biểu đồ công suất liên tục",
			tempTitle: "Nhiệt độ thiết bị (°C)",
			tempAriaLabel: "Biểu đồ nhiệt độ cảm biến",
			tooltip: {
				pace: "Pace",
				gap: "GAP",
				hr: "Nhịp tim",
				elev: "Độ cao",
				grade: "Độ dốc",
				cadence: "Cadence",
				stride: "Sải chân",
				watts: "Công suất",
				temp: "Nhiệt độ",
			},
		},
		segments: {
			splitsTab: "Từng km",
			lapsTab: (count: number) => `Vòng bấm đồng hồ (${count})`,
			bestEffortsTab: (count: number) => `Thành tích tốt nhất (${count})`,
		},
		splits: {
			title: "Chi tiết từng km",
			colKm: "Km",
			colDistance: "Cự ly",
			colTime: "Thời gian",
			colPace: "Pace",
			colGap: "GAP",
			colVisual: "Nhịp độ",
			colElev: "±Độ cao",
			colHr: "Nhịp tim",
			colCadence: "Cadence",
			colWatts: "Công suất",
		},
		laps: {
			title: "Vòng bấm đồng hồ",
			colLap: "Vòng",
			colDistance: "Cự ly",
			colMovingTime: "Di chuyển",
			colElapsedTime: "Tổng TG",
			colPace: "Pace TB",
			colMaxPace: "Pace đỉnh",
			colElev: "+Độ cao",
			colHr: "HR TB / Max",
			colCadence: "Cadence",
			colWatts: "Công suất",
			defaultLapName: (idx: number) => `Vòng ${idx}`,
		},
		bestEfforts: {
			title: "Thành tích tốt nhất trong buổi",
			colEffort: "Cự ly chuẩn",
			colTime: "Thành tích",
			colPace: "Pace TB",
			colPr: "Kỷ lục Strava",
			prGold: "PR #1",
			prSilver: "PR #2",
			prBronze: "PR #3",
		},
		scoring: {
			title: "Kết quả chấm điểm",
			unscoredNote:
				"Hoạt động này chưa có kết quả chấm điểm cho sự kiện đang chọn.",
			countedKmLabel: "Cự ly tính điểm",
			multiplierLabel: "Hệ số áp dụng",
			pointsKmLabel: "Km điểm ghi nhận",
			reasonsHeading: "Ghi chú kết quả chấm",
			reasonKindLabels: {
				reject: "Không hợp lệ",
				review: "Cần đối soát",
				duplicate: "Trùng lặp",
				info: "Ghi chú",
			},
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
			elapsedLabel: "Tổng thời gian",
			stoppedLabel: "Thời gian dừng",
			gearLabel: "Thiết bị / Giày",
			polylineHashLabel: "Mã đối chiếu lộ trình",
			streamHashLabel: "Mã đối chiếu hành trình",
			metricsHeading: "Chỉ số kiểm tra chi tiết",
			metricLabels: {
				peak_speed_kmh: "Tốc độ đỉnh (km/h)",
				peak_speed_60s: "Tốc độ đỉnh 60 giây (km/h)",
				cadence_zero_pct: "Tỷ lệ thiếu nhịp bước (%)",
				stopped_pct: "Tỷ lệ thời gian dừng (%)",
				hr_speed_corr: "Tương quan nhịp tim - tốc độ",
				gps_jump_count: "Số điểm GPS nhảy bất thường",
				high_speed_share: "Tỷ lệ đoạn tốc độ cao",
				speed_cv: "Độ biến thiên tốc độ",
			} as Readonly<Record<string, string>>,
			approveCta: "Duyệt hợp lệ",
			rejectCta: "Từ chối",
			resetOverrideCta: "Khôi phục tự động",
			approvedDecisionBadge: "Đã duyệt hợp lệ",
			rejectedDecisionBadge: "Đã từ chối thủ công",
			changeDecisionCta: "Đổi quyết định",
			cancelChangeCta: "Đóng",
			overrideDialog: {
				approveTitle: "Xác nhận duyệt hợp lệ hoạt động",
				rejectTitle: "Xác nhận từ chối hoạt động",
				resetTitle: "Khôi phục kết quả chấm tự động",
				description:
					"Quyết định của Ban Tổ Chức sẽ được lưu vào nhật ký quyết định và cập nhật Bảng xếp hạng ngay lập tức.",
				reasonLabel: "Lý do quyết định (tối thiểu 10 ký tự)",
				reasonPlaceholder:
					"Nhập rõ căn cứ đối chiếu (vd: đã kiểm tra đồng hồ gốc / phát hiện đi phương tiện cơ giới)...",
				reasonError: "Vui lòng nhập lý do tối thiểu 10 ký tự.",
				cancel: "Huỷ",
				confirmApprove: "Xác nhận duyệt hợp lệ",
				confirmReject: "Xác nhận từ chối",
				confirmReset: "Xác nhận khôi phục",
				submitting: "Đang lưu…",
				successApproveToast: "Đã duyệt hợp lệ hoạt động.",
				successRejectToast: "Đã từ chối hoạt động.",
				successResetToast: "Đã khôi phục kết quả chấm tự động.",
				errorDefault: "Không thể lưu quyết định ghi đè. Vui lòng thử lại.",
			},
		},
		attributionNote: "Dữ liệu hoạt động đồng bộ từ Strava",
	},
} as const;
