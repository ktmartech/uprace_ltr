# Rule Engine Rules

## Nguyên tắc cốt lõi
1. `evaluate()` là **hàm thuần** (không I/O) → dễ unit test, chạy được cả Worker lẫn script.
2. **Chấm lại TOÀN BỘ hoạt động của 1 VĐV trong 1 sự kiện** mỗi khi có thay đổi (≤ ~100 hoạt động → <2ms CPU).
3. Luật lấy từ `events.rules_json`. Đổi luật → "Chấm lại toàn giải".
4. **Mỗi sự kiện một bộ luật** (`rules_json`), không hard-code.

## Thuật toán (tóm tắt)
Tham chiếu đầy đủ: `docs/06-rule-engine.md` §4.

```
B1. Kiểm tra từng hoạt động → auto_status ∈ {valid, review, rejected}
B1b. Luật cứng chống gian lận (docs/09) → rejected; điểm rủi ro ≥ ngưỡng → review
B2. Dedupe trên các hoạt động valid/review (ưu tiên thiết bị đeo > app > không rõ, rồi cự ly)
B3. final_status = override ?? auto_status
B4. Nhóm theo local_date, áp daily_cap, multiplier
B5. Stats: total_km, points_km, valid_days, finished, reached_at
B6. wearable_required_above_km: vượt ngưỡng → hoạt động không phải đồng hồ → review
```

## Mã lý do
Tham chiếu: `docs/06-rule-engine.md` §3 và `docs/09-chong-gian-lan-va-truong-du-lieu.md` §5-6.

Luật cứng (loại ngay): `SPORT_NOT_ALLOWED`, `MANUAL`, `NO_GPS`, `TREADMILL`, `TOO_SHORT`, `PACE_TOO_FAST`, `PACE_TOO_SLOW`, `LATE_SYNC`, `RETYPED`, `GEAR_IS_BIKE`, `POWER_METER`, `SPEED_IMPOSSIBLE`, `COPIED_ROUTE`.

Tín hiệu mềm (cộng điểm rủi ro → review nếu vượt ngưỡng): xem `docs/09` §6.

## Code tham chiếu
`src/rules/evaluate.ts` — xem implementation mẫu tại `docs/06-rule-engine.md` §5.

## Unit test bắt buộc
15 ca test tại `docs/06-rule-engine.md` §6. **Viết test trước code.**

## `rules_json` bao gồm
- Base rules (sports, pace, dedupe, multipliers, finish, daily_cap...) → `docs/06`
- `count_before_join`: boolean — VĐV đăng ký muộn tính hoạt động từ đầu sự kiện
- `activity_log`: { visibility, map_hr_cadence } → `docs/13`
- `anti_cheat` + `hr_policy` → `docs/09`
- `suspicion` → `docs/10`

## Business Rules quan trọng
- BR-02: Hoạt động thuộc sự kiện nếu `start_date` trong `[start_at, end_at]`.
- BR-04: Pace = moving_time / distance trong `[pace_min, pace_max]` theo từng môn.
- BR-07: Sync trong `sync_deadline_hours` (72h) + trước `end_at + grace`.
- BR-08: Chồng lấn ≥ overlap_ratio → dedupe.
- BR-10: Km điểm = km × hệ số ngày. `daily_cap_km` áp TRƯỚC hệ số.
- BR-11: Hoàn thành = valid_days ≥ min_days AND km ≥ min_km[sex].
- BR-12: Xếp hạng: points_km ↓, valid_days ↓, reached_at ↑.
- BR-14: Override luôn thắng auto; bắt buộc lý do; lưu audit.
