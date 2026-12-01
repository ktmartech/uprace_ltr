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

Sao chép file mẫu và điền đủ 5 secrets bắt buộc:

```bash
cp .dev.vars.example .dev.vars
```

Sinh khoá ngẫu nhiên 32 byte (base64) cho `SESSION_SECRET` và `TOKEN_ENC_KEY`:

```bash
node -e "console.log(require('node:crypto').randomBytes(32).toString('base64'))"
```

Các khoá bắt buộc trong `.dev.vars`:

| Biến                   | Mô tả                                    |
| ---------------------- | ---------------------------------------- |
| `STRAVA_CLIENT_ID`     | Client ID của app Strava dev             |
| `STRAVA_CLIENT_SECRET` | Client Secret của app Strava dev         |
| `STRAVA_VERIFY_TOKEN`  | Chuỗi ngẫu nhiên xác thực webhook Strava |
| `SESSION_SECRET`       | Khoá bí mật cho phiên đăng nhập          |
| `TOKEN_ENC_KEY`        | Khoá AES-GCM **base64 đúng 32 byte**     |

> Nếu thiếu secret hoặc `TOKEN_ENC_KEY` sai độ dài, Worker trả HTTP `500` với mã `CONFIG_ERROR` ngay ở middleware đầu tiên (không lộ giá trị secret).

### 4. Khởi tạo D1 local & dữ liệu mẫu

```bash
pnpm db:migrate:local   # áp dụng migrations/0001_init.sql vào D1 local
pnpm db:seed:local      # nạp 1 admin giả + 1 sự kiện mẫu từ seed/dev.sql (idempotent)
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

## Kiểm tra chất lượng & Test

```bash
pnpm lint          # Biome lint + format check
pnpm check:schema  # Kiểm tra migrations/0001_init.sql khớp tuyệt đối docs/schema.sql
pnpm typecheck     # TypeScript strict (Worker + test)
pnpm test:unit     # Unit tests
pnpm test          # Toàn bộ unit + integration tests (vitest-pool-workers)
pnpm build         # Dry-run bundle Worker + Static Assets
```

## Đặt Secrets & Deploy Production

Đặt đủ 5 secrets lên Cloudflare Worker (không đặt trong `wrangler.jsonc`):

```bash
pnpm exec wrangler secret put STRAVA_CLIENT_ID
pnpm exec wrangler secret put STRAVA_CLIENT_SECRET
pnpm exec wrangler secret put STRAVA_VERIFY_TOKEN
pnpm exec wrangler secret put SESSION_SECRET
pnpm exec wrangler secret put TOKEN_ENC_KEY
```

Triển khai Worker:

```bash
pnpm deploy
```
