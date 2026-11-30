# 07 — API spec

Base: `https://race.tenclb.vn`. JSON. Xác thực bằng cookie `sid`. Lỗi: `{ "error": { "code": "STRING", "message": "..." } }`.

## 1. Auth

| Method | Path | Mô tả |
|--------|------|-------|
| GET | `/auth/strava` | Redirect sang Strava (set cookie `oauth_state`). |
| GET | `/auth/strava/callback` | Đổi code → token, tạo user/session, backfill (waitUntil), redirect `/`. |
| POST | `/auth/logout` | Xoá session. |
| GET | `/api/me` | `{ id, display_name, avatar_url, sex, role, scope_ok, consent_at }` |
| POST | `/api/me/consent` | Ghi nhận đồng ý tham gia BXH. |
| PATCH | `/api/me` | Sửa `sex` (nếu Strava không có), `display_name`. |
| DELETE | `/api/me` | Xoá tài khoản + deauthorize Strava (`POST https://www.strava.com/oauth/deauthorize`). |

## 2. Webhook

| Method | Path | Mô tả |
|--------|------|-------|
| GET | `/webhooks/strava` | Xác thực subscription (`hub.challenge`). |
| POST | `/webhooks/strava` | Nhận sự kiện, trả 200 ngay. |

## 3. Sự kiện & BXH (yêu cầu đăng nhập + consent)

| Method | Path | Mô tả |
|--------|------|-------|
| GET | `/api/events` | Danh sách sự kiện + trạng thái + đã tham gia chưa. |
| GET | `/api/events/:slug` | Chi tiết + luật dạng đọc được + tổng km toàn giải. |
| POST | `/api/events/:slug/join` | Body `{ team_id? }`. Tạo participant, kích hoạt chấm. |
| POST | `/api/events/:slug/leave` | Trước khi giải bắt đầu. |
| PUT | `/api/events/:slug/team` | Đổi đội (trước `team_lock_at`). |
| GET | `/api/events/:slug/leaderboard?type=individual&sex=M|F&team=&q=` | BXH cá nhân. |
| GET | `/api/events/:slug/leaderboard?type=team&sort=total|avg` | BXH đội. |
| GET | `/api/events/:slug/leaderboard?type=daily&date=YYYY-MM-DD` | BXH ngày. |
| GET | `/api/events/:slug/teams/:id` | Thành viên đội + km. |
| GET | `/api/events/:slug/me` | Tiến độ của tôi: km, ngày, mục tiêu, thứ hạng. |
| GET | `/api/events/:slug/me/activities` | Hoạt động của tôi + trạng thái + lý do + link "View on Strava". |
| POST | `/api/me/resync` | Đồng bộ lại 7 ngày gần nhất (giới hạn 1 lần/10 phút). |
| GET (WS) | `/api/events/:slug/live` | WebSocket, chuyển tiếp sang DO `LeaderboardRoom`. |

**Mẫu BXH cá nhân:**

```json
{
  "event": "thang-12-2026",
  "version": 1842,
  "updated_at": 1796025600,
  "rows": [
    { "rank": 1, "user_id": 12, "display_name": "Nguyễn A", "avatar_url": "...",
      "team": "Đội Sáng", "points_km": 182.4, "total_km": 151.2,
      "valid_days": 18, "finished": true }
  ]
}
```

Không trả về: tên hoạt động, bản đồ, nhịp tim, thời gian cụ thể của người khác.

## 4. WebSocket messages

Server → client:

```json
{ "type": "hello", "version": 1842 }
{ "type": "leaderboard", "board": "individual", "version": 1843, "rows": [ ... ] }
{ "type": "team_leaderboard", "version": 1843, "rows": [ ... ] }
{ "type": "ticker", "text": "Nguyễn A vừa hoàn thành 10,2 km", "at": 1796025700 }
```

Client → server: `{ "type": "ping" }` (DO dùng `setWebSocketAutoResponse` để trả `pong` không đánh thức object).

> `ticker` chỉ bật nếu Strava chấp thuận hiển thị (xem [05 §7](05-tich-hop-strava.md#7-tuân-thủ-điều-khoản-strava--quan-trọng)).

## 5. Admin (`role = admin`)

| Method | Path | Mô tả |
|--------|------|-------|
| POST | `/api/admin/events` | Tạo sự kiện (validate `rules_json` bằng zod). |
| PATCH | `/api/admin/events/:id` | Sửa thông tin/luật (ghi audit). |
| POST | `/api/admin/events/:id/reevaluate` | Chấm lại toàn giải. |
| POST | `/api/admin/events/:id/finalize` | Chốt kết quả. |
| POST | `/api/admin/events/:id/unfinalize` | Mở khoá (bắt buộc lý do). |
| CRUD | `/api/admin/events/:id/teams` | Quản lý đội, đội trưởng. |
| PUT | `/api/admin/events/:id/participants/:userId` | Đổi đội, xoá khỏi giải. |
| GET | `/api/admin/events/:id/review-queue` | Hoạt động cần duyệt. |
| POST | `/api/admin/events/:id/activities/:activityId/override` | `{ status: "valid"|"rejected"|null, reason }` |
| POST | `/api/admin/users/:id/resync` | Đồng bộ lại toàn bộ hoạt động của user trong giải. |
| GET | `/api/admin/events/:id/export.csv` | Xuất kết quả. |
| GET | `/api/admin/health` | Webhook pending/failed, rate limit Strava đã dùng, user cần kết nối lại. |
| GET | `/api/admin/audit?limit=` | Nhật ký. |

## 6. Nội bộ Worker → DO

| Method | Path (DO) | Mô tả |
|--------|-----------|-------|
| POST | `/changed` | `{ user_ids: [..] }` → debounce 2s → đọc BXH → broadcast. |
| GET | `/snapshot` | Trả snapshot đang cache (Worker dùng cho `GET leaderboard` để khỏi đọc D1). |
| GET | `/ws` | Upgrade WebSocket. |
