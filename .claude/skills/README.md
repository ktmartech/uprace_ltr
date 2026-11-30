# Skills đã kéo từ sickn33/agentic-awesome-skills

Nguồn: https://github.com/sickn33/agentic-awesome-skills (commit 9dc56ec, 2026-11-30). Giữ nguyên nội dung gốc, chưa chỉnh sửa. Tổng 33 skill.

## Theo nhóm

| Nhóm | Skill | Dùng cho |
|------|-------|----------|
| Nền tảng Cloudflare | cloudflare-workers, cloudflare-workers-expert | Worker, wrangler, D1, Durable Objects, cron ([03](../../docs/03-kien-truc-ky-thuat.md)) |
| Backend | hono, api-design-principles, nodejs-best-practices, error-handling-patterns, zod-validation-expert, auth-implementation-patterns | API ([07](../../docs/07-api-spec.md)), OAuth/session, validate `rules_json`, xử lý lỗi webhook |
| Dữ liệu | database-design, sql-optimization-patterns | Schema/truy vấn D1 ([04](../../docs/04-thiet-ke-du-lieu.md)) |
| Frontend | react-patterns, react-state-management, tailwind-design-system, web-design-guidelines, wcag-audit-patterns | UI BXH, trạng thái WebSocket/poll, a11y |
| Bảo mật | api-security-best-practices, backend-security-coder, frontend-security-coder, security-and-hardening, dependency-scanning | Webhook không có chữ ký, token, admin, XSS, phụ thuộc ([05 §7](../../docs/05-tich-hop-strava.md)) |
| Hiệu suất | web-performance-optimization, performance-profiling | Bundle, Core Web Vitals, đo trước khi tối ưu |
| Testing | vitest-skill, testing-patterns, e2e-testing-patterns | 15 ca rule engine ([06 §6](../../docs/06-rule-engine.md)), E2E |
| Clean code | clean-code, simplify-code, typescript-expert | Đặt tên, hàm nhỏ, đơn giản hoá diff |
| Review | code-review-checklist, code-review-excellence | Review diff trước khi merge |
| Commit / CI | git-commit-message, git-workflow-and-versioning, github-actions-templates | Conventional commits, quy trình nhánh, CI deploy |

## Lưu ý

- `cloudflare-workers` và `cloudflare-workers-expert` trùng phạm vi; thấy nhiễu thì giữ một.
- `testing-patterns` viết theo Jest; API gần như tương thích Vitest, ưu tiên `vitest-skill` khi khác nhau.
- Skill chỉ là tài liệu tham khảo chung. Khi mâu thuẫn với `docs/`, ưu tiên `docs/`.
- Cố ý không kéo: `database-migrations-sql-migrations` (PostgreSQL/MySQL), `pr-writer` (quy ước riêng của Sentry), `backend-dev-guidelines` (kiến trúc Express/Prisma, lệch với Hono + D1). Các skill trùng tên với plugin superpowers (test-driven-development, systematic-debugging, requesting/receiving-code-review) cũng bỏ qua, vì plugin đã có sẵn.
