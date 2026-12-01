-- Migration 0004_webhook_lease — khoá thuê (lease) cho hàng đợi webhook_events (docs/18 §10 review B1):
-- waitUntil và cron */5 cùng "nhận việc" bằng một UPDATE có điều kiện, tránh xử lý trùng một sự kiện
-- (gọi Strava 2 lần, ghi trùng activity_changes). Lease hết hạn tự nhả nếu isolate chết giữa chừng.
ALTER TABLE webhook_events ADD COLUMN locked_until INTEGER;
