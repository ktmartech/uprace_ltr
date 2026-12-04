# 07 — API spec

Base: `https://race.tenclb.vn`. JSON. Xác thực bằng cookie `sid`. Lỗi: `{ "error": { "code": "STRING", "message": "..." } }`.

## 1. Auth

| Method | Path | Mô tả |
|--------|------|-------|
| GET | `/auth/strava` | Redirect sang Strava (set cookie `oauth_state`). |
| GET | `/auth/strava/callback` | Kiểm `state` (sai/thiếu → 400 `OAUTH_STATE_INVALID`) và `scope`; đổi code → token, upsert user, lưu token mã hoá, tạo session mới, redirect `/`. Từ chối quyền → redirect `/?auth_error=access_denied`; thiếu `activity:read*` → `/?auth_error=scope_missing` (không tạo user/session). Backfill (waitUntil) thêm ở Sprint 2. |
| POST | `/auth/logout` | Xoá session phía server + cookie `sid`. `204`. Chặn CSRF. |
| GET | `/api/me` | `{ id, display_name, avatar_url, sex, role, scope_ok, consent_at, blocks }` (`meResponseSchema` strict trong `shared/me.ts`, `blocks` là danh sách bản ghi chặn đang hiệu lực của chính VĐV gồm `{ id, scope, event_slug?, event_name?, reason_public, expires_at, appeal_status }` — **không** bao giờ có `reason_internal` hay `blocked_by`), `Cache-Control: private, no-store`. `scope_ok` = có token Strava với `activity:read*`. `consent_at` = `null` khi chưa đồng ý **hoặc** đã đồng ý bản cũ (`users.consent_version` ≠ `CONSENT_VERSION`, hiện tại **`CONSENT_VERSION = 3`** — [21 T5.4](21-roadmap-buoc-5-pilot-va-go-live.md)) → giao diện tự hỏi lại. Khách → 401. |
| POST | `/api/me/consent` | Ghi nhận đồng ý bản consent hiện hành (`consent_version = CONSENT_VERSION = 3`); idempotent trong cùng phiên bản (giữ mốc `consent_at` đầu tiên), đồng ý bản mới thì ghi mốc mới. Trả hồ sơ như `GET /api/me`. Nội dung hộp thoại: `CONSENT_COPY_VI` (nêu rõ hiển thị BXH/dashboard/nhật ký theo cấu hình sự kiện, kiểm toán `view_private_activity`, sao lưu mã hoá tự xoá sau 14 ngày ≤ hạn 30 ngày Strava Policy §7.4). |
| PATCH | `/api/me` | Body `{ display_name?, sex? }`, trường lạ → 400. `display_name` 2–40 ký tự, chuẩn hoá khoảng trắng/NFC, chặn ký tự điều khiển/vô hình. `sex` (`M`/`F`) chỉ đặt được khi Strava không có, ngược lại 400. *(Không có `DELETE /api/me` tự phục vụ phía user để tránh bấm nhầm mất dữ liệu thi đấu; việc xoá/ẩn danh thực hiện tự động qua webhook `authorized=false` từ Strava hoặc qua Admin tại `DELETE /api/admin/users/:id`).* |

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
| GET | `/api/stats/overview` | Số liệu tổng hợp toàn bộ sự kiện công khai cho dashboard ([14](14-dashboard-tong-quan.md)); cần đăng nhập + consent như mọi endpoint mục này, khách → 401 ([20 §8 ý 4](20-roadmap-buoc-4-admin-va-van-hanh.md)). Không có dữ liệu từng VĐV; cache 60 s. *(Sprint 4)* |
| GET | `/api/events/:slug` | Chi tiết sự kiện (`eventDetailSchema`: `teams[]`, `rules_readable`, `rules_summary[]`, `total_km_event`, `valid_activities_count`, `leaderboard_visibility`). **Không bao giờ** trả `rules_json`, `blocked_at`, `blocked_by`, `blocked_reason`, `ended_early_by`. |
| GET | `/api/events/:slug/stats` | Số tổng hợp của một sự kiện cho tab Tổng quan ([14 §4](14-dashboard-tong-quan.md)): `{ activities, valid_activities, valid_rate, km_14d: [{date, km, sunday}] }`. Đăng nhập + consent; không có dữ liệu từng VĐV. |
| POST | `/api/events/:slug/join` | Body `{ team_id? }` (`joinEventSchema`). Tạo participant, kích hoạt backfill + chấm (`403 BLOCKED`, `409 ALREADY_JOINED`, `409 EVENT_NOT_JOINABLE`, `409 TEAM_LOCKED`). |
| POST | `/api/events/:slug/leave` | Rời sự kiện trước `start_at` (`409 LEAVE_NOT_ALLOWED` nếu đã bắt đầu). |
| PUT | `/api/events/:slug/team` | Body `{ team_id }` (`changeTeamSchema`). Đổi đội trước `team_lock_at` (`409 TEAM_LOCKED`, `403 BLOCKED`). |
| GET | `/api/events/:slug/boards` | Các bảng thi đấu của sự kiện ([16](16-bang-thi-dau.md)). *(Sprint 4)* |
| GET | `/api/events/:slug/leaderboard?board=<slug>&team=&q=` | BXH theo bảng (bảng đồng đội trả BXH đội). *(Sprint 4)* |
| GET | `/api/events/:slug/leaderboard?type=individual&sex=M|F&team=&q=` | BXH cá nhân (`leaderboardResponseSchema`, đọc snapshot DO `/snapshot`, fallback D1; `q` ≤ 40 ký tự). |
| GET | `/api/events/:slug/leaderboard?type=team&sort=total|avg` | BXH đội (`teamRowSchema`). |
| GET | `/api/events/:slug/leaderboard?type=daily&date=YYYY-MM-DD` | BXH ngày (`dailyRowSchema`). |
| GET | `/api/events/:slug/teams/:id` | Chi tiết đội + danh sách thành viên chỉ gồm trường công khai (`teamDetailResponseSchema`). |
| GET | `/api/events/:slug/me` | Tiến độ của tôi (`myProgressSchema` trong `shared/me.ts`): `{ joined: false, blocked }` hoặc `{ joined: true, team_id, team_name, points_km, total_km, strava_km, valid_days, valid_activities, review_activities, target_km, target_days, km_basis, rank, finished, blocked, backfill_status, daily }` — trong đó **`strava_km`** *(Sprint 5)* là tổng `SUM(distance_m)` nguyên mét quy đổi km của mọi hoạt động cùng môn được bật trong cửa sổ sự kiện chưa xoá của chính chủ tài khoản, và **`daily: [{ date, points_km }]`** là 14 ngày gần nhất ([19 §8 ý 15](19-roadmap-buoc-3-bxh-va-real-time.md), [21 T5.1](21-roadmap-buoc-5-pilot-va-go-live.md)). |
| GET | `/api/events/:slug/activities?athlete=&team=&status=&q=&cursor=` | Nhật ký hoạt động của cả CLB, chiếu theo `activity_log.visibility` và vai trò ([13](13-chi-tiet-hoat-dong-va-nhat-ky.md)); `off` và không phải admin → `403 ACTIVITY_LOG_OFF`; thành viên khác thấy `review` là "Đang xử lý" ([20 §8 ý 11](20-roadmap-buoc-4-admin-va-van-hanh.md)); rate limit 60 req/phút/user. *(Sprint 4)* |
| GET | `/api/activities/:id` | Chi tiết hoạt động, chiếu theo người xem (`tier = admin\|owner\|member`). Với `owner`/`admin` trả thêm `max_pace_s_per_km`, `elapsed_pace_s_per_km`, `elev_high_m`, `elev_low_m`, `avg_cadence` (chuẩn hoá `spm` cho môn chạy), `avg_stride_m`, `avg_watts`, `max_watts`, `weighted_avg_watts`, `device_watts`, `kilojoules`, `calories`, `splits` đầy đủ (`et`, `elev`, `hr`, `gap_s_per_km`), `laps[]` và `best_efforts[]` (migration `0008`). |
| GET | `/api/events/:slug/cover` | Ảnh bìa sự kiện (theo quyền xem sự kiện); khách dùng `/api/public/events/:slug/cover` (chỉ sự kiện công khai). |
| PUT, POST | `/api/admin/events/:id/cover`, `…/cover/remove` | Admin tải (PUT) / gỡ (POST) ảnh bìa: thân là tệp `image/webp` hoặc `image/jpeg` ≤ 200 KB đã cắt 16:9; ghi audit `update_event` cùng batch; sự kiện đã chốt → `EVENT_FINALIZED`. `GET` cùng đường dẫn trả ảnh cho admin. |
| GET | `/api/activities/:id/streams` | Luồng chi tiết kiểu Strava Analysis lúc xem (`track` `[lat,lng]` cho bản đồ đường phố Leaflet, `points` SVG dự phòng, `km_markers`, `samples` liên tục ~360 điểm gồm Pace/GAP/HR/Độ cao/Độ dốc/Cadence/Sải chân/Công suất/Nhiệt độ, `km_series`), lấy trực tiếp từ Strava bằng token của chủ, chỉ `owner`/`admin`; admin xem của người khác → audit `view_private_activity`. Không ghi D1, cache bộ nhớ ≤ 5 phút, 10 req/phút/user, gần quota → `503`. |
| GET | `/api/events/:slug/me/activities?cursor=&limit=` | Hoạt động của tôi (`myActivitiesResponseSchema`, tier `owner`: `reasons[]` kèm nhãn tiếng Việt, `override_reason`, `strava_url`; loại trừ `risk_score`, `polyline_hash`, `stream_hash`, `metrics_json`, `gear_id`). Rate limit **60 req/phút/user** qua D1 `rate_limits(user_id, bucket, count)` ([19 §8 ý 10](19-roadmap-buoc-3-bxh-va-real-time.md)). |
| POST | `/api/me/appeals` | `{ block_id, message }` (10–1.000 ký tự) — kháng nghị bản ghi chặn đang hiệu lực của chính mình; đã có kháng nghị mở → `409 APPEAL_EXISTS`. *(Sprint 4)* |
| POST | `/api/me/resync` | Đồng bộ lại 7 ngày gần nhất (giới hạn 1 lần/10 phút qua `rate_limits`, vượt → `429 RESYNC_TOO_SOON`). *(Sprint 4)* |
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

> **Quy tắc chung:** mọi endpoint phê duyệt (override, chặn/gỡ chặn, kháng nghị, bỏ qua nghi vấn, chốt/mở khoá/chấm lại, khoá/mở khoá/kết thúc sớm sự kiện, xoá & ẩn danh tài khoản VĐV) **bắt buộc có `reason`** (hoặc `note`) tối thiểu 10 ký tự. Thiếu, rỗng sau khi `trim()` hoặc ngắn hơn 10 ký tự → `400 { "error": { "code": "REASON_REQUIRED", "message": "..." } }` (cùng định dạng lỗi chung; độ dài tối thiểu là hằng `REASON_MIN_LENGTH = 10` trong `shared/`, frontend dùng chung để kiểm trước khi gửi). Lỗi validate khác của body vẫn là `400 VALIDATION_ERROR`. Thay đổi trạng thái và ghi `audit_logs` cùng một giao dịch. Chi tiết: [15](15-phe-duyet-ly-do-va-nhat-ky-quyet-dinh.md).

> Thao tác admin không cần lý do (tạo/sửa/xuất bản/gỡ/nhân bản sự kiện, sửa bảng, xuất CSV, resync) **vẫn ghi `audit_logs`** với `reason = NULL` ([20 §8 ý 12](20-roadmap-buoc-4-admin-va-van-hanh.md)). Mọi route `/api/admin/*` qua `requireAuth` + `requireAdmin` gắn ở router; khách → 401, member → 403.

> Không có `DELETE /api/admin/events/:id`: sự kiện không bao giờ bị xoá (BR-21).

| Method | Path | Mô tả |
|--------|------|-------|
| GET | `/api/admin/events?q=&tab=` | Mọi sự kiện kể cả nháp/khoá, trạng thái hiển thị, đếm theo tab, số VĐV/km/bảng, số việc chờ (`review`, `suspect` mở, kháng nghị mở) cho badge menu. |
| GET | `/api/admin/events/:id` | Chi tiết cho form sửa: thông tin, `rules_json` đã parse, đội, bảng, đếm cho các tab vận hành. |
| POST | `/api/admin/events` | Tạo sự kiện kèm `rules_json` (validate bằng zod) trong cùng một request, từ trang tạo sự kiện; tự tạo 1 bảng chung (BR-33). Body **không** có `slug`: server sinh = phần tên bỏ dấu + mã ngẫu nhiên 9 ký tự, vd `pilot-dec-2026-2d15s1d2s`; slug không đổi về sau ([20 §8 ý 6](20-roadmap-buoc-4-admin-va-van-hanh.md)). |
| PATCH | `/api/admin/events/:id` | Sửa thông tin **và** `rules_json` của sự kiện (luật riêng từng sự kiện, ghi audit `update_event` kèm diff); slug không sửa được. Sự kiện khoá/đã kết thúc không đổi được `published`; `finalized` không đổi luật (`409 EVENT_FINALIZED`). Đổi luật khi đã có VĐV → chấm lại toàn bộ. |
| PUT | `/api/admin/events/:id/boards` | `{ boards:[{slug,name,format,sex_filter,goal_km?,goal_days?}], teams:[{name,captain_user_id?}] }`: thay toàn bộ bảng + đội trong một giao dịch; validate theo BR-33..36, ghi `audit_logs` (`update_boards`). |
| POST | `/api/admin/events/:id/publish` | Xuất bản (`published = 1`). `409` (`EVENT_LOCKED`/`EVENT_ENDED`) nếu đang khoá hoặc đã kết thúc. |
| POST | `/api/admin/events/:id/unpublish` | Gỡ về bản nháp (`published = 0`), vô hiệu hoá snapshot DO. `409` (`EVENT_LOCKED`/`EVENT_ENDED`/`EVENT_FINALIZED`) nếu đang khoá hoặc đã kết thúc (BR-24). |
| POST | `/api/admin/events/:id/duplicate` | Nhân bản kèm `rules_json`, bảng, đội; kết quả là bản nháp với slug mới sinh theo tên bản sao; không sao chép VĐV/hoạt động. |
| POST | `/api/admin/events/:id/block` | `{ reason }` (≥ 10 ký tự). Khoá sự kiện, ghi audit. |
| POST | `/api/admin/events/:id/unblock` | `{ reason }`. Mở khoá, chấm bù webhook tồn đọng. |
| POST | `/api/admin/events/:id/end-now` | `{ reason }`. Kết thúc sớm: `end_at = now`, `ended_early_at = now`, chuyển sang `grace` (hoặc `awaiting_finalize` nếu `grace_hours = 0`). Một chiều. |
| GET | `/api/admin/events/:id/audit-log?action=&actor=&target=&cursor=` | Nhật ký quyết định của một sự kiện (mới nhất trước), kèm lý do. |
| POST | `/api/admin/events/:id/reevaluate` | `{ reason }`. Chấm lại toàn giải. |
| POST | `/api/admin/events/:id/finalize` | `{ reason }`. Chốt kết quả. Chỉ khi `status = awaiting_finalize` (khác → `409 EVENT_NOT_FINALIZABLE`) và hàng chờ duyệt rỗng (khác → `409 REVIEW_QUEUE_NOT_EMPTY`) ([20 §8 ý 7](20-roadmap-buoc-4-admin-va-van-hanh.md)). |
| POST | `/api/admin/events/:id/unfinalize` | `{ reason }` (bắt buộc). Mở khoá. |
| PUT | `/api/admin/events/:id/participants/:userId` | `{ team_id, reason }` hoặc `{ remove: true, reason }`: đổi đội sau hạn khoá hoặc rút VĐV khỏi giải. |
| GET | `/api/admin/events/:id/review-queue` | Hoạt động cần duyệt. |
| POST | `/api/admin/events/:id/activities/:activityId/override` | `{ status: "valid"|"rejected"|null, reason }` |
| POST | `/api/admin/users/:id/resync` | Đồng bộ lại toàn bộ hoạt động của user trong giải. |
| DELETE | `/api/admin/users/:id` | `{ reason, event_id? }` (`reason` ≥ 10 ký tự bắt buộc; không cho phép xoá tài khoản có `role = 'admin'` → `403 FORBIDDEN`; không tồn tại hoặc đã ẩn danh → `404 NOT_FOUND`). Gọi best-effort `POST https://www.strava.com/oauth/deauthorize`, xoá cứng `strava_tokens`, `activities`, `activity_changes`, `activity_results`, `backfill_jobs`, `user_suspicion`, `rate_limits`, `sessions`, ẩn danh `users` (`"VĐV đã rời #id"`, giữ HMAC `ATHLETE_HASH_KEY`) + ghi `audit_logs` (`delete_account`, `actor_role = 'admin'`, `reason`) trong cùng `db.batch`; chấm lại các giải chưa chốt và thu hồi phiên WebSocket DO; trả `204`. |
| GET | `/api/admin/events/:id/export.csv?metric=actual\|points` | Xuất ma trận kết quả theo VĐV × ngày (`start_date → end_date`): cố định phía trái gồm hạng, tên hiển thị, đội, bảng, tổng km thực, tổng km điểm, ngày hợp lệ, hoàn thành, trạng thái chặn; tiếp theo mỗi cột là 1 ngày của giải (`DD/MM`, mặc định `metric=actual` xuất km thực hợp lệ, `metric=points` xuất km điểm hệ số; ô không có dữ liệu hoặc bị chặn hiển thị `-`); không athlete id, không dữ liệu nhạy cảm từng buổi; BOM UTF-8, chống CSV injection; ghi audit `export_event_csv` ([20 §8 ý 15](20-roadmap-buoc-4-admin-va-van-hanh.md)). |
| GET | `/api/admin/health` | Webhook pending/failed (+ cũ nhất), backfill dở, rate limit Strava đã dùng (15 phút/ngày, đọc từ `app_state`), user cần kết nối lại, mốc chạy cuối từng cron, sự kiện chờ chốt, `suspect` mở, kháng nghị mở. Không có token/athlete id. |
| GET | `/api/admin/audit?limit=&cursor=` | Nhật ký toàn hệ thống (gồm hành động không gắn sự kiện như `grant_admin`, `delete_account`). |
| GET | `/api/admin/events/:id/suspects?level=suspect|watch&review_status=open` | Danh sách nghi vấn, sắp theo điểm giảm dần. Kèm `score`, `level`, `top_reasons`, đếm hoạt động. |
| GET | `/api/admin/users/:id/risk?event_id=` | Chi tiết rủi ro: pattern, điểm từng hoạt động, chỉ số dẫn xuất, lịch sử đổi môn. Chỉ admin. |
| POST | `/api/admin/users/:id/suspicion/review` | `{ event_id, status: "cleared"|"confirmed", clear_patterns?: [..], note }` |
| POST | `/api/admin/users/:id/block` | `{ event_id|null, reason_code, reason_public?, reason_internal, expires_at? }` → tạo `user_blocks`, cập nhật stats, phát snapshot. 409 nếu đã có chặn active cùng phạm vi. BR-41: tự chặn mình → `403 SELF_BLOCK`; chặn chủ hệ thống → `403 OWNER_PROTECTED`; chặn admin → `409 ADMIN_PROTECTED` (thu hồi quyền trước). |
| POST | `/api/admin/blocks/:id/unblock` | `{ note }` (bắt buộc) → chấm lại. |
| GET | `/api/admin/blocks?status=active` | Danh sách chặn. |
| GET | `/api/admin/appeals?status=open` | Hàng chờ kháng nghị. |
| POST | `/api/admin/appeals/:id/resolve` | `{ decision: "accepted"|"rejected", note }`. Admin xử lý phải khác `blocked_by` (khác → `403 APPEAL_SAME_ADMIN`, BR-20). |
| GET | `/api/admin/events/:id/reconciliation` | *(Sprint 5)* Đối soát km theo VĐV (`adminReconciliationResponseSchema` trong `shared/admin.ts`): `{ event_id, summary: { participants_count, discrepancy_count, unexplained_count, total_strava_km, total_valid_km, total_points_km }, items: [{ user_id, display_name, user_status, team_id, team_name, blocked, strava_km, valid_km, points_km, delta_km, unexplained_km, unexplained, counts: { total, valid, review, rejected, duplicate, unevaluated }, breakdown: [{ code, km, count }] }] }`. Chỉ đọc D1, `0` call Strava, tuyệt đối không lộ `strava_athlete_id`/token/toạ độ; sự kiện không tồn tại → `404 NOT_FOUND` ([21 T5.1](21-roadmap-buoc-5-pilot-va-go-live.md)). |
| GET | `/api/admin/events/:id/reconciliation.csv` | *(Sprint 5)* Xuất báo cáo đối soát dạng CSV (`text/csv; charset=utf-8`, `attachment; filename="reconciliation-<slug>.csv"`, BOM UTF-8, chống CSV injection, không athlete id); ghi `audit_logs` (`export_event_csv`, `reason = NULL`, `payload: { slug, report: "reconciliation" }`) cùng `db.batch`. |
| POST | `/api/admin/events/:id/reconciliation/:userId/strava-check` | *(Sprint 5)* Đối chiếu trực tiếp Strava cho **1 VĐV** (`adminStravaCheckResponseSchema`): `{ event_id, user_id, checked_count, pages_checked, stopped_by_quota, missing_activities: [{ id, sport_type, start_at, distance_km, moving_time_s, manual, trainer }] }` (không trả tên bài `name`/polyline/`strava_athlete_id`). Tính quota, tự dừng ở `80%` (`stopped_by_quota: true`); ghi `audit_logs` (`reconcile_user`, `reason = NULL`). VĐV không thuộc sự kiện → `404 NOT_FOUND`; mất kết nối/token bị thu hồi → tự xoá dòng `strava_tokens` hỏng và trả `409 STRAVA_REAUTH_REQUIRED`; Strava lỗi 5xx/mạng → `502 UPSTREAM_ERROR`. |

`GET /api/events/:slug/me` *(Sprint 5)* trả thêm `strava_km` (tính từ tổng nguyên mét đồng nhất với `reconciliation`) để VĐV tự đối chiếu với "Km được tính" mà không cần hỏi Admin.

## 5.1 Vận hành (Sprint 5)

| Method | Path | Mô tả |
|--------|------|-------|
| GET | `/api/ops/health` | Ngoài `/api/admin`, không dùng session/ETag, luôn trả `Cache-Control: private, no-store`. Xác thực `Authorization: Bearer <OPS_TOKEN>` (`16–256` ký tự, so sánh hằng thời gian `constantTimeEqual` cả khi thiếu cấu hình); thiếu/sai/chưa đặt `OPS_TOKEN` → `401 UNAUTHENTICATED` (không lộ trạng thái hệ thống). Hợp lệ → `200 {"ok":true}` hoặc `503 {"ok":false,"checks":["webhook_backlog","cron_stale","strava_quota_high","finalize_overdue"]}` (`opsHealthResponseSchema` strict — **chỉ mã kiểm tra**, không số liệu người dùng hay mốc thời gian). Workflow `.github/workflows/ops-ping.yml` gọi mỗi 30 phút, job đỏ → email ([21 §8 ý 5](21-roadmap-buoc-5-pilot-va-go-live.md)). |

## 6. Nội bộ Worker → DO

| Method | Path (DO) | Mô tả |
|--------|-----------|-------|
| POST | `/changed` | `{ user_ids: [..] }` → debounce 2s → đọc BXH → broadcast. |
| GET | `/snapshot` | Trả snapshot đang cache (Worker dùng cho `GET leaderboard` để khỏi đọc D1). |
| GET | `/ws` | Upgrade WebSocket. |

## Thành viên, mời qua link & quản trị viên ([24](24-quan-ly-thanh-vien-moi-qua-link-va-phan-quyen.md))

| Method | Path | Mô tả |
|--------|------|-------|
| GET | `/auth/strava?next=` | `next` chỉ nhận `/events/<slug>` hoặc `/events/<slug>/join`; giá trị khác bị bỏ qua. Đăng nhập xong quay về `next`, mặc định `/`. |
| GET | `/api/public/events/:slug/preview` | Không cần đăng nhập. `eventPreviewSchema`; sự kiện nháp/khoá/chưa xuất bản → `404`. |
| GET | `/api/admin/events/:id/participants` | Query `team` (id hoặc `none`), `status` (`normal`, `blocked`, `disconnected`, `left`), `q`, `cursor`, `limit` ≤ 100 → `adminParticipantsResponseSchema` (mỗi VĐV kèm `blocks[]` đang hiệu lực áp vào giải, chỉ lý do công khai). |
| PUT | `/api/admin/events/:id/participants/:userId` | Thêm lỗi `409 HAS_OVERRIDES` khi gỡ VĐV có override trong sự kiện đã bắt đầu (BR-39). |
| GET | `/api/admin/users` | Danh sách người dùng. Query `q`, `role`, `status` (`normal`, `blocked`, `disconnected`, `left`), `offset`, `limit` ≤ 100 → `adminUsersResponseSchema` (kèm các lệnh chặn đang hiệu lực, chỉ lý do công khai; `viewer_is_owner`). |
| POST | `/api/admin/users/:id/role` | Chỉ Chủ hệ thống. `{ role, reason }`; audit `grant_admin` / `revoke_admin`. Lỗi `403 OWNER_PROTECTED`, `409 LAST_ADMIN`, `409 ROLE_UNCHANGED`. BR-42: bổ nhiệm người đang bị chặn → `409 TARGET_BLOCKED`. |
