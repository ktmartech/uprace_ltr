# 03 — Kiến trúc kỹ thuật (Cloudflare)

## 1. Tổng quan

```mermaid
flowchart LR
  U[Trình duyệt VĐV] -- HTTPS --> W[Worker: Hono API + Static Assets]
  U -- WebSocket --> W --> DO[(Durable Object<br/>LeaderboardRoom / sự kiện)]
  S[Strava] -- Webhook POST --> W
  W -- REST /api/v3 --> S
  W <--> D1[(D1: SQLite)]
  C[Cron Trigger] --> W
  W -- notify --> DO
  DO -- broadcast --> U
```

| Thành phần | Vai trò |
|-----------|---------|
| **Worker** (một Worker duy nhất) | API REST (Hono), OAuth Strava, nhận webhook, phục vụ frontend qua *Workers Static Assets*, cron handler. |
| **D1** | Nguồn dữ liệu chính: user, token (mã hoá), sự kiện, luật, đội, hoạt động, kết quả chấm, audit. |
| **Durable Object `LeaderboardRoom`** | 1 instance/sự kiện (`idFromName(eventId)`). Giữ kết nối WebSocket (Hibernation API, không tốn phí khi nhàn rỗi), cache snapshot BXH, broadcast khi có thay đổi. Gói Free hỗ trợ DO loại SQLite. |
| **Durable Object `StravaGate`** (tuỳ chọn) | 1 instance toàn cục: đếm rate limit từ header Strava, tuần tự hoá refresh token để tránh 2 request cùng refresh. Có thể bỏ ở MVP. |
| **Cron Trigger** | Đối soát định kỳ, refresh snapshot, tự chuyển trạng thái sự kiện. |
| **Secrets** | `STRAVA_CLIENT_ID`, `STRAVA_CLIENT_SECRET`, `STRAVA_VERIFY_TOKEN`, `SESSION_SECRET`, `TOKEN_ENC_KEY`, `ATHLETE_HASH_KEY` (32 byte base64, khoá HMAC athlete id để nối lại tài khoản đã ẩn danh sau revoke; **không đổi** sau khi đã có user revoke, đổi là mất khả năng nối lại); `STRAVA_WEBHOOK_PATH_SECRET` (24–128 ký tự `[A-Za-z0-9_-]`, **bắt buộc trên prod**: webhook chỉ nhận ở `/webhooks/strava/<secret>`, sai path → `404`; thiếu → chỉ nhận `/webhooks/strava`, dùng cho dev). |
| **Secret & Workflow vận hành (Sprint 5)** | `OPS_TOKEN` (16–256 ký tự ASCII hiển thị, không khoảng trắng/ký tự điều khiển; đặt đồng thời làm Worker secret và GitHub Actions secret): bảo vệ `GET /api/ops/health` bằng so sánh hằng thời gian `constantTimeEqual` cho workflow `.github/workflows/ops-ping.yml` chạy mỗi 30 phút. `BACKUP_PASSPHRASE` (chỉ đặt trong GitHub Actions secret — **không** phải Worker secret): mã hoá bản xuất D1 hằng ngày lúc `02:00 VN` qua `.github/workflows/d1-backup.yml` (`openssl enc -aes-256-cbc -pbkdf2 -iter 200000` + `.sha256`, artifact giữ 14 ngày; diễn tập khôi phục tự động bằng `pnpm run backup:rehearsal` đạt `~3,80s` — chốt [21 §8 ý 5–6, §10.2](21-roadmap-buoc-5-pilot-va-go-live.md)). |
| **Vars tuỳ chọn** | `ADMIN_ATHLETE_IDS` (Strava athlete id phân tách dấu phẩy → `role='admin'` khi đăng nhập; không hạ quyền người không có trong danh sách), `COOKIE_SECURE` (`true`/`false`, mặc định tự suy từ `APP_URL`), `STRAVA_SUBSCRIPTION_ID` (id webhook subscription của app prod; thiếu → webhook `ignored`). |

Frontend: React + Vite (SPA) build vào `public/`, Worker serve tĩnh. Có thể thay bằng Hono JSX SSR nếu muốn tối giản.

## 2. Luồng chính

### 2.1 Đăng nhập Strava

```mermaid
sequenceDiagram
  participant B as Browser
  participant W as Worker
  participant S as Strava
  B->>W: GET /auth/strava
  W->>B: 302 strava.com/oauth/authorize (state lưu cookie)
  B->>S: Đồng ý quyền read,activity:read_all
  S->>B: 302 /auth/strava/callback?code&state&scope
  B->>W: callback
  W->>S: POST /oauth/token (code)
  S->>W: access_token, refresh_token, expires_at, athlete
  W->>W: Upsert user + token (AES-GCM), tạo session
  W-->>W: waitUntil(backfill các sự kiện đang chạy)
  W->>B: 302 / (Set-Cookie session)
```

Kiểm tra `scope` trả về: nếu thiếu `activity:read` → báo người dùng cấp lại.

### 2.2 Webhook hoạt động (đường nóng)

```mermaid
sequenceDiagram
  participant S as Strava
  participant W as Worker
  participant D as D1
  participant R as LeaderboardRoom DO
  S->>W: POST /webhooks/strava {object_type, aspect_type, object_id, owner_id, event_time}
  W->>D: INSERT webhook_events (dedupe theo khoá)
  W->>S: 200 OK (< 2 giây)
  Note over W: ctx.waitUntil(process)
  W->>D: lấy token user, refresh nếu sắp hết hạn
  W->>S: GET /activities/{id}
  W->>D: upsert activities
  W->>W: evaluateUser(eventId, userId) - chấm lại toàn bộ
  W->>D: ghi activity_results + user_event_stats
  W->>R: POST /changed {userId}
  R->>D: đọc BXH mới
  R-->>Browsers: broadcast
```

- Strava yêu cầu trả 200 trong **2 giây**, không thì retry (tối đa 3 lần). → luôn ghi `webhook_events` rồi trả về ngay, xử lý trong `ctx.waitUntil`.
- Nếu xử lý lỗi: bản ghi `webhook_events.status='failed'`, cron lần sau xử lý lại. Đây là "hàng đợi" bằng D1, **không phụ thuộc Cloudflare Queues** (đỡ lo về gói). Khi cần bền hơn có thể chuyển sang Queues.
- `aspect_type=delete` → không gọi Strava, chỉ đánh dấu xoá rồi chấm lại.
- `object_type=athlete` + `updates.authorized="false"` → huỷ kết nối (UC-08).

### 2.3 Đối soát (Cron)

| Lịch | Việc |
|------|------|
| `*/5 * * * *` | Xử lý lại `webhook_events` `pending`/`failed` (`attempts < 5`, lô ≤ 20, bỏ qua bản ghi đang có lease `locked_until > now` để không xử lý trùng với `waitUntil`) + tiếp tục `backfill_jobs` còn dở (Sprint 2) và thử lại việc `failed` đã nghỉ ≥ 3 giờ (trừ `STRAVA_REAUTH_REQUIRED`); tự chuyển trạng thái sự kiện `upcoming → running → grace → awaiting_finalize` (kéo sớm về Sprint 3 — [19 §8 ý 6](19-roadmap-buoc-3-bxh-va-real-time.md), không bao giờ tự sang `finalized` theo BR-15 và không đụng `draft`/sự kiện đang khoá); gỡ `user_blocks` hết hạn → `expired`, `blocked = 0`, audit `expire_block` cùng batch, chấm lại + báo DO (Sprint 4). |
| `0 */3 * * *` | *(Sprint 4)* Đối soát: VĐV có token hợp lệ thuộc sự kiện `running`/`grace` chưa khoá, đối soát cũ nhất trước: `GET /athlete/activities?after=<now-72h>&per_page=50` → hoạt động lỡ webhook được upsert với `first_seen_at = now` rồi chấm; trần 25 VĐV/lượt, dừng ở 80% quota, phần còn lại để lượt sau; gộp 1 `/changed`/sự kiện. |
| `0 17 * * *` (00:00 VN) | Chấm lại toàn bộ VĐV thuộc sự kiện `running`/`grace` (Sprint 2 — an toàn, 0 call Strava); dọn `webhook_events` > 30 ngày, *(Sprint 4)* `rate_limits` cũ, `sessions` hết hạn, `backfill_jobs` đã xong > 30 ngày (không bao giờ đụng `audit_logs`). |

Mỗi cron ghi mốc chạy cuối + tóm tắt vào `app_state`; Worker lưu rate limit Strava lần cuối vào `app_state` tối đa 1 lần/phút khi bình thường, và **ghi ngay lập tức** (bỏ qua tiết lưu 60 s) khi vượt ngưỡng cảnh báo (`15 phút > 80%` hoặc `ngày > 70%`) hoặc sang cửa sổ mới để `/api/admin/health` và `/api/ops/health` đọc chính xác (chốt [20 §8 ý 10](20-roadmap-buoc-4-admin-va-van-hanh.md), [21 §10.5](21-roadmap-buoc-5-pilot-va-go-live.md)).

Workers Free cho phép 5 cron trigger/tài khoản — sau Sprint 4 dùng 3/5 (`*/5`, `0 */3`, `0 17`).

## 3. Real-time

- Client: tải `GET /api/events/:slug/leaderboard` (snapshot lưu trong DO `/snapshot`, fallback D1 khi DO lỗi/chưa có), rồi mở `wss://…/api/events/:slug/live`.
- DO dùng **WebSocket Hibernation** (`ctx.acceptWebSocket` + `ctx.setWebSocketAutoResponse` cho `ping`/`pong`) → 100 kết nối nhàn rỗi không tính duration và ping không đánh thức object.
- Khi Worker báo `changed`, DO **debounce 2 giây bằng `ctx.storage.setAlarm(now + 2000)`** (chỉ đặt khi chưa có alarm — không dùng `setTimeout` vì hibernation xoá timer trong bộ nhớ, [19 §8 ý 4](19-roadmap-buoc-3-bxh-va-real-time.md)), đọc lại BXH từ D1 trong `alarm()`, lưu snapshot + `version` vào `ctx.storage`, rồi broadcast `{"type":"leaderboard","board":"individual","version":n,"updated_at":ts,"rows":[…]}` và `{"type":"team_leaderboard","version":n,"updated_at":ts,"rows":[…]}` (100 dòng ~10 KB – gửi nguyên snapshot, không cần diff; `ticker` tắt trong Sprint 3 theo [19 §8 ý 7](19-roadmap-buoc-3-bxh-va-real-time.md)). Khi đổi nóng `leaderboard.visibility` (vd sang `self_only`), snapshot DO được xoá tức thì và phát lại theo quyền mới.
- Fallback: nếu WebSocket rớt, client poll 30 giây/lần.
- Lưu ý kỳ vọng: độ trễ thực = thời gian đồng hồ sync lên Strava + Strava gửi webhook (thường vài giây – vài phút) + < 3 giây phía mình.

## 4. Bảo mật

- Session: cookie `HttpOnly; Secure; SameSite=Lax` chứa id phiên ngẫu nhiên, bảng `sessions` trong D1 (dễ thu hồi). Hết hạn 30 ngày. Consent phiên bản hoá (`CONSENT_VERSION = 3`).
- Token Strava: mã hoá AES-GCM (Web Crypto) bằng `TOKEN_ENC_KEY` trước khi ghi D1.
- OAuth `state` chống CSRF.
- Webhook: Strava không ký payload → **không tin payload**; chỉ dùng `object_id/owner_id` để gọi lại API Strava bằng token của chính owner. Kiểm tra `subscription_id` khớp và secret đường dẫn `/webhooks/strava/<secret>` trên prod.
- Endpoint admin: kiểm tra `users.role='admin'`.
- Endpoint vận hành `GET /api/ops/health`: tách ngoài `/api/admin`, xác thực `Authorization: Bearer <OPS_TOKEN>` bằng so sánh hằng thời gian `constantTimeEqual` (thiếu/sai/chưa đặt → `401`, `503` chỉ trả danh sách mã kiểm tra `webhook_backlog | cron_stale | strava_quota_high | finalize_overdue`, không lộ số liệu người dùng).
- Sao lưu D1 (`d1-backup.yml`): xuất từ xa hằng ngày lúc `02:00 VN`, mã hoá `openssl enc -aes-256-cbc -pbkdf2 -iter 200000` bằng `BACKUP_PASSPHRASE` ngay trên runner (bản rõ không bao giờ rời runner), tự động hết hạn sau 14 ngày (≤ hạn 30 ngày Strava API Policy §7.4).
- Ẩn dữ liệu riêng tư: API thành viên chỉ trả dữ liệu đã chiếu ở server theo schema `.strict()`.

## 5. Ngân sách quota

Giả định: 100 VĐV, 1,5 hoạt động/người/ngày, 2 người xem/phút giờ cao điểm *(số đo kiểm chứng mô phỏng 7 ngày với `N = 8` VĐV và quy đổi 100 VĐV xem [21 §10.3](21-roadmap-buoc-5-pilot-va-go-live.md))*.

| Tài nguyên | Ước tính/ngày | Giới hạn Free | Ghi chú |
|-----------|--------------|---------------|---------|
| Strava API | 150 (chi tiết) + 800 (đối soát 3h × 100) + ~50 refresh = ~1.000 *(quy đổi mô phỏng: ~70–858)* | 2.000/ngày, 200/15 phút | Đối soát chia lô 25 user/phút để không vượt 200/15'. Nếu sát ngưỡng: đối soát 6h/lần. Go-live: mở kết nối theo đợt ~25 VĐV/ngày từ ≥ 7 ngày trước khai mạc (backfill ~22 call/VĐV) [21 §8 ý 11](21-roadmap-buoc-5-pilot-va-go-live.md). |
| Worker requests | < 10.000 | 100.000/ngày | |
| D1 rows read | BXH 100 dòng × vài nghìn lượt ≈ < 1 triệu *(quy đổi mô phỏng: ~6.836–14.363)* | 5 triệu/ngày | Snapshot cache trong DO làm giảm mạnh. |
| D1 rows written | < 5.000 *(quy đổi mô phỏng: ~1.050–1.500)* | 100.000/ngày | Gồm `app_state` (≤ 1 dòng/phút khi bình thường) và `user_suspicion` (chỉ ghi khi điểm/mức đổi). |
| DO requests | < 20.000 | 100.000/ngày | |
| CPU | Mỗi request vài ms | 10 ms/request (Free) | Chấm luật cho 1 user (≤100 hoạt động) < 2 ms. Nếu vượt → gói Paid. |

Dữ liệu một mùa giải: ~4.500 hoạt động → vài MB. Không cần lưu polyline đầy đủ (chỉ cờ `has_gps`).

## 6. Môi trường

- `dev`: `wrangler dev` + D1 local; Strava webhook test bằng `cloudflared tunnel` hoặc deploy preview.
- `prod`: 1 Worker, 1 D1. Hiện ở `ltr.uprace.workers.dev`; **chuyển sang tên miền riêng của CLB trước go-live** (chốt [21 §8 ý 13](21-roadmap-buoc-5-pilot-va-go-live.md), quy trình 6 bước tại [22 §6.1](22-runbook-van-hanh.md)): thêm Custom Domain, đổi `vars.APP_URL` trong `wrangler.jsonc`, cập nhật Authorization Callback Domain của app Strava, đăng ký lại webhook với callback mới (`pnpm strava:webhook -- create` tự đọc `vars.APP_URL` từ `wrangler.jsonc`, hoặc truyền `--allow-custom-target --callback-url https://race.<ten-clb>.vn/webhooks/strava`) và cập nhật `STRAVA_SUBSCRIPTION_ID`; cookie theo host nên VĐV phải đăng nhập lại. Workers Paid bật từ ngày mở đợt 1 đến hết mùa giải [21 §8 ý 12](21-roadmap-buoc-5-pilot-va-go-live.md).
- Strava chỉ cho **1 webhook subscription/app** → dùng 2 app Strava riêng cho dev và prod. *(Chốt 2026-12-01: app 302438 = prod, `https://ltr.uprace.workers.dev`; app dev tạo bằng tài khoản Strava thứ hai. Trong lúc chưa có app dev, thử webhook ở dev bằng `POST` giả, không đăng ký subscription từ máy dev.)*
