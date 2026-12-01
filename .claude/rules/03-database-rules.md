---
paths:
  - "migrations/**"
  - "seed/**"
  - "docs/schema.sql"
  - "src/services/**"
  - "src/routes/**"
  - "src/auth/**"
  - "src/strava/**"
  - "src/do/**"
  - "src/cron.ts"
---

# Database (D1)

- DDL chuẩn: `docs/schema.sql`. Luôn đối chiếu trước khi viết migration/truy vấn; migration mới thêm file `migrations/NNNN_*.sql`, không sửa migration đã áp dụng. Chạy `pnpm check:schema` sau khi đổi schema.
- Luôn dùng `prepare(...).bind(...)` — KHÔNG nối chuỗi giá trị vào SQL.

## Nguyên tắc
1. **Tách dữ liệu gốc và kết quả chấm:** `activities` = sự thật từ Strava; `activity_results` = kết quả áp luật theo sự kiện.
2. **Override tách khỏi auto:** upsert tự động phải giữ nguyên `override_*`.
3. **`user_event_stats` là bảng tổng hợp** — BXH chỉ đọc bảng này.
4. **Thời gian:** epoch giây UTC; `local_date` tính một lần lúc chấm theo `events.timezone`.
5. **Xoá mềm** hoạt động (`deleted_at`); riêng revoke Strava → xoá cứng.
6. Mọi write nhiều câu lệnh → `db.batch([...])`.
7. `audit_logs` chỉ INSERT. KHÔNG viết UPDATE/DELETE trên bảng này.
8. KHÔNG có câu lệnh DELETE trên `events`.

## Mẫu upsert giữ override
```sql
INSERT INTO activity_results (...) VALUES (...)
ON CONFLICT (event_id, activity_id) DO UPDATE SET
  auto_status  = excluded.auto_status,
  reasons_json = excluded.reasons_json,
  final_status = COALESCE(activity_results.override_status, excluded.final_status),
  ...
```

## Bảng chính
`users`, `strava_tokens`, `sessions` · `events` (`category`: challenge|team_battle|distance), `teams`, `event_participants` · `activities`, `activity_changes`, `activity_results` · `user_event_stats` · `webhook_events` (hàng đợi) · `user_suspicion`, `user_blocks`, `block_appeals` · `audit_logs`.

## BXH
- Cá nhân: `RANK() OVER (ORDER BY points_km DESC, valid_days DESC, reached_at ASC)`.
- `blocked = 1` → rank NULL, xếp cuối, km không cộng vào đội.
