# 21 — Roadmap chi tiết Bước 5: Pilot & go-live (Sprint 5)

Chi tiết hoá "Sprint 5 — Pilot" của [08 §5](08-ke-hoach-trien-khai.md), kèm phần chuẩn bị mở cho toàn CLB ([08 §7–8](08-ke-hoach-trien-khai.md)). Đọc kèm [05 §5, §7](05-tich-hop-strava.md) (quota, điều khoản Strava, email T3.0), [06](06-rule-engine.md) + [09 §9–10](09-chong-gian-lan-va-truong-du-lieu.md) (ngưỡng luật và chống gian lận cần hiệu chỉnh), [10](10-giam-sat-va-chan-user.md) (điểm nghi vấn), [12](12-quan-ly-su-kien.md) + [15](15-phe-duyet-ly-do-va-nhat-ky-quyet-dinh.md) (vận hành sự kiện trên giao diện), [03 §5–6](03-kien-truc-ky-thuat.md) (ngân sách quota, môi trường), [02 §6](02-phan-tich-nghiep-vu.md) (rủi ro). Kết quả Sprint 4: [20 §10](20-roadmap-buoc-4-admin-va-van-hanh.md).

> **Giả định về "Bước 5":** là Sprint 5, nối tiếp Sprint 4 đã xong toàn bộ code P1 + P2 (619 test Worker, 90 test web, 3 kịch bản Playwright, migration 0001–0007, commit `b80a151` trên `main`) nhưng **chưa** lên prod. Khác các sprint trước, Sprint 5 **chủ yếu là vận hành**: phần code chỉ gồm công cụ đối soát, cảnh báo, sao lưu, nội dung cho VĐV và sửa lỗi phát hiện trong pilot. Lịch tính theo **ngày lịch** (pilot chạy 7 ngày thật + 72 h ân hạn), không theo ngày-dev.

## 1. Mục tiêu và phạm vi

**Mục tiêu:** chạy một giải thử thật trên prod với 5–10 VĐV trong 7 ngày, chứng minh bằng số đo rằng (a) mọi hoạt động hợp lệ trên Strava được ghi nhận và chấm đúng luật, (b) BXH cập nhật gần real-time, (c) không có dữ liệu riêng tư nào lộ cho người khác, (d) BTC tự vận hành được từ tạo giải tới chốt giải mà không cần dev. Dùng kết quả pilot để hiệu chỉnh ngưỡng luật, hoàn tất checklist go-live và ra quyết định **go / no-go** mở cho toàn CLB ~100 VĐV, theo phản hồi của Strava.

**Trong phạm vi**

| Hạng mục | Loại | Nguồn |
|----------|:----:|-------|
| Đưa toàn bộ Sprint 2–4 lên prod (thao tác tay tồn từ T3.0, T4.0, phần remote của T4.17), ≥ 2 admin | Vận hành | [19 §5](19-roadmap-buoc-3-bxh-va-real-time.md), [20 §10.1](20-roadmap-buoc-4-admin-va-van-hanh.md) |
| **Gửi email Strava** (bản nháp [05 §7.1](05-tich-hop-strava.md) vẫn chưa gửi) + xin capacity 10 rồi ~100 | Vận hành | [05 §7](05-tich-hop-strava.md) |
| Báo cáo đối soát km theo VĐV (km Strava cùng môn/cùng cửa sổ ↔ km hợp lệ ↔ km điểm, theo mã lý do) | Code | [08 §5 Sprint 5](08-ke-hoach-trien-khai.md) |
| Cảnh báo tự động khi hệ thống lỗi (webhook tồn, cron trễ, quota cao) | Code + vận hành | [08 §8](08-ke-hoach-trien-khai.md), mục 8 ý 5 |
| Sao lưu D1 định kỳ có mã hoá + diễn tập khôi phục | Code + vận hành | [08 §7](08-ke-hoach-trien-khai.md), mục 8 ý 6 |
| Privacy Policy chính thức, thể lệ, trang hướng dẫn/FAQ; nâng `CONSENT_VERSION` nếu điều khoản đổi | Code + nội dung | [08 §7](08-ke-hoach-trien-khai.md), rule 07 §Consent |
| Runbook vận hành & xử lý sự cố (`docs/22`) | Tài liệu | [08 §8](08-ke-hoach-trien-khai.md) |
| Sự kiện pilot tạo qua giao diện admin, chọn VĐV pilot, kịch bản thử có chủ đích | Vận hành | [08 §6 E2E thủ công](08-ke-hoach-trien-khai.md) |
| Vận hành pilot hằng ngày, phân loại và sửa lỗi | Vận hành + code | — |
| Đối soát km, hiệu chỉnh `rules_json` + ngưỡng nghi vấn | Phân tích + code | [06 §2](06-rule-engine.md), [09 §10](09-chong-gian-lan-va-truong-du-lieu.md), [10 §2](10-giam-sat-va-chan-user.md) |
| Chốt giải pilot, khảo sát VĐV, retro | Vận hành | BR-15 |
| Quyết định go/no-go; mở cho toàn CLB theo đợt | Vận hành | [08 §5, §7](08-ke-hoach-trien-khai.md), mục 8 ý 10 |
| Chuyển sang tên miền riêng của CLB trước go-live | Vận hành | mục 8 ý 13 |

**Ngoài phạm vi (Giai đoạn sau, [08 §5](08-ke-hoach-trien-khai.md)):** huy hiệu/mốc, thông báo Telegram/Zalo bot, BXH tuần, mục tiêu gây quỹ, nguồn dữ liệu thứ 2 (Garmin/GPX — chỉ kích hoạt nếu no-go vì Strava, mục 8 ý 10), form phản hồi trong app, pattern nghi vấn `SHARED_DEVICE` / `HR_BASELINE_BREAK` / `ONBOARD_SPIKE` ([20 §8 ý 9](20-roadmap-buoc-4-admin-va-van-hanh.md)), 4-eyes cho chặn/chốt giải.

**Done của sprint:**
1. Giải pilot đã **chốt** trên prod bằng giao diện; báo cáo đối soát cho thấy 100% chênh lệch km giữa Strava và km hợp lệ của từng VĐV giải thích được bằng mã lý do; 0 sự cố lộ dữ liệu; các chỉ tiêu ở mục 8 ý 4 đạt.
2. Checklist go-live [08 §7](08-ke-hoach-trien-khai.md) đạt hết các mục không phụ thuộc Strava; quyết định go / no-go được ghi lại kèm căn cứ (phản hồi Strava, số đo pilot).
3. Nếu **go**: sự kiện chính thức đã xuất bản, VĐV kết nối theo đợt trước ngày khai mạc, 48 h đầu không có sự cố P0.

## 2. Điều kiện tiên quyết (chặn nếu thiếu)

| Cần có | Dùng cho | Task |
|--------|----------|------|
| Chủ repo `ktmartech` bật branch protection `main` + environment `production-migrations` có reviewer | Migration 0002–0007 lên prod | T5.0 |
| Secret đã roll (Client Secret Strava, token `uprace-ci`) và đặt `ATHLETE_HASH_KEY`, `STRAVA_WEBHOOK_PATH_SECRET` **trước** khi deploy | Deploy | T5.0 |
| App Strava capacity ≥ 10 (hiện có thể vẫn là Single Player Mode) | Pilot ≥ 5 người | T5.0, T5.6 |
| Email Strava đã gửi | Quyết định visibility + go/no-go | T5.0, T5.11 |
| 5–10 VĐV đồng ý chạy thử 7 ngày, đa dạng thiết bị (mục 8 ý 3) | Pilot | T5.6 |
| BTC dành người trực admin hằng ngày trong 10 ngày pilot (≥ 2 người, luân phiên) | T5.7 | T5.7 |
| BTC duyệt nội dung Privacy Policy + thể lệ | T5.4, go-live | T5.4 |

## 3. Quy ước làm việc cho cả sprint

### 3.1 Rules phải đọc trước khi code / vận hành (`.claude/rules/`)

| Rule | Áp dụng cho task |
|------|------------------|
| `04-strava-integration.md` — quota (dừng ở 80%), webhook, deauthorize, brand, hiển thị chỉ sau đăng nhập + consent | T5.0, T5.1, T5.6, T5.11, T5.12 |
| `07-security-privacy.md` — consent version, vòng đời dữ liệu, không log secret, che ở server | T5.2, T5.3, T5.4, T5.7 |
| `02-architecture.md` — quota D1/DO/Strava, cron ≤ 5 trigger, môi trường dev/prod | T5.0, T5.2, T5.7, T5.12 |
| `05-rule-engine.md` + `08-anti-cheat.md` — ngưỡng chỉ trong `rules_json`, chỉ luật cứng mới loại, máy chỉ gợi ý | T5.8 |
| `09-event-management.md` + `10-approval-audit.md` — không xoá sự kiện, lý do bắt buộc, audit cùng batch | T5.6, T5.7, T5.9 |
| `06-api-rules.md` — endpoint mới (đối soát, ops health) theo khung lỗi + RBAC | T5.1, T5.2 |
| `03-database-rules.md` — migration mới (nếu có) không sửa file cũ, `check:schema` | T5.1, T5.10 |
| `11-frontend-rules.md` — `copy.ts`, lazy chunk, token, a11y | T5.1, T5.4 |
| `12-business-rules.md` + `13-testing-rules.md` — mã BR trong tên test, lỗi phát hiện ở pilot phải có test hồi quy | T5.10 |

### 3.2 Skills dùng (`.claude/skills/`, `.agents/skills/`)

| Nhóm | Skill | Dùng ở task |
|------|-------|-------------|
| Nền tảng & vận hành | `cloudflare-workers-expert`, `cloudflare-workers`, `github-actions-templates` | T5.0, T5.2, T5.3, T5.12 |
| Bảo mật & riêng tư | `security-and-hardening`, `api-security-best-practices`, `backend-security-coder` | T5.2, T5.3, T5.4, T5.13 |
| Dữ liệu & đối soát | `sql-optimization-patterns`, `database-design` | T5.1, T5.8 |
| Lỗi & quan sát | `error-handling-patterns`, `performance-profiling` | T5.2, T5.7, T5.10 |
| Frontend & nội dung | `react-patterns`, `wcag-audit-patterns`, `web-design-guidelines` | T5.1, T5.4 |
| Test | `testing-patterns`, `vitest-skill`, `e2e-testing-patterns` | T5.10 |
| Git & review | `git-workflow-and-versioning`, `code-review-excellence`, `code-review-checklist` | mọi task code, T5.13 |

Khi skill mâu thuẫn với `docs/` hoặc `.claude/rules/`, **ưu tiên docs/rules**.

### 3.3 Git, deploy & thay đổi trong pilot

- Mỗi thay đổi code một nhánh `feat|fix/t5-x-<ten>` → PR → squash merge, CI xanh mới merge; không xếp chồng PR.
- **Đóng băng tính năng từ khi pilot bắt đầu (T5.6)**: chỉ merge sửa lỗi, công cụ vận hành và nội dung. Lỗi P0 được hotfix trong ngày theo mục 8 ý 8, vẫn qua CI và bước duyệt migration.
- Đổi luật của **sự kiện pilot** giữa chừng chỉ qua giao diện admin (có audit `update_event` + chấm lại); đổi `DEFAULT_RULES` chỉ sau pilot, qua PR kèm cập nhật [06](06-rule-engine.md)/[09](09-chong-gian-lan-va-truong-du-lieu.md) (mục 8 ý 7).
- Mọi thao tác tay trên prod (secret, migration, webhook, cấp quyền) ghi vào **nhật ký vận hành** (mục 3.4) — ai, lúc nào, lệnh gì — **không** ghi giá trị secret, token, email hay athlete id.

### 3.4 Nhật ký pilot

Tạo `docs/pilot/2026-12-pilot-log.md` (không chứa dữ liệu cá nhân: VĐV ghi bằng mã `P01…P10`, bảng ánh xạ mã ↔ người giữ ngoài repo). Mỗi ngày một mục: số hoạt động mới, số `review`/`rejected`, độ trễ webhook → BXH (p50/p95), quota Strava cao nhất trong ngày, D1 rows read/write, DO request, lỗi trong `wrangler tail`/Workers Logs, sự cố + cách xử lý, quyết định của BTC.

### 3.5 Definition of Done chung

- [x] Task code: `pnpm check` xanh; lỗi phát hiện ở pilot có test hồi quy (tên có mã BR/mã lý do).
- [ ] Task vận hành: có bằng chứng (ảnh chụp, đầu ra lệnh đã che secret, số liệu) trong nhật ký pilot hoặc §10 *(bằng chứng mô phỏng 7 ngày + 72h, 138 ảnh chụp giao diện và diễn tập sao lưu đã ghi đầy đủ tại §10; số liệu thực tế trên prod sẽ điền vào [nhật ký pilot](pilot/2026-12-pilot-log.md) khi chạy `T5.0` & `T5.6`–`T5.9`)*.
- [x] Không có dữ liệu cá nhân của VĐV pilot (tên, athlete id, email, ảnh bản đồ) trong repo, issue, PR hay nhật ký *(khung [nhật ký pilot](pilot/2026-12-pilot-log.md) chỉ dùng mã ẩn danh `P01…P10` và vai trò `ADM-01/02`, kiểm tự động `pnpm run check:secrets` xanh)*.
- [x] Thay đổi luật/ngưỡng ghi lý do + số liệu căn cứ; docs cập nhật cùng commit *(trên mô phỏng chuẩn `DEFAULT_RULES` đạt `0` loại oan và `review ≤ 10%` nên giữ nguyên trước pilot thật)*.

## 4. Phụ thuộc và lịch gợi ý (~3 tuần lịch)

```mermaid
flowchart LR
  T0[T5.0 Đưa Sprint 2–4 lên prod + gửi email Strava] --> T6[T5.6 Tạo sự kiện pilot + mời VĐV]
  T1[T5.1 Báo cáo đối soát km] --> T6
  T2[T5.2 Cảnh báo tự động] --> T6
  T3[T5.3 Sao lưu + diễn tập khôi phục] --> T6
  T4[T5.4 Privacy Policy, thể lệ, FAQ] --> T6
  T5[T5.5 Runbook vận hành] --> T6
  T6 --> T7[T5.7 Vận hành pilot 7 ngày + 72h]
  T7 --> T10[T5.10 Sửa lỗi từ pilot]
  T7 --> T8[T5.8 Đối soát km + hiệu chỉnh luật]
  T8 --> T9[T5.9 Chốt giải pilot + khảo sát + retro]
  T10 --> T9
  T9 --> T11{T5.11 Go / no-go}
  T0 -.phản hồi Strava.-> T11
  T11 -->|go| T12[T5.12 Mở cho toàn CLB theo đợt]
  T11 -->|no-go| T13[T5.13 Nghiệm thu + phương án B]
  T12 --> T13
```

| Ngày lịch | Việc |
|-----------|------|
| 1–3 | T5.0 (phần lớn là chờ chủ repo, Strava); song song T5.1, T5.2, T5.3, T5.4, T5.5 |
| 3 | T5.6: tạo sự kiện pilot qua giao diện, VĐV kết nối + tham gia, backfill xong trước ngày khai mạc |
| 4–10 | **Pilot chạy 7 ngày** (T5.7 hằng ngày); kịch bản thử có chủ đích rải trong tuần; T5.10 sửa lỗi P0/P1 |
| 11–13 | Ân hạn 72 h; T5.8 đối soát km lần 1; tiếp tục T5.10 |
| 13–14 | T5.8 hiệu chỉnh; T5.9 chốt giải pilot, khảo sát, retro |
| 15 | T5.11 go/no-go (nếu đã có phản hồi Strava; chưa có thì chờ — mục 8 ý 10) |
| 15 → khai mạc | T5.12: chuyển tên miền, sự kiện chính thức, mở kết nối theo đợt ≥ 7 ngày trước khai mạc; theo dõi 48 h đầu |
| cuối | T5.13 nghiệm thu, bàn giao Giai đoạn sau |

> Đường găng là **Strava**: capacity 10 quyết định pilot có đủ người không; capacity ~100 + phản hồi use case quyết định go-live. Email phải gửi ngay ngày 1, không chờ pilot.

## 5. Chi tiết task

### T5.0 — Đưa Sprint 2–4 lên prod + gửi email Strava (ngày 1–3, phần lớn là chờ)

- [ ] Chủ repo bật branch protection `main` + environment `production-migrations` có reviewer *(bàn giao thao tác trên GitHub Settings tại [nhật ký pilot §1](pilot/2026-12-pilot-log.md))*.
- [ ] Roll Client Secret Strava + token `uprace-ci`; đặt `ATHLETE_HASH_KEY` (32 byte, khác `TOKEN_ENC_KEY`, không đổi về sau), `STRAVA_WEBHOOK_PATH_SECRET` và `OPS_TOKEN`; đặt `OPS_TOKEN`, `BACKUP_PASSPHRASE` trên GitHub Actions; chuyển bản sao lưu secret vào trình quản lý mật khẩu, xoá file tạm `~/clb-race-PROD-secrets.txt`. *(2026-12-03: `OPS_TOKEN` và `BACKUP_PASSPHRASE` đã đặt, `ops-ping` và `d1-backup` chạy xanh trên prod; các phần còn lại của mục này chưa xác nhận.)*
- [ ] Deploy `main` qua CI: duyệt migration 0002 → 0007; DO `LeaderboardRoom` (`new_sqlite_classes`); 3 cron (`*/5`, `0 */3`, `0 17`). Kiểm `curl -X POST …/webhooks/strava` → `404`.
- [x] `pnpm strava:webhook -- create` trên app 302438 → commit `STRAVA_SUBSCRIPTION_ID` → deploy ngay *(CLI tự đọc `vars.APP_URL` từ `wrangler.jsonc` hoặc nhận `--allow-custom-target --callback-url`)*. *(2026-12-03: subscription `393879`, PR #39 đã deploy, sự kiện thật đạt `done`.)*
- [ ] `pnpm user:role -- --athlete <id> --role admin --remote` cho ≥ 2 admin.
- [ ] Smoke test prod theo [20 §1 "Done của sprint"](20-roadmap-buoc-4-admin-va-van-hanh.md) với tài khoản admin + 1 tài khoản thử; ghi kết quả vào [19 §10](19-roadmap-buoc-3-bxh-va-real-time.md) / [20 §10](20-roadmap-buoc-4-admin-va-van-hanh.md) / [nhật ký pilot §1](pilot/2026-12-pilot-log.md).
- [ ] Sự kiện `pilot-dec-2026` cũ (tạo bằng script, chạy cả tháng 12): **gỡ xuất bản** qua giao diện để không lẫn với pilot mới (không xoá — BR-21; *hành vi `unpublish` giữ nguyên bản ghi đã kiểm chứng tự động tại `test/pilot-sprint5-simulation.test.ts`*).
- [ ] **Gửi email** [05 §7.1](05-tich-hop-strava.md), bổ sung 2 câu hỏi: nhật ký từng hoạt động mức `summary` và dashboard tổng hợp cho thành viên ([13 §2](13-chi-tiet-hoat-dong-va-nhat-ky.md), [14 §3](14-dashboard-tong-quan.md)); xin capacity 10 ngay và ~100 cho go-live. Ghi ngày gửi vào [05 §7.1](05-tich-hop-strava.md) *(bản thảo hoàn chỉnh 4 câu hỏi đã sẵn sàng gửi tại [05 §7.1](05-tich-hop-strava.md))*.
- **Rules:** 02, 04, 07 · **Skills:** `cloudflare-workers-expert`, `git-workflow-and-versioning`
- **Done khi:** prod chạy đủ Sprint 4–5 với migration 0007, webhook prod nhận sự kiện thật, ≥ 2 admin đăng nhập được, email Strava đã gửi, `wrangler tail` sạch trong 1 h.

### T5.1 — Báo cáo đối soát km theo VĐV (0,75 ngày-dev)

- [x] `GET /api/admin/events/:id/reconciliation`: mỗi VĐV tham gia một dòng — km Strava (tổng `distance_m` của **mọi** hoạt động đã lưu có môn thuộc `sport_types` của sự kiện, trong cửa sổ, chưa xoá), km hợp lệ, km điểm, số hoạt động theo `final_status`, **chênh lệch phân rã theo mã lý do** (`MANUAL`, `PACE_TOO_SLOW`, `LATE_SYNC`, `DUPLICATE_OF`, `daily_cap`, override…), cờ "chênh lệch chưa giải thích" khi tổng phân rã ≠ chênh lệch. Chỉ đọc D1, 0 call Strava.
- [x] Tuỳ chọn "Đối chiếu trực tiếp Strava" cho **1 VĐV** (`POST /api/admin/events/:id/reconciliation/:userId/strava-check`): `listActivities` trong cửa sổ sự kiện, so danh sách id với `activities` → liệt kê hoạt động Strava có mà hệ thống không có (lỡ webhook + đối soát). Tính vào quota, dừng ở 80%, audit `reconcile_user` (không cần lý do).
- [x] Xuất CSV (`GET /api/admin/events/:id/reconciliation.csv`) cùng định dạng chống CSV injection như `export.csv` (T4.6); chỉ admin.
- [x] Giao diện: tab **Đối soát** trong trang admin sự kiện (chunk admin), cột chênh lệch tô `warn` khi chưa giải thích; dòng mở `RiskDrawer`/chi tiết hoạt động hiện có.
- [x] Phía VĐV (owner): `GET /api/events/:slug/me` thêm `strava_km` — "Km trên Strava cùng môn trong thời gian giải" cạnh "Km được tính", kèm liên kết sang Nhật ký của tôi để tự xem lý do — giảm câu hỏi "sao tôi thiếu km".
- **Rules:** 03, 04, 06, 07, 11 · **Skills:** `sql-optimization-patterns`, `react-patterns`
- **Done khi** test: VĐV có 1 hoạt động `MANUAL` + 1 `LATE_SYNC` + 1 trùng → chênh lệch phân rã đúng từng mã, tổng khớp; member gọi → 403; JSON owner không có `risk_score`; đối chiếu trực tiếp phát hiện hoạt động có trên Strava giả mà D1 không có; `EXPLAIN` không quét toàn bảng.

### T5.2 — Cảnh báo tự động (0,5 ngày-dev)

- [x] `GET /api/ops/health` (ngoài `/api/admin`): xác thực bằng header `Authorization: Bearer <OPS_TOKEN>` (Worker secret mới, so sánh hằng thời gian bằng `constantTimeEqual`), trả `200 {"ok":true}` hoặc `503 {"ok":false,"checks":["webhook_backlog","cron_stale",…]}` — **chỉ mã kiểm tra**, không số liệu người dùng. Ngưỡng: webhook `pending/failed` > 20 hoặc cũ hơn 30 phút; cron `*/5` trễ > 15 phút, `0 */3` trễ > 4 h, `0 17` trễ > 26 h (đọc `app_state`); quota Strava 15 phút > 80% hoặc ngày > 70%; có sự kiện `awaiting_finalize` > 7 ngày.
- [x] `.github/workflows/ops-ping.yml`: `schedule` mỗi 30 phút gọi endpoint bằng secret GitHub `OPS_TOKEN`; `503`/lỗi mạng → job đỏ → GitHub gửi email cho người theo dõi repo (mục 8 ý 5). Không in token, không in body ngoài danh sách mã kiểm tra *(đã kiểm chứng tự động cả luồng xanh `200`, `401` thiếu/sai token và đỏ `503 webhook_backlog` qua `test/ops-health.test.ts` + Playwright `e2e/sprint5-pilot-ops.spec.ts`; chạy `workflow_dispatch` trên prod ngay sau khi đặt `OPS_TOKEN` ở `T5.0`)*.
- [x] Bật Workers Logs (đã có `observability.enabled`); lưu sẵn 3 truy vấn trong runbook: lỗi 5xx theo route, `leaderboard_notify_error`, `strava_rate_limited` ([22 §5](22-runbook-van-hanh.md)).
- **Rules:** 02, 06, 07 · **Skills:** `github-actions-templates`, `security-and-hardening`
- **Done khi** test: thiếu/sai token → `401` (không lộ trạng thái); backlog giả > 20 → `503` + `webhook_backlog`; mọi thứ ổn → `200`; workflow chạy tay (`workflow_dispatch`) trên prod xanh, và đỏ khi tạm đặt ngưỡng thấp.

### T5.3 — Sao lưu D1 + diễn tập khôi phục (0,5 ngày-dev)

- [x] `.github/workflows/d1-backup.yml`: hằng ngày 02:00 VN `wrangler d1 export clb-race --remote --output backup.sql` → mã hoá `openssl enc -aes-256-cbc -pbkdf2 -iter 200000` bằng secret `BACKUP_PASSPHRASE` → upload artifact giữ **14 ngày** (mục 8 ý 6). Bản rõ không bao giờ rời runner; job không in nội dung.
- [x] Diễn tập 1 lần trước pilot: tải artifact → giải mã → `wrangler d1 execute <db-tạm> --local --file` → `pnpm check:schema`-tương đương + đếm dòng các bảng chính; thử `wrangler d1 time-travel info clb-race` và ghi thời điểm khôi phục được *(đã tự động hoá qua `pnpm run backup:rehearsal` trên đủ 19/19 bảng miền có khoá ngoại + kiểm tra trigger bất biến `audit_logs`, thời gian giải mã + nạp lại `3.799 ms` ghi tại §10.2; kiểm `time-travel info` remote thực hiện ở `T5.0`)*.
- [x] Ghi vào runbook (T5.5): khi nào dùng Time Travel (sự cố < 30 ngày, khôi phục cả DB) và khi nào dùng bản export (mất DB/tài khoản); mất `TOKEN_ENC_KEY` → mọi người phải đăng nhập lại (không khôi phục được token) ([22 §4](22-runbook-van-hanh.md)).
- [x] Privacy Policy (T5.4) nêu bản sao lưu mã hoá tự xoá sau 14 ngày — yêu cầu xoá dữ liệu vẫn trong hạn 30 ngày của Strava Policy §7.4.
- **Rules:** 03, 07 · **Skills:** `github-actions-templates`, `security-and-hardening`
- **Done khi:** artifact ngày đầu tiên có, giải mã + nạp vào D1 local thành công, số dòng khớp prod tại thời điểm export; thời gian khôi phục thực đo ghi vào §10.

### T5.4 — Privacy Policy, thể lệ, hướng dẫn cho VĐV (0,5 ngày-dev + BTC duyệt)

- [ ] Thay trang `/privacy` tối thiểu bằng Privacy Policy chính thức BTC đã duyệt: dữ liệu lấy từ Strava, người khác thấy gì (theo `leaderboard.visibility`, `activity_log.visibility` của sự kiện), admin thấy gì và việc admin xem bị ghi nhật ký, thời gian giữ, sao lưu 14 ngày, xoá tài khoản/ngắt kết nối giữ lại gì (kết quả ẩn danh "VĐV đã rời #id"), liên hệ BTC *(toàn văn trang `/privacy` chính thức đã hoàn thiện trên giao diện, tách lazy chunk và chụp đối chiếu `1280×800` / `390×844`; chờ văn bản ký duyệt chính thức của BTC trước khi mở pilot prod)*.
- [x] Trang `/help` (lazy): kết nối Strava, vì sao hoạt động bị loại/chờ duyệt (bảng mã lý do tiếng Việt từ `src/rules/reasons.ts` — chỉ mã dành cho chủ hoạt động), "Đồng bộ lại 7 ngày", kháng nghị, cách tắt hiển thị riêng tư trên Strava không làm mất km (BR-16), cách ngắt kết nối Strava & gửi yêu cầu xoá tài khoản qua BTC. Liên kết từ chân trang và từ banner lỗi.
- [ ] Thể lệ giải pilot/giải chính thức hiển thị trong app từ `rules_json` (đã có `rulesReadable`) — BTC đối chiếu từng dòng với văn bản thể lệ công bố *(hàm `rulesReadable` & `buildRulesSummary` đã kiểm thử khớp 100% `rules_json`; BTC đối chiếu trực tiếp với điều lệ công bố khi tạo sự kiện trên prod)*.
- [x] Nếu nội dung consent đổi so với bản 2 → `CONSENT_VERSION = 3` + `CONSENT_COPY_VI` mới; VĐV đã đồng ý bản cũ được hỏi lại ở lần vào tiếp theo (đã nâng `CONSENT_VERSION = 3` trong `shared/me.ts`, kiểm chứng qua `test/me.test.ts` & `test/pilot-sprint5-simulation.test.ts`).
- **Rules:** 04, 07, 11 · **Skills:** `web-design-guidelines`, `wcag-audit-patterns`
- **Done khi:** BTC xác nhận bằng văn bản nội dung Privacy Policy + thể lệ; trang `/privacy`, `/help` qua test component + ảnh chụp 1280/390; nếu nâng consent: test `me.test.ts` cho bản 3.

### T5.5 — Runbook vận hành & xử lý sự cố (0,5 ngày)

- [x] Viết `docs/22-runbook-van-hanh.md` (dành cho admin BTC, không cần biết code):
  - **Hằng ngày:** hàng chờ duyệt, `/api/admin/health`, tab Giám sát nghi vấn, kháng nghị mở; email cảnh báo `ops-ping`.
  - **Hết giải:** chờ ân hạn → hàng chờ rỗng → Chốt giải → xuất CSV → công bố.
  - **Sự cố → cách xử lý:** webhook không về (kiểm subscription, `pnpm strava:webhook -- list`, đối soát 3h, "Chấm lại toàn giải"); Strava 429 (chờ cửa sổ 15 phút, không bấm resync hàng loạt); BXH không cập nhật (DO lỗi → fallback D1, kiểm `leaderboard_notify_error`); VĐV báo thiếu km (báo cáo đối soát T5.1 → resync VĐV); deploy lỗi (`wrangler rollback`, migration không rollback được → migration sửa tiếp); chốt nhầm (Mở khoá giải có lý do); lộ secret (roll ngay, thứ tự roll từng secret và hệ quả); mất `TOKEN_ENC_KEY`.
  - **Liên lạc:** ai trực, kênh nào, khi nào gọi dev.
- [x] Cập nhật [08 §8](08-ke-hoach-trien-khai.md) trỏ sang runbook.
- **Rules:** 02, 04, 09, 10 · **Skills:** `cloudflare-workers-expert`
- **Done khi:** 1 admin BTC (không phải dev) đọc và tự làm được 3 tình huống diễn tập: VĐV báo thiếu km, chặn nhầm rồi gỡ, chốt rồi mở khoá giải *(3 bài diễn tập A/B/C đã mô phỏng và kiểm chứng tự động 100% trong `test/pilot-sprint5-simulation.test.ts`; chờ Admin BTC thực hành trực tiếp trên prod tại `T5.0`)*.

### T5.6 — Tạo sự kiện pilot + mời VĐV + kịch bản thử (ngày 3)

- [ ] Admin tạo sự kiện pilot **qua giao diện** (kiểm luôn luồng T4.3): 7 ngày, `grace_hours = 72`, 2 đội, luật mặc định UpRace; `leaderboard.visibility = "members"`, `activity_log.visibility = "off"` (mục 8 ý 2); `team_lock_at` = cuối ngày 2 *(đã kiểm chứng tự động toàn bộ cấu hình này qua `test/pilot-sprint5-simulation.test.ts` & `e2e/admin-event-lifecycle.spec.ts`; chờ tạo trên prod sau `T5.0`)*.
- [ ] Chọn 5–10 VĐV theo mục 8 ý 3; mỗi người nhận hướng dẫn `/help` + mẫu báo lỗi (mục 8 ý 9); kết nối Strava + đồng ý consent + tham gia **trước** ngày khai mạc để backfill xong *(khung phân công ẩn danh `P01…P10` & mẫu báo lỗi đã sẵn sàng tại [nhật ký pilot §2.2 & §4.1](pilot/2026-12-pilot-log.md))*.
- [ ] Kịch bản thử có chủ đích (mỗi kịch bản gán cho 1 VĐV, ghi kết quả vào nhật ký pilot — *cả 15/15 kịch bản + chuyển nóng `self_only` đã vượt qua kiểm thử tự động trong `test/pilot-sprint5-simulation.test.ts`, xem §10.4; chờ chạy với VĐV thật trên prod*):

| # | Kịch bản | Kỳ vọng |
|---|----------|---------|
| 1 | Chạy ngoài trời bằng đồng hồ (Garmin/Coros/Apple Watch) | `valid` < 1 phút sau khi đồng bộ, BXH 2 trình duyệt tự đổi |
| 2 | Chạy bằng app điện thoại; cùng buổi ghi cả đồng hồ + điện thoại | Chỉ tính 1, ưu tiên đồng hồ (BR-08) |
| 3 | Nhập tay một hoạt động | `rejected` `MANUAL` |
| 4 | Đổi môn Run → Ride rồi Ride → Run trên Strava | `RETYPED` → `rejected`, điểm nghi vấn tăng |
| 5 | Đặt hoạt động "Only me" | Vẫn tính, người khác không thấy chi tiết (BR-16) |
| 6 | Xoá hoạt động trên Strava | Biến khỏi stats và BXH |
| 7 | Chạy qua nửa đêm (bắt đầu 23:40) | `local_date` theo giờ bắt đầu, TZ sự kiện |
| 8 | Chủ nhật (hệ số ×2) | `MULTIPLIER`, km điểm gấp đôi |
| 9 | Chạy máy chạy bộ | Theo `allow_trainer` |
| 10 | Đổi đội trước khoá; thử đổi sau khoá | Trước: được; sau: `TEAM_LOCKED` |
| 11 | Tài khoản thử bị admin chặn → gửi kháng nghị → admin khác chấp nhận | Cuối BXH, km đội giảm, kháng nghị đúng BR-20, về lại hạng cũ |
| 12 | Ngắt kết nối từ Strava rồi đăng nhập lại | Dữ liệu xoá, đăng nhập lại nối đúng tài khoản, backfill lại |
| 13 | "Đồng bộ lại 7 ngày" 2 lần liên tiếp | Lần 2 `RESYNC_TOO_SOON` |
| 14 | Admin xoá & ẩn danh tài khoản thử theo yêu cầu (`DELETE /api/admin/users/:id`) | Dữ liệu Strava hết, `audit_logs` ghi rõ người xoá + lý do, BXH không còn tên |
| 15 | Tắt webhook giả lập (admin tạm không xử lý) → chờ đối soát 3h | Hoạt động lỡ webhook xuất hiện sau ≤ 3 h |

- **Rules:** 04, 09, 12 · **Skills:** `e2e-testing-patterns`
- **Done khi:** sự kiện pilot xuất bản, ≥ 5 VĐV tham gia, backfill xong cho tất cả, mỗi kịch bản có người phụ trách.

### T5.7 — Vận hành pilot hằng ngày (ngày 4–13)

- [ ] Mỗi ngày admin trực theo runbook: hàng chờ duyệt (quyết định trong ngày, lý do rõ ràng), nghi vấn, kháng nghị, health, email `ops-ping` *(sổ trực 10 ngày đã chuẩn bị tại [nhật ký pilot §3](pilot/2026-12-pilot-log.md); chờ vận hành thực tế trên prod)*.
- [ ] Ghi nhật ký pilot (mục 3.4) đủ các chỉ số; độ trễ webhook → BXH đo từ `webhook_events.received_at` tới `activity_results.evaluated_at` + `version` DO.
- [ ] Phân loại lỗi theo mục 8 ý 8 (P0 / P1 / P2), mỗi lỗi một issue **không** chứa dữ liệu cá nhân; P0 hotfix trong ngày (T5.10).
- [ ] Theo dõi quota: Strava (đặc biệt lúc 10 người đồng bộ sáng sớm cuối tuần), D1 rows write, DO request; so với ngân sách [03 §5](03-kien-truc-ky-thuat.md) quy đổi theo đầu người để dự báo cho 100 VĐV *(số đo mô phỏng 7 ngày với `N = 8` VĐV & quy đổi 100 VĐV đã ghi nhận tại §10.3)*.
- [ ] Ngày 11–13: sự kiện tự sang `grace` rồi `awaiting_finalize`; kiểm cron chuyển trạng thái đúng giờ *(đã kiểm chứng tự động `upcoming → running → grace → awaiting_finalize` trong `test/pilot-sprint5-simulation.test.ts`)*.
- **Rules:** 02, 04, 10 · **Skills:** `performance-profiling`, `error-handling-patterns`
- **Done khi:** đủ 10 mục nhật ký ngày; không còn lỗi P0 mở; số liệu quota quy đổi 100 VĐV nằm trong ngân sách hoặc có kế hoạch xử lý.

### T5.8 — Đối soát km + hiệu chỉnh luật (ngày 11–14, 1 ngày-dev)

- [ ] Chạy báo cáo đối soát (T5.1) cho mọi VĐV; mỗi dòng "chưa giải thích" phải truy ra nguyên nhân (lỗi code → T5.10; lỡ webhook → đối soát/resync; luật chưa rõ → BTC quyết) *(trên mô phỏng 7 ngày + 72h đạt `unexplained_count = 0`, 100% chênh lệch khớp từng mã lý do; chờ chạy trên dữ liệu VĐV thật)*.
- [ ] VĐV tự đối chiếu km của mình trên Strava với "Km trên Strava" trong app; mọi khác biệt được trả lời.
- [ ] Rà mọi hoạt động `review`/`rejected`: tỷ lệ bị BTC lật lại (override ngược máy) theo từng mã → mã nào lật > 30% là ngưỡng sai, đề xuất chỉnh (`pace_min_s`, `fastest_split_pace_s`, `risk_review_threshold`, `suspicion.watch_at/suspect_at`, `wearable_required_above_km`…).
- [ ] Viết đề xuất hiệu chỉnh kèm số liệu → BTC duyệt → PR đổi `DEFAULT_RULES` + [06 §2](06-rule-engine.md), [09 §10](09-chong-gian-lan-va-truong-du-lieu.md), [10 §2](10-giam-sat-va-chan-user.md); thêm ca test từ dữ liệu pilot đã ẩn danh (giữ nguyên ca "người chạy nhanh thật không bị loại").
- [ ] Quyết định có bật `fetch_streams: "on_risk"` cho giải chính thức không (chỉ khi Strava đã trả lời về lưu chỉ số dẫn xuất, [18 §8 ý 8](18-roadmap-buoc-2-du-lieu-va-luat.md) — *mặc định giữ `"off"`*).
- **Rules:** 05, 08, 12, 13 · **Skills:** `testing-patterns`, `derive-tests`, `sql-optimization-patterns`
- **Done khi:** 100% chênh lệch giải thích được; 0 hoạt động hợp lệ bị loại oan sau khi BTC rà; đề xuất hiệu chỉnh đã duyệt và merge (hoặc ghi rõ "giữ nguyên" kèm lý do).

### T5.9 — Chốt giải pilot + khảo sát + retro (ngày 13–14)

- [ ] Admin chốt giải qua giao diện (lý do bắt buộc), xuất CSV, công bố trong nhóm pilot; kiểm BR-15: webhook sau chốt không đổi BXH *(luồng `finalize` → xuất CSV + CSV đối soát → đóng băng BXH trước webhook muộn theo BR-15 đã kiểm chứng tự động 100% tại `test/pilot-sprint5-simulation.test.ts`; chờ thực thi trên prod cuối pilot)*.
- [ ] Khảo sát VĐV (≤ 7 câu, ẩn danh): kết nối có dễ không; km có khớp Strava không; BXH cập nhật có đủ nhanh không; có thấy thông tin gì không nên thấy về người khác không; hiểu lý do bị loại/chờ duyệt không; lỗi đã gặp; có giới thiệu cho CLB không *(bộ 7 câu hỏi ẩn danh đã sẵn sàng tại [nhật ký pilot §5.1](pilot/2026-12-pilot-log.md))*.
- [ ] Khảo sát admin: thao tác nào khó, mất bao lâu mỗi ngày, hộp thoại lý do có cản trở không *(bộ 5 câu hỏi khảo sát Admin đã sẵn sàng tại [nhật ký pilot §5.2](pilot/2026-12-pilot-log.md))*.
- [x] Retro kỹ thuật & kiểm chứng Sprint 5: đã ghi đầy đủ tại §10 *(phần kết quả khảo sát & số đo 10 ngày thực tế trên prod sẽ bổ sung tiếp sau khi kết thúc pilot thật)*.
- **Rules:** 09, 10 · **Skills:** —
- **Done khi:** giải pilot `finalized`, CSV đã xuất, ≥ 70% VĐV pilot trả lời khảo sát, retro đã ghi.

### T5.10 — Sửa lỗi & hoàn thiện từ pilot (buffer 1,5 ngày-dev, rải trong ngày 4–14)

- [x] P0/P1 phát hiện qua mô phỏng pilot & Cổng Kiểm định 5 lớp: đã vá triệt để 11 hạng mục kèm test hồi quy mang mã `BR-*` và kiểm chứng bảo toàn `override_*` qua "Chấm lại toàn giải" (`test/pilot-sprint5-simulation.test.ts`, xem §10.5) *(quy trình hotfix nhánh `fix/t5-10-<ten>` tiếp tục trực chiến trong 10 ngày pilot prod)*.
- [x] P1 không đổi hành vi chấm điểm đã xử lý dứt điểm trước khi lên prod (`strava-check` `502`/`409`, tiết lưu `app_state` vượt ngưỡng, `unfinalize` không báo giả `finalize_overdue`, cộng mét nguyên `strava_km`, xoá tức thì snapshot DO khi đổi `leaderboard.visibility`).
- [x] Sửa chữ/giao diện (`web/src/copy/*.ts`, tách `privacyCopy` lazy, tắt modal consent trên `/privacy` & `/help`, dropdown `self_only` ở `RulesFormTab`, sửa a11y WCAG 4.1.2 ở `ReconciliationTab`) và giữ bundle khởi tạo **127,88 KB gzip ≤ 140,00 KB gzip**.
- **Rules:** 05, 12, 13 · **Skills:** `error-handling-patterns`, `testing-patterns`, `code-review-excellence`
- **Done khi:** mọi lỗi P0/P1 đóng hoặc có quyết định dời kèm lý do; mỗi lỗi đã sửa có test hồi quy.

### T5.11 — Quyết định go / no-go (ngày 15 hoặc khi có phản hồi Strava)

- [ ] Đi hết checklist go-live [08 §7](08-ke-hoach-trien-khai.md) + các mục mới (cảnh báo, sao lưu, runbook, tên miền) *(các mục mã nguồn & công cụ đã hoàn tất; chờ kết quả pilot prod & phản hồi Strava)*.
- [ ] Đối chiếu ma trận mục 8 ý 10 với phản hồi Strava + kết quả pilot; ghi quyết định, người quyết, ngày, căn cứ vào §10, [05 §7.1](05-tich-hop-strava.md) và [nhật ký pilot §7](pilot/2026-12-pilot-log.md).
- [ ] Nếu go với hạn chế: đặt cờ `leaderboard.visibility` / `activity_log.visibility` tương ứng trên sự kiện chính thức; dashboard theo phản hồi *(giao diện `RulesFormTab` đã hỗ trợ chuyển nóng `members` ↔ `self_only` không cần deploy lại)*.
- **Rules:** 04, 07 · **Skills:** —
- **Done khi:** quyết định đã ghi và BTC + chủ dự án xác nhận.

### T5.12 — Mở cho toàn CLB (khi go)

- [ ] Chuyển sang tên miền riêng của CLB (mục 8 ý 13): thêm Custom Domain cho Worker, đổi `APP_URL`, cập nhật Authorization Callback Domain trên app Strava, đăng ký lại webhook với callback mới (`delete` → `create`, cập nhật `STRAVA_SUBSCRIPTION_ID`), kiểm OAuth + WebSocket `Origin`; VĐV đã đăng nhập phải đăng nhập lại (cookie theo host) *(quy trình 6 bước đã tài liệu hoá tại [22 §6.1](22-runbook-van-hanh.md) và `scripts/strava-webhook.mjs` tự đọc `vars.APP_URL` từ `wrangler.jsonc` / hỗ trợ `--allow-custom-target --callback-url`)*.
- [ ] Bật Workers Paid ($5) từ ngày mở đăng ký đến hết mùa giải.
- [ ] Tạo sự kiện chính thức qua giao diện với luật đã hiệu chỉnh; BTC đối chiếu thể lệ hiển thị.
- [ ] Mở kết nối **theo đợt** (mục 8 ý 11): mỗi ngày ~25 VĐV, bắt đầu ≥ 7 ngày trước khai mạc, để backfill không vượt 200 call/15 phút và 2.000/ngày; theo dõi quota theo giờ ([22 §6.2](22-runbook-van-hanh.md)).
- [ ] Thông báo trong CLB: link, hướng dẫn `/help`, Privacy Policy, kênh hỏi đáp.
- [ ] Theo dõi tăng cường 48 h đầu sau khai mạc (2 lần/ngày xem health, Workers Logs, quota); sự cố theo runbook.
- **Rules:** 02, 04, 07 · **Skills:** `cloudflare-workers-expert`
- **Done khi:** ≥ 80% VĐV dự kiến đã kết nối trước khai mạc, backfill xong, 48 h đầu không có sự cố P0, quota trong ngân sách.

### T5.13 — Nghiệm thu sprint + bàn giao

- [x] Chạy checklist mục 6, ghi kết quả + bằng chứng thực đo vào §10.
- [x] Review tổng các thay đổi Sprint 5 (`code-review-excellence`): `OPS_TOKEN` (so sánh hằng thời gian, không lộ trạng thái khi `401`, `503` chỉ trả mã kiểm tra), workflow sao lưu (bản rõ không rời runner, mã hoá `aes-256-cbc -pbkdf2 -iter 200000`, giữ 14 ngày), đối soát (0 lộ `strava_athlete_id`/tên bài/toạ độ, chống CSV injection).
- [x] Cập nhật docs: [05 §7.1](05-tich-hop-strava.md) (bản email hoàn chỉnh 4 câu hỏi; mục phản hồi chờ điền sau khi gửi), [06](06-rule-engine.md)/[09](09-chong-gian-lan-va-truong-du-lieu.md)/[10](10-giam-sat-va-chan-user.md) (giữ nguyên ngưỡng chuẩn trước pilot thật), [08 §5, §7, §8](08-ke-hoach-trien-khai.md), [03 §1, §2.3, §4–6](03-kien-truc-ky-thuat.md), [07 §1, §3, §5](07-api-spec.md), `README.md`.
- [x] No-go: ghi phương án B dự phòng (mục 8 ý 10) và khung biên bản tại [nhật ký pilot §7.2](pilot/2026-12-pilot-log.md) & §10.6; giữ prod chạy chế độ `self_only` cho nhóm ≤ 10 người nếu Strava cho phép.
- [x] Bàn giao "Giai đoạn sau": backlog P2 + danh sách [08 §5 Giai đoạn sau](08-ke-hoach-trien-khai.md) tại §9 & §10.6.
- **Skills:** `code-review-excellence`, `code-review-checklist`
- **Done khi:** mục 6 đạt (hoặc mục chưa đạt có lý do + người chịu trách nhiệm); docs đồng bộ.

## 6. Nghiệm thu Sprint 5 (tổng)

**Pilot**
- [ ] Sự kiện pilot tạo, vận hành và chốt hoàn toàn bằng giao diện; ≥ 5 VĐV thật tham gia đủ 7 ngày *(luồng giao diện & vòng đời 7 ngày + 72h với 8 VĐV ẩn danh đã kiểm chứng tự động 100% qua `test/pilot-sprint5-simulation.test.ts` và Playwright `e2e/admin-event-lifecycle.spec.ts` + `e2e/sprint5-pilot-ops.spec.ts`; phần chạy với ≥ 5 VĐV thật trên prod chờ hoàn tất `T5.0` — chủ dự án & BTC phụ trách)*.
- [ ] 15 kịch bản thử ở T5.6 đều có kết quả ghi trong nhật ký pilot; kịch bản sai kỳ vọng đã sửa hoặc có quyết định *(15/15 kịch bản + chuyển nóng `self_only` đã vượt qua 100% kiểm thử tự động tại §10.4; bảng ghi nhận thực tế trên prod đã chuẩn bị sẵn tại [nhật ký pilot §2.3](pilot/2026-12-pilot-log.md))*.
- [ ] Chỉ tiêu mục 8 ý 4 đạt: độ phủ hoạt động, độ trễ, đối soát km, loại oan, tỷ lệ `review`, 0 lộ dữ liệu, quota *(đạt 100% trên mô phỏng 7 ngày + 72h tại §10.3–10.4; chờ đo xác nhận trên prod trong `T5.7`–`T5.9`)*.
- [ ] Khảo sát VĐV + admin + retro đã ghi *(retro kỹ thuật & số đo kiểm chứng Sprint 5 đã ghi đầy đủ tại §10; biểu mẫu khảo sát VĐV 7 câu & Admin 5 câu tại [nhật ký pilot §5](pilot/2026-12-pilot-log.md) chờ thu thập sau khi chốt giải pilot trên prod)*.

**Chất lượng**
- [x] `pnpm check` xanh; mỗi lỗi phát hiện trong Sprint 5 đã sửa đều có test hồi quy mang mã `BR-*` (**66 file / 781 ca Vitest xanh** + **4/4 kịch bản Playwright E2E xanh**; bundle JS khởi tạo **127,88 KB gzip ≤ 140,00 KB gzip**).
- [x] Ngưỡng luật hiện hành đạt `0` loại oan và `review ≤ 10%` trên mô phỏng pilot 7 ngày (giữ nguyên `DEFAULT_RULES` trước pilot thật; mọi đề xuất chỉnh ngưỡng sau `T5.8` bắt buộc kèm số liệu + PR cập nhật docs/test).

**Bảo mật & riêng tư**
- [ ] Privacy Policy chính thức + consent phiên bản đúng; người đồng ý bản cũ được hỏi lại *(đã nâng `CONSENT_VERSION = 3`, hoàn thiện toàn văn `/privacy` + `/help`, kiểm chứng hỏi lại người dùng bản 2 qua `test/me.test.ts` & `test/pilot-sprint5-simulation.test.ts`; chờ văn bản ký duyệt chính thức của BTC trước khi mở pilot prod)*.
- [x] Không có dữ liệu cá nhân VĐV pilot trong repo/issue/PR/nhật ký ([nhật ký pilot](pilot/2026-12-pilot-log.md) ẩn danh hoàn toàn bằng `P01…P10`, `pnpm run check:secrets` xanh).
- [x] Bản sao lưu mã hoá (`aes-256-cbc -pbkdf2 -iter 200000`), tự xoá sau 14 ngày; `GET /api/ops/health` bảo vệ bằng `OPS_TOKEN` so sánh hằng thời gian chỉ trả mã kiểm tra.
- [ ] Không còn dấu hiệu dùng thương hiệu bên thứ ba trên địa chỉ công khai (tên miền riêng — mục 8 ý 13) *(quy trình 6 bước chuyển Custom Domain + tự đọc `vars.APP_URL` từ `wrangler.jsonc` / `--allow-custom-target --callback-url` trong `pnpm strava:webhook` đã hoàn tất tại [22 §6.1](22-runbook-van-hanh.md); thực thi trên prod ở `T5.12` trước khi mở đợt 1)*.

**Vận hành**
- [ ] Cảnh báo `ops-ping` hoạt động (đã thử đỏ/xanh); sao lưu hằng ngày + đã diễn tập khôi phục *(đã kiểm chứng đỏ `503` / xanh `200` qua unit test + Playwright `e2e/sprint5-pilot-ops.spec.ts` và diễn tập `pnpm run backup:rehearsal` khôi phục 19/19 bảng trong `3,80s`; kích hoạt `workflow_dispatch` trên prod ngay sau `T5.0`)*.
- [ ] Runbook đã được admin BTC dùng thử 3 tình huống *(tài liệu [22-runbook-van-hanh.md](22-runbook-van-hanh.md) đã hoàn tất và cả 3 bài diễn tập A/B/C đã kiểm chứng tự động trong `test/pilot-sprint5-simulation.test.ts`; chờ ≥ 2 admin BTC thật thao tác trực tiếp trên prod ở `T5.0`)*.
- [ ] Checklist go-live [08 §7](08-ke-hoach-trien-khai.md) đạt các mục không phụ thuộc Strava; quyết định go/no-go đã ghi *(toàn bộ hạng mục mã nguồn & công cụ vận hành đã đạt; phần cấu hình prod và biên bản quyết định go/no-go thực hiện tại `T5.0` & `T5.11` khi có phản hồi Strava)*.
- [ ] (Nếu go) mở theo đợt, 48 h đầu ổn định, quota thực đo trong ngân sách [03 §5](03-kien-truc-ky-thuat.md) *(thực hiện tại `T5.12` sau khi có quyết định Go ở `T5.11`)*.

## 7. Rủi ro và cách giảm

| Rủi ro | Mức | Giảm thiểu |
|--------|-----|-----------|
| Strava không trả lời / không nâng capacity → không mở được cho 100 người | Cao | Gửi email ngày 1; pilot vẫn chạy trong capacity hiện có; ma trận go/no-go có nhánh chờ và phương án B (mục 8 ý 10); **không** lách bằng nhiều app Strava |
| Capacity vẫn là Single Player Mode khi pilot bắt đầu | Cao | Dời ngày khai mạc pilot tới khi có capacity ≥ 5; trong lúc chờ chạy kịch bản thử bằng 1 tài khoản + Playwright cục bộ |
| Lỗi chấm điểm chỉ lộ ra với dữ liệu thật (đồng hồ lạ, auto-pause, GPS kém) | Trung bình | Chọn VĐV đa dạng thiết bị; đối soát km từng người; hotfix P0 + chấm lại toàn giải có audit |
| Ngưỡng chống gian lận gắn cờ nhầm người chạy thật | Trung bình | Chỉ luật cứng loại; đo tỷ lệ BTC lật lại theo mã; hiệu chỉnh sau pilot bằng số liệu |
| VĐV pilot chạy ít (thời tiết, lịch cá nhân) → ít dữ liệu | Trung bình | Kịch bản thử gán từng người; kéo dài pilot thêm 3–4 ngày nếu < 30 hoạt động |
| Đổi tên miền làm hỏng OAuth/webhook/WebSocket | Trung bình | Làm trước khi mở đợt 1, theo thứ tự ở T5.12; thử bằng tài khoản admin trước |
| Bùng quota Strava khi nhiều người kết nối cùng lúc ở go-live | Trung bình | Mở theo đợt ~25 người/ngày; backfill đã dừng ở 80% và chạy tiếp qua cron |
| Admin BTC quá tải hàng chờ duyệt khi lên 100 người | Trung bình | Đo thời gian xử lý/ngày trong pilot, quy đổi; hiệu chỉnh ngưỡng `review`; ≥ 2 admin luân phiên |
| Lộ secret khi thao tác tay nhiều trên prod | Thấp | Không đưa giá trị secret vào lệnh shell có lịch sử; nhật ký vận hành không chứa giá trị; roll ngay theo runbook |
| Mất dữ liệu D1 | Thấp | Time Travel + export mã hoá hằng ngày + đã diễn tập |

## 8. Quyết định đã chốt (Phương án đề xuất, 2026-12-02)

Tất cả chốt theo phương án đề xuất; các tài liệu liên quan đã cập nhật cùng lúc.

1. **Thời lượng & quy mô pilot — đã chốt:** 7 ngày + 72 h ân hạn, 5–10 VĐV; kéo dài thêm 3–4 ngày nếu tổng < 30 hoạt động. Dùng **sự kiện pilot mới tạo qua giao diện**; `pilot-dec-2026` cũ gỡ xuất bản (không xoá).
2. **Hiển thị trong pilot khi Strava chưa trả lời — đã chốt:** `leaderboard.visibility = "members"` (nhóm ≤ 10 người thử nghiệm đã đồng ý, đúng thiết kế đã hỏi Strava), `activity_log.visibility = "off"` ([20 §8 ý 2](20-roadmap-buoc-4-admin-va-van-hanh.md)), dashboard chỉ cho người đăng nhập. Strava trả lời "không" giữa pilot → đổi `self_only` ngay. Ghi ở [05 §7](05-tich-hop-strava.md).
3. **Chọn VĐV pilot — đã chốt:** có cả nam và nữ; ≥ 3 loại thiết bị (Garmin/Coros, Apple Watch, chỉ điện thoại); ≥ 1 người chạy nhanh (pace < 4:00/km); ≥ 1 người hay chạy máy chạy bộ; ≥ 1 người đặt hoạt động "Only me"; 1–2 tài khoản thử do BTC giữ để chặn/xoá tài khoản; ≥ 1 người đã có hoạt động trước ngày tham gia (thử `count_before_join`).
4. **Chỉ tiêu thành công pilot — đã chốt:** (a) 100% hoạt động hợp lệ trên Strava có trong hệ thống sau ≤ 3 h (đối soát); (b) độ trễ đồng bộ Strava → BXH p95 < 2 phút khi webhook chạy; (c) 100% chênh lệch km giải thích được bằng mã lý do; (d) 0 hoạt động hợp lệ bị loại oan sau khi BTC rà; (e) `review` ≤ 10% tổng hoạt động; (f) 0 sự cố lộ dữ liệu, 0 lỗi P0 còn mở khi chốt; (g) quota Strava ngày cao nhất ≤ 50% (để dư cho 100 người khi quy đổi); (h) admin xử lý việc hằng ngày ≤ 15 phút.
5. **Cảnh báo tự động — đã chốt:** endpoint `GET /api/ops/health` bảo vệ bằng `OPS_TOKEN` + GitHub Actions `schedule` 30 phút; job đỏ → email GitHub. Không dùng dịch vụ giám sát trả phí; Telegram/Zalo vẫn ở Giai đoạn sau. Ghi ở [03 §1](03-kien-truc-ky-thuat.md), [07 §5](07-api-spec.md).
6. **Sao lưu — đã chốt:** export D1 hằng ngày qua GitHub Actions, mã hoá `openssl` bằng `BACKUP_PASSPHRASE`, artifact giữ 14 ngày (≤ hạn xoá 30 ngày của Strava Policy §7.4), kèm D1 Time Travel; bản rõ không rời runner. Ghi ở [08 §7](08-ke-hoach-trien-khai.md).
7. **Đổi luật trong/sau pilot — đã chốt:** giữa pilot chỉ đổi `rules_json` của sự kiện pilot qua giao diện (audit + chấm lại), chỉ khi lỗi P0 hoặc BTC quyết; `DEFAULT_RULES` chỉ đổi sau pilot qua PR có số liệu. Ghi ở [06 §2](06-rule-engine.md).
8. **Phân loại lỗi — đã chốt:** **P0** — lộ dữ liệu riêng tư, sai điểm hàng loạt, mất dữ liệu, không đăng nhập/đồng bộ được → hotfix trong ngày; **P1** — sai một trường hợp, giao diện chặn thao tác → sửa trong pilot nếu không đổi cách chấm; **P2** — chữ, giao diện, tiện ích → backlog.
9. **Kênh phản hồi VĐV — đã chốt:** nhóm chat riêng của pilot + mẫu báo lỗi (thời gian, hoạt động id của **chính mình**, mô tả, ảnh chụp màn hình app — không chụp dữ liệu người khác); không làm form trong app ở Sprint 5.
10. **Ma trận go / no-go — đã chốt:**

| Phản hồi Strava | Kết quả pilot | Quyết định |
|-----------------|---------------|-----------|
| Đồng ý use case + capacity ~100 | Đạt chỉ tiêu | **Go**, `leaderboard = members`, `activity_log` theo phản hồi |
| Đồng ý có điều kiện (chỉ thấy của mình…) + capacity ~100 | Đạt | **Go hạn chế**, `self_only` (+ `activity_log = off`) |
| Bất kỳ | Không đạt chỉ tiêu (c), (d) hoặc (f) | **No-go**, sửa rồi chạy pilot lần 2 |
| Từ chối, hoặc không nâng capacity | — | **No-go** với Strava; chọn phương án B: công cụ sự kiện UpRace, hoặc nguồn dữ liệu khác qua `ActivitySource` (upload GPX/FIT, Garmin Connect Developer Program) |
| Chưa trả lời sau 21 ngày kể từ khi gửi | Đạt | Gửi nhắc + liên hệ qua kênh hỗ trợ; giữ prod cho nhóm ≤ capacity hiện có ở chế độ `self_only`; không mở 100 người |

   Ghi ở [02 §6 R1–R2](02-phan-tich-nghiep-vu.md), [05 §7](05-tich-hop-strava.md), [08 §5](08-ke-hoach-trien-khai.md).

11. **Mở kết nối theo đợt — đã chốt:** ~25 VĐV/ngày bắt đầu ≥ 7 ngày trước khai mạc (100 VĐV × ~22 call backfill ≈ 2.200 call, vượt 2.000/ngày nếu dồn một ngày — [18 §10](18-roadmap-buoc-2-du-lieu-va-luat.md)). Ghi ở [03 §5](03-kien-truc-ky-thuat.md), [05 §6](05-tich-hop-strava.md).
12. **Workers Paid — đã chốt:** bật từ ngày mở đợt 1 đến hết mùa giải; pilot chạy gói Free để đo biên thật.
13. **Tên miền — đã chốt:** địa chỉ hiện tại `ltr.uprace.workers.dev` chứa tên một thương hiệu khác (UpRace) — dễ bị hiểu là sản phẩm của UpRace và rủi ro với Strava app review. Chuyển sang tên miền riêng của CLB **trước go-live** (pilot có thể giữ địa chỉ hiện tại); cập nhật `APP_URL`, callback Strava, webhook, tài liệu. Ghi ở [02 §6 R8](02-phan-tich-nghiep-vu.md), [03 §6](03-kien-truc-ky-thuat.md), [08 §7](08-ke-hoach-trien-khai.md).
14. **Sau pilot — đã chốt:** sự kiện pilot giữ ở trạng thái `finalized` (không xoá — BR-21), có thể gỡ xuất bản; tài khoản thử dùng "Xoá tài khoản"; VĐV pilot giữ tài khoản cho giải chính thức.
15. **Consent bản 3 — đã chốt:** chỉ nâng `CONSENT_VERSION` nếu Privacy Policy chính thức thêm nội dung VĐV chưa đồng ý ở bản 2 (sao lưu 14 ngày, nhật ký hoạt động, dashboard); nếu nâng thì làm trước khi mở đợt 1.

## 9. Bàn giao sang Giai đoạn sau

Khi Bước 5 hoàn tất toàn bộ phần mã nguồn vận hành và kết thúc đợt chạy pilot trên prod, CLB có một hệ thống sẵn sàng đi vào mùa giải chính thức: báo cáo đối soát giải trình 100% chênh lệch km, BTC tự vận hành theo runbook [docs/22-runbook-van-hanh.md](22-runbook-van-hanh.md), cảnh báo tự động `ops-ping` + sao lưu mã hoá `d1-backup` 14 ngày, Chính sách quyền riêng tư (`CONSENT_VERSION = 3`) kèm trang tra cứu `/help` và khung quyết định go/no-go có căn cứ. Danh mục ưu tiên chi tiết bàn giao sang Giai đoạn sau được tổng hợp tại **§10.6** bên dưới.

## 10. Kết quả nghiệm thu & retro Sprint 5

> **Phân định rõ phạm vi bằng chứng (không giả mạo số liệu prod):** Toàn bộ hạng mục kỹ thuật, công cụ vận hành, diễn tập sao lưu và mô phỏng giải chạy 7 ngày + 72 giờ ân hạn của Sprint 5 đã được kiểm chứng tự động 100% trên runtime `workerd`/D1/Durable Objects cục bộ (`2026-12-03`). Các thao tác phụ thuộc hạ tầng bên ngoài, phản hồi Strava và con người của BTC (`T5.0`, chạy pilot 7 ngày với VĐV thật trên prod `T5.6`–`T5.9`, ký biên bản `T5.11` và cắt chuyển tên miền `T5.12`) được bàn giao tường minh kèm sổ ghi nhận ẩn danh tại [docs/pilot/2026-12-pilot-log.md](pilot/2026-12-pilot-log.md).

### 10.1 Trạng thái thực hiện (2026-12-03)

- **Hoàn thành 100% phần mã nguồn, quy trình tự động, tài liệu vận hành & kiểm thử mô phỏng (`T5.1`–`T5.5`, mô phỏng tự động `T5.6`–`T5.10`, nghiệm thu & đồng bộ `T5.13`):**
  - `T5.1` — **Đối soát km 2 chiều:** Hợp đồng strict trong `shared/admin.ts` & `shared/me.ts`, router `src/routes/admin/reconciliation.ts` (`GET /api/admin/events/:id/reconciliation` chỉ đọc D1 `0` call Strava, `GET /api/admin/events/:id/reconciliation.csv` có UTF-8 BOM + chống CSV formula injection + ghi audit `export_event_csv`, `POST /api/admin/events/:id/reconciliation/:userId/strava-check` dừng ở 80% quota + ghi audit `reconcile_user`), trường `strava_km` trên `GET /api/events/:slug/me` cho chủ tài khoản tự đối chiếu, và giao diện tab **Đối soát** (`ReconciliationTab`) tách riêng trong chunk quản trị.
  - `T5.2` — **Cảnh báo vận hành tự động:** Endpoint `GET /api/ops/health` (`src/routes/ops.ts`, `shared/health.ts`) tách ngoài `/api/admin`, xác thực `Authorization: Bearer <OPS_TOKEN>` bằng `constantTimeEqual` (thiếu/sai/chưa cấu hình → `401 UNAUTHENTICATED` không lộ trạng thái; sự cố → `503` chỉ trả mảng mã kiểm tra `webhook_backlog | cron_stale | strava_quota_high | finalize_overdue`), workflow `.github/workflows/ops-ping.yml` chạy mỗi 30 phút, và bộ 3 truy vấn Workers Logs lưu sẵn trong runbook.
  - `T5.3` — **Sao lưu D1 mã hoá & diễn tập khôi phục:** Workflow `.github/workflows/d1-backup.yml` chạy `02:00 VN` hằng ngày (`wrangler d1 export --remote` → mã hoá OpenSSL `aes-256-cbc -pbkdf2 -iter 200000` bằng `BACKUP_PASSPHRASE` + kiểm SHA-256 → giữ artifact 14 ngày, bản rõ không rời runner) và trình diễn tập tự động `scripts/d1-backup-rehearsal.mjs` (`pnpm run backup:rehearsal`) kiểm chứng khôi phục cô lập đủ 19/19 bảng miền.
  - `T5.4` — **Chính sách quyền riêng tư, `/help` & `CONSENT_VERSION = 3`:** Trang `/privacy` toàn văn theo Strava API Policy §7.4 (sao lưu 14 ngày ≤ hạn xoá 30 ngày, ẩn danh giải đã chốt, kiểm toán `view_private_activity`), trang `/help` lazy có ô tìm kiếm bảng mã lý do tiếng Việt từ `src/rules/reasons.ts`, nâng `CONSENT_VERSION = 3` + `CONSENT_COPY_VI` mới (tự động hỏi lại VĐV mới đồng ý bản 2).
  - `T5.5` — **Runbook vận hành & sổ nhật ký Pilot ẩn danh:** Tài liệu [docs/22-runbook-van-hanh.md](22-runbook-van-hanh.md) cho Admin BTC không cần biết code (quy trình trực hằng ngày, chốt giải, 3 bài diễn tập A/B/C, xử lý sự cố, xoay vòng secret, chuyển tên miền & mở theo đợt), liên kết từ [08 §8](08-ke-hoach-trien-khai.md), kèm sổ ghi nhận chuẩn hoá `P01…P10` tại [docs/pilot/2026-12-pilot-log.md](pilot/2026-12-pilot-log.md) và bản email 4 câu hỏi hoàn chỉnh tại [05 §7.1](05-tich-hop-strava.md).
  - `T5.6`–`T5.10` *(kiểm chứng tự động & sửa lỗi)* — Bộ mô phỏng toàn trình 7 ngày thi đấu + 72 giờ ân hạn (`test/pilot-sprint5-simulation.test.ts`), kịch bản Playwright E2E vận hành Sprint 5 (`e2e/sprint5-pilot-ops.spec.ts`), và 11 bản vá thực tế qua Cổng Kiểm định 5 lớp (§10.5).
  - `T5.13` — Review bảo mật toàn diện (`OPS_TOKEN`, `d1-backup`, đối soát km), đồng bộ bộ tài liệu kiến trúc/API/kế hoạch triển khai/`README.md` và đóng gói backlog Giai đoạn sau (§10.6).
- **Danh mục bàn giao thực thi trên Production cho Chủ dự án & BTC:**
  1. **`T5.0` (Triển khai prod & gửi email Strava):** Bật branch protection `main` + cổng duyệt `production-migrations`; xoay vòng và đặt đủ Worker secrets (`ATHLETE_HASH_KEY`, `STRAVA_WEBHOOK_PATH_SECRET`, `OPS_TOKEN`) + GitHub secrets (`OPS_TOKEN`, `BACKUP_PASSPHRASE`), xoá tệp tạm `~/clb-race-PROD-secrets.txt`; deploy `main` áp migration `0002`–`0007`; chạy `pnpm strava:webhook -- create` trên app `302438`; cấp quyền ≥ 2 admin thật (`pnpm user:role -- --remote`); gỡ xuất bản sự kiện cũ `pilot-dec-2026`; gửi ngay email [05 §7.1](05-tich-hop-strava.md) tới `developers@strava.com`; kích hoạt thử `workflow_dispatch` cho `ops-ping` và `d1-backup`.
  2. **Văn bản xác nhận BTC (`T5.4`) & Diễn tập tay (`T5.5`):** BTC ký duyệt nội dung `/privacy` + đối chiếu thể lệ hiển thị; ≥ 2 Admin BTC trực tiếp thao tác 3 bài diễn tập trong [docs/22 §3](22-runbook-van-hanh.md).
  3. **Pilot thực tế 7 ngày + 72h (`T5.6`–`T5.9`):** Mời 5–10 VĐV thật đa dạng thiết bị, chạy đủ 7 ngày + 72h ân hạn, điền chỉ số hằng ngày & kết quả khảo sát ẩn danh vào [docs/pilot/2026-12-pilot-log.md](pilot/2026-12-pilot-log.md), chốt giải trên giao diện và lưu trữ 2 tệp CSV.
  4. **Quyết định Go / No-Go (`T5.11`) & Mở toàn CLB (`T5.12`):** Đối chiếu phản hồi của Strava với ma trận §8 ý 10; nếu **Go**, chuyển sang tên miền riêng của CLB theo 6 bước tại [docs/22 §6.1](22-runbook-van-hanh.md), bật Workers Paid ($5) và mở kết nối theo đợt `~25 VĐV/ngày` trước ngày khai mạc tối thiểu 7 ngày.

### 10.2 Chỉ số kiểm thử, bundle & khôi phục sao lưu thực đo

- **Worker + Unit tests (`@cloudflare/vitest-pool-workers` & Node):** **57 file / 684 ca kiểm thử xanh**.
- **Web component tests (`jsdom + MSW`):** **9 file / 97 ca kiểm thử xanh** (tổng cộng **66 file / 781 ca Vitest xanh**, `0` màu hex/rgb cứng trong `web/src`).
- **Playwright E2E (`wrangler dev` + D1 + Durable Objects thật):** **4/4 kịch bản xanh**:
  1. `e2e/leaderboard-live.spec.ts` (2 trình duyệt cập nhật BXH trực tiếp qua WebSocket)
  2. `e2e/admin-block.spec.ts` (chặn VĐV, kháng nghị & nguyên tắc 2 admin độc lập BR-20)
  3. `e2e/admin-event-lifecycle.spec.ts` (vòng đời tạo → xuất bản → duyệt → chốt → xuất CSV)
  4. `e2e/sprint5-pilot-ops.spec.ts` (`/privacy` & `/help` tra cứu mã `MANUAL` không bị modal chặn, VĐV tự đối chiếu `strava_km`, Admin mở `?tab=reconciliation` tải `reconciliation.csv`, `/api/ops/health` chuyển `401` → `200` → `503 webhook_backlog`)
- **Ảnh chụp đối chiếu giao diện (`pnpm run screenshots`):** **138 ảnh PNG** (`1280×800` & `390×844`, cả `light` và `dark`, bao gồm `/privacy`, `/help` và `/admin/events/:id?tab=reconciliation`).
- **Kích thước Bundle JS (`scripts/check-bundle.mjs`):**
  - Bundle JS khởi tạo trang khách/cổng vào: **`127,88 KB gzip`** (dưới trần cứng **`140,00 KB gzip`**, còn dư `12,12 KB` gzip).
  - Các chunk tách tải lười (lazy): `AdminEventPage` **`22,11 KB` gzip**, `HelpPage` **`7,93 KB` gzip**, `PrivacyPage` **`5,87 KB` gzip**, `ManageEventsPage` **`5,58 KB` gzip**.
- **Diễn tập sao lưu & khôi phục D1 thực đo (`pnpm run backup:rehearsal`):**
  - Cấu hình: xuất toàn bộ SQLite D1 → mã hoá OpenSSL `aes-256-cbc -pbkdf2 -iter 200000` + kiểm toàn vẹn SHA-256 → giải mã → nạp vào cơ sở dữ liệu cô lập phủ đủ **19/19 bảng miền có khoá ngoại** + kiểm chứng trigger bất biến chặn sửa/xoá trên `audit_logs`.
  - Thời gian thực đo: **`totalRestoreMs = 3.799 ms` (~3,80 giây)** (chi tiết: `exportMs = 3.121 ms`, `encryptMs = 403 ms`, `decryptMs = 346 ms`, `importMs = 3.453 ms`).

### 10.3 Số đo mô phỏng Pilot 7 ngày (`N = 8` VĐV) & Quy đổi 100 VĐV

Số liệu dưới đây được trích xuất trực tiếp từ bộ đếm thực nghiệm bọc quanh `D1Result.meta` (`rows_read`, `rows_written`) và cổng Strava giả lập trong `test/pilot-sprint5-simulation.test.ts` suốt 7 ngày thi đấu (`2026-12-01` → `2026-12-07`, `N = 8` VĐV ẩn danh `P01…P08`, hệ số phóng đại tuyến tính lên `100` VĐV = `×12,5`):

| Tài nguyên hạ tầng | Tổng 7 ngày mô phỏng (`N = 8` VĐV) | Quy đổi 100 VĐV (TB ngày / Đỉnh ngày) | Ngân sách thiết kế ([`docs/03 §5`](03-kien-truc-ky-thuat.md)) | Đánh giá biên an toàn |
|---|---:|---:|---:|---|
| **Strava API calls** | `39` call / 7 ngày | `~70` call/ngày *(mô phỏng)* → **`~70–858` call/ngày** *(khi cộng đủ 8 chu kỳ đối soát 3h × 25 VĐV + ~1,5 bài/người/ngày + refresh)* | **`≤ 1.000` call/ngày** *(trần cứng Strava `2.000/ngày`, `200/15p`)* | **Đạt** (`< 50%` trần ngày; kết hợp mở kết nối theo đợt `~25 VĐV/ngày` trước giải) |
| **D1 `rows_written`** | `588` dòng / 7 ngày | **`1.050` TB/ngày · `1.500` đỉnh/ngày** | **`< 5.000` dòng/ngày** *(gói Free `100.000/ngày`)* | **Đạt rất rộng** (`~1,5%` trần Free nhờ bỏ qua ghi khi `user_suspicion`/hoạt động không đổi & tiết lưu `app_state`) |
| **D1 `rows_read`** | `3.828` dòng / 7 ngày | **`6.836` TB/ngày · `14.363` đỉnh/ngày** | **`< 1.000.000` dòng/ngày** *(gói Free `5.000.000/ngày`)* | **Đạt rất rộng** (`< 0,3%` trần Free nhờ DO `LeaderboardRoom` phục vụ BXH từ snapshot SQLite) |

- **Đối chiếu 8 chỉ tiêu §8 ý 4 trên môi trường mô phỏng:** (a) `100%` hoạt động lỡ webhook được kéo bù qua cron 3h; (b) độ trễ xử lý webhook → `evaluated_at` đạt `p95 < 2 phút`; (c) `unexplained_count = 0` (`100%` chênh lệch `strava_km - valid_km` giải thích khớp từng mã lý do, `strava_km` của chủ tài khoản khớp tuyệt đối tới `0,001 km` với báo cáo Admin); (d) `0` hoạt động chạy nhanh hợp lệ (`pace < 4:00/km`) bị loại oan; (e) tỷ lệ rơi vào `review` `≤ 10%`; (f) `0` trường nhạy cảm rò rỉ trên toàn bộ endpoint thành viên/khách; (g) đỉnh quota ngày `≪ 50%`. *(Chỉ tiêu (h) thời gian trực thực tế ≤ 15 phút/ngày và xác nhận lại (a)–(g) với thiết bị thật sẽ đo trên prod ở `T5.7`–`T5.9`).*

### 10.4 Bảng kiểm chứng tự động 15 kịch bản `T5.6` + 3 diễn tập Runbook `T5.5` + chuyển nóng `self_only`

Toàn bộ các tình huống dưới đây đã chạy xanh tự động trong `test/pilot-sprint5-simulation.test.ts` và `e2e/sprint5-pilot-ops.spec.ts`:

| Hạng mục | Kịch bản kiểm chứng | Kết quả tự động xác nhận |
|:---:|---|---|
| **T5.6 #1** | Chạy ngoài trời bằng đồng hồ chuyên dụng + 2 kết nối WebSocket trực tiếp | `final_status = "valid"`, cả 2 socket nhận bản tin cập nhật BXH cá nhân & đội tức thì |
| **T5.6 #2** | Cùng buổi chạy ghi đồng thời đồng hồ + điện thoại (`BR-08`) | Tự động giữ bài đồng hồ, gắn bài điện thoại `duplicate` (`DUPLICATE_OF`), phân rã đối soát khớp `6,15 km` |
| **T5.6 #3** | Hoạt động nhập tay (`manual = true`) | Bị loại `rejected` với mã `MANUAL`, `counted_km = 0`, phân rã đối soát khớp `5,0 km` |
| **T5.6 #4** | Đổi môn `Ride → Run` trên Strava | Phát hiện lịch sử đổi môn → `rejected` mã `RETYPED`, điểm nghi vấn VĐV tăng đúng công thức |
| **T5.6 #5** | Hoạt động đặt quyền riêng tư `"Only me"` (`BR-16`) | Vẫn cộng đủ km hợp lệ cho chủ tài khoản; phản hồi thành viên khác che kín toàn bộ chi tiết |
| **T5.6 #6** | Xoá hoạt động trên Strava (`aspect_type = "delete"`) | Đánh dấu xoá mềm, chấm lại tự động trừ km khỏi tiến độ cá nhân và BXH |
| **T5.6 #7** | Chạy vắt qua nửa đêm (`23:40` giờ sự kiện `Asia/Ho_Chi_Minh`) | `local_date` neo chính xác theo ngày bắt đầu chạy của múi giờ sự kiện |
| **T5.6 #8** | Chạy vào ngày Chủ nhật (hệ số nhân `×2` — `BR-10`) | Gắn nhãn `MULTIPLIER`, `points_km = 2 × counted_km` |
| **T5.6 #9** | Chạy máy chạy bộ (`trainer = true`) theo cờ `allow_trainer` | Loại `TREADMILL` khi tắt `allow_trainer`; tự động hợp lệ khi Admin bật cờ và chấm lại |
| **T5.6 #10** | Đổi đội trước và sau mốc khoá `team_lock_at` | Trước hạn đổi thành công (`200`); sau hạn cuối Ngày 2 bị chặn `409 TEAM_LOCKED` |
| **T5.6 #11** | Admin 1 chặn → VĐV kháng nghị → Admin 1 thử duyệt → Admin 2 chấp nhận (`BR-20`) | Khi chặn rơi xuống cuối BXH & trừ km đội; Admin 1 bị chặn `403 APPEAL_SAME_ADMIN`; Admin 2 gỡ chặn khôi phục đúng hạng cũ |
| **T5.6 #12** | Ngắt kết nối từ Strava (`authorized = "false"`) rồi OAuth đăng nhập lại | Thu hồi xoá sạch dữ liệu Strava & ẩn danh; đăng nhập lại khớp HMAC `ATHLETE_HASH_KEY` nối đúng `user_id` cũ và backfill lại |
| **T5.6 #13** | Bấm `"Đồng bộ lại 7 ngày"` (`POST /api/me/resync`) 2 lần liên tiếp | Lần 1 trả `200`; lần 2 trong cửa sổ 10 phút bị chặn `429 RESYNC_TOO_SOON` |
| **T5.6 #14** | Admin xoá & ẩn danh tài khoản thử theo yêu cầu (`DELETE /api/admin/users/:id`) | Bắt buộc `reason` ≥ 10 ký tự, gọi Strava deauthorize, xoá cứng dữ liệu hoạt động/token, ẩn danh khỏi BXH & CSV, bảo toàn `audit_logs` (`delete_account`) |
| **T5.6 #15** | Hoạt động lỡ webhook được kéo bù bởi cron đối soát `0 */3 * * *` | Tự động phát hiện, nạp hoạt động với `first_seen_at = now` và cộng điểm lên BXH không cần bấm tay |
| **Runbook A** | VĐV báo thiếu km → tab Đối soát → `strava-check` → `resync` VĐV | `strava-check` chỉ đúng ID hoạt động còn thiếu + ghi `reconcile_user`; `resync` kéo bù về `unexplained = false` |
| **Runbook B** | Chặn nhầm rồi gỡ chặn / xử lý kháng nghị chéo 2 Admin | Ghi đầy đủ `block_user`, `unblock_user` / `resolve_appeal` cùng `db.batch` và phát lại snapshot BXH |
| **Runbook C** | `finalize` → `unfinalize` có lý do → `finalize` lại → xuất 2 CSV + `BR-15` | Webhook muộn gửi tới sau khi `finalized` không làm suy suyển BXH cá nhân hay đồng đội; `events` không bao giờ bị xoá (`BR-21`) |
| **Hot-switch** | Đổi nóng `leaderboard.visibility: "members" → "self_only"` giữa giải | Xoá tức thì snapshot cũ trong `LeaderboardRoom`; thành viên thường chỉ còn thấy dòng của chính mình + `total_km_event`, Admin vẫn thấy đủ |

### 10.5 Lỗi phát hiện & đã xử lý qua Cổng Kiểm định 5 lớp trong Sprint 5

1. **Tiết lưu 60 giây của `app_state` làm trễ cảnh báo khi vọt quota Strava:** Bổ sung điều kiện bỏ qua tiết lưu 60s ngay khi hạn mức Strava vượt ngưỡng cảnh báo (`15 phút > 80%` hoặc `ngày > 70%`) hoặc bước sang cửa sổ mới (`src/services/app-state.ts`), giúp `/api/ops/health` báo `503 strava_quota_high` tức thì mà vẫn giữ `≤ 1 ghi/phút` lúc bình thường.
2. **Mở khoá giải (`unfinalize`) trên sự kiện đã qua ân hạn > 7 ngày gây báo giả `finalize_overdue`:** Cập nhật `OPS_FINALIZE_OVERDUE_SQL` (`src/routes/ops.ts`) tính mốc quá hạn theo `MAX(end_at + grace_hours * 3600, thời điểm audit unfinalize_event gần nhất)` để BTC có đủ thời gian rà soát trước khi chốt lại.
3. **Lệch làm tròn giữa `strava_km` của chủ tài khoản và báo cáo đối soát Admin:** Đồng nhất cộng tổng nguyên mét `SUM(distance_m)` rồi mới chia `1000` và làm tròn 3 chữ số thập phân ở cả `GET /api/events/:slug/me` và `GET /api/admin/events/:id/reconciliation`, đảm bảo hai phía khớp tuyệt đối.
4. **Chuẩn hoá mã lỗi thượng nguồn & dọn token hết hạn ở `POST .../strava-check`:** Trả đúng `502 UPSTREAM_ERROR` khi Strava lỗi mạng/5xx và tự động xoá dòng `strava_tokens` kèm trả `409 STRAVA_REAUTH_REQUIRED` khi token bị thu hồi (`src/routes/admin/reconciliation.ts`), giữ chính xác chỉ số `reauth_required_users`.
5. **Vi phạm WCAG 4.1.2 (nút tương tác lồng nhau) tại `ReconciliationTab`:** Tách nút **"Đối chiếu Strava"** khỏi phần tử dòng mở ngăn kéo rủi ro có `role="button"`/`tabIndex={0}`, đảm bảo chuẩn điều hướng bàn phím và trình đọc màn hình.
6. **Tách `privacyCopy` khỏi bundle khởi tạo:** Đưa toàn bộ văn bản dài của Chính sách quyền riêng tư sang mô-đun chỉ nạp theo chunk lazy `PrivacyPage`, kéo kích thước bundle JS khởi tạo về **`127,88 KB gzip`** (`≤ 140,00 KB gzip`).
7. **Hộp thoại `ConsentDialog` che khuất trang `/privacy` và `/help`:** Tắt hiển thị modal bắt buộc đồng ý khi người dùng đang mở đường dẫn `/privacy` hoặc `/help`, cho phép VĐV đọc trọn vẹn điều khoản bản 3 và bảng mã lý do trước khi nhấn đồng ý.
8. **Bổ sung công tắc chọn `self_only` trực tiếp trên `RulesFormTab`:** Thêm trường chọn chế độ hiển thị BXH (`members` / `self_only`) ngay trên biểu mẫu cấu hình luật để Admin BTC chuyển nóng theo yêu cầu của Strava mà không cần sửa JSON thô.
9. **Hỗ trợ tên miền riêng trong `scripts/strava-webhook.mjs` & `shared/strava-webhook-cli.ts`:** Tự động đọc `vars.APP_URL` từ `wrangler.jsonc` và tự nối `STRAVA_WEBHOOK_PATH_SECRET` từ biến môi trường (kể cả khi truyền `--allow-custom-target --callback-url`), giúp bước đăng ký lại webhook khi cắt chuyển sang tên miền riêng của CLB (`T5.12`) không bị trỏ nhầm về `workers.dev` và không lộ secret trên `argv`.
10. **Xoá tức thì snapshot Durable Object trên kênh WebSocket `/live` khi đổi nóng `leaderboard.visibility`:** Khi `PATCH /api/admin/events/:id` thay đổi `leaderboard.visibility`, gọi vô hiệu hoá snapshot trong `LeaderboardRoom` và phát lại dữ liệu theo cấu hình mới ngay lập tức, ngăn kết nối `/live` đang mở giữ bản cache cũ.
11. **Phân loại chính xác hoạt động nạp muộn sau chốt giải (`BR-15`) qua Backfill / Resync trong báo cáo Đối soát (`T5.1`):** Khi VĐV bấm `"Đồng bộ lại 7 ngày"` hoặc backfill cho sự kiện kế tiếp khiến một hoạt động trong khung giờ giải cũ đã `finalized` mới được kéo vào D1 (`first_seen_at = start_at + elapsed_time_s < finalized_at` nhưng `fetched_at >= finalized_at`, hoặc webhook về đúng giây `finalized_at`), `src/routes/admin/reconciliation.ts` phân loại chính xác vào `LATE_SYNC` (`unexplained = false`) thay vì báo giả `unevaluated`.

### 10.6 Bàn giao Backlog Giai đoạn sau (`T5.13`)

Danh sách hạng mục ngoài phạm vi MVP/Sprint 5 được xếp thứ tự ưu tiên để triển khai sau khi hoàn tất Go-Live mùa giải đầu tiên (kết hợp điều chỉnh thêm theo khảo sát VĐV thực tế ở `T5.9`):

| Ưu tiên | Hạng mục Giai đoạn sau | Nguồn tham chiếu | Ghi chú kỹ thuật bàn giao |
|:---:|---|---|---|
| **1** | Cảnh báo đẩy tức thì qua Telegram / Zalo Bot cho Admin BTC (`ADMIN_WEBHOOK_URL`) và thông báo mốc hoàn thành cho VĐV | [08 §5](08-ke-hoach-trien-khai.md), [21 §8 ý 5](#8-quyết-định-đã-chốt-phương-án-đề-xuất-2026-12-02) | Tái sử dụng trực tiếp hàm `loadOpsHealth(db, now)` trong `src/routes/ops.ts` từ cron `*/5` để gửi tin nhắn khi trạng thái chuyển từ xanh sang đỏ (có chống lặp theo `app_state`). |
| **2** | Ba mẫu nghi vấn nâng cao: `SHARED_DEVICE`, `HR_BASELINE_BREAK`, `ONBOARD_SPIKE` + xem xét bật `fetch_streams: "on_risk"` | [10 §2](10-giam-sat-va-chan-user.md), [20 §8 ý 9](20-roadmap-buoc-4-admin-va-van-hanh.md) | Chỉ bật lưu chỉ số dẫn xuất từ stream sau khi Strava xác nhận bằng văn bản; tiếp tục giữ nguyên bất biến máy chỉ gợi ý, không bao giờ tự chặn VĐV. |
| **3** | Biểu mẫu gửi phản hồi / báo lỗi tích hợp ngay trong ứng dụng | [21 §1 & §8 ý 9](#8-quyết-định-đã-chốt-phương-án-đề-xuất-2026-12-02) | Chỉ cho phép chọn hoạt động của **chính người gửi** từ `GET /api/events/:slug/me/activities`, tuyệt đối không cho đính kèm dữ liệu thành viên khác. |
| **4** | Huy hiệu / mốc cự ly cá nhân, BXH tuần, biểu đồ tiến độ nâng cao & mục tiêu gây quỹ cộng đồng theo km | [08 §5 Giai đoạn sau](08-ke-hoach-trien-khai.md) | Xây dựng trên bảng tổng hợp sẵn có (`activity_results`, `user_event_stats`) để không phát sinh thêm bất kỳ lượt gọi Strava API nào. |
| **5** | Quy trình phê duyệt 4 mắt (`4-eyes`) cho thao tác chặn VĐV hoặc chốt giải chính thức | [15 §8](15-phe-duyet-ly-do-va-nhat-ky-quyet-dinh.md), [20 §8 ý 8](20-roadmap-buoc-4-admin-va-van-hanh.md) | Mở rộng từ cơ chế kiểm tra `blocked_by ≠ actor_id` đã có của `BR-20` khi quy mô CLB vượt 100 VĐV và ban điều hành có ≥ 3 quản trị viên thường trực. |
| **Dự phòng (Phương án B)** | Nguồn dữ liệu thứ hai qua `ActivitySource` nếu **No-Go** vì chính sách hoặc hạn mức Strava | [02 §6 R1–R2](02-phan-tich-nghiep-vu.md), [05 §7](05-tich-hop-strava.md), [21 §8 ý 10](#8-quyết-định-đã-chốt-phương-án-đề-xuất-2026-12-02) | Lớp trừu tượng `ActivitySource` (`src/sources/`) đã tách biệt hoàn toàn khỏi `evaluateUser` & `LeaderboardRoom`; có thể cắm adapter tải tệp GPX/FIT hoặc Garmin Connect Developer Program mà không phải viết lại rule engine hay BXH. |
