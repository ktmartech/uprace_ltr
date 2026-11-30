# 12 — Quản lý sự kiện (màn hình admin)

Bổ sung cho [02](02-phan-tich-nghiep-vu.md) (UC-09, BR-21..24) và [07](07-api-spec.md) §5. Mockup: mục **Quản lý sự kiện** trên menu (`mockup/`).

## 1. Nguyên tắc

1. **Không xoá sự kiện.** Dữ liệu chấm điểm, `audit_logs` và kết quả đã công bố phải truy vết được. Muốn "bỏ" một sự kiện thì dùng **gỡ xuất bản** (về bản nháp), **khoá** hoặc **kết thúc sớm**.
2. Mọi thao tác đổi trạng thái ghi `audit_logs` (`publish_event`, `unpublish_event`, `block_event`, `unblock_event`, `end_event_early`, `update_event`, `duplicate_event`).
3. Tạo/sửa sự kiện là **trang riêng** (không dùng modal) vì form dài. Khoá và kết thúc sớm là thao tác nguy hiểm nên dùng hộp xác nhận.
4. Nút thao tác trong bảng là **nút icon** (có tooltip và `aria-label`) để bảng gọn; nút nguy hiểm (khoá, kết thúc sớm) tô đỏ.

## 2. Trạng thái hiển thị

Suy ra từ `status`, `published`, `blocked_at`, `ended_early_at`:

| Hiển thị | Điều kiện | Công khai? |
|----------|-----------|-----------|
| Bản nháp | `published = 0` | Không |
| Sắp diễn ra | `published = 1`, `now < start_at` | Có |
| Đang diễn ra | `start_at ≤ now ≤ end_at` | Có |
| Ân hạn đồng bộ | `end_at < now ≤ end_at + grace` | Có |
| Đã kết thúc | `awaiting_finalize` / `finalized` | Có |
| Đã khoá | `blocked_at IS NOT NULL` (ưu tiên hơn các trạng thái trên) | Không |

```mermaid
stateDiagram-v2
    [*] --> Nháp: tạo / nhân bản
    Nháp --> CôngKhai: xuất bản
    CôngKhai --> Nháp: gỡ xuất bản
    CôngKhai --> Khoá: khoá (có lý do)
    Khoá --> CôngKhai: mở khoá (chấm bù)
    CôngKhai --> KếtThúc: kết thúc sớm (một chiều)
    KếtThúc --> [*]
```

`CôngKhai` gồm Sắp diễn ra → Đang diễn ra → Ân hạn theo thời gian. Khoá lưu trạng thái trước đó để mở khoá trả về đúng chỗ.

## 3. Khoá sự kiện

- Bắt buộc lý do ≥ 10 ký tự (`blocked_reason`); ghi `blocked_by`, `blocked_at`.
- Hiệu lực: ẩn khỏi trang Sự kiện và mục nổi bật; BXH đóng băng; webhook Strava **vẫn được lưu** vào `webhook_events` nhưng không chấm điểm, không đẩy WebSocket.
- Mở khoá: xoá `blocked_*`, xử lý bù webhook tồn đọng, đẩy snapshot BXH mới.
- Khác với **chặn VĐV** ([10](10-giam-sat-va-chan-user.md)): khoá áp dụng cho cả sự kiện.

## 4. Kết thúc sớm (hết hạn)

- Một chiều. Hệ thống đặt `end_at = now`, `ended_early_at = now`; sự kiện đi tiếp theo vòng đời thường: ân hạn `grace_hours` → chờ chốt → Finalize ([BR-15](02-phan-tich-nghiep-vu.md)).
- Không hoàn tác. Muốn chạy tiếp thì **nhân bản** (bản nháp mới kèm `rules_json`, không kèm VĐV/hoạt động).
- Mockup đơn giản hoá: hiện luôn "Đã kết thúc" kèm nhãn "Kết thúc sớm", bỏ qua bước ân hạn.

## 5. Màn hình danh sách

- Đầu trang: tiêu đề + tóm tắt ("N sự kiện · M đang diễn ra") và nút **Tạo sự kiện**.
- Ô tìm theo tên/mã; hàng **tab trạng thái có số đếm** (Tất cả, Đang diễn ra, Sắp diễn ra, Ân hạn, Đã kết thúc, Bản nháp, Đã khoá) thay cho dải thống kê và ô chọn lọc. Số đếm theo kết quả tìm kiếm.
- Cột: Sự kiện (tên bấm vào để sửa, mã, thể loại), Thời gian (dạng `21/11 → 30/11/2026`, kèm "Kết thúc trong N ngày" nếu đang chạy), Trạng thái (kèm dòng hiển thị: Công khai / Nổi bật / Ẩn, và lý do khoá), VĐV · km, Thao tác.

Nút icon theo trạng thái:

| Icon | Thao tác | Nháp | Sắp / Đang / Ân hạn | Đã khoá | Đã kết thúc |
|------|----------|:---:|:---:|:---:|:---:|
| Bút | Sửa (mở trang riêng) | ✓ | ✓ | ✓* | ✓* |
| Thanh trượt | Cấu hình luật (mở trang sửa, tới phần luật) | ✓ | ✓ | ✓ | ✓ |
| Mắt / mắt gạch | Xuất bản / Gỡ xuất bản | ✓ | ✓ | — | — |
| Hai tờ chồng | Nhân bản | ✓ | ✓ | ✓ | ✓ |
| Ổ khoá mở | Mở khoá | — | — | ✓ | — |
| Ổ khoá (đỏ) | Khoá | — | ✓ | — | — |
| Vòng tròn dừng (đỏ) | Kết thúc sớm | — | ✓ | — | — |

\* Chỉ sửa thông tin mô tả; không đổi được trạng thái xuất bản từ form ([BR-24](02-phan-tich-nghiep-vu.md)).

## 6. Trang tạo / sửa sự kiện

Trang riêng: nút quay lại, tiêu đề + nhãn trạng thái, **hai tab** (Thông tin sự kiện / Cấu hình luật) và **thanh hành động dính ở cuối trang** (Huỷ / Lưu sự kiện & luật). **Cấu hình luật (`rules_json`) nằm trong trang này, riêng cho từng sự kiện**; không còn tab luật ở trang Quản trị. Chuyển tab không làm mất dữ liệu đã nhập; nếu lưu lỗi validate, trang tự về tab Thông tin và hiện lỗi ở thanh hành động.

Tab Thông tin chia 2 cột trên desktop: cột chính (thẻ *Thông tin cơ bản*, thẻ *Thời gian & bộ môn* với bộ môn dạng chip bấm chọn) và cột phụ dính (thẻ *Hiển thị* gồm công tắc xuất bản/nổi bật, thẻ gợi ý mở cấu hình luật). Trên mobile xếp thành một cột.

### 6.1 Thông tin sự kiện

Trường và kiểm tra:

| Trường | Kiểm tra |
|--------|----------|
| Tên | ≥ 5 ký tự |
| Mã | 3–12 ký tự `A-Z 0-9 -`, duy nhất, **không sửa được** sau khi tạo |
| Thể loại | Thử thách tích luỹ / Thi đấu đồng đội / Thi đấu cự ly |
| Ngày bắt đầu (00:00) – kết thúc (23:59) | Bắt buộc, kết thúc ≥ bắt đầu |
| Đơn vị tổ chức | Mặc định "BTC CLB" |
| Bộ môn hợp lệ | Ít nhất 1 (Run, Trail, Swim) |
| Mô tả | Tuỳ chọn |
| Nổi bật | Chỉ có hiệu lực khi đã xuất bản |
| Xuất bản ngay | Tắt → lưu bản nháp |

### 6.2 Cấu hình luật (`rules_json`)

- Cùng form với [06](06-rule-engine.md): bộ môn & pace, nguồn/thiết bị/dedupe, hệ số ngày & điều kiện hoàn thành, chống gian lận & nghi vấn. Bên phải có bản xem trước JSON trực tiếp.
- **Mỗi sự kiện một bộ luật.** Sự kiện mới bắt đầu từ bản sao của mặc định UpRace (nút "Khôi phục mặc định UpRace" đưa về lại). **Nhân bản** sao chép cả luật.
- Luật và thông tin sự kiện **lưu cùng một lần** (một nút lưu duy nhất): Worker validate `rules_json` bằng zod, ghi `audit_logs`; nếu sự kiện đã có VĐV thì chấm lại toàn bộ VĐV bằng `evaluate()`.
- Icon **Cấu hình luật** (thanh trượt) trong danh sách mở thẳng trang sửa và cuộn tới phần luật.
- Hủy hoặc rời trang mà chưa lưu thì mọi thay đổi (cả thông tin lẫn luật) bị bỏ.
- Sự kiện đã kết thúc hoặc đã khoá: xem luật được, nhưng nên giữ nguyên để kết quả không đổi ([BR-15](02-phan-tich-nghiep-vu.md)).

## 7. Thay đổi schema

`events` thêm: `published`, `featured`, `blocked_at`, `blocked_reason`, `blocked_by`, `ended_early_at` (xem [schema.sql](schema.sql)). `status` giữ nguyên vòng đời tính theo thời gian; "Đã khoá" suy ra từ `blocked_at`.
