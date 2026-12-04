# 09 — Trường dữ liệu Strava & chống lách luật

Mục tiêu: loại hoặc gắn cờ các kiểu gian lận phổ biến (đạp xe/đi xe máy ghi thành chạy, GPX giả, tắt/bật tạm dừng để ép pace, copy hoạt động…) mà **không** phạt oan người chạy thật. Không thể chặn 100%; mục tiêu là làm gian lận tốn công hơn lợi ích, và để lại dấu vết cho admin duyệt.

## 1. Nguyên tắc

1. **Luật cứng → loại; tín hiệu mềm → cộng điểm rủi ro → vượt ngưỡng thì `review`.** Một tín hiệu mềm đơn lẻ không bao giờ loại hoạt động.
2. **Ít gọi API nhất có thể.** Một lần `GET /activities/{id}` đã có phần lớn tín hiệu. Chỉ gọi thêm `streams` khi hoạt động qua được luật cứng (xem §4).
3. **Chỉ lưu số liệu dẫn xuất** (bản đồ/HR theo km ở trang chi tiết hoạt động được gọi trực tiếp từ Strava lúc xem, xem [13 §6](13-chi-tiet-hoat-dong-va-nhat-ky.md)), không lưu polyline đầy đủ hay stream thô (giảm rủi ro dữ liệu cá nhân và điều khoản Strava, xem [05 §7](05-tich-hop-strava.md)).
4. **Ngưỡng nằm trong `rules_json.anti_cheat`**, hiệu chỉnh sau pilot. Các số bên dưới là điểm khởi đầu, chưa kiểm chứng trên dữ liệu thật của CLB.
5. **Mọi quyết định giải thích được**: mỗi lý do có mã, VĐV thấy được vì sao, admin thấy số liệu gốc.

## 2. Trường lấy từ `GET /activities/{id}` (1 call)

| Trường Strava | Dùng để | Kiểu gian lận bắt được |
|---|---|---|
| `sport_type`, `type` | Môn hợp lệ | Đạp xe/xe điện (`Ride`, `EBikeRide`, `VirtualRide`…) chọn lại thành Run |
| `manual` | Loại nhập tay | Nhập km tay |
| `trainer` | Máy chạy bộ | Tuỳ luật CLB |
| `flagged` | Strava đã tự gắn cờ | Strava phát hiện bất thường (cũng bị ẩn khỏi BXH của Strava) → `review` |
| `distance`, `moving_time`, `elapsed_time` | Pace, tỷ lệ dừng | Bật tạm dừng để thu `moving_time` |
| `average_speed`, `max_speed` | Pace/tốc độ cực đại | Xe cộ, đạp xe |
| `total_elevation_gain`, `elev_high`, `elev_low` | Địa hình | Đối chiếu pace với độ dốc; leo dốc nhưng pace quá nhanh |
| `gear_id` | Giày (`g…`) hay xe (`b…`) | **Tín hiệu mạnh**: chạy mà gắn xe đạp (`b…`) → rất đáng ngờ |
| `average_watts`, `device_watts`, `average_cadence` | Cảm biến | Có công suất từ cảm biến (`device_watts=true`) là đặc trưng đạp xe |
| `has_heartrate`, `average_heartrate`, `max_heartrate` | Nhịp tim | Pace nhanh nhưng tim nghỉ ngơi → không phải chạy |
| `device_name` | Thiết bị | Đồng hồ vs điện thoại vs không rõ (file upload thường `null`) |
| `external_id`, `upload_id` | Nguồn tệp | Tệp `.gpx/.fit` upload tay thay vì đồng bộ trực tiếp |
| `start_date`, `start_date_local`, `utc_offset`, `timezone` | Mốc thời gian | Tính ngày địa phương, sync trễ, lệch múi giờ |
| `start_latlng`, `end_latlng` | Vị trí | Điểm xuất phát lạ so với khu vực CLB (chỉ cảnh báo), vòng khép kín |
| `map.summary_polyline` | **Chỉ để băm** (hash) | Hai người/hai lần có đường đi y hệt → copy GPX. Không lưu polyline |
| `splits_metric[]` | Pace từng km | Km nhanh bất thường, pace đều như máy |
| `laps[]` | Lap thủ công | Tham khảo |
| `visibility` / `private` | Quyền riêng tư | Quyết định hiển thị, không ảnh hưởng chấm điểm |
| `athlete.id` | Chủ hoạt động | Khớp với `owner_id` webhook |

Trường **không cần**: `kudos_count`, `photo_count`, `description`, `segment_efforts`, `calories`, `achievement_count`.

## 3. Dữ liệu theo thời gian (`/activities/{id}/streams`, 1 call cho cả bộ key)

```
GET /api/v3/activities/{id}/streams
    ?keys=time,distance,velocity_smooth,heartrate,cadence,altitude,latlng,moving
    &key_by_type=true
```

Chỉ tính ra các số dẫn xuất rồi bỏ luồng thô:

| Chỉ số dẫn xuất | Cách tính | Ý nghĩa |
|---|---|---|
| `peak_speed_60s` | Tốc độ trung bình tối đa trong cửa sổ 60 giây (m/s) | Người chạy thường không giữ > ~7 m/s (~25 km/h) trong 1 phút; xe thì dễ |
| `pct_time_over_x` | % thời gian có tốc độ > ngưỡng chạy (vd 6 m/s) | Xe cộ/đạp xe |
| `speed_cv` | Hệ số biến thiên của vận tốc | Quá đều (xe cộ, cruise control) hoặc quá giật |
| `cadence_zero_pct` | % thời gian đang di chuyển mà cadence = 0 (chỉ khi có stream cadence) | Chạy bộ luôn có nhịp bước; đi xe/xe máy thì 0 (chỉ đáng tin khi thiết bị đo cadence) |
| `hr_pace_inconsistent` | Pace nhanh nhưng HR trung bình rất thấp (vd < 100 bpm ở pace < 5:00/km) | Gợi ý không phải nỗ lực chạy thật; chỉ áp khi `has_heartrate` |
| `gps_jump_count` | Số lần khoảng cách giữa hai điểm liên tiếp vượt tốc độ khả dĩ (> 12 m/s) | GPX chỉnh sửa, mất tín hiệu rồi "nhảy" |
| `stationary_pct` | % thời gian `moving=false` | Tạm dừng nhiều để ép pace |
| `climb_descent_ratio` | Độ cao lên/xuống so với quãng đường | Đạp xe thường có đoạn xuống dốc rất nhanh |
| `polyline_hash`, `stream_hash` | Băm tuyến đường làm tròn ~10 m | Phát hiện copy |

> Streams chỉ có khi thiết bị ghi; không có stream cadence/HR không được coi là gian lận (nhiều người chạy bằng điện thoại).

## 4. Khi nào gọi streams (tiết kiệm quota)

Ngân sách: 100 VĐV × ~1,5 hoạt động/ngày ≈ 150 hoạt động. Detail 150 + streams 150 = ~300 call/ngày, còn dư so với 2.000/ngày ([03 §5](03-kien-truc-ky-thuat.md#5-ngân-sách-quota)).

- **Mặc định:** gọi streams cho mọi hoạt động *sắp được tính* (qua luật cứng), vì đây là hàng rào chính.
- **Ngoại lệ — xác minh GPS (BR-06):** hoạt động bị `NO_GPS` (không nhập tay, không chạy máy, cự ly > 0) được gọi streams một lần, kể cả khi `fetch_streams: "off"`. Có luồng `latlng` → `has_gps = 1` + `stream_hash`, rồi chấm lại; không có → đánh dấu đã kiểm tra. Khi tắt streams thì không lưu chỉ số dẫn xuất. Webhook xác minh ngay; backfill, đối soát và dữ liệu cũ được cron 5 phút xử lý tối đa 5 hoạt động/lượt, dừng ở 80% quota.
- **Khi sát quota** (> 80% dùng): chỉ gọi streams nếu điểm rủi ro từ dữ liệu detail ≥ 15, hoặc VĐV nằm trong top 20 BXH, hoặc hoạt động dài hơn 15 km.
- Backfill khi mới kết nối: gọi streams chậm dần qua cron; trong lúc chờ, hoạt động mang mã thông tin `PENDING_CHECKS` trong `reasons_json` (không thêm giá trị `auto_status` mới — được tính tạm và có thể bị rút lại, nên hiển thị rõ cho VĐV).
- **Mặc định `fetch_streams: "off"` trên prod** cho tới khi rà xong điều khoản Strava về lưu chỉ số dẫn xuất (§9). Khi tắt: không có đỉnh 60s nên `SPEED_IMPOSSIBLE` không phát sinh, `max_speed` (> 12 m/s) từ detail chỉ đưa vào `review` (`MAX_SPEED`); `COPIED_ROUTE` chỉ có `polyline_hash` → `review`, không loại (chốt 2026-12-01).

## 5. Luật cứng (loại ngay)

| Mã | Điều kiện | Ghi chú |
|---|---|---|
| `SPORT_NOT_ALLOWED` | `sport_type` ngoài danh sách | Ride/EBikeRide/Handcycle/VirtualRide… không bao giờ hợp lệ trong giải chạy |
| `MANUAL` | `manual = true` | |
| `RETYPED` | Sau khi tạo, môn bị đổi từ nhóm đạp xe/xe máy sang Run/Walk (phát hiện qua webhook `updates.type` hoặc so với bản đã lưu) | Rất đặc trưng của việc "lách luật" |
| `SPEED_IMPOSSIBLE` | `peak_speed_60s` > 8 m/s (28,8 km/h) | Chỉ loại khi tốc độ được duy trì; một điểm `max_speed` có thể do GPS nhảy nên chỉ chờ duyệt. Đặt ngưỡng cao hơn nếu CLB có VĐV elite |
| `GEAR_IS_BIKE` | `gear_id` bắt đầu bằng `b` | Strava gắn xe đạp cho hoạt động này |
| `COPIED_ROUTE` | `stream_hash` trùng khớp tuyệt đối với hoạt động của **người khác** trong cùng sự kiện, bắt đầu cách nhau > 5 phút | Trùng với người chạy chung nhóm thì khác: chạy chung có sai số GPS, không khớp tuyệt đối. Nếu chỉ trùng `polyline_hash` mà `stream_hash` khác → `review`, không loại |
| `POWER_METER` | `device_watts = true` **và môn không đi bằng chân** | Bỏ qua với Run/TrailRun/VirtualRun/Walk/Hike/Snowshoe: đồng hồ chạy bộ (Garmin, Coros, Apple, Stryd…) cũng đo công suất. Gian lận bằng xe đạp ở môn chạy bị bắt bởi pace, `MAX_SPEED`, `SPEED_IMPOSSIBLE`, `GEAR_IS_BIKE`, `RETYPED` |

Hai ngưỡng tốc độ tức thời đều chỉ đưa vào `review` (`MAX_SPEED`): `split_check.max_speed_kmh` (mặc định 32, chỉnh được trên giao diện) và `anti_cheat.hard.max_speed_ms` (mặc định 12 m/s ≈ 43 km/h, vẫn áp dụng khi tắt `split_check`).

Các luật pace/min km/hạn sync (xem [06](06-rule-engine.md)) vẫn áp dụng như cũ.

## 6. Tín hiệu mềm → điểm rủi ro → `review`

| Mã | Điều kiện | Điểm |
|---|---|---|
| `PACE_FASTER_THAN_HR` | Pace nhanh hơn ngưỡng lạ + HR trung bình thấp bất thường | 20 |
| `HR_NOT_FOLLOWING_SPEED` | `hr_speed_corr` < ngưỡng và `hr_warmup_rise` < ngưỡng (xem §6b) | 25 |
| `HR_BELOW_BASELINE` | HR thấp hơn baseline cá nhân > 25% ở cùng pace | 15 |
| `HR_REQUIRED` | Chính sách `hr_policy` yêu cầu HR nhưng thiếu | → `review` trực tiếp |
| `CADENCE_ZERO` | `cadence_zero_pct` > 30% khi thiết bị là đồng hồ có cảm biến | 25 |
| `HIGH_SPEED_SHARE` | `pct_time_over_x` > 10% | 25 |
| `SPEED_TOO_UNIFORM` | `speed_cv` < 0.05 trên > 3 km | 15 |
| `GPS_JUMPS` | `gps_jump_count` ≥ 3 | 20 |
| `AUTO_PAUSE_ABUSE` | `moving_time / elapsed_time` < 0,6 | 15 |
| `SPLIT_TOO_FAST` | Có km nhanh bất thường (giống [06](06-rule-engine.md)) | 15 |
| `FILE_UPLOAD` | `device_name` rỗng **và** `external_id` kiểu tệp (.gpx/.fit) | 15 |
| `STRAVA_FLAGGED` | `flagged = true` | 30 |
| `UNUSUAL_START` | `start_latlng` ngoài bán kính `home_area` (mặc định **không đặt** → không phát sinh; BTC bỏ được trong Cấu hình luật) | 5 (chỉ thông tin) |
| `SPORT_MISMATCH_HINT` | `trainer = false`, có `average_watts` nhưng `device_watts = false` (công suất ước tính) và pace trên đường bằng quá nhanh | 10 |

Ngưỡng điểm (cấu hình được): `< 25` hợp lệ · `25–49` `review` · `≥ 50` `review` ưu tiên cao trong hàng chờ. **Chỉ luật cứng mới tự loại**; điểm cao chỉ chuyển cho người duyệt.

## 6b. Nhịp tim (HR) — dùng thế nào cho đúng

HR là tín hiệu rẻ và khó giả hơn GPS: tim phải phản ứng với nỗ lực thật. Nhưng nó có ba điểm yếu: (1) nhiều người không có (chạy bằng điện thoại), (2) mỗi người một mức khác nhau nên ngưỡng tuyệt đối dễ oan, (3) vẫn giả được (đeo đai tim cho người khác, sửa tệp FIT/GPX rồi upload). Vì vậy dùng HR để **củng cố hoặc nghi ngờ**, không để chứng minh.

### Chỉ số HR tính từ streams (chỉ lưu số dẫn xuất)

| Chỉ số | Cách tính | Gian lận nó lộ ra |
|---|---|---|
| `hr_speed_corr` | Tương quan giữa vận tốc và HR, dịch trễ HR 10–30 giây | Chạy thật: tim đi theo tốc độ. Xe cộ/đạp thả trôi: tim phẳng, tương quan ~0 |
| `hr_warmup_rise` | HR tăng bao nhiêu bpm trong 3–5 phút đầu | Chạy thật: tim tăng rõ từ mức nghỉ. Đi xe: gần như không tăng |
| `hr_cv` | Độ biến thiên của HR | Quá phẳng bất thường (số liệu giả/đai tim mất tín hiệu) |
| `hr_pace_efficiency` | HR trung bình chia cho tốc độ, trên địa hình tương đương | So với **chính VĐV đó** (baseline), không so với người khác |
| `hr_drift` | HR tăng dần ở nửa sau khi pace giữ nguyên (cardiac drift) | Hoạt động dài mà HR không dịch chuyển gì → đáng ngờ, chỉ là tín hiệu nhẹ |
| `hr_missing_pct` | % thời gian không có HR | Đai/đồng hồ rớt tín hiệu |

### Baseline theo từng VĐV (tránh phạt oan người khoẻ)

- Sau ≥ 3 hoạt động hợp lệ có HR, lưu `hr_pace_efficiency` trung vị của VĐV.
- Hoạt động mới có HR thấp hơn baseline > 25% **ở cùng pace và địa hình** → `HR_BELOW_BASELINE` (soft).
- VĐV mới chưa có baseline: chỉ dùng `hr_speed_corr` và `hr_warmup_rise`; ngưỡng tuyệt đối (`hr_floor_bpm`) chỉ cộng điểm nhẹ.
- Người dùng thuốc ảnh hưởng nhịp tim (vd chẹn beta) có HR thấp bất thường: admin có thể đặt cờ "miễn kiểm tra HR" cho VĐV.

### Chính sách yêu cầu HR (chọn một, cấu hình `hr_policy.mode`)

| Mode | Nội dung | Ưu | Nhược |
|---|---|---|---|
| `off` | HR chỉ là tín hiệu mềm | Ai cũng tham gia được | Phòng thủ yếu với người không có HR |
| **`top_n` (khuyến nghị)** | Ai vào top N hoặc nhận giải/hoàn thành mốc cao phải có HR ở đa số hoạt động (≥ 70% thời lượng), hoặc được admin duyệt thủ công | Không cản người chạy phong trào, chặn đúng nơi có động cơ gian lận | Phải công bố trước; kiểm tra lúc chốt giải |
| `threshold` | HR bắt buộc với hoạt động > X km/ngày hoặc tổng > Y km | Chặn "chạy ảo" khối lượng lớn | Người dùng điện thoại bị loại ở mức cao |
| `all` | Mọi hoạt động bắt buộc có HR | Chặt nhất | Loại người không có đồng hồ/đai; giảm tham gia |

Lưu ý khi áp `top_n`/`threshold`: hoạt động không có HR chuyển `review` với lý do `HR_REQUIRED`, **không** tự loại; VĐV có thể giải trình (ảnh chụp đồng hồ, tệp gốc từ thiết bị).

### Giới hạn & riêng tư

- HR có thể giả: coi `hr_speed_corr` + `hr_warmup_rise` hợp lý là "củng cố", không phải "đã xác minh". Kết hợp với `device_name` đồng hồ thật và không có cờ `FILE_UPLOAD`.
- Nhịp tim là dữ liệu sức khoẻ: có thể thuộc nhóm dữ liệu cá nhân nhạy cảm theo pháp luật Việt Nam (Nghị định 13/2023). Nên hỏi bên pháp lý/tư vấn; trong mọi trường hợp: chỉ lưu số dẫn xuất, **không hiển thị HR của người này cho người khác**, ghi rõ trong điều khoản đồng ý.
- Strava cũng hạn chế hiển thị dữ liệu của người khác ([05 §7](05-tich-hop-strava.md)), nên HR chỉ dùng nội bộ cho chấm điểm và admin.

## 7. Phát hiện hành vi theo thời gian (cấp VĐV)

Chạy khi chấm lại toàn bộ hoạt động của VĐV:

| Dấu hiệu | Hành động |
|---|---|
| Hai hoạt động của cùng VĐV có `stream_hash` giống nhau | `duplicate` (chống nhân đôi km) |
| VĐV mới gia nhập, tổng km ngày đầu bất thường (> 3 lần trung vị CLB) | Đưa vào danh sách theo dõi cho admin |
| ≥ 3 hoạt động `review` liên tiếp từ cùng VĐV | Admin xem toàn bộ hồ sơ VĐV |
| Pace/HR cải thiện đột ngột một cách bất thường giữa hoạt động đầu và các hoạt động sau | Chỉ ghi chú, không tự động xử lý |
| Cùng một thiết bị (`device_name` + vị trí + giờ) xuất hiện ở hai tài khoản | `review` cả hai (một người đeo đồng hồ giúp người khác) |

> Cơ chế chấm điểm nghi vấn cho từng VĐV, chặn thủ công và hiển thị ở frontend nằm ở [10](10-giam-sat-va-chan-user.md).

## 8. Quy trình sự việc

1. Hoạt động bị `review` → VĐV thấy lý do và có nút "Giải trình" (ghi chú ngắn, kèm link "View on Strava").
2. Admin xem: số liệu tóm tắt, các chỉ số dẫn xuất, lịch sử đổi môn (`activity_changes`), và quyết định `valid` / `rejected` kèm lý do ([02 BR-14](02-phan-tich-nghiep-vu.md)).
3. Gian lận được xác nhận → trừ km, ghi vào `audit_logs`, cảnh cáo; tái phạm → loại khỏi giải (theo quy chế CLB).
4. Quy chế phải **công bố trước**: nêu rõ các tín hiệu bị kiểm tra, quyền kiểm tra của BTC, hậu quả. Đây vừa là răn đe vừa là cơ sở khi có khiếu nại.

## 9. Hạn chế cần biết

- Không có chữ ký số trên dữ liệu Strava: một người quyết tâm có thể giả lập cả cảm biến lẫn GPS. Mục tiêu là chặn các cách lách phổ biến.
- Phần lớn tín hiệu mạnh (cadence, HR, stream) **phụ thuộc thiết bị**. Với điện thoại không cảm biến, độ chính xác thấp hơn, nên chỉ `review`.
- Ngưỡng tốc độ có thể loại nhầm VĐV nhanh (chạy < 3:30/km trong đoạn nước rút) hoặc đoạn dốc xuống; luôn có đường `review` + override.
- Gọi `streams` làm tăng số call lên Strava; cần đo thực tế (xem §4).
- Kiểm tra lại điều khoản Strava về lưu trữ dữ liệu dẫn xuất từ streams trước khi bật (liên quan [05 §7](05-tich-hop-strava.md)).

## 10. Cấu hình mẫu (`rules_json.anti_cheat`)

```jsonc
"anti_cheat": {
  "enabled": true,
  "fetch_streams": "off",                 // always | on_risk | off (mặc định off tới khi rà điều khoản, xem §4)
  "hard": {
    "reject_gear_prefix": ["b"],
    "reject_device_watts": true,
    "max_peak_speed_60s_ms": 8,
    "reject_retyped_from": ["Ride", "EBikeRide", "VirtualRide", "Handcycle", "Velomobile"]
  },
  "soft": {
    "speed_share_threshold_ms": 6,
    "speed_share_pct": 0.10,
    "cadence_zero_pct": 0.30,
    "uniform_speed_cv": 0.05,
    "gps_jump_speed_ms": 12,
    "gps_jump_count": 3,
    "min_moving_ratio": 0.6,
    "hr_floor_bpm": 100,
    "hr_floor_pace_s": 300
  },
  "hr_policy": {
    "mode": "top_n",                      // off | top_n | threshold | all
    "top_n": 10,
    "min_hr_coverage": 0.7,               // % thời lượng có HR
    "threshold_km_per_day": 15,           // dùng khi mode = threshold
    "baseline_min_activities": 3,
    "baseline_deviation_pct": 0.25,
    "min_hr_speed_corr": 0.2,
    "min_warmup_rise_bpm": 15
  },
  "risk_review_threshold": 25,
  "risk_priority_threshold": 50
  // "home_area": { "lat": …, "lng": …, "radius_km": … } — tuỳ chọn, mặc định không đặt
}
```

## 11. Việc cần làm trong code

- [x] Mapper Strava ([05 §4](05-tich-hop-strava.md)): `src/strava/mapper.ts` map đầy đủ trường §2, băm SHA-256 `summary_polyline`, làm tròn toạ độ ~1 km (Sprint 2 — T2.4).
- [x] Worker `src/strava/streams.ts`: gọi `/streams`, tính chỉ số §3 + HR dẫn xuất §6b, **bỏ luồng thô**, lưu `metrics_json` + `stream_hash`, mặc định `fetch_streams: "off"` trên prod (Sprint 2 — T2.11).
- [x] `evaluate()` ([06](06-rule-engine.md)): bước B1b (luật cứng + điểm rủi ro + `PENDING_CHECKS`) trước dedupe (Sprint 2 — T2.3).
- [x] Webhook `update`: ghi `activity_changes` (`RETYPED`) và chấm lại (Sprint 2 — T2.9).
- [ ] Admin: cột điểm rủi ro, hiển thị chỉ số dẫn xuất, lịch sử đổi môn (Sprint 4).
- [x] Test: đủ các ca `RETYPED`, `GEAR_IS_BIKE`, `COPIED_ROUTE`, `SPEED_IMPOSSIBLE`, `AUTO_PAUSE_ABUSE`, và ca "người chạy nhanh thật không bị loại" (Sprint 2 — T2.2/T2.11).
