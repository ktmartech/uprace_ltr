-- Migration 0009: chỉ mục cho hàng đợi xác minh GPS qua streams (cron 5 phút, BR-06).
-- Chỉ chứa hoạt động chưa có GPS và chưa gọi streams, nên cron không quét toàn bảng.

CREATE INDEX idx_activities_gps_pending ON activities(start_at)
  WHERE has_gps = 0 AND manual = 0 AND trainer = 0
    AND distance_m > 0 AND streams_checked_at IS NULL AND deleted_at IS NULL;
