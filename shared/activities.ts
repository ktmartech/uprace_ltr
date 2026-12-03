import { z } from "zod";
import { myActivityReasonSchema, stravaActivityUrlSchema } from "./me.ts";
import { isoDateSchema } from "./primitives.ts";

const emptyQueryToUndefined = (v: unknown) => (v === "" ? undefined : v);

/**
 * Split rút gọn tối thiểu dùng cho `tier = "member"` khi `visibility = "full"` (rule 07: tuyệt đối không lộ HR/độ cao/GAP cho người khác).
 */
export const activitySplitItemSchema = z
	.object({
		d: z.number().positive(),
		t: z.number().nonnegative(),
	})
	.strict();
export type ActivitySplitItem = z.infer<typeof activitySplitItemSchema>;

/**
 * Split đầy đủ cho `owner` và `admin` (từ `splits_metric[]` của Strava, tương thích ngược bản ghi cũ chỉ có `{d, t}`).
 */
export const activityRichSplitItemSchema = z
	.object({
		d: z.number().positive(),
		t: z.number().nonnegative(),
		et: z.number().nonnegative().optional(),
		elev: z.number().optional(),
		hr: z.number().nonnegative().optional(),
		gap_s_per_km: z.number().nonnegative().optional(),
		zone: z.number().int().nonnegative().optional(),
	})
	.strict();
export type ActivityRichSplitItem = z.infer<typeof activityRichSplitItemSchema>;

/**
 * Vòng bấm tay / tự động từ đồng hồ (`laps[]` từ `GET /activities/{id}`, chỉ `owner` và `admin`).
 */
export const activityLapItemSchema = z
	.object({
		lap: z.number().int().positive(),
		name: z.string().nullable(),
		d: z.number().positive(),
		t: z.number().nonnegative(),
		et: z.number().nonnegative(),
		avg_pace_s_per_km: z.number().nonnegative().nullable(),
		max_pace_s_per_km: z.number().nonnegative().nullable(),
		elev_gain_m: z.number().nullable(),
		avg_hr: z.number().nonnegative().nullable(),
		max_hr: z.number().nonnegative().nullable(),
		avg_cadence: z.number().nonnegative().nullable(),
		avg_watts: z.number().nonnegative().nullable(),
	})
	.strict();
export type ActivityLapItem = z.infer<typeof activityLapItemSchema>;

/**
 * Thành tích tốt nhất trong buổi chạy theo các cự ly chuẩn Strava (`best_efforts[]`: 400m, 1k, 5k, 10k, HM..., chỉ `owner` và `admin`).
 */
export const activityBestEffortItemSchema = z
	.object({
		name: z.string().min(1),
		d: z.number().positive(),
		t: z.number().nonnegative(),
		et: z.number().nonnegative(),
		avg_pace_s_per_km: z.number().nonnegative().nullable(),
		pr_rank: z.number().int().min(1).max(3).nullable(),
	})
	.strict();
export type ActivityBestEffortItem = z.infer<
	typeof activityBestEffortItemSchema
>;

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
 * `avg_hr`, `max_hr`, `avg_cadence`, `elev_gain_m`, `avg_watts`, `calories`, `laps`, `best_efforts`,
 * `risk_score`, `metrics`, `hashes`, `gear_id`, `strava_url`.
 * `splits` chỉ có mặt khi sự kiện bật `activity_log.visibility = "full"` và chỉ gồm `{d, t}`.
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
 * Có đầy đủ chỉ số Strava (pace/max pace/elapsed pace, HR/max HR, cadence chuẩn hoá spm, sải chân,
 * công suất/cảm biến, năng lượng kJ/kcal, đỉnh/đáy độ cao, splits chi tiết, laps, best_efforts) + `timeline` (ẩn tên admin).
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
		max_pace_s_per_km: z.number().nonnegative().nullable().default(null),
		elapsed_pace_s_per_km: z.number().nonnegative().nullable().default(null),
		elev_gain_m: z.number().nullable(),
		elev_high_m: z.number().nullable().default(null),
		elev_low_m: z.number().nullable().default(null),
		avg_hr: z.number().nullable(),
		max_hr: z.number().nullable(),
		avg_cadence: z.number().nullable(),
		avg_stride_m: z.number().positive().nullable().default(null),
		avg_watts: z.number().nonnegative().nullable().default(null),
		max_watts: z.number().nonnegative().nullable().default(null),
		weighted_avg_watts: z.number().nonnegative().nullable().default(null),
		device_watts: z.boolean().nullable().default(null),
		kilojoules: z.number().nonnegative().nullable().default(null),
		calories: z.number().nonnegative().nullable().default(null),
		splits: z.array(activityRichSplitItemSchema),
		laps: z.array(activityLapItemSchema).default([]),
		best_efforts: z.array(activityBestEffortItemSchema).default([]),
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
 * Tier `admin`: đầy đủ thông tin Strava + chống gian lận + lịch sử xử lý có tên admin (docs/13 §3, §4, §8).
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
		max_pace_s_per_km: z.number().nonnegative().nullable().default(null),
		elapsed_pace_s_per_km: z.number().nonnegative().nullable().default(null),
		elev_gain_m: z.number().nullable(),
		elev_high_m: z.number().nullable().default(null),
		elev_low_m: z.number().nullable().default(null),
		avg_hr: z.number().nullable(),
		max_hr: z.number().nullable(),
		avg_cadence: z.number().nullable(),
		avg_stride_m: z.number().positive().nullable().default(null),
		avg_watts: z.number().nonnegative().nullable().default(null),
		max_watts: z.number().nonnegative().nullable().default(null),
		weighted_avg_watts: z.number().nonnegative().nullable().default(null),
		device_watts: z.boolean().nullable().default(null),
		kilojoules: z.number().nonnegative().nullable().default(null),
		calories: z.number().nonnegative().nullable().default(null),
		splits: z.array(activityRichSplitItemSchema),
		laps: z.array(activityLapItemSchema).default([]),
		best_efforts: z.array(activityBestEffortItemSchema).default([]),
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

// ───────────── Streams lúc xem (`GET /api/activities/:id/streams`, docs/13 §6) ─────────────

export const streamSvgPointSchema = z
	.object({
		x: z.number().min(0).max(100),
		y: z.number().min(0).max(100),
	})
	.strict();
export type StreamSvgPoint = z.infer<typeof streamSvgPointSchema>;

export const streamLatLngTupleSchema = z.tuple([
	z.number().min(-90).max(90),
	z.number().min(-180).max(180),
]);
export type StreamLatLngTuple = z.infer<typeof streamLatLngTupleSchema>;

export const streamKmMarkerSchema = z
	.object({
		km: z.number().int().positive(),
		lat: z.number().min(-90).max(90),
		lng: z.number().min(-180).max(180),
		svg_x: z.number().min(0).max(100),
		svg_y: z.number().min(0).max(100),
	})
	.strict();
export type StreamKmMarker = z.infer<typeof streamKmMarkerSchema>;

export const streamKmPointSchema = z
	.object({
		km: z.number().int().positive(),
		pace_s_per_km: z.number().nonnegative().nullable(),
		gap_s_per_km: z.number().nonnegative().nullable().optional(),
		hr: z.number().nonnegative().nullable(),
		elev_m: z.number().nullable(),
		elev_diff_m: z.number().nullable().optional(),
		grade_pct: z.number().nullable().optional(),
		cadence: z.number().nonnegative().nullable().optional(),
		watts: z.number().nonnegative().nullable().optional(),
	})
	.strict();
export type StreamKmPoint = z.infer<typeof streamKmPointSchema>;

/**
 * Mẫu chuỗi liên tục (~350 điểm) để vẽ đồ thị phân tích kiểu Strava Analysis + đồng bộ con trỏ bản đồ.
 */
export const streamSamplePointSchema = z
	.object({
		d: z.number().nonnegative(),
		t: z.number().nonnegative(),
		pace_s_per_km: z.number().nonnegative().nullable(),
		gap_s_per_km: z.number().nonnegative().nullable(),
		hr: z.number().nonnegative().nullable(),
		elev_m: z.number().nullable(),
		grade_pct: z.number().nullable(),
		cadence: z.number().nonnegative().nullable(),
		stride_m: z.number().positive().nullable(),
		watts: z.number().nonnegative().nullable(),
		temp_c: z.number().nullable(),
		moving: z.boolean(),
		lat: z.number().min(-90).max(90).nullable(),
		lng: z.number().min(-180).max(180).nullable(),
		svg_x: z.number().min(0).max(100).nullable(),
		svg_y: z.number().min(0).max(100).nullable(),
	})
	.strict();
export type StreamSamplePoint = z.infer<typeof streamSamplePointSchema>;

export const streamZoneBucketSchema = z
	.object({
		zone: z.number().int().min(1).max(5),
		label: z.string().min(1),
		range_text: z.string().min(1),
		seconds: z.number().int().nonnegative(),
		pct: z.number().min(0).max(100),
	})
	.strict();
export type StreamZoneBucket = z.infer<typeof streamZoneBucketSchema>;

export const activityStreamsResponseSchema = z
	.object({
		activity_id: z.number().int().positive(),
		track: z.array(streamLatLngTupleSchema).default([]),
		points: z.array(streamSvgPointSchema),
		km_markers: z.array(streamKmMarkerSchema).default([]),
		km_series: z.array(streamKmPointSchema),
		samples: z.array(streamSamplePointSchema).default([]),
		hr_zones: z.array(streamZoneBucketSchema).default([]),
		pace_zones: z.array(streamZoneBucketSchema).default([]),
		cached: z.boolean(),
	})
	.strict();
export type ActivityStreamsResponse = z.infer<
	typeof activityStreamsResponseSchema
>;
