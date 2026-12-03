/**
 * Chuỗi giao diện tiếng Việt cho các màn hình Sự kiện (T3.12a, rule 11 §i18n):
 * - Danh sách sự kiện (`/events`)
 * - Chi tiết sự kiện & tab Tổng quan (`/events/:slug`)
 * - Đăng ký tham gia sự kiện (`/events/:slug/join`)
 */
export const eventsCopy = {
	categories: {
		challenge: "Thử thách tích luỹ",
		team_battle: "Thi đấu đồng đội",
		distance: "Thi đấu cự ly",
	},
	status: {
		running: "Đang diễn ra",
		upcoming: "Đang mở đăng ký",
		awaitingFinalize: "Chờ chốt kết quả",
		finalized: "Đã chốt kết quả",
		draft: "Bản nháp",
		graceWithHours: (hours: number) =>
			hours > 0 ? `Ân hạn đồng bộ ${hours}h` : "Ân hạn đồng bộ",
	},
	sports: {
		run: "Chạy bộ",
		trail: "TrailRun",
		walk: "Đi bộ",
		badgeTitle: "Bộ môn hợp lệ",
	},
	authGate: {
		defaultTitle: "Đăng nhập thành viên CLB để xem sự kiện & Bảng xếp hạng",
		defaultDescription:
			"Tuân thủ chính sách Strava API: Bảng xếp hạng và thông tin giải chỉ hiển thị số liệu tổng hợp (km điểm, số ngày hợp lệ) nội bộ cho thành viên CLB đã xác thực và đồng ý chia sẻ.",
		consentTitle: "Cần đồng ý chia sẻ số liệu nội bộ CLB",
		consentDescription:
			"Để xem danh sách giải, Bảng xếp hạng và tham gia thi đấu, vui lòng xem và đồng ý điều khoản chia sẻ chỉ số tổng hợp nội bộ CLB.",
		consentCta: "Xem và đồng ý điều khoản",
	},
	blockedBanner: {
		headingWithEvent: (eventName: string) =>
			`Tài khoản của bạn đang bị loại khỏi xếp hạng giải "${eventName}"`,
		headingGeneric: "Tài khoản của bạn đang bị loại khỏi xếp hạng",
		reasonLabel: "Lý do công khai:",
		reasonFallback: "Vi phạm thể lệ giải",
		expiresLabel: (dateText: string) => `Hiệu lực đến: ${dateText}`,
		scopeNote: "Phạm vi: Áp dụng theo quyết định của Ban Tổ Chức.",
		helpLink: "Xem quy trình kháng nghị",
		appealCta: "Gửi kháng nghị",
		appealOpenBadge: "Kháng nghị đang chờ xử lý",
		appealRejectedBadge: "Kháng nghị đã bị từ chối",
		appealAcceptedBadge: "Kháng nghị đã được chấp nhận",
	},
	appealDialog: {
		title: "Gửi kháng nghị tới Ban Tổ Chức",
		description:
			"Mỗi quyết định chặn được gửi tối đa 1 kháng nghị đang mở. Kháng nghị sẽ do một Quản trị viên độc lập xem xét.",
		scopeLabel: "Phạm vi chặn:",
		scopeGlobal: "Toàn CLB (mọi sự kiện)",
		scopeEventFallback: "Sự kiện CLB",
		reasonLabel: "Lý do công khai:",
		messageLabel: "Nội dung giải trình (10–1.000 ký tự)",
		messagePlaceholder:
			"Nêu rõ hoàn cảnh hoạt động, thiết bị ghi nhận và thông tin đối chứng để Ban Tổ Chức xem xét...",
		charCount: (count: number) => `${count}/1000 ký tự (tối thiểu 10)`,
		cancel: "Đóng",
		submit: "Gửi kháng nghị",
		submitting: "Đang gửi…",
		successToast: "Đã gửi kháng nghị tới Ban Tổ Chức.",
		errors: {
			tooShort:
				"Nội dung giải trình cần tối thiểu 10 ký tự (sau khi cắt khoảng trắng).",
			tooLong: "Nội dung giải trình không được vượt quá 1.000 ký tự.",
			APPEAL_EXISTS:
				"Bạn đã có một kháng nghị đang chờ xử lý cho quyết định chặn này.",
			default: "Không gửi được kháng nghị. Vui lòng thử lại.",
		},
	},
	dashboard: {
		heading: "Tổng quan toàn bộ sự kiện",
		subtitle: (eventCount: number) =>
			`Số liệu tổng hợp của ${eventCount} sự kiện đang công khai. Cập nhật theo thời gian thực từ Strava.`,
		liveBadge: "Trực tiếp",
		kpi: {
			eventsLabel: "Tổng sự kiện",
			eventsSub: (live: number, upcoming: number) =>
				`${live} đang diễn ra · ${upcoming} sắp tới`,
			participationsLabel: "Lượt tham gia",
			participationsSub: (uniqueAthletes: string) => `${uniqueAthletes} VĐV`,
			totalKmLabel: "Tổng quãng đường CLB",
			totalKmUnit: " km",
			totalKmSub: "km thực hợp lệ",
			validActivitiesLabel: "Hoạt động hợp lệ",
			validRateUnit: "%",
			validActivitiesSub: (valid: string, total: string) =>
				`${valid}/${total} hoạt động`,
		},
		topEventsTitle: "Quãng đường theo sự kiện",
		topEventsEmpty: "Chưa có dữ liệu quãng đường sự kiện.",
		topEventAriaLabel: (name: string, km: string) =>
			`Mở sự kiện ${name} (${km} km)`,
		statusTitle: "Trạng thái sự kiện",
		statusStackAriaLabel: "Phân bổ trạng thái sự kiện",
		statusLegend: {
			live: "Đang diễn ra",
			grace: "Ân hạn đồng bộ",
			upcoming: "Sắp diễn ra",
			ended: "Đã kết thúc",
		},
		chart14dTitle: "Km toàn CLB 14 ngày",
		chart14dAriaLabel: "Biểu đồ km 14 ngày toàn CLB",
		chart14dEmpty: "Chưa có dữ liệu 14 ngày gần nhất.",
		sundayLegend: "Chủ nhật",
		weekdayLegend: "Ngày thường",
		barLabel: (ddMm: string, km: string, isSunday: boolean) =>
			`Ngày ${ddMm}: ${km} km${isSunday ? " (CN)" : ""}`,
	},
	artwork: {
		challengeBadge: "GIẢI CHẠY BỘ TRỰC TUYẾN CLB",
		challengeSub: "TÍCH LUỸ BỀN BỈ · ĐỒNG BỘ STRAVA",
		teamBattleBadge: "THI ĐẤU ĐỒNG ĐỘI CLB",
		teamBattleSub: "ĐỒNG ĐỘI BỨT PHÁ · TÍNH ĐIỂM TRỰC TIẾP",
		distanceBadge: "THỬ THÁCH CỰ LY CLB",
		distanceSub: "CHINH PHỤC ĐƯỜNG DÀI · ĐỐI SOÁT TỰ ĐỘNG",
	},
	card: {
		openAriaLabel: (name: string) => `Xem sự kiện ${name}`,
		participantsSuffix: "người tham gia",
		joinedBadge: "Đã tham gia",
		viewDetailCta: "Xem chi tiết",
	},
	featured: {
		title: "Sự kiện nổi bật",
		subtitle: "Bạn đã sẵn sàng cho thử thách tích luỹ tiếp theo cùng CLB?",
		prevAria: "Sự kiện trước",
		nextAria: "Sự kiện tiếp",
	},
	filters: {
		allEventsTitle: "Tất cả sự kiện",
		searchPlaceholder: "Tìm kiếm tên, mã sự kiện (vd: DLPC50)...",
		searchAriaLabel: "Tìm kiếm tên hoặc mã sự kiện",
		statusAriaLabel: "Lọc trạng thái sự kiện",
		statusOptions: {
			all: "Bộ lọc: Tất cả trạng thái",
			running: "Đang diễn ra",
			grace: "Ân hạn đồng bộ 72h",
			upcoming: "Đang mở đăng ký",
			ended: "Đã kết thúc / Chốt giải",
		},
		emptyTitle: "Không tìm thấy sự kiện phù hợp",
		emptyDescription: "Thử từ khoá khác hoặc xoá bộ lọc trạng thái hiện tại.",
		resetCta: "Xoá bộ lọc",
	},
	list: {
		pageHeading: "Danh sách sự kiện CLB",
		loadingAriaLabel: "Đang tải danh sách sự kiện",
		noEventsTitle: "Chưa có sự kiện nào đang mở",
		noEventsDescription:
			"Các giải chạy nội bộ CLB sẽ hiển thị tại đây ngay khi Ban Tổ Chức công bố.",
	},
	detail: {
		loadingAriaLabel: "Đang tải chi tiết sự kiện",
		backToEvents: "Danh sách giải",
		joinCta: "Tham gia sự kiện",
		joinedManageCta: "Đã tham gia · Hồ sơ đăng ký",
		sportsLabel: "Bộ môn:",
		categoryLabel: "Loại hình:",
		tabsAriaLabel: "Chi tiết sự kiện",
		tabs: {
			overview: "Tổng quan",
			board: "Bảng thi đấu",
			me: "Tiến độ của tôi",
			myLog: "Nhật ký của tôi",
		},
		notFoundTitle: "Không tìm thấy sự kiện",
		notFoundDescription:
			"Sự kiện không tồn tại hoặc chưa được công bố cho thành viên CLB.",
		tabPlaceholderBoard: "Bảng xếp hạng sự kiện sẽ hiển thị tại đây.",
		tabPlaceholderMe: "Tiến độ cá nhân trong sự kiện sẽ hiển thị tại đây.",
		tabPlaceholderMyLog:
			"Nhật ký hoạt động cá nhân trong sự kiện sẽ hiển thị tại đây.",
	},
	overview: {
		totalKmLabel: "Tổng quãng đường tích luỹ",
		kmUnit: "km",
		participantsLabel: "Vận động viên tham gia",
		validActivitiesLabel: "Hoạt động hợp lệ",
		descriptionHeading: "Mô tả sự kiện",
		descriptionFallback:
			"Giải chạy bộ trực tuyến nội bộ CLB. Kết nối Strava để tự động đồng bộ hoạt động hợp lệ và tích luỹ quãng đường theo thời gian thực.",
		rulesHeading: "Tóm tắt thể lệ tự động",
		teamsHeading: "Các đội thi đấu",
		teamCaptainLabel: "Đội trưởng:",
		teamCaptainEmpty: "Chưa phân công",
		teamMembersSuffix: "TV",
		myTeamBadge: "Đội của bạn",
		teamLockNote: (dateText: string) => `Khoá đổi đội: ${dateText}`,
		organizerHeading: "Đơn vị tổ chức",
		organizerInitials: "UR",
		organizerName: "Ban Tổ Chức CLB Race",
		organizerSubtitle: "Câu lạc bộ Chạy bộ Nội bộ",
		syncPrivacyHeading: "Đồng bộ & Bảo mật dữ liệu",
		webhookLabel: "Đồng bộ tự động:",
		webhookValue: "Dưới 2 phút",
		privacyPrefix: "Chỉ hiển thị",
		privacyStrong: "tổng km & số ngày",
		privacySuffix: ", ẩn bản đồ/tên bài chạy riêng tư",
		timezonePrefix: "Múi giờ:",
	},
	join: {
		pageHeading: (eventName: string) =>
			eventName
				? `Đăng ký tham gia sự kiện ${eventName}`
				: "Đăng ký tham gia sự kiện",
		loadingAriaLabel: "Đang tải trang đăng ký sự kiện",
		backToEvent: "Quay lại sự kiện",
		ucBadge: "Đăng ký tham gia giải",
		stepperAriaLabel: "Các bước tham gia sự kiện",
		step1Meta: "Bước 1",
		step1Title: "Kết nối tài khoản Strava",
		step2Meta: "Bước 2",
		step2Title: "Xác nhận hồ sơ & Chọn đội",
		step3Meta: "Bước 3",
		step3Title: "Đồng ý thể lệ & Quét bài chạy",
		guestBadge: "Yêu cầu xác thực Strava",
		guestHeading: (eventName: string) =>
			eventName
				? `Kết nối Strava để bắt đầu đăng ký "${eventName}"`
				: "Kết nối Strava để bắt đầu đăng ký tham gia giải",
		guestDescription:
			"Hệ thống sử dụng Strava làm nguồn dữ liệu duy nhất để tự động đồng bộ quãng đường, không cần nhập tay hay chụp màn hình đối soát.",
		guestScopeNote:
			"Khi kết nối, hãy giữ quyền xem hoạt động (bao gồm bài để chế độ riêng tư). Hệ thống tuyệt đối không hiển thị tên hay bản đồ bài chạy cho người khác.",
		blockedBadge: "Tạm khoá đăng ký",
		blockedHeading: "Tài khoản đang bị khoá quyền tham gia giải",
		blockedDescription:
			"Tài khoản đang trong danh sách chặn không thể đăng ký sự kiện mới hoặc chuyển đội thi đấu.",
		blockedReasonLabel: "Lý do công khai:",
		blockedReasonFallback: "Vi phạm thể lệ giải",
		blockedExpiresLabel: (dateText: string) => `Hiệu lực đến: ${dateText}`,
		blockedBackCta: "Xem thông tin giải",
		notJoinableBadge: "Cổng đăng ký đóng",
		notJoinableHeading: "Sự kiện hiện không mở đăng ký",
		notJoinableDescription:
			"Sự kiện chưa tới thời điểm mở cổng đăng ký hoặc đã chuyển sang giai đoạn ân hạn / chốt kết quả.",
		submittingHeading: "Đang khởi tạo hồ sơ thi đấu & đồng bộ Strava...",
		submittingDescription:
			"Hệ thống đang ghi nhận đăng ký và quét các hoạt động hợp lệ trong khung giờ sự kiện.",
		joinedBadge: "Đã đăng ký thành công",
		joinedHeading: "Bạn đã là vận động viên chính thức của giải",
		receiptCategoryLabel: "Hạng mục cá nhân",
		sexMaleCard: "Bảng Nam (M)",
		sexFemaleCard: "Bảng Nữ (F)",
		sexUnset: "Chưa chọn hạng mục",
		receiptTarget: (km: number, days: number) => {
			if (km > 0 && days > 0) return `Mục tiêu: ${km} km · ${days} ngày`;
			if (km > 0) return `Mục tiêu: ${km} km`;
			if (days > 0) return `Mục tiêu: ${days} ngày hợp lệ`;
			return "Tích luỹ tự do theo thể lệ";
		},
		receiptTargetFallback: "Theo thể lệ hoàn thành giải",
		receiptTeamLabel: "Đội thi đấu",
		teamIndividual: "Thi đấu cá nhân",
		teamUnassigned: "Chưa chọn đội",
		teamLockBefore: (dateText: string) => `Đổi trước khoá đội ${dateText}`,
		teamLockedNote: "Đã khoá đổi đội",
		teamOpenNote: "Được đổi đội trong thời gian mở",
		receiptBackfillLabel: "Trạng thái đồng bộ",
		backfillStatus: {
			pending: "Đang chờ quét bài chạy",
			running: "Đang đồng bộ từ Strava",
			done: "Đã đồng bộ tự động",
			failed: "Đang chờ đồng bộ lại tự động",
			idle: "Đã kích hoạt đồng bộ tự động",
		},
		backfillSub: "Tự động đồng bộ đang bật",
		leaveEventCta: "Rời sự kiện",
		leavingEventCta: "Đang rời sự kiện...",
		leaveLockedNote: "Giải đang diễn ra — Không thể tự rời giải",
		changeTeamCta: "Đổi đội thi đấu",
		goBoardCta: "Vào xem Bảng xếp hạng",
		leaveSuccessToast: "Đã rời sự kiện thành công.",
		joinSuccessToast: "Đăng ký tham gia sự kiện thành công!",
		sec1Title: "1. Hồ sơ vận động viên & Hạng mục giới tính",
		sec1Desc:
			"Thông tin đồng bộ từ Strava dùng để phân bảng Nam/Nữ và tính mốc hoàn thành.",
		stravaLinkedBadge: "Đã kết nối Strava",
		displayNameLabel: "Tên hiển thị trên Bảng xếp hạng",
		displayNameHelp: "Cập nhật hồ sơ · Hiển thị nội bộ CLB (2–40 ký tự)",
		sexFieldLabel: "Giới tính thi đấu (Bắt buộc để xếp bảng)",
		sexMaleHint: "Xếp bảng Nam & toàn giải",
		sexFemaleHint: "Xếp bảng Nữ & toàn giải",
		sexSyncedNote: "Giới tính đã đồng bộ từ hồ sơ Strava",
		sec2Title: "2. Chọn Đội thi đấu trong sự kiện",
		sec2Desc: "Mỗi VĐV thuộc tối đa 1 đội trong sự kiện.",
		sec2DescWithLock: (dateText: string) =>
			`Mỗi VĐV thuộc tối đa 1 đội. Bạn được tự đổi đội trước mốc khoá đội ${dateText}.`,
		teamLockedBannerTitle: "Đã khoá chọn đội",
		teamLockedBannerDesc:
			"Đã quá thời hạn chọn hoặc đổi đội. Bạn vẫn có thể xác nhận đăng ký thi đấu cá nhân.",
		sec3Title: "3. Đồng bộ dữ liệu & Đồng ý điều khoản tham gia",
		sec3Desc:
			"Xác nhận quyền chia sẻ số liệu tổng hợp nội bộ CLB theo chính sách Strava API.",
		backfillNoticeStrong: "Tự động tính các bài chạy từ đầu giải:",
		backfillNoticeBody:
			"Ngay sau khi xác nhận, hệ thống tự động quét các hoạt động Strava hợp lệ của bạn trong khung giờ sự kiện và đưa lên Bảng xếp hạng trong vài giây.",
		consentLbStrong: "Đồng ý hiển thị số liệu tổng hợp trên BXH CLB:",
		consentLbBody:
			"Cho phép hiển thị tên, ảnh đại diện, đội, tổng km hợp lệ và số ngày chạy cho thành viên CLB đã đăng nhập. Không hiển thị bản đồ GPS, nhịp tim hay tên hoạt động riêng tư.",
		consentRulesStrong: "Đồng ý thể lệ chấm điểm & quy chế chống gian lận:",
		consentRulesBody:
			"Chấp thuận các ngưỡng kiểm tra tự động của sự kiện và quyết định đối soát của Ban Tổ Chức.",
		reviewPrivacyTermsCta: "Xem đầy đủ điều khoản chia sẻ số liệu",
		cancelCta: "Huỷ bỏ",
		submitCta: "Xác nhận tham gia & Đồng bộ Strava",
		sideParticipantsLabel: "Đã tham gia:",
		sideParticipantsUnit: "VĐV",
		sideRulesTitle: "Mục tiêu & Luật áp dụng cho bạn",
		errDisplayNameInvalid: "Tên hiển thị phải từ 2 đến 40 ký tự hợp lệ.",
		errSexRequired: "Vui lòng chọn hạng mục giới tính thi đấu.",
		errConsentRequired:
			"Vui lòng đánh dấu đồng ý cả hai điều khoản tham gia trước khi xác nhận.",
		errConsentApiRequired:
			"Cần xác nhận đồng ý chia sẻ số liệu CLB trước khi tham gia sự kiện.",
		errTeamLocked:
			"Thời hạn chọn đội đã kết thúc. Bạn có thể bấm xác nhận lại để tham gia cá nhân.",
		errNotJoinable: "Sự kiện hiện không mở đăng ký tham gia.",
		errBlocked:
			"Tài khoản của bạn đang bị khoá quyền tham gia hoặc thao tác trong sự kiện này.",
		errEventStarted: "Sự kiện đã bắt đầu diễn ra, không thể tự rời giải.",
		errValidation:
			"Thông tin gửi lên không hợp lệ. Vui lòng kiểm tra lại hồ sơ đăng ký.",
		errGeneric: "Không thể hoàn tất thao tác. Vui lòng thử lại.",
	},
} as const;
