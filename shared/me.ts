import { z } from "zod";

export const DISPLAY_NAME_MIN = 2;
export const DISPLAY_NAME_MAX = 40;

// Ký tự điều khiển (Cc) và định dạng vô hình (Cf: zero-width, đảo chiều bidi…) — chặn giả mạo tên.
const FORBIDDEN_CHARS = /[\p{Cc}\p{Cf}]/u;

/** Tên hiển thị: chuẩn hoá NFC, gộp khoảng trắng, 2–40 ký tự (đếm theo code point). */
export const displayNameSchema = z
	.string({ error: "display_name must be a string" })
	.refine((v) => !FORBIDDEN_CHARS.test(v), {
		error: "display_name must not contain control or invisible characters",
	})
	.transform((v) => v.normalize("NFC").replace(/\s+/g, " ").trim())
	.refine((v) => [...v].length >= DISPLAY_NAME_MIN, {
		error: `display_name must be at least ${DISPLAY_NAME_MIN} characters`,
	})
	.refine((v) => [...v].length <= DISPLAY_NAME_MAX, {
		error: `display_name must be at most ${DISPLAY_NAME_MAX} characters`,
	});

export const sexSchema = z.enum(["M", "F"]);

/**
 * `PATCH /api/me`. `.strict()` → trường lạ (vd `role`) bị từ chối thay vì lặng lẽ bỏ qua.
 * `sex` chỉ đặt được khi Strava không cung cấp (kiểm tra ở server).
 */
export const patchMeSchema = z
	.object({
		display_name: displayNameSchema.optional(),
		sex: sexSchema.optional(),
	})
	.strict()
	.refine((v) => v.display_name !== undefined || v.sex !== undefined, {
		error: "Provide display_name or sex",
	});

export type PatchMeRequest = z.infer<typeof patchMeSchema>;

/**
 * Hợp đồng `GET /api/me` (docs/07 §1), dùng chung server + web.
 * `.strict()` để test bắt được mọi trường thừa (token, trường nội bộ) lọt ra response.
 */
export const meResponseSchema = z
	.object({
		id: z.number().int().positive(),
		display_name: z.string(),
		avatar_url: z.string().nullable(),
		sex: sexSchema.nullable(),
		role: z.enum(["member", "admin"]),
		scope_ok: z.boolean(),
		consent_at: z.number().int().nullable(),
	})
	.strict();

export type MeResponse = z.infer<typeof meResponseSchema>;

/**
 * Phiên bản nội dung consent. Tăng khi đổi điều khoản → người đã đồng ý bản cũ được hỏi lại
 * (`GET /api/me` trả `consent_at: null` khi `users.consent_version` khác bản này).
 * Bản 2: thêm điều khoản giữ kết quả giải đã chốt ở dạng ẩn danh khi ngắt kết nối (docs/18 §8 ý 14).
 */
export const CONSENT_VERSION = 2;

/**
 * Nội dung hộp thoại consent (rule 07, docs/13 §Đồng ý rõ ràng).
 * Giao diện (T1.10) hiển thị nguyên văn; chỉ khi người dùng đồng ý mới gọi `POST /api/me/consent`.
 */
export const CONSENT_COPY_VI = {
	title: "Chia sẻ số liệu trong CLB",
	visible: [
		"Tên hiển thị, ảnh đại diện và đội của bạn",
		"Tổng km, số ngày chạy hợp lệ và thứ hạng",
		"Ngày, cự ly, pace và trạng thái từng hoạt động (tuỳ cấu hình nhật ký của sự kiện)",
	],
	neverVisible: [
		"Bản đồ, vị trí xuất phát, giờ chạy",
		"Nhịp tim, cadence",
		"Tên hoạt động và ảnh",
	],
	note: "Hoạt động riêng tư (Only me) vẫn được tính điểm nhưng người khác chỉ thấy “Hoạt động riêng tư”. Bạn có thể ngắt kết nối Strava bất cứ lúc nào. Khi bạn ngắt kết nối Strava, toàn bộ dữ liệu Strava của bạn (hoạt động, tên, ảnh, giới tính) bị xoá; kết quả chính thức của các giải đã chốt được giữ ở dạng ẩn danh (“VĐV đã rời”) và hồ sơ chặn (nếu có) được lưu theo điều lệ CLB.",
} as const;
