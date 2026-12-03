import { shellCopy } from "@/copy/shell";

/**
 * Chuỗi giao diện dùng chung cho khung ứng dụng (Layout, HomePage, MePage, ConsentDialog — rule 11 §i18n).
 * Nội dung các màn hình tải trễ (`@/copy/privacy`, `@/copy/help`, `@/copy/events`, `@/copy/admin`…)
 * phải được trang lazy import trực tiếp để không làm phình bundle JS khởi tạo.
 */
export const copy = {
	appName: "CLB Race",
	shell: shellCopy,
	nav: {
		home: "Trang chủ",
		events: shellCopy.desktopNav.events,
		leaderboard: shellCopy.desktopNav.leaderboard,
		myProgress: shellCopy.desktopNav.myProgress,
		activityLog: shellCopy.desktopNav.activityLog,
		manageEvents: shellCopy.desktopNav.manageEvents,
		me: "Hồ sơ",
		help: "Hướng dẫn & FAQ",
		privacy: "Quyền riêng tư",
	},
	home: {
		title: "Giải chạy nội bộ CLB",
		lead: "Kết nối Strava để hoạt động chạy bộ của bạn được tự động tính km, số ngày hợp lệ và xếp hạng trong CLB.",
		points: [
			"Đăng nhập bằng tài khoản Strava, không cần mật khẩu mới.",
			"Chỉ số tổng hợp mới hiển thị cho thành viên khác.",
			"Ngắt kết nối bất cứ lúc nào.",
		],
		connectLabel: "Kết nối với Strava",
		authErrorHelpLink: "Xem hướng dẫn kết nối & cấp quyền Strava",
		termsPrefix: "Khi kết nối, bạn đồng ý với",
		privacyLink: "chính sách quyền riêng tư",
		goToMe: "Xem hồ sơ của bạn",
	},
	authError: {
		access_denied:
			"Bạn đã từ chối cấp quyền trên Strava. Hãy kết nối lại nếu muốn tham gia giải.",
		scope_missing:
			"Thiếu quyền xem hoạt động. Khi kết nối lại, hãy giữ dấu chọn “Xem dữ liệu về các hoạt động của bạn”.",
		unknown: "Đăng nhập không thành công. Vui lòng thử lại.",
	},
	consent: {
		visibleHeading: "Thành viên khác trong CLB xem được",
		neverHeading: "Không bao giờ hiển thị cho người khác",
		privacyLink: "Xem toàn văn Chính sách quyền riêng tư",
		accept: "Đồng ý và tiếp tục",
		later: "Để sau",
		saving: "Đang lưu…",
		failed: "Không lưu được lựa chọn. Vui lòng thử lại.",
	},
	me: {
		title: "Hồ sơ của bạn",
		role: { member: "Vận động viên", admin: "Quản trị viên" },
		roleLabel: "Vai trò",
		sexLabel: "Giới tính",
		sex: { M: "Nam", F: "Nữ", unknown: "Chưa có" },
		scopeLabel: "Quyền Strava",
		scopeOk: "Đầy đủ — đọc được hoạt động",
		scopeMissing: "Thiếu quyền đọc hoạt động",
		scopeHelpLink: "Xem hướng dẫn cấp quyền",
		reconnect: "Kết nối lại Strava",
		consentLabel: "Chia sẻ số liệu",
		consentGiven: (date: string) => `Đã đồng ý ngày ${date}`,
		consentMissing: "Chưa đồng ý — bạn chưa xuất hiện trên bảng xếp hạng",
		consentOpen: "Xem và đồng ý",
		logout: "Đăng xuất",
		loggingOut: "Đang đăng xuất…",
		avatarAlt: (name: string) => `Ảnh đại diện của ${name}`,
	},
	common: {
		loading: "Đang tải…",
		loadFailed: "Không tải được dữ liệu. Vui lòng tải lại trang.",
		retry: "Thử lại",
		poweredByStrava: "Powered by Strava",
		credit: "by KT_DEV",
		notFound: "Không tìm thấy trang.",
		backHome: "Về trang chủ",
	},
} as const;

export type AuthErrorCode = keyof typeof copy.authError;
