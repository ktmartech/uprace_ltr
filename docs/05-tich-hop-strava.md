# 05 — Tích hợp Strava

## 1. Đăng ký app

1. https://www.strava.com/settings/api → tạo app. `Authorization Callback Domain` = domain Worker (vd `race.tenclb.vn`; dev: `localhost`).
2. App mới ở **Single Player Mode**; nâng cấp trong dashboard được **athlete capacity = 10**, rate limit 200 req/15 phút, 2.000 req/ngày.
3. **Đủ 10 người → nộp app review** để mở rộng lên ~100. Chuẩn bị: mô tả use case, ảnh chụp màn hình, trang Privacy Policy, chứng minh tuân thủ Brand Guidelines (nút "Connect with Strava", logo "Powered by Strava").
4. Tạo **2 app**: `clb-race-dev` và `clb-race-prod` (mỗi app chỉ có 1 webhook subscription).

## 2. OAuth 2.0

**Authorize:**

```
GET https://www.strava.com/oauth/authorize
  ?client_id={ID}
  &redirect_uri=https://race.tenclb.vn/auth/strava/callback
  &response_type=code
  &approval_prompt=auto
  &scope=read,activity:read_all
  &state={random}
```

- `activity:read_all` để thấy cả hoạt động "Only me" (tránh mất km). Nếu muốn tối giản quyền thì dùng `activity:read` và ghi rõ trong thể lệ "hoạt động riêng tư không được tính".
- Callback nhận `code`, `scope` (người dùng có thể bỏ tick một số quyền → phải kiểm tra).
- Cài đặt (T1.8, `src/auth/oauth.ts`):
  - `state` 32 byte lưu cookie `oauth_state` (`HttpOnly`, `SameSite=Lax`, `Path=/auth`, 10 phút, dùng một lần); sai/thiếu → 400 `OAUTH_STATE_INVALID`.
  - `error=access_denied` → `/?auth_error=access_denied`; `scope` thiếu `activity:read`/`activity:read_all` → `/?auth_error=scope_missing`. Cả hai **không** đổi code, không tạo user/session.
  - Upsert `users` theo `strava_athlete_id`: cập nhật tên/ảnh/`sex` từ Strava, giữ `display_name` người dùng tự đặt; `revoked` → `active`, `banned` giữ nguyên. Không thấy athlete id → tìm tài khoản đã ẩn danh qua `strava_athlete_hash` (HMAC) và nối lại đúng `users.id` cũ (trả athlete id + tên, xoá hash) trong cùng batch đăng nhập. Avatar mặc định dạng đường dẫn tương đối của Strava bị bỏ (`avatar_url = NULL`).
  - `ADMIN_ATHLETE_IDS` (vd `"123,456"`): athlete có trong danh sách được `role='admin'` mỗi lần đăng nhập; không hạ quyền người ngoài danh sách.
  - Tạo session mới và huỷ phiên cũ trong cookie (chống session fixation).

**Đổi token:**

```
POST https://www.strava.com/oauth/token
  client_id, client_secret, code, grant_type=authorization_code
→ { token_type, expires_at, expires_in, refresh_token, access_token, athlete:{id, firstname, lastname, profile, sex, ...} }
```

**Refresh** (access token sống 6 giờ):

```
POST https://www.strava.com/oauth/token
  client_id, client_secret, grant_type=refresh_token, refresh_token
```

- Refresh khi `expires_at < now + 300`.
- **Luôn lưu refresh_token mới** trả về (có thể đổi).
- Tránh 2 tiến trình refresh cùng lúc: dùng DO `StravaGate` hoặc "compare-and-swap" trên `strava_tokens.updated_at`.
- 401 khi gọi API → thử refresh 1 lần; vẫn lỗi → đánh dấu user cần kết nối lại.

## 3. Webhook

**Đăng ký (1 lần qua CLI `pnpm strava:webhook`, đọc secret từ biến môi trường người chạy — không ghi secret ra file):**

```bash
# 1) Đặt Worker secret STRAVA_WEBHOOK_PATH_SECRET (24–128 ký tự [A-Za-z0-9_-]) và deploy TRƯỚC,
#    vì Strava gọi GET xác thực ngay vào /webhooks/strava/<secret>.
# 2) Nạp biến môi trường ẩn (không gõ trực tiếp giá trị secret lên dòng lệnh có lưu lịch sử) rồi đăng ký:
read -rs STRAVA_CLIENT_SECRET && export STRAVA_CLIENT_SECRET
read -rs STRAVA_VERIFY_TOKEN && export STRAVA_VERIFY_TOKEN
read -rs STRAVA_WEBHOOK_PATH_SECRET && export STRAVA_WEBHOOK_PATH_SECRET
STRAVA_CLIENT_ID=302438 pnpm strava:webhook -- create
# Liệt kê / xoá khi cần:
STRAVA_CLIENT_ID=302438 pnpm strava:webhook -- list
STRAVA_CLIENT_ID=302438 pnpm strava:webhook -- delete --id <id>
```

**Xác thực callback** — Strava gửi:

```
GET /webhooks/strava/<secret>?hub.mode=subscribe&hub.challenge=XYZ&hub.verify_token=...
→ phải trả 200 JSON {"hub.challenge":"XYZ"} trong 2 giây, sau khi kiểm tra verify_token.
```

**Sự kiện:**

```json
{
  "object_type": "activity",
  "object_id": 1360128428,
  "aspect_type": "update",
  "updates": { "title": "Chạy sáng", "type": "Run", "private": "true" },
  "owner_id": 134815,
  "subscription_id": 120475,
  "event_time": 1516126040
}
```

| object_type / aspect | Xử lý |
|---------------------|-------|
| activity/create | Fetch chi tiết → upsert → chấm lại user |
| activity/update | Fetch lại (đổi môn/riêng tư/tiêu đề). 404/403 → coi như không còn truy cập → `deleted_at` |
| activity/delete | `deleted_at = now` → chấm lại |
| athlete/update với `updates.authorized = "false"` | Huỷ kết nối (một `db.batch`): xoá token, backfill, lịch sử thay đổi, hoạt động (kéo theo kết quả từng hoạt động), phiên; ẩn danh `users` (giữ `banned`, còn lại `revoked`); rồi chấm lại các sự kiện chưa chốt. Kết quả giải đã chốt giữ ở dạng ẩn danh. |

- Trả 200 ngay; Strava retry tối đa 3 lần nếu không nhận 200 trong 2 giây.
- Strava **không ký** payload nên có hai lớp chặn: (1) secret trong path callback (`STRAVA_WEBHOOK_PATH_SECRET`, sai → `404`); (2) `subscription_id` phải khớp `STRAVA_SUBSCRIPTION_ID`, khác/thiếu → `ignored` (vẫn 200) và **không ghi D1**. Nên thêm Cloudflare rate limiting rule cho `/webhooks/*` (ví dụ 60 req/phút/IP) làm lớp thứ ba.
- `updates.type` trong payload là môn **mới**, không dùng để suy ra môn cũ; `RETYPED` chỉ sinh từ so sánh với bản đã lưu (`diffActivity`).
- Mỗi bản ghi được "nhận việc" nguyên tử bằng lease `webhook_events.locked_until` (120 s): `waitUntil` và cron không xử lý trùng; isolate chết giữa chừng thì lease tự hết hạn.
- Hàng đợi được cron đêm dọn: bản `done`/`ignored`/`failed` hết lượt thử cũ hơn 30 ngày. Hoạt động ngoài cửa sổ mọi sự kiện user tham gia → `ignored` (không lưu).
- Huỷ kết nối (`authorized=false`) xử lý ngay từ Sprint 2 (không chờ Sprint 4) vì từ Sprint 2 hệ thống bắt đầu lưu hoạt động — [18 §8](18-roadmap-buoc-2-du-lieu-va-luat.md).
- Webhook **không chứa dữ liệu hoạt động**, chỉ id → luôn gọi API.
- Lưu ý: chỉnh sửa trên Strava như đổi khoảng cách thủ công/crop sẽ phát `update`.

## 4. API dùng

| Endpoint | Dùng cho | Ghi chú |
|----------|---------|---------|
| `GET /api/v3/activities/{id}` | Chi tiết 1 hoạt động | Có `splits_metric`, `device_name`, `manual`, `trainer`, `map.summary_polyline`, `sport_type`, `start_date`, `timezone`, `private`/`visibility`. |
| `GET /api/v3/athlete/activities?after=&before=&page=&per_page=` | Backfill & đối soát | Bản tóm tắt (không có splits). Tóm tắt thiếu `splits_metric` → chỉ fetch chi tiết khi hoạt động mới/đổi. |
| `GET /api/v3/athlete` | Cập nhật tên/avatar/giới tính | Khi login. |

Mapping sang bảng `activities`:

| Strava | Cột | Ghi chú |
|--------|-----|--------|
| `id` | `id` | |
| `sport_type` (fallback `type`) | `sport_type` | Dùng `sport_type` — chi tiết hơn (TrailRun, VirtualRun). |
| `distance` (m) | `distance_m` | |
| `moving_time`, `elapsed_time` | `moving_time_s`, `elapsed_time_s` | Pace UpRace-style dựa trên **moving_time** (cấu hình được dùng elapsed). |
| `start_date` (ISO UTC) | `start_at` | |
| `manual`, `trainer` | `manual`, `trainer` | |
| `map.summary_polyline` hoặc `map.polyline` khác rỗng, hoặc có `start_latlng` | `has_gps` | Không lưu polyline. Cả ba đều trống mà bị `NO_GPS` → xác minh qua streams ([09 §4](09-chong-gian-lan-va-truong-du-lieu.md)). |
| `device_name` | `device_name` | "Garmin Forerunner 255", "Strava App"… dùng ưu tiên dedupe. |
| `splits_metric[]` | `splits_json` | Rút gọn `[{d, t, et?, elev?, hr?, gap_s_per_km?, zone?}]` (member `visibility='full'` chỉ chiếu `{d, t}`). |
| `laps[]` | `laps_json` | Vòng bấm đồng hồ rút gọn (chỉ `owner` & `admin`). |
| `best_efforts[]` | `best_efforts_json` | Thành tích nhanh nhất 400m..Marathon kèm `pr_rank` (chỉ `owner` & `admin`). |
| `elev_high`, `elev_low` | `elev_high_m`, `elev_low_m` | Đỉnh/đáy độ cao trong buổi (m). |
| `average_watts`, `max_watts`, `weighted_average_watts`, `device_watts`, `kilojoules`, `calories` | `avg_watts`, `max_watts`, `weighted_avg_watts`, `device_watts`, `kilojoules`, `calories` | Công suất (cảm biến vs ước tính) & năng lượng tiêu hao. |
| `max_speed`, `average_speed` | như tên | m/s |
| `visibility` / `private` | `visibility` | |

## 5. Rate limit

- Mặc định: **200 req/15 phút, 2.000 req/ngày** (cửa sổ 15 phút reset ở phút 0/15/30/45; ngày reset 00:00 UTC).
- Đọc header mỗi response: `X-RateLimit-Limit`, `X-RateLimit-Usage` (và `X-ReadRateLimit-*`). Lưu vào DO/KV; khi usage > 80% → hoãn đối soát, chỉ xử lý webhook.
- 429 → dừng, đánh dấu `webhook_events` pending, cron xử lý sau.
- Ngân sách chi tiết: [03 §5](03-kien-truc-ky-thuat.md#5-ngân-sách-quota).

## 6. Backfill khi user mới kết nối / tham gia sự kiện

Việc lỗi (`backfill_jobs.status = 'failed'`) được cron 5 phút thử lại sau 3 giờ, trừ khi VĐV phải kết nối lại Strava. Khi còn `pending`/`running`, trang tiến độ tự hỏi lại mỗi 5 giây (sau 2 phút giãn còn 30 giây) và làm mới số liệu khi xong.

```
for page in 1..:
  GET /athlete/activities?after={event.start_at}&before={min(now, event.end_at)}&per_page=100&page={page}
  upsert tóm tắt; với hoạt động có môn hợp lệ → GET chi tiết (lấy splits)
```

`first_seen_at` của hoạt động tìm thấy bằng backfill = `start_at + elapsed_time_s` để không bị `LATE_SYNC` (chốt 2026-12-01). Chỉ lưu hoạt động trong cửa sổ sự kiện user tham gia.

100 người × ~30 hoạt động = 3.000 call chi tiết → **vượt 2.000/ngày** nếu tất cả cùng tham gia giữa giải. Giải pháp: chỉ fetch chi tiết khi luật cần splits (`split_check.enabled`), hoặc rải backfill qua nhiều chu kỳ cron; khuyến khích mọi người kết nối **trước** ngày khai mạc. **Go-live (chốt [21 §8 ý 11](21-roadmap-buoc-5-pilot-va-go-live.md)):** mở kết nối theo đợt ~25 VĐV/ngày, bắt đầu ≥ 7 ngày trước khai mạc.

## 7. Tuân thủ điều khoản Strava — QUAN TRỌNG

Trích Strava API Agreement/API Policy hiện hành (bản hiệu lực 01/06/2026):

> "You may not display or disclose Strava Data related to other users, even if such data is publicly viewable on the Strava Platform."

Và bài hỗ trợ của Strava (11/2024): app bên thứ ba **chỉ được hiển thị dữ liệu hoạt động của bạn cho chính bạn**.

**Hệ quả:** BXH hiển thị km của VĐV A cho VĐV B về nguyên văn là dữ liệu Strava liên quan đến user khác. Chưa có tiền lệ chính thức rằng "giải đấu riêng tư có đồng ý" được miễn trừ (câu hỏi này vẫn đang mở trên Strava Community Hub).

**Hành động bắt buộc trước khi code nhiều:**
1. Nộp app review **ngay tuần 1**, mô tả trung thực: CLB ~100 người, đăng nhập bắt buộc, mỗi người đồng ý tham gia BXH, chỉ hiển thị tổng km/số ngày, không bản đồ/tên hoạt động/ảnh, không công khai ra internet. Hỏi rõ use case này có được chấp thuận.
2. Thiết kế giảm thiểu dù được duyệt: BXH sau đăng nhập; chỉ số tổng hợp; consent checkbox; xoá dữ liệu khi revoke; không dùng dữ liệu cho mục đích khác (kể cả huấn luyện AI — điều khoản cấm). Cấu hình sự kiện có cờ `rules_json.leaderboard.visibility = "members" | "self_only"` (mặc định `"members"`, chốt 2026-12-02 ở [19 §8 ý 1](19-roadmap-buoc-3-bxh-va-real-time.md)): ở mức `"self_only"`, thành viên chỉ thấy hạng + số liệu của chính mình và tổng km toàn giải (admin vẫn thấy đủ), cho phép chuyển chế độ ngay trên prod mà không sửa API nếu Strava yêu cầu hạn chế hiển thị chéo.
3. Phương án B nếu bị từ chối: interface `ActivitySource` cho phép thêm nguồn khác (Garmin Connect Developer Program, upload file GPX/FIT, hoặc chuyển sang công cụ sự kiện UpRace). Quyết định mở cho toàn CLB theo **ma trận go/no-go** [21 §8 ý 10](21-roadmap-buoc-5-pilot-va-go-live.md): đồng ý → `members`; đồng ý có điều kiện → `self_only`; từ chối hoặc không nâng capacity → no-go với Strava (không lách bằng nhiều app); chưa trả lời sau 21 ngày → gửi nhắc, giữ prod cho nhóm ≤ capacity ở `self_only`, không mở 100 người.
4. **Nhật ký hoạt động công khai trong CLB** ([13](13-chi-tiet-hoat-dong-va-nhat-ky.md)) nhạy cảm hơn BXH: hỏi riêng trong hồ sơ app review; mặc định trong code `activity_log.visibility = summary`, nhưng sự kiện pilot/prod đặt `off` cho tới khi Strava trả lời bằng văn bản; tắt hẳn (`off`) nếu Strava từ chối (đã chốt [20 §8 ý 2](20-roadmap-buoc-4-admin-va-van-hanh.md)). Dashboard tổng quan cũng chỉ cho người đã đăng nhập + consent ([20 §8 ý 4](20-roadmap-buoc-4-admin-va-van-hanh.md)).
5. Kiểm tra lại toàn văn https://www.strava.com/legal/api_policy và https://www.strava.com/api-agreement về: thời hạn xoá dữ liệu sau khi revoke, giới hạn lưu đệm (cache) dữ liệu, yêu cầu hiển thị "Powered by Strava" và link "View on Strava".

### 7.1 Email gửi Strava (T3.0 / T5.0) — bản hoàn chỉnh sẵn sàng gửi

**Gửi tới:** developers@strava.com · **Tiêu đề:** API question: private club leaderboard & summary views (~100 members, consent-based) — Agreement §2.3 / Policy §6.1

> Hello Strava Developer Team,
>
> We run a closed running club of about 100 members and have built a small non-commercial web app (Strava App ID 302438) for internal club challenges. Before wider rollout, we would like to confirm our use case is compliant and request an athlete capacity increase.
>
> - **Access & consent:** Members must sign in with Strava OAuth and grant explicit, versioned in-app consent before participating or viewing club standings. The consent screen clearly states what other members can see and what happens on disconnect. The app is private to our club, requires authentication, and is not indexed.
> - **Club leaderboard (`members` vs `self_only` fallback):** Other consenting members see aggregate competition totals only (total valid km, number of active days, rank, team totals). Maps, route polylines, activity names, photos, heart rate, cadence, start times, and start locations are never disclosed to other members; role-based projection is enforced server-side. We also built a `self_only` configuration switch where each member sees only their own rank and totals alongside the overall club total if required.
> - **Optional club activity feed (`summary` level — currently `off`):** We have an optional member-only feed restricted to `summary` fields (local date, distance, average pace, points km, validity status — zero maps, names, photos, heart rate, cadence, start times, or locations). Activities marked `"Only me"` on Strava still count for fair play, but appear to other members strictly as `"Private activity"` with all metrics hidden. We keep this feed turned `off` on production until we receive your written confirmation.
> - **Club overview dashboard:** Logged-in consenting members can view a high-level club overview card showing strictly club-wide and event-wide aggregates (total club km, active runners/participations count, active events count, 14-day club km) with zero individual athlete data.
> - **Own data & data lifecycle:** Each member sees their own activities in full; designated club admins review flagged activities for fair play (with immutable audit logging). On Strava revoke or admin-processed deletion request, we immediately delete tokens, activities, and per-activity results and anonymise the user record (encrypted D1 backups auto-expire within 14 days, well within the 30-day limit under API Policy §7.4). We display official "Connect with Strava", "Powered by Strava", and "View on Strava" branding, and never use Strava data for AI/ML training, analytics resale, or any purpose outside this club challenge.
>
> **Questions:**
> 1. **Aggregate club leaderboard:** Is displaying aggregate competition figures (total km, active days, rank, team totals) to other logged-in, consenting members of our private club permitted under API Agreement §2.3 and API Policy §6.1, or do you require us to switch to our `self_only` mode (showing each member only their own rank/totals plus overall club totals)?
> 2. **Club activity feed (`summary` level):** Is an authenticated, consenting-member club activity feed limited strictly to `summary` fields (date, distance, average pace, validity status — no maps, activity names, photos, heart rate, cadence, start time, or location, and `"Only me"` activities masked as `"Private activity"`) permitted, or should we keep this feature permanently `off`?
> 3. **Aggregate club overview dashboard:** Is displaying strictly club-wide aggregate statistics (total club km, active runners count, event totals — zero individual athlete data) to logged-in, consenting members compliant?
> 4. **Athlete capacity:** Could you raise Strava App ID `302438` athlete capacity to **10** immediately for our closed 7-day pilot, and to **~100** athletes for our full club go-live?
>
> Thank you for your time and guidance,
> [Club Organizer Name], [Running Club Name]

**Trạng thái:** Bản hoàn chỉnh theo `T5.0` ([21 §5](21-roadmap-buoc-5-pilot-va-go-live.md)), đã tích hợp đủ 4 câu hỏi (BXH tổng hợp `members` vs `self_only`, nhật ký hoạt động mức `summary`, dashboard tổng hợp toàn CLB, và nâng capacity lên `10` ngay cho pilot 7 ngày rồi `~100` cho go-live) — gửi ngay ngày 1 của Sprint 5 và ghi nhận vào [nhật ký pilot](pilot/2026-12-pilot-log.md). Trong pilot (≤ 10 người thử nghiệm đã đồng ý) dùng `leaderboard.visibility = "members"`, `activity_log.visibility = "off"`; nếu Strava trả lời "không" giữa pilot → đổi `self_only` ngay ([21 §8 ý 2](21-roadmap-buoc-5-pilot-va-go-live.md)).

**Ngày gửi:** _(điền)_

**Phản hồi từ Strava:** _(dán ngày + nội dung khi nhận được)_

## Nguồn

- https://developers.strava.com/docs/rate-limits/
- https://developers.strava.com/docs/getting-started/
- https://developers.strava.com/docs/webhooks/
- https://www.strava.com/legal/api_policy
- https://www.strava.com/api-agreement
- https://support.strava.com/hc/en-us/articles/31798729397773-API-Agreement-Update-How-Data-Appears-on-3rd-Party-Apps
- https://communityhub.strava.com/developers-api-7/are-private-competitions-using-strava-api-legal-14067
- https://dcrainmaker.com/2024/11/stravas-changes-to-kill-off-apps.html
