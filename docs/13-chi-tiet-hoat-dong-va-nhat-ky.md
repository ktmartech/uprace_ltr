# 13 — Chi tiết hoạt động & Nhật ký hoạt động công khai trong CLB

Bổ sung cho [02](02-phan-tich-nghiep-vu.md) (UC-10, BR-25..28), [05](05-tich-hop-strava.md) §7, [07](07-api-spec.md) và [09](09-chong-gian-lan-va-truong-du-lieu.md). Mockup: mục menu **Nhật ký hoạt động** (trang riêng, ngang hàng Sự kiện / Bảng xếp hạng / Tiến độ của tôi) và trang **Chi tiết hoạt động** (`mockup/`).

## 1. Hai màn hình mới

1. **Nhật ký hoạt động** (mục menu riêng, trên cả desktop và thanh điều hướng mobile): danh sách hoạt động mới nhất của **mọi VĐV** trong sự kiện đang chọn, mọi thành viên đăng nhập đều xem được. Không còn là tab con của trang sự kiện, để vào thẳng từ bất kỳ đâu.
2. **Chi tiết hoạt động** (trang riêng): bố cục kiểu Strava. Mở bằng cách bấm vào một dòng ở: nhật ký, "Nhật ký của tôi", hoặc hàng chờ duyệt của admin.

### Trang sự kiện: tách "Tiến độ" và "Nhật ký của tôi"

Trước đây một tab "Tiến độ & Hoạt động của tôi" chứa cả biểu đồ tiến độ lẫn bảng hoạt động, bảng bị bó hẹp bởi cột phụ bên phải. Nay tách thành hai tab:

| Tab | Nội dung | Layout |
|-----|----------|--------|
| **Tiến độ của tôi** | Dải 5 chỉ số (km thực, km điểm, ngày hợp lệ, hạng, bài chờ duyệt), thẻ tiến độ & biểu đồ 14 ngày, nút sang nhật ký | 2 cột: nội dung + cột phụ (đồng bộ & bảo mật) |
| **Nhật ký của tôi** | Bảng hoạt động của chính VĐV + kết quả chấm, lọc/sắp xếp/phân trang, giải trình, bấm ngày để mở chi tiết | **Full chiều ngang**, không cột phụ |

## 2. Vấn đề cốt lõi: "mọi người xem log của mọi user" và điều khoản Strava

[05 §7](05-tich-hop-strava.md) trích điều khoản: *"You may not display or disclose Strava Data related to other users, even if such data is publicly viewable on the Strava Platform."* BXH đã nằm trong vùng rủi ro này; **nhật ký hoạt động từng buổi còn nhạy cảm hơn BXH** vì lộ chi tiết từng bài chạy.

Kết luận nghiên cứu: không thể loại bỏ rủi ro, chỉ **giảm thiểu và cho BTC chọn mức độ** bằng cấu hình `rules_json.activity_log.visibility`:

| Mức | Thành viên khác thấy gì | Rủi ro điều khoản | Khuyến nghị |
|-----|-------------------------|-------------------|-------------|
| `off` | Không có nhật ký công khai; chỉ xem hoạt động của chính mình | Thấp nhất (tương đương mức Strava cho phép) | Dùng nếu Strava từ chối app review |
| `summary` (**mặc định**) | Ngày, cự ly, pace TB, km điểm, trạng thái hợp lệ | Trung bình: cùng loại số liệu tổng hợp với BXH | Dùng khi đã được duyệt hoặc nhận phản hồi chấp thuận |
| `full` | Thêm pace và splits từng km | Cao | Chỉ bật khi Strava xác nhận bằng văn bản |

Quy tắc cứng, **không cấu hình được** (với mọi mức): bản đồ/tuyến đường, nhịp tim, cadence, tên hoạt động, ảnh, vị trí xuất phát chỉ chủ hoạt động và admin xem được.

Đề xuất bước kiểm chứng: trong hồ sơ app review ([05 §7](05-tich-hop-strava.md)) hỏi riêng về **nhật ký từng hoạt động** (không chỉ BXH). Nếu câu trả lời không rõ, mặc định chuyển `off` trước khi go-live.

**Đã chốt ([20 §8 ý 2](20-roadmap-buoc-4-admin-va-van-hanh.md)):** mặc định trong code vẫn là `summary`, nhưng `rules_json` của sự kiện pilot/prod đặt `activity_log.visibility = "off"` cho tới khi Strava trả lời bằng văn bản; đổi cờ là đủ, không sửa code.

## 3. Ma trận hiển thị theo người xem

| Thông tin | Khách (chưa login) | Thành viên khác | Chủ hoạt động | Admin |
|-----------|:---:|:---:|:---:|:---:|
| Xem nhật ký / chi tiết | Không (cổng đăng nhập) | Theo `visibility` | Có | Có |
| Tên VĐV, đội | — | ✓ | ✓ | ✓ |
| Ngày chạy | — | ✓ | ✓ | ✓ |
| **Giờ chạy** | — | **Ẩn** | ✓ | ✓ |
| Cự ly, thời gian di chuyển, pace TB | — | ✓ | ✓ | ✓ |
| Km điểm, hệ số, trạng thái hợp lệ | — | ✓ | ✓ | ✓ |
| Pace/splits từng km | — | Chỉ khi `full` | ✓ | ✓ |
| Bản đồ tuyến | — | Ẩn | ✓ | ✓ |
| Độ cao, nhịp tim, cadence | — | Ẩn | ✓ | ✓ |
| Thiết bị (tên đồng hồ) | — | Ẩn (nên ẩn; mockup còn hiện) | ✓ | ✓ |
| **Mã lý do / cờ nghi vấn** (`SPLIT_TOO_FAST`…) | — | **Ẩn** (chỉ hiện "Hợp lệ / Chờ duyệt / Bị loại") | ✓ (kèm giải thích) | ✓ |
| Điểm rủi ro, chỉ số stream, hash, gear | — | Ẩn | Ẩn | ✓ |
| Dòng xử lý (webhook → chấm → BXH) | — | Ẩn | ✓ | ✓ |
| Nút Duyệt/Loại/Chặn VĐV (mở hộp thoại giải thích + lý do bắt buộc, [15](15-phe-duyet-ly-do-va-nhat-ky-quyet-dinh.md)) | — | — | — | ✓ |
| Lý do BTC ghi đè hoạt động này | — | Ẩn | ✓ | ✓ |

Lý do các hàng đáng chú ý:
- **Ẩn giờ chạy với người khác:** lịch chạy đều đặn tiết lộ thói quen sinh hoạt, tăng rủi ro bị theo dõi.
- **Ẩn mã lý do với thành viên khác:** đúng nguyên tắc [10 §1](10-giam-sat-va-chan-user.md) — tránh bêu riếu và tránh dạy người khác cách né luật.
- **Hoạt động `only_me` / riêng tư** ([BR-16](02-phan-tich-nghiep-vu.md)): vẫn được tính điểm, nhưng thành viên khác thấy dòng "Hoạt động riêng tư", không có pace, tên hay chi tiết; mở chi tiết cũng chỉ thấy thông báo.
- **VĐV bị chặn:** hoạt động của họ trong nhật ký hiển thị "Bị loại"; không hiển thị lý do nội bộ ([BR-19](02-phan-tich-nghiep-vu.md)).

## 4. Trang chi tiết hoạt động (bố cục kiểu Strava)

Bố cục từ trên xuống:

1. **Tiêu đề:** avatar VĐV, tên · đội, tên hoạt động ("Chạy bộ buổi sáng"), ngày giờ · thiết bị · mã `#id`, nhãn trạng thái; nút **Xem trên Strava** (chủ và admin).
2. **Dải 6 chỉ số lớn** (như Strava): Cự ly · Thời gian di chuyển · Pace TB · Độ cao tăng · Nhịp tim TB · Cadence TB. Người xem không đủ quyền thấy `—` mờ ở các ô bị ẩn.
3. **Hai cột** (desktop; mobile xếp một cột):
   - **Cột chính:** bản đồ tuyến (SVG minh hoạ trong mockup; thật sự lấy lúc xem) → biểu đồ theo km (pace, nhịp tim, độ cao) → bảng **Splits** từng km có thanh pace; km quá nhanh tô vàng + nhãn "Quá nhanh" (chỉ chủ và admin).
   - **Cột bên:** thẻ **Kết quả chấm điểm** (cự ly tính điểm, hệ số ngày, km điểm, danh sách mã lý do kèm giải thích) → thẻ **Phân tích chống gian lận** (admin: điểm rủi ro, cờ, chỉ số stream, thời gian dừng, gear, `polyline_hash`, `stream_hash`, nút Duyệt/Loại/Chặn VĐV) → **Dòng xử lý** → ghi nhận "Powered by Strava".
4. Thành viên khác thấy bản đồ/nhịp tim bằng thẻ khoá giải thích lý do ("theo điều khoản Strava…") thay vì ô trống.

Điểm vào trang: menu Nhật ký hoạt động (mọi người), "Nhật ký của tôi" (bấm ngày), hàng chờ duyệt trong tab *Duyệt hoạt động* của trang sự kiện ([12 §0](12-quan-ly-su-kien.md)). Nút Quay lại về đúng nơi đã mở.

## 5. Nhật ký hoạt động (trang riêng)

- Đầu trang: tiêu đề, tên sự kiện đang áp dụng (và mức `visibility` của sự kiện đó), số hoạt động.

- Cột: VĐV (avatar, đội), Hoạt động (tên + ngày), Cự ly, Pace, Km điểm, Trạng thái; **admin có thêm cột Rủi ro**.
- Lọc: tìm theo tên VĐV hoặc mã hoạt động; trạng thái; đội. Hiển thị 24 dòng mới nhất, còn lại lọc để thu hẹp (bản thật dùng phân trang cursor).
- Dòng bấm được (cả bàn phím Enter/Space).
- `visibility = off`: thành viên thấy thông báo "BTC chưa mở nhật ký"; admin vẫn xem được.

## 6. Nguồn dữ liệu (lưu gì, lấy lúc xem gì)

Tuân thủ [09 §1](09-chong-gian-lan-va-truong-du-lieu.md) (không lưu polyline/stream thô):

| Hiển thị | Lấy từ | Ghi chú |
|----------|--------|---------|
| Cự ly, thời gian, pace TB, thiết bị, độ cao tăng, avg HR/cadence | `activities` (đã lưu) | |
| Km điểm, hệ số, trạng thái, mã lý do | `activity_results` | `final_status` đã gộp override |
| Splits (pace từng km), Laps, Best Efforts, Công suất, Calo | `activities.splits_json`, `laps_json`, `best_efforts_json`, `avg_watts`, `weighted_avg_watts`, `max_watts`, `calories`, `kilojoules`, `elev_high_m`, `elev_low_m` | `member` (`visibility = full`) chỉ nhận `{d, t}`; toàn bộ HR/độ cao/GAP/Laps/Best Efforts/Công suất chỉ `owner` và `admin` |
| Chỉ số stream, hash, gear | `activities.metrics_json`, `polyline_hash`, `stream_hash`, `gear_id` | Chỉ admin |
| **Bản đồ đường phố & đồ thị phân tích liên tục** | **Gọi Strava lúc xem** (`GET /activities/{id}/streams?keys=distance,time,velocity_smooth,heartrate,altitude,cadence,watts,grade_smooth,temp,moving,latlng`, proxy bằng token đã mã hoá của chủ hoạt động), **0 ghi DB** | Chỉ chủ và admin; tính vào rate limit ([05 §5](05-tich-hop-strava.md)), giới hạn 10 req/phút/user, gần quota → `503`; cache bộ nhớ isolate ≤ 5 phút; chủ revoke thì không có. Bản đồ nền đường phố **Leaflet** (OSM / CARTO Light & Dark, tô màu theo Pace/HR/Độ cao, cọc số km, đồng bộ con trỏ hai chiều + tooltip tức thời theo từng biểu đồ Pace/GAP/HR/Độ cao/Cadence/Công suất/Nhiệt độ; tự fallback sang SVG chuẩn hoá nếu thiếu `track`) |
| Dòng xử lý | `webhook_events` + `audit_logs` | |

Mockup: tuyến, splits và nhịp tim được **sinh giả lập** từ id hoạt động (ổn định giữa các lần xem), không phải dữ liệu thật.

## 7. Quyền riêng tư & chống lạm dụng

1. **Che dữ liệu ở server, không chỉ ở giao diện.** API trả về bản chiếu (projection) theo vai trò; trường bị ẩn **không có** trong JSON (xem §8). Giao diện ẩn chỉ là lớp trình bày.
2. **Ghi audit khi admin xem dữ liệu chủ-sở-hữu-only** của người khác (bản đồ, nhịp tim): `audit_logs.action = 'view_private_activity'`. Hạn chế lạm quyền, phục vụ giải trình với VĐV.
3. **Chống thu thập hàng loạt:** endpoint nhật ký giới hạn tốc độ theo user (vd 60 req/phút), phân trang cursor, không có xuất CSV cho thành viên thường.
4. **Đồng ý rõ ràng:** màn hình consent khi tham gia ([02](02-phan-tich-nghiep-vu.md) UC-02) phải nói rõ "thành viên khác trong CLB xem được ngày, cự ly, pace và trạng thái từng hoạt động của bạn" (theo mức `visibility`).
5. **Vòng đời dữ liệu:** VĐV revoke trên Strava hoặc được Admin xoá tài khoản theo yêu cầu → hoạt động biến khỏi nhật ký (xoá cứng dữ liệu Strava + ẩn danh `users`, UC-08). Hoạt động bị xoá trên Strava cũng biến khỏi nhật ký.
6. **Sai lệch có thể gây hiểu nhầm:** trạng thái "Cần duyệt" hiển thị công khai có thể gây ngờ vực VĐV vô tội. **Đã chốt ([20 §8 ý 11](20-roadmap-buoc-4-admin-va-van-hanh.md)):** thành viên khác thấy "Đang xử lý"; chủ hoạt động vẫn thấy "Chờ duyệt" kèm lý do.

## 8. API đề xuất

| Method | Path | Mô tả |
|--------|------|-------|
| GET | `/api/events/:slug/activities?athlete=&team=&status=&q=&cursor=&limit=` | Nhật ký. Dòng đã chiếu theo `visibility` và vai trò; `403` nếu `off` và không phải admin. |
| GET | `/api/activities/:id` | Chi tiết, **chiếu theo người xem**: `tier = admin \| owner \| member`. Trường ẩn bị loại bỏ khỏi JSON. `404` nếu `only_me` và không phải chủ/admin (tránh lộ sự tồn tại). |
| GET | `/api/activities/:id/streams` | Bản đồ + chuỗi HR/độ cao/pace theo km, lấy trực tiếp từ Strava. Chỉ chủ hoặc admin; admin gọi sẽ ghi audit. |
| POST | `/api/admin/events/:id/activities/:activityId/override` | Đã có ([07 §5](07-api-spec.md)); nút Duyệt/Loại trong trang chi tiết dùng endpoint này. |

Ví dụ phản hồi `GET /api/activities/:id` cho thành viên khác (`tier = member`):

```json
{
  "tier": "member",
  "id": 1360884120,
  "athlete": { "id": 6, "name": "Nguyễn Tất Thủy", "team": "Đội Tia Chớp" },
  "date": "2026-11-29",
  "sport": "Run",
  "distance_km": 14.2,
  "moving_time_s": 4518,
  "avg_pace_s_per_km": 318,
  "result": { "status": "valid", "counted_km": 14.2, "multiplier": 2, "points_km": 28.4 }
}
```

Không có: giờ chạy, `splits`, `device`, `reasons`, `risk_score`, hash, bản đồ. Với `tier = owner` thêm `start_time`, `splits`, `reasons[]` (kèm giải thích), `avg_hr`, `elev_gain_m`…; `tier = admin` thêm `risk_score`, `metrics`, `hashes`, `gear`, `timeline`.

## 9. Cấu hình

```json
"activity_log": {
  "visibility": "summary",
  "map_hr_cadence": "owner_and_admin"
}
```

- `visibility`: `off | summary | full` (bảng §2). Cấu hình **theo từng sự kiện**, ở tab "Cấu hình luật" trong trang tạo/sửa sự kiện (mục chống gian lận & nghi vấn).
- `map_hr_cadence`: hiện cố định `owner_and_admin`, ghi ra JSON để rõ ràng và để thêm lựa chọn sau nếu Strava cho phép.

## 10. Câu hỏi còn mở

1. Strava có chấp thuận hiển thị `summary` cho thành viên khác trong nhóm kín đã đồng ý không? Cần phản hồi bằng văn bản từ app review.
2. Có nên cho VĐV tự chọn ẩn từng hoạt động khỏi nhật ký (ngoài `only_me` trên Strava)? Tác dụng riêng tư tốt hơn, nhưng làm BXH khó kiểm chứng.
3. ~~Hiển thị thiết bị cho thành viên khác~~ **Đã chốt:** ẩn với thành viên khác (theo ma trận §3), mockup còn hiện là sai khác có chủ đích.
4. ~~Cache bản đồ/stream~~ **Đã chốt:** chỉ cache trong bộ nhớ isolate ≤ 5 phút, không ghi D1/KV/Cache API ([20 §8 ý 3](20-roadmap-buoc-4-admin-va-van-hanh.md)).
