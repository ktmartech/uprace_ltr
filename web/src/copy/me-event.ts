/**
 * Chuỗi giao diện cho tab Tiến độ của tôi, Nhật ký của tôi, Đổi đội và trang `/events/:slug/me` (T3.12c).
 * Tách module riêng trong `web/src/copy/` để các luồng song song Wave 5 không xung đột `web/src/copy.ts`.
 */

const HASH_PREFIX = "#";

export const meEventCopy = {
	common: {
		loading: "Đang tải tiến độ cá nhân…",
		loadFailed: "Không tải được dữ liệu. Vui lòng thử lại.",
		retry: "Thử lại",
	},
	guestGate: {
		heading: "Đăng nhập thành viên CLB để xem tiến độ cá nhân",
		description:
			"Tuân thủ chính sách Strava API: Tiến độ và nhật ký hoạt động chỉ hiển thị cho thành viên CLB đã xác thực và đồng ý chia sẻ.",
	},
	consentGate: {
		heading: "Cần xác nhận chia sẻ số liệu nội bộ CLB",
		description:
			"Vui lòng xem và đồng ý quy tắc chia sẻ số liệu tổng hợp trong CLB để mở tiến độ và nhật ký hoạt động.",
		openButton: "Xem và đồng ý",
	},
	notJoined: {
		heading: "Bạn chưa tham gia sự kiện này",
		description:
			"Tham gia giải để hệ thống tự động đồng bộ và chấm điểm các hoạt động chạy bộ từ Strava của bạn.",
		cta: "Tham gia sự kiện",
		closedNote: "Sự kiện hiện đã đóng đăng ký mới.",
	},
	blocked: {
		heading: (eventName: string) =>
			`Tài khoản của bạn đang bị loại khỏi xếp hạng giải “${eventName}”`,
		reasonPrefix: "Lý do công khai:",
		defaultReason: "Vi phạm thể lệ giải",
		expiresPrefix: "Hiệu lực đến:",
		scopeNote: "Phạm vi áp dụng: Sự kiện này.",
	},
	kpi: {
		totalKm: "Km thực hợp lệ",
		pointsKm: "Km điểm",
		validDays: "Ngày hợp lệ",
		rank: "Hạng cá nhân",
		reviewActivities: "Chờ duyệt",
		kmUnit: " km",
		activitiesUnit: " bài",
		unranked: "—",
		rankFormat: (rank: number) => `${HASH_PREFIX}${rank}`,
	},
	progress: {
		cardTitle: "Tiến độ hoàn thành của bạn",
		finishedBadge: "Hoàn thành mục tiêu",
		currentTeamPrefix: "Đội hiện tại:",
		noTeam: "Chưa chọn đội",
		provisionalRankPrefix: "Hạng cá nhân tạm tính:",
		blockedRankText: "— (Đang bị chặn)",
		changeTeamButton: "Đổi đội",
		selectTeamButton: "Chọn đội",
		backfillPending: "Đang chờ đồng bộ lịch sử hoạt động từ Strava…",
		backfillRunning: "Đang quét và chấm điểm hoạt động lịch sử từ Strava…",
		backfillFailed:
			"Đồng bộ lịch sử tạm gián đoạn — hệ thống sẽ tự thử lại trong chu kỳ kế tiếp.",
		kmLabelTotal: "Quãng đường thực hợp lệ",
		kmLabelPoints: "Quãng đường điểm tích luỹ",
		kmPointsSubtext: (pointsKm: string) => `Điểm hệ số: ${pointsKm} km`,
		kmActualSubtext: (totalKm: string) => `Km thực: ${totalKm} km`,
		kmTargetUnit: "km",
		kmAriaLabel: "Tiến độ quãng đường hoàn thành",
		daysLabel: "Số ngày có hoạt động hợp lệ",
		daysUnit: "ngày",
		daysRemainingNote: (remaining: number) => `(Còn thiếu ${remaining} ngày)`,
		daysCompletedNote: "(Đã đủ ngày)",
		daysAriaLabel: "Tiến độ số ngày hoạt động hợp lệ",
		openLogButton: "Xem nhật ký hoạt động & kết quả chấm",
	},
	chart: {
		heading: "Biểu đồ km hợp lệ 14 ngày gần nhất",
		sundayLegend: "Chủ nhật",
		weekdayLegend: "Ngày thường",
		ariaLabel: "Biểu đồ km theo ngày",
		barLabel: (ddMm: string, km: string, isSunday: boolean) =>
			`Ngày ${ddMm}: ${km} km${isSunday ? " (CN)" : ""}`,
		empty: "Chưa có dữ liệu 14 ngày gần nhất.",
	},
	sidebar: {
		summaryTitle: "Thông tin sự kiện",
		timeRangeLabel: "Thời gian diễn ra",
		participantsLabel: "Vận động viên tham gia",
		participantsValue: (count: number) => `${count} VĐV`,
		totalEventKmLabel: "Tổng km tích luỹ giải",
		totalEventKmValue: (km: string) => `${km} km`,
		rulesLabel: "Tóm tắt thể lệ",
		syncSecurityTitle: "Đồng bộ & Bảo mật dữ liệu",
		webhookLead: "Đồng bộ tự động:",
		webhookValue: "Tự động cập nhật thời gian thực",
		privacyNote:
			"Chỉ hiển thị tổng km & số ngày cho thành viên khác; ẩn bản đồ, nhịp tim và giờ chạy riêng tư",
		timezonePrefix: "Múi giờ:",
	},
	changeTeam: {
		title: "Chọn / Đổi đội thi đấu",
		description:
			"Vận động viên thuộc tối đa 1 đội trong mỗi sự kiện trước thời điểm khoá đội.",
		lockDeadline: (formatted: string) => `Hạn khoá đổi đội: ${formatted}`,
		teamFieldLabel: "Đội trong giải",
		optionWithCaptain: (name: string, captain: string) =>
			`${name} (Đội trưởng: ${captain})`,
		captainLabel: "Đội trưởng:",
		noCaptain: "Chưa phân công",
		memberCountLabel: (count: number) => `${count} thành viên`,
		noTeams: "Sự kiện hiện chưa có đội thi đấu để chọn.",
		cancel: "Huỷ",
		submit: "Lưu đội thi đấu",
		submitting: "Đang lưu…",
		successToast: (teamName: string) => `Đã cập nhật đội thi đấu: ${teamName}`,
		errors: {
			TEAM_LOCKED: "Đã quá thời hạn khoá đội, bạn không thể đổi đội thi đấu.",
			BLOCKED:
				"Tài khoản đang bị chặn trong sự kiện này nên không thể đổi đội.",
			VALIDATION_ERROR: "Lựa chọn đội không hợp lệ. Vui lòng kiểm tra lại.",
			default: "Không lưu được đội thi đấu. Vui lòng thử lại.",
		},
	},
	log: {
		loading: "Đang tải nhật ký hoạt động…",
		panelTitle: "Nhật ký hoạt động & Kết quả chấm hợp lệ",
		filterAriaLabel: "Lọc trạng thái hoạt động",
		filters: {
			all: "Tất cả",
			valid: "Hợp lệ",
			review: "Chờ duyệt",
			rejected: "Loại / Trùng",
		},
		searchPlaceholder: "Tìm thiết bị, ngày, mã lỗi, #ID...",
		searchAriaLabel: "Tìm kiếm hoạt động của tôi",
		sortLabel: "Sắp xếp:",
		sorts: {
			newest: "Mới nhất trước",
			points_desc: "Km điểm cao nhất",
			dist_desc: "Cự ly thực dài nhất",
		},
		columns: {
			timeAndDevice: "Thời gian & Thiết bị",
			distance: "Cự ly thực",
			pace: "Pace TB",
			points: "Km điểm",
			statusAndReason: "Trạng thái & Lý do chấm",
			actions: "Thao tác",
		},
		sundayBadge: "CN",
		sundayTitle: "Hoạt động ngày Chủ nhật",
		privateBadge: "Hoạt động riêng tư",
		unknownDevice: "Thiết bị không rõ",
		activityId: (id: number) => `${HASH_PREFIX}${id}`,
		countedSublabel: (km: string) => `Tính: ${km} km`,
		multiplierBadge: (mult: string) => `×${mult}`,
		paceSuffix: "/km",
		paceDash: "—",
		pointsZero: "0.0 km",
		pointsPositive: (km: string) => `+${km} km`,
		distanceValue: (km: string) => `${km} km`,
		status: {
			valid: "Hợp lệ",
			review: "Cần duyệt",
			duplicate: "Trùng lặp",
			rejected: "Loại bỏ",
			blocked: "Không tính",
		},
		defaultValidReason: "Đạt đầy đủ điều kiện thể lệ sự kiện.",
		overridePrefix: "Ghi đè BTC:",
		viewOnStrava: "View on Strava",
		viewOnStravaTitle: "Xem hoạt động gốc trên Strava",
		emptyNoActivitiesTitle: "Chưa có hoạt động nào trong sự kiện này",
		emptyNoActivitiesHint:
			"Các buổi chạy trên Strava trong khung giờ diễn ra giải sẽ tự động xuất hiện sau khi đồng bộ.",
		emptyFilteredTitle: "Không tìm thấy hoạt động phù hợp",
		emptyFilteredHint:
			"Thử xoá từ khoá tìm kiếm hoặc chuyển sang bộ lọc Tất cả.",
		resetFilters: "Xoá bộ lọc",
		showingCount: (count: number) => `Hiển thị ${count} hoạt động`,
		loadMore: "Tải thêm hoạt động",
		loadingMore: "Đang tải thêm…",
	},
	page: {
		backToEvent: "Quay lại sự kiện",
		backToEventsList: "Về danh sách sự kiện",
		notFound: "Không tìm thấy sự kiện hoặc sự kiện chưa mở công khai.",
		viewAriaLabel: "Chế độ xem cá nhân",
		views: {
			progress: "Tiến độ của tôi",
			log: "Nhật ký của tôi",
		},
		statusLabels: {
			draft: "Bản nháp",
			upcoming: "Sắp diễn ra",
			running: "Đang diễn ra",
			grace: "Gia hạn đồng bộ",
			awaiting_finalize: "Chờ chốt kết quả",
			finalized: "Đã chốt kết quả",
		},
	},
} as const;
