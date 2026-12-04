import { z } from "zod";
import { leaderboardVisibilitySchema } from "./primitives.ts";
import type { Rules, SportRule } from "./rules.ts";

export const eventCategorySchema = z.enum([
	"challenge",
	"team_battle",
	"distance",
]);
export type EventCategory = z.infer<typeof eventCategorySchema>;

export const eventStatusSchema = z.enum([
	"draft",
	"upcoming",
	"running",
	"grace",
	"awaiting_finalize",
	"finalized",
]);
export type EventStatus = z.infer<typeof eventStatusSchema>;

export const eventTeamSummarySchema = z
	.object({
		id: z.number().int().positive(),
		name: z.string(),
		captain_user_id: z.number().int().positive().nullable(),
		captain_display_name: z.string().nullable().optional(),
		member_count: z.number().int().nonnegative(),
	})
	.strict();
export type EventTeamSummary = z.infer<typeof eventTeamSummarySchema>;

const eventSummaryShape = {
	slug: z.string().min(1),
	name: z.string().min(1),
	category: eventCategorySchema,
	status: eventStatusSchema,
	start_at: z.number().int(),
	end_at: z.number().int(),
	registration_open_at: z.number().int().nullable(),
	grace_hours: z.number().int().nonnegative(),
	timezone: z.string().min(1),
	has_teams: z.boolean(),
	team_lock_at: z.number().int().nullable(),
	participant_count: z.number().int().nonnegative(),
	joined: z.boolean(),
	my_team_id: z.number().int().positive().nullable(),
	featured: z.boolean().optional(),
	sports: z.array(z.string()).optional(),
	cover_version: z.number().int().positive().nullable().optional(),
} as const;

export const eventSummarySchema = z.object(eventSummaryShape).strict();
export type EventSummary = z.infer<typeof eventSummarySchema>;

export const eventsListResponseSchema = z
	.object({
		events: z.array(eventSummarySchema),
	})
	.strict();
export type EventsListResponse = z.infer<typeof eventsListResponseSchema>;

export const ruleSummaryItemSchema = z
	.object({
		key: z.string(),
		label: z.string(),
		value: z.string(),
	})
	.strict();
export type RuleSummaryItem = z.infer<typeof ruleSummaryItemSchema>;

/**
 * Chi tiết sự kiện công khai cho thành viên (`GET /api/events/:slug`).
 * `.strict()` chặn tuyệt đối các trường nội bộ: `rules_json`, `blocked_at`,
 * `blocked_by`, `blocked_reason`, `ended_early_at`, `ended_early_by`.
 */
export const eventDetailSchema = z
	.object({
		...eventSummaryShape,
		description: z.string().nullable(),
		teams: z.array(eventTeamSummarySchema),
		rules_readable: z.string(),
		rules_summary: z.array(ruleSummaryItemSchema),
		total_km_event: z.number().nonnegative(),
		valid_activities_count: z.number().int().nonnegative(),
		leaderboard_visibility: leaderboardVisibilitySchema,
	})
	.strict();
export type EventDetail = z.infer<typeof eventDetailSchema>;

export const joinEventSchema = z
	.object({
		team_id: z.number().int().positive().optional(),
	})
	.strict();
export type JoinEventRequest = z.infer<typeof joinEventSchema>;

export const changeTeamSchema = z
	.object({
		team_id: z.number().int().positive(),
	})
	.strict();
export type ChangeTeamRequest = z.infer<typeof changeTeamSchema>;

const WEEKDAY_NAMES_VI: Readonly<Record<string, string>> = {
	"0": "Chủ nhật",
	"1": "Thứ hai",
	"2": "Thứ ba",
	"3": "Thứ tư",
	"4": "Thứ năm",
	"5": "Thứ sáu",
	"6": "Thứ bảy",
};

const SPORT_GROUP_LABELS_VI: Readonly<Record<string, string>> = {
	run: "Chạy",
	walk: "Đi bộ",
	trail: "Trail",
};

function formatNumberClean(value: number): string {
	return String(Number(value.toFixed(3)));
}

export function formatPaceMmSs(secondsPerKm: number): string {
	const totalSeconds = Math.max(0, Math.round(secondsPerKm));
	const minutes = Math.floor(totalSeconds / 60);
	const seconds = totalSeconds % 60;
	return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

function getEnabledSportEntries(rules: Rules): Array<[string, SportRule]> {
	return Object.entries(rules.sports).filter(([, group]) => group.enabled);
}

function formatPaceValue(
	enabledSports: ReadonlyArray<[string, SportRule]>,
): string {
	if (enabledSports.length === 0) {
		return "—";
	}
	const first = enabledSports[0]?.[1];
	const allSamePace =
		first !== undefined &&
		enabledSports.every(
			([, g]) =>
				g.pace_min_s === first.pace_min_s && g.pace_max_s === first.pace_max_s,
		);
	if (allSamePace && first !== undefined) {
		return `${formatPaceMmSs(first.pace_min_s)}–${formatPaceMmSs(first.pace_max_s)}/km`;
	}
	return enabledSports
		.map(([key, g]) => {
			const label = SPORT_GROUP_LABELS_VI[key] ?? key;
			return `${label} ${formatPaceMmSs(g.pace_min_s)}–${formatPaceMmSs(g.pace_max_s)}/km`;
		})
		.join(", ");
}

function formatMinDistanceValue(
	enabledSports: ReadonlyArray<[string, SportRule]>,
): string {
	if (enabledSports.length === 0) {
		return "0 km";
	}
	const first = enabledSports[0]?.[1];
	const allSameDist =
		first !== undefined &&
		enabledSports.every(([, g]) => g.min_distance_km === first.min_distance_km);
	if (allSameDist && first !== undefined) {
		return `${formatNumberClean(first.min_distance_km)} km`;
	}
	return enabledSports
		.map(([key, g]) => {
			const label = SPORT_GROUP_LABELS_VI[key] ?? key;
			return `${label} ${formatNumberClean(g.min_distance_km)} km`;
		})
		.join(", ");
}

function collectMultiplierSegments(rules: Rules): string[] {
	const segments: string[] = [];
	const weekdayEntries = Object.entries(rules.multipliers.weekday)
		.filter(([, mult]) => mult !== 1)
		.sort(([a], [b]) => Number(a) - Number(b));

	for (const [dayKey, mult] of weekdayEntries) {
		const dayLabel = WEEKDAY_NAMES_VI[dayKey] ?? `Thứ (${dayKey})`;
		segments.push(`${dayLabel} ×${formatNumberClean(mult)}`);
	}

	const dateEntries = Object.entries(rules.multipliers.dates)
		.filter(([, mult]) => mult !== 1)
		.sort(([a], [b]) => a.localeCompare(b));

	for (const [isoDate, mult] of dateEntries) {
		const parts = isoDate.split("-");
		const dateText = parts.length === 3 ? `${parts[2]}/${parts[1]}` : isoDate;
		segments.push(`Ngày ${dateText} ×${formatNumberClean(mult)}`);
	}

	return segments;
}

function formatFinishValue(rules: Rules): string | null {
	const kmM = rules.finish.min_km.M ?? rules.finish.min_km.default;
	const kmF = rules.finish.min_km.F ?? rules.finish.min_km.default;
	const minDays = rules.finish.min_days;

	const hasKm = kmM > 0 || kmF > 0;
	const kmText =
		kmF !== kmM
			? `${formatNumberClean(kmF)} km nữ / ${formatNumberClean(kmM)} km nam`
			: `${formatNumberClean(kmM)} km`;

	if (hasKm && minDays > 0) {
		return `${kmText} trong ${minDays} ngày`;
	}
	if (hasKm) {
		return kmText;
	}
	if (minDays > 0) {
		return `${minDays} ngày hợp lệ`;
	}
	return null;
}

/**
 * Sinh chuỗi tóm tắt thể lệ đọc được từ `rules_json` (T3.1, docs/19, docs/08 §7).
 * Ví dụ: `"Pace 3:30–15:00/km · Tối thiểu 1 km · Chủ nhật ×2 · Hoàn thành: 60 km trong 12 ngày"`.
 */
export function rulesReadable(rules: Rules): string {
	const enabledSports = getEnabledSportEntries(rules);
	const segments: string[] = [];

	if (enabledSports.length > 0) {
		segments.push(`Pace ${formatPaceValue(enabledSports)}`);
		segments.push(`Tối thiểu ${formatMinDistanceValue(enabledSports)}`);
	}

	segments.push(...collectMultiplierSegments(rules));

	if (rules.daily_cap_km !== null) {
		segments.push(`Giới hạn ${formatNumberClean(rules.daily_cap_km)} km/ngày`);
	}

	const finishText = formatFinishValue(rules);
	if (finishText !== null) {
		segments.push(`Hoàn thành: ${finishText}`);
	}

	return segments.join(" · ");
}

/**
 * Sinh mảng thẻ tóm tắt thể lệ có cấu trúc cho giao diện chi tiết sự kiện (`RuleMiniCard` trong mockup).
 */
export function buildRulesSummary(rules: Rules): RuleSummaryItem[] {
	const enabledSports = getEnabledSportEntries(rules);
	const items: RuleSummaryItem[] = [];

	if (enabledSports.length > 0) {
		const paceBasisLabel =
			rules.pace_basis === "elapsed_time" ? "Elapsed time" : "Moving time";
		items.push({
			key: "pace",
			label: `Pace TB hợp lệ (${paceBasisLabel})`,
			value: formatPaceValue(enabledSports),
		});
		items.push({
			key: "min_distance",
			label: "Quãng đường tối thiểu / bài",
			value: `≥ ${formatMinDistanceValue(enabledSports)}`,
		});
	}

	const finishText = formatFinishValue(rules);
	if (finishText !== null) {
		items.push({
			key: "finish",
			label: "Điều kiện hoàn thành giải",
			value: finishText,
		});
	}

	const multiplierSegments = collectMultiplierSegments(rules);
	const syncText = `Sync ${formatNumberClean(rules.sync_deadline_hours)}h`;
	items.push({
		key: "multipliers_sync",
		label: "Nhân hệ số & Hạn đồng bộ",
		value:
			multiplierSegments.length > 0
				? `${multiplierSegments.join(", ")} · ${syncText}`
				: syncText,
	});

	if (rules.daily_cap_km !== null) {
		items.push({
			key: "daily_cap",
			label: "Giới hạn km trong ngày",
			value: `${formatNumberClean(rules.daily_cap_km)} km/ngày`,
		});
	}

	return items;
}
