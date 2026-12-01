/**
 * Mapper phản hồi Strava API v3 → hàng bảng `activities` & `activity_changes` (T2.4 — docs/05 §4, docs/09 §2).
 * Quy tắc bảo mật & riêng tư (rule 04, 07, 08):
 * - Zod chỉ giữ các trường cần thiết (bỏ description, photos, segment_efforts, map.polyline…).
 * - `summary_polyline` chỉ dùng để tính `has_gps` và băm SHA-256 (`polyline_hash`), TUYỆT ĐỐI không lưu polyline.
 * - `start_lat` / `start_lng` làm tròn 2 chữ số thập phân (~1,1 km) để không lộ địa chỉ nhà.
 * - `name` lọc ký tự điều khiển và giới hạn tối đa 120 ký tự.
 */

import { AppError, formatZodErrorMessage } from "@shared/errors";
import type { Rules } from "@shared/rules";
import { z } from "zod";

export const ACTIVITY_NAME_MAX_LENGTH = 120;
export const DEVICE_NAME_MAX_LENGTH = 100;
export const EXTERNAL_ID_MAX_LENGTH = 120;

const CONTROL_OR_INVISIBLE_RE = /[\p{Cc}\p{Cf}]/gu;

/**
 * Strava trả `start_latlng` là `[lat, lng]`, `[]` (khi không có GPS / nhập tay / vùng ẩn), hoặc `null`.
 */
const stravaLatLngSchema = z
	.array(z.number().finite())
	.nullable()
	.optional()
	.transform((arr): [number, number] | null => {
		if (arr?.length !== 2) return null;
		const [lat, lng] = arr;
		if (
			lat === undefined ||
			lng === undefined ||
			lat < -90 ||
			lat > 90 ||
			lng < -180 ||
			lng > 180
		) {
			return null;
		}
		return [lat, lng];
	});

const stravaMapSchema = z
	.object({
		summary_polyline: z.string().nullable().optional(),
	})
	.nullable()
	.optional();

const stravaSplitMetricSchema = z.object({
	distance: z.number().nonnegative(),
	moving_time: z.number().nonnegative().optional(),
	elapsed_time: z.number().nonnegative().optional(),
});

const stravaBaseFields = {
	id: z.number().int().positive(),
	athlete: z.object({
		id: z.number().int().positive(),
	}),
	name: z.string().nullable().optional(),
	sport_type: z.string().optional(),
	type: z.string().optional(),
	distance: z.number().nonnegative(),
	moving_time: z.number().nonnegative(),
	elapsed_time: z.number().nonnegative(),
	total_elevation_gain: z.number().nullable().optional(),
	start_date: z.string().min(1),
	start_date_local: z.string().nullable().optional(),
	utc_offset: z.number().finite().nullable().optional(),
	start_latlng: stravaLatLngSchema,
	end_latlng: stravaLatLngSchema,
	map: stravaMapSchema,
	trainer: z.boolean().optional().default(false),
	manual: z.boolean().optional().default(false),
	private: z.boolean().optional(),
	visibility: z.enum(["everyone", "followers_only", "only_me"]).optional(),
	flagged: z.boolean().optional().default(false),
	gear_id: z.string().nullable().optional(),
	device_name: z.string().nullable().optional(),
	external_id: z.string().nullable().optional(),
	upload_id: z.number().int().nullable().optional(),
	average_speed: z.number().nonnegative().nullable().optional(),
	max_speed: z.number().nonnegative().nullable().optional(),
	average_cadence: z.number().nonnegative().nullable().optional(),
	average_watts: z.number().nonnegative().nullable().optional(),
	device_watts: z.boolean().nullable().optional(),
	has_heartrate: z.boolean().optional().default(false),
	average_heartrate: z.number().positive().nullable().optional(),
	max_heartrate: z.number().positive().nullable().optional(),
};

function hasResolvableSportType(data: {
	sport_type?: string | undefined;
	type?: string | undefined;
}): boolean {
	return Boolean(
		(data.sport_type && data.sport_type.trim().length > 0) ||
			(data.type && data.type.trim().length > 0),
	);
}

function isValidIsoTimestamp(raw: string): boolean {
	const ms = Date.parse(raw);
	return Number.isFinite(ms) && ms > 0;
}

/** Schema phản hồi `GET /api/v3/activities/{id}` (chỉ nhận các trường tại docs/09 §2, tự bỏ trường thừa). */
export const stravaActivityDetailSchema = z
	.object({
		...stravaBaseFields,
		splits_metric: z.array(stravaSplitMetricSchema).nullable().optional(),
	})
	.refine(hasResolvableSportType, {
		error: "Either sport_type or type must be present",
		path: ["sport_type"],
	})
	.refine((d) => isValidIsoTimestamp(d.start_date), {
		error: "start_date must be a valid ISO-8601 timestamp",
		path: ["start_date"],
	});

export type StravaActivityDetail = z.infer<typeof stravaActivityDetailSchema>;

/** Schema phần tử của `GET /api/v3/athlete/activities` (bản tóm tắt — không có `splits_metric`). */
export const stravaActivitySummarySchema = z
	.object(stravaBaseFields)
	.refine(hasResolvableSportType, {
		error: "Either sport_type or type must be present",
		path: ["sport_type"],
	})
	.refine((d) => isValidIsoTimestamp(d.start_date), {
		error: "start_date must be a valid ISO-8601 timestamp",
		path: ["start_date"],
	});

export type StravaActivitySummary = z.infer<typeof stravaActivitySummarySchema>;

/** Dòng dữ liệu khớp chính xác các cột của bảng `activities` trong `docs/schema.sql`. */
export interface ActivityRow {
	id: number;
	user_id: number;
	sport_type: string;
	name: string | null;
	distance_m: number;
	moving_time_s: number;
	elapsed_time_s: number;
	start_at: number;
	start_date_local: string | null;
	manual: 0 | 1;
	trainer: 0 | 1;
	has_gps: 0 | 1;
	device_name: string | null;
	average_speed: number | null;
	max_speed: number | null;
	splits_json: string | null;
	visibility: "everyone" | "followers_only" | "only_me" | null;
	gear_id: string | null;
	external_id: string | null;
	upload_id: number | null;
	flagged: 0 | 1;
	elev_gain_m: number | null;
	avg_cadence: number | null;
	avg_watts: number | null;
	device_watts: 0 | 1 | null;
	has_heartrate: 0 | 1;
	avg_hr: number | null;
	max_hr: number | null;
	hr_coverage: number | null;
	hr_speed_corr: number | null;
	hr_warmup_rise: number | null;
	hr_efficiency: number | null;
	utc_offset: number | null;
	start_lat: number | null;
	start_lng: number | null;
	polyline_hash: string | null;
	stream_hash: string | null;
	metrics_json: string | null;
	streams_checked_at: number | null;
	first_seen_at: number;
	fetched_at: number;
	deleted_at: number | null;
}

export type ActivityColumnsWithoutUser = Omit<ActivityRow, "user_id">;

export interface MapActivityOptionsWithUser {
	readonly userId: number;
	readonly firstSeenAt: number;
	readonly now: number;
}

export interface MapActivityOptionsWithoutUser {
	readonly userId?: undefined;
	readonly firstSeenAt: number;
	readonly now: number;
}

export type MapActivityOptions =
	| MapActivityOptionsWithUser
	| MapActivityOptionsWithoutUser;

export interface MappedSummaryResult<TRow = ActivityRow> {
	readonly row: TRow;
	readonly athleteId: number;
	/** Bản tóm tắt `/athlete/activities` luôn thiếu `splits_metric` (và có thể thiếu `device_name`). */
	readonly needsDetailFetch: true;
}

function sanitizeOptionalText(
	raw: string | null | undefined,
	maxCodePoints: number,
): string | null {
	if (raw == null) return null;
	const cleaned = raw
		.normalize("NFC")
		.replace(CONTROL_OR_INVISIBLE_RE, "")
		.replace(/\s+/g, " ")
		.trim();
	if (cleaned.length === 0) return null;
	const chars = [...cleaned];
	return chars.length <= maxCodePoints
		? cleaned
		: chars.slice(0, maxCodePoints).join("");
}

/** Làm tròn toạ độ xuống 2 chữ số thập phân (~1,1 km) theo rule 07 / docs/09 §2. */
export function roundCoordApprox1Km(coord: number): number {
	const rounded = Math.round(coord * 100) / 100;
	return Object.is(rounded, -0) ? 0 : rounded;
}

/** Băm SHA-256 (Web Crypto thuần) sang chuỗi hex 64 ký tự viết thường. */
export async function sha256Hex(text: string): Promise<string> {
	const data = new TextEncoder().encode(text);
	const digest = await crypto.subtle.digest("SHA-256", data);
	const bytes = new Uint8Array(digest);
	let hex = "";
	for (const b of bytes) {
		hex += b.toString(16).padStart(2, "0");
	}
	return hex;
}

function resolveVisibility(
	visibility: "everyone" | "followers_only" | "only_me" | undefined,
	isPrivate: boolean | undefined,
): "everyone" | "followers_only" | "only_me" | null {
	if (visibility !== undefined) return visibility;
	if (isPrivate === true) return "only_me";
	if (isPrivate === false) return "everyone";
	return null;
}

function compactSplitsJson(
	splits: readonly z.infer<typeof stravaSplitMetricSchema>[] | null | undefined,
): string | null {
	if (!splits || splits.length === 0) return null;
	const compact: { d: number; t: number }[] = [];
	for (const s of splits) {
		const rawTime = s.moving_time ?? s.elapsed_time;
		if (rawTime === undefined || s.distance <= 0) continue;
		compact.push({
			d: Math.round(s.distance * 10) / 10,
			t: Math.round(rawTime),
		});
	}
	return compact.length > 0 ? JSON.stringify(compact) : null;
}

export function parseStravaActivityDetail(raw: unknown): StravaActivityDetail {
	const parsed = stravaActivityDetailSchema.safeParse(raw);
	if (!parsed.success) {
		throw new AppError(
			"VALIDATION_ERROR",
			400,
			`Invalid Strava activity detail: ${formatZodErrorMessage(parsed.error)}`,
		);
	}
	return parsed.data;
}

export function parseStravaActivitySummary(
	raw: unknown,
): StravaActivitySummary {
	const parsed = stravaActivitySummarySchema.safeParse(raw);
	if (!parsed.success) {
		throw new AppError(
			"VALIDATION_ERROR",
			400,
			`Invalid Strava activity summary: ${formatZodErrorMessage(parsed.error)}`,
		);
	}
	return parsed.data;
}

async function buildBaseColumns(
	act: StravaActivitySummary,
	splitsJson: string | null,
	opts: { firstSeenAt: number; now: number },
): Promise<ActivityColumnsWithoutUser> {
	const sportType = (act.sport_type?.trim() || act.type?.trim()) ?? "Run";
	const startAt = Math.floor(Date.parse(act.start_date) / 1000);

	const rawSummaryPolyline = act.map?.summary_polyline?.trim() ?? "";
	const hasGps: 0 | 1 = rawSummaryPolyline.length > 0 ? 1 : 0;
	const polylineHash =
		hasGps === 1 ? await sha256Hex(rawSummaryPolyline) : null;

	const startCoords = act.start_latlng ?? null;
	const startLat =
		startCoords !== null ? roundCoordApprox1Km(startCoords[0]) : null;
	const startLng =
		startCoords !== null ? roundCoordApprox1Km(startCoords[1]) : null;

	const hasHr: 0 | 1 = act.has_heartrate ? 1 : 0;
	const avgHr = hasHr === 1 ? (act.average_heartrate ?? null) : null;
	const maxHr = hasHr === 1 ? (act.max_heartrate ?? null) : null;
	const avgSpeed = act.average_speed ?? null;
	const hrEfficiency =
		avgHr !== null && avgSpeed !== null && avgSpeed > 0
			? Math.round((avgHr / avgSpeed) * 100) / 100
			: null;

	const deviceWatts: 0 | 1 | null =
		typeof act.device_watts === "boolean" ? (act.device_watts ? 1 : 0) : null;

	return {
		id: act.id,
		sport_type: sportType,
		name: sanitizeOptionalText(act.name, ACTIVITY_NAME_MAX_LENGTH),
		distance_m: act.distance,
		moving_time_s: Math.round(act.moving_time),
		elapsed_time_s: Math.round(act.elapsed_time),
		start_at: startAt,
		start_date_local: sanitizeOptionalText(act.start_date_local, 40),
		manual: act.manual ? 1 : 0,
		trainer: act.trainer ? 1 : 0,
		has_gps: hasGps,
		device_name: sanitizeOptionalText(act.device_name, DEVICE_NAME_MAX_LENGTH),
		average_speed: avgSpeed,
		max_speed: act.max_speed ?? null,
		splits_json: splitsJson,
		visibility: resolveVisibility(act.visibility, act.private),
		gear_id: sanitizeOptionalText(act.gear_id, 40),
		external_id: sanitizeOptionalText(act.external_id, EXTERNAL_ID_MAX_LENGTH),
		upload_id: act.upload_id ?? null,
		flagged: act.flagged ? 1 : 0,
		elev_gain_m: act.total_elevation_gain ?? null,
		avg_cadence: act.average_cadence ?? null,
		avg_watts: act.average_watts ?? null,
		device_watts: deviceWatts,
		has_heartrate: hasHr,
		avg_hr: avgHr,
		max_hr: maxHr,
		hr_coverage: null,
		hr_speed_corr: null,
		hr_warmup_rise: null,
		hr_efficiency: hrEfficiency,
		utc_offset:
			act.utc_offset !== null && act.utc_offset !== undefined
				? Math.round(act.utc_offset)
				: null,
		start_lat: startLat,
		start_lng: startLng,
		polyline_hash: polylineHash,
		stream_hash: null,
		metrics_json: null,
		streams_checked_at: null,
		first_seen_at: opts.firstSeenAt,
		fetched_at: opts.now,
		deleted_at: null,
	};
}

/**
 * Map phản hồi `GET /activities/{id}` (raw JSON hoặc object đã parse) sang hàng `activities`.
 * Truyền `userId` để nhận đủ `ActivityRow` ghi D1; bỏ `userId` trong unit test thuần nếu chỉ kiểm cột hoạt động.
 */
export async function mapActivity(
	detailInput: unknown,
	options: MapActivityOptionsWithUser,
): Promise<ActivityRow>;
export async function mapActivity(
	detailInput: unknown,
	options: MapActivityOptionsWithoutUser,
): Promise<ActivityColumnsWithoutUser>;
export async function mapActivity(
	detailInput: unknown,
	options: MapActivityOptions,
): Promise<ActivityRow | ActivityColumnsWithoutUser> {
	const detail = parseStravaActivityDetail(detailInput);
	const splitsJson = compactSplitsJson(detail.splits_metric);
	const cols = await buildBaseColumns(detail, splitsJson, options);
	if (options.userId !== undefined) {
		return { user_id: options.userId, ...cols };
	}
	return cols;
}

/**
 * Map một phần tử từ `GET /athlete/activities` (bản tóm tắt — không có `splits_metric`, đánh dấu `needsDetailFetch: true`).
 */
export async function mapSummaryActivity(
	summaryInput: unknown,
	options: MapActivityOptionsWithUser,
): Promise<MappedSummaryResult<ActivityRow>>;
export async function mapSummaryActivity(
	summaryInput: unknown,
	options: MapActivityOptionsWithoutUser,
): Promise<MappedSummaryResult<ActivityColumnsWithoutUser>>;
export async function mapSummaryActivity(
	summaryInput: unknown,
	options: MapActivityOptions,
): Promise<MappedSummaryResult<ActivityRow | ActivityColumnsWithoutUser>> {
	const summary = parseStravaActivitySummary(summaryInput);
	const cols = await buildBaseColumns(summary, null, options);
	const row =
		options.userId !== undefined ? { user_id: options.userId, ...cols } : cols;
	return {
		row,
		athleteId: summary.athlete.id,
		needsDetailFetch: true,
	};
}

/**
 * Quyết định có cần gọi thêm `GET /activities/{id}` cho hoạt động từ backfill hay không (docs/05 §6, T2.10):
 * chỉ gọi khi môn thuộc nhóm đang bật, chưa bị loại hiển nhiên bởi manual/GPS/trainer,
 * và luật cần splits (`split_check.enabled`) hoặc cần `device_name` (dedupe / anti-cheat / wearable).
 */
export function shouldFetchActivityDetail(
	summaryRow: Pick<ActivityColumnsWithoutUser, "sport_type" | "device_name"> &
		Partial<Pick<ActivityColumnsWithoutUser, "manual" | "trainer" | "has_gps">>,
	rules: Rules,
): boolean {
	const isAllowedSport = Object.values(rules.sports).some(
		(g) => g.enabled && g.sport_types.includes(summaryRow.sport_type),
	);
	if (!isAllowedSport) return false;
	if (rules.reject_manual && summaryRow.manual === 1) return false;
	if (rules.require_gps && summaryRow.has_gps === 0) return false;
	if (!rules.allow_trainer && summaryRow.trainer === 1) return false;

	const needsDeviceForRules =
		summaryRow.device_name === null &&
		(rules.dedupe.enabled ||
			rules.anti_cheat.enabled ||
			rules.wearable_required_above_km !== null);

	return rules.split_check.enabled || needsDeviceForRules;
}

// ───────────── Theo dõi thay đổi hoạt động (`activity_changes` — nguồn của `RETYPED`) ─────────────

export const TRACKED_CHANGE_FIELDS = [
	"sport_type",
	"distance_m",
	"visibility",
	"manual",
] as const;

export type TrackedActivityField = (typeof TRACKED_CHANGE_FIELDS)[number];

export interface DiffableActivitySnapshot {
	readonly id: number;
	readonly sport_type: string;
	readonly distance_m: number;
	readonly visibility: string | null;
	readonly manual: number | boolean;
}

export interface ActivityChangeRecord {
	readonly activity_id: number;
	readonly field: TrackedActivityField;
	readonly old_value: string | null;
	readonly new_value: string | null;
	readonly changed_at: number;
}

/**
 * So sánh bản ghi `activities` cũ và mới để sinh các dòng `activity_changes`
 * cho `sport_type` (phát hiện `RETYPED`), `distance_m`, `visibility`, `manual`.
 */
export function diffActivity(
	oldActivity: DiffableActivitySnapshot | null,
	newActivity: DiffableActivitySnapshot,
	changedAt: number,
): ActivityChangeRecord[] {
	if (!oldActivity) return [];
	if (oldActivity.id !== newActivity.id) {
		throw new RangeError(
			`Cannot diff activities with different IDs (${oldActivity.id} vs ${newActivity.id})`,
		);
	}

	const changes: ActivityChangeRecord[] = [];

	if (oldActivity.sport_type !== newActivity.sport_type) {
		changes.push({
			activity_id: newActivity.id,
			field: "sport_type",
			old_value: oldActivity.sport_type,
			new_value: newActivity.sport_type,
			changed_at: changedAt,
		});
	}

	if (Math.abs(oldActivity.distance_m - newActivity.distance_m) > 1e-6) {
		changes.push({
			activity_id: newActivity.id,
			field: "distance_m",
			old_value: String(oldActivity.distance_m),
			new_value: String(newActivity.distance_m),
			changed_at: changedAt,
		});
	}

	const oldVis = oldActivity.visibility ?? null;
	const newVis = newActivity.visibility ?? null;
	if (oldVis !== newVis) {
		changes.push({
			activity_id: newActivity.id,
			field: "visibility",
			old_value: oldVis,
			new_value: newVis,
			changed_at: changedAt,
		});
	}

	const oldManual = oldActivity.manual ? "1" : "0";
	const newManual = newActivity.manual ? "1" : "0";
	if (oldManual !== newManual) {
		changes.push({
			activity_id: newActivity.id,
			field: "manual",
			old_value: oldManual,
			new_value: newManual,
			changed_at: changedAt,
		});
	}

	return changes;
}
