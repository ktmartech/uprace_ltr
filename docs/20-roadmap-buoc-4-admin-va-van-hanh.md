# 20 — Roadmap chi tiết Bước 4: Admin & vận hành (Sprint 4)

Chi tiết hoá "Sprint 4 — Admin & vận hành" của [08 §5](08-ke-hoach-trien-khai.md). Đọc kèm [12](12-quan-ly-su-kien.md) (quản lý sự kiện), [15](15-phe-duyet-ly-do-va-nhat-ky-quyet-dinh.md) (lý do bắt buộc, nhật ký quyết định), [10](10-giam-sat-va-chan-user.md) (điểm nghi vấn, chặn, kháng nghị), [16](16-bang-thi-dau.md) (bảng thi đấu), [13](13-chi-tiet-hoat-dong-va-nhat-ky.md) (nhật ký CLB, chi tiết hoạt động theo tier), [14](14-dashboard-tong-quan.md) (dashboard), [07 §1, §3, §5](07-api-spec.md) (API), [03 §2.3, §5](03-kien-truc-ky-thuat.md) (cron, quota), [02 §4](02-phan-tich-nghiep-vu.md) (BR-01, 14, 15, 17–36), [schema.sql](schema.sql) và `mockup/`. Kết quả Sprint 3: [19 §10](19-roadmap-buoc-3-bxh-va-real-time.md).

> **Giả định về "Bước 4":** là Sprint 4, nối tiếp Sprint 3 đã xong toàn bộ code (529 test Worker + 75 test web, migration 0001–0006, `LeaderboardRoom` DO, 12 PR `#24` → `#35` đã vào `main`) nhưng **chưa** lên prod (chờ T3.0). Schema cho phần lớn Sprint 4 đã có sẵn từ `0001_init.sql` (`event_boards`, `user_suspicion`, `user_blocks`, `block_appeals`, `audit_logs` + trigger chỉ-thêm, các cột `published/featured/blocked_*/ended_early_at/finalized_at` của `events`, `override_*` của `activity_results`). Hiện **chưa có** route `/api/admin/*` nào; `requireAdmin` đã có trong `src/auth/session.ts` nhưng mới chỉ được test.

## 1. Mục tiêu và phạm vi

**Mục tiêu:** BTC vận hành trọn vòng đời một sự kiện **hoàn toàn trên giao diện**, không cần script hay SQL tay: tạo sự kiện kèm luật và bảng thi đấu → xuất bản → duyệt hoạt động `review` → theo dõi nghi vấn, chặn/gỡ chặn VĐV, xử lý kháng nghị → chốt giải → xuất CSV. Mọi quyết định có hộp thoại giải thích hệ quả, **lý do bắt buộc ≥ 10 ký tự** (UI + API) và một dòng `audit_logs` ghi **cùng `db.batch`** với thay đổi trạng thái. BXH cập nhật real-time sau mỗi quyết định. Hệ thống tự vận hành an toàn: đối soát 3h bắt hoạt động lỡ webhook, gỡ chặn hết hạn, Admin xoá & ẩn danh tài khoản VĐV theo yêu cầu (kèm lý do bắt buộc), admin xem sức khoẻ hệ thống ở `/api/admin/health`.

**Ưu tiên:** phạm vi 08 cho Sprint 4 ước ~12 ngày-dev, gấp đôi các sprint trước. Chia hai mức (mục 8 ý 1):
- **P1, bắt buộc trước pilot Sprint 5:** khung admin, quản lý sự kiện, duyệt/override, chấm lại/chốt/CSV, điểm nghi vấn, chặn/kháng nghị, nhật ký quyết định, cron vận hành + health, xoá tài khoản/resync, giao diện admin tương ứng.
- **P2, làm tiếp sau mốc P1, được chạy song song với pilot:** bảng thi đấu nhiều bảng, nhật ký hoạt động CLB + chi tiết hoạt động + streams, dashboard tổng quan.

**Trong phạm vi**

| Hạng mục | Mức | Nguồn |
|----------|:---:|-------|
| Hoàn tất thao tác tay tồn từ Sprint 2–3 (T3.0, deploy + E2E prod của T3.14), có ≥ 2 admin | P1 | [19 §10](19-roadmap-buoc-3-bxh-va-real-time.md), [08 §7](08-ke-hoach-trien-khai.md) |
| Hợp đồng `shared/admin.ts`, `shared/audit.ts`, `REASON_MIN_LENGTH`, `reasonSchema`, mã lỗi mới, migration `0007` | P1 | [15 §6](15-phe-duyet-ly-do-va-nhat-ky-quyet-dinh.md), rule 06, rule 10 |
| Khung admin: router `/api/admin/*` + `requireAdmin`, `recordDecision()` gắn audit vào batch | P1 | rule 06 §Admin, rule 10, BR-29/30 |
| API quản lý sự kiện: tạo, sửa (thông tin + `rules_json`), xuất bản/gỡ, nhân bản, khoá/mở khoá, kết thúc sớm | P1 | [12](12-quan-ly-su-kien.md), BR-21..24 |
| Hàng chờ duyệt + override hoạt động | P1 | [07 §5](07-api-spec.md), BR-14 |
| Chấm lại toàn giải, chốt / mở khoá giải, xuất CSV | P1 | BR-15, [08 §8](08-ke-hoach-trien-khai.md) |
| Điểm nghi vấn cấp VĐV (`user_suspicion`), `auto_flag`, `hold_new` — TDD 14 ca | P1 | [10 §2, §10](10-giam-sat-va-chan-user.md), BR-17, rule 13 §4 |
| Chặn / gỡ chặn VĐV, kháng nghị (`POST /api/me/appeals`), BR-20 | P1 | [10 §4](10-giam-sat-va-chan-user.md), BR-18..20 |
| Nhật ký quyết định theo sự kiện + toàn hệ thống | P1 | [15 §6–7](15-phe-duyet-ly-do-va-nhat-ky-quyet-dinh.md) |
| Cron: đối soát 3h, gỡ `user_blocks` hết hạn, dọn dữ liệu cũ; `/api/admin/health` | P1 | [03 §2.3](03-kien-truc-ky-thuat.md), [05 §5](05-tich-hop-strava.md) |
| `DELETE /api/admin/users/:id` (bắt buộc `reason`) + deauthorize Strava; `POST /api/me/resync`; `POST /api/admin/users/:id/resync` | P1 | [07 §1, §3, §5](07-api-spec.md), rule 07 §Consent |
| Giao diện admin theo mockup (Quản lý sự kiện, form tạo/sửa, các tab vận hành, hộp thoại quyết định, xoá tài khoản VĐV) | P1 | `mockup/app.js`, [12 §5–6](12-quan-ly-su-kien.md) |
| Giao diện thành viên P1: banner chặn + kháng nghị, "Đồng bộ lại 7 ngày" | P1 | [10 §8.2](10-giam-sat-va-chan-user.md) |
| Bảng thi đấu `event_boards` + `?board=` + `PUT /api/admin/events/:id/boards` | P2 | [16](16-bang-thi-dau.md), BR-33..36 |
| Nhật ký hoạt động CLB, chi tiết hoạt động theo tier, streams lấy lúc xem | P2 | [13](13-chi-tiet-hoat-dong-va-nhat-ky.md), BR-25..28 |
| Dashboard `/api/stats/overview` | P2 | [14](14-dashboard-tong-quan.md) |
| Test: REASON_REQUIRED + audit cho mọi endpoint admin, projection, 14 ca giám sát, Playwright "admin chặn" | P1 | rule 13 §4–6 |

**Ngoài phạm vi (để sau):** 4-eyes cho chặn/chốt giải (chỉ BR-20 áp dụng — mục 8 ý 8); thông báo Telegram/Discord `ADMIN_WEBHOOK_URL`; đính kèm tệp/ảnh cho kháng nghị (cần R2); `ticker` WebSocket; huy hiệu, BXH tuần, nguồn dữ liệu thứ 2 ([08 §5 Giai đoạn sau](08-ke-hoach-trien-khai.md)); bộ lọc bảng theo nhóm tuổi (`filter_json`, [16 §7 ý 2](16-bang-thi-dau.md)); UI cấp quyền admin (dùng script — mục 8 ý 14).

**Done của sprint:** trên prod, một admin làm hết vòng đời sự kiện pilot bằng giao diện (tạo → xuất bản → duyệt 1 hoạt động `review` → chặn rồi gỡ chặn 1 VĐV → chốt giải → xuất CSV); mỗi quyết định hiện trong tab Nhật ký quyết định với đúng người, lý do, kết quả; trình duyệt thứ hai đang mở BXH thấy thay đổi không cần F5; `/api/admin/health` xanh.

## 2. Điều kiện tiên quyết (chặn nếu thiếu)

| Cần có | Dùng cho | Task |
|--------|----------|------|
| Toàn bộ T3.0 xong: branch protection + `production-migrations`, secret đã roll, `ATHLETE_HASH_KEY` + `STRAVA_WEBHOOK_PATH_SECRET` đã đặt, migration 0002–0006 lên prod, webhook prod đã đăng ký, DO `new_sqlite_classes` đã deploy | Mọi thứ trên prod | T4.0 |
| Email hỏi Strava về BXH + nhật ký từng hoạt động đã gửi (Sprint 3 chỉ hỏi BXH) | Quyết định `activity_log.visibility` trên prod | T4.0, mục 8 ý 2 |
| ≥ 2 tài khoản admin thật (BR-20 cần admin xử lý kháng nghị khác admin chặn) | Kháng nghị, checklist go-live | T4.0 |
| ≥ 2 tài khoản Strava thật đã tham gia sự kiện pilot, ít nhất 1 hoạt động `review` thật hoặc dựng được | Nghiệm thu duyệt/chặn trên prod | T4.17 |
| BTC duyệt danh sách lý do mẫu cho hộp thoại quyết định + lý do công khai mặc định theo `reason_code` | `copy/admin.ts` | T4.14 |

## 3. Quy ước làm việc cho cả sprint

### 3.1 Rules phải đọc trước khi code (`.claude/rules/`)

| Rule | Áp dụng cho task |
|------|------------------|
| `10-approval-audit.md` — hộp thoại hệ quả, `reason` ≥ 10 ký tự ở UI **và** API, audit chỉ INSERT cùng `db.batch`, BR-20 | T4.1, T4.2, T4.3, T4.5, T4.6, T4.8, T4.9, T4.14 |
| `09-event-management.md` — không xoá sự kiện, vòng đời, khoá/kết thúc sớm/chốt, 6 tab vận hành | T4.3, T4.6, T4.14 |
| `06-api-rules.md` — `zValidator` + schema `shared/`, RBAC bằng middleware, không `DELETE /api/admin/events/:id`, projection theo tier, trường ẩn **vắng mặt** | Mọi task API |
| `03-database-rules.md` — `db.batch`, upsert giữ override, không nối chuỗi SQL, migration mới không sửa file cũ | T4.1, T4.3–T4.8, T4.12 |
| `05-rule-engine.md` + `08-anti-cheat.md` — hàm thuần, máy chỉ gợi ý, không auto-block, chấm lại không ghi đè override | T4.5, T4.6, T4.7 |
| `07-security-privacy.md` — che ở server, `view_private_activity`, rate limit nhật ký, không CSV cho member, vòng đời dữ liệu khi xoá tài khoản | T4.6, T4.10, T4.13 |
| `04-strava-integration.md` — quota (dừng ở 80%), deauthorize, streams không lưu thô, "View on Strava" | T4.10, T4.12, T4.13 |
| `02-architecture.md` — cron ≤ 5 trigger, quota D1/DO, `notifyLeaderboard` sau thay đổi | T4.3, T4.5, T4.8, T4.12 |
| `12-business-rules.md` — BR-01, 14, 15, 17–36; **ghi mã BR trong tên test** | Mọi task có test |
| `11-frontend-rules.md` — react-hook-form + zod từ `shared/`, react-table, token `@theme`, `copy.ts`, lazy chunk, icon lucide | T4.14, T4.15 |
| `13-testing-rules.md` — §4 14 ca giám sát, §5 projection, §6 `REASON_REQUIRED` + audit cho mọi endpoint admin | T4.16 và mọi task |

### 3.2 Skills dùng (`.claude/skills/`, `.agents/skills/`)

| Nhóm | Skill | Dùng ở task |
|------|-------|-------------|
| API & hợp đồng | `api-design-principles`, `zod-validation-expert`, `hono` | T4.1–T4.13 |
| Phân quyền & bảo mật | `auth-implementation-patterns`, `api-security-best-practices`, `backend-security-coder`, `frontend-security-coder` | T4.2, T4.6 (CSV), T4.10, T4.13 |
| Dữ liệu | `database-design`, `sql-optimization-patterns` | T4.1, T4.5, T4.7, T4.9, T4.10, T4.11 |
| Rule engine & TDD | `testing-patterns`, `vitest-skill`, `derive-tests` | T4.7 |
| Nền tảng & cron | `cloudflare-workers-expert`, `cloudflare-workers`, `error-handling-patterns` | T4.12, T4.13 |
| Frontend | `react-patterns`, `react-state-management`, `tailwind-design-system`, `web-performance-optimization`, `wcag-audit-patterns` | T4.14, T4.15 |
| Test | `e2e-testing-patterns`, `vitest-skill` | T4.16 |
| Code & review | `typescript-expert`, `clean-code`, `code-review-checklist`, `code-review-excellence` | mọi task, T4.17 |

Khi skill mâu thuẫn với `docs/` hoặc `.claude/rules/`, **ưu tiên docs/rules**.

### 3.3 Git & commit

- Mỗi task một nhánh `feat/t4-x-<ten>` tách từ `main` → PR → squash merge, CI xanh mới merge; **không xếp chồng PR** (giữ cách làm Sprint 3). Task lớn (T4.14) tách nhiều PR theo màn hình.
- Conventional commits; thân commit nêu *vì sao*. Điểm nghi vấn (T4.7): commit `test(suspicion): …` đỏ **trước** `feat(suspicion): …`.
- Migration mới chỉ thêm `migrations/NNNN_*.sql` + cập nhật `docs/schema.sql` cùng commit; `pnpm check:schema` phải xanh.
- Thêm/đổi endpoint → cập nhật [07](07-api-spec.md) cùng commit; đổi quyết định so với docs 10/12–16 → sửa doc đó cùng commit.

### 3.4 Definition of Done chung (mỗi task)

- [x] `pnpm check` xanh (schema, secrets, lint, typecheck, test Worker + web, build, bundle).
- [x] Endpoint admin: member → `403`, khách → `401` (test); endpoint phê duyệt: thiếu / rỗng sau `trim()` / < 10 ký tự → `400 REASON_REQUIRED`, thành công → **đúng 1** dòng `audit_logs` (action, actor, target, reason, result) nằm trong **cùng** `db.batch` với thay đổi trạng thái (test bằng cách ép câu lệnh sau lỗi → không có audit lẫn thay đổi).
- [x] Không có câu `UPDATE`/`DELETE` nào trên `audit_logs` (grep + trigger DB chặn).
- [x] Endpoint có projection → test khẳng định trường nhạy cảm **không có** trong JSON của member/owner theo [13 §3](13-chi-tiet-hoat-dong-va-nhat-ky.md).
- [x] Mọi thay đổi ảnh hưởng BXH gọi `notifyLeaderboard` (lỗi DO không làm hỏng thao tác).
- [x] Chấm lại (`evaluateUser`, chấm toàn giải) **không** ghi đè `override_*` (test).
- [x] Tác động quota ghi trong PR: D1 rows read/write, DO request, call Strava mỗi thao tác.
- [x] Giao diện: chuỗi trong `web/src/copy/*.ts`; trạng thái = icon + chữ; màn hình mới `React.lazy`; chunk admin **không** nằm trong JS ban đầu (≤ 140 KB gzip); ảnh so mockup qua `pnpm screenshots`.
- [x] Cập nhật docs nếu quyết định khác docs hiện tại (mục 8).

## 4. Phụ thuộc và lịch gợi ý (1 dev, ~11 ngày)

```mermaid
flowchart LR
  T0[T4.0 Thao tác tay tồn + admin thứ 2] --> T1[T4.1 Hợp đồng shared + migration 0007]
  T1 --> T2[T4.2 Khung admin + recordDecision]
  T2 --> T3[T4.3 API quản lý sự kiện]
  T2 --> T5[T4.5 Hàng chờ duyệt + override]
  T2 --> T9[T4.9 Nhật ký quyết định]
  T3 --> T6[T4.6 Chấm lại / chốt / CSV]
  T5 --> T6
  T1 --> T7[T4.7 Điểm nghi vấn - TDD]
  T7 --> T8[T4.8 Chặn / gỡ chặn / kháng nghị]
  T2 --> T8
  T1 --> T12[T4.12 Cron vận hành + health]
  T1 --> T13[T4.13 Xoá tài khoản + resync]
  T3 --> T14[T4.14 Giao diện admin]
  T5 --> T14
  T6 --> T14
  T8 --> T14
  T9 --> T14
  T8 --> T15a[T4.15 Giao diện thành viên P1]
  T13 --> T15a
  T14 --> T16[T4.16 Test E2E admin + projection]
  T15a --> T16
  T16 --> M1((Mốc P1: sẵn sàng pilot))
  T3 --> T4[T4.4 Bảng thi đấu - P2]
  T2 --> T10[T4.10 Nhật ký CLB + chi tiết hoạt động - P2]
  T1 --> T11[T4.11 Dashboard - P2]
  T4 --> T15b[T4.15 Giao diện thành viên P2]
  T10 --> T15b
  T11 --> T15b
  M1 --> T17[T4.17 Deploy + nghiệm thu]
  T15b --> T17
```

| Ngày | Task | Mức |
|------|------|:---:|
| 1 | T4.0 (song song, phần lớn là chờ), T4.1, T4.2 | P1 |
| 2 | T4.3 | P1 |
| 3 | T4.5, T4.6, T4.9 | P1 |
| 4 | T4.7 (test đỏ → xanh), bắt đầu T4.8 | P1 |
| 5 | T4.8, T4.12 | P1 |
| 6 | T4.13; T4.14 hộp thoại quyết định + Quản lý sự kiện | P1 |
| 7 | T4.14 form tạo/sửa + Cấu hình luật + tab vận hành | P1 |
| 8 | T4.14 hoàn thiện, T4.15 phần P1, T4.16 phần P1 → **mốc P1** (deploy, có thể mở pilot) | P1 |
| 9 | T4.4, T4.11 | P2 |
| 10 | T4.10, T4.15 phần P2 | P2 |
| 11 | T4.15 phần P2, T4.16 phần P2, T4.17 | P2 |

> Nếu chỉ được 1 tuần: làm hết P1 (8 ngày, dời "Cấu hình luật" dạng form sang P2 và tạm dùng ô JSON có validate zod), dời toàn bộ P2 sang song song với pilot Sprint 5. Không cắt lý do bắt buộc, audit cùng batch hay test `REASON_REQUIRED`.

## 5. Chi tiết task

### T4.0 — Thao tác tay tồn từ Sprint 2–3 + chuẩn bị admin (0,5 ngày, phần lớn là chờ) · P1

- [ ] Hoàn tất toàn bộ checklist T3.0 ([19 §5](19-roadmap-buoc-3-bxh-va-real-time.md)): branch protection, roll secret, `ATHLETE_HASH_KEY` + `STRAVA_WEBHOOK_PATH_SECRET`, migration 0002–0006 qua `production-migrations`, `pnpm strava:webhook -- create`, E2E Sprint 2 trên prod.
- [ ] Phần prod của T3.14: deploy DO, E2E "2 trình duyệt" với Strava thật, đo DO request/ngày + D1 rows read/ngày sau 24 h, ghi vào [19 §10](19-roadmap-buoc-3-bxh-va-real-time.md).
- [ ] Gửi email bổ sung cho Strava: hỏi riêng về **nhật ký từng hoạt động** (`summary`: ngày, cự ly, pace TB, trạng thái) và dashboard tổng hợp cho khách ([13 §2](13-chi-tiet-hoat-dong-va-nhat-ky.md), [14 §3](14-dashboard-tong-quan.md)); lưu vào [05 §7](05-tich-hop-strava.md).
- [ ] Cấp quyền admin cho ≥ 2 người bằng script T4.2 (`pnpm user:role`), ghi lại ai là admin trong tài liệu vận hành nội bộ (không commit email/athlete id).
- [ ] BTC chốt danh sách lý do mẫu và lý do công khai mặc định theo `reason_code`.
- **Rules:** 02, 04, 07 · **Skills:** `cloudflare-workers-expert`, `git-workflow-and-versioning`
- **Done khi:** prod chạy đủ Sprint 3, có ≥ 2 admin, email Strava (BXH + nhật ký) đã gửi.

### T4.1 — Hợp đồng dùng chung, mã lỗi, migration 0007 (0,5 ngày) · P1

- [x] `shared/audit.ts`: `REASON_MIN_LENGTH = 10`; `reasonSchema` (`z.string().trim().min(REASON_MIN_LENGTH)`) dùng cho cả API lẫn form; `AUDIT_ACTIONS` gồm mã [15 §2](15-phe-duyet-ly-do-va-nhat-ky-quyet-dinh.md) + `create_event`, `update_event`, `publish_event`, `unpublish_event`, `duplicate_event`, `update_boards`, `auto_flag`, `expire_block`, `view_private_activity`, `export_event_csv`, `admin_change_team`, `remove_participant`, `resync_user`, `delete_account`, `grant_admin`, `revoke_admin`; `REASON_REQUIRED_ACTIONS` (tập con bắt buộc lý do); `auditLogRowSchema` (admin).
- [x] `shared/admin.ts`: `createEventSchema` / `updateEventSchema` (`.strict()`, tên ≥ 5, **không** nhận `slug` — server sinh theo mục 8 ý 6, ngày `YYYY-MM-DD` + `timezone`, `category`, `sports`, `description`, `featured`, `publish_now`, `rules` = `rulesSchema`), `overrideSchema` (`status: valid | rejected | null`, `reason`), `blockUserSchema` (`event_id | null`, `reason_code`, `reason_public?`, `reason_internal` ≥ 10, `expires_at?`), `unblockSchema` (`note`), `resolveAppealSchema` (`decision`, `note`), `suspicionReviewSchema` (`event_id`, `status`, `clear_patterns?`, `note`), `boardsPutSchema` ([16 §2–3](16-bang-thi-dau.md)), schema dòng trả về cho danh sách sự kiện admin (kèm đếm `review/suspect/appeals`), hàng chờ duyệt, nghi vấn, chặn, kháng nghị, health.
- [x] `shared/activities.ts` (P2 dùng): `activityMemberSchema` / `activityOwnerSchema` / `activityAdminSchema` `.strict()` theo [13 §8](13-chi-tiet-hoat-dong-va-nhat-ky.md), `activityLogRowSchema` theo `visibility`; `shared/stats.ts`: `overviewSchema` ([14 §4](14-dashboard-tong-quan.md)).
- [x] `shared/me.ts`: `appealCreateSchema` (`block_id`, `message` 10–1.000 ký tự); mở rộng `meResponseSchema` thêm `blocks[]` (`id, scope, event_slug?, reason_public, expires_at, appeal_status`) — **không** có `reason_internal`, `blocked_by`.
- [x] `shared/slug.ts`: `slugifyEventName(name)` + `generateEventSlug(name, random)` (mã 9 ký tự `[a-z0-9]`, nguồn ngẫu nhiên truyền vào để test được) + `eventSlugSchema` (mục 8 ý 6).
- [x] `shared/time.ts`: `zonedDayStartToEpoch(date, tz)` / `zonedDayEndToEpoch` thuần bằng `Intl` (không thư viện), dùng cho form ngày 00:00 → 23:59:59 theo TZ sự kiện.
- [x] `shared/errors.ts`: `REASON_REQUIRED` (400), `EVENT_LOCKED` (409), `EVENT_ENDED` (409), `EVENT_FINALIZED` (409), `EVENT_NOT_FINALIZABLE` (409), `REVIEW_QUEUE_NOT_EMPTY` (409), `ALREADY_BLOCKED` (409), `APPEAL_EXISTS` (409), `APPEAL_SAME_ADMIN` (403), `BOARD_HAS_PARTICIPANTS` (409), `RESYNC_TOO_SOON` (429), `ACTIVITY_LOG_OFF` (403).
- [x] `migrations/0007_sprint4_admin_ops.sql` + `docs/schema.sql`: bảng `app_state(key PRIMARY KEY, value_json, updated_at)` (lưu rate limit Strava lần cuối + mốc cron cho health — mục 8 ý 10); index `idx_audit_created(created_at DESC)` cho nhật ký toàn hệ thống, `idx_audit_target(target_type, target_id)` cho "Dòng xử lý"; `idx_blocks_expiry(status, expires_at)` cho cron gỡ chặn; `idx_results_event_final(event_id, final_status)` cho hàng chờ duyệt & đếm pending.
- **Rules:** 03, 06, 10 · **Skills:** `zod-validation-expert`, `database-design`
- **Done khi** test unit: `reasonSchema` từ chối `""`, `"   ..."`, 9 ký tự sau trim, nhận 10; schema strict từ chối trường thừa; `meResponseSchema` không nhận `reason_internal`; `zonedDayStartToEpoch("2026-12-07","Asia/Ho_Chi_Minh")` đúng epoch; `slugifyEventName("Thử thách Đà Lạt 12/2026") = "thu-thach-da-lat-12-2026"`, tên toàn ký tự đặc biệt → `su-kien`, slug sinh ra khớp `eventSlugSchema`; `check:schema` xanh với 0007.

### T4.2 — Khung admin, `recordDecision`, script cấp quyền (0,5 ngày) · P1

- [x] `src/routes/admin/index.ts`: `Hono` con gắn `requireAuth` + `requireAdmin` (đã có trong `src/auth/session.ts`) **một lần ở router**, mount `/api/admin`; không kiểm `role` tay trong handler (rule 06). `Cache-Control: private, no-store` cho mọi response admin.
- [x] `src/middleware/reason.ts`: hook của `zValidator` chuyển lỗi riêng ở trường `reason`/`note`/`reason_internal` thành `AppError("REASON_REQUIRED")` (envelope chung, không thêm trường), lỗi khác vẫn `VALIDATION_ERROR`.
- [x] `src/services/audit.ts`: `prepareAuditInsert(db, { eventId, actor, action, targetType, targetId, reason, result, payload })` trả **statement** để nối vào `db.batch` của thao tác (không tự `run`); kiểm `action ∈ REASON_REQUIRED_ACTIONS ⇒ reason` ở tầng code (phòng gọi nhầm từ cron). `payload_json` chỉ chứa trạng thái trước/sau, mã lý do — **không** dữ liệu Strava (Policy §7.4).
- [x] `src/services/admin-event.ts`: `loadAdminEvent(db, id)` (404 nếu không có, admin thấy cả nháp/khoá).
- [x] Script `pnpm user:role -- --athlete <id> --role admin|member [--remote]`: cập nhật `users.role` + `audit_logs(action='grant_admin'|'revoke_admin', actor_role='system')` trong một lệnh `wrangler d1 execute` có tham số đã escape.
- **Rules:** 03, 06, 10 · **Skills:** `hono`, `auth-implementation-patterns`
- **Done khi** test: route admin giả → khách 401, member 403, admin 200; body thiếu `reason` → `400 REASON_REQUIRED` đúng envelope; batch có statement lỗi sau audit → không còn audit lẫn thay đổi; `UPDATE audit_logs` bị trigger chặn.

### T4.3 — API quản lý sự kiện (1 ngày) · P1

- [x] `GET /api/admin/events?q=&tab=`: mọi sự kiện kể cả nháp/khoá, trạng thái hiển thị suy ra theo [12 §2](12-quan-ly-su-kien.md), đếm theo tab (Tất cả · Đang diễn ra · Sắp diễn ra · Ân hạn · Đã kết thúc · Bản nháp · Đã khoá), số VĐV, km, số bảng, số việc chờ (`review`, `suspect` mở, kháng nghị mở) — dùng cho badge menu.
- [x] `GET /api/admin/events/:id`: đủ trường cho form, kể cả `rules_json` đã parse, đội, bảng.
- [x] `POST /api/admin/events`: validate `createEventSchema` + `rulesSchema`; tạo `events` (`status='draft'` hoặc `upcoming` nếu `publish_now`), **1 bảng chung mặc định** (BR-33), đội nếu có; slug sinh bằng `generateEventSlug` (mục 8 ý 6), trùng `UNIQUE` thì sinh lại tối đa 3 lần; audit `create_event` (+ `publish_event` nếu xuất bản ngay) cùng batch.
- [x] `PATCH /api/admin/events/:id`: sửa thông tin + `rules_json` một lần lưu; slug không sửa được kể cả khi đổi tên; sự kiện khoá/đã kết thúc không đổi `published` (BR-24); `finalized` → không đổi luật (`409 EVENT_FINALIZED`). Audit `update_event` với diff khoá đã đổi. Luật đổi và sự kiện có VĐV → chấm lại toàn bộ VĐV (dùng chung lõi T4.6) + `notifyLeaderboard`.
- [x] `POST …/publish` · `…/unpublish` (không cần lý do, vẫn ghi audit); publish/unpublish khi khoá/đã kết thúc → `409 EVENT_LOCKED`/`EVENT_ENDED`/`EVENT_FINALIZED` (BR-24). Gỡ xuất bản → DO `/invalidate` (đã có).
- [x] `POST …/duplicate`: bản nháp mới kèm `rules_json`, bảng, đội; **không** sao chép VĐV/hoạt động; slug mới sinh theo tên bản sao (`generateEventSlug`); audit `duplicate_event`.
- [x] `POST …/block` `{ reason }`: `blocked_at/by/reason`; audit `block_event` cùng batch; DO đóng băng (đã có). `…/unblock` `{ reason }`: xoá `blocked_*` → chấm lại mọi VĐV của sự kiện (webhook trong lúc khoá đã lưu `activities`, chỉ chưa chấm — `evaluateUser` bỏ qua sự kiện khoá) → `notifyLeaderboard`; audit `unblock_event`.
- [x] `POST …/end-now` `{ reason }`: `end_at = now`, `ended_early_at = now`, `status = 'grace'` (hoặc `'awaiting_finalize'` khi `grace_hours = 0`); một chiều (lần 2 → `409 EVENT_ENDED`); audit `end_event_early`.
- [x] `PUT /api/admin/events/:id/participants/:userId` (`{ team_id }` hoặc `{ remove: true }`, kèm `reason`): admin đổi đội sau `team_lock_at` (BR-01) / xoá khỏi giải → `evaluateUser` + notify; audit `admin_change_team` / `remove_participant`.
- [x] **Không** có `DELETE /api/admin/events/:id` (BR-21) — test khẳng định `404/405`.
- **Rules:** 03, 06, 09, 10, 12 · **Skills:** `hono`, `api-design-principles`
- **Done khi** test (tên có mã BR): BR-21 không có route xoá; BR-22 khoá thiếu lý do → `REASON_REQUIRED`, khoá xong member không thấy sự kiện + webhook không chấm, mở khoá chấm bù đúng; BR-23 kết thúc sớm một chiều; BR-24 publish sự kiện khoá → 409; đổi luật → stats chấm lại, override giữ nguyên; mỗi thao tác đúng 1 audit.

### T4.4 — Bảng thi đấu & đội (0,75 ngày) · P2

- [x] `PUT /api/admin/events/:id/boards` `{ boards, teams }`: thay toàn bộ trong **một batch** (xoá–chèn theo slug, giữ `id` bảng cũ khi slug trùng); validate BR-33 (≥ 1 bảng, tên không trùng), BR-34 (có bảng đồng đội ⇒ ≥ 2 đội tên không trùng, `goal_km` bắt buộc), BR-36 (sự kiện đã bắt đầu: không xoá bảng/đội đã có VĐV, không đổi `format`/`sex_filter` → `409 BOARD_HAS_PARTICIPANTS`); audit `update_boards` kèm diff. Đổi mục tiêu → chấm lại trạng thái hoàn thành.
- [x] VĐV thuộc bảng theo **suy luận** từ `sex_filter` (+ `team_id` cho bảng đồng đội), không lưu `board_id` (mục 8 ý 5); VĐV chưa có `sex` chỉ ở bảng `all`.
- [x] `GET /api/events/:slug/boards`: danh sách bảng + số VĐV + mục tiêu hiệu lực (ghi đè hoặc lấy từ luật — BR-35).
- [x] `GET …/leaderboard?board=<slug>`: ánh xạ sang `type`/`sex` hiện có trên snapshot DO (không gọi D1 thêm); `finished` tính lại theo mục tiêu của bảng trong hàm build snapshot dùng chung; tham số cũ `type=&sex=` vẫn chạy.
- **Rules:** 03, 06, 12 · **Skills:** `database-design`, `api-design-principles`
- **Done khi** test: BR-33..36 mỗi mã một ca; `board=nu` trả đúng VĐV nữ, không có `sex` trong JSON; bảng ghi đè `goal_km` đổi `finished`; GET BXH theo bảng 0 D1 rows read khi DO có snapshot.

### T4.5 — Hàng chờ duyệt + override hoạt động (0,5 ngày) · P1

- [x] `GET /api/admin/events/:id/review-queue?cursor=`: hoạt động `final_status = 'review'` (chưa override), cũ nhất trước; kèm VĐV, cự ly, pace, mã lý do, `risk_score` (tier admin).
- [x] `POST /api/admin/events/:id/activities/:activityId/override` `{ status, reason }`: một batch gồm cập nhật `override_status/reason/by/at` + audit `override_activity` (result = trạng thái mới, payload = trước/sau); sau batch `evaluateUser` (stats + dedupe) → `notifyLeaderboard`. `status: null` = huỷ override, trả về kết quả máy (vẫn cần lý do). Sự kiện `finalized` → `409 EVENT_FINALIZED`.
- [x] Chủ hoạt động thấy `override_reason` (đã có ở `me/activities`, BR-32).
- **Rules:** 03, 05, 10, 12 · **Skills:** `hono`
- **Done khi** test: BR-14 override `valid` cho hoạt động `review` → tính vào stats, chấm lại cron đêm vẫn giữ; huỷ override về trạng thái máy; thiếu lý do → `REASON_REQUIRED`; DO nhận 1 `/changed`.

### T4.6 — Chấm lại toàn giải, chốt / mở khoá giải, xuất CSV (0,5 ngày) · P1

- [x] `src/services/reevaluate-event.ts`: chấm mọi VĐV của sự kiện theo lô (giới hạn thời gian như cron đêm), gộp 1 `/changed`; dùng cho `reevaluate`, `PATCH` đổi luật, `unblock`, `unfinalize`.
- [x] `POST …/reevaluate` `{ reason }`: audit `reevaluate_event` ghi **trước** khi chạy (batch riêng chỉ có audit — thao tác này không đổi một trạng thái đơn lẻ), rồi chấm; trả số VĐV đã chấm. Override luôn giữ (bất biến 5).
- [x] `POST …/finalize` `{ reason }`: chỉ khi `status = 'awaiting_finalize'` (khác → `409 EVENT_NOT_FINALIZABLE`) và hàng chờ duyệt rỗng (khác → `409 REVIEW_QUEUE_NOT_EMPTY`, mục 8 ý 7); batch `status='finalized'`, `finalized_at` + audit `finalize_event`; DO đóng băng (BR-15).
- [x] `POST …/unfinalize` `{ reason }`: về `awaiting_finalize`, audit `unfinalize_event`, chấm lại + notify.
- [x] `GET /api/admin/events/:id/export.csv`: dòng theo BXH (hạng, tên hiển thị, đội, bảng, km điểm, km thực, ngày hợp lệ, hoàn thành, trạng thái chặn); **không** athlete id, giới tính chỉ khi BTC cần trao giải theo bảng nam/nữ (cột bảng thay cho cột giới tính); BOM UTF-8 cho Excel; ô bắt đầu bằng `= + - @ \t \r` được thêm `'` (chống CSV injection); `Content-Disposition: attachment`; audit `export_event_csv` (không cần lý do). Member gọi → 403.
- **Rules:** 05, 07, 09, 10, 12 · **Skills:** `backend-security-coder`, `error-handling-patterns`
- **Done khi** test: BR-15 sau finalize webhook không đổi stats/BXH; finalize khi còn `review` → 409; unfinalize → chấm lại; CSV có BOM, ô `=HYPERLINK(...)` bị vô hiệu, không có athlete id; member 403.

### T4.7 — Điểm nghi vấn cấp VĐV (TDD, 0,75 ngày) · P1

- [x] `test/unit/rules/suspicion.test.ts` **viết trước** (commit đỏ riêng): ca 1–4, 14 của [10 §10](10-giam-sat-va-chan-user.md) ở mức hàm thuần (decay nửa đời 7 ngày, pattern cộng 1 lần/sự kiện, hoạt động admin duyệt `valid` = 0 điểm, ngưỡng `watch_at`/`suspect_at`, clear pattern miễn 14 ngày); ca 3 (`hold_new`) ở mức `evaluate`.
- [x] `src/rules/suspicion.ts`: `computeSuspicion({ results, patterns, cleared, rules, now }) → { score, level, reasons[] }` thuần, không I/O, ngưỡng lấy từ `rules_json.suspicion` (bật hoá schema đã khai báo ở Sprint 2). Pattern có dữ liệu ở hiện tại: `COPIED_ROUTE`, `RETYPED`, `SPEED_IMPOSSIBLE`, `REPEATED_REVIEW`, `DUPLICATE_SELF`; pattern cần dữ liệu chưa có (`SHARED_DEVICE`, `HR_BASELINE_BREAK`, `ONBOARD_SPIKE`) để sau, ghi rõ trong code + [10 §2](10-giam-sat-va-chan-user.md) (mục 8 ý 9).
- [x] `evaluateUser`: thêm upsert `user_suspicion` **vào cùng batch** (chỉ ghi khi điểm/mức đổi, giữ tinh thần [18 §8 ý 16](18-roadmap-buoc-2-du-lieu-va-luat.md)); vượt `suspect` lần đầu hoặc leo từ `watch` → audit `auto_flag` (`actor_role='system'`, không lý do) cùng batch.
- [x] `action_on_suspect = 'hold_new'`: hoạt động **mới** (`first_seen_at` sau `first_flagged_at`) của VĐV `suspect` → `review` với mã thông tin `HELD_SUSPECT` (nhãn VĐV trung tính, không nói "nghi vấn"); hoạt động cũ giữ nguyên.
- [x] **Không** bao giờ tạo `user_blocks` từ máy (bất biến 6) — test khẳng định.
- **Rules:** 05, 08, 12, 13 · **Skills:** `testing-patterns`, `derive-tests`, `vitest-skill`
- **Done khi:** ca giám sát của rule 13 §4 xanh (phần hàm thuần ở đây, phần API ở T4.8); BR-17 điểm cao tới đâu cũng không có bản ghi chặn; chấm lại không đổi gì → 0 dòng ghi `user_suspicion`.

### T4.8 — Chặn, gỡ chặn, kháng nghị (1 ngày) · P1

- [x] `GET /api/admin/events/:id/suspects?level=&review_status=`: theo `idx_suspicion_rank`, kèm `score`, `level`, top 3 lý do, đếm `review`/`rejected`, cờ "mới từ lần xem trước".
- [x] `GET /api/admin/users/:id/risk?event_id=`: dòng thời gian hoạt động + điểm từng hoạt động, pattern, chỉ số dẫn xuất, lịch sử đổi môn (`activity_changes`), link Strava.
- [x] `POST /api/admin/users/:id/suspicion/review` `{ event_id, status, clear_patterns?, note }`: `cleared` ghi `cleared_patterns_json` (`now + 14 ngày`), audit `clear_suspect`; `confirmed` chỉ ghi nhận, **không** chặn.
- [x] `POST /api/admin/users/:id/block`: một batch gồm `user_blocks` + `user_event_stats.blocked = 1` (một sự kiện hoặc mọi sự kiện chưa chốt nếu `global`) + audit `block_user` (reason = `reason_internal`, payload có `reason_code`, `reason_public`, scope, hạn) → `notifyLeaderboard` từng sự kiện. Đã có chặn active cùng phạm vi → `409 ALREADY_BLOCKED`. `reason_public` trống → mặc định theo mã.
- [x] `POST /api/admin/blocks/:id/unblock` `{ note }`: `status='lifted'`, `lifted_by/at/note`, `blocked = 0` + audit `unblock_user` → chấm lại + notify; bản ghi chặn giữ nguyên.
- [x] `GET /api/admin/blocks?status=&event_id=` · `GET /api/admin/appeals?status=open&event_id=`.
- [x] `POST /api/admin/appeals/:id/resolve` `{ decision, note }`: admin xử lý = `blocked_by` → `403 APPEAL_SAME_ADMIN` (BR-20); `accepted` = gỡ chặn như trên + đóng kháng nghị trong **một** batch, audit `resolve_appeal` (+ `unblock_user`); `rejected` = đóng kháng nghị + audit.
- [x] `POST /api/me/appeals` `{ block_id, message }`: chỉ chặn của chính mình, đang active; đã có kháng nghị mở → `409 APPEAL_EXISTS` (dựa `uq_appeal_open`); cần đăng nhập + consent, **không** cần không-bị-chặn.
- [x] `GET /api/me` trả `blocks[]` (lý do công khai, hạn, trạng thái kháng nghị); `GET /api/events/:slug/me` giữ banner hiện có.
- [x] Hàm `isBlocked` dùng chung (join, đổi đội, BXH) đọc chặn active **chưa hết hạn** theo `expires_at` ngay cả khi cron chưa chạy.
- **Rules:** 03, 06, 07, 10, 12 · **Skills:** `hono`, `database-design`
- **Done khi** test ca 5–13 [10 §10](10-giam-sat-va-chan-user.md) (tên có BR-18/19/20): chặn → `rank` null, km đội giảm, WS phát snapshot; gỡ chặn → về đúng hạng; member gọi API chặn → 403; BR-20 tự xử lý kháng nghị của mình → 403; chặn `global` áp cả sự kiện mới khi join; `public_display=hidden` không trả dòng bị chặn; JSON `GET /api/me` không có `reason_internal`/`blocked_by`.

### T4.9 — Nhật ký quyết định (0,25 ngày) · P1

- [x] `GET /api/admin/events/:id/audit-log?action=&actor=&target=&cursor=`: mới nhất trước, cursor `(created_at, id)`, kèm tên người thực hiện; dùng `idx_audit_event_created`.
- [x] `GET /api/admin/audit?limit=&cursor=`: toàn hệ thống (gồm `grant_admin`, `delete_account`, hành động không gắn sự kiện) qua `idx_audit_created`.
- [x] `GET /api/admin/events/:id` trả thêm đếm cho tiêu đề tab "(n)".
- **Rules:** 06, 10 · **Skills:** `sql-optimization-patterns`
- **Done khi** test: lọc theo action/actor/target đúng; phân trang ổn định khi có bản ghi mới chèn; không có endpoint sửa/xoá nhật ký.

### T4.10 — Nhật ký hoạt động CLB + chi tiết hoạt động theo tier + streams (1 ngày) · P2

- [x] `GET /api/events/:slug/activities?athlete=&team=&status=&q=&cursor=&limit=`: đăng nhập + consent; `visibility = off` và không phải admin → `403 ACTIVITY_LOG_OFF`; dòng chiếu theo tier + `visibility` ([13 §3](13-chi-tiet-hoat-dong-va-nhat-ky.md)): member không có giờ chạy, thiết bị, mã lý do (`next_cursor` mã hoá opaque AES-GCM không lộ `start_time`); `review` hiện "Đang xử lý" (mục 8 ý 11); hoạt động `only_me`/riêng tư → dòng "Hoạt động riêng tư" không pace/cự ly chi tiết (BR-16); VĐV bị chặn → "Bị loại"; admin thêm cột rủi ro. Rate limit 60 req/phút/user (dùng `src/services/rate-limit.ts`), cursor `(start_at, id)`.
- [x] `GET /api/activities/:id`: tier `admin | owner | member`, ba schema strict riêng (T4.1); `only_me` và không phải chủ/admin → `404`; `full` mới có splits cho member.
- [x] `GET /api/activities/:id/streams`: chỉ chủ/admin; gọi Strava bằng token của **chủ** hoạt động, trả polyline đã giải mã thành toạ độ chuẩn hoá cho SVG + chuỗi pace/HR/độ cao theo km; không ghi D1; cache trong bộ nhớ isolate ≤ 5 phút; rate limit riêng 10 req/phút/user; gần quota (`isNearLimit`) → `503` có thông báo; chủ đã revoke → `404`. **Admin xem dữ liệu của người khác** (`/streams`, hoặc tier admin của chi tiết có HR/splits) → audit `view_private_activity` (mục 8 ý 3).
- [x] "Dòng xử lý" (chủ + admin): từ `webhook_events` + `audit_logs` theo `idx_audit_target`; chủ chỉ thấy quyết định về hoạt động của mình kèm lý do, không thấy tên admin.
- **Rules:** 04, 06, 07, 12 · **Skills:** `api-security-best-practices`, `sql-optimization-patterns`
- **Done khi** test projection (BR-25/26/27/28): JSON member không có `start_time`, `device_name`, `reasons`, `risk_score`, hash, `metrics_json`, `gear_id`, polyline; owner không có `risk_score`/hash; `off` → 403 member, 200 admin; `only_me` → 404 member; admin gọi streams của người khác → có 1 audit `view_private_activity`; 61 request/phút → 429; `EXPLAIN` không quét toàn bảng.

### T4.11 — Dashboard tổng quan (0,25 ngày) · P2

- [x] `GET /api/stats/overview`: số sự kiện công khai (theo trạng thái), lượt tham gia, VĐV duy nhất, tổng km thực hợp lệ, số hoạt động, tỷ lệ hợp lệ (tử/mẫu), km 14 ngày (`sunday`), top 6 sự kiện theo km. Chỉ sự kiện `published = 1` và không khoá. Không dữ liệu từng VĐV; km làm tròn đơn vị.
- [x] Cache 60 s bằng Cache API theo khoá cố định (không theo người xem); quyền xem theo mục 8 ý 4.
- **Rules:** 02, 06, 07 · **Skills:** `sql-optimization-patterns`
- **Done khi** test: sự kiện nháp/khoá không được tính; JSON không có `user_id`/tên; lần gọi thứ 2 trong 60 s 0 D1 rows read.

### T4.12 — Cron vận hành + `/api/admin/health` (0,75 ngày) · P1

- [x] **Đối soát 3h** (`0 */3 * * *`, thêm vào `wrangler.jsonc` → 3/5 trigger): VĐV có token hợp lệ thuộc sự kiện `running`/`grace` chưa khoá, sắp theo lần đối soát cũ nhất; `listActivities(after = now − 72h, per_page = 50)` → upsert bản tóm tắt mới/đổi (+ chi tiết khi luật cần) với `first_seen_at = now` ([18 §8 ý 2](18-roadmap-buoc-2-du-lieu-va-luat.md)) → `evaluateUser` → gộp `/changed` mỗi sự kiện. Trần 25 VĐV/lượt và dừng ở 80% quota; phần còn lại để lượt sau. Hoạt động đã có và không đổi → 0 ghi.
- [x] Trong `*/5`: gỡ chặn hết hạn (`status='active' AND expires_at <= now` → `expired`, `blocked = 0`, audit `expire_block` `actor_role='system'` cùng batch) → chấm lại + notify.
- [x] Trong cron đêm: dọn `rate_limits` cũ, `sessions` hết hạn, `backfill_jobs` đã xong > 30 ngày (không đụng `audit_logs`).
- [x] Ghi `app_state`: rate limit Strava lần cuối (từ header, tối đa 1 lần ghi/phút), mốc chạy cuối từng cron + kết quả tóm tắt.
- [x] `GET /api/admin/health`: webhook `pending`/`failed` (+ cũ nhất), backfill dở, rate limit Strava 15 phút/ngày đã dùng, VĐV cần kết nối lại (`STRAVA_REAUTH_REQUIRED`), mốc chạy cuối từng cron (cảnh báo nếu trễ > 2 chu kỳ), số sự kiện chờ chốt, số `suspect` mở, kháng nghị mở. Không có token/athlete id.
- **Rules:** 02, 03, 04 · **Skills:** `cloudflare-workers`, `error-handling-patterns`
- **Done khi** test gọi `scheduled` trực tiếp: hoạt động lỡ webhook xuất hiện sau đối soát; gần quota thì dừng và lượt sau chạy tiếp; chặn hết hạn bị gỡ + có audit `expire_block` + VĐV trở lại BXH (ca 7 [10 §10](10-giam-sat-va-chan-user.md)); health trả đúng số liệu, member 403. Số call Strava/ngày ước tính ghi vào §10 (mục tiêu ≤ 800 cho 100 VĐV, [03 §5](03-kien-truc-ky-thuat.md)).

### T4.13 — Xoá tài khoản (Admin) + đồng bộ lại (0,5 ngày) · P1

- [x] `DELETE /api/admin/users/:id` (`requireAdmin`, bắt buộc `reason` ≥ 10 ký tự; từ chối `403 FORBIDDEN` nếu mục tiêu là `admin`, `404 NOT_FOUND` nếu không tồn tại hoặc đã ẩn danh; gỡ bỏ `DELETE /api/me` phía user để chặn bấm nhầm giữa giải): gọi `POST https://www.strava.com/oauth/deauthorize` bằng token hiện có (lỗi Strava **không** chặn xoá cục bộ, log mã lỗi), rồi dùng lại `anonymizeUser` (`src/auth/anonymize.ts`) — cùng batch thêm audit `delete_account` (actor = admin, kèm `reason`, không dữ liệu Strava); `purgeRevokedFromLeaderboardRooms` + DO `/revoke-user`; trả `204`.
- [x] `POST /api/me/resync`: 7 ngày gần nhất qua `enqueueUserBackfill` + `waitUntil`; giới hạn 1 lần/10 phút/user bằng `rate_limits` (`429 RESYNC_TOO_SOON` kèm thời gian chờ).
- [x] `POST /api/admin/users/:id/resync` `{ event_id }`: backfill toàn cửa sổ sự kiện cho 1 VĐV; audit `resync_user` (không cần lý do).
- **Rules:** 04, 07, 10 · **Skills:** `backend-security-coder`, `cloudflare-workers`
- **Done khi** test: sau `DELETE /api/admin/users/:id` không còn token/hoạt động/kết quả/phiên, `users` ẩn danh, `user_blocks` + `audit_logs` còn nguyên (có `reason`), kết quả giải đã chốt giữ hạng dưới tên "VĐV đã rời #id"; member gọi hoặc xoá admin → `403`; thiếu `reason` → `400 REASON_REQUIRED`; Strava deauthorize lỗi 500 → vẫn xoá; đăng nhập lại nối đúng `users.id` (không lách lệnh chặn); resync lần 2 trong 10 phút → 429.

### T4.14 — Giao diện admin theo mockup (2 ngày) · P1

Nguồn sự thật giao diện: hàm `render…`/`open…Modal` trong `mockup/app.js` (số dòng để tra nhanh) + class trong `mockup/styles.css`. Dựng bằng React + token/primitives Sprint 3, **không** chép HTML/CSS/JS mockup. Toàn bộ admin nằm trong chunk lazy riêng (`web/src/pages/admin/*`), chỉ tải khi `role = admin`; thêm `react-hook-form` + `@hookform/resolvers` (đã có trong stack, rule 11) và Radix `switch`/`select`/`tooltip` nếu cần — chỉ import trong chunk admin.

**Bảng đối chiếu mockup → React (admin)**

| Màn hình mockup | Hàm mockup (dòng) | Route React | API | Component chính |
|-----------------|-------------------|-------------|-----|-----------------|
| Hộp thoại quyết định: tóm tắt đối tượng, khối "Việc này sẽ xảy ra", lý do bắt buộc + gợi ý mẫu, nút đỏ/xanh | `openDecisionModal` (2487), `logDecision` (2477) | dùng chung | mọi endpoint phê duyệt | `DecisionDialog` (Radix Dialog + react-hook-form + `reasonSchema`), `ConsequenceList`, `ReasonSuggestions` |
| Quản lý sự kiện: tóm tắt, nút Tạo, ô tìm, tab trạng thái có đếm, bảng sự kiện + nút icon theo trạng thái, badge việc chờ | `renderManageEventsPage` (3236) | `/admin/events` | `GET /api/admin/events` | `ManageEventsTable` (react-table), `EventStatusTabs`, `EventRowActions` |
| Khoá / kết thúc sớm sự kiện | `openBlockEventModal` (3497), `openExpireEventModal` (3517) | trong danh sách | `…/block`, `…/end-now` | `DecisionDialog` (cấu hình) |
| Trang tạo/sửa: quay lại, tiêu đề + nhãn trạng thái, tab Thông tin · Bảng thi đấu · Cấu hình luật (+ tab vận hành khi đã xuất bản), thanh lưu dính | `renderEventFormPage` (3337) | `/admin/events/new`, `/admin/events/:id?tab=info\|boards\|rules\|review\|suspects\|blocks\|audit` | `POST/PATCH /api/admin/events`, `GET /api/admin/events/:id` | `EventForm`, `StickySaveBar`, `SportChips` |
| Tab Cấu hình luật: bộ môn & pace, nguồn/thiết bị/dedupe, hệ số & hoàn thành, chống gian lận & nghi vấn & `activity_log`/`leaderboard` visibility, xem trước JSON, "Khôi phục mặc định UpRace" | `renderAdminRulesTab` (2850) | tab `rules` | (lưu cùng sự kiện) | `RulesForm` (zod `rulesSchema`), `RulesJsonPreview` (`<pre>`, không editor lib) |
| Tab Bảng thi đấu + đội *(P2 — trước đó hiện 1 bảng chung chỉ đọc)* | `renderBoardsEditor` (2312) | tab `boards` | `PUT …/boards` | `BoardsEditor`, `TeamsEditor` |
| Đầu trang sự kiện: Chấm lại toàn giải · Xuất CSV · Chốt / Mở khoá giải; dải chỉ số vận hành | `renderOpsHeaderActions` (2392), `renderOpsKpis` (2402), `renderOpsPanel` (2435) | đầu trang `/admin/events/:id` | `…/reevaluate`, `…/export.csv`, `…/finalize`, `…/unfinalize`, `GET /api/admin/health` | `OpsHeaderActions`, `OpsKpis` |
| Tab Duyệt hoạt động (n) | `renderAdminReviewTab` (2567) | tab `review` | `GET …/review-queue`, `POST …/override` | `ReviewQueueTable` (dòng mở chi tiết hoạt động — P2, trước đó mở hộp tóm tắt) |
| Tab Giám sát nghi vấn (n) | `renderAdminSuspectsTab` (2617) | tab `suspects` | `GET …/suspects`, `GET /api/admin/users/:id/risk`, `POST …/suspicion/review` | `SuspectsTable`, `RiskDrawer` |
| Hộp thoại chặn VĐV: phạm vi, thời hạn, mã lý do, lý do công khai, ghi chú nội bộ, tóm tắt tác động, xác nhận 2 bước | `openBlockUserModal` (4149) | trong tab nghi vấn/chặn | `POST /api/admin/users/:id/block` | `BlockUserDialog` |
| Tab Chặn & kháng nghị (n) | `renderAdminBlocksTab` (2678) | tab `blocks` | `GET /api/admin/blocks`, `GET /api/admin/appeals`, `…/unblock`, `…/resolve` | `BlocksTable`, `AppealsQueue` |
| Tab Nhật ký quyết định (n) | `renderAuditTab` (2547) | tab `audit` | `GET …/audit-log` | `AuditLogTable` (+ lọc hành động/người/đối tượng) |
| Thanh bên BTC trên trang sự kiện công khai | `renderOrganizerSidebar` (1233) | `/events/:slug` (chỉ admin) | `GET /api/admin/events/:id` | `OrganizerSidebar` (link sang trang admin) |

- [x] Hiện menu **Quản lý sự kiện** (chỉ admin) kèm badge tổng việc chờ; admin đăng nhập vào thẳng `/admin/events` ([12 §0](12-quan-ly-su-kien.md)).
- [x] Sự kiện nháp chỉ hiện 3 tab cấu hình đầu (`info`, `boards`, `rules`); thanh lưu chỉ ở Thông tin / Bảng thi đấu / Cấu hình luật; lỗi validate tự chuyển về tab có lỗi; rời trang khi có thay đổi chưa lưu → hỏi xác nhận.
- [x] Mọi nút phê duyệt mở `DecisionDialog` (không thao tác ngay); Esc/bấm nền/Huỷ không gọi API; sau xác nhận: toast + invalidate query + dòng hiện "Lý do: …".
- [x] Không bao giờ có nút xoá sự kiện; nút nguy hiểm tô `danger` + icon + `aria-label`.
- **Rules:** 09, 10, 11 · **Skills:** `react-patterns`, `tailwind-design-system`, `wcag-audit-patterns`, `frontend-security-coder`
- **Done khi** test component (msw): `DecisionDialog` chặn gửi khi lý do < 10 ký tự sau trim và hiện đúng thông báo; nhận `REASON_REQUIRED` từ server → hiện lỗi tại ô lý do; Esc không gọi API; form tạo sự kiện báo lỗi đúng tab; danh sách không có nút xoá; member vào `/admin/*` → trang 403/NotFound và chunk admin không tải; JS ban đầu vẫn ≤ 140 KB gzip; ảnh so mockup qua `pnpm screenshots`.

### T4.15 — Giao diện thành viên Sprint 4 (1,25 ngày) · P1 + P2

| Màn hình mockup | Hàm mockup (dòng) | Route React | API | Mức |
|-----------------|-------------------|-------------|-----|:---:|
| Banner bị chặn **có** nút "Gửi kháng nghị", trạng thái "Kháng nghị đang chờ xử lý" | `renderBlockedUserBanner` (1208), `openAppealModal` (4191) | đầu trang sự kiện + `/me` | `GET /api/me` (`blocks[]`), `POST /api/me/appeals` | P1 |
| Nút "Đồng bộ lại 7 ngày" ở tab Tiến độ (cột phụ đồng bộ & bảo mật) | `renderMyProgressTab` (1839) | tab `me` | `POST /api/me/resync` | P1 |
| Dashboard CLB giữa "Sự kiện nổi bật" và "Tất cả sự kiện" | `renderClubDashboard` (1050) | `/events` | `GET /api/stats/overview` | P2 |
| Danh sách nhiều bảng trong tab Bảng thi đấu | `renderBoardsListView` (1324) | tab `board` (+ `?board=`) | `GET …/boards`, `…/leaderboard?board=` | P2 |
| Nhật ký hoạt động CLB (menu riêng, desktop + thanh di động) | `renderActivityLogPage` (4046), `renderActivityLogTab` (4050) | `/activities?event=` | `GET /api/events/:slug/activities` | P2 |
| Chi tiết hoạt động kiểu Strava + bản đồ SVG | `renderActivityDetailPage` (3877), `renderRouteMap` (3846) | `/activities/:id` | `GET /api/activities/:id`, `…/streams` | P2 |

- [x] Hiện lại các mục đã ẩn ở Sprint 3 ([19 §8 ý 14](19-roadmap-buoc-3-bxh-va-real-time.md)) khi phần tương ứng xong: "Nhật ký hoạt động", "Gửi kháng nghị", "Đồng bộ lại 7 ngày", dashboard CLB. "Chia sẻ" vẫn ẩn.
- [x] Bản đồ: vẽ polyline đã chuẩn hoá thành SVG `path`, **không** tile bản đồ, không thêm thư viện bản đồ (mục 8 ý 3); member thấy thẻ khoá "theo điều khoản Strava…" thay ô trống ([13 §4](13-chi-tiet-hoat-dong-va-nhat-ky.md)).
- [x] Biểu đồ dashboard + chi tiết: cột/đường CSS hoặc SVG tự vẽ như Sprint 3; chỉ dùng `recharts` nếu chunk đó vẫn trong ngân sách.
- [x] Nhật ký CLB: "Đang xử lý" thay "Cần duyệt" cho người khác, dòng "Hoạt động riêng tư", `visibility = off` → "BTC chưa mở nhật ký".
- **Rules:** 04, 07, 11 · **Skills:** `react-patterns`, `wcag-audit-patterns`, `web-performance-optimization`
- **Done khi** test component: gửi kháng nghị → banner chuyển trạng thái chờ; lỗi `APPEAL_EXISTS`/`RESYNC_TOO_SOON` hiện đúng thông báo; trang `/me` không có nút tự xoá tài khoản; (P2) member không thấy giờ chạy/lý do trong nhật ký, chi tiết hoạt động member hiện `—` mờ ở ô bị ẩn; ảnh so mockup.

### T4.16 — Test tổng hợp: E2E admin, projection, giám sát (0,5 ngày) · P1 + P2

- [x] Bảng kiểm tự động (`test/admin-contract-matrix.test.ts`): mọi route dưới `/api/admin` được liệt kê từ router và có test 401/403; mọi endpoint trong `REASON_REQUIRED_ACTIONS` có ca `REASON_REQUIRED` + ca audit cùng `db.batch` (test duyệt danh sách để không sót endpoint mới).
- [x] Đủ 14 ca [10 §10](10-giam-sat-va-chan-user.md) (rule 13 §4), tên có mã BR.
- [x] Playwright `e2e/admin-block.spec.ts`: admin (cookie seed) chặn VĐV → context thành viên đang mở BXH thấy dòng chuyển xuống cuối "Đã bị chặn" không reload → VĐV bị chặn gửi kháng nghị → admin **thứ hai** chấp nhận → VĐV trở lại hạng cũ. Thêm `e2e/admin-event-lifecycle.spec.ts`: tạo → xuất bản → override → chốt → tải CSV.
- [x] (P2) Projection cho nhật ký CLB, chi tiết hoạt động 3 tier, overview.
- [x] `pnpm screenshots` mở rộng route Sprint 4 (light/dark, 1280 & 390) + màn mockup tương ứng (126 ảnh PNG).
- **Rules:** 13 · **Skills:** `e2e-testing-patterns`, `vitest-skill`
- **Done khi:** toàn bộ ca trên xanh trong `pnpm test` / `pnpm test:e2e` cục bộ.

### T4.17 — Deploy + E2E prod + nghiệm thu (0,5 ngày)

- [ ] Deploy qua CI: migration `0007` qua bước duyệt; thêm cron `0 */3 * * *` *(chờ chủ repo push & duyệt `production-migrations`)*.
- [ ] Mốc P1 (cuối ngày 8): deploy sớm phần P1 để BTC dùng thử trên sự kiện pilot *(chờ deploy prod)*.
- [ ] E2E prod theo "Done của sprint" (mục 1) với 2 admin + 2 VĐV thật; ghi thời gian từ xác nhận quyết định → trình duyệt khác nhận `version` mới *(chờ deploy prod)*.
- [ ] `wrangler tail` sạch; đo call Strava/ngày (có đối soát 3h), D1 rows write/ngày, DO request/ngày sau 24 h → §10 *(chờ đo sau 24h prod)*.
- [x] Review tổng (`code-review-excellence`): audit cùng batch, RBAC, projection, CSV injection, BR-20, không auto-block, override không bị ghi đè.
- [x] Cập nhật docs (`07`, `08`, `20`, `schema.sql`, `README.md`).
- **Skills:** `code-review-excellence`, `code-review-checklist`, `cloudflare-workers-expert`
- **Done khi:** toàn bộ mục 6 đạt; việc chưa xong chuyển rõ sang Sprint 5.

## 6. Nghiệm thu Sprint 4 (tổng)

**Chức năng**
- [ ] Admin làm hết vòng đời sự kiện pilot trên giao diện **prod**: tạo (kèm luật) → xuất bản → duyệt → chặn/gỡ chặn → chốt → CSV; không cần script/SQL tay *(đã kiểm chứng 100% qua Playwright E2E `e2e/admin-event-lifecycle.spec.ts` trên `wrangler dev` cục bộ; phần chạy trên prod chờ T4.0/deploy)*.
- [x] Khoá / mở khoá / kết thúc sớm / nhân bản / gỡ xuất bản đúng [12](12-quan-ly-su-kien.md); không có cách nào xoá sự kiện (BR-21).
- [x] Override thắng luật và sống sót qua chấm lại hằng đêm, chấm lại toàn giải, đổi luật (BR-14, bất biến 5).
- [x] Sau chốt, webhook mới không đổi BXH; mở khoá giải cần lý do (BR-15).
- [x] Điểm nghi vấn cập nhật sau mỗi lần chấm; `suspect` hiện đầu tab Giám sát; máy không bao giờ tạo bản ghi chặn (BR-17).
- [x] Chặn → BXH + km đội cập nhật real-time; VĐV bị chặn thấy banner + gửi được kháng nghị; admin chặn không tự xử lý được kháng nghị (BR-18..20).
- [x] Đối soát 3h bắt được hoạt động lỡ webhook; chặn hết hạn tự gỡ.
- [x] Admin xoá & ẩn danh tài khoản VĐV theo yêu cầu (kèm lý do bắt buộc); dữ liệu Strava biến mất, kết quả giải đã chốt còn dưới dạng ẩn danh.
- [x] (P2) Bảng thi đấu nhiều bảng; nhật ký CLB + chi tiết hoạt động theo tier; dashboard tổng quan.

**Chất lượng**
- [x] `pnpm check` xanh cục bộ; JS ban đầu **127,93 KB gzip ≤ 140 KB gzip**, chunk admin tách riêng.
- [x] Mọi endpoint admin: test 401/403, `REASON_REQUIRED`, audit cùng batch (bảng kiểm tự động T4.16).
- [x] 14 ca giám sát; test suspicion viết trước code.
- [x] Playwright "admin chặn" + "vòng đời sự kiện" chạy xanh 100%.

**Bảo mật & riêng tư**
- [x] `audit_logs` không có đường sửa/xoá (API + trigger + quét tĩnh SQL); không chứa dữ liệu Strava.
- [x] `reason_internal`, điểm rủi ro, hash, chỉ số stream chỉ có trong JSON admin; lý do override chỉ chủ hoạt động + admin; `next_cursor` nhật ký CLB mã hoá opaque AES-GCM không lộ `start_time`.
- [x] Admin xem dữ liệu chủ-sở-hữu-only → `view_private_activity`.
- [x] CSV chỉ admin, chống CSV injection, không athlete id.
- [ ] (P2) `activity_log.visibility` trên prod đặt theo phản hồi Strava (mục 8 ý 2 — mặc định sự kiện pilot đặt `off` khi tạo trên prod).

**Vận hành**
- [x] `/api/admin/health` hiển thị webhook, backfill, rate limit, cron, VĐV cần kết nối lại.
- [ ] Call Strava/ngày (có đối soát 3h), D1 rows write/ngày, DO request/ngày thực đo sau 24h prod *(ước tính lý thuyết & đo cục bộ ghi tại §10)*.
- [ ] ≥ 2 admin trên prod (`pnpm user:role -- --remote`); docs cập nhật theo mục 8.

## 7. Rủi ro và cách giảm

| Rủi ro | Mức | Giảm thiểu |
|--------|-----|-----------|
| Phạm vi gấp đôi sprint trước, trễ pilot | Cao | Chia P1/P2 (mục 1, mục 8 ý 1); mốc P1 ngày 8 đủ cho pilot; P2 chạy song song pilot |
| Quên ghi audit hoặc ghi audit ngoài batch ở endpoint mới | Cao | `prepareAuditInsert` chỉ trả statement; bảng kiểm tự động duyệt mọi route trong `REASON_REQUIRED_ACTIONS` (T4.16) |
| Chấm lại (toàn giải, đổi luật, cron) ghi đè override | Cao | Upsert giữ `override_*` đã có từ Sprint 2; test riêng ở T4.5/T4.6 |
| Đối soát 3h đốt quota Strava (800 call/ngày) | Trung bình | Trần 25 VĐV/lượt, dừng ở 80%, chỉ sự kiện `running/grace`, chỉ fetch chi tiết khi cần; quota sát thì giãn 6h ([03 §5](03-kien-truc-ky-thuat.md)) |
| Điểm nghi vấn gắn cờ nhầm người chạy thật | Trung bình | Chỉ gợi ý, `flag_only` mặc định; pattern thiếu dữ liệu không cộng điểm; hiệu chỉnh sau pilot |
| Strava từ chối nhật ký từng hoạt động / streams xem lúc xem | Trung bình | Cờ `activity_log.visibility = off` không cần sửa code; streams chỉ chủ + admin; P2 nên không chặn pilot |
| Chunk admin (form luật + react-hook-form) đẩy bundle ban đầu vượt 140 KB | Trung bình | Toàn bộ admin lazy, import subpath `@shared/*`, CI `check-bundle` chặn |
| Admin chặn rồi tự xử lý kháng nghị khi CLB chỉ có 1 admin hoạt động | Trung bình | Bắt buộc ≥ 2 admin trước pilot (T4.0); server chặn BR-20 |
| CSV injection khi BTC mở bằng Excel | Thấp | Tiền tố `'` cho ô nguy hiểm, test riêng |
| Xoá tài khoản giữa lúc webhook đang xử lý | Thấp | Dùng lại luồng revoke đã có (batch nguyên tử + chặn webhook của user `revoked`) |
| Mất 1 trong 5 cron trigger cho việc khác | Thấp | Sau Sprint 4 dùng 3/5 (`*/5`, `0 */3`, `0 17`) |

## 8. Quyết định đã chốt (Phương án đề xuất, 2026-12-02)

Tất cả chốt theo phương án đề xuất (riêng ý 6 chốt theo yêu cầu của chủ dự án); các tài liệu liên quan đã cập nhật cùng lúc.

1. **Chia P1/P2 và lịch — đã chốt:** Sprint 4 kéo ~11 ngày; mốc P1 (ngày 8) đủ cho pilot Sprint 5; P2 (bảng thi đấu, nhật ký CLB, chi tiết hoạt động, dashboard) chạy song song pilot. Ghi ở [08 §5](08-ke-hoach-trien-khai.md).
2. **`activity_log.visibility` khi chưa có phản hồi Strava — đã chốt:** mặc định trong code giữ `summary` ([13 §9](13-chi-tiet-hoat-dong-va-nhat-ky.md)), nhưng `rules_json` của sự kiện pilot/prod đặt `off` cho tới khi Strava trả lời bằng văn bản (cùng cách làm cờ `leaderboard.visibility` ở Sprint 3). Ghi ở [05 §7](05-tich-hop-strava.md), [13 §2](13-chi-tiet-hoat-dong-va-nhat-ky.md).
3. **Streams và bản đồ — đã chốt:** lấy lúc xem, chỉ chủ + admin, cache bộ nhớ isolate ≤ 5 phút, không ghi D1, rate limit 10 req/phút/user; vẽ SVG từ polyline, **không** tile bản đồ, không thêm Leaflet/MapLibre (ngoài stack). Admin xem dữ liệu của người khác → `view_private_activity`. Ghi ở [13 §6, §10](13-chi-tiet-hoat-dong-va-nhat-ky.md), [07 §3](07-api-spec.md).
4. **Ai xem dashboard tổng quan — đã chốt:** **cần đăng nhập + consent** cho tới khi Strava trả lời (số tổng hợp vẫn là dữ liệu dẫn xuất từ Strava); sau đó mới cân nhắc mở cho khách. Ghi ở [14 §1, §3](14-dashboard-tong-quan.md), [07 §3](07-api-spec.md).
5. **Gán VĐV vào bảng — đã chốt:** suy ra từ `sex_filter` (+ `team_id` với bảng đồng đội), **không** thêm `event_participants.board_id`; VĐV chưa có giới tính chỉ ở bảng `all`. Ghi ở [16 §6–7](16-bang-thi-dau.md).
6. **Slug sự kiện — đã chốt (theo yêu cầu chủ dự án):** không có trường "Mã" nhập tay. Server sinh slug khi tạo = **phần tên + mã ngẫu nhiên riêng**, ví dụ `pilot-dec-2026-2d15s1d2s`:
   - Phần tên: `slugifyEventName(name)` thuần trong `shared/slug.ts` — chuẩn hoá NFD bỏ dấu, `đ → d`, chữ thường, ký tự ngoài `[a-z0-9]` thành `-`, gộp và cắt `-` thừa, tối đa 40 ký tự; rỗng → `su-kien`.
   - Mã riêng: 9 ký tự `[a-z0-9]` từ `crypto.getRandomValues` (~10¹⁴ khả năng, không đoán được thứ tự tạo). Trùng `UNIQUE` (rất hiếm) → sinh lại, tối đa 3 lần.
   - Slug tạo một lần, **không đổi** khi sửa tên (giữ link đã chia sẻ); nhân bản sinh slug mới theo tên bản sao. Định dạng hợp lệ `^[a-z0-9]+(-[a-z0-9]+)*$`, ≤ 50 ký tự; slug cũ như `pilot-dec-2026` vẫn hợp lệ.
   - Giao diện danh sách/form hiện slug dưới tên sự kiện (chỉ đọc). Ghi ở [12 §5, §6.1](12-quan-ly-su-kien.md), [07 §5](07-api-spec.md).
7. **Điều kiện chốt giải — đã chốt:** chỉ khi `status = awaiting_finalize` **và** hàng chờ duyệt rỗng (`409 REVIEW_QUEUE_NOT_EMPTY`); không chốt trong ân hạn. Kháng nghị đang mở không chặn chốt nhưng hiện cảnh báo trong hộp thoại. Ghi ở [15 §2](15-phe-duyet-ly-do-va-nhat-ky-quyet-dinh.md), [07 §5](07-api-spec.md).
8. **4-eyes — đã chốt:** chỉ BR-20 (kháng nghị); chặn/chốt giải một admin là đủ trong Sprint 4, xem lại sau pilot. Ghi ở [15 §8](15-phe-duyet-ly-do-va-nhat-ky-quyet-dinh.md).
9. **Pattern nghi vấn làm ngay — đã chốt:** `COPIED_ROUTE`, `RETYPED`, `SPEED_IMPOSSIBLE`, `REPEATED_REVIEW`, `DUPLICATE_SELF`. `SHARED_DEVICE`, `HR_BASELINE_BREAK`, `ONBOARD_SPIKE` để sau pilot (cần dữ liệu thiết bị/baseline chưa thu; prod đang `fetch_streams: "off"`). Ghi ở [10 §2](10-giam-sat-va-chan-user.md).
10. **Lưu rate limit Strava cho health — đã chốt:** bảng `app_state` (migration `0007`, T4.1), ghi tối đa 1 lần/phút, thay vì thêm KV/DO mới. Ghi ở [03 §2.3, §5](03-kien-truc-ky-thuat.md), [04](04-thiet-ke-du-lieu.md).
11. **Hiển thị `review` cho người khác — đã chốt:** "Đang xử lý" thay "Cần duyệt"; chủ hoạt động vẫn thấy "Chờ duyệt" + lý do. Ghi ở [13 §7](13-chi-tiet-hoat-dong-va-nhat-ky.md).
12. **Audit cho thao tác không cần lý do — đã chốt:** vẫn ghi audit (`reason = NULL`) cho tạo/sửa, xuất bản/gỡ, nhân bản, xuất CSV, resync, cấp quyền admin; riêng `delete_account` chuyển sang quyền Admin và bắt buộc lý do ≥ 10 ký tự như các mã phê duyệt ở [15 §2](15-phe-duyet-ly-do-va-nhat-ky-quyet-dinh.md). Ghi ở [15 §2](15-phe-duyet-ly-do-va-nhat-ky-quyet-dinh.md).
13. **Cấu hình luật dạng form — đã chốt:** form đầy đủ theo [06](06-rule-engine.md) + xem trước JSON (P1); nếu trễ, tạm dùng ô JSON có validate `rulesSchema` + "Khôi phục mặc định UpRace", form đầy đủ chuyển P2.
14. **Cấp quyền admin — đã chốt:** script `pnpm user:role` có ghi audit (`grant_admin`/`revoke_admin`), không làm giao diện trong Sprint 4.
15. **Nội dung CSV — đã chốt:** theo BXH (hạng, tên hiển thị, đội, bảng, km điểm, km thực, ngày hợp lệ, hoàn thành, trạng thái chặn); không có dữ liệu từng hoạt động, athlete id hay cột giới tính rời; BOM UTF-8, chống CSV injection. Ghi ở [07 §5](07-api-spec.md).

## 9. Bàn giao sang Sprint 5

Khi Bước 4 xong (ít nhất mốc P1), Sprint 5 (Pilot) có sẵn: BTC tự tạo và vận hành sự kiện trên giao diện, duyệt/override, giám sát nghi vấn, chặn/kháng nghị, chốt giải và xuất CSV; mọi quyết định có lý do và nằm trong nhật ký quyết định; cron đối soát 3h + gỡ chặn hết hạn + health giúp phát hiện sớm sự cố webhook/quota; xử lý xoá & ẩn danh dữ liệu qua webhook Strava hoặc qua Admin theo Strava Policy §7.4. Việc đầu tiên của Sprint 5: chạy giải thử 1 tuần với ≤ 10 VĐV, so km từng người với Strava, hiệu chỉnh ngưỡng `rules_json` và điểm nghi vấn theo số liệu thật, hoàn thành các mục P2 còn lại, chốt trạng thái `leaderboard.visibility` / `activity_log.visibility` theo phản hồi Strava, rồi đi hết checklist go-live [08 §7](08-ke-hoach-trien-khai.md) trước khi mở cho toàn CLB.

## 10. Kết quả nghiệm thu & retro Sprint 4

### 10.1 Trạng thái thực hiện (2026-12-02)
- **Hoàn thành 100% mã nguồn & kiểm thử cục bộ (`T4.1` → `T4.16`, cả P1 lẫn P2, cùng review & đồng bộ tài liệu của `T4.17`):**
  - `T4.1 + T4.2`: Hợp đồng `shared/*` (`audit`, `admin`, `activities`, `stats`, `slug`, `time`, `me`, `leaderboard`, `rules`, `errors`, `user-role-cli`), migration `0007_sprint4_admin_ops.sql` (`app_state`, `idx_audit_created`, `idx_audit_target`, `idx_blocks_expiry`, `idx_results_event_final`), khung `/api/admin/*` (`requireAuth` + `requireAdmin` + `Cache-Control: private, no-store`), `validateWithReason` (`400 REASON_REQUIRED`), `prepareAuditInsert`, CLI `pnpm user:role`.
  - `T4.3 + T4.4 + T4.6`: Vòng đời sự kiện admin (`GET/POST/PATCH /events`, `publish`, `unpublish`, `duplicate`, `block`, `unblock`, `end-now`, `participants`, `reevaluate`, `finalize`, `unfinalize`, `export.csv` có UTF-8 BOM + chống CSV formula injection, **0 route DELETE** theo BR-21) và bảng thi đấu nhiều bảng (`PUT /api/admin/events/:id/boards`, `GET /api/events/:slug/boards`, `GET /api/events/:slug/leaderboard?board=<slug>` 0 D1 reads khi DO có snapshot).
  - `T4.5 + T4.9`: Hàng chờ duyệt (`review-queue`), ghi đè hoạt động (`override`) nguyên tử cùng `audit_logs`, nhật ký quyết định theo sự kiện & toàn hệ thống.
  - `T4.7`: Máy tính điểm nghi vấn hàm thuần `computeSuspicion` (TDD đỏ → xanh, decay chu kỳ bán rã 7 ngày, 5 pattern Sprint 4, xoá cờ 14 ngày, `hold_new` gắn `HELD_SUSPECT`, 0 ghi khi điểm/mức không đổi, không bao giờ tự động chặn).
  - `T4.8 + T4.13`: Giám sát nghi vấn (`suspects`, `risk`, `suspicion/review`), chặn/gỡ chặn/kháng nghị (`block`, `unblock`, `appeals`, `resolve` thực thi BR-20 `APPEAL_SAME_ADMIN`), đồng bộ lại (`POST /api/me/resync` 1 lần/10 phút, `POST /api/admin/users/:id/resync`), xoá & ẩn danh tài khoản VĐV bởi Admin (`DELETE /api/admin/users/:id` bắt buộc `reason` + gọi Strava deauthorize + ẩn danh nguyên tử + `delete_account` audit).
  - `T4.10 + T4.11`: Nhật ký CLB (`GET /api/events/:slug/activities`, cursor mã hoá opaque AES-GCM), chi tiết hoạt động 3 tier (`member | owner | admin`), streams lúc xem (`GET /api/activities/:id/streams`, RAM cache ≤ 5 phút, 0 ghi D1, `view_private_activity` audit), dashboard tổng quan (`GET /api/stats/overview`, Cache API 60s).
  - `T4.12`: Cron đối soát 3h (`0 */3 * * *`, trần 25 VĐV/lượt, dừng ở 80% quota Strava), gỡ chặn hết hạn trong `*/5`, dọn dữ liệu cũ trong `0 17 * * *`, `app_state`, `GET /api/admin/health`.
  - `T4.14 + T4.15`: Giao diện Admin lazy-chunk (`AdminRouteGuard` kiểm `useMe()` trước khi tải chunk, `ManageEventsPage`, `AdminEventPage` 7 tab, `DecisionDialog`, `BlockUserDialog`, `RiskDrawer`, `OrganizerSidebar`, `AdminNavBadge`) và giao diện Thành viên P1+P2 (`AppealDialog`, `ClubDashboard`, `BoardTab` nhiều bảng, `ActivityLogPage`, `ActivityDetailPage` vẽ SVG polyline không dùng tile bản đồ).
  - `T4.16`: Ma trận kiểm chứng tự động (`test/admin-contract-matrix.test.ts`), Playwright E2E (`e2e/admin-block.spec.ts`, `e2e/admin-event-lifecycle.spec.ts`), và `pnpm screenshots` (126 ảnh PNG light/dark 1280 & 390).
- **Chuyển sang thao tác vận hành prod trước Sprint 5 (`T4.0` + phần remote của `T4.17`):** áp migration `0007` qua `production-migrations`, cấp quyền ≥ 2 admin thật qua `pnpm user:role -- --remote`, đặt `activity_log.visibility = "off"` trên sự kiện pilot cho tới khi có phản hồi Strava bằng văn bản, và đo chỉ số sau 24h prod.

### 10.2 Chỉ số kiểm thử & kích thước bundle
- **Worker tests (`vitest-pool-workers`):** **53 file / 619 ca kiểm thử xanh** (gồm toàn bộ 14 ca `docs/10 §10`, ma trận RBAC 401/403 trên mọi route `/api/admin/*`, và 13/13 hành động `REASON_REQUIRED_ACTIONS` cùng `db.batch`).
- **Web component tests (`jsdom + MSW`):** **9 file / 90 ca kiểm thử xanh** (0 màu hex/rgb cứng trong `web/src`).
- **Playwright E2E (`wrangler dev` + D1 + Durable Objects thật):** **3/3 kịch bản xanh** (`leaderboard-live.spec.ts`, `admin-block.spec.ts`, `admin-event-lifecycle.spec.ts`).
- **Bundle JS (`scripts/check-bundle.mjs`):**
  - JS khởi tạo trang khách/cổng vào: **127,93 KB gzip** (dưới trần cứng **140,00 KB gzip**).
  - Chunk quản trị tách riêng hoàn toàn (chỉ tải khi `role === "admin"`): `AdminRouteGuard` `1,40 KB` gzip, `ManageEventsPage` `5,58 KB` gzip, `AdminEventPage` `20,20 KB` gzip, `admin-api` `7,53 KB` gzip, `admin` copy `11,95 KB` gzip.
  - Chunk thành viên mới (lazy): `ActivityLogPage` `4,10 KB` gzip, `ActivityDetailPage` `6,49 KB` gzip.

### 10.3 Tác động hạn mức (100 VĐV hoạt động)
- **Strava API:** Đối soát 3h (`8 lượt/ngày × tối đa 25 VĐV/lượt = ≤ 200 call list/ngày` + chỉ gọi detail khi phát hiện bài mới/đổi và tự dừng ở 80% quota 15 phút/ngày); xem `/streams` giới hạn 10 req/phút/user + cache RAM 5 phút + ngắt ở 80% quota → tổng ước tính **~300–550 call/ngày**, nằm gọn trong ngân sách `≤ 800 call/ngày` (`docs/03 §5`).
- **Cloudflare D1:** `evaluateUser` không đổi điểm nghi vấn → **0 ghi `user_suspicion`**; đối soát 3h gặp hoạt động không đổi → **0 ghi `activities`**; `GET /api/stats/overview` cache 60s → **0 D1 reads** khi trúng cache; `GET /api/events/:slug/leaderboard?board=<slug>` chiếu trực tiếp từ snapshot DO → **0 D1 reads**; `GET /api/activities/:id/streams` → **0 D1 writes**.
- **Durable Objects:** Mọi thao tác chấm lại lô (`reevaluate`, đổi luật, `unblock`, `unfinalize`, cron đối soát 3h, cron gỡ chặn hết hạn) đều gộp **1 `POST /changed` duy nhất mỗi sự kiện bị ảnh hưởng**.

### 10.4 Lỗi phát hiện & đã xử lý qua bước Audit cuối Sprint
1. **Rò rỉ `start_time` qua `next_cursor` thô ở `GET /api/events/:slug/activities`:** Đã chuyển sang mã hoá `next_cursor` bằng AES-256-GCM base64url (`encodeOpaqueClubCursor`/`decodeOpaqueClubCursor`), đảm bảo thành viên khác không thể suy ngược giờ chạy của VĐV khác (kể cả bài `only_me`).
2. **Cửa sổ `POST /api/me/resync` (7 ngày) & `POST /api/admin/users/:id/resync` (`awaiting_finalize`) trong `runUserBackfill`:** Đã sửa điều kiện resume trong `src/strava/backfill.ts` để giữ đúng cửa sổ 7 ngày thay vì lùi về `minStartAt` toàn giải (tránh đốt quota Strava) và bổ sung trạng thái `awaiting_finalize` cho resync của admin.
3. **Thiếu chỉ mục `(event_id, final_status)` trên `activity_results`:** Đã thêm `idx_results_event_final` trong `0007_sprint4_admin_ops.sql` & `docs/schema.sql`, loại bỏ quét bảng khi đếm pending badge và mở hàng chờ duyệt.
4. **Giới hạn 100 biến bind của D1 & vòng lặp hết hạn chặn:** Đã giới hạn mảng `boards` (`≤ 20`), `teams` (`≤ 50`), tách lô kiểm tra đội trưởng theo cụm 80 ID, giới hạn `LIMIT 50` mỗi chu kỳ `expireUserBlocks`, và chặn trần vòng quét Unicode ở nhật ký CLB.
5. **Đồng bộ BR-20 & khả năng truy cập bàn phím trên UI:** Vô hiệu hoá cả nút `"Giữ nguyên chặn"` lẫn `"Chấp nhận & Gỡ chặn"` khi trùng admin chặn; bỏ `<Link>` lồng bên trong `<tr tabIndex={0}>` ở `ActivityLogPage` và tắt điều hướng trên dòng `only_me` của người khác để tránh trang `404`.
