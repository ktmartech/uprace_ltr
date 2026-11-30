# Kiến trúc & hạ tầng

## Cloudflare Workers
- **Một Worker duy nhất** xử lý: API REST (Hono), OAuth Strava, webhook, frontend static assets, cron handler.
- Frontend: React SPA build vào `public/`, Worker serve bằng Workers Static Assets.
- `wrangler.jsonc` cấu hình `run_worker_first` cho `/api/*`, `/auth/*`, `/webhooks/*`.

## D1
- Nguồn dữ liệu chính. Schema đầy đủ trong `docs/schema.sql`.
- Thời gian lưu Unix epoch giây (UTC), trừ `local_date`.
- D1 không có transaction tương tác → dùng `db.batch([...])` chạy như một transaction.
- `evaluateUser` gom toàn bộ upsert vào **một `batch`**.

## Durable Objects
- `LeaderboardRoom`: 1 instance/sự kiện (`idFromName(eventId)`). WebSocket Hibernation API → 100 kết nối nhàn rỗi không tốn duration.
- Debounce 2 giây khi có `changed`, đọc lại BXH từ D1, gửi nguyên snapshot (~10 KB cho 100 dòng).
- `StravaGate` (tuỳ chọn): 1 instance toàn cục, đếm rate limit, tuần tự hoá refresh token.

## Cron Triggers
- `*/5 * * * *` — retry webhook lỗi, chuyển trạng thái sự kiện, gỡ block hết hạn.
- `0 */3 * * *` — đối soát (backfill) hoạt động bị lỡ webhook. Chia lô 25 user/phút.
- `0 17 * * *` (00:00 VN) — chấm lại toàn bộ sự kiện đang chạy.

## Secrets
`STRAVA_CLIENT_ID`, `STRAVA_CLIENT_SECRET`, `STRAVA_VERIFY_TOKEN`, `SESSION_SECRET`, `TOKEN_ENC_KEY` (32 byte base64).

## Môi trường
- `dev`: `wrangler dev` + D1 local; webhook test bằng `cloudflared tunnel`.
- `prod`: 1 Worker, 1 D1, domain riêng.
- 2 app Strava riêng (dev + prod) vì mỗi app chỉ có 1 webhook subscription.

## Quota
100 VĐV, ~1.5 hoạt động/người/ngày:
- Strava API: ~1.000/ngày (giới hạn 2.000/ngày, 200/15 phút)
- Worker requests: <10.000 (giới hạn 100.000/ngày Free)
- D1: <1 triệu rows read, <5.000 rows write
- DO: <20.000 requests
