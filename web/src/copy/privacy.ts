/**
 * Nội dung Chính sách quyền riêng tư chính thức (T5.4 — docs/21 §5 T5.4, §8 ý 2, 6, 15; rule 04, rule 07).
 * Chỉ import bởi trang lazy `/privacy` để không làm tăng kích thước bundle JS khởi tạo.
 */
export const privacyCopy = {
	title: "Chính sách quyền riêng tư & dữ liệu Strava",
	badgeVersion: (version: number) => `Phiên bản điều khoản v${version}`,
	complianceBadge: "Tuân thủ Strava API Policy §7.4",
	intro:
		"CLB Race chỉ sử dụng dữ liệu từ Strava để ghi nhận, chấm hợp lệ và tổng hợp kết quả giải chạy nội bộ của câu lạc bộ. Chúng tôi cam kết tuyệt đối không bán dữ liệu, không phục vụ quảng cáo hay tiếp thị, không chia sẻ cho bên thứ ba và không dùng dữ liệu Strava để huấn luyện mô hình trí tuệ nhân tạo (AI/ML).",
	pendingConsentPrompt:
		"Bạn chưa xác nhận đồng ý bản điều khoản hiện hành. Sau khi đọc chính sách bên dưới, bạn có thể xác nhận ngay tại đây để mở đầy đủ tính năng giải đấu.",
	pendingConsentCta: "Xem và đồng ý điều khoản",
	tocLabel: "Mục lục chính sách quyền riêng tư",
	tocHeading: "Nội dung chính sách",
	toc: [
		{ id: "muc-thu-thap", label: "1. Mục đích & dữ liệu thu thập từ Strava" },
		{
			id: "muc-thanh-vien-thay",
			label: "2. Thành viên khác trong CLB thấy gì",
		},
		{
			id: "muc-khong-hien-thi",
			label: "3. Dữ liệu không bao giờ hiển thị cho thành viên khác",
		},
		{
			id: "muc-admin-giam-sat",
			label: "4. Ban tổ chức thấy gì & giám sát nhật ký bất biến",
		},
		{
			id: "muc-luu-tru-sao-luu",
			label: "5. Thời gian lưu trữ & sao lưu mã hoá 14 ngày",
		},
		{
			id: "muc-xoa-tai-khoan",
			label: "6. Ngắt kết nối Strava & yêu cầu xoá tài khoản",
		},
		{ id: "muc-lien-he", label: "7. Liên hệ Ban tổ chức & hỗ trợ CLB" },
	],
	sections: {
		collection: {
			id: "muc-thu-thap",
			heading: "1. Mục đích & dữ liệu thu thập từ Strava",
			lead: "Khi bạn bấm “Connect with Strava”, ứng dụng chỉ yêu cầu quyền đọc hồ sơ cơ bản và hoạt động thể thao của bạn. Hệ thống không bao giờ tạo mới, chỉnh sửa hay xoá hoạt động trên tài khoản Strava gốc của bạn.",
			items: [
				"Thông tin tài khoản: định danh vận động viên từ Strava (kèm mã băm một chiều để nối lại đúng tài khoản nếu đăng nhập lại), tên hiển thị, ảnh đại diện và giới tính phục vụ phân bảng thi đấu.",
				"Thông tin hoạt động trong khung giờ sự kiện: bộ môn, thời điểm bắt đầu, thời gian di chuyển/tổng thời gian, quãng đường, độ cao đạt được, tên thiết bị đồng hồ/điện thoại, chế độ hiển thị riêng tư và các chỉ số dẫn xuất phục vụ kiểm tra thể lệ.",
				"Bảo vệ khoá kết nối: khoá truy cập Strava được mã hoá an toàn trên máy chủ trước khi lưu trữ; không bao giờ lưu bản rõ hay ghi ra nhật ký vận hành.",
				"Giới hạn mục đích sử dụng: dữ liệu chỉ dùng để tính điểm giải chạy nội bộ CLB; không bán, không chia sẻ cho đối tác quảng cáo và không đưa vào bất kỳ bộ dữ liệu huấn luyện trí tuệ nhân tạo (AI/ML) nào.",
			],
		},
		memberVisibility: {
			id: "muc-thanh-vien-thay",
			heading: "2. Thành viên khác trong CLB thấy gì",
			lead: "Bảng xếp hạng, bảng thống kê tổng hợp CLB và nhật ký hoạt động chỉ mở cho thành viên đã đăng nhập và đồng ý bản điều khoản hiện hành (khách chưa đăng nhập không xem được). Phạm vi hiển thị tuân theo cấu hình công bố của từng sự kiện:",
			modes: [
				{
					title: "Bảng xếp hạng & bảng thống kê tổng hợp CLB",
					detail:
						"Ở chế độ hiển thị nội bộ thành viên, các thành viên CLB đã đăng nhập thấy tên hiển thị, ảnh đại diện, đội thi đấu, tổng km hợp lệ, km điểm, số ngày chạy hợp lệ và thứ hạng trên BXH cùng chỉ số tổng hợp toàn giải. Khi sự kiện đặt chế độ chỉ xem cá nhân, mỗi vận động viên chỉ thấy kết quả và thứ hạng của chính mình.",
				},
				{
					title: "Nhật ký hoạt động theo từng sự kiện",
					detail:
						"Khi sự kiện mở nhật ký tóm tắt, thành viên CLB chỉ thấy ngày địa phương, bộ môn, quãng đường, thời gian di chuyển, pace trung bình và trạng thái chấm điểm. Khi sự kiện tắt nhật ký chung, trang nhật ký toàn CLB đóng hoàn toàn — bạn vẫn luôn xem đầy đủ nhật ký cá nhân của riêng mình.",
				},
				{
					title: "Hoạt động riêng tư “Chỉ mình tôi” (Only Me) trên Strava",
					detail:
						"Các buổi chạy đặt chế độ “Only Me” (Chỉ mình tôi) trên Strava vẫn được hệ thống tính km và ngày hợp lệ bình thường cho bạn và đội thi đấu; trên nhật ký chung (nếu sự kiện bật), thành viên khác chỉ thấy nhãn “Hoạt động riêng tư” mà không thấy pace hay chi tiết buổi chạy.",
				},
			],
		},
		neverVisible: {
			id: "muc-khong-hien-thi",
			heading: "3. Những dữ liệu KHÔNG BAO GIỜ hiển thị cho thành viên khác",
			lead: "Mọi dữ liệu chi tiết cá nhân và sức khoẻ đều được lọc bỏ trực tiếp trên máy chủ trước khi phản hồi gửi tới trình duyệt — tuyệt đối không gửi dữ liệu nhạy cảm xuống trình duyệt rồi mới ẩn bằng giao diện:",
			serverNote:
				"Ngoài danh sách trên, các mã lý do bị loại/chờ duyệt của từng buổi chạy và lý do ghi đè của Ban tổ chức chỉ hiển thị cho chính chủ sở hữu hoạt động đó.",
		},
		adminAudit: {
			id: "muc-admin-giam-sat",
			heading: "4. Ban tổ chức thấy gì & cơ chế giám sát minh bạch",
			lead: "Quản trị viên Ban tổ chức (BTC) chỉ truy cập dữ liệu kỹ thuật nhằm đảm bảo tính công bằng của giải đấu, xét duyệt hoạt động chờ kiểm tra và giải quyết khiếu nại của vận động viên.",
			items: [
				"Phạm vi xem của Quản trị viên: chi tiết từng km (splits), tuyến đường chuẩn hoá phục vụ đối chiếu, thiết bị ghi nhận, chỉ số dẫn xuất nhịp tim/nhịp bước chân và mức độ bất thường gợi ý của hệ thống.",
				"Ghi vết tự động khi xem hoạt động riêng tư: mỗi khi Quản trị viên mở xem chi tiết hoạt động riêng tư của vận động viên, hệ thống tự động ghi lại người xem và thời điểm thực hiện.",
				"Nhật ký kiểm tra bất biến của Ban tổ chức: mọi thao tác xem dữ liệu riêng tư, duyệt/từ chối hoạt động, chặn/gỡ chặn hay chốt/mở khoá giải đều ghi vào sổ nhật ký chỉ cho phép ghi thêm (không ai có quyền sửa hoặc xoá) và bắt buộc nêu rõ lý do tối thiểu 10 ký tự đối với mọi quyết định phê duyệt.",
			],
		},
		retentionBackup: {
			id: "muc-luu-tru-sao-luu",
			heading: "5. Thời gian lưu trữ & Sao lưu mã hoá 14 ngày",
			lead: "Chúng tôi giới hạn chặt chẽ vòng đời lưu trữ dữ liệu trên cả hệ thống vận hành chính thức lẫn bản sao lưu dự phòng sự cố:",
			items: [
				"Trong thời gian duy trì tài khoản: hồ sơ và hoạt động thuộc khung giờ sự kiện được lưu trữ an toàn để tính bảng xếp hạng và giúp bạn tra cứu lịch sử thi đấu qua các mùa giải.",
				"Bản sao lưu mã hoá tự động xoá sau 14 ngày: hằng ngày hệ thống tạo bản sao lưu dự phòng đã mã hoá bằng khoá bảo mật riêng và tự động xoá vĩnh viễn các bản sao lưu cũ sau đúng 14 ngày.",
				"Đảm bảo hạn 30 ngày của Strava API Policy §7.4: nhờ dữ liệu trên hệ thống chính bị xoá ngay lập tức khi thu hồi kết nối và bản sao lưu mã hoá tự huỷ sau tối đa 14 ngày, toàn bộ dữ liệu Strava của bạn chắc chắn được xoá hoàn tất trong thời hạn ≤ 30 ngày theo quy định bắt buộc của Strava.",
			],
		},
		deletion: {
			id: "muc-xoa-tai-khoan",
			heading: "6. Ngắt kết nối Strava & Yêu cầu xoá tài khoản",
			lead: "Bạn có toàn quyền ngắt kết nối trên ứng dụng Strava bất cứ lúc nào hoặc gửi yêu cầu tới Ban tổ chức để xoá tài khoản khỏi hệ thống:",
			deletedHeading: "Xoá tức thì khỏi hệ thống vận hành",
			deletedItems: [
				"Khoá kết nối Strava (đồng thời thu hồi uỷ quyền đối với ứng dụng), phiên đăng nhập trên mọi thiết bị và tiến trình đồng bộ.",
				"Toàn bộ danh sách hoạt động, lịch sử biến động và kết quả chấm điểm từng buổi chạy của bạn.",
				"Tên thật, ảnh đại diện và giới tính trên hồ sơ người dùng.",
			],
			retainedHeading: "Dữ liệu giữ lại ở dạng ẩn danh theo điều lệ CLB",
			retainedItems: [
				"Kết quả tổng hợp trên các giải đã chốt chính thức được giữ nguyên thứ hạng lịch sử dưới tên ẩn danh “VĐV đã rời” kèm số thứ tự ẩn danh.",
				"Hồ sơ chặn/kháng nghị đang hiệu lực và nhật ký kiểm tra bất biến của Ban tổ chức chỉ giữ tham chiếu ẩn danh (kèm mã băm một chiều để ngăn tạo lại tài khoản lách kỷ luật), tuyệt đối không chứa bất kỳ dữ liệu hoạt động Strava nào.",
			],
		},
		contact: {
			id: "muc-lien-he",
			heading: "7. Liên hệ Ban tổ chức & kênh hỗ trợ CLB",
			lead: "Nếu bạn có câu hỏi về quyền riêng tư, cần đối chiếu quãng đường, báo lỗi đồng bộ hoặc gửi yêu cầu liên quan đến dữ liệu cá nhân, vui lòng liên hệ trực tiếp Ban tổ chức qua kênh thông báo chính thức của CLB chạy bộ.",
			privacyTip:
				"Lưu ý bảo mật khi nhờ hỗ trợ trong nhóm CLB: chỉ gửi mã hoạt động của chính bạn và ảnh chụp trang Tiến độ của tôi — không đăng ảnh chụp có thông tin của thành viên khác.",
			helpCta: "Xem Hướng dẫn & Câu hỏi thường gặp",
			profileCta: "Quản lý kết nối & tài khoản",
		},
	},
	revoke:
		"Bạn có thể thu hồi quyền truy cập trực tiếp tại Strava → Cài đặt → Ứng dụng của tôi hoặc liên hệ Ban tổ chức để yêu cầu xoá tài khoản khỏi hệ thống. Khi thu hồi hoặc được Ban tổ chức xoá, toàn bộ dữ liệu Strava của bạn (hoạt động, tên, ảnh, giới tính) bị xoá ngay khỏi hệ thống; kết quả chính thức của các giải đã chốt chỉ còn ở dạng ẩn danh (“VĐV đã rời”).",
} as const;
