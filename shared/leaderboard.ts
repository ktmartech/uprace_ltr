import { z } from "zod";
import { sexSchema } from "./me.ts";
import { isoDateSchema, leaderboardVisibilitySchema } from "./primitives.ts";

export const LEADERBOARD_SEARCH_MAX = 40;
const FORBIDDEN_SEARCH_CHARS = /[\p{Cc}\p{Cf}]/u;

export const leaderboardTypeSchema = z.enum(["individual", "team", "daily"]);
export type LeaderboardType = z.infer<typeof leaderboardTypeSchema>;

export const leaderboardSortSchema = z.enum(["total", "avg"]);
export type LeaderboardSort = z.infer<typeof leaderboardSortSchema>;

export const leaderboardSearchQuerySchema = z
	.string({ error: "q must be a string" })
	.refine((v) => !FORBIDDEN_SEARCH_CHARS.test(v), {
		error: "q must not contain control or invisible characters",
	})
	.transform((v) => v.normalize("NFC").trim())
	.refine((v) => [...v].length <= LEADERBOARD_SEARCH_MAX, {
		error: `q must be at most ${LEADERBOARD_SEARCH_MAX} characters`,
	});

const emptyQueryToUndefined = (v: unknown) => (v === "" ? undefined : v);

const coerceOptionalPositiveInt = z.preprocess((v) => {
	if (v === "" || v === undefined) return undefined;
	if (typeof v === "string" && v.trim() === "") return Number.NaN;
	return v;
}, z.coerce.number().int().positive().safe().optional());

export const leaderboardQuerySchema = z
	.object({
		type: leaderboardTypeSchema.default("individual"),
		board: z.preprocess(
			emptyQueryToUndefined,
			z.string().trim().min(1).max(64).optional(),
		),
		sex: z.preprocess(emptyQueryToUndefined, sexSchema.optional()),
		team: coerceOptionalPositiveInt,
		q: leaderboardSearchQuerySchema
			.transform((v) => (v === "" ? undefined : v))
			.optional(),
		sort: leaderboardSortSchema.default("total"),
		date: z.preprocess(emptyQueryToUndefined, isoDateSchema.optional()),
	})
	.strict();
export type LeaderboardQuery = z.infer<typeof leaderboardQuerySchema>;

export const publicEventBoardSchema = z
	.object({
		id: z.number().int().positive(),
		slug: z.string().min(1),
		name: z.string().min(1),
		format: z.enum(["individual", "team", "open"]),
		sex_filter: z.enum(["all", "M", "F"]),
		goal_km: z.number().nonnegative(),
		goal_days: z.number().int().nonnegative(),
		is_goal_overridden: z.boolean(),
		sort_order: z.number().int().nonnegative(),
		participant_count: z.number().int().nonnegative(),
	})
	.strict();
export type PublicEventBoard = z.infer<typeof publicEventBoardSchema>;

export const eventBoardsResponseSchema = z
	.object({
		event: z.string().min(1),
		sports: z.array(z.string()),
		boards: z.array(publicEventBoardSchema),
	})
	.strict();
export type EventBoardsResponse = z.infer<typeof eventBoardsResponseSchema>;

/**
 * Dòng BXH cá nhân công khai (`docs/07 §3`, BR-12, BR-19, BR-27).
 * `.strict()` từ chối tuyệt đối `sex`, `reasons`, `risk_score`, `strava_athlete_id`,
 * `start_time`, `reason_internal`.
 */
export const individualRowSchema = z
	.object({
		rank: z.number().int().positive().nullable(),
		user_id: z.number().int().positive(),
		display_name: z.string(),
		avatar_url: z.string().nullable(),
		team_id: z.number().int().positive().nullable(),
		team: z.string().nullable(),
		points_km: z.number().nonnegative().nullable(),
		total_km: z.number().nonnegative().nullable(),
		valid_days: z.number().int().nonnegative().nullable(),
		finished: z.boolean(),
		status: z.enum(["ok", "blocked"]),
		block_public_reason: z.string().nullable().optional(),
	})
	.strict();
export type IndividualRow = z.infer<typeof individualRowSchema>;

export const teamRowSchema = z
	.object({
		rank: z.number().int().positive(),
		team_id: z.number().int().positive(),
		name: z.string(),
		member_count: z.number().int().nonnegative(),
		active_member_count: z.number().int().nonnegative(),
		points_km: z.number().nonnegative(),
		total_km: z.number().nonnegative(),
		avg_points_km: z.number().nonnegative(),
		captain_display_name: z.string().nullable().optional(),
		finished_member_count: z.number().int().nonnegative().optional(),
	})
	.strict();
export type TeamRow = z.infer<typeof teamRowSchema>;

export const dailyRowSchema = z
	.object({
		rank: z.number().int().positive(),
		user_id: z.number().int().positive(),
		display_name: z.string(),
		avatar_url: z.string().nullable(),
		team_id: z.number().int().positive().nullable(),
		team: z.string().nullable(),
		points_km: z.number().nonnegative(),
		total_km: z.number().nonnegative(),
		activities_count: z.number().int().positive(),
	})
	.strict();
export type DailyRow = z.infer<typeof dailyRowSchema>;

const baseLeaderboardMetaShape = {
	event: z.string().min(1),
	version: z.number().int().nonnegative(),
	updated_at: z.number().int().nonnegative(),
	visibility: leaderboardVisibilitySchema.optional(),
	total_km_event: z.number().nonnegative().optional(),
} as const;

export const individualLeaderboardResponseSchema = z
	.object({
		...baseLeaderboardMetaShape,
		type: z.literal("individual"),
		rows: z.array(individualRowSchema),
	})
	.strict();
export type IndividualLeaderboardResponse = z.infer<
	typeof individualLeaderboardResponseSchema
>;

export const teamLeaderboardResponseSchema = z
	.object({
		...baseLeaderboardMetaShape,
		type: z.literal("team"),
		sort: leaderboardSortSchema.optional(),
		rows: z.array(teamRowSchema),
	})
	.strict();
export type TeamLeaderboardResponse = z.infer<
	typeof teamLeaderboardResponseSchema
>;

export const dailyLeaderboardResponseSchema = z
	.object({
		...baseLeaderboardMetaShape,
		type: z.literal("daily"),
		date: isoDateSchema.optional(),
		rows: z.array(dailyRowSchema),
	})
	.strict();
export type DailyLeaderboardResponse = z.infer<
	typeof dailyLeaderboardResponseSchema
>;

export const leaderboardResponseSchema = z.discriminatedUnion("type", [
	individualLeaderboardResponseSchema,
	teamLeaderboardResponseSchema,
	dailyLeaderboardResponseSchema,
]);
export type LeaderboardResponse = z.infer<typeof leaderboardResponseSchema>;

/**
 * Dòng thành viên đội cho `GET /api/events/:slug/teams/:id` — chỉ trường công khai (BR-19, BR-27).
 */
export const teamMemberRowSchema = z
	.object({
		user_id: z.number().int().positive(),
		display_name: z.string(),
		avatar_url: z.string().nullable(),
		is_captain: z.boolean(),
		points_km: z.number().nonnegative().nullable(),
		total_km: z.number().nonnegative().nullable(),
		valid_days: z.number().int().nonnegative().nullable(),
		finished: z.boolean(),
		status: z.enum(["ok", "blocked"]),
		block_public_reason: z.string().nullable().optional(),
	})
	.strict();
export type TeamMemberRow = z.infer<typeof teamMemberRowSchema>;

export const teamDetailSummarySchema = z
	.object({
		id: z.number().int().positive(),
		name: z.string(),
		captain_user_id: z.number().int().positive().nullable(),
		captain_display_name: z.string().nullable(),
		member_count: z.number().int().nonnegative(),
		active_member_count: z.number().int().nonnegative(),
		points_km: z.number().nonnegative(),
		total_km: z.number().nonnegative(),
		avg_points_km: z.number().nonnegative(),
	})
	.strict();
export type TeamDetailSummary = z.infer<typeof teamDetailSummarySchema>;

export const teamDetailResponseSchema = z
	.object({
		event: z.string().min(1),
		team: teamDetailSummarySchema,
		members: z.array(teamMemberRowSchema),
	})
	.strict();
export type TeamDetailResponse = z.infer<typeof teamDetailResponseSchema>;

export const wsHelloMessageSchema = z
	.object({
		type: z.literal("hello"),
		version: z.number().int().nonnegative(),
	})
	.strict();
export type WsHelloMessage = z.infer<typeof wsHelloMessageSchema>;

export const wsLeaderboardMessageSchema = z
	.object({
		type: z.literal("leaderboard"),
		board: z.literal("individual"),
		version: z.number().int().nonnegative(),
		updated_at: z.number().int().nonnegative(),
		rows: z.array(individualRowSchema),
	})
	.strict();
export type WsLeaderboardMessage = z.infer<typeof wsLeaderboardMessageSchema>;

export const wsTeamLeaderboardMessageSchema = z
	.object({
		type: z.literal("team_leaderboard"),
		version: z.number().int().nonnegative(),
		updated_at: z.number().int().nonnegative(),
		rows: z.array(teamRowSchema),
	})
	.strict();
export type WsTeamLeaderboardMessage = z.infer<
	typeof wsTeamLeaderboardMessageSchema
>;

/**
 * WebSocket message từ DO `LeaderboardRoom` → trình duyệt (`docs/07 §4`, `docs/19 §8.7`).
 * `ticker` tắt trong Sprint 3 (chờ Strava chấp thuận).
 */
export const wsServerMessageSchema = z.discriminatedUnion("type", [
	wsHelloMessageSchema,
	wsLeaderboardMessageSchema,
	wsTeamLeaderboardMessageSchema,
]);
export type WsServerMessage = z.infer<typeof wsServerMessageSchema>;

export const wsPongMessageSchema = z
	.object({
		type: z.literal("pong"),
	})
	.strict();
export type WsPongMessage = z.infer<typeof wsPongMessageSchema>;

export const wsClientMessageSchema = z
	.object({
		type: z.literal("ping"),
	})
	.strict();
export type WsClientMessage = z.infer<typeof wsClientMessageSchema>;
