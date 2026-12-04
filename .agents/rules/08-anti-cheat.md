# Anti-Cheat Rules

Tham chiếu đầy đủ: `docs/09-chong-gian-lan-va-truong-du-lieu.md` và `docs/10-giam-sat-va-chan-user.md`.

## Nguyên tắc
1. **Luật cứng → loại; tín hiệu mềm → cộng điểm rủi ro → vượt ngưỡng → `review`.** Một tín hiệu mềm đơn lẻ KHÔNG BAO GIỜ loại hoạt động.
2. Chỉ lưu số liệu dẫn xuất, KHÔNG lưu polyline/stream thô.
3. Ngưỡng nằm trong `rules_json.anti_cheat`, hiệu chỉnh sau pilot.
4. Mọi quyết định giải thích được: mã lý do + số liệu gốc.

## Luật cứng
`SPORT_NOT_ALLOWED`, `MANUAL`, `RETYPED` (đổi Ride→Run), `SPEED_IMPOSSIBLE`, `GEAR_IS_BIKE` (gear_id `b...`), `COPIED_ROUTE` (stream_hash trùng), `POWER_METER` (device_watts=true).

## Tín hiệu mềm → điểm rủi ro
Xem bảng điểm tại `docs/09` §6. Ngưỡng: <25 OK, 25-49 review, ≥50 review ưu tiên cao.

## Streams
- Gọi `GET /activities/{id}/streams` cho hoạt động qua luật cứng.
- Ngoại lệ duy nhất: hoạt động bị `NO_GPS` được gọi streams một lần để xác minh GPS (`docs/09` §4).
- Tính chỉ số dẫn xuất (peak_speed_60s, pct_time_over_x, speed_cv, cadence_zero_pct, hr_speed_corr, hr_warmup_rise, gps_jump_count, polyline_hash, stream_hash...).
- **Bỏ luồng thô**, chỉ lưu `metrics_json`.
- Khi sát quota (>80%): chỉ gọi streams nếu risk ≥ 15 hoặc top 20 BXH hoặc >15km.

## Giám sát cấp VĐV
- **Máy gợi ý, người quyết định.** KHÔNG BAO GIỜ tự chặn.
- Điểm nghi vấn = Σ decay × risk + pattern_bonus (nửa đời 7 ngày).
- `ok` (<30), `watch` (30-59), `suspect` (≥60).
- Admin "Bỏ qua" pattern → miễn cộng 14 ngày (không xoá lịch sử, không gỡ chặn).

## Chặn thủ công
- Chỉ admin. Phạm vi: `event` hoặc `global`. Thời hạn: vô hạn hoặc `expires_at`.
- Bắt buộc: `reason_code` + `reason_internal`. Ghi `audit_logs`.
- VĐV bị chặn: vẫn sync, vẫn xem trang cá nhân, gửi kháng nghị. KHÔNG tham gia/đổi đội.
- Mỗi bản ghi chặn: tối đa 1 kháng nghị mở. Admin xử lý kháng nghị phải khác admin đã chặn (BR-20).
