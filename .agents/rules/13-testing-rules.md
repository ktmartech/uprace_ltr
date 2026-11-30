# Testing Rules

## Stack
- **Unit/Integration:** Vitest + @cloudflare/vitest-pool-workers (chạy test trong runtime Workers, có D1 cục bộ)
- **Component test:** @testing-library/react + jsdom
- **Mock HTTP:** msw (frontend), `fetchMock` của vitest-pool-workers (Strava)
- **E2E:** Playwright (luồng đăng nhập mock Strava, BXH real-time, admin chặn)

## Nguyên tắc
1. **Viết test trước code** cho Rule Engine.
2. Rule engine: 15 ca test bắt buộc (xem `docs/06-rule-engine.md` §6).
3. Anti-cheat: thêm ca cho `RETYPED`, `GEAR_IS_BIKE`, `COPIED_ROUTE`, `SPEED_IMPOSSIBLE`, `AUTO_PAUSE_ABUSE`, và "người chạy nhanh thật không bị loại".
4. Giám sát: 14 ca test (`docs/10-giam-sat-va-chan-user.md` §10).

## Phạm vi test
| Loại | Nội dung |
|------|----------|
| Unit | Rule engine (15 ca), mapper Strava, mã hoá token, tính `local_date` |
| Integration | Webhook → D1 → stats (Strava API mock); refresh token hết hạn; 429 |
| E2E thủ công | Tạo/sửa/đổi riêng tư/xoá trên Strava; revoke; 2 thiết bị cùng ghi; chạy qua nửa đêm |
| Tải | Không cần — 100 người. Chỉ kiểm tra 100 WebSocket đồng thời |

## CI
GitHub Actions: Lint → typecheck → test → deploy.
