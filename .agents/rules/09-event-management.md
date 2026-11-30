# Event Management Rules

Tham chiếu: `docs/12-quan-ly-su-kien.md`.

## Nguyên tắc
1. **KHÔNG XOÁ sự kiện** (kể cả bản nháp). Chỉ: gỡ xuất bản, khoá, kết thúc sớm.
2. Mọi thao tác đổi trạng thái ghi `audit_logs`.
3. Khoá, mở khoá, kết thúc sớm **bắt buộc lý do** ≥ 10 ký tự.

## Vòng đời
```
Nháp → Công khai (xuất bản) → Khoá (có lý do) → Công khai (mở khoá)
Công khai → Kết thúc sớm (một chiều)
Công khai: Sắp diễn ra → Đang diễn ra → Ân hạn → Chờ chốt → Đã chốt
```

## Khoá sự kiện
- Bắt buộc lý do ≥ 10 ký tự. Ẩn khỏi trang công khai.
- BXH đóng băng; webhook vẫn lưu nhưng không chấm, không đẩy WebSocket.
- Mở khoá: xử lý bù webhook tồn đọng, đẩy snapshot mới.

## Kết thúc sớm
- Một chiều. `end_at = now`, `ended_early_at = now`.
- Tiếp tục vòng đời: ân hạn → chốt. Không hoàn tác — muốn chạy tiếp thì nhân bản.

## Cấu hình luật
- **Mỗi sự kiện một bộ luật** (`rules_json`), nằm trong trang tạo/sửa sự kiện.
- Luật và thông tin sự kiện lưu cùng một lần. Validate `rules_json` bằng zod.
- Nếu sự kiện đã có VĐV → chấm lại toàn bộ khi đổi luật.

## Trang admin
- Mọi vận hành (duyệt, giám sát, chặn, chốt) gắn với **một sự kiện cụ thể**.
- 6 tab: Thông tin · Cấu hình luật · Duyệt hoạt động · Giám sát nghi vấn · Chặn & kháng nghị · Nhật ký quyết định.
- Sự kiện bản nháp chỉ 2 tab đầu.
