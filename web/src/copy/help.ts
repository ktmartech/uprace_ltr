/**
 * Chuỗi giao diện tiếng Việt cho trang Hướng dẫn & Câu hỏi thường gặp (`/help`, T5.4 — docs/21 §5 T5.4, rule 11 §i18n).
 * Tách module riêng để chỉ tải khi người dùng mở route lazy `/help`.
 */
export const helpCopy = {
	categoryBadge: "Cẩm nang vận động viên CLB",
	title: "Hướng dẫn vận động viên & Câu hỏi thường gặp",
	lead: "Cẩm nang kết nối Strava, tra cứu bảng mã lý do chấm điểm tự động, đồng bộ lại hoạt động, bảo vệ quyền riêng tư khi chạy và quản lý tài khoản trong giải chạy nội bộ CLB.",
	tocLabel: "Mục lục hướng dẫn vận động viên",
	tocHeading: "Nội dung hướng dẫn",
	toc: [
		{ id: "muc-ket-noi", label: "1. Kết nối Strava & cấp quyền đọc hoạt động" },
		{ id: "muc-ma-ly-do", label: "2. Bảng mã lý do chấm điểm tiếng Việt" },
		{
			id: "muc-dong-bo",
			label: "3. Nút “Đồng bộ lại 7 ngày” & đối chiếu km",
		},
		{ id: "muc-khang-nghi", label: "4. Quy trình kháng nghị khi bị chặn" },
		{
			id: "muc-only-me",
			label: "5. Đặt “Only Me” trên Strava không mất km",
		},
		{
			id: "muc-xoa-tai-khoan",
			label: "6. Ngắt kết nối Strava & yêu cầu xoá tài khoản",
		},
	],
	connect: {
		id: "muc-ket-noi",
		heading: "1. Kết nối Strava & cấp quyền đọc hoạt động",
		lead: "Hệ thống tự động đồng bộ hoạt động từ Strava mà không cần bạn nhập tay hay gửi ảnh chụp màn hình.",
		steps: [
			"Bấm nút cam “Connect with Strava” trên thanh đầu trang hoặc trang chủ để chuyển sang cổng xác thực chính thức của Strava.",
			"Tại màn hình cấp quyền của Strava, giữ nguyên dấu chọn ở mục “Xem dữ liệu về các hoạt động của bạn” (bao gồm cả hoạt động đặt chế độ riêng tư) để hệ thống ghi nhận đầy đủ các buổi chạy hợp lệ.",
			"Sau khi đăng nhập lần đầu (hoặc khi chính sách quyền riêng tư cập nhật phiên bản mới), đọc kỹ và bấm “Đồng ý và tiếp tục” trên hộp thoại Chia sẻ số liệu trong CLB.",
			"Vào mục Sự kiện, chọn giải đang mở và bấm Tham gia sự kiện (chọn đội thi đấu nếu giải chia đội) để hệ thống tự động quét lịch sử hoạt động từ thời điểm khai mạc.",
		],
		troubleshootTitle: "Cách xử lý khi gặp lỗi đăng nhập hoặc thiếu quyền",
		troubleshootItems: [
			"Nếu thấy cảnh báo thiếu quyền đọc hoạt động: mở trang Hồ sơ cá nhân, bấm “Kết nối lại Strava” và giữ đầy đủ dấu chọn cho phép xem hoạt động.",
			"Nếu lỡ bấm Từ chối / Huỷ trên màn hình Strava: chỉ cần bấm lại nút “Connect with Strava” để thực hiện lại từ đầu.",
		],
	},
	reasons: {
		id: "muc-ma-ly-do",
		heading: "2. Vì sao hoạt động bị loại, chờ duyệt hoặc điều chỉnh km?",
		lead: "Mỗi buổi chạy sau khi đồng bộ được chấm tự động theo thể lệ riêng của từng sự kiện. Chỉ chính bạn (chủ hoạt động) và Ban tổ chức mới nhìn thấy các mã lý do dưới đây trong mục Nhật ký của tôi:",
		searchPlaceholder:
			"Tìm theo mã (vd: MANUAL, PACE_TOO_SLOW, DAILY_CAP) hoặc nội dung...",
		searchAriaLabel: "Tìm mã lý do hoặc nội dung giải thích tiếng Việt",
		filterAriaLabel: "Lọc nhóm mã lý do chấm điểm",
		filters: {
			all: "Tất cả mã",
			reject: "Bị loại",
			review: "Chờ duyệt",
			other: "Trùng lặp & Thông tin",
		},
		groups: {
			reject: {
				badge: "Bị loại",
				title: "Nhóm mã Bị loại (0 km)",
				description:
					"Hoạt động vi phạm điều kiện cứng của thể lệ sự kiện và không được cộng vào tổng km hợp lệ.",
			},
			review: {
				badge: "Chờ duyệt",
				title: "Nhóm mã Chờ duyệt (Ban tổ chức kiểm tra thủ công)",
				description:
					"Hoạt động có thông số kỹ thuật bất thường cần Ban tổ chức xác minh thêm. Khi BTC duyệt hợp lệ hoặc từ chối, lý do quyết định sẽ hiển thị trực tiếp trên bài chạy của bạn.",
			},
			duplicate: {
				badge: "Trùng lặp",
				title: "Nhóm mã Trùng lặp (chống cộng đôi cùng buổi chạy)",
				description:
					"Khi hai thiết bị cùng ghi nhận một buổi chạy (ví dụ vừa đeo đồng hồ Garmin/Coros vừa bật ứng dụng điện thoại), hệ thống ưu tiên giữ 1 bản ghi từ đồng hồ chuyên dụng và đánh dấu bản còn lại là trùng lặp.",
			},
			info: {
				badge: "Thông tin",
				title: "Nhóm mã Thông tin & Hệ số điểm",
				description:
					"Ghi chú bổ sung giải thích cách quy đổi km điểm (nhân hệ số ngày đặc biệt, áp trần km ngày, hoặc đã được BTC phê duyệt thủ công).",
			},
		},
		colCode: "Mã kiểm tra",
		colExplanation: "Ý nghĩa hiển thị cho vận động viên",
		duplicateParamNote:
			"Trong Nhật ký của tôi, mã này đi kèm số thứ tự của buổi chạy được giữ lại để bạn dễ đối chiếu.",
		emptySearch: "Không tìm thấy mã lý do khớp với từ khoá đang nhập.",
		clearSearch: "Xoá tìm kiếm",
	},
	resync: {
		id: "muc-dong-bo",
		heading: "3. Cách dùng nút “Đồng bộ lại 7 ngày” & đối chiếu km",
		lead: "Thông thường buổi chạy mới trên Strava tự động xuất hiện trên Bảng xếp hạng trong vòng vài phút nhờ cơ chế đồng bộ tự động và chu kỳ đối soát định kỳ 3 giờ/lần.",
		items: [
			"Khi nào nên bấm “Đồng bộ lại 7 ngày”: khi Strava gửi trễ tín hiệu đồng bộ, khi bạn vừa chỉnh sửa lại thông tin buổi chạy trên Strava, hoặc khi thấy thông báo đồng bộ lịch sử tạm gián đoạn.",
			"Vị trí nút bấm: mở trang sự kiện → tab “Tiến độ của tôi” → khung “Đồng bộ & Bảo mật dữ liệu” ở cột bên phải → bấm “Đồng bộ lại 7 ngày”.",
			"Giới hạn tần suất 1 lần / 10 phút: để bảo vệ hạn mức kết nối Strava chung cho toàn CLB, mỗi tài khoản được yêu cầu quét lại tối đa 1 lần trong mỗi 10 phút. Nếu bấm liên tiếp, hệ thống sẽ nhắc bạn chờ tối đa 10 phút trước khi thử lại.",
			"Cách tự đối chiếu km: ngay trong thẻ Tiến độ hoàn thành, hệ thống đặt cạnh nhau hai chỉ số “Km được tính” và “Km trên Strava cùng môn trong thời gian giải”. Nếu có chênh lệch, hãy bấm “Xem lý do trong Nhật ký của tôi” để kiểm tra từng buổi chạy.",
		],
	},
	appeal: {
		id: "muc-khang-nghi",
		heading: "4. Quy trình gửi kháng nghị khi tài khoản bị chặn",
		lead: "Hệ thống tự động chỉ gắn cờ gợi ý — KHÔNG BAO GIỜ tự động khoá hay chặn vận động viên. Mọi quyết định chặn đều do Quản trị viên Ban tổ chức thực hiện kèm lý do công khai.",
		steps: [
			"Xem thông tin hạn chế: khi tài khoản đang bị chặn (trong phạm vi 1 sự kiện hoặc toàn CLB), biểu ngữ cảnh báo hiển thị rõ phạm vi, thời hạn hiệu lực và lý do công khai tại trang sự kiện cũng như trang Hồ sơ cá nhân.",
			"Gửi giải trình trực tiếp trên ứng dụng: bấm nút “Gửi kháng nghị” ngay trên biểu ngữ cảnh báo, nhập nội dung giải trình từ 10 đến 1.000 ký tự (nêu rõ hoàn cảnh buổi chạy, thiết bị đồng hồ sử dụng hoặc dữ liệu đối chứng trên Strava).",
			"Giới hạn 1 kháng nghị đang chờ xử lý: mỗi quyết định chặn cho phép gửi tối đa 1 đơn kháng nghị đang mở để Ban tổ chức tập trung rà soát dứt điểm.",
			"Xét duyệt độc lập bởi Quản trị viên thứ hai: đơn kháng nghị bắt buộc do một Quản trị viên khác với người đã ra quyết định chặn trực tiếp xem xét. Nếu kháng nghị được chấp nhận, trạng thái chặn được gỡ bỏ và thứ hạng của bạn tự động khôi phục ngay lập tức.",
		],
	},
	onlyMe: {
		id: "muc-only-me",
		heading: "5. Đặt hoạt động “Only Me” trên Strava mà không làm mất km",
		lead: "Bạn hoàn toàn có thể bảo vệ quyền riêng tư tối đa trên Strava (ẩn lộ trình chạy gần nhà/cơ quan, ẩn giờ chạy) mà vẫn thi đấu trọn vẹn cùng CLB:",
		items: [
			"Trên ứng dụng Strava: khi lưu buổi chạy mới (hoặc trong Cài đặt quyền riêng tư mặc định của Strava), chọn chế độ hiển thị “Only Me” (Chỉ mình tôi).",
			"Không mất bất kỳ km nào: nhờ quyền đọc hoạt động bạn đã cấp khi kết nối Strava, hệ thống vẫn ghi nhận và tính đủ 100% km hợp lệ, hệ số nhân ngày Chủ nhật/lễ và số ngày hoàn thành như hoạt động công khai.",
			"Bảo mật tuyệt đối trước thành viên khác: trên trang Nhật ký hoạt động CLB (nếu sự kiện mở), hoạt động này chỉ xuất hiện với nhãn “Hoạt động riêng tư” — ẩn toàn bộ chi tiết đối với các thành viên khác.",
		],
	},
	deleteAccount: {
		id: "muc-xoa-tai-khoan",
		heading: "6. Cách ngắt kết nối Strava & yêu cầu xoá tài khoản",
		lead: "Để tránh thao tác nhầm làm mất dữ liệu thi đấu giữa mùa giải, việc xoá tài khoản khỏi hệ thống được thực hiện qua ngắt kết nối trên Strava hoặc qua Ban tổ chức:",
		steps: [
			"Cách 1 (tự động từ Strava): Mở ứng dụng hoặc trang web Strava → Cài đặt (Settings) → Ứng dụng của tôi (My Apps) → bấm Thu hồi quyền truy cập (Revoke Access) đối với CLB Race.",
			"Cách 2 (nhờ Ban tổ chức hỗ trợ): Nhắn tin cho Quản trị viên qua kênh hỗ trợ chính thức của CLB để yêu cầu xoá tài khoản khỏi hệ thống.",
			"Ngay khi hệ thống nhận tín hiệu thu hồi từ Strava hoặc Quản trị viên xác nhận xoá, toàn bộ khoá kết nối, hoạt động, kết quả từng buổi chạy, tên thật, ảnh đại diện và phiên đăng nhập của bạn được xoá sạch ngay lập tức (bản sao lưu mã hoá tự động xoá sau 14 ngày). Kết quả tổng của các giải đã chốt trước đó chỉ giữ ở dạng ẩn danh “VĐV đã rời”.",
		],
		footerNote:
			"Nếu bạn chỉ muốn tạm thoát phiên làm việc trên thiết bị hiện tại mà không làm mất dữ liệu thi đấu, hãy bấm nút “Đăng xuất” tại trang Hồ sơ cá nhân.",
		privacyLinkCta: "Đọc toàn văn Chính sách quyền riêng tư",
		profileLinkCta: "Đi tới Hồ sơ cá nhân",
	},
} as const;
