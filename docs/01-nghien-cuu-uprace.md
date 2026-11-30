# 01 — Nghiên cứu UpRace

## 1. UpRace là gì

- Giải chạy **trực tuyến vì cộng đồng** của VNG, tổ chức từ ~2019. Theo trang chủ: 914.000+ người chạy, 27 triệu km tích lũy, 36 tỷ đồng đóng góp cho tổ chức xã hội, 62 quốc gia.
- Mô hình: VĐV chạy ở bất cứ đâu, ghi bằng app UpRace hoặc thiết bị/ứng dụng kết nối (Strava, Garmin…). **Mỗi km hợp lệ được doanh nghiệp quy đổi thành tiền** quyên góp.
- Sự kiện chính (Flagship) kéo dài ~24 ngày (2026: 10/10 – 01/11), kèm sự kiện offline "UpRace Day".
- UpRace còn có **công cụ cho tổ chức tự tạo sự kiện** (event.uprace.org): BXH, thể lệ, đội nhóm, VĐV, hoạt động, phần thưởng, dashboard. Đây là phương án thay thế cần cân nhắc (xem [02 §5](02-phan-tich-nghiep-vu.md#5-so-sánh-phương-án)).

## 2. Luật hoạt động hợp lệ (tổng hợp nhiều mùa)

Thể lệ UpRace **thay đổi theo năm và theo từng giải con**. Bảng dưới gom các luật đã công bố; cột "Đề xuất mặc định" là giá trị đặt sẵn cho CLB.

| Luật | UpRace (nguồn) | Đề xuất mặc định |
|------|----------------|------------------|
| Môn | Chạy bộ (các mùa đầu cho cả đi bộ cùng ngưỡng pace) | Run (+ tuỳ chọn Walk) |
| Pace trung bình hợp lệ | 3:30 – 15:00 phút/km (giải hiện hành trên uprace.org); 4:00 – 15:00 (2021) | 3:30 – 15:00 |
| Cự ly tối thiểu / hoạt động | 1 km | 1 km |
| Nhập tay (manual) | Không công nhận | Loại |
| Hạn đồng bộ | Ghi nhận trong vòng **72 giờ** kể từ lúc bắt đầu, và không muộn hơn ngày cuối sự kiện | 72 giờ |
| Trùng thời gian (nhiều app/thiết bị cùng ghi) | Chỉ tính 1 hoạt động theo thứ tự ưu tiên thiết bị | Dedupe theo khoảng thời gian chồng lấn |
| Pace từng km bất thường (pace TB hợp lệ) | BTC xem xét từng trường hợp | Gắn cờ `review`, admin duyệt |
| Ngày nhân hệ số | **Chủ nhật nhân đôi km** (giải hiện hành) | Hệ số theo thứ / theo ngày cụ thể, cấu hình được |
| Hoàn thành giải | **12 ngày hoạt động hợp lệ + tối thiểu 60 km** | 12 ngày + 60 km (có thể tách theo giới tính) |
| Thành tích lớn | ≥ 500 km phải dùng thiết bị đeo tay chuyên dụng (2023) | Tuỳ chọn: ngưỡng km bắt buộc thiết bị |
| Thời gian | Theo giờ Việt Nam, 00:00 ngày đầu – 23:59 ngày cuối | TZ `Asia/Ho_Chi_Minh` |

Các giải nội bộ chạy trên nền tương tự (VietRace365, 84race) dùng biến thể: pace 4:00–10:00 hoặc 4:00–12:00, cự ly tối thiểu 2 km. → Xác nhận lại việc **phải cấu hình hoá**.

> Chưa lấy được văn bản thể lệ đầy đủ của mùa 2026 (trang uprace.org render phía client). Trước khi chốt luật cho giải đầu tiên, BTC CLB nên đọc thể lệ mùa gần nhất trong app UpRace và đối chiếu bảng trên.

## 3. Cách UpRace xếp hạng

- **Cá nhân:** theo tổng km hợp lệ (đã nhân hệ số). Có thể lọc theo giới tính, theo đội/tổ chức.
- **Đội/Tổ chức:** theo tổng km của thành viên. Do đội lớn luôn thắng, các giải thường có thêm BXH **km trung bình/thành viên**, hoặc chia nhóm theo quy mô.
- **Hoàn thành:** cờ riêng, không phụ thuộc thứ hạng (đủ số ngày + km).
- Tie-break (UpRace không công bố rõ) → đề xuất: tổng km ↓, số ngày hợp lệ ↓, thời điểm đạt tổng km đó ↑ (ai đạt trước xếp trên).

## 4. Tính năng giao diện tham khảo

- BXH cá nhân / đội, tìm kiếm, lọc giới tính, xem theo ngày.
- Trang đội: danh sách thành viên + đóng góp.
- Trang cá nhân: tiến độ (km, số ngày / mục tiêu), danh sách hoạt động kèm **trạng thái hợp lệ + lý do** (phần này giảm hẳn khiếu nại).
- Tổng km toàn giải + quy đổi (tiền/cây xanh… nếu CLB có mục tiêu gây quỹ).

## 5. Những gì KHÔNG cần sao chép

- App ghi GPS riêng: dùng Strava làm nguồn.
- Thanh toán/quyên góp, nhà tài trợ, đa tổ chức: ngoài phạm vi một CLB ~100 người.

## Nguồn

- https://uprace.org/ và https://uprace.org/event (pace 3:30–15:00, ≥1 km, 12 ngày + 60 km, Chủ nhật x2)
- https://cellphones.com.vn/sforum/dang-ky-tham-gia-giai-uprace (manual không công nhận; trùng thời gian chỉ tính 1)
- https://phunu.khanhhoa.gov.vn/article/tin-tuc-su-kien/giai-chay-uprace-2023-hanh-trinh-hanh-phuc.html (72 giờ; ≥500 km cần thiết bị đeo)
- https://tinhte.vn/thread/luu-y-khi-chay-su-kien-uprace-2021-tham-gia-vao-doi-nhung-chua-vao-doi-di-bo-co-hop-le-khong.3428305/ (2021: pace 4–15, đi bộ)
- https://vietrace365.vn/races/kvt-run-bike-uprace-2024-quy-i-no-luc-but-pha , https://84race.com/thu-thach-hitachi-viet-nam-uprace-2025--vi-mot-asean-tuoi-sang-hon-hitachi-vietnam-uprace-2025--wellbeing-for-a-brighter-asean-dr15020 (biến thể pace 4–10, 4–12, tối thiểu 2 km; split bất thường xét riêng)
