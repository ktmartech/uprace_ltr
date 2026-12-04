import { z } from "zod";
import { reasonSchema } from "./audit.ts";
import { eventCategorySchema, eventStatusSchema } from "./events.ts";

/**
 * Xem trước sự kiện cho khách chưa đăng nhập (BR-37): chỉ siêu dữ liệu sự kiện và số tổng hợp,
 * `.strict()` để không bao giờ lọt thông tin VĐV.
 */
export const eventPreviewSchema = z
	.object({
		slug: z.string().min(1),
		name: z.string(),
		description: z.string().nullable(),
		category: eventCategorySchema,
		status: eventStatusSchema,
		start_at: z.number().int(),
		end_at: z.number().int(),
		timezone: z.string().min(1),
		has_teams: z.boolean(),
		team_names: z.array(z.string()),
		sports: z.array(z.string()),
		participant_count: z.number().int().nonnegative(),
		cover_version: z.number().int().positive().nullable().optional(),
	})
	.strict();
export type EventPreview = z.infer<typeof eventPreviewSchema>;

export const adminParticipantStatusSchema = z.enum([
	"normal",
	"blocked",
	"disconnected",
	"left",
]);
export type AdminParticipantStatus = z.infer<
	typeof adminParticipantStatusSchema
>;

const emptyToUndefined = (v: unknown) => (v === "" ? undefined : v);

export const adminParticipantsQuerySchema = z
	.object({
		/** id đội, hoặc "none" = chưa có đội. */
		team: z.preprocess(
			emptyToUndefined,
			z
				.union([z.literal("none"), z.coerce.number().int().positive()])
				.optional(),
		),
		status: z.preprocess(
			emptyToUndefined,
			adminParticipantStatusSchema.optional(),
		),
		q: z.preprocess(emptyToUndefined, z.string().trim().max(60).optional()),
		cursor: z.preprocess(
			emptyToUndefined,
			z
				.string()
				.regex(/^\d{1,12}:\d{1,12}$/)
				.optional(),
		),
		limit: z.preprocess(
			emptyToUndefined,
			z.coerce.number().int().min(1).max(100).default(50),
		),
	})
	.strict();
export type AdminParticipantsQuery = z.infer<
	typeof adminParticipantsQuerySchema
>;

export const adminUserBlockSchema = z
	.object({
		id: z.number().int().positive(),
		/** `null` = chặn toàn CLB. */
		event_id: z.number().int().positive().nullable(),
		event_name: z.string().nullable(),
		reason_public: z.string(),
		expires_at: z.number().int().nullable(),
		/** `false` = chặn trong giải đã chốt, không gỡ được (BR-15). */
		liftable: z.boolean(),
	})
	.strict();
export type AdminUserBlock = z.infer<typeof adminUserBlockSchema>;

export const adminParticipantRowSchema = z
	.object({
		user_id: z.number().int().positive(),
		display_name: z.string(),
		avatar_url: z.string().nullable(),
		sex: z.enum(["M", "F"]).nullable(),
		team_id: z.number().int().positive().nullable(),
		team_name: z.string().nullable(),
		joined_at: z.number().int(),
		points_km: z.number().nonnegative(),
		valid_days: z.number().int().nonnegative(),
		finished: z.boolean(),
		status: adminParticipantStatusSchema,
		override_count: z.number().int().nonnegative(),
		/** Lệnh chặn đang hiệu lực áp vào giải này (theo giải hoặc toàn CLB). */
		blocks: z.array(adminUserBlockSchema),
	})
	.strict();
export type AdminParticipantRow = z.infer<typeof adminParticipantRowSchema>;

export const adminParticipantsResponseSchema = z
	.object({
		items: z.array(adminParticipantRowSchema),
		next_cursor: z.string().nullable(),
		total: z.number().int().nonnegative(),
		teams: z.array(
			z
				.object({
					id: z.number().int().positive(),
					name: z.string(),
					member_count: z.number().int().nonnegative(),
				})
				.strict(),
		),
	})
	.strict();
export type AdminParticipantsResponse = z.infer<
	typeof adminParticipantsResponseSchema
>;

export const adminUsersQuerySchema = z
	.object({
		q: z.preprocess(emptyToUndefined, z.string().trim().max(60).optional()),
		role: z.preprocess(
			emptyToUndefined,
			z.enum(["admin", "member"]).optional(),
		),
		status: z.preprocess(
			emptyToUndefined,
			adminParticipantStatusSchema.optional(),
		),
		offset: z.preprocess(
			emptyToUndefined,
			z.coerce.number().int().min(0).max(1_000_000).default(0),
		),
		limit: z.preprocess(
			emptyToUndefined,
			z.coerce.number().int().min(1).max(100).default(50),
		),
	})
	.strict();
export type AdminUsersQuery = z.infer<typeof adminUsersQuerySchema>;

export const adminUserRowSchema = z
	.object({
		user_id: z.number().int().positive(),
		display_name: z.string(),
		avatar_url: z.string().nullable(),
		sex: z.enum(["M", "F"]).nullable(),
		role: z.enum(["admin", "member"]),
		/** Chủ hệ thống = athlete trong `ADMIN_ATHLETE_IDS` (không thu hồi được trên giao diện). */
		is_owner: z.boolean(),
		status: adminParticipantStatusSchema,
		joined_at: z.number().int(),
		event_count: z.number().int().nonnegative(),
		blocks: z.array(adminUserBlockSchema),
	})
	.strict();
export type AdminUserRow = z.infer<typeof adminUserRowSchema>;

export const adminUsersResponseSchema = z
	.object({
		items: z.array(adminUserRowSchema),
		next_offset: z.number().int().positive().nullable(),
		total: z.number().int().nonnegative(),
		viewer_is_owner: z.boolean(),
	})
	.strict();
export type AdminUsersResponse = z.infer<typeof adminUsersResponseSchema>;

export const setUserRoleSchema = z
	.object({
		role: z.enum(["admin", "member"]),
		reason: reasonSchema,
	})
	.strict();
export type SetUserRoleRequest = z.infer<typeof setUserRoleSchema>;

export const setUserRoleResponseSchema = z
	.object({
		user_id: z.number().int().positive(),
		role: z.enum(["admin", "member"]),
	})
	.strict();

/** Hệ thống luôn giữ tối thiểu số admin này (BR-38; kháng nghị cần người xử lý khác người chặn). */
export const MIN_ACTIVE_ADMINS = 2;
