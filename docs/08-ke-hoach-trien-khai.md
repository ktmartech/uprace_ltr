# 08 — Kế hoạch triển khai

## 1. Stack

| Lớp | Lựa chọn | Lý do |
|-----|---------|-------|
| Runtime | Cloudflare Workers (TypeScript) | Serverless, free tier rộng |
| Router | Hono | Nhẹ, chuẩn cho Workers |
| DB | D1 + migrations của wrangler | SQL quen thuộc |
| Truy vấn | SQL thuần qua `env.DB.prepare` (hoặc Drizzle nếu thích) | Ít phụ thuộc |
| Validate | zod | Luật sự kiện, body API |
| Real-time | Durable Object + WebSocket Hibernation | |
| Frontend | React + Vite + TanStack Query + Tailwind, serve bằng Workers Static Assets | |
| Test | Vitest + `@cloudflare/vitest-pool-workers` | Chạy test trong runtime Workers, có D1 thật cục bộ |

## 2. Cấu trúc repo đề xuất

```
TOOL_UPRACE/
├─ docs/                      # bộ tài liệu này
├─ migrations/0001_init.sql   # copy từ docs/schema.sql
├─ src/
│  ├─ index.ts                # Hono app + export default { fetch, scheduled } + export DO
│  ├─ env.ts                  # kiểu Env (DB, LEADERBOARD, secrets)
│  ├─ auth/                   # oauth.ts, session.ts, crypto.ts (AES-GCM)
│  ├─ strava/                 # client.ts (fetch + refresh + rate header), mapper.ts, webhook.ts
│  ├─ rules/                  # schema.ts (zod), evaluate.ts (hàm thuần), reasons.ts
│  ├─ services/               # sync.ts (fetch+upsert), scoring.ts (evaluateUser → D1 batch), leaderboard.ts
│  ├─ do/LeaderboardRoom.ts
│  ├─ routes/                 # me.ts, events.ts, admin.ts, webhooks.ts
│  └─ cron.ts
├─ web/                       # React app (vite build → public/)
├─ test/                      # rules.test.ts, webhook.test.ts, ...
├─ wrangler.jsonc
└─ package.json
```

## 3. `wrangler.jsonc` mẫu

```jsonc
{
  "name": "clb-race",
  "main": "src/index.ts",
  "compatibility_date": "2026-11-01",
  "compatibility_flags": ["nodejs_compat"],
  "assets": { "directory": "./public", "not_found_handling": "single-page-application", "run_worker_first": ["/api/*", "/auth/*", "/webhooks/*"] },
  "d1_databases": [
    { "binding": "DB", "database_name": "clb-race", "database_id": "<điền sau khi tạo>", "migrations_dir": "migrations" }
  ],
  "durable_objects": {
    "bindings": [{ "name": "LEADERBOARD", "class_name": "LeaderboardRoom" }]
  },
  "migrations": [{ "tag": "v1", "new_sqlite_classes": ["LeaderboardRoom"] }],
  "triggers": { "crons": ["*/5 * * * *", "0 */3 * * *", "0 17 * * *"] },
  "vars": { "APP_URL": "https://race.tenclb.vn", "DEFAULT_TZ": "Asia/Ho_Chi_Minh" }
}
```

## 4. Lệnh khởi tạo

```bash
pnpm create cloudflare@latest clb-race -- --type=hello-world --lang=ts
pnpm add hono zod @hono/zod-validator
pnpm add -D vitest@^4.1.0 @cloudflare/vitest-pool-workers @cloudflare/workers-types wrangler @biomejs/biome typescript

pnpm exec wrangler d1 create clb-race                      # chép database_id vào wrangler.jsonc
pnpm exec wrangler d1 migrations apply clb-race --local
pnpm exec wrangler d1 migrations apply clb-race --remote

pnpm exec wrangler secret put STRAVA_CLIENT_ID
pnpm exec wrangler secret put STRAVA_CLIENT_SECRET
pnpm exec wrangler secret put STRAVA_VERIFY_TOKEN
pnpm exec wrangler secret put SESSION_SECRET
pnpm exec wrangler secret put TOKEN_ENC_KEY                # 32 byte base64: openssl rand -base64 32

pnpm dev                                                   # local; dùng .dev.vars cho secrets
pnpm deploy
```

Webhook dev: `cloudflared tunnel --url http://localhost:8787` → đăng ký subscription của app **dev** vào URL tunnel.

## 5. Roadmap

### Tuần 0 — Việc không phải code (làm ngay)
- [ ] Tạo app Strava dev + prod; nâng lên capacity 10 *(app prod `302438` đã tạo; xin nâng capacity 10 → ~100 qua email [05 §7.1](05-tich-hop-strava.md))*.
- [ ] **Soạn & gửi Strava app review** (bản thảo 4 câu hỏi hoàn chỉnh tại [05 §7.1](05-tich-hop-strava.md#71-email-gửi-strava-t30--t50--bản-hoàn-chỉnh-sẵn-sàng-gửi)). Có kết quả mới cam kết go-live 100 người.
- [ ] BTC chốt thể lệ giải đầu tiên theo bảng [01 §2](01-nghien-cuu-uprace.md#2-luật-hoạt-động-hợp-lệ-tổng-hợp-nhiều-mùa).
- [ ] Viết Privacy Policy + điều khoản tham gia (đồng ý chia sẻ số liệu tổng hợp trong CLB) *(toàn văn `/privacy`, `/help` và `CONSENT_VERSION = 3` đã hoàn thiện trong code ở Sprint 5; chờ văn bản ký duyệt chính thức của BTC)*.
- [ ] Liên hệ UpRace hỏi về công cụ sự kiện (phương án dự phòng).

### Sprint 1 (tuần 1) — Nền tảng
- [x] Khung repo, wrangler, D1 migration, CI deploy (GitHub Actions + `wrangler deploy`). *(workflow có; CI chạy thật sau khi push — [17 §10](17-roadmap-buoc-1-nen-tang.md))*
- [x] OAuth Strava, session, mã hoá token, `/api/me`.
- [x] Strava client: refresh token, đọc header rate limit, retry 429/5xx.
- **Done khi:** login được, token lưu mã hoá, refresh tự động.
- Chi tiết task, check done, rules, skills: [17](17-roadmap-buoc-1-nen-tang.md).

### Sprint 2 (tuần 2) — Dữ liệu & luật
- [x] `rules/evaluate.ts` + 15 ca test ([06 §6](06-rule-engine.md#6-ca-kiểm-thử-bắt-buộc-unit-test)) — **viết test trước** (+ 6 ca chống gian lận, tổng 28 ca unit test).
- [x] Webhook GET/POST, `webhook_events`, xử lý `waitUntil` (`src/routes/webhooks.ts`, `src/webhooks/process.ts`, CLI `pnpm strava:webhook`).
- [x] Đồng bộ Strava: `mapper.ts`, `activity-source.ts`, `backfill.ts` (`0003_backfill_jobs.sql`), `streams.ts` (mặc định `fetch_streams: "off"` trên prod).
- [x] Chấm điểm atomic: `src/scoring/evaluate-user.ts` → một `db.batch` giữ `override_*` (`0002_activity_risk.sql`).
- [x] *(kéo sớm từ Sprint 4, chốt 2026-12-01)* Cron `*/5` xử lý lại webhook lỗi + tiếp tục backfill dở, chấm lại hằng đêm `0 17 * * *`; xử lý `authorized=false` → xoá dữ liệu Strava.
- **Done khi:** chạy thật trên Strava → hoạt động xuất hiện kèm trạng thái đúng trong D1 < 1 phút. *(Code & 406 test Worker + 26 test web đã hoàn tất; phần áp migration prod + đăng ký webhook prod + chạy thật chờ chủ repo duyệt `production-migrations` — [18 §10](18-roadmap-buoc-2-du-lieu-va-luat.md))*
- Chi tiết task, check done, rules, skills: [18](18-roadmap-buoc-2-du-lieu-va-luat.md).

### Sprint 3 (tuần 3) — BXH & real-time
- [x] Sự kiện/đội/tham gia API (`src/routes/events.ts`).
- [x] Leaderboard API (cá nhân, đội, ngày, giới tính; cờ `rules_json.leaderboard.visibility` — `src/services/leaderboard.ts`, `src/routes/leaderboard.ts`).
- [x] `LeaderboardRoom` DO: snapshot SQLite, debounce 2 s (`ctx.storage.setAlarm`), broadcast Hibernation; client WebSocket + fallback poll 30 s (`src/do/leaderboard-room.ts`, `src/routes/live.ts`, `web/src/hooks/useLeaderboardLive.ts`).
- [x] *(kéo sớm từ Sprint 4, chốt 2026-12-02)* Tự chuyển trạng thái sự kiện `upcoming → running → grace → awaiting_finalize` trong cron `*/5` ([19 §8 ý 6](19-roadmap-buoc-3-bxh-va-real-time.md)).
- [x] Frontend: trang chủ, sự kiện, tham gia, BXH, đội, trang cá nhân (tiến độ + biểu đồ 14 ngày + hoạt động + lý do + `"View on Strava"`), dark mode token.
- **Done khi:** 2 trình duyệt mở BXH, upload hoạt động → cả hai cập nhật không cần F5. *(Đã đạt tự động qua `test/realtime-2clients.test.ts`, test tải 100 WS `test/realtime-load.test.ts` và Playwright 2 trình duyệt `e2e/leaderboard-live.spec.ts`; phần deploy & E2E với Strava thật trên prod chờ chủ repo hoàn tất `T3.0` — [19 §10](19-roadmap-buoc-3-bxh-va-real-time.md))*
- Chi tiết task, check done, rules, skills: [19](19-roadmap-buoc-3-bxh-va-real-time.md).

### Sprint 4 (tuần 4–5, ~11 ngày) — Admin & vận hành
*(Chốt 2026-12-02, [20 §8 ý 1](20-roadmap-buoc-4-admin-va-van-hanh.md): **P1** — khung admin, quản lý sự kiện, duyệt/override, chấm lại/chốt/CSV, điểm nghi vấn, chặn/kháng nghị, nhật ký quyết định, cron + health, xoá tài khoản/resync và giao diện tương ứng — xong ở mốc ngày 8, đủ để mở pilot; **P2** — bảng thi đấu nhiều bảng, nhật ký CLB + chi tiết hoạt động, dashboard — chạy song song pilot.)*
- [x] Nhật ký hoạt động + trang chi tiết hoạt động theo vai trò (API chiếu dữ liệu phía server, audit khi admin xem dữ liệu chủ-sở-hữu-only; xem [13](13-chi-tiet-hoat-dong-va-nhat-ky.md)).
- [x] Bảng thi đấu & đội theo sự kiện: bảng `event_boards`, `PUT /api/admin/events/:id/boards`, BXH theo `board` ([16](16-bang-thi-dau.md)).
- [x] Quyết định phê duyệt: hộp thoại giải thích + lý do bắt buộc, `REASON_REQUIRED` ở API, `audit_logs` cùng giao dịch, tab Nhật ký quyết định ([15](15-phe-duyet-ly-do-va-nhat-ky-quyet-dinh.md)).
- [x] Dashboard tổng quan toàn bộ sự kiện ở trang Sự kiện (`/api/stats/overview`, cache ngắn; xem [14](14-dashboard-tong-quan.md)).
- [x] Trang admin: quản lý sự kiện (danh sách, trang tạo/sửa riêng kèm cấu hình luật theo từng sự kiện, xuất bản, nhân bản, khoá, kết thúc sớm, **và các tab duyệt/giám sát/chặn/chốt giải theo từng sự kiện**; xem [12](12-quan-ly-su-kien.md)) + form luật, đội, hàng chờ duyệt, override, finalize, export CSV.
- [x] Cron: đối soát 3h, gỡ `user_blocks` hết hạn, dọn dữ liệu cũ *(retry webhook + chấm lại hằng đêm đã làm ở Sprint 2; chuyển trạng thái sự kiện tự động kéo sang Sprint 3)*.
- [x] Xoá & ẩn danh tài khoản VĐV từ trang quản trị (`DELETE /api/admin/users/:id` bắt buộc `reason` ≥ 10 ký tự + `POST /oauth/deauthorize`; gỡ tự xoá phía user để tránh thao tác nhầm giữa giải) *(xoá dữ liệu khi revoke từ phía Strava đã làm ở Sprint 2)*.
- [x] `/api/admin/health`.
- **Done khi:** toàn bộ code & kiểm thử tự động (Worker + Web + Playwright E2E) của cả P1 lẫn P2 đã hoàn tất cục bộ; phần thao tác tay trên prod (`T4.0` + deploy `0007` qua `production-migrations` + E2E prod 2 admin thật) bàn giao rõ ở [20 §10](20-roadmap-buoc-4-admin-va-van-hanh.md).
- Chi tiết task, check done, rules, skills, phân mức P1 (trước pilot) / P2 (song song pilot): [20](20-roadmap-buoc-4-admin-va-van-hanh.md).

### Sprint 5 (~3 tuần lịch) — Pilot & go-live
*(Chốt 2026-12-02, [21 §8](21-roadmap-buoc-5-pilot-va-go-live.md): pilot 7 ngày + 72 h ân hạn, 5–10 VĐV, **sự kiện pilot mới tạo qua giao diện** — `pilot-dec-2026` cũ gỡ xuất bản, không xoá; đóng băng tính năng trong pilot, P0 hotfix trong ngày; mở cho toàn CLB theo ma trận go/no-go.)*
- [ ] Đưa Sprint 2–4 lên prod + **gửi email Strava ngày 1** ([05 §7.1](05-tich-hop-strava.md)) *(checklist thao tác tay đã chuẩn bị tại [nhật ký pilot §1](pilot/2026-12-pilot-log.md); chờ chủ repo & BTC thực thi `T5.0`)*.
- [x] Công cụ vận hành: báo cáo đối soát km (`/reconciliation`, `/reconciliation.csv`, `/strava-check`, `strava_km`), cảnh báo `ops-ping` (`GET /api/ops/health`), sao lưu D1 mã hoá (`d1-backup.yml` + diễn tập `pnpm run backup:rehearsal` ~3,80s), Privacy Policy + `/help` + `CONSENT_VERSION = 3`, runbook [`docs/22`](22-runbook-van-hanh.md) (`T5.1`–`T5.5`).
- [ ] Chạy giải thử 1 tuần với 5–10 người (giới hạn Strava trước khi duyệt), 15 kịch bản thử có chủ đích *(15/15 kịch bản + 3 bài diễn tập Runbook + chuyển nóng `self_only` đã vượt qua 100% kiểm thử tự động trong `test/pilot-sprint5-simulation.test.ts` & `e2e/sprint5-pilot-ops.spec.ts`; chờ chạy với VĐV thật trên prod sau `T5.0` — [21 §10](21-roadmap-buoc-5-pilot-va-go-live.md))*.
- [ ] So sánh km với số liệu Strava từng người; sửa luật/biên *(mô phỏng đạt `100%` giải thích khớp, `0` loại oan; chờ đối soát dữ liệu VĐV thật trên prod ở `T5.8`)*.
- [ ] Quyết định go/no-go theo ma trận [21 §8 ý 10](21-roadmap-buoc-5-pilot-va-go-live.md) *(khung biên bản sẵn tại [nhật ký pilot §7](pilot/2026-12-pilot-log.md); chờ phản hồi Strava & kết quả pilot thật)*.
- [ ] Sau khi Strava duyệt: chuyển tên miền riêng, mở cho toàn CLB **theo đợt ~25 VĐV/ngày** từ ≥ 7 ngày trước khai mạc *(quy trình 6 bước & tự đọc `vars.APP_URL` từ `wrangler.jsonc` / `--allow-custom-target --callback-url` trong `pnpm strava:webhook` đã sẵn sàng tại [22 §6](22-runbook-van-hanh.md))*.
- Chi tiết task, kịch bản thử, chỉ tiêu thành công, ma trận go/no-go và báo cáo nghiệm thu Sprint 5: [21](21-roadmap-buoc-5-pilot-va-go-live.md) · sổ vận hành ẩn danh: [docs/pilot/2026-12-pilot-log.md](pilot/2026-12-pilot-log.md).

### Giai đoạn sau
Huy hiệu/mốc, thông báo Telegram/Zalo bot, biểu đồ tiến độ, BXH tuần, mục tiêu gây quỹ, nguồn dữ liệu thứ 2 (Garmin/GPX) — chi tiết ưu tiên bàn giao xem [21 §10.6](21-roadmap-buoc-5-pilot-va-go-live.md).

## 6. Kiểm thử

| Loại | Nội dung |
|------|----------|
| Unit | Rule engine (15 ca), mapper Strava, mã hoá token, tính `local_date`. |
| Integration (vitest-pool-workers) | Webhook → D1 → stats với Strava API được mock (`fetchMock`); refresh token khi hết hạn; 429; mô phỏng toàn trình Pilot 7 ngày + 72h (`684` ca Worker/Unit + `97` ca Web xanh). |
| Playwright E2E | `4/4` kịch bản tự động trên `wrangler dev` + D1 + Durable Objects thật (`leaderboard-live`, `admin-block`, `admin-event-lifecycle`, `sprint5-pilot-ops`). |
| E2E thủ công | Checklist Pilot trên prod: tạo/sửa môn/đổi riêng tư/xoá trên Strava; revoke quyền; 2 thiết bị cùng ghi; chạy qua nửa đêm ([nhật ký pilot §2.3](pilot/2026-12-pilot-log.md)). |
| Tải | Không cần — 100 người. Đã kiểm tra tự động 100 WebSocket mở đồng thời (`test/realtime-load.test.ts`). |

## 7. Checklist go-live

- [ ] Strava đã duyệt capacity ≥ 100 và (lý tưởng) xác nhận use case BXH *(bản email 4 câu hỏi tại [05 §7.1](05-tich-hop-strava.md) sẵn sàng gửi ở `T5.0`)*.
- [x] Webhook prod đăng ký đúng URL, verify thành công *(route `/webhooks/strava/<secret>` + CLI `pnpm strava:webhook` tự đọc `vars.APP_URL` từ `wrangler.jsonc` hoặc `--allow-custom-target --callback-url` đã sẵn sàng; ngày 2026-12-03 đã `create` thành công subscription `393879`; đã deploy và nhận sự kiện thật cùng ngày, trạng thái `done`)*.
- [ ] Secrets prod đã đặt (`STRAVA_*`, `SESSION_SECRET`, `TOKEN_ENC_KEY`, `ATHLETE_HASH_KEY`, `STRAVA_WEBHOOK_PATH_SECRET`, `OPS_TOKEN` trên Worker; `OPS_TOKEN`, `BACKUP_PASSPHRASE` trên GitHub Actions); `TOKEN_ENC_KEY` & `BACKUP_PASSPHRASE` được sao lưu an toàn vào trình quản lý mật khẩu (≥ 2 người giữ), xoá file tạm trên máy cá nhân. *(2026-12-03: Worker đủ 9 secret, GitHub đã có `OPS_TOKEN`, `BACKUP_PASSPHRASE`; còn xác nhận ≥ 2 người giữ và xoá file tạm)*
- [x] Logo "Powered by Strava", nút "Connect with Strava" chuẩn brand, link "View on Strava". *(2 asset SVG chính thức + link `"View on Strava"` trên từng dòng nhật ký cá nhân đã hoàn tất ở Sprint 3.)*
- [ ] Privacy Policy + consent *(trang `/privacy` chính thức, `/help` và `CONSENT_VERSION = 3` đã hoàn tất trên giao diện & kiểm thử tự động; chờ văn bản ký duyệt chính thức của BTC trước khi mở pilot prod)*.
- [x] Thể lệ hiển thị trong app khớp `rules_json` (`rulesReadable` & `buildRulesSummary` trong `shared/events.ts`).
- [ ] Admin ≥ 2 người, đã thử runbook ([docs/22-runbook-van-hanh.md](22-runbook-van-hanh.md)) với 3 tình huống diễn tập *(cả 3 bài diễn tập A/B/C đã kiểm chứng tự động trong `test/pilot-sprint5-simulation.test.ts`; chờ cấp ≥ 2 admin thật và thao tác trực tiếp trên prod ở `T5.0`)*.
- [ ] Pilot đạt chỉ tiêu [21 §8 ý 4](21-roadmap-buoc-5-pilot-va-go-live.md); quyết định go/no-go đã ghi [21 §8 ý 10](21-roadmap-buoc-5-pilot-va-go-live.md) *(đạt 100% trên mô phỏng [21 §10.3–10.4](21-roadmap-buoc-5-pilot-va-go-live.md); chờ chạy pilot thật & phản hồi Strava để ký biên bản tại [nhật ký pilot §7](pilot/2026-12-pilot-log.md))*.
- [ ] Tên miền riêng của CLB thay `ltr.uprace.workers.dev` (Custom Domain, `APP_URL`, callback Strava, webhook đăng ký lại) [21 §8 ý 13](21-roadmap-buoc-5-pilot-va-go-live.md), [22 §6.1](22-runbook-van-hanh.md).
- [ ] Cảnh báo tự động `ops-ping` (GitHub Actions 30 phút → `GET /api/ops/health`) đã thử đỏ/xanh trên prod [21 §8 ý 5](21-roadmap-buoc-5-pilot-va-go-live.md) *(mã nguồn workflow, unit test và Playwright E2E đỏ `503` / xanh `200` đã xanh 100%; `workflow_dispatch` trên prod xanh `200` ngày 2026-12-03, run `47038502818`; còn thiếu lần thử đỏ trên prod)*.
- [x] Consent: nâng `CONSENT_VERSION = 3` kèm `CONSENT_COPY_VI` mới công bố bảng thống kê CLB, `activity_log.visibility`, kiểm toán `view_private_activity` và sao lưu mã hoá 14 ngày; tự hỏi lại người mới đồng ý bản 2 ([21 T5.4, §8 ý 15](21-roadmap-buoc-5-pilot-va-go-live.md)).
- [ ] Bật Workers Paid ($5) từ ngày mở đợt 1 đến hết mùa giải (pilot chạy gói Free để đo biên) [21 §8 ý 12](21-roadmap-buoc-5-pilot-va-go-live.md).
- [x] Export D1 định kỳ: workflow `d1-backup` hằng ngày `wrangler d1 export clb-race --remote` → mã hoá `openssl` bằng `BACKUP_PASSPHRASE` → artifact giữ 14 ngày; đã diễn tập khôi phục *(workflow `d1-backup.yml` đã hoàn tất và diễn tập cục bộ `pnpm run backup:rehearsal` khôi phục 19/19 bảng trong `3,80s` — [21 §10.2](21-roadmap-buoc-5-pilot-va-go-live.md); artifact prod đầu tiên đã có ngày 2026-12-03, run `47038678571`, chưa giải mã thử artifact này; D1 Time Travel 7–30 ngày là lớp thứ hai)* [21 §8 ý 6](21-roadmap-buoc-5-pilot-va-go-live.md).

## 8. Vận hành trong mùa giải

Chi tiết từng tình huống, quy trình trực hằng ngày, 3 bài diễn tập BTC, khôi phục D1, xoay vòng secret và cắt chuyển tên miền: xem runbook [docs/22-runbook-van-hanh.md](22-runbook-van-hanh.md) ([21 T5.5](21-roadmap-buoc-5-pilot-va-go-live.md)) và sổ ghi nhận [docs/pilot/2026-12-pilot-log.md](pilot/2026-12-pilot-log.md). Lỗi phân loại P0 (lộ dữ liệu, sai điểm hàng loạt, mất dữ liệu, không đăng nhập/đồng bộ được → hotfix trong ngày) / P1 / P2 [21 §8 ý 8](21-roadmap-buoc-5-pilot-va-go-live.md).

- Hằng ngày: xem tab **Duyệt hoạt động**, **Giám sát nghi vấn**, **Chặn & kháng nghị**, dải **Chỉ số sức khoẻ vận hành hệ thống** (`/api/admin/health`) và email cảnh báo `ops-ping`.
- Hết giải: chờ hết `grace_hours` (72h) → kiểm tra **Duyệt hoạt động** = 0 & **Đối soát** (`Chênh lệch chưa giải thích = 0`) → bấm **Chốt giải** → **Xuất CSV** + **Xuất CSV đối soát** → công bố.
- Sự cố webhook / báo thiếu km: mở tab **Đối soát** → **Đối chiếu Strava** → **Đồng bộ lại VĐV**, hoặc bấm **Chấm lại toàn giải**.
