-- Migration 0001_init + các migration tiếp theo — D1 (SQLite)
-- Thời gian lưu dạng Unix epoch giây (UTC), trừ cột *_local / local_date.
-- `pnpm check:schema` đối chiếu cấu trúc SQLite của file này với kết quả sau khi áp toàn bộ `migrations/*.sql`.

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
  updated_at        INTEGER NOT NULL DEFAULT (unixepoch()),
  strava_athlete_hash TEXT,                -- HMAC athlete id, chỉ có khi đã revoke + ẩn danh (migration 0005)
  consent_version   INTEGER                -- phiên bản consent đã đồng ý (shared/me.ts CONSENT_VERSION)
);
CREATE UNIQUE INDEX idx_users_athlete_hash ON users(strava_athlete_hash) WHERE strava_athlete_hash IS NOT NULL;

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
  category              TEXT NOT NULL DEFAULT 'challenge'
                        CHECK (category IN ('challenge','team_battle','distance')),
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
  published             INTEGER NOT NULL DEFAULT 0,  -- 0 = ẩn, chỉ admin thấy; 1 = công khai (docs/12)
  featured              INTEGER NOT NULL DEFAULT 0,  -- hiện ở mục "Sự kiện nổi bật"
  blocked_at            INTEGER,            -- khác NULL = đang khoá (docs/12 §3)
  blocked_reason        TEXT,               -- bắt buộc khi khoá, tối thiểu 10 ký tự
  blocked_by            INTEGER REFERENCES users(id),
  ended_early_at        INTEGER,            -- kết thúc sớm (docs/12 §4); end_at đã đặt = thời điểm này
  finalized_at          INTEGER,
  created_at            INTEGER NOT NULL DEFAULT (unixepoch())
);

-- Bảng thi đấu của sự kiện (docs/16)
CREATE TABLE event_boards (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  event_id    INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  slug        TEXT NOT NULL,
  name        TEXT NOT NULL,
  format      TEXT NOT NULL CHECK (format IN ('individual','team','open')),
  sex_filter  TEXT NOT NULL DEFAULT 'all' CHECK (sex_filter IN ('all','M','F')),
  goal_km     REAL,              -- NULL = theo rules_json.finish.min_km
  goal_days   INTEGER,           -- NULL = theo rules_json.finish.min_days
  sort_order  INTEGER NOT NULL DEFAULT 0,
  UNIQUE (event_id, slug),
  UNIQUE (event_id, name)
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
  -- Trường chống gian lận (docs/09)
  gear_id            TEXT,                  -- 'g...' giày, 'b...' xe đạp
  external_id        TEXT,
  upload_id          INTEGER,
  flagged            INTEGER NOT NULL DEFAULT 0,   -- Strava tự gắn cờ
  elev_gain_m        REAL,
  elev_high_m        REAL,                  -- độ cao lớn nhất trong buổi (m, migration 0008)
  elev_low_m         REAL,                  -- độ cao thấp nhất trong buổi (m, migration 0008)
  avg_cadence        REAL,
  avg_watts          REAL,
  max_watts          REAL,                  -- công suất cực đại (W, migration 0008)
  weighted_avg_watts REAL,                  -- công suất chuẩn hoá Strava (W, migration 0008)
  device_watts       INTEGER,               -- 1 nếu công suất đo từ cảm biến
  kilojoules         REAL,                  -- công cơ học (kJ, migration 0008)
  calories           REAL,                  -- năng lượng tiêu hao (kcal, migration 0008)
  laps_json          TEXT,                  -- vòng bấm đồng hồ rút gọn từ laps[] (migration 0008)
  best_efforts_json  TEXT,                  -- thành tích tốt nhất 400m..Marathon từ best_efforts[] (migration 0008)
  has_heartrate      INTEGER NOT NULL DEFAULT 0,
  avg_hr             REAL,                  -- chỉ dùng nội bộ, không hiển thị cho người khác
  max_hr             REAL,
  hr_coverage        REAL,                  -- % thời lượng có HR (0..1)
  hr_speed_corr      REAL,
  hr_warmup_rise     REAL,
  hr_efficiency      REAL,                  -- HR / tốc độ, dùng làm baseline cá nhân
  utc_offset         INTEGER,
  start_lat          REAL,                  -- làm tròn ~1 km, không lưu tuyến đường
  start_lng          REAL,
  polyline_hash      TEXT,                  -- băm summary_polyline, KHÔNG lưu polyline
  stream_hash        TEXT,                  -- băm luồng latlng làm tròn ~10 m
  metrics_json       TEXT,                  -- chỉ số dẫn xuất từ streams (peak_speed_60s, cadence_zero_pct...)
  streams_checked_at INTEGER,
  first_seen_at      INTEGER NOT NULL,      -- min(webhook event_time, lần đầu thấy)
  fetched_at         INTEGER NOT NULL,
  deleted_at         INTEGER                -- xoá trên Strava / mất quyền
);
CREATE INDEX idx_activities_user_start ON activities(user_id, start_at);
CREATE INDEX idx_activities_stream_hash ON activities(stream_hash) WHERE stream_hash IS NOT NULL;
CREATE INDEX idx_activities_polyline_hash ON activities(polyline_hash) WHERE polyline_hash IS NOT NULL;
CREATE INDEX idx_activities_gps_pending ON activities(start_at)
  WHERE has_gps = 0 AND manual = 0 AND trainer = 0
    AND distance_m > 0 AND streams_checked_at IS NULL AND deleted_at IS NULL;

-- Lịch sử thay đổi quan trọng của hoạt động (phát hiện đổi môn Ride → Run...)
CREATE TABLE activity_changes (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  activity_id  INTEGER NOT NULL,
  field        TEXT NOT NULL,        -- sport_type, distance_m, private...
  old_value    TEXT,
  new_value    TEXT,
  changed_at   INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE INDEX idx_changes_activity ON activity_changes(activity_id);

-- ───────────── Kết quả chấm theo sự kiện ─────────────
CREATE TABLE activity_results (
  event_id         INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  activity_id      INTEGER NOT NULL REFERENCES activities(id) ON DELETE CASCADE,
  user_id          INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  auto_status      TEXT NOT NULL CHECK (auto_status IN ('valid','rejected','review','duplicate')),
  reasons_json     TEXT NOT NULL DEFAULT '[]',     -- ["PACE_TOO_SLOW", ...]
  risk_score       INTEGER NOT NULL DEFAULT 0,     -- điểm rủi ro chống gian lận (migration 0002, docs/09 §6)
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
CREATE INDEX idx_results_event_final ON activity_results(event_id, final_status);
CREATE INDEX idx_results_event_date ON activity_results(event_id, local_date, final_status);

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
  blocked           INTEGER NOT NULL DEFAULT 0, -- denormalize từ user_blocks (docs/10)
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
  locked_until  INTEGER,            -- lease xử lý (epoch giây); NULL = rảnh (migration 0004)
  UNIQUE (object_type, object_id, aspect_type, event_time)
);
CREATE INDEX idx_webhook_status ON webhook_events(status, received_at);

CREATE TABLE backfill_jobs (
  user_id                  INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  after_ts                 INTEGER,            -- mốc bắt đầu cửa sổ backfill đang chạy dở
  before_ts                INTEGER,            -- mốc kết thúc cửa sổ backfill đang chạy dở
  next_page                INTEGER NOT NULL DEFAULT 1, -- 0 = đã phân trang xong tóm tắt, chỉ còn lấy chi tiết
  pending_detail_ids_json  TEXT NOT NULL DEFAULT '[]', -- danh sách id hoạt động chờ getActivity chi tiết
  status                   TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','running','done','failed')),
  last_error               TEXT,
  updated_at               INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE INDEX idx_backfill_status ON backfill_jobs(status, updated_at);

CREATE TABLE rate_limits (
  user_id  INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  bucket   TEXT NOT NULL,
  count    INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, bucket)
);

CREATE TABLE app_state (
  key         TEXT PRIMARY KEY,
  value_json  TEXT NOT NULL,
  updated_at  INTEGER NOT NULL DEFAULT (unixepoch())
);

-- ───────────── Giám sát & chặn user (docs/10) ─────────────
CREATE TABLE user_suspicion (
  event_id        INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  user_id         INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  score           REAL NOT NULL DEFAULT 0,          -- 0..100
  level           TEXT NOT NULL DEFAULT 'ok' CHECK (level IN ('ok','watch','suspect')),
  reasons_json    TEXT NOT NULL DEFAULT '[]',       -- [{code, points, activity_id?}] CHỈ admin xem
  review_status   TEXT NOT NULL DEFAULT 'open' CHECK (review_status IN ('open','cleared','confirmed')),
  cleared_patterns_json TEXT NOT NULL DEFAULT '{}', -- {pattern: cleared_until_epoch}
  admin_note      TEXT,
  first_flagged_at INTEGER,
  last_level_change_at INTEGER,
  reviewed_by     INTEGER REFERENCES users(id),
  reviewed_at     INTEGER,
  updated_at      INTEGER NOT NULL,
  PRIMARY KEY (event_id, user_id)
);
CREATE INDEX idx_suspicion_rank ON user_suspicion(event_id, level, score DESC);

CREATE TABLE user_blocks (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id          INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  event_id         INTEGER REFERENCES events(id) ON DELETE CASCADE, -- NULL = chặn global
  status           TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','lifted','expired')),
  reason_code      TEXT NOT NULL CHECK (reason_code IN
                   ('FALSE_SPORT','COPIED_DATA','TAMPERED_DATA','SHARED_ACCOUNT','RULE_VIOLATION','OTHER')),
  reason_public    TEXT NOT NULL,                   -- hiển thị cho mọi người
  reason_internal  TEXT NOT NULL,                   -- chỉ admin
  blocked_by       INTEGER NOT NULL REFERENCES users(id),
  blocked_at       INTEGER NOT NULL DEFAULT (unixepoch()),
  expires_at       INTEGER,
  lifted_by        INTEGER REFERENCES users(id),
  lifted_at        INTEGER,
  lift_note        TEXT
);
CREATE INDEX idx_blocks_user ON user_blocks(user_id, status);
CREATE INDEX idx_blocks_event ON user_blocks(event_id, status);
CREATE INDEX idx_blocks_expiry ON user_blocks(status, expires_at);

CREATE TABLE block_appeals (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  block_id         INTEGER NOT NULL REFERENCES user_blocks(id) ON DELETE CASCADE,
  user_id          INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  message          TEXT NOT NULL,
  status           TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','accepted','rejected')),
  created_at       INTEGER NOT NULL DEFAULT (unixepoch()),
  resolved_by      INTEGER REFERENCES users(id),
  resolved_at      INTEGER,
  resolution_note  TEXT
);
-- Mỗi bản ghi chặn chỉ có tối đa 1 kháng nghị đang mở
CREATE UNIQUE INDEX uq_appeal_open ON block_appeals(block_id) WHERE status = 'open';

-- Ảnh bìa sự kiện (do admin tải lên, đã cắt 16:9 ở trình duyệt). Dữ liệu base64 chia mảnh ≤ 40.000 ký tự
-- để `d1 export` (bản backup) không sinh câu lệnh vượt giới hạn ~100 KB khi khôi phục.
CREATE TABLE event_covers (
  event_id     INTEGER PRIMARY KEY REFERENCES events(id),
  content_type TEXT NOT NULL CHECK (content_type IN ('image/jpeg','image/webp')),
  byte_size    INTEGER NOT NULL,
  version      INTEGER NOT NULL,   -- đổi mỗi lần tải ảnh mới, dùng phá cache
  updated_by   INTEGER REFERENCES users(id)
);

CREATE TABLE event_cover_chunks (
  event_id INTEGER NOT NULL REFERENCES events(id),
  seq      INTEGER NOT NULL,
  data     TEXT NOT NULL,
  PRIMARY KEY (event_id, seq)
);

CREATE TABLE audit_logs (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  event_id       INTEGER REFERENCES events(id),   -- sự kiện liên quan; NULL = toàn hệ thống (docs/15)
  actor_user_id  INTEGER REFERENCES users(id),
  actor_role     TEXT,              -- vai trò lúc thực hiện
  action         TEXT NOT NULL,     -- override_activity, clear_suspect, block_user, unblock_user, resolve_appeal,
                                    -- finalize_event, unfinalize_event, reevaluate_event, block_event, unblock_event,
                                    -- end_event_early, update_event, change_team...
  target_type    TEXT,              -- activity / user / appeal / event
  target_id      TEXT,
  reason         TEXT,              -- lý do admin nhập; NOT NULL bắt buộc ở tầng API với các hành động phê duyệt (docs/15)
  result         TEXT,              -- valid / rejected / accepted / cleared ...
  payload_json   TEXT,              -- trạng thái trước/sau, lý do công khai, mã lý do
  created_at     INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE INDEX idx_audit_event_created ON audit_logs(event_id, created_at DESC);
CREATE INDEX idx_audit_created ON audit_logs(created_at DESC);
CREATE INDEX idx_audit_target ON audit_logs(target_type, target_id);

-- audit_logs bất biến: chỉ INSERT, chặn UPDATE/DELETE ở tầng DB (rule 03, docs/15 §5)
CREATE TRIGGER trg_audit_logs_no_update
BEFORE UPDATE ON audit_logs
BEGIN
  SELECT RAISE(ABORT, 'audit_logs is append-only: UPDATE is prohibited');
END;

CREATE TRIGGER trg_audit_logs_no_delete
BEFORE DELETE ON audit_logs
BEGIN
  SELECT RAISE(ABORT, 'audit_logs is append-only: DELETE is prohibited');
END;
