# 14 — Dashboard tổng quan toàn bộ sự kiện

Bổ sung cho [02](02-phan-tich-nghiep-vu.md) (UC-11) và [07](07-api-spec.md).

> **Cập nhật 2026-12-03:** trang **Sự kiện** không còn khối tổng quan toàn CLB. Số liệu hiển thị theo từng giải ở tab **Tổng quan** của chi tiết sự kiện (`GET /api/events/:slug/stats`, §4): tỷ lệ hợp lệ và biểu đồ km 14 ngày, cạnh 3 thẻ số sẵn có. `/api/stats/overview` vẫn còn ở API nhưng giao diện không gọi; §1–§2 mô tả endpoint này.

## 1. Mục đích

Cho **mọi thành viên đã đăng nhập và đồng ý consent** thấy nhanh sức khoẻ của cả CLB: đang có bao nhiêu sự kiện, bao nhiêu người chạy, tổng km, tỷ lệ hợp lệ. Giúp người mới biết CLB đang hoạt động và chọn sự kiện để tham gia.

## 2. Chỉ số

Tính trên các sự kiện **đang công khai** (`published = 1`, không bị khoá, [12](12-quan-ly-su-kien.md)). Bản nháp và sự kiện khoá không được tính.

| Chỉ số | Cách tính | Ghi chú |
|--------|-----------|---------|
| Sự kiện | Số sự kiện công khai; phụ: đang chạy (running + ân hạn), sắp tới | |
| Lượt tham gia | Σ `event_participants` của các sự kiện | Là **lượt**, không phải số người duy nhất: một VĐV tham gia 3 sự kiện tính 3. Có thể thêm "VĐV duy nhất" bằng `COUNT(DISTINCT user_id)` |
| Tổng quãng đường | Σ km thực của hoạt động hợp lệ (`distance_km`, không nhân hệ số) | Không dùng km điểm để tránh phóng đại bởi hệ số Chủ nhật |
| Hoạt động ghi nhận | Số bản ghi `activity_results` | |
| Tỷ lệ hợp lệ | `valid / tổng hoạt động` (cửa sổ gần đây) | Hiển thị kèm tử số/mẫu số. Hoạt động `review` chưa tính vào tử số |
| 14 ngày gần nhất | Σ km hợp lệ theo ngày địa phương | Có biểu đồ cột; Chủ nhật tô đậm (×2) |

Hai biểu đồ:
- **Quãng đường theo sự kiện:** thanh ngang, 6 sự kiện nhiều km nhất; bấm vào để mở sự kiện.
- **Trạng thái sự kiện:** thanh xếp chồng + chú giải (đang diễn ra / ân hạn / sắp diễn ra / đã kết thúc), kèm biểu đồ km 14 ngày.

## 3. Quyền riêng tư

- Chỉ **số tổng hợp cấp CLB và cấp sự kiện**, không có dữ liệu từng VĐV, nên rủi ro điều khoản Strava ([05 §7](05-tich-hop-strava.md)) thấp hơn BXH hay nhật ký hoạt động.
- **Đã chốt ([20 §8 ý 4](20-roadmap-buoc-4-admin-va-van-hanh.md)):** dashboard yêu cầu đăng nhập + consent như BXH, vì số tổng hợp vẫn là dữ liệu dẫn xuất từ Strava. Chỉ cân nhắc mở cho khách sau khi Strava xác nhận bằng văn bản.
- Cân nhắc làm tròn số (km làm tròn đơn vị) và không hiển thị chỉ số cho nhóm < 5 người nếu sau này có chia theo đội/giới tính.

## 4. API và hiệu năng

| Method | Path | Mô tả |
|--------|------|-------|
| GET | `/api/stats/overview` | Đăng nhập + consent. `{ events: {total, live, upcoming, ended, by_status}, participations, total_km, activities, valid_rate, km_14d: [{date, km, sunday}], top_events: [{slug, code, status, total_km}] }` |
| GET | `/api/events/:slug/stats` | Đăng nhập + consent. `{ activities, valid_activities, valid_rate, km_14d: [{date, km, sunday}] }`. Cửa sổ tối đa 14 ngày, kết thúc ở hôm nay hoặc ngày bế mạc, không trước ngày khai mạc; rỗng khi giải chưa bắt đầu. 1 truy vấn D1, client giữ 60 s. |

- Không truy vấn thẳng bảng lớn mỗi lần mở trang. Dùng bảng tổng hợp theo sự kiện (`user_event_stats` đã có, [04](04-thiet-ke-du-lieu.md)) cộng với đếm theo ngày; kết quả cache 60 giây bằng Cache API theo khoá cố định (không theo người xem). Quy mô ~100 VĐV thì rất nhẹ.
- Cập nhật trực tiếp: khi có thay đổi BXH, DO đã phát snapshot; client có thể tải lại `overview` mỗi vài phút hoặc theo sự kiện WebSocket `snapshot`.
- Dữ liệu mockup là số mẫu cộng từ danh sách sự kiện và hoạt động mẫu, chưa phải số thật.
