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
- [ ] Tạo app Strava dev + prod; nâng lên capacity 10.
- [ ] **Soạn & gửi Strava app review** (mô tả ở [05 §7](05-tich-hop-strava.md#7-tuân-thủ-điều-khoản-strava--quan-trọng)). Có kết quả mới cam kết go-live 100 người.
- [ ] BTC chốt thể lệ giải đầu tiên theo bảng [01 §2](01-nghien-cuu-uprace.md#2-luật-hoạt-động-hợp-lệ-tổng-hợp-nhiều-mùa).
- [ ] Viết Privacy Policy + điều khoản tham gia (đồng ý chia sẻ số liệu tổng hợp trong CLB).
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
- [x] Deauthorize chủ động từ app (`DELETE /api/me` + `POST /oauth/deauthorize`) *(xoá dữ liệu khi revoke từ phía Strava đã làm ở Sprint 2)*.
- [x] `/api/admin/health`.
- **Done khi:** toàn bộ code & kiểm thử tự động (Worker + Web + Playwright E2E) của cả P1 lẫn P2 đã hoàn tất cục bộ; phần thao tác tay trên prod (`T4.0` + deploy `0007` qua `production-migrations` + E2E prod 2 admin thật) bàn giao rõ ở [20 §10](20-roadmap-buoc-4-admin-va-van-hanh.md).
- Chi tiết task, check done, rules, skills, phân mức P1 (trước pilot) / P2 (song song pilot): [20](20-roadmap-buoc-4-admin-va-van-hanh.md).

### Sprint 5 (từ mốc P1 của Sprint 4) — Pilot
- [ ] Chạy giải thử 1 tuần với ≤ 10 người (giới hạn Strava trước khi duyệt).
- [ ] So sánh km với số liệu Strava từng người; sửa luật/biên.
- [ ] Sau khi Strava duyệt: mở cho toàn CLB, kêu gọi kết nối **trước** ngày khai mạc.

### Giai đoạn sau
Huy hiệu/mốc, thông báo Telegram/Zalo bot, biểu đồ tiến độ, BXH tuần, mục tiêu gây quỹ, nguồn dữ liệu thứ 2 (Garmin/GPX).

## 6. Kiểm thử

| Loại | Nội dung |
|------|----------|
| Unit | Rule engine (15 ca), mapper Strava, mã hoá token, tính `local_date`. |
| Integration (vitest-pool-workers) | Webhook → D1 → stats với Strava API được mock (`fetchMock`); refresh token khi hết hạn; 429. |
| E2E thủ công | Checklist: tạo/sửa môn/đổi riêng tư/xoá trên Strava; revoke quyền; 2 thiết bị cùng ghi; chạy qua nửa đêm. |
| Tải | Không cần — 100 người. Chỉ kiểm tra 100 WebSocket mở đồng thời. |

## 7. Checklist go-live

- [ ] Strava đã duyệt capacity ≥ 100 và (lý tưởng) xác nhận use case BXH.
- [ ] Webhook prod đăng ký đúng URL, verify thành công. *(Route `/webhooks/strava` + CLI `pnpm strava:webhook` đã sẵn sàng; chạy `create` ngay sau khi deploy Sprint 2 lên prod.)*
- [ ] Secrets prod đã đặt; `TOKEN_ENC_KEY` được sao lưu an toàn (mất key = mọi người phải login lại). *(Đã đặt 2026-12-01; còn chuyển bản sao lưu vào trình quản lý mật khẩu.)*
- [x] Logo "Powered by Strava", nút "Connect with Strava" chuẩn brand, link "View on Strava". *(2 asset SVG chính thức + link `"View on Strava"` trên từng dòng nhật ký cá nhân đã hoàn tất ở Sprint 3.)*
- [ ] Privacy Policy + consent. *(Consent + trang `/privacy` tối thiểu đã có; Privacy Policy chính thức cần BTC duyệt.)*
- [x] Thể lệ hiển thị trong app khớp `rules_json` (`rulesReadable` & `buildRulesSummary` trong `shared/events.ts`).
- [ ] Admin ≥ 2 người.
- [ ] Bật Workers Paid ($5) trong mùa giải (tuỳ chọn, khuyến nghị).
- [ ] Export D1 định kỳ: `wrangler d1 export clb-race --remote --output backup.sql` (D1 có Time Travel 7–30 ngày, vẫn nên có bản ngoài).

## 8. Vận hành trong mùa giải

- Hằng ngày: xem hàng chờ duyệt, `/api/admin/health`.
- Hết giải: chờ hết `grace_hours` (72h) → kiểm tra review queue rỗng → Finalize → export → công bố.
- Sự cố webhook: bấm "Chấm lại toàn giải" + "Đồng bộ lại" user bị thiếu.
