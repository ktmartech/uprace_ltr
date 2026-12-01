---
paths:
  - "src/routes/events.ts"
  - "src/routes/admin.ts"
  - "src/services/**"
  - "src/cron.ts"
  - "src/do/**"
  - "web/**/admin/**"
  - "web/**/events/**"
---

# Quản lý sự kiện

Tham chiếu: `docs/12-quan-ly-su-kien.md`.

## Nguyên tắc
1. **KHÔNG XOÁ sự kiện** (kể cả nháp). Chỉ có: gỡ xuất bản, khoá, kết thúc sớm.
2. Mọi thao tác đổi trạng thái ghi `audit_logs`.
3. Khoá, mở khoá, kết thúc sớm bắt buộc lý do ≥ 10 ký tự.

## Vòng đời
```
Nháp → Công khai (xuất bản) ⇄ Khoá (có lý do) / Mở khoá
Công khai → Kết thúc sớm (một chiều)
Công khai: Sắp diễn ra → Đang diễn ra → Ân hạn → Chờ chốt → Đã chốt
```

## Khoá sự kiện
- Ẩn khỏi trang công khai; BXH đóng băng; webhook vẫn lưu nhưng KHÔNG chấm, KHÔNG đẩy WebSocket.
- Mở khoá: xử lý bù webhook tồn đọng rồi đẩy snapshot mới.

## Kết thúc sớm
- Set `end_at = now`, `ended_early_at = now`; tiếp tục ân hạn → chốt. Không hoàn tác (muốn chạy tiếp → nhân bản).

## Chốt giải (BR-15)
- Sau Finalize: BXH đóng băng, webhook không đổi kết quả; chỉ admin mở khoá (có lý do).

## Cấu hình luật
- Mỗi sự kiện một `rules_json`, lưu cùng lần với thông tin sự kiện, validate bằng zod.
- Sự kiện đã có VĐV mà đổi luật → chấm lại toàn bộ.

## Trang admin
- Mọi vận hành (duyệt, giám sát, chặn, chốt) gắn với **một sự kiện cụ thể**.
- 6 tab: Thông tin · Cấu hình luật · Duyệt hoạt động · Giám sát nghi vấn · Chặn & kháng nghị · Nhật ký quyết định. Sự kiện nháp chỉ hiện 2 tab đầu.
