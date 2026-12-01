# 17 — Roadmap chi tiết Bước 1: Nền tảng (Sprint 1, tuần 1)

Chi tiết hoá "Sprint 1 — Nền tảng" của [08 §5](08-ke-hoach-trien-khai.md). Đọc kèm [03](03-kien-truc-ky-thuat.md) (kiến trúc), [05](05-tich-hop-strava.md) (OAuth/rate limit), [04](04-thiet-ke-du-lieu.md) + [schema.sql](schema.sql).

> **Giả định về "Bước 1":** là Sprint 1 (tuần 1). Việc không phải code của "Tuần 0" là **điều kiện tiên quyết** (mục 2), không nằm trong bước này. Nếu bạn muốn "Bước 1" là Tuần 0, các mục T1.0 + mục 2 là phần liên quan.

## 1. Mục tiêu và phạm vi

**Mục tiêu:** một Worker chạy thật trên Cloudflare cho phép một thành viên **đăng nhập bằng Strava**, token được **mã hoá và tự refresh**, có **session** an toàn, `GET /api/me` trả đúng, và toàn bộ nằm sau **CI/CD** tự động.

**Trong phạm vi**

| Hạng mục | Nguồn |
|----------|-------|
| Khung repo, wrangler, D1 migration, CI deploy | [08 §2–4](08-ke-hoach-trien-khai.md) |
| OAuth Strava, session, mã hoá token, `/api/me`, consent | [05 §2](05-tich-hop-strava.md), [03 §2.1](03-kien-truc-ky-thuat.md) |
| Strava client: refresh, đọc header rate limit, retry 429/5xx | [05 §2, §5](05-tich-hop-strava.md) |
| Trang đăng nhập tối thiểu (nút Connect with Strava, consent, `/me`) | [07 §1](07-api-spec.md) |

**Ngoài phạm vi (để sprint sau):** webhook, đồng bộ hoạt động, Rule Engine, BXH, sự kiện/đội, admin, deauthorize/`DELETE /api/me` (Sprint 4), backfill.

**Done của sprint (từ 08):** login được, token lưu mã hoá, refresh tự động.

## 2. Điều kiện tiên quyết (chặn nếu thiếu)

| Cần có | Dùng cho | Task |
|--------|----------|------|
| App Strava **dev** (client id/secret, callback domain) | OAuth thử cục bộ | T1.0 |
| App Strava **prod** (tạo trước, chưa cần duyệt) | Deploy thật; tối đa 10 VĐV khi chưa được duyệt | T1.0 |
| Tài khoản Cloudflare + API token (Workers, D1 edit) | CI deploy | T1.0 |
| Repo GitHub + quyền thêm secrets | CI | T1.0 |
| Domain/subdomain (hoặc tạm `*.workers.dev`) | Callback URL, cookie `Secure` | T1.0, T1.11 |
| Node ≥ 20, pnpm, git | Phát triển | T1.1 |
| Hồ sơ Strava app review **đã gửi** (Tuần 0) | Không chặn Sprint 1 nhưng quyết định go-live 100 người | ngoài sprint |

## 3. Quy ước làm việc cho cả sprint

### 3.1 Rules phải đọc trước khi code (`.agents/rules/`)

| Rule | Áp dụng cho task |
|------|------------------|
| `01-project-overview.md` — stack bắt buộc, danh sách KHÔNG dùng, cấu trúc repo | Mọi task (đặc biệt T1.1) |
| `02-architecture.md` — một Worker, D1 `batch`, secrets, môi trường | T1.1, T1.2, T1.3, T1.11 |
| `03-database-rules.md` — nguyên tắc D1, `audit_logs` chỉ INSERT | T1.3 |
| `04-strava-integration.md` — OAuth, refresh, rate limit, tuân thủ điều khoản | T1.7, T1.8 |
| `06-api-rules.md` — định dạng lỗi `{error:{code,message}}`, cookie `sid` | T1.4, T1.9 |
| `07-security-privacy.md` — cookie, AES-GCM, state, consent | T1.5, T1.6, T1.8, T1.9 |
| `11-frontend-rules.md` — React/Vite/Tailwind, a11y, logo Strava chính thức | T1.10 |
| `13-testing-rules.md` — Vitest + pool-workers, `fetchMock`, CI | Mọi task có test |
| `12-business-rules.md` — vai trò (khách/VĐV/admin) | T1.6, T1.9 |

### 3.2 Skills dùng (`.claude/skills/`, `.agents/skills/`)

| Nhóm | Skill | Dùng ở task |
|------|-------|-------------|
| Nền tảng | `cloudflare-workers`, `cloudflare-workers-expert`, `hono` | T1.1, T1.4, T1.11 |
| Dữ liệu | `database-design`, `database-migration` | T1.3 |
| Auth/bảo mật | `auth-implementation-patterns`, `backend-security-coder`, `api-security-best-practices`, `security-and-hardening`, `cloudflare-security-audit` | T1.5, T1.6, T1.8, T1.11 |
| API & lỗi | `api-design-principles`, `api-endpoint-builder`, `error-handling-patterns`, `zod-validation-expert` | T1.4, T1.9 |
| Tích hợp ngoài | `api-integration`, `api-rate-limit-handler` | T1.7 |
| Test | `vitest-skill`, `testing-patterns`, `derive-tests`, `api-contract-testing` | T1.5–T1.9, T1.12 |
| Code | `typescript-expert`, `nodejs-best-practices`, `clean-code`, `simplify-code` | T1.1, mọi task |
| Frontend | `react-patterns`, `tailwind-design-system`, `web-design-guidelines`, `wcag-audit-patterns` | T1.10 |
| CI/Git | `github-actions-templates`, `git-workflow-and-versioning`, `git-commit-message` | T1.1, T1.11 |
| Review | `code-review-checklist`, `code-review-excellence`, `dependency-scanning` | Cuối mỗi task, T1.12 |

Khi skill mâu thuẫn với `docs/` hoặc `.agents/rules/`, **ưu tiên docs/rules** ([README skills](../.claude/skills/README.md)).

### 3.3 Git & commit

- Nhánh: `main` luôn deploy được; mỗi task một nhánh `feat/t1-x-<ten>` → PR → squash merge. CI xanh mới merge.
- Commit theo conventional commits (`feat(auth): …`, `test(crypto): …`, `chore(ci): …`) bằng skill `git-commit-message`; thân commit nêu *vì sao*.
- Không commit secrets; `.dev.vars` đã có trong `.gitignore`.

### 3.4 Definition of Done chung (mỗi task)

- [ ] Code qua `pnpm lint` (Biome) và `pnpm typecheck` (TS strict), không `any` không lý do.
- [ ] Test của task viết **cùng hoặc trước** code, `pnpm test` xanh.
- [ ] Không vi phạm danh sách "KHÔNG dùng" ([01 rule](../.agents/rules/01-project-overview.md)): không Express/JWT/axios/ORM…
- [ ] Không log token/secret/cookie; lỗi dùng đúng định dạng chuẩn.
- [ ] Tự review bằng `code-review-checklist`; PR mô tả rõ phạm vi và cách kiểm tra.
- [ ] Cập nhật docs nếu quyết định khác với docs hiện tại (mục 8).

## 4. Phụ thuộc và lịch gợi ý (1 dev, ~5 ngày)

```mermaid
flowchart LR
  T0[T1.0 Tài khoản & secrets] --> T1[T1.1 Khung repo]
  T1 --> T2[T1.2 Env & cấu hình]
  T1 --> T3[T1.3 D1 migration]
  T2 --> T4[T1.4 Middleware & lỗi]
  T3 --> T6[T1.6 Session]
  T2 --> T5[T1.5 Mã hoá token]
  T5 --> T7[T1.7 Strava client]
  T3 --> T7
  T4 --> T8[T1.8 OAuth login]
  T6 --> T8
  T7 --> T8
  T8 --> T9[T1.9 /api/me & consent]
  T9 --> T10[T1.10 Trang đăng nhập]
  T1 --> T11a[T1.11 CI/CD]
  T10 --> T11[T1.12 Deploy thật]
  T11a --> T11
  T11 --> T12[T1.13 Nghiệm thu]
```

| Ngày | Task |
|------|------|
| 1 | T1.0 (nếu chưa xong), T1.1, T1.2, T1.3 |
| 2 | T1.4, T1.5, T1.6 |
| 3 | T1.7, bắt đầu T1.8 |
| 4 | Hoàn thành T1.8, T1.9, T1.10 |
| 5 | T1.11 (CI), T1.12 (deploy), T1.13 (nghiệm thu), dự phòng/rollover |

Ước lượng là tham khảo cho 1 người quen Workers/Hono; nhân 1,5 nếu mới với Cloudflare.

## 5. Chi tiết task

### T1.0 — Chuẩn bị tài khoản, app Strava, secrets (0,5 ngày)

- [x] Tạo app Strava **dev**: Authorization Callback Domain = `localhost` (hoặc domain tunnel); ghi `client_id`, `client_secret`.
- [ ] Tạo app Strava **prod**: callback domain = domain thật (hoặc workers.dev tạm).
- [x] Sinh `SESSION_SECRET` (`openssl rand -base64 32`), `TOKEN_ENC_KEY` (32 byte base64), `STRAVA_VERIFY_TOKEN` (chuỗi ngẫu nhiên).
- [x] Tạo API token Cloudflare (quyền Workers Scripts + D1 + Account Settings read); lưu vào GitHub secrets `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`.
- **Rules:** 02, 07 · **Skills:** `security-and-hardening`
- **Done khi:** có đủ 5 secrets của Worker ([03 §Secrets](03-kien-truc-ky-thuat.md)) ở nơi lưu an toàn (trình quản lý mật khẩu), 2 app Strava, 2 GitHub secrets; **không** secret nào nằm trong repo.

### T1.1 — Khung repo (0,5 ngày)

- [x] `pnpm create cloudflare` (hello-world, TypeScript) → chỉnh theo cấu trúc [08 §2](08-ke-hoach-trien-khai.md) / rule 01: `src/`, `shared/`, `test/`, `migrations/`, `web/`.
- [x] Cài `hono zod @hono/zod-validator`; dev: `vitest @cloudflare/vitest-pool-workers wrangler @biomejs/biome typescript`.
- [x] `tsconfig.json` strict, path alias `@shared/*`; `biome.json`; scripts `dev`, `build`, `lint`, `typecheck`, `test`, `deploy`.
- [x] `wrangler.jsonc` theo [08 §3](08-ke-hoach-trien-khai.md) (assets, `run_worker_first` cho `/api/*`, `/auth/*`, `/webhooks/*`; D1 binding; vars `APP_URL`, `DEFAULT_TZ`). Chưa khai báo Durable Object/cron (sprint sau); chỉ để chú thích.
- [x] `src/index.ts`: Hono app, `GET /api/health` → `{ ok: true }`.
- **Rules:** 01, 02 · **Skills:** `cloudflare-workers`, `hono`, `typescript-expert`, `github-actions-templates`
- **Done khi:** `pnpm dev` chạy; `curl localhost:8787/api/health` → `{"ok":true}`; `pnpm lint && pnpm typecheck && pnpm test` chạy xanh (kể cả khi mới có 1 test mẫu).

### T1.2 — Kiểu `Env` và kiểm tra cấu hình khi khởi động (0,25 ngày)

- [x] `src/env.ts`: kiểu `Env` (DB, secrets, vars); `shared/` zod schema `envSchema` kiểm tra secrets tồn tại, `TOKEN_ENC_KEY` giải mã base64 đúng 32 byte.
- [x] Middleware đầu tiên parse `env` một lần mỗi isolate; thiếu/lỗi → `500` với mã `CONFIG_ERROR` (không lộ giá trị).
- [x] `.dev.vars.example` liệt kê đủ khoá (không giá trị thật); README mục "Chạy cục bộ".
- **Rules:** 02, 07 · **Skills:** `zod-validation-expert`, `error-handling-patterns`
- **Done khi:** bỏ một secret trong `.dev.vars` → request trả `CONFIG_ERROR` rõ ràng; đủ secrets → chạy bình thường; test cho `envSchema` (đủ/thiếu/key sai độ dài).

### T1.3 — Migration D1 (0,5 ngày)

- [x] `migrations/0001_init.sql` = `docs/schema.sql` (không sửa tay một bên). Thêm script kiểm `pnpm check:schema` so sánh hai file (hoặc ghi chú rõ nguồn).
- [x] `wrangler d1 create clb-race`, điền `database_id`; `wrangler d1 migrations apply clb-race --local` *(D1 local đã áp dụng sạch; tạo DB remote & điền `database_id` prod thực hiện cùng bước đăng nhập Cloudflare ở T1.12)*.
- [x] Seed phát triển `migrations/dev-seed.sql` (không chạy ở prod): 1 admin giả, 1 sự kiện mẫu. Đặt ngoài thư mục `migrations/` để wrangler không áp dụng ở prod (`seed/dev.sql`).
- [x] Kiểm tra ràng buộc quan trọng: `users.role`, `sessions` FK, `audit_logs` (chỉ INSERT — trigger chặn UPDATE/DELETE đã đưa vào `docs/schema.sql` & `migrations/0001_init.sql`).
- **Rules:** 02, 03 · **Skills:** `database-design`, `database-migration`
- **Done khi:** migration áp dụng sạch trên D1 local từ DB rỗng; `wrangler d1 execute --local --command "select name from sqlite_master where type='table'"` liệt kê đủ bảng của schema; test mở D1 qua pool-workers và insert/select `users` thành công; chạy migration lần hai không lỗi (idempotent theo cơ chế wrangler).

### T1.4 — Middleware chung & định dạng lỗi (0,5 ngày)

- [x] Middleware: `secureHeaders`, `requestId`, `logger` (không log header Cookie/Authorization), `csrf` cho phương thức ghi, `etag` cho GET.
- [x] `shared/errors.ts`: lớp `AppError(code, status, message)`; handler `app.onError` trả `{ "error": { "code", "message" } }` ([06 rule](../.agents/rules/06-api-rules.md)); `app.notFound` cùng định dạng.
- [x] Mã lỗi khởi đầu: `UNAUTHENTICATED`, `FORBIDDEN`, `VALIDATION_ERROR`, `NOT_FOUND`, `CONFIG_ERROR`, `RATE_LIMITED`, `INTERNAL`.
- **Rules:** 06, 07 · **Skills:** `hono`, `api-design-principles`, `error-handling-patterns`, `backend-security-coder`
- **Done khi:** route không tồn tại, lỗi validate, lỗi ném ra đều trả đúng định dạng và status; response có header bảo mật (CSP/`X-Content-Type-Options`…); test cho 4 trường hợp lỗi; lỗi 500 không lộ stack ra client.

### T1.5 — Mã hoá token AES-GCM (0,5 ngày)

- [x] `src/auth/crypto.ts`: `encrypt(plain, keyB64) → base64(iv||ciphertext)`, `decrypt(...)`; IV 12 byte ngẫu nhiên mỗi lần (`crypto.getRandomValues`); khoá import qua `crypto.subtle.importKey`.
- [x] Không thư viện ngoài ([11 §Mã hoá token](11-thu-vien-cong-nghe.md)).
- [x] Hàm `randomId(bytes)` base64url cho session id/state.
- **Rules:** 01, 07 · **Skills:** `backend-security-coder`, `vitest-skill`, `derive-tests`
- **Done khi** test xanh cho: round-trip; hai lần mã hoá cùng plaintext cho ciphertext **khác nhau**; sai khoá → lỗi; ciphertext bị sửa 1 byte → lỗi (GCM xác thực); chuỗi rỗng/Unicode; khoá sai độ dài bị từ chối.

### T1.6 — Session & phân quyền (0,5 ngày)

- [x] `src/auth/session.ts`: `createSession(userId)` (id 32 byte base64url, hết hạn 30 ngày, ghi bảng `sessions`); `getSession`; `destroySession`.
- [x] Cookie `sid`: `HttpOnly; Secure; SameSite=Lax; Path=/`; `Secure` bỏ khi chạy `localhost` HTTP (dev) bằng cờ cấu hình (`COOKIE_SECURE` hoặc tự suy từ `APP_URL` localhost HTTP).
- [x] Middleware `requireAuth` (nạp user, kiểm `status='active'`), `requireAdmin` (`role='admin'`), `optionalAuth` (khách).
- [x] Dọn session hết hạn: chuẩn bị hàm cho cron (`purgeExpiredSessions`, sprint 4), tạm thời bỏ qua session hết hạn khi đọc.
- **Rules:** 07, 12 · **Skills:** `auth-implementation-patterns`, `backend-security-coder`, `testing-patterns`
- **Done khi** test xanh: tạo → đọc được; hết hạn → bị từ chối; sau logout cookie vô hiệu; user `revoked/banned` bị từ chối; `requireAdmin` chặn `member` (403 `FORBIDDEN`); cookie có đủ cờ HttpOnly/SameSite/(Secure ở prod).

### T1.7 — Strava client (1 ngày)

- [x] `src/strava/client.ts`: lớp/hàm bọc `fetch` tới `https://www.strava.com/api/v3` và `/oauth/token`; `getAccessToken(userId)` tự **refresh khi `expires_at < now + 300`** và **luôn lưu refresh_token mới** (mã hoá).
- [x] Chống refresh song song: so sánh-và-ghi (CAS) trên `strava_tokens.updated_at` (`UPDATE … WHERE user_id=? AND updated_at=?`, kiểm `changes`); thua cuộc thì đọc lại token mới. (Chọn CAS thay vì DO `StravaGate` cho Sprint 1; xem mục 8.)
- [x] Đọc `X-RateLimit-Limit` / `X-RateLimit-Usage` từ mỗi response, trả kèm kết quả để lưu sau (sprint 2–4); hàm `isNearLimit(usage)` ngưỡng 80% ([04 rule](../.agents/rules/04-strava-integration.md)).
- [x] Retry: 5xx và lỗi mạng retry tối đa 3 lần backoff luỹ thừa + jitter; **429 không retry ngay** — ném `RateLimitedError` để nơi gọi hoãn.
- [x] 401: refresh đúng 1 lần rồi thử lại; vẫn 401 → đánh dấu user cần kết nối lại (`reauth_required`; nếu schema chưa có cột, dùng `status`/trường phù hợp và ghi vào mục 8).
- [x] Định nghĩa interface `ActivitySource` (chỉ kiểu, chưa cài đặt đầy đủ) để sau này thêm nguồn khác ([04 rule](../.agents/rules/04-strava-integration.md)).
- **Rules:** 04, 07 · **Skills:** `api-integration`, `api-rate-limit-handler`, `error-handling-patterns`, `vitest-skill`
- **Done khi** test (dùng `fetchMock` của pool-workers, không gọi Strava thật) xanh cho: token còn hạn → không refresh; sắp hết hạn → refresh và lưu **refresh_token mới**; hai lời gọi đồng thời chỉ gây 1 lần refresh; 401 → refresh 1 lần rồi thành công; 401 hai lần → báo kết nối lại; 429 → `RateLimitedError` không retry; 503 → retry rồi thành công; header rate limit được parse; token không bao giờ xuất hiện trong log/lỗi.

### T1.8 — Đăng nhập OAuth Strava (1 ngày)

- [x] `GET /auth/strava`: sinh `state` ngẫu nhiên, lưu cookie ngắn hạn (`HttpOnly`, 10 phút), redirect tới Strava với `scope=read,activity:read_all`, `approval_prompt=auto`, `redirect_uri` theo `APP_URL` ([05 §2](05-tich-hop-strava.md)).
- [x] `GET /auth/strava/callback`: kiểm `state` khớp cookie (sai → 400 `OAUTH_STATE_INVALID`); xử lý `error=access_denied`; **kiểm `scope` trả về** — thiếu `activity:read` → trang/thông báo yêu cầu cấp lại quyền; đổi `code` lấy token; upsert `users` (từ `athlete`: id, tên, avatar, `sex`) và `strava_tokens` (mã hoá); tạo session; redirect `/`.
- [x] Khởi tạo admin: biến `ADMIN_ATHLETE_IDS` (danh sách Strava athlete id, phân tách bằng dấu phẩy) → user có id trong danh sách được đặt `role='admin'` khi đăng nhập (xem mục 8; thay cho sửa SQL tay). Admin ≥ 2 người ([08 checklist go-live](08-ke-hoach-trien-khai.md)).
- [x] `POST /auth/logout`: huỷ session + xoá cookie.
- [x] **Chưa** backfill/đồng bộ hoạt động (sprint 2).
- **Rules:** 04, 07, 12 · **Skills:** `auth-implementation-patterns`, `api-security-best-practices`, `backend-security-coder`, `zod-validation-expert`, `api-endpoint-builder`
- **Done khi** test tích hợp (Strava mock) xanh: luồng thành công tạo user + token **đã mã hoá** (đọc D1 thấy không phải chuỗi gốc) + session + redirect; `state` sai/thiếu → 400; thiếu scope → báo cấp lại, **không** tạo session; user cũ đăng nhập lại → cập nhật (không tạo trùng); `ADMIN_ATHLETE_IDS` đặt đúng role; logout huỷ phiên. Thử tay trên máy: đăng nhập bằng tài khoản Strava thật của dev qua tunnel hoặc localhost. **Đã thử tay 2026-12-01** (localhost, tài khoản Strava thật): token trong D1 là ciphertext, giải mã gọi `GET /athlete` → 200.

### T1.9 — `/api/me` và consent (0,5 ngày)

- [ ] `GET /api/me` (`requireAuth`): `{ id, display_name, avatar_url, sex, role, scope_ok, consent_at }` ([07 §1](07-api-spec.md)); khách → 401 `UNAUTHENTICATED`.
- [ ] `POST /api/me/consent`: ghi `users.consent_at = now` (idempotent). Nội dung consent nêu rõ dữ liệu nào thành viên khác xem được ([07 rule](../.agents/rules/07-security-privacy.md)).
- [ ] `PATCH /api/me`: chỉ cho đổi `display_name` (validate zod: 2–40 ký tự, loại ký tự điều khiển).
- [ ] Schema zod chung trong `shared/` (`meResponseSchema`) dùng cho cả server và web.
- [ ] `DELETE /api/me`: để Sprint 4 (deauthorize), nay chỉ chừa route trả `501 NOT_IMPLEMENTED` có ghi chú.
- **Rules:** 06, 07 · **Skills:** `api-design-principles`, `api-endpoint-builder`, `zod-validation-expert`, `api-contract-testing`
- **Done khi** test xanh: `/api/me` đúng cấu trúc cho member/admin; khách 401; consent ghi `consent_at` và gọi lại không đổi lỗi; `PATCH` từ chối tên rỗng/quá dài; response **không** chứa token hay trường nội bộ (kiểm bằng schema).

### T1.10 — Trang đăng nhập tối thiểu (1 ngày)

- [ ] Scaffold `web/`: Vite + React + TS strict + Tailwind v4 + shadcn/ui + react-router + TanStack Query ([11 rule](../.agents/rules/11-frontend-rules.md)); build ra `public/` (đã có trong `.gitignore`).
- [ ] Trang `/` (khách): giới thiệu ngắn + nút **Connect with Strava** (tài nguyên brand chính thức, không tự vẽ), liên kết điều khoản/Privacy.
- [ ] Hộp thoại consent sau lần đăng nhập đầu (nêu dữ liệu hiển thị cho người khác); chỉ khi đồng ý mới gọi `POST /api/me/consent`.
- [ ] Trang `/me` tối thiểu: avatar, tên, vai trò, trạng thái scope; nút Đăng xuất.
- [ ] Gom chuỗi vào `copy.ts` (tiếng Việt); dùng `prefers-color-scheme`, focus rõ, thao tác bằng bàn phím; "Powered by Strava" ở chân trang.
- [ ] Dùng lại giao diện mockup làm tham chiếu thị giác (xem mục 8 về font).
- **Rules:** 11, 07 · **Skills:** `react-patterns`, `tailwind-design-system`, `web-design-guidelines`, `wcag-audit-patterns`
- **Done khi:** build `web/` ra `public/` không lỗi; khách thấy nút Connect; sau đăng nhập thấy hộp consent rồi `/me` đúng dữ liệu; đăng xuất về trang khách; kiểm tay bằng bàn phím; JS ban đầu trong ngân sách (~150 KB gzip, [11 rule](../.agents/rules/11-frontend-rules.md)); Lighthouse a11y ≥ 90 trên trang `/`.

### T1.11 — CI/CD (0,5 ngày)

- [ ] `.github/workflows/ci.yml`: trên PR → `pnpm i --frozen-lockfile` → lint → typecheck → test (pool-workers) → build `web/`.
- [ ] `.github/workflows/deploy.yml`: trên `main` sau CI xanh → `cloudflare/wrangler-action` (`wrangler deploy`); áp migration remote là **bước riêng cần duyệt tay** (environment protection) để không chạy migration ngoài ý muốn.
- [ ] Cache pnpm, khoá phiên bản action theo SHA/tag cố định; `dependency-scanning` (Dependabot hoặc `pnpm audit` chạy hằng tuần).
- [ ] Biến/secrets trên GitHub: `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`; secrets của Worker đặt bằng `wrangler secret put`, **không** qua log CI.
- **Rules:** 13, 02, 07 · **Skills:** `github-actions-templates`, `git-workflow-and-versioning`, `dependency-scanning`, `cloudflare-security-audit`
- **Done khi:** PR có lint lỗi → CI đỏ và chặn merge; PR sạch → CI xanh; merge vào `main` → tự deploy lên Worker; log CI không lộ secret; token Cloudflare dùng quyền tối thiểu.

### T1.12 — Deploy thật lần đầu (0,5 ngày)

- [ ] `wrangler d1 create` (prod) và `wrangler d1 migrations apply clb-race --remote` (qua bước duyệt tay ở T1.11).
- [ ] `wrangler secret put` đủ 5 secrets; đặt `ADMIN_ATHLETE_IDS`.
- [ ] Cập nhật Authorization Callback Domain của app Strava **prod**; `APP_URL` đúng domain.
- [ ] Smoke test production bằng tài khoản thật (≤ 10 VĐV khi chưa được Strava duyệt).
- [ ] Rà `cloudflare-security-audit`: không lộ secrets trong `vars`, cookie `Secure` bật, header bảo mật hiện diện.
- **Rules:** 02, 07 · **Skills:** `cloudflare-workers-expert`, `cloudflare-security-audit`
- **Done khi:** `https://<domain>/api/health` trả `ok`; đăng nhập Strava thật thành công trên domain thật; `GET /api/me` đúng; bảng `strava_tokens` trên D1 prod chỉ chứa ciphertext; cookie phiên có `HttpOnly; Secure; SameSite=Lax`.

### T1.13 — Nghiệm thu sprint (0,5 ngày)

- [ ] Chạy checklist nghiệm thu (mục 6) và ghi kết quả vào PR/ghi chú sprint.
- [ ] Demo: đăng nhập → consent → `/me` → logout → đăng nhập lại; ép hết hạn access token và chứng minh refresh tự động.
- [ ] Review tổng bằng `code-review-excellence`; xoá TODO treo; cập nhật `docs/` theo mục 8 và checklist go-live.
- [ ] Retro ngắn: ước lượng sai bao nhiêu, rủi ro Sprint 2 (webhook, Rule Engine).
- **Skills:** `code-review-excellence`, `code-review-checklist` (kiểm tra bằng chứng thật, chạy lại lệnh, trước khi tuyên bố xong)
- **Done khi:** toàn bộ mục 6 đạt; không còn task mở trừ danh sách chuyển sang Sprint 2.

## 6. Nghiệm thu Sprint 1 (tổng)

**Chức năng**
- [ ] Đăng nhập bằng Strava thành công trên production, lần đầu tạo user, lần sau cập nhật không trùng.
- [ ] Từ chối quyền / thiếu scope / `state` sai được xử lý rõ ràng, không tạo session.
- [ ] Token lưu **mã hoá** trong D1; refresh tự động khi gần hết hạn và lưu refresh_token mới.
- [ ] `GET /api/me`, `POST /api/me/consent`, `PATCH /api/me` đúng hợp đồng; khách bị 401.
- [ ] Đăng xuất huỷ session phía server.

**Chất lượng**
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` xanh cục bộ **và** trong CI.
- [ ] Test bắt buộc có: crypto (≥ 6 ca), session (≥ 5 ca), Strava client (≥ 8 ca), OAuth callback (≥ 6 ca), `/api/me` (≥ 5 ca).
- [ ] Không có secret nào trong git (`git log -p` / quét bằng công cụ như gitleaks), `.dev.vars` bị bỏ qua.

**Bảo mật & riêng tư**
- [ ] Cookie `HttpOnly; Secure; SameSite=Lax`; OAuth `state` kiểm tra; header bảo mật bật.
- [ ] Log không chứa token/cookie; lỗi 500 không lộ chi tiết.
- [ ] Danh sách "KHÔNG dùng" được tôn trọng.

**Vận hành**
- [ ] PR đỏ chặn merge; merge `main` tự deploy; migration remote có bước duyệt.
- [ ] README ghi cách chạy cục bộ, cách đặt secrets, cách chạy test, cách deploy.

## 7. Rủi ro và cách giảm

| Rủi ro | Mức | Giảm thiểu |
|--------|-----|-----------|
| Strava giới hạn 10 VĐV khi chưa duyệt | Cao | Chỉ pilot nội bộ ≤ 10; app review gửi từ Tuần 0 |
| Callback domain/cookie `Secure` lệch giữa dev–prod | Trung bình | Biến `APP_URL` + cờ cấu hình `Secure`; test trên domain thật sớm (T1.12) |
| Refresh token chạy song song làm mất token | Trung bình | CAS theo `updated_at` + test đồng thời (T1.7) |
| Cấu hình pool-workers/D1 local rườm rà | Trung bình | Làm T1.1 + 1 test D1 ngay ngày 1; chia sẻ helper test |
| Migration sai chạy lên prod | Cao | Bước duyệt tay + `--local` trước + schema là nguồn duy nhất |
| Trượt tiến độ ở T1.7/T1.8 | Trung bình | Ngày 5 là dự phòng; cắt T1.10 xuống mức 1 nút + `/me` thô nếu cần |

## 8. Điểm lệch/quyết định cần chốt (trước hoặc trong sprint)

1. **Package manager:** [08 §4](08-ke-hoach-trien-khai.md) dùng `npm`, rule 01 yêu cầu `pnpm` → **đã chốt theo rule (`pnpm`) và cập nhật [08 §4](08-ke-hoach-trien-khai.md) ở T1.1**.
2. **Font:** rule 01/11 ghi Be Vietnam Pro self-host, nhưng mockup đã đổi sang Inter theo yêu cầu gần đây → chốt font chính thức (và cập nhật rule hoặc mockup) trước T1.10.
3. **Admin đầu tiên:** dùng biến `ADMIN_ATHLETE_IDS` — **đã làm ở T1.8** và ghi vào [03 §1](03-kien-truc-ky-thuat.md). Có trong danh sách → `admin` mỗi lần đăng nhập; không có thì không hạ quyền.
4. **Cờ "cần kết nối lại":** `strava_tokens`/`users` hiện chưa có cột chuyên dụng (`reauth_required`); chọn thêm cột trong migration 0001 hoặc dùng trạng thái hiện có; cập nhật `schema.sql` nếu thêm.
5. **CAS hay DO `StravaGate`:** Sprint 1 dùng CAS (đơn giản); chuyển DO khi bắt đầu đồng bộ hàng loạt (Sprint 2–3) nếu thấy tranh chấp.
6. **Domain:** dùng domain thật hay `workers.dev` tạm cho giai đoạn pilot — ảnh hưởng callback domain Strava và cookie.
7. **Phạm vi UI sprint 1:** mức tối thiểu (nút + consent + `/me`) hay tái dùng mockup toàn bộ; đề xuất tối thiểu, UI đầy đủ từ Sprint 3.
8. **Vitest pool-workers:** `@cloudflare/vitest-pool-workers@0.23.0` yêu cầu `vitest@^4.1.0` và đóng gói `workerd` tối đa `2026-08-22` (gói đã được Cloudflare đổi tên sang `@cloudflare/vitest-plugin`). T1.1 giữ `@cloudflare/vitest-pool-workers` theo rule 01/13 và đặt `miniflare.compatibilityDate = "2026-08-22"` trong `vitest.config.ts` (giữ `wrangler.jsonc` ở `2026-11-01`).
9. **T1.7 — đánh dấu "cần kết nối lại":** chọn **xoá dòng `strava_tokens`** (không thêm cột `reauth_required`). Không có token = phải đăng nhập Strava lại; `/api/me` (T1.9) suy ra `scope_ok=false`. Xoá có CAS theo `updated_at` khi refresh bị từ chối, để không xoá token vừa được tiến trình khác làm mới.
10. **T1.7 — mock Strava trong test:** `fetchMock` đã bị bỏ khỏi `@cloudflare/vitest-pool-workers@0.23`; `StravaClient` nhận `fetch`, `now`, `sleep`, `random` qua tham số (dependency injection) và test truyền bản giả. Không gọi Strava thật.
11. **T1.7 — mã lỗi mới:** thêm `STRAVA_REAUTH_REQUIRED` (401) và `UPSTREAM_ERROR` (502, kèm `upstreamStatus`) vào `shared/errors.ts`. Chống refresh song song = single-flight trong isolate + CAS `updated_at` (giá trị mới `max(now, cũ+1)`) giữa các isolate.
12. **T1.8 — lỗi OAuth trả về giao diện:** từ chối quyền / thiếu scope `activity:read*` → redirect `/?auth_error=access_denied|scope_missing` (T1.10 hiển thị thông báo), **không** đổi code, không tạo user/session. `state` sai/thiếu → 400 `OAUTH_STATE_INVALID` (mã lỗi mới). Cookie `oauth_state` dùng một lần, `Path=/auth`, 10 phút.
13. **T1.8 — đăng nhập lại:** giữ `display_name` người dùng tự đặt (T1.9), cập nhật tên/ảnh/giới tính từ Strava (giữ `sex` cũ nếu Strava trả rỗng); `revoked` → `active`, `banned` giữ nguyên. Huỷ phiên cũ trước khi cấp `sid` mới (chống session fixation). `POST /auth/logout` trả `204`.

## 9. Bàn giao sang Sprint 2

Khi Bước 1 xong, Sprint 2 (dữ liệu & luật) có sẵn: khung Worker + D1 + CI/CD, `Env` typed, lỗi chuẩn, session/role, token mã hoá, Strava client với refresh + rate limit + retry, `ActivitySource`, và môi trường test đã chạy được pool-workers. Việc đầu tiên của Sprint 2: viết 15 ca test Rule Engine **trước** khi code `rules/evaluate.ts` ([06 §6](06-rule-engine.md), rule 13).
