---
paths:
  - "src/**"
  - "wrangler.jsonc"
  - "vitest.config.ts"
---

# Kiến trúc & hạ tầng

## Worker
- **Một Worker duy nhất** xử lý API (Hono), OAuth Strava, webhook, static assets (frontend build vào `public/`), cron.
- `wrangler.jsonc`: `run_worker_first` cho `/api/*`, `/auth/*`, `/webhooks/*`. Không tách thêm Worker.

## D1
- Thời gian lưu Unix epoch **giây** UTC; ngoại lệ duy nhất là `local_date`.
- D1 không có transaction tương tác → mọi nhóm write liên quan dùng `db.batch([...])`.
- `evaluateUser` gom toàn bộ upsert vào **một** `batch`.

## Durable Objects
- `LeaderboardRoom`: 1 instance/sự kiện qua `idFromName(eventId)`; dùng WebSocket Hibernation API (`ctx.acceptWebSocket`), không dùng `ws.accept()` kiểu giữ kết nối.
- Khi nhận `changed`: debounce 2s → đọc lại BXH từ D1 → gửi nguyên snapshot.
- `StravaGate` (tuỳ chọn): 1 instance toàn cục, đếm rate limit + tuần tự hoá refresh token.

## Cron Triggers
- `*/5 * * * *` — retry webhook lỗi, chuyển trạng thái sự kiện, gỡ block hết hạn.
- `0 */3 * * *` — đối soát/backfill, chia lô 25 user/phút.
- `0 17 * * *` (00:00 giờ VN) — chấm lại toàn bộ sự kiện đang chạy.

## Secrets & env
- Secrets: `STRAVA_CLIENT_ID`, `STRAVA_CLIENT_SECRET`, `STRAVA_VERIFY_TOKEN`, `SESSION_SECRET`, `TOKEN_ENC_KEY` (32 byte base64).
- Kiểu `Env` khai báo tập trung; không hard-code secret, không log secret/token.
- dev: `wrangler dev` + D1 local, webhook qua `cloudflared tunnel`. 2 app Strava riêng cho dev/prod.

## Quota (thiết kế phải nằm trong ngân sách này)
Strava ~1.000 req/ngày (giới hạn 2.000/ngày, 200/15 phút) · Worker <10.000 req/ngày · D1 <1M rows read, <5.000 rows write/ngày · DO <20.000 req/ngày.
Tránh truy vấn N+1, tránh đọc lại BXH từ D1 mỗi request (dùng snapshot trong DO).
