-- Seed dữ liệu phát triển cục bộ (CHỈ dùng cho D1 local, KHÔNG đưa vào thư mục migrations/).
-- Chạy bằng: pnpm db:seed:local

PRAGMA foreign_keys = ON;

-- 1. Admin giả lập cho môi trường dev
INSERT INTO users (
  strava_athlete_id,
  firstname,
  lastname,
  display_name,
  avatar_url,
  sex,
  role,
  status,
  consent_at,
  consent_version
) VALUES (
  900001,
  'Admin',
  'CLB',
  'Admin CLB (Dev)',
  NULL,
  'M',
  'admin',
  'active',
  unixepoch(),
  3
)
ON CONFLICT(strava_athlete_id) DO UPDATE SET
  display_name = excluded.display_name,
  role = 'admin',
  status = 'active',
  consent_at = COALESCE(users.consent_at, excluded.consent_at),
  consent_version = 3,
  updated_at = unixepoch();

-- 2. Sự kiện mẫu đang chạy (cấu hình luật chuẩn theo docs/06 §2)
INSERT INTO events (
  slug,
  name,
  description,
  category,
  timezone,
  registration_open_at,
  start_at,
  end_at,
  team_lock_at,
  grace_hours,
  has_teams,
  status,
  rules_json,
  published,
  featured
) VALUES (
  'clb-winter-challenge-2026',
  'Giải Chạy Mùa Đông CLB 2026 (Dev)',
  'Sự kiện mẫu phục vụ phát triển và kiểm thử cục bộ.',
  'challenge',
  'Asia/Ho_Chi_Minh',
  1795971600, -- 2026-11-30 00:00:00 ICT
  1796058000, -- 2026-12-01 00:00:00 ICT
  1798736399, -- 2026-12-31 23:59:59 ICT
  1796662800, -- 2026-12-08 00:00:00 ICT
  72,
  1,
  'running',
  '{"sports":{"run":{"sport_types":["Run","TrailRun"],"enabled":true,"pace_min_s":210,"pace_max_s":900,"min_distance_km":1},"walk":{"sport_types":["Walk","Hike"],"enabled":false,"pace_min_s":360,"pace_max_s":1200,"min_distance_km":1}},"pace_basis":"moving_time","reject_manual":true,"require_gps":true,"allow_trainer":false,"sync_deadline_hours":72,"dedupe":{"enabled":true,"overlap_ratio":0.5,"device_priority":["garmin","coros","suunto","polar","apple watch","amazfit","wahoo","huawei"]},"split_check":{"enabled":true,"fastest_split_pace_s":180,"max_speed_kmh":25,"min_split_distance_m":500},"review_counts":false,"multipliers":{"weekday":{"0":2},"dates":{}},"daily_cap_km":null,"finish":{"min_days":12,"min_km":{"M":60,"F":60,"default":60},"km_basis":"total_km"},"wearable_required_above_km":null,"count_before_join":true,"activity_log":{"visibility":"summary","map_hr_cadence":"owner_and_admin"}}',
  1,
  1
)
ON CONFLICT(slug) DO UPDATE SET
  name = excluded.name,
  status = excluded.status,
  rules_json = excluded.rules_json,
  published = excluded.published;
