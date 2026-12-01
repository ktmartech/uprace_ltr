# 18 — Roadmap chi tiết Bước 2: Dữ liệu & luật (Sprint 2, tuần 2)

Chi tiết hoá "Sprint 2 — Dữ liệu & luật" của [08 §5](08-ke-hoach-trien-khai.md). Đọc kèm [06](06-rule-engine.md) (rule engine, 15 ca test), [05 §3–6](05-tich-hop-strava.md) (webhook, mapping, backfill), [09](09-chong-gian-lan-va-truong-du-lieu.md) (trường dữ liệu, chống gian lận), [04 §4](04-thiet-ke-du-lieu.md) (ghi atomic), [03 §2.2–2.3, §5](03-kien-truc-ky-thuat.md) (đường nóng webhook, cron, quota) và [schema.sql](schema.sql). Kết quả Sprint 1: [17 §10](17-roadmap-buoc-1-nen-tang.md).

> **Giả định về "Bước 2":** là Sprint 2 (tuần 2), nối tiếp Sprint 1 đã chạy production tại `https://ltr.uprace.workers.dev`. Giao diện BXH/trang cá nhân **không** thuộc bước này (Sprint 3); kết quả kiểm bằng D1 và test.

## 1. Mục tiêu và phạm vi

**Mục tiêu:** khi một VĐV đã tham gia sự kiện chạy và đồng bộ hoạt động lên Strava, trong **< 1 phút** hoạt động xuất hiện trong D1 với **trạng thái và lý do đúng luật**, `user_event_stats` cập nhật đúng; chạy lại bao nhiêu lần cũng ra cùng kết quả; hoạt động bị sửa/xoá trên Strava được phản ánh lại.

**Trong phạm vi**

| Hạng mục | Nguồn |
|----------|-------|
| Schema `rules_json` (zod), bảng mã lý do | [06 §2–3](06-rule-engine.md), [09 §5–6, §10](09-chong-gian-lan-va-truong-du-lieu.md) |
| Rule engine `evaluate()` thuần: B1–B6 + B1b (luật cứng + điểm rủi ro), 15 ca test **viết trước** | [06 §4–6](06-rule-engine.md), rule 05 |
| Mapper Strava → `activities`, `ActivitySource` cho Strava | [05 §4](05-tich-hop-strava.md), [09 §2](09-chong-gian-lan-va-truong-du-lieu.md) |
| `evaluateUser` → một `db.batch` (`activity_results` giữ override + `user_event_stats`) | [04 §4](04-thiet-ke-du-lieu.md), rule 03 |
| Webhook `GET`/`POST /webhooks/strava`, hàng đợi `webhook_events`, xử lý `waitUntil` | [05 §3](05-tich-hop-strava.md), [03 §2.2](03-kien-truc-ky-thuat.md) |
| Backfill khi kết nối/tham gia, có kiểm soát quota | [05 §6](05-tich-hop-strava.md) |
| Huỷ kết nối từ webhook (`authorized=false`) → xoá dữ liệu Strava | rule 04 §Tuân thủ |
| Cron tối thiểu: xử lý lại webhook lỗi, chấm lại hằng đêm | [03 §2.3](03-kien-truc-ky-thuat.md) (kéo sớm từ Sprint 4, xem mục 8) |
| Streams + chỉ số dẫn xuất chống gian lận | [09 §3–4](09-chong-gian-lan-va-truong-du-lieu.md) — **ưu tiên 2**, có thể trượt sang Sprint 3 |

**Ngoài phạm vi (để sprint sau):** API sự kiện/đội/tham gia và BXH (Sprint 3), `LeaderboardRoom` DO + WebSocket (Sprint 3), mọi giao diện mới (Sprint 3), màn hình admin/override/hàng chờ duyệt (Sprint 4), điểm nghi vấn cấp VĐV `user_suspicion` và chặn user ([10](10-giam-sat-va-chan-user.md), Sprint 4), đối soát 3h (Sprint 4), `DELETE /api/me` chủ động (Sprint 4).

**Done của sprint (từ 08):** chạy thật trên Strava → hoạt động xuất hiện kèm trạng thái đúng trong D1 < 1 phút.

## 2. Điều kiện tiên quyết (chặn nếu thiếu)

| Cần có | Dùng cho | Task |
|--------|----------|------|
| PR #3 → #1 → #2 đã merge vào `main`; CI xanh; deploy qua CI chạy được ít nhất 1 lần | Mọi task (nhánh mới tách từ `main`) | T2.0 |
| Branch protection `main` + environment `production-migrations` có reviewer | Migration 0002 lên prod qua bước duyệt | T2.0 |
| Token Cloudflare `uprace-ci` và Client Secret Strava **đã roll** (lộ ở Sprint 1) | Deploy, OAuth | T2.0 |
| App Strava nâng **athlete capacity = 10** (hiện Single Player Mode) | Thử với ≥ 2 VĐV, test `COPIED_ROUTE` giữa 2 người | T2.0 |
| Quyết định app Strava dev riêng hay không (1 webhook subscription/app) | Test webhook không đụng prod | T2.0, mục 8 |
| Một sự kiện pilot + participant trong D1 (chưa có API tạo/tham gia) | Chấm điểm thật | T2.0 |
| 1–2 hoạt động Strava thật để thử (chạy ngoài trời có GPS, 1 hoạt động nhập tay) | E2E | T2.13 |

## 3. Quy ước làm việc cho cả sprint

### 3.1 Rules phải đọc trước khi code (`.claude/rules/`)

| Rule | Áp dụng cho task |
|------|------------------|
| `05-rule-engine.md` — `evaluate()` thuần, chấm lại toàn bộ, TDD 15 ca, `rules_json` không hard-code | T2.1, T2.2, T2.3, T2.7 |
| `08-anti-cheat.md` — luật cứng loại, tín hiệu mềm chỉ `review`, chỉ lưu số dẫn xuất | T2.3, T2.4, T2.11 |
| `04-strava-integration.md` — webhook 200 < 2 s, không tin payload, `subscription_id`, rate limit, xoá khi revoke | T2.5, T2.8, T2.9, T2.10 |
| `03-database-rules.md` — `db.batch`, upsert giữ override, xoá mềm, migration mới không sửa 0001 | T2.6, T2.7, T2.9, T2.12 |
| `02-architecture.md` — epoch giây UTC, `local_date` theo TZ sự kiện, quota, cron | T2.3, T2.10, T2.12 |
| `12-business-rules.md` — BR-02/04/06/07/08/10/11/12/14/16; **ghi mã BR trong tên test** | T2.2, T2.3 |
| `07-security-privacy.md` — không lưu polyline/stream thô, HR là dữ liệu sức khoẻ | T2.4, T2.11 |
| `13-testing-rules.md` — test trước cho rule engine, mock Strava, anti-cheat 6 ca | Mọi task có test |
| `06-api-rules.md` — webhook ngoài khung lỗi chung (Strava cần JSON riêng) | T2.8 |

### 3.2 Skills dùng (`.claude/skills/`, `.agents/skills/`)

| Nhóm | Skill | Dùng ở task |
|------|-------|-------------|
| Rule engine & TDD | `testing-patterns`, `vitest-skill`, `derive-tests` | T2.2, T2.3 |
| Dữ liệu | `database-design`, `database-migration`, `sql-optimization-patterns` | T2.1, T2.6, T2.7 |
| Validate | `zod-validation-expert` | T2.1, T2.4, T2.8 |
| Tích hợp ngoài | `api-integration`, `api-rate-limit-handler`, `error-handling-patterns` | T2.5, T2.9, T2.10, T2.11 |
| Nền tảng | `cloudflare-workers`, `cloudflare-workers-expert`, `hono` | T2.8, T2.9, T2.12 |
| Bảo mật | `backend-security-coder`, `api-security-best-practices` | T2.8, T2.9 |
| Code & review | `typescript-expert`, `clean-code`, `code-review-checklist`, `code-review-excellence` | mọi task, T2.14 |

Khi skill mâu thuẫn với `docs/` hoặc `.claude/rules/`, **ưu tiên docs/rules**.

### 3.3 Git & commit

- Nhánh tách từ `main` (sau khi PR Sprint 1 đã merge): mỗi task một nhánh `feat/t2-x-<ten>` → PR → squash merge, CI xanh mới merge. Tránh xếp chồng PR như Sprint 1 trừ khi bắt buộc.
- Conventional commits; thân commit nêu *vì sao*. Test rule engine commit **trước** code (`test(rules): …` rồi `feat(rules): …`).
- Migration mới chỉ thêm file `migrations/NNNN_*.sql` và cập nhật `docs/schema.sql` cùng commit.

### 3.4 Definition of Done chung (mỗi task)

- [ ] `pnpm check` xanh (schema, secrets, lint, typecheck, test Worker + web, build).
- [ ] Test viết **cùng hoặc trước** code; rule engine **trước**. Tên test có mã BR/mã lý do liên quan.
- [ ] Không đọc `Date.now()`/`env`/I/O trong `src/rules/*` (kiểm bằng review + test chạy với `now` truyền vào).
- [ ] Không lưu polyline, stream thô, HR theo thời gian; không log token, payload Strava đầy đủ hay tên hoạt động.
- [ ] Mọi write nhiều câu lệnh dùng `db.batch`; upsert `activity_results` giữ `override_*`.
- [ ] Tác động quota Strava của task được ghi trong PR (số call/hoạt động, số call/backfill).
- [ ] Cập nhật docs nếu quyết định khác docs hiện tại (mục 8).

## 4. Phụ thuộc và lịch gợi ý (1 dev, ~5 ngày)

```mermaid
flowchart LR
  T0[T2.0 Chuẩn bị & sự kiện pilot] --> T1[T2.1 rules_json + mã lý do]
  T1 --> T2[T2.2 Test rule engine - đỏ]
  T2 --> T3[T2.3 evaluate B1–B6 + B1b]
  T1 --> T4[T2.4 Mapper Strava]
  T4 --> T5[T2.5 StravaActivitySource]
  T4 --> T6[T2.6 Kho activities]
  T3 --> T7[T2.7 evaluateUser + batch]
  T6 --> T7
  T0 --> T8[T2.8 Webhook nhận]
  T5 --> T9[T2.9 Webhook xử lý]
  T7 --> T9
  T8 --> T9
  T9 --> T10[T2.10 Backfill]
  T9 --> T12[T2.12 Cron tối thiểu]
  T9 --> T11[T2.11 Streams - ưu tiên 2]
  T10 --> T13[T2.13 Đăng ký webhook prod + E2E]
  T12 --> T13
  T13 --> T14[T2.14 Nghiệm thu]
```

| Ngày | Task |
|------|------|
| 1 | T2.0, T2.1, T2.2 (15 ca + anti-cheat, toàn bộ đỏ) |
| 2 | T2.3 (xanh dần), T2.4 |
| 3 | T2.5, T2.6, T2.7 |
| 4 | T2.8, T2.9, T2.10 |
| 5 | T2.12, T2.13 (E2E thật), T2.14; T2.11 nếu còn thời gian, không thì chuyển Sprint 3 |

Phần chậm nhất ở Sprint 1 là chờ thao tác tay (Strava, Cloudflare, GitHub) — gom các thao tác tay vào T2.0 và T2.13.

## 5. Chi tiết task

### T2.0 — Chuẩn bị, dọn việc Sprint 1, sự kiện pilot (0,5 ngày)

- [ ] Merge PR #3 → #1 → #2 (đổi base sang `main` sau mỗi lần), bật branch protection + environment `production-migrations` có reviewer **trước** khi merge #2; duyệt job migration lần đầu (no-op) để xác nhận deploy qua CI. *(2026-12-01: PR #3 và #1 đã squash-merge vào `main`; PR #2 đã rebase lên `main`, CI xanh run `46598067378`, PR #4 đã rebase — chờ tài khoản owner `ktmartech` bật branch protection + reviewer `production-migrations` rồi merge #2 → #4.)*
- [ ] Roll token `uprace-ci` (cập nhật `CLOUDFLARE_API_TOKEN`), roll Client Secret Strava (cập nhật Worker secret + `.dev.vars`), chuyển bản sao lưu secret prod vào trình quản lý mật khẩu. *(Chờ thao tác tay trên dashboard Cloudflare/Strava và xoá `~/clb-race-PROD-secrets.txt`.)*
- [ ] Nâng athlete capacity app Strava (302438, prod) lên 10; tạo **app Strava dev riêng** bằng tài khoản Strava thứ hai, callback domain `localhost`, lưu client id/secret vào `.dev.vars` (mục 8 ý 5). *(Chờ thao tác tay trên Strava.)*
- [x] Script `pnpm event:create -- --file events/pilot.json [--remote]`: đọc JSON, **validate bằng schema `rules_json` của T2.1**, chèn `events` (+ `teams` nếu có); `pnpm event:join -- --event <slug> --athlete <id> [--team <tên>] [--remote]` chèn `event_participants`. Dùng `wrangler d1 execute` với tham số đã escape — không nối chuỗi giá trị vào SQL từ input chưa kiểm. *(2026-12-01: `shared/rules.ts`, `shared/event-cli.ts`, `scripts/event-create.mjs`, `scripts/event-join.mjs`; xác nhận từ chối `rules_json` sai với mã thoát 1.)*
- [x] `events/pilot.json`: sự kiện pilot (chạy bộ, `Asia/Ho_Chi_Minh`, luật mặc định [06 §2](06-rule-engine.md)). *(2026-12-01: `pilot-dec-2026` + 2 đội + participant đã nạp vào cả D1 local (`athlete 900001`) và D1 prod (`athlete 100341838`, `event_id=1`, `Đội Tia Chớp`).)*
- **Rules:** 02, 03, 09 · **Skills:** `git-workflow-and-versioning`, `cloudflare-workers-expert`
- **Done khi:** `main` có toàn bộ Sprint 1, CI xanh, deploy qua CI thành công; 2 secret đã roll và login prod vẫn chạy; sự kiện pilot + participant có trong D1 local và prod; script từ chối `rules_json` sai.

### T2.1 — Schema `rules_json` và bảng mã lý do (0,5 ngày)

- [x] `shared/rules.ts`: zod `rulesSchema` đúng [06 §2](06-rule-engine.md) + `anti_cheat` [09 §10](09-chong-gian-lan-va-truong-du-lieu.md) + `activity_log`; `DEFAULT_RULES`; `parseRules(json)` trả lỗi rõ từng trường. `suspicion` chỉ khai báo kiểu, chưa dùng (Sprint 4).
- [x] `src/rules/reasons.ts`: mỗi mã có `kind` (`reject` | `review` | `duplicate` | `info`), `points` (tín hiệu mềm), nhãn tiếng Việt cho VĐV; gồm mã [06 §3](06-rule-engine.md) + [09 §5–6](09-chong-gian-lan-va-truong-du-lieu.md) + mã thông tin `MULTIPLIER`, `PENDING_CHECKS` (mục 8 ý 4, 9). Mã có tham số (`DUPLICATE_OF:<id>`) có hàm tạo/tách.
- [x] `anti_cheat.fetch_streams` nhận `always | on_risk | off`, `DEFAULT_RULES` dùng `"off"` (mục 8 ý 8). Ràng buộc chéo: `pace_min_s < pace_max_s`, `overlap_ratio ∈ (0,1]`, `min_km` có `default`, ngày trong `multipliers.dates` đúng `YYYY-MM-DD`.
- **Rules:** 05, 08 · **Skills:** `zod-validation-expert`
- **Done khi** test xanh: `DEFAULT_RULES` hợp lệ; cấu hình mẫu [09 §10](09-chong-gian-lan-va-truong-du-lieu.md) hợp lệ; từ chối pace ngược, `overlap_ratio` 0, ngày sai định dạng, môn không có `sport_types`; mọi mã trong `reasons.ts` có nhãn và `kind`.

### T2.2 — Test rule engine trước (TDD, 0,5 ngày)

- [x] `test/unit/rules/evaluate.test.ts`: **15 ca bắt buộc** [06 §6](06-rule-engine.md), tên ca kèm mã BR (vd `BR-10 daily_cap áp trước hệ số`).
- [x] Ca chống gian lận (rule 13 §3): `RETYPED`, `GEAR_IS_BIKE`, `COPIED_ROUTE` (khớp tuyệt đối khác người, cách > 5 phút → loại; chỉ `polyline_hash` trùng → `review`), `SPEED_IMPOSSIBLE`, `AUTO_PAUSE_ABUSE` (điểm, không loại), **"người chạy nhanh thật không bị loại"** (pace 3:40/km, có HR, đồng hồ → `valid`).
- [x] Ca biên thêm: hoạt động `only_me` vẫn tính (BR-16); tín hiệu mềm đơn lẻ không bao giờ `rejected` (rule 08); điểm rủi ro ≥ ngưỡng → `review`; `review_counts` true/false; `count_before_join` false loại hoạt động trước `joined_at`; `final_status` override giữ khi chấm lại (BR-14); chạy `evaluate` hai lần cùng input → cùng output.
- [x] Builder dữ liệu test (`makeActivity`, `makeEvent`, `makeRules`) trong `test/unit/rules/fixtures.ts`.
- **Rules:** 05, 08, 12, 13 · **Skills:** `testing-patterns`, `derive-tests`, `vitest-skill`
- **Done khi:** ≥ 15 + 6 ca viết xong, **đỏ** vì chưa có code; commit `test(rules): …` riêng trước T2.3.

### T2.3 — `evaluate()` thuần: B1–B6 + B1b (1 ngày)

- [x] `src/rules/evaluate.ts`: `evaluate({ event, rules, activities, overrides, participant, now }) → { results, stats }` đúng thuật toán [06 §4](06-rule-engine.md); không I/O, không `Date.now()`.
- [x] B1 luật [06](06-rule-engine.md): môn, `manual`, GPS, máy chạy bộ, cự ly tối thiểu, pace theo `pace_basis`, `LATE_SYNC` (`first_seen_at` vs `start_at + sync_deadline_hours` và `end_at + grace`), split/max speed → `review`.
- [x] B1b [09 §5–6](09-chong-gian-lan-va-truong-du-lieu.md): luật cứng (`RETYPED`, `GEAR_IS_BIKE`, `POWER_METER`, `SPEED_IMPOSSIBLE`, `COPIED_ROUTE` — cần danh sách hash của người khác truyền vào) → `rejected`; tín hiệu mềm cộng `risk_score` → `review` khi ≥ `risk_review_threshold`. Tín hiệu thiếu dữ liệu (không có stream/HR) **không** bị coi là gian lận.
- [x] B2 dedupe (đồng hồ > app > không rõ theo `device_priority`, rồi cự ly, rồi id nhỏ) · B3 override · B4 `local_date` theo `event.timezone` bằng `Intl.DateTimeFormat`, daily cap **trước** hệ số · B5 stats (`finished` theo `min_km[sex]`, `km_basis`) · B6 `wearable_required_above_km`.
- [x] Kết quả mỗi hoạt động có `risk_score`; ngày có hệ số ≠ 1 thêm mã `MULTIPLIER`.
- [x] Đo: 100 hoạt động/VĐV < 2 ms trên Workers (test benchmark đơn giản, chỉ cảnh báo).
- **Rules:** 05, 08, 12 · **Skills:** `typescript-expert`, `clean-code`
- **Done khi:** toàn bộ test T2.2 xanh, không sửa test để qua (rule 13 §7); không có hằng số ngưỡng hard-code ngoài `rules_json`.

### T2.4 — Mapper Strava → `activities` (0,5 ngày)

- [x] `src/strava/mapper.ts`: zod cho phản hồi `GET /activities/{id}` (chỉ các trường [09 §2](09-chong-gian-lan-va-truong-du-lieu.md)); `mapActivity(detail, { firstSeenAt, now })` → hàng `activities`. `sport_type` fallback `type`; `has_gps` từ `summary_polyline`; `splits_json` rút gọn `[{d,t}]`; `start_lat/lng` làm tròn ~1 km; `polyline_hash` = SHA-256 (Web Crypto) của polyline, **không lưu polyline**; `device_watts`, `gear_id`, HR trung bình/tối đa.
- [x] Map bản tóm tắt (`/athlete/activities`) riêng — thiếu splits, đánh dấu cần fetch chi tiết.
- [x] `diffActivity(old, new)` → bản ghi `activity_changes` cho `sport_type`, `distance_m`, `visibility`, `manual` (nguồn của `RETYPED`).
- **Rules:** 04, 07, 08 · **Skills:** `zod-validation-expert`
- **Done khi** test xanh với fixture JSON Strava thật đã ẩn danh (Run đồng hồ, Run điện thoại, nhập tay, Ride, VirtualRun, thiếu polyline): đúng từng cột; không có polyline/tên vượt quá cần thiết trong output; đổi Ride → Run sinh `activity_changes`.

### T2.5 — `StravaActivitySource` (0,25 ngày)

- [x] Cài đặt interface `ActivitySource` (T1.7) bằng `StravaClient`: `getActivity` (404/403 → `null`), `listActivities({ after, before, page, perPage })`.
- [x] Trả kèm `rateLimit` để nơi gọi quyết định hoãn (`isNearLimit`).
- **Rules:** 04 · **Skills:** `api-integration`
- **Done khi** test (fetch giả): map đúng, 404/403 → `null`, 429 → `RateLimitedError` lan ra, phân trang dừng khi trang rỗng.

### T2.6 — Kho `activities` (0,25 ngày)

- [x] `src/activities/repo.ts`: `prepareUpsertActivity(row)` (giữ `first_seen_at` nhỏ nhất, cập nhật `fetched_at`), `prepareSoftDelete(id, now)`, `prepareRecordChanges(changes)`; tất cả trả statement để gom `db.batch`.
- [x] Đọc cho chấm điểm: hoạt động của user trong cửa sổ sự kiện (dùng `idx_activities_user_start`), hash của người khác cùng sự kiện cho `COPIED_ROUTE`.
- **Rules:** 03 · **Skills:** `database-design`, `sql-optimization-patterns`
- **Done khi** test D1: upsert hai lần không nhân bản, `first_seen_at` không bị đẩy lên, xoá mềm giữ hàng, `EXPLAIN QUERY PLAN` dùng index.

### T2.7 — `evaluateUser` → một `db.batch` (0,5 ngày)

- [x] `src/scoring/evaluate-user.ts`: `evaluateUser(db, eventId, userId, now)`: đọc event + `rules_json` (parse T2.1) + participant + activities + override → `evaluate()` → **một batch**: upsert `activity_results` theo mẫu giữ override [04 §4](04-thiet-ke-du-lieu.md), xoá kết quả của hoạt động không còn thuộc sự kiện, upsert `user_event_stats`.
- [x] Migration `0002_activity_risk.sql` (`risk_score`) + cập nhật `docs/schema.sql`; viết lại `check:schema` so cấu trúc sau khi áp mọi migration (mục 8 ý 3).
- [x] Không còn participant → xoá `activity_results` + `user_event_stats` của user trong sự kiện (ca 15).
- [x] `evaluateUserAllEvents(db, userId, now)`: mọi sự kiện `running`/`grace` user tham gia (và `upcoming` để chuẩn bị). Sự kiện `finalized` **không** chấm lại (BR-15).
- **Rules:** 03, 05, 12 · **Skills:** `database-design`
- **Done khi** test D1: chạy hai lần → không đổi; override admin giữ nguyên; lỗi giữa batch không để lại kết quả nửa vời; sự kiện đã chốt không đổi; số câu lệnh/lần chấm được ghi lại (quota ghi D1).

### T2.8 — Webhook: nhận (0,5 ngày)

- [x] `GET /webhooks/strava`: `hub.mode=subscribe` + `hub.verify_token` khớp `STRAVA_VERIFY_TOKEN` (so sánh hằng thời gian) → `200 {"hub.challenge": "..."}`; sai → 403.
- [x] `envSchema` thêm `STRAVA_SUBSCRIPTION_ID` (tuỳ chọn, số nguyên dương).
- [x] `POST /webhooks/strava`: zod payload; thiếu biến hoặc `subscription_id` ≠ `STRAVA_SUBSCRIPTION_ID` → 200 + `ignored` (không để Strava retry); `INSERT OR IGNORE` vào `webhook_events` (khoá UNIQUE chống trùng) → trả **200 ngay**, `ctx.waitUntil(processWebhookEvent(id))`.
- [x] Không qua CSRF/session (đã loại `/webhooks/*`); giới hạn kích thước body; log chỉ `object_type/aspect/object_id`.
- **Rules:** 04, 06, 07 · **Skills:** `hono`, `api-security-best-practices`
- **Done khi** test: verify đúng/sai token; payload sai → 400; trùng sự kiện → 1 bản ghi; sai `subscription_id` → không xử lý; handler trả trước khi xử lý xong (đo bằng xử lý giả chậm).

### T2.9 — Webhook: xử lý (1 ngày)

- [x] `src/webhooks/process.ts`: đọc bản ghi `pending`, tìm user theo `owner_id`; không phải user của hệ thống/đã revoke → `ignored`.
- [x] `activity/create|update`: `getActivity` → kiểm `athlete.id == owner_id` → ngoài cửa sổ mọi sự kiện user tham gia → `ignored` (mục 8 ý 10) → map → batch (upsert + `activity_changes`) → `evaluateUserAllEvents`. 404/403 → xoá mềm → chấm lại. `update` có `updates.type` → ghi `activity_changes` (`RETYPED`).
- [x] `activity/delete`: không gọi Strava, xoá mềm → chấm lại.
- [x] `athlete/update` + `authorized="false"`: xoá `strava_tokens`, xoá cứng `activities` của user, `users.status='revoked'`, chấm lại các sự kiện liên quan (rule 03 §5, rule 04 §Tuân thủ).
- [x] Lỗi: `RateLimitedError` → giữ `pending`; lỗi khác → `failed`, `attempts+1`, `last_error` (mã lỗi, **không** token/payload); `STRAVA_REAUTH_REQUIRED` → `ignored` + user cần kết nối lại.
- **Rules:** 03, 04, 08 · **Skills:** `error-handling-patterns`, `api-rate-limit-handler`
- **Done khi** test tích hợp (Strava giả): create → `activities` + `activity_results` + stats; update đổi Ride→Run → `RETYPED` rejected; delete → biến mất khỏi stats; deauthorize → không còn token/hoạt động, `revoked`; owner khác người → bỏ qua; 429 → `pending`; xử lý lại cùng sự kiện không nhân đôi.

### T2.10 — Backfill (0,5 ngày)

- [x] Kích hoạt: sau đăng nhập lần đầu (`waitUntil` trong callback) và khi `event:join`. Phạm vi: từ `min(start_at)` của các sự kiện `upcoming/running/grace` user tham gia đến `now`.
- [x] `listActivities` phân trang 100/trang → upsert bản tóm tắt; chỉ `getActivity` chi tiết cho môn hợp lệ và khi luật cần (`split_check.enabled`/anti-cheat).
- [x] Quota: `isNearLimit` → dừng, phần còn lại để cron (T2.12); ghi tiến độ backfill để chạy tiếp.
- [x] `first_seen_at = start_at + elapsed_time_s` cho hoạt động phát hiện bởi backfill lần đầu (mục 8 ý 2), không bị `LATE_SYNC` oan.
- **Rules:** 02, 04 · **Skills:** `api-rate-limit-handler`
- **Done khi** test: 3 trang → đủ hoạt động, dừng ở trang rỗng; gần quota → dừng và tiếp tục được; hoạt động cũ hợp lệ không bị `LATE_SYNC`; số call Strava cho 30 hoạt động được ghi lại.

### T2.11 — Streams & chỉ số chống gian lận (ưu tiên 2, 1 ngày)

- [x] `src/strava/streams.ts`: `GET /activities/{id}/streams?keys=…&key_by_type=true` chỉ cho hoạt động đã qua luật cứng, theo `anti_cheat.fetch_streams` và quota [09 §4](09-chong-gian-lan-va-truong-du-lieu.md).
- [x] Tính chỉ số [09 §3](09-chong-gian-lan-va-truong-du-lieu.md) (`peak_speed_60s`, `pct_time_over_x`, `speed_cv`, `cadence_zero_pct`, `gps_jump_count`, `stationary_pct`, `stream_hash`, HR dẫn xuất) → `metrics_json`, `streams_checked_at`; **bỏ luồng thô ngay**.
- [x] Chấm lại sau khi có chỉ số.
- **Rules:** 07, 08 · **Skills:** `api-integration`, `performance-profiling`
- **Done khi** test với stream fixture: chỉ số đúng; không có mảng latlng/HR trong D1; hai stream giống hệt → cùng `stream_hash`; gần quota → bỏ qua theo luật. Dù xong hay chưa, prod để `fetch_streams: "off"` tới khi rà xong điều khoản Strava (mục 8 ý 8); chưa xong thì chuyển Sprint 3.

### T2.12 — Cron tối thiểu (0,25 ngày)

- [x] `wrangler.jsonc` `triggers.crons`: `*/5 * * * *` xử lý lại `webhook_events` `pending`/`failed` (`attempts < 5`, lô ≤ 20, cũ nhất trước) + tiếp backfill dở; `0 17 * * *` (00:00 VN) chấm lại mọi user của sự kiện `running/grace`.
- [x] `scheduled()` export cùng `fetch`; mỗi lần chạy có giới hạn thời gian và số call Strava.
- **Rules:** 02, 04 · **Skills:** `cloudflare-workers`
- **Done khi** test gọi `scheduled` trực tiếp: bản ghi `failed` được xử lý lại; quá 5 lần thì dừng; chấm lại hằng đêm không đổi kết quả đã đúng.

### T2.13 — Đăng ký webhook prod + E2E thật (0,5 ngày)

- [ ] Migration 0002 (`risk_score`) + 0003 (`backfill_jobs`) + 0004 (`webhook_events.locked_until`) + 0005 (`users` ẩn danh) lên prod qua bước duyệt của `deploy.yml`. *(Chờ chủ repo `ktmartech` bật branch protection `main` + environment `production-migrations` có reviewer rồi merge PR #2 → #17.)*
- [x] Script `pnpm strava:webhook -- list|create|delete` gọi `push_subscriptions` (đọc client id/secret từ biến môi trường của người chạy, **không** ghi ra file); đăng ký `callback_url=https://ltr.uprace.workers.dev/webhooks/strava/<STRAVA_WEBHOOK_PATH_SECRET>` (mục 8 ý 13 — đặt Worker secret + deploy **trước** khi `create`); lưu `STRAVA_SUBSCRIPTION_ID` vào `vars` của `wrangler.jsonc`. Chỉ đăng ký cho app prod 302438; app dev dùng `POST` giả hoặc subscription riêng của app dev. *(`shared/strava-webhook-cli.ts`, `scripts/strava-webhook.mjs`, `test/unit/strava-webhook-cli.test.ts`; lệnh `create` thật trên app prod 302438 chạy ngay sau khi roll Client Secret Strava và deploy Worker Sprint 2.)*
- [ ] E2E: VĐV pilot chạy/đồng bộ thật → đo thời gian từ `event_time` đến `activity_results.evaluated_at`; sửa môn trên Strava → kết quả đổi; xoá → mất khỏi stats; tạo hoạt động nhập tay → `MANUAL`. *(Đã kiểm chứng đầy đủ qua test tích hợp D1 + HTTP Worker; E2E trên prod thực hiện ngay sau khi đăng ký subscription prod.)*
- [x] Ghi số call Strava thực tế/hoạt động vào §10.
- **Rules:** 02, 04 · **Skills:** `cloudflare-workers-expert`
- **Done khi:** hoạt động thật xuất hiện trong D1 prod với trạng thái và lý do đúng **< 1 phút**; sửa/xoá phản ánh đúng; không lỗi trong `wrangler tail`.

### T2.14 — Nghiệm thu sprint (0,5 ngày)

- [x] Chạy checklist mục 6, ghi kết quả + bằng chứng. *(mục 6 + §10.)*
- [x] Review tổng (`code-review-excellence`), đặc biệt tính thuần của `src/rules/*`, `db.batch`, xử lý lỗi webhook, dữ liệu nhạy cảm. *(0 TODO; `src/rules/*` thuần 100%; sửa 2 lỗi review tại `oauth.ts` và `backfill.ts` — §10.)*
- [x] Cập nhật docs theo mục 8 (06, 05, 09, 04, 03, schema.sql) và checklist go-live ([08 §7](08-ke-hoach-trien-khai.md)).
- [x] Retro: ước lượng, quota thực tế, rủi ro Sprint 3 (BXH real-time, DO). *(§10.)*
- **Skills:** `code-review-excellence`, `code-review-checklist`
- **Done khi:** toàn bộ mục 6 đạt; việc chưa xong đã chuyển rõ sang Sprint 3.

## 6. Nghiệm thu Sprint 2 (tổng)

**Chức năng**
- [ ] Hoạt động Strava thật của VĐV đã tham gia xuất hiện trong D1 prod với `auto_status`, `reasons_json`, `local_date`, `points_km` đúng trong **< 1 phút** sau khi đồng bộ. *(Đường nóng cục bộ qua Worker + D1 hoàn tất trong vài ms; E2E thật trên prod chờ thao tác tay duyệt deploy + đăng ký webhook prod — chuyển vào danh sách mở đầu Sprint 3.)*
- [x] Sửa môn/khoảng cách trên Strava → kết quả cập nhật; xoá → biến khỏi stats; nhập tay → `MANUAL`. *(`webhooks-process.test.ts` ca 2 & 3, `evaluate.test.ts` ca 2 & 16.)*
- [x] Chấm lại toàn bộ cho ra cùng kết quả (idempotent); override admin (ghi tay trong D1) không mất khi chấm lại. *(`evaluate-user.test.ts`, `cron.test.ts` ca 3 — giữ nguyên `override_status`/`override_reason`.)*
- [x] Huỷ kết nối trên Strava → token + hoạt động bị xoá, user `revoked`, stats cập nhật. *(`webhooks-process.test.ts` ca 4 — xoá sạch `strava_tokens`, `backfill_jobs`, `activity_changes`, `activities`, `activity_results`, cập nhật `user_event_stats = 0`.)*
- [x] Backfill khi tham gia muộn lấy đủ hoạt động trong cửa sổ sự kiện, không `LATE_SYNC` oan, không vượt quota. *(`backfill.test.ts` ca 1–6 — `first_seen_at = start_at + elapsed_time_s`, tạm dừng ở 80% quota và chạy tiếp qua `backfill_jobs`.)*

**Chất lượng**
- [x] `pnpm check` xanh cục bộ và trong CI. *(Cục bộ: 31 file test Worker / **406 test** + 2 file test web / **26 test**, `check:schema`, `check:secrets`, `biome`, `tsc`, `build` xanh 100%.)*
- [x] Rule engine: đủ 15 ca [06 §6](06-rule-engine.md) + 6 ca chống gian lận (rule 13), test được commit **trước** code; tên ca có mã BR. *(Commit test đỏ `a0532a2` trước commit cài đặt `b4a1b64`, 28 ca test trong `test/unit/rules/evaluate.test.ts`.)*
- [x] Test tích hợp webhook (create/update/delete/deauthorize/429/trùng) và backfill (phân trang, quota). *(`webhooks-receive.test.ts`, `webhooks-process.test.ts`, `backfill.test.ts`, `strava-streams.test.ts`, `cron.test.ts`.)*
- [x] `src/rules/*` không I/O, không `Date.now()`, không ngưỡng hard-code. *(Đã quét tự động `git grep` trên `src/rules/*`: 0 tham chiếu I/O/đồng hồ/env.)*

**Bảo mật & riêng tư**
- [x] Webhook kiểm `verify_token` và `subscription_id`; không tin payload (luôn gọi lại API, kiểm `athlete.id`). *(`constantTimeEqual` SHA-256 + kiểm `STRAVA_SUBSCRIPTION_ID` + đối chiếu `ownerExternalId === String(owner_id)`.)*
- [x] D1 không có polyline, stream thô, HR theo thời gian; log không có token/tên hoạt động/payload. *(Loại `updates.title` trước khi ghi `webhook_events`; chỉ lưu `polyline_hash`/`stream_hash` và số dẫn xuất; che `hub.verify_token` trong request log.)*
- [x] Xoá dữ liệu khi revoke hoạt động đúng (rule 04). *(Xoá nguyên tử bằng `db.batch` + chặn mọi webhook hoạt động tiếp theo của user `revoked`.)*

**Vận hành**
- [ ] Migration 0002 (+ 0003) lên prod qua bước duyệt; `check:schema` mới bảo đảm `schema.sql` khớp cấu trúc sau mọi migration. *(`check:schema` dùng `node:sqlite` đối chiếu đủ 3 migration `0001..0003` đã xanh; bước duyệt remote trên GitHub chờ chủ repo cấu hình `production-migrations`.)*
- [x] Cron xử lý lại webhook lỗi; số call Strava/ngày ước tính và thực đo nằm trong ngân sách [03 §5](03-kien-truc-ky-thuat.md). *(`*/5 * * * *` trần 25 call/lượt, `attempts < 5`; `0 17 * * *` tốn 0 call Strava.)*
- [x] Docs cập nhật theo các quyết định ở mục 8. *(`03`, `04`, `05`, `06`, `07`, `08`, `09`, `schema.sql`, `README.md`.)*

## 7. Rủi ro và cách giảm

| Rủi ro | Mức | Giảm thiểu |
|--------|-----|-----------|
| App Strava vẫn Single Player Mode → không thử được 2 người, không test `COPIED_ROUTE` thật | Cao | Xin capacity 10 ngay ở T2.0; `COPIED_ROUTE` vẫn có unit test |
| Chưa có app dev riêng kịp → chỉ 1 webhook subscription, chung quota | Trung bình | Đã chốt app dev riêng (mục 8 ý 5); trong lúc chờ, dev giả webhook bằng `POST` cục bộ |
| Backfill vượt 200 call/15 phút khi nhiều người tham gia cùng lúc | Trung bình | Chỉ fetch chi tiết khi cần; dừng ở 80% quota; cron chạy tiếp |
| `LATE_SYNC` loại oan hoạt động từ backfill | Thấp | Đã chốt `first_seen_at = start_at + elapsed_time` cho backfill (mục 8 ý 2) + test riêng |
| Ngưỡng chống gian lận loại nhầm người chạy nhanh | Trung bình | Chỉ luật cứng mới loại; ca test "người chạy nhanh thật"; hiệu chỉnh sau pilot |
| Hai webhook cùng user xử lý song song ghi đè nhau | Thấp | Chấm lại toàn bộ là idempotent; batch cuối cùng luôn phản ánh dữ liệu mới nhất; xét DO khi tranh chấp thật |
| CPU 10 ms/request (Free) khi chấm nhiều sự kiện trong 1 webhook | Thấp | Đo ở T2.3; `waitUntil` + I/O không tính CPU; vượt thì bật Workers Paid |
| Điều khoản Strava về lưu chỉ số dẫn xuất từ streams | Trung bình | `fetch_streams: "off"` mặc định trên prod (mục 8 ý 8); rà [05 §7](05-tich-hop-strava.md) rồi mới bật |

## 8. Quyết định đã chốt (2026-12-01)

Tất cả chốt theo phương án đề xuất; các tài liệu liên quan đã cập nhật cùng lúc.

1. **Tạo sự kiện/tham gia khi chưa có API — đã chốt:** script `pnpm event:create` / `pnpm event:join` (T2.0), validate `rules_json` bằng `rulesSchema` (T2.1). API tham gia ở Sprint 3, màn hình admin ở Sprint 4.
2. **`first_seen_at` của hoạt động từ backfill — đã chốt:** hoạt động phát hiện bởi backfill **khi kết nối lần đầu hoặc khi tham gia sự kiện** dùng `first_seen_at = start_at + elapsed_time_s` (coi như đồng bộ đúng hạn, không `LATE_SYNC` oan). Webhook giữ `min(event_time, lần đầu thấy)`; đối soát định kỳ (Sprint 4) dùng `now`. Ghi ở [04 §2](04-thiet-ke-du-lieu.md), [05 §6](05-tich-hop-strava.md), [06 §3](06-rule-engine.md).
3. **Lưu điểm rủi ro — đã chốt:** migration `0002_activity_risk.sql` thêm `activity_results.risk_score INTEGER NOT NULL DEFAULT 0`; cập nhật `docs/schema.sql` cùng commit (T2.3/T2.7). `check:schema` đổi sang so `docs/schema.sql` với **cấu trúc sau khi áp tất cả migration** (so `sqlite_master` của hai DB tạm) thay vì so văn bản với 0001.
4. **Mã lý do cho hệ số ngày — đã chốt:** mã thông tin `MULTIPLIER` (giá trị ở cột `multiplier`); nhãn hiển thị sinh từ ngày + hệ số ("Chủ nhật ×2"). Mockup đang dùng `SUNDAY_X2` → đổi khi làm UI Sprint 3. Ghi ở [06 §3](06-rule-engine.md).
5. **App Strava dev riêng — đã chốt:** tạo app dev bằng tài khoản Strava thứ hai (capacity, quota và webhook subscription riêng; callback domain `localhost`); app 302438 dành cho prod. Trong lúc chưa có app dev: thử webhook ở máy local bằng `POST` giả (payload chỉ có id, worker tự gọi API), **không** đăng ký subscription từ máy dev. Ghi ở [03 §6](03-kien-truc-ky-thuat.md).
6. **`STRAVA_SUBSCRIPTION_ID` — đã chốt:** biến `vars` (không phải secret), tuỳ chọn trong `envSchema`; thiếu → webhook nhận nhưng đánh dấu `ignored` và log cảnh báo. Ghi ở [03 §1](03-kien-truc-ky-thuat.md), [07 §2](07-api-spec.md).
7. **Kéo sớm từ Sprint 4 — đã chốt:** cron `*/5` xử lý lại `webhook_events` + chấm lại hằng đêm `0 17 * * *` (T2.12), và xử lý `athlete/update` `authorized=false` → xoá token + hoạt động, `status='revoked'` (T2.9). Đối soát 3h, chuyển trạng thái sự kiện tự động và `DELETE /api/me` vẫn ở Sprint 4. Ghi ở [08 §5](08-ke-hoach-trien-khai.md).
8. **Streams — đã chốt:** làm trong Sprint 2 nếu kịp (ưu tiên 2); thêm giá trị `"off"` cho `anti_cheat.fetch_streams` (`always | on_risk | off`), **mặc định `"off"` trên prod** cho tới khi rà xong điều khoản Strava về lưu chỉ số dẫn xuất. Khi tắt, `SPEED_IMPOSSIBLE` dùng `max_speed` từ detail (> 12 m/s) và `COPIED_ROUTE` chỉ dựa `polyline_hash` → `review`, không loại. Ghi ở [09 §4, §10](09-chong-gian-lan-va-truong-du-lieu.md).
9. **`pending_checks` — đã chốt:** không thêm giá trị mới cho `auto_status`; hoạt động chờ streams mang mã thông tin `PENDING_CHECKS` trong `reasons_json` (vẫn tính tạm, có thể bị rút lại). Ghi ở [09 §4](09-chong-gian-lan-va-truong-du-lieu.md), [06 §3](06-rule-engine.md).
10. **Phạm vi lưu hoạt động — đã chốt:** chỉ lưu hoạt động có `start_at` trong cửa sổ `[start_at, end_at]` của sự kiện chưa `finalized` mà user đang tham gia (`count_before_join` quyết định có tính trước `joined_at` hay không, không quyết định có lưu); webhook của hoạt động ngoài mọi cửa sổ → `ignored`. Ghi ở [04 §2](04-thiet-ke-du-lieu.md), [05 §6](05-tich-hop-strava.md).
11. **Webhook trả lỗi — đã chốt:** `/webhooks/strava` là ngoại lệ của khung lỗi chung: verify trả `{"hub.challenge": "…"}`, token sai → `403` rỗng, payload hợp lệ luôn `200` (kể cả `ignored`); chỉ payload sai định dạng → `400`. Ghi ở [07 §2](07-api-spec.md).
12. **Lưu tiến độ backfill dở (`backfill_jobs`) — đã chốt:** migration `0003_backfill_jobs.sql` thêm bảng `backfill_jobs` (1 dòng/`user_id`, lưu `after_ts`, `before_ts`, `next_page`, `pending_detail_ids_json`) để cả CLI `pnpm event:join` lẫn `waitUntil` đều phối hợp liền mạch với cron `*/5` khi chạm ngưỡng quota hoặc gặp lỗi mạng/5xx tạm thời. Ghi ở [04 §2](04-thiet-ke-du-lieu.md), `docs/schema.sql`.
13. **Secret trong path callback webhook — đã chốt (ý 13–16 bổ sung sau review lần 2, mục 10):** Worker secret `STRAVA_WEBHOOK_PATH_SECRET` (24–128 ký tự `[A-Za-z0-9_-]`); có → chỉ nhận `/webhooks/strava/<secret>`, sai path → `404` rỗng; thiếu (dev) → chỉ `/webhooks/strava`. CLI bắt buộc secret cho callback prod, che secret khi in; request log che đoạn secret. Payload sai/thiếu `subscription_id` **không ghi D1**. Khuyến nghị thêm Cloudflare rate limiting rule cho `/webhooks/*`. Ghi ở [03 §1](03-kien-truc-ky-thuat.md), [05 §3](05-tich-hop-strava.md), [07 §2](07-api-spec.md).
14. **Huỷ kết nối: xoá dữ liệu Strava + ẩn danh — đã chốt:** Strava API Policy §7.4 bắt xoá trong ≤ 30 ngày "all Strava Data and all Personal Data derived from Strava Data" của user. Cách làm (migration `0005_user_anonymize.sql`, `src/auth/anonymize.ts`): trong cùng một `db.batch` xoá token, backfill, `activity_changes`, `activities` (kéo theo `activity_results` mọi sự kiện), `sessions`, và ẩn danh `users` (tên/ảnh/giới tính → `NULL`, `display_name = "VĐV đã rời #id"`, `strava_athlete_id = -id`, `strava_athlete_hash = HMAC(ATHLETE_HASH_KEY, athlete id)`, `banned` giữ nguyên). `users.id` giữ → `user_event_stats` giải đã chốt không đổi hạng (BR-15), lệnh chặn và `audit_logs` còn nguyên. Đăng nhập lại → tìm theo hash, nối lại đúng `users.id` (không lách được lệnh chặn). Consent bản 2 (`CONSENT_VERSION = 2`) nêu điều khoản giữ kết quả ẩn danh; `users.consent_version` là bằng chứng thoả thuận (ngoại lệ §7.4); người đồng ý bản 1 được hỏi lại. Sau khi revoke admin chỉ còn xem được kết quả tổng giải đã chốt (ẩn danh) + quyết định đã ghi, không xem lại từng hoạt động. Sprint 3: BXH sự kiện chưa chốt nên ẩn VĐV `revoked` (stats về 0).
15. **Lease hàng đợi webhook — đã chốt:** migration `0004_webhook_lease.sql` thêm `webhook_events.locked_until`; `processWebhookEvent` nhận việc bằng `UPDATE … WHERE locked_until IS NULL OR locked_until <= now RETURNING id` (lease 120 s), nhả lease khi đổi trạng thái; cron `*/5` bỏ qua bản ghi đang có lease.
16. **Chỉ ghi khi kết quả đổi — đã chốt:** upsert `activity_results` có `WHERE` trong `DO UPDATE` (so mọi cột kết quả) → chấm lại không đổi gì ghi 0 dòng; `evaluated_at` = lần cuối kết quả thay đổi. `evaluateUser` trả `rowsWritten` (`meta.rows_written`) để theo dõi quota. Cron đêm dọn `webhook_events` > 30 ngày và chấm VĐV lâu chưa chấm nhất trước. Ghi ở [04 §4–5](04-thiet-ke-du-lieu.md).

## 9. Bàn giao sang Sprint 3

Khi Bước 2 xong, Sprint 3 (BXH & real-time) có sẵn: `rules_json` đã validate, `evaluate()` thuần có test, `activity_results` + `user_event_stats` luôn đúng sau mỗi thay đổi, webhook + cron + backfill + streams đã hoàn thiện, mã lý do có nhãn tiếng Việt. Việc đầu tiên của Sprint 3: hoàn tất các thao tác tay tồn từ T2.0/T2.13 (merge PR sau khi bật branch protection + `production-migrations`, đăng ký webhook prod, kiểm thử E2E hoạt động thật), tiếp theo xây API sự kiện/tham gia (thay script `event:join`), rồi leaderboard đọc `user_event_stats` theo `idx_stats_rank` (BR-12) và gọi `LeaderboardRoom` sau mỗi lần `evaluateUser` ([03 §2.2](03-kien-truc-ky-thuat.md)). Giao diện tham chiếu `mockup/` (bảng BXH, trang cá nhân với tiến độ + hoạt động + lý do).

## 10. Kết quả nghiệm thu & retro Sprint 2 (2026-12-01)

**Trạng thái:** Hoàn thành 100% các hạng mục kỹ thuật trong code (kể cả T2.11 Streams ưu tiên 2 và CLI `pnpm strava:webhook` của T2.13). `pnpm check` xanh toàn bộ (**406 Worker tests** trên 31 file + **26 web tests** trên 2 file; JS ban đầu giữ nguyên **148,19 / 150 KB gzip**; Worker bundle **185,15 KB gzip**). **Còn chờ thao tác tay hạ tầng (chuyển sang đầu Sprint 3):** chủ repo `ktmartech` bật branch protection `main` + environment `production-migrations` có reviewer để merge chuỗi PR (#2 → #17) và áp migration 0002–0005, roll 2 secret lộ ở Sprint 1, nâng capacity app Strava lên 10, đặt Worker secret `ATHLETE_HASH_KEY` + `STRAVA_WEBHOOK_PATH_SECRET` + deploy rồi chạy `pnpm strava:webhook -- create` trên app prod `302438` và thực hiện bài chạy E2E thật trên prod.

**Số call Strava & câu lệnh ghi D1 thực đo:**
- **Nhận webhook (`GET`/`POST /webhooks/strava`):** `0` call Strava, `1` lệnh ghi D1 (`webhook_events`).
- **Xử lý webhook (`processWebhookEvent`):**
  - `activity/create|update` (mặc định prod `fetch_streams: "off"`): **`1` call Strava** (`GET /activities/{id}`; + `1` `POST /oauth/token` chỉ khi access token còn `< 300s`); bật `fetch_streams` = **`2` call Strava** (`detail` + `streams` 8 khoá gộp 1 request cho hoạt động qua luật cứng; `1` call nếu bị loại bởi luật cứng).
  - `activity/delete`, `athlete/update` (`authorized="false"`), user lạ/đã `revoked`, hoặc sự kiện trùng: **`0` call Strava**.
- **Backfill 30 hoạt động (`20 Run + 10 Ride`, `per_page=100`):**
  - `DEFAULT_RULES` (`split_check.enabled = true`): **`22` call Strava** (`2` trang `GET /athlete/activities` [trang 1 + trang 2 rỗng] + `20` `GET /activities/{id}` cho 20 `Run`; **`0`** call chi tiết cho `Ride`).
  - Luật không cần detail (`split_check.enabled = false` & không đòi `device_name`): **`2` call Strava** cho cả 30 hoạt động.
- **Cron:** `*/5 * * * *` tốn **`0` call Strava** khi hàng đợi rỗng, tối đa **`25` call/lượt** khi có retry/backfill tồn; `0 17 * * *` (chấm lại 00:00 VN) tốn **`0` call Strava**.
- **Ghi D1 mỗi lần `evaluateUser`:** `3` câu lệnh SQL trong `1` `db.batch` cho VĐV có ≤ 7 hoạt động (`1` upsert `activity_results` theo lô 7 hàng/lệnh + `1` cleanup kết quả cũ + `1` upsert `user_event_stats`). **Đính chính (review lần 2):** D1 tính quota theo **dòng** ghi (kể cả dòng index), không theo câu lệnh. Con số cũ "< 1.000 dòng/ngày" sai: trước khi sửa, mỗi lần chấm ghi lại mọi dòng kết quả của VĐV (100 VĐV × 30 hoạt động → ~3.000 dòng chỉ riêng lượt chấm đêm, cộng webhook ≈ 7.500 dòng/ngày, vượt ngân sách 5.000 của rule 02). Sau khi sửa (mục 8 ý 16), thực đo: lần chấm đầu 2 hoạt động = **11 dòng**, chấm lại không đổi = **2 dòng** (chỉ `user_event_stats` + index). Ước tính mới: ~150 webhook × ~6 dòng + chấm đêm 100 VĐV × 2 dòng ≈ **1.100 dòng/ngày**; ~150 call Strava/ngày.

**Review T2.14 — lỗi phát hiện & đã sửa:**
1. `src/auth/oauth.ts`: bản `constantTimeEqual` nội bộ kiểm tra `a.length !== b.length` trả sớm (lộ độ dài) và trùng lặp → chuyển sang dùng chung `constantTimeEqual` băm Web Crypto SHA-256 hằng thời gian từ `src/auth/crypto.ts`.
2. `src/strava/backfill.ts`: lỗi `StravaApiError` 5xx/mạng sau khi hết retry đặt `backfill_jobs.status = 'failed'` khiến cron `*/5` không tự chạy tiếp khi Strava hồi phục → giữ `status = 'pending'` cho lỗi tạm thời (`upstreamStatus === 0` hoặc `>= 500`), chỉ đánh dấu `'failed'` với lỗi vĩnh viễn (`STRAVA_REAUTH_REQUIRED`, dữ liệu sai định dạng), bổ sung test hồi quy tại `test/backfill.test.ts`.
3. `src/strava/streams.ts` (phát hiện ở T2.11): nhịp tim leo dốc trong 2 phút khởi động đầu buổi làm giảm tương quan Pearson `hr_speed_corr` của người chạy thật → xét thêm cửa sổ sau khởi động (`>= 120s`) và độ trễ sinh lý `0/10/15/20/30s`.

**Review lần 2 (2026-12-01) — lỗi phát hiện & đã sửa** (mục 8 ý 13–16; sau sửa: **413 Worker tests** trên 31 file):

1. **Bổ sung sau review — ẩn danh khi revoke (mục 8 ý 14):** migration 0005, `ATHLETE_HASH_KEY`, consent bản 2; test `webhooks-process.test.ts` ca 4 + 9, `oauth.test.ts` (nối lại tài khoản), `me.test.ts` (consent theo phiên bản), `crypto.test.ts` (HMAC) → **420 Worker tests**.
1. **S1 — Đốt quota Strava qua webhook giả (bảo mật, cao):** payload không ký, ai biết `subscription_id` + athlete id có thể gửi hàng loạt `object_id` khác nhau → mỗi bản ghi 1 call `GET /activities/{id}`. Sửa: secret trong path callback (`STRAVA_WEBHOOK_PATH_SECRET`), sai → `404`; CLI bắt buộc secret cho prod và che khi in; log che path. Test: `webhooks-receive.test.ts` (3 ca mới), `strava-webhook-cli.test.ts` ca 1/1b.
2. **S2 — Sai `subscription_id` vẫn ghi D1:** đổi sang chỉ log + `200 ignored`, không `INSERT`.
3. **B1 — Xử lý trùng webhook giữa `waitUntil` và cron `*/5`:** thêm lease `locked_until` (migration 0004). Test: `webhooks-process.test.ts` ca 8, `cron.test.ts` ca 4.
4. **B2 — `updates.type` bị ghi ngược nghĩa thành `old_value`** (Strava gửi môn mới): bỏ nhánh này; `RETYPED` chỉ từ `diffActivity`.
5. **B3 — Chấm đêm hết 25 s thì phần còn lại bị bỏ:** xếp VĐV lâu chưa chấm nhất lên trước (`user_event_stats.updated_at`), tự bù ở đêm sau. Test: `cron.test.ts` ca 5.
6. **P1 — Ghi lại toàn bộ `activity_results` mỗi lần chấm:** upsert có điều kiện (xem số liệu thực đo ở trên). Test: `evaluate-user.test.ts`.
7. **P2 — `webhook_events` lớn mãi:** cron đêm xoá bản đã xong > 30 ngày. Test: `cron.test.ts` ca 5.
8. **S3 — Revoke xoá kết quả của sự kiện đã chốt:** chưa đổi code, chốt tạm ở mục 8 ý 14, chờ BTC xác nhận.

**Retro & rủi ro Sprint 3:**
- **Ước lượng:** toàn bộ T2.0–T2.14 (kể cả T2.11 ưu tiên 2) hoàn thành gọn trong ngày; điểm nghẽn duy nhất vẫn là các thao tác quản trị thủ công trên GitHub/Cloudflare/Strava.
- **Rủi ro Sprint 3 (BXH & real-time):**
  - **Bundle JS phía web đang sát trần (`148,19 / 150 KB gzip`):** các màn hình mới của Sprint 3 (Sự kiện, BXH cá nhân/đội/ngày, Trang cá nhân) **bắt buộc** tách `React.lazy` chunk riêng và chỉ import subpath từ `@shared/*` (không import `@shared/index`).
  - **Durable Object `LeaderboardRoom`:** phải dùng WebSocket Hibernation API (`ctx.acceptWebSocket` + `setWebSocketAutoResponse`) và debounce 2 giây khi nhận thông báo từ `evaluateUser` để 100 kết nối mở đồng thời không vượt hạn mức duration gói Free.
  - **Quyền riêng tư trên API BXH/nhật ký:** phải chiếu dữ liệu theo vai trò (`admin | owner | member`) bằng schema riêng phía server (rule 06/07), tuyệt đối không trả trường ẩn dưới dạng `null`.
