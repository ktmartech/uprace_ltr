import { z } from "zod";
import { eventStatusSchema } from "./events.ts";
import { isoDateSchema } from "./primitives.ts";

export const overviewDayKmSchema = z
	.object({
		date: isoDateSchema,
		km: z.number().int().nonnegative(),
		sunday: z.boolean(),
	})
	.strict();
export type OverviewDayKm = z.infer<typeof overviewDayKmSchema>;

export const overviewTopEventSchema = z
	.object({
		slug: z.string().min(1),
		name: z.string().min(1),
		status: eventStatusSchema,
		total_km: z.number().int().nonnegative(),
	})
	.strict();
export type OverviewTopEvent = z.infer<typeof overviewTopEventSchema>;

/**
 * Hợp đồng `GET /api/stats/overview` (docs/14 §4, docs/20 T4.11 & §8.4).
 * `.strict()` đảm bảo chỉ có số tổng hợp cấp CLB/sự kiện, tuyệt đối không có dữ liệu từng VĐV.
 */
export const overviewSchema = z
	.object({
		events: z
			.object({
				total: z.number().int().nonnegative(),
				live: z.number().int().nonnegative(),
				upcoming: z.number().int().nonnegative(),
				grace: z.number().int().nonnegative(),
				ended: z.number().int().nonnegative(),
			})
			.strict(),
		participations: z.number().int().nonnegative(),
		unique_athletes: z.number().int().nonnegative(),
		total_km: z.number().int().nonnegative(),
		activities: z.number().int().nonnegative(),
		valid_activities: z.number().int().nonnegative(),
		valid_rate: z.number().min(0).max(1),
		km_14d: z.array(overviewDayKmSchema),
		top_events: z.array(overviewTopEventSchema),
	})
	.strict();
export type OverviewResponse = z.infer<typeof overviewSchema>;

/**
 * Hợp đồng `GET /api/events/:slug/stats` (docs/14 §4): số tổng hợp của MỘT sự kiện cho tab Tổng quan.
 * `km_14d` rỗng khi giải chưa bắt đầu; không có dữ liệu từng VĐV.
 */
export const eventStatsSchema = z
	.object({
		activities: z.number().int().nonnegative(),
		valid_activities: z.number().int().nonnegative(),
		valid_rate: z.number().min(0).max(1),
		km_14d: z.array(overviewDayKmSchema).max(14),
	})
	.strict();
export type EventStatsResponse = z.infer<typeof eventStatsSchema>;
