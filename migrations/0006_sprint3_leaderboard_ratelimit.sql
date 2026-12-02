-- Migration 0006_sprint3_leaderboard_ratelimit — index BXH theo ngày (T3.5, docs/19 §8.5)
-- và bảng rate limit 60 req/phút/user theo cửa sổ cố định cho nhật ký hoạt động (T3.10, docs/19 §8.10).
CREATE INDEX idx_results_event_date ON activity_results(event_id, local_date, final_status);

CREATE TABLE rate_limits (
  user_id  INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  bucket   TEXT NOT NULL,
  count    INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, bucket)
);
