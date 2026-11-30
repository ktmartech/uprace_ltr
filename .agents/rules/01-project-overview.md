# Tổng quan dự án CLB Race

## Mục đích
Web app BXH kiểu UpRace cho CLB chạy bộ ~100 VĐV. Login bằng Strava, tự kéo hoạt động, chấm hợp lệ theo luật cấu hình, BXH cá nhân/đội gần real-time.

## Stack bắt buộc
- **Runtime:** Cloudflare Workers (TypeScript)
- **Router:** Hono (middleware: cookie, secure-headers, cors, csrf, etag, timing)
- **DB:** D1 (SQLite) — SQL thuần qua `env.DB.prepare().bind().batch()`, KHÔNG dùng ORM (Drizzle chỉ là phương án thay thế)
- **Validate:** zod + `@hono/zod-validator` — schema dùng chung `shared/`
- **Real-time:** Durable Object + WebSocket Hibernation API gốc
- **Mã hoá token:** Web Crypto AES-GCM — KHÔNG dùng thư viện
- **Session:** cookie HttpOnly + bảng `sessions` — KHÔNG dùng JWT
- **Strava client:** tự viết trên `fetch` (~150 dòng)
- **Frontend:** React + Vite + TypeScript strict + TanStack Query + react-router (library mode) + Tailwind v4 + shadcn/ui (Radix primitives)
- **CSS:** class-variance-authority + clsx + tailwind-merge
- **Font:** @fontsource-variable/be-vietnam-pro (self-host, subset tiếng Việt)
- **Icon:** lucide-react (tree-shakable, bộ duy nhất)
- **Test:** Vitest + @cloudflare/vitest-pool-workers
- **Package manager:** pnpm
- **Lint:** Biome
- **E2E:** Playwright
- **CI:** GitHub Actions + cloudflare/wrangler-action

## KHÔNG dùng
Express, Passport, jsonwebtoken, bcrypt, axios, moment, Next.js, Remix, Redux, MobX, Material UI, Ant Design, socket.io, Prisma, Font Awesome, dayjs (backend).

## Cấu trúc repo
```
TOOL_UPRACE/
├─ docs/                      # tài liệu
├─ migrations/0001_init.sql
├─ shared/                    # zod schema, kiểu DTO, hằng số dùng chung
├─ src/
│  ├─ index.ts                # Hono app + export default { fetch, scheduled } + export DO
│  ├─ env.ts                  # kiểu Env
│  ├─ auth/                   # oauth.ts, session.ts, crypto.ts
│  ├─ strava/                 # client.ts, mapper.ts, webhook.ts
│  ├─ rules/                  # schema.ts, evaluate.ts (hàm thuần), reasons.ts
│  ├─ services/               # sync.ts, scoring.ts, leaderboard.ts
│  ├─ do/LeaderboardRoom.ts
│  ├─ routes/                 # me.ts, events.ts, admin.ts, webhooks.ts
│  └─ cron.ts
├─ web/                       # React app (vite build → public/)
├─ test/
├─ wrangler.jsonc
└─ package.json
```

## Tham chiếu docs
- [README](docs/README.md) — mục lục
- [01](docs/01-nghien-cuu-uprace.md) — luật UpRace
- [02](docs/02-phan-tich-nghiep-vu.md) — nghiệp vụ, BR-01..32
- [03](docs/03-kien-truc-ky-thuat.md) — kiến trúc
- [04](docs/04-thiet-ke-du-lieu.md) — schema D1
- [05](docs/05-tich-hop-strava.md) — Strava OAuth/webhook/rate limit
- [06](docs/06-rule-engine.md) — thuật toán chấm
- [07](docs/07-api-spec.md) — API endpoints
- [08](docs/08-ke-hoach-trien-khai.md) — roadmap, cấu trúc repo
- [09](docs/09-chong-gian-lan-va-truong-du-lieu.md) — chống gian lận
- [10](docs/10-giam-sat-va-chan-user.md) — giám sát & chặn user
- [11](docs/11-thu-vien-cong-nghe.md) — thư viện & công nghệ
- [12](docs/12-quan-ly-su-kien.md) — quản lý sự kiện
- [13](docs/13-chi-tiet-hoat-dong-va-nhat-ky.md) — chi tiết hoạt động & nhật ký
- [14](docs/14-dashboard-tong-quan.md) — dashboard tổng quan
- [15](docs/15-phe-duyet-ly-do-va-nhat-ky-quyet-dinh.md) — phê duyệt & nhật ký quyết định
- [schema.sql](docs/schema.sql) — DDL đầy đủ
