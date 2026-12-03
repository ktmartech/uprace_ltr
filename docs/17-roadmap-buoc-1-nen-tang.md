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
- **Done khi:** có đủ 5 secrets của Worker ([03 §Secrets](03-kien-truc-ky-thuat.md)) ở nơi lưu an toàn (trình quản lý mật khẩu), 2 app Strava, 2 GitHub secrets; **không** secret nào nằm trong repo — kiểm tự động bằng `pnpm check:secrets` (`shared/secret-scan.ts`, test `test/unit/secret-scan.test.ts`).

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
- **Done khi** test (Strava giả qua `fetch` inject — `fetchMock` đã bị bỏ khỏi pool-workers 0.23, xem mục 8 ý 10; không gọi Strava thật) xanh cho: token còn hạn → không refresh; sắp hết hạn → refresh và lưu **refresh_token mới**; hai lời gọi đồng thời chỉ gây 1 lần refresh; 401 → refresh 1 lần rồi thành công; 401 hai lần → báo kết nối lại; 429 → `RateLimitedError` không retry; 503 → retry rồi thành công; header rate limit được parse; token không bao giờ xuất hiện trong log/lỗi.

### T1.8 — Đăng nhập OAuth Strava (1 ngày)

- [x] `GET /auth/strava`: sinh `state` ngẫu nhiên, lưu cookie ngắn hạn (`HttpOnly`, 10 phút), redirect tới Strava với `scope=read,activity:read_all`, `approval_prompt=auto`, `redirect_uri` theo `APP_URL` ([05 §2](05-tich-hop-strava.md)).
- [x] `GET /auth/strava/callback`: kiểm `state` khớp cookie (sai → 400 `OAUTH_STATE_INVALID`); xử lý `error=access_denied`; **kiểm `scope` trả về** — thiếu `activity:read` → trang/thông báo yêu cầu cấp lại quyền; đổi `code` lấy token; upsert `users` (từ `athlete`: id, tên, avatar, `sex`) và `strava_tokens` (mã hoá); tạo session; redirect `/`.
- [x] Khởi tạo admin: biến `ADMIN_ATHLETE_IDS` (danh sách Strava athlete id, phân tách bằng dấu phẩy) → user có id trong danh sách được đặt `role='admin'` khi đăng nhập (xem mục 8; thay cho sửa SQL tay). Admin ≥ 2 người ([08 checklist go-live](08-ke-hoach-trien-khai.md)).
- [x] `POST /auth/logout`: huỷ session + xoá cookie.
- [x] **Chưa** backfill/đồng bộ hoạt động (sprint 2).
- **Rules:** 04, 07, 12 · **Skills:** `auth-implementation-patterns`, `api-security-best-practices`, `backend-security-coder`, `zod-validation-expert`, `api-endpoint-builder`
- **Done khi** test tích hợp (Strava mock) xanh: luồng thành công tạo user + token **đã mã hoá** (đọc D1 thấy không phải chuỗi gốc) + session + redirect; `state` sai/thiếu → 400; thiếu scope → báo cấp lại, **không** tạo session; user cũ đăng nhập lại → cập nhật (không tạo trùng); `ADMIN_ATHLETE_IDS` đặt đúng role; logout huỷ phiên. Thử tay trên máy: đăng nhập bằng tài khoản Strava thật của dev qua tunnel hoặc localhost. **Đã thử tay 2026-12-01** (localhost, tài khoản Strava thật): token trong D1 là ciphertext, giải mã gọi `GET /athlete` → 200.

### T1.9 — `/api/me` và consent (0,5 ngày)

- [x] `GET /api/me` (`requireAuth`): `{ id, display_name, avatar_url, sex, role, scope_ok, consent_at }` ([07 §1](07-api-spec.md)); khách → 401 `UNAUTHENTICATED`.
- [x] `POST /api/me/consent`: ghi `users.consent_at = now` (idempotent). Nội dung consent nêu rõ dữ liệu nào thành viên khác xem được ([07 rule](../.agents/rules/07-security-privacy.md)).
- [x] `PATCH /api/me`: đổi `display_name` (validate zod: 2–40 ký tự, loại ký tự điều khiển) và `sex` **chỉ khi đang trống** (theo [07 §1](07-api-spec.md); xem mục 8, ý 14).
- [x] Schema zod chung trong `shared/` (`meResponseSchema`) dùng cho cả server và web.
- [x] Xoá & ẩn danh tài khoản: không mở `DELETE /api/me` tự phục vụ cho user (tránh bấm nhầm mất km giữa giải); chuyển về `DELETE /api/admin/users/:id` cho Admin kèm webhook `authorized=false` từ Strava.
- **Rules:** 06, 07 · **Skills:** `api-design-principles`, `api-endpoint-builder`, `zod-validation-expert`, `api-contract-testing`
- **Done khi** test xanh: `/api/me` đúng cấu trúc cho member/admin; khách 401; consent ghi `consent_at` và gọi lại không đổi lỗi; `PATCH` từ chối tên rỗng/quá dài; response **không** chứa token hay trường nội bộ (kiểm bằng schema).

### T1.10 — Trang đăng nhập tối thiểu (1 ngày)

- [x] Scaffold `web/`: Vite + React + TS strict + Tailwind v4 + shadcn/ui + react-router + TanStack Query ([11 rule](../.agents/rules/11-frontend-rules.md)); build ra `public/` (đã có trong `.gitignore`).
- [x] Trang `/` (khách): giới thiệu ngắn + nút **Connect with Strava** (tài nguyên brand chính thức, không tự vẽ), liên kết điều khoản/Privacy.
- [x] Hộp thoại consent sau lần đăng nhập đầu (nêu dữ liệu hiển thị cho người khác); chỉ khi đồng ý mới gọi `POST /api/me/consent`.
- [x] Trang `/me` tối thiểu: avatar, tên, vai trò, trạng thái scope; nút Đăng xuất.
- [x] Gom chuỗi vào `copy.ts` (tiếng Việt); dùng `prefers-color-scheme`, focus rõ, thao tác bằng bàn phím; "Powered by Strava" ở chân trang.
- [x] Dùng lại giao diện mockup làm tham chiếu thị giác (xem mục 8 về font).
- **Rules:** 11, 07 · **Skills:** `react-patterns`, `tailwind-design-system`, `web-design-guidelines`, `wcag-audit-patterns`
- **Done khi:** build `web/` ra `public/` không lỗi; khách thấy nút Connect; sau đăng nhập thấy hộp consent rồi `/me` đúng dữ liệu; đăng xuất về trang khách; kiểm tay bằng bàn phím; JS ban đầu trong ngân sách (~150 KB gzip, [11 rule](../.agents/rules/11-frontend-rules.md)); Lighthouse a11y ≥ 90 trên trang `/`. *(2026-12-01: build ra `public/` OK; JS ban đầu **148 KB gzip** — `/me`, `/privacy` tách chunk; 26 test giao diện (jsdom + msw) gồm bàn phím/Escape/consent/logout. **Chưa đo Lighthouse** — làm ở T1.12 trên domain thật.)*

### T1.11 — CI/CD (0,5 ngày)

- [x] `.github/workflows/ci.yml`: trên PR → `pnpm i --frozen-lockfile` → lint → typecheck → test (pool-workers) → build `web/`.
- [x] `.github/workflows/deploy.yml`: trên `main` sau CI xanh → `cloudflare/wrangler-action` (`wrangler deploy`); áp migration remote là **bước riêng cần duyệt tay** (environment protection) để không chạy migration ngoài ý muốn.
- [x] Cache pnpm, khoá phiên bản action theo SHA/tag cố định; `dependency-scanning` (Dependabot hoặc `pnpm audit` chạy hằng tuần).
- [x] Biến/secrets trên GitHub: `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`; secrets của Worker đặt bằng `wrangler secret put`, **không** qua log CI.
- **Rules:** 13, 02, 07 · **Skills:** `github-actions-templates`, `git-workflow-and-versioning`, `dependency-scanning`, `cloudflare-security-audit`
- **Trạng thái (2026-12-01):** workflow `ci.yml`, `deploy.yml`, `security.yml`, `dependabot.yml` đã viết, action khoá SHA; mô phỏng checkout sạch chạy xanh cục bộ. **Còn chờ:** (1) push để CI chạy lần đầu trên GitHub, (2) bật branch protection `main` + environment `production-migrations` có reviewer, (3) deploy thật sau khi điền `database_id` (T1.12).
- **Done khi:** PR có lint lỗi → CI đỏ và chặn merge; PR sạch → CI xanh; merge vào `main` → tự deploy lên Worker; log CI không lộ secret; token Cloudflare dùng quyền tối thiểu.

### T1.12 — Deploy thật lần đầu (0,5 ngày)

- [x] `wrangler d1 create` (prod) và `wrangler d1 migrations apply clb-race --remote` *(2026-12-01: D1 `clb-race` APAC, id `37548d52-…`; lần đầu áp tay từ máy dev, từ nay qua bước duyệt ở T1.11; 17 bảng + 2 trigger `audit_logs`)*.
- [x] `wrangler secret put` đủ 5 secrets; đặt `ADMIN_ATHLETE_IDS` *(qua `wrangler secret bulk` từ file tạm đã xoá; khoá prod khác khoá dev)*.
- [x] Cập nhật Authorization Callback Domain của app Strava **prod**; `APP_URL` đúng domain. *(Worker `ltr`, `APP_URL` = `https://ltr.uprace.workers.dev`; app 302438 callback domain = `ltr.uprace.workers.dev`.)*
- [x] Smoke test production bằng tài khoản thật (≤ 10 VĐV khi chưa được Strava duyệt). *(2026-12-01: đăng nhập → consent → `/me` admin; D1 prod: user `role=admin`, `consent_at` có, `strava_tokens` chỉ ciphertext, session 30 ngày.)*
- [x] Rà `cloudflare-security-audit`: không lộ secrets trong `vars`, cookie `Secure` bật, header bảo mật hiện diện. *(`vars` chỉ `APP_URL`, `DEFAULT_TZ`; 6 secret qua `wrangler secret`; cookie `HttpOnly; Secure; SameSite=Lax`; CSP/X-Frame-Options/nosniff/Referrer-Policy trên cả trang tĩnh và API; state giả → 400, logout chéo site → 403. **Còn:** Lighthouse a11y chuyển sang T1.13.)*
- **Rules:** 02, 07 · **Skills:** `cloudflare-workers-expert`, `cloudflare-security-audit`
- **Done khi:** `https://<domain>/api/health` trả `ok`; đăng nhập Strava thật thành công trên domain thật; `GET /api/me` đúng; bảng `strava_tokens` trên D1 prod chỉ chứa ciphertext; cookie phiên có `HttpOnly; Secure; SameSite=Lax`.

### T1.13 — Nghiệm thu sprint (0,5 ngày)

- [x] Chạy checklist nghiệm thu (mục 6) và ghi kết quả vào PR/ghi chú sprint. *(kết quả trong mục 6 + §10.)*
- [x] Demo: đăng nhập → consent → `/me` → logout → đăng nhập lại; ép hết hạn access token và chứng minh refresh tự động. *(đăng nhập → consent → `/me` trên prod; refresh tự động: `StravaClient` thật + Strava thật; logout → đăng nhập lại trên prod: §10.)*
- [x] Review tổng bằng `code-review-excellence`; xoá TODO treo; cập nhật `docs/` theo mục 8 và checklist go-live. *(0 TODO; 3 lỗi đã sửa — §10.)*
- [x] Retro ngắn: ước lượng sai bao nhiêu, rủi ro Sprint 2 (webhook, Rule Engine). *(§10.)*
- **Skills:** `code-review-excellence`, `code-review-checklist` (kiểm tra bằng chứng thật, chạy lại lệnh, trước khi tuyên bố xong)
- **Done khi:** toàn bộ mục 6 đạt; không còn task mở trừ danh sách chuyển sang Sprint 2.

## 6. Nghiệm thu Sprint 1 (tổng)

**Chức năng**
- [x] Đăng nhập bằng Strava thành công trên production, lần đầu tạo user, lần sau cập nhật không trùng. *(prod 2026-12-01: user 1 tạo đúng, `role=admin`; "không trùng": test `oauth.test.ts` + đăng nhập lại ở dev. Đăng nhập lại trên prod: xem §10.)*
- [x] Từ chối quyền / thiếu scope / `state` sai được xử lý rõ ràng, không tạo session. *(test OAuth; prod: `state` giả → 400 `OAUTH_STATE_INVALID`.)*
- [x] Token lưu **mã hoá** trong D1; refresh tự động khi gần hết hạn và lưu refresh_token mới. *(D1 prod chỉ ciphertext 92 ký tự; demo thật: ép `expires_at = now+60` → `POST /oauth/token` 200 → ghi token mới (ciphertext đổi, `updated_at` tăng) → `GET /athlete` 200.)*
- [x] `GET /api/me`, `POST /api/me/consent`, `PATCH /api/me` đúng hợp đồng; khách bị 401. *(31 test `me.test.ts`; prod: khách 401, consent ghi `consent_at`.)*
- [x] Đăng xuất huỷ session phía server. *(test oauth/session/web; prod: logout chéo site → 403 CSRF.)*

**Chất lượng**
- [x] `pnpm lint`, `pnpm typecheck`, `pnpm test` xanh cục bộ **và** trong CI. *(Cục bộ: `pnpm check` xanh — 254 test Worker + 26 test web. CI GitHub xanh trên PR #2 (run 46595340526) sau khi sửa `ERR_PNPM_IGNORED_BUILDS` của msw.)*
- [x] Test bắt buộc có: crypto (≥ 6 ca), session (≥ 5 ca), Strava client (≥ 8 ca), OAuth callback (≥ 6 ca), `/api/me` (≥ 5 ca). *(27 · 9 · 22 · 20 · 31.)*
- [x] Không có secret nào trong git (`git log -p` / quét bằng công cụ như gitleaks), `.dev.vars` bị bỏ qua. *(`pnpm check:secrets` trên mọi file sẽ commit; quét `git log -p` các commit đã push bằng giá trị secret thật: 0.)*

**Bảo mật & riêng tư**
- [x] Cookie `HttpOnly; Secure; SameSite=Lax`; OAuth `state` kiểm tra; header bảo mật bật. *(prod; header có cả trên trang tĩnh nhờ `_headers`.)*
- [x] Log không chứa token/cookie; lỗi 500 không lộ chi tiết. *(logger che `code`/`state`; test "token secrecy"; review T1.13: lệch schema `/api/me` → 500 `INTERNAL`.)*
- [x] Danh sách "KHÔNG dùng" được tôn trọng. *(không Express/JWT/axios/ORM/Redux/Zustand.)*

**Vận hành**
- [ ] PR đỏ chặn merge; merge `main` tự deploy; migration remote có bước duyệt. *(Workflow đã có; **chờ** push + bật branch protection + environment `production-migrations` có reviewer.)*
- [x] README ghi cách chạy cục bộ, cách đặt secrets, cách chạy test, cách deploy.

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
2. **Font:** **đã chốt Inter** (`@fontsource-variable/inter`, self-host, có subset tiếng Việt) — cập nhật rule 01/11 và [11](11-thu-vien-cong-nghe.md).
3. **Admin đầu tiên:** dùng biến `ADMIN_ATHLETE_IDS` — **đã làm ở T1.8** và ghi vào [03 §1](03-kien-truc-ky-thuat.md). Có trong danh sách → `admin` mỗi lần đăng nhập; không có thì không hạ quyền.
4. **Cờ "cần kết nối lại":** **đã chốt ở T1.7** — không thêm cột `reauth_required`; xoá dòng `strava_tokens` (xem ý 9). `schema.sql` không đổi.
5. **CAS hay DO `StravaGate`:** **đã chốt ở T1.7** — CAS trên `updated_at` + single-flight trong isolate (xem ý 11); xét chuyển DO khi bắt đầu đồng bộ hàng loạt (Sprint 2–3) nếu thấy tranh chấp.
6. **Domain:** **đã chốt 2026-12-01** — pilot dùng `https://ltr.uprace.workers.dev` (Worker `ltr`, subdomain tài khoản `uprace`); dùng chung app Strava 302438 cho dev + prod (Strava luôn cho phép `localhost`). Chuyển domain thật sau thì đổi `APP_URL` + callback domain. Test cố định origin riêng trong `vitest.config.ts`.
7. **Phạm vi UI sprint 1:** **đã làm mức tối thiểu ở T1.10** (trang khách + nút Connect, hộp consent, `/me`, `/privacy`); token màu/bo góc lấy từ mockup; UI đầy đủ từ Sprint 3.
8. **Vitest pool-workers:** `@cloudflare/vitest-pool-workers@0.23.0` yêu cầu `vitest@^4.1.0` và đóng gói `workerd` tối đa `2026-08-22` (gói đã được Cloudflare đổi tên sang `@cloudflare/vitest-plugin`). T1.1 giữ `@cloudflare/vitest-pool-workers` theo rule 01/13 và đặt `miniflare.compatibilityDate = "2026-08-22"` trong `vitest.config.ts` (giữ `wrangler.jsonc` ở `2026-11-01`).
9. **T1.7 — đánh dấu "cần kết nối lại":** chọn **xoá dòng `strava_tokens`** (không thêm cột `reauth_required`). Không có token = phải đăng nhập Strava lại; `/api/me` (T1.9) suy ra `scope_ok=false`. Xoá có CAS theo `updated_at` khi refresh bị từ chối, để không xoá token vừa được tiến trình khác làm mới.
10. **T1.7 — mock Strava trong test:** `fetchMock` đã bị bỏ khỏi `@cloudflare/vitest-pool-workers@0.23`; `StravaClient` nhận `fetch`, `now`, `sleep`, `random` qua tham số (dependency injection) và test truyền bản giả. Không gọi Strava thật.
11. **T1.7 — mã lỗi mới:** thêm `STRAVA_REAUTH_REQUIRED` (401) và `UPSTREAM_ERROR` (502, kèm `upstreamStatus`) vào `shared/errors.ts`. Chống refresh song song = single-flight trong isolate + CAS `updated_at` (giá trị mới `max(now, cũ+1)`) giữa các isolate.
12. **T1.8 — lỗi OAuth trả về giao diện:** từ chối quyền / thiếu scope `activity:read*` → redirect `/?auth_error=access_denied|scope_missing` (T1.10 hiển thị thông báo), **không** đổi code, không tạo user/session. `state` sai/thiếu → 400 `OAUTH_STATE_INVALID` (mã lỗi mới). Cookie `oauth_state` dùng một lần, `Path=/auth`, 10 phút.
13. **T1.8 — đăng nhập lại:** giữ `display_name` người dùng tự đặt (T1.9), cập nhật tên/ảnh/giới tính từ Strava (giữ `sex` cũ nếu Strava trả rỗng); `revoked` → `active`, `banned` giữ nguyên. Huỷ phiên cũ trước khi cấp `sid` mới (chống session fixation). `POST /auth/logout` trả `204`.
14. **T1.9 — `PATCH /api/me` cho đổi `sex` — đã chốt 2026-12-01:** làm theo [07 §1](07-api-spec.md) (roadmap ban đầu ghi "chỉ `display_name`") vì `sex` quyết định `min_km[sex]` (BR-11): chỉ đặt được khi đang `NULL`, không ghi đè giá trị Strava. Thêm mã lỗi `NOT_IMPLEMENTED` (501) cho `DELETE /api/me`.
15. **T1.9 — consent:** nội dung hộp thoại đặt ở `shared/me.ts` (`CONSENT_COPY_VI`) để server/web dùng chung; theo rule 07 và [13 §Đồng ý rõ ràng](13-chi-tiet-hoat-dong-va-nhat-ky.md).
16. **Lỗi thiếu lý do phê duyệt — đã chốt 2026-12-01:** dùng định dạng lỗi chung `400 { "error": { "code": "REASON_REQUIRED", "message": "..." } }`, bỏ trường `min_length` ngoài envelope; tối thiểu là hằng `REASON_MIN_LENGTH = 10` trong `shared/`. Cập nhật [07](07-api-spec.md), [15](15-phe-duyet-ly-do-va-nhat-ky-quyet-dinh.md), rule 06/10. Thêm `REASON_REQUIRED` vào `ERROR_CODES` khi làm endpoint admin đầu tiên.
16. **T1.10 — cấu trúc `web/`:** cùng `package.json` gốc (không tách workspace); `web/vite.config.ts` build ra `public/`, `web/vitest.config.ts` chạy test giao diện trên jsdom + msw, tách khỏi pool-workers. `pnpm test` = test Worker + test web. Phiên bản: `react-router@7`, `jsdom@26`, `msw@2` (bản mới hơn đòi Node ≥ 22.22 / vitest 5). Logo/nút Strava là SVG chính thức (Brand Guidelines), không nhúng data URI, loại khỏi Biome.
17. **Ngân sách JS:** zod (schema dùng chung) chiếm phần lớn bundle đầu; hiện 148/150 KB gzip. Khi thêm trang khách mới, cân nhắc `zod/mini` cho schema phía web hoặc tách thêm chunk.
18. **Đuôi dòng:** thêm `.gitattributes` (`* text=auto eol=lf`) — `core.autocrlf=true` trên Windows làm Biome báo lỗi format sau mỗi lần checkout.
19. **T1.11 — thứ tự deploy:** CI → migration remote (chỉ khi `migrations/` đổi, environment `production-migrations` cần duyệt) → `wrangler deploy`. Deploy tự bỏ qua khi `database_id` còn giả (trước T1.12) để `main` không đỏ. `ci.yml` không chạy trên push `main` (deploy.yml đã gọi lại CI) để tránh chạy trùng. pnpm khoá bằng `packageManager`, Node bằng `.nvmrc` (22).

## 9. Bàn giao sang Sprint 2

Khi Bước 1 xong, Sprint 2 (dữ liệu & luật) có sẵn: khung Worker + D1 + CI/CD, `Env` typed, lỗi chuẩn, session/role, token mã hoá, Strava client với refresh + rate limit + retry, `ActivitySource`, và môi trường test đã chạy được pool-workers. Việc đầu tiên của Sprint 2: viết 15 ca test Rule Engine **trước** khi code `rules/evaluate.ts` ([06 §6](06-rule-engine.md), rule 13).

## 10. Kết quả nghiệm thu & retro Sprint 1 (2026-12-01)

**Trạng thái:** Đạt về chức năng, chất lượng (CI xanh trên PR #2), bảo mật. **Chưa đạt một phần vận hành:** branch protection `main` và environment `production-migrations` có reviewer chưa bật; deploy qua CI chưa chạy vì chưa merge vào `main` → việc mở đầu Sprint 2.

**Production:** `https://ltr.uprace.workers.dev` (Worker `ltr`, D1 `clb-race` APAC). Lighthouse (mobile, trang `/`): **Accessibility 100**, Best practices 93 (401 `/api/me` của khách ghi vào console — đúng spec; cảnh báo CSP không tái hiện trên trình duyệt thật), Performance 70 (TBT ~1,06 s — bundle 476 KB chưa nén, zod chiếm phần lớn).

**Review T1.13 — lỗi đã sửa:**
1. `/api/me`: lệch schema response là lỗi server nhưng handler chung biến `ZodError` thành 400 kèm tên trường → giờ 500 `INTERNAL`.
2. `PATCH /api/me`: 2 câu UPDATE rời (vi phạm rule 03) → 1 câu UPDATE nguyên tử; `sex` bị từ chối thì `display_name` gửi kèm cũng không đổi (có test).
3. Callback OAuth: 4 lần ghi rời (user, token, xoá phiên cũ, tạo phiên) → một `db.batch` (`user_id` lấy bằng subquery theo `strava_athlete_id`); lỗi giữa chừng không còn để lại user thiếu token.

**Đăng xuất → đăng nhập lại trên prod (bản sửa, version `9af14cda`):** **Đạt.** Trước: 1 user, 1 session `hWTiBH…`. Sau: vẫn **1 user** (cùng athlete 100341838, giữ `role=admin`, giữ `consent_at` cũ), session cũ đã bị huỷ, **1 session mới** `6TdCNe…` hạn 30 ngày, `strava_tokens.updated_at` tăng (token ghi lại qua `db.batch`), vẫn chỉ ciphertext.

**Retro**
- **Ước lượng:** kế hoạch 5 ngày; T1.0–T1.13 làm xong trong 1 ngày, nhưng thời gian chờ thao tác tay (Strava, Cloudflare, GitHub) chiếm phần lớn.
- **Vướng ngoài dự kiến:** `fetchMock` bị bỏ khỏi pool-workers 0.23 (→ inject `fetch`); `core.autocrlf` làm Biome đỏ (→ `.gitattributes`); `APP_URL` trong `.dev.vars` làm hỏng test (→ `--var` + origin test cố định); Node 22.16 không chạy `react-router@8`/`jsdom@31`; trang tĩnh thiếu header bảo mật (→ `_headers`); secret lộ qua ảnh chụp màn hình (cần roll).
- **Rủi ro Sprint 2:**
  - **Strava athlete capacity:** app mới ở Single Player Mode (chỉ chủ app kết nối được) → nâng lên 10 trong dashboard Strava **trước** khi mời người thứ 2; gửi app review sớm cho 100 người.
  - **Dùng chung app 302438 cho dev + prod:** chung quota 200/15 phút, 2.000/ngày và chung **một** webhook subscription → khi làm webhook cân nhắc app dev riêng.
  - **Rule Engine:** viết 15 ca test trước (TDD, rule 05). Webhook phải trả 200 < 2 s.
  - **Bundle JS:** 148/150 KB — trang BXH/admin phải lazy; cân nhắc `zod/mini` phía web.
- **Việc mở đầu Sprint 2:** commit + push + CI chạy lần đầu; bật branch protection `main` (check "Lint · Typecheck · Test · Build") + environment `production-migrations` có reviewer; roll token Cloudflare `uprace-ci` + Client Secret Strava (đã lộ qua ảnh chụp); chuyển `~/clb-race-PROD-secrets.txt` vào trình quản lý mật khẩu rồi xoá.
