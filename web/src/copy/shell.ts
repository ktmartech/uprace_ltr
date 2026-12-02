/**
 * Chuỗi giao diện khung ứng dụng (topbar, điều hướng di động, chỉ báo real-time, chân trang).
 * Tách module riêng trong `web/src/copy/` để các màn hình Sprint 3 bổ sung không đụng nhau.
 */
export const shellCopy = {
	brandMark: "UR",
	brandAriaLabel: "Trang chủ CLB Race",
	skipToMain: "Bỏ qua tới nội dung",
	desktopNavLabel: "Điều hướng chính",
	mobileNavLabel: "Điều hướng di động",
	desktopNav: {
		events: "Sự kiện",
		leaderboard: "Bảng xếp hạng",
		myProgress: "Tiến độ của tôi",
		activityLog: "Nhật ký hoạt động",
		manageEvents: "Quản lý sự kiện",
	},
	mobileNav: {
		events: "Sự kiện",
		boards: "Bảng đấu",
		activities: "Nhật ký",
		mine: "Của tôi",
		admin: "Quản trị",
	},
	live: {
		liveWs: "Trực tiếp",
		liveWsTitle: "Tự động cập nhật thời gian thực",
		livePolling: "Cập nhật 30 s",
		livePollingTitle: "Tự động cập nhật mỗi 30 giây",
	},
	footer: {
		compliance:
			"Chỉ lưu & hiển thị chỉ số tổng hợp nội bộ CLB theo sự đồng ý của thành viên.",
	},
} as const;
