# Bảo mật & Quyền riêng tư (luôn áp dụng)

## Session & Auth
- Cookie `sid`: `HttpOnly; Secure; SameSite=Lax`, id ngẫu nhiên, lưu bảng `sessions`, hết hạn 30 ngày. KHÔNG JWT.
- Token Strava mã hoá AES-GCM (Web Crypto) bằng `TOKEN_ENC_KEY`. OAuth `state` chống CSRF.
- Webhook không ký → không tin payload; chỉ dùng `object_id`/`owner_id`; kiểm tra `subscription_id`.
- KHÔNG log, commit, hay in ra secret/token/cookie. Không đưa giá trị secret vào lệnh shell có thể lưu lịch sử.

## Privacy — quy tắc cứng
1. KHÔNG hiển thị cho thành viên khác: bản đồ, nhịp tim, cadence, tên hoạt động, ảnh, giờ chạy, vị trí xuất phát.
2. Mã lý do/cờ nghi vấn: chỉ chủ hoạt động (kèm giải thích) và admin.
3. Điểm rủi ro, hash, chỉ số stream, gear: chỉ admin.
4. Lý do BTC ghi đè: chủ hoạt động thấy; người khác không.
5. Ghi chú nội bộ khi chặn: chỉ admin.
6. Hoạt động riêng tư/`only_me`: vẫn tính điểm; người khác chỉ thấy "Hoạt động riêng tư" (không pace, tên, chi tiết).
7. **Che ở server** (projection theo vai trò), không chỉ ở UI.
8. Admin xem dữ liệu owner-only → `audit_logs(action='view_private_activity')`.
9. Nhịp tim là dữ liệu sức khoẻ: chỉ lưu số dẫn xuất, không hiển thị cho người khác.

## Chống thu thập
- Endpoint nhật ký: rate limit 60 req/phút/user, phân trang cursor.
- Không cho thành viên thường xuất CSV.

## Consent & vòng đời dữ liệu
- Màn hình consent nêu rõ người khác thấy được gì.
- Revoke/xoá tài khoản → xoá dữ liệu Strava; bản ghi chặn vẫn giữ (không chứa dữ liệu Strava).
- `audit_logs` chỉ thêm, không sửa/xoá.
