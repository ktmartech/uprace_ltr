import { z } from "zod";
import { myActivityReasonSchema, stravaActivityUrlSchema } from "./me.ts";
import { isoDateSchema } from "./primitives.ts";

const emptyQueryToUndefined = (v: unknown) => (v === "" ? undefined : v);

export const activitySplitItemSchema = z
	.object({
		d: z.number().positive(),
		t: z.number().nonnegative(),
	})
	.strict();
export type ActivitySplitItem = z.infer<typeof activitySplitItemSchema>;

// ───────────── Nhật ký hoạt động CLB (`GET /api/events/:slug/activities`, docs/13 §3, §5, §8) ─────────────

export const activityLogQuerySchema = z
	.object({
		athlete: z.preprocess(
			emptyQueryToUndefined,
			z.coerce.number().int().positive().optional(),
		),
		team: z.preprocess(
			emptyQueryToUndefined,
			z.coerce.number().int().positive().optional(),
		),
		status: z.preprocess(
			emptyQueryToUndefined,
			z
				.enum(["valid", "processing", "rejected", "review", "duplicate"])
				.optional(),
		),
		q: z.preprocess(
			emptyQueryToUndefined,
			z.string().trim().max(64).optional(),
		),
		cursor: z.preprocess(
			emptyQueryToUndefined,
			z.string().trim().min(1).max(160).optional(),
		),
		limit: z.preprocess(
			emptyQueryToUndefined,
			z.coerce.number().int().min(1).max(50).default(24),
		),
	})
	.strict();
export type ActivityLogQuery = z.infer<typeof activityLogQuerySchema>;

/**
 * Dòng nhật ký chiếu cho thành viên thường (BR-16, BR-19, BR-25, BR-27, docs/20 §8.11):
 * - KHÔNG bao giờ có `start_time`, `device_name`, `reasons`, `risk_score`, `polyline_hash`,
 *   `stream_hash`, `metrics_json`, `gear_id`, `name`, `override_reason`.
 * - `status`: `"review"` chuyển thành `"processing"` ("Đang xử lý"); VĐV bị chặn chuyển `"rejected"`.
 * - Hoạt động `is_private = true` (`only_me`): cự ly, thời gian, pace là `null`.
 */
export const activityLogMemberRowSchema = z
	.object({
		id: z.number().int().positive(),
		user_id: z.number().int().positive(),
		display_name: z.string(),
		avatar_url: z.string().nullable(),
		team_id: z.number().int().positive().nullable(),
		team_name: z.string().nullable(),
		local_date: isoDateSchema,
		sport_type: z.string().min(1),
		is_private: z.boolean(),
		distance_km: z.number().nonnegative().nullable(),
		moving_time_s: z.number().int().nonnegative().nullable(),
		pace_s_per_km: z.number().nonnegative().nullable(),
		counted_km: z.number().nonnegative().nullable(),
		multiplier: z.number().positive().nullable(),
		points_km: z.number().nonnegative().nullable(),
		status: z.enum(["valid", "processing", "rejected", "duplicate"]),
	})
	.strict();
export type ActivityLogMemberRow = z.infer<typeof activityLogMemberRowSchema>;

export const activityLogAdminRowSchema = activityLogMemberRowSchema
	.extend({
		start_time: z.number().int(),
		name: z.string().nullable(),
		device_name: z.string().nullable(),
		final_status: z.enum(["valid", "review", "rejected", "duplicate"]),
		risk_score: z.number().int().nonnegative(),
		reasons: z.array(myActivityReasonSchema),
	})
	.strict();
export type ActivityLogAdminRow = z.infer<typeof activityLogAdminRowSchema>;

export const activityLogRowSchema = z.union([
	activityLogAdminRowSchema,
	activityLogMemberRowSchema,
]);
export type ActivityLogRow = z.infer<typeof activityLogRowSchema>;

export const activityLogResponseSchema = z
	.object({
		event: z.string().min(1),
		visibility: z.enum(["off", "summary", "full"]),
		tier: z.enum(["member", "admin"]),
		items: z.array(activityLogRowSchema),
		next_cursor: z.string().nullable(),
	})
	.strict();
export type ActivityLogResponse = z.infer<typeof activityLogResponseSchema>;

// ───────────── Chi tiết hoạt động 3 tier (`GET /api/activities/:id`, docs/13 §3, §4, §8) ─────────────

export const activityAthletePublicSchema = z
	.object({
		id: z.number().int().positive(),
		name: z.string(),
		avatar_url: z.string().nullable(),
		team: z.string().nullable(),
	})
	.strict();

export const activityOwnerTimelineItemSchema = z
	.object({
		at: z.number().int(),
		kind: z.enum(["synced", "evaluated", "decision"]),
		label: z.string().min(1),
		reason: z.string().nullable(),
	})
	.strict();
export type ActivityOwnerTimelineItem = z.infer<
	typeof activityOwnerTimelineItemSchema
>;

export const activityAdminTimelineItemSchema = activityOwnerTimelineItemSchema
	.extend({
		actor_display_name: z.string().nullable(),
		action: z.string().nullable(),
	})
	.strict();
export type ActivityAdminTimelineItem = z.infer<
	typeof activityAdminTimelineItemSchema
>;

/**
 * Tier `member`: thành viên khác xem hoạt động công khai (docs/13 §8).
 * `.strict()` chặn hoàn toàn `start_time`, `device_name`, `reasons`, `override_reason`,
 * `avg_hr`, `max_hr`, `avg_cadence`, `elev_gain_m`, `risk_score`, `metrics`, `hashes`, `gear_id`, `strava_url`.
 * `splits` chỉ có mặt khi sự kiện bật `activity_log.visibility = "full"`.
 */
export const activityMemberSchema = z
	.object({
		tier: z.literal("member"),
		id: z.number().int().positive(),
		event_id: z.number().int().positive().nullable(),
		event_slug: z.string().nullable(),
		athlete: activityAthletePublicSchema,
		date: isoDateSchema,
		sport: z.string().min(1),
		distance_km: z.number().nonnegative(),
		moving_time_s: z.number().int().nonnegative(),
		avg_pace_s_per_km: z.number().nonnegative().nullable(),
		splits: z.array(activitySplitItemSchema).optional(),
		result: z
			.object({
				status: z.enum(["valid", "processing", "rejected", "duplicate"]),
				counted_km: z.number().nonnegative(),
				multiplier: z.number().positive(),
				points_km: z.number().nonnegative(),
			})
			.strict()
			.nullable(),
	})
	.strict();
export type ActivityMemberDetail = z.infer<typeof activityMemberSchema>;

/**
 * Tier `owner`: chính chủ xem hoạt động của mình (docs/13 §3, §8).
 * Có `start_time`, `device_name`, `elev_gain_m`, `avg_hr`, `avg_cadence`, `splits`, `reasons`, `override_reason`, `timeline` (ẩn tên admin).
 * `.strict()` chặn `risk_score`, `metrics`, `hashes`, `gear_id`.
 */
export const activityOwnerSchema = z
	.object({
		tier: z.literal("owner"),
		id: z.number().int().positive(),
		event_id: z.number().int().positive().nullable(),
		event_slug: z.string().nullable(),
		athlete: activityAthletePublicSchema,
		name: z.string().nullable(),
		date: isoDateSchema,
		start_time: z.number().int(),
		sport: z.string().min(1),
		is_private: z.boolean(),
		device_name: z.string().nullable(),
		distance_km: z.number().nonnegative(),
		moving_time_s: z.number().int().nonnegative(),
		elapsed_time_s: z.number().int().nonnegative(),
		avg_pace_s_per_km: z.number().nonnegative().nullable(),
		elev_gain_m: z.number().nullable(),
		avg_hr: z.number().nullable(),
		max_hr: z.number().nullable(),
		avg_cadence: z.number().nullable(),
		splits: z.array(activitySplitItemSchema),
		strava_url: stravaActivityUrlSchema,
		result: z
			.object({
				auto_status: z.enum(["valid", "review", "rejected", "duplicate"]),
				final_status: z.enum(["valid", "review", "rejected", "duplicate"]),
				counted_km: z.number().nonnegative(),
				multiplier: z.number().positive(),
				points_km: z.number().nonnegative(),
				reasons: z.array(myActivityReasonSchema),
				override_reason: z.string().nullable(),
			})
			.strict()
			.nullable(),
		timeline: z.array(activityOwnerTimelineItemSchema),
	})
	.strict();
export type ActivityOwnerDetail = z.infer<typeof activityOwnerSchema>;

/**
 * Tier `admin`: đầy đủ thông tin chống gian lận + lịch sử xử lý có tên admin (docs/13 §3, §4, §8).
 */
export const activityAdminSchema = z
	.object({
		tier: z.literal("admin"),
		id: z.number().int().positive(),
		event_id: z.number().int().positive().nullable(),
		event_slug: z.string().nullable(),
		athlete: activityAthletePublicSchema,
		name: z.string().nullable(),
		date: isoDateSchema,
		start_time: z.number().int(),
		sport: z.string().min(1),
		is_private: z.boolean(),
		device_name: z.string().nullable(),
		gear_id: z.string().nullable(),
		distance_km: z.number().nonnegative(),
		moving_time_s: z.number().int().nonnegative(),
		elapsed_time_s: z.number().int().nonnegative(),
		stopped_time_s: z.number().int().nonnegative(),
		avg_pace_s_per_km: z.number().nonnegative().nullable(),
		elev_gain_m: z.number().nullable(),
		avg_hr: z.number().nullable(),
		max_hr: z.number().nullable(),
		avg_cadence: z.number().nullable(),
		splits: z.array(activitySplitItemSchema),
		strava_url: stravaActivityUrlSchema,
		risk_score: z.number().int().nonnegative(),
		metrics: z.record(z.string(), z.unknown()).nullable(),
		hashes: z
			.object({
				polyline_hash: z.string().nullable(),
				stream_hash: z.string().nullable(),
			})
			.strict(),
		result: z
			.object({
				auto_status: z.enum(["valid", "review", "rejected", "duplicate"]),
				final_status: z.enum(["valid", "review", "rejected", "duplicate"]),
				override_status: z.enum(["valid", "rejected"]).nullable(),
				counted_km: z.number().nonnegative(),
				multiplier: z.number().positive(),
				points_km: z.number().nonnegative(),
				reasons: z.array(myActivityReasonSchema),
				override_reason: z.string().nullable(),
			})
			.strict()
			.nullable(),
		timeline: z.array(activityAdminTimelineItemSchema),
	})
	.strict();
export type ActivityAdminDetail = z.infer<typeof activityAdminSchema>;

export const activityDetailResponseSchema = z.discriminatedUnion("tier", [
	activityMemberSchema,
	activityOwnerSchema,
	activityAdminSchema,
]);
export type ActivityDetailResponse = z.infer<
	typeof activityDetailResponseSchema
>;

// ───────────── Streams lúc xem (`GET /api/activities/:id/streams`, docs/13 §6, docs/20 §8.3) ─────────────

export const streamSvgPointSchema = z
	.object({
		x: z.number().min(0).max(100),
		y: z.number().min(0).max(100),
	})
	.strict();
export type StreamSvgPoint = z.infer<typeof streamSvgPointSchema>;

export const streamKmPointSchema = z
	.object({
		km: z.number().int().positive(),
		pace_s_per_km: z.number().nonnegative().nullable(),
		hr: z.number().nonnegative().nullable(),
		elev_m: z.number().nullable(),
	})
	.strict();
export type StreamKmPoint = z.infer<typeof streamKmPointSchema>;

export const activityStreamsResponseSchema = z
	.object({
		activity_id: z.number().int().positive(),
		points: z.array(streamSvgPointSchema),
		km_series: z.array(streamKmPointSchema),
		cached: z.boolean(),
	})
	.strict();
export type ActivityStreamsResponse = z.infer<
	typeof activityStreamsResponseSchema
>;
