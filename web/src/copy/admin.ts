import type { LeaderboardVisibility } from "@shared/primitives";
import type {
	AdminEventDisplayStatus,
	AdminEventsTab,
	AuditAction,
	BlockReasonCode,
	BoardFormat,
	BoardSexFilter,
	SuspicionLevel,
	SuspicionReviewStatus,
} from "@/lib/admin-api";
import { ApiError } from "@/lib/api";

/**
 * Chuỗi giao diện tiếng Việt tập trung cho toàn bộ phân hệ Quản trị Ban Tổ Chức (Sprint 4 T4.14 + T4.4, rule 11 §i18n).
 * Tuyệt đối không lộ thuật ngữ hạ tầng nội bộ.
 */
export const adminCopy = {
	common: {
		cancel: "Huỷ",
		close: "Đóng",
		confirm: "Xác nhận",
		submitting: "Đang xử lý...",
		saving: "Đang lưu...",
		loading: "Đang tải dữ liệu quản trị...",
		loadFailed: "Không thể tải dữ liệu. Vui lòng thử lại sau.",
		loadMore: "Xem thêm",
		loadingMore: "Đang tải thêm...",
		dash: "—",
		kmUnit: "km",
		athleteUnit: "VĐV",
		boardUnit: "bảng",
		dayUnit: "ngày",
		hourUnit: "giờ",
		meterUnit: "m",
		pointsUnit: "điểm",
		viewOnStrava: "Xem trên Strava",
		noTeam: "Cá nhân",
	},
	errors: {
		REASON_REQUIRED: "Lý do bắt buộc tối thiểu 10 ký tự.",
		APPEAL_SAME_ADMIN:
			"Quy tắc 2 quản trị viên: Quản trị viên đã ban hành lệnh chặn không được tự xử lý kháng nghị của chính quyết định đó.",
		EVENT_FINALIZED:
			"Sự kiện đã chốt kết quả cuối cùng. Vui lòng mở khoá giải trước khi thay đổi.",
		EVENT_NOT_FINALIZABLE:
			"Chỉ có thể chốt giải khi sự kiện đã kết thúc thời gian ân hạn (trạng thái chờ chốt giải).",
		REVIEW_QUEUE_NOT_EMPTY:
			"Không thể chốt giải khi vẫn còn hoạt động chờ duyệt chưa xử lý.",
		EVENT_LOCKED:
			"Sự kiện đang bị khoá tạm thời. Vui lòng mở khoá sự kiện trước khi thực hiện thao tác này.",
		EVENT_ENDED:
			"Sự kiện đã kết thúc nên không thể thực hiện thao tác thay đổi vòng đời này.",
		ALREADY_BLOCKED:
			"Vận động viên này đã có lệnh chặn đang hiệu lực trong cùng phạm vi.",
		BOARD_HAS_PARTICIPANTS:
			"Không thể xoá hoặc đổi hình thức/giới tính của bảng hay đội đã có vận động viên tham gia sau khi giải bắt đầu.",
		RESYNC_TOO_SOON:
			"Vừa yêu cầu đồng bộ lại gần đây. Vui lòng đợi ít phút trước khi thực hiện lại.",
		STRAVA_REAUTH_REQUIRED:
			"Vận động viên chưa kết nối hoặc đã hết hạn uỷ quyền Strava, cần kết nối Strava lại.",
		VALIDATION_ERROR:
			"Dữ liệu gửi lên chưa hợp lệ. Vui lòng kiểm tra lại các trường thông tin.",
		HAS_OVERRIDES:
			"Không thể gỡ: vận động viên này có quyết định duyệt tay của BTC và giải đã bắt đầu. Hãy dùng Chặn nếu muốn loại khỏi xếp hạng.",
		LAST_ADMIN: "Hệ thống phải luôn có ít nhất 2 quản trị viên.",
		OWNER_PROTECTED:
			"Không thể thu hồi quyền hoặc chặn tài khoản Chủ hệ thống.",
		TARGET_BLOCKED:
			"Người này đang bị chặn. Hãy gỡ chặn trước khi bổ nhiệm làm quản trị viên.",
		SELF_BLOCK: "Bạn không thể tự chặn chính mình.",
		ADMIN_PROTECTED:
			"Không thể chặn quản trị viên. Chủ hệ thống cần thu hồi quyền quản trị trước.",
		ROLE_UNCHANGED: "Người này đã ở đúng vai trò đó. Hãy tải lại danh sách.",
		FORBIDDEN: "Tài khoản hiện tại không có quyền thực hiện thao tác quản trị.",
		NOT_FOUND: "Không tìm thấy dữ liệu đối tượng cần thao tác.",
		default: "Không thể hoàn tất thao tác. Vui lòng thử lại.",
	},
	guard: {
		forbiddenHeading: "Không có quyền truy cập",
		forbiddenDescription:
			"Khu vực quản trị chỉ dành cho thành viên Ban Tổ Chức được phân quyền.",
		backToEventsCta: "Quay về danh sách sự kiện",
	},
	navBadge: {
		ariaLabel: (count: number) => `${count} việc cần xử lý`,
	},
	organizerSidebar: {
		heading: "Bảng điều khiển Ban Tổ Chức",
		manageAllEvents: "Quản lý sự kiện",
		pendingTotal: (count: number) => `${count} việc cần xử lý`,
		nothingPending: "Không có việc chờ",
		reviewIdle: "Không có bài chờ duyệt",
		reviewPending: (count: number) => `${count} bài chờ duyệt`,
		suspectsIdle: "Chưa có VĐV cần xem",
		suspectsPending: (count: number) => `${count} VĐV cần xem`,
		appealsIdle: "Không có kháng nghị mở",
		appealsPending: (count: number) => `${count} kháng nghị chờ xử lý`,
		reconciliationHint: "So km Strava với km được tính",
		setupLabel: "Thiết lập",
		members: "Thành viên",
		loadFailed: "Không tải được công cụ quản trị.",
		retry: "Thử lại",
		editEvent: "Chỉnh sửa thông tin",
		reviewQueue: "Duyệt hoạt động",
		reconciliation: "Đối soát km VĐV",
		suspects: "Giám sát nghi vấn",
		blocksAppeals: "Chặn & kháng nghị",
		boards: (count: number) => `Bảng thi đấu (${count})`,
		rules: "Cấu hình luật",
	},
	decisionDialog: {
		consequencesHeading: "Việc này sẽ xảy ra",
		presetsLabel: "Gợi ý lý do nhanh:",
		reasonLabel: (minLength: number) =>
			`Lý do quyết định (bắt buộc, tối thiểu ${minLength} ký tự, lưu vào nhật ký quyết định)`,
		reasonPlaceholder:
			"Nêu rõ căn cứ cụ thể: số liệu đối chiếu, hoàn cảnh hoạt động, kết luận của Ban Tổ Chức...",
		charCounter: (current: number, minLength: number) =>
			`${current}/${minLength} ký tự tối thiểu`,
		errTooShort: (minLength: number) =>
			`Vui lòng nhập lý do tối thiểu ${minLength} ký tự.`,
		errTooLong: (maxLength: number) =>
			`Lý do không được vượt quá ${maxLength} ký tự.`,
		errControlChars: "Lý do không được chứa ký tự điều khiển không hợp lệ.",
	},
	statusLabels: {
		draft: "Bản nháp",
		upcoming: "Sắp diễn ra",
		running: "Đang diễn ra",
		grace: "Ân hạn đồng bộ",
		ended: "Đã kết thúc",
		blocked: "Đã khoá",
	} satisfies Record<AdminEventDisplayStatus, string>,
	lifecycleSubLabels: {
		awaitingFinalize: "Chờ chốt giải",
		finalized: "Đã chốt giải",
		endedEarly: "Kết thúc sớm",
	},
	visibilityLabels: {
		public: "Công khai",
		draft: "Nháp",
		locked: "Đang khoá",
		featuredBadge: "Nổi bật",
	},
	categories: {
		challenge: "Thử thách tích luỹ",
		team_battle: "Thi đấu đồng đội",
		distance: "Thi đấu cự ly",
	},
	manageEvents: {
		title: "Quản lý sự kiện",
		subtitle: (total: number, running: number) =>
			`${total} sự kiện · ${running} đang diễn ra`,
		createCta: "Tạo sự kiện",
		searchLabel: "Tìm kiếm theo tên hoặc định danh sự kiện",
		searchPlaceholder: "Tìm theo tên hoặc mã định danh sự kiện...",
		resetFilterCta: "Đặt lại bộ lọc",
		tabsAriaLabel: "Lọc danh sách sự kiện theo trạng thái",
		tabs: {
			all: "Tất cả",
			running: "Đang diễn ra",
			upcoming: "Sắp diễn ra",
			grace: "Ân hạn",
			ended: "Đã kết thúc",
			draft: "Bản nháp",
			blocked: "Đã khoá",
		} satisfies Record<AdminEventsTab, string>,
		columns: {
			event: "Sự kiện",
			schedule: "Thời gian",
			status: "Trạng thái & Hiển thị",
			metrics: "Quy mô",
			pending: "Việc chờ xử lý",
			actions: "Thao tác",
		},
		tableAriaLabel: "Danh sách sự kiện quản trị",
		emptyHeading: "Không tìm thấy sự kiện phù hợp",
		emptyDescription:
			"Thử thay đổi từ khoá tìm kiếm hoặc chuyển sang nhóm trạng thái khác.",
		pendingNone: "Không có",
		pendingTotalBadge: (total: number) => `${total} việc chờ`,
		pendingBreakdown: (review: number, suspects: number, appeals: number) =>
			`${review} duyệt · ${suspects} nghi vấn · ${appeals} kháng nghị`,
		metricsAthletes: (count: number) => `${count} VĐV`,
		metricsKmBoards: (kmText: string, boardsCount: number) =>
			`${kmText} km · ${boardsCount} bảng`,
		lockedReasonPrefix: "Lý do khoá:",
		actions: {
			edit: "Sửa sự kiện",
			rules: "Cấu hình luật",
			viewPublic: "Xem trang sự kiện",
			publish: "Công bố",
			unpublish: "Gỡ công bố",
			duplicate: "Nhân bản",
			block: "Khoá sự kiện",
			unblock: "Mở khoá sự kiện",
			endNow: "Kết thúc sớm",
		},
		toasts: {
			published: (name: string) => `Đã công bố sự kiện "${name}".`,
			unpublished: (name: string) =>
				`Đã chuyển "${name}" về trạng thái bản nháp.`,
			duplicated: (name: string) => `Đã tạo bản sao từ "${name}".`,
			blocked: (name: string) => `Đã khoá sự kiện "${name}".`,
			unblocked: (name: string) =>
				`Đã mở khoá và chấm lại điểm cho sự kiện "${name}".`,
			endedEarly: (name: string) => `Đã kết thúc sớm sự kiện "${name}".`,
		},
		dialogs: {
			blockTitle: (name: string) => `Khoá sự kiện "${name}"`,
			blockConsequences: [
				"Sự kiện ẩn khỏi trang công khai và danh sách nổi bật.",
				"Bảng xếp hạng tạm đóng băng; hoạt động mới từ Strava vẫn được lưu nhưng tạm dừng chấm điểm.",
				"Khi mở khoá lại, hệ thống sẽ tự động chấm bù toàn bộ hoạt động tồn đọng.",
			],
			blockPresets: [
				"Tạm khoá để rà soát thể lệ và cấu hình bảng thi đấu.",
				"Tạm dừng hiển thị để đối soát dữ liệu đồng bộ của vận động viên.",
				"Khoá sự kiện theo quyết định điều chỉnh lịch thi đấu của Ban Tổ Chức.",
			],
			blockConfirm: "Xác nhận khoá sự kiện",
			unblockTitle: (name: string) => `Mở khoá sự kiện "${name}"`,
			unblockConsequences: [
				"Sự kiện hiển thị trở lại theo trạng thái vòng đời hiện tại.",
				"Hệ thống tự động chấm bù toàn bộ hoạt động phát sinh trong thời gian khoá.",
				"Bảng xếp hạng được cập nhật trực tiếp sau khi chấm xong.",
			],
			unblockPresets: [
				"Đã hoàn tất đối soát thể lệ, mở lại sự kiện cho vận động viên.",
				"Đã xử lý xong sự cố dữ liệu, khôi phục hiển thị công khai.",
			],
			unblockConfirm: "Xác nhận mở khoá",
			endNowTitle: (name: string) => `Kết thúc sớm sự kiện "${name}"`,
			endNowConsequences: [
				"Thao tác một chiều, không thể hoàn tác thời điểm kết thúc về như cũ.",
				"Thời điểm kết thúc được đặt về ngay hiện tại và chuyển sang giai đoạn ân hạn đồng bộ.",
				"Nếu muốn tổ chức lại, Ban Tổ Chức cần dùng chức năng Nhân bản sự kiện.",
			],
			endNowPresets: [
				"Kết thúc sớm sự kiện theo thông báo điều chỉnh kế hoạch của CLB.",
				"Đóng cổng ghi nhận hoạt động mới để chuyển sang giai đoạn tổng kết giải.",
			],
			endNowConfirm: "Kết thúc sớm ngay",
		},
	},
	eventPage: {
		backToList: "Quản lý sự kiện",
		createHeading: "Tạo sự kiện mới",
		createSubtitle:
			"Thiết lập thông tin cơ bản, bảng thi đấu và bộ luật chấm điểm tự động.",
		editSubtitle:
			"Cấu hình thông tin, bảng thi đấu, luật chấm điểm và điều phối vận hành giải.",
		publishDraftCta: "Công bố sự kiện",
		publishingDraftCta: "Đang công bố...",
		viewPublicCta: "Xem trang công khai",
		finalizedNotice:
			"Sự kiện đã chốt kết quả cuối cùng: hoạt động mới không làm thay đổi bảng xếp hạng và không thể chỉnh sửa cấu hình khi chưa mở khoá giải.",
		lockedNotice: (reason: string | null) =>
			reason
				? `Sự kiện đang bị khoá: ${reason}`
				: "Sự kiện đang bị khoá tạm thời.",
		tabsAriaLabel: "Các phân mục quản trị sự kiện",
		tabs: {
			info: "Thông tin sự kiện",
			boards: "Bảng thi đấu",
			rules: "Cấu hình luật",
			review: "Duyệt hoạt động",
			reconciliation: "Đối soát",
			suspects: "Giám sát nghi vấn",
			blocks: "Chặn & kháng nghị",
			audit: "Nhật ký quyết định",
		},
		saveBar: {
			unsavedHint: "Có thay đổi chưa lưu trên biểu mẫu cấu hình.",
			readyHint:
				"Thông tin sự kiện, bảng thi đấu và luật chấm điểm được kiểm tra đồng bộ khi lưu.",
			createDraftCta: "Tạo sự kiện",
			createAndPublishCta: "Tạo & Công bố",
			saveChangesCta: "Lưu thay đổi",
		},
		toasts: {
			created: "Đã tạo sự kiện mới thành công.",
			createdAndPublished: "Đã tạo và công bố sự kiện thành công.",
			saved: "Đã lưu cấu hình sự kiện, bảng thi đấu và luật chấm điểm.",
			published: "Đã công bố sự kiện thành công.",
		},
	},
	opsHeader: {
		reevaluateCta: "Chấm lại toàn giải",
		exportCsvCta: "Xuất CSV",
		exportCsvOptionsAriaLabel: "Tuỳ chọn chế độ xuất CSV",
		exportActualLabel: "Ô ngày theo Km thực hợp lệ",
		exportActualHint: "Mặc định · Kèm cột Tổng km thực & Tổng km điểm",
		exportPointsLabel: "Ô ngày theo Km điểm (hệ số)",
		exportPointsHint: "Đã nhân hệ số (vd Chủ nhật ×2) · Kèm cột Tổng km",
		finalizeCta: "Chốt giải",
		unfinalizeCta: "Mở khoá giải",
		healthAriaLabel: "Chỉ số sức khoẻ vận hành hệ thống",
		webhookLabel: "Đồng bộ tự động",
		webhookValue: (pending: number, failed: number) =>
			`${pending} đang xử lý · ${failed} lỗi`,
		webhookOkSub: "Tiếp nhận tự động ổn định",
		webhookWarnSub: "Có hoạt động lỗi cần theo dõi",
		quotaLabel: "Hạn mức kết nối Strava",
		quotaValue: (u15: number, l15: number, uDay: number, lDay: number) =>
			`${u15}/${l15} (15p) · ${uDay}/${lDay} (ngày)`,
		quotaEmpty: "Chưa phát sinh lượt kết nối",
		quotaSub: "Tự động điều tiết an toàn ở ngưỡng 80%",
		cronLabel: "Quét đối soát định kỳ",
		cronOk: "Hoạt động bình thường",
		cronStale: (count: number) => `Cảnh báo: ${count} lịch quét bị trễ`,
		cronSub: (reauthCount: number) =>
			reauthCount > 0
				? `${reauthCount} VĐV cần kết nối lại Strava`
				: "Tất cả kết nối hoạt động tốt",
		eventOpsLabel: "Tình trạng sự kiện",
		eventOpsValue: (review: number, suspects: number, appeals: number) =>
			`${review} chờ duyệt · ${suspects} nghi vấn · ${appeals} kháng nghị`,
		eventOpsSub: (participants: number, kmText: string) =>
			`${participants} VĐV · Tổng ${kmText} km hợp lệ`,
		dialogs: {
			reevaluateTitle: (name: string) => `Chấm lại toàn giải "${name}"`,
			reevaluateConsequences: [
				"Chạy lại bộ luật chấm điểm cho toàn bộ vận động viên tham gia sự kiện.",
				"Các quyết định ghi đè thủ công trước đó của Ban Tổ Chức luôn được giữ nguyên.",
				"Cập nhật lại bảng xếp hạng và điểm nghi vấn sau khi hoàn tất.",
			],
			reevaluatePresets: [
				"Chấm lại toàn giải để đồng bộ số liệu kiểm tra định kỳ.",
				"Đối soát lại tổng quãng đường trước khi xét hoàn thành giải.",
			],
			reevaluateConfirm: "Bắt đầu chấm lại",
			reevaluateToast: (count: number) =>
				`Đã chấm lại điểm cho ${count} vận động viên.`,
			finalizeTitle: (name: string) => `Chốt kết quả giải "${name}"`,
			finalizeAppealsWarning: (appealsCount: number) =>
				`Lưu ý: Đang còn ${appealsCount} đơn kháng nghị mở chưa xử lý. Vui lòng cân nhắc giải quyết trước khi chốt kết quả cuối cùng.`,
			finalizeGraceWarning:
				"Lưu ý: Sự kiện vẫn đang trong thời gian ân hạn đồng bộ. Hệ thống chỉ cho phép chốt khi đã sang trạng thái chờ chốt giải và không còn hoạt động chờ duyệt.",
			finalizeConsequences: [
				"Đóng băng bảng xếp hạng chính thức; hoạt động đồng bộ muộn sau thời điểm này không làm thay đổi kết quả.",
				"Khoá chỉnh sửa cấu hình luật, bảng thi đấu và danh sách chặn của sự kiện.",
				"Có thể xuất tệp CSV kết quả chính thức để trao giải.",
			],
			finalizePresets: [
				"Đã hết thời gian ân hạn và hoàn tất duyệt mọi hoạt động, chốt kết quả chính thức.",
				"Ban Tổ Chức đã đối soát đầy đủ bảng xếp hạng cá nhân và đồng đội, xác nhận chốt giải.",
			],
			finalizeConfirm: "Xác nhận chốt giải",
			finalizeToast: "Đã chốt kết quả sự kiện thành công.",
			unfinalizeTitle: (name: string) => `Mở khoá giải "${name}"`,
			unfinalizeConsequences: [
				"Đưa sự kiện về trạng thái chờ chốt giải; kết quả đã công bố có thể thay đổi.",
				"Cho phép duyệt bổ sung hoạt động, xử lý kháng nghị và chấm lại điểm toàn giải.",
				"Mọi thay đổi được lưu vết đầy đủ trong nhật ký quyết định.",
			],
			unfinalizePresets: [
				"Mở khoá giải để xử lý bổ sung khiếu nại hợp lệ của vận động viên.",
				"Mở khoá giải để điều chỉnh sai sót đối soát trước khi công bố bản cuối.",
			],
			unfinalizeConfirm: "Mở khoá giải",
			unfinalizeToast: "Đã mở khoá giải và cập nhật lại điểm.",
		},
	},
	cover: {
		title: "Ảnh sự kiện",
		help: "Tỉ lệ 16:9. Ảnh được lưu ngay sau khi bạn cắt xong.",
		helpCreate: "Tỉ lệ 16:9. Ảnh được tải lên khi bạn lưu sự kiện.",
		empty: "Chưa có ảnh — đang dùng hình mặc định theo loại sự kiện.",
		previewAlt: "Ảnh sự kiện hiện tại",
		choose: "Chọn ảnh",
		replace: "Đổi ảnh",
		remove: "Gỡ ảnh",
		invalidFile: "Chỉ nhận ảnh JPG, PNG hoặc WebP, tối đa 15 MB.",
		cropTitle: "Cắt ảnh sự kiện",
		cropHelp: "Kéo ảnh hoặc dùng phím mũi tên để chọn vùng hiển thị.",
		canvasLabel: "Vùng cắt ảnh 16:9",
		zoomLabel: "Phóng to",
		exportFailed: "Không nén được ảnh này. Hãy thử ảnh khác.",
		cancel: "Huỷ",
		confirm: "Dùng ảnh này",
		saved: "Đã cập nhật ảnh sự kiện.",
		removed: "Đã gỡ ảnh sự kiện.",
		uploadAfterCreateFailed:
			"Sự kiện đã tạo nhưng chưa tải được ảnh. Hãy chọn lại ảnh.",
	},

	infoTab: {
		basicCardTitle: "Thông tin cơ bản",
		nameLabel: "Tên sự kiện",
		namePlaceholder: "VD: Thử thách Giữ Lửa Đường Dài Tháng 12",
		nameHelp: "Từ 5 đến 120 ký tự.",
		slugLabel: "Định danh đường dẫn (chỉ đọc)",
		slugCreateNotice:
			"Hệ thống tự động sinh mã định danh duy nhất từ tên sự kiện khi tạo mới và giữ cố định vĩnh viễn để bảo toàn liên kết chia sẻ.",
		slugEditHelp:
			"Định danh cố định, không thay đổi kể cả khi đổi tên sự kiện.",
		categoryLabel: "Thể loại giải",
		descriptionLabel: "Mô tả & thể lệ tóm tắt",
		descriptionPlaceholder:
			"Giới thiệu mục tiêu giải chạy, đối tượng tham gia, cơ cấu khen thưởng...",
		scheduleCardTitle: "Thời gian & Bộ môn hợp lệ",
		startDateLabel: "Ngày bắt đầu (00:00)",
		endDateLabel: "Ngày kết thúc (23:59)",
		regOpenDateLabel: "Ngày mở đăng ký (00:00, tuỳ chọn)",
		regOpenDateHelp: "Để trống = mở trước ngày bắt đầu 7 ngày.",
		teamLockDateLabel: "Hạn khoá đổi đội (23:59, tuỳ chọn)",
		teamLockDateHelp: "Để trống = không giới hạn thời điểm khoá đổi đội.",
		graceHoursLabel: "Thời gian ân hạn đồng bộ (giờ)",
		graceHoursHelp: "Từ 0 đến 720 giờ sau khi kết thúc (mặc định 72 giờ).",
		timezoneLabel: "Múi giờ sự kiện",
		timezones: [
			{
				value: "Asia/Ho_Chi_Minh",
				label: "Giờ Việt Nam (GMT+7)",
			},
			{ value: "Asia/Bangkok", label: "Thái Lan / Bangkok (GMT+7)" },
			{ value: "Asia/Singapore", label: "Singapore (GMT+8)" },
			{ value: "Asia/Tokyo", label: "Nhật Bản / Tokyo (GMT+9)" },
			{ value: "UTC", label: "Giờ quốc tế (GMT+0)" },
		],
		sportsLabel: "Bộ môn hợp lệ (chọn ít nhất 1 bộ môn)",
		sportChips: [
			{ value: "Run", label: "Chạy bộ đường bằng" },
			{ value: "TrailRun", label: "Chạy địa hình (Trail)" },
			{ value: "VirtualRun", label: "Chạy ảo / Máy chạy" },
			{ value: "Walk", label: "Đi bộ" },
			{ value: "Hike", label: "Đi bộ đường dài" },
		],
		visibilityCardTitle: "Hiển thị & Công bố",
		publishCreateLabel: "Công bố ngay sau khi tạo",
		publishCreateHelp:
			"Tắt = lưu ở trạng thái bản nháp, chỉ Ban Tổ Chức nhìn thấy.",
		publishEditLabel: "Hiển thị công khai cho thành viên",
		publishEditHelp: "Cho phép thành viên CLB xem và tham gia sự kiện.",
		publishLockedHelp:
			"Không thể tắt/bật trạng thái công bố khi sự kiện đã bắt đầu diễn ra, đã kết thúc hoặc đang bị khoá.",
		featuredLabel: "Sự kiện nổi bật",
		featuredHelp: "Ưu tiên hiển thị ở đầu trang danh sách sự kiện khi công bố.",
		validation: {
			nameMin: "Tên sự kiện phải có ít nhất 5 ký tự.",
			nameMax: "Tên sự kiện không được vượt quá 120 ký tự.",
			startDateRequired: "Vui lòng chọn ngày bắt đầu hợp lệ.",
			endDateRequired: "Vui lòng chọn ngày kết thúc hợp lệ.",
			endBeforeStart: "Ngày kết thúc phải cùng ngày hoặc sau ngày bắt đầu.",
			regDateInvalid: "Ngày mở đăng ký không hợp lệ.",
			teamLockDateInvalid: "Hạn khoá đổi đội không hợp lệ.",
			graceHoursInvalid: "Thời gian ân hạn phải là số nguyên từ 0 đến 720 giờ.",
			timezoneInvalid: "Múi giờ không hợp lệ.",
			sportsMin: "Vui lòng chọn ít nhất 1 bộ môn hợp lệ.",
		},
	},
	boardsTab: {
		heading: "Bảng thi đấu",
		description:
			"Mỗi bảng tương ứng một bảng xếp hạng riêng (cá nhân theo giới tính, đồng đội hoặc bảng chung). Vận động viên được tự động xếp bảng theo hồ sơ và đội đã chọn.",
		addBoardCta: "Thêm bảng thi đấu",
		removeBoardCta: "Bỏ bảng này",
		removeBoardMinHint: "Sự kiện cần tối thiểu 1 bảng thi đấu.",
		removeBoardLockedHint:
			"Không thể bỏ bảng đã có vận động viên khi giải đã bắt đầu.",
		boardCardTitle: (index: number) => `Bảng #${index + 1}`,
		participantsBadge: (count: number) => `${count} VĐV`,
		nameLabel: "Tên bảng thi đấu",
		namePlaceholder: "VD: Bảng chung toàn CLB",
		formatLabel: "Hình thức thi đấu",
		formats: {
			open: "Cá nhân mở rộng (Bảng chung)",
			individual: "Cá nhân",
			team: "Đồng đội",
		} satisfies Record<BoardFormat, string>,
		sexFilterLabel: "Lọc giới tính",
		sexFilters: {
			all: "Tất cả giới tính",
			M: "Nam",
			F: "Nữ",
		} satisfies Record<BoardSexFilter, string>,
		goalKmLabel: "Mục tiêu hoàn thành (km)",
		goalKmTeamPlaceholder: "Bắt buộc > 0 (VD: 800)",
		goalKmOptionalPlaceholder: "Để trống = theo luật chung",
		goalDaysLabel: "Số ngày hợp lệ tối thiểu",
		goalDaysPlaceholder: "Để trống = theo luật chung",
		teamBoardHelp:
			"Bảng đồng đội luôn áp dụng cho tất cả giới tính, bắt buộc đặt mục tiêu km tổng đội (> 0) và yêu cầu tối thiểu 2 đội thi đấu.",
		individualBoardHelp:
			"Để trống mục tiêu km hoặc số ngày nếu muốn dùng ngưỡng hoàn thành mặc định trong tab Cấu hình luật.",
		teamsHeading: "Danh sách đội thi đấu",
		teamsDescription:
			"Bắt buộc tối thiểu 2 đội không trùng tên khi có bảng thi đấu đồng đội. Vận động viên chọn đội trước hạn khoá đội.",
		addTeamCta: "Thêm đội",
		removeTeamCta: "Bỏ đội",
		removeTeamLockedHint:
			"Không thể bỏ đội đã có thành viên sau khi sự kiện bắt đầu.",
		teamNameLabel: (index: number) => `Tên đội #${index + 1}`,
		teamNamePlaceholder: "VD: Đội Tia Chớp",
		captainIdLabel: (index: number) => `Mã người dùng đội trưởng #${index + 1}`,
		captainIdPlaceholder: "Tuỳ chọn (số nguyên)",
		teamMeta: (memberCount: number, captainName: string | null) =>
			captainName
				? `${memberCount} thành viên · Đội trưởng: ${captainName}`
				: `${memberCount} thành viên`,
		validation: {
			minOneBoard: "Sự kiện phải có ít nhất 1 bảng thi đấu.",
			boardNameMin: (idx: number) =>
				`Bảng #${idx + 1}: Tên bảng phải từ 3 đến 80 ký tự.`,
			boardNameDuplicate: (idx: number) =>
				`Bảng #${idx + 1}: Tên bảng không được trùng lặp trong cùng sự kiện.`,
			teamBoardGoalKm: (idx: number) =>
				`Bảng #${idx + 1}: Bảng đồng đội bắt buộc có mục tiêu km lớn hơn 0.`,
			goalKmInvalid: (idx: number) =>
				`Bảng #${idx + 1}: Mục tiêu km phải là số không âm hợp lệ.`,
			goalDaysInvalid: (idx: number) =>
				`Bảng #${idx + 1}: Số ngày mục tiêu phải là số nguyên không âm.`,
			minTwoTeams:
				"Sự kiện có bảng đồng đội bắt buộc phải khai báo ít nhất 2 đội thi đấu.",
			teamNameRequired: (idx: number) =>
				`Đội #${idx + 1}: Vui lòng nhập tên đội (1–80 ký tự).`,
			teamNameDuplicate: (idx: number) =>
				`Đội #${idx + 1}: Tên đội bị trùng lặp trong cùng sự kiện.`,
			captainIdInvalid: (idx: number) =>
				`Đội #${idx + 1}: Mã người dùng đội trưởng phải là số nguyên dương.`,
		},
	},
	rulesTab: {
		resetDefaultCta: "Khôi phục mặc định UpRace",
		resetDefaultDoneToast: "Đã khôi phục bộ luật mặc định chuẩn UpRace.",
		toggleJsonShow: "Hiện dữ liệu cấu hình chi tiết",
		toggleJsonHide: "Thu gọn cấu hình chi tiết",
		jsonPreviewTitle: "Chi tiết cấu hình thể lệ",
		jsonPreviewSubtitle:
			"Tự động đồng bộ theo biểu mẫu và kiểm tra tính hợp lệ trước khi lưu.",
		sec1Title: "1. Ngưỡng cự ly, tốc độ (Pace) & Nguồn ghi nhận",
		sec1Desc:
			"Quy định quãng đường tối thiểu, khoảng pace hợp lệ và điều kiện thiết bị cho từng hoạt động.",
		minDistanceMetersLabel: "Quãng đường tối thiểu mỗi bài (mét)",
		minDistanceMetersHelp: (kmText: string) => `Tương đương ${kmText} km.`,
		paceMinLabel: "Pace nhanh nhất (phút:giây / km)",
		paceMaxLabel: "Pace chậm nhất (phút:giây / km)",
		paceHelp: (seconds: number) =>
			`${seconds} giây/km (nhập mm:ss hoặc số giây)`,
		walkPaceMinLabel: "Pace Đi bộ nhanh nhất (phút:giây / km)",
		walkPaceMaxLabel: "Pace Đi bộ chậm nhất (phút:giây / km)",
		walkMinDistanceMetersLabel: "Quãng đường Đi bộ tối thiểu (mét)",
		paceBasisLabel: "Cơ sở tính Pace trung bình",
		paceBasisOptions: {
			moving_time: "Thời gian di chuyển (Chuẩn UpRace)",
			elapsed_time: "Tổng thời gian kể cả nghỉ (Chặt hơn)",
		},
		allowManualLabel: "Cho phép hoạt động nhập thủ công",
		allowManualHelp:
			"Mặc định tắt để tự động loại các hoạt động nhập tay không qua cảm biến.",
		requireGpsLabel: "Bắt buộc có quỹ đạo GPS",
		requireGpsHelp: "Loại hoạt động thiếu dữ liệu đường chạy ngoài trời.",
		allowVirtualLabel: "Cho phép chạy máy / hoạt động trong nhà",
		allowVirtualHelp:
			"Cho phép ghi nhận bài tập trên máy chạy bộ hoặc thiết bị trong nhà.",
		maxSyncLagHoursLabel: "Thời hạn đồng bộ tối đa (giờ)",
		maxSyncLagHoursHelp: "Mặc định 72 giờ kể từ lúc hoàn thành bài tập.",
		sec2Title: "2. Hệ số nhân, Trần ngày & Điều kiện hoàn thành",
		sec2Desc:
			"Thiết lập nhân điểm Chủ nhật, giới hạn km trong ngày và điều kiện nhận huy hiệu hoàn thành.",
		sundayMultiplierLabel: "Hệ số nhân điểm Chủ nhật",
		dailyCapKmLabel: "Giới hạn km tối đa mỗi ngày",
		dailyCapKmPlaceholder: "Để trống = không giới hạn",
		finishMinDaysLabel: "Số ngày hợp lệ tối thiểu để hoàn thành",
		finishMaleKmLabel: "Quãng đường hoàn thành — Nam (km)",
		finishFemaleKmLabel: "Quãng đường hoàn thành — Nữ (km)",
		finishKmBasisLabel: "Cơ sở tính quãng đường hoàn thành",
		finishKmBasisOptions: {
			total_km: "Quãng đường thực tế (không nhân hệ số)",
			points_km: "Quãng đường quy đổi điểm (đã nhân hệ số)",
		},
		sec3Title: "3. Chống gian lận & Điểm nghi vấn vận động viên",
		sec3Desc:
			"Máy chỉ gắn cờ gợi ý và tạm giữ bài bất thường để Ban Tổ Chức quyết định, tuyệt đối không tự động chặn tài khoản.",
		maxSpeedKmhLabel: "Tốc độ tức thời đưa vào chờ duyệt (km/h)",
		maxSpeedKmhHint:
			"Vượt mức này, bài chờ BTC duyệt. Hệ thống không loại thẳng chỉ vì một điểm tốc độ.",
		homeAreaLabel: "Vùng xuất phát của CLB",
		homeAreaHint: (radiusKm: number) =>
			`Bài xuất phát cách tâm vùng quá ${radiusKm} km bị cộng điểm nghi vấn.`,
		homeAreaRemove: "Bỏ vùng xuất phát",
		hrCheckModeLabel: "Chính sách kiểm tra nhịp tim",
		hrCheckModeOptions: {
			off: "Tắt bắt buộc (chỉ dùng làm tín hiệu tham khảo)",
			top_n: "Nhóm dẫn đầu bảng xếp hạng bắt buộc có nhịp tim",
			threshold: "Bắt buộc khi chạy vượt ngưỡng cự ly ngày",
			all: "Tất cả hoạt động bắt buộc có dữ liệu nhịp tim",
		},
		watchAtLabel: "Ngưỡng điểm vào diện Theo dõi",
		suspectAtLabel: "Ngưỡng điểm vào diện Nghi vấn cao",
		holdNewLabel: "Tạm giữ hoạt động mới khi vào diện Nghi vấn cao",
		holdNewHelp:
			"Khi bật, bài chạy mới của vận động viên nghi vấn cao sẽ chuyển sang chờ duyệt thay vì cộng điểm ngay.",
		sec4Title: "4. Quyền hiển thị Nhật ký & Bảng xếp hạng",
		sec4Desc:
			"Kiểm soát phạm vi chia sẻ dữ liệu tổng hợp theo quy định bảo mật của CLB.",
		activityLogVisibilityLabel: "Chế độ hiển thị nhật ký hoạt động CLB",
		activityLogOptions: {
			off: "Tắt — Thành viên chỉ xem hoạt động của chính mình",
			summary: "Tóm tắt — Hiển thị ngày, cự ly, tốc độ trung bình",
			full: "Chi tiết — Hiển thị thêm thông số từng km cho thành viên",
		},
		leaderboardVisibilityLabel: "Phạm vi xem bảng xếp hạng",
		leaderboardOptions: {
			members: "Toàn bộ thành viên CLB đã đăng nhập và đồng ý điều khoản",
			self_only: "Cá nhân hoá — Mỗi VĐV chỉ thấy hạng & số liệu của chính mình",
		} satisfies Record<LeaderboardVisibility, string>,
		validation: {
			paceFormat: "Định dạng Pace không hợp lệ (nhập dạng mm:ss, ví dụ 03:30).",
			paceOrder: "Pace nhanh nhất phải nhỏ hơn Pace chậm nhất.",
			minDistancePositive: "Quãng đường tối thiểu phải lớn hơn 0 mét.",
			syncHoursPositive: "Thời hạn đồng bộ phải lớn hơn 0 giờ.",
			sundayMultPositive: "Hệ số nhân Chủ nhật phải lớn hơn 0.",
			dailyCapPositive: "Giới hạn km ngày phải lớn hơn 0 (hoặc để trống).",
			watchLessThanSuspect:
				"Ngưỡng điểm Theo dõi phải nhỏ hơn ngưỡng điểm Nghi vấn cao.",
			invalidRules:
				"Cấu hình luật chưa hợp lệ, vui lòng kiểm tra lại các ngưỡng số.",
		},
	},
	reviewTab: {
		heading: "Danh sách hoạt động chờ duyệt",
		description:
			"Danh sách các hoạt động có dấu hiệu bất thường chờ Ban Tổ Chức đối soát thủ công.",
		emptyHeading: "Không còn hoạt động chờ duyệt",
		emptyDescription:
			"Tất cả hoạt động cần kiểm tra trong sự kiện này đã được xử lý.",
		columns: {
			athlete: "Vận động viên",
			activity: "Thông số hoạt động",
			reasons: "Cờ kiểm tra & Rủi ro",
			actions: "Phê duyệt thủ công",
		},
		riskScoreBadge: (score: number) => `Rủi ro: ${score} đ`,
		unknownDevice: "Không rõ thiết bị",
		activityDetailLink: (id: number) => `Chi tiết #${id}`,
		approveCta: "Duyệt hợp lệ",
		rejectCta: "Từ chối",
		dialogs: {
			approveTitle: (id: number) => `Duyệt hợp lệ hoạt động #${id}`,
			rejectTitle: (id: number) => `Từ chối hoạt động #${id}`,
			approveConsequences: [
				"Hoạt động được tính vào bảng xếp hạng cá nhân và tổng quãng đường đội.",
				"Quyết định này ghi đè kết quả tự động và được giữ nguyên khi chấm lại giải.",
				"Vận động viên nhìn thấy lý do phê duyệt trong chi tiết hoạt động của mình.",
			],
			rejectConsequences: [
				"Hoạt động bị loại khỏi bảng xếp hạng, quãng đường quy đổi về 0 km.",
				"Quyết định này ghi đè kết quả tự động và được giữ nguyên khi chấm lại giải.",
				"Vận động viên nhìn thấy lý do từ chối trong nhật ký cá nhân.",
			],
			approvePresets: [
				"Đã đối chiếu hoạt động gốc trên Strava, nhịp tim và tốc độ hợp lệ.",
				"Tín hiệu lệch tốc độ do nhiễu sóng GPS cục bộ, xác nhận chạy thật.",
				"Vận động viên đã cung cấp bằng chứng thiết bị hợp lệ.",
			],
			rejectPresets: [
				"Dữ liệu tốc độ và nhịp tim không khớp với hoạt động chạy bộ thực tế.",
				"Hoạt động di chuyển bằng phương tiện cơ giới hoặc sai bộ môn quy định.",
				"Trùng lặp dữ liệu tuyến đường bất thường, không đủ điều kiện công nhận.",
			],
			approveToast: (id: number) => `Đã duyệt hợp lệ hoạt động #${id}.`,
			rejectToast: (id: number) => `Đã từ chối hoạt động #${id}.`,
		},
	},
	suspectsTab: {
		heading: "Giám sát điểm nghi vấn vận động viên",
		description:
			"Hệ thống tự động tổng hợp điểm rủi ro giảm dần theo chu kỳ 7 ngày để gợi ý cho Ban Tổ Chức, không bao giờ tự động chặn.",
		levelFilterLabel: "Mức độ nghi vấn",
		levelOptions: {
			all: "Tất cả mức theo dõi",
			suspect: "Nghi vấn cao",
			watch: "Theo dõi",
		},
		statusFilterLabel: "Trạng thái rà soát",
		statusOptions: {
			all: "Tất cả trạng thái",
			open: "Chưa xử lý",
			cleared: "Đã xoá cờ 14 ngày",
			confirmed: "Đã ghi nhận vi phạm",
		},
		levelBadges: {
			ok: "Bình thường",
			watch: "Theo dõi",
			suspect: "Nghi vấn cao",
		} satisfies Record<SuspicionLevel, string>,
		reviewStatusBadges: {
			open: "Chưa xử lý",
			cleared: "Đã xoá cờ 14 ngày",
			confirmed: "Đã ghi nhận",
		} satisfies Record<SuspicionReviewStatus, string>,
		newBadge: "Mới",
		blockedBadge: "Đã chặn",
		emptyHeading: "Không có hồ sơ nghi vấn nào",
		emptyDescription:
			"Chưa phát hiện vận động viên nào vượt ngưỡng theo dõi theo bộ lọc hiện tại.",
		columns: {
			athlete: "Vận động viên",
			score: "Điểm nghi vấn",
			reasons: "Tín hiệu nổi bật",
			status: "Trạng thái",
			actions: "Thao tác",
		},
		activityCounts: (reviewCount: number, rejectedCount: number) =>
			`${reviewCount} bài chờ duyệt · ${rejectedCount} bài bị loại`,
		notePrefix: "Ghi chú:",
		openRiskDrawerCta: "Xem hồ sơ rủi ro",
		clearFlagsCta: "Xoá cờ 14 ngày",
		blockUserCta: "Chặn VĐV",
		clearDialog: {
			title: (name: string) => `Xoá cờ nghi vấn 14 ngày cho "${name}"`,
			consequences: [
				"Các mã tín hiệu đang hiện được miễn cộng điểm lặp lại trong vòng 14 ngày tới.",
				"Đặt trạng thái hồ sơ sang Đã xoá cờ; dữ liệu lịch sử vẫn lưu giữ đầy đủ.",
				"Nếu xuất hiện tín hiệu bất thường mới khác loại, hồ sơ vẫn sẽ được mở lại tự động.",
			],
			presets: [
				"Đã kiểm tra thiết bị và lịch sử tập luyện, sai lệch GPS do khu vực nhà cao tầng.",
				"Vận động viên chạy tốc độ cao ổn định có lịch sử giải đấu thực tế phù hợp.",
			],
			confirmLabel: "Xác nhận xoá cờ 14 ngày",
			toast: (name: string) => `Đã xoá cờ nghi vấn 14 ngày cho ${name}.`,
		},
	},
	riskDrawer: {
		title: (name: string) => `Hồ sơ rủi ro: ${name}`,
		description:
			"Chi tiết điểm nghi vấn, lịch sử thay đổi thuộc tính hoạt động và dòng thời gian từng bài tập.",
		resyncCta: "Đồng bộ lại VĐV",
		resyncingCta: "Đang đồng bộ...",
		resyncSuccessToast: "Đang đồng bộ lại hoạt động từ Strava.",
		blockCta: "Chặn VĐV",
		deleteUserCta: "Xoá tài khoản",
		deletedBadge: "Đã xoá / ngắt kết nối",
		summaryKm: (pointsKm: string, totalKm: string) =>
			`${pointsKm} km điểm · ${totalKm} km thực tế`,
		clearedPatternsHeading: "Tín hiệu đang được miễn trừ (14 ngày):",
		clearedUntil: (code: string, dateText: string) =>
			`${code} (đến ${dateText})`,
		changesHeading: "Lịch sử chỉnh sửa thuộc tính hoạt động",
		changesEmpty:
			"Không ghi nhận thay đổi môn thể thao hay quyền riêng tư nào.",
		changeRow: (
			activityId: number,
			field: string,
			oldVal: string | null,
			newVal: string | null,
		) =>
			`Hoạt động #${activityId} · Trường "${field}": ${oldVal ?? "trống"} → ${newVal ?? "trống"}`,
		timelineHeading: "Dòng thời gian hoạt động & Chỉ số rủi ro",
		timelineEmpty: "Chưa có hoạt động nào trong sự kiện này.",
		hashLabels: {
			polyline: "Mã tuyến đường:",
			stream: "Mã chuỗi dữ liệu:",
			hrCadence: (
				hr: number | null,
				maxHr: number | null,
				cad: number | null,
			) =>
				`Nhịp tim TB: ${hr ?? "—"} (đỉnh ${maxHr ?? "—"}) · Guồng chân: ${cad ?? "—"}`,
		},
		statusBadges: {
			valid: "Hợp lệ",
			review: "Chờ duyệt",
			rejected: "Bị loại",
			duplicate: "Trùng lặp",
		},
	},
	blockUserDialog: {
		title: (name: string) => `Chặn vận động viên "${name}"`,
		description:
			"Loại tài khoản khỏi bảng xếp hạng theo quy chế chống gian lận. Quyết định này được lưu nhật ký và có thể gỡ bỏ.",
		scopeLabel: "Phạm vi áp dụng",
		scopeEvent: "Trong sự kiện này",
		scopeGlobal: "Toàn CLB (mọi sự kiện hiện tại và tương lai)",
		durationLabel: "Thời hạn chặn",
		durationPermanent: "Vĩnh viễn (cho tới khi gỡ thủ công)",
		duration7d: "Tạm chặn 7 ngày",
		duration30d: "Tạm chặn 30 ngày",
		durationCustom: "Tuỳ chọn ngày hết hạn",
		customDateLabel: "Ngày hết hạn chặn",
		reasonCodeLabel: "Nhóm lý do vi phạm",
		reasonCodes: {
			FALSE_SPORT: "Sai bộ môn (dùng phương tiện hoặc môn khác ghi thành chạy)",
			COPIED_DATA: "Sao chép dữ liệu / trùng tuyến đường người khác",
			TAMPERED_DATA: "Can thiệp hoặc làm giả dữ liệu hoạt động",
			SHARED_ACCOUNT: "Dùng chung tài khoản hoặc nhờ người khác chạy hộ",
			RULE_VIOLATION: "Vi phạm thể lệ chung của giải đấu",
			OTHER: "Lý do khác theo quyết định của Ban Tổ Chức",
		} satisfies Record<BlockReasonCode, string>,
		reasonPublicLabel:
			"Lý do công khai hiển thị trên Bảng xếp hạng (ngắn gọn, trung tính)",
		reasonInternalLabel: (minLength: number) =>
			`Ghi chú bằng chứng nội bộ cho Ban Tổ Chức (bắt buộc, tối thiểu ${minLength} ký tự)`,
		reasonInternalPlaceholder:
			"Ghi rõ mã hoạt động vi phạm, chỉ số bất thường, kết quả đối chiếu để lưu vào nhật ký quyết định...",
		impactHeading: "Tác động khi xác nhận chặn",
		impactItems: [
			"Quãng đường của vận động viên bị loại khỏi bảng xếp hạng cá nhân và trừ khỏi tổng điểm của đội.",
			"Vận động viên vẫn đăng nhập xem được trang cá nhân, đọc lý do công khai và có quyền gửi 1 đơn kháng nghị.",
			"Quyết định chặn được ghi nhận bất biến vào nhật ký quyết định kèm tên quản trị viên thực hiện.",
		],
		errCustomDateRequired: "Vui lòng chọn ngày hết hạn hợp lệ ở tương lai.",
		confirmCta: "Xác nhận chặn VĐV",
		successToast: (name: string) => `Đã chặn vận động viên "${name}".`,
	},
	blocksAppealsTab: {
		appealsHeading: "Danh sách đơn kháng nghị",
		appealsSubtitle:
			"Quy tắc độc lập: Quản trị viên ban hành lệnh chặn không được tự duyệt kháng nghị của chính lệnh chặn đó.",
		appealStatusFilterLabel: "Trạng thái đơn kháng nghị",
		appealStatusOptions: {
			open: "Đang chờ xử lý",
			accepted: "Đã chấp nhận (Gỡ chặn)",
			rejected: "Đã giữ nguyên chặn",
		},
		appealStatusBadges: {
			open: "Đang chờ xử lý",
			accepted: "Đã chấp nhận",
			rejected: "Đã từ chối",
		},
		appealsEmpty: "Không có đơn kháng nghị nào trong trạng thái này.",
		appealAthleteMsgLabel: "Giải trình của vận động viên:",
		appealOriginalBlockInfo: (byName: string | null, codeLabel: string) =>
			`Người chặn ban đầu: ${byName ?? "Quản trị viên"} · Nhóm lỗi: ${codeLabel}`,
		appealInternalNotePrefix: "Ghi chú chặn nội bộ:",
		appealResolutionPrefix: "Kết luận xử lý:",
		sameAdminDisabledHint:
			"Quy tắc 2 quản trị viên: Bạn là người đã tạo lệnh chặn này nên cần một quản trị viên khác xem xét và chấp nhận kháng nghị.",
		acceptAppealCta: "Chấp nhận & Gỡ chặn",
		rejectAppealCta: "Giữ nguyên chặn",
		blocksHeading: "Danh sách lệnh chặn vận động viên",
		blockStatusFilterLabel: "Trạng thái lệnh chặn",
		blockStatusOptions: {
			all: "Tất cả trạng thái",
			active: "Đang chặn",
			lifted: "Đã gỡ chặn",
			expired: "Đã hết hạn",
		},
		blockStatusBadges: {
			active: "Đang chặn",
			lifted: "Đã gỡ chặn",
			expired: "Đã hết hạn",
		},
		blocksEmpty: "Chưa có bản ghi chặn nào phù hợp bộ lọc.",
		scopeGlobalBadge: "Toàn CLB",
		scopeEventBadge: "Trong sự kiện",
		permanentLabel: "Vĩnh viễn",
		expiresAtPrefix: "Hết hạn:",
		blockedByPrefix: "Người chặn:",
		liftedByPrefix: "Người gỡ:",
		unblockCta: "Gỡ chặn",
		deleteUserCta: "Xoá tài khoản",
		dialogs: {
			acceptAppealTitle: (name: string) =>
				`Chấp nhận kháng nghị & Gỡ chặn "${name}"`,
			acceptAppealConsequences: [
				"Đóng đơn kháng nghị với kết quả Chấp nhận và gỡ hiệu lực chặn ngay lập tức.",
				"Hệ thống tự động chấm lại hoạt động để khôi phục thứ hạng cá nhân và điểm đồng đội.",
				"Yêu cầu quản trị viên xử lý khác với quản trị viên đã chặn ban đầu.",
			],
			acceptAppealPresets: [
				"Giải trình và dữ liệu thiết bị bổ sung của vận động viên hợp lệ, chấp nhận gỡ chặn.",
				"Xác nhận sai số cảm biến thiết bị ngoài ý muốn, khôi phục tư cách xếp hạng.",
			],
			acceptAppealConfirm: "Chấp nhận & Gỡ chặn",
			acceptAppealToast: (name: string) =>
				`Đã chấp nhận kháng nghị và gỡ chặn cho "${name}".`,
			rejectAppealTitle: (name: string) =>
				`Giữ nguyên lệnh chặn đối với "${name}"`,
			rejectAppealConsequences: [
				"Đóng đơn kháng nghị với kết quả Từ chối; lệnh chặn hiện tại tiếp tục giữ nguyên hiệu lực.",
				"Ghi chú kết luận được lưu vào nhật ký quyết định của sự kiện.",
			],
			rejectAppealPresets: [
				"Giải trình chưa làm rõ được bất thường dữ liệu tốc độ và nhịp tim, giữ nguyên quyết định chặn.",
				"Bằng chứng cung cấp không phù hợp với quy chế giải đấu hiện hành.",
			],
			rejectAppealConfirm: "Xác nhận giữ nguyên chặn",
			rejectAppealToast: (name: string) =>
				`Đã từ chối kháng nghị, giữ nguyên lệnh chặn "${name}".`,
			unblockTitle: (name: string) => `Gỡ chặn cho vận động viên "${name}"`,
			unblockConsequences: [
				"Chuyển bản ghi chặn sang trạng thái Đã gỡ (vẫn giữ lịch sử để truy vết).",
				"Tự động chấm lại điểm hoạt động và đưa vận động viên trở lại bảng xếp hạng.",
			],
			unblockPresets: [
				"Đã hoàn tất xem xét bổ sung, gỡ chặn để khôi phục kết quả cho vận động viên.",
				"Hết thời gian xử lý kỷ luật nội bộ theo quyết định của Ban Tổ Chức.",
			],
			unblockConfirm: "Xác nhận gỡ chặn",
			unblockToast: (name: string) =>
				`Đã gỡ chặn và chấm lại điểm cho "${name}".`,
			deleteUserTitle: (name: string) => `Xoá & ẩn danh tài khoản "${name}"`,
			deleteUserConsequences: [
				"Xoá ngay lập tức liên kết Strava (đồng thời gửi yêu cầu huỷ uỷ quyền tới Strava), mọi phiên đăng nhập và toàn bộ hoạt động chạy bộ.",
				"Xoá tên thật, ảnh đại diện, giới tính; chấm về 0 km và ẩn khỏi các giải chưa chốt; giải đã chốt chỉ giữ tên ẩn danh “VĐV đã rời”.",
				"Giữ hồ sơ chặn/kháng nghị (nếu có) và mã định danh ẩn danh bảo mật để ngăn tạo lại tài khoản lách kỷ luật; lưu vết trong nhật ký quyết định.",
			],
			deleteUserPresets: [
				"Xoá tài khoản và dữ liệu Strava theo yêu cầu trực tiếp từ vận động viên.",
				"Thu hồi và xoá tài khoản tạo nhầm hoặc vi phạm nghiêm trọng điều lệ câu lạc bộ.",
			],
			deleteUserConfirm: "Xoá vĩnh viễn tài khoản",
			deleteUserToast: (name: string) =>
				`Đã xoá dữ liệu Strava và ẩn danh tài khoản "${name}".`,
		},
	},
	auditTab: {
		heading: "Nhật ký quyết định",
		description:
			"Lưu trữ toàn bộ lịch sử phê duyệt và vận hành trên sự kiện (chỉ ghi thêm mới, không ai có thể sửa hoặc xoá).",
		actionFilterLabel: "Lọc theo hành động",
		actionFilterAll: "Tất cả hành động",
		targetFilterLabel: "Lọc theo mã đối tượng",
		targetFilterPlaceholder: "Nhập mã hoạt động hoặc mã thành viên (vd: 42)...",
		clearFiltersCta: "Đặt lại bộ lọc",
		emptyHeading: "Chưa có bản ghi nhật ký nào",
		emptyDescription:
			"Các quyết định phê duyệt và thay đổi cấu hình của sự kiện sẽ xuất hiện tại đây.",
		columns: {
			time: "Thời gian",
			actor: "Người thực hiện",
			action: "Hành động & Kết quả",
			target: "Đối tượng",
			reason: "Lý do ghi nhận",
		},
		systemActor: "Hệ thống tự động",
		unknownActor: (id: number | null) =>
			id !== null ? `Người dùng #${id}` : "Hệ thống",
		targetTypes: {
			activity: "Hoạt động",
			user: "Vận động viên",
			appeal: "Kháng nghị",
			event: "Sự kiện",
			block: "Lệnh chặn",
		} as Record<string, string>,
		actionLabels: {
			override_activity: "Ghi đè kết quả hoạt động",
			clear_suspect: "Rà soát hồ sơ nghi vấn",
			block_user: "Chặn vận động viên",
			unblock_user: "Gỡ chặn vận động viên",
			resolve_appeal: "Xử lý đơn kháng nghị",
			finalize_event: "Chốt kết quả giải",
			unfinalize_event: "Mở khoá giải",
			reevaluate_event: "Chấm lại toàn giải",
			block_event: "Khoá sự kiện",
			unblock_event: "Mở khoá sự kiện",
			end_event_early: "Kết thúc sớm sự kiện",
			admin_change_team: "Đổi đội cho vận động viên",
			remove_participant: "Rút vận động viên khỏi giải",
			create_event: "Tạo sự kiện mới",
			update_event: "Cập nhật thông tin & luật",
			publish_event: "Công bố sự kiện",
			unpublish_event: "Gỡ công bố sự kiện",
			duplicate_event: "Nhân bản sự kiện",
			update_boards: "Cập nhật bảng thi đấu & đội",
			auto_flag: "Tự động gắn cờ nghi vấn",
			expire_block: "Tự động gỡ chặn hết hạn",
			view_private_activity: "Xem dữ liệu chi tiết hoạt động",
			export_event_csv: "Xuất tệp kết quả CSV",
			resync_user: "Đồng bộ lại hoạt động VĐV",
			reconcile_user: "Đối chiếu trực tiếp Strava",
			delete_account: "Xoá & ẩn danh tài khoản VĐV",
			grant_admin: "Cấp quyền quản trị",
			revoke_admin: "Thu hồi quyền quản trị",
		} satisfies Record<AuditAction, string>,
		resultLabels: {
			valid: "Hợp lệ",
			rejected: "Từ chối",
			accepted: "Chấp nhận",
			cleared: "Đã xoá cờ 14 ngày",
			confirmed: "Đã ghi nhận",
			blocked: "Đã chặn / khoá",
			lifted: "Đã gỡ chặn",
			finalized: "Đã chốt giải",
			awaiting_finalize: "Chờ chốt giải",
			reevaluated: "Đã chấm lại",
			updated: "Đã cập nhật",
			draft: "Bản nháp",
			upcoming: "Sắp diễn ra",
			running: "Đang diễn ra",
			grace: "Ân hạn đồng bộ",
			exported: "Đã xuất tệp",
			queued: "Đang đồng bộ",
			removed: "Đã rút khỏi giải",
			deleted: "Đã xoá & ẩn danh",
			matched: "Khớp hoàn toàn",
			missing_found: "Phát hiện bài thiếu",
			stopped_by_quota: "Tạm dừng do hạn mức Strava",
		} as Record<string, string>,
	},
	reconciliationTab: {
		heading: "Đối soát quãng đường theo vận động viên",
		description:
			"Đối chiếu tổng quãng đường đã lưu từ Strava (cùng bộ môn trong khung giờ giải) với quãng đường hợp lệ và phân rã từng mã lý do. Chỉ đọc dữ liệu nội bộ, không tiêu tốn hạn mức Strava.",
		exportCsvCta: "Xuất CSV đối soát",
		summaryAriaLabel: "Tổng quan đối soát sự kiện",
		kpi: {
			participants: "Tổng VĐV tham gia",
			stravaKm: "Tổng km Strava",
			validKm: "Tổng km hợp lệ",
			unexplained: "Chênh lệch chưa giải thích",
		},
		filterAriaLabel: "Lọc danh sách đối soát theo trạng thái",
		filters: {
			all: "Tất cả",
			discrepancy: "Có chênh lệch",
			unexplained: "Chưa giải thích",
		},
		tableAriaLabel: "Bảng đối soát km theo vận động viên",
		emptyHeading: "Không có vận động viên phù hợp bộ lọc",
		emptyDescription:
			"Tất cả vận động viên hiện đều khớp số liệu hoặc chưa có dữ liệu trong nhóm lọc này.",
		columns: {
			athlete: "Vận động viên",
			stravaKm: "Km Strava",
			validKm: "Km hợp lệ",
			pointsKm: "Km điểm",
			deltaKm: "Chênh lệch",
			breakdown: "Phân rã mã lý do",
			actions: "Thao tác",
		},
		countsLine: (
			valid: number,
			review: number,
			rejected: number,
			duplicate: number,
			unevaluated: number,
		) =>
			unevaluated > 0
				? `${valid} hợp lệ · ${review} chờ duyệt · ${rejected} loại · ${duplicate} trùng · ${unevaluated} chưa chấm`
				: `${valid} hợp lệ · ${review} chờ duyệt · ${rejected} loại · ${duplicate} trùng`,
		matchedBadge: "Khớp",
		unexplainedBadge: (kmText: string) => `Chưa giải thích (${kmText} km)`,
		revokedBadge: "Đã rời",
		breakdownChip: (code: string, kmText: string, count: number) =>
			count > 1 ? `${code}: ${kmText} km (${count})` : `${code}: ${kmText} km`,
		detailCta: "Chi tiết",
		stravaCheckCta: "Đối chiếu Strava",
		stravaCheckingCta: "Đang đối chiếu...",
		stravaCheck: {
			matched: (checkedCount: number) =>
				`Khớp 100% với Strava (${checkedCount} hoạt động cùng bộ môn trong khung giờ giải).`,
			missingFound: (missingCount: number, checkedCount: number) =>
				`Phát hiện ${missingCount}/${checkedCount} hoạt động có trên Strava nhưng hệ thống chưa lưu:`,
			stoppedByQuotaZero:
				"Tạm dừng đối chiếu trực tiếp do hạn mức Strava hiện đã đạt từ 80% trở lên. Vui lòng thử lại ở khung 15 phút kế tiếp.",
			stoppedByQuotaPartial:
				"Đã tạm dừng phân trang sớm ở ngưỡng 80% hạn mức Strava để ưu tiên xử lý đồng bộ tự động.",
			missingItem: (
				id: number,
				sportType: string,
				kmText: string,
				dateText: string,
			) => `#${id} · ${sportType} · ${kmText} km · ${dateText}`,
			manualTag: "Nhập tay",
			trainerTag: "Trong nhà",
			resyncSuggestionCta: "Đồng bộ lại VĐV",
			resyncingCta: "Đang đồng bộ...",
			resyncSuccessToast: (name: string) =>
				`Đang đồng bộ lại hoạt động cho ${name}.`,
		},
	},
} as const;

/**
 * Chuyển `ApiError` từ tầng API sang thông báo tiếng Việt thân thiện cho hộp thoại / biểu mẫu quản trị.
 */
export function resolveAdminApiError(error: unknown): string {
	if (error instanceof ApiError) {
		const map = adminCopy.errors as Record<string, string>;
		const matched = map[error.code];
		if (matched) {
			return matched;
		}
		if (error.message && error.message.trim().length > 0) {
			return error.message;
		}
	}
	return adminCopy.errors.default;
}

/**
 * Hiển thị toast an toàn (không làm lỗi môi trường kiểm thử jsdom nếu chưa nạp Toaster).
 */
export function notifyAdminToast(
	message: string,
	kind: "success" | "error" = "success",
): void {
	import("sonner")
		.then(({ toast }) => {
			if (kind === "error") {
				toast.error(message);
			} else {
				toast.success(message);
			}
		})
		.catch(() => {
			// Bỏ qua trong môi trường kiểm thử không gắn giao diện thông báo.
		});
}
