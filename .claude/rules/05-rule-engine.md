---
paths:
  - "src/rules/**"
  - "src/services/scoring.ts"
  - "shared/**"
  - "test/**/*rule*"
  - "test/**/*evaluate*"
---

# Rule Engine

Tham chiếu đầy đủ: `docs/06-rule-engine.md` (§3 mã lý do, §4 thuật toán, §5 code mẫu, §6 ca test).

## Nguyên tắc cốt lõi
1. `evaluate()` trong `src/rules/evaluate.ts` là **hàm thuần**: không I/O, không `Date.now()`, không `env` — mọi input truyền vào tham số.
2. Mỗi thay đổi → **chấm lại TOÀN BỘ** hoạt động của VĐV đó trong sự kiện (không chấm gia tăng).
3. Luật lấy từ `events.rules_json` (validate bằng zod), **không hard-code** ngưỡng. Đổi luật → chấm lại toàn giải.
4. **TDD:** viết test trước code. 15 ca bắt buộc tại `docs/06` §6.

## Thuật toán
```
B1  Kiểm tra từng hoạt động → auto_status ∈ {valid, review, rejected}
B1b Luật cứng chống gian lận → rejected; điểm rủi ro ≥ ngưỡng → review
B2  Dedupe trên valid/review (thiết bị đeo > app > không rõ, rồi cự ly)
B3  final_status = override ?? auto_status
B4  Nhóm theo local_date, áp daily_cap rồi mới nhân multiplier
B5  Stats: total_km, points_km, valid_days, finished, reached_at
B6  Vượt wearable_required_above_km mà không phải đồng hồ → review
```

## Mã lý do luật cứng
`SPORT_NOT_ALLOWED`, `MANUAL`, `NO_GPS`, `TREADMILL`, `TOO_SHORT`, `PACE_TOO_FAST`, `PACE_TOO_SLOW`, `LATE_SYNC`, `RETYPED`, `GEAR_IS_BIKE`, `POWER_METER`, `SPEED_IMPOSSIBLE`, `COPIED_ROUTE`. Tín hiệu mềm: `docs/09` §6. Thêm mã mới → cập nhật `src/rules/reasons.ts` + docs.

## `rules_json` gồm
Base rules (sports, pace, dedupe, multipliers, finish, daily_cap…) · `count_before_join` · `activity_log { visibility, map_hr_cadence }` · `anti_cheat` + `hr_policy` · `suspicion`.

## Business rules liên quan
- BR-02: thuộc sự kiện nếu `start_date ∈ [start_at, end_at]` (và đã đăng ký, trừ khi `count_before_join`).
- BR-04: pace = moving_time / distance trong `[pace_min, pace_max]` theo môn.
- BR-07: sync trong `sync_deadline_hours` (72h) và trước `end_at + grace`.
- BR-08: chồng lấn ≥ `overlap_ratio` → dedupe.
- BR-10: km điểm = km × hệ số ngày; `daily_cap_km` áp TRƯỚC hệ số.
- BR-11: hoàn thành = `valid_days ≥ min_days` AND `km ≥ min_km[sex]`.
- BR-12: xếp hạng points_km ↓, valid_days ↓, reached_at ↑.
- BR-14: override luôn thắng auto.
