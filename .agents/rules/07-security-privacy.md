# Security & Privacy Rules

## Session & Auth
- Cookie: `HttpOnly; Secure; SameSite=Lax`, chứa id phiên ngẫu nhiên, bảng `sessions`. Hết hạn 30 ngày.
- Token Strava: mã hoá AES-GCM (Web Crypto) bằng `TOKEN_ENC_KEY`.
- OAuth `state` chống CSRF.

## Bảo mật
- Webhook Strava không ký payload → KHÔNG tin payload. Chỉ dùng `object_id/owner_id` gọi lại API bằng token của owner.
- Kiểm tra `subscription_id` khớp.
- Endpoint admin: kiểm tra `users.role='admin'`.
- Ẩn dữ liệu riêng tư: API công khai chỉ trả tên, avatar, km, số ngày, đội.

## Privacy — Quy tắc cứng
1. **KHÔNG BAO GIỜ hiển thị** cho thành viên khác: bản đồ, nhịp tim, cadence, tên hoạt động, ảnh, giờ chạy, vị trí xuất phát.
2. Mã lý do/cờ nghi vấn: chỉ chủ hoạt động (kèm giải thích) và admin.
3. Điểm rủi ro, hash, chỉ số stream, gear: chỉ admin.
4. Lý do BTC ghi đè: chủ hoạt động thấy; thành viên khác không thấy.
5. Ghi chú nội bộ khi chặn: chỉ admin.
6. Hoạt động `only_me`/riêng tư: vẫn tính điểm, nhưng thành viên khác thấy "Hoạt động riêng tư" — không pace, tên, chi tiết.
7. **Che dữ liệu ở server** (API projection theo vai trò), không chỉ ở giao diện.
8. Admin xem dữ liệu chủ-sở-hữu-only → ghi `audit_logs(action='view_private_activity')`.
9. Nhịp tim là dữ liệu sức khoẻ: chỉ lưu số dẫn xuất, KHÔNG hiển thị HR cho người khác.

## Chống thu thập
- Endpoint nhật ký: rate limit theo user (60 req/phút), phân trang cursor.
- Không xuất CSV cho thành viên thường.

## Consent & Dữ liệu
- Màn hình consent khi tham gia nói rõ dữ liệu nào thành viên khác xem được.
- Revoke/xoá tài khoản → xoá dữ liệu Strava. Bản ghi chặn vẫn giữ (không chứa dữ liệu Strava).
- `audit_logs`: chỉ thêm, KHÔNG sửa/xoá.
