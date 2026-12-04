---
paths:
  - "src/rules/**"
  - "src/services/**"
  - "src/strava/**"
  - "src/routes/admin.ts"
  - "src/cron.ts"
---

# Chống gian lận & giám sát

Tham chiếu: `docs/09-chong-gian-lan-va-truong-du-lieu.md`, `docs/10-giam-sat-va-chan-user.md`.

## Nguyên tắc
1. **Luật cứng → loại; tín hiệu mềm → cộng điểm rủi ro → vượt ngưỡng → `review`.** Một tín hiệu mềm đơn lẻ KHÔNG BAO GIỜ loại hoạt động.
2. Chỉ lưu số liệu dẫn xuất (`metrics_json`); KHÔNG lưu polyline/stream thô.
3. Ngưỡng đọc từ `rules_json.anti_cheat`, không hard-code.
4. Mọi quyết định giải thích được: mã lý do + số liệu gốc.

## Luật cứng
`SPORT_NOT_ALLOWED`, `MANUAL`, `RETYPED` (Ride→Run), `SPEED_IMPOSSIBLE`, `GEAR_IS_BIKE` (gear_id bắt đầu `b`), `COPIED_ROUTE` (stream_hash trùng), `POWER_METER` (`device_watts=true`).

## Điểm rủi ro hoạt động
Bảng điểm: `docs/09` §6. <25 OK · 25–49 review · ≥50 review ưu tiên cao.

## Streams
- Chỉ gọi `GET /activities/{id}/streams` cho hoạt động đã qua luật cứng.
- Ngoại lệ duy nhất: hoạt động bị `NO_GPS` được gọi streams một lần để xác minh GPS (`docs/09` §4).
- Tính chỉ số dẫn xuất (peak_speed_60s, pct_time_over_x, speed_cv, cadence_zero_pct, hr_speed_corr, hr_warmup_rise, gps_jump_count, polyline_hash, stream_hash…) rồi bỏ luồng thô.
- Quota > 80%: chỉ gọi streams nếu risk ≥ 15, hoặc top 20 BXH, hoặc > 15 km.

## Giám sát cấp VĐV
- **Máy gợi ý, người quyết định** — KHÔNG có code path nào tự chặn user.
- Điểm nghi vấn = Σ decay × risk + pattern_bonus (nửa đời 7 ngày). `ok` <30 · `watch` 30–59 · `suspect` ≥60.
- Admin "Bỏ qua" → miễn cộng 14 ngày (không xoá lịch sử, không gỡ chặn).

## Chặn thủ công
- Chỉ admin; phạm vi `event` | `global`; vô hạn hoặc có `expires_at`.
- Bắt buộc `reason_code` + `reason_internal`; ghi `audit_logs`.
- VĐV bị chặn: vẫn sync, xem trang cá nhân, gửi kháng nghị; KHÔNG tham gia/đổi đội.
- Mỗi bản ghi chặn tối đa 1 kháng nghị mở; admin xử lý kháng nghị ≠ admin đã chặn (BR-20).
