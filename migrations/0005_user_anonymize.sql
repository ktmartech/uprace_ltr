-- Migration 0005_user_anonymize — ẩn danh VĐV khi huỷ kết nối Strava (docs/18 §8 ý 14, Strava API Policy §7.4):
-- - strava_athlete_hash: HMAC(ATHLETE_HASH_KEY, athlete id), chỉ đặt khi revoke (athlete id gốc bị thay bằng -id),
--   để VĐV quay lại được nối đúng users.id cũ (giữ lệnh chặn, lịch sử giải đã chốt).
-- - consent_version: phiên bản nội dung consent đã đồng ý (bằng chứng thoả thuận lưu kết quả ẩn danh).
ALTER TABLE users ADD COLUMN strava_athlete_hash TEXT;
ALTER TABLE users ADD COLUMN consent_version INTEGER;
CREATE UNIQUE INDEX idx_users_athlete_hash ON users(strava_athlete_hash) WHERE strava_athlete_hash IS NOT NULL;
-- Ai đã đồng ý trước migration này là đồng ý bản 1 (chưa có điều khoản lưu kết quả ẩn danh) → sẽ được hỏi lại bản 2.
UPDATE users SET consent_version = 1 WHERE consent_at IS NOT NULL;
