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

- [ ] `src/scoring/evaluate-user.ts`: `evaluateUser(db, eventId, userId, now)`: đọc event + `rules_json` (parse T2.1) + participant + activities + override → `evaluate()` → **một batch**: upsert `activity_results` theo mẫu giữ override [04 §4](04-thiet-ke-du-lieu.md), xoá kết quả của hoạt động không còn thuộc sự kiện, upsert `user_event_stats`.
- [ ] Migration `0002_activity_risk.sql` (`risk_score`) + cập nhật `docs/schema.sql`; viết lại `check:schema` so cấu trúc sau khi áp mọi migration (mục 8 ý 3).
- [ ] Không còn participant → xoá `activity_results` + `user_event_stats` của user trong sự kiện (ca 15).
- [ ] `evaluateUserAllEvents(db, userId, now)`: mọi sự kiện `running`/`grace` user tham gia (và `upcoming` để chuẩn bị). Sự kiện `finalized` **không** chấm lại (BR-15).
- **Rules:** 03, 05, 12 · **Skills:** `database-design`
- **Done khi** test D1: chạy hai lần → không đổi; override admin giữ nguyên; lỗi giữa batch không để lại kết quả nửa vời; sự kiện đã chốt không đổi; số câu lệnh/lần chấm được ghi lại (quota ghi D1).

### T2.8 — Webhook: nhận (0,5 ngày)

- [ ] `GET /webhooks/strava`: `hub.mode=subscribe` + `hub.verify_token` khớp `STRAVA_VERIFY_TOKEN` (so sánh hằng thời gian) → `200 {"hub.challenge": "..."}`; sai → 403.
- [ ] `envSchema` thêm `STRAVA_SUBSCRIPTION_ID` (tuỳ chọn, số nguyên dương).
- [ ] `POST /webhooks/strava`: zod payload; thiếu biến hoặc `subscription_id` ≠ `STRAVA_SUBSCRIPTION_ID` → 200 + `ignored` (không để Strava retry); `INSERT OR IGNORE` vào `webhook_events` (khoá UNIQUE chống trùng) → trả **200 ngay**, `ctx.waitUntil(processWebhookEvent(id))`.
- [ ] Không qua CSRF/session (đã loại `/webhooks/*`); giới hạn kích thước body; log chỉ `object_type/aspect/object_id`.
- **Rules:** 04, 06, 07 · **Skills:** `hono`, `api-security-best-practices`
- **Done khi** test: verify đúng/sai token; payload sai → 400; trùng sự kiện → 1 bản ghi; sai `subscription_id` → không xử lý; handler trả trước khi xử lý xong (đo bằng xử lý giả chậm).

### T2.9 — Webhook: xử lý (1 ngày)

- [ ] `src/webhooks/process.ts`: đọc bản ghi `pending`, tìm user theo `owner_id`; không phải user của hệ thống/đã revoke → `ignored`.
- [ ] `activity/create|update`: `getActivity` → kiểm `athlete.id == owner_id` → ngoài cửa sổ mọi sự kiện user tham gia → `ignored` (mục 8 ý 10) → map → batch (upsert + `activity_changes`) → `evaluateUserAllEvents`. 404/403 → xoá mềm → chấm lại. `update` có `updates.type` → ghi `activity_changes` (`RETYPED`).
- [ ] `activity/delete`: không gọi Strava, xoá mềm → chấm lại.
- [ ] `athlete/update` + `authorized="false"`: xoá `strava_tokens`, xoá cứng `activities` của user, `users.status='revoked'`, chấm lại các sự kiện liên quan (rule 03 §5, rule 04 §Tuân thủ).
- [ ] Lỗi: `RateLimitedError` → giữ `pending`; lỗi khác → `failed`, `attempts+1`, `last_error` (mã lỗi, **không** token/payload); `STRAVA_REAUTH_REQUIRED` → `ignored` + user cần kết nối lại.
- **Rules:** 03, 04, 08 · **Skills:** `error-handling-patterns`, `api-rate-limit-handler`
- **Done khi** test tích hợp (Strava giả): create → `activities` + `activity_results` + stats; update đổi Ride→Run → `RETYPED` rejected; delete → biến mất khỏi stats; deauthorize → không còn token/hoạt động, `revoked`; owner khác người → bỏ qua; 429 → `pending`; xử lý lại cùng sự kiện không nhân đôi.

### T2.10 — Backfill (0,5 ngày)

- [ ] Kích hoạt: sau đăng nhập lần đầu (`waitUntil` trong callback) và khi `event:join`. Phạm vi: từ `min(start_at)` của các sự kiện `upcoming/running/grace` user tham gia đến `now`.
- [ ] `listActivities` phân trang 100/trang → upsert bản tóm tắt; chỉ `getActivity` chi tiết cho môn hợp lệ và khi luật cần (`split_check.enabled`/anti-cheat).
- [ ] Quota: `isNearLimit` → dừng, phần còn lại để cron (T2.12); ghi tiến độ backfill để chạy tiếp.
- [ ] `first_seen_at = start_at + elapsed_time_s` cho hoạt động phát hiện bởi backfill lần đầu (mục 8 ý 2), không bị `LATE_SYNC` oan.
- **Rules:** 02, 04 · **Skills:** `api-rate-limit-handler`
- **Done khi** test: 3 trang → đủ hoạt động, dừng ở trang rỗng; gần quota → dừng và tiếp tục được; hoạt động cũ hợp lệ không bị `LATE_SYNC`; số call Strava cho 30 hoạt động được ghi lại.

### T2.11 — Streams & chỉ số chống gian lận (ưu tiên 2, 1 ngày)

- [ ] `src/strava/streams.ts`: `GET /activities/{id}/streams?keys=…&key_by_type=true` chỉ cho hoạt động đã qua luật cứng, theo `anti_cheat.fetch_streams` và quota [09 §4](09-chong-gian-lan-va-truong-du-lieu.md).
- [ ] Tính chỉ số [09 §3](09-chong-gian-lan-va-truong-du-lieu.md) (`peak_speed_60s`, `pct_time_over_x`, `speed_cv`, `cadence_zero_pct`, `gps_jump_count`, `stationary_pct`, `stream_hash`, HR dẫn xuất) → `metrics_json`, `streams_checked_at`; **bỏ luồng thô ngay**.
- [ ] Chấm lại sau khi có chỉ số.
- **Rules:** 07, 08 · **Skills:** `api-integration`, `performance-profiling`
- **Done khi** test với stream fixture: chỉ số đúng; không có mảng latlng/HR trong D1; hai stream giống hệt → cùng `stream_hash`; gần quota → bỏ qua theo luật. Dù xong hay chưa, prod để `fetch_streams: "off"` tới khi rà xong điều khoản Strava (mục 8 ý 8); chưa xong thì chuyển Sprint 3.

### T2.12 — Cron tối thiểu (0,25 ngày)

- [ ] `wrangler.jsonc` `triggers.crons`: `*/5 * * * *` xử lý lại `webhook_events` `pending`/`failed` (`attempts < 5`, lô ≤ 20, cũ nhất trước) + tiếp backfill dở; `0 17 * * *` (00:00 VN) chấm lại mọi user của sự kiện `running/grace`.
- [ ] `scheduled()` export cùng `fetch`; mỗi lần chạy có giới hạn thời gian và số call Strava.
- **Rules:** 02, 04 · **Skills:** `cloudflare-workers`
- **Done khi** test gọi `scheduled` trực tiếp: bản ghi `failed` được xử lý lại; quá 5 lần thì dừng; chấm lại hằng đêm không đổi kết quả đã đúng.

### T2.13 — Đăng ký webhook prod + E2E thật (0,5 ngày)

- [ ] Migration 0002 (`risk_score`) lên prod qua bước duyệt của `deploy.yml`.
- [ ] Script `pnpm strava:webhook -- list|create|delete` gọi `push_subscriptions` (đọc client id/secret từ biến môi trường của người chạy, **không** ghi ra file); đăng ký `callback_url=https://ltr.uprace.workers.dev/webhooks/strava`; lưu `STRAVA_SUBSCRIPTION_ID` vào `vars` của `wrangler.jsonc`. Chỉ đăng ký cho app prod 302438; app dev dùng `POST` giả hoặc subscription riêng của app dev.
- [ ] E2E: VĐV pilot chạy/đồng bộ thật → đo thời gian từ `event_time` đến `activity_results.evaluated_at`; sửa môn trên Strava → kết quả đổi; xoá → mất khỏi stats; tạo hoạt động nhập tay → `MANUAL`.
- [ ] Ghi số call Strava thực tế/hoạt động vào §10.
- **Rules:** 02, 04 · **Skills:** `cloudflare-workers-expert`
- **Done khi:** hoạt động thật xuất hiện trong D1 prod với trạng thái và lý do đúng **< 1 phút**; sửa/xoá phản ánh đúng; không lỗi trong `wrangler tail`.

### T2.14 — Nghiệm thu sprint (0,5 ngày)

- [ ] Chạy checklist mục 6, ghi kết quả + bằng chứng.
- [ ] Review tổng (`code-review-excellence`), đặc biệt tính thuần của `src/rules/*`, `db.batch`, xử lý lỗi webhook, dữ liệu nhạy cảm.
- [ ] Cập nhật docs theo mục 8 (06, 05, 09, 04, 03, schema.sql) và checklist go-live ([08 §7](08-ke-hoach-trien-khai.md)).
- [ ] Retro: ước lượng, quota thực tế, rủi ro Sprint 3 (BXH real-time, DO).
- **Skills:** `code-review-excellence`, `code-review-checklist`
- **Done khi:** toàn bộ mục 6 đạt; việc chưa xong đã chuyển rõ sang Sprint 3.

## 6. Nghiệm thu Sprint 2 (tổng)

**Chức năng**
- [ ] Hoạt động Strava thật của VĐV đã tham gia xuất hiện trong D1 prod với `auto_status`, `reasons_json`, `local_date`, `points_km` đúng trong **< 1 phút** sau khi đồng bộ.
- [ ] Sửa môn/khoảng cách trên Strava → kết quả cập nhật; xoá → biến khỏi stats; nhập tay → `MANUAL`.
- [ ] Chấm lại toàn bộ cho ra cùng kết quả (idempotent); override admin (ghi tay trong D1) không mất khi chấm lại.
- [ ] Huỷ kết nối trên Strava → token + hoạt động bị xoá, user `revoked`, stats cập nhật.
- [ ] Backfill khi tham gia muộn lấy đủ hoạt động trong cửa sổ sự kiện, không `LATE_SYNC` oan, không vượt quota.

**Chất lượng**
- [ ] `pnpm check` xanh cục bộ và trong CI.
- [ ] Rule engine: đủ 15 ca [06 §6](06-rule-engine.md) + 6 ca chống gian lận (rule 13), test được commit **trước** code; tên ca có mã BR.
- [ ] Test tích hợp webhook (create/update/delete/deauthorize/429/trùng) và backfill (phân trang, quota).
- [ ] `src/rules/*` không I/O, không `Date.now()`, không ngưỡng hard-code.

**Bảo mật & riêng tư**
- [ ] Webhook kiểm `verify_token` và `subscription_id`; không tin payload (luôn gọi lại API, kiểm `athlete.id`).
- [ ] D1 không có polyline, stream thô, HR theo thời gian; log không có token/tên hoạt động/payload.
- [ ] Xoá dữ liệu khi revoke hoạt động đúng (rule 04).

**Vận hành**
- [ ] Migration 0002 lên prod qua bước duyệt; `check:schema` mới bảo đảm `schema.sql` khớp cấu trúc sau mọi migration.
- [ ] Cron xử lý lại webhook lỗi; số call Strava/ngày ước tính và thực đo nằm trong ngân sách [03 §5](03-kien-truc-ky-thuat.md).
- [ ] Docs cập nhật theo các quyết định ở mục 8.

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

## 9. Bàn giao sang Sprint 3

Khi Bước 2 xong, Sprint 3 (BXH & real-time) có sẵn: `rules_json` đã validate, `evaluate()` thuần có test, `activity_results` + `user_event_stats` luôn đúng sau mỗi thay đổi, webhook + cron + backfill chạy trên prod, mã lý do có nhãn tiếng Việt. Việc đầu tiên của Sprint 3: API sự kiện/tham gia (thay script `event:join`), rồi leaderboard đọc `user_event_stats` theo `idx_stats_rank` (BR-12) và gọi `LeaderboardRoom` sau mỗi lần `evaluateUser` ([03 §2.2](03-kien-truc-ky-thuat.md)). Giao diện tham chiếu `mockup/` (bảng BXH, trang cá nhân với tiến độ + hoạt động + lý do).
