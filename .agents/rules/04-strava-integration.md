# Strava Integration Rules

## OAuth
- Scope: `read,activity:read_all` (để thấy hoạt động "Only me").
- Kiểm tra `scope` trả về; thiếu `activity:read` → báo cấp lại.
- Refresh khi `expires_at < now + 300`. **Luôn lưu refresh_token mới.**
- Tránh 2 tiến trình refresh cùng lúc: dùng DO `StravaGate` hoặc CAS trên `strava_tokens.updated_at`.
- 401 → thử refresh 1 lần; vẫn lỗi → đánh dấu user cần kết nối lại.
- Token mã hoá AES-GCM bằng `TOKEN_ENC_KEY` trước khi ghi D1.

## Webhook
- **Trả 200 trong 2 giây** — ghi `webhook_events` rồi trả về ngay, xử lý trong `ctx.waitUntil`.
- Strava không ký payload → **không tin payload**; chỉ dùng `object_id/owner_id` để gọi lại API.
- Kiểm tra `subscription_id` khớp.
- `activity/create` → fetch chi tiết → upsert → chấm lại user.
- `activity/update` → fetch lại. 404/403 → `deleted_at`.
- `activity/delete` → `deleted_at = now` → chấm lại.
- `athlete/update` + `authorized=false` → huỷ kết nối, xoá token + dữ liệu Strava.
- Lỗi → `status='failed'`, cron xử lý lại.

## Rate Limit
- 200 req/15 phút, 2.000 req/ngày.
- Đọc header `X-RateLimit-Usage` mỗi response. Usage > 80% → hoãn đối soát, chỉ xử lý webhook.
- 429 → dừng, đánh dấu pending, cron xử lý sau.

## Backfill
- Khi user mới kết nối: `GET /athlete/activities?after={event.start_at}&per_page=100`.
- Chỉ fetch chi tiết khi luật cần splits hoặc rải qua nhiều chu kỳ cron nếu sát quota.

## Tuân thủ điều khoản Strava — QUAN TRỌNG
- **Cấm hiển thị dữ liệu Strava của user cho user khác** (kể cả public).
- BXH chỉ hiển thị số tổng hợp (km, số ngày), KHÔNG bản đồ/tên hoạt động/ảnh.
- BXH chỉ sau đăng nhập + consent.
- Xoá dữ liệu khi revoke (≤ 30 ngày, Policy §7.4): xoá dữ liệu Strava + ẩn danh `users`; chỉ giữ kết quả giải đã chốt ở dạng ẩn danh (xem rule 07).
- Logo "Powered by Strava", nút "Connect with Strava" chuẩn brand, link "View on Strava".
- Nhật ký hoạt động: theo cấu hình `activity_log.visibility` (off/summary/full).
- Interface `ActivitySource` trừu tượng để có thể thêm Garmin/GPX nếu Strava từ chối.

## Mapping Strava → activities
Tham chiếu bảng mapping tại `docs/05-tich-hop-strava.md` §4 và `docs/09-chong-gian-lan-va-truong-du-lieu.md` §2.
