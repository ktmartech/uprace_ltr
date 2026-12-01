---
paths:
  - "test/**"
  - "**/*.test.ts"
  - "**/*.test.tsx"
  - "vitest.config.ts"
  - "e2e/**"
---

# Testing

## Stack
- Unit/Integration: Vitest + `@cloudflare/vitest-pool-workers` (chạy trong runtime Workers, D1 cục bộ; migration áp qua `test/apply-migrations.ts`).
- Hàm thuần đặt test trong `test/unit/`.
- Component: @testing-library/react + jsdom. Mock HTTP: msw (frontend), `fetchMock` của vitest-pool-workers (Strava) — không gọi Strava thật.
- E2E: Playwright (login mock Strava, BXH real-time, admin chặn).

## Nguyên tắc
1. **Viết test trước code** cho rule engine.
2. Rule engine: đủ 15 ca bắt buộc (`docs/06-rule-engine.md` §6).
3. Anti-cheat: ca cho `RETYPED`, `GEAR_IS_BIKE`, `COPIED_ROUTE`, `SPEED_IMPOSSIBLE`, `AUTO_PAUSE_ABUSE`, và "người chạy nhanh thật không bị loại".
4. Giám sát: 14 ca (`docs/10-giam-sat-va-chan-user.md` §10).
5. Endpoint có projection theo vai trò → test khẳng định trường nhạy cảm **không có** trong JSON của member.
6. Endpoint admin → test thiếu/ngắn `reason` trả `REASON_REQUIRED`, và có bản ghi `audit_logs` sau khi thành công.
7. Không sửa/xoá test đang fail để cho qua; sửa code hoặc hỏi user.

## Phạm vi
| Loại | Nội dung |
|---|---|
| Unit | Rule engine, mapper Strava, mã hoá token, tính `local_date` |
| Integration | Webhook → D1 → stats (mock Strava); refresh token hết hạn; 429 |
| E2E thủ công | Tạo/sửa/đổi riêng tư/xoá trên Strava; revoke; 2 thiết bị cùng ghi; chạy qua nửa đêm |
| Tải | Chỉ kiểm 100 WebSocket đồng thời |

## Lệnh & CI
`pnpm test` · `pnpm test:unit` · `pnpm typecheck` · `pnpm lint`. CI: Lint → typecheck → test → deploy.
