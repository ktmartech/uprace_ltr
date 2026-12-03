# CLB Race

Ứng dụng bảng xếp hạng chạy bộ kiểu UpRace cho CLB (~100 VĐV) trên Cloudflare Workers + Hono + D1 + Durable Objects.

- **Tài liệu thiết kế & đặc tả API:** [`docs/README.md`](docs/README.md) · [`docs/03-kien-truc-ky-thuat.md`](docs/03-kien-truc-ky-thuat.md) · [`docs/07-api-spec.md`](docs/07-api-spec.md)
- **Kế hoạch Pilot, Go-Live & Báo cáo nghiệm thu Sprint 5:** [`docs/21-roadmap-buoc-5-pilot-va-go-live.md`](docs/21-roadmap-buoc-5-pilot-va-go-live.md) · [`docs/pilot/2026-12-pilot-log.md`](docs/pilot/2026-12-pilot-log.md)
- **Runbook vận hành & xử lý sự cố cho Admin BTC:** [`docs/22-runbook-van-hanh.md`](docs/22-runbook-van-hanh.md)

## Chạy cục bộ

### 1. Yêu cầu

- **Node.js** `>= 20`
- **pnpm** (`npm i -g pnpm`)
- App Strava **dev** (Authorization Callback Domain: `localhost`)

### 2. Cài đặt phụ thuộc

```bash
pnpm install
```

### 3. Cấu hình biến môi trường (`.dev.vars`)

Sao chép file mẫu và điền đủ 6 secrets bắt buộc:

```bash
cp .dev.vars.example .dev.vars
```

Sinh khoá ngẫu nhiên 32 byte (base64) cho `SESSION_SECRET`, `TOKEN_ENC_KEY` và `ATHLETE_HASH_KEY` (hai khoá sau phải khác giá trị nhau):

```bash
node -e "console.log(require('node:crypto').randomBytes(32).toString('base64'))"
```

Các khoá trong `.dev.vars`:

| Biến                         | Bắt buộc | Mô tả                                                                                      |
| ---------------------------- | :------: | ------------------------------------------------------------------------------------------ |
| `STRAVA_CLIENT_ID`           |    Có    | Client ID của app Strava dev                                                               |
| `STRAVA_CLIENT_SECRET`       |    Có    | Client Secret của app Strava dev                                                           |
| `STRAVA_VERIFY_TOKEN`        |    Có    | Chuỗi ngẫu nhiên xác thực webhook Strava                                                   |
| `SESSION_SECRET`             |    Có    | Khoá bí mật cho phiên đăng nhập                                                            |
| `TOKEN_ENC_KEY`              |    Có    | Khoá AES-GCM **base64 đúng 32 byte** mã hoá token Strava                                   |
| `ATHLETE_HASH_KEY`           |    Có    | Khoá HMAC **base64 đúng 32 byte** (khác `TOKEN_ENC_KEY`) để nối lại tài khoản sau thu hồi  |
| `STRAVA_WEBHOOK_PATH_SECRET` | Tuỳ chọn | Đoạn bí mật `24–128` ký tự `[A-Za-z0-9_-]` ở `/webhooks/strava/<secret>` (bắt buộc ở prod) |
| `OPS_TOKEN`                  | Tuỳ chọn | Khoá Bearer `16–256` ký tự bảo vệ `GET /api/ops/health` (trùng GitHub secret `OPS_TOKEN`)  |

> Nếu thiếu secret bắt buộc hoặc `TOKEN_ENC_KEY` / `ATHLETE_HASH_KEY` sai độ dài, Worker trả HTTP `500` với mã `CONFIG_ERROR` ngay ở middleware đầu tiên (không lộ giá trị secret). `BACKUP_PASSPHRASE` chỉ đặt trong GitHub Actions Secrets cho workflow `d1-backup.yml`, không phải Worker secret.

### 4. Khởi tạo D1 local & dữ liệu mẫu

```bash
pnpm db:migrate:local   # áp dụng toàn bộ migrations/*.sql vào D1 local
pnpm db:seed:local      # nạp 1 admin giả + 1 sự kiện mẫu từ seed/dev.sql (idempotent)
pnpm user:role -- --athlete 900001 --role admin                        # cấp/thu hồi quyền admin + ghi audit_logs (thêm --remote cho prod)
pnpm event:create -- --file events/pilot.json                          # tạo/cập nhật sự kiện pilot (thêm --remote cho D1 prod)
pnpm event:join -- --event pilot-dec-2026 --athlete 900001 --team "Đội Tia Chớp" # tham gia sự kiện theo Strava athlete id (thêm --remote cho prod)
```

> Lưu ý: `pnpm event:join` được giữ lại cho vận hành/seed dữ liệu; ưu tiên dùng API `POST /api/events/:slug/join` khi có thể (tự kiểm tra consent/chặn/khoá đội, kích hoạt backfill + chấm điểm ngay).

### 5. Khởi chạy server phát triển

```bash
pnpm dev
```

Kiểm tra nhanh:

```bash
curl http://localhost:8787/api/health
# -> {"ok":true}

# Kiểm tra cổng giám sát vận hành tự động (khi đã đặt OPS_TOKEN trong .dev.vars):
curl -H "Authorization: Bearer <OPS_TOKEN>" http://localhost:8787/api/ops/health
# -> {"ok":true} hoặc 503 {"ok":false,"checks":["webhook_backlog",...]}
```

`pnpm dev` tự đặt `APP_URL=http://localhost:8787` (qua `--var`) để `redirect_uri` của Strava trỏ về máy local. **Không** ghi `APP_URL` vào `.dev.vars`: vitest cũng đọc file này và các test giả định `APP_URL` prod.

### 6. Đăng nhập Strava cục bộ

1. App Strava dev có Authorization Callback Domain = `localhost` (mọi cổng đều hợp lệ).
2. Muốn là admin: thêm `ADMIN_ATHLETE_IDS="<athlete id của bạn>"` vào `.dev.vars` rồi chạy lại `pnpm dev`.
3. Mở http://localhost:8787/auth/strava → Authorize → được đưa về `/` với cookie `sid`.
4. Kiểm tra D1 local:

```bash
pnpm exec wrangler d1 execute clb-race --local --command "select id, display_name, role from users"
```

Lỗi OAuth trả về trang chủ qua `?auth_error=access_denied` (từ chối quyền) hoặc `?auth_error=scope_missing` (bỏ tick quyền xem hoạt động).

### 7. Giao diện web (`web/`) & Các cổng vận hành Sprint 5

```bash
pnpm build:web   # build React/Vite ra public/ (Worker serve tĩnh) — chạy trước `pnpm dev` để xem UI ở :8787
pnpm dev:web     # Vite dev server :5173, proxy /api và /auth sang `pnpm dev` (:8787)
```

Các đường dẫn & API vận hành trọng tâm (chi tiết xem [`docs/07-api-spec.md`](docs/07-api-spec.md)):

- **Cho VĐV & khách:** `/privacy` (Chính sách quyền riêng tư & dữ liệu Strava, `CONSENT_VERSION = 3`), `/help` (Hướng dẫn VĐV & tra cứu bảng mã lý do tiếng Việt), `GET /api/events/:slug/me` (trả thêm `strava_km` để chủ tài khoản tự đối chiếu với km được tính).
- **Cho Admin BTC (`/admin/events/:id?tab=reconciliation`):** `GET /api/admin/events/:id/reconciliation` (đối soát km phân rã theo mã lý do, `0` call Strava), `GET /api/admin/events/:id/reconciliation.csv` (xuất CSV có BOM UTF-8 + chống CSV injection), `POST /api/admin/events/:id/reconciliation/:userId/strava-check` (đối chiếu trực tiếp Strava cho 1 VĐV, dừng ở `80%` quota).
- **Cho giám sát tự động:** `GET /api/ops/health` (`Authorization: Bearer <OPS_TOKEN>`, trả `200 {"ok":true}` hoặc `503` chỉ chứa mã kiểm tra).

## Kiểm tra chất lượng & Test

Trạng thái kiểm thử hiện hành (xem báo cáo nghiệm thu tại [`docs/21-roadmap-buoc-5-pilot-va-go-live.md §10`](docs/21-roadmap-buoc-5-pilot-va-go-live.md)):

- **Worker + Unit tests:** **57 file / 684 ca kiểm thử xanh** (`@cloudflare/vitest-pool-workers` & Node)
- **Web component tests:** **9 file / 97 ca kiểm thử xanh** (`jsdom + MSW`) — tổng cộng **66 file / 781 ca Vitest xanh**
- **Playwright E2E (`wrangler dev` + D1 + Durable Objects thật):** **4/4 kịch bản xanh** (`leaderboard-live.spec.ts`, `admin-block.spec.ts`, `admin-event-lifecycle.spec.ts`, `sprint5-pilot-ops.spec.ts`)
- **Ảnh chụp đối chiếu giao diện (`pnpm screenshots`):** **138 ảnh PNG** (`1280×800` & `390×844`, `light`/`dark`)
- **Bundle JS khởi tạo:** **`127,88 KB gzip ≤ 140,00 KB gzip`** (toàn bộ quản trị, `/help`, `/privacy` tách chunk tải lười)

```bash
pnpm lint                # Biome lint + format check
pnpm check:schema        # Đối chiếu docs/schema.sql với cấu trúc SQLite sau khi áp toàn bộ migrations/*.sql
pnpm typecheck           # TypeScript strict (Worker + test + web + e2e)
pnpm test:unit           # Unit tests
pnpm test                # Test Worker (vitest-pool-workers, 684 ca) + test giao diện (jsdom + msw, 97 ca)
pnpm test:web            # Chỉ test giao diện (97 ca)
pnpm test:e2e            # Playwright E2E (4 kịch bản: live WS, block/appeal 2-admin, vòng đời sự kiện, đối soát & ops health)
pnpm screenshots         # Xuất 138 ảnh chụp màn hình light/dark 1280 & 390 đối chiếu giao diện
pnpm run backup:rehearsal # Diễn tập xuất D1 → mã hoá OpenSSL → kiểm SHA-256 → giải mã → nạp lại cô lập 19 bảng (~3,80s)
pnpm check:secrets       # Quét secret trong các file sẽ commit
pnpm check               # Chạy tất cả: schema, secrets, lint, typecheck, test, build (kèm check-bundle ≤ 140 KB gzip)
pnpm build               # Build giao diện + kiểm tra bundle + dry-run bundle Worker & Static Assets
```

## Đặt Secrets & Deploy Production

Đặt đủ các secrets lên Cloudflare Worker (không đặt trong `wrangler.jsonc`):

```bash
pnpm exec wrangler secret put STRAVA_CLIENT_ID
pnpm exec wrangler secret put STRAVA_CLIENT_SECRET
pnpm exec wrangler secret put STRAVA_VERIFY_TOKEN
pnpm exec wrangler secret put SESSION_SECRET
pnpm exec wrangler secret put TOKEN_ENC_KEY
# Khoá HMAC athlete id (32 byte base64, sinh như TOKEN_ENC_KEY, KHÁC giá trị TOKEN_ENC_KEY, không đổi về sau):
pnpm exec wrangler secret put ATHLETE_HASH_KEY
# Đoạn bí mật trong path callback webhook (24–128 ký tự [A-Za-z0-9_-]), bắt buộc trên prod:
pnpm exec wrangler secret put STRAVA_WEBHOOK_PATH_SECRET
# Khoá Bearer (16–256 ký tự) cho cổng giám sát tự động GET /api/ops/health (trùng GitHub secret OPS_TOKEN):
pnpm exec wrangler secret put OPS_TOKEN
```

Triển khai Worker thủ công (thường không cần — CI/CD tự deploy khi merge vào `main`):

```bash
pnpm deploy
```

Đăng ký Strava Webhook cho app production (`302438`, nạp biến môi trường ẩn qua `read -rs` — không gõ trực tiếp giá trị secret lên dòng lệnh lưu lịch sử):

```bash
# Deploy Worker có STRAVA_WEBHOOK_PATH_SECRET TRƯỚC, rồi đăng ký với cùng giá trị (callback = /webhooks/strava/<secret>):
read -rs STRAVA_CLIENT_SECRET && export STRAVA_CLIENT_SECRET
read -rs STRAVA_VERIFY_TOKEN && export STRAVA_VERIFY_TOKEN
read -rs STRAVA_WEBHOOK_PATH_SECRET && export STRAVA_WEBHOOK_PATH_SECRET
STRAVA_CLIENT_ID=302438 pnpm strava:webhook -- create
# (Khi chuyển sang tên miền riêng của CLB trước go-live, cập nhật vars.APP_URL trong wrangler.jsonc trước hoặc truyền --allow-custom-target --callback-url https://race.<ten-clb>.vn/webhooks/strava — xem docs/22 §6.1)
# Tự động điền STRAVA_SUBSCRIPTION_ID vào khối vars của wrangler.jsonc, sau đó commit & deploy lại.
```

## CI/CD & Vận hành tự động (GitHub Actions)

| Workflow         | Khi nào            | Làm gì                                                                                                                                                      |
| ---------------- | ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ci.yml`         | Mọi PR             | `check:schema` → `check:secrets` → lint → typecheck → test Worker → test giao diện → build                                                                  |
| `deploy.yml`     | Push lên `main`    | Gọi CI → nếu `migrations/` đổi: **migration D1 remote, chờ duyệt tay** (environment `production-migrations`) → `wrangler deploy` (environment `production`) |
| `ops-ping.yml`   | Mỗi 30 phút        | Gọi `GET /api/ops/health` bằng `OPS_TOKEN`; `503`/lỗi mạng → job đỏ gửi email cảnh báo (xem [`docs/22-runbook-van-hanh.md`](docs/22-runbook-van-hanh.md))   |
| `d1-backup.yml`  | 02:00 VN hằng ngày | `wrangler d1 export --remote` → mã hoá `openssl -aes-256-cbc -pbkdf2 -iter 200000` bằng `BACKUP_PASSPHRASE` → artifact giữ 14 ngày                          |
| `security.yml`   | Thứ Hai hằng tuần  | `pnpm audit` (prod, high+ thì đỏ) + quét secret                                                                                                             |
| `dependabot.yml` | Thứ Hai hằng tuần  | PR cập nhật npm + GitHub Actions (SHA đã khoá)                                                                                                              |

- GitHub secrets: `CLOUDFLARE_API_TOKEN` (quyền Workers Scripts + D1 + Account Settings read), `CLOUDFLARE_ACCOUNT_ID`, `OPS_TOKEN`, `BACKUP_PASSPHRASE`. Secrets uỷ quyền/phiên của Worker **không** đi qua CI.
- Deploy tự bỏ qua (cảnh báo vàng) khi `wrangler.jsonc` còn `database_id` giả — điền ở T1.12.
- Cấu hình một lần trên GitHub: Environment `production-migrations` có **Required reviewers**; branch protection cho `main` yêu cầu check **"Lint · Typecheck · Test · Build"** xanh trước khi merge.
