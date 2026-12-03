# Nhật ký vận hành & Nghiệm thu Pilot — Tháng 12/2026

Tài liệu ghi nhận chuẩn hoá toàn bộ quá trình triển khai lên môi trường thật (`T5.0`), chạy giải thử nghiệm 7 ngày + 72 giờ ân hạn (`T5.6`–`T5.10`), đối soát hiệu chỉnh luật (`T5.8`) và biên bản quyết định **Go / No-Go** (`T5.11`) theo [21 — Roadmap Bước 5](../21-roadmap-buoc-5-pilot-va-go-live.md) và [22 — Runbook vận hành](../22-runbook-van-hanh.md).

> [!CAUTION]
> **QUY TẮC BẢO MẬT & ẨN DANH BẮT BUỘC (`rule 07`, `docs/21 §3.3–3.5`):**
> 1. **Tuyệt đối KHÔNG ghi dữ liệu cá nhân** vào tệp này: không họ tên thật, không địa chỉ email cá nhân, không số điện thoại, không `strava_athlete_id`, không mã hoạt động thật gắn với cá nhân, không ảnh chụp bản đồ tuyến đường.
> 2. Vận động viên tham gia thử nghiệm chỉ được ghi bằng mã ẩn danh **`P01` … `P10`**; người vận hành ghi bằng mã vai trò **`ADM-01`**, **`ADM-02`**, **`DEV-01`**, **`OWN-01`**. Bảng ánh xạ mã ↔ người thật do BTC lưu riêng **bên ngoài kho mã nguồn**.
> 3. **Tuyệt đối KHÔNG ghi giá trị khoá bí mật (secret/token/passphrase/cookie)** dưới mọi hình thức. Mọi lần cập nhật tệp này phải qua kiểm tra tự động `pnpm run check:secrets` xanh trước khi commit.

---

## 1. Nhật ký thao tác tay trên Production trước Pilot (`T5.0`, `docs/21 §3.3`)

| # | Hạng mục triển khai | Thời điểm (UTC+7) | Người thực hiện | Lệnh / Thao tác đã chạy (đã che tham số nhạy cảm) | Kết quả xác minh | Trạng thái |
|---:|---|---|:---:|---|---|:---:|
| 1 | Bật bảo vệ nhánh `main` & cổng duyệt `production-migrations` | `_(điền)_` | `OWN-01` | GitHub Settings → Branches (`main`: require status checks) & Environments (`production-migrations`: Required reviewers) | PR thử nghiệm chặn gộp khi thiếu CI; job `migrate` dừng chờ duyệt tay | `[ ]` |
| 2 | Xoay vòng & nạp đầy đủ Worker Secrets + GitHub Secrets | `_(điền)_` | `OWN-01` / `DEV-01` | Roll Client Secret trên Strava App `302438` & token CI `uprace-ci`; đặt `STRAVA_CLIENT_SECRET`, `ATHLETE_HASH_KEY` *(32B cố định, khác `TOKEN_ENC_KEY`)*, `STRAVA_WEBHOOK_PATH_SECRET`, `OPS_TOKEN` qua `wrangler secret put`; đặt `OPS_TOKEN`, `BACKUP_PASSPHRASE` trên GitHub Actions; lưu vào trình quản lý mật khẩu & xoá hẳn tệp tạm `~/clb-race-PROD-secrets.txt` | Danh sách `wrangler secret list` đủ tên biến; tệp tạm trên máy cục bộ không còn tồn tại | `[ ]` |
| 3 | Deploy `main` & áp dụng migration `0002` → `0007` trên D1 remote | `_(điền)_` | `DEV-01` + `OWN-01` | Chạy workflow `Deploy` trên `main` → duyệt cổng `production-migrations` áp `0002`..`0007` → tạo DO `LeaderboardRoom` & 3 Cron (`*/5 * * * *`, `0 */3 * * *`, `0 17 * * *`); kiểm tra `curl -i -X POST https://<prod-host>/webhooks/strava` | Job `migrate` & `deploy` xanh; đường dẫn webhook không kèm secret trả đúng `404` | `[ ]` |
| 4 | Đăng ký Strava Webhook trên ứng dụng prod (`302438`) | 2026-12-03 *(subscription `393879`; PR #39 deploy run `47042615731`; 2 sự kiện `activity/update` thật đạt `done`)* | `DEV-01` | Nạp biến môi trường ẩn → `STRAVA_CLIENT_ID=302438 pnpm strava:webhook -- create` → cập nhật `vars.STRAVA_SUBSCRIPTION_ID` trong `wrangler.jsonc` → PR & deploy ngay | `pnpm strava:webhook -- list` trả về đúng 1 subscription khớp `STRAVA_SUBSCRIPTION_ID` | `[x]` |
| 5 | Cấp quyền Quản trị viên cho ≥ 2 tài khoản độc lập (`BR-20`) | _(điền)_ *(tạm bỏ qua 2026-12-03; prod có 1 admin)* | `DEV-01` | `ADM-01` và `ADM-02` đăng nhập Strava lần đầu → chạy `pnpm user:role -- --athlete <REDACTED> --role admin --remote` cho từng người | Cả `ADM-01` và `ADM-02` mở được `/admin/events`, thấy dải sức khoẻ hệ thống | `[ ]` |
| 6 | Gỡ công bố sự kiện thử cũ `pilot-dec-2026` (`BR-21`) | `_(điền)_` | `ADM-01` | Vào **Quản lý sự kiện** → dòng `pilot-dec-2026` → bấm **Gỡ công bố** *(giữ nguyên bản ghi nháp, tuyệt đối không xoá)* | `pilot-dec-2026` chuyển về tab **Bản nháp**, ẩn khỏi danh sách sự kiện thành viên | `[ ]` |
| 7 | Kiểm chứng cảnh báo `ops-ping` & sao lưu mã hoá `d1-backup` | 2026-12-03 11:53–11:55 *(một phần: xanh `200` run `47038502818`; backup run `47038678571` + `backup:rehearsal` đạt; **chưa** thử đỏ `503`, chưa giải mã artifact prod)* | `DEV-01` | Bấm `workflow_dispatch` trên `Ops health ping` (xác nhận `200`, thử ngưỡng thấp xác nhận báo đỏ `503` gửi email) & `D1 encrypted backup` + chạy `pnpm run backup:rehearsal` | `ops-ping` gửi email đúng mã kiểm tra; artifact `.sql.enc` + `.sha256` giữ 14 ngày; giải mã + nạp lại đạt **~3,8 giây** | `[ ]` |
| 8 | Diễn tập 3 tình huống Runbook (`docs/22 §3`) cho Admin BTC | `_(điền)_` | `ADM-01` + `ADM-02` | Tự thao tác trên sự kiện nháp/thử: (A) Đối soát & Đối chiếu Strava, (B) Chặn nhầm → Gỡ chặn & Kháng nghị 2 Admin, (C) Chốt giải → Mở khoá giải | Admin không cần hỏi Dev, hoàn tất đúng 3 tình huống theo Runbook | `[ ]` |
| 9 | Smoke test tổng thể & theo dõi log 1 giờ đầu | 2026-12-03 *(một phần: log 5 phút không lỗi, webhook `update` đạt `done`; chưa đủ 60 phút, chưa tải bài mới)* | `DEV-01` + `ADM-01` | Đăng nhập, đồng ý consent, tải buổi chạy thử, kiểm tra WebSocket **Trực tiếp** & `pnpm exec wrangler tail` trong 60 phút | `0` lỗi 5xx, `0` lỗi DO, hoạt động thử lên BXH < 1 phút | `[ ]` |
| 10 | Gửi email xác nhận điều khoản & xin nâng hạn mức tới Strava | _(điền)_ *(tạm bỏ qua 2026-12-03; chưa gửi)* | `OWN-01` | Gửi bản tiếng Anh hoàn chỉnh tại [docs/05 §7.1](../05-tich-hop-strava.md) tới `developers@strava.com` (4 câu hỏi + xin capacity `10` ngay và `~100` cho go-live) | Đã gửi thành công; ghi nhận ngày gửi vào `docs/05 §7.1` và Mục 7 bên dưới | `[ ]` |

---

## 2. Thiết lập sự kiện Pilot, Cơ cấu VĐV ẩn danh & 15 Kịch bản thử (`T5.6`)

### 2.1 Thông số cấu hình sự kiện Pilot tạo qua giao diện (`/admin/events/new`)

| Thuộc tính cấu hình | Giá trị thiết lập chuẩn (`docs/21 §5 T5.6 & §8 ý 1–2`) | Xác nhận trên Prod |
|---|---|:---:|
| Phương thức khởi tạo | Tạo hoàn toàn trên giao diện **Quản lý sự kiện → Tạo sự kiện** (không dùng script CLI) | `[ ]` |
| Thời lượng & Ân hạn | `7 ngày` thi đấu chính thức + `grace_hours = 72` giờ ân hạn đồng bộ; múi giờ `Asia/Ho_Chi_Minh` | `[ ]` |
| Bảng thi đấu & Đội | Bảng cá nhân + Bảng đồng đội (`2 đội`), **Hạn khoá đổi đội (23:59, tuỳ chọn)** (`team_lock_at`) = cuối Ngày 2 | `[ ]` |
| Bộ luật chấm điểm | Mặc định chuẩn UpRace (`Khôi phục mặc định UpRace` ở tab **Cấu hình luật**) | `[ ]` |
| Chế độ quyền riêng tư | `leaderboard.visibility = "members"` · `activity_log.visibility = "off"` *(chuyển ngay sang `self_only` nếu Strava yêu cầu giữa chừng)* | `[ ]` |
| Phiên bản Consent | `CONSENT_VERSION` hiện hành khớp toàn văn trang `/privacy` đã được BTC duyệt | `[ ]` |

### 2.2 Cơ cấu nhóm VĐV Pilot ẩn danh `P01 … P10` (`docs/21 §8 ý 3`)

*(Không điền tên thật hay mã định danh Strava. Nếu Pilot chạy từ 5–8 người, đánh dấu `Không dùng` ở các dòng cuối nhưng vẫn phải phủ đủ toàn bộ tiêu chí thiết bị, giới tính và hành vi dưới đây).*

| Mã ẩn danh | Giới tính (`M`/`F`) | Nhóm thiết bị chính | Đặc điểm hồ sơ cần phủ theo `§8 ý 3` | Đội phân công | Đã kết nối & Backfill xong trước khai mạc |
|:---:|:---:|---|---|:---:|:---:|
| `P01` | `M` | Đồng hồ Garmin / Coros | Nhóm chạy tốc độ cao (có bài pace `< 4:00/km`), chạy đều hằng ngày | Đội 1 | `[ ]` |
| `P02` | `F` | Apple Watch | Nữ chạy ngoài trời thường xuyên, kiểm tra mốc hoàn thành Nữ | Đội 1 | `[ ]` |
| `P03` | `M` | Đồng hồ + App điện thoại | Có buổi đeo đồng hồ song song bật app điện thoại (kiểm `BR-08` dedupe) | Đội 2 | `[ ]` |
| `P04` | `F` | Chỉ dùng App điện thoại | Ghi GPS trực tiếp bằng điện thoại (không có đồng hồ đeo tay) | Đội 2 | `[ ]` |
| `P05` | `M` | Máy chạy bộ / Indoor | Thường xuyên chạy máy chạy bộ trong nhà (`trainer = 1` / `VirtualRun`) | Đội 1 | `[ ]` |
| `P06` | `F` | Đồng hồ Garmin / Coros | Luôn đặt chế độ riêng tư **“Only me”** trên Strava (`BR-16`) | Đội 2 | `[ ]` |
| `P07` | `M` | Đồng hồ Garmin / Coros | Đã có sẵn hoạt động hợp lệ sau giờ mở màn trước khi bấm **Tham gia sự kiện** (kiểm `count_before_join` / backfill giữa giải) | Đội 1 | `[ ]` |
| `P08` | `F` | Apple Watch / Điện thoại | Chạy khung giờ khuya qua nửa đêm (`23:40` → `00:20`) & chạy Chủ nhật `×2` | Đội 2 | `[ ]` |
| `P09` | `M` | Tài khoản thử BTC #1 | Dùng diễn tập **Chặn VĐV → Gửi kháng nghị → Admin thứ 2 chấp nhận** (`BR-20`, kịch bản `#11`) | Đội 1 | `[ ]` |
| `P10` | `F` | Tài khoản thử BTC #2 | Dùng diễn tập **Ngắt kết nối đăng nhập lại** (`#12`) và **Admin xoá tài khoản theo yêu cầu** cuối Pilot (`#14`) | Đội 2 | `[ ]` |

### 2.3 Bảng phân công & Kết quả 15 kịch bản thử có chủ đích (`T5.6`)

| # | Kịch bản thử nghiệm | Mã phụ trách | Ngày dự kiến | Kỳ vọng chuẩn | Kết quả thực tế ghi nhận | Trạng thái (`Đạt` / `Lỗi #issue`) |
|---:|---|:---:|:---:|---|---|:---:|
| 1 | Chạy ngoài trời bằng đồng hồ chuyên dụng (Garmin/Coros/Apple Watch) | `P01` | Ngày 1 | Trạng thái `valid` < 1 phút sau khi đồng bộ Strava; 2 trình duyệt mở BXH tự nhảy số không cần tải lại trang | `_(điền)_` | `[ ]` |
| 2 | Cùng một buổi chạy ghi đồng thời cả đồng hồ lẫn app điện thoại | `P03` | Ngày 2 | Chỉ tính điểm 1 bài duy nhất, tự động ưu tiên giữ bài từ đồng hồ chuyên dụng (`BR-08`, bài kia gắn `DUPLICATE_OF`) | `_(điền)_` | `[ ]` |
| 3 | Tự tạo một hoạt động nhập tay (`Manual Entry`) trên Strava | `P04` | Ngày 2 | Tự động bị loại (`rejected`) với mã lý do `MANUAL`, `0 km` hợp lệ | `_(điền)_` | `[ ]` |
| 4 | Tạo bài `Ride` rồi đổi môn `Ride → Run` (hoặc `Run → Ride → Run`) trên Strava | `P09` | Ngày 3 | Phát hiện chỉnh sửa môn `RETYPED` → `rejected`, điểm nghi vấn VĐV tăng trong tab **Giám sát nghi vấn** | `_(điền)_` | `[ ]` |
| 5 | Lưu buổi chạy đặt quyền riêng tư **“Only me”** trên Strava | `P06` | Ngày 2 | Vẫn tính đủ 100% km hợp lệ & ngày chạy; thành viên khác tuyệt đối không thấy chi tiết hoạt động (`BR-16`) | `_(điền)_` | `[ ]` |
| 6 | Xoá một buổi chạy đã được tính điểm trực tiếp trên ứng dụng Strava | `P02` | Ngày 4 | Nhận webhook `delete`, hoạt động bị xoá mềm, km tự động trừ khỏi tiến độ cá nhân và BXH | `_(điền)_` | `[ ]` |
| 7 | Chạy vắt qua nửa đêm (bắt đầu lúc `23:40`, kết thúc sau `00:00`) | `P08` | Ngày 3 | Ngày tính điểm `local_date` xác định đúng theo thời điểm **bắt đầu** theo múi giờ sự kiện (`Asia/Ho_Chi_Minh`) | `_(điền)_` | `[ ]` |
| 8 | Chạy hợp lệ vào ngày Chủ nhật (có cấu hình hệ số nhân `×2`) | `P01`, `P08` | Chủ nhật | Gắn nhãn thông tin `MULTIPLIER`, cột `Km điểm` gấp đôi `Km thực hợp lệ` | `_(điền)_` | `[ ]` |
| 9 | Chạy trên máy chạy bộ trong nhà (`Treadmill` / `trainer = 1`) | `P05` | Ngày 3 | Chấm đúng theo cờ cấu hình `Cho phép chạy máy / hoạt động trong nhà` (`allow_trainer`) của sự kiện | `_(điền)_` | `[ ]` |
| 10 | Đổi đội trước hạn `team_lock_at`; thử đổi đội một lần nữa sau khi khoá | `P02` | Ngày 2 & Ngày 3 | Trước hạn: đổi thành công; sau hạn: giao diện khoá và API từ chối với mã `TEAM_LOCKED` | `_(điền)_` | `[ ]` |
| 11 | `ADM-01` chặn tài khoản thử → gửi kháng nghị → `ADM-01` thử duyệt (bị chặn) → `ADM-02` chấp nhận | `P09` (`ADM-01`, `ADM-02`) | Ngày 4 | Khi bị chặn: biến khỏi hạng cá nhân, km đội giảm tương ứng; `ADM-01` bị khoá nút xử lý (`BR-20`); `ADM-02` bấm **Chấp nhận & Gỡ chặn** → khôi phục đúng hạng cũ | `_(điền)_` | `[ ]` |
| 12 | Thu hồi quyền ứng dụng từ cài đặt Strava rồi đăng nhập kết nối lại | `P10` | Ngày 5 | Khi thu hồi: xoá sạch dữ liệu Strava & ẩn danh `users`; khi đăng nhập lại: khớp qua HMAC nối lại đúng `users.id` cũ và tự backfill lại hoạt động | `_(điền)_` | `[ ]` |
| 13 | Bấm nút **“Đồng bộ lại 7 ngày”** 2 lần liên tiếp trong vòng < 10 phút | `P04` | Ngày 5 | Lần 1 xếp hàng thành công; lần 2 bị chặn `429 RESYNC_TOO_SOON` kèm thời gian chờ | `_(điền)_` | `[ ]` |
| 14 | Admin thực hiện **“Xoá tài khoản”** tài khoản thử theo yêu cầu (nhập lý do ≥ 10 ký tự) | `P10` (`ADM-01`) | Ngày 7 | Token & hoạt động Strava bị xoá cứng, phiên đăng nhập huỷ, tên thật biến khỏi BXH, `audit_logs` ghi đầy đủ Admin thực hiện + lý do (`delete_account`) | `_(điền)_` | `[ ]` |
| 15 | Giả lập hoạt động lỡ webhook → chờ chu kỳ tiến trình đối soát `0 */3 * * *` | `P07` + `DEV-01` | Ngày 6 | Không bấm đồng bộ tay; hoạt động bị lỡ tự động được kéo về và cộng điểm lên BXH sau **≤ 3 giờ** | `_(điền)_` | `[ ]` |

---

## 3. Nhật ký vận hành 10 ngày (`Ngày 1..7` thi đấu + `Ngày 8..10` ân hạn 72h — `T5.7`)

### 3.1 Bảng chỉ số theo dõi hằng ngày (`docs/21 §3.4`)

- **Cách đo độ trễ Webhook → BXH:** hiệu số từ `webhook_events.received_at` tới `activity_results.evaluated_at` (+ ≤ 2 giây debounce `LeaderboardRoom`), tính trung vị `p50` và phân vị `p95` trong ngày (chỉ tiêu: **`p95 < 2 phút`**).
- **Cách lấy hạn mức hạ tầng:** ô **Hạn mức Strava** trên đầu trang sự kiện + trang thống kê Cloudflare Dashboard (D1 rows read/write, Durable Objects requests, Workers Logs).

| Mốc Pilot | Ngày lịch | Giai đoạn | Admin trực | Phút xử lý (`≤ 15p`) | Hoạt động mới | `review` / `rejected` | Độ trễ Webhook → BXH (`p50` / `p95`) | Quota Strava đỉnh (`15p` / `ngày`) | D1 rows (`read` / `write`) | DO requests | Lỗi Workers Logs / `ops-ping` | Sự cố & Quyết định BTC |
|---|---|:---:|:---:|---:|---:|---:|---|---|---|---|---|---|
| **Ngày 1** | `2026-12-__` | `running` | `ADM-01` | `_ p` | `_` | `_ / _` | `_s / _s` | `_/200 · _/2000` | `_ / _` | `_` | `_` | `_(điền)_` |
| **Ngày 2** | `2026-12-__` | `running` *(khoá đội 23:59)* | `ADM-02` | `_ p` | `_` | `_ / _` | `_s / _s` | `_/200 · _/2000` | `_ / _` | `_` | `_` | `_(điền)_` |
| **Ngày 3** | `2026-12-__` | `running` | `ADM-01` | `_ p` | `_` | `_ / _` | `_s / _s` | `_/200 · _/2000` | `_ / _` | `_` | `_` | `_(điền)_` |
| **Ngày 4** | `2026-12-__` | `running` | `ADM-02` | `_ p` | `_` | `_ / _` | `_s / _s` | `_/200 · _/2000` | `_ / _` | `_` | `_` | `_(điền)_` |
| **Ngày 5** | `2026-12-__` | `running` | `ADM-01` | `_ p` | `_` | `_ / _` | `_s / _s` | `_/200 · _/2000` | `_ / _` | `_` | `_` | `_(điền)_` |
| **Ngày 6** | `2026-12-__` | `running` *(cao điểm cuối tuần)* | `ADM-02` | `_ p` | `_` | `_ / _` | `_s / _s` | `_/200 · _/2000` | `_ / _` | `_` | `_` | `_(điền)_` |
| **Ngày 7** | `2026-12-__` | `running` *(kết thúc 23:59)* | `ADM-01` | `_ p` | `_` | `_ / _` | `_s / _s` | `_/200 · _/2000` | `_ / _` | `_` | `_` | `_(điền)_` |
| **Ngày 8** | `2026-12-__` | `grace` *(Ân hạn 0–24h)* | `ADM-02` | `_ p` | `_` | `_ / _` | `_s / _s` | `_/200 · _/2000` | `_ / _` | `_` | `_` | Kiểm cron tự chuyển `running → grace` đúng 00:00; đối soát lần 1 |
| **Ngày 9** | `2026-12-__` | `grace` *(Ân hạn 24–48h)* | `ADM-01` | `_ p` | `_` | `_ / _` | `_s / _s` | `_/200 · _/2000` | `_ / _` | `_` | `_` | Nhắc VĐV đối chiếu **Km trên Strava** với **Km được tính** |
| **Ngày 10** | `2026-12-__` | `grace → awaiting_finalize` *(48–72h)* | `ADM-02` | `_ p` | `_` | `_ / _` | `_s / _s` | `_/200 · _/2000` | `_ / _` | `_` | `_` | Kiểm tự chuyển `awaiting_finalize` cuối giờ 72; dọn sạch hàng chờ duyệt = 0 |
| **Tổng / Đỉnh** | — | **10 ngày** | `ADM-01`, `ADM-02` | **TB: `_ p`** | **Tổng: `_`** | **`_ / _`** | **`p95` đỉnh: `_s`** | **Đỉnh ngày: `_%`** | **Đỉnh: `_ / _`** | **Đỉnh: `_`** | **Tổng P0: `0`** | *(Nếu tổng < 30 hoạt động sau Ngày 7, cân nhắc kéo dài 3–4 ngày theo `§8 ý 1`)* |

### 3.2 Ghi chú sự kiện nổi bật theo ngày (nếu phát sinh)
- **Chuyển trạng thái tự động (`running → grace → awaiting_finalize`):** `_(ghi giờ cron thực tế chuyển trạng thái và độ lệch giây so với mốc cấu hình)_`
- **Kiểm chứng `BR-15` sau khi bấm Chốt giải:** `_(ghi kết quả khi thử đồng bộ thêm 1 hoạt động sau thời điểm chốt: BXH đứng yên 100%, không cộng thêm km)_`

---

## 4. Mẫu báo lỗi dành cho VĐV (`§8 ý 9`) & Sổ theo dõi lỗi Pilot (`T5.10`)

### 4.1 Mẫu tin nhắn báo lỗi chuẩn gửi trong nhóm chat kín của Pilot
*(BTC ghim mẫu này lên đầu nhóm chat Pilot. Nhắc kỹ VĐV: **chỉ chụp màn hình dữ liệu của chính mình**, tuyệt đối không chụp ảnh chứa danh sách hoặc thông tin của thành viên khác).*

```text
[BÁO LỖI PILOT CLB RACE]
1. Mã VĐV của tôi (P01..P10): P__
2. Thời điểm gặp lỗi (ngày & giờ): 2026-12-__ lúc __:__
3. Mã hoạt động của chính tôi (xem dạng #123... trong Nhật ký của tôi, nếu có): #________
4. Thiết bị chạy & trình duyệt đang mở (VD: Garmin 255 / iPhone Safari): ________
5. Mô tả ngắn gọn hiện tượng (kỳ vọng gì vs màn hình hiện gì): ________
6. Ảnh chụp màn hình phần của chính tôi: (đính kèm nếu cần)
```

### 4.2 Bảng phân loại & Xử lý lỗi phát hiện trong Pilot (`P0 / P1 / P2` — `docs/21 §8 ý 8`)
*(Không ghi tên VĐV hay dữ liệu cá nhân vào cột mô tả hoặc lên GitHub Issue).*

| Mã lỗi / Issue | Ngày phát hiện | Mức độ (`P0`/`P1`/`P2`) | Mô tả kỹ thuật phi cá nhân | Nhánh PR sửa (`fix/t5-10-*`) | Tên ca kiểm thử hồi quy (có mã `BR-*` / mã lý do) | Đã chạy `Chấm lại toàn giải`? | Trạng thái |
|---|---|:---:|---|---|---|:---:|:---:|
| *(Trống nếu không phát sinh)* | `—` | `—` | `—` | `—` | `—` | `—` | `—` |

---

## 5. Khảo sát ẩn danh VĐV, Khảo sát Admin BTC & Tổng kết Retro (`T5.9`)

### 5.1 Bộ 7 câu hỏi khảo sát ẩn danh dành cho VĐV Pilot (`docs/21 §5 T5.9`)
*(Thu thập qua biểu mẫu ẩn danh không thu email/tên sau khi chốt giải Pilot; mục tiêu tỷ lệ phản hồi **`≥ 70%`**).*

1. **Kết nối & Tham gia:** Việc kết nối tài khoản Strava, đọc bảng đồng ý chia sẻ số liệu và đăng ký vào đội thi đấu có dễ dàng với bạn không? *(Thang 1 = Rất khó → 5 = Rất dễ)*
2. **Độ khớp quãng đường:** Con số **“Km được tính”** và **“Km trên Strava cùng môn trong thời gian giải”** trên trang **Tiến độ của tôi** có khớp và minh bạch với nhật ký Strava của bạn không? *(Lựa chọn: Khớp 100% / Có chênh lệch nhưng giải thích đúng lý do / Có chênh lệch chưa rõ lý do)*
3. **Tốc độ cập nhật:** Sau khi bạn lưu buổi chạy lên Strava, tốc độ cập nhật thứ hạng trên **Bảng xếp hạng** có đủ nhanh như kỳ vọng không? *(Thang 1 = Quá chậm → 5 = Rất nhanh)*
4. **Kiểm chứng quyền riêng tư (câu hỏi kiểm toán quan trọng):** Trong suốt giải thử, bạn có vô tình nhìn thấy bất kỳ thông tin riêng tư nào **không nên thấy** của thành viên khác (như bản đồ đường chạy, giờ bắt đầu chạy, nhịp tim, tên buổi chạy, hoặc chi tiết bài đặt chế độ *Only Me*) không? *(Lựa chọn: Tuyệt đối không thấy / Có thấy — vui lòng mô tả vị trí màn hình để xử lý khẩn cấp)*
5. **Độ rõ ràng của mã lý do:** Khi có buổi chạy bị loại, trùng lặp thiết bị hoặc chờ duyệt, lời giải thích tiếng Việt trong **Nhật ký của tôi** và trang **Hướng dẫn & FAQ** (`/help`) có dễ hiểu không? *(Thang 1 = Khó hiểu → 5 = Rất rõ ràng / Chưa có bài nào bị loại)*
6. **Bất tiện / Lỗi gặp phải:** Bạn có gặp lỗi giao diện trên điện thoại, lỗi đăng nhập lại hay thao tác nào gây bối rối trong 7 ngày qua không? *(Câu trả lời ngắn tự do)*
7. **Mức độ sẵn sàng mở rộng:** Bạn có ủng hộ và sẵn sàng giới thiệu ứng dụng này để tổ chức giải chính thức cho toàn CLB (~100 thành viên) không? *(Thang 1 = Chưa nên mở → 5 = Hoàn toàn ủng hộ)*

#### Bảng tổng hợp kết quả khảo sát VĐV (`_ / _ VĐV phản hồi = _%`)

| Câu hỏi | Chỉ số tổng hợp / Điểm trung bình | Ghi chú phản hồi đáng chú ý (đã ẩn danh) |
|---|---|---|
| Câu 1 — Độ dễ kết nối & tham gia | `_/5.0` | `_(điền)_` |
| Câu 2 — Độ khớp km với Strava | `_%` khớp hoặc hiểu rõ lý do | `_(điền)_` |
| Câu 3 — Tốc độ cập nhật BXH | `_/5.0` | `_(điền)_` |
| Câu 4 — Không lộ dữ liệu người khác | `_%` trả lời *Tuyệt đối không thấy* *(bắt buộc 100%)* | `_(điền)_` |
| Câu 5 — Độ dễ hiểu của mã lý do | `_/5.0` | `_(điền)_` |
| Câu 6 — Lỗi / bất tiện trên thiết bị | `_` góp ý giao diện (`P2`) | `_(điền)_` |
| Câu 7 — Ủng hộ mở rộng toàn CLB | `_/5.0` (`_%` chọn mức 4–5) | `_(điền)_` |

### 5.2 Bộ câu hỏi khảo sát dành cho Admin BTC (`ADM-01`, `ADM-02`)

| # | Câu hỏi đánh giá thực tế vận hành | Phản hồi của `ADM-01` | Phản hồi của `ADM-02` |
|---:|---|---|---|
| 1 | Trung bình mỗi ngày bạn mất bao nhiêu phút để kiểm tra sức khoẻ, duyệt bài và xem nghi vấn? *(Chỉ tiêu `≤ 15 phút`)* | `_ phút/ngày` | `_ phút/ngày` |
| 2 | Thao tác nào trên trang quản trị sự kiện hoặc hướng dẫn nào trong [Runbook `docs/22`](../22-runbook-van-hanh.md) còn khó tìm hoặc dễ nhầm lẫn? | `_(điền)_` | `_(điền)_` |
| 3 | Hộp thoại cảnh báo **Việc này sẽ xảy ra** và quy định nhập lý do `≥ 10 ký tự` (kèm các nút gợi ý nhanh) có gây phiền hà khi duyệt bài không? | `_(điền)_` | `_(điền)_` |
| 4 | Tab **Đối soát** và quy tắc 2 Admin độc lập khi xử lý kháng nghị (`BR-20`) có giúp giải trình thuyết phục hơn trước VĐV không? | `_(điền)_` | `_(điền)_` |
| 5 | Cần điều chỉnh gợi ý lý do mẫu hoặc quy trình phân ca trực thế nào khi tăng quy mô lên ~100 VĐV? | `_(điền)_` | `_(điền)_` |

### 5.3 Bảng nghiệm thu 8 chỉ tiêu thành công Pilot (`docs/21 §8 ý 4`) & Quy đổi tải 100 VĐV

| Mã | Chỉ tiêu thành công đã chốt (`docs/21 §8 ý 4`) | Ngưỡng bắt buộc | Số đo thực tế cuối Pilot | Đạt / Không đạt |
|:---:|---|---|:---:|:---:|
| **(a)** | Độ phủ hoạt động hợp lệ từ Strava sau đối soát 3h | `100%` hoạt động hợp lệ có trong hệ thống sau `≤ 3h` | `_%` | `[ ]` |
| **(b)** | Độ trễ đồng bộ từ lúc Strava đẩy webhook → lên BXH | `p95 < 2 phút` | `p50 = _s · p95 = _s` | `[ ]` |
| **(c)** | Đối soát quãng đường giữa Strava và km hợp lệ từng VĐV | `100%` chênh lệch giải thích được bằng mã lý do (`0` chưa giải thích) | `_%` (`_` dòng chưa giải thích) | `[ ]` |
| **(d)** | Hoạt động hợp lệ bị loại oan sau khi BTC rà soát | `0` hoạt động bị loại oan | `_` hoạt động | `[ ]` |
| **(e)** | Tỷ lệ bài chạy rơi vào hàng chờ duyệt thủ công (`review`) | `≤ 10%` tổng số hoạt động | `_%` (`_ / _` bài) | `[ ]` |
| **(f)** | Sự cố lộ dữ liệu riêng tư & lỗi `P0` còn mở khi chốt giải | `0` sự cố lộ dữ liệu · `0` lỗi `P0` mở | `_` lộ dữ liệu · `_` P0 mở | `[ ]` |
| **(g)** | Đỉnh hạn mức gọi Strava API trong ngày cao nhất của Pilot | `≤ 50%` (`≤ 1.000 / 2.000` call/ngày) | `_%` (`_ / 2.000` call) | `[ ]` |
| **(h)** | Thời gian xử lý công việc quản trị hằng ngày của Admin BTC | `≤ 15 phút / ngày` | Trung bình `_ phút / ngày` | `[ ]` |

#### Bảng quy đổi hạn mức thực đo từ nhóm Pilot (`N = _` VĐV) sang toàn CLB (`100` VĐV)

| Tài nguyên hạ tầng | Đỉnh ngày thực đo ở Pilot (`N = _`) | Dự báo quy đổi tuyến tính cho `100` VĐV | Ngân sách thiết kế ([`docs/03 §5`](../03-kien-truc-ky-thuat.md)) | Kết luận biên an toàn |
|---|---:|---:|---:|---|
| **Strava API (lượt/ngày)** | `_` | `_` | `~1.000` *(trần cứng `2.000/ngày`, `200/15p`)* | `_(điền — kết hợp mở theo đợt 25 VĐV/ngày)_` |
| **Worker requests / ngày** | `_` | `_` | `< 10.000` *(Free `100.000`)* | `_(điền)_` |
| **D1 rows read / ngày** | `_` | `_` | `< 1.000.000` *(Free `5.000.000`)* | `_(điền)_` |
| **D1 rows written / ngày** | `_` | `_` | `< 5.000` *(Free `100.000`)* | `_(điền)_` |
| **Durable Object requests / ngày** | `_` | `_` | `< 20.000` *(Free `100.000`)* | `_(điền)_` |

---

## 6. Đối soát km cuối giải & Hiệu chỉnh ngưỡng luật (`T5.8`)

### 6.1 Bảng tổng hợp đối soát km theo mã VĐV ẩn danh (`GET /api/admin/events/:id/reconciliation`)

| Mã VĐV | Đội | Km Strava (cùng môn, trong khung giờ) | Km hợp lệ (`valid_km`) | Km điểm (`points_km`) | Chênh lệch (`delta_km`) | Phân rã theo mã lý do (`MANUAL`, `TOO_SHORT`, `PACE_*`, `DUPLICATE_OF`, `daily_cap`, `override`…) | Chênh lệch chưa giải thích (`km`) | VĐV đã tự đối chiếu & xác nhận? |
|:---:|:---:|---:|---:|---:|---:|---|---:|:---:|
| `P01` | Đội 1 | `_` | `_` | `_` | `_` | `_` | `0.0` | `[ ]` |
| `P02` | Đội 1 | `_` | `_` | `_` | `_` | `_` | `0.0` | `[ ]` |
| `P03` | Đội 2 | `_` | `_` | `_` | `_` | `_` | `0.0` | `[ ]` |
| `P04` | Đội 2 | `_` | `_` | `_` | `_` | `_` | `0.0` | `[ ]` |
| `P05` | Đội 1 | `_` | `_` | `_` | `_` | `_` | `0.0` | `[ ]` |
| `P06` | Đội 2 | `_` | `_` | `_` | `_` | `_` | `0.0` | `[ ]` |
| `P07` | Đội 1 | `_` | `_` | `_` | `_` | `_` | `0.0` | `[ ]` |
| `P08` | Đội 2 | `_` | `_` | `_` | `_` | `_` | `0.0` | `[ ]` |
| `P09` | Đội 1 | `_` | `_` | `_` | `_` | `_` | `0.0` | `[ ]` |
| `P10` | Đội 2 | *(Đã được Admin xoá & ẩn danh theo Kịch bản #14)* | `0.0` | `0.0` | `0.0` | `—` | `0.0` | `[ ]` |
| **Tổng giải** | — | **`_`** | **`_`** | **`_`** | **`_`** | — | **`0.0` *(bắt buộc)* ** | `[ ]` |

### 6.2 Thống kê tỷ lệ bị BTC lật lại (`override` ngược kết quả máy) theo từng mã lý do
*(Quy tắc `T5.8`: mã nào có tỷ lệ bị BTC lật lại **`> 30%`** chứng tỏ ngưỡng đang bắt nhầm người chạy thật → đề xuất điều chỉnh `DEFAULT_RULES` kèm số liệu và PR cập nhật `docs/06`, `docs/09`, `docs/10`).*

| Mã lý do / Cờ rủi ro | Loại mặc định | Số bài bị máy gắn mã | Số bài BTC lật ngược (`override`) | Tỷ lệ lật (`%`) | Ngưỡng hiện tại | Đề xuất sau Pilot (`Giữ nguyên` hoặc `Đổi sang ngưỡng mới + PR`) |
|---|:---:|---:|---:|---:|---|---|
| `PACE_TOO_FAST` | `rejected` | `_` | `_` | `_%` | `sports.<nhóm>.pace_min_s` | `_(điền)_` |
| `PACE_TOO_SLOW` | `rejected` | `_` | `_` | `_%` | `sports.<nhóm>.pace_max_s` | `_(điền)_` |
| `SPLIT_TOO_FAST` | `review` | `_` | `_` | `_%` | `split_check.fastest_split_pace_s` | `_(điền)_` |
| `MAX_SPEED` | `review` | `_` | `_` | `_%` | `split_check.max_speed_kmh` | `_(điền)_` |
| `CADENCE_ZERO` | `review` | `_` | `_` | `_%` | `anti_cheat.soft.cadence_zero_pct` | `_(điền)_` |
| `PACE_FASTER_THAN_HR` / `HR_REQUIRED` | `review` | `_` | `_` | `_%` | `anti_cheat.soft.hr_floor_*` / `anti_cheat.hr_policy` | `_(điền)_` |
| `NO_WEARABLE` | `review` | `_` | `_` | `_%` | `wearable_required_above_km` | `_(điền)_` |
| `HELD_SUSPECT` | `review` | `_` | `_` | `_%` | `suspicion.watch_at` / `suspect_at` | `_(điền)_` |
| `LATE_SYNC` | `rejected` | `_` | `_` | `_%` | `sync_deadline_hours = 72` | `_(điền)_` |
| `RETYPED` | `rejected` | `_` | `_` | `_%` | `anti_cheat.hard.reject_retyped_from` | `_(điền)_` |

- **Quyết định về cờ `fetch_streams` cho giải chính thức (`"off"` vs `"on_risk"`):** `_(Mặc định giữ "off" để tiết kiệm hạn mức Strava và chỉ xét bật "on_risk" nếu Strava xác nhận bằng văn bản cho phép lưu chỉ số dẫn xuất từ stream)_`.

---

## 7. Biên bản kiểm tra Go-Live & Quyết định Go / No-Go (`T5.11`)

### 7.1 Kiểm tra hoàn tất Checklist Go-Live ([`docs/08 §7`](../08-ke-hoach-trien-khai.md))

| # | Hạng mục kiểm tra trước Go-Live | Trạng thái | Bằng chứng / Ghi chú đối chiếu |
|---:|---|:---:|---|
| 1 | Strava đã nâng `athlete capacity ≥ 100` và phản hồi về use case CLB | `[ ]` | Xem mục 7.2 bên dưới & [docs/05 §7.1](../05-tich-hop-strava.md) |
| 2 | Webhook production hoạt động ổn định, chặn đúng secret đường dẫn & `subscription_id` | `[ ]` | Xác minh qua 10 ngày Pilot |
| 3 | Toàn bộ Secrets production đã lưu an toàn trong trình quản lý mật khẩu (≥ 2 người giữ `TOKEN_ENC_KEY` & `BACKUP_PASSPHRASE`) | `[ ]` | Không còn tệp rời trên máy cá nhân |
| 4 | Tuân thủ nhận diện thương hiệu Strava: nút `"Connect with Strava"`, logo `"Powered by Strava"`, liên kết `"View on Strava"` | `[x]` | Đã tích hợp sẵn và kiểm tra trên giao diện |
| 5 | Trang Chính sách quyền riêng tư (`/privacy`), Hướng dẫn (`/help`) & phiên bản `CONSENT_VERSION` chính thức được BTC phê duyệt | `[ ]` | Văn bản xác nhận của BTC ngày `_(điền)_` |
| 6 | Tóm tắt thể lệ tự động hiển thị trên giao diện khớp 100% với điều lệ giải công bố | `[ ]` | Đã đối chiếu từng dòng với BTC |
| 7 | Tối thiểu 2 Admin BTC độc lập (`ADM-01`, `ADM-02`) đã thuần thục Runbook `docs/22` | `[ ]` | Hoàn thành 10 ngày trực Pilot |
| 8 | Giải Pilot đã **Chốt giải** (`finalized`), xuất lưu trữ CSV & đạt đủ 8 chỉ tiêu mục 5.3 | `[ ]` | Xem bảng mục 5.3 & 6.1 |
| 9 | Cảnh báo tự động `ops-ping` (30 phút/lần) hoạt động chính xác (đã kiểm thử cả xanh lẫn đỏ) | `[ ]` | Workflow `ops-ping.yml` |
| 10 | Sao lưu mã hoá hằng ngày `d1-backup` (giữ 14 ngày) chạy ổn định & đã diễn tập khôi phục thành công | `[ ]` | Workflow `d1-backup.yml` + `backup:rehearsal` (`~3,8s`) |
| 11 | Sẵn sàng chuyển sang **tên miền riêng của CLB** (thay `ltr.uprace.workers.dev`) & bật gói **Workers Paid ($5)** trước đợt mở kết nối 1 | `[ ]` | Quy trình 6 bước tại [docs/22 §6.1](../22-runbook-van-hanh.md) |

### 7.2 Đối chiếu Ma trận Go / No-Go (`docs/21 §8 ý 10`)

- **Ngày nhận phản hồi từ Strava:** `_(điền ngày hoặc ghi "Chưa phản hồi tính đến ngày ...")_`
- **Tóm tắt nội dung phản hồi của Strava:**
  - Về BXH tổng hợp (`leaderboard.visibility`): `_(Đồng ý members / Yêu cầu self_only / Từ chối / Chưa trả lời)_`
  - Về Nhật ký CLB mức tóm tắt (`activity_log.visibility`): `_(Đồng ý summary / Yêu cầu giữ off / Chưa trả lời)_`
  - Về Dashboard tổng quan toàn CLB: `_(Đồng ý / Yêu cầu ẩn / Chưa trả lời)_`
  - Về hạn mức số lượng VĐV (`athlete capacity`): `_(Đã nâng lên ... / Chưa nâng)_`

| Nhánh ma trận (`docs/21 §8 ý 10`) | Điều kiện khớp | Áp dụng cho kỳ này? |
|---|---|:---:|
| **Nhánh 1 — GO ĐẦY ĐỦ** | Strava đồng ý use case + nâng capacity `~100` **VÀ** Pilot đạt toàn bộ chỉ tiêu | `[ ]` |
| **Nhánh 2 — GO HẠN CHẾ (`self_only`)** | Strava đồng ý có điều kiện (chỉ xem hạng của chính mình…) + nâng capacity `~100` **VÀ** Pilot đạt chỉ tiêu → đặt `leaderboard.visibility = "self_only"`, `activity_log.visibility = "off"` | `[ ]` |
| **Nhánh 3 — CHỜ & NHẮC LẠI (21 ngày)** | Pilot đạt chỉ tiêu nhưng Strava chưa trả lời sau 21 ngày → gửi nhắc hỗ trợ, giữ hệ thống ở chế độ `self_only` trong phạm vi capacity hiện có, **chưa** mở 100 người *(tuyệt đối không lách bằng nhiều app Strava)* | `[ ]` |
| **Nhánh 4 — TẠM DỪNG SỬA LỖI (Pilot lần 2)** | Pilot **không đạt** chỉ tiêu cốt lõi `(c)` đối soát km, `(d)` loại oan, hoặc `(f)` bảo mật dữ liệu → sửa triệt để rồi chạy lại Pilot | `[ ]` |
| **Nhánh 5 — NO-GO VỚI STRAVA (Chuyển Phương án B)** | Strava từ chối use case hoặc từ chối nâng capacity → kích hoạt Phương án B qua `ActivitySource` (nhập tệp GPX/FIT, Garmin Connect Developer Program, hoặc công cụ sự kiện UpRace) | `[ ]` |

### 7.3 Biên bản xác nhận quyết định cuối cùng

- **Quyết định chốt:** `[ ] GO ĐẦY ĐỦ` · `[ ] GO HẠN CHẾ (self_only)` · `[ ] TẠM CHỜ STRAVA` · `[ ] NO-GO (Phương án B)`
- **Cấu hình hiển thị áp dụng cho giải chính thức:**
  - `leaderboard.visibility` = `"________"` (`members` | `self_only`)
  - `activity_log.visibility` = `"________"` (`off` | `summary`)
  - `CONSENT_VERSION` = `____`
- **Lịch mở kết nối theo đợt (nếu Go):** Bắt đầu từ ngày `2026-__-__` (trước ngày khai mạc `____-__-__` tối thiểu 7 ngày), tốc độ `~25 VĐV / ngày`.
- **Xác nhận phê duyệt (ghi mã vai trò & ngày xác nhận; bản ký tên thật lưu hồ sơ nội bộ CLB):**
  - **Đại diện Ban Tổ Chức CLB (`ADM-01`):** Đã xác nhận ngày `____-__-__`
  - **Quản trị viên đối soát độc lập (`ADM-02`):** Đã xác nhận ngày `____-__-__`
  - **Chủ dự án / Phụ trách kỹ thuật (`OWN-01` / `DEV-01`):** Đã xác nhận ngày `____-__-__`
