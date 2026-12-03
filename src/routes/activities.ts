import {
	type ActivityAdminDetail,
	type ActivityAdminTimelineItem,
	type ActivityBestEffortItem,
	type ActivityDetailResponse,
	type ActivityLapItem,
	type ActivityMemberDetail,
	type ActivityOwnerDetail,
	type ActivityOwnerTimelineItem,
	type ActivityRichSplitItem,
	type ActivitySplitItem,
	type ActivityStreamsResponse,
	activityAdminSchema,
	activityBestEffortItemSchema,
	activityDetailResponseSchema,
	activityLapItemSchema,
	activityMemberSchema,
	activityOwnerSchema,
	activityRichSplitItemSchema,
	activitySplitItemSchema,
	activityStreamsResponseSchema,
	type StreamKmMarker,
	type StreamKmPoint,
	type StreamLatLngTuple,
	type StreamSamplePoint,
	type StreamSvgPoint,
	type StreamZoneBucket,
} from "@shared/activities";
import { AppError } from "@shared/errors";
import type { MyActivityStatus } from "@shared/me";
import { parseRules, type Rules } from "@shared/rules";
import { epochToZonedIsoDate } from "@shared/time";
import { Hono } from "hono";
import { z } from "zod";
import { requireAuth } from "../auth/session";
import type { AppEnvConfig } from "../middleware/common";
import { requireConsent } from "../middleware/consent";
import { validateRequest } from "../middleware/validate";
import {
	APP_STATE_STRAVA_RATE_LIMIT_KEY,
	readAppStateValue,
	recordStravaRateLimitState,
} from "../services/app-state";
import { prepareAuditInsert } from "../services/audit";
import { MAX_EVENT_SLUG_LENGTH } from "../services/event-access";
import { enforceUserRateLimit, RateLimitError } from "../services/rate-limit";
import {
	isNearLimit,
	RateLimitedError,
	type RateLimitInfo,
	StravaApiError,
	StravaClient,
	StravaReauthRequiredError,
} from "../strava/client";
import { isFootSportType, normalizeDisplayCadence } from "../strava/mapper";
import { parseStravaStreamsResponse } from "../strava/streams";
import { mapActivityReasonsForDisplay } from "./event-activities";

export const ACTIVITY_STREAMS_RATE_LIMIT_SCOPE = "activity_streams";
export const ACTIVITY_STREAMS_RATE_LIMIT_PER_MIN = 10;
export const STREAMS_MEMORY_CACHE_TTL_SEC = 300;
export const STREAMS_MEMORY_CACHE_MAX_ENTRIES = 100;
export const VIEW_STRAVA_STREAM_KEYS =
	"distance,time,velocity_smooth,heartrate,altitude,cadence,watts,grade_smooth,temp,moving,latlng";
export const MAX_SVG_STREAM_POINTS = 200;
export const MAX_TRACK_STREAM_POINTS = 400;
export const MAX_TELEMETRY_SAMPLES = 360;

export interface ActivitiesRouteOptions {
	/** Thời gian hiện tại (epoch giây); mặc định `Math.floor(Date.now() / 1000)`. */
	now?: () => number;
	/** Inject `fetch` cho `StravaClient` khi kiểm thử. */
	stravaFetch?: typeof fetch;
	/** Giới hạn request/phút/user cho `/streams`; mặc định `10`. */
	streamsMaxPerMinute?: number;
	/** TTL cache bộ nhớ isolate cho `/streams` (giây); mặc định `300`. */
	streamsCacheTtlSec?: number;
}

interface CachedStreamsEntry {
	readonly expiresAtSec: number;
	readonly data: Omit<ActivityStreamsResponse, "cached">;
}

const streamsMemoryCache = new Map<number, CachedStreamsEntry>();

export function clearStreamsMemoryCacheForTest(): void {
	streamsMemoryCache.clear();
}

function getCachedStreams(
	activityId: number,
	nowSec: number,
): Omit<ActivityStreamsResponse, "cached"> | null {
	const existing = streamsMemoryCache.get(activityId);
	if (!existing) {
		return null;
	}
	if (existing.expiresAtSec <= nowSec) {
		streamsMemoryCache.delete(activityId);
		return null;
	}
	// Cập nhật thứ tự LRU
	streamsMemoryCache.delete(activityId);
	streamsMemoryCache.set(activityId, existing);
	return existing.data;
}

function setCachedStreams(
	activityId: number,
	data: Omit<ActivityStreamsResponse, "cached">,
	nowSec: number,
	ttlSec: number,
): void {
	if (ttlSec <= 0) {
		return;
	}
	streamsMemoryCache.delete(activityId);

	if (streamsMemoryCache.size >= STREAMS_MEMORY_CACHE_MAX_ENTRIES) {
		for (const [k, v] of streamsMemoryCache) {
			if (v.expiresAtSec <= nowSec) {
				streamsMemoryCache.delete(k);
			}
		}
	}
	while (streamsMemoryCache.size >= STREAMS_MEMORY_CACHE_MAX_ENTRIES) {
		const oldestKey = streamsMemoryCache.keys().next().value;
		if (oldestKey === undefined) break;
		streamsMemoryCache.delete(oldestKey);
	}

	streamsMemoryCache.set(activityId, {
		expiresAtSec: nowSec + ttlSec,
		data,
	});
}

const POSITIVE_INT_RE = /^[1-9]\d*$/;
const METERS_PER_KM = 1000;

const activityDetailQuerySchema = z
	.object({
		event: z.preprocess(
			(v) => (v === "" ? undefined : v),
			z.string().trim().min(1).max(MAX_EVENT_SLUG_LENGTH).optional(),
		),
	})
	.strict();

interface ActivityAccessBaseRow {
	id: number;
	user_id: number;
	sport_type: string;
	max_hr: number | null;
	average_speed: number | null;
	visibility: string | null;
	owner_name: string;
	owner_avatar_url: string | null;
}

interface MemberActivityDetailDbRow {
	sport_type: string;
	distance_m: number;
	moving_time_s: number;
	elapsed_time_s: number;
	start_at: number;
	splits_json: string | null;
}

interface OwnerActivityDetailDbRow extends MemberActivityDetailDbRow {
	name: string | null;
	device_name: string | null;
	average_speed: number | null;
	max_speed: number | null;
	elev_gain_m: number | null;
	elev_high_m: number | null;
	elev_low_m: number | null;
	avg_hr: number | null;
	max_hr: number | null;
	avg_cadence: number | null;
	avg_watts: number | null;
	max_watts: number | null;
	weighted_avg_watts: number | null;
	device_watts: number | null;
	kilojoules: number | null;
	calories: number | null;
	laps_json: string | null;
	best_efforts_json: string | null;
	first_seen_at: number;
}

interface AdminActivityDetailDbRow extends OwnerActivityDetailDbRow {
	gear_id: string | null;
	polyline_hash: string | null;
	stream_hash: string | null;
	metrics_json: string | null;
}

interface EventLookupRow {
	id: number;
	slug: string;
	status: string;
	timezone: string;
	has_teams: number;
	rules_json: string;
}

interface ActivityResultWithEventRow {
	event_id: number;
	event_slug: string;
	event_status: string;
	event_timezone: string;
	event_has_teams: number;
	rules_json: string;
	team_name: string | null;
	auto_status: MyActivityStatus;
	final_status: MyActivityStatus;
	override_status: "valid" | "rejected" | null;
	override_reason: string | null;
	reasons_json: string;
	risk_score: number;
	local_date: string;
	distance_km: number;
	counted_km: number;
	multiplier: number;
	points_km: number;
	evaluated_at: number;
	is_blocked: number;
}

interface WebhookTimelineDbRow {
	aspect_type: string;
	received_at: number;
}

interface AuditTimelineDbRow {
	id: number;
	action: string;
	reason: string | null;
	result: string | null;
	created_at: number;
	actor_display_name: string | null;
}

export const SELECT_ACTIVITY_ACCESS_BASE_SQL = `SELECT
	a.id,
	a.user_id,
	a.sport_type,
	a.max_hr,
	a.average_speed,
	a.visibility,
	u.display_name AS owner_name,
	u.avatar_url AS owner_avatar_url
FROM activities a
JOIN users u ON u.id = a.user_id
WHERE a.id = ?1
	AND a.deleted_at IS NULL
	AND u.status != 'revoked'
	AND u.strava_athlete_hash IS NULL`;

export const SELECT_ACTIVITY_MEMBER_COLS_SQL = `SELECT
	sport_type,
	distance_m,
	moving_time_s,
	elapsed_time_s,
	start_at,
	splits_json
FROM activities
WHERE id = ?1`;

export const SELECT_ACTIVITY_OWNER_COLS_SQL = `SELECT
	name,
	sport_type,
	distance_m,
	moving_time_s,
	elapsed_time_s,
	start_at,
	device_name,
	average_speed,
	max_speed,
	elev_gain_m,
	elev_high_m,
	elev_low_m,
	avg_hr,
	max_hr,
	avg_cadence,
	avg_watts,
	max_watts,
	weighted_avg_watts,
	device_watts,
	kilojoules,
	calories,
	splits_json,
	laps_json,
	best_efforts_json,
	first_seen_at
FROM activities
WHERE id = ?1`;

export const SELECT_ACTIVITY_ADMIN_COLS_SQL = `SELECT
	name,
	sport_type,
	distance_m,
	moving_time_s,
	elapsed_time_s,
	start_at,
	device_name,
	gear_id,
	average_speed,
	max_speed,
	elev_gain_m,
	elev_high_m,
	elev_low_m,
	avg_hr,
	max_hr,
	avg_cadence,
	avg_watts,
	max_watts,
	weighted_avg_watts,
	device_watts,
	kilojoules,
	calories,
	splits_json,
	laps_json,
	best_efforts_json,
	polyline_hash,
	stream_hash,
	metrics_json,
	first_seen_at
FROM activities
WHERE id = ?1`;

export const SELECT_ACTIVITY_RESULTS_ACROSS_EVENTS_SQL = `SELECT
	e.id AS event_id,
	e.slug AS event_slug,
	e.status AS event_status,
	e.timezone AS event_timezone,
	e.has_teams AS event_has_teams,
	e.rules_json,
	t.name AS team_name,
	ar.auto_status,
	ar.final_status,
	ar.override_status,
	ar.override_reason,
	ar.reasons_json,
	ar.risk_score,
	ar.local_date,
	ar.distance_km,
	ar.counted_km,
	ar.multiplier,
	ar.points_km,
	ar.evaluated_at,
	CASE
		WHEN COALESCE(ues.blocked, 0) = 1 THEN 1
		WHEN e.status != 'finalized' AND EXISTS (
			SELECT 1
			FROM user_blocks ub
			WHERE ub.user_id = ar.user_id
				AND ub.status = 'active'
				AND (ub.event_id = ar.event_id OR ub.event_id IS NULL)
				AND (ub.expires_at IS NULL OR ub.expires_at > ?3)
		) THEN 1
		ELSE 0
	END AS is_blocked
FROM events e
CROSS JOIN activity_results ar ON ar.event_id = e.id AND ar.activity_id = ?1
LEFT JOIN event_participants ep ON ep.event_id = e.id AND ep.user_id = ar.user_id
LEFT JOIN user_event_stats ues ON ues.event_id = e.id AND ues.user_id = ar.user_id
LEFT JOIN teams t ON e.has_teams = 1 AND t.id = COALESCE(ep.team_id, ues.team_id) AND t.event_id = e.id
WHERE (?2 = 1 OR (e.published = 1 AND e.blocked_at IS NULL AND e.status != 'draft'))
ORDER BY ar.evaluated_at DESC, ar.event_id DESC`;

export const SELECT_ACTIVITY_RESULT_FOR_EVENT_SQL = `SELECT
	e.id AS event_id,
	e.slug AS event_slug,
	e.status AS event_status,
	e.timezone AS event_timezone,
	e.has_teams AS event_has_teams,
	e.rules_json,
	t.name AS team_name,
	ar.auto_status,
	ar.final_status,
	ar.override_status,
	ar.override_reason,
	ar.reasons_json,
	ar.risk_score,
	ar.local_date,
	ar.distance_km,
	ar.counted_km,
	ar.multiplier,
	ar.points_km,
	ar.evaluated_at,
	CASE
		WHEN COALESCE(ues.blocked, 0) = 1 THEN 1
		WHEN e.status != 'finalized' AND EXISTS (
			SELECT 1
			FROM user_blocks ub
			WHERE ub.user_id = ar.user_id
				AND ub.status = 'active'
				AND (ub.event_id = ar.event_id OR ub.event_id IS NULL)
				AND (ub.expires_at IS NULL OR ub.expires_at > ?3)
		) THEN 1
		ELSE 0
	END AS is_blocked
FROM activity_results ar
JOIN events e ON e.id = ar.event_id
LEFT JOIN event_participants ep ON ep.event_id = e.id AND ep.user_id = ar.user_id
LEFT JOIN user_event_stats ues ON ues.event_id = e.id AND ues.user_id = ar.user_id
LEFT JOIN teams t ON e.has_teams = 1 AND t.id = COALESCE(ep.team_id, ues.team_id) AND t.event_id = e.id
WHERE ar.event_id = ?1 AND ar.activity_id = ?2`;

export const SELECT_ACTIVITY_WEBHOOK_TIMELINE_SQL = `SELECT
	aspect_type,
	received_at
FROM webhook_events
WHERE object_type = 'activity'
	AND object_id = ?1
ORDER BY received_at ASC, id ASC`;

export const SELECT_ACTIVITY_AUDIT_TIMELINE_SQL = `SELECT
	al.id,
	al.action,
	al.reason,
	al.result,
	al.created_at,
	actor.display_name AS actor_display_name
FROM audit_logs al
LEFT JOIN users actor ON actor.id = al.actor_user_id
WHERE al.target_type = 'activity'
	AND al.target_id = ?1
	AND al.action != 'view_private_activity'
	AND (?2 IS NULL OR al.event_id IS NULL OR al.event_id = ?2)
ORDER BY al.created_at ASC, al.id ASC`;

function parsePositiveActivityId(raw: string | undefined): number {
	if (typeof raw !== "string" || !POSITIVE_INT_RE.test(raw)) {
		throw new AppError(
			"VALIDATION_ERROR",
			400,
			"id: Must be a positive integer",
		);
	}
	const id = Number(raw);
	if (!Number.isSafeInteger(id) || id <= 0) {
		throw new AppError(
			"VALIDATION_ERROR",
			400,
			"id: Must be a positive safe integer",
		);
	}
	return id;
}

function round5(value: number): number {
	const rounded = Math.round((value + Number.EPSILON) * 100_000) / 100_000;
	return rounded === 0 ? 0 : rounded;
}

function round3(value: number): number {
	const rounded = Math.round((value + Number.EPSILON) * 1000) / 1000;
	return rounded === 0 ? 0 : rounded;
}

function round2(value: number): number {
	const rounded = Math.round((value + Number.EPSILON) * 100) / 100;
	return rounded === 0 ? 0 : rounded;
}

function round1(value: number): number {
	const rounded = Math.round((value + Number.EPSILON) * 10) / 10;
	return rounded === 0 ? 0 : rounded;
}

/**
 * Tách riêng `splits` cho `tier = "member"` (`visibility = "full"`): chỉ chiếu `{d, t}`,
 * tuyệt đối không lộ `hr`, `elev`, `gap_s_per_km`, `zone` (rule 07).
 */
function parseMemberSplitsJson(splitsJson: string | null): ActivitySplitItem[] {
	if (!splitsJson) return [];
	let raw: unknown;
	try {
		raw = JSON.parse(splitsJson);
	} catch {
		return [];
	}
	if (!Array.isArray(raw)) return [];
	const out: ActivitySplitItem[] = [];
	for (const item of raw) {
		if (item !== null && typeof item === "object") {
			const rec = item as Record<string, unknown>;
			const parsed = activitySplitItemSchema.safeParse({
				d: rec.d,
				t: rec.t,
			});
			if (parsed.success) {
				out.push(parsed.data);
			}
		}
	}
	return out;
}

function parseRichSplitsJson(
	splitsJson: string | null,
): ActivityRichSplitItem[] {
	if (!splitsJson) return [];
	let raw: unknown;
	try {
		raw = JSON.parse(splitsJson);
	} catch {
		return [];
	}
	if (!Array.isArray(raw)) return [];
	const out: ActivityRichSplitItem[] = [];
	for (const item of raw) {
		const parsed = activityRichSplitItemSchema.safeParse(item);
		if (parsed.success) {
			out.push(parsed.data);
		}
	}
	return out;
}

function parseLapsJson(lapsJson: string | null): ActivityLapItem[] {
	if (!lapsJson) return [];
	let raw: unknown;
	try {
		raw = JSON.parse(lapsJson);
	} catch {
		return [];
	}
	if (!Array.isArray(raw)) return [];
	const out: ActivityLapItem[] = [];
	for (const item of raw) {
		const parsed = activityLapItemSchema.safeParse(item);
		if (parsed.success) {
			out.push(parsed.data);
		}
	}
	return out;
}

function parseBestEffortsJson(
	bestEffortsJson: string | null,
): ActivityBestEffortItem[] {
	if (!bestEffortsJson) return [];
	let raw: unknown;
	try {
		raw = JSON.parse(bestEffortsJson);
	} catch {
		return [];
	}
	if (!Array.isArray(raw)) return [];
	const out: ActivityBestEffortItem[] = [];
	for (const item of raw) {
		const parsed = activityBestEffortItemSchema.safeParse(item);
		if (parsed.success) {
			out.push(parsed.data);
		}
	}
	return out;
}

function computeStrideLengthM(
	speedMs: number | null | undefined,
	cadenceSpm: number | null | undefined,
	isFootSport: boolean,
): number | null {
	if (
		!isFootSport ||
		speedMs === null ||
		speedMs === undefined ||
		!Number.isFinite(speedMs) ||
		speedMs < 0.3 ||
		cadenceSpm === null ||
		cadenceSpm === undefined ||
		!Number.isFinite(cadenceSpm) ||
		cadenceSpm < 40
	) {
		return null;
	}
	const stride = speedMs / (cadenceSpm / 60);
	if (!Number.isFinite(stride) || stride < 0.2 || stride > 3.2) {
		return null;
	}
	return round2(stride);
}

function computeOwnerTelemetryFields(row: OwnerActivityDetailDbRow) {
	const displayCadence = normalizeDisplayCadence(
		row.avg_cadence,
		row.sport_type,
	);
	const effectiveSpeedMs =
		row.average_speed && row.average_speed > 0
			? row.average_speed
			: row.distance_m > 0 && row.moving_time_s > 0
				? row.distance_m / row.moving_time_s
				: null;
	const avgStrideM = computeStrideLengthM(
		effectiveSpeedMs,
		displayCadence,
		isFootSportType(row.sport_type),
	);
	const maxPace =
		row.max_speed && row.max_speed > 0
			? Math.max(0, Math.round(METERS_PER_KM / row.max_speed))
			: null;
	const elapsedPace =
		row.distance_m > 0 && row.elapsed_time_s > 0
			? Math.max(
					0,
					Math.round(row.elapsed_time_s / (row.distance_m / METERS_PER_KM)),
				)
			: null;
	const deviceWatts =
		row.device_watts === null || row.device_watts === undefined
			? null
			: row.device_watts === 1;

	return {
		max_pace_s_per_km: maxPace,
		elapsed_pace_s_per_km: elapsedPace,
		elev_high_m: row.elev_high_m ?? null,
		elev_low_m: row.elev_low_m ?? null,
		avg_cadence: displayCadence,
		avg_stride_m: avgStrideM,
		avg_watts: row.avg_watts ?? null,
		max_watts: row.max_watts ?? null,
		weighted_avg_watts: row.weighted_avg_watts ?? null,
		device_watts: deviceWatts,
		kilojoules: row.kilojoules ?? null,
		calories: row.calories ?? null,
		splits: parseRichSplitsJson(row.splits_json),
		laps: parseLapsJson(row.laps_json),
		best_efforts: parseBestEffortsJson(row.best_efforts_json),
	};
}

function parseMetricsJson(
	metricsJson: string | null,
): Record<string, unknown> | null {
	if (!metricsJson) return null;
	try {
		const parsed: unknown = JSON.parse(metricsJson);
		if (
			parsed !== null &&
			typeof parsed === "object" &&
			!Array.isArray(parsed)
		) {
			return parsed as Record<string, unknown>;
		}
		return null;
	} catch {
		return null;
	}
}

function formatWebhookSyncLabel(aspectType: string): string {
	switch (aspectType) {
		case "create":
			return "Nhận dữ liệu hoạt động từ Strava webhook";
		case "update":
			return "Cập nhật hoạt động từ Strava webhook";
		case "delete":
			return "Nhận tín hiệu xoá hoạt động từ Strava";
		default:
			return "Đồng bộ hoạt động từ Strava webhook";
	}
}

function formatEvaluatedLabel(autoStatus: MyActivityStatus): string {
	switch (autoStatus) {
		case "valid":
			return "Chấm tự động: Hợp lệ";
		case "review":
			return "Chấm tự động: Chờ duyệt";
		case "rejected":
			return "Chấm tự động: Không hợp lệ";
		case "duplicate":
			return "Chấm tự động: Trùng thời gian";
	}
}

function formatDecisionLabel(action: string, result: string | null): string {
	if (action === "override_activity") {
		if (result === "valid") return "BTC phê duyệt: Hợp lệ";
		if (result === "rejected") return "BTC phê duyệt: Loại bỏ";
		return "BTC khôi phục kết quả chấm tự động";
	}
	return "Quyết định từ BTC";
}

async function buildActivityTimeline(
	db: D1Database,
	params: {
		readonly activityId: number;
		readonly firstSeenAt: number;
		readonly evaluatedAt: number | null;
		readonly autoStatus: MyActivityStatus | null;
		readonly eventId: number | null;
	},
): Promise<{
	readonly ownerTimeline: ActivityOwnerTimelineItem[];
	readonly adminTimeline: ActivityAdminTimelineItem[];
}> {
	const [webhookRes, auditRes] = await db.batch([
		db.prepare(SELECT_ACTIVITY_WEBHOOK_TIMELINE_SQL).bind(params.activityId),
		db
			.prepare(SELECT_ACTIVITY_AUDIT_TIMELINE_SQL)
			.bind(String(params.activityId), params.eventId),
	]);

	const webhookRows = (webhookRes?.results ?? []) as WebhookTimelineDbRow[];
	const auditRows = (auditRes?.results ?? []) as AuditTimelineDbRow[];

	const entries: {
		readonly orderRank: number;
		readonly adminItem: ActivityAdminTimelineItem;
	}[] = [];

	if (webhookRows.length > 0) {
		for (const wh of webhookRows) {
			entries.push({
				orderRank: 0,
				adminItem: {
					at: wh.received_at,
					kind: "synced",
					label: formatWebhookSyncLabel(wh.aspect_type),
					reason: null,
					actor_display_name: null,
					action: `webhook:${wh.aspect_type}`,
				},
			});
		}
	} else {
		entries.push({
			orderRank: 0,
			adminItem: {
				at: params.firstSeenAt,
				kind: "synced",
				label: "Đồng bộ hoạt động từ Strava",
				reason: null,
				actor_display_name: null,
				action: null,
			},
		});
	}

	if (params.evaluatedAt !== null && params.autoStatus !== null) {
		entries.push({
			orderRank: 1,
			adminItem: {
				at: params.evaluatedAt,
				kind: "evaluated",
				label: formatEvaluatedLabel(params.autoStatus),
				reason: null,
				actor_display_name: null,
				action: null,
			},
		});
	}

	for (const audit of auditRows) {
		entries.push({
			orderRank: 2,
			adminItem: {
				at: audit.created_at,
				kind: "decision",
				label: formatDecisionLabel(audit.action, audit.result),
				reason: audit.reason ?? null,
				actor_display_name: audit.actor_display_name ?? null,
				action: audit.action,
			},
		});
	}

	entries.sort((a, b) =>
		a.adminItem.at !== b.adminItem.at
			? a.adminItem.at - b.adminItem.at
			: a.orderRank - b.orderRank,
	);

	const adminTimeline = entries.map((e) => e.adminItem);
	const ownerTimeline: ActivityOwnerTimelineItem[] = adminTimeline.map(
		(item) => ({
			at: item.at,
			kind: item.kind,
			label: item.label,
			reason: item.reason,
		}),
	);

	return { ownerTimeline, adminTimeline };
}

async function findEventByParam(
	db: D1Database,
	eventParam: string,
	isAdmin: boolean,
): Promise<EventLookupRow | null> {
	const visibilityClause = isAdmin
		? ""
		: "AND published = 1 AND blocked_at IS NULL AND status != 'draft'";

	if (POSITIVE_INT_RE.test(eventParam)) {
		const idNum = Number(eventParam);
		if (Number.isSafeInteger(idNum) && idNum > 0) {
			const byId = await db
				.prepare(
					`SELECT id, slug, status, timezone, has_teams, rules_json
					 FROM events
					 WHERE id = ?1 ${visibilityClause}`,
				)
				.bind(idNum)
				.first<EventLookupRow>();
			if (byId) return byId;
		}
	}

	return db
		.prepare(
			`SELECT id, slug, status, timezone, has_teams, rules_json
			 FROM events
			 WHERE slug = ?1 ${visibilityClause}`,
		)
		.bind(eventParam)
		.first<EventLookupRow>();
}

function toRateLimitInfo(raw: unknown): RateLimitInfo | null {
	if (!raw || typeof raw !== "object") return null;
	const r = raw as Record<string, unknown>;
	const limit15min =
		typeof r.limit_15m === "number"
			? r.limit_15m
			: typeof r.limit15min === "number"
				? r.limit15min
				: null;
	const usage15min =
		typeof r.usage_15m === "number"
			? r.usage_15m
			: typeof r.usage15min === "number"
				? r.usage15min
				: null;
	const limitDaily =
		typeof r.limit_daily === "number"
			? r.limit_daily
			: typeof r.limitDaily === "number"
				? r.limitDaily
				: null;
	const usageDaily =
		typeof r.usage_daily === "number"
			? r.usage_daily
			: typeof r.usageDaily === "number"
				? r.usageDaily
				: null;

	if (
		limit15min === null ||
		usage15min === null ||
		limitDaily === null ||
		usageDaily === null
	) {
		return null;
	}
	return { limit15min, usage15min, limitDaily, usageDaily };
}

interface SvgProjector {
	project(lat: number, lng: number): StreamSvgPoint;
}

function createSvgProjector(
	coords: readonly (readonly [number, number])[],
): SvgProjector | null {
	let minLat = Infinity;
	let maxLat = -Infinity;
	let minLng = Infinity;
	let maxLng = -Infinity;
	let validCount = 0;

	for (const pair of coords) {
		const lat = pair[0];
		const lng = pair[1];
		if (
			typeof lat !== "number" ||
			typeof lng !== "number" ||
			!Number.isFinite(lat) ||
			!Number.isFinite(lng) ||
			lat < -90 ||
			lat > 90 ||
			lng < -180 ||
			lng > 180
		) {
			continue;
		}
		validCount += 1;
		if (lat < minLat) minLat = lat;
		if (lat > maxLat) maxLat = lat;
		if (lng < minLng) minLng = lng;
		if (lng > maxLng) maxLng = lng;
	}

	if (validCount < 2) return null;

	const midLatRad = ((minLat + maxLat) / 2) * (Math.PI / 180);
	const cosLat = Math.max(0.01, Math.cos(midLatRad));
	const width = (maxLng - minLng) * cosLat;
	const height = maxLat - minLat;
	const span = Math.max(width, height);

	if (span <= 0 || !Number.isFinite(span)) {
		return {
			project: () => ({ x: 50, y: 50 }),
		};
	}

	const scale = 100 / span;
	const offsetX = (100 - width * scale) / 2;
	const offsetY = (100 - height * scale) / 2;

	return {
		project(lat: number, lng: number): StreamSvgPoint {
			const rawX = offsetX + (lng - minLng) * cosLat * scale;
			const rawY = 100 - (offsetY + (lat - minLat) * scale);
			return {
				x: Math.min(100, Math.max(0, round2(rawX))),
				y: Math.min(100, Math.max(0, round2(rawY))),
			};
		},
	};
}

/**
 * Giảm mẫu mảng toạ độ `[lat, lng]` xuống tối đa `maxPoints` điểm (làm tròn 5 chữ số thập phân ~1,1 m)
 * để vẽ tuyến đường trên nền bản đồ đường phố Leaflet (chỉ trả cho `owner` hoặc `admin`, không lưu D1).
 */
export function downsampleLatLngTrack(
	latlng: readonly (readonly [number, number])[] | undefined,
	maxPoints = MAX_TRACK_STREAM_POINTS,
): StreamLatLngTuple[] {
	if (!latlng || latlng.length < 2) {
		return [];
	}

	const valid: StreamLatLngTuple[] = [];
	for (const pair of latlng) {
		const lat = pair[0];
		const lng = pair[1];
		if (
			typeof lat !== "number" ||
			typeof lng !== "number" ||
			!Number.isFinite(lat) ||
			!Number.isFinite(lng) ||
			lat < -90 ||
			lat > 90 ||
			lng < -180 ||
			lng > 180
		) {
			continue;
		}
		valid.push([round5(lat), round5(lng)]);
	}

	if (valid.length < 2) {
		return [];
	}

	if (valid.length <= maxPoints) {
		return valid;
	}

	const sampled: StreamLatLngTuple[] = [];
	const lastIdx = valid.length - 1;
	for (let i = 0; i < maxPoints; i++) {
		const idx = Math.round((i * lastIdx) / (maxPoints - 1));
		const pt = valid[idx];
		if (pt) {
			sampled.push(pt);
		}
	}
	return sampled;
}

/**
 * Chuẩn hoá luồng `latlng` sang hệ toạ độ SVG `[0..100] × [0..100]` (dự phòng khi không tải được tile bản đồ).
 */
export function normalizeLatLngToSvgPoints(
	latlng: readonly (readonly [number, number])[] | undefined,
	maxPoints = MAX_SVG_STREAM_POINTS,
): StreamSvgPoint[] {
	const sampled = downsampleLatLngTrack(latlng, maxPoints);
	if (sampled.length < 2) {
		return [];
	}
	const projector = createSvgProjector(sampled);
	if (!projector) {
		return [];
	}
	return sampled.map(([lat, lng]) => projector.project(lat, lng));
}

function interpolateIndexFractionAtDistance(
	dist: readonly number[],
	targetDist: number,
): { readonly lo: number; readonly hi: number; readonly frac: number } {
	const n = dist.length;
	if (n === 0) return { lo: 0, hi: 0, frac: 0 };
	if (targetDist <= (dist[0] ?? 0)) return { lo: 0, hi: 0, frac: 0 };
	if (targetDist >= (dist[n - 1] ?? 0)) {
		return { lo: n - 1, hi: n - 1, frac: 0 };
	}

	let lo = 0;
	let hi = n - 1;
	while (lo + 1 < hi) {
		const mid = (lo + hi) >>> 1;
		if ((dist[mid] ?? 0) <= targetDist) {
			lo = mid;
		} else {
			hi = mid;
		}
	}
	const d0 = dist[lo] ?? 0;
	const d1 = dist[hi] ?? d0;
	const span = d1 - d0;
	const frac =
		span > 0 ? Math.min(1, Math.max(0, (targetDist - d0) / span)) : 0;
	return { lo, hi, frac };
}

function interpolateTimeAtDistance(
	dist: readonly number[],
	time: readonly number[],
	targetDist: number,
): number {
	const n = dist.length;
	if (n === 0) return 0;
	const { lo, hi, frac } = interpolateIndexFractionAtDistance(dist, targetDist);
	const t0 = time[lo] ?? 0;
	const t1 = time[hi] ?? t0;
	return t0 + frac * (t1 - t0);
}

/**
 * Ước tính Grade Adjusted Pace (GAP, giây/km) từ vận tốc tức thời và độ dốc (%) theo đa thức chi phí năng lượng Minetti (2002).
 */
export function computeGapPaceSPerKm(
	speedMs: number | null | undefined,
	gradePct: number | null | undefined,
	isFootSport: boolean,
): number | null {
	if (
		!isFootSport ||
		speedMs === null ||
		speedMs === undefined ||
		!Number.isFinite(speedMs) ||
		speedMs < 0.4
	) {
		return null;
	}
	const rawPace = METERS_PER_KM / speedMs;
	if (!Number.isFinite(rawPace) || rawPace > 2400) {
		return null;
	}
	if (
		gradePct === null ||
		gradePct === undefined ||
		!Number.isFinite(gradePct)
	) {
		return Math.round(rawPace);
	}
	const g = Math.max(-0.35, Math.min(0.35, gradePct / 100));
	const cr =
		155.4 * g ** 5 -
		30.4 * g ** 4 -
		43.3 * g ** 3 +
		46.3 * g ** 2 +
		19.5 * g +
		3.6;
	const factor = Math.max(0.55, Math.min(3.2, cr / 3.6));
	const gapSpeed = speedMs * factor;
	return gapSpeed > 0
		? Math.max(0, Math.round(METERS_PER_KM / gapSpeed))
		: null;
}

function formatZonePaceLabel(paceSec: number): string {
	const rounded = Math.max(0, Math.round(paceSec));
	const mm = Math.floor(rounded / 60);
	const ss = String(rounded % 60).padStart(2, "0");
	return `${mm}:${ss}`;
}

export function buildHrZonesFromStreams(params: {
	readonly time?: readonly number[];
	readonly heartrate?: readonly (number | null)[];
	readonly maxHrHint?: number | null;
}): StreamZoneBucket[] {
	const time = params.time;
	const hr = params.heartrate;
	if (!time || !hr || time.length < 2 || hr.length !== time.length) {
		return [];
	}

	let observedMax = 0;
	for (const v of hr) {
		if (typeof v === "number" && Number.isFinite(v) && v > observedMax) {
			observedMax = v;
		}
	}
	const refMaxHr =
		params.maxHrHint && params.maxHrHint >= 120
			? Math.max(params.maxHrHint, observedMax)
			: observedMax >= 120
				? observedMax
				: 0;
	if (refMaxHr <= 0) return [];

	const b1 = Math.round(refMaxHr * 0.6);
	const b2 = Math.round(refMaxHr * 0.7);
	const b3 = Math.round(refMaxHr * 0.8);
	const b4 = Math.round(refMaxHr * 0.9);

	const secBuckets = [0, 0, 0, 0, 0];
	let totalValidDt = 0;

	for (let i = 1; i < time.length; i++) {
		const dt = (time[i] ?? 0) - (time[i - 1] ?? 0);
		if (dt <= 0 || dt > 120) continue;
		const hVal = hr[i];
		if (typeof hVal !== "number" || !Number.isFinite(hVal) || hVal <= 0) {
			continue;
		}
		totalValidDt += dt;
		if (hVal < b1) secBuckets[0] = (secBuckets[0] ?? 0) + dt;
		else if (hVal < b2) secBuckets[1] = (secBuckets[1] ?? 0) + dt;
		else if (hVal < b3) secBuckets[2] = (secBuckets[2] ?? 0) + dt;
		else if (hVal < b4) secBuckets[3] = (secBuckets[3] ?? 0) + dt;
		else secBuckets[4] = (secBuckets[4] ?? 0) + dt;
	}

	if (totalValidDt <= 0) return [];

	const meta = [
		{ zone: 1, label: "Z1 · Khởi động", range_text: `< ${b1} bpm` },
		{ zone: 2, label: "Z2 · Bền cơ bản", range_text: `${b1}–${b2 - 1} bpm` },
		{
			zone: 3,
			label: "Z3 · Nhịp độ (Tempo)",
			range_text: `${b2}–${b3 - 1} bpm`,
		},
		{
			zone: 4,
			label: "Z4 · Ngưỡng (Threshold)",
			range_text: `${b3}–${b4 - 1} bpm`,
		},
		{ zone: 5, label: "Z5 · Tối đa (VO2Max)", range_text: `≥ ${b4} bpm` },
	] as const;

	return meta.map((m, idx) => {
		const secs = Math.round(secBuckets[idx] ?? 0);
		return {
			zone: m.zone,
			label: m.label,
			range_text: m.range_text,
			seconds: secs,
			pct: round1(((secBuckets[idx] ?? 0) / totalValidDt) * 100),
		};
	});
}

export function buildPaceZonesFromStreams(params: {
	readonly time?: readonly number[];
	readonly velocitySmooth?: readonly number[];
	readonly moving?: readonly boolean[];
	readonly avgSpeedHint?: number | null;
	readonly isFootSport: boolean;
}): StreamZoneBucket[] {
	if (!params.isFootSport) return [];
	const time = params.time;
	const vel = params.velocitySmooth;
	if (!time || !vel || time.length < 2 || vel.length !== time.length) {
		return [];
	}
	const mov = params.moving?.length === time.length ? params.moving : undefined;

	let weightedSpeedSum = 0;
	let movingDtSum = 0;
	for (let i = 1; i < time.length; i++) {
		const dt = (time[i] ?? 0) - (time[i - 1] ?? 0);
		if (dt <= 0 || dt > 120) continue;
		const v = vel[i] ?? 0;
		const isMov = mov ? mov[i] === true : v >= 0.5;
		if (!isMov || v < 0.5) continue;
		weightedSpeedSum += v * dt;
		movingDtSum += dt;
	}

	if (movingDtSum <= 0) return [];
	const refSpeed =
		params.avgSpeedHint && params.avgSpeedHint >= 0.8
			? params.avgSpeedHint
			: weightedSpeedSum / movingDtSum;
	if (refSpeed < 0.8) return [];

	const s1 = refSpeed * 0.82;
	const s2 = refSpeed * 0.94;
	const s3 = refSpeed * 1.04;
	const s4 = refSpeed * 1.15;

	const secBuckets = [0, 0, 0, 0, 0];
	for (let i = 1; i < time.length; i++) {
		const dt = (time[i] ?? 0) - (time[i - 1] ?? 0);
		if (dt <= 0 || dt > 120) continue;
		const v = vel[i] ?? 0;
		const isMov = mov ? mov[i] === true : v >= 0.5;
		if (!isMov || v < 0.5) continue;
		if (v < s1) secBuckets[0] = (secBuckets[0] ?? 0) + dt;
		else if (v < s2) secBuckets[1] = (secBuckets[1] ?? 0) + dt;
		else if (v < s3) secBuckets[2] = (secBuckets[2] ?? 0) + dt;
		else if (v < s4) secBuckets[3] = (secBuckets[3] ?? 0) + dt;
		else secBuckets[4] = (secBuckets[4] ?? 0) + dt;
	}

	const p1 = formatZonePaceLabel(METERS_PER_KM / s1);
	const p2 = formatZonePaceLabel(METERS_PER_KM / s2);
	const p3 = formatZonePaceLabel(METERS_PER_KM / s3);
	const p4 = formatZonePaceLabel(METERS_PER_KM / s4);

	const meta = [
		{ zone: 1, label: "Z1 · Nhẹ / Hồi phục", range_text: `Chậm hơn ${p1}/km` },
		{ zone: 2, label: "Z2 · Nền tảng (Easy)", range_text: `${p2} – ${p1}/km` },
		{ zone: 3, label: "Z3 · Ổn định (Steady)", range_text: `${p3} – ${p2}/km` },
		{ zone: 4, label: "Z4 · Tempo / Ngưỡng", range_text: `${p4} – ${p3}/km` },
		{
			zone: 5,
			label: "Z5 · Biến tốc / Nước rút",
			range_text: `Nhanh hơn ${p4}/km`,
		},
	] as const;

	return meta.map((m, idx) => {
		const secs = Math.round(secBuckets[idx] ?? 0);
		return {
			zone: m.zone,
			label: m.label,
			range_text: m.range_text,
			seconds: secs,
			pct: round1(((secBuckets[idx] ?? 0) / movingDtSum) * 100),
		};
	});
}

export function buildTelemetrySamplesAndMarkers(params: {
	readonly sportType: string;
	readonly distance?: readonly number[];
	readonly time?: readonly number[];
	readonly velocitySmooth?: readonly number[];
	readonly heartrate?: readonly (number | null)[];
	readonly altitude?: readonly number[];
	readonly cadence?: readonly (number | null)[];
	readonly watts?: readonly (number | null)[];
	readonly gradeSmooth?: readonly (number | null)[];
	readonly temp?: readonly (number | null)[];
	readonly moving?: readonly boolean[];
	readonly latlng?: readonly (readonly [number, number])[];
	readonly maxSamples?: number;
}): {
	readonly samples: StreamSamplePoint[];
	readonly kmMarkers: StreamKmMarker[];
} {
	const maxSamples = params.maxSamples ?? MAX_TELEMETRY_SAMPLES;
	const isFoot = isFootSportType(params.sportType);
	const n =
		params.distance?.length ??
		params.time?.length ??
		params.velocitySmooth?.length ??
		params.heartrate?.length ??
		0;

	const latlng = params.latlng;
	const projector = latlng ? createSvgProjector(latlng) : null;

	const kmMarkers: StreamKmMarker[] = [];
	const dist = params.distance;
	if (
		dist &&
		latlng &&
		dist.length >= 2 &&
		latlng.length === dist.length &&
		projector
	) {
		const startDist = dist[0] ?? 0;
		const totalDistM = (dist[dist.length - 1] ?? 0) - startDist;
		const fullKms = Math.floor(totalDistM / METERS_PER_KM);
		for (let km = 1; km <= Math.min(fullKms, 200); km++) {
			const targetD = startDist + km * METERS_PER_KM;
			const { lo, hi, frac } = interpolateIndexFractionAtDistance(
				dist,
				targetD,
			);
			const p0 = latlng[lo];
			const p1 = latlng[hi] ?? p0;
			if (!p0 || !p1) continue;
			const lat = round5(p0[0] + frac * (p1[0] - p0[0]));
			const lng = round5(p0[1] + frac * (p1[1] - p0[1]));
			if (lat < -90 || lat > 90 || lng < -180 || lng > 180) continue;
			const svgPt = projector.project(lat, lng);
			kmMarkers.push({
				km,
				lat,
				lng,
				svg_x: svgPt.x,
				svg_y: svgPt.y,
			});
		}
	}

	if (n < 2) {
		return { samples: [], kmMarkers };
	}

	const time = params.time?.length === n ? params.time : undefined;
	const vel =
		params.velocitySmooth?.length === n ? params.velocitySmooth : undefined;
	const hr = params.heartrate?.length === n ? params.heartrate : undefined;
	const alt = params.altitude?.length === n ? params.altitude : undefined;
	const cad = params.cadence?.length === n ? params.cadence : undefined;
	const watts = params.watts?.length === n ? params.watts : undefined;
	const grade =
		params.gradeSmooth?.length === n ? params.gradeSmooth : undefined;
	const temp = params.temp?.length === n ? params.temp : undefined;
	const mov = params.moving?.length === n ? params.moving : undefined;
	const coords = latlng?.length === n ? latlng : undefined;

	const startD = dist ? (dist[0] ?? 0) : 0;
	const startT = time ? (time[0] ?? 0) : 0;

	const indices: number[] = [];
	if (n <= maxSamples) {
		for (let i = 0; i < n; i++) indices.push(i);
	} else {
		const lastIdx = n - 1;
		for (let s = 0; s < maxSamples; s++) {
			indices.push(Math.round((s * lastIdx) / (maxSamples - 1)));
		}
	}

	const samples: StreamSamplePoint[] = [];
	for (const idx of indices) {
		const dRel = dist ? Math.max(0, round1((dist[idx] ?? startD) - startD)) : 0;
		const tRel = time
			? Math.max(0, Math.round((time[idx] ?? startT) - startT))
			: idx;

		let vVal: number | null = null;
		if (vel !== undefined) {
			const rawV = vel[idx];
			if (typeof rawV === "number" && Number.isFinite(rawV) && rawV >= 0) {
				vVal = rawV;
			}
		} else if (dist !== undefined && time !== undefined && idx > 0) {
			const dt = (time[idx] ?? 0) - (time[idx - 1] ?? 0);
			const dd = (dist[idx] ?? 0) - (dist[idx - 1] ?? 0);
			if (dt > 0 && dd >= 0) {
				vVal = dd / dt;
			}
		}

		const isMoving =
			mov !== undefined
				? mov[idx] === true
				: vVal !== null
					? vVal >= 0.4
					: true;

		const paceSec =
			vVal !== null && vVal >= 0.42
				? Math.min(2400, Math.max(0, Math.round(METERS_PER_KM / vVal)))
				: null;

		const rawGrade = grade ? grade[idx] : null;
		const gradePct =
			typeof rawGrade === "number" && Number.isFinite(rawGrade)
				? round1(rawGrade)
				: null;

		const gapSec = computeGapPaceSPerKm(vVal, gradePct, isFoot);

		const rawHr = hr ? hr[idx] : null;
		const hrVal =
			typeof rawHr === "number" && Number.isFinite(rawHr) && rawHr > 0
				? Math.round(rawHr)
				: null;

		const rawAlt = alt ? alt[idx] : null;
		const elevVal =
			typeof rawAlt === "number" && Number.isFinite(rawAlt)
				? round1(rawAlt)
				: null;

		const cadVal = cad
			? normalizeDisplayCadence(cad[idx], params.sportType)
			: null;
		const strideVal = computeStrideLengthM(vVal, cadVal, isFoot);

		const rawWatts = watts ? watts[idx] : null;
		const wattsVal =
			typeof rawWatts === "number" && Number.isFinite(rawWatts) && rawWatts >= 0
				? Math.round(rawWatts)
				: null;

		const rawTemp = temp ? temp[idx] : null;
		const tempVal =
			typeof rawTemp === "number" && Number.isFinite(rawTemp)
				? round1(rawTemp)
				: null;

		let lat: number | null = null;
		let lng: number | null = null;
		let svgX: number | null = null;
		let svgY: number | null = null;
		const cPair = coords?.[idx];
		if (cPair) {
			const cLat = cPair[0];
			const cLng = cPair[1];
			if (
				Number.isFinite(cLat) &&
				Number.isFinite(cLng) &&
				cLat >= -90 &&
				cLat <= 90 &&
				cLng >= -180 &&
				cLng <= 180
			) {
				lat = round5(cLat);
				lng = round5(cLng);
				if (projector) {
					const proj = projector.project(cLat, cLng);
					svgX = proj.x;
					svgY = proj.y;
				}
			}
		}

		samples.push({
			d: dRel,
			t: tRel,
			pace_s_per_km: paceSec,
			gap_s_per_km: gapSec,
			hr: hrVal,
			elev_m: elevVal,
			grade_pct: gradePct,
			cadence: cadVal,
			stride_m: strideVal,
			watts: wattsVal,
			temp_c: tempVal,
			moving: isMoving,
			lat,
			lng,
			svg_x: svgX,
			svg_y: svgY,
		});
	}

	return { samples, kmMarkers };
}

/**
 * Xây dựng chuỗi `km_series` theo từng km từ các luồng `distance`, `time`, `velocity_smooth`,
 * `heartrate`, `altitude`, `cadence`, `watts`, `grade_smooth`.
 */
export function buildKmSeriesFromStreams(params: {
	readonly sportType?: string;
	readonly distance?: readonly number[];
	readonly time?: readonly number[];
	readonly velocitySmooth?: readonly number[];
	readonly heartrate?: readonly (number | null)[];
	readonly altitude?: readonly number[];
	readonly cadence?: readonly (number | null)[];
	readonly watts?: readonly (number | null)[];
	readonly gradeSmooth?: readonly (number | null)[];
}): StreamKmPoint[] {
	const dist = params.distance;
	if (!dist || dist.length < 2) {
		return [];
	}

	const sportType = params.sportType ?? "Run";
	const isFoot = isFootSportType(sportType);
	const n = dist.length;
	const startDist = dist[0] ?? 0;
	const endDist = dist[n - 1] ?? 0;
	const totalDistM = endDist - startDist;
	if (totalDistM <= 0) {
		return [];
	}

	const time = params.time?.length === n ? params.time : undefined;
	const vel =
		params.velocitySmooth?.length === n ? params.velocitySmooth : undefined;
	const hr = params.heartrate?.length === n ? params.heartrate : undefined;
	const alt = params.altitude?.length === n ? params.altitude : undefined;
	const cad = params.cadence?.length === n ? params.cadence : undefined;
	const watts = params.watts?.length === n ? params.watts : undefined;
	const grade =
		params.gradeSmooth?.length === n ? params.gradeSmooth : undefined;

	const series: StreamKmPoint[] = [];
	const maxBuckets = Math.max(1, Math.ceil(totalDistM / METERS_PER_KM));

	for (let k = 1; k <= maxBuckets; k++) {
		const relLow = (k - 1) * METERS_PER_KM;
		const relHigh = Math.min(k * METERS_PER_KM, totalDistM);
		const segDistM = relHigh - relLow;
		// Bỏ đuôi lẻ < 100 m ở km cuối (trừ khi cả buổi chạy ngắn < 1 km)
		if (k > 1 && segDistM < 100) {
			break;
		}

		const absLow = startDist + relLow;
		const absHigh = startDist + relHigh;

		let hrSum = 0;
		let hrCount = 0;
		let altSum = 0;
		let altCount = 0;
		let firstAlt: number | null = null;
		let lastAlt: number | null = null;
		let velSum = 0;
		let velCount = 0;
		let cadSum = 0;
		let cadCount = 0;
		let wattsSum = 0;
		let wattsCount = 0;
		let gradeSum = 0;
		let gradeCount = 0;

		for (let i = 0; i < n; i++) {
			const dVal = dist[i] ?? 0;
			if (dVal < absLow || dVal > absHigh) continue;

			if (hr !== undefined) {
				const hrVal = hr[i];
				if (typeof hrVal === "number" && Number.isFinite(hrVal) && hrVal > 0) {
					hrSum += hrVal;
					hrCount += 1;
				}
			}
			if (alt !== undefined) {
				const altVal = alt[i];
				if (typeof altVal === "number" && Number.isFinite(altVal)) {
					altSum += altVal;
					altCount += 1;
					if (firstAlt === null) firstAlt = altVal;
					lastAlt = altVal;
				}
			}
			if (vel !== undefined) {
				const vVal = vel[i];
				if (typeof vVal === "number" && Number.isFinite(vVal) && vVal > 0) {
					velSum += vVal;
					velCount += 1;
				}
			}
			if (cad !== undefined) {
				const cNorm = normalizeDisplayCadence(cad[i], sportType);
				if (cNorm !== null) {
					cadSum += cNorm;
					cadCount += 1;
				}
			}
			if (watts !== undefined) {
				const wVal = watts[i];
				if (typeof wVal === "number" && Number.isFinite(wVal) && wVal >= 0) {
					wattsSum += wVal;
					wattsCount += 1;
				}
			}
			if (grade !== undefined) {
				const gVal = grade[i];
				if (typeof gVal === "number" && Number.isFinite(gVal)) {
					gradeSum += gVal;
					gradeCount += 1;
				}
			}
		}

		let paceSPerKm: number | null = null;
		let segSpeedMs: number | null = null;
		if (time !== undefined && segDistM > 0) {
			const t0 = interpolateTimeAtDistance(dist, time, absLow);
			const t1 = interpolateTimeAtDistance(dist, time, absHigh);
			const dt = Math.max(0, t1 - t0);
			paceSPerKm = Math.max(0, Math.round(dt / (segDistM / METERS_PER_KM)));
			if (dt > 0) segSpeedMs = segDistM / dt;
		} else if (velCount > 0) {
			const avgVel = velSum / velCount;
			if (avgVel > 0) {
				paceSPerKm = Math.max(0, Math.round(METERS_PER_KM / avgVel));
				segSpeedMs = avgVel;
			}
		}

		const elevDiffM =
			firstAlt !== null && lastAlt !== null ? round1(lastAlt - firstAlt) : null;
		const avgGradePct =
			gradeCount > 0
				? round1(gradeSum / gradeCount)
				: elevDiffM !== null && segDistM >= 100
					? round1((elevDiffM / segDistM) * 100)
					: null;
		const gapSPerKm = computeGapPaceSPerKm(segSpeedMs, avgGradePct, isFoot);

		series.push({
			km: k,
			pace_s_per_km: paceSPerKm,
			gap_s_per_km: gapSPerKm,
			hr: hrCount > 0 ? Math.max(0, Math.round(hrSum / hrCount)) : null,
			elev_m: altCount > 0 ? round1(altSum / altCount) : null,
			elev_diff_m: elevDiffM,
			grade_pct: avgGradePct,
			cadence: cadCount > 0 ? Math.round(cadSum / cadCount) : null,
			watts: wattsCount > 0 ? Math.round(wattsSum / wattsCount) : null,
		});
	}

	return series;
}

const NEAR_QUOTA_MESSAGE =
	"Strava API quota is currently near limit; please try again shortly";

/**
 * Router `/api/activities` (`T4.10`):
 * - `GET /:id` — Chi tiết hoạt động 3 tier (`member | owner | admin`)
 * - `GET /:id/streams` — Bản đồ chuẩn hoá SVG + chuỗi theo km lúc xem (chỉ `owner | admin`)
 */
export function createActivitiesRoutes(
	options: ActivitiesRouteOptions = {},
): Hono<AppEnvConfig> {
	const routes = new Hono<AppEnvConfig>();
	const nowFn = options.now ?? (() => Math.floor(Date.now() / 1000));
	const cacheTtlSec =
		options.streamsCacheTtlSec ?? STREAMS_MEMORY_CACHE_TTL_SEC;

	routes.use("*", async (c, next) => {
		c.header("Cache-Control", "private, no-store");
		await next();
	});
	routes.use("*", requireAuth);
	routes.use("*", requireConsent);

	routes.get(
		"/:id",
		validateRequest("query", activityDetailQuerySchema),
		async (c) => {
			const user = c.get("user");
			if (!user) {
				throw new AppError("UNAUTHENTICATED", 401, "Authentication required");
			}

			const activityId = parsePositiveActivityId(c.req.param("id"));
			const query = c.req.valid("query");
			const db = c.env.DB;
			const now = nowFn();

			const baseRow = await db
				.prepare(SELECT_ACTIVITY_ACCESS_BASE_SQL)
				.bind(activityId)
				.first<ActivityAccessBaseRow>();

			if (!baseRow) {
				throw new AppError("NOT_FOUND", 404, "Activity not found");
			}

			const tier: "admin" | "owner" | "member" =
				user.role === "admin"
					? "admin"
					: user.id === baseRow.user_id
						? "owner"
						: "member";

			// BR-16, docs/13 §8: Hoạt động only_me trả 404 với người khác để không lộ sự tồn tại
			if (baseRow.visibility === "only_me" && tier === "member") {
				throw new AppError("NOT_FOUND", 404, "Activity not found");
			}

			const isAdmin = tier === "admin";
			let selectedResult: ActivityResultWithEventRow | null = null;
			let selectedEvent: {
				readonly id: number;
				readonly slug: string;
				readonly timezone: string;
				readonly hasTeams: number;
			} | null = null;
			let selectedRules: Rules | null = null;
			let athleteTeamName: string | null = null;

			if (query.event !== undefined) {
				const evRow = await findEventByParam(db, query.event, isAdmin);
				if (!evRow) {
					throw new AppError("NOT_FOUND", 404, "Event not found");
				}
				let parsedRules: Rules;
				try {
					parsedRules = parseRules(evRow.rules_json);
				} catch {
					throw new AppError(
						"INTERNAL",
						500,
						"Activity event rules data is inconsistent",
					);
				}

				if (
					tier === "member" &&
					parsedRules.activity_log.visibility === "off"
				) {
					throw new AppError(
						"ACTIVITY_LOG_OFF",
						403,
						"Club activity log is disabled for this event",
					);
				}

				const resRow = await db
					.prepare(SELECT_ACTIVITY_RESULT_FOR_EVENT_SQL)
					.bind(evRow.id, activityId, now)
					.first<ActivityResultWithEventRow>();

				if (tier === "member" && !resRow) {
					throw new AppError("NOT_FOUND", 404, "Activity not found");
				}

				selectedResult = resRow ?? null;
				selectedEvent = {
					id: evRow.id,
					slug: evRow.slug,
					timezone: evRow.timezone,
					hasTeams: evRow.has_teams,
				};
				selectedRules = parsedRules;

				if (resRow) {
					athleteTeamName = resRow.team_name ?? null;
				} else if (evRow.has_teams === 1) {
					const teamLookup = await db
						.prepare(
							`SELECT t.name AS team_name
							 FROM event_participants ep
							 JOIN teams t ON t.id = ep.team_id AND t.event_id = ep.event_id
							 WHERE ep.event_id = ?1 AND ep.user_id = ?2`,
						)
						.bind(evRow.id, baseRow.user_id)
						.first<{ team_name: string }>();
					athleteTeamName = teamLookup?.team_name ?? null;
				}
			} else {
				const { results: candidateResults } = await db
					.prepare(SELECT_ACTIVITY_RESULTS_ACROSS_EVENTS_SQL)
					.bind(activityId, isAdmin ? 1 : 0, now)
					.all<ActivityResultWithEventRow>();

				if (tier === "member") {
					if (candidateResults.length === 0) {
						throw new AppError("NOT_FOUND", 404, "Activity not found");
					}

					let foundOpen = false;
					for (const cand of candidateResults) {
						let candRules: Rules;
						try {
							candRules = parseRules(cand.rules_json);
						} catch {
							throw new AppError(
								"INTERNAL",
								500,
								"Activity event rules data is inconsistent",
							);
						}
						if (candRules.activity_log.visibility !== "off") {
							selectedResult = cand;
							selectedEvent = {
								id: cand.event_id,
								slug: cand.event_slug,
								timezone: cand.event_timezone,
								hasTeams: cand.event_has_teams,
							};
							selectedRules = candRules;
							athleteTeamName = cand.team_name ?? null;
							foundOpen = true;
							break;
						}
					}

					if (!foundOpen) {
						throw new AppError(
							"ACTIVITY_LOG_OFF",
							403,
							"Club activity log is disabled for this event",
						);
					}
				} else if (candidateResults.length > 0) {
					const latest = candidateResults[0];
					if (latest) {
						let latestRules: Rules;
						try {
							latestRules = parseRules(latest.rules_json);
						} catch {
							throw new AppError(
								"INTERNAL",
								500,
								"Activity event rules data is inconsistent",
							);
						}
						selectedResult = latest;
						selectedEvent = {
							id: latest.event_id,
							slug: latest.event_slug,
							timezone: latest.event_timezone,
							hasTeams: latest.event_has_teams,
						};
						selectedRules = latestRules;
						athleteTeamName = latest.team_name ?? null;
					}
				}
			}

			const athlete = {
				id: baseRow.user_id,
				name: baseRow.owner_name,
				avatar_url: baseRow.owner_avatar_url,
				team: athleteTeamName,
			};

			if (tier === "member") {
				const memberRow = await db
					.prepare(SELECT_ACTIVITY_MEMBER_COLS_SQL)
					.bind(activityId)
					.first<MemberActivityDetailDbRow>();
				if (!memberRow || !selectedRules) {
					throw new AppError("NOT_FOUND", 404, "Activity not found");
				}

				const basisTimeS =
					selectedRules.pace_basis === "elapsed_time"
						? memberRow.elapsed_time_s
						: memberRow.moving_time_s;
				const avgPace =
					memberRow.distance_m > 0
						? Math.max(
								0,
								Math.round(basisTimeS / (memberRow.distance_m / METERS_PER_KM)),
							)
						: null;

				const localDateStr =
					selectedResult?.local_date ??
					epochToZonedIsoDate(
						memberRow.start_at,
						selectedEvent?.timezone ?? c.env.DEFAULT_TZ,
					);

				const isBlocked = selectedResult?.is_blocked === 1;
				const memberStatus = selectedResult
					? isBlocked
						? "rejected"
						: selectedResult.final_status === "review"
							? "processing"
							: selectedResult.final_status
					: null;

				const payload: ActivityMemberDetail = {
					tier: "member",
					id: activityId,
					event_id: selectedEvent?.id ?? null,
					event_slug: selectedEvent?.slug ?? null,
					athlete,
					date: localDateStr,
					sport: memberRow.sport_type,
					distance_km: selectedResult
						? round3(selectedResult.distance_km)
						: round3(memberRow.distance_m / METERS_PER_KM),
					moving_time_s: memberRow.moving_time_s,
					avg_pace_s_per_km: avgPace,
					...(selectedRules.activity_log.visibility === "full"
						? { splits: parseMemberSplitsJson(memberRow.splits_json) }
						: {}),
					result:
						selectedResult && memberStatus
							? {
									status: memberStatus,
									counted_km: isBlocked ? 0 : round3(selectedResult.counted_km),
									multiplier: round3(selectedResult.multiplier),
									points_km: isBlocked ? 0 : round3(selectedResult.points_km),
								}
							: null,
				};

				const validated: ActivityDetailResponse =
					activityDetailResponseSchema.parse(
						activityMemberSchema.parse(payload),
					);
				return c.json(validated);
			}

			if (tier === "owner") {
				const ownerRow = await db
					.prepare(SELECT_ACTIVITY_OWNER_COLS_SQL)
					.bind(activityId)
					.first<OwnerActivityDetailDbRow>();
				if (!ownerRow) {
					throw new AppError("NOT_FOUND", 404, "Activity not found");
				}

				const paceBasis = selectedRules?.pace_basis ?? "moving_time";
				const basisTimeS =
					paceBasis === "elapsed_time"
						? ownerRow.elapsed_time_s
						: ownerRow.moving_time_s;
				const avgPace =
					ownerRow.distance_m > 0
						? Math.max(
								0,
								Math.round(basisTimeS / (ownerRow.distance_m / METERS_PER_KM)),
							)
						: null;

				const localDateStr =
					selectedResult?.local_date ??
					epochToZonedIsoDate(
						ownerRow.start_at,
						selectedEvent?.timezone ?? c.env.DEFAULT_TZ,
					);

				const { ownerTimeline } = await buildActivityTimeline(db, {
					activityId,
					firstSeenAt: ownerRow.first_seen_at,
					evaluatedAt: selectedResult?.evaluated_at ?? null,
					autoStatus: selectedResult?.auto_status ?? null,
					eventId: selectedEvent?.id ?? null,
				});

				const ownerExtra = computeOwnerTelemetryFields(ownerRow);

				const payload: ActivityOwnerDetail = {
					tier: "owner",
					id: activityId,
					event_id: selectedEvent?.id ?? null,
					event_slug: selectedEvent?.slug ?? null,
					athlete,
					name: ownerRow.name ?? null,
					date: localDateStr,
					start_time: ownerRow.start_at,
					sport: ownerRow.sport_type,
					is_private: baseRow.visibility === "only_me",
					device_name: ownerRow.device_name ?? null,
					distance_km: selectedResult
						? round3(selectedResult.distance_km)
						: round3(ownerRow.distance_m / METERS_PER_KM),
					moving_time_s: ownerRow.moving_time_s,
					elapsed_time_s: ownerRow.elapsed_time_s,
					avg_pace_s_per_km: avgPace,
					max_pace_s_per_km: ownerExtra.max_pace_s_per_km,
					elapsed_pace_s_per_km: ownerExtra.elapsed_pace_s_per_km,
					elev_gain_m: ownerRow.elev_gain_m ?? null,
					elev_high_m: ownerExtra.elev_high_m,
					elev_low_m: ownerExtra.elev_low_m,
					avg_hr: ownerRow.avg_hr ?? null,
					max_hr: ownerRow.max_hr ?? null,
					avg_cadence: ownerExtra.avg_cadence,
					avg_stride_m: ownerExtra.avg_stride_m,
					avg_watts: ownerExtra.avg_watts,
					max_watts: ownerExtra.max_watts,
					weighted_avg_watts: ownerExtra.weighted_avg_watts,
					device_watts: ownerExtra.device_watts,
					kilojoules: ownerExtra.kilojoules,
					calories: ownerExtra.calories,
					splits: ownerExtra.splits,
					laps: ownerExtra.laps,
					best_efforts: ownerExtra.best_efforts,
					strava_url: `https://www.strava.com/activities/${activityId}`,
					result:
						selectedResult && selectedRules
							? {
									auto_status: selectedResult.auto_status,
									final_status: selectedResult.final_status,
									counted_km: round3(selectedResult.counted_km),
									multiplier: round3(selectedResult.multiplier),
									points_km: round3(selectedResult.points_km),
									reasons: mapActivityReasonsForDisplay(
										selectedResult.reasons_json,
										selectedResult,
										selectedRules,
									),
									override_reason: selectedResult.override_reason ?? null,
								}
							: null,
					timeline: ownerTimeline,
				};

				const validated: ActivityDetailResponse =
					activityDetailResponseSchema.parse(
						activityOwnerSchema.parse(payload),
					);
				return c.json(validated);
			}

			// Tier `admin`
			const adminRow = await db
				.prepare(SELECT_ACTIVITY_ADMIN_COLS_SQL)
				.bind(activityId)
				.first<AdminActivityDetailDbRow>();
			if (!adminRow) {
				throw new AppError("NOT_FOUND", 404, "Activity not found");
			}

			const { adminTimeline } = await buildActivityTimeline(db, {
				activityId,
				firstSeenAt: adminRow.first_seen_at,
				evaluatedAt: selectedResult?.evaluated_at ?? null,
				autoStatus: selectedResult?.auto_status ?? null,
				eventId: selectedEvent?.id ?? null,
			});

			const hasPrivateOwnerData =
				baseRow.visibility === "only_me" ||
				adminRow.avg_hr !== null ||
				adminRow.splits_json !== null ||
				adminRow.laps_json !== null ||
				adminRow.best_efforts_json !== null;

			if (user.id !== baseRow.user_id && hasPrivateOwnerData) {
				await prepareAuditInsert(db, {
					eventId: selectedEvent?.id ?? null,
					actor: { id: user.id, role: "admin" },
					action: "view_private_activity",
					targetType: "activity",
					targetId: activityId,
					reason: null,
					result: "detail",
					payload: { owner_user_id: baseRow.user_id },
					nowSec: now,
				}).run();
			}

			const paceBasis = selectedRules?.pace_basis ?? "moving_time";
			const basisTimeS =
				paceBasis === "elapsed_time"
					? adminRow.elapsed_time_s
					: adminRow.moving_time_s;
			const avgPace =
				adminRow.distance_m > 0
					? Math.max(
							0,
							Math.round(basisTimeS / (adminRow.distance_m / METERS_PER_KM)),
						)
					: null;

			const localDateStr =
				selectedResult?.local_date ??
				epochToZonedIsoDate(
					adminRow.start_at,
					selectedEvent?.timezone ?? c.env.DEFAULT_TZ,
				);

			const adminExtra = computeOwnerTelemetryFields(adminRow);

			const payload: ActivityAdminDetail = {
				tier: "admin",
				id: activityId,
				event_id: selectedEvent?.id ?? null,
				event_slug: selectedEvent?.slug ?? null,
				athlete,
				name: adminRow.name ?? null,
				date: localDateStr,
				start_time: adminRow.start_at,
				sport: adminRow.sport_type,
				is_private: baseRow.visibility === "only_me",
				device_name: adminRow.device_name ?? null,
				gear_id: adminRow.gear_id ?? null,
				distance_km: selectedResult
					? round3(selectedResult.distance_km)
					: round3(adminRow.distance_m / METERS_PER_KM),
				moving_time_s: adminRow.moving_time_s,
				elapsed_time_s: adminRow.elapsed_time_s,
				stopped_time_s: Math.max(
					0,
					adminRow.elapsed_time_s - adminRow.moving_time_s,
				),
				avg_pace_s_per_km: avgPace,
				max_pace_s_per_km: adminExtra.max_pace_s_per_km,
				elapsed_pace_s_per_km: adminExtra.elapsed_pace_s_per_km,
				elev_gain_m: adminRow.elev_gain_m ?? null,
				elev_high_m: adminExtra.elev_high_m,
				elev_low_m: adminExtra.elev_low_m,
				avg_hr: adminRow.avg_hr ?? null,
				max_hr: adminRow.max_hr ?? null,
				avg_cadence: adminExtra.avg_cadence,
				avg_stride_m: adminExtra.avg_stride_m,
				avg_watts: adminExtra.avg_watts,
				max_watts: adminExtra.max_watts,
				weighted_avg_watts: adminExtra.weighted_avg_watts,
				device_watts: adminExtra.device_watts,
				kilojoules: adminExtra.kilojoules,
				calories: adminExtra.calories,
				splits: adminExtra.splits,
				laps: adminExtra.laps,
				best_efforts: adminExtra.best_efforts,
				strava_url: `https://www.strava.com/activities/${activityId}`,
				risk_score: selectedResult?.risk_score ?? 0,
				metrics: parseMetricsJson(adminRow.metrics_json),
				hashes: {
					polyline_hash: adminRow.polyline_hash ?? null,
					stream_hash: adminRow.stream_hash ?? null,
				},
				result:
					selectedResult && selectedRules
						? {
								auto_status: selectedResult.auto_status,
								final_status: selectedResult.final_status,
								override_status: selectedResult.override_status ?? null,
								counted_km: round3(selectedResult.counted_km),
								multiplier: round3(selectedResult.multiplier),
								points_km: round3(selectedResult.points_km),
								reasons: mapActivityReasonsForDisplay(
									selectedResult.reasons_json,
									selectedResult,
									selectedRules,
								),
								override_reason: selectedResult.override_reason ?? null,
							}
						: null,
				timeline: adminTimeline,
			};

			const validated: ActivityDetailResponse =
				activityDetailResponseSchema.parse(activityAdminSchema.parse(payload));
			return c.json(validated);
		},
	);

	routes.get("/:id/streams", async (c) => {
		const user = c.get("user");
		if (!user) {
			throw new AppError("UNAUTHENTICATED", 401, "Authentication required");
		}

		const activityId = parsePositiveActivityId(c.req.param("id"));
		const db = c.env.DB;
		const now = nowFn();

		const baseRow = await db
			.prepare(SELECT_ACTIVITY_ACCESS_BASE_SQL)
			.bind(activityId)
			.first<ActivityAccessBaseRow>();

		if (!baseRow) {
			throw new AppError("NOT_FOUND", 404, "Activity not found");
		}

		if (user.id !== baseRow.user_id && user.role !== "admin") {
			throw new AppError(
				"FORBIDDEN",
				403,
				"Only the activity owner or an admin can view activity streams",
			);
		}

		try {
			await enforceUserRateLimit(db, {
				userId: user.id,
				scope: ACTIVITY_STREAMS_RATE_LIMIT_SCOPE,
				maxPerMinute:
					options.streamsMaxPerMinute ?? ACTIVITY_STREAMS_RATE_LIMIT_PER_MIN,
				nowSec: now,
			});
		} catch (err) {
			if (err instanceof RateLimitError) {
				c.header("Retry-After", String(err.retryAfterSec));
			}
			throw err;
		}

		const recordAdminStreamsAuditIfNeeded = async () => {
			if (user.role === "admin" && user.id !== baseRow.user_id) {
				const latestEv = await db
					.prepare(
						`SELECT ar.event_id
						 FROM events e
						 CROSS JOIN activity_results ar ON ar.event_id = e.id AND ar.activity_id = ?1
						 ORDER BY ar.evaluated_at DESC, ar.event_id DESC
						 LIMIT 1`,
					)
					.bind(activityId)
					.first<{ event_id: number }>();

				await prepareAuditInsert(db, {
					eventId: latestEv?.event_id ?? null,
					actor: { id: user.id, role: "admin" },
					action: "view_private_activity",
					targetType: "activity",
					targetId: activityId,
					reason: null,
					result: "streams",
					payload: { owner_user_id: baseRow.user_id },
					nowSec: now,
				}).run();
			}
		};

		const cachedEntry = getCachedStreams(activityId, now);
		if (cachedEntry !== null) {
			await recordAdminStreamsAuditIfNeeded();
			const cachedPayload: ActivityStreamsResponse =
				activityStreamsResponseSchema.parse({
					...cachedEntry,
					cached: true,
				});
			return c.json(cachedPayload);
		}

		const appRateLimitState = await readAppStateValue<unknown>(
			db,
			APP_STATE_STRAVA_RATE_LIMIT_KEY,
		);
		if (
			appRateLimitState !== null &&
			isNearLimit(toRateLimitInfo(appRateLimitState.value))
		) {
			throw new AppError("UPSTREAM_ERROR", 503, NEAR_QUOTA_MESSAGE);
		}

		const client = new StravaClient({
			db,
			clientId: c.env.STRAVA_CLIENT_ID,
			clientSecret: c.env.STRAVA_CLIENT_SECRET,
			tokenEncKey: c.env.TOKEN_ENC_KEY,
			fetch: options.stravaFetch,
			now: () => now,
		});

		let rawStreamsData: unknown;
		try {
			const res = await client.request(
				baseRow.user_id,
				`/activities/${activityId}/streams`,
				{
					query: {
						keys: VIEW_STRAVA_STREAM_KEYS,
						key_by_type: true,
					},
				},
			);
			await recordStravaRateLimitState(db, res.rateLimit, now);
			rawStreamsData = res.data;
		} catch (err) {
			if (err instanceof StravaReauthRequiredError) {
				throw new AppError("NOT_FOUND", 404, "Activity streams unavailable");
			}
			if (err instanceof RateLimitedError) {
				await recordStravaRateLimitState(db, err.rateLimit, now);
				throw new AppError("UPSTREAM_ERROR", 503, NEAR_QUOTA_MESSAGE);
			}
			if (err instanceof StravaApiError) {
				await recordStravaRateLimitState(db, err.rateLimit, now);
				if (err.upstreamStatus === 404) {
					throw new AppError("NOT_FOUND", 404, "Activity streams not found");
				}
				if (isNearLimit(err.rateLimit)) {
					throw new AppError("UPSTREAM_ERROR", 503, NEAR_QUOTA_MESSAGE);
				}
			}
			throw err;
		}

		let parsedStreams: ReturnType<typeof parseStravaStreamsResponse>;
		try {
			parsedStreams = parseStravaStreamsResponse(rawStreamsData);
		} catch {
			throw new AppError(
				"UPSTREAM_ERROR",
				502,
				"Strava returned malformed activity streams",
			);
		}

		const track = downsampleLatLngTrack(parsedStreams.latlng?.data);
		const points = normalizeLatLngToSvgPoints(parsedStreams.latlng?.data);
		const kmSeries = buildKmSeriesFromStreams({
			sportType: baseRow.sport_type,
			distance: parsedStreams.distance?.data,
			time: parsedStreams.time?.data,
			velocitySmooth: parsedStreams.velocity_smooth?.data,
			heartrate: parsedStreams.heartrate?.data,
			altitude: parsedStreams.altitude?.data,
			cadence: parsedStreams.cadence?.data,
			watts: parsedStreams.watts?.data,
			gradeSmooth: parsedStreams.grade_smooth?.data,
		});
		const { samples, kmMarkers } = buildTelemetrySamplesAndMarkers({
			sportType: baseRow.sport_type,
			distance: parsedStreams.distance?.data,
			time: parsedStreams.time?.data,
			velocitySmooth: parsedStreams.velocity_smooth?.data,
			heartrate: parsedStreams.heartrate?.data,
			altitude: parsedStreams.altitude?.data,
			cadence: parsedStreams.cadence?.data,
			watts: parsedStreams.watts?.data,
			gradeSmooth: parsedStreams.grade_smooth?.data,
			temp: parsedStreams.temp?.data,
			moving: parsedStreams.moving?.data,
			latlng: parsedStreams.latlng?.data,
		});
		const hrZones = buildHrZonesFromStreams({
			time: parsedStreams.time?.data,
			heartrate: parsedStreams.heartrate?.data,
			maxHrHint: baseRow.max_hr,
		});
		const paceZones = buildPaceZonesFromStreams({
			time: parsedStreams.time?.data,
			velocitySmooth: parsedStreams.velocity_smooth?.data,
			moving: parsedStreams.moving?.data,
			avgSpeedHint: baseRow.average_speed,
			isFootSport: isFootSportType(baseRow.sport_type),
		});

		const baseData: Omit<ActivityStreamsResponse, "cached"> = {
			activity_id: activityId,
			track,
			points,
			km_markers: kmMarkers,
			km_series: kmSeries,
			samples,
			hr_zones: hrZones,
			pace_zones: paceZones,
		};

		setCachedStreams(activityId, baseData, now, cacheTtlSec);
		await recordAdminStreamsAuditIfNeeded();

		const freshPayload: ActivityStreamsResponse =
			activityStreamsResponseSchema.parse({
				...baseData,
				cached: false,
			});

		return c.json(freshPayload);
	});

	return routes;
}
