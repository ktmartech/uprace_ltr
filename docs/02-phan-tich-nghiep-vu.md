# 02 — Phân tích nghiệp vụ

## 1. Mục tiêu & phạm vi

**Mục tiêu:** CLB (~100 VĐV) tổ chức các giải chạy nội bộ theo luật kiểu UpRace, có BXH cá nhân/đội cập nhật gần real-time, không phải nhập tay, không phải đối soát Excel.

**Trong phạm vi (MVP):**
- Đăng nhập bằng Strava; tự động lấy hoạt động.
- Nhiều sự kiện (giải) theo thời gian, mỗi sự kiện có bộ luật riêng.
- Đội trong sự kiện; BXH cá nhân, đội (tổng + trung bình), theo giới tính.
- Trạng thái hợp lệ từng hoạt động + lý do; admin duyệt/ghi đè.
- Tiến độ hoàn thành.

**Ngoài phạm vi (giai đoạn sau):** huy hiệu, thông báo Zalo/Telegram, quyên góp, ứng dụng di động, nhiều nguồn dữ liệu ngoài Strava.

## 2. Vai trò

| Vai trò | Quyền |
|---------|-------|
| Khách (chưa login) | Xem trang giới thiệu, xem dashboard tổng quan toàn bộ sự kiện ([14](14-dashboard-tong-quan.md)). **Không xem BXH, nhật ký hoạt động** (xem §6 – điều khoản Strava). |
| VĐV | Login, đăng ký sự kiện, chọn đội, xem BXH, xem hoạt động của mình + lý do, yêu cầu đồng bộ lại. |
| Đội trưởng | Như VĐV + xem chi tiết thành viên đội, duyệt thành viên vào đội (tuỳ chọn). |
| Admin (BTC) | Tạo/sửa sự kiện & luật, quản lý đội, duyệt hoạt động bị gắn cờ, ghi đè hợp lệ, đồng bộ lại, khoá/chốt kết quả, xuất CSV. |

## 3. Use case chính

1. **UC-01 Kết nối Strava:** VĐV bấm "Connect with Strava" → cấp quyền → hệ thống tạo tài khoản, lưu token, **backfill** hoạt động trong các sự kiện đang chạy.
2. **UC-02 Tham gia sự kiện:** chọn sự kiện đang mở đăng ký → chọn đội (nếu sự kiện có đội) → đồng ý điều khoản chia sẻ dữ liệu trong CLB.
3. **UC-03 Ghi nhận hoạt động tự động:** VĐV chạy, upload lên Strava → webhook → hệ thống lấy chi tiết, chấm luật, cập nhật BXH, đẩy WebSocket.
4. **UC-04 Sửa/xoá trên Strava:** đổi môn (Run→Ride), đổi riêng tư, xoá → hệ thống chấm lại, BXH tự điều chỉnh.
5. **UC-05 Xem BXH:** cá nhân/đội/giới tính/theo ngày; trang cá nhân có tiến độ hoàn thành.
6. **UC-06 Khiếu nại/duyệt:** hoạt động bị `review`/`rejected` → VĐV xem lý do → admin ghi đè kèm ghi chú (audit log).
7. **UC-07 Chốt giải:** hết hạn sự kiện + 72h ân hạn → admin "Finalize" → khoá dữ liệu, BXH đóng băng, xuất kết quả.
8. **UC-08 Huỷ kết nối & xoá dữ liệu:** VĐV revoke trên Strava → webhook deauthorize (hoặc gửi yêu cầu để Admin xoá qua trang quản trị) → xoá token & dữ liệu Strava, ẩn danh hồ sơ.
9. **UC-09 Quản lý vòng đời sự kiện:** admin tạo/sửa sự kiện ở trang riêng, xuất bản/gỡ xuất bản, nhân bản, **khoá** hoặc **kết thúc sớm**. Không có thao tác xoá (xem [12](12-quan-ly-su-kien.md)).
10. **UC-10 Xem nhật ký & chi tiết hoạt động:** mọi thành viên đăng nhập xem nhật ký hoạt động của cả CLB; bấm vào một hoạt động để xem chi tiết kiểu Strava. Mức chi tiết phụ thuộc người xem (khách / thành viên khác / chủ hoạt động / admin) và cấu hình `activity_log.visibility` (xem [13](13-chi-tiet-hoat-dong-va-nhat-ky.md)).
11. **UC-11 Xem dashboard tổng quan:** ở trang Sự kiện, mọi người (kể cả khách) xem số liệu tổng hợp của toàn bộ sự kiện đang công khai: số sự kiện, lượt tham gia, tổng km, hoạt động, tỷ lệ hợp lệ, km 14 ngày (xem [14](14-dashboard-tong-quan.md)).
12. **UC-12 Cấu hình bảng thi đấu:** khi tạo/sửa sự kiện, admin định nghĩa các bảng (cá nhân theo giới tính, đồng đội, bảng chung), mục tiêu hoàn thành từng bảng và danh sách đội (xem [16](16-bang-thi-dau.md)).

## 4. Quy tắc nghiệp vụ (Business Rules)

| Mã | Quy tắc |
|----|---------|
| BR-01 | Một VĐV thuộc tối đa **1 đội / sự kiện**. Được đổi đội trước `team_lock_at`; sau đó chỉ admin đổi. |
| BR-02 | Hoạt động thuộc sự kiện nếu `start_date` (quy đổi về TZ sự kiện) nằm trong `[start_at, end_at]` và VĐV đã đăng ký sự kiện. Đăng ký muộn vẫn tính các hoạt động từ đầu sự kiện (cấu hình `rules_json.count_before_join`, mặc định `true`). |
| BR-03 | Môn hợp lệ theo danh sách `sport_types` của sự kiện (Run, TrailRun, Walk…). |
| BR-04 | Pace trung bình (moving time / distance) trong `[pace_min, pace_max]` theo từng môn. |
| BR-05 | Cự ly ≥ `min_distance_km`. |
| BR-06 | `manual = true` → loại. Không có GPS (không polyline) → loại nếu `require_gps`. Máy chạy bộ (`trainer`) → theo cấu hình. |
| BR-07 | Ghi nhận trong vòng `sync_deadline_hours` (72h) kể từ khi bắt đầu, và trước `end_at + grace`. |
| BR-08 | Các hoạt động chồng lấn thời gian (cùng VĐV) chỉ tính 1, ưu tiên thiết bị đeo > điện thoại > không rõ, rồi cự ly dài hơn. |
| BR-09 | Có split/km nhanh hơn `split_pace_min` hoặc `max_speed` vượt ngưỡng → `review` (không tự loại). |
| BR-10 | Km tính điểm = km thực × hệ số ngày (vd Chủ nhật ×2). Tuỳ chọn giới hạn `daily_cap_km` (áp **trước** hệ số). |
| BR-11 | Hoàn thành = số ngày có ≥1 hoạt động hợp lệ ≥ `finish_min_days` **và** tổng km (thực, không nhân hệ số — cấu hình được) ≥ `finish_min_km[giới tính]`. |
| BR-12 | Xếp hạng: tổng km điểm ↓, số ngày hợp lệ ↓, thời điểm đạt tổng ↑. |
| BR-13 | BXH đội: tổng km điểm của thành viên; thêm BXH trung bình/thành viên (chỉ tính thành viên có ≥1 hoạt động hợp lệ, hoặc tất cả — cấu hình). |
| BR-14 | Admin override luôn thắng luật tự động; bắt buộc ghi lý do; lưu audit. |
| BR-15 | Sau Finalize: không webhook nào thay đổi kết quả; chỉ admin mở khoá. |
| BR-16 | Hoạt động `private`/"Only me": tính nếu VĐV cấp scope `activity:read_all` (mặc định CÓ, để không mất km), nhưng **không bao giờ hiển thị tên/bản đồ** của hoạt động đó cho người khác. |
| BR-17 | Hệ thống tự tính điểm nghi vấn cho từng VĐV (docs/10). Mức `watch`/`suspect` chỉ để báo admin; **không tự chặn**. |
| BR-18 | Chỉ admin được chặn/gỡ chặn. Chặn bắt buộc có mã lý do + ghi chú nội bộ; mọi thao tác vào `audit_logs`. |
| BR-19 | User bị chặn: không có thứ hạng/giải, km không tính vào đội, không được tham gia/đổi đội; vẫn xem trang cá nhân và gửi kháng nghị. |
| BR-20 | Mỗi bản ghi chặn có tối đa 1 kháng nghị mở; admin xử lý kháng nghị phải khác admin đã chặn. |
| BR-21 | **Không xoá sự kiện** (kể cả bản nháp chưa có VĐV): chỉ khoá, kết thúc sớm hoặc gỡ xuất bản. Dữ liệu và `audit_logs` luôn được giữ. |
| BR-22 | **Khoá sự kiện** bắt buộc có lý do (≥ 10 ký tự), ghi `audit_logs`; sự kiện bị ẩn khỏi trang công khai, webhook vẫn lưu nhưng không chấm/không đẩy BXH; mở khoá thì chấm bù. |
| BR-23 | **Kết thúc sớm** là một chiều: đặt `end_at = now`, sự kiện đi tiếp theo vòng đời thường (ân hạn → chốt). Muốn chạy tiếp phải nhân bản. |
| BR-24 | Sự kiện đã khoá hoặc đã kết thúc không thể xuất bản lại, khoá hay kết thúc lần nữa; vẫn sửa được mô tả và xem luật. |
| BR-25 | Nhật ký hoạt động chỉ dành cho người đã đăng nhập và đồng ý chia sẻ. Thành viên khác **không bao giờ** thấy bản đồ, nhịp tim, cadence, tên hoạt động, giờ chạy; chỉ chủ hoạt động và admin thấy. |
| BR-26 | Mã lý do/cờ nghi vấn và điểm rủi ro không hiển thị cho thành viên khác (chỉ trạng thái). Chủ hoạt động thấy mã kèm giải thích; điểm rủi ro, hash, chỉ số stream chỉ admin thấy. |
| BR-27 | Việc che dữ liệu thực hiện ở **server** (API chiếu theo vai trò), không chỉ ở giao diện. Admin xem dữ liệu chủ-sở-hữu-only của người khác phải ghi `audit_logs`. |
| BR-28 | `activity_log.visibility` cấu hình theo sự kiện (`off | summary | full`, mặc định `summary`). Nếu Strava không chấp thuận, chuyển `off`. |
| BR-29 | **Mọi hành động phê duyệt phải kèm giải thích và lý do bắt buộc** (≥ 10 ký tự): duyệt/loại hoạt động, bỏ qua cờ nghi vấn, chặn/gỡ chặn VĐV, xử lý kháng nghị, chốt/mở khoá giải, chấm lại, khoá/mở khoá/kết thúc sớm sự kiện (xem [15](15-phe-duyet-ly-do-va-nhat-ky-quyet-dinh.md)). |
| BR-30 | Mỗi quyết định ghi `audit_logs` (ai, lúc nào, làm gì, đối tượng, lý do, kết quả) trong cùng giao dịch với thay đổi trạng thái; nhật ký chỉ thêm, không sửa/xoá. |
| BR-31 | Hộp thoại xác nhận phải nêu rõ hệ quả của hành động trước khi admin nhập lý do. |
| BR-32 | Chủ hoạt động thấy lý do BTC ghi đè hoạt động của mình; thành viên khác không thấy lý do. Ghi chú nội bộ khi chặn chỉ admin thấy. |
| BR-33 | Mỗi sự kiện có ≥ 1 bảng thi đấu; tên bảng không trùng trong sự kiện. Sự kiện mới tự có 1 bảng chung. |
| BR-34 | Bảng đồng đội bắt buộc có ≥ 2 đội có tên (không trùng) và mục tiêu km của đội. |
| BR-35 | Mục tiêu bảng cá nhân để trống = lấy `finish_min_km` / `finish_min_days` của luật; đặt giá trị = ghi đè luật chỉ cho bảng đó. |
| BR-36 | Sự kiện đã bắt đầu: không xoá bảng đã có VĐV, không đổi hình thức/giới tính của bảng đó. |
| BR-37 | Trang xem trước cho khách (mở link/QR) chỉ hiện siêu dữ liệu sự kiện và số liệu tổng hợp; không hiện thông tin VĐV (xem [24](24-quan-ly-thanh-vien-moi-qua-link-va-phan-quyen.md)). |
| BR-38 | Chỉ Chủ hệ thống (`ADMIN_ATHLETE_IDS`) bổ nhiệm/thu hồi admin; Chủ hệ thống không bị thu hồi trên giao diện; luôn giữ ≥ 2 admin đang hoạt động; bắt buộc lý do và audit. |
| BR-39 | Không gỡ VĐV có quyết định override khỏi sự kiện đã bắt đầu (override không được mất). |
| BR-40 | Admin không tự thêm VĐV vào sự kiện: mời bằng link/QR, VĐV tự đăng nhập và bấm tham gia. Mọi sự kiện công khai mở cho cả CLB. |
| BR-41 | Admin không tự chặn mình; không ai chặn được chủ hệ thống (`ADMIN_ATHLETE_IDS`); muốn chặn một admin thì chủ hệ thống phải thu hồi quyền trước. Kiểm tra ở server. |
| BR-42 | Muốn bổ nhiệm admin phải gỡ hết lệnh chặn đang hiệu lực (toàn CLB và theo giải chưa chốt) trước. Chặn trong giải đã chốt không gỡ được (BR-15) nên không cản việc bổ nhiệm. |

## 5. So sánh phương án

| Phương án | Ưu | Nhược |
|-----------|----|-------|
| **A. Tự xây (tài liệu này)** | Toàn quyền luật, giao diện, thương hiệu CLB; chi phí ~0; dữ liệu của CLB. | Tốn công dev & bảo trì; **phải qua duyệt Strava** và rủi ro điều khoản hiển thị dữ liệu. |
| B. Công cụ sự kiện của UpRace (event.uprace.org) | Luật chuẩn UpRace sẵn, app di động, đã tích hợp Strava/Garmin, không phải xin Strava. | Phụ thuộc nền tảng; tuỳ biến hạn chế; cần kiểm tra điều kiện/chi phí cho tổ chức nhỏ. |
| C. Nền tảng giải online VN (VietRace365, 84race…) | Có sẵn luật pace/ngày, BXH đội. | Thường thu phí/giải; tuỳ biến hạn chế. |
| D. Strava Club leaderboard | Miễn phí, không phải code. | Chỉ BXH tuần, không có luật hợp lệ, không có đội, không có hệ số ngày. |

**Khuyến nghị:** Đi phương án A nếu CLB muốn tổ chức giải thường xuyên với luật riêng **và** chấp nhận bước xin duyệt Strava. Song song, liên hệ thử phương án B làm dự phòng.

## 6. Rủi ro

| # | Rủi ro | Mức | Giảm thiểu |
|---|--------|-----|-----------|
| R1 | **Giới hạn 10 VĐV** của app Strava mới. | Cao – chặn go-live | Nộp app review sớm (tuần 1), mô tả rõ use case CLB nội bộ. Dev/test với ≤10 người trong lúc chờ. Không nâng capacity → no-go với Strava, **không** lách bằng nhiều app; phương án B theo ma trận go/no-go [21 §8 ý 10](21-roadmap-buoc-5-pilot-va-go-live.md). |
| R2 | **Điều khoản API cấm hiển thị dữ liệu Strava của user cho user khác** (kể cả public). BXH vi phạm nguyên văn. Strava chưa có phán quyết chính thức cho "giải nội bộ riêng tư" (dev hỏi trên community hub 2026 vẫn mở). | Cao | (1) Hỏi Strava trực tiếp trong form review, mô tả: chỉ thành viên CLB đã đăng nhập, có đồng ý, chỉ hiển thị tổng km. (2) Chỉ hiển thị **số liệu tổng hợp** (km, số ngày), không bản đồ/tên hoạt động/ảnh của người khác. (3) Thiết kế **nguồn dữ liệu trừu tượng** (`ActivitySource`) để có thể thêm Garmin/nhập file GPX/UpRace nếu Strava từ chối. |
| R3 | Webhook bị lỡ / Strava trễ. | TB | Cron đối soát định kỳ + nút "Đồng bộ lại". |
| R4 | Gian lận (đi xe, đeo đồng hồ cho người khác). | TB | Luật split/max speed → review; admin duyệt; quy chế CLB. Không thể chặn 100%. |
| R5 | Rate limit Strava (200/15 phút, 2.000/ngày). | Thấp | Ngân sách gọi API ở [03 §5](03-kien-truc-ky-thuat.md#5-ngân-sách-quota). |
| R6 | Khiếu nại do luật không minh bạch. | TB | Hiển thị lý do từng hoạt động; công bố thể lệ trong app. |
| R7 | Người bảo trì rời CLB. | TB | Code đơn giản, tài liệu này, IaC (`wrangler.jsonc`), một tài khoản Cloudflare của CLB, runbook vận hành cho admin BTC (`docs/22`, [21 T5.5](21-roadmap-buoc-5-pilot-va-go-live.md)). |
| R8 | Địa chỉ công khai `ltr.uprace.workers.dev` chứa tên thương hiệu UpRace → dễ bị hiểu là sản phẩm của UpRace, bất lợi khi Strava duyệt app. | TB | Chuyển sang tên miền riêng của CLB **trước go-live**; pilot được giữ địa chỉ cũ [21 §8 ý 13](21-roadmap-buoc-5-pilot-va-go-live.md). |

## 7. Đánh giá tính khả thi

| Khía cạnh | Đánh giá |
|-----------|----------|
| Kỹ thuật | **Khả thi cao.** Mọi thành phần có sẵn: Workers (API), D1 (dữ liệu), Durable Objects (WebSocket), Cron (đối soát). Tải nhỏ. |
| Chi phí | Free plan đủ; khuyến nghị Workers Paid $5/tháng khi chạy giải. Domain ~250k–400k/năm (tuỳ chọn). |
| Thời gian | 1 dev fullstack: MVP ~4–5 tuần (xem [08](08-ke-hoach-trien-khai.md)). |
| Pháp lý / nền tảng | **Điểm nghẽn.** Phụ thuộc Strava duyệt. Đây là việc làm **đầu tiên**, trước khi đầu tư nhiều vào code. |
| Vận hành | Thấp: serverless, không server cần vá. Admin cần ~15 phút/ngày duyệt hoạt động gắn cờ trong mùa giải. |

## 8. Chỉ số thành công

- ≥ 90% thành viên kết nối Strava trong tuần đầu.
- Độ trễ từ lúc upload Strava → BXH cập nhật: p95 < 2 phút.
- Khiếu nại sai số km < 2% số hoạt động.
- 0 lần vượt rate limit Strava.
