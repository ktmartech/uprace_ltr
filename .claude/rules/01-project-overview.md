# Tổng quan dự án CLB Race (luôn áp dụng)

> Nguồn gốc: `.agents/rules/`. Khi sửa rule ở đó, cập nhật file tương ứng ở `.claude/rules/`.

Web app BXH kiểu UpRace cho CLB chạy bộ ~100 VĐV: login Strava → tự kéo hoạt động → chấm hợp lệ theo luật cấu hình từng sự kiện → BXH cá nhân/đội gần real-time.

## Stack bắt buộc — không tự ý đổi
- **Backend:** Cloudflare Workers (TypeScript) + Hono (middleware cookie, secure-headers, cors, csrf, etag, timing).
- **DB:** D1, SQL thuần `env.DB.prepare().bind()` / `env.DB.batch()`. KHÔNG ORM.
- **Validate:** zod + `@hono/zod-validator`; schema/DTO/hằng số dùng chung đặt trong `shared/`.
- **Real-time:** Durable Object + WebSocket Hibernation API gốc.
- **Crypto:** Web Crypto AES-GCM (không thư viện). **Session:** cookie HttpOnly + bảng `sessions` (KHÔNG JWT).
- **Strava client:** tự viết trên `fetch`.
- **Frontend:** React + Vite + TS strict + TanStack Query + react-router (library mode) + Tailwind v4 + shadcn/ui (Radix) + cva/clsx/tailwind-merge + lucide-react.
- **Tooling:** pnpm, Biome, Vitest + `@cloudflare/vitest-pool-workers`, Playwright, GitHub Actions + wrangler-action.

## CẤM thêm các thư viện
Express, Passport, jsonwebtoken, bcrypt, axios, moment, Next.js, Remix, Redux, MobX, Zustand, Material UI, Ant Design, socket.io, Prisma, Font Awesome, dayjs (backend). Cần thư viện mới ngoài danh sách stack → hỏi user trước.

## Cấu trúc repo
```
docs/            tài liệu (nguồn sự thật nghiệp vụ)
migrations/      SQL migration D1
shared/          zod schema, DTO, hằng số, mã lỗi dùng chung
src/index.ts     Hono app + export default { fetch, scheduled } + export DO
src/auth/        oauth, session, crypto
src/strava/      client, mapper, webhook
src/sources/     interface ActivitySource
src/rules/       schema, evaluate (hàm thuần), reasons
src/services/    sync, scoring, leaderboard
src/do/          LeaderboardRoom (+ StravaGate tuỳ chọn)
src/routes/      me, events, admin, webhooks
src/middleware/  middleware dùng chung
src/cron.ts      scheduled handler
web/             React app (vite build → public/)
test/            test Workers runtime; test/unit cho hàm thuần
```

## Lệnh
- `pnpm test` · `pnpm test:unit` · `pnpm typecheck` · `pnpm lint` / `pnpm lint:fix`
- `pnpm db:migrate:local` · `pnpm db:seed:local` · `pnpm check:schema` · `pnpm dev`
- Trước khi báo xong một task code: chạy `pnpm typecheck`, `pnpm lint`, `pnpm test`.

## Tài liệu tham chiếu (đọc khi cần chi tiết, đừng đoán)
`docs/02` nghiệp vụ BR-01..32 · `docs/03` kiến trúc · `docs/04` + `docs/schema.sql` schema D1 · `docs/05` Strava · `docs/06` rule engine · `docs/07` API spec · `docs/09` chống gian lận · `docs/10` giám sát & chặn · `docs/12` quản lý sự kiện · `docs/13` nhật ký hoạt động · `docs/14` dashboard · `docs/15` phê duyệt & nhật ký quyết định · `docs/17` roadmap.

## Bất biến tối quan trọng (vi phạm = bug nghiêm trọng)
1. KHÔNG hiển thị dữ liệu Strava chi tiết của user cho user khác; che ở **server**.
2. `audit_logs` chỉ INSERT; mọi quyết định admin ghi audit **cùng `db.batch`** với thay đổi trạng thái.
3. Mọi hành động phê duyệt bắt buộc `reason` ≥ 10 ký tự (UI + API).
4. KHÔNG BAO GIỜ xoá sự kiện.
5. Chấm lại tự động KHÔNG BAO GIỜ ghi đè quyết định override của admin.
6. Máy chỉ gợi ý nghi vấn; KHÔNG BAO GIỜ tự chặn VĐV.
