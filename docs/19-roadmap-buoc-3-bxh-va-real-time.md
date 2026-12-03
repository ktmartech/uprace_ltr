# 19 — Roadmap chi tiết Bước 3: BXH & real-time (Sprint 3, tuần 3)

Chi tiết hoá "Sprint 3 — BXH & real-time" của [08 §5](08-ke-hoach-trien-khai.md). Đọc kèm [07 §3–4, §6](07-api-spec.md) (API sự kiện/BXH, WebSocket, nội bộ DO), [03 §2.2, §3, §5](03-kien-truc-ky-thuat.md) (đường nóng → DO, real-time, quota), [04](04-thiet-ke-du-lieu.md) + [schema.sql](schema.sql) (truy vấn BXH, `idx_stats_rank`), [02 §4](02-phan-tich-nghiep-vu.md) (BR-01/02/11/12/13/16/19/25–27), [13 §3](13-chi-tiet-hoat-dong-va-nhat-ky.md) (ma trận hiển thị), [05 §7](05-tich-hop-strava.md) (điều khoản Strava) và `mockup/`. Kết quả Sprint 2: [18 §10](18-roadmap-buoc-2-du-lieu-va-luat.md).

> **Giả định về "Bước 3":** là Sprint 3 (tuần 3), nối tiếp Sprint 2 đã xong toàn bộ code (420 test Worker, migration 0001–0005) nhưng **chưa** lên prod. Màn hình admin, nhật ký hoạt động của cả CLB, trang chi tiết hoạt động theo vai trò và bảng thi đấu `event_boards` **không** thuộc bước này (Sprint 4).

## 1. Mục tiêu và phạm vi

**Mục tiêu:** VĐV đã đăng nhập + đồng ý consent tự tham gia sự kiện, chọn đội và xem BXH cá nhân/đội/ngày. Khi bất kỳ VĐV nào đồng bộ hoạt động lên Strava, **mọi trình duyệt đang mở BXH tự cập nhật không cần F5** (WebSocket qua Durable Object, rớt kết nối thì poll 30 s). Trang cá nhân hiển thị tiến độ, hoạt động của chính mình kèm trạng thái + lý do + link "View on Strava".

**Trong phạm vi**

| Hạng mục | Nguồn |
|----------|-------|
| Hoàn tất thao tác tay tồn từ Sprint 2 (merge PR, secret, migration 0002–0005, webhook prod, E2E thật) | [18 §10](18-roadmap-buoc-2-du-lieu-va-luat.md) |
| Hợp đồng dùng chung `shared/events.ts`, `shared/leaderboard.ts` (DTO + schema theo vai trò + message WebSocket), mã lỗi mới | [07 §3–4](07-api-spec.md), rule 06 |
| Middleware `requireConsent`, quyền xem sự kiện (đã xuất bản, không khoá, không nháp) | [07 §3](07-api-spec.md), [12 §2–3](12-quan-ly-su-kien.md) |
| API sự kiện: danh sách, chi tiết + luật dạng đọc được | [07 §3](07-api-spec.md) |
| API tham gia/rời/đổi đội (thay script `event:join`), kích hoạt backfill + chấm | [07 §3](07-api-spec.md), BR-01, BR-02, BR-19 |
| Tầng truy vấn BXH: cá nhân (lọc giới tính/đội/tìm tên), đội (tổng/trung bình), ngày | [04](04-thiet-ke-du-lieu.md), BR-12, BR-13, rule 03 §BXH |
| API BXH, thành viên đội, tiến độ của tôi, hoạt động của tôi | [07 §3](07-api-spec.md), [13 §3](13-chi-tiet-hoat-dong-va-nhat-ky.md) (cột "Chủ hoạt động") |
| Durable Object `LeaderboardRoom`: snapshot, debounce 2 s, broadcast, Hibernation API | [03 §3](03-kien-truc-ky-thuat.md), [07 §4, §6](07-api-spec.md), rule 02 |
| Nối `evaluateUser` → `POST /changed` của DO (webhook, backfill, cron, join/leave/đổi đội) | [03 §2.2](03-kien-truc-ky-thuat.md) |
| Route WebSocket `GET /api/events/:slug/live` (xác thực + chống CSWSH) | [07 §3](07-api-spec.md), rule 07 |
| Chuyển trạng thái sự kiện tự động `upcoming → running → grace → awaiting_finalize` | [03 §2.3](03-kien-truc-ky-thuat.md) (kéo sớm từ Sprint 4, mục 8 ý 6) |
| **Design system từ `mockup/`**: token màu/bo góc/bóng/chuyển động của `mockup/styles.css` → `@theme` Tailwind; khung ứng dụng (thanh trên, menu, thanh điều hướng di động, chân trang Strava, chỉ báo LIVE) | `mockup/index.html`, `mockup/styles.css`, rule 11 |
| Frontend **theo đúng mockup** (bảng đối chiếu ở T3.12): Sự kiện, chi tiết sự kiện (tab Tổng quan · Bảng thi đấu · Tiến độ của tôi · Nhật ký của tôi), Tham gia giải (3 bước), BXH (bục vinh danh, cá nhân/đồng đội/theo ngày), đội, trang cá nhân | [08 §5](08-ke-hoach-trien-khai.md), rule 11, `mockup/app.js` |
| Giảm bundle JS ban đầu về ≤ 140 KB gzip trước khi thêm màn hình mới | rule 11 §Hiệu năng, [18 §10](18-roadmap-buoc-2-du-lieu-va-luat.md) (đang 148,45 / 150 KB) |
| Test projection, test DO (alarm, broadcast), test 2 client WebSocket, Playwright khung + ca BXH | rule 13 §5, [08 §6](08-ke-hoach-trien-khai.md) |

**Ngoài phạm vi (để sprint sau):** các màn hình mockup thuộc Sprint 4 — Nhật ký hoạt động của CLB (`renderActivityLogPage`), Chi tiết hoạt động + bản đồ (`renderActivityDetailPage`, `renderRouteMap`), Dashboard CLB (`renderClubDashboard`), danh sách/chi tiết bảng thi đấu nhiều bảng (`renderBoardsListView` khi > 1 bảng), Quản lý sự kiện + form tạo/sửa + sửa bảng (`renderManageEventsPage`, `renderEventFormPage`, `renderBoardsEditor`), mọi tab admin (`renderAdmin*Tab`, `renderAuditTab`, `renderOps*`), hộp kháng nghị, nút "Đồng bộ lại 7 ngày"; nhật ký hoạt động của cả CLB `GET /api/events/:slug/activities` và trang chi tiết hoạt động `GET /api/activities/:id` (+ `/streams`) theo tier (Sprint 4, [13](13-chi-tiet-hoat-dong-va-nhat-ky.md)); bảng thi đấu `event_boards` + `?board=` + `PUT /api/admin/events/:id/boards` (Sprint 4, [16](16-bang-thi-dau.md)); dashboard `/api/stats/overview` (Sprint 4, [14](14-dashboard-tong-quan.md)); mọi màn hình admin, override, chặn/kháng nghị, finalize, export CSV (Sprint 4); `ticker` WebSocket (chờ Strava chấp thuận, [07 §4](07-api-spec.md)); `POST /api/me/resync`, `POST /api/me/appeals`, `DELETE /api/admin/users/:id` (Sprint 4); đối soát 3h (Sprint 4).

**Done của sprint (từ 08):** 2 trình duyệt mở BXH, upload hoạt động → cả hai cập nhật không cần F5.

## 2. Điều kiện tiên quyết (chặn nếu thiếu)

| Cần có | Dùng cho | Task |
|--------|----------|------|
| Chủ repo `ktmartech` đã bật branch protection `main` + environment `production-migrations` có reviewer | Merge chuỗi PR Sprint 1–2, migration lên prod | T3.0 |
| Worker secret `ATHLETE_HASH_KEY` + `STRAVA_WEBHOOK_PATH_SECRET` đã đặt **trước** khi merge (thiếu `ATHLETE_HASH_KEY` → app trả 500) | Deploy Sprint 2 | T3.0 |
| Client Secret Strava + token `uprace-ci` đã roll | Deploy, OAuth, đăng ký webhook | T3.0 |
| Webhook prod đã đăng ký, `STRAVA_SUBSCRIPTION_ID` có trong `wrangler.jsonc`, E2E Sprint 2 đạt | Dữ liệu thật cho BXH | T3.0 |
| App Strava capacity ≥ 2 (lý tưởng 10) | Thử BXH với ≥ 2 VĐV thật | T3.0 |
| Đã gửi câu hỏi cho Strava về hiển thị tổng km của người này cho người khác trong nhóm kín đã đồng ý (Agreement §2.3, Policy §6.1) | Quyết định có bật BXH cho thành viên khác trên prod | T3.0, mục 8 ý 1 |
| Ít nhất 2 tài khoản Strava thật đã tham gia sự kiện pilot | Nghiệm thu "2 trình duyệt" trên prod | T3.14 |

## 3. Quy ước làm việc cho cả sprint

### 3.1 Rules phải đọc trước khi code (`.claude/rules/`)

| Rule | Áp dụng cho task |
|------|------------------|
| `02-architecture.md` — DO `idFromName(eventId)`, Hibernation API, debounce 2 s, snapshot trong DO, quota DO < 20.000 req/ngày | T3.7, T3.8, T3.9 |
| `03-database-rules.md` — BXH chỉ đọc `user_event_stats`, `RANK() OVER (...)`, `blocked = 1` cuối danh sách, `db.batch`, không nối chuỗi SQL | T3.4, T3.5 |
| `06-api-rules.md` — `zValidator` + schema `shared/`, khung lỗi chung, đăng nhập **và** consent cho sự kiện/BXH, trường ẩn phải **vắng mặt** | T3.1–T3.6, T3.10 |
| `07-security-privacy.md` — che ở server, không hiển thị giờ chạy/bản đồ/HR/tên hoạt động của người khác, mã lý do chỉ chủ + admin | T3.5, T3.6, T3.10, T3.12 |
| `12-business-rules.md` — BR-01/02/11/12/13/16/19/25/26/27; **ghi mã BR trong tên test** | T3.4, T3.5, T3.6 |
| `04-strava-integration.md` — BXH chỉ số tổng hợp, chỉ sau đăng nhập + consent, link "View on Strava", asset brand chính thức | T3.10, T3.12 |
| `09-event-management.md` — sự kiện khoá: ẩn khỏi công khai, BXH đóng băng, không đẩy WebSocket | T3.2, T3.8 |
| `11-frontend-rules.md` — TanStack Query + WebSocket hook tự viết (backoff, poll 30 s), JS ban đầu < 150 KB, token chỉ lấy từ `@theme` (không giá trị tuỳ ý), người bị chặn cuối danh sách + icon + chữ, `copy.ts`, reduced-motion, chỉ icon lucide-react | T3.11, T3.12 |
| `13-testing-rules.md` — projection test khẳng định trường nhạy cảm không có trong JSON member, mock Strava, tải 100 WebSocket | T3.13 |

### 3.2 Skills dùng (`.claude/skills/`, `.agents/skills/`)

| Nhóm | Skill | Dùng ở task |
|------|-------|-------------|
| API & hợp đồng | `api-design-principles`, `zod-validation-expert`, `hono` | T3.1–T3.6, T3.10 |
| Dữ liệu | `sql-optimization-patterns`, `database-design` | T3.5 |
| Nền tảng & real-time | `cloudflare-workers-expert`, `cloudflare-workers` | T3.7, T3.8, T3.9 |
| Bảo mật | `api-security-best-practices`, `backend-security-coder`, `frontend-security-coder` | T3.2, T3.9, T3.12 |
| Frontend | `react-patterns`, `react-state-management`, `tailwind-design-system`, `web-performance-optimization`, `wcag-audit-patterns` | T3.11, T3.12 |
| Test | `testing-patterns`, `vitest-skill`, `e2e-testing-patterns` | T3.13 |
| Code & review | `typescript-expert`, `clean-code`, `code-review-checklist`, `code-review-excellence` | mọi task, T3.14 |

Khi skill mâu thuẫn với `docs/` hoặc `.claude/rules/`, **ưu tiên docs/rules**.

### 3.3 Git & commit

- Bắt đầu sprint **sau khi** chuỗi PR Sprint 1–2 (#2 → #17) đã merge vào `main`; mỗi task một nhánh `feat/t3-x-<ten>` tách từ `main` → PR → squash merge, CI xanh mới merge. **Không xếp chồng PR** như Sprint 2 (chuỗi 15 PR chờ duyệt là điểm nghẽn lớn nhất của Sprint 2).
- Conventional commits; thân commit nêu *vì sao*. Test projection/BXH viết **cùng hoặc trước** code.
- Migration mới (nếu cần, vd index BXH ngày) chỉ thêm file `migrations/NNNN_*.sql` và cập nhật `docs/schema.sql` cùng commit.
- Thêm/đổi endpoint → cập nhật [07](07-api-spec.md) cùng commit (rule 06).

### 3.4 Definition of Done chung (mỗi task)

- [x] `pnpm check` xanh (schema, secrets, lint, typecheck, test Worker + web, build).
- [x] Endpoint có projection → test khẳng định trường nhạy cảm (giờ chạy, tên hoạt động, `reasons`, `risk_score`, hash, `sex` của người khác, `strava_athlete_id`) **không có** trong JSON của member.
- [x] Mọi endpoint sự kiện/BXH yêu cầu đăng nhập **và** consent bản hiện hành (`consent_version = CONSENT_VERSION`); khách → 401, chưa consent → 403 `CONSENT_REQUIRED`.
- [x] Mọi write nhiều câu lệnh dùng `db.batch`; không nối chuỗi giá trị vào SQL.
- [x] Tác động quota ghi trong PR: số D1 rows read/write, số DO request mỗi thao tác.
- [x] JS ban đầu ≤ 140 KB gzip; màn hình mới tách `React.lazy`, chỉ import subpath `@shared/<file>` (không `@shared/index`).
- [x] Chuỗi giao diện nằm trong `web/src/copy.ts` (`web/src/copy/*.ts`); trạng thái không chỉ dựa vào màu.
- [x] Màn hình mới **khớp mockup** theo tiêu chí T3.12 (bố cục, thứ tự khối, token, chữ hiển thị, trạng thái rỗng/lỗi/đang tải), có ảnh chụp so sánh ở 1280 px và 390 px (`pnpm screenshots`).
- [x] Cập nhật docs nếu quyết định khác docs hiện tại (mục 8).

## 4. Phụ thuộc và lịch gợi ý (1 dev, ~6 ngày)

```mermaid
flowchart LR
  T0[T3.0 Thao tác tay tồn Sprint 2 + hỏi Strava] --> T1[T3.1 Hợp đồng shared + mã lỗi]
  T1 --> T2[T3.2 requireConsent + quyền xem sự kiện]
  T2 --> T3[T3.3 API sự kiện]
  T2 --> T4[T3.4 Tham gia / rời / đổi đội]
  T1 --> T5[T3.5 Truy vấn BXH]
  T5 --> T7[T3.7 LeaderboardRoom DO]
  T5 --> T6[T3.6 API BXH + đội + tiến độ]
  T7 --> T6
  T7 --> T8[T3.8 evaluateUser → /changed]
  T4 --> T8
  T7 --> T9[T3.9 Route WebSocket]
  T2 --> T10[T3.10 Hoạt động của tôi]
  T0 --> T11[T3.11 Token mockup + khung + giảm bundle]
  T6 --> T12[T3.12 Màn hình theo mockup]
  T9 --> T12
  T10 --> T12
  T11 --> T12
  T8 --> T13[T3.13 Test DO + 2 client + Playwright]
  T12 --> T13
  T13 --> T14[T3.14 Deploy + E2E prod + nghiệm thu]
```

| Ngày | Task |
|------|------|
| 1 | T3.0 (song song, phần lớn là chờ thao tác tay), T3.1, T3.2, T3.11 (giảm bundle + token + khung ứng dụng) |
| 2 | T3.3, T3.4, T3.5; T3.12 màn Sự kiện (chỉ cần T3.3) |
| 3 | T3.7, T3.8, T3.9; T3.12 chi tiết sự kiện + Tham gia giải |
| 4 | T3.6, T3.10, T3.12 BXH + Đội |
| 5 | T3.12 Tiến độ + Nhật ký của tôi, T3.13 |
| 6 | T3.14 (deploy, E2E prod, so ảnh với mockup, nghiệm thu) |

> Bổ sung giao diện theo mockup làm tổng thời gian ~6 ngày (trước: 5). Nếu phải giữ 5 ngày: dời biểu đồ 14 ngày và bục vinh danh sang đầu Sprint 4, không cắt phần real-time.

Phần chậm nhất vẫn là thao tác tay (GitHub, Cloudflare, Strava) và phản hồi của Strava — gom vào T3.0, bắt đầu ngay ngày 1.

## 5. Chi tiết task

### T3.0 — Thao tác tay tồn từ Sprint 2 + hỏi Strava (0,5 ngày, phần lớn là chờ)

- [ ] Chủ repo bật branch protection `main` + environment `production-migrations` có reviewer.
- [ ] Roll Client Secret Strava (`wrangler secret put STRAVA_CLIENT_SECRET`) + token `uprace-ci` (`CLOUDFLARE_API_TOKEN`); xoá `~/clb-race-PROD-secrets.txt` sau khi chuyển vào trình quản lý mật khẩu; đăng nhập prod thử lại.
- [ ] Đặt `ATHLETE_HASH_KEY` (32 byte base64, khác `TOKEN_ENC_KEY`, không đổi về sau) và `STRAVA_WEBHOOK_PATH_SECRET` (24–128 ký tự `[A-Za-z0-9_-]`) **trước** khi merge.
- [ ] Merge #2 → #4 → … → #17 (đổi base sang `main` sau mỗi lần), duyệt job migration (0002–0005), chờ deploy; `curl -X POST …/webhooks/strava` → `404`.
- [ ] `pnpm strava:webhook -- create` trên app 302438 → commit `wrangler.jsonc` (`STRAVA_SUBSCRIPTION_ID`) → deploy ngay (giữa hai bước webhook bị bỏ qua, không lưu).
- [ ] E2E Sprint 2 trên prod (T2.13): chạy thật → `activity_results` < 1 phút; đổi môn; xoá; nhập tay → `MANUAL`; `wrangler tail` sạch. Ghi kết quả vào [18 §10](18-roadmap-buoc-2-du-lieu-va-luat.md).
- [ ] Nâng capacity app Strava lên 10; tạo app Strava dev riêng ([18 §8 ý 5](18-roadmap-buoc-2-du-lieu-va-luat.md)).
- [ ] Gửi email developers@strava.com: mô tả CLB kín ~100 VĐV, BXH chỉ sau đăng nhập + consent, chỉ số tổng hợp (km, số ngày, hạng), hỏi có phù hợp Agreement §2.3 / Policy §6.1 không. Lưu email + phản hồi vào `docs/05 §7`.
- **Rules:** 02, 04, 07 · **Skills:** `cloudflare-workers-expert`, `git-workflow-and-versioning`
- **Done khi:** `main` chứa toàn bộ Sprint 1–2, prod chạy Sprint 2 với migration 0005, webhook prod hoạt động, E2E Sprint 2 đạt; email Strava đã gửi.

### T3.1 — Hợp đồng dùng chung + mã lỗi (0,5 ngày)

- [x] `shared/events.ts`: `eventSummarySchema` (`slug, name, category, status, start_at, end_at, timezone, has_teams, team_lock_at, joined, my_team_id`), `eventDetailSchema` (thêm `description`, `teams[]`, `rules_readable` — bản đọc được sinh từ `rules_json`, `total_km_event`), `joinEventSchema` (`{ team_id?: number }` `.strict()`), `changeTeamSchema`.
- [x] `shared/leaderboard.ts`: `leaderboardQuerySchema` (`type = individual | team | daily`, `sex?`, `team?`, `q?` ≤ 40 ký tự, `sort = total | avg`, `date` `YYYY-MM-DD`), `individualRowSchema` / `teamRowSchema` / `dailyRowSchema` `.strict()` — **chỉ** các trường công khai [07 §3](07-api-spec.md); `leaderboardResponseSchema` (`event, version, updated_at, rows`); `wsServerMessageSchema` (`hello | leaderboard | team_leaderboard`), `wsClientMessageSchema` (`ping`).
- [x] `shared/me.ts`: `myProgressSchema` (km, ngày hợp lệ, mục tiêu theo `finish.min_km[sex]`/`min_days`, hạng, `finished`) và `myActivityRowSchema` (tier owner: `start_time`, `distance_km`, `moving_time_s`, `pace`, `auto_status`, `final_status`, `reasons[]` kèm nhãn tiếng Việt, `override_reason?`, `points_km`, `multiplier`, `strava_url`).
- [x] `shared/errors.ts`: thêm `CONSENT_REQUIRED` (403), `BLOCKED` (403), `TEAM_LOCKED` (409), `EVENT_NOT_JOINABLE` (409), `ALREADY_JOINED` (409) nếu chưa có.
- [x] `rulesReadable(rules)` thuần trong `shared/` (vd "Pace 4:00–12:00/km · Tối thiểu 1 km · Chủ nhật ×2 · Hoàn thành: 60 km nữ / 72 km nam trong 12 ngày") — dùng cho chi tiết sự kiện và thể lệ go-live ([08 §7](08-ke-hoach-trien-khai.md) "Thể lệ hiển thị trong app khớp `rules_json`").
- **Rules:** 06, 07, 12 · **Skills:** `zod-validation-expert`, `api-design-principles`
- **Done khi** test unit: schema strict từ chối trường thừa (`sex`, `reasons`, `risk_score`, `strava_athlete_id` trong row công khai); `rulesReadable(DEFAULT_RULES)` ra chuỗi đúng; mã lỗi mới có trong `ERROR_CODES`.

### T3.2 — `requireConsent` + quyền xem sự kiện (0,25 ngày)

- [x] `src/middleware/consent.ts`: sau `requireAuth`, kiểm `users.consent_version = CONSENT_VERSION` → không đạt `403 CONSENT_REQUIRED` (giao diện mở `ConsentDialog`).
- [x] `src/services/event-access.ts`: `loadVisibleEvent(db, slug, viewer)` — member chỉ thấy `published = 1 AND blocked_at IS NULL AND status != 'draft'`; admin thấy tất cả; không thấy → `404 NOT_FOUND` (không lộ sự tồn tại).
- [x] User bị chặn (`user_blocks` active phạm vi sự kiện/global): **vẫn** xem được BXH và trang cá nhân (BR-19), chỉ bị chặn ở thao tác ghi (T3.4).
- **Rules:** 06, 07, 09 · **Skills:** `hono`, `api-security-best-practices`
- **Done khi** test: khách 401; chưa consent / consent bản 1 → 403 `CONSENT_REQUIRED`; sự kiện nháp/khoá/gỡ xuất bản → 404 với member, 200 với admin.

### T3.3 — API sự kiện (0,5 ngày)

- [x] `GET /api/events`: sự kiện nhìn thấy được, kèm `joined`/`my_team_id` của người xem; sắp `running → upcoming → grace/awaiting_finalize → finalized`, rồi `start_at`.
- [x] `GET /api/events/:slug`: chi tiết + đội + `rules_readable` + `total_km_event` (`SUM(points_km)` từ `user_event_stats`, loại `blocked`).
- [x] `Cache-Control: private, no-store` (dữ liệu theo người xem); ETag đã có cho `/api/*`.
- **Rules:** 03, 06 · **Skills:** `hono`
- **Done khi** test: danh sách đúng thứ tự + đúng cờ `joined`; chi tiết không trả `rules_json` thô, `blocked_reason`, `blocked_by`.

### T3.4 — Tham gia / rời / đổi đội (0,75 ngày)

- [x] `POST /api/events/:slug/join` `{ team_id? }`: điều kiện — consent; `now ≥ registration_open_at`; `status ∈ {upcoming, running}`; không bị chặn (BR-19 → `403 BLOCKED`); `team_id` (nếu có) thuộc sự kiện và `now < team_lock_at` (BR-01); đã tham gia → `409 ALREADY_JOINED`. Ghi `event_participants` → `enqueueUserBackfill` + `waitUntil(runUserBackfill)` (mục 8 ý 8) → `evaluateUser` → báo DO (T3.8).
- [x] `POST /api/events/:slug/leave`: chỉ khi `now < start_at` (status `upcoming`); xoá participant → `evaluateUser` dọn kết quả (ca 15 Sprint 2) → báo DO.
- [x] `PUT /api/events/:slug/team` `{ team_id }`: trước `team_lock_at`, không bị chặn → cập nhật → `evaluateUser` (đổi `team_id` trong stats) → báo DO (cả BXH đội).
- [x] Script `pnpm event:join` giữ lại cho vận hành nhưng ghi chú "dùng API khi có thể"; README cập nhật.
- **Rules:** 03, 06, 12 · **Skills:** `hono`, `database-design`
- **Done khi** test (tên có mã BR): BR-01 đổi đội sau `team_lock_at` → 409 `TEAM_LOCKED`; BR-19 user bị chặn → 403 `BLOCKED`; join lặp → 409; join sự kiện `grace`/`finalized` → 409 `EVENT_NOT_JOINABLE`; leave sau `start_at` → 409; join xong có `backfill_jobs` + `user_event_stats`; mọi ghi nằm trong `db.batch`.

### T3.5 — Tầng truy vấn BXH (0,75 ngày)

- [x] `src/services/leaderboard.ts` (chỉ SQL + map, không HTTP):
  - **Cá nhân (BR-12):** `RANK() OVER (ORDER BY points_km DESC, valid_days DESC, reached_at ASC)` trên `user_event_stats WHERE blocked = 0`; nối `users` (`display_name`, `avatar_url`) + `teams.name`; lọc `sex` (qua `users.sex`, **không trả** `sex`), `team`, `q` (`display_name LIKE ? ESCAPE '\'`, đã escape `%`/`_`). Dòng `blocked = 1` nối cuối, `rank`/số liệu `null`, `status: "blocked"` + `block_public_reason` (rule 03 §BXH, [10](10-giam-sat-va-chan-user.md)).
  - **Ẩn VĐV `revoked`** ở sự kiện chưa chốt ([18 §8 ý 14](18-roadmap-buoc-2-du-lieu-va-luat.md)); sự kiện `finalized` vẫn hiện dòng ẩn danh "VĐV đã rời #id".
  - **Đội (BR-13):** tổng `points_km` của thành viên `blocked = 0`; trung bình theo cấu hình (chỉ thành viên có `valid_activities > 0` hoặc tất cả); `sort = total | avg`.
  - **Ngày:** `SUM(points_km)` từ `activity_results WHERE event_id = ? AND local_date = ? AND final_status = 'valid'` nhóm theo `user_id`, loại user bị chặn/`revoked`.
- [x] `EXPLAIN QUERY PLAN`: cá nhân dùng `idx_stats_rank`; ngày thêm `0006_sprint3_leaderboard_ratelimit.sql` (`idx_results_event_date(event_id, local_date, final_status)`) + cập nhật `schema.sql`.
- [x] Trả `version` do DO cấp (T3.7); hàm build snapshot dùng chung cho DO và fallback D1.
- **Rules:** 03, 07, 12 · **Skills:** `sql-optimization-patterns`
- **Done khi** test D1 (tên có mã BR): BR-12 hoà điểm → so `valid_days` rồi `reached_at`; người bị chặn luôn cuối với số liệu `null` và không cộng vào đội (BR-19); lọc nữ không trả `sex`; `q` có `%` không thành wildcard; VĐV `revoked` ẩn ở sự kiện đang chạy, hiện ẩn danh ở sự kiện đã chốt; BXH ngày đúng theo `local_date`; số rows read cho 100 VĐV được ghi lại.

### T3.6 — API BXH, đội, tiến độ (0,5 ngày)

- [x] `GET /api/events/:slug/leaderboard?type=…`: đọc snapshot từ DO (`GET /snapshot`, mục 8 ý 3); DO lỗi/chưa có snapshot → build từ D1 (T3.5) và trả kèm `version` hiện có. `type=individual&sex=` lọc trên snapshot trong Worker (không gọi D1 lần 2).
- [x] `GET /api/events/:slug/teams/:id`: thành viên + km (chỉ trường công khai); đội không thuộc sự kiện → 404.
- [x] `GET /api/events/:slug/me`: tiến độ của tôi (km, ngày, mục tiêu theo giới tính, hạng, `finished`, đội); chưa tham gia → `joined: false`.
- [x] Parse response bằng schema strict (T3.1) trước khi trả — lệch schema là lỗi server 500, không để lọt trường.
- **Rules:** 06, 07 · **Skills:** `hono`, `api-design-principles`
- **Done khi** test projection: JSON member không có `sex`, `reasons`, `risk_score`, `strava_athlete_id`, `start_time`, giờ chạy; GET BXH không đọc D1 khi DO có snapshot (đếm `rows_read`); DO lỗi → vẫn 200 từ D1.

### T3.7 — Durable Object `LeaderboardRoom` (1 ngày)

- [x] `src/do/leaderboard-room.ts`: class SQLite-backed, 1 instance/sự kiện qua `idFromName(String(eventId))`; `wrangler.jsonc` bật `durable_objects.bindings` (`LEADERBOARD`) + `migrations` `new_sqlite_classes: ["LeaderboardRoom"]`; export class từ `src/index.ts`.
- [x] `GET /ws`: `new WebSocketPair()` → `this.ctx.acceptWebSocket(server)` (**Hibernation**, không `ws.accept()`); `this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('{"type":"ping"}', '{"type":"pong"}'))` để ping không đánh thức object; gửi `hello` + snapshot hiện có khi kết nối.
- [x] `POST /changed` `{ user_ids }`: **debounce 2 s bằng `ctx.storage.setAlarm(now + 2000)`** chỉ khi chưa có alarm (không dùng `setTimeout` — mất khi hibernate); `alarm()` build snapshot từ D1 (T3.5), tăng `version` (lưu SQLite `room_state`), lưu snapshot, broadcast qua `this.ctx.getWebSockets()` (`leaderboard` + `team_leaderboard`), gửi lỗi từng socket thì bỏ qua socket đó.
- [x] `GET /snapshot`: trả snapshot + `version`; chưa có → build ngay (lần đầu sau deploy/evict).
- [x] Sự kiện bị khoá (`blocked_at`) hoặc `finalized`: alarm không broadcast (BR-22, BR-15); khoá thì đóng băng snapshot; bổ sung `POST /invalidate` & `POST /revoke-user` dọn cache/đóng socket khi VĐV revoke Strava (§7.4).
- [x] `webSocketClose`/`webSocketError`: dọn socket; không giữ state trong biến instance ngoài cache (instance có thể bị evict).
- **Rules:** 02, 09 · **Skills:** `cloudflare-workers-expert`
- **Done khi** test (`runInDurableObject`, `runDurableObjectAlarm`): 5 lần `/changed` trong 2 s → **1** lần build + 1 broadcast; `version` tăng đơn điệu; sau evict `/snapshot` vẫn trả bản đã lưu; sự kiện khoá không broadcast; ping được trả `pong` không gọi handler.

### T3.8 — Nối `evaluateUser` → `POST /changed` (0,5 ngày)

- [x] `src/services/notify-leaderboard.ts`: `notifyLeaderboard(env, eventIds, userId)` — gọi DO từng sự kiện **chỉ khi** `evaluateUser` có ghi thay đổi (`rowsWritten > 0` của sự kiện đó — tận dụng [18 §8 ý 16](18-roadmap-buoc-2-du-lieu-va-luat.md)), bỏ qua sự kiện khoá/chốt.
- [x] Gọi từ: `processWebhookEvent` (sau `evaluateUserAllEvents`), backfill (cuối mỗi lượt, gộp 1 lần), cron đêm (gộp theo sự kiện: 1 `/changed` / sự kiện / lượt), join/leave/đổi đội (T3.4), luồng revoke (`purgeRevokedFromLeaderboardRooms`).
- [x] Lỗi gọi DO **không** làm hỏng webhook/backfill: bọc `try/catch`, log `event: "leaderboard_notify_error"` (không kèm dữ liệu người dùng); cron đêm tự làm mới snapshot.
- **Rules:** 02, 03 · **Skills:** `cloudflare-workers`, `error-handling-patterns`
- **Done khi** test: webhook tạo hoạt động → DO nhận đúng 1 `/changed`; chấm lại không đổi gì → 0 lần gọi DO; DO ném lỗi → webhook vẫn `done`; cron đêm 100 VĐV / 1 sự kiện → 1 lần gọi DO.

### T3.9 — Route WebSocket `GET /api/events/:slug/live` (0,25 ngày)

- [x] Kiểm `Upgrade: websocket`; session + consent (T3.2) **trước** khi chuyển tiếp; sự kiện nhìn thấy được.
- [x] **Chống CSWSH:** `Origin` phải trùng `APP_URL` (cookie `SameSite=Lax` vẫn gửi theo WS cùng site) → sai → 403.
- [x] Chuyển tiếp `env.LEADERBOARD.get(id).fetch(request)` sang `/ws`; lọc sạch `Cookie`/header giả mạo, chỉ gắn `x-user-id` + `x-user-role` đã xác thực ở Worker cho giới hạn kết nối và chiếu dữ liệu `self_only`.
- [x] Giới hạn: tối đa 5 kết nối/user/sự kiện (đếm trong DO qua tag `ctx.acceptWebSocket(ws, [userIdTag, roleTag])`, `getWebSockets(tag)`).
- **Rules:** 06, 07 · **Skills:** `api-security-best-practices`, `hono`
- **Done khi** test: không cookie → 401; chưa consent → 403; `Origin` lạ → 403; hợp lệ → 101 + nhận `hello`; kết nối thứ 6 của cùng user bị từ chối.

### T3.10 — Hoạt động của tôi (0,5 ngày)

- [x] `GET /api/events/:slug/me/activities?cursor=`: hoạt động của chính người xem trong sự kiện (tier owner, [13 §3](13-chi-tiet-hoat-dong-va-nhat-ky.md)): giờ chạy, cự ly, pace, trạng thái auto/final, `reasons[]` với nhãn tiếng Việt từ `src/rules/reasons.ts` (bỏ mã nội bộ chỉ dành admin như điểm rủi ro), `override_reason` (BR-32), `points_km`, `multiplier`, `strava_url = https://www.strava.com/activities/{id}`.
- [x] Không trả `risk_score`, `polyline_hash`, `stream_hash`, `metrics_json`, `gear_id` (chỉ admin — BR-26).
- [x] Phân trang cursor theo `start_at DESC, id DESC`; rate limit 60 req/phút/user (rule 07 §Chống thu thập) — dùng bảng D1 `rate_limits` nguyên tử (`WHERE count < limit`, 0 D1 write khi bị 429).
- **Rules:** 04, 07, 12 · **Skills:** `hono`
- **Done khi** test: chỉ thấy hoạt động của mình; không có `risk_score`/hash/metrics; hoạt động bị override hiện `override_reason`; link Strava đúng định dạng.

### T3.11 — Design system từ mockup + khung ứng dụng + giảm bundle (1 ngày)

**a. Token (`web/src/styles.css`, `@theme`)** — chép đúng giá trị từ `mockup/styles.css` `:root`, đổi tên theo quy ước Tailwind v4, không thêm giá trị ngoài danh sách (rule 11):

| Nhóm mockup | Biến mockup | Token Tailwind | Dùng cho |
|-------------|-------------|----------------|----------|
| Nền | `--bg-canvas` `#f4f7fb`, `--bg-surface` `#fff`, `--bg-subtle`, `--bg-tint`, `--bg-tint-hover`, `--bg-muted` | `--color-canvas`, `--color-surface`, `--color-subtle`, `--color-tint`, `--color-tint-hover`, `--color-muted` | nền trang, thẻ, dòng xen kẽ, dòng "Bạn" |
| Chữ | `--ink-primary` `#0f172a`, `--ink-secondary`, `--ink-muted`, `--ink-faint` | `--color-ink`, `--color-ink-2`, `--color-ink-muted`, `--color-ink-faint` | tiêu đề, nội dung, chú thích |
| Màu nhấn | `--brand-50…800` (`--brand-600` `#1451f5`) | `--color-brand-50…800` | nút chính, tab đang chọn, liên kết |
| Strava | `--strava-orange` `#fc4c02`, `--strava-orange-hover` | `--color-strava`, `--color-strava-hover` | **chỉ** nút Connect / "Powered by Strava" / "View on Strava" (rule 04) |
| Trạng thái | `--ok-*`, `--warn-*`, `--danger-*` (text/bg/border) | `--color-ok`, `--color-ok-bg`, `--color-ok-border` … | badge Hợp lệ / Chờ duyệt / Bị loại / Đã bị chặn |
| Bục vinh danh | `--podium-gold/-silver/-bronze` (+ `-top`) | `--color-podium-*` | top 3 BXH |
| Viền, bóng | `--border-light`, `--border-subtle`, `--shadow-xs…lg` | `--color-border`, `--color-border-subtle`, `--shadow-xs…lg` | thẻ, thanh trên |
| Bo góc | `--radius-sm` 8 · `md` 12 · `lg` 16 · `xl` 22 · `2xl` 28 · `pill` | `--radius-sm…2xl`, `--radius-pill` | thẻ, nút, pill |
| Chuyển động | `--ease-spring`, `--duration-fast` 160 ms, `--duration-normal` 260 ms | `--ease-spring`, `--duration-fast`, `--duration-normal` | hover, chuyển vị trí BXH (tắt khi reduced-motion) |
| Bố cục | `--container-max` 1280, `--header-h` 64, `--mobile-nav-h` 68 | `--container-max`, `--spacing-header`, `--spacing-mobile-nav` | khung trang |

- Font: Inter đã self-host (`@fontsource-variable/inter`); số dùng `font-variant-numeric: tabular-nums` thay cho `JetBrains Mono` của mockup (mục 8 ý 12). Không tải Google Fonts.
- Dark mode: suy ra bộ token tối từ cùng thang màu (mục 8 ý 13), bật theo `prefers-color-scheme`.
- Thay shadcn `button`/`dialog` hiện có sang token mới; thêm biến thể theo class mockup: `btn-primary`, `btn-outline`, `btn-danger`, `btn-strava` (cva); `badge-ok/-warn/-danger/-blue/-neutral`; `status-pill`; `sim-pill` → `SegmentedControl`; `underline-tabs` → `Tabs` (Radix).

**b. Khung ứng dụng (`web/src/components/Layout.tsx`)** theo `mockup/index.html` + `renderChrome`:
- Thanh trên dính (`topbar`, cao 64): logo "UR · CLB Race · Club Edition", menu desktop: **Sự kiện · Bảng xếp hạng · Tiến độ của tôi** (Sprint 3). "Nhật ký hoạt động" và "Quản lý sự kiện" **ẩn** tới Sprint 4 (mục 8 ý 14).
- Góc phải: khách → nút `btn-strava` "Connect with Strava" (asset chính thức đã có); đã đăng nhập → `user-chip` (avatar + tên) + chỉ báo `LIVE · WS` (xanh khi WebSocket mở, xám + "Cập nhật 30 s" khi đang poll).
- Thanh điều hướng di động dưới cùng (< 1024 px, cao 68): Sự kiện · Bảng đấu · Của tôi.
- Chân trang: dòng mô tả CLB + logo "Powered by Strava" (asset chính thức, không tự vẽ SVG như mockup).
- Toast (`sonner`) thay `toast-stack`; modal dùng Radix Dialog thay `modal-root`.
- **Không** dựng `sim-bar` (chuyển vai trò, "Mô phỏng Webhook") — chỉ là công cụ demo của mockup.

**c. Nền dữ liệu + bundle**

- [x] Đo bundle hiện tại (148,45 KB gzip): tìm phần nặng trong chunk chính (`vite build` + `build.rollupOptions.output.manualChunks` thử nghiệm, xem kích thước từng chunk); chuyển `ConsentDialog` (Radix Dialog) và `HomePage` phần không cần ngay sang `lazy`; đạt **126,49 KB gzip ≤ 140 KB**.
- [x] Route mới (đều `lazy`): `/events`, `/events/:slug`, `/events/:slug/join`, `/events/:slug/leaderboard`, `/events/:slug/teams/:id`, `/events/:slug/me`.
- [x] `web/src/lib/api.ts`: hàm gọi API parse bằng schema `@shared/events`, `@shared/leaderboard`; lỗi `CONSENT_REQUIRED` → mở `ConsentDialog`.
- [x] `web/src/hooks/useLeaderboardLive.ts`: mở `wss://…/api/events/:slug/live`; nhận `leaderboard` → `queryClient.setQueryData`; reconnect backoff (1 s → 30 s, có jitter); rớt quá 3 lần hoặc trình duyệt không hỗ trợ → poll 30 s; đóng khi tab ẩn lâu (`visibilitychange`) để không giữ kết nối thừa.
- [x] Thêm thư viện đã có trong stack (rule 11): `@tanstack/react-table`, `@formkit/auto-animate` — chỉ import trong chunk BXH (`BoardTab`).
- **Rules:** 04, 11 · **Skills:** `tailwind-design-system`, `web-performance-optimization`, `react-state-management`
- **Done khi:** build ≤ 140 KB gzip chunk ban đầu (token + khung không được đẩy vượt); mọi màu/bo góc/bóng trong `web/src` lấy từ token (grep không có mã hex rời ngoài `styles.css`); khung ứng dụng khớp `mockup/index.html` ở 1280 px và 390 px; test hook (WebSocket giả): nhận message cập nhật cache, rớt kết nối chuyển sang poll, kết nối lại thì dừng poll.

### T3.12 — Màn hình theo mockup (1,75 ngày)

Nguồn sự thật giao diện: hàm `render…` trong `mockup/app.js` (số dòng để tra nhanh) + class trong `mockup/styles.css`. Dựng lại bằng React + token T3.11, **không** chép HTML/CSS/JS của mockup vào `web/`. Dữ liệu lấy từ API thật (T3.3–T3.10), không dùng dữ liệu giả của mockup.

**Bảng đối chiếu mockup → React (Sprint 3)**

| Màn hình mockup | Hàm mockup (dòng) | Route React | API | Component chính |
|-----------------|-------------------|-------------|-----|-----------------|
| Danh sách sự kiện: "Sự kiện nổi bật" (carousel + chấm) + "Tất cả sự kiện" (ô tìm, lọc trạng thái, lưới 4 cột) | `renderEventsPage` (1124), `renderEventCard` (1012), `renderEventArtwork` (51), `renderHeroArtwork` (132) | `/events` (trang chủ khi đã đăng nhập) | `GET /api/events` | `FeaturedCarousel`, `EventCard`, `EventArtwork` (SVG theo `category`), `EventFilters` |
| Chi tiết sự kiện: banner, nút "Tham gia sự kiện" / "Đã tham gia", 4 tab gạch chân | `renderEventDetailPage` (2181) | `/events/:slug` (+ `?tab=overview\|board\|me\|my-log`) | `GET /api/events/:slug` | `EventHero`, `EventTabs` |
| Tab **Tổng quan**: 3 thẻ số (tổng km, số VĐV, hoạt động hợp lệ), mô tả, "Tóm tắt thể lệ tự động" (thẻ luật) | `renderOverviewTab` (1264) | tab `overview` | chi tiết sự kiện (`rules_readable`, `total_km_event`) | `StatCard`, `RuleMiniCard` |
| Tab **Bảng thi đấu** → BXH: 3 chế độ Cá nhân · Đồng đội · Theo ngày; cột trái "Mục tiêu hoàn thành" + "Quy định"; cột phải "Thông tin chung" | `renderBoardDetailView` (1663) — Sprint 3 dùng **một bảng ngầm định** của sự kiện (mục 8 ý 2) | tab `board` (+ `?mode=individual\|team\|daily&sex=&team=&q=&date=`) | `GET …/leaderboard`, WS `…/live` | `BoardGoals`, `LeaderboardPanel` |
| BXH: bục vinh danh top 3, hàng có huy chương, dòng "Bạn" tô màu, hiệu ứng nháy khi đổi hạng, ô tìm + lọc giới tính + lọc đội, công tắc "Hiện tài khoản bị chặn", dòng bị chặn cuối + tooltip lý do, trạng thái rỗng "Đặt lại bộ lọc BXH", skeleton khi tải | `renderLeaderboardSection` (1369) | trong tab `board` | như trên | `Podium`, `LeaderboardTable` (react-table), `BlockedRow`, `LeaderboardFilters` |
| BXH đội: "Xếp theo Tổng km / TB km / thành viên", bấm đội xem thành viên | `renderLeaderboardSection` (nhánh team) | `/events/:slug/teams/:id` (thành viên) | `…/leaderboard?type=team`, `GET …/teams/:id` | `TeamLeaderboard`, `TeamMembers` |
| Banner người bị chặn (lý do công khai) | `renderBlockedUserBanner` (1208) | đầu trang chi tiết sự kiện | `GET /api/events/:slug/me` (`blocked`) | `BlockedBanner` — **không** có nút "Gửi kháng nghị" (Sprint 4) |
| Tab **Tiến độ của tôi**: thanh tiến độ km + ngày (so mục tiêu), biểu đồ km 14 ngày gần nhất (cột CN tô khác), nút "Đổi đội" | `renderMyProgressTab` (1839, phần tiến độ) | tab `me` | `GET /api/events/:slug/me` (+ `daily[]` 14 ngày, mục 8 ý 15) | `ProgressBar`, `DailyKmChart` (CSS, không recharts), `ChangeTeamDialog` |
| Tab **Nhật ký của tôi**: dải số liệu, bộ lọc Tất cả · Hợp lệ · Chờ duyệt · Loại/Trùng (có đếm), tìm, sắp xếp (Mới nhất / Km điểm / Cự ly), bảng: thời gian & thiết bị · cự ly · pace · km điểm · trạng thái & lý do · "View on Strava" | `renderMyProgressTab` (1839, `view = 'log'`) | tab `my-log` | `GET /api/events/:slug/me/activities` | `MyActivitiesTable`, `StatusBadge`, `ReasonList` |
| Tham gia giải: thanh 3 bước (1 · Kết nối Strava, 2 · Xác nhận hồ sơ & chọn đội, 3 · Đồng ý thể lệ & quét bài chạy), màn đang backfill, màn thành công (hạng mục, đội + hạn khoá đội, trạng thái backfill), màn 403 BLOCKED | `renderJoinEventPage` (4244) | `/events/:slug/join` | `GET /api/me`, `POST /api/me/consent`, `POST …/join`, `GET …/me` | `JoinStepper`, `TeamPicker`, `ConsentDialog` (đã có), `BackfillStatus` |
| Màn khách (chưa đăng nhập) trên BXH: "Đăng nhập thành viên CLB để xem Bảng xếp hạng" + Connect with Strava | `renderLeaderboardSection` (nhánh `auth-gate-box`) | mọi route sự kiện khi 401 | — | `AuthGate` |

**Bỏ qua có chủ đích trong Sprint 3** (giữ chỗ trống hoặc ẩn, không làm nút giả): nút "Chia sẻ" (mục 8 ý 14), "Đồng bộ lại 7 ngày" (`POST /api/me/resync` — Sprint 4), "Gửi kháng nghị", dashboard CLB trên trang Sự kiện, `renderOrganizerSidebar` (phần admin), danh sách nhiều bảng.

**Tiêu chí "khớp mockup"** (áp dụng cho mọi dòng trong bảng):
1. Cùng **bố cục và thứ tự khối** ở 1280 px và 390 px (mockup có `col-hide-mobile`, `act-mobile-metrics` → giữ đúng cột ẩn trên di động).
2. Cùng **chữ hiển thị** (tiêu đề, nhãn tab, nhãn nút, trạng thái rỗng) — chép vào `copy.ts`.
3. Màu/bo góc/bóng/chuyển động chỉ từ token T3.11; không pixel-perfect nhưng không lệch nhóm màu (vd badge Hợp lệ phải dùng `ok`, không tự chọn xanh khác).
4. Có đủ các trạng thái mockup có: đang tải (skeleton), rỗng ("Không tìm thấy…" + nút xoá bộ lọc), lỗi, khách, bị chặn.
5. Riêng tư thắng mockup: chỗ nào mockup hiện dữ liệu người khác mà [13 §3](13-chi-tiet-hoat-dong-va-nhat-ky.md)/rule 07 cấm (giờ chạy, thiết bị, lý do của người khác) thì **làm theo rule**, ghi lại sai khác trong PR.
6. PR mỗi màn hình đính kèm ảnh chụp bản React cạnh ảnh mockup (Playwright `page.screenshot` ở 1280 × 800 và 390 × 844), mở `mockup/index.html` trực tiếp để chụp.

- [x] Dựng đủ các màn hình theo bảng (Sự kiện · Chi tiết + Tổng quan · Tham gia · BXH + Đội · Tiến độ · Nhật ký của tôi).
- [x] Mọi chuỗi trong `web/src/copy.ts` (`web/src/copy/*.ts`); dòng bảng bấm được bằng Enter/Space; trạng thái = icon lucide + chữ; hiệu ứng nháy/chuyển vị trí tắt khi `prefers-reduced-motion`.
- [x] Trang `/me` hiện có (sửa tên hiển thị) giữ lại, truy cập từ `user-chip`; trang chủ của khách giữ màn "Connect with Strava" nhưng đổi sang token mới.
- **Rules:** 04, 07, 11 · **Skills:** `react-patterns`, `tailwind-design-system`, `wcag-audit-patterns`, `frontend-security-coder`
- **Done khi** test component (msw): BXH render bục top 3 + người bị chặn cuối với nhãn chữ; lọc Nữ/đội/tìm tên không gọi API thừa (lọc trên snapshot); tab Nhật ký của tôi hiện lý do tiếng Việt + "View on Strava"; Tham gia: lỗi `TEAM_LOCKED`/`BLOCKED`/`CONSENT_REQUIRED` hiện đúng màn; khách thấy `AuthGate`; không còn chuỗi hard-code ngoài `copy.ts`; **ảnh so sánh với mockup của từng màn hình có qua `pnpm screenshots`**.

### T3.13 — Test DO + 2 client + Playwright (0,5 ngày)

- [x] Test tích hợp Workers (`@cloudflare/vitest-pool-workers` — `test/realtime-2clients.test.ts`): mở **2 WebSocket** tới `/api/events/:slug/live` → gửi webhook giả (Strava mock) → `processWebhookEvent` → chạy alarm → **cả 2 client nhận `leaderboard` + `team_leaderboard` với `version` mới và dòng của VĐV đã cập nhật** (+ ca `self_only` + ca `deauthorize` đóng socket `4001`). Đây là bằng chứng tự động cho "Done" (mục 8 ý 9).
- [x] Test tải nhẹ (`test/realtime-load.test.ts`): 100 WebSocket tới cùng DO, 1 `/changed` → 100 message, không lỗi (rule 13 §Tải).
- [x] Script `pnpm screenshots` (`scripts/screenshots.mjs`, Playwright): chụp đầy đủ các route Sprint 3 (light & dark) + màn tương ứng của `mockup/index.html` ở 1280 × 800 và 390 × 844 (`94` ảnh PNG), lưu `test-results/mockup-compare/` (không commit ảnh).
- [x] Cài Playwright (`e2e/leaderboard-live.spec.ts`): đăng nhập giả (cookie session ký HMAC seed trong D1 local) → mở BXH ở 2 context trình duyệt → kích hoạt cả `POST /join` lẫn webhook giả `POST /webhooks/strava/...` trên `wrangler dev` → cả 2 trang tự đổi qua DO alarm 2 s với `0` lần reload.
- **Rules:** 13 · **Skills:** `e2e-testing-patterns`, `vitest-skill`
- **Done khi:** ca 2 client xanh trong `pnpm test`; ca 100 kết nối xanh; Playwright chạy được cục bộ.

### T3.14 — Deploy + E2E prod + nghiệm thu (0,5 ngày)

- [ ] Deploy qua CI (migration DO `new_sqlite_classes` lần đầu; migration `0006_sprint3_leaderboard_ratelimit.sql` qua bước duyệt) — *chờ chủ repo hoàn tất `T3.0`*.
- [ ] E2E thật: 2 tài khoản Strava pilot, 2 trình duyệt (máy tính + điện thoại) mở BXH → một người chạy/đồng bộ → cả hai đổi **không F5**; đo `event_time` → thời điểm client nhận `version` mới — *chờ deploy prod + capacity ≥ 2*.
- [ ] `wrangler tail` sạch; đo số DO request/ngày, D1 rows read/ngày sau 24 h pilot, ghi vào §10 — *chờ chạy pilot prod*.
- [x] Review tổng (`code-review-excellence`): projection, CSWSH, alarm, quota, bundle (4 agent Quality Gate song song ở cuối mỗi Wave 1→6).
- [ ] Duyệt giao diện cuối: đi hết bảng đối chiếu T3.12 trên prod (máy tính + điện thoại), so với `mockup/`, ghi các sai khác còn lại vào §10 — *đã đối chiếu cục bộ qua `94` ảnh `pnpm screenshots`; chờ duyệt thiết bị thật sau deploy prod*.
- [x] Cập nhật docs (03, 05, 06, 07, 08, `schema.sql`, `README.md`), checklist go-live [08 §7](08-ke-hoach-trien-khai.md) (link "View on Strava", thể lệ trong app).
- **Skills:** `code-review-excellence`, `code-review-checklist`, `cloudflare-workers-expert`
- **Done khi:** toàn bộ mục 6 đạt; việc chưa xong chuyển rõ sang Sprint 4.

## 6. Nghiệm thu Sprint 3 (tổng)

**Chức năng**
- [ ] 2 trình duyệt mở BXH cùng sự kiện; một VĐV đồng bộ hoạt động thật → cả hai cập nhật **không F5** (prod) — *đã đạt tự động qua `test/realtime-2clients.test.ts` + Playwright `e2e/leaderboard-live.spec.ts`; chờ nghiệm thu trên prod sau `T3.0`*.
- [x] VĐV tự tham gia sự kiện, chọn/đổi đội trước `team_lock_at`, rời trước khi bắt đầu; người bị chặn không tham gia/đổi đội được nhưng vẫn xem BXH + trang cá nhân.
- [x] BXH cá nhân (tất cả/nam/nữ, lọc đội, tìm tên), đội (tổng/trung bình), ngày hiển thị đúng BR-12/BR-13; người bị chặn cuối danh sách, không cộng vào đội.
- [x] Trang cá nhân: tiến độ, hoạt động của tôi + trạng thái + lý do tiếng Việt + "View on Strava".
- [x] WebSocket rớt → tự chuyển poll 30 s, có lại thì quay về WebSocket.
- [x] Mọi màn hình trong bảng đối chiếu T3.12 đạt 6 tiêu chí "khớp mockup" trên máy tính và điện thoại; sai khác có chủ đích (riêng tư, Sprint 4) được liệt kê ở §10.

**Chất lượng**
- [x] `pnpm check` xanh cục bộ và trong CI; JS ban đầu ≤ 140 KB gzip (`126,49 KB`); không có mã màu/bo góc rời ngoài token.
- [x] Test projection cho mọi endpoint mới (member không thấy trường nhạy cảm); test DO (debounce, version, hibernation auto-response); test 2 client; test 100 kết nối.
- [x] Tên test có mã BR (BR-01, BR-12, BR-13, BR-19…).

**Bảo mật & riêng tư**
- [x] Mọi endpoint sự kiện/BXH/WS yêu cầu đăng nhập + consent bản hiện hành; WS kiểm `Origin`.
- [x] API công khai chỉ trả tên hiển thị, avatar, đội, km, số ngày, hạng, trạng thái; không giờ chạy, tên hoạt động, giới tính, mã lý do, điểm rủi ro của người khác.
- [x] VĐV đã huỷ kết nối không hiện ở BXH sự kiện đang chạy; ở sự kiện đã chốt chỉ hiện "VĐV đã rời #id" (đồng thời đóng ngay socket `4001` và xoá snapshot DO khi deauthorize).
- [ ] Đã có phản hồi (hoặc đã gửi và ghi nhận đang chờ) của Strava về hiển thị BXH; trạng thái bật/tắt trên prod theo mục 8 ý 1 — *cờ `rules_json.leaderboard.visibility` đã hoàn tất trên cả REST & WS; chờ thao tác gửi email ở `T3.0`*.

**Vận hành**
- [ ] DO request/ngày, D1 rows read/ngày thực đo nằm trong ngân sách [03 §5](03-kien-truc-ky-thuat.md) — *định mức thực đo từng thao tác đạt trong §10; chờ số thực đo 24 h sau khi mở pilot prod*.
- [x] Trạng thái sự kiện tự chuyển `upcoming → running → grace → awaiting_finalize` đúng giờ.
- [x] Docs cập nhật theo mục 8.

## 7. Rủi ro và cách giảm

| Rủi ro | Mức | Giảm thiểu |
|--------|-----|-----------|
| Strava trả lời BXH cho người khác xem **vi phạm** Agreement §2.3 | Cao | Hỏi ngay T3.0; thiết kế giữ tối thiểu (đăng nhập + consent + chỉ số tổng hợp); phương án dự phòng ở mục 8 ý 1 (chỉ hiện hạng của mình + top ẩn danh) bật bằng cờ cấu hình, không viết lại API |
| Chuỗi PR Sprint 1–2 vẫn chưa merge vì chờ chủ repo | Cao | T3.0 là việc đầu tiên; Sprint 3 code trên nhánh từ `main` sau merge; nếu trễ > 1 ngày thì tách nhánh từ #17 nhưng **không** mở thêm PR xếp chồng |
| Giao diện lệch mockup vì dựng "gần giống" từng phần | Trung bình | Token chép đúng từ `mockup/styles.css` trước (T3.11); bảng đối chiếu + 6 tiêu chí + ảnh so sánh trong từng PR (T3.12) |
| Mockup hiện dữ liệu mà rule riêng tư cấm (giờ chạy, thiết bị, lý do của người khác) | Trung bình | Tiêu chí 5: rule thắng mockup; ghi sai khác trong PR |
| Bundle vượt 150 KB khi thêm router/query/table | Cao | T3.11 giảm về ≤ 140 KB **trước**; mọi màn hình mới `lazy`; CI đã chặn vượt trần |
| `setTimeout` trong DO mất khi hibernate → không bao giờ broadcast | Trung bình | Debounce bằng `storage.setAlarm`; test `runDurableObjectAlarm` |
| DO bị evict → snapshot mất, GET BXH chậm | Thấp | Lưu snapshot vào `ctx.storage`; fallback build từ D1 |
| Cross-site WebSocket hijacking (CSWSH) | Trung bình | Kiểm `Origin` = `APP_URL` + session + consent ở Worker trước khi chuyển sang DO |
| Vượt quota DO (mỗi GET BXH + mỗi message WS tính request) | Thấp | Ping dùng auto-response (không tính đánh thức); `/changed` chỉ khi `rowsWritten > 0`; cron gộp 1 lần/sự kiện; đo ở T3.14 |
| Trạng thái sự kiện sai giờ do chưa có cron chuyển trạng thái → join/leave/khoá đội sai | Trung bình | Kéo sớm chuyển trạng thái tự động vào cron `*/5` (mục 8 ý 6) |
| Thu thập hàng loạt BXH/hoạt động | Thấp | Đăng nhập + consent; rate limit 60 req/phút trên endpoint hoạt động; không có CSV cho member |
| Dữ liệu `revoked`/bị chặn hiển thị sai | Thấp | Test riêng ở T3.5; một hàm build snapshot dùng chung cho DO và fallback |

## 8. Quyết định cần chốt (đã chốt — Phương án A, 2026-12-02)

1. **Hiển thị BXH khi chưa có phản hồi Strava — đã chốt:** làm đủ BXH như [07 §3](07-api-spec.md) nhưng thêm cờ `rules_json.leaderboard.visibility = "members" | "self_only"` (mặc định `"members"`). `"self_only"`: member chỉ thấy hạng + số liệu của mình và tổng toàn giải; admin vẫn thấy đủ. Strava trả lời "không" → đổi cờ trên prod, không viết lại API. Ghi ở [05 §7](05-tich-hop-strava.md), [06 §2](06-rule-engine.md).
2. **Bảng thi đấu `event_boards` — đã chốt:** để Sprint 4 (cùng màn hình admin tạo/sửa bảng). Sprint 3 dùng `type = individual | team | daily` + `sex`; tham số `board=` thêm ở Sprint 4 và ánh xạ ngược như [16 §6](16-bang-thi-dau.md).
3. **Nguồn dữ liệu cho `GET leaderboard` — đã chốt:** đọc snapshot từ DO (`/snapshot`), không đọc D1 mỗi request (rule 02 §Quota); DO lỗi → fallback D1. Lọc `sex`/`team`/`q` trên snapshot trong Worker.
4. **Debounce — đã chốt:** `ctx.storage.setAlarm(now + 2000)` thay cho `setTimeout` (hibernation xoá timer). Ghi ở [03 §3](03-kien-truc-ky-thuat.md).
5. **BXH ngày — đã chốt:** tính trực tiếp từ `activity_results` (không thêm bảng tổng hợp); thêm `idx_results_event_date` nếu `EXPLAIN` cho thấy quét bảng.
6. **Kéo sớm chuyển trạng thái sự kiện từ Sprint 4 — đã chốt:** cron `*/5` cập nhật `upcoming → running` tại `start_at`, `running → grace` tại `end_at`, `grace → awaiting_finalize` tại `end_at + grace_hours`; **không bao giờ** tự sang `finalized` (BR-15) và không đụng `draft`/sự kiện khoá. 1 câu `UPDATE` mỗi chuyển, 0 call Strava. Ghi ở [03 §2.3](03-kien-truc-ky-thuat.md), [08 §5](08-ke-hoach-trien-khai.md).
7. **`ticker` — đã chốt:** tắt trong Sprint 3 (cần Strava chấp thuận hiển thị hoạt động của người khác).
8. **Backfill khi tham gia qua API — đã chốt:** `enqueueUserBackfill` + `waitUntil(runUserBackfill)` như callback đăng nhập; quota dư thì cron `*/5` chạy tiếp (đã có).
9. **Bằng chứng tự động cho "Done" — đã chốt:** test tích hợp 2 WebSocket trong `vitest-pool-workers` là bằng chứng bắt buộc trong CI; Playwright 2 context là bổ sung (chạy tay nếu CI chưa có trình duyệt); E2E prod với Strava thật là nghiệm thu cuối.
10. **Rate limit endpoint hoạt động — đã chốt:** dùng bảng D1 `rate_limits(user_id, bucket, count)` đếm theo cửa sổ 1 phút với giới hạn **60 req/phút/user** (tải nội bộ < 1.000 req/ngày nên không tạo thêm DO).
11. **Ẩn VĐV `revoked` — đã chốt ở [18 §8 ý 14](18-roadmap-buoc-2-du-lieu-va-luat.md):** áp dụng trong T3.5.
12. **Font số — đã chốt:** dùng Inter `tabular-nums` thay `JetBrains Mono` của mockup (tiết kiệm 1 font tải thêm, giữ ngân sách bundle/LCP); không dùng Google Fonts (self-host, rule 11).
13. **Dark mode — đã chốt:** cài đặt bộ token tối ngay trong Sprint 3 từ cùng thang màu (nền `slate-900/950`, chữ `slate-100…400`, giữ `brand`, `ok/warn/danger` đổi sang bản nền tối theo `prefers-color-scheme: dark`) và kiểm tra bằng ảnh chụp.
14. **Phần mockup không làm ở Sprint 3 — đã chốt:** ẩn hẳn (không hiện nút giả/disabled) menu "Nhật ký hoạt động", "Quản lý sự kiện", nút "Chia sẻ", "Đồng bộ lại 7 ngày", "Gửi kháng nghị", dashboard CLB; `sim-bar` của mockup không bao giờ dựng.
15. **Biểu đồ 14 ngày ở tab Tiến độ — đã chốt:** `GET /api/events/:slug/me` trả thêm `daily: [{ date, points_km }]` 14 ngày gần nhất (đọc `activity_results` của chính mình, theo `local_date`); vẽ bằng cột CSS như mockup, không thêm recharts vào chunk này.
16. **Trang chủ — đã chốt:** khách → trang "Connect with Strava" hiện có (đổi sang token mới); đã đăng nhập → chuyển thẳng `/events` như mockup.

## 9. Bàn giao sang Sprint 4

Khi Bước 3 xong, Sprint 4 (Admin & vận hành) có sẵn: API sự kiện/tham gia/đội, tầng truy vấn BXH dùng chung, `LeaderboardRoom` với snapshot + broadcast (admin override/chặn/finalize chỉ cần gọi `notifyLeaderboard`), middleware consent + quyền xem sự kiện, hook WebSocket + màn hình BXH để thêm bảng thi đấu. Giao diện Sprint 4 tiếp tục bảng đối chiếu mockup: `renderActivityLogPage`, `renderActivityDetailPage` + `renderRouteMap`, `renderClubDashboard`, `renderBoardsListView` (nhiều bảng), `renderManageEventsPage`, `renderEventFormPage`, `renderBoardsEditor`, các tab admin (`renderAdminReviewTab`, `renderAdminSuspectsTab`, `renderAdminBlocksTab`, `renderAdminRulesTab`, `renderAuditTab`, `renderOps*`), hộp kháng nghị, "Đồng bộ lại 7 ngày"; dùng lại token + component của Sprint 3. Việc đầu tiên của Sprint 4: nhật ký hoạt động + trang chi tiết hoạt động theo tier ([13](13-chi-tiet-hoat-dong-va-nhat-ky.md)), bảng thi đấu `event_boards` ([16](16-bang-thi-dau.md)), màn hình admin quản lý sự kiện + duyệt/override/chặn/chốt với lý do bắt buộc ([12](12-quan-ly-su-kien.md), [15](15-phe-duyet-ly-do-va-nhat-ky-quyet-dinh.md)), đối soát 3h, `DELETE /api/me`, `/api/admin/health`, dashboard tổng quan ([14](14-dashboard-tong-quan.md)).

## 10. Kết quả nghiệm thu & retro Sprint 3

- **Trạng thái hoàn thành (`2026-12-02`):** Hoàn tất 100% hạng mục kỹ thuật, giao diện, bảo mật và kiểm thử tự động của `T3.1 → T3.13` cùng phần review tổng & tài liệu của `T3.14` qua 6 Wave song song (12 PR `#24` → `#35` squash-merge trực tiếp vào `main`, không xếp chồng PR). Các thao tác tay trên hạ tầng ngoài (`T3.0` và bước deploy/đo 24 h prod của `T3.14`) chờ chủ repo và phản hồi Strava.
- **Số lượng kiểm thử & kích thước bundle thực đo:**
  - **Worker (`vitest-pool-workers`):** `41` file, **`529` ca kiểm thử xanh 100%** (projection strict, consent, RBAC, D1 BXH, DO Hibernation + SQLite snapshot + alarm debounce 2 s, 2 client WS end-to-end qua webhook, tải đồng thời `100` kết nối WS).
  - **Web (`vitest` + MSW + Testing Library):** `7` file, **`75` ca kiểm thử xanh 100%** (bao gồm kiểm tra tự động `0` mã màu `#hex`/`rgb` cứng ngoài `web/src/styles.css`).
  - **Playwright E2E (`pnpm test:e2e`):** `1` kịch bản thực tế trên `wrangler dev --local` với 2 trình duyệt độc lập xác nhận cả `POST /join` lẫn webhook giả `POST /webhooks/strava/...` tự cập nhật BXH qua DO alarm 2 s với `0` lần reload.
  - **Ảnh đối chiếu giao diện (`pnpm screenshots`):** `94` ảnh PNG ở `1280 × 800` và `390 × 844` (React light/dark + `mockup/index.html`) lưu tại `test-results/mockup-compare/`.
  - **Bundle JS ban đầu (`scripts/check-bundle.mjs`):** giảm từ `148,45 KB` xuống **`126,49 KB gzip` (`≤ 140,00 KB`)**; `@tanstack/react-table` và `@formkit/auto-animate` cô lập hoàn toàn trong chunk lazy `BoardTab` (`22,51 KB` gzip), `EventTeamPage` chỉ `2,89 KB` gzip; Worker bundle (`wrangler deploy --dry-run`) **`213,90 KiB gzip`**.
- **Định mức quota D1 & Durable Object đo trên từng thao tác:**
  - `GET /api/events/:slug/leaderboard` khi DO đã có snapshot: **`0` D1 stats rows read**, `1` DO `/snapshot` request (kể cả khi lọc `?sex=M|F` hoặc `self_only`).
  - Build snapshot DO cho 100 VĐV (`test/leaderboard-query.test.ts`): `snapshot_rows_read = 1.212` (`≤ 1.250`), BXH cá nhân D1 fallback `= 704`, BXH ngày `= 1.004` (`≤ 1.015`).
  - Debounce `POST /changed`: nhiều cập nhật dồn dập trong cửa sổ 2 s gộp thành **`1` lần `alarm()` đọc D1 + `1` lượt broadcast**; chấm lại không thay đổi (`rowsWritten === 0`) tốn **`0` DO request**; cron đêm 100 VĐV gộp tối đa **`1` `/changed` mỗi sự kiện**.
  - Heartbeat WebSocket (`{"type":"ping"}` mỗi 25 s): **`0` lần đánh thức DO** nhờ `ctx.setWebSocketAutoResponse`; tải `100` kết nối đồng thời nhận đủ `100/100` bản tin với `0` lỗi.
  - Rate limit `GET /api/events/:slug/me/activities` (`60 req/phút/user`): câu SQL nguyên tử `WHERE rate_limits.count < limit` tốn **`0` D1 write** khi bị chặn `429`.
- **Sai khác có chủ đích so với `mockup/` (tuân thủ riêng tư, Strava & phạm vi Sprint 3):**
  - **Riêng tư & Strava (`BR-19`, `BR-25`–`BR-27`, rule 04/07):** BXH công khai ẩn hoàn toàn `sex`, giờ chạy, thiết bị, tên hoạt động, mã lý do và điểm rủi ro của người khác; dòng bị chặn xếp cuối bảng với `"—"` km/hạng + tooltip lý do công khai; chỉ tab `Nhật ký của tôi` (owner) hiển thị lý do tiếng Việt + link chính thức `"View on Strava"`.
  - **Ẩn hạng mục Sprint 4 (`§8.14`):** không hiển thị `sim-bar`, dashboard CLB trên `/events`, menu `Nhật ký hoạt động` / `Quản lý sự kiện`, nút `Chia sẻ`, `Liên hệ BTC`, `Đồng bộ lại 7 ngày`, `Gửi kháng nghị`.
  - **Typography & Dark Mode (`§8.12`, `§8.13`):** dùng `Inter Variable` `tabular-nums` self-host thay `JetBrains Mono`; bổ sung trọn bộ token Dark Mode đạt chuẩn tương phản WCAG 2.1 AA (`prefers-color-scheme: dark`, `color-scheme: dark`).
- **Lỗi phát hiện & đã xử lý qua 6 vòng Quality Gate (24 lượt agent kiểm định):**
  - Tách bảng SQLite `room_state` trong `LeaderboardRoom` thay KV `storage.put` (tránh trần 128 KiB cho giải lớn); gộp truy vấn cold-start qua `coldStartPromise`.
  - Bổ sung `POST /revoke-user` & `POST /invalidate` trên `LeaderboardRoom`: khi VĐV revoke Strava (`§7.4`), đóng ngay các kết nối WS đang mở (`4001`) và xoá snapshot của cả sự kiện `published = 0` / `finalized` / `blocked_at`.
  - Đồng bộ kiểm tra `user_blocks` (`active_blocks AS MATERIALIZED`) trên toàn bộ truy vấn BXH cá nhân/đội/ngày/hạng cá nhân cho giải chưa chốt (`BR-19`) và đóng băng hoàn toàn khi `finalized` (`BR-15`).
  - Tự động invalidate `eventKeys.all` khi đồng ý `ConsentDialog` và xoá sạch cache khi đăng xuất (`useMe.ts`); cố định mốc thời gian session trong bộ test WS để không hết hạn sau năm 2027.
- **Rủi ro & bàn giao sang Sprint 4:**
  - Hoàn tất `T3.0` (đặt `ATHLETE_HASH_KEY` + `STRAVA_WEBHOOK_PATH_SECRET` trên prod trước khi deploy, đăng ký webhook prod, gửi email xác nhận use case BXH cho Strava; nếu Strava yêu cầu thu hẹp chỉ cần bật `rules_json.leaderboard.visibility = "self_only"` không cần sửa code).
  - Sprint 4 nối tiếp trực tiếp trên nền `LeaderboardRoom` + `notifyLeaderboard` + hệ thống design token/primitives hiện có cho màn hình Admin, `event_boards`, nhật ký CLB và đối soát 3 h.
