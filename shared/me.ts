import { z } from "zod";
import { isoDateSchema } from "./primitives.ts";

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

export const appealStatusSchema = z.enum(["open", "accepted", "rejected"]);
export type AppealStatus = z.infer<typeof appealStatusSchema>;

/**
 * Bản ghi chặn trả cho chính VĐV trong `GET /api/me` (`docs/10 §7–8`, `docs/20 T4.1 & T4.8`).
 * `.strict()` cấm tuyệt đối `reason_internal` và `blocked_by` (rule 07).
 */
export const myBlockItemSchema = z
	.object({
		id: z.number().int().positive(),
		scope: z.enum(["event", "global"]),
		event_slug: z.string().min(1).nullable().optional(),
		event_name: z.string().min(1).nullable().optional(),
		reason_public: z.string(),
		expires_at: z.number().int().nullable(),
		appeal_status: appealStatusSchema.nullable(),
	})
	.strict();
export type MyBlockItem = z.infer<typeof myBlockItemSchema>;

export const appealCreateSchema = z
	.object({
		block_id: z.number().int().positive(),
		message: z
			.string({ error: "message must be a string" })
			.trim()
			.min(10, { error: "Appeal message must be at least 10 characters" })
			.max(1000, { error: "Appeal message must be at most 1000 characters" }),
	})
	.strict();
export type AppealCreateRequest = z.infer<typeof appealCreateSchema>;

export const appealCreatedResponseSchema = z
	.object({
		id: z.number().int().positive(),
		block_id: z.number().int().positive(),
		status: z.literal("open"),
		created_at: z.number().int(),
	})
	.strict();
export type AppealCreatedResponse = z.infer<typeof appealCreatedResponseSchema>;

export const resyncResponseSchema = z
	.object({
		queued: z.literal(true),
		window_days: z.number().int().positive(),
	})
	.strict();
export type ResyncResponse = z.infer<typeof resyncResponseSchema>;

/**
 * Hợp đồng `GET /api/me` (docs/07 §1, mở rộng `blocks[]` ở Sprint 4 theo docs/20 T4.1), dùng chung server + web.
 * `.strict()` để test bắt được mọi trường thừa (token, `reason_internal`, `blocked_by`) lọt ra response.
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
		blocks: z.array(myBlockItemSchema).optional(),
	})
	.strict();

export type MeResponse = z.infer<typeof meResponseSchema>;

/**
 * Phiên bản nội dung consent. Tăng khi đổi điều khoản → người đã đồng ý bản cũ được hỏi lại
 * (`GET /api/me` trả `consent_at: null` khi `users.consent_version` khác bản này).
 * - Bản 2: thêm điều khoản giữ kết quả giải đã chốt ở dạng ẩn danh khi ngắt kết nối (docs/18 §8 ý 14).
 * - Bản 3 (T5.4, docs/21 §8 ý 15): bổ sung công bố chính thức về bảng thống kê CLB, cấu hình hiển thị
 *   nhật ký theo từng sự kiện (`activity_log.visibility`), giám sát truy cập riêng tư của BTC qua nhật ký
 *   bất biến (`view_private_activity`) và bản sao lưu D1 mã hoá tự xoá sau 14 ngày (≤ hạn 30 ngày Strava Policy §7.4).
 */
export const CONSENT_VERSION = 3;

/**
 * Nội dung hộp thoại consent (rule 07, docs/13 §Đồng ý rõ ràng, docs/21 T5.4).
 * Giao diện hiển thị nguyên văn; chỉ khi người dùng đồng ý mới gọi `POST /api/me/consent`.
 */
export const CONSENT_COPY_VI = {
	title: "Chia sẻ số liệu trong CLB",
	visible: [
		"Tên hiển thị, ảnh đại diện và đội thi đấu của bạn (tuỳ chế độ hiển thị BXH của từng sự kiện)",
		"Tổng km, số ngày chạy hợp lệ, thứ hạng và chỉ số tổng hợp trên bảng thống kê CLB sau khi đăng nhập",
		"Tóm tắt ngày, cự ly, pace và trạng thái từng buổi chạy khi sự kiện bật nhật ký hoạt động CLB",
	],
	neverVisible: [
		"Bản đồ tuyến đường, vị trí xuất phát và giờ chạy cụ thể",
		"Nhịp tim, cadence và dữ liệu sức khoẻ hoặc thiết bị chi tiết",
		"Tên hoạt động và hình ảnh cá nhân trên Strava",
	],
	note: "Hoạt động đặt chế độ “Chỉ mình tôi” (Only Me) trên Strava vẫn được tính điểm đầy đủ nhưng thành viên khác chỉ thấy nhãn “Hoạt động riêng tư”. Ban tổ chức chỉ kiểm tra dữ liệu khi xét duyệt công bằng hoặc giải quyết khiếu nại, và mọi thao tác xem dữ liệu riêng tư đều tự động ghi vào nhật ký kiểm tra bất biến của Ban tổ chức. Bản sao lưu dự phòng được mã hoá và tự động xoá sau 14 ngày. Bạn có thể thu hồi quyền kết nối trực tiếp trên Strava hoặc liên hệ Ban tổ chức để yêu cầu xoá tài khoản bất cứ lúc nào: toàn bộ dữ liệu Strava của bạn được xoá hoàn tất trong tối đa 30 ngày theo Strava API Policy §7.4; kết quả chính thức của các giải đã chốt được giữ ở dạng ẩn danh (“VĐV đã rời”) và hồ sơ chặn/kháng nghị (nếu có) được lưu theo điều lệ CLB.",
} as const;

// ───────────── Sprint 3: Tiến độ & Hoạt động của tôi (T3.1, T3.6, T3.10) ─────────────

export const dailyProgressPointSchema = z
	.object({
		date: isoDateSchema,
		points_km: z.number().nonnegative(),
	})
	.strict();
export type DailyProgressPoint = z.infer<typeof dailyProgressPointSchema>;

export const myEventBlockBannerSchema = z
	.object({
		reason_public: z.string().nullable(),
		expires_at: z.number().int().nullable(),
	})
	.strict();
export type MyEventBlockBanner = z.infer<typeof myEventBlockBannerSchema>;

export const backfillStatusSchema = z.enum([
	"pending",
	"running",
	"done",
	"failed",
]);
export type BackfillStatus = z.infer<typeof backfillStatusSchema>;

export const myProgressNotJoinedSchema = z
	.object({
		joined: z.literal(false),
		blocked: myEventBlockBannerSchema.nullable(),
	})
	.strict();
export type MyProgressNotJoined = z.infer<typeof myProgressNotJoinedSchema>;

export const myProgressJoinedSchema = z
	.object({
		joined: z.literal(true),
		team_id: z.number().int().positive().nullable(),
		team_name: z.string().nullable(),
		points_km: z.number().nonnegative(),
		total_km: z.number().nonnegative(),
		strava_km: z.number().nonnegative(),
		valid_days: z.number().int().nonnegative(),
		valid_activities: z.number().int().nonnegative(),
		review_activities: z.number().int().nonnegative(),
		target_km: z.number().nonnegative(),
		target_days: z.number().int().nonnegative(),
		km_basis: z.enum(["total_km", "points_km"]),
		rank: z.number().int().positive().nullable(),
		finished: z.boolean(),
		blocked: myEventBlockBannerSchema.nullable(),
		backfill_status: backfillStatusSchema.nullable(),
		daily: z.array(dailyProgressPointSchema),
	})
	.strict();
export type MyProgressJoined = z.infer<typeof myProgressJoinedSchema>;

export const myProgressSchema = z.discriminatedUnion("joined", [
	myProgressNotJoinedSchema,
	myProgressJoinedSchema,
]);
export type MyProgress = z.infer<typeof myProgressSchema>;

export const myActivityStatusSchema = z.enum([
	"valid",
	"rejected",
	"review",
	"duplicate",
]);
export type MyActivityStatus = z.infer<typeof myActivityStatusSchema>;

export const myActivityReasonKindSchema = z.enum([
	"reject",
	"review",
	"duplicate",
	"info",
]);
export type MyActivityReasonKind = z.infer<typeof myActivityReasonKindSchema>;

export const myActivityReasonSchema = z
	.object({
		code: z.string().min(1),
		kind: myActivityReasonKindSchema,
		label: z.string().min(1),
	})
	.strict();
export type MyActivityReason = z.infer<typeof myActivityReasonSchema>;

export const stravaActivityUrlSchema = z
	.url({ protocol: /^https$/, hostname: /^www\.strava\.com$/ })
	.regex(
		/^https:\/\/www\.strava\.com\/activities\/[1-9]\d*$/,
		"strava_url must match https://www.strava.com/activities/{id}",
	);

/**
 * Dòng hoạt động của chính người xem (`GET /api/events/:slug/me/activities`, tier `owner`, `docs/13 §3`).
 * `.strict()` chặn tuyệt đối dữ liệu chỉ dành cho admin: `risk_score`, `polyline_hash`,
 * `stream_hash`, `metrics_json`, `gear_id` (BR-26, BR-27).
 */
export const myActivityRowSchema = z
	.object({
		id: z.number().int().positive(),
		sport_type: z.string().min(1),
		start_time: z.number().int(),
		local_date: isoDateSchema,
		distance_km: z.number().nonnegative(),
		counted_km: z.number().nonnegative().optional(),
		moving_time_s: z.number().int().nonnegative(),
		pace_s_per_km: z.number().nonnegative().nullable(),
		device_name: z.string().nullable(),
		is_private: z.boolean(),
		auto_status: myActivityStatusSchema,
		final_status: myActivityStatusSchema,
		reasons: z.array(myActivityReasonSchema),
		override_reason: z.string().nullable(),
		points_km: z.number().nonnegative(),
		multiplier: z.number().positive(),
		strava_url: stravaActivityUrlSchema,
	})
	.strict();
export type MyActivityRow = z.infer<typeof myActivityRowSchema>;

const emptyQueryToUndefined = (v: unknown) => (v === "" ? undefined : v);

export const myActivitiesQuerySchema = z
	.object({
		cursor: z.preprocess(
			emptyQueryToUndefined,
			z.string().min(1).max(64).optional(),
		),
		limit: z.preprocess(
			emptyQueryToUndefined,
			z.coerce.number().int().min(1).max(50).default(20),
		),
	})
	.strict();
export type MyActivitiesQuery = z.infer<typeof myActivitiesQuerySchema>;

export const myActivitiesResponseSchema = z
	.object({
		items: z.array(myActivityRowSchema),
		next_cursor: z.string().nullable(),
	})
	.strict();
export type MyActivitiesResponse = z.infer<typeof myActivitiesResponseSchema>;
