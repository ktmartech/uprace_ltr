# Frontend Rules

## Stack
- React + TypeScript strict + Vite (build → `public/`)
- react-router (library mode, ~6 trang)
- @tanstack/react-query (cache BXH, invalidation khi WebSocket thay đổi)
- @tanstack/react-table (admin BXH, 100 dòng không cần ảo hoá)
- react-hook-form + @hookform/resolvers + zod
- recharts (biểu đồ tiến độ, dữ liệu nhỏ)
- sonner (toast)
- @formkit/auto-animate (~2 KB, tôn trọng `prefers-reduced-motion`)
- Intl gốc (locale `vi-VN`) + date-fns nếu cần phép tính
- WebSocket API gốc + hook tự viết (reconnect backoff, fallback poll 30s)
- Không Redux/Zustand; React state + URL search params đủ cho MVP

## CSS & Design
- Tailwind v4 + @tailwindcss/vite. Token bằng CSS variables (`@theme`), dark mode.
- shadcn/ui (mã chép vào repo) trên Radix UI primitives. Dialog, Tooltip, Dropdown, Tabs, Select.
- class-variance-authority + clsx + tailwind-merge.
- Màu/khoảng cách/bo góc chỉ lấy từ design token.
- Hỗ trợ `prefers-color-scheme`, `prefers-reduced-motion`.
- Font: Inter (`@fontsource-variable/inter`) self-host, có subset tiếng Việt.
- Icon: lucide-react duy nhất.
- Logo Strava: tài nguyên chính thức, KHÔNG tự vẽ hay đổi màu.

## Hiệu năng
- Mục tiêu: JS ban đầu < ~150 KB gzip.
- Tách route admin bằng `React.lazy`.
- Schema zod dùng chung từ `shared/`.

## Accessibility
- Trạng thái "Đã bị chặn" dùng icon + chữ, KHÔNG chỉ dựa vào màu (WCAG).
- shadcn/ui đạt chuẩn a11y.
- Bàn phím: Enter/Space để bấm dòng trong bảng.

## BXH Frontend
- Người bị chặn: cuối danh sách, nền xám, chữ mờ, rank "—", km "—".
- Huy hiệu "Đã bị chặn" + tooltip lý do công khai.
- WebSocket: snapshot mới → hiệu ứng chuyển vị trí (tôn trọng reduced-motion).
- Fallback poll 30s nếu WebSocket rớt.

## i18n
- MVP chỉ tiếng Việt, gom chuỗi vào `copy.ts`.
- Thêm `react-i18next` khi cần đa ngôn ngữ.
