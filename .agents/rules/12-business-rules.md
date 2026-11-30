# Business Rules (BR-01 → BR-32)

Tham chiếu đầy đủ: `docs/02-phan-tich-nghiep-vu.md` §4.

## Vai trò
| Vai trò | Quyền |
|---------|-------|
| Khách | Xem trang giới thiệu + dashboard tổng quan. KHÔNG xem BXH |
| VĐV | Login, đăng ký sự kiện, chọn đội, xem BXH, xem hoạt động mình + lý do |
| Đội trưởng | Như VĐV + xem chi tiết thành viên đội |
| Admin | Tạo/sửa sự kiện & luật, duyệt, chặn, chốt, xuất CSV |

## Luật cốt lõi (phải tuân thủ khi code)
- **BR-01:** 1 VĐV ≤ 1 đội/sự kiện. Đổi đội trước `team_lock_at`.
- **BR-02:** Hoạt động thuộc sự kiện nếu `start_date` trong `[start_at, end_at]` và VĐV đã đăng ký.
- **BR-06:** `manual=true` → loại. Không GPS → loại nếu `require_gps`.
- **BR-07:** Sync trong 72h + trước end_at + grace.
- **BR-08:** Chồng lấn → dedupe (ưu tiên thiết bị đeo > app).
- **BR-10:** Km điểm = km × hệ số. `daily_cap_km` áp TRƯỚC hệ số.
- **BR-11:** Hoàn thành = valid_days ≥ min_days AND km ≥ min_km[sex].
- **BR-12:** Xếp hạng: points_km ↓, valid_days ↓, reached_at ↑.
- **BR-14:** Override luôn thắng auto. Bắt buộc lý do + audit.
- **BR-15:** Sau Finalize: BXH đóng băng, chỉ admin mở khoá.
- **BR-16:** Hoạt động private vẫn tính, nhưng KHÔNG hiển thị cho người khác.
- **BR-17:** Điểm nghi vấn chỉ báo admin, KHÔNG tự chặn.
- **BR-18:** Chỉ admin chặn/gỡ chặn. Bắt buộc lý do + audit.
- **BR-19:** User bị chặn: không rank/giải, km không tính vào đội, không tham gia/đổi đội.
- **BR-20:** Admin xử lý kháng nghị phải khác admin đã chặn.
- **BR-21:** KHÔNG XOÁ sự kiện.
- **BR-22:** Khoá sự kiện bắt buộc lý do ≥ 10 ký tự.
- **BR-23:** Kết thúc sớm là một chiều.
- **BR-25:** Nhật ký chỉ cho đã đăng nhập + đồng ý. Thành viên khác KHÔNG thấy bản đồ/nhịp tim/cadence/tên hoạt động/giờ chạy.
- **BR-27:** Che dữ liệu ở SERVER, không chỉ giao diện.
- **BR-29:** Mọi phê duyệt bắt buộc lý do ≥ 10 ký tự.
- **BR-30:** Mỗi quyết định ghi `audit_logs` cùng giao dịch. Nhật ký chỉ thêm, KHÔNG sửa/xoá.
