-- Migration 0003_backfill_jobs — lưu tiến độ backfill hoạt động Strava khi chạm ngưỡng quota để cron chạy tiếp (T2.10, T2.12)
CREATE TABLE backfill_jobs (
  user_id                  INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  after_ts                 INTEGER,
  before_ts                INTEGER,
  next_page                INTEGER NOT NULL DEFAULT 1,
  pending_detail_ids_json  TEXT NOT NULL DEFAULT '[]',
  status                   TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','running','done','failed')),
  last_error               TEXT,
  updated_at               INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE INDEX idx_backfill_status ON backfill_jobs(status, updated_at);
