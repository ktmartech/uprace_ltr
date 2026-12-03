# 15 — Quyết định phê duyệt: giải thích đi kèm, lý do bắt buộc, nhật ký quyết định

Bổ sung cho [02](02-phan-tich-nghiep-vu.md) (BR-29..32), [07](07-api-spec.md) §5, [10](10-giam-sat-va-chan-user.md), [12](12-quan-ly-su-kien.md), [13](13-chi-tiet-hoat-dong-va-nhat-ky.md). Mockup: hộp thoại quyết định và tab **Nhật ký quyết định** trong trang sự kiện.

## 1. Nguyên tắc

1. **Mọi nút liên quan tới phê duyệt đều có giải thích đi kèm.** Bấm nút không thực hiện ngay: mở hộp thoại nói rõ *việc này sẽ xảy ra gì* (hệ quả với BXH, km đội, VĐV, webhook…).
2. **Lý do là bắt buộc** (tối thiểu 10 ký tự, trừ khi bảng §2 quy định khác). Không có lý do thì không thực hiện được, cả ở giao diện lẫn API.
3. **Mọi quyết định được lưu nhật ký** (ai, lúc nào, làm gì, với đối tượng nào, lý do gì, kết quả) trong `audit_logs`; **bất biến** (chỉ thêm, không sửa/xoá).
4. **Lý do hiển thị đúng chỗ, đúng người** (§4): chủ hoạt động thấy lý do của BTC; thành viên khác không thấy chi tiết.
5. Lý do soạn nhanh được: hộp thoại gợi ý sẵn vài lý do mẫu (bấm để điền, vẫn sửa được). Gợi ý chỉ để tiết kiệm thời gian, không thay thế căn cứ cụ thể.

## 2. Danh sách hành động phải có lý do

| Hành động | Mã `audit_logs.action` | Nơi thực hiện | Giải thích hiển thị trong hộp thoại | Lý do |
|-----------|------------------------|---------------|--------------------------------------|-------|
| Duyệt hợp lệ / Loại bỏ hoạt động | `override_activity` | Tab Duyệt hoạt động; trang chi tiết hoạt động | Hoạt động có/không tính vào BXH và km đội; ghi đè Rule Engine (BR-14); VĐV thấy lý do | Bắt buộc |
| Bỏ qua cờ nghi vấn 14 ngày | `clear_suspect` | Tab Giám sát nghi vấn | Pattern được miễn cộng điểm 14 ngày; hồ sơ đóng, không chặn; mở lại nếu có pattern mới | Bắt buộc |
| Chặn VĐV | `block_user` | Tab Giám sát nghi vấn; trang chi tiết hoạt động | Km bị loại khỏi BXH, trừ khỏi tổng đội; VĐV vẫn xem trang cá nhân và kháng nghị (form chặn có thêm mã lý do, lý do công khai, ghi chú nội bộ) | Ghi chú nội bộ bắt buộc |
| Gỡ chặn VĐV | `unblock_user` | Tab Chặn & kháng nghị | Chấm lại, phục hồi BXH và km đội; bản ghi chặn được giữ | Bắt buộc |
| Chấp nhận / Từ chối kháng nghị | `resolve_appeal` | Tab Chặn & kháng nghị | Chấp nhận = gỡ chặn + chấm lại; từ chối = giữ nguyên; admin xử lý phải khác admin đã chặn (BR-20) | Bắt buộc |
| Chốt giải | `finalize_event` | Đầu trang sự kiện | BXH đóng băng, webhook mới không đổi kết quả (BR-15). Chỉ khi `status = awaiting_finalize` và hàng chờ duyệt rỗng (`409 REVIEW_QUEUE_NOT_EMPTY`); kháng nghị đang mở hiện cảnh báo nhưng không chặn ([20 §8 ý 7](20-roadmap-buoc-4-admin-va-van-hanh.md)) | Bắt buộc |
| Mở khoá giải | `unfinalize_event` | Đầu trang sự kiện | Webhook tiếp tục cập nhật; kết quả đã công bố có thể đổi | Bắt buộc |
| Chấm lại toàn giải | `reevaluate_event` | Đầu trang sự kiện | Chạy lại `evaluate()` cho mọi hoạt động; override thủ công được giữ | Bắt buộc |
| Khoá sự kiện | `block_event` | Danh sách sự kiện | Ẩn khỏi công khai, ngừng chấm webhook, đóng băng BXH | Bắt buộc |
| Mở khoá sự kiện | `unblock_event` | Danh sách sự kiện | Hiển thị lại, chấm bù webhook tồn đọng | Bắt buộc |
| Kết thúc sớm | `end_event_early` | Danh sách sự kiện | Một chiều, ngừng nhận hoạt động mới | Bắt buộc |
| Xoá & ẩn danh tài khoản VĐV | `delete_account` | Ngăn kéo hồ sơ rủi ro VĐV (`RiskDrawer`); tab Chặn & kháng nghị | Gọi Strava deauthorize, xoá cứng token/hoạt động/phiên, chấm về 0 km trên giải chưa chốt, chỉ giữ tên ẩn danh `"VĐV đã rời #id"` trên giải đã chốt và giữ bản ghi chặn/kiểm toán | Bắt buộc |

Không cần lý do (không phải phê duyệt): tạo sự kiện, xuất bản/gỡ xuất bản, nhân bản, sửa thông tin/luật (`update_event` tự ghi diff), sửa bảng thi đấu, xuất CSV, đồng bộ lại, cấp/thu quyền admin. Các thao tác này **vẫn ghi `audit_logs`** với `reason = NULL` để truy vết (`create_event`, `publish_event`, `unpublish_event`, `duplicate_event`, `update_event`, `update_boards`, `export_event_csv`, `resync_user`, `reconcile_user` (Sprint 5, đối chiếu trực tiếp Strava), `grant_admin`, `revoke_admin`); máy ghi `auto_flag`, `expire_block` với `actor_role = 'system'` ([20 §8 ý 12](20-roadmap-buoc-4-admin-va-van-hanh.md)).

## 3. Mẫu hộp thoại quyết định

```
┌ <Tên hành động> <đối tượng> ───────────────┐
│ <Tóm tắt đối tượng: VĐV · km · pace …>      │
│ ┌ Việc này sẽ xảy ra ────────────────────┐ │
│ │ • hệ quả 1 • hệ quả 2 • hệ quả 3        │ │
│ └─────────────────────────────────────────┘ │
│ Lý do (bắt buộc, ≥ 10 ký tự, lưu nhật ký)   │
│ [gợi ý 1] [gợi ý 2] [gợi ý 3]               │
│ [ textarea …………………………………… ]            │
│ lỗi: "Vui lòng nhập lý do tối thiểu 10 ký tự" │
│                      [Huỷ] [Xác nhận <hành động>] │
└─────────────────────────────────────────────┘
```

- Nút xác nhận đỏ với hành động có tác hại (loại bỏ, chặn, kết thúc sớm, mở khoá giải), xanh với hành động còn lại.
- Esc / bấm nền / Huỷ: không làm gì, không ghi nhật ký.
- Sau khi xác nhận: hiển thị thông báo, cập nhật giao diện, hàng tương ứng hiện dòng "Lý do: …".

## 4. Ai thấy lý do

| Người xem | Thấy |
|-----------|------|
| Admin | Toàn bộ nhật ký quyết định của sự kiện (tab **Nhật ký quyết định**), kèm người thực hiện |
| Chủ hoạt động | Lý do ghi đè **hoạt động của chính mình** (khối "Lý do của BTC" và dòng xử lý ở trang chi tiết); lý do công khai khi bị chặn |
| Thành viên khác | Không thấy lý do. Chỉ thấy kết quả tổng hợp (Hợp lệ / Bị loại) ([13](13-chi-tiet-hoat-dong-va-nhat-ky.md)) |

Ghi chú nội bộ khi chặn (`reason_internal`) chỉ admin thấy; VĐV chỉ thấy `reason_public` ([10](10-giam-sat-va-chan-user.md)).

## 5. Dữ liệu nhật ký

Mở rộng `audit_logs` (xem [schema.sql](schema.sql)):

| Cột | Ý nghĩa |
|-----|---------|
| `event_id` | Sự kiện liên quan (lọc nhật ký theo sự kiện); NULL với hành động toàn hệ thống |
| `actor_user_id`, `actor_role` | Người thực hiện và vai trò lúc đó |
| `action` | Mã ở §2 |
| `target_type`, `target_id` | `activity` / `user` / `appeal` / `event` và id |
| `reason` | Lý do admin nhập (NOT NULL với các hành động ở §2) |
| `result` | Kết quả: `valid`, `rejected`, `accepted`, `cleared`… |
| `payload_json` | Trạng thái trước/sau, lý do công khai, mã lý do… |
| `created_at` | Thời điểm |

Quy tắc:
- **Chỉ thêm, không sửa/xoá:** không có API `PATCH`/`DELETE` cho `audit_logs`; ràng buộc bằng quyền DB và trigger chặn `UPDATE/DELETE`.
- Lưu giữ tối thiểu theo thời hạn khiếu nại; không xoá khi xoá tài khoản VĐV (ẩn danh hoá `target` nếu luật bảo vệ dữ liệu yêu cầu).
- Bản ghi override hoạt động còn lưu trong `activity_results` (`override_status`, `override_reason`, `override_by`, `override_at`) để Rule Engine luôn ưu tiên (BR-14).

## 6. Hợp đồng API

- Mọi endpoint ở §2 nhận `reason` (hoặc `note`) bắt buộc trong body. Thiếu, rỗng hoặc quá ngắn (< `REASON_MIN_LENGTH` = 10 ký tự sau `trim()`) → `400 { "error": { "code": "REASON_REQUIRED", "message": "..." } }` — dùng định dạng lỗi chung ở [07](07-api-spec.md).
- Thao tác và ghi `audit_logs` nằm **trong cùng một giao dịch** (D1 batch): không có trường hợp đổi trạng thái mà thiếu nhật ký.
- `GET /api/admin/events/:id/audit-log?action=&actor=&target=&cursor=` trả nhật ký quyết định của một sự kiện, mới nhất trước.
- Server kiểm tra quy tắc nghiệp vụ (vd BR-20 admin kháng nghị khác admin chặn) độc lập với giao diện.

## 7. Giao diện nhật ký

Tab **Nhật ký quyết định (n)** trong trang sự kiện: bảng Thời gian · Người thực hiện · Hành động (kèm kết quả) · Đối tượng · Lý do ghi nhận. Lọc theo hành động/người thực hiện/đối tượng khi nhật ký dài (mockup chưa có bộ lọc). Trang chi tiết hoạt động cũng hiển thị các quyết định liên quan trong "Dòng xử lý".

## 8. Điểm cần cân nhắc

1. Lý do tối thiểu 10 ký tự chỉ ngăn nhập bừa ở mức cơ bản; có thể yêu cầu thêm mã lý do chuẩn (dropdown) để thống kê.
2. Hai admin: với hành động nặng (chặn, chốt giải) có thể yêu cầu đồng ý của admin thứ hai (4-eyes). **Đã chốt cho Sprint 4 ([20 §8 ý 8](20-roadmap-buoc-4-admin-va-van-hanh.md)):** chỉ BR-20 (kháng nghị); xem lại sau pilot.
3. Gợi ý lý do mẫu nên được BTC cấu hình để phản ánh thể lệ thực tế của CLB.
