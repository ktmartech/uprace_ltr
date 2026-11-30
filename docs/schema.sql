-- Migration 0001_init — D1 (SQLite)
-- Thời gian lưu dạng Unix epoch giây (UTC), trừ cột *_local / local_date.
-- Copy file này vào migrations/0001_init.sql khi khởi tạo repo.

PRAGMA foreign_keys = ON;

-- ───────────── Người dùng & xác thực ─────────────
CREATE TABLE users (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  strava_athlete_id INTEGER NOT NULL UNIQUE,
  firstname         TEXT,
  lastname          TEXT,
  display_name      TEXT NOT NULL,
  avatar_url        TEXT,
  sex               TEXT CHECK (sex IN ('M','F') OR sex IS NULL),
  role              TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('member','admin')),
  status            TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','revoked','banned')),
  consent_at        INTEGER,               -- đồng ý chia sẻ số liệu tổng hợp trong CLB
  created_at        INTEGER NOT NULL DEFAULT (unixepoch()),
  updated_at        INTEGER NOT NULL DEFAULT (unixepoch())
);

CREATE TABLE strava_tokens (
  user_id           INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  access_token_enc  TEXT NOT NULL,         -- AES-GCM, base64(iv||ciphertext)
  refresh_token_enc TEXT NOT NULL,
  expires_at        INTEGER NOT NULL,
  scope             TEXT NOT NULL,         -- vd "read,activity:read_all"
  updated_at        INTEGER NOT NULL DEFAULT (unixepoch())
);

CREATE TABLE sessions (
  id          TEXT PRIMARY KEY,            -- 32 byte ngẫu nhiên, base64url
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at  INTEGER NOT NULL,
  created_at  INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE INDEX idx_sessions_user ON sessions(user_id);

-- ───────────── Sự kiện / đội ─────────────
CREATE TABLE events (
  id                    INTEGER PRIMARY KEY AUTOINCREMENT,
  slug                  TEXT NOT NULL UNIQUE,
  name                  TEXT NOT NULL,
  description           TEXT,
  timezone              TEXT NOT NULL DEFAULT 'Asia/Ho_Chi_Minh',
  registration_open_at  INTEGER NOT NULL,
  start_at              INTEGER NOT NULL,   -- 00:00 ngày đầu theo TZ sự kiện, quy về UTC
  end_at                INTEGER NOT NULL,   -- 23:59:59 ngày cuối
  team_lock_at          INTEGER,            -- sau thời điểm này không tự đổi đội
  grace_hours           INTEGER NOT NULL DEFAULT 72,
  has_teams             INTEGER NOT NULL DEFAULT 1,
  status                TEXT NOT NULL DEFAULT 'draft'
                        CHECK (status IN ('draft','upcoming','running','grace','awaiting_finalize','finalized')),
  rules_json            TEXT NOT NULL,      -- xem docs/06-rule-engine.md
  finalized_at          INTEGER,
  created_at            INTEGER NOT NULL DEFAULT (unixepoch())
);

CREATE TABLE teams (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  event_id         INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  name             TEXT NOT NULL,
  captain_user_id  INTEGER REFERENCES users(id),
  created_at       INTEGER NOT NULL DEFAULT (unixepoch()),
  UNIQUE (event_id, name)
);

CREATE TABLE event_participants (
  event_id   INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  team_id    INTEGER REFERENCES teams(id) ON DELETE SET NULL,
  joined_at  INTEGER NOT NULL DEFAULT (unixepoch()),
  PRIMARY KEY (event_id, user_id)
);
CREATE INDEX idx_participants_team ON event_participants(event_id, team_id);

-- ───────────── Hoạt động (dữ liệu gốc từ Strava) ─────────────
CREATE TABLE activities (
  id                 INTEGER PRIMARY KEY,   -- Strava activity id
  user_id            INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  sport_type         TEXT NOT NULL,         -- Run, TrailRun, Walk, VirtualRun...
  name               TEXT,                  -- KHÔNG hiển thị cho người khác
  distance_m         REAL NOT NULL,
  moving_time_s      INTEGER NOT NULL,
  elapsed_time_s     INTEGER NOT NULL,
  start_at           INTEGER NOT NULL,      -- UTC
  start_date_local   TEXT,                  -- chuỗi Strava trả về, để tham khảo
  manual             INTEGER NOT NULL DEFAULT 0,
  trainer            INTEGER NOT NULL DEFAULT 0,
  has_gps            INTEGER NOT NULL DEFAULT 0,
  device_name        TEXT,
  average_speed      REAL,                  -- m/s
  max_speed          REAL,                  -- m/s
  splits_json        TEXT,                  -- [{d:m, t:s}] rút gọn từ splits_metric
  visibility         TEXT,                  -- everyone / followers_only / only_me
  first_seen_at      INTEGER NOT NULL,      -- min(webhook event_time, lần đầu thấy)
  fetched_at         INTEGER NOT NULL,
  deleted_at         INTEGER                -- xoá trên Strava / mất quyền
);
CREATE INDEX idx_activities_user_start ON activities(user_id, start_at);

-- ───────────── Kết quả chấm theo sự kiện ─────────────
CREATE TABLE activity_results (
  event_id         INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  activity_id      INTEGER NOT NULL REFERENCES activities(id) ON DELETE CASCADE,
  user_id          INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  auto_status      TEXT NOT NULL CHECK (auto_status IN ('valid','rejected','review','duplicate')),
  reasons_json     TEXT NOT NULL DEFAULT '[]',     -- ["PACE_TOO_SLOW", ...]
  override_status  TEXT CHECK (override_status IN ('valid','rejected') OR override_status IS NULL),
  override_reason  TEXT,
  override_by      INTEGER REFERENCES users(id),
  override_at      INTEGER,
  final_status     TEXT NOT NULL,                  -- override_status ?? (auto_status, review tính như rejected đến khi duyệt — cấu hình)
  local_date       TEXT NOT NULL,                  -- YYYY-MM-DD theo TZ sự kiện
  distance_km      REAL NOT NULL,                  -- km thực
  counted_km       REAL NOT NULL DEFAULT 0,        -- sau daily cap
  multiplier       REAL NOT NULL DEFAULT 1,
  points_km        REAL NOT NULL DEFAULT 0,        -- counted_km * multiplier
  evaluated_at     INTEGER NOT NULL,
  PRIMARY KEY (event_id, activity_id)
);
CREATE INDEX idx_results_event_user ON activity_results(event_id, user_id);
CREATE INDEX idx_results_event_status ON activity_results(event_id, auto_status);

-- Bảng tổng hợp (materialized) — cập nhật mỗi lần evaluateUser
CREATE TABLE user_event_stats (
  event_id          INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  user_id           INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  team_id           INTEGER,
  total_km          REAL NOT NULL DEFAULT 0,   -- km thực hợp lệ
  points_km         REAL NOT NULL DEFAULT 0,   -- km tính điểm (đã nhân hệ số)
  valid_days        INTEGER NOT NULL DEFAULT 0,
  valid_activities  INTEGER NOT NULL DEFAULT 0,
  finished          INTEGER NOT NULL DEFAULT 0,
  reached_at        INTEGER,                   -- thời điểm bắt đầu hoạt động hợp lệ cuối cùng (tie-break)
  updated_at        INTEGER NOT NULL,
  PRIMARY KEY (event_id, user_id)
);
CREATE INDEX idx_stats_rank ON user_event_stats(event_id, points_km DESC, valid_days DESC, reached_at ASC);

-- ───────────── Hạ tầng ─────────────
CREATE TABLE webhook_events (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  object_type   TEXT NOT NULL,      -- activity | athlete
  object_id     INTEGER NOT NULL,
  aspect_type   TEXT NOT NULL,      -- create | update | delete
  owner_id      INTEGER NOT NULL,   -- strava athlete id
  event_time    INTEGER NOT NULL,
  updates_json  TEXT,
  status        TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','done','failed','ignored')),
  attempts      INTEGER NOT NULL DEFAULT 0,
  last_error    TEXT,
  received_at   INTEGER NOT NULL DEFAULT (unixepoch()),
  UNIQUE (object_type, object_id, aspect_type, event_time)
);
CREATE INDEX idx_webhook_status ON webhook_events(status, received_at);

CREATE TABLE audit_logs (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  actor_user_id  INTEGER REFERENCES users(id),
  action         TEXT NOT NULL,     -- override_activity, change_team, finalize_event, update_rules...
  target_type    TEXT,
  target_id      TEXT,
  payload_json   TEXT,
  created_at     INTEGER NOT NULL DEFAULT (unixepoch())
);
