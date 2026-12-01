---
paths:
  - "src/strava/**"
  - "src/sources/**"
  - "src/auth/**"
  - "src/routes/webhooks.ts"
  - "src/services/sync.ts"
  - "src/cron.ts"
  - "src/do/**"
---

# Tích hợp Strava

Chi tiết + bảng mapping: `docs/05-tich-hop-strava.md` §4, `docs/09-chong-gian-lan-va-truong-du-lieu.md` §2.

## OAuth & token
- Scope `read,activity:read_all`. Kiểm tra scope trả về; thiếu `activity:read` → yêu cầu cấp lại.
- `state` chống CSRF bắt buộc.
- Refresh khi `expires_at < now + 300`. **Luôn lưu `refresh_token` mới** sau mỗi lần refresh.
- Chống 2 tiến trình refresh đồng thời: CAS trên `strava_tokens.updated_at` (hoặc DO `StravaGate`).
- 401 → refresh đúng 1 lần; vẫn lỗi → đánh dấu user cần kết nối lại (`STRAVA_REAUTH_REQUIRED`).
- Token mã hoá AES-GCM bằng `TOKEN_ENC_KEY` trước khi ghi D1. Không bao giờ log token.

## Webhook
- **Trả 200 trong < 2s**: ghi `webhook_events` → trả về → xử lý trong `ctx.waitUntil`.
- Strava không ký payload → **không tin payload**; chỉ dùng `object_id`/`owner_id` để gọi lại API bằng token của owner. Kiểm tra `subscription_id` khớp.
- `activity/create` → fetch chi tiết → upsert → chấm lại user.
- `activity/update` → fetch lại; 404/403 → set `deleted_at`.
- `activity/delete` → `deleted_at = now` → chấm lại.
- `athlete/update` với `authorized=false` → huỷ kết nối, xoá token + dữ liệu Strava.
- Lỗi → `status='failed'`, để cron retry.

## Rate limit
- 200 req/15 phút, 2.000 req/ngày. Đọc `X-RateLimit-Usage` mỗi response.
- Usage > 80% → hoãn đối soát, chỉ xử lý webhook. 429 → dừng, đánh dấu pending, cron xử lý sau.

## Backfill
- User mới kết nối: `GET /athlete/activities?after={event.start_at}&per_page=100`.
- Chỉ fetch chi tiết khi luật cần splits; sát quota thì rải qua nhiều chu kỳ cron.

## Tuân thủ điều khoản Strava — BẮT BUỘC
- Cấm hiển thị dữ liệu Strava của user cho user khác (kể cả hoạt động public).
- BXH chỉ số tổng hợp (km, số ngày); không bản đồ/tên hoạt động/ảnh; chỉ sau đăng nhập + consent.
- Xoá dữ liệu khi revoke (≤ 30 ngày, Policy §7.4): xoá dữ liệu Strava + ẩn danh `users`; chỉ giữ kết quả giải đã chốt ở dạng ẩn danh (xem rule 07).
- Dùng asset brand chính thức: "Powered by Strava", nút "Connect with Strava", link "View on Strava".
- Mọi truy cập nguồn hoạt động đi qua interface `ActivitySource` (để sau này thêm Garmin/GPX).
