# CLB Race — Bảng xếp hạng kiểu UpRace cho câu lạc bộ

Bộ tài liệu khởi động dự án: web app login bằng Strava, tự kéo hoạt động, chấm hợp lệ theo luật kiểu UpRace, BXH cá nhân/đội gần real-time. Chạy trên Cloudflare Workers + D1 + Durable Objects.

> Ghi chú: Cloudflare không có sản phẩm "D2". Tài liệu hiểu là **D1** (SQL) + **Durable Objects** (real-time/WebSocket). R2 (object storage) không cần ở giai đoạn đầu.

## Mục lục

| # | Tài liệu | Nội dung |
|---|----------|----------|
| 01 | [01-nghien-cuu-uprace.md](01-nghien-cuu-uprace.md) | UpRace vận hành thế nào, luật hợp lệ, cách xếp hạng |
| 02 | [02-phan-tich-nghiep-vu.md](02-phan-tich-nghiep-vu.md) | Vai trò, use case, quy tắc nghiệp vụ, ưu/nhược, tính khả thi, rủi ro |
| 03 | [03-kien-truc-ky-thuat.md](03-kien-truc-ky-thuat.md) | Kiến trúc Cloudflare, luồng dữ liệu, real-time, ngân sách quota |
| 04 | [04-thiet-ke-du-lieu.md](04-thiet-ke-du-lieu.md) | Schema D1, chỉ mục, truy vấn BXH |
| 05 | [05-tich-hop-strava.md](05-tich-hop-strava.md) | OAuth, webhook, token, rate limit, điều khoản API |
| 06 | [06-rule-engine.md](06-rule-engine.md) | Thuật toán chấm hợp lệ, dedupe, hệ số ngày, hoàn thành |
| 07 | [07-api-spec.md](07-api-spec.md) | Danh sách endpoint, WebSocket message |
| 08 | [08-ke-hoach-trien-khai.md](08-ke-hoach-trien-khai.md) | Roadmap theo sprint, cấu trúc repo, setup, kiểm thử, checklist go-live |
| 09 | [09-chong-gian-lan-va-truong-du-lieu.md](09-chong-gian-lan-va-truong-du-lieu.md) | Trường Strava cần lấy, luật cứng/mềm chống lách luật (đạp xe, GPX giả, copy…) |
| 10 | [10-giam-sat-va-chan-user.md](10-giam-sat-va-chan-user.md) | Điểm nghi vấn cấp VĐV, admin chặn thủ công, kháng nghị, giao diện hiển thị "Đã bị chặn" |
| 11 | [11-thu-vien-cong-nghe.md](11-thu-vien-cong-nghe.md) | Thư viện backend, frontend, CSS, icon, công cụ JS/TS và lý do chọn |
| 12 | [12-quan-ly-su-kien.md](12-quan-ly-su-kien.md) | Màn hình quản lý sự kiện: vòng đời, trang tạo/sửa, xuất bản, khoá, kết thúc sớm (không xoá) |
| 13 | [13-chi-tiet-hoat-dong-va-nhat-ky.md](13-chi-tiet-hoat-dong-va-nhat-ky.md) | Trang chi tiết hoạt động kiểu Strava, nhật ký hoạt động cho mọi thành viên, ma trận quyền xem, rủi ro điều khoản Strava |
| 14 | [14-dashboard-tong-quan.md](14-dashboard-tong-quan.md) | Dashboard số liệu tổng hợp toàn bộ sự kiện cho mọi thành viên: chỉ số, biểu đồ, API, riêng tư |
| 15 | [15-phe-duyet-ly-do-va-nhat-ky-quyet-dinh.md](15-phe-duyet-ly-do-va-nhat-ky-quyet-dinh.md) | Mọi nút phê duyệt có giải thích hệ quả, lý do bắt buộc, nhật ký quyết định bất biến |
| 16 | [16-bang-thi-dau.md](16-bang-thi-dau.md) | Bảng thi đấu và đội theo từng sự kiện: thuộc tính, mục tiêu, validate, API, giao diện tạo/sửa |
| 17 | [17-roadmap-buoc-1-nen-tang.md](17-roadmap-buoc-1-nen-tang.md) | Roadmap chi tiết Bước 1 (Sprint 1 — Nền tảng): task, check done, rules, skills, nghiệm thu, rủi ro |
| 18 | [18-roadmap-buoc-2-du-lieu-va-luat.md](18-roadmap-buoc-2-du-lieu-va-luat.md) | Roadmap chi tiết Bước 2 (Sprint 2 — Dữ liệu & luật): rule engine TDD, webhook, sync, backfill, chấm điểm, cron tối thiểu |
| 19 | [19-roadmap-buoc-3-bxh-va-real-time.md](19-roadmap-buoc-3-bxh-va-real-time.md) | Roadmap chi tiết Bước 3 (Sprint 3 — BXH & real-time): API sự kiện/tham gia, truy vấn BXH, Durable Object + WebSocket, màn hình BXH/trang cá nhân |
| 20 | [20-roadmap-buoc-4-admin-va-van-hanh.md](20-roadmap-buoc-4-admin-va-van-hanh.md) | Roadmap chi tiết Bước 4 (Sprint 4 — Admin & vận hành): quản lý sự kiện, duyệt/override, lý do bắt buộc + nhật ký quyết định, điểm nghi vấn, chặn/kháng nghị, chốt giải, cron đối soát 3h, health, xoá tài khoản; phân mức P1/P2 |
| 21 | [21-roadmap-buoc-5-pilot-va-go-live.md](21-roadmap-buoc-5-pilot-va-go-live.md) | Roadmap chi tiết Bước 5 (Sprint 5 — Pilot & go-live): đưa lên prod, email Strava, đối soát km, cảnh báo, sao lưu, runbook, 15 kịch bản thử, hiệu chỉnh luật, ma trận go/no-go, mở theo đợt |
| 22 | [22-runbook-van-hanh.md](22-runbook-van-hanh.md) | Runbook vận hành & xử lý sự cố cho Admin BTC và kỹ thuật viên trực: trực hằng ngày, chốt giải, 3 tình huống diễn tập, xử lý sự cố, sao lưu/khôi phục D1, xoay vòng secret, Workers Logs, chuyển tên miền & mở theo đợt |
| 23 | [23-huong-dan-hoan-thien-van-hanh.md](23-huong-dan-hoan-thien-van-hanh.md) | Hướng dẫn từng bước thực thi từ trạng thái prod hiện tại qua Phase A (Secret/Webhook/Admin #2) → Phase B (Strava/BTC) → Phase C (Pilot) → Phase D (Domain/Workers Paid/Go-Live) |
| 24 | [24-quan-ly-thanh-vien-moi-qua-link-va-phan-quyen.md](24-quan-ly-thanh-vien-moi-qua-link-va-phan-quyen.md) | Tab Thành viên, mời qua link/QR, trang xem trước cho khách, bổ nhiệm admin (đã chốt: chỉ làm P1) |
| — | [schema.sql](schema.sql) | Migration D1 đầu tiên, dùng được ngay |

## Tóm tắt kết luận

1. **Kỹ thuật: khả thi cao, chi phí ~0đ.** 100 người × ~1–2 hoạt động/ngày là tải rất nhỏ. Gói Free của Workers/D1/Durable Objects đủ dùng; khuyến nghị gói Workers Paid ($5/tháng) khi chạy giải thật để có biên an toàn CPU/quota.
2. **Rủi ro lớn nhất không nằm ở kỹ thuật mà ở Strava:**
   - App mới chỉ cho **10 VĐV kết nối**; muốn 100 người phải **nộp app cho Strava duyệt**.
   - Điều khoản API (cập nhật từ 11/2024, bản hiện hành 06/2026) **cấm hiển thị dữ liệu Strava của người này cho người khác**, kể cả dữ liệu public. BXH chính là việc đó. Phải xử lý trước khi viết code (xem [02 §6](02-phan-tich-nghiep-vu.md#6-rủi-ro) và [05 §7](05-tich-hop-strava.md#7-tuân-thủ-điều-khoản-strava--quan-trọng)).
3. **Real-time thực tế = "vài giây đến vài phút sau khi VĐV upload lên Strava"**, do Strava đẩy webhook. Phía web dùng WebSocket qua Durable Object để đẩy BXH ngay khi có thay đổi.
4. **Luật UpRace thay đổi theo từng mùa/giải** → toàn bộ luật được thiết kế thành **cấu hình theo sự kiện** (pace min/max, km tối thiểu, hệ số Chủ nhật, hạn sync 72h, điều kiện hoàn thành…), không hard-code.
5. Nguyên tắc thiết kế cốt lõi: **mỗi khi một hoạt động của VĐV thay đổi, chấm lại toàn bộ hoạt động của VĐV đó trong sự kiện** (≤ ~100 bản ghi). Cách này đơn giản, idempotent, xử lý đúng dedupe/xóa/sửa mà không cần logic tăng dần phức tạp.
