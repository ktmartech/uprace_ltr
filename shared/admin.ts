import { z } from "zod";
import { reasonSchema } from "./audit.ts";
import { eventCategorySchema, eventStatusSchema } from "./events.ts";
import { myActivityReasonSchema, stravaActivityUrlSchema } from "./me.ts";
import { isoDateSchema } from "./primitives.ts";
import { rulesSchema } from "./rules.ts";
import { eventSlugSchema } from "./slug.ts";
import { ianaTimeZoneSchema } from "./time.ts";

const emptyQueryToUndefined = (v: unknown) => (v === "" ? undefined : v);

// ───────────── Mã lý do chặn & lý do công khai mặc định (docs/10 §4, §8.4) ─────────────

export const BLOCK_REASON_CODES = [
	"FALSE_SPORT",
	"COPIED_DATA",
	"TAMPERED_DATA",
	"SHARED_ACCOUNT",
	"RULE_VIOLATION",
	"OTHER",
] as const;

export type BlockReasonCode = (typeof BLOCK_REASON_CODES)[number];
export const blockReasonCodeSchema = z.enum(BLOCK_REASON_CODES);

export const DEFAULT_PUBLIC_BLOCK_REASONS: Readonly<
	Record<BlockReasonCode, string>
> = {
	FALSE_SPORT: "Tài khoản bị loại khỏi xếp hạng do vi phạm thể lệ bộ môn.",
	COPIED_DATA:
		"Tài khoản bị loại khỏi xếp hạng do dữ liệu hoạt động không hợp lệ.",
	TAMPERED_DATA:
		"Tài khoản bị loại khỏi xếp hạng do dữ liệu hoạt động không hợp lệ.",
	SHARED_ACCOUNT:
		"Tài khoản bị loại khỏi xếp hạng do vi phạm quy định sử dụng tài khoản.",
	RULE_VIOLATION: "Tài khoản bị loại khỏi xếp hạng do vi phạm thể lệ giải.",
	OTHER: "Tài khoản bị loại khỏi xếp hạng theo quyết định của Ban Tổ Chức.",
};

// ───────────── Bảng thi đấu & đội (docs/16 §2–3, BR-33..36) ─────────────

export const boardFormatSchema = z.enum(["individual", "team", "open"]);
export type BoardFormat = z.infer<typeof boardFormatSchema>;

export const boardSexFilterSchema = z.enum(["all", "M", "F"]);
export type BoardSexFilter = z.infer<typeof boardSexFilterSchema>;

export const boardInputSchema = z
	.object({
		slug: eventSlugSchema.optional(),
		name: z.string().trim().min(3).max(80),
		format: boardFormatSchema,
		sex_filter: boardSexFilterSchema.default("all"),
		goal_km: z.number().nonnegative().nullable().optional(),
		goal_days: z.number().int().nonnegative().nullable().optional(),
	})
	.strict()
	.superRefine((b, ctx) => {
		if (b.format === "team") {
			if (b.sex_filter !== "all") {
				ctx.addIssue({
					code: "custom",
					path: ["sex_filter"],
					message: "Team board must use sex_filter = 'all'",
				});
			}
			if (b.goal_km === null || b.goal_km === undefined || b.goal_km <= 0) {
				ctx.addIssue({
					code: "custom",
					path: ["goal_km"],
					message: "Team board requires a positive goal_km (BR-34)",
				});
			}
		}
	});
export type BoardInput = z.infer<typeof boardInputSchema>;

export const teamInputSchema = z
	.object({
		id: z.number().int().positive().optional(),
		name: z.string().trim().min(1).max(80),
		captain_user_id: z.number().int().positive().nullable().optional(),
	})
	.strict();
export type TeamInput = z.infer<typeof teamInputSchema>;

export const boardsPutSchema = z
	.object({
		boards: z
			.array(boardInputSchema)
			.min(1, {
				error: "At least one competition board is required (BR-33)",
			})
			.max(20, {
				error: "At most 20 competition boards are allowed per event",
			}),
		teams: z
			.array(teamInputSchema)
			.max(50, {
				error: "At most 50 teams are allowed per event",
			})
			.default([]),
	})
	.strict()
	.superRefine((val, ctx) => {
		const seenBoardNames = new Set<string>();
		const seenBoardSlugs = new Set<string>();
		let hasTeamBoard = false;

		for (let i = 0; i < val.boards.length; i++) {
			const b = val.boards[i];
			if (!b) continue;
			if (b.format === "team") {
				hasTeamBoard = true;
			}
			const normName = b.name.normalize("NFC").toLocaleLowerCase("vi");
			if (seenBoardNames.has(normName)) {
				ctx.addIssue({
					code: "custom",
					path: ["boards", i, "name"],
					message: "Board names must be unique within an event (BR-33)",
				});
			}
			seenBoardNames.add(normName);

			if (b.slug !== undefined) {
				if (seenBoardSlugs.has(b.slug)) {
					ctx.addIssue({
						code: "custom",
						path: ["boards", i, "slug"],
						message: "Board slugs must be unique within an event (BR-33)",
					});
				}
				seenBoardSlugs.add(b.slug);
			}
		}

		const seenTeamNames = new Set<string>();
		for (let i = 0; i < val.teams.length; i++) {
			const t = val.teams[i];
			if (!t) continue;
			const normTeam = t.name.normalize("NFC").toLocaleLowerCase("vi");
			if (seenTeamNames.has(normTeam)) {
				ctx.addIssue({
					code: "custom",
					path: ["teams", i, "name"],
					message: "Team names must be unique within an event (BR-34)",
				});
			}
			seenTeamNames.add(normTeam);
		}

		if (hasTeamBoard && val.teams.length < 2) {
			ctx.addIssue({
				code: "custom",
				path: ["teams"],
				message:
					"Events with a team board must define at least 2 teams (BR-34)",
			});
		}
	});
export type BoardsPutRequest = z.infer<typeof boardsPutSchema>;

export const adminBoardRowSchema = z
	.object({
		id: z.number().int().positive(),
		slug: z.string().min(1),
		name: z.string().min(1),
		format: boardFormatSchema,
		sex_filter: boardSexFilterSchema,
		goal_km: z.number().nonnegative().nullable(),
		goal_days: z.number().int().nonnegative().nullable(),
		sort_order: z.number().int().nonnegative(),
		participant_count: z.number().int().nonnegative().optional(),
	})
	.strict();
export type AdminBoardRow = z.infer<typeof adminBoardRowSchema>;

export const adminTeamRowSchema = z
	.object({
		id: z.number().int().positive(),
		name: z.string().min(1),
		captain_user_id: z.number().int().positive().nullable(),
		captain_display_name: z.string().nullable(),
		member_count: z.number().int().nonnegative(),
	})
	.strict();
export type AdminTeamRow = z.infer<typeof adminTeamRowSchema>;

// ───────────── Quản lý sự kiện (docs/12, docs/20 T4.1 & T4.3) ─────────────

export const adminEventDisplayStatusSchema = z.enum([
	"draft",
	"upcoming",
	"running",
	"grace",
	"ended",
	"blocked",
]);
export type AdminEventDisplayStatus = z.infer<
	typeof adminEventDisplayStatusSchema
>;

export const adminEventsTabSchema = z.enum([
	"all",
	"running",
	"upcoming",
	"grace",
	"ended",
	"draft",
	"blocked",
]);
export type AdminEventsTab = z.infer<typeof adminEventsTabSchema>;

export const adminEventsQuerySchema = z
	.object({
		q: z.preprocess(
			emptyQueryToUndefined,
			z.string().trim().max(80).optional(),
		),
		tab: z.preprocess(
			emptyQueryToUndefined,
			adminEventsTabSchema.default("all"),
		),
	})
	.strict();
export type AdminEventsQuery = z.infer<typeof adminEventsQuerySchema>;

/**
 * Tạo sự kiện mới (`POST /api/admin/events`).
 * `.strict()` từ chối `slug` nhập tay (server tự sinh theo docs/20 §8.6).
 */
export const createEventSchema = z
	.object({
		name: z.string().trim().min(5).max(120),
		description: z.string().trim().max(4000).nullable().optional(),
		category: eventCategorySchema.default("challenge"),
		timezone: ianaTimeZoneSchema.default("Asia/Ho_Chi_Minh"),
		start_date: isoDateSchema,
		end_date: isoDateSchema,
		registration_open_date: isoDateSchema.nullable().optional(),
		team_lock_date: isoDateSchema.nullable().optional(),
		grace_hours: z.number().int().min(0).max(720).default(72),
		has_teams: z.boolean().optional(),
		featured: z.boolean().default(false),
		publish_now: z.boolean().default(false),
		sports: z.array(z.string().trim().min(1)).optional(),
		rules: rulesSchema,
		teams: z.array(teamInputSchema).max(50).optional(),
	})
	.strict()
	.superRefine((val, ctx) => {
		if (val.end_date < val.start_date) {
			ctx.addIssue({
				code: "custom",
				path: ["end_date"],
				message: "end_date must be on or after start_date",
			});
		}
		if (val.teams) {
			const seen = new Set<string>();
			for (let i = 0; i < val.teams.length; i++) {
				const t = val.teams[i];
				if (!t) continue;
				const norm = t.name.normalize("NFC").toLocaleLowerCase("vi");
				if (seen.has(norm)) {
					ctx.addIssue({
						code: "custom",
						path: ["teams", i, "name"],
						message: "Duplicate team name",
					});
				}
				seen.add(norm);
			}
		}
	});
export type CreateEventRequest = z.infer<typeof createEventSchema>;

/**
 * Sửa thông tin sự kiện + `rules_json` (`PATCH /api/admin/events/:id`).
 * `.strict()` không nhận `slug` (slug bất biến sau khi tạo).
 */
export const updateEventSchema = z
	.object({
		name: z.string().trim().min(5).max(120).optional(),
		description: z.string().trim().max(4000).nullable().optional(),
		category: eventCategorySchema.optional(),
		timezone: ianaTimeZoneSchema.optional(),
		start_date: isoDateSchema.optional(),
		end_date: isoDateSchema.optional(),
		registration_open_date: isoDateSchema.nullable().optional(),
		team_lock_date: isoDateSchema.nullable().optional(),
		grace_hours: z.number().int().min(0).max(720).optional(),
		has_teams: z.boolean().optional(),
		featured: z.boolean().optional(),
		published: z.boolean().optional(),
		sports: z.array(z.string().trim().min(1)).optional(),
		rules: rulesSchema.optional(),
	})
	.strict()
	.superRefine((val, ctx) => {
		if (
			val.start_date !== undefined &&
			val.end_date !== undefined &&
			val.end_date < val.start_date
		) {
			ctx.addIssue({
				code: "custom",
				path: ["end_date"],
				message: "end_date must be on or after start_date",
			});
		}
	});
export type UpdateEventRequest = z.infer<typeof updateEventSchema>;

export const reasonBodySchema = z
	.object({
		reason: reasonSchema,
	})
	.strict();
export type ReasonBodyRequest = z.infer<typeof reasonBodySchema>;

export const adminParticipantUpdateSchema = z
	.object({
		team_id: z.number().int().positive().nullable().optional(),
		remove: z.literal(true).optional(),
		reason: reasonSchema,
	})
	.strict()
	.refine((v) => v.remove === true || v.team_id !== undefined, {
		error: "Provide team_id or remove: true",
	})
	.refine((v) => !(v.remove === true && v.team_id !== undefined), {
		error: "Cannot provide both team_id and remove: true",
	});
export type AdminParticipantUpdateRequest = z.infer<
	typeof adminParticipantUpdateSchema
>;

export const adminEventPendingCountsSchema = z
	.object({
		review: z.number().int().nonnegative(),
		suspects: z.number().int().nonnegative(),
		appeals: z.number().int().nonnegative(),
	})
	.strict();

export const adminEventListItemSchema = z
	.object({
		id: z.number().int().positive(),
		slug: z.string().min(1),
		name: z.string().min(1),
		category: eventCategorySchema,
		status: eventStatusSchema,
		display_status: adminEventDisplayStatusSchema,
		published: z.boolean(),
		featured: z.boolean(),
		timezone: z.string().min(1),
		start_at: z.number().int(),
		end_at: z.number().int(),
		grace_hours: z.number().int().nonnegative(),
		has_teams: z.boolean(),
		blocked_at: z.number().int().nullable(),
		blocked_reason: z.string().nullable(),
		ended_early_at: z.number().int().nullable(),
		finalized_at: z.number().int().nullable(),
		participant_count: z.number().int().nonnegative(),
		total_km: z.number().nonnegative(),
		boards_count: z.number().int().nonnegative(),
		pending: adminEventPendingCountsSchema,
	})
	.strict();
export type AdminEventListItem = z.infer<typeof adminEventListItemSchema>;

export const adminEventsTabCountsSchema = z
	.object({
		all: z.number().int().nonnegative(),
		running: z.number().int().nonnegative(),
		upcoming: z.number().int().nonnegative(),
		grace: z.number().int().nonnegative(),
		ended: z.number().int().nonnegative(),
		draft: z.number().int().nonnegative(),
		blocked: z.number().int().nonnegative(),
	})
	.strict();
export type AdminEventsTabCounts = z.infer<typeof adminEventsTabCountsSchema>;

export const adminEventsListResponseSchema = z
	.object({
		events: z.array(adminEventListItemSchema),
		tab_counts: adminEventsTabCountsSchema,
		pending_badge_total: z.number().int().nonnegative(),
	})
	.strict();
export type AdminEventsListResponse = z.infer<
	typeof adminEventsListResponseSchema
>;

export const adminEventTabCountsSchema = z
	.object({
		review: z.number().int().nonnegative(),
		suspects: z.number().int().nonnegative(),
		blocks: z.number().int().nonnegative(),
		appeals: z.number().int().nonnegative(),
		audit: z.number().int().nonnegative(),
	})
	.strict();
export type AdminEventTabCounts = z.infer<typeof adminEventTabCountsSchema>;

export const adminEventDetailSchema = z
	.object({
		id: z.number().int().positive(),
		slug: z.string().min(1),
		name: z.string().min(1),
		description: z.string().nullable(),
		category: eventCategorySchema,
		status: eventStatusSchema,
		display_status: adminEventDisplayStatusSchema,
		published: z.boolean(),
		featured: z.boolean(),
		timezone: z.string().min(1),
		registration_open_at: z.number().int(),
		start_at: z.number().int(),
		end_at: z.number().int(),
		team_lock_at: z.number().int().nullable(),
		start_date: isoDateSchema,
		end_date: isoDateSchema,
		registration_open_date: isoDateSchema,
		team_lock_date: isoDateSchema.nullable(),
		grace_hours: z.number().int().nonnegative(),
		has_teams: z.boolean(),
		blocked_at: z.number().int().nullable(),
		blocked_reason: z.string().nullable(),
		ended_early_at: z.number().int().nullable(),
		finalized_at: z.number().int().nullable(),
		created_at: z.number().int(),
		participant_count: z.number().int().nonnegative(),
		total_km: z.number().nonnegative(),
		rules: rulesSchema,
		boards: z.array(adminBoardRowSchema),
		teams: z.array(adminTeamRowSchema),
		counts: adminEventTabCountsSchema,
		cover_version: z.number().int().positive().nullable().optional(),
	})
	.strict();
export type AdminEventDetail = z.infer<typeof adminEventDetailSchema>;

export const reevaluateEventResponseSchema = z
	.object({
		event_id: z.number().int().positive(),
		evaluated_count: z.number().int().nonnegative(),
		rows_written: z.number().int().nonnegative(),
	})
	.strict();
export type ReevaluateEventResponse = z.infer<
	typeof reevaluateEventResponseSchema
>;

// ───────────── Hàng chờ duyệt & override (T4.5) ─────────────

export const overrideSchema = z
	.object({
		status: z.enum(["valid", "rejected"]).nullable(),
		reason: reasonSchema,
	})
	.strict();
export type OverrideRequest = z.infer<typeof overrideSchema>;

export const reviewQueueQuerySchema = z
	.object({
		cursor: z.preprocess(
			emptyQueryToUndefined,
			z.string().trim().min(1).max(64).optional(),
		),
		limit: z.preprocess(
			emptyQueryToUndefined,
			z.coerce.number().int().min(1).max(100).default(30),
		),
	})
	.strict();
export type ReviewQueueQuery = z.infer<typeof reviewQueueQuerySchema>;

export const reviewQueueItemSchema = z
	.object({
		activity_id: z.number().int().positive(),
		user_id: z.number().int().positive(),
		display_name: z.string(),
		avatar_url: z.string().nullable(),
		team_name: z.string().nullable(),
		sport_type: z.string().min(1),
		name: z.string().nullable(),
		start_at: z.number().int(),
		local_date: isoDateSchema,
		distance_km: z.number().nonnegative(),
		moving_time_s: z.number().int().nonnegative(),
		pace_s_per_km: z.number().nonnegative().nullable(),
		device_name: z.string().nullable(),
		auto_status: z.enum(["valid", "rejected", "review", "duplicate"]),
		final_status: z.enum(["valid", "rejected", "review", "duplicate"]),
		risk_score: z.number().int().nonnegative(),
		reasons: z.array(myActivityReasonSchema),
		strava_url: stravaActivityUrlSchema,
	})
	.strict();
export type ReviewQueueItem = z.infer<typeof reviewQueueItemSchema>;

export const reviewQueueResponseSchema = z
	.object({
		items: z.array(reviewQueueItemSchema),
		next_cursor: z.string().nullable(),
	})
	.strict();
export type ReviewQueueResponse = z.infer<typeof reviewQueueResponseSchema>;

export const overrideResponseSchema = z
	.object({
		activity_id: z.number().int().positive(),
		override_status: z.enum(["valid", "rejected"]).nullable(),
		final_status: z.enum(["valid", "rejected", "review", "duplicate"]),
	})
	.strict();
export type OverrideResponse = z.infer<typeof overrideResponseSchema>;

// ───────────── Nghi vấn, chặn & kháng nghị (T4.7, T4.8) ─────────────

export const suspicionLevelSchema = z.enum(["ok", "watch", "suspect"]);
export type SuspicionLevel = z.infer<typeof suspicionLevelSchema>;

export const suspicionReviewStatusSchema = z.enum([
	"open",
	"cleared",
	"confirmed",
]);
export type SuspicionReviewStatus = z.infer<typeof suspicionReviewStatusSchema>;

export const suspicionReasonEntrySchema = z
	.object({
		code: z.string().min(1),
		points: z.number().nonnegative(),
		activity_id: z.number().int().positive().optional(),
	})
	.strict();
export type SuspicionReasonEntry = z.infer<typeof suspicionReasonEntrySchema>;

export const suspectsQuerySchema = z
	.object({
		level: z.preprocess(
			emptyQueryToUndefined,
			z.enum(["watch", "suspect"]).optional(),
		),
		review_status: z.preprocess(
			emptyQueryToUndefined,
			suspicionReviewStatusSchema.optional(),
		),
	})
	.strict();
export type SuspectsQuery = z.infer<typeof suspectsQuerySchema>;

export const suspectRowSchema = z
	.object({
		user_id: z.number().int().positive(),
		display_name: z.string(),
		avatar_url: z.string().nullable(),
		team_id: z.number().int().positive().nullable(),
		team_name: z.string().nullable(),
		score: z.number().min(0).max(100),
		level: suspicionLevelSchema,
		top_reasons: z.array(suspicionReasonEntrySchema),
		review_count: z.number().int().nonnegative(),
		rejected_count: z.number().int().nonnegative(),
		review_status: suspicionReviewStatusSchema,
		admin_note: z.string().nullable(),
		is_blocked: z.boolean(),
		is_new: z.boolean(),
		updated_at: z.number().int(),
	})
	.strict();
export type SuspectRow = z.infer<typeof suspectRowSchema>;

export const suspectsListResponseSchema = z
	.object({
		items: z.array(suspectRowSchema),
	})
	.strict();
export type SuspectsListResponse = z.infer<typeof suspectsListResponseSchema>;

export const userRiskQuerySchema = z
	.object({
		event_id: z.preprocess(
			emptyQueryToUndefined,
			z.coerce.number().int().positive(),
		),
	})
	.strict();
export type UserRiskQuery = z.infer<typeof userRiskQuerySchema>;

export const riskActivityTimelineItemSchema = z
	.object({
		activity_id: z.number().int().positive(),
		sport_type: z.string(),
		name: z.string().nullable(),
		start_at: z.number().int(),
		local_date: isoDateSchema,
		distance_km: z.number().nonnegative(),
		moving_time_s: z.number().int().nonnegative(),
		elapsed_time_s: z.number().int().nonnegative(),
		pace_s_per_km: z.number().nonnegative().nullable(),
		device_name: z.string().nullable(),
		gear_id: z.string().nullable(),
		avg_hr: z.number().nullable(),
		max_hr: z.number().nullable(),
		avg_cadence: z.number().nullable(),
		polyline_hash: z.string().nullable(),
		stream_hash: z.string().nullable(),
		metrics: z.record(z.string(), z.unknown()).nullable(),
		auto_status: z.enum(["valid", "rejected", "review", "duplicate"]),
		final_status: z.enum(["valid", "rejected", "review", "duplicate"]),
		override_status: z.enum(["valid", "rejected"]).nullable(),
		override_reason: z.string().nullable(),
		risk_score: z.number().int().nonnegative(),
		decayed_points: z.number().nonnegative(),
		reasons: z.array(myActivityReasonSchema),
		strava_url: stravaActivityUrlSchema,
	})
	.strict();
export type RiskActivityTimelineItem = z.infer<
	typeof riskActivityTimelineItemSchema
>;

export const activityChangeItemSchema = z
	.object({
		id: z.number().int().positive(),
		activity_id: z.number().int().positive(),
		field: z.string(),
		old_value: z.string().nullable(),
		new_value: z.string().nullable(),
		changed_at: z.number().int(),
	})
	.strict();
export type ActivityChangeItem = z.infer<typeof activityChangeItemSchema>;

export const userRiskResponseSchema = z
	.object({
		user: z
			.object({
				id: z.number().int().positive(),
				display_name: z.string(),
				avatar_url: z.string().nullable(),
				team_id: z.number().int().positive().nullable(),
				team_name: z.string().nullable(),
				points_km: z.number().nonnegative(),
				total_km: z.number().nonnegative(),
				is_blocked: z.boolean(),
				role: z.enum(["member", "admin"]).optional(),
				is_deleted: z.boolean().optional(),
			})
			.strict(),
		suspicion: z
			.object({
				score: z.number().min(0).max(100),
				level: suspicionLevelSchema,
				reasons: z.array(suspicionReasonEntrySchema),
				review_status: suspicionReviewStatusSchema,
				cleared_patterns: z.record(z.string(), z.number().int()),
				admin_note: z.string().nullable(),
				first_flagged_at: z.number().int().nullable(),
				reviewed_at: z.number().int().nullable(),
			})
			.strict(),
		activities: z.array(riskActivityTimelineItemSchema),
		changes: z.array(activityChangeItemSchema),
	})
	.strict();
export type UserRiskResponse = z.infer<typeof userRiskResponseSchema>;

export const suspicionReviewSchema = z
	.object({
		event_id: z.number().int().positive(),
		status: z.enum(["cleared", "confirmed"]),
		clear_patterns: z.array(z.string().trim().min(1).max(64)).optional(),
		note: reasonSchema,
	})
	.strict();
export type SuspicionReviewRequest = z.infer<typeof suspicionReviewSchema>;

export const blockUserSchema = z
	.object({
		event_id: z.number().int().positive().nullable(),
		reason_code: blockReasonCodeSchema,
		reason_public: z.string().trim().max(240).optional(),
		reason_internal: reasonSchema,
		expires_at: z.number().int().positive().nullable().optional(),
	})
	.strict();
export type BlockUserRequest = z.infer<typeof blockUserSchema>;

export const unblockSchema = z
	.object({
		note: reasonSchema,
	})
	.strict();
export type UnblockRequest = z.infer<typeof unblockSchema>;

export const resolveAppealSchema = z
	.object({
		decision: z.enum(["accepted", "rejected"]),
		note: reasonSchema,
	})
	.strict();
export type ResolveAppealRequest = z.infer<typeof resolveAppealSchema>;

export const adminBlocksQuerySchema = z
	.object({
		status: z.preprocess(
			emptyQueryToUndefined,
			z.enum(["active", "lifted", "expired"]).optional(),
		),
		event_id: z.preprocess(
			emptyQueryToUndefined,
			z.coerce.number().int().positive().optional(),
		),
	})
	.strict();
export type AdminBlocksQuery = z.infer<typeof adminBlocksQuerySchema>;

export const adminBlockRowSchema = z
	.object({
		id: z.number().int().positive(),
		user_id: z.number().int().positive(),
		user_display_name: z.string(),
		user_avatar_url: z.string().nullable(),
		event_id: z.number().int().positive().nullable(),
		event_slug: z.string().nullable(),
		event_name: z.string().nullable(),
		status: z.enum(["active", "lifted", "expired"]),
		reason_code: blockReasonCodeSchema,
		reason_public: z.string(),
		reason_internal: z.string(),
		blocked_by: z.number().int().positive(),
		blocked_by_name: z.string().nullable(),
		blocked_at: z.number().int(),
		expires_at: z.number().int().nullable(),
		lifted_by: z.number().int().positive().nullable(),
		lifted_by_name: z.string().nullable(),
		lifted_at: z.number().int().nullable(),
		lift_note: z.string().nullable(),
		open_appeal_id: z.number().int().positive().nullable(),
	})
	.strict();
export type AdminBlockRow = z.infer<typeof adminBlockRowSchema>;

export const adminBlocksListResponseSchema = z
	.object({
		items: z.array(adminBlockRowSchema),
	})
	.strict();
export type AdminBlocksListResponse = z.infer<
	typeof adminBlocksListResponseSchema
>;

export const adminAppealsQuerySchema = z
	.object({
		status: z.preprocess(
			emptyQueryToUndefined,
			z.enum(["open", "accepted", "rejected"]).default("open"),
		),
		event_id: z.preprocess(
			emptyQueryToUndefined,
			z.coerce.number().int().positive().optional(),
		),
	})
	.strict();
export type AdminAppealsQuery = z.infer<typeof adminAppealsQuerySchema>;

export const adminAppealRowSchema = z
	.object({
		id: z.number().int().positive(),
		block_id: z.number().int().positive(),
		user_id: z.number().int().positive(),
		user_display_name: z.string(),
		user_avatar_url: z.string().nullable(),
		event_id: z.number().int().positive().nullable(),
		event_slug: z.string().nullable(),
		event_name: z.string().nullable(),
		block_reason_code: blockReasonCodeSchema,
		block_reason_public: z.string(),
		block_reason_internal: z.string(),
		blocked_by: z.number().int().positive(),
		blocked_by_name: z.string().nullable(),
		blocked_at: z.number().int(),
		message: z.string(),
		status: z.enum(["open", "accepted", "rejected"]),
		created_at: z.number().int(),
		resolved_by: z.number().int().positive().nullable(),
		resolved_by_name: z.string().nullable(),
		resolved_at: z.number().int().nullable(),
		resolution_note: z.string().nullable(),
	})
	.strict();
export type AdminAppealRow = z.infer<typeof adminAppealRowSchema>;

export const adminAppealsListResponseSchema = z
	.object({
		items: z.array(adminAppealRowSchema),
	})
	.strict();
export type AdminAppealsListResponse = z.infer<
	typeof adminAppealsListResponseSchema
>;

// ───────────── Resync & Health (T4.12, T4.13) ─────────────

export const adminResyncUserSchema = z
	.object({
		event_id: z.number().int().positive(),
	})
	.strict();
export type AdminResyncUserRequest = z.infer<typeof adminResyncUserSchema>;

export const adminDeleteUserSchema = z
	.object({
		reason: reasonSchema,
		event_id: z.number().int().positive().nullable().optional(),
	})
	.strict();
export type AdminDeleteUserRequest = z.infer<typeof adminDeleteUserSchema>;

export const cronStatusItemSchema = z
	.object({
		cron: z.string().min(1),
		last_run_at: z.number().int().nullable(),
		expected_interval_sec: z.number().int().positive(),
		stale: z.boolean(),
		summary: z.record(z.string(), z.unknown()).nullable(),
	})
	.strict();
export type CronStatusItem = z.infer<typeof cronStatusItemSchema>;

/**
 * `/api/admin/health` (T4.12, docs/07 §5).
 * Tuyệt đối KHÔNG chứa token, secret hay `strava_athlete_id`.
 */
export const adminHealthResponseSchema = z
	.object({
		ok: z.boolean(),
		checked_at: z.number().int(),
		webhooks: z
			.object({
				pending: z.number().int().nonnegative(),
				failed: z.number().int().nonnegative(),
				oldest_pending_at: z.number().int().nullable(),
			})
			.strict(),
		backfills: z
			.object({
				incomplete: z.number().int().nonnegative(),
				failed: z.number().int().nonnegative(),
			})
			.strict(),
		strava_rate_limit: z
			.object({
				limit_15m: z.number().int().nonnegative(),
				usage_15m: z.number().int().nonnegative(),
				limit_daily: z.number().int().nonnegative(),
				usage_daily: z.number().int().nonnegative(),
				updated_at: z.number().int().nullable(),
			})
			.strict()
			.nullable(),
		reauth_required_users: z.number().int().nonnegative(),
		crons: z.array(cronStatusItemSchema),
		ops: z
			.object({
				events_awaiting_finalize: z.number().int().nonnegative(),
				open_suspects: z.number().int().nonnegative(),
				open_appeals: z.number().int().nonnegative(),
			})
			.strict(),
	})
	.strict();
export type AdminHealthResponse = z.infer<typeof adminHealthResponseSchema>;

// ───────────── Đối soát km theo VĐV (Sprint 5 T5.1, docs/07 §5, docs/21 T5.1) ─────────────

export const reconciliationBreakdownItemSchema = z
	.object({
		code: z.string().min(1),
		km: z.number().nonnegative(),
		count: z.number().int().positive(),
	})
	.strict();
export type ReconciliationBreakdownItem = z.infer<
	typeof reconciliationBreakdownItemSchema
>;

export const reconciliationCountsSchema = z
	.object({
		total: z.number().int().nonnegative(),
		valid: z.number().int().nonnegative(),
		review: z.number().int().nonnegative(),
		rejected: z.number().int().nonnegative(),
		duplicate: z.number().int().nonnegative(),
		unevaluated: z.number().int().nonnegative(),
	})
	.strict();
export type ReconciliationCounts = z.infer<typeof reconciliationCountsSchema>;

export const reconciliationRowSchema = z
	.object({
		user_id: z.number().int().positive(),
		display_name: z.string(),
		user_status: z.enum(["active", "revoked", "banned"]),
		team_id: z.number().int().positive().nullable(),
		team_name: z.string().nullable(),
		blocked: z.boolean(),
		strava_km: z.number().nonnegative(),
		valid_km: z.number().nonnegative(),
		points_km: z.number().nonnegative(),
		delta_km: z.number(),
		unexplained_km: z.number(),
		unexplained: z.boolean(),
		counts: reconciliationCountsSchema,
		breakdown: z.array(reconciliationBreakdownItemSchema),
	})
	.strict();
export type ReconciliationRow = z.infer<typeof reconciliationRowSchema>;

export const reconciliationSummarySchema = z
	.object({
		participants_count: z.number().int().nonnegative(),
		discrepancy_count: z.number().int().nonnegative(),
		unexplained_count: z.number().int().nonnegative(),
		total_strava_km: z.number().nonnegative(),
		total_valid_km: z.number().nonnegative(),
		total_points_km: z.number().nonnegative(),
	})
	.strict();
export type ReconciliationSummary = z.infer<typeof reconciliationSummarySchema>;

/**
 * Báo cáo đối soát km theo VĐV (`GET /api/admin/events/:id/reconciliation`).
 * `.strict()` cấm tuyệt đối `strava_athlete_id`, token hay toạ độ gốc.
 */
export const adminReconciliationResponseSchema = z
	.object({
		event_id: z.number().int().positive(),
		summary: reconciliationSummarySchema,
		items: z.array(reconciliationRowSchema),
	})
	.strict();
export type AdminReconciliationResponse = z.infer<
	typeof adminReconciliationResponseSchema
>;

/**
 * Hoạt động có trên Strava trong cửa sổ sự kiện nhưng chưa có (hoặc đã xoá mềm) trong D1.
 * KHÔNG chứa tên bài chạy (`name`), polyline/latlng hay `strava_athlete_id`.
 */
export const stravaCheckMissingActivitySchema = z
	.object({
		id: z.number().int().positive(),
		sport_type: z.string().min(1),
		start_at: z.number().int(),
		distance_km: z.number().nonnegative(),
		moving_time_s: z.number().int().nonnegative(),
		manual: z.boolean(),
		trainer: z.boolean(),
	})
	.strict();
export type StravaCheckMissingActivity = z.infer<
	typeof stravaCheckMissingActivitySchema
>;

export const adminStravaCheckResponseSchema = z
	.object({
		event_id: z.number().int().positive(),
		user_id: z.number().int().positive(),
		checked_count: z.number().int().nonnegative(),
		pages_checked: z.number().int().nonnegative(),
		stopped_by_quota: z.boolean(),
		missing_activities: z.array(stravaCheckMissingActivitySchema),
	})
	.strict();
export type AdminStravaCheckResponse = z.infer<
	typeof adminStravaCheckResponseSchema
>;
