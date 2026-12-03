# 23 — Hướng dẫn từng bước hoàn thiện vận hành từ Pilot tới Go-Live

Tài liệu cầm tay chỉ việc (Step-by-Step Checklist) tổng hợp toàn bộ các hạng mục **còn lại cần thao tác trên hạ tầng thật, Strava và vận hành con người** từ [17](17-roadmap-buoc-1-nen-tang.md)–[22](22-runbook-van-hanh.md), được đối chiếu trực tiếp với trạng thái hệ thống thực tế ngày **2026-12-03**.

> [!NOTE]
> **Trạng thái đã hoàn tất (không cần làm lại):**
> - Toàn bộ mã nguồn & kiểm thử Sprint 1 → Sprint 5 (Worker + Web + E2E + bundle `128,22 KB` gzip ≤ 140 KB).
> - D1 production `clb-race` đã áp đủ migrations `0001` → `0007`.
> - GitHub Repository đã bật bảo vệ nhánh `main`, bật environment `production-migrations` (2 reviewers), và có sẵn `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_API_TOKEN`.
> - Worker `ltr` đã deploy lên `https://ltr.uprace.workers.dev` (kèm Durable Object `LeaderboardRoom` và 3 cron `*/5 * * * *`, `0 */3 * * *`, `0 17 * * *`) với 8 secrets lõi (`ADMIN_ATHLETE_IDS`, `ATHLETE_HASH_KEY`, `SESSION_SECRET`, `STRAVA_CLIENT_ID`, `STRAVA_CLIENT_SECRET`, `STRAVA_VERIFY_TOKEN`, `STRAVA_WEBHOOK_PATH_SECRET`, `TOKEN_ENC_KEY`).

---

## Tổng quan lộ trình còn lại

```mermaid
flowchart LR
  A[Phase A: Secret, Ops, Webhook & Admin #2] --> B[Phase B: Email Strava & Duyệt nội dung BTC]
  A --> C[Phase C: Pilot 7 ngày + 72h ân hạn]
  B --> D[Phase D: Go/No-Go, Tên miền riêng & Go-Live ~100 VĐV]
  C --> D
```

---

## Phase A — Hạ tầng, Secret, Webhook & Admin thứ 2 *(làm ngay, ~20–30 phút)*

### Bước A.1 — Bổ sung `OPS_TOKEN` và `BACKUP_PASSPHRASE` (Cảnh báo & Sao lưu tự động)
> [!NOTE]
> **Đã thực hiện ngày 2026-12-03:** `OPS_TOKEN` đã đặt trên Worker và GitHub; `BACKUP_PASSPHRASE` đã đặt trên GitHub. **Ops health ping** xanh (`HTTP 200`, run `47038502818`); **D1 encrypted backup** xanh (run `47038678571`, artifact giữ đến 2026-12-17); `pnpm run backup:rehearsal` đạt (dữ liệu cục bộ).
> **Còn lại:** thử cảnh báo đỏ `503` trên prod; giải mã artifact production bằng passphrase đã lưu (xem [22 §4](22-runbook-van-hanh.md)); xác nhận ≥ 2 người BTC giữ passphrase.
>
> Các bước dưới đây giữ lại để dùng khi dựng lại hoặc xoay vòng secret.

1. **Sinh 2 chuỗi ngẫu nhiên bằng bộ sinh ngẫu nhiên mật mã trên Windows PowerShell** (chép thẳng vào clipboard → trình quản lý mật khẩu của BTC, **không** in ra màn hình, **không** ghi ra file trong repo; dùng xong xoá clipboard bằng `Set-Clipboard -Value " "`):
   ```powershell
   # Sinh OPS_TOKEN (43 ký tự URL-safe, không khoảng trắng)
   $b = New-Object byte[] 32; [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b)
   [Convert]::ToBase64String($b).TrimEnd('=').Replace('+','-').Replace('/','_') | Set-Clipboard

   # Sinh BACKUP_PASSPHRASE (48 ký tự; chạy SAU khi đã lưu và nạp xong OPS_TOKEN)
   $b = New-Object byte[] 36; [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b)
   [Convert]::ToBase64String($b) | Set-Clipboard
   ```
2. **Nạp `OPS_TOKEN` lên Cloudflare Worker:**
   ```powershell
   pnpm exec wrangler secret put OPS_TOKEN
   # Dán giá trị OPS_TOKEN vừa sinh khi được hỏi ẩn -> Enter
   ```
3. **Nạp 2 secret lên GitHub Repository** (`Settings → Secrets and variables → Actions → New repository secret`):
   - `OPS_TOKEN` = *(giá trị vừa nạp lên Worker ở bước 2)*
   - `BACKUP_PASSPHRASE` = *(chuỗi passphrase vừa sinh ở bước 1; lưu bản sao dự phòng cho ít nhất 2 người BTC giữ)*
4. **Kiểm tra chạy tay cả 2 workflow trên GitHub Actions:**
   - Vào tab **Actions → Ops health ping → Run workflow**: phải xanh (`HTTP 200`, `Ops health OK`).
   - Vào tab **Actions → D1 encrypted backup → Run workflow**: phải xanh và sinh ra artifact `clb-race-d1-backup-...zip` giữ 14 ngày.
   - Chạy diễn tập khôi phục cục bộ để xác nhận nắm quy trình:
     ```powershell
     pnpm run backup:rehearsal
     ```

### Bước A.2 — Đăng ký Strava Webhook Subscription trên Production

> [!NOTE]
> **Đã thực hiện ngày 2026-12-03:** tạo mới `STRAVA_VERIFY_TOKEN` và `STRAVA_WEBHOOK_PATH_SECRET` trên Worker; đăng ký subscription `393879` và ghi vào `wrangler.jsonc`; `POST /webhooks/strava` không kèm secret trả `404`.
> **Hoàn tất:** PR #39 đã deploy (run `47042615731`); hai sự kiện `activity/update` thật tới prod lúc 12:33 và 12:34 (giờ VN), trạng thái `done`.

Hiện `wrangler.jsonc` chưa có `STRAVA_SUBSCRIPTION_ID` nên Strava chưa đẩy bài chạy real-time về server.

1. Nạp ẩn 3 biến môi trường trong phiên PowerShell hiện tại (nhập khi hộp thoại hỏi, không để giá trị nằm trong lịch sử lệnh) rồi kiểm tra và tạo subscription:
   ```powershell
   $env:STRAVA_CLIENT_ID = "302438"
   $env:STRAVA_CLIENT_SECRET = [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR((Read-Host "STRAVA_CLIENT_SECRET" -AsSecureString)))
   $env:STRAVA_VERIFY_TOKEN = [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR((Read-Host "STRAVA_VERIFY_TOKEN" -AsSecureString)))
   $env:STRAVA_WEBHOOK_PATH_SECRET = [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR((Read-Host "STRAVA_WEBHOOK_PATH_SECRET" -AsSecureString)))

   # Kiểm tra xem app đã có subscription cũ nào chưa
   pnpm strava:webhook -- list

   # Nếu chưa có, tạo mới (tự đọc APP_URL từ wrangler.jsonc và tự ghi STRAVA_SUBSCRIPTION_ID vào wrangler.jsonc)
   pnpm strava:webhook -- create
   ```
2. Xác nhận `wrangler.jsonc` đã có `"STRAVA_SUBSCRIPTION_ID": "..."`, sau đó commit & push lên `main` để deploy Worker kèm ID mới:
   ```powershell
   git add wrangler.jsonc
   git commit -m "chore(prod): register production Strava webhook subscription id"
   git push origin main
   ```
3. Kiểm tra nhanh endpoint webhook không kèm secret phải trả về `404`:
   ```powershell
   try { Invoke-WebRequest -Uri "https://ltr.uprace.workers.dev/webhooks/strava" -Method POST } catch { $_.Exception.Response.StatusCode.value__ }
   # Kỳ vọng in ra: 404
   ```

### Bước A.3 — Cấp quyền Admin cho ít nhất 1 thành viên BTC thứ hai (`BR-20`)

> [!NOTE]
> **Tạm bỏ qua (2026-12-03):** prod vẫn có 1 Admin (trong 3 tài khoản đã kết nối Strava). Phải hoàn tất trước diễn tập kháng nghị 2 Admin (Bước C.2, `BR-20`).

Hiện D1 production mới có **1 Admin** (`KT Lylk`), chưa đủ điều kiện xử lý kháng nghị chéo độc lập 2 Admin (`BR-20`).

1. Nhờ Admin BTC thứ hai mở `https://ltr.uprace.workers.dev`, bấm **Connect with Strava** và hoàn tất đồng ý điều khoản lần đầu.
2. Lấy Strava Athlete ID của người đó (trên URL hồ sơ Strava `strava.com/athletes/<ID>`), chạy lệnh:
   ```powershell
   pnpm user:role -- --athlete <STRAVA_ATHLETE_ID> --role admin --remote
   ```
3. Xác nhận người đó tải lại trang đã thấy mục **Quản lý sự kiện** trên thanh menu, và kiểm tra lại D1:
   ```powershell
   pnpm exec wrangler d1 execute clb-race --remote --command "SELECT COUNT(*) AS admin_count FROM users WHERE role = 'admin';"
   # Kỳ vọng admin_count >= 2
   ```

### Bước A.4 — Rà soát vệ sinh Secret & Kiểm tra Log 1 giờ đầu

> [!NOTE]
> **Thực hiện một phần (2026-12-03):** Worker đủ 9 secret; `wrangler tail` 5 phút (15 request) không thấy lỗi 5xx, lỗi mức `error`, token hay cookie; không có `.dev.vars`/`.env` bị Git theo dõi.
> **Còn lại:** chuyển nội dung `~/clb-race-PROD-secrets.txt` (vẫn còn trên máy) vào trình quản lý mật khẩu (≥ 2 người giữ) rồi xoá file; giá trị `STRAVA_VERIFY_TOKEN` và `STRAVA_WEBHOOK_PATH_SECRET` cũ đã được thay ngày 2026-12-03; theo dõi log đủ 1 giờ kèm tải một bài chạy mới.

1. Kiểm tra đủ 9 secret trên Worker (`pnpm exec wrangler secret list`), xác nhận đã có thêm `OPS_TOKEN`.
2. Đưa toàn bộ secret (`TOKEN_ENC_KEY`, `ATHLETE_HASH_KEY`, `SESSION_SECRET`, `STRAVA_CLIENT_SECRET`, `STRAVA_VERIFY_TOKEN`, `STRAVA_WEBHOOK_PATH_SECRET`, `OPS_TOKEN`, `BACKUP_PASSPHRASE`) vào trình quản lý mật khẩu dùng chung của BTC (≥ 2 người giữ). Xoá mọi file nháp chứa secret trên máy cá nhân (nếu từng tạo).
3. Theo dõi log trực tiếp trong lúc thử đăng nhập & tải 1 bài chạy thử:
   ```powershell
   pnpm exec wrangler tail
   ```
   Đảm bảo `0` lỗi 5xx, `0` lỗi Durable Object, không có token/cookie trong log.

---

## Phase B — Pháp lý Strava & Phê duyệt nội dung BTC *(làm ngay song song Phase A)*

### Bước B.1 — Gửi email xác nhận điều khoản & xin nâng Capacity tới Strava (`T5.0`)

> [!NOTE]
> **Tạm bỏ qua (2026-12-03):** chưa gửi email.
> **Cần xử lý trước khi gửi:** sự kiện `pilot-dec-2026` đang công bố với `activity_log.visibility = "summary"`, trái với câu "currently off" trong thư (gỡ công bố ở Bước C.1). Prod đã có 3 tài khoản kết nối Strava: kiểm tra capacity hiện tại và chỉnh câu hỏi số 4 cho khớp.

1. Mở [05 — Tích hợp Strava §7.1](05-tich-hop-strava.md#71-email-gửi-strava-t30-t50--bản-hoàn-chỉnh-sẵn-sàng-gửi), sao chép nguyên văn bức thư tiếng Anh (đã có đủ 4 câu hỏi về BXH `members`/`self_only`, nhật ký `summary`, dashboard tổng hợp và nâng capacity lên `10` cho Pilot / `~100` cho Go-Live).
2. Điền `[Club Organizer Name], [Running Club Name]` ở cuối thư và gửi tới **`developers@strava.com`** với tiêu đề ghi sẵn trong mục §7.1.
3. Ghi lại ngày đã gửi vào dòng `**Ngày gửi:**` tại [05 §7.1](05-tich-hop-strava.md#71-email-gửi-strava-t30-t50--bản-hoàn-chỉnh-sẵn-sàng-gửi) và dòng `#10` trong [nhật ký pilot §1](pilot/2026-12-pilot-log.md#1-nhật-ký-thao-tác-tay-trên-production-trước-pilot-t50-docs21-33).

### Bước B.2 — Phê duyệt chính thức `/privacy`, thể lệ & lập danh bạ trực ngoài repo
1. Ban tổ chức đọc toàn văn trang `https://ltr.uprace.workers.dev/privacy` và trang `/help` để ký duyệt nội dung chính thức áp dụng cho giải.
2. Sao chép bảng khung danh bạ phân công trực từ [22 — Runbook vận hành §7.3](22-runbook-van-hanh.md#73-khung-danh-bạ-phân-công-trực-mẫu-lưu-bản-điền-tên-thật-ở-sổ-nội-bộ-btc-ngoài-kho-mã-nguồn) sang tài liệu nội bộ CLB (Google Sheet / Notion riêng tư, **không lưu vào Git repo**) và điền họ tên, số điện thoại liên lạc khẩn cấp cho `ADM-01`, `ADM-02`, `DEV-01`, `OWN-01`.

---

## Phase C — Chuẩn bị & Chạy Giải Pilot Thực Tế *(7 ngày + 72h ân hạn)*

> [!IMPORTANT]
> **Điều kiện mở Pilot:** Đã xong Phase A, đã gửi email Strava ở Phase B, và Strava App `302438` cho phép kết nối đủ 5–10 VĐV pilot (nếu vẫn bị kẹt Single Player Mode = 1 người thì dời ngày khai mạc pilot tới khi Strava nâng capacity lên ≥ 5–10).

### Bước C.1 — Gỡ công bố giải mẫu cũ & Tạo sự kiện Pilot mới qua giao diện
Hiện D1 prod đang có sự kiện tạo bằng script cũ `pilot-dec-2026` ở trạng thái công bố (`published = 1`).

> [!WARNING]
> **Đối chiếu ngày 2026-12-03:** `pilot-dec-2026` đã chạy từ 01/12 nên giao diện **không còn nút Gỡ công bố** (nút chỉ hiện với sự kiện sắp diễn ra). Thay bước 2 bên dưới bằng **Khoá sự kiện** (nhập lý do ≥ 10 ký tự): sự kiện ẩn khỏi trang công khai và mở khoá lại được. Không dùng **Kết thúc sớm** (một chiều).
1. Đăng nhập tài khoản Admin → vào **Quản lý sự kiện** (`/admin/events`).
2. Trên dòng `pilot-dec-2026`, bấm **Gỡ công bố** (tuyệt đối không xoá theo BR-21) để ẩn khỏi thành viên.
3. Bấm **Tạo sự kiện** và cấu hình chuẩn theo [nhật ký pilot §2.1](pilot/2026-12-pilot-log.md#21-thông-số-cấu-hình-sự-kiện-pilot-tạo-qua-giao-diện-admineventsnew):
   - **Thời lượng:** 7 ngày thi đấu chính thức + **Thời gian ân hạn:** `72` giờ; múi giờ `Asia/Ho_Chi_Minh`.
   - **Bảng thi đấu & Đội:** Bảng cá nhân + Bảng đồng đội (`2 đội`), đặt **Hạn khoá đổi đội** (`team_lock_at`) = `23:59` cuối Ngày 2.
   - **Cấu hình luật:** Bấm **Khôi phục mặc định UpRace**.
   - **Quyền hiển thị:** `leaderboard.visibility = "members"` (chỉ nhóm pilot đã đồng ý) và `activity_log.visibility = "off"` (tắt nhật ký chung cho tới khi Strava trả lời).
4. Kiểm tra mục **Tóm tắt thể lệ** khớp với điều lệ giải rồi bấm **Công bố**.

### Bước C.2 — Diễn tập Runbook cho 2 Admin BTC trước ngày khai mạc
Cả `ADM-01` và `ADM-02` tự thực hành trọn vẹn 3 tình huống bắt buộc trong [22 — Runbook vận hành §3](22-runbook-van-hanh.md#3-ba-tình-huống-diễn-tập-bắt-buộc-cho-admin-btc-t55) trên sự kiện nháp/thử:
1. **Tình huống A:** VĐV báo thiếu km → tab **Đối soát** → **Đối chiếu Strava** → **Đồng bộ lại VĐV**.
2. **Tình huống B:** Chặn VĐV → VĐV gửi kháng nghị → Admin thứ nhất kiểm tra nút duyệt bị khoá → Admin thứ hai bấm **Chấp nhận & Gỡ chặn** (`BR-20`).
3. **Tình huống C:** Thử **Chốt giải** → **Mở khoá giải** (đều nhập lý do ≥ 10 ký tự) và xuất thử 2 tệp CSV.

### Bước C.3 — Mời 5–10 VĐV Pilot & Thực hiện 15 kịch bản thử có chủ đích (`T5.6`–`T5.7`)
1. Chọn 5–10 VĐV theo cơ cấu thiết bị/hành vi `P01…P10` tại [nhật ký pilot §2.2](pilot/2026-12-pilot-log.md#22-cơ-cấu-nhóm-vđv-pilot-ẩn-danh-p01--p10-docs21-8-ý-3) *(lập bảng ánh xạ `P01..P10 ↔ tên thật` ở ngoài repo)*.
2. Gửi link giải + `/help` + `/privacy` cho nhóm pilot **trước ngày khai mạc** để hoàn tất **Connect with Strava → Đồng ý điều khoản → Tham gia sự kiện & Chọn đội**.
3. Trong 7 ngày chạy giải:
   - Phân công chạy đủ **15 kịch bản thử** (#1 → #15) trong [nhật ký pilot §2.3](pilot/2026-12-pilot-log.md#23-bảng-phân-công--kết-quả-15-kịch-bản-thử-có-chủ-đích-t56). Lưu ý kịch bản **#14** thực hiện vào Ngày 7 bằng cách **Admin** mở `Hồ sơ rủi ro` (hoặc tab Chặn & kháng nghị) và bấm **Xoá tài khoản** cho tài khoản thử `P10` kèm lý do ≥ 10 ký tự.
   - Hằng ngày Admin trực tối đa ≤ 15 phút theo 5 bước ở [22 §1](22-runbook-van-hanh.md#1-công-việc-trực-hằng-ngày--15-phút--ngày) và điền chỉ số vận hành vào [nhật ký pilot §3](pilot/2026-12-pilot-log.md#3-nhật-ký-vận-hành-10-ngày-ngày-17-thi-đấu--ngày-810-ân-hạn-72h--t57).
   - Nếu có lỗi phát sinh: phân loại `P0 / P1 / P2` theo [22 §7.1](22-runbook-van-hanh.md#71-bảng-phân-loại-mức-độ-sự-cố-docs21-8-ý-8); **đóng băng tính năng mới**, chỉ sửa lỗi `P0`/`P1`.

### Bước C.4 — Ân hạn 72h, Đối soát km, Chốt giải & Khảo sát (`T5.8`–`T5.9`)
1. **Ngày 8–10 (Ân hạn 72h):** Chờ các VĐV đồng bộ hết bài ngày cuối; trạng thái giải tự chuyển sang **Chờ chốt giải**.
2. **Đối soát & Hiệu chỉnh luật (`T5.8`):**
   - Mở tab **Đối soát**, đảm bảo **Chênh lệch chưa giải thích = `0 VĐV`** (nếu `> 0`, bấm **Đối chiếu Strava** hoặc **Đồng bộ lại VĐV**).
   - Rà tỷ lệ bị Admin lật ngược (`override`) theo từng mã lý do vào [nhật ký pilot §6.2](pilot/2026-12-pilot-log.md#62-thống-kê-tỷ-lệ-bị-btc-lật-lại-override-ngược-kết-quả-máy-theo-từng-mã-lý-do): mã nào có tỷ lệ lật `> 30%` thì đề xuất chỉnh ngưỡng trong `DEFAULT_RULES` trước khi mở giải chính thức.
3. **Chốt giải (`T5.9`):**
   - Xử lý sạch tab **Duyệt hoạt động** (`0` bài tồn) và rà tab **Chặn & kháng nghị**.
   - Bấm **Chốt giải** (nhập lý do ≥ 10 ký tự), xuất 2 tệp CSV (**Xuất CSV** BXH + **Xuất CSV đối soát**) và công bố kết quả cho nhóm Pilot.
4. **Thu thập khảo sát:** Gửi bộ 7 câu hỏi cho VĐV (mục tiêu ≥ 70% trả lời) và 5 câu hỏi cho Admin theo [nhật ký pilot §5](pilot/2026-12-pilot-log.md#5-bộ-câu-hỏi-khảo-sát-sau-pilot-t59), tổng hợp vào biên bản.

---

## Phase D — Quyết định Go/No-Go, Tên miền riêng & Go-Live toàn CLB (~100 VĐV)

### Bước D.1 — Họp quyết định Go / No-Go (`T5.11`)
Đối chiếu phản hồi từ `developers@strava.com` với bảng ma trận ở [21 §8 ý 10](21-roadmap-buoc-5-pilot-va-go-live.md#8-quyết-định-đã-chốt-phương-án-đề-xuất-2026-12-02) và điền biên bản vào [nhật ký pilot §7](pilot/2026-12-pilot-log.md#7-biên-bản-quyết-định-go--no-go-t511):
- **Đồng ý use case + Capacity ~100 + Đạt chỉ tiêu Pilot:** **Go** (`leaderboard.visibility = "members"`, `activity_log.visibility` theo phản hồi Strava).
- **Đồng ý có điều kiện (chỉ xem của mình) + Capacity ~100 + Đạt chỉ tiêu Pilot:** **Go hạn chế** (đặt `leaderboard.visibility = "self_only"`, `activity_log.visibility = "off"`).
- **Chưa trả lời sau 21 ngày:** Gửi email nhắc Strava; giữ hệ thống trong capacity hiện có ở chế độ `self_only`, chưa mở 100 người.
- **Từ chối hoặc không nâng capacity:** **No-Go với Strava** — chuyển sang phương án B (công cụ sự kiện UpRace hoặc nguồn dữ liệu thứ 2 qua `ActivitySource` như upload GPX/FIT, Garmin Connect).

### Bước D.2 — Chuyển tên miền riêng & Bật gói Workers Paid (`T5.12`)
Thực hiện đầy đủ 6 bước kỹ thuật tại [22 — Runbook vận hành §6.1](22-runbook-van-hanh.md#61-quy-trình-6-bước-cắt-chuyển-sang-tên-miền-riêng-của-clb-t512):
1. Gắn **Custom Domain** cho Worker trên Cloudflare (ví dụ `race.<ten-clb>.vn`).
2. Cập nhật `vars.APP_URL` trong `wrangler.jsonc` sang `https://race.<ten-clb>.vn` và `OPS_HEALTH_URL` trong GitHub Variables (nếu đặt).
3. Vào `https://www.strava.com/settings/api` (app `302438`) đổi **Authorization Callback Domain** thành `race.<ten-clb>.vn`.
4. Xoá Webhook Subscription cũ và tạo lại Webhook Subscription trỏ về tên miền mới (`pnpm strava:webhook -- delete` → `create`), commit `STRAVA_SUBSCRIPTION_ID` mới và deploy.
5. Smoke test đăng nhập Strava, kiểm tra chỉ báo **Trực tiếp** (WebSocket `Origin` khớp `APP_URL`), kiểm tra `POST .../webhooks/strava` → `404` và chạy xanh `Ops health ping`.
6. Tắt đường dẫn `*.workers.dev` cũ trong **Cloudflare Dashboard → Settings → Domains & Routes**, đồng thời nâng cấp gói **Workers Paid (\$5/tháng)** từ ngày mở đăng ký đợt 1 đến hết mùa giải.

### Bước D.3 — Tạo giải chính thức & Mở kết nối theo đợt (`T5.12`)
Thực hiện đúng lịch tại [22 — Runbook vận hành §6.2](22-runbook-van-hanh.md#62-quy-trình-mở-kết-nối-theo-đợt-~25-vđv--ngày-cho-toàn-clb):
1. **Trước ngày khai mạc ≥ 7 ngày:** Tạo và công bố giải chính thức qua `/admin/events/new` với bộ luật đã hiệu chỉnh sau Pilot.
2. **Mở kết nối 4 đợt (~25 VĐV/ngày)** từ **Ngày -7 đến Ngày -1** trước khai mạc (gửi link tên miền mới + `/help` + `/privacy`), theo dõi **Hạn mức Strava** cuối mỗi ngày — tuyệt đối không để cả 100 VĐV đồng bộ cùng lúc sau khi giải đã chạy.
3. **48 giờ đầu sau khai mạc:** Admin kiểm tra 4 ô sức khoẻ và Dev kiểm tra Workers Logs **2 lần/ngày** (08:00 và 21:00).

---

## Bảng kiểm nghiệm thu cuối cùng trước Go-Live ([08 §7](08-ke-hoach-trien-khai.md#7-checklist-go-live))

| Hạng mục | Phase thực hiện | Kiểm tra đạt |
|---|---|---|
| `OPS_TOKEN` + `BACKUP_PASSPHRASE` đã đặt; `ops-ping` & `d1-backup` chạy xanh | Phase A (A.1) | `[x]` 2026-12-03 |
| `STRAVA_SUBSCRIPTION_ID` đã đăng ký prod & verify webhook trả `404` khi thiếu secret | Phase A (A.2) | `[x]` 2026-12-03 |
| Có tối thiểu ≥ 2 Admin trên prod (`admin_count >= 2`) | Phase A (A.3) | `[ ]` tạm bỏ qua |
| Đã gửi email Strava `developers@strava.com` & lưu lịch trực ngoài repo | Phase B (B.1–B.2) | `[ ]` tạm bỏ qua email |
| Giải Pilot mới hoàn thành 7 ngày + 72h ân hạn, đủ 15 kịch bản, đối soát `0` chênh lệch, đã chốt & khảo sát | Phase C (C.1–C.4) | `[ ]` |
| Có phản hồi Strava (capacity ≥ 100) & biên bản Go/No-Go đã ký | Phase D (D.1) | `[ ]` |
| Đã chuyển tên miền riêng, tắt `*.workers.dev`, bật Workers Paid (\$5/tháng) | Phase D (D.2) | `[ ]` |
| ≥ 80% VĐV kết nối theo 4 đợt xong trước khai mạc; 48h đầu ổn định | Phase D (D.3) | `[ ]` |
