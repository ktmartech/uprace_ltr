-- Migration 0007: Sprint 4 — Admin & vận hành (docs/20 T4.1, docs/04, docs/15)
-- Bảng trạng thái vận hành (rate limit Strava lần cuối + mốc chạy cron cho /api/admin/health)
-- và các chỉ mục cho nhật ký toàn hệ thống, dòng xử lý theo đối tượng, cron gỡ chặn hết hạn.

CREATE TABLE app_state (
  key         TEXT PRIMARY KEY,
  value_json  TEXT NOT NULL,
  updated_at  INTEGER NOT NULL DEFAULT (unixepoch())
);

CREATE INDEX idx_audit_created ON audit_logs(created_at DESC);
CREATE INDEX idx_audit_target ON audit_logs(target_type, target_id);
CREATE INDEX idx_blocks_expiry ON user_blocks(status, expires_at);
CREATE INDEX idx_results_event_final ON activity_results(event_id, final_status);
