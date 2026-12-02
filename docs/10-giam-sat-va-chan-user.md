# 10 — Tự động phát hiện user nghi vấn & chặn thủ công

Bổ sung cho [09](09-chong-gian-lan-va-truong-du-lieu.md) (chống gian lận theo từng hoạt động). Tài liệu này lo **cấp VĐV**: hệ thống tự chấm điểm nghi vấn và báo admin; chỉ **admin** mới chặn; frontend hiển thị trạng thái chặn.

## 1. Nguyên tắc

1. **Máy gợi ý, người quyết định.** Hệ thống tự gắn cờ `watch`/`suspect` và báo admin, nhưng **không bao giờ tự chặn vĩnh viễn**. Lý do: tín hiệu chống gian lận có thể sai (xem giới hạn ở [09 §9](09-chong-gian-lan-va-truong-du-lieu.md)), chặn nhầm gây thiệt hại thật cho VĐV.
2. **Chặn là hành động thủ công, có lý do, có nhật ký, có thể gỡ.** Mọi thao tác (chặn, gỡ chặn, bỏ qua nghi vấn, xử lý kháng nghị) hiển thị hệ quả trong hộp thoại xác nhận, **bắt buộc lý do** và ghi `audit_logs` ([15](15-phe-duyet-ly-do-va-nhat-ky-quyet-dinh.md)).
3. **Công bằng thủ tục:** VĐV bị chặn được thấy lý do công khai, có đường kháng nghị, và biết thể lệ từ trước.
4. **Hiển thị tối thiểu cho người khác:** BXH chỉ thấy huy hiệu "Đã bị chặn" + lý do chung chung. Điểm nghi vấn, tín hiệu cụ thể, ghi chú nội bộ chỉ admin thấy (tránh bêu riếu, và tránh dạy người khác cách né).
5. **Hiển thị trong nhật ký hoạt động công khai** ([13](13-chi-tiet-hoat-dong-va-nhat-ky.md)): hoạt động của VĐV bị chặn chỉ hiện "Bị loại", không lộ mã lý do nội bộ.
6. **Dữ liệu không mất khi chặn:** vẫn đồng bộ, vẫn giữ làm bằng chứng; gỡ chặn là chấm lại và mọi thứ trở lại.

## 2. Điểm nghi vấn cấp VĐV (tự động)

Tính lại sau mỗi lần `evaluateUser` (và khi cron chấm lại).

```
user_score = min(100, Σ decay(age) × risk_i  +  Σ pattern_bonus)

decay(age)   = 0.5 ^ (age_days / 7)        // nửa đời 7 ngày
risk_i       = điểm rủi ro của hoạt động i (09 §6); hoạt động admin đã duyệt 'valid' = 0
```

| Pattern (cộng một lần/sự kiện, trừ khi nêu khác) | Điểm |
|---|---|
| `COPIED_ROUTE` trùng người khác | +50 |
| `RETYPED` (đổi Ride → Run…) | +40 |
| `SHARED_DEVICE` một thiết bị ở hai tài khoản | +40 |
| `SPEED_IMPOSSIBLE` | +30 |
| `REPEATED_REVIEW` ≥ 3 hoạt động `review` trong 7 ngày | +20 |
| `HR_BASELINE_BREAK` ≥ 2 hoạt động HR thấp bất thường so baseline | +15 |
| `ONBOARD_SPIKE` ngày đầu tham gia > 3 lần trung vị CLB | +15 |
| `DUPLICATE_SELF` ≥ 2 hoạt động của chính họ trùng stream | +20 |

**Phạm vi Sprint 4 (đã chốt [20 §8 ý 9](20-roadmap-buoc-4-admin-va-van-hanh.md)):** cài đặt `COPIED_ROUTE`, `RETYPED`, `SPEED_IMPOSSIBLE`, `REPEATED_REVIEW`, `DUPLICATE_SELF` (đã có dữ liệu). `SHARED_DEVICE`, `HR_BASELINE_BREAK`, `ONBOARD_SPIKE` để sau pilot vì cần dữ liệu thiết bị/baseline chưa thu (prod đang `fetch_streams: "off"`); trong lúc chưa có, các pattern này **không** cộng điểm.

Admin "Bỏ qua" (clear) một pattern → pattern đó không cộng lại trong 14 ngày (tránh cờ đi cờ lại).

**"Bỏ qua 14 ngày" nghĩa là gì:** admin xem hồ sơ và kết luận các pattern đang hiện là vô hại (vd `GPS_JUMPS` do nhà cao tầng, đồng hồ Apple Watch thật). Hệ thống đặt `review_status = cleared` và **miễn cộng điểm cho đúng các pattern đó trong 14 ngày**, để cùng một lý do không làm điểm tăng lại sau mỗi bài chạy. Không có nghĩa là:
- xoá điểm hay xoá lịch sử (bản ghi và lý do vẫn nằm trong `audit_logs`);
- bỏ qua mọi tín hiệu: pattern **khác hoặc mới** vẫn cộng điểm và có thể mở lại hồ sơ;
- gỡ chặn hay duyệt hoạt động: hoạt động `review` vẫn phải duyệt riêng, chặn (nếu có) là quyết định khác;
- vĩnh viễn: sau 14 ngày pattern đã bỏ qua được tính lại bình thường.
Hành động này bắt buộc nhập lý do và hộp thoại nêu rõ hệ quả ([15](15-phe-duyet-ly-do-va-nhat-ky-quyet-dinh.md)).

### Mức độ

| Mức | Điểm | Tác động tự động |
|---|---|---|
| `ok` | < 30 | Không |
| `watch` | 30 – 59 | Vào danh sách theo dõi của admin |
| `suspect` | ≥ 60 | Vào đầu hàng chờ admin + thông báo; tuỳ cấu hình có thể **giữ điểm mới** |

### Hành động tự động (`rules_json.suspicion.auto`)

```jsonc
"suspicion": {
  "enabled": true,
  "watch_at": 30,
  "suspect_at": 60,
  "decay_half_life_days": 7,
  "action_on_suspect": "flag_only",     // flag_only | hold_new
  "notify_admin": true,
  "keep_syncing_when_blocked": true,
  "public_display": "badge"             // badge | hidden
}
```

- `flag_only` (mặc định): chỉ gắn cờ, mọi thứ vẫn được tính.
- `hold_new`: hoạt động **mới** của user `suspect` chuyển `review` (không tính) cho đến khi admin duyệt. Hoạt động cũ giữ nguyên. Không động tới BXH hiện tại → ít gây sốc, vẫn chặn đà tăng điểm khả nghi.
- **Không có** chế độ auto-block.

### Thông báo admin

- Khi user vượt `suspect` lần đầu (hoặc leo từ `watch`): ghi `audit_logs(action='auto_flag')`, tăng bộ đếm trên dashboard admin.
- Tuỳ chọn: gọi webhook Telegram/Discord của BTC (cấu hình `ADMIN_WEBHOOK_URL`). Chỉ gửi tên hiển thị + mức + link vào trang sự kiện tương ứng trong Quản lý sự kiện, không gửi số liệu chi tiết.

## 3. Trạng thái & vòng đời

```mermaid
stateDiagram-v2
  [*] --> ok
  ok --> watch: score 30-59
  watch --> suspect: score >= 60
  suspect --> watch: score giảm / admin clear
  watch --> ok: score < 30
  suspect --> blocked: admin chặn
  watch --> blocked: admin chặn
  ok --> blocked: admin chặn (không cần cờ)
  blocked --> ok: admin gỡ chặn / hết hạn / kháng nghị được chấp nhận
```

`user_suspicion.review_status` (do admin đặt): `open` (chưa xem) · `cleared` (đã xem, bình thường) · `confirmed` (xác nhận gian lận). Chặn độc lập với cờ: admin có thể chặn người chưa bị cờ.

## 4. Chặn thủ công

### Phạm vi

| Scope | Ý nghĩa |
|---|---|
| `event` | Chỉ bị loại khỏi sự kiện được chọn |
| `global` | Bị loại khỏi mọi sự kiện hiện tại và tương lai (`event_id` NULL) |

### Thời hạn

Vô hạn hoặc có `expires_at` (cron `*/5` tự gỡ khi hết hạn và chấm lại).

### Tác động khi bị chặn

| Phần | Hành vi |
|---|---|
| BXH cá nhân | Hiện ở cuối, mờ, huy hiệu "Đã bị chặn"; **không có thứ hạng**, không tính hoàn thành, không nhận giải |
| BXH đội | **Km của người bị chặn không tính** vào tổng/trung bình đội; trang đội hiện người đó với nhãn "không tính" |
| Đồng bộ Strava | Tiếp tục (mặc định) để giữ bằng chứng; có thể tắt bằng `keep_syncing_when_blocked=false` |
| Thao tác của chính họ | Vẫn đăng nhập, xem trang cá nhân + lý do + gửi kháng nghị; **không** thể tham gia/rời/đổi đội |
| Khi họ huỷ kết nối Strava | Xoá dữ liệu như UC-08 ([02](02-phan-tich-nghiep-vu.md)); bản ghi chặn vẫn giữ (không chứa dữ liệu Strava) |
| Sau Finalize | Block được ghi vào kết quả cuối; muốn đổi phải mở khoá giải |

### Lý do

- `reason_code`: `FALSE_SPORT`, `COPIED_DATA`, `TAMPERED_DATA`, `SHARED_ACCOUNT`, `RULE_VIOLATION`, `OTHER`.
- `reason_public`: câu ngắn chung chung hiển thị cho mọi người, mặc định theo mã (vd "Vi phạm thể lệ giải"). Admin có thể sửa nhưng không được chứa chi tiết kỹ thuật.
- `reason_internal`: ghi chú chi tiết, chỉ admin.
- Bắt buộc có `reason_code` + `reason_internal` mới cho chặn.

### Kháng nghị

1. VĐV bấm "Kháng nghị" trong banner, nhập giải trình (≤ 1.000 ký tự, tuỳ chọn tệp/ảnh nếu có dùng R2 sau này).
2. Admin xem trong hàng chờ kháng nghị, chấp nhận (gỡ chặn, chấm lại) hoặc từ chối (kèm ghi chú).
3. Mỗi bản ghi chặn chỉ cho gửi 1 kháng nghị đang mở.

## 5. Dữ liệu

DDL nằm trong [schema.sql](schema.sql): `user_suspicion`, `user_blocks`, `block_appeals`.

- Chặn đang hiệu lực = `status='active'` và (`expires_at IS NULL` hoặc `expires_at > now`), và (`event_id = :event` hoặc `event_id IS NULL`).
- `user_event_stats` thêm cột `blocked` (denormalize để BXH khỏi join nặng); cập nhật khi chặn/gỡ.

Truy vấn BXH bỏ người bị chặn khỏi xếp hạng:

```sql
SELECT s.user_id, u.display_name, u.avatar_url, t.name AS team,
       CASE WHEN s.blocked = 1 THEN NULL ELSE ROUND(s.points_km, 2) END AS points_km,
       CASE WHEN s.blocked = 1 THEN 'blocked' ELSE 'ok' END AS status,
       CASE WHEN s.blocked = 0 THEN
         RANK() OVER (PARTITION BY s.blocked ORDER BY s.points_km DESC, s.valid_days DESC, s.reached_at ASC)
       END AS rank
FROM user_event_stats s
JOIN users u ON u.id = s.user_id AND u.status = 'active'
LEFT JOIN teams t ON t.id = s.team_id
WHERE s.event_id = ?1
ORDER BY s.blocked ASC, rank ASC;
```

BXH đội: thêm điều kiện `COALESCE(s.blocked, 0) = 0` khi cộng điểm thành viên.

## 6. Luồng xử lý

```mermaid
sequenceDiagram
  participant W as Worker (evaluateUser)
  participant D as D1
  participant A as Admin UI
  participant R as LeaderboardRoom DO
  W->>D: tính user_score, upsert user_suspicion
  alt vượt ngưỡng suspect
    W->>D: audit_logs auto_flag + (webhook thông báo)
  end
  A->>D: GET suspects (sắp theo điểm)
  A->>D: POST block {user, scope, reason}
  D->>D: user_blocks, user_event_stats.blocked=1, audit_logs
  D->>R: changed {event_id}
  R-->>Browsers: snapshot mới (có dòng "Đã bị chặn")
```

Gỡ chặn / hết hạn: bỏ `blocked`, chấm lại, phát snapshot.

## 7. API

Chi tiết endpoint trong [07](07-api-spec.md). Tóm tắt:

| Ai | Endpoint |
|---|---|
| Admin | `GET /api/admin/events/:id/suspects`, `GET /api/admin/users/:id/risk`, `POST /api/admin/users/:id/suspicion/review`, `POST /api/admin/users/:id/block`, `POST /api/admin/blocks/:id/unblock`, `GET /api/admin/appeals`, `POST /api/admin/appeals/:id/resolve` |
| VĐV | `GET /api/me` (có `block`), `POST /api/me/appeals` |
| Công khai (đã đăng nhập) | BXH có `status:"blocked"` |

## 8. Frontend

### 8.1 Người xem BXH (VĐV khác)

- Dòng của người bị chặn: xuống cuối danh sách, nền xám, chữ mờ, **không số thứ hạng** (dấu "—"), cột km hiển thị "—".
- Huy hiệu **"Đã bị chặn"** có biểu tượng (không chỉ dựa vào màu, đạt WCAG); tooltip/popover: lý do công khai (vd "Tài khoản bị loại khỏi xếp hạng do vi phạm thể lệ").
- Bộ lọc có công tắc "Hiện tài khoản bị chặn" (mặc định bật nếu `public_display = badge`; nếu `hidden` thì không trả dòng về).
- Trang đội: người bị chặn nhãn "không tính vào tổng đội"; tổng đội đã trừ.
- WebSocket: khi admin chặn/gỡ, snapshot mới đẩy xuống, dòng chuyển vị trí có hiệu ứng ngắn (tôn trọng `prefers-reduced-motion`).

### 8.2 VĐV bị chặn (trang cá nhân)

- Banner đỏ đầu trang: "Tài khoản của bạn đang bị chặn khỏi **[tên giải / mọi giải]**", lý do công khai, thời hạn (nếu có), nút **"Gửi kháng nghị"**.
- Danh sách hoạt động vẫn xem được, đánh dấu "Không được tính".
- Nút Tham gia / Đổi đội bị vô hiệu hoá kèm giải thích.
- Sau khi gửi kháng nghị: banner chuyển "Kháng nghị đang chờ xử lý" (hiện trạng thái, ngày gửi).
- Khi được gỡ chặn: thông báo trong ứng dụng (không có email từ Strava nên dùng banner/toast lần đăng nhập kế tiếp).

### 8.3 Admin

| Màn hình | Nội dung |
|---|---|
| **Danh sách nghi vấn** | Bảng: avatar, tên, đội, điểm (thanh + số), mức `watch/suspect`, top 3 lý do, số hoạt động `review`/`rejected`, trạng thái duyệt (`open/cleared/confirmed`), nút *Xem · Bỏ qua · Chặn*. Lọc theo mức, sắp theo điểm, có chấm đỏ cho "mới từ lần xem trước". |
| **Chi tiết rủi ro 1 user** | Dòng thời gian hoạt động kèm điểm từng hoạt động, các pattern đã kích hoạt, chỉ số dẫn xuất (tốc độ đỉnh, cadence, HR, hash trùng ai), lịch sử đổi môn, so sánh với baseline cá nhân, link "View on Strava", ghi chú admin, nút Chặn. |
| **Hộp thoại Chặn** | Phạm vi (`Sự kiện này` / `Mọi sự kiện`), thời hạn (`Vô hạn` / chọn ngày), mã lý do (bắt buộc), lý do công khai (điền sẵn theo mã), ghi chú nội bộ (bắt buộc), tóm tắt tác động ("Sẽ loại khỏi BXH, trừ X km khỏi đội Y"), xác nhận 2 bước. |
| **Danh sách đã chặn** | Bảng + nút Gỡ chặn (bắt buộc lý do), thời hạn còn lại, ai chặn, kháng nghị. |
| **Hàng chờ kháng nghị** | Lý do chặn, giải trình của VĐV, nút Chấp nhận / Từ chối + ghi chú. |
| **Dashboard** | Số `suspect` mới, số kháng nghị chờ, số bị chặn. |

Quyền: chỉ `role = admin`. Gợi ý: cần ≥ 2 admin; người chặn không được tự duyệt kháng nghị của chính quyết định đó (bắt buộc admin khác) để tránh thiên vị.

### 8.4 Văn bản mẫu

| Chỗ | Nội dung |
|---|---|
| Huy hiệu | Đã bị chặn |
| Tooltip công khai | Tài khoản bị loại khỏi xếp hạng do vi phạm thể lệ giải. |
| Banner (VĐV) | Tài khoản của bạn đang bị loại khỏi xếp hạng. Nếu bạn cho rằng đây là nhầm lẫn, hãy gửi kháng nghị để BTC xem xét. |
| Xác nhận chặn (admin) | Bạn sắp chặn **{tên}** khỏi **{phạm vi}**. Km của họ sẽ bị loại khỏi BXH và tổng đội. Hành động này được ghi nhật ký và có thể gỡ. |

## 9. Công bằng & pháp lý

- **Công bố trước** thể lệ chống gian lận và quyền chặn của BTC; VĐV đồng ý khi đăng ký (consent).
- Không công khai tín hiệu cụ thể hay điểm nghi vấn; lý do công khai chỉ mức độ chung.
- Có kháng nghị và nhật ký đầy đủ; cân nhắc thời hạn xử lý kháng nghị cam kết (vd 3 ngày làm việc).
- Dữ liệu nghi vấn (điểm, tín hiệu) là dữ liệu cá nhân suy diễn; giữ trong thời gian giải + khiếu nại rồi xoá; xoá khi VĐV rút khỏi hệ thống.
- Hiển thị cho người khác tên một người bị chặn có thể gây tổn hại danh dự nếu chặn nhầm: dùng `public_display = hidden` nếu CLB nhỏ và thân thiết.

## 10. Ca kiểm thử

| # | Tình huống | Kỳ vọng |
|---|-----------|---------|
| 1 | Một hoạt động `review` | Điểm user < 30, không cờ |
| 2 | `COPIED_ROUTE` | Điểm ≥ 50, mức `watch`; thêm một tín hiệu nữa → `suspect` |
| 3 | `suspect` với `action_on_suspect=hold_new` | Hoạt động mới thành `review`; hoạt động cũ giữ nguyên |
| 4 | Điểm giảm theo thời gian | Sau 14 ngày không có bất thường, điểm còn ≤ 25% |
| 5 | Admin chặn user | `blocked=1`, rank NULL, km đội giảm, WebSocket phát snapshot |
| 6 | Gỡ chặn | Chấm lại; user trở lại BXH đúng thứ hạng |
| 7 | Chặn có `expires_at` đã qua | Cron gỡ chặn và chấm lại |
| 8 | User bị chặn gọi `POST /join` | 403 `BLOCKED` |
| 9 | User thường gọi API admin chặn | 403 |
| 10 | Kháng nghị được chấp nhận | Block `lifted`, audit đủ, banner biến mất |
| 11 | Admin tự duyệt kháng nghị của chính mình | Bị từ chối |
| 12 | Chặn `global` | Mọi sự kiện đang chạy loại user; sự kiện mới cũng chặn khi tham gia |
| 13 | `public_display=hidden` | BXH không trả dòng người bị chặn; trang cá nhân họ vẫn thấy banner |
| 14 | Clear pattern | Pattern không cộng lại trong 14 ngày |
