/**
 * Chuỗi giao diện khung ứng dụng (topbar, điều hướng di động, chỉ báo real-time, chân trang).
 * Tách module riêng trong `web/src/copy/` để các màn hình Sprint 3 bổ sung không đụng nhau.
 */
export const shellCopy = {
	brandMark: "UR",
	brandSub: "Club Edition",
	brandAriaLabel: "Trang chủ CLB Race",
	skipToMain: "Bỏ qua tới nội dung",
	desktopNavLabel: "Điều hướng chính",
	mobileNavLabel: "Điều hướng di động",
	desktopNav: {
		events: "Sự kiện",
		leaderboard: "Bảng xếp hạng",
		myProgress: "Tiến độ của tôi",
	},
	mobileNav: {
		events: "Sự kiện",
		boards: "Bảng đấu",
		mine: "Của tôi",
	},
	live: {
		liveWs: "LIVE · WS",
		liveWsTitle: "Kết nối thời gian thực đang hoạt động",
		livePolling: "Cập nhật 30 s",
		livePollingTitle: "Tự động cập nhật mỗi 30 giây",
	},
	footer: {
		stackNote: "Cloudflare Workers + D1 + Durable Objects",
		compliance:
			"Chỉ lưu & hiển thị chỉ số tổng hợp nội bộ CLB theo sự đồng ý của thành viên.",
	},
	stubs: {
		eventsTitle: "Sự kiện CLB",
		eventsLead: "Danh sách giải chạy nội bộ CLB đang được cập nhật.",
		eventDetailTitle: "Chi tiết sự kiện",
		joinTitle: "Tham gia sự kiện",
		leaderboardTitle: "Bảng xếp hạng",
		teamDetailTitle: "Thành viên đội thi đấu",
		myProgressTitle: "Tiến độ của tôi",
	},
} as const;
