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
# 2) Đăng ký với cùng giá trị; CLI từ chối callback prod không có secret và luôn che secret khi in ra console.
STRAVA_CLIENT_ID=302438 STRAVA_CLIENT_SECRET=$SECRET STRAVA_VERIFY_TOKEN=$VERIFY_TOKEN \
  STRAVA_WEBHOOK_PATH_SECRET=$PATH_SECRET pnpm strava:webhook -- create
# Liệt kê / xoá khi cần:
STRAVA_CLIENT_ID=302438 STRAVA_CLIENT_SECRET=$SECRET pnpm strava:webhook -- list
STRAVA_CLIENT_ID=302438 STRAVA_CLIENT_SECRET=$SECRET pnpm strava:webhook -- delete --id <id>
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
| `map.summary_polyline` khác rỗng | `has_gps` | Không lưu polyline. |
| `device_name` | `device_name` | "Garmin Forerunner 255", "Strava App"… dùng ưu tiên dedupe. |
| `splits_metric[]` | `splits_json` | Rút gọn `[{d: distance, t: moving_time}]`. |
| `max_speed`, `average_speed` | như tên | m/s |
| `visibility` / `private` | `visibility` | |

## 5. Rate limit

- Mặc định: **200 req/15 phút, 2.000 req/ngày** (cửa sổ 15 phút reset ở phút 0/15/30/45; ngày reset 00:00 UTC).
- Đọc header mỗi response: `X-RateLimit-Limit`, `X-RateLimit-Usage` (và `X-ReadRateLimit-*`). Lưu vào DO/KV; khi usage > 80% → hoãn đối soát, chỉ xử lý webhook.
- 429 → dừng, đánh dấu `webhook_events` pending, cron xử lý sau.
- Ngân sách chi tiết: [03 §5](03-kien-truc-ky-thuat.md#5-ngân-sách-quota).

## 6. Backfill khi user mới kết nối / tham gia sự kiện

```
for page in 1..:
  GET /athlete/activities?after={event.start_at}&before={min(now, event.end_at)}&per_page=100&page={page}
  upsert tóm tắt; với hoạt động có môn hợp lệ → GET chi tiết (lấy splits)
```

`first_seen_at` của hoạt động tìm thấy bằng backfill = `start_at + elapsed_time_s` để không bị `LATE_SYNC` (chốt 2026-12-01). Chỉ lưu hoạt động trong cửa sổ sự kiện user tham gia.

100 người × ~30 hoạt động = 3.000 call chi tiết → **vượt 2.000/ngày** nếu tất cả cùng tham gia giữa giải. Giải pháp: chỉ fetch chi tiết khi luật cần splits (`split_check.enabled`), hoặc rải backfill qua nhiều chu kỳ cron; khuyến khích mọi người kết nối **trước** ngày khai mạc.

## 7. Tuân thủ điều khoản Strava — QUAN TRỌNG

Trích Strava API Agreement/API Policy hiện hành (bản hiệu lực 01/06/2026):

> "You may not display or disclose Strava Data related to other users, even if such data is publicly viewable on the Strava Platform."

Và bài hỗ trợ của Strava (11/2024): app bên thứ ba **chỉ được hiển thị dữ liệu hoạt động của bạn cho chính bạn**.

**Hệ quả:** BXH hiển thị km của VĐV A cho VĐV B về nguyên văn là dữ liệu Strava liên quan đến user khác. Chưa có tiền lệ chính thức rằng "giải đấu riêng tư có đồng ý" được miễn trừ (câu hỏi này vẫn đang mở trên Strava Community Hub).

**Hành động bắt buộc trước khi code nhiều:**
1. Nộp app review **ngay tuần 1**, mô tả trung thực: CLB ~100 người, đăng nhập bắt buộc, mỗi người đồng ý tham gia BXH, chỉ hiển thị tổng km/số ngày, không bản đồ/tên hoạt động/ảnh, không công khai ra internet. Hỏi rõ use case này có được chấp thuận.
2. Thiết kế giảm thiểu dù được duyệt: BXH sau đăng nhập; chỉ số tổng hợp; consent checkbox; xoá dữ liệu khi revoke; không dùng dữ liệu cho mục đích khác (kể cả huấn luyện AI — điều khoản cấm). Cấu hình sự kiện có cờ `rules_json.leaderboard.visibility = "members" | "self_only"` (mặc định `"members"`, chốt 2026-12-02 ở [19 §8 ý 1](19-roadmap-buoc-3-bxh-va-real-time.md)): ở mức `"self_only"`, thành viên chỉ thấy hạng + số liệu của chính mình và tổng km toàn giải (admin vẫn thấy đủ), cho phép chuyển chế độ ngay trên prod mà không sửa API nếu Strava yêu cầu hạn chế hiển thị chéo.
3. Phương án B nếu bị từ chối: interface `ActivitySource` cho phép thêm nguồn khác (Garmin Connect Developer Program, upload file GPX/FIT, hoặc chuyển sang công cụ sự kiện UpRace).
4. **Nhật ký hoạt động công khai trong CLB** ([13](13-chi-tiet-hoat-dong-va-nhat-ky.md)) nhạy cảm hơn BXH: hỏi riêng trong hồ sơ app review; mặc định trong code `activity_log.visibility = summary`, nhưng sự kiện pilot/prod đặt `off` cho tới khi Strava trả lời bằng văn bản; tắt hẳn (`off`) nếu Strava từ chối (đã chốt [20 §8 ý 2](20-roadmap-buoc-4-admin-va-van-hanh.md)). Dashboard tổng quan cũng chỉ cho người đã đăng nhập + consent ([20 §8 ý 4](20-roadmap-buoc-4-admin-va-van-hanh.md)).
5. Kiểm tra lại toàn văn https://www.strava.com/legal/api_policy và https://www.strava.com/api-agreement về: thời hạn xoá dữ liệu sau khi revoke, giới hạn lưu đệm (cache) dữ liệu, yêu cầu hiển thị "Powered by Strava" và link "View on Strava".

### 7.1 Email gửi Strava (T3.0) — nháp, chưa gửi

**Gửi tới:** developers@strava.com · **Tiêu đề:** API question: private club leaderboard (~100 members, consent-based) — Agreement §2.3 / Policy §6.1

> Hello Strava Developer Team,
>
> We run a closed running club of about 100 members and are building a small web app (Strava app ID 302438) that shows a club leaderboard. We would like to confirm our use case is compliant before wider rollout.
>
> - Access: members must log in with Strava OAuth and give explicit in-app consent to take part in the leaderboard. The consent screen states what other members can see and what happens on disconnect. The app is not public and is not indexed.
> - What other members see: aggregate figures only (total km, number of active days, rank, team totals). Maps, activity names, photos, heart rate, start times and locations are never shown to other members; this is enforced server-side.
> - Own data: a member sees their own activities in full; admins review flagged activities for fair play.
> - Data lifecycle: on revoke or account deletion we delete tokens, activities and per-activity results, and anonymise the user record.
> - We do not use Strava data for AI/ML training, resale, or any purpose other than this club competition.
>
> Questions: (1) Is displaying these aggregate figures to other consenting members of a private club permitted under API Agreement §2.3 and API Policy §6.1? (2) If not, which restrictions do you require (for example, showing each member only their own rank)? (3) Can our app's athlete capacity be raised to 10 for now, and later to cover ~100 members?
>
> Thank you,
> [Tên người gửi], [Tên CLB]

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
