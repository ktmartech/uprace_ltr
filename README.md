# CLB Race

Ứng dụng bảng xếp hạng chạy bộ kiểu UpRace cho CLB (~100 VĐV) trên Cloudflare Workers + Hono + D1 + Durable Objects. Tài liệu thiết kế chi tiết xem tại [`docs/`](docs/README.md).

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

Sinh khoá ngẫu nhiên 32 byte (base64) cho `SESSION_SECRET`, `TOKEN_ENC_KEY` và `ATHLETE_HASH_KEY` (mỗi khoá chạy lệnh một lần, ra giá trị khác nhau):

```bash
node -e "console.log(require('node:crypto').randomBytes(32).toString('base64'))"
```

Các khoá bắt buộc trong `.dev.vars`:

| Biến                   | Mô tả                                                                 |
| ---------------------- | --------------------------------------------------------------------- |
| `STRAVA_CLIENT_ID`     | Client ID của app Strava **dev** (không dùng app prod `302438`)       |
| `STRAVA_CLIENT_SECRET` | Client Secret của app Strava dev                                      |
| `STRAVA_VERIFY_TOKEN`  | Chuỗi ngẫu nhiên xác thực webhook Strava                              |
| `SESSION_SECRET`       | Khoá bí mật cho phiên đăng nhập                                       |
| `TOKEN_ENC_KEY`        | Khoá AES-GCM **base64 đúng 32 byte**                                  |
| `ATHLETE_HASH_KEY`     | Khoá HMAC athlete id, **base64 đúng 32 byte**, khác `TOKEN_ENC_KEY`   |

Tuỳ chọn: `ADMIN_ATHLETE_IDS`, `COOKIE_SECURE`, `STRAVA_SUBSCRIPTION_ID`, `STRAVA_WEBHOOK_PATH_SECRET` (để trống ở local thì webhook nhận ở `/webhooks/strava`).

> Nếu thiếu secret hoặc khoá sai độ dài, Worker trả HTTP `500` với mã `CONFIG_ERROR` ngay ở middleware đầu tiên (không lộ giá trị secret). **Không bao giờ** chép secret prod vào `.dev.vars`.

### 4. Khởi tạo D1 local & dữ liệu mẫu

```bash
pnpm db:migrate:local   # áp dụng toàn bộ migrations/*.sql vào D1 local
pnpm db:seed:local      # nạp 1 admin giả + 1 sự kiện mẫu từ seed/dev.sql (idempotent)
pnpm event:create -- --file events/pilot.json                          # tạo/cập nhật sự kiện pilot (thêm --remote cho D1 prod)
pnpm event:join -- --event pilot-dec-2026 --athlete 900001 --team "Đội Tia Chớp" # tham gia sự kiện theo Strava athlete id (thêm --remote cho prod)
```

### 5. Khởi chạy server phát triển

```bash
pnpm dev
```

Kiểm tra nhanh:

```bash
curl http://localhost:8787/api/health
# -> {"ok":true}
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

### 7. Giao diện web (`web/`)

```bash
pnpm build:web   # build React/Vite ra public/ (Worker serve tĩnh) — chạy trước `pnpm dev` để xem UI ở :8787
pnpm dev:web     # Vite dev server :5173, proxy /api và /auth sang `pnpm dev` (:8787)
```

## Làm việc trên máy khác (sau khi pull `main`)

Code trong git **không** chứa secret, D1 local (`.wrangler/`) hay đăng nhập Cloudflare/GitHub. Mỗi máy mới làm một lần:

```bash
git clone https://github.com/ktmartech/uprace_ltr.git && cd uprace_ltr   # máy đã có repo: git checkout main && git pull
pnpm install
cp .dev.vars.example .dev.vars        # điền theo mục 3 — sinh khoá MỚI cho máy này
pnpm db:migrate:local                 # áp migrations 0001 → 0005 (máy cũ chỉ áp phần còn thiếu)
pnpm db:seed:local
pnpm event:create -- --file events/pilot.json
pnpm check                            # phải xanh trước khi code
pnpm dev
```

Checklist:

- [ ] `node >= 20`, `pnpm` đã cài; chạy `pnpm install` lại mỗi khi `pnpm-lock.yaml` đổi sau khi pull.
- [ ] `.dev.vars` dùng **app Strava dev** và khoá sinh mới — không chép secret prod, không commit `.dev.vars`.
- [ ] Đã có D1 local từ trước → `pnpm db:migrate:local` sau mỗi lần pull có migration mới (`migrations/NNNN_*.sql`).
- [ ] Đăng nhập GitHub CLI (`gh auth login`) nếu cần mở PR từ máy này.
- [ ] Chỉ `pnpm exec wrangler login` (tài khoản Cloudflare của CLB) khi cần thao tác prod: đặt secret, `wrangler tail`, `d1 execute --remote`. Deploy bình thường do CI làm khi merge vào `main`.
- [ ] Quy trình Git: `main` được bảo vệ — luôn tạo nhánh `feat/...`/`docs/...` từ `main`, mở PR, chờ check **"Lint · Typecheck · Test · Build"** xanh rồi mới merge; không push thẳng `main`.
- [ ] PR có file trong `migrations/` → sau khi merge, người duyệt bấm **Approve** job "D1 migrations" trong GitHub Actions.

Việc vận hành còn dở (xem [docs/19 T3.0](docs/19-roadmap-buoc-3-bxh-va-real-time.md)): đăng ký webhook Strava prod + thêm `STRAVA_SUBSCRIPTION_ID` vào `wrangler.jsonc`, E2E hoạt động thật trên prod, nâng capacity app Strava, tạo app Strava dev, gửi email hỏi Strava về BXH.

## Kiểm tra chất lượng & Test

```bash
pnpm lint          # Biome lint + format check
pnpm check:schema  # Đối chiếu docs/schema.sql với cấu trúc SQLite sau khi áp toàn bộ migrations/*.sql
pnpm typecheck     # TypeScript strict (Worker + test)
pnpm test:unit     # Unit tests
pnpm test          # Test Worker (vitest-pool-workers) + test giao diện (jsdom + msw)
pnpm test:web      # Chỉ test giao diện
pnpm check:secrets # Quét secret trong các file sẽ commit
pnpm check         # Chạy tất cả: schema, secrets, lint, typecheck, test, build
pnpm build         # Dry-run bundle Worker + Static Assets
```

## Đặt Secrets & Deploy Production

Đặt đủ 7 secrets lên Cloudflare Worker (không đặt trong `wrangler.jsonc`; **prod đã đặt đủ** — chỉ chạy lại khi cần roll):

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
```

Triển khai Worker thủ công (thường không cần — CI/CD tự deploy khi merge vào `main`):

```bash
pnpm deploy
```

Đăng ký Strava Webhook cho app production (`302438`, đọc credentials từ biến môi trường của phiên chạy — không ghi secret ra file):

```bash
# Deploy Worker có STRAVA_WEBHOOK_PATH_SECRET TRƯỚC, rồi đăng ký với cùng giá trị (callback = /webhooks/strava/<secret>):
STRAVA_CLIENT_ID=302438 STRAVA_CLIENT_SECRET=<secret> STRAVA_VERIFY_TOKEN=<verify_token> STRAVA_WEBHOOK_PATH_SECRET=<path_secret> pnpm strava:webhook -- create
# Tự động điền STRAVA_SUBSCRIPTION_ID vào khối vars của wrangler.jsonc, sau đó commit & deploy lại.
```

## CI/CD (GitHub Actions)

| Workflow         | Khi nào           | Làm gì                                                                                                                                                      |
| ---------------- | ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ci.yml`         | Mọi PR            | `check:schema` → `check:secrets` → lint → typecheck → test Worker → test giao diện → build                                                                  |
| `deploy.yml`     | Push lên `main`   | Gọi CI → nếu `migrations/` đổi: **migration D1 remote, chờ duyệt tay** (environment `production-migrations`) → `wrangler deploy` (environment `production`) |
| `security.yml`   | Thứ Hai hằng tuần | `pnpm audit` (prod, high+ thì đỏ) + quét secret                                                                                                             |
| `dependabot.yml` | Thứ Hai hằng tuần | PR cập nhật npm + GitHub Actions (SHA đã khoá)                                                                                                              |

- GitHub secrets: `CLOUDFLARE_API_TOKEN` (quyền Workers Scripts + D1 + Account Settings read), `CLOUDFLARE_ACCOUNT_ID`. Secrets của Worker **không** đi qua CI.
- Deploy tự bỏ qua (cảnh báo vàng) khi `wrangler.jsonc` còn `database_id` giả — điền ở T1.12.
- Cấu hình một lần trên GitHub: Environment `production-migrations` có **Required reviewers**; branch protection cho `main` yêu cầu check **"Lint · Typecheck · Test · Build"** xanh trước khi merge.
