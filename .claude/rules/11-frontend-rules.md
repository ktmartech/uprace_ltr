---
paths:
  - "web/**"
  - "mockup/**"
---

# Frontend

## Stack
- React + TypeScript strict + Vite (build → `public/`); react-router (library mode).
- Server state: TanStack Query (invalidate khi WebSocket báo thay đổi). Client state: React state + URL search params. KHÔNG Redux/Zustand.
- Bảng: @tanstack/react-table (100 dòng, không ảo hoá). Form: react-hook-form + @hookform/resolvers + zod (schema từ `shared/`).
- Biểu đồ: recharts. Toast: sonner. Animation: @formkit/auto-animate.
- Ngày/số: `Intl` locale `vi-VN`; date-fns chỉ khi cần phép tính.
- Real-time: WebSocket gốc + hook tự viết (reconnect backoff, fallback poll 30s).

## CSS & design
- Tailwind v4 + `@tailwindcss/vite`; token qua CSS variables trong `@theme`, có dark mode.
- shadcn/ui (copy vào repo) trên Radix: Dialog, Tooltip, Dropdown, Tabs, Select.
- Ghép class bằng cva + `cn()` (clsx + tailwind-merge).
- Màu/khoảng cách/bo góc chỉ lấy từ token — không giá trị tuỳ ý.
- Tôn trọng `prefers-color-scheme` và `prefers-reduced-motion`.
- Font Inter (`@fontsource-variable/inter`, đã import trong `web/src/styles.css`), self-host, có subset tiếng Việt. Icon: chỉ lucide-react.
- Logo Strava: asset chính thức, không tự vẽ/đổi màu.

## Hiệu năng
- JS ban đầu < ~150 KB gzip. Route admin tách bằng `React.lazy`.

## Accessibility
- Trạng thái "Đã bị chặn" = icon + chữ, không chỉ dựa vào màu.
- Dòng bảng bấm được bằng Enter/Space.

## BXH
- Người bị chặn: cuối danh sách, nền xám, chữ mờ, rank "—", km "—", huy hiệu "Đã bị chặn" + tooltip lý do công khai.
- Snapshot mới qua WebSocket → hiệu ứng chuyển vị trí (tắt khi reduced-motion). Rớt WS → poll 30s.

## Privacy ở UI
UI không bao giờ là lớp che duy nhất — không giả định server trả trường nhạy cảm rồi ẩn bằng CSS/điều kiện render.

## i18n
MVP chỉ tiếng Việt; gom chuỗi vào `copy.ts`, không hard-code chuỗi rải rác trong component.
