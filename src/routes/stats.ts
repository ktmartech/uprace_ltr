import { AppError } from "@shared/errors";
import type { EventStatus } from "@shared/events";
import {
	type EventStatsResponse,
	eventStatsSchema,
	type OverviewDayKm,
	type OverviewResponse,
	type OverviewTopEvent,
	overviewSchema,
} from "@shared/stats";
import { epochToZonedIsoDate } from "@shared/time";
import { Hono } from "hono";
import { requireAuth } from "../auth/session";
import type { AppEnvConfig } from "../middleware/common";
import { requireConsent } from "../middleware/consent";

export const STATS_OVERVIEW_CACHE_BASE_URL =
	"https://cache.internal/api/stats/overview";
export const STATS_OVERVIEW_CACHE_TTL_SEC = 60;
const OVERVIEW_WINDOW_DAYS = 14;
const TOP_EVENTS_LIMIT = 6;
const CACHED_AT_HEADER = "X-Overview-Cached-At";

export interface StatsRouteOptions {
	/** Thời gian hiện tại (epoch giây); mặc định `Math.floor(Date.now() / 1000)`. */
	now?: () => number;
	/** Hậu tố khoá cache để cô lập từng ca kiểm thử nếu cần. */
	cacheKeySuffix?: string;
	/** TTL cache (giây); mặc định `60`. */
	ttlSec?: number;
}

export function buildStatsOverviewCacheUrl(cacheKeySuffix?: string): string {
	if (!cacheKeySuffix) {
		return STATS_OVERVIEW_CACHE_BASE_URL;
	}
	return `${STATS_OVERVIEW_CACHE_BASE_URL}?k=${encodeURIComponent(cacheKeySuffix)}`;
}

export async function purgeStatsOverviewCache(
	cacheKeySuffix?: string,
): Promise<boolean> {
	const cache = (caches as unknown as { default?: Cache }).default;
	if (!cache) return false;
	const req = new Request(buildStatsOverviewCacheUrl(cacheKeySuffix), {
		method: "GET",
	});
	return cache.delete(req);
}

interface OverviewEventKmDbRow {
	id: number;
	slug: string;
	name: string;
	status: EventStatus;
	start_at: number;
	raw_total_km: number;
}

interface OverviewParticipationDbRow {
	participations: number;
	unique_athletes: number;
}

interface OverviewActivitiesDbRow {
	activities: number;
	valid_activities: number;
}

interface OverviewDailyKmDbRow {
	date: string;
	km: number;
}

export const OVERVIEW_EVENTS_KM_SQL = `SELECT
	e.id,
	e.slug,
	e.name,
	e.status,
	e.start_at,
	COALESCE(SUM(
		CASE
			WHEN ues.user_id IS NOT NULL
				AND u.id IS NOT NULL
				AND ues.blocked = 0
				AND (e.status = 'finalized' OR (u.status != 'revoked' AND u.strava_athlete_hash IS NULL))
				AND (e.status = 'finalized' OR NOT EXISTS (
					SELECT 1
					FROM user_blocks ub
					WHERE ub.user_id = ues.user_id
						AND ub.status = 'active'
						AND (ub.event_id = ues.event_id OR ub.event_id IS NULL)
						AND (ub.expires_at IS NULL OR ub.expires_at > ?1)
				))
			THEN ues.total_km
			ELSE 0
		END
	), 0) AS raw_total_km
FROM events e
LEFT JOIN user_event_stats ues ON ues.event_id = e.id
LEFT JOIN users u ON u.id = ues.user_id
WHERE e.published = 1
	AND e.blocked_at IS NULL
	AND e.status != 'draft'
GROUP BY e.id
ORDER BY raw_total_km DESC, e.start_at DESC, e.id ASC`;

export const OVERVIEW_PARTICIPATIONS_SQL = `SELECT
	COUNT(*) AS participations,
	COUNT(DISTINCT ep.user_id) AS unique_athletes
FROM events e
CROSS JOIN event_participants ep ON ep.event_id = e.id
JOIN users u ON u.id = ep.user_id
WHERE e.published = 1
	AND e.blocked_at IS NULL
	AND e.status != 'draft'
	AND (e.status = 'finalized' OR (u.status != 'revoked' AND u.strava_athlete_hash IS NULL))`;

export const OVERVIEW_ACTIVITIES_SQL = `SELECT
	COUNT(*) AS activities,
	COALESCE(SUM(
		CASE
			WHEN ar.final_status = 'valid'
				AND COALESCE(ues.blocked, 0) = 0
				AND (e.status = 'finalized' OR NOT EXISTS (
					SELECT 1
					FROM user_blocks ub
					WHERE ub.user_id = ar.user_id
						AND ub.status = 'active'
						AND (ub.event_id = ar.event_id OR ub.event_id IS NULL)
						AND (ub.expires_at IS NULL OR ub.expires_at > ?1)
				))
			THEN 1
			ELSE 0
		END
	), 0) AS valid_activities
FROM events e
CROSS JOIN activity_results ar ON ar.event_id = e.id
JOIN activities a ON a.id = ar.activity_id
JOIN users u ON u.id = ar.user_id
LEFT JOIN user_event_stats ues ON ues.event_id = ar.event_id AND ues.user_id = ar.user_id
WHERE e.published = 1
	AND e.blocked_at IS NULL
	AND e.status != 'draft'
	AND a.deleted_at IS NULL
	AND (e.status = 'finalized' OR (u.status != 'revoked' AND u.strava_athlete_hash IS NULL))`;

export const OVERVIEW_DAILY_14D_SQL = `SELECT
	ar.local_date AS date,
	COALESCE(SUM(ar.distance_km), 0) AS km
FROM events e
CROSS JOIN activity_results ar INDEXED BY idx_results_event_date ON ar.event_id = e.id
JOIN activities a ON a.id = ar.activity_id
JOIN users u ON u.id = ar.user_id
LEFT JOIN user_event_stats ues ON ues.event_id = ar.event_id AND ues.user_id = ar.user_id
WHERE e.published = 1
	AND e.blocked_at IS NULL
	AND e.status != 'draft'
	AND ar.local_date >= ?1
	AND ar.local_date <= ?2
	AND ar.final_status = 'valid'
	AND a.deleted_at IS NULL
	AND (e.status = 'finalized' OR (u.status != 'revoked' AND u.strava_athlete_hash IS NULL))
	AND COALESCE(ues.blocked, 0) = 0
	AND (e.status = 'finalized' OR NOT EXISTS (
		SELECT 1
		FROM user_blocks ub
		WHERE ub.user_id = ar.user_id
			AND ub.status = 'active'
			AND (ub.event_id = ar.event_id OR ub.event_id IS NULL)
			AND (ub.expires_at IS NULL OR ub.expires_at > ?3)
	))
GROUP BY ar.local_date`;

function shiftIsoDate(isoDate: string, deltaDays: number): string {
	const parts = isoDate.split("-");
	const year = Number(parts[0]);
	const month = Number(parts[1]);
	const day = Number(parts[2]);
	const utcMs = Date.UTC(year, month - 1, day + deltaDays);
	return new Date(utcMs).toISOString().slice(0, 10);
}

function isIsoDateSunday(isoDate: string): boolean {
	const parts = isoDate.split("-");
	const year = Number(parts[0]);
	const month = Number(parts[1]);
	const day = Number(parts[2]);
	return new Date(Date.UTC(year, month - 1, day)).getUTCDay() === 0;
}

function build14DayWindow(todayIsoDate: string): string[] {
	const dates: string[] = [];
	for (let offset = -(OVERVIEW_WINDOW_DAYS - 1); offset <= 0; offset++) {
		dates.push(shiftIsoDate(todayIsoDate, offset));
	}
	return dates;
}

function round4(value: number): number {
	const rounded = Math.round((value + Number.EPSILON) * 10_000) / 10_000;
	return rounded === 0 ? 0 : rounded;
}

export async function computeStatsOverviewFromD1(
	db: D1Database,
	params: {
		readonly nowSec: number;
		readonly defaultTz: string;
	},
): Promise<OverviewResponse> {
	const todayIso = epochToZonedIsoDate(params.nowSec, params.defaultTz);
	const windowDates = build14DayWindow(todayIso);
	const windowStart = windowDates[0] ?? todayIso;
	const windowEnd = windowDates[windowDates.length - 1] ?? todayIso;

	const [eventsRes, partRes, actRes, dailyRes] = await db.batch([
		db.prepare(OVERVIEW_EVENTS_KM_SQL).bind(params.nowSec),
		db.prepare(OVERVIEW_PARTICIPATIONS_SQL),
		db.prepare(OVERVIEW_ACTIVITIES_SQL).bind(params.nowSec),
		db
			.prepare(OVERVIEW_DAILY_14D_SQL)
			.bind(windowStart, windowEnd, params.nowSec),
	]);

	const eventRows = (eventsRes?.results ?? []) as OverviewEventKmDbRow[];
	const partRow = (partRes?.results[0] ??
		null) as OverviewParticipationDbRow | null;
	const actRow = (actRes?.results[0] ?? null) as OverviewActivitiesDbRow | null;
	const dailyRows = (dailyRes?.results ?? []) as OverviewDailyKmDbRow[];

	let live = 0;
	let upcoming = 0;
	let grace = 0;
	let ended = 0;
	let rawClubTotalKm = 0;

	for (const ev of eventRows) {
		rawClubTotalKm += Number(ev.raw_total_km ?? 0);
		switch (ev.status) {
			case "running":
				live += 1;
				break;
			case "upcoming":
				upcoming += 1;
				break;
			case "grace":
				grace += 1;
				break;
			case "awaiting_finalize":
			case "finalized":
				ended += 1;
				break;
			default:
				break;
		}
	}

	const totalEvents = live + upcoming + grace + ended;
	const participations = Math.max(0, Number(partRow?.participations ?? 0));
	const uniqueAthletes = Math.max(0, Number(partRow?.unique_athletes ?? 0));
	const totalKm = Math.max(0, Math.round(rawClubTotalKm));
	const activities = Math.max(0, Number(actRow?.activities ?? 0));
	const validActivities = Math.max(0, Number(actRow?.valid_activities ?? 0));
	const validRate =
		activities > 0
			? Math.min(1, Math.max(0, round4(validActivities / activities)))
			: 0;

	const kmByDate = new Map<string, number>();
	for (const dRow of dailyRows) {
		kmByDate.set(dRow.date, Number(dRow.km ?? 0));
	}

	const km14d: OverviewDayKm[] = windowDates.map((date) => ({
		date,
		km: Math.max(0, Math.round(kmByDate.get(date) ?? 0)),
		sunday: isIsoDateSunday(date),
	}));

	const topEvents: OverviewTopEvent[] = eventRows
		.slice(0, TOP_EVENTS_LIMIT)
		.map((ev) => ({
			slug: ev.slug,
			name: ev.name,
			status: ev.status,
			total_km: Math.max(0, Math.round(Number(ev.raw_total_km ?? 0))),
		}));

	const rawOverview: OverviewResponse = {
		events: {
			total: totalEvents,
			live,
			upcoming,
			grace,
			ended,
		},
		participations,
		unique_athletes: uniqueAthletes,
		total_km: totalKm,
		activities,
		valid_activities: validActivities,
		valid_rate: validRate,
		km_14d: km14d,
		top_events: topEvents,
	};

	const validated = overviewSchema.safeParse(rawOverview);
	if (!validated.success) {
		throw new AppError(
			"INTERNAL",
			500,
			"Stats overview projection failed validation",
		);
	}

	return validated.data;
}

export async function getCachedOrComputeStatsOverview(
	db: D1Database,
	params: {
		readonly nowSec: number;
		readonly defaultTz: string;
		readonly cacheKeySuffix?: string;
		readonly ttlSec?: number;
	},
): Promise<OverviewResponse> {
	const ttlSec = params.ttlSec ?? STATS_OVERVIEW_CACHE_TTL_SEC;
	const cache = (caches as unknown as { default?: Cache }).default;
	const cacheReq = new Request(
		buildStatsOverviewCacheUrl(params.cacheKeySuffix),
		{ method: "GET" },
	);

	if (cache && ttlSec > 0) {
		const cachedRes = await cache.match(cacheReq);
		if (cachedRes) {
			const cachedAtHeader = cachedRes.headers.get(CACHED_AT_HEADER);
			const cachedAtSec =
				cachedAtHeader !== null ? Number(cachedAtHeader) : NaN;
			const freshByClock =
				Number.isFinite(cachedAtSec) &&
				params.nowSec >= cachedAtSec &&
				params.nowSec - cachedAtSec < ttlSec;

			if (freshByClock) {
				try {
					const rawJson: unknown = await cachedRes.json();
					const parsed = overviewSchema.safeParse(rawJson);
					if (parsed.success) {
						return parsed.data;
					}
				} catch {
					// Bỏ qua cache hỏng, tính lại từ D1
				}
			}
		}
	}

	const computed = await computeStatsOverviewFromD1(db, {
		nowSec: params.nowSec,
		defaultTz: params.defaultTz,
	});

	if (cache && ttlSec > 0) {
		const responseToCache = new Response(JSON.stringify(computed), {
			status: 200,
			headers: {
				"Content-Type": "application/json; charset=utf-8",
				"Cache-Control": `public, max-age=${ttlSec}`,
				[CACHED_AT_HEADER]: String(params.nowSec),
			},
		});
		await cache.put(cacheReq, responseToCache);
	}

	return computed;
}

export const EVENT_DAILY_STATS_SQL = `SELECT
	date,
	COUNT(*) AS activities,
	COALESCE(SUM(is_valid), 0) AS valid_activities,
	COALESCE(SUM(CASE WHEN is_valid THEN distance_km ELSE 0 END), 0) AS km
FROM (
	SELECT
		ar.local_date AS date,
		ar.distance_km,
		(
			ar.final_status = 'valid'
			AND COALESCE(ues.blocked, 0) = 0
			AND (?2 = 1 OR NOT EXISTS (
				SELECT 1
				FROM user_blocks ub
				WHERE ub.user_id = ar.user_id
					AND ub.status = 'active'
					AND (ub.event_id = ar.event_id OR ub.event_id IS NULL)
					AND (ub.expires_at IS NULL OR ub.expires_at > ?3)
			))
		) AS is_valid
	FROM activity_results ar
	JOIN activities a ON a.id = ar.activity_id
	JOIN users u ON u.id = ar.user_id
	LEFT JOIN user_event_stats ues ON ues.event_id = ar.event_id AND ues.user_id = ar.user_id
	WHERE ar.event_id = ?1
		AND a.deleted_at IS NULL
		AND (?2 = 1 OR (u.status != 'revoked' AND u.strava_athlete_hash IS NULL))
)
GROUP BY date`;

interface EventDailyStatsDbRow {
	date: string;
	activities: number;
	valid_activities: number;
	km: number;
}

/**
 * Số tổng hợp của một sự kiện (docs/14 §4). Biểu đồ lấy tối đa 14 ngày, kết thúc ở
 * hôm nay hoặc ngày bế mạc, và không lùi trước ngày khai mạc (theo múi giờ sự kiện).
 */
export async function computeEventStatsFromD1(
	db: D1Database,
	event: {
		readonly id: number;
		readonly status: EventStatus;
		readonly start_at: number;
		readonly end_at: number;
		readonly timezone: string;
	},
	nowSec: number,
): Promise<EventStatsResponse> {
	const { results } = await db
		.prepare(EVENT_DAILY_STATS_SQL)
		.bind(event.id, event.status === "finalized" ? 1 : 0, nowSec)
		.all<EventDailyStatsDbRow>();

	let activities = 0;
	let validActivities = 0;
	const kmByDate = new Map<string, number>();
	for (const row of results) {
		activities += Number(row.activities);
		validActivities += Number(row.valid_activities);
		kmByDate.set(row.date, Number(row.km));
	}

	const startIso = epochToZonedIsoDate(event.start_at, event.timezone);
	const endIso = epochToZonedIsoDate(
		Math.min(nowSec, event.end_at),
		event.timezone,
	);
	const windowDates =
		nowSec < event.start_at
			? []
			: build14DayWindow(endIso).filter((date) => date >= startIso);

	return eventStatsSchema.parse({
		activities,
		valid_activities: validActivities,
		valid_rate: activities > 0 ? round4(validActivities / activities) : 0,
		km_14d: windowDates.map((date) => ({
			date,
			km: Math.max(0, Math.round(kmByDate.get(date) ?? 0)),
			sunday: isIsoDateSunday(date),
		})),
	});
}

/**
 * Router `/api/stats` (`T4.11`):
 * - `GET /overview` — Số liệu tổng hợp toàn bộ sự kiện công khai (đăng nhập + consent, cache 60s theo khoá cố định).
 */
export function createStatsRoutes(
	options: StatsRouteOptions = {},
): Hono<AppEnvConfig> {
	const routes = new Hono<AppEnvConfig>();
	const nowFn = options.now ?? (() => Math.floor(Date.now() / 1000));

	routes.get(
		"/overview",
		async (c, next) => {
			c.header("Cache-Control", "private, no-store");
			await next();
		},
		requireAuth,
		requireConsent,
		async (c) => {
			const data = await getCachedOrComputeStatsOverview(c.env.DB, {
				nowSec: nowFn(),
				defaultTz: c.env.DEFAULT_TZ,
				cacheKeySuffix: options.cacheKeySuffix,
				ttlSec: options.ttlSec,
			});

			return c.json(data);
		},
	);

	return routes;
}
