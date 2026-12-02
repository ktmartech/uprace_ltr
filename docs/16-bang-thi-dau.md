# 16 — Bảng thi đấu (event boards) và đội, cấu hình trong tạo/sửa sự kiện

Bổ sung cho [02](02-phan-tich-nghiep-vu.md) (UC-12, BR-33..36), [04](04-thiet-ke-du-lieu.md), [07](07-api-spec.md) và [12](12-quan-ly-su-kien.md). Mockup: tab **Bảng thi đấu** trong trang tạo/sửa sự kiện; trang công khai đọc đúng bảng của sự kiện đang xem.

## 1. Khái niệm

Một **sự kiện** có một hoặc nhiều **bảng thi đấu** (board). Mỗi bảng là một bảng xếp hạng độc lập với bộ lọc và mục tiêu hoàn thành riêng. Ví dụ sự kiện "50 năm ĐLPC":

| Bảng | Hình thức | Giới tính | Mục tiêu |
|------|-----------|-----------|----------|
| 50Y-ĐLPC (VĐV Nam) | Cá nhân | Nam | Theo luật (72 km / 12 ngày) |
| 50Y-ĐLPC (VĐV Nữ) | Cá nhân | Nữ | Theo luật (60 km / 12 ngày) |
| TEAM ĐLPC · Đồng đội (4 đội) | Đồng đội | — | 800 km |
| Bảng chung toàn CLB | Cá nhân mở rộng | Tất cả | Theo luật |

Trước đây các bảng này là dữ liệu cố định; nay BTC tạo và chỉnh ngay khi tạo sự kiện.

## 2. Thuộc tính bảng

| Trường | Giá trị | Ghi chú |
|--------|---------|---------|
| `name` | ≥ 3 ký tự, không trùng trong cùng sự kiện | |
| `format` | `Cá nhân` · `Đồng đội` · `Cá nhân mở rộng` | `Cá nhân` thường đi kèm lọc giới tính; `Cá nhân mở rộng` là bảng chung |
| `sex_filter` | `all` · `M` · `F` | Bảng đồng đội luôn `all` (vô hiệu hoá chọn) |
| `goal_km` | số ≥ 0 hoặc **để trống** | Trống = lấy `finish_min_km` của luật theo giới tính của bảng (nam / nữ / mặc định). **Bảng đồng đội bắt buộc nhập** (tổng km đội), gợi ý 800 |
| `goal_days` | số ≥ 0 hoặc để trống | Trống = `finish_min_days` của luật |
| `sports` | Lấy từ bộ môn hợp lệ của sự kiện | Hiển thị trên thẻ bảng, không sửa riêng từng bảng |
| `sort_order` | Thứ tự hiển thị | Theo thứ tự trong form |

Thời gian diễn ra của bảng luôn bằng thời gian sự kiện (không cấu hình riêng).

**Quan hệ với luật:** `rules_json` ([06](06-rule-engine.md)) quyết định *hoạt động nào hợp lệ và tính điểm thế nào*; bảng thi đấu quyết định *ai xếp cùng bảng và mục tiêu để được coi là hoàn thành*. Để trống mục tiêu giúp hai thứ khớp nhau mặc định; đặt giá trị cụ thể sẽ ghi đè luật chỉ cho bảng đó.

## 3. Đội thi đấu

- Đội thuộc **sự kiện** (bảng `teams` đã có, [04](04-thiet-ke-du-lieu.md)): tên, đội trưởng.
- Mục *Đội thi đấu* chỉ hiện khi sự kiện có ít nhất một bảng `Đồng đội`.
- Kiểm tra khi lưu: tối thiểu **2 đội**, tên không rỗng và không trùng, mỗi bảng đồng đội phải có mục tiêu km.
- VĐV chọn/đổi đội trước `team_lock_at` ([BR-01](02-phan-tich-nghiep-vu.md)); xoá đội đã có thành viên cần chuyển thành viên sang đội khác trước (bản thật; mockup chưa chặn).

## 4. Giao diện trong tạo/sửa sự kiện

Trang tạo/sửa có các tab: **Thông tin sự kiện · Bảng thi đấu (n) · Cấu hình luật** (+ các tab vận hành khi sự kiện đã xuất bản, [12](12-quan-ly-su-kien.md)).

Tab **Bảng thi đấu**:
- Danh sách thẻ bảng đánh số; mỗi thẻ gồm tên, hình thức, giới tính, mục tiêu km, số ngày; gợi ý trợ giúp theo hình thức. Nút **Thêm bảng**; nút xoá (vô hiệu khi chỉ còn 1 bảng).
- Đổi hình thức sang *Đồng đội* tự đặt giới tính `all`, điền sẵn mục tiêu 800 km nếu trống và hiện mục *Đội thi đấu* bên dưới.
- Sự kiện mới khởi tạo sẵn 1 bảng chung ("Bảng chung · <mã>"); BTC sửa/thêm tuỳ ý.
- **Lưu cùng sự kiện:** chỉnh sửa nằm trong bản nháp, chỉ ghi khi bấm "Tạo sự kiện / Lưu sự kiện, bảng & luật"; Huỷ hoặc rời trang thì bỏ. Lỗi kiểm tra tự đưa về tab Bảng thi đấu và nêu rõ bảng/đội lỗi.
- Danh sách sự kiện hiển thị số bảng ("… · 4 bảng").

## 5. Trang công khai

Tab **Bảng thi đấu** của trang sự kiện liệt kê đúng các bảng của sự kiện đó (thẻ: bộ môn, hình thức, thời gian, số VĐV). Trang chi tiết bảng hiển thị mục tiêu hoàn thành theo §2 (giá trị ghi đè hoặc lấy từ luật). Bảng đồng đội dùng chế độ BXH đội ([02](02-phan-tich-nghiep-vu.md) BR-13).

## 6. Dữ liệu và API

Bảng mới `event_boards` (xem [schema.sql](schema.sql)): `id`, `event_id`, `slug`, `name`, `format` (`individual | team | open`), `sex_filter`, `goal_km`, `goal_days`, `sort_order`, `UNIQUE(event_id, slug)`. **Không** lưu `board_id` ở `event_participants` (đã chốt [20 §8 ý 5](20-roadmap-buoc-4-admin-va-van-hanh.md)): VĐV thuộc bảng được **suy ra** từ `sex_filter` của bảng và `users.sex` (bảng đồng đội: từ `team_id`), nên không lệch khi VĐV sửa giới tính và không cần migration. VĐV chưa có giới tính chỉ xuất hiện ở bảng `all`.

| Method | Path | Mô tả |
|--------|------|-------|
| GET | `/api/events/:slug/boards` | Danh sách bảng của sự kiện (kèm số VĐV). |
| PUT | `/api/admin/events/:id/boards` | Thay toàn bộ danh sách bảng + đội trong **một giao dịch** (cùng request `PATCH` sự kiện hoặc riêng). Validate như §2–§3; ghi `audit_logs` (`update_boards`) kèm diff. |
| GET | `/api/events/:slug/leaderboard?board=<slug>&…` | BXH theo bảng (thay cho `type`/`sex` rời rạc; tham số cũ vẫn dùng được và ánh xạ sang bảng tương ứng). |

Ràng buộc khi sự kiện **đã bắt đầu**: không xoá bảng đã có VĐV; không đổi `format` hoặc `sex_filter` của bảng đã có VĐV (sẽ làm sai thứ hạng). Đổi tên và mục tiêu vẫn được, mục tiêu thay đổi kích hoạt chấm lại trạng thái "hoàn thành".

## 7. Điểm cần cân nhắc

1. ~~VĐV có tự chọn bảng hay hệ thống tự xếp?~~ **Đã chốt:** hệ thống tự xếp theo `sex` + bảng chung, suy ra lúc đọc, không lưu `board_id` ([20 §8 ý 5](20-roadmap-buoc-4-admin-va-van-hanh.md)).
2. Bảng theo nhóm tuổi hoặc theo đội/đơn vị: có thể thêm bộ lọc sau; schema nên dành chỗ `filter_json`.
3. Mockup: số VĐV mỗi bảng chỉ là số mẫu; mục tiêu bảng ĐLPC cá nhân mặc định theo luật.
