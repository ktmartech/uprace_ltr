---
paths:
  - "src/routes/admin.ts"
  - "src/services/**"
  - "shared/**"
  - "web/**/admin/**"
---

# Phê duyệt & nhật ký quyết định

Tham chiếu: `docs/15-phe-duyet-ly-do-va-nhat-ky-quyet-dinh.md`.

## Nguyên tắc
1. Mọi nút phê duyệt mở **hộp thoại** nêu rõ hệ quả trước khi nhập lý do.
2. Lý do bắt buộc ≥ 10 ký tự, kiểm ở **cả UI lẫn API** (zod schema dùng chung trong `shared/`).
3. Mọi quyết định lưu `audit_logs` — chỉ INSERT.
4. Đổi trạng thái + ghi audit trong cùng một `db.batch`.

## Hành động cần lý do → action code
| Hành động | action |
|---|---|
| Duyệt/Loại hoạt động | `override_activity` |
| Bỏ qua nghi vấn 14 ngày | `clear_suspect` |
| Chặn / Gỡ chặn VĐV | `block_user` / `unblock_user` |
| Xử lý kháng nghị | `resolve_appeal` |
| Chốt / Mở khoá giải | `finalize_event` / `unfinalize_event` |
| Chấm lại toàn giải | `reevaluate_event` |
| Khoá / Mở khoá sự kiện | `block_event` / `unblock_event` |
| Kết thúc sớm | `end_event_early` |
| Xoá & ẩn danh tài khoản VĐV | `delete_account` |

Không cần lý do: xuất bản/gỡ xuất bản, nhân bản, sửa thông tin/luật, xuất CSV.

## API
- Thiếu/ngắn `reason` → `400 { "error": { "code": "REASON_REQUIRED", "message": "..." } }` (định dạng lỗi chung, tối thiểu = `REASON_MIN_LENGTH`).
- BR-20: admin xử lý kháng nghị ≠ admin đã chặn.
- BR-15: sau Finalize webhook không đổi kết quả.

## Ai thấy lý do
- Admin: toàn bộ nhật ký.
- Chủ hoạt động: lý do ghi đè hoạt động của mình; lý do công khai khi bị chặn.
- Thành viên khác: chỉ thấy kết quả (Hợp lệ / Bị loại), không thấy lý do.

## Hộp thoại (UI)
Tóm tắt đối tượng → khối hệ quả → textarea lý do (có gợi ý nhanh) → xác nhận. Nút đỏ cho hành động gây tác hại, xanh cho còn lại.
