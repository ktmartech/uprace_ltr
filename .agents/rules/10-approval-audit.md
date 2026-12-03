# Approval & Audit Rules

Tham chiếu: `docs/15-phe-duyet-ly-do-va-nhat-ky-quyet-dinh.md`.

## Nguyên tắc
1. **Mọi nút phê duyệt mở hộp thoại** nêu rõ hệ quả trước khi admin nhập lý do.
2. **Lý do bắt buộc** (≥ 10 ký tự). Không có lý do → không thực hiện được (cả UI lẫn API).
3. **Mọi quyết định lưu `audit_logs`** — bất biến (chỉ INSERT, KHÔNG UPDATE/DELETE).
4. Thay đổi trạng thái + ghi `audit_logs` cùng một giao dịch (D1 batch).

## Hành động cần lý do
| Hành động | action code |
|-----------|-------------|
| Duyệt/Loại hoạt động | `override_activity` |
| Bỏ qua nghi vấn 14 ngày | `clear_suspect` |
| Chặn VĐV | `block_user` |
| Gỡ chặn VĐV | `unblock_user` |
| Xử lý kháng nghị | `resolve_appeal` |
| Chốt giải | `finalize_event` |
| Mở khoá giải | `unfinalize_event` |
| Chấm lại toàn giải | `reevaluate_event` |
| Khoá sự kiện | `block_event` |
| Mở khoá sự kiện | `unblock_event` |
| Kết thúc sớm | `end_event_early` |
| Xoá & ẩn danh tài khoản VĐV | `delete_account` |

## KHÔNG cần lý do
Xuất bản/gỡ xuất bản, nhân bản, sửa thông tin/luật, xuất CSV.

## API
- Thiếu/ngắn `reason` → `400 { "error": { "code": "REASON_REQUIRED", "message": "..." } }` (định dạng lỗi chung; tối thiểu = `REASON_MIN_LENGTH` trong `shared/`).
- BR-20: admin xử lý kháng nghị phải khác admin đã chặn.
- BR-15: sau Finalize, webhook không đổi kết quả; chỉ admin mở khoá.

## Ai thấy lý do
- Admin: toàn bộ nhật ký quyết định.
- Chủ hoạt động: lý do ghi đè hoạt động của mình; lý do công khai khi bị chặn.
- Thành viên khác: KHÔNG thấy lý do, chỉ thấy kết quả (Hợp lệ / Bị loại).

## Hộp thoại mẫu
Bao gồm: tóm tắt đối tượng → khối hệ quả → textarea lý do (gợi ý nhanh) → xác nhận.
Nút đỏ cho hành động có tác hại, xanh cho còn lại.
