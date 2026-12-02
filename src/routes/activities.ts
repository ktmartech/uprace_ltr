import {
	type ActivityAdminDetail,
	type ActivityAdminTimelineItem,
	type ActivityDetailResponse,
	type ActivityMemberDetail,
	type ActivityOwnerDetail,
	type ActivityOwnerTimelineItem,
	type ActivitySplitItem,
	type ActivityStreamsResponse,
	activityAdminSchema,
	activityDetailResponseSchema,
	activityMemberSchema,
	activityOwnerSchema,
	activitySplitItemSchema,
	activityStreamsResponseSchema,
	type StreamKmPoint,
	type StreamSvgPoint,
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
import { parseStravaStreamsResponse } from "../strava/streams";
import { mapActivityReasonsForDisplay } from "./event-activities";

export const ACTIVITY_STREAMS_RATE_LIMIT_SCOPE = "activity_streams";
export const ACTIVITY_STREAMS_RATE_LIMIT_PER_MIN = 10;
export const STREAMS_MEMORY_CACHE_TTL_SEC = 300;
export const STREAMS_MEMORY_CACHE_MAX_ENTRIES = 100;
export const VIEW_STRAVA_STREAM_KEYS =
	"distance,time,velocity_smooth,heartrate,altitude,latlng";
export const MAX_SVG_STREAM_POINTS = 200;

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
	elev_gain_m: number | null;
	avg_hr: number | null;
	max_hr: number | null;
	avg_cadence: number | null;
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
	elev_gain_m,
	avg_hr,
	max_hr,
	avg_cadence,
	splits_json,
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
	elev_gain_m,
	avg_hr,
	max_hr,
	avg_cadence,
	splits_json,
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

function parseSplitsJson(splitsJson: string | null): ActivitySplitItem[] {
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
		const parsed = activitySplitItemSchema.safeParse(item);
		if (parsed.success) {
			out.push(parsed.data);
		}
	}
	return out;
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

/**
 * Chuẩn hoá luồng `latlng` sang hệ toạ độ SVG `[0..100] × [0..100]`:
 * - Giữ nguyên tỷ lệ khung hình thực tế (hiệu chỉnh `cos(lat)` cho kinh độ).
 * - Lật trục `y` để hướng Bắc nằm ở trên (`y` nhỏ hơn).
 * - Giảm mẫu tối đa `maxPoints` điểm (luôn giữ điểm đầu & điểm cuối).
 * - Không bao giờ giữ hay trả kinh độ/vĩ độ thật.
 */
export function normalizeLatLngToSvgPoints(
	latlng: readonly (readonly [number, number])[] | undefined,
	maxPoints = MAX_SVG_STREAM_POINTS,
): StreamSvgPoint[] {
	if (!latlng || latlng.length < 2) {
		return [];
	}

	const valid: [number, number][] = [];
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
		valid.push([lat, lng]);
	}

	if (valid.length < 2) {
		return [];
	}

	let sampled: [number, number][];
	if (valid.length <= maxPoints) {
		sampled = valid;
	} else {
		sampled = [];
		const lastIdx = valid.length - 1;
		for (let i = 0; i < maxPoints; i++) {
			const idx = Math.round((i * lastIdx) / (maxPoints - 1));
			const pt = valid[idx];
			if (pt) {
				sampled.push(pt);
			}
		}
	}

	let minLat = Infinity;
	let maxLat = -Infinity;
	let minLng = Infinity;
	let maxLng = -Infinity;

	for (const [lat, lng] of sampled) {
		if (lat < minLat) minLat = lat;
		if (lat > maxLat) maxLat = lat;
		if (lng < minLng) minLng = lng;
		if (lng > maxLng) maxLng = lng;
	}

	const midLatRad = ((minLat + maxLat) / 2) * (Math.PI / 180);
	const cosLat = Math.max(0.01, Math.cos(midLatRad));
	const width = (maxLng - minLng) * cosLat;
	const height = maxLat - minLat;
	const span = Math.max(width, height);

	if (span <= 0 || !Number.isFinite(span)) {
		return sampled.map(() => ({ x: 50, y: 50 }));
	}

	const scale = 100 / span;
	const offsetX = (100 - width * scale) / 2;
	const offsetY = (100 - height * scale) / 2;

	return sampled.map(([lat, lng]) => {
		const rawX = offsetX + (lng - minLng) * cosLat * scale;
		const rawY = 100 - (offsetY + (lat - minLat) * scale);
		return {
			x: Math.min(100, Math.max(0, round2(rawX))),
			y: Math.min(100, Math.max(0, round2(rawY))),
		};
	});
}

function interpolateTimeAtDistance(
	dist: readonly number[],
	time: readonly number[],
	targetDist: number,
): number {
	const n = dist.length;
	if (n === 0) return 0;
	const firstD = dist[0] ?? 0;
	const firstT = time[0] ?? 0;
	if (targetDist <= firstD) return firstT;

	const lastD = dist[n - 1] ?? 0;
	const lastT = time[n - 1] ?? 0;
	if (targetDist >= lastD) return lastT;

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
	const t0 = time[lo] ?? 0;
	const t1 = time[hi] ?? t0;
	const span = d1 - d0;
	if (span <= 0) return t0;
	const frac = Math.min(1, Math.max(0, (targetDist - d0) / span));
	return t0 + frac * (t1 - t0);
}

/**
 * Xây dựng chuỗi `km_series` theo từng km từ các luồng `distance`, `time`, `velocity_smooth`, `heartrate`, `altitude`.
 */
export function buildKmSeriesFromStreams(params: {
	readonly distance?: readonly number[];
	readonly time?: readonly number[];
	readonly velocitySmooth?: readonly number[];
	readonly heartrate?: readonly (number | null)[];
	readonly altitude?: readonly number[];
}): StreamKmPoint[] {
	const dist = params.distance;
	if (!dist || dist.length < 2) {
		return [];
	}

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
		let velSum = 0;
		let velCount = 0;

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
				}
			}
			if (vel !== undefined) {
				const vVal = vel[i];
				if (typeof vVal === "number" && Number.isFinite(vVal) && vVal > 0) {
					velSum += vVal;
					velCount += 1;
				}
			}
		}

		let paceSPerKm: number | null = null;
		if (time !== undefined && segDistM > 0) {
			const t0 = interpolateTimeAtDistance(dist, time, absLow);
			const t1 = interpolateTimeAtDistance(dist, time, absHigh);
			const dt = Math.max(0, t1 - t0);
			paceSPerKm = Math.max(0, Math.round(dt / (segDistM / METERS_PER_KM)));
		} else if (velCount > 0) {
			const avgVel = velSum / velCount;
			if (avgVel > 0) {
				paceSPerKm = Math.max(0, Math.round(METERS_PER_KM / avgVel));
			}
		}

		series.push({
			km: k,
			pace_s_per_km: paceSPerKm,
			hr: hrCount > 0 ? Math.max(0, Math.round(hrSum / hrCount)) : null,
			elev_m: altCount > 0 ? round1(altSum / altCount) : null,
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
						? { splits: parseSplitsJson(memberRow.splits_json) }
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
					elev_gain_m: ownerRow.elev_gain_m ?? null,
					avg_hr: ownerRow.avg_hr ?? null,
					max_hr: ownerRow.max_hr ?? null,
					avg_cadence: ownerRow.avg_cadence ?? null,
					splits: parseSplitsJson(ownerRow.splits_json),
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
				adminRow.splits_json !== null;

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
				elev_gain_m: adminRow.elev_gain_m ?? null,
				avg_hr: adminRow.avg_hr ?? null,
				max_hr: adminRow.max_hr ?? null,
				avg_cadence: adminRow.avg_cadence ?? null,
				splits: parseSplitsJson(adminRow.splits_json),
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

		const points = normalizeLatLngToSvgPoints(parsedStreams.latlng?.data);
		const kmSeries = buildKmSeriesFromStreams({
			distance: parsedStreams.distance?.data,
			time: parsedStreams.time?.data,
			velocitySmooth: parsedStreams.velocity_smooth?.data,
			heartrate: parsedStreams.heartrate?.data,
			altitude: parsedStreams.altitude?.data,
		});

		const baseData: Omit<ActivityStreamsResponse, "cached"> = {
			activity_id: activityId,
			points,
			km_series: kmSeries,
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
