# Database Rules

## Schema
DDL đầy đủ: `docs/schema.sql`. Luôn tham chiếu khi tạo migration hoặc truy vấn.

## Nguyên tắc
1. **Tách dữ liệu gốc và kết quả chấm.** `activities` = sự thật từ Strava. `activity_results` = kết quả áp luật của một sự kiện.
2. **Override tách khỏi auto.** Chấm lại tự động KHÔNG BAO GIỜ xoá quyết định admin (`override_*` giữ khi upsert).
3. **`user_event_stats` là bảng tổng hợp** — BXH chỉ đọc bảng này.
4. **Thời gian:** lưu UTC epoch giây; `local_date` tính một lần lúc chấm theo `events.timezone`.
5. **Xoá mềm** hoạt động (`deleted_at`) để audit; revoke → xoá cứng theo yêu cầu Strava.
6. Dùng `db.batch([...])` cho mọi write transaction (D1 không có transaction tương tác).

## Upsert giữ override (mẫu SQL)
```sql
INSERT INTO activity_results (...) VALUES (...)
ON CONFLICT (event_id, activity_id) DO UPDATE SET
  auto_status = excluded.auto_status,
  reasons_json = excluded.reasons_json,
  final_status = COALESCE(activity_results.override_status, excluded.final_status),
  ...
```

## Bảng chính
- `users`, `strava_tokens`, `sessions`
- `events` (có cột `category`: challenge|team_battle|distance), `teams`, `event_participants`
- `activities`, `activity_changes`, `activity_results`
- `user_event_stats` (materialized, cập nhật mỗi evaluateUser)
- `webhook_events` (hàng đợi bằng D1)
- `user_suspicion`, `user_blocks`, `block_appeals`
- `audit_logs` (chỉ INSERT, KHÔNG UPDATE/DELETE)

## Truy vấn BXH
- BXH cá nhân: `RANK() OVER (ORDER BY points_km DESC, valid_days DESC, reached_at ASC)`
- Người bị chặn: `blocked = 1` → rank NULL, nằm cuối, km không tính vào đội.
- Cache snapshot trong DO giảm D1 reads.
