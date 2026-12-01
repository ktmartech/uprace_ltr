---
paths:
  - "src/routes/**"
  - "src/middleware/**"
  - "src/index.ts"
  - "shared/**"
  - "docs/07-api-spec.md"
---

# API

Spec đầy đủ: `docs/07-api-spec.md`. Thêm/đổi endpoint → cập nhật spec cùng commit.

## Quy ước
- JSON; xác thực bằng cookie `sid`. Validate input bằng `zValidator` với schema trong `shared/`.
- Lỗi: `{ "error": { "code": "STRING", "message": "..." } }` — dùng `AppError` / `createErrorBody` và `ERROR_CODES` trong `shared/errors.ts`; mã mới thêm vào `ERROR_CODES`.
- Endpoint admin: kiểm tra `users.role='admin'` bằng middleware RBAC, không tự kiểm tay trong handler.
- Sự kiện/BXH/nhật ký: yêu cầu đăng nhập **và** consent.

## Endpoint
- Auth: `GET /auth/strava`, `GET /auth/strava/callback`, `POST /auth/logout`
- Me: `GET /api/me`, `POST /api/me/consent`, `PATCH /api/me`, `DELETE /api/me`
- Webhook: `GET /webhooks/strava` (verify), `POST /webhooks/strava` (200 ngay)
- Events: `GET /api/events`, `GET /api/events/:slug`, `POST .../join`, `POST .../leave`, `GET .../leaderboard?type=individual|team|daily`, `GET .../me`, `GET .../me/activities`, `GET .../activities`, `WS .../live`
- Activities: `GET /api/activities/:id` (projection theo tier admin|owner|member), `GET /api/activities/:id/streams` (chỉ chủ/admin)
- `GET /api/stats/overview` — chỉ số tổng hợp, không dữ liệu từng VĐV.

## Admin
- Mọi endpoint phê duyệt BẮT BUỘC `reason` ≥ 10 ký tự; thiếu/rỗng/ngắn → `400 { "error": { "code": "REASON_REQUIRED", "message": "..." } }` qua `AppError` (không thêm trường ngoài envelope; tối thiểu = hằng `REASON_MIN_LENGTH` trong `shared/`).
- Đổi trạng thái + INSERT `audit_logs` trong **cùng một** `db.batch`.
- **KHÔNG tạo** `DELETE /api/admin/events/:id` (BR-21).

## Projection dữ liệu (server-side)
- Response công khai chỉ gồm: tên hiển thị, avatar, km, số ngày, đội.
- Trường bị ẩn phải **vắng mặt** trong JSON (không trả `null` rồi để UI ẩn).
- Bản đồ, nhịp tim, cadence, tên hoạt động, giờ chạy, mã lý do, cờ nghi vấn, điểm rủi ro: chỉ chủ + admin (điểm rủi ro chỉ admin).
- Admin xem dữ liệu owner-only → ghi `audit_logs(action='view_private_activity')`.
- Viết projection theo vai trò bằng hàm/zod schema riêng cho mỗi tier, và có test khẳng định trường nhạy cảm không xuất hiện.
