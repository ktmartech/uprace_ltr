# 11 — Thư viện & công nghệ

Nguyên tắc chọn: **ít phụ thuộc, chạy native trên Workers (Web API), bundle nhỏ, hỗ trợ tiếng Việt tốt, dễ bảo trì bởi 1–2 người.** Khi khởi tạo repo, chạy `npm view <tên> version` và ghim phiên bản ổn định mới nhất; tài liệu này chỉ chốt *thư viện nào*, không chốt số phiên bản.

## 1. Backend (Cloudflare Worker)

| Mục đích | Thư viện | Ghi chú |
|---|---|---|
| Router/HTTP | **hono** | Middleware dùng sẵn: `hono/cookie`, `hono/secure-headers`, `hono/cors`, `hono/csrf`, `hono/etag`, `hono/timing` |
| Validate | **zod** + `@hono/zod-validator` | Dùng chung schema với frontend (thư mục `shared/`), validate `rules_json` |
| Database | **D1 API gốc** (`env.DB.prepare().bind().batch()`) | Schema nhỏ, cần window function và `batch`; không cần ORM. Nếu muốn type-safe truy vấn: **drizzle-orm** (hỗ trợ D1) là phương án thay thế duy nhất đáng cân nhắc |
| Real-time | **Durable Object + WebSocket Hibernation** (API gốc) | Không cần socket.io/ws |
| Mã hoá token | **Web Crypto** (`crypto.subtle`, AES-GCM) | Không cần thư viện |
| Session | cookie + bảng `sessions` | Không dùng JWT |
| Strava client | **tự viết trên `fetch`** (~150 dòng) | Cần kiểm soát refresh token, header rate limit, retry |
| Thời gian/múi giờ | **`Intl.DateTimeFormat`** gốc | Đủ cho `local_date`; tránh moment/dayjs ở backend |
| Băm (hash) tuyến | `crypto.subtle.digest('SHA-256')` | Dùng cho `stream_hash`, `polyline_hash` |
| Log | `console` + **Workers Logs** (`observability.enabled`) | Thêm Sentry/Logpush khi cần |
| Kiểu | **@cloudflare/workers-types** (hoặc `wrangler types`), **typescript** | |
| Công cụ | **wrangler** | dev, migration D1, deploy |

Không dùng: Express/Passport/jsonwebtoken/bcrypt/axios/moment (không chạy hoặc thừa trên Workers).

## 2. Frontend

| Mục đích | Thư viện | Ghi chú |
|---|---|---|
| Build | **Vite** + **@vitejs/plugin-react** | Build ra `public/`, Worker serve bằng Static Assets |
| UI | **React** + **TypeScript** (strict) | |
| Routing | **react-router** (chế độ library) | Chỉ ~6 trang; đơn giản hơn TanStack Router |
| Dữ liệu server | **@tanstack/react-query** | Cache BXH, refetch, invalidation khi WebSocket báo thay đổi |
| WebSocket | **API gốc + hook tự viết** (reconnect có backoff, fallback poll 30s) | Tuỳ chọn: `reconnecting-websocket` |
| Bảng admin | **@tanstack/react-table** | BXH 100 dòng không cần ảo hoá |
| Form | **react-hook-form** + **@hookform/resolvers** + zod | Form tạo sự kiện/luật, hộp thoại chặn |
| Biểu đồ | **recharts** | Tiến độ km theo ngày; dữ liệu nhỏ. Nhẹ hơn: `uplot` |
| Thông báo | **sonner** (toast) | |
| Hiệu ứng đổi hạng | **@formkit/auto-animate** | ~2 KB, tự tôn trọng `prefers-reduced-motion` nếu bật; còn lại dùng CSS |
| Ngày giờ | **`Intl`** gốc (+ **date-fns** nếu cần phép tính) | Locale `vi-VN` |
| State UI cục bộ | React state / URL search params | Không cần Redux/Zustand ở MVP |
| i18n | Không dùng ở MVP (chỉ tiếng Việt, gom chuỗi vào `copy.ts`) | Thêm `react-i18next` khi cần đa ngôn ngữ |

Mục tiêu: JS ban đầu < ~150 KB gzip; tách route admin bằng `React.lazy`.

Phương án nhẹ hơn nếu muốn bỏ SPA: **Hono JSX (SSR) + htmx**, gần như không JS. Đổi lại real-time/tương tác phức tạp (hộp thoại, bảng admin) phải tự viết nhiều hơn.

## 3. CSS & thiết kế

| Mục đích | Thư viện | Ghi chú |
|---|---|---|
| Utility CSS | **tailwindcss** (v4) + **@tailwindcss/vite** | Design token bằng CSS variables (`@theme`), dark mode |
| Component | **shadcn/ui** (mã chép vào repo) trên **Radix UI** primitives | Dialog, Tooltip, Dropdown, Tabs, Select đạt chuẩn a11y; sở hữu mã nguồn, không khoá vào thư viện |
| Biến thể class | **class-variance-authority**, **clsx**, **tailwind-merge** | Đi kèm shadcn |
| Font | **@fontsource-variable/inter** (đã chốt, xem [17 §8](17-roadmap-buoc-1-nen-tang.md)) | **Tự host, có subset tiếng Việt**, tránh font hệ thống làm vỡ dấu; không phụ thuộc Google Fonts |
| Reset | Preflight của Tailwind | |
| Hỗ trợ trình duyệt | Tailwind v4 yêu cầu trình duyệt hiện đại | Chấp nhận được cho CLB; kiểm tra nếu có người dùng máy/đời trình duyệt cũ |

Quy ước: màu/khoảng cách/bo góc chỉ lấy từ token; hỗ trợ `prefers-color-scheme`, `prefers-reduced-motion`; trạng thái "Đã bị chặn" dùng icon + chữ, không chỉ dựa vào màu ([10 §8](10-giam-sat-va-chan-user.md)).

## 4. Icon

| Mục đích | Thư viện | Ghi chú |
|---|---|---|
| Icon giao diện | **lucide-react** | Tree-shakable (chỉ import icon dùng), mặc định của shadcn. Gợi ý: `Trophy`, `Footprints`, `Medal`, `Users`, `ShieldAlert`, `Ban`, `CircleCheck`, `Clock`, `RefreshCw`, `Flag` |
| Logo/nút Strava | **Tài nguyên chính thức của Strava** | "Connect with Strava", "Powered by Strava", "View on Strava": tải từ Brand Guidelines của Strava, **không tự vẽ hay đổi màu** (yêu cầu của app review, xem [05](05-tich-hop-strava.md)) |
| Favicon / ảnh chia sẻ | SVG tự thiết kế của CLB | |

Chỉ dùng **một** bộ icon để nét đồng nhất. Phương án thay thế: `@phosphor-icons/react`.

## 5. Công cụ JS/TS & chất lượng

| Mục đích | Thư viện | Ghi chú |
|---|---|---|
| Quản lý gói | **pnpm** | |
| Lint + format | **Biome** | Một công cụ thay ESLint + Prettier, nhanh; nếu cần luật React Hooks chặt hơn thì dùng **eslint** + **typescript-eslint** + **eslint-plugin-react-hooks** |
| Git hooks | **lefthook** (hoặc bỏ, để CI kiểm) | |
| Unit/Integration | **vitest** + **@cloudflare/vitest-pool-workers** | Chạy test trong runtime Workers với D1 cục bộ |
| Test component | **@testing-library/react** + **jsdom** | |
| Mock HTTP | **msw** (frontend), `fetchMock` của vitest-pool-workers (Strava) | |
| E2E | **@playwright/test** | Luồng đăng nhập (mock Strava), BXH real-time, admin chặn |
| CI | **GitHub Actions** + `cloudflare/wrangler-action` | Lint → typecheck → test → deploy |
| Phụ thuộc | **Dependabot/Renovate** + `pnpm audit` | Xem skill `dependency-scanning` |

## 6. Cấu trúc & chia sẻ mã

```
shared/            # zod schema, kiểu DTO, hằng số (rules, reason codes) dùng cho cả Worker lẫn web
src/               # Worker
web/               # React app
```

Dùng `paths`/workspace của pnpm để import `shared/` từ cả hai phía; **rule engine** nằm trong `src/rules` nhưng viết thuần (không import Worker API) nên có thể import vào frontend để hiển thị "mô phỏng hợp lệ" nếu muốn.

## 7. Không chọn (và lý do)

| Thư viện | Lý do bỏ |
|---|---|
| Next.js/Remix | Thêm độ phức tạp deploy lên Workers; dự án không cần SSR/SEO |
| Redux/MobX | Không có state toàn cục phức tạp; React Query + URL là đủ |
| Material UI / Ant Design | Nặng, khó tuỳ biến theo thương hiệu CLB |
| socket.io | Cần server; WebSocket gốc + Durable Object đã đủ |
| Prisma | Không tối ưu cho D1/Workers, tăng kích thước bundle |
| moment.js | Nặng, lỗi thời; dùng `Intl` |
| Font Awesome | Nặng; Lucide tree-shakable |
| Axios | `fetch` có sẵn |

## 8. Kiểm tra trước khi chốt

- Chạy `npm view` để chọn phiên bản; kiểm tra Tailwind v4 + shadcn/ui tương thích với phiên bản React đang chọn.
- Đo kích thước bundle sau Sprint 3; vượt ngân sách thì thay `recharts` bằng `uplot` hoặc bỏ biểu đồ khỏi trang đầu.
- Xác nhận giấy phép (MIT/ISC/Apache) của mọi gói và font trước khi phát hành.
