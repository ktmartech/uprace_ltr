# 22 — Runbook vận hành & xử lý sự cố (CLB Race)

Tài liệu hướng dẫn thực hành hằng ngày, chốt giải và xử lý sự cố dành cho **Quản trị viên Ban Tổ Chức (Admin BTC)** — không yêu cầu biết lập trình. Các thao tác dòng lệnh hoặc cấu hình hạ tầng chỉ xuất hiện trong hộp **Dành cho kỹ thuật viên / Dev trực** ở những mục bắt buộc.

Tham chiếu liên quan: [05 — Tích hợp Strava](05-tich-hop-strava.md) · [08 §7–8 — Kế hoạch triển khai](08-ke-hoach-trien-khai.md) · [10 — Giám sát & chặn VĐV](10-giam-sat-va-chan-user.md) · [12 — Quản lý sự kiện](12-quan-ly-su-kien.md) · [15 — Phê duyệt & nhật ký quyết định](15-phe-duyet-ly-do-va-nhat-ky-quyet-dinh.md) · [21 — Roadmap Bước 5](21-roadmap-buoc-5-pilot-va-go-live.md).

> [!IMPORTANT]
> **6 nguyên tắc bất biến mọi Admin BTC cần nhớ:**
> 1. **Quyền riêng tư:** Thành viên khác chỉ thấy chỉ số tổng hợp. Khi Admin mở xem bản đồ/nhịp tim của hoạt động riêng tư của VĐV, hệ thống tự động lưu vết `view_private_activity` vào nhật ký.
> 2. **Sổ cái bất biến (`audit_logs`):** Mọi quyết định quản trị đều được ghi nhật ký vĩnh viễn (chỉ thêm mới, không bao giờ sửa hay xoá được).
> 3. **Lý do bắt buộc ≥ 10 ký tự:** Mọi thao tác phê duyệt (duyệt/loại bài, xoá cờ 14 ngày, chặn/gỡ chặn, xử lý kháng nghị, chấm lại toàn giải, chốt/mở khoá giải, khoá/mở khoá/kết thúc sớm sự kiện) đều mở hộp thoại nêu rõ **Việc này sẽ xảy ra** và bắt buộc nhập lý do tối thiểu **10 ký tự**.
> 4. **Không bao giờ xoá sự kiện (`BR-21`):** Hệ thống không có nút xoá sự kiện. Nếu tạo nhầm hoặc muốn ẩn bản nháp/sự kiện chưa diễn ra, dùng nút **Gỡ công bố** hoặc **Khoá sự kiện**.
> 5. **Ghi đè của BTC luôn được tôn trọng (`BR-14`):** Khi hệ thống chấm lại tự động hằng đêm hoặc khi bấm **Chấm lại toàn giải**, các bài đã được Admin **Duyệt hợp lệ** hoặc **Từ chối** thủ công luôn giữ nguyên kết quả ghi đè.
> 6. **Máy không bao giờ tự chặn VĐV:** Hệ thống chỉ tính điểm rủi ro và gợi ý cờ nghi vấn; chỉ con người (Admin BTC) mới có quyền **Chặn VĐV**, và đơn kháng nghị bắt buộc do **một Admin thứ hai độc lập** xét duyệt (`BR-20`).

---

## 1. Công việc trực hằng ngày (≤ 15 phút / ngày)

Mỗi ngày trong thời gian giải đang diễn ra hoặc đang ân hạn, Admin trực thực hiện 5 bước theo đúng thứ tự sau:

### Bước 1 — Mở bảng điều hành sự kiện (1 phút)
1. Đăng nhập bằng tài khoản Strava đã được cấp quyền Quản trị viên.
2. Bấm mục **Quản lý sự kiện** trên thanh điều hướng đầu trang (trên điện thoại: bấm tab **Quản trị** ở thanh dưới cùng).
3. Quan sát cột **Việc chờ xử lý** của sự kiện đang chạy: nếu có việc cần làm, hệ thống hiện huy hiệu vàng dạng `X việc chờ` kèm dòng chi tiết `A duyệt · B nghi vấn · C kháng nghị`. Bấm trực tiếp vào huy hiệu vàng (hoặc bấm vào tên sự kiện) để mở trang quản trị sự kiện.

### Bước 2 — Đọc nhanh 4 ô “Chỉ số sức khoẻ vận hành hệ thống” (1 phút)
Ngay đầu trang quản trị sự kiện (dữ liệu từ `/api/admin/health`), kiểm tra 4 ô chỉ số:

| Ô chỉ số trên giao diện | Trạng thái bình thường | Khi nào cần chú ý / hành động |
|---|---|---|
| **Tình trạng sự kiện** | `0 chờ duyệt · 0 nghi vấn · 0 kháng nghị` | Có số `> 0` → chuyển xuống xử lý ở Bước 3, 4, 5 bên dưới trong ngày. |
| **Hàng chờ đồng bộ** | `0 chờ · 0 lỗi` (*Tiếp nhận tự động ổn định*) | Số `chờ` tăng tạm thời vài bản ghi vào sáng sớm Chủ nhật là bình thường (tiến trình 5 phút sẽ tự xả). Nếu chữ đổi sang màu đỏ (*Có bản ghi lỗi cần theo dõi*) kéo dài > 30 phút → xem [Mục 4.1](#41-webhook-strava-không-về-hoặc-hàng-chờ-đồng-bộ-tồn-đọng). |
| **Hạn mức Strava** | `< 160/200 (15p) · < 1400/2000 (ngày)` | Khi vượt **80%** (`≥ 160/200` hoặc `≥ 1600/2000`), hệ thống tự động hoãn quét đối soát nền để ưu tiên nhận bài chạy mới. **Tuyệt đối không** bấm đồng bộ lại hàng loạt lúc này (xem [Mục 4.2](#42-strava-báo-quá-tải-429-hoặc-hạn-mức-strava-cao)). |
| **Tiến trình định kỳ** | Chữ xanh **Hoạt động bình thường** | Nếu hiện chữ vàng `Cảnh báo: N tiến trình bị trễ` → báo ngay Kỹ thuật viên trực. Nếu dòng phụ hiện `X VĐV cần kết nối lại Strava` → nhắn các VĐV gặp lỗi bấm vào tên/ảnh đại diện ở góc phải trên cùng (trang **Hồ sơ của bạn** `/me`) rồi bấm **Kết nối lại Strava**. |

### Bước 3 — Xử lý tab “Duyệt hoạt động” (3–5 phút)
1. Bấm tab **Duyệt hoạt động** (có số đếm bài chờ duyệt bên cạnh).
2. Với từng dòng trong bảng **Hàng chờ duyệt hoạt động**:
   - Đọc cột **Thông số hoạt động** và cột **Cờ kiểm tra & Rủi ro** (ví dụ `SPLIT_TOO_FAST`, `MAX_SPEED`, `CADENCE_ZERO`, `PACE_FASTER_THAN_HR`, `NO_WEARABLE`, `HELD_SUSPECT`).
   - Bấm liên kết `Chi tiết #<mã hoạt động>` để mở trang chi tiết kiểm tra biểu đồ tốc độ theo từng km, nhịp tim, thiết bị (hoặc bấm **Xem trên Strava** để đối chiếu bài gốc).
   - Quay lại hàng chờ:
     * Nếu bài chạy thực tế hợp lệ (ví dụ nhảy GPS cục bộ 1 đoạn ngắn dưới gầm cầu/nhà cao tầng): bấm **Duyệt hợp lệ** → chọn gợi ý nhanh hoặc nhập lý do cụ thể **≥ 10 ký tự** → bấm **Xác nhận**.
     * Nếu vi phạm rõ ràng (quên tắt đồng hồ khi lên xe máy/ô tô, gắn nhầm thiết bị): bấm **Từ chối** → nhập lý do **≥ 10 ký tự** → bấm **Xác nhận**. *(Lưu ý: VĐV chủ bài chạy sẽ nhìn thấy lý do này trong mục **Nhật ký của tôi**).*

### Bước 4 — Rà soát tab “Giám sát nghi vấn” (3–5 phút)
1. Bấm tab **Giám sát nghi vấn**. Để bộ lọc **Trạng thái rà soát** ở **Chưa xử lý** và ưu tiên xem nhóm **Nghi vấn cao** trước.
2. Trên dòng VĐV cần kiểm tra, bấm nút **Xem hồ sơ rủi ro** để mở ngăn kéo `Hồ sơ rủi ro: <Tên VĐV>`. Xem kỹ:
   - **Lịch sử chỉnh sửa thuộc tính hoạt động** (có đổi môn xe đạp sang chạy bộ `RETYPED` hoặc đổi quyền riêng tư bất thường không).
   - **Dòng thời gian hoạt động & Chỉ số rủi ro** (mã tuyến đường lặp lại, nhịp tim/guồng chân lệch chuẩn liên tục nhiều ngày).
3. Ra quyết định:
   - **Trường hợp chạy thật (cờ báo nhầm do đồng hồ cũ / khu vực nhiễu GPS):** đóng ngăn kéo, bấm nút **Xoá cờ 14 ngày** → nhập lý do **≥ 10 ký tự** → bấm **Xác nhận xoá cờ 14 ngày** (các tín hiệu hiện tại được miễn cộng điểm lặp lại trong 14 ngày).
   - **Trường hợp xác nhận gian lận có chủ đích:** bấm nút đỏ **Chặn VĐV** → chọn **Phạm vi áp dụng** (**Trong sự kiện này** hoặc **Toàn CLB (mọi sự kiện hiện tại và tương lai)**), **Thời hạn chặn**, **Nhóm lý do vi phạm**, nhập **Lý do công khai hiển thị trên Bảng xếp hạng (ngắn gọn, trung tính)** và **Ghi chú bằng chứng nội bộ cho Ban Tổ Chức (bắt buộc, tối thiểu 10 ký tự)** → bấm **Xác nhận chặn VĐV**.

### Bước 5 — Kiểm tra tab “Chặn & kháng nghị” theo quy tắc 2 Admin (`BR-20`) (2 phút)
1. Bấm tab **Chặn & kháng nghị**, kiểm tra mục **Hàng chờ đơn kháng nghị** (bộ lọc **Đang chờ xử lý**).
2. **Quy tắc bắt buộc `BR-20`:** Quản trị viên đã bấm chặn ban đầu **không được phép** tự xử lý đơn kháng nghị của chính lệnh chặn đó (hệ thống tự khoá cả hai nút **Chấp nhận & Gỡ chặn** lẫn **Giữ nguyên chặn** đối với người đã chặn).
3. Nếu có đơn mới do bạn chặn trước đó: nhắn ngay cho **Admin BTC thứ hai** đăng nhập vào xem xét độc lập. Nếu đơn do Admin khác chặn: đọc **Giải trình của vận động viên:** và **Ghi chú chặn nội bộ:** → bấm **Chấp nhận & Gỡ chặn** hoặc **Giữ nguyên chặn** → nhập kết luận **≥ 10 ký tự** → xác nhận.

### Ý nghĩa email cảnh báo tự động `ops-ping` (mỗi 30 phút)
Hệ thống có tiến trình tự động **Ops health ping** chạy mỗi 30 phút gọi cổng kiểm tra `/api/ops/health`. Khi hệ thống khoẻ mạnh, không có email nào gửi đi. Khi có sự cố, những người theo dõi kho mã nguồn nhận được email báo lỗi từ GitHub với dòng `Ops health failed: HTTP 503 checks=[...]`. Bảng tra cứu hành động ngay theo từng mã:

| Mã trong `checks=[...]` | Ngưỡng kích hoạt thực tế | Hành động ngay của Admin BTC / Dev trực |
|---|---|---|
| `webhook_backlog` | Có **> 20** bản ghi webhook đang `pending`/`failed` (chưa hết 5 lượt thử), hoặc có bản ghi nằm chờ **> 30 phút**. | Mở đầu trang sự kiện xem ô **Hàng chờ đồng bộ** và **Hạn mức Strava**. Nếu hạn mức Strava đang > 80%, chỉ cần chờ qua mốc 15 phút kế tiếp hàng đợi sẽ tự xả. Nếu hạn mức thấp mà vẫn tồn đọng → gọi Dev kiểm tra theo [Mục 4.1](#41-webhook-strava-không-về-hoặc-hàng-chờ-đồng-bộ-tồn-đọng). |
| `cron_stale` | Tiến trình `*/5` trễ **> 15 phút**, tiến trình đối soát `0 */3` trễ **> 4 giờ**, hoặc tiến trình đêm `0 17` trễ **> 26 giờ**. | Mở trang sự kiện kiểm tra ô **Tiến trình định kỳ**. Báo Dev trực mở Cloudflare Dashboard → Workers → Triggers & Logs kiểm tra Cron Triggers. |
| `strava_quota_high` | Hạn mức Strava 15 phút vượt **> 80%** (`> 160/200`) hoặc hạn mức ngày vượt **> 70%** (`> 1.400/2.000`). | **Không bấm** nút **Đồng bộ lại VĐV** hay **Đối chiếu Strava** hàng loạt. Hệ thống đã tự động phanh các tác vụ nền ở ngưỡng 80% để giữ đường nhận bài chạy mới; hạn mức sẽ tự đặt lại ở phút `:00/:15/:30/:45` hoặc `07:00` sáng giờ VN (`00:00 UTC`). |
| `finalize_overdue` | Có sự kiện công khai (không bị khoá) nằm ở trạng thái **Chờ chốt giải** (`awaiting_finalize`) quá **> 7 ngày**. | Admin BTC vào sự kiện đó kiểm tra hàng chờ duyệt, đối soát km và thực hiện **Chốt giải** theo [Mục 2](#2-quy-trình-kết-thúc-giải--chốt-giải-br-15) để đóng băng kết quả. |

---

## 2. Quy trình kết thúc giải & Chốt giải (`BR-15`)

Khi qua `23:59` ngày kết thúc, sự kiện **không** khoá sổ ngay mà tự động chuyển sang giai đoạn **Ân hạn đồng bộ** (mặc định **72 giờ**) để các VĐV kịp mở điện thoại đồng bộ nốt bài chạy ngày cuối từ đồng hồ lên Strava. Hệ thống **không bao giờ tự động chốt giải** — bắt buộc Admin BTC kiểm tra và bấm chốt theo 5 bước:

1. **Chờ hết thời gian Ân hạn đồng bộ (72 giờ):**
   - Trong trang **Quản lý sự kiện**, chờ nhãn phụ của sự kiện tự động chuyển từ **Ân hạn đồng bộ** sang **Chờ chốt giải** (tiến trình định kỳ 5 phút tự chuyển ngay khi hết 72 giờ).
2. **Đảm bảo Hàng chờ duyệt = 0 và rà soát kháng nghị:**
   - Mở sự kiện → bấm tab **Duyệt hoạt động**: xử lý dứt điểm mọi bài còn tồn để bảng hiện **Hàng chờ duyệt đang trống** (nếu còn bài chờ duyệt, nút chốt giải sẽ bị từ chối với thông báo *“Không thể chốt giải khi hàng chờ duyệt vẫn còn hoạt động chưa xử lý.”*).
   - Mở tab **Chặn & kháng nghị**: xử lý hết các đơn kháng nghị đang ở trạng thái **Đang chờ xử lý** (nếu vẫn còn đơn mở, hộp thoại chốt giải sẽ hiện cảnh báo màu vàng nhắc nhở).
3. **Kiểm tra tab “Đối soát” đạt `Chênh lệch chưa giải thích = 0`:**
   - Bấm tab **Đối soát** → nhìn ô thứ 4 trên dải tổng quan **Chênh lệch chưa giải thích**: con số bắt buộc phải là **`0 VĐV`**.
   - Nếu `> 0`: bấm nút lọc **Chưa giải thích** để kiểm tra từng VĐV (xem Tình huống A ở [Mục 3.1](#31-tình-huống-a--vđv-báo-thiếu-km)), hoặc bấm **Chấm lại toàn giải** ở đầu trang nếu vừa có thay đổi cấu hình.
4. **Bấm “Chốt giải”:**
   - Trên thanh điều hành đầu trang sự kiện, bấm nút chính **Chốt giải**.
   - Trong hộp thoại `Chốt kết quả giải "<Tên sự kiện>"`, đọc kỹ 3 hệ quả ở mục **Việc này sẽ xảy ra** → chọn gợi ý nhanh hoặc nhập lý do **≥ 10 ký tự** (ví dụ: *“Đã hết 72 giờ ân hạn, hoàn tất duyệt 100% hoạt động và đối soát km khớp toàn giải.”*) → bấm **Xác nhận chốt giải**.
   - Sau khi chốt, bảng xếp hạng đóng băng hoàn toàn (`BR-15`): mọi webhook đồng bộ muộn từ Strava về sau thời điểm này không còn làm thay đổi kết quả giải.
5. **Xuất lưu trữ 2 tệp CSV & Công bố kết quả:**
   - Ngay trên thanh điều hành đầu trang, bấm nút **Xuất CSV** để tải bảng xếp hạng tổng kết chính thức (dùng trao giải và lưu hồ sơ CLB).
   - Chuyển sang tab **Đối soát**, bấm nút **Xuất CSV đối soát** ở góc phải trên bảng để lưu tệp phân rã km theo từng mã lý do (dùng làm căn cứ trả lời nhanh nếu có VĐV thắc mắc sau lễ tổng kết).
   - Đăng thông báo công bố kết quả chính thức lên kênh truyền thông của CLB.

---

## 3. Ba tình huống diễn tập bắt buộc cho Admin BTC (`T5.5`)

Trước khi vận hành giải thật, mỗi Admin BTC tự thực hành trọn vẹn 3 tình huống dưới đây trên sự kiện thử nghiệm để quen tay với từng nút bấm.

### 3.1 Tình huống A — VĐV báo thiếu km

*Ví dụ tình huống: VĐV nhắn tin hỏi “Trên Strava tôi chạy 25 km mà trên BXH chỉ ghi nhận 18 km!”*

1. **Mở bảng Đối soát:** Vào **Quản lý sự kiện** → bấm tên sự kiện → chọn tab **Đối soát** (hoặc bấm lối tắt **Đối soát km VĐV** ở cột **Bảng điều khiển Ban Tổ Chức**).
2. **Đọc dòng số liệu của VĐV:** Tìm tên VĐV trong bảng, đối chiếu từ trái sang phải các cột **Km Strava**, **Km hợp lệ**, **Km điểm**, **Chênh lệch** và **Phân rã mã lý do**:
   - **Nếu cột Chênh lệch có nhãn xanh `Khớp` và cột Phân rã mã lý do hiện thẻ mã** (ví dụ `MANUAL: 5.0 km`, `TOO_SHORT: 2.0 km`, `PACE_TOO_SLOW`, `LATE_SYNC`, `DUPLICATE_OF`, `daily_cap`, `override`, `REVIEW_PENDING`):
     * Bạn đã có ngay câu trả lời chính xác từng km bị trừ vì quy định nào mà không cần gọi kỹ thuật. Bấm nút **Chi tiết** (hoặc bấm vào tên VĐV) để mở ngăn kéo `Hồ sơ rủi ro: <Tên VĐV>` xem ngày giờ cụ thể của buổi chạy đó nếu cần chụp giải thích.
   - **Nếu cột `Km Strava` thấp hơn con số VĐV báo trên điện thoại (nghi có buổi chạy mới trên Strava chưa đồng bộ về hệ thống) hoặc hiện nhãn vàng `Chưa giải thích (X km)`:** chuyển sang bước 3.
3. **Kiểm tra trực tiếp với Strava:** Ngay tại dòng của VĐV đó (cột **Thao tác** bên phải), bấm nút **Đối chiếu Strava** (thao tác này không yêu cầu nhập lý do, tự động ghi vết `reconcile_user` vào nhật ký).
4. **Xử lý theo kết quả đối chiếu hiện ngay bên dưới dòng VĐV:**
   - **Nếu hiện khung vàng `Phát hiện X/Y hoạt động có trên Strava nhưng hệ thống chưa lưu:`** → bấm ngay nút **Đồng bộ lại VĐV** nằm ở góc phải của khung vàng đó. Đợi khoảng 15–30 giây rồi tải lại trang để xác nhận hoạt động thiếu đã được kéo về và cộng điểm.
   - **Nếu hiện khung xanh `Khớp 100% với Strava (Y hoạt động cùng bộ môn trong khung giờ giải).`** → giải thích cho VĐV rằng buổi chạy còn lại nằm **ngoài khung giờ sự kiện** hoặc đang để **sai bộ môn** trên Strava (ví dụ để `Workout`, `Ride`, `Walk` trong khi giải chỉ tính `Run`, `TrailRun`). *(Cảnh báo VĐV: không tự ý đổi môn xe đạp sang chạy bộ trên Strava vì hệ thống phát hiện `RETYPED` sẽ tự loại bài và tăng điểm nghi vấn).*
5. **Hướng dẫn VĐV tự kiểm tra lần sau để giảm tải cho BTC:**
   - Nhắn VĐV mở trang sự kiện → tab **Tiến độ của tôi** → nhìn thẻ **Tiến độ hoàn thành của bạn**: hệ thống luôn đặt cạnh nhau hai con số **“Km được tính”** và **“Km trên Strava cùng môn trong thời gian giải”**, kèm nút **“Xem lý do trong Nhật ký của tôi”**.
   - Nếu vừa chạy xong mà mạng trễ chưa thấy bài lên, VĐV có thể tự bấm nút **“Đồng bộ lại 7 ngày”** ở khung bên phải (tối đa 1 lần mỗi 10 phút) và xem giải thích mọi mã lỗi tại trang **Hướng dẫn & FAQ** (`/help`).

### 3.2 Tình huống B — Chặn nhầm VĐV rồi gỡ chặn (kèm quy trình kháng nghị 2 Admin `BR-20`)

#### Nhánh B1 — Admin phát hiện chặn nhầm và chủ động gỡ chặn ngay
1. Trong trang quản trị sự kiện, mở tab **Chặn & kháng nghị**.
2. Cuộn xuống phần **Danh sách lệnh chặn vận động viên**, kiểm tra bộ lọc **Trạng thái lệnh chặn** đang chọn **Đang chặn**.
3. Tại dòng của VĐV bị chặn nhầm, bấm nút **Gỡ chặn**.
4. Hộp thoại `Gỡ chặn cho vận động viên "<Tên VĐV>"` hiện ra: kiểm tra mục **Việc này sẽ xảy ra**, nhập lý do **≥ 10 ký tự** (ví dụ: *“Thao tác chọn nhầm dòng vận động viên khi rà soát, gỡ chặn khôi phục ngay thứ hạng.”*) → bấm **Xác nhận gỡ chặn**.
5. Bấm nút **Xem trang công khai** ở góc phải đầu trang → chuyển sang tab **Bảng thi đấu**: xác nhận tên VĐV, tổng km hợp lệ, thứ hạng cá nhân và tổng điểm của đội đã tự động phục hồi ngay lập tức. Trong tab **Nhật ký quyết định** xuất hiện dòng lưu vết `Gỡ chặn vận động viên` (`unblock_user`).

#### Nhánh B2 — VĐV đã gửi đơn kháng nghị (bắt buộc Admin thứ 2 xử lý theo `BR-20`)
1. Khi tài khoản đang bị chặn, VĐV bấm nút **Gửi kháng nghị** trên biểu ngữ cảnh báo để gửi lời giải trình. Đơn này xuất hiện ở đầu tab **Chặn & kháng nghị** → mục **Hàng chờ đơn kháng nghị** (trạng thái **Đang chờ xử lý**).
2. **Kiểm chứng quy tắc độc lập `BR-20`:** Nếu bạn đăng nhập bằng chính tài khoản Admin đã bấm chặn VĐV đó, cả hai nút **Chấp nhận & Gỡ chặn** và **Giữ nguyên chặn** đều bị khoá mờ kèm dòng nhắc: *“Quy tắc 2 quản trị viên (BR-20): Bạn là người đã tạo lệnh chặn này nên cần một quản trị viên khác xem xét và chấp nhận kháng nghị.”*
3. Nhờ **Admin BTC thứ hai** đăng nhập → vào sự kiện → mở tab **Chặn & kháng nghị** → đọc kỹ **Giải trình của vận động viên:** đối chiếu với **Ghi chú chặn nội bộ:** → bấm **Chấp nhận & Gỡ chặn** (nếu giải trình hợp lý) hoặc **Giữ nguyên chặn** (nếu vi phạm thật) → nhập lý do kết luận **≥ 10 ký tự** → bấm xác nhận. Khi chấp nhận, lệnh chặn được gỡ và điểm cá nhân + điểm đội tự động khôi phục tức thì.

### 3.3 Tình huống C — Chốt nhầm giải rồi mở khoá giải

1. Mở trang quản trị của sự kiện vừa bấm chốt nhầm (đầu trang đang hiện hộp thông báo khoá *“Sự kiện đã chốt kết quả cuối cùng (BR-15)...”*, các ô cấu hình chuyển sang chế độ chỉ đọc).
2. Trên thanh nút điều hành đầu trang, bấm nút màu đỏ **Mở khoá giải**.
3. Hộp thoại `Mở khoá giải "<Tên sự kiện>"` mở ra: đọc kỹ cảnh báo hệ quả ở mục **Việc này sẽ xảy ra**, chọn gợi ý nhanh hoặc nhập lý do **≥ 10 ký tự** (ví dụ: *“Mở khoá giải để xử lý bổ sung khiếu nại hợp lệ của vận động viên trước khi công bố.”*) → bấm nút đỏ **Mở khoá giải**.
4. Sự kiện chuyển ngay về trạng thái **Chờ chốt giải** (`awaiting_finalize`) và ghi vết `unfinalize_event` vào tab **Nhật ký quyết định**.
5. Thực hiện các điều chỉnh cần thiết (duyệt/ghi đè hoạt động, gỡ chặn, hoặc bấm **Chấm lại toàn giải**).
6. Kiểm tra lại tab **Duyệt hoạt động** (`0` bài chờ) và tab **Đối soát** (`Chênh lệch chưa giải thích = 0 VĐV`) → bấm lại nút **Chốt giải** → nhập lý do **≥ 10 ký tự** → bấm **Xác nhận chốt giải** → tải lại tệp mới bằng nút **Xuất CSV** và **Xuất CSV đối soát**.

---

## 4. Bảng xử lý sự cố kỹ thuật & vận hành

### 4.1 Webhook Strava không về hoặc hàng chờ đồng bộ tồn đọng
- **Dấu hiệu:** Nhiều VĐV cùng báo đã lưu bài chạy trên Strava hơn 15 phút mà chưa thấy lên BXH; hoặc ô **Hàng chờ đồng bộ** báo đỏ / email `ops-ping` báo `webhook_backlog`.
- **Cơ chế tự bảo vệ sẵn có:** Ngay cả khi Strava ngừng đẩy webhook tạm thời, hệ thống vẫn có tiến trình **đối soát tự động mỗi 3 giờ** (`0 */3 * * *`) quét lại hoạt động 72 giờ gần nhất của các VĐV đang thi đấu (tối đa 25 VĐV/lượt, tự dừng ở 80% hạn mức), nên bài chạy bị lỡ sẽ tự động xuất hiện sau **≤ 3 giờ** mà không mất điểm.
- **Việc Admin BTC làm trên giao diện:**
  1. Kiểm tra trang https://status.strava.com xem Strava có đang bảo trì hay chậm đồng bộ toàn cầu không.
  2. Với 1–2 VĐV cần kiểm tra gấp: vào tab **Đối soát** → bấm **Đối chiếu Strava** → bấm **Đồng bộ lại VĐV**.
  3. Nếu hoạt động đã nằm trong hệ thống nhưng tổng điểm hiển thị chưa khớp: bấm nút **Chấm lại toàn giải** trên đầu trang sự kiện (nhập lý do ≥ 10 ký tự → **Bắt đầu chấm lại**; thao tác này chỉ đọc dữ liệu nội bộ, tốn **0 lượt gọi Strava** và giữ nguyên mọi quyết định duyệt/loại thủ công).

> [!NOTE]
> **Dành cho kỹ thuật viên / Dev trực — Kiểm tra & khôi phục đăng ký Webhook Strava**
> 1. Nạp secret vào biến môi trường tạm của phiên terminal (tuyệt đối không gõ trực tiếp giá trị secret lên dòng lệnh lưu lịch sử) rồi liệt kê subscription hiện tại trên app prod (`302438`):
>    ```bash
>    read -rs STRAVA_CLIENT_SECRET && export STRAVA_CLIENT_SECRET
>    STRAVA_CLIENT_ID=302438 pnpm strava:webhook -- list
>    ```
> 2. Kiểm tra kết quả in ra:
>    - Phải có đúng 1 dòng `- id=<SUB_ID> callback_url=https://<domain>/webhooks/strava/[REDACTED]`.
>    - Giá trị `<SUB_ID>` phải trùng khớp với `vars.STRAVA_SUBSCRIPTION_ID` trong `wrangler.jsonc` (nếu lệch, mọi webhook gửi tới sẽ bị đánh dấu `ignored_subscription_mismatch` và không ghi vào D1).
>    - Kiểm tra cổng chặn secret đường dẫn: `curl -i -X POST https://<domain>/webhooks/strava` phải trả `HTTP/2 404`.
> 3. Nếu danh sách trả về `(none)` (subscription đã bị xoá):
>    ```bash
>    read -rs STRAVA_VERIFY_TOKEN && export STRAVA_VERIFY_TOKEN
>    read -rs STRAVA_WEBHOOK_PATH_SECRET && export STRAVA_WEBHOOK_PATH_SECRET
>    STRAVA_CLIENT_ID=302438 pnpm strava:webhook -- create
>    ```
>    Sau khi lệnh tự cập nhật `STRAVA_SUBSCRIPTION_ID` vào `wrangler.jsonc`, mở PR / deploy ngay lên production.

### 4.2 Strava báo quá tải (`429`) hoặc Hạn mức Strava cao
- **Dấu hiệu:** Ô **Hạn mức Strava** tiến sát hoặc vượt `160/200 (15p)` hoặc `1400/2000 (ngày)`; email `ops-ping` báo `strava_quota_high`; hoặc khi bấm **Đối chiếu Strava** nhận thông báo vàng *“Tạm dừng đối chiếu trực tiếp do hạn mức Strava hiện đã đạt từ 80% trở lên…”*.
- **Lịch đặt lại hạn mức của Strava:**
  - **Cửa sổ 15 phút (200 lượt):** tự động đặt lại về `0` vào các mốc phút **`:00`, `:15`, `:30`, `:45`** mỗi giờ.
  - **Cửa sổ ngày (2.000 lượt):** tự động đặt lại về `0` vào lúc **`00:00 UTC` (tức `07:00` sáng giờ Việt Nam)**.
- **Cách xử lý:**
  1. **NGHIÊM CẤM** bấm nút **Đồng bộ lại VĐV**, **Đối chiếu Strava**, hoặc kêu gọi các VĐV cùng bấm **Đồng bộ lại 7 ngày** hàng loạt lúc này.
  2. Không cần can thiệp tay: mọi webhook hoặc tiến trình quét lịch sử gặp mã `429` đều được giữ an toàn ở trạng thái `pending` (`last_error = 'RATE_LIMITED'`) và tiến trình 5 phút sẽ tự động xử lý tiếp ngay khi sang khung 15 phút mới.

### 4.3 Bảng xếp hạng không cập nhật tức thì (Real-time / Durable Object)
- **Dấu hiệu:** Góc trên Bảng xếp hạng hiện nhãn **Cập nhật 30 s** thay vì huy hiệu xanh **Trực tiếp**, hoặc bài chạy đã `Hợp lệ` trong **Nhật ký của tôi** nhưng BXH chung chậm đổi hơn vài phút.
- **Cơ chế dự phòng tự động:**
  - Khi bộ nhớ đệm thời gian thực (`Durable Object LeaderboardRoom`) gặp lỗi tạm thời, cổng lấy BXH (`GET /api/events/:slug/leaderboard`) **tự động chuyển sang đọc trực tiếp từ cơ sở dữ liệu D1** nên VĐV tải lại trang vẫn luôn thấy số liệu chính xác.
  - Trình duyệt khi mất kết nối WebSocket cũng tự động lấy lại BXH mỗi **30 giây**.

> [!NOTE]
> **Dành cho kỹ thuật viên / Dev trực — Kiểm tra Durable Object & WebSocket**
> 1. Mở Cloudflare Workers Logs chạy **Truy vấn 2** ở [Mục 5](#5-ba-truy-vấn-lưu-sẵn-trên-cloudflare-workers-logs-t52) để xem có sự kiện `leaderboard_notify_error`, `leaderboard_do_fallback` hay `leaderboard_live_upgrade_error` không.
> 2. Nếu hàng loạt người dùng rớt về **Cập nhật 30 s** (WebSocket trả `403 FORBIDDEN` ngay khi kết nối `/api/events/:slug/live`): kiểm tra `vars.APP_URL` trong `wrangler.jsonc` — giá trị này bắt buộc khớp tuyệt đối `Origin` tên miền người dùng đang mở trên trình duyệt (chống Cross-Site WebSocket Hijacking).
> 3. Nếu dữ liệu snapshot trong phòng bị lệch cục bộ sau sự cố hạ tầng Cloudflare: Admin bấm **Chấm lại toàn giải** (sẽ kích hoạt lại `POST /changed` làm mới toàn bộ snapshot của sự kiện).

### 4.4 Phiên bản mới vừa Deploy bị lỗi
- **Dấu hiệu:** Ngay sau khi gộp mã nguồn lên `main`, giao diện báo lỗi tải trang hoặc Workers Logs tăng vọt lỗi `500` ở **Truy vấn 1**.

> [!NOTE]
> **Dành cho kỹ thuật viên / Dev trực — Rollback Code & Quy tắc Migration D1 một chiều**
> 1. **Quay lui mã nguồn Worker & giao diện tức thì (trong < 1 phút):**
>    ```bash
>    pnpm exec wrangler deployments list
>    pnpm exec wrangler rollback
>    ```
>    *(Lệnh `wrangler rollback` khôi phục ngay bản bundle Worker + tài nguyên tĩnh `public/` liền trước mà không cần chờ build lại).*
> 2. **Quy tắc cứng với Migration D1 (MỘT CHIỀU — KHÔNG ROLLBACK FILE CŨ):**
>    - D1/SQLite **không có** lệnh rollback migration tự động.
>    - **TUYỆT ĐỐI CẤM** sửa nội dung hoặc xoá bất kỳ tệp `migrations/0001_*.sql` … đã từng chạy trên `main`.
>    - Nếu migration vừa áp có sai sót về cột/chỉ mục: viết một tệp **migration sửa tiếp theo** (ví dụ `migrations/0008_fix_<mo_ta>.sql`), cập nhật đồng bộ `docs/schema.sql`, chạy `pnpm run check:schema` xanh, mở PR và duyệt qua cổng `production-migrations`.
>    - Nếu migration lỗi làm hỏng dữ liệu hiện có trên D1: dùng ngay quy trình **Khôi phục D1** ở [Mục 4.5](#45-sao-lưu--khôi-phục-cơ-sở-dữ-liệu-d1-t53) bên dưới.

### 4.5 Sao lưu & Khôi phục cơ sở dữ liệu D1 (`T5.3`)

Hệ thống được bảo vệ bởi **hai lớp sao lưu độc lập**. Chọn đúng công cụ theo tình huống thực tế trong bảng so sánh sau:

| Tiêu chí | Lớp 1: **D1 Time Travel** (Ưu tiên số 1) | Lớp 2: **Bản sao lưu mã hoá `d1-backup`** |
|---|---|---|
| **Khi nào sử dụng?** | Thao tác nhầm, lỗi phần mềm hoặc migration làm hỏng dữ liệu xảy ra trong vòng **< 30 ngày** (gói Workers Paid; gói Free là 7 ngày) và database `clb-race` vẫn còn trên tài khoản Cloudflare. | Thảm hoạ mất hẳn database D1, khoá/mất quyền truy cập tài khoản Cloudflare, cần dựng lại trên tài khoản mới, hoặc cần tải về máy cục bộ kiểm toán độc lập. |
| **Độ mịn thời gian** | Khôi phục toàn bộ DB về **bất kỳ mốc phút/giây nào** ngay trước thời điểm xảy ra sự cố. | Bản chụp định kỳ mỗi ngày 1 lần lúc **`02:00` sáng giờ Việt Nam** (`19:00 UTC`). |
| **Thời hạn lưu giữ** | 30 ngày trên gói Paid (7 ngày trên gói Free). | Tự động xoá sau đúng **14 ngày** trên GitHub Actions Artifacts (đảm bảo yêu cầu xoá dữ liệu của VĐV luôn hoàn tất trọn vẹn trong hạn ≤ 30 ngày theo Strava API Policy §7.4). |
| **Cơ chế bảo mật** | Lưu nội bộ trên tầng lưu trữ Cloudflare D1. | Mã hoá `AES-256-CBC` + `PBKDF2 200.000 vòng` bằng khoá `BACKUP_PASSPHRASE`, kèm tệp kiểm toàn vẹn `.sha256`. Bản rõ `.sql` bị xoá/shred trên máy chạy trước bước tải lên. |
| **Thời gian khôi phục** | Vài giây bằng 1 lệnh `time-travel restore`. | Thời gian giải mã + nạp lại toàn bộ D1 thực đo qua kịch bản diễn tập `pnpm run backup:rehearsal`: **~3,8 giây** (tổng thời gian tải artifact + thao tác tay khoảng **3–5 phút**). |

> [!CAUTION]
> Cả hai phương pháp đều **khôi phục toàn bộ cơ sở dữ liệu** về mốc thời gian đã chọn (không khôi phục lẻ 1 bảng trên trực tiếp DB prod). Sau khi khôi phục, các hoạt động chạy bộ diễn ra sau mốc khôi phục sẽ được tiến trình đối soát 3 giờ (hoặc nút **Chấm lại toàn giải** / **Đồng bộ lại VĐV**) tự động kéo bù về từ Strava.

> [!NOTE]
> **Dành cho kỹ thuật viên / Dev trực — Lệnh khôi phục D1 chi tiết**
>
> **Phương án 1 — Khôi phục tại chỗ bằng D1 Time Travel (sự cố < 30 ngày, DB `clb-race` vẫn còn):**
> ```bash
> # 1) Ghi nhận bookmark hiện tại (để phòng quay lại) và kiểm tra bookmark tại mốc ngay trước sự cố (UTC ISO-8601)
> pnpm exec wrangler d1 time-travel info clb-race
> pnpm exec wrangler d1 time-travel info clb-race --timestamp="2026-12-10T03:15:00Z"
>
> # 2) Khôi phục toàn bộ DB clb-race về mốc thời gian đã chọn
> pnpm exec wrangler d1 time-travel restore clb-race --timestamp="2026-12-10T03:15:00Z"
> ```
> Sau khi lệnh báo thành công: kiểm tra `/api/admin/health` và nhờ Admin bấm **Chấm lại toàn giải** trên sự kiện đang diễn ra để đồng bộ lại snapshot trong Durable Object.
>
> **Phương án 2 — Giải mã & dựng lại từ bản sao lưu `d1-backup` (khi mất hẳn DB / chuyển tài khoản mới):**
>
> **Lưu ý sống còn:** Tệp xuất từ `wrangler d1 export` chứa các lệnh `CREATE TABLE "..."` và `CREATE TRIGGER trg_audit_logs_no_*` trần (không có `IF NOT EXISTS`). **TUYỆT ĐỐI KHÔNG** chạy `wrangler d1 execute ... --file=restored.sql` đè lên một database đang có sẵn bảng vì SQLite sẽ dừng ngay với lỗi `table "users" already exists`! Nếu DB `clb-race` vẫn còn trên Cloudflare, luôn dùng **Phương án 1 (`time-travel restore`)**; chỉ dùng Phương án 2 để nạp vào **database D1 mới hoàn toàn trống**.
>
> ```bash
> # 1) Tạo thư mục tạm cô lập quyền 0700 BÊN NGOÀI thư mục repo git, giải nén artifact zip từ GitHub Actions (workflow "D1 encrypted backup") vào đó:
> WORK="$(mktemp -d)" && chmod 700 "$WORK" && cd "$WORK"
> # (Giải nén artifact clb-race-d1-backup-<STAMP>-<RUN_ID>.zip vào $WORK)
>
> # 2) Kiểm tra chữ ký toàn vẹn SHA-256 trên bản mã trước khi giải mã
> sha256sum -c clb-race-backup-<STAMP>.sql.enc.sha256
>
> # 3) Nhập ẩn BACKUP_PASSPHRASE vào biến môi trường và giải mã đúng chuẩn PBKDF2 200.000 vòng
> read -rs BACKUP_PASSPHRASE && export BACKUP_PASSPHRASE
> openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 \
>   -in clb-race-backup-<STAMP>.sql.enc \
>   -out "$WORK/restored.sql" \
>   -pass env:BACKUP_PASSPHRASE
>
> # 4) BẮT BUỘC nạp kiểm tra vào D1 cục bộ trống cô lập trước khi chạm hạ tầng remote:
> REPO="/duong-dan-toi/TOOL_UPRACE"
> pnpm --dir "$REPO" exec wrangler d1 execute clb-race --local --persist-to "$WORK/local-state" --file="$WORK/restored.sql"
> pnpm --dir "$REPO" exec wrangler d1 execute clb-race --local --persist-to "$WORK/local-state" \
>   --command "SELECT (SELECT COUNT(*) FROM users) AS users, (SELECT COUNT(*) FROM events) AS events, (SELECT COUNT(*) FROM activities) AS activities, (SELECT COUNT(*) FROM audit_logs) AS audit_logs;"
>
> # 5) Tạo database D1 trống tên chuẩn `clb-race` trên Cloudflare (để giữ nguyên tên cho d1-backup.yml, deploy.yml và pnpm user:role;
> #    nếu trên tài khoản vẫn còn xác DB hỏng không dùng được Time Travel, chỉ xoá sau khi Bước 4 cục bộ đã khớp 100%):
> pnpm --dir "$REPO" exec wrangler d1 create clb-race
> # -> Cập nhật `d1_databases[0].database_id` mới in ra vào `$REPO/wrangler.jsonc`
>
> # 6) Nạp bản rõ vào DB trống vừa tạo, kiểm tra số dòng & trigger bất biến, xoá sạch bản rõ ngay lập tức rồi deploy wrangler.jsonc:
> pnpm --dir "$REPO" exec wrangler d1 execute clb-race --remote --file="$WORK/restored.sql"
> pnpm --dir "$REPO" exec wrangler d1 execute clb-race --remote \
>   --command "SELECT (SELECT COUNT(*) FROM users) AS users, (SELECT COUNT(*) FROM activities) AS activities, (SELECT COUNT(*) FROM audit_logs) AS audit_logs, (SELECT COUNT(*) FROM sqlite_master WHERE type='trigger' AND tbl_name='audit_logs') AS audit_triggers;"
> shred -u "$WORK/restored.sql" 2>/dev/null || rm -f "$WORK/restored.sql"
> rm -rf "$WORK"
> unset BACKUP_PASSPHRASE
> # -> Mở PR / commit cập nhật `database_id` trong `wrangler.jsonc` và deploy Worker, sau đó bấm "Chấm lại toàn giải".
> ```
> *(Để diễn tập định kỳ toàn trình xuất → mã hoá → kiểm SHA-256 → giải mã → nạp lại → đối chiếu 19 bảng & 2 trigger `audit_logs` mà không chạm vào DB thật, chạy `pnpm run backup:rehearsal` tại thư mục gốc dự án).*

### 4.6 Nghi lộ Secret & Xử lý mất `TOKEN_ENC_KEY`

> [!WARNING]
> **Quy tắc an toàn tuyệt đối:** Không bao giờ gửi secret qua tin nhắn chat thông thường, không dán giá trị secret trực tiếp sau dấu `=` trên dòng lệnh có lưu lịch sử (`~/.bash_history`, PowerShell history). Luôn dùng `pnpm exec wrangler secret put <TEN_SECRET>` (nhập giá trị khi được hỏi ẩn) và trình quản lý mật khẩu chung của CLB.

#### Thứ tự xoay vòng (roll) từng Secret khi nghi ngờ rò rỉ

Thực hiện từ trên xuống dưới cho đúng(các) khoá bị ảnh hưởng:

| Thứ tự | Tên Secret | Nơi lưu | Quy trình xoay vòng & Hệ quả vận hành |
|:---:|---|---|---|
| **1** | `CLOUDFLARE_API_TOKEN` | GitHub Actions Secret | Vào Cloudflare Dashboard → **My Profile → API Tokens** → **Roll / Revoke** token `uprace-ci` ngay lập tức → cấp token mới tối thiểu quyền → cập nhật vào GitHub Secret `CLOUDFLARE_API_TOKEN`. *Nếu nghi kẻ lạ đã dùng token này can thiệp Worker, xoay vòng tiếp toàn bộ các mục 2 → 6 bên dưới.* |
| **2** | `OPS_TOKEN` | Worker Secret + GitHub Secret | Sinh chuỗi ngẫu nhiên mới (≥ 32 ký tự) → chạy `pnpm exec wrangler secret put OPS_TOKEN` và cập nhật đồng thời GitHub Secret `OPS_TOKEN` → vào tab Actions chạy thử **Ops health ping** xác nhận xanh (`HTTP 200`). *(Không ảnh hưởng người dùng).* |
| **3** | `SESSION_SECRET` | Worker Secret | Chạy `pnpm exec wrangler secret put SESSION_SECRET`. Nếu nghi bị đánh cắp phiên đăng nhập, xoá thêm bảng `sessions` trên D1 (`DELETE FROM sessions;`). *(Hệ quả: toàn bộ thành viên và Admin đăng nhập lại 1 lần).* |
| **4** | `STRAVA_CLIENT_SECRET` | Strava API Settings + Worker Secret | Vào https://www.strava.com/settings/api (app prod `302438`) bấm đổi Client Secret mới → chạy ngay `pnpm exec wrangler secret put STRAVA_CLIENT_SECRET`. *(Hệ quả: chỉ gián đoạn vài chục giây lúc chuyển giao; VĐV đã kết nối **không** phải đăng nhập lại vì `refresh_token` cũ vẫn hợp lệ).* |
| **5** | `STRAVA_WEBHOOK_PATH_SECRET` *(và `STRAVA_VERIFY_TOKEN`)* | Worker Secret + Webhook Strava | (1) Đặt giá trị mới lên Worker bằng `pnpm exec wrangler secret put STRAVA_WEBHOOK_PATH_SECRET` (và `pnpm exec wrangler secret put STRAVA_VERIFY_TOKEN` nếu đổi cả mã xác thực) → (2) Xoá subscription cũ `STRAVA_CLIENT_ID=302438 pnpm strava:webhook -- delete --id <OLD_ID>` → (3) Đăng ký lại `STRAVA_CLIENT_ID=302438 pnpm strava:webhook -- create` (với biến môi trường đã nạp qua `read -rs`) → (4) Commit `STRAVA_SUBSCRIPTION_ID` mới vào `wrangler.jsonc` và deploy ngay. |
| **6** | `BACKUP_PASSPHRASE` | GitHub Actions Secret + Trình quản lý mật khẩu | Sinh passphrase mới (24–512 ký tự, không chứa ký tự điều khiển) → cập nhật GitHub Secret `BACKUP_PASSPHRASE` và kho mật khẩu CLB → bấm **Run workflow** trên **D1 encrypted backup** để tạo ngay bản sao lưu mới; xoá các artifact sao lưu cũ trong tab Actions nếu nghi đã lộ cả tệp artifact. |

> [!CAUTION]
> **KHÔNG XOAY VÒNG `ATHLETE_HASH_KEY` trừ trường hợp bất khả kháng:**
> `ATHLETE_HASH_KEY` chỉ dùng để băm một chiều (HMAC-SHA256) mã định danh của VĐV đã ngắt kết nối trên Strava hoặc được Admin xoá tài khoản nhằm nối lại đúng `users.id` cũ nếu họ quay lại sau này (không thể giải ngược ra dữ liệu Strava). Phải giữ **cố định** khoá này xuyên suốt vòng đời hệ thống; nếu đổi khoá, các VĐV từng bị ẩn danh khi đăng nhập lại sẽ sinh hồ sơ mới thay vì nối lại lịch sử cũ.

#### Quy trình khôi phục khi MẤT `TOKEN_ENC_KEY`
- **Điều gì xảy ra nếu mất hẳn `TOKEN_ENC_KEY` (hoặc vô tình ghi đè mà mất bản lưu trong kho mật khẩu)?**
  - Mọi `access_token_enc` và `refresh_token_enc` đang lưu trong bảng `strava_tokens` đều được mã hoá `AES-256-GCM` bằng `TOKEN_ENC_KEY` nên **không thể giải mã được nữa**.
  - **TIN TỐT:** Bạn **KHÔNG MẤT** bất kỳ buổi chạy đã lưu (`activities`), kết quả chấm điểm (`activity_results`), bảng xếp hạng (`user_event_stats`), cấu hình sự kiện hay nhật ký quyết định (`audit_logs`) nào!
- **4 bước khắc phục sạch sẽ (dành cho Dev trực phối hợp Admin BTC):**
  1. Sinh khoá 32 byte base64 mới (`openssl rand -base64 32`), cất ngay vào trình quản lý mật khẩu của CLB (phân quyền ít nhất 2 người giữ), rồi nạp lên Worker:
     ```bash
     pnpm exec wrangler secret put TOKEN_ENC_KEY
     ```
  2. Xoá trắng bảng `strava_tokens` chứa các bản mã cũ để hệ thống chuyển sạch sang trạng thái chờ cấp quyền lại (tránh báo lỗi giải mã hàng loạt ở mỗi chu kỳ cron):
     ```bash
     pnpm exec wrangler d1 execute clb-race --remote --command "DELETE FROM strava_tokens;"
     ```
  3. Kiểm tra ô **Tiến trình định kỳ** trên trang quản trị sự kiện: dòng phụ sẽ hiển thị chính xác `N VĐV cần kết nối lại Strava`.
  4. Admin BTC đăng thông báo ngắn gọn trong nhóm CLB: *“Hệ thống vừa nâng cấp khoá bảo mật kết nối. Mời anh chị em mở lại trang giải chạy và bấm nút **Connect with Strava** (hoặc bấm vào tên/ảnh đại diện ở góc phải trên cùng → trang **Hồ sơ của bạn** → **Kết nối lại Strava**) trong 10 giây để tiếp tục đồng bộ tự động; toàn bộ km và thứ hạng đã chạy vẫn giữ nguyên 100%.”* Khi VĐV đăng nhập lại, hệ thống tự khớp tài khoản cũ, lưu token mới theo khoá mới và tự động quét bù các buổi chạy phát sinh trong lúc chờ!

---

## 5. Ba truy vấn lưu sẵn trên Cloudflare Workers Logs (`T5.2`)

> [!NOTE]
> **Dành cho kỹ thuật viên / Dev trực:** Worker đã bật sẵn `observability.enabled = true` trong `wrangler.jsonc` và ghi log JSON có cấu trúc (đã tự động lọc bỏ mọi cookie, token, `hub.verify_token` và đoạn secret trên đường dẫn webhook). Truy cập **Cloudflare Dashboard → Workers & Pages → `ltr` → Observability (Logs) → Query Builder** và lưu sẵn 3 bộ truy vấn sau:

### Truy vấn 1 — Lỗi HTTP `5xx` theo từng đường dẫn (`5xx_by_route`)
Dùng khi người dùng báo lỗi thao tác hoặc `ops-ping` báo lỗi máy chủ. Dòng log truy cập do `createSafeLogger` (`src/middleware/common.ts`) phát ra có dạng `{"level":"info","requestId":"...","method":"...","path":"...","status":500,"durationMs":...}`, đi kèm dòng chi tiết lỗi từ `handleAppError` có cùng `requestId` (`{"level":"error","requestId":"...","code":"INTERNAL","errorName":"..."}`).

- **Điều kiện lọc (Filters):**
  - `status` `>=` `500`
- **Nhóm & Thống kê (Group by /Calculations):**
  - `COUNT` nhóm theo `path`, `method`, `status`
- **Cách tra nguyên nhân gốc:** Sao chép giá trị `requestId` của dòng `status >= 500`, mở bộ lọc thứ hai tìm `requestId = "<giá trị>"` và `level = "error"` để đọc trường `code` và `errorName` / `message`.

### Truy vấn 2 — Lỗi thông báo / Chuyển dự phòng Durable Object BXH (`leaderboard_do_issues`)
Dùng khi nghi ngờ BXH không đẩy thời gian thực hoặc Durable Object gặp sự cố (`src/services/notify-leaderboard.ts`, `src/routes/leaderboard.ts`, `src/routes/live.ts`).

- **Điều kiện lọc (Filters):**
  - `event` `IN` `("leaderboard_notify_error", "leaderboard_do_fallback", "leaderboard_live_upgrade_error")`
- **Nhóm & Thống kê (Group by):**
  - `COUNT` nhóm theo `event`, `eventId`, `errorCode`, `reason`
- **Ý nghĩa từng giá trị `event` thực tế trong mã nguồn:**
  - `leaderboard_notify_error` (kèm `eventId`, `errorCode` như `DO_NOTIFY_FAILED` hoặc `DO_HTTP_<status>`): đường chấm điểm không đánh thức được phòng BXH sau khi ghi D1.
  - `leaderboard_do_fallback` (kèm `eventId`, `reason` thuộc `binding_missing | non_200 | invalid_payload | rpc_error`): API đọc BXH không lấy được snapshot từ DO nên đã tự động đọc dự phòng từ D1.
  - `leaderboard_live_upgrade_error` (kèm `eventId`, `errorCode`): lỗi nâng cấp kết nối WebSocket `/api/events/:slug/live` vào DO.

### Truy vấn 3 — Chạm trần tốc độ / Hạn mức Strava `429` (`strava_rate_limited`)
Dùng để theo dõi mọi lần Strava API trả mã `429` ở cả luồng nền `waitUntil` (webhook, backfill), Cron lẫn API trực tiếp (`src/strava/client.ts`, `src/cron.ts`, `src/middleware/common.ts`).

- **Điều kiện lọc chính (Filters — lưu dưới tên `strava_rate_limited`):**
  - `event` `=` `"strava_rate_limited"` *(do `StravaClient` phát ra với cấu trúc `{"level":"warn","event":"strava_rate_limited","status":429,"usage15min":...,"limit15min":...,"usageDaily":...,"limitDaily":...}` — tuyệt đối không chứa token hay `athlete_id`)*.
- **Nhóm & Thống kê (Group by):**
  - `COUNT`, `MAX(usage15min)`, `MAX(usageDaily)` theo khung thời gian 15 phút.
- **Bộ lọc mở rộng khi cần kiểm tra thêm điều tiết nội bộ:**
  - Nhánh API từ chối sớm cho người dùng (`/streams`, bấm đồng bộ lại quá nhanh `RESYNC_TOO_SOON`): `status` `=` `429` (nhóm theo `path`, `method`).
  - Nhánh Cron tự phanh ở ngưỡng 80% (`src/cron.ts` phát `event = "cron_completed"`): `event` `=` `"cron_completed"` **VÀ** (`stoppedReason` `IN` `("rate_limited", "near_limit")` **HOẶC** `stoppedByBudget` `=` `true`).
- **Kiểm chứng nhanh trong D1 khi cần xem số bản ghi đang chờ vì `429`:**
  ```bash
  pnpm exec wrangler d1 execute clb-race --remote --command \
    "SELECT status, last_error, COUNT(*) AS cnt FROM webhook_events WHERE status IN ('pending','failed') GROUP BY status, last_error;"
  ```

---

## 6. Quy trình chuyển tên miền riêng & Mở kết nối theo đợt (`T5.12`)

Trước khi mở rộng từ nhóm Pilot sang toàn CLB (~100 VĐV), bắt buộc chuyển khỏi tên miền thử nghiệm `ltr.uprace.workers.dev` sang tên miền riêng của CLB (ví dụ `race.<ten-clb>.vn`) để không lẫn thương hiệu bên thứ ba và tuân thủ quy định nhận diện của Strava (`docs/21 §8 ý 13`).

### 6.1 Thứ tự 6 bước chuyển tên miền riêng (thực hiện trước ngày mở đăng ký đợt 1)

> [!NOTE]
> **Dành cho kỹ thuật viên / Dev trực:** Thực hiện tuần tự đúng từ Bước 1 → Bước 6 trong khung giờ thấp điểm (không làm ngược thứ tự để tránh lỗi OAuth callback và `403` WebSocket `Origin`).

1. **Gắn Custom Domain cho Worker:**
   - Vào **Cloudflare Dashboard → Workers & Pages → `ltr` → Settings → Domains & Routes → Add → Custom Domain**.
   - Nhập tên miền con của CLB (ví dụ `race.<ten-clb>.vn`) và chờ trạng thái chứng chỉ SSL báo **Active**.
2. **Cập nhật `APP_URL` và `OPS_HEALTH_URL`:**
   - Sửa `vars.APP_URL` trong `wrangler.jsonc` thành `"https://race.<ten-clb>.vn"` (không có dấu `/` ở cuối), mở PR → gộp vào `main` → chờ CI deploy xanh.
   - Trong GitHub Repository **Settings → Secrets and variables → Actions → Variables**, đặt `OPS_HEALTH_URL` = `https://race.<ten-clb>.vn/api/ops/health`.
3. **Đổi Authorization Callback Domain trên ứng dụng Strava:**
   - Mở https://www.strava.com/settings/api (app prod `302438`) → cập nhật trường **Authorization Callback Domain** thành `race.<ten-clb>.vn` (chỉ điền tên miền, không có `https://` hay đường dẫn) → bấm **Save**.
4. **Đăng ký lại Webhook Strava sang tên miền mới:**
   - Xoá subscription trỏ về địa chỉ cũ rồi tạo ngay subscription mới. Vì Bước 2 đã cập nhật `vars.APP_URL` trong `wrangler.jsonc`, CLI tự động đọc tên miền mới và nối `STRAVA_WEBHOOK_PATH_SECRET` từ biến môi trường (không bao giờ truyền secret trực tiếp trên tham số dòng lệnh `argv`):
     ```bash
     read -rs STRAVA_CLIENT_SECRET && export STRAVA_CLIENT_SECRET
     read -rs STRAVA_VERIFY_TOKEN && export STRAVA_VERIFY_TOKEN
     read -rs STRAVA_WEBHOOK_PATH_SECRET && export STRAVA_WEBHOOK_PATH_SECRET

     STRAVA_CLIENT_ID=302438 pnpm strava:webhook -- list
     STRAVA_CLIENT_ID=302438 pnpm strava:webhook -- delete --id <OLD_SUBSCRIPTION_ID>
     STRAVA_CLIENT_ID=302438 pnpm strava:webhook -- create
     ```
     *(Trường hợp cần chỉ định URL thủ công trước khi sửa `wrangler.jsonc`: truyền thêm `--allow-custom-target --callback-url "https://race.<ten-clb>.vn/webhooks/strava"` — CLI vẫn tự nối `STRAVA_WEBHOOK_PATH_SECRET` từ biến môi trường).*
   - Lệnh tự động cập nhật `vars.STRAVA_SUBSCRIPTION_ID` mới vào `wrangler.jsonc` → commit & deploy ngay lập tức.
5. **Kiểm tra khói (Smoke Test) trên tên miền mới bằng tài khoản Admin:**
   - Mở `https://race.<ten-clb>.vn`, bấm **Connect with Strava** → xác nhận đăng nhập thành công về đúng tên miền mới. *(Lưu ý: vì cookie phiên `sid` gắn theo tên miền, mọi thành viên từng đăng nhập ở địa chỉ cũ đều cần bấm đăng nhập lại 1 lần trên địa chỉ mới).*
   - Mở trang **Bảng xếp hạng** của một sự kiện công khai → xác nhận góc trên hiện huy hiệu xanh **Trực tiếp** (chứng tỏ bắt tay WebSocket khớp `Origin === APP_URL`).
   - Kiểm tra `curl -i -X POST https://race.<ten-clb>.vn/webhooks/strava` trả `404` và chạy thử workflow **Ops health ping** xác nhận xanh.
6. **Tắt đường dẫn `workers.dev` cũ & Bật gói Workers Paid ($5/tháng):**
   - Trong **Settings → Domains & Routes**, tắt route `*.workers.dev` để thành viên không truy cập nhầm địa chỉ cũ.
   - Bật gói **Workers Paid ($5/tháng)** từ ngày mở đăng ký đợt 1 đến hết mùa giải để gỡ giới hạn CPU 10 ms/request và nâng D1 Time Travel lên 30 ngày.

### 6.2 Quy trình mở kết nối theo đợt (~25 VĐV / ngày) cho toàn CLB
- **Vì sao phải chia đợt?** Nếu 100 VĐV cùng kết nối sau khi giải đã bắt đầu, mỗi tài khoản cần ~22 lượt gọi Strava để quét lịch sử, tổng cộng ~2.200 lượt — vượt trần 2.000 lượt/ngày của Strava. Ngược lại, VĐV kết nối và bấm **Tham gia sự kiện** **trước ngày khai mạc** tốn **0 lượt quét lịch sử**!
- **Lịch mở kết nối chuẩn của Admin BTC:**
  1. **Trước khai mạc ≥ 7 ngày:** Tạo sự kiện chính thức qua **Quản lý sự kiện → Tạo sự kiện**, đối chiếu mục **Tóm tắt thể lệ tự động** khớp 100% với điều lệ giải và bấm **Công bố**.
  2. **Chia danh sách CLB thành 4 đợt (~25 VĐV / ngày, theo đội hoặc bảng chữ cái):**
     - **Ngày -7 đến Ngày -4 trước khai mạc:** Mỗi ngày gửi link tên miền mới + trang `/help` + `/privacy` cho **~25 VĐV** để hoàn tất **Connect with Strava → Đồng ý điều khoản → Tham gia sự kiện & Chọn đội**.
     - **Ngày -3 đến Ngày -1:** Nhắc các thành viên còn sót kết nối nốt; Admin kiểm tra ô **Hạn mức Strava** và **Hàng chờ đồng bộ** cuối mỗi ngày (mục tiêu ≥ 80% VĐV tham gia xong trước giờ khai mạc `00:00` Ngày 1).
  3. **48 giờ đầu sau khai mạc (Theo dõi tăng cường):** Admin trực kiểm tra 4 ô sức khoẻ đầu trang sự kiện và Dev trực xem Workers Logs **2 lần/ngày** (08:00 sáng và 21:00 tối).

---

## 7. Phân loại sự cố (`P0 / P1 / P2`), Khi nào gọi Dev & Danh bạ trực

### 7.1 Bảng phân loại mức độ sự cố (`docs/21 §8 ý 8`)

| Mức độ | Định nghĩa nhận biết | Thời hạn phản hồi & Cách xử lý |
|:---:|---|---|
| **P0 — Khẩn cấp** | - Lộ bất kỳ dữ liệu riêng tư nào của VĐV cho thành viên khác (bản đồ, nhịp tim, giờ chạy, chi tiết bài `Only Me`).<br/>- Sai điểm hoặc mất thứ hạng hàng loạt trên Bảng xếp hạng.<br/>- Mất dữ liệu hoặc hỏng cơ sở dữ liệu.<br/>- Toàn bộ VĐV không đăng nhập Strava hoặc không đồng bộ được bài chạy. | **Phản hồi ≤ 30 phút · Sửa nóng (Hotfix) ngay trong ngày.**<br/>1. Admin BTC gọi điện trực tiếp cho Dev trực.<br/>2. Nếu liên quan lộ dữ liệu hoặc sai lệch BXH nghiêm trọng: Admin BTC vào **Quản lý sự kiện** bấm nút đỏ **Khoá sự kiện** (nhập lý do ≥ 10 ký tự) để tạm ẩn trang sự kiện và đóng băng BXH trong lúc chờ Dev khắc phục.<br/>3. Sau khi Dev sửa xong (có kiểm thử hồi quy) và mở khoá, bấm **Chấm lại toàn giải** nếu sự cố có ảnh hưởng điểm số. |
| **P1 — Cao** | - Sai kết quả chấm điểm ở một trường hợp thiết bị/bài chạy cá biệt.<br/>- Lỗi giao diện làm kẹt một thao tác quản trị hoặc đăng ký của một số VĐV.<br/>- Email `ops-ping` báo đỏ liên tiếp ≥ 2 lần (≥ 60 phút) chưa tự hết. | **Phản hồi ≤ 4 giờ · Xử lý trong 24–48 giờ.**<br/>Admin BTC ghi nhận mã hoạt động / thời điểm (không đăng tên hay ảnh cá nhân của người khác lên GitHub Issue công khai) và nhắn kênh trực kỹ thuật. Sửa ngay trong giải nếu không làm thay đổi quy tắc tính điểm chung; nếu đổi luật chấm thì trình BTC quyết định. |
| **P2 — Thấp** | - Câu chữ chưa tự nhiên, lệch bố cục nhỏ trên màn hình, đề xuất thêm tiện ích hoặc bộ lọc mới. | **Ghi nhận vào Backlog giai đoạn sau.**<br/>Ghi chú vào sổ tay vận hành để tổng hợp trong buổi họp rút kinh nghiệm (Retro) sau khi chốt giải; không sửa giao diện lặt vặt giữa lúc giải đang chạy ổn định. |

### 7.2 Bảng phân định nhanh: Khi nào Admin BTC tự xử lý vs Khi nào gọi Dev trực?

| Tình huống gặp phải | Người xử lý | Làm ngay tại đâu |
|---|:---:|---|
| VĐV hỏi vì sao bài chạy bị loại / chờ duyệt / thiếu km | **Admin BTC** | Tab **Đối soát** → xem **Phân rã mã lý do** / bấm **Đối chiếu Strava** → **Đồng bộ lại VĐV** ([Mục 3.1](#31-tình-huống-a--vđv-báo-thiếu-km)). |
| Bài chạy nhảy GPS vào hàng chờ duyệt; VĐV vào diện nghi vấn | **Admin BTC** | Tab **Duyệt hoạt động** (**Duyệt hợp lệ** / **Từ chối**) & tab **Giám sát nghi vấn** (**Xoá cờ 14 ngày** / **Chặn VĐV**). |
| Gỡ chặn nhầm; xét duyệt đơn kháng nghị của VĐV | **Admin BTC** *(2 người độc lập với kháng nghị)* | Tab **Chặn & kháng nghị** ([Mục 3.2](#32-tình-huống-b--chặn-nhầm-vđv-rồi-gỡ-chặn-kèm-quy-trình-kháng-nghị-2-admin-br-20)). |
| Đổi thông tin giải, thêm đội trước giờ khai mạc, chuyển chế độ hiển thị BXH (`members` ⇄ `self_only`) / nhật ký CLB (`off` / `summary`), chốt giải, mở khoá giải, xuất CSV | **Admin BTC** | Trang quản trị sự kiện (`/admin/events/:id` → tab **Cấu hình luật → 4. Quyền hiển thị Nhật ký & Bảng xếp hạng** → **Lưu thay đổi**). |
| Cấp thêm hoặc thu hồi quyền Quản trị viên (`admin` / `member`) cho thành viên BTC | **Dev trực** | Sau khi thành viên đó đã đăng nhập Strava ít nhất 1 lần: chạy `pnpm user:role -- --athlete <id> --role admin --remote` (hoặc `--role member` khi thu hồi). |
| Ô **Tiến trình định kỳ** báo trễ, `ops-ping` báo đỏ liên tiếp, lỗi `500`, mất kết nối Webhook trên toàn giải, cần khôi phục D1 hoặc xoay vòng Secret | **Dev trực** | Kiểm tra Workers Logs ([Mục 5](#5-ba-truy-vấn-lưu-sẵn-trên-cloudflare-workers-logs-t52)) & thực hiện quy trình kỹ thuật ở [Mục 4](#4-bảng-xử-lý-sự-cố-kỹ-thuật--vận-hành). |

### 7.3 Khung danh bạ phân công trực mẫu (lưu bản điền tên thật ở sổ nội bộ BTC ngoài kho mã nguồn)

> [!IMPORTANT]
> Không ghi họ tên thật, số điện thoại cá nhân hay email cá nhân vào tệp này trong kho mã nguồn. BTC sao chép bảng dưới đây vào tài liệu điều hành nội bộ của CLB trước ngày khai mạc và điền đầy đủ thông tin liên lạc:

| Vai trò trực | Mã định danh trên Nhật ký | Ca trực phụ trách | Kênh liên lạc thường trực | Kênh khẩn cấp (`P0`) |
|---|:---:|---|---|---|
| **Admin BTC trực chính** | `ADM-01` | Trực ngày chẵn & chốt đối soát | Nhóm chat điều hành BTC CLB | Điện thoại trực tiếp |
| **Admin BTC trực chéo (độc lập `BR-20`)** | `ADM-02` | Trực ngày lẻ & xử lý kháng nghị chéo của `ADM-01` | Nhóm chat điều hành BTC CLB | Điện thoại trực tiếp |
| **Kỹ thuật viên / Dev trực** | `DEV-01` | Theo dõi `ops-ping`, Workers Logs, hỗ trợ `P0`/`P1` | Nhóm chat kỹ thuật BTC | Điện thoại trực tiếp (phản hồi ≤ 30 phút với `P0`) |
| **Chủ quản tài khoản Hạ tầng & Strava App** | `OWN-01` | Duyệt cổng `production-migrations`, quản lý Cloudflare & Strava App `302438` | Nhóm chat kỹ thuật BTC | Điện thoại trực tiếp |
