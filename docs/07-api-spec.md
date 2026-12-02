# 07 — API spec

Base: `https://race.tenclb.vn`. JSON. Xác thực bằng cookie `sid`. Lỗi: `{ "error": { "code": "STRING", "message": "..." } }`.

## 1. Auth

| Method | Path | Mô tả |
|--------|------|-------|
| GET | `/auth/strava` | Redirect sang Strava (set cookie `oauth_state`). |
| GET | `/auth/strava/callback` | Kiểm `state` (sai/thiếu → 400 `OAUTH_STATE_INVALID`) và `scope`; đổi code → token, upsert user, lưu token mã hoá, tạo session mới, redirect `/`. Từ chối quyền → redirect `/?auth_error=access_denied`; thiếu `activity:read*` → `/?auth_error=scope_missing` (không tạo user/session). Backfill (waitUntil) thêm ở Sprint 2. |
| POST | `/auth/logout` | Xoá session phía server + cookie `sid`. `204`. Chặn CSRF. |
| GET | `/api/me` | `{ id, display_name, avatar_url, sex, role, scope_ok, consent_at }` — đúng 7 trường (`meResponseSchema` strict trong `shared/me.ts`), `Cache-Control: private, no-store`. `scope_ok` = có token Strava với `activity:read*`. `consent_at` = `null` khi chưa đồng ý **hoặc** đã đồng ý bản cũ (`users.consent_version` ≠ `CONSENT_VERSION`) → giao diện tự hỏi lại. Khách → 401. |
| POST | `/api/me/consent` | Ghi nhận đồng ý bản consent hiện hành (`consent_version = CONSENT_VERSION`); idempotent trong cùng phiên bản (giữ mốc `consent_at` đầu tiên), đồng ý bản mới thì ghi mốc mới. Trả hồ sơ như `GET /api/me`. Nội dung hộp thoại: `CONSENT_COPY_VI`. |
| PATCH | `/api/me` | Body `{ display_name?, sex? }`, trường lạ → 400. `display_name` 2–40 ký tự, chuẩn hoá khoảng trắng/NFC, chặn ký tự điều khiển/vô hình. `sex` (`M`/`F`) chỉ đặt được khi Strava không có, ngược lại 400. |
| DELETE | `/api/me` | Xoá tài khoản + deauthorize Strava (`POST https://www.strava.com/oauth/deauthorize`). **Sprint 4** — hiện trả `501 NOT_IMPLEMENTED`. |

## 2. Webhook

| Method | Path | Mô tả |
|--------|------|-------|
| GET | `/webhooks/strava/<secret>` | Có `STRAVA_WEBHOOK_PATH_SECRET` (prod) → chỉ nhận path có secret, sai → `404` rỗng; không có (dev) → `/webhooks/strava`. Xác thực subscription: `hub.verify_token` khớp → `200 {"hub.challenge": "…"}`; sai → `403` rỗng. |
| POST | `/webhooks/strava/<secret>` | Cùng luật path như trên. Nhận sự kiện, ghi `webhook_events`, trả `200` ngay (kể cả khi `ignored`: user lạ, ngoài cửa sổ sự kiện); sai/thiếu `subscription_id` → `200 {"status":"ignored"}` **không ghi D1**; xử lý trong `waitUntil`. Chỉ payload sai định dạng → `400`. |

> Webhook là **ngoại lệ** của khung lỗi `{ error: { code, message } }` vì Strava chỉ đọc mã HTTP và `hub.challenge` (chốt 2026-12-01, [18 §8](18-roadmap-buoc-2-du-lieu-va-luat.md)).

## 3. Sự kiện & BXH (yêu cầu đăng nhập + consent)

| Method | Path | Mô tả |
|--------|------|-------|
| GET | `/api/events` | Danh sách sự kiện công khai (`eventsListResponseSchema`: `events[]` theo `eventSummarySchema`, kèm `joined`, `my_team_id`, `participant_count`). |
| GET | `/api/stats/overview` | Số liệu tổng hợp toàn bộ sự kiện công khai cho dashboard ([14](14-dashboard-tong-quan.md)). Không có dữ liệu từng VĐV. *(Sprint 4)* |
| GET | `/api/events/:slug` | Chi tiết sự kiện (`eventDetailSchema`: `teams[]`, `rules_readable`, `rules_summary[]`, `total_km_event`, `valid_activities_count`, `leaderboard_visibility`). **Không bao giờ** trả `rules_json`, `blocked_at`, `blocked_by`, `blocked_reason`, `ended_early_by`. |
| POST | `/api/events/:slug/join` | Body `{ team_id? }` (`joinEventSchema`). Tạo participant, kích hoạt backfill + chấm (`403 BLOCKED`, `409 ALREADY_JOINED`, `409 EVENT_NOT_JOINABLE`, `409 TEAM_LOCKED`). |
| POST | `/api/events/:slug/leave` | Rời sự kiện trước `start_at` (`409 LEAVE_NOT_ALLOWED` nếu đã bắt đầu). |
| PUT | `/api/events/:slug/team` | Body `{ team_id }` (`changeTeamSchema`). Đổi đội trước `team_lock_at` (`409 TEAM_LOCKED`, `403 BLOCKED`). |
| GET | `/api/events/:slug/boards` | Các bảng thi đấu của sự kiện ([16](16-bang-thi-dau.md)). *(Sprint 4)* |
| GET | `/api/events/:slug/leaderboard?board=<slug>&team=&q=` | BXH theo bảng (bảng đồng đội trả BXH đội). *(Sprint 4)* |
| GET | `/api/events/:slug/leaderboard?type=individual&sex=M|F&team=&q=` | BXH cá nhân (`leaderboardResponseSchema`, đọc snapshot DO `/snapshot`, fallback D1; `q` ≤ 40 ký tự). |
| GET | `/api/events/:slug/leaderboard?type=team&sort=total|avg` | BXH đội (`teamRowSchema`). |
| GET | `/api/events/:slug/leaderboard?type=daily&date=YYYY-MM-DD` | BXH ngày (`dailyRowSchema`). |
| GET | `/api/events/:slug/teams/:id` | Chi tiết đội + danh sách thành viên chỉ gồm trường công khai (`teamDetailResponseSchema`). |
| GET | `/api/events/:slug/me` | Tiến độ của tôi (`myProgressSchema`): `joined: false` hoặc đầy đủ km, ngày, mục tiêu theo giới tính, hạng, `finished`, `blocked`, `backfill_status` và **`daily: [{ date, points_km }]` 14 ngày gần nhất** ([19 §8 ý 15](19-roadmap-buoc-3-bxh-va-real-time.md)). |
| GET | `/api/events/:slug/activities?athlete=&team=&status=&q=&cursor=` | Nhật ký hoạt động của cả CLB, chiếu theo `activity_log.visibility` và vai trò ([13](13-chi-tiet-hoat-dong-va-nhat-ky.md)). *(Sprint 4)* |
| GET | `/api/activities/:id` | Chi tiết hoạt động, chiếu theo người xem (`tier = admin|owner|member`). *(Sprint 4)* |
| GET | `/api/activities/:id/streams` | Bản đồ + HR/độ cao theo km, lấy trực tiếp từ Strava, chỉ chủ/admin (admin xem thì ghi audit). *(Sprint 4)* |
| GET | `/api/events/:slug/me/activities?cursor=&limit=` | Hoạt động của tôi (`myActivitiesResponseSchema`, tier `owner`: `reasons[]` kèm nhãn tiếng Việt, `override_reason`, `strava_url`; loại trừ `risk_score`, `polyline_hash`, `stream_hash`, `metrics_json`, `gear_id`). Rate limit **60 req/phút/user** qua D1 `rate_limits(user_id, bucket, count)` ([19 §8 ý 10](19-roadmap-buoc-3-bxh-va-real-time.md)). |
| POST | `/api/me/appeals` | `{ block_id, message }` — kháng nghị bản ghi chặn của chính mình (1 kháng nghị mở/bản ghi). *(Sprint 4)* |
| POST | `/api/me/resync` | Đồng bộ lại 7 ngày gần nhất (giới hạn 1 lần/10 phút). *(Sprint 4)* |
| GET (WS) | `/api/events/:slug/live` | WebSocket, kiểm tra `Origin = APP_URL`, session và consent trước khi chuyển tiếp sang DO `LeaderboardRoom`. |

**Mẫu BXH cá nhân (`individualLeaderboardResponseSchema` trong `shared/leaderboard.ts`):**

```json
{
  "event": "thang-12-2026",
  "type": "individual",
  "version": 1842,
  "updated_at": 1796025600,
  "visibility": "members",
  "total_km_event": 3420.5,
  "rows": [
    { "rank": 1, "user_id": 12, "display_name": "Nguyễn A", "avatar_url": "...",
      "team_id": 1, "team": "Đội Sáng", "points_km": 182.4, "total_km": 151.2,
      "valid_days": 18, "finished": true, "status": "ok" },
    { "rank": null, "user_id": 40, "display_name": "Trần B", "avatar_url": "...",
      "team_id": 2, "team": "Đội Tối", "points_km": null, "total_km": null,
      "valid_days": null, "finished": false,
      "status": "blocked", "block_public_reason": "Vi phạm thể lệ giải" }
  ]
}
```

- Dòng `status: "blocked"` luôn nằm cuối, `rank` và số liệu là `null`. Nếu `suspicion.public_display = "hidden"` thì không trả dòng này.
- Khi `rules_json.leaderboard.visibility = "self_only"`, thành viên thường chỉ nhận dòng của chính mình và `total_km_event`; admin vẫn thấy đầy đủ ([19 §8 ý 1](19-roadmap-buoc-3-bxh-va-real-time.md)).
- Không bao giờ trả `sex`, `score`, `risk_score`, `level`, `reasons`, `reason_internal`, `strava_athlete_id`, `start_time` ở API BXH/đội công khai (`shared/leaderboard.ts` `.strict()`).
- Thao tác `join`/`team` trả `403 BLOCKED` khi đang bị chặn (`GET /api/events/:slug/me` trả banner `blocked: { reason_public, expires_at }`); `GET /api/me` mở rộng `blocks[]` ở Sprint 4.

Không trả về: tên hoạt động, bản đồ, nhịp tim, thời gian cụ thể của người khác.

## 4. WebSocket messages (`shared/leaderboard.ts`)

Server → client (`wsServerMessageSchema`):

```json
{ "type": "hello", "version": 1842 }
{ "type": "leaderboard", "board": "individual", "version": 1843, "updated_at": 1796025700, "rows": [ ... ] }
{ "type": "team_leaderboard", "version": 1843, "updated_at": 1796025700, "rows": [ ... ] }
```

Client → server (`wsClientMessageSchema`): `{ "type": "ping" }` (DO dùng `setWebSocketAutoResponse` để trả `{"type":"pong"}` không đánh thức object).

> `ticker` (`{ "type": "ticker", "text": "...", "at": ... }`) **tắt trong Sprint 3** ([19 §8 ý 7](19-roadmap-buoc-3-bxh-va-real-time.md)), chỉ bật ở giai đoạn sau nếu Strava chấp thuận hiển thị bằng văn bản (xem [05 §7](05-tich-hop-strava.md#7-tuân-thủ-điều-khoản-strava--quan-trọng)).

## 5. Admin (`role = admin`)

> **Quy tắc chung:** mọi endpoint phê duyệt (override, chặn/gỡ chặn, kháng nghị, bỏ qua nghi vấn, chốt/mở khoá/chấm lại, khoá/mở khoá/kết thúc sớm sự kiện) **bắt buộc có `reason`** (hoặc `note`) tối thiểu 10 ký tự. Thiếu, rỗng sau khi `trim()` hoặc ngắn hơn 10 ký tự → `400 { "error": { "code": "REASON_REQUIRED", "message": "..." } }` (cùng định dạng lỗi chung; độ dài tối thiểu là hằng `REASON_MIN_LENGTH = 10` trong `shared/`, frontend dùng chung để kiểm trước khi gửi). Lỗi validate khác của body vẫn là `400 VALIDATION_ERROR`. Thay đổi trạng thái và ghi `audit_logs` cùng một giao dịch. Chi tiết: [15](15-phe-duyet-ly-do-va-nhat-ky-quyet-dinh.md).

> Không có `DELETE /api/admin/events/:id`: sự kiện không bao giờ bị xoá (BR-21).

| Method | Path | Mô tả |
|--------|------|-------|
| POST | `/api/admin/events` | Tạo sự kiện kèm `rules_json` (validate bằng zod) trong cùng một request, từ trang tạo sự kiện. |
| PATCH | `/api/admin/events/:id` | Sửa thông tin **và** `rules_json` của sự kiện (luật riêng từng sự kiện, ghi audit). Sự kiện khoá/đã kết thúc không đổi được `published`. |
| PUT | `/api/admin/events/:id/boards` | `{ boards:[{slug,name,format,sex_filter,goal_km?,goal_days?}], teams:[{name,captain_user_id?}] }`: thay toàn bộ bảng + đội trong một giao dịch; validate theo BR-33..36, ghi `audit_logs` (`update_boards`). |
| POST | `/api/admin/events/:id/publish` | Xuất bản (`published = 1`). `409` nếu đang khoá hoặc đã kết thúc. |
| POST | `/api/admin/events/:id/unpublish` | Gỡ về bản nháp (`published = 0`). |
| POST | `/api/admin/events/:id/duplicate` | Nhân bản kèm `rules_json`, kết quả là bản nháp; không sao chép VĐV/hoạt động. |
| POST | `/api/admin/events/:id/block` | `{ reason }` (≥ 10 ký tự). Khoá sự kiện, ghi audit. |
| POST | `/api/admin/events/:id/unblock` | `{ reason }`. Mở khoá, chấm bù webhook tồn đọng. |
| POST | `/api/admin/events/:id/end-now` | `{ reason }`. Kết thúc sớm: `end_at = now`, `ended_early_at = now`. Một chiều. |
| GET | `/api/admin/events/:id/audit-log?action=&actor=&target=&cursor=` | Nhật ký quyết định của một sự kiện (mới nhất trước), kèm lý do. |
| POST | `/api/admin/events/:id/reevaluate` | `{ reason }`. Chấm lại toàn giải. |
| POST | `/api/admin/events/:id/finalize` | `{ reason }`. Chốt kết quả. |
| POST | `/api/admin/events/:id/unfinalize` | `{ reason }` (bắt buộc). Mở khoá. |
| CRUD | `/api/admin/events/:id/teams` | Quản lý đội, đội trưởng. |
| PUT | `/api/admin/events/:id/participants/:userId` | Đổi đội, xoá khỏi giải. |
| GET | `/api/admin/events/:id/review-queue` | Hoạt động cần duyệt. |
| POST | `/api/admin/events/:id/activities/:activityId/override` | `{ status: "valid"|"rejected"|null, reason }` |
| POST | `/api/admin/users/:id/resync` | Đồng bộ lại toàn bộ hoạt động của user trong giải. |
| GET | `/api/admin/events/:id/export.csv` | Xuất kết quả. |
| GET | `/api/admin/health` | Webhook pending/failed, rate limit Strava đã dùng, user cần kết nối lại. |
| GET | `/api/admin/audit?limit=` | Nhật ký. |
| GET | `/api/admin/events/:id/suspects?level=suspect|watch&review_status=open` | Danh sách nghi vấn, sắp theo điểm giảm dần. Kèm `score`, `level`, `top_reasons`, đếm hoạt động. |
| GET | `/api/admin/users/:id/risk?event_id=` | Chi tiết rủi ro: pattern, điểm từng hoạt động, chỉ số dẫn xuất, lịch sử đổi môn. Chỉ admin. |
| POST | `/api/admin/users/:id/suspicion/review` | `{ event_id, status: "cleared"|"confirmed", clear_patterns?: [..], note }` |
| POST | `/api/admin/users/:id/block` | `{ event_id|null, reason_code, reason_public?, reason_internal, expires_at? }` → tạo `user_blocks`, cập nhật stats, phát snapshot. 409 nếu đã có chặn active cùng phạm vi. |
| POST | `/api/admin/blocks/:id/unblock` | `{ note }` (bắt buộc) → chấm lại. |
| GET | `/api/admin/blocks?status=active` | Danh sách chặn. |
| GET | `/api/admin/appeals?status=open` | Hàng chờ kháng nghị. |
| POST | `/api/admin/appeals/:id/resolve` | `{ decision: "accepted"|"rejected", note }`. Admin xử lý phải khác `blocked_by`. |

## 6. Nội bộ Worker → DO

| Method | Path (DO) | Mô tả |
|--------|-----------|-------|
| POST | `/changed` | `{ user_ids: [..] }` → debounce 2s → đọc BXH → broadcast. |
| GET | `/snapshot` | Trả snapshot đang cache (Worker dùng cho `GET leaderboard` để khỏi đọc D1). |
| GET | `/ws` | Upgrade WebSocket. |
