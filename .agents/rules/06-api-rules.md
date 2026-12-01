# API Rules

## Quy ước chung
- Base: JSON. Xác thực bằng cookie `sid`.
- Lỗi: `{ "error": { "code": "STRING", "message": "..." } }`.
- Endpoint admin: kiểm tra `users.role='admin'`.
- API công khai chỉ trả: tên hiển thị, avatar, km, số ngày, đội. KHÔNG trả: tên hoạt động, bản đồ, nhịp tim, thời gian cụ thể của người khác.

## Endpoint chính
Tham chiếu đầy đủ: `docs/07-api-spec.md`.

### Auth
- `GET /auth/strava`, `GET /auth/strava/callback`, `POST /auth/logout`
- `GET /api/me`, `POST /api/me/consent`, `PATCH /api/me`, `DELETE /api/me`

### Webhook
- `GET /webhooks/strava` (xác thực subscription)
- `POST /webhooks/strava` (nhận sự kiện, trả 200 ngay)

### Sự kiện & BXH (yêu cầu đăng nhập + consent)
- `GET /api/events`, `GET /api/events/:slug`
- `POST /api/events/:slug/join`, `POST /api/events/:slug/leave`
- `GET /api/events/:slug/leaderboard?type=individual|team|daily`
- `GET /api/events/:slug/me`, `GET /api/events/:slug/me/activities`
- `GET /api/events/:slug/activities` (nhật ký, chiếu theo visibility + vai trò)
- `GET /api/activities/:id` (chiếu theo tier: admin|owner|member)
- `GET /api/activities/:id/streams` (chỉ chủ/admin, proxy Strava)
- `GET /api/stats/overview` (dashboard tổng hợp, không dữ liệu từng VĐV)
- `WS /api/events/:slug/live`

### Admin (mọi endpoint phê duyệt BẮT BUỘC có `reason` ≥ 10 ký tự)
- Thiếu/ngắn reason → `400 { "error": { "code": "REASON_REQUIRED", "message": "..." } }` (định dạng lỗi chung; tối thiểu = `REASON_MIN_LENGTH` trong `shared/`)
- Thay đổi trạng thái + ghi `audit_logs` cùng một giao dịch (D1 batch).
- **KHÔNG có** `DELETE /api/admin/events/:id` — sự kiện KHÔNG BAO GIỜ bị xoá (BR-21).
- Tham chiếu: `docs/07-api-spec.md` §5.

## Quyền truy cập dữ liệu (server-side projection)
- Che dữ liệu ở **SERVER**, không chỉ ở giao diện.
- Trường bị ẩn KHÔNG CÓ trong JSON response.
- Admin xem dữ liệu chủ-sở-hữu-only → ghi `audit_logs`.
- Mã lý do/cờ nghi vấn/điểm rủi ro: chỉ chủ hoạt động và admin thấy.
- Bản đồ, nhịp tim, cadence, tên hoạt động, giờ chạy: chỉ chủ và admin.
