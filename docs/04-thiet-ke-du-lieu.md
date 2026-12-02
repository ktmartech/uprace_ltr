# 04 — Thiết kế dữ liệu (D1)

DDL đầy đủ: [schema.sql](schema.sql).

## 1. Sơ đồ quan hệ

```mermaid
erDiagram
  users ||--o| strava_tokens : has
  users ||--o{ sessions : has
  users ||--o{ activities : owns
  events ||--o{ teams : has
  events ||--o{ event_participants : has
  users ||--o{ event_participants : joins
  teams ||--o{ event_participants : groups
  activities ||--o{ activity_results : "chấm theo sự kiện"
  events ||--o{ activity_results : ""
  events ||--o{ user_event_stats : ""
  users ||--o{ user_event_stats : ""
```

## 2. Nguyên tắc

1. **Tách dữ liệu gốc và kết quả chấm.** `activities` = sự thật từ Strava (không phụ thuộc luật). `activity_results` = kết quả áp luật của *một sự kiện*. Một hoạt động có thể thuộc nhiều sự kiện chồng thời gian → nhiều dòng kết quả. Đổi luật = chấm lại, không cần gọi lại Strava.
2. **Override tách khỏi auto.** Chấm lại tự động không bao giờ xoá quyết định của admin (`override_*` được giữ khi upsert).
3. **`user_event_stats` là bảng tổng hợp** ghi lại sau mỗi lần chấm một VĐV. BXH chỉ đọc bảng này (100 dòng) → rẻ và nhanh.
4. **Thời gian:** lưu UTC epoch; `local_date` tính một lần lúc chấm theo `events.timezone`.
5. **Xoá mềm** hoạt động (`deleted_at`) để audit; khi user revoke thì xoá cứng theo yêu cầu Strava và **ẩn danh `users`** (migration 0005): xoá tên/ảnh/giới tính, `strava_athlete_id = -id`, lưu `strava_athlete_hash = HMAC(ATHLETE_HASH_KEY, athlete id)` để đăng nhập lại nối đúng `users.id` cũ. `users.id` giữ nguyên nên `user_event_stats` của giải đã chốt (BXH đóng băng), `user_blocks`, `audit_logs` vẫn hợp lệ, chỉ hiện "VĐV đã rời #id". `users.consent_version` lưu phiên bản consent đã đồng ý (bằng chứng thoả thuận, Strava API Policy §7.4).
6. **Chỉ lưu hoạt động cần chấm** *(chốt 2026-12-01, [18 §8](18-roadmap-buoc-2-du-lieu-va-luat.md))*: `start_at` nằm trong cửa sổ của sự kiện chưa `finalized` mà user tham gia; không lưu toàn bộ lịch sử Strava.
7. **`first_seen_at`** *(chốt 2026-12-01)*: webhook = `min(event_time, lần đầu thấy)`; backfill khi kết nối lần đầu/khi tham gia = `start_at + elapsed_time_s` (không `LATE_SYNC` oan); đối soát định kỳ = `now`.
8. **`activity_results.risk_score`** (migration `0002_activity_risk.sql`, Sprint 2): điểm rủi ro [09 §6](09-chong-gian-lan-va-truong-du-lieu.md), dùng sắp hàng chờ duyệt.
9. **`backfill_jobs`** (migration `0003_backfill_jobs.sql`, Sprint 2): lưu con trỏ tiến độ backfill theo `user_id` (`after_ts`, `before_ts`, `next_page`, `pending_detail_ids_json`) khi chạm ngưỡng 80% quota Strava hoặc lỗi `429`/`5xx` tạm thời để cron `*/5` chạy tiếp không lặp lại các trang đã lấy.
10. **`app_state`** (migration `0007_sprint4_admin_ops.sql`, Sprint 4 — chốt [20 §8 ý 10](20-roadmap-buoc-4-admin-va-van-hanh.md)): bảng khoá–giá trị `(key, value_json, updated_at)` lưu rate limit Strava lần cuối (ghi tối đa 1 lần/phút) và mốc chạy cuối của từng cron cho `/api/admin/health`; không chứa dữ liệu người dùng. Cùng migration thêm `idx_audit_created`, `idx_audit_target`, `idx_blocks_expiry`.
11. **Thành viên bảng thi đấu suy ra lúc đọc** (chốt [20 §8 ý 5](20-roadmap-buoc-4-admin-va-van-hanh.md)): không có `event_participants.board_id`; bảng cá nhân lọc theo `event_boards.sex_filter` + `users.sex`, bảng đồng đội theo `team_id` ([16 §6](16-bang-thi-dau.md)).
12. **Slug sự kiện** (chốt [20 §8 ý 6](20-roadmap-buoc-4-admin-va-van-hanh.md)): server sinh khi tạo = phần tên đã bỏ dấu + mã ngẫu nhiên 9 ký tự `[a-z0-9]` (vd `pilot-dec-2026-2d15s1d2s`), `UNIQUE`, không đổi khi sửa tên.

## 3. Truy vấn mẫu

**BXH cá nhân (có thứ hạng):**

```sql
SELECT s.user_id, u.display_name, u.avatar_url, u.sex, t.name AS team,
       ROUND(s.points_km, 2) AS points_km, ROUND(s.total_km, 2) AS total_km,
       s.valid_days, s.finished,
       RANK() OVER (ORDER BY s.points_km DESC, s.valid_days DESC, s.reached_at ASC) AS rank
FROM user_event_stats s
JOIN users u ON u.id = s.user_id AND u.status = 'active'
LEFT JOIN teams t ON t.id = s.team_id
WHERE s.event_id = ?1
  AND (?2 IS NULL OR u.sex = ?2)
ORDER BY rank;
```

**BXH đội (tổng + trung bình):**

```sql
SELECT t.id, t.name,
       COUNT(p.user_id)                         AS members,
       COALESCE(SUM(s.points_km), 0)            AS points_km,
       COALESCE(SUM(s.points_km), 0) / COUNT(p.user_id) AS avg_km_per_member,
       SUM(CASE WHEN s.finished = 1 THEN 1 ELSE 0 END) AS finishers
FROM teams t
JOIN event_participants p ON p.team_id = t.id AND p.event_id = t.event_id
LEFT JOIN user_event_stats s ON s.event_id = t.event_id AND s.user_id = p.user_id
WHERE t.event_id = ?1
GROUP BY t.id
ORDER BY points_km DESC;
```

**BXH theo ngày:**

```sql
SELECT r.user_id, u.display_name, SUM(r.points_km) AS points_km
FROM activity_results r JOIN users u ON u.id = r.user_id
WHERE r.event_id = ?1 AND r.local_date = ?2 AND r.final_status = 'valid'
GROUP BY r.user_id ORDER BY points_km DESC LIMIT 50;
```

**Hàng chờ duyệt cho admin:**

```sql
SELECT r.*, a.distance_m, a.moving_time_s, a.max_speed, a.device_name, u.display_name
FROM activity_results r
JOIN activities a ON a.id = r.activity_id
JOIN users u ON u.id = r.user_id
WHERE r.event_id = ?1 AND r.auto_status = 'review' AND r.override_status IS NULL
ORDER BY a.start_at DESC;
```

## 4. Ghi dữ liệu trong 1 lần chấm (atomic)

D1 không có transaction tương tác, nhưng `db.batch([...])` chạy như một transaction. `evaluateUser` gom toàn bộ upsert `activity_results` + `user_event_stats` vào **một `batch`**.

Upsert giữ override:

```sql
INSERT INTO activity_results (event_id, activity_id, user_id, auto_status, reasons_json,
  final_status, local_date, distance_km, counted_km, multiplier, points_km, evaluated_at)
VALUES (?,?,?,?,?,?,?,?,?,?,?,?)
ON CONFLICT (event_id, activity_id) DO UPDATE SET
  auto_status = excluded.auto_status,
  reasons_json = excluded.reasons_json,
  final_status = COALESCE(activity_results.override_status, excluded.final_status),
  local_date = excluded.local_date,
  distance_km = excluded.distance_km,
  counted_km = excluded.counted_km,
  multiplier = excluded.multiplier,
  points_km = excluded.points_km,
  evaluated_at = excluded.evaluated_at
WHERE activity_results.auto_status IS NOT excluded.auto_status
   OR activity_results.reasons_json IS NOT excluded.reasons_json
   OR ... -- mọi cột kết quả còn lại (xem src/scoring/evaluate-user.ts)
;
```

> Mệnh đề `WHERE` của `DO UPDATE` làm lần chấm lại không đổi gì ghi **0 dòng** (D1 tính quota theo dòng ghi, kể cả dòng index). Hệ quả: `evaluated_at` = lần cuối kết quả **thay đổi**, không phải lần cuối chấm; `user_event_stats.updated_at` vẫn cập nhật mỗi lần chấm và được cron đêm dùng để ưu tiên VĐV lâu chưa chấm.

> Lưu ý: khi override tồn tại, `counted_km/points_km` cũng phải tính theo `final_status`. Rule engine nhận override làm đầu vào (xem [06](06-rule-engine.md)), nên giá trị ghi xuống đã đúng.

## 5. Dung lượng

| Bảng | Bản ghi/mùa (100 VĐV, 30 ngày) |
|------|-------------------------------|
| activities | ~4.500 (~2 KB/dòng có splits) ≈ 9 MB |
| activity_results | ~4.500 |
| webhook_events | ~6.000 (cron đêm xoá `done`/`ignored`/`failed` hết lượt thử cũ hơn 30 ngày) |

D1 Free: 500 MB/DB, 5 GB/tài khoản → dư nhiều năm.
