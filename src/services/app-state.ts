import type { RateLimitInfo } from "../strava/client";

export const APP_STATE_STRAVA_RATE_LIMIT_KEY = "strava:rate_limit";
export const STRAVA_RATE_LIMIT_WRITE_MIN_INTERVAL_SEC = 60;
const STRAVA_15M_WINDOW_SEC = 15 * 60;
const STRAVA_DAILY_WINDOW_SEC = 86_400;

export function cronRunAppStateKey(cron: string): string {
	return `cron:last:${cron}`;
}

export interface StoredStravaRateLimit {
	readonly limit_15m: number;
	readonly usage_15m: number;
	readonly limit_daily: number;
	readonly usage_daily: number;
}

export interface AppStateEntry<T> {
	readonly value: T;
	readonly updatedAt: number;
}

/**
 * Ghi rate limit Strava lần cuối vào `app_state` với điều kiện tiết lưu tối đa 1 lần ghi / phút
 * trong lưu lượng bình thường (`ON CONFLICT ... WHERE updated_at <= now - 60`, 0 dòng ghi D1 khi đang trong cửa sổ 60s — docs/20 §8.10),
 * nhưng cho phép **đúng 1 lần ghi chuyển trạng thái** ngay khi vượt ngưỡng sát/quá quota (≥80% / >80% 15 phút, >70% / ≥80% ngày)
 * để `/api/ops/health` và `/api/activities/:id/streams` không bỏ sót đột biến quota rồi dừng gọi trong cùng phút (T5.2).
 */
export async function recordStravaRateLimitState(
	db: D1Database,
	rateLimit: RateLimitInfo | null,
	nowSec = Math.floor(Date.now() / 1000),
): Promise<void> {
	if (!rateLimit) {
		return;
	}

	const payload: StoredStravaRateLimit = {
		limit_15m: rateLimit.limit15min,
		usage_15m: rateLimit.usage15min,
		limit_daily: rateLimit.limitDaily,
		usage_daily: rateLimit.usageDaily,
	};

	const crossNear15m =
		rateLimit.limit15min > 0 &&
		rateLimit.usage15min * 100 >= rateLimit.limit15min * 80
			? 1
			: 0;
	const crossAlert15m =
		rateLimit.limit15min > 0 &&
		rateLimit.usage15min * 100 > rateLimit.limit15min * 80
			? 1
			: 0;
	const crossAlertDaily =
		rateLimit.limitDaily > 0 &&
		rateLimit.usageDaily * 100 > rateLimit.limitDaily * 70
			? 1
			: 0;
	const crossNearDaily =
		rateLimit.limitDaily > 0 &&
		rateLimit.usageDaily * 100 >= rateLimit.limitDaily * 80
			? 1
			: 0;
	const window15mStartSec =
		Math.floor(nowSec / STRAVA_15M_WINDOW_SEC) * STRAVA_15M_WINDOW_SEC;
	const windowDayStartSec =
		Math.floor(nowSec / STRAVA_DAILY_WINDOW_SEC) * STRAVA_DAILY_WINDOW_SEC;

	await db
		.prepare(
			`INSERT INTO app_state (key, value_json, updated_at)
			 VALUES (?1, ?2, ?3)
			 ON CONFLICT(key) DO UPDATE SET
			   value_json = excluded.value_json,
			   updated_at = excluded.updated_at
			 WHERE app_state.updated_at <= ?4
			    OR (?5 = 1 AND (
			          app_state.updated_at < ?9
			          OR COALESCE(json_extract(app_state.value_json, '$.usage_15m'), 0) * 100
			               < COALESCE(json_extract(app_state.value_json, '$.limit_15m'), 0) * 80
			        ))
			    OR (?6 = 1 AND (
			          app_state.updated_at < ?9
			          OR COALESCE(json_extract(app_state.value_json, '$.usage_15m'), 0) * 100
			               <= COALESCE(json_extract(app_state.value_json, '$.limit_15m'), 0) * 80
			        ))
			    OR (?7 = 1 AND (
			          app_state.updated_at < ?10
			          OR COALESCE(json_extract(app_state.value_json, '$.usage_daily'), 0) * 100
			               <= COALESCE(json_extract(app_state.value_json, '$.limit_daily'), 0) * 70
			        ))
			    OR (?8 = 1 AND (
			          app_state.updated_at < ?10
			          OR COALESCE(json_extract(app_state.value_json, '$.usage_daily'), 0) * 100
			               < COALESCE(json_extract(app_state.value_json, '$.limit_daily'), 0) * 80
			        ))`,
		)
		.bind(
			APP_STATE_STRAVA_RATE_LIMIT_KEY,
			JSON.stringify(payload),
			nowSec,
			nowSec - STRAVA_RATE_LIMIT_WRITE_MIN_INTERVAL_SEC,
			crossNear15m,
			crossAlert15m,
			crossAlertDaily,
			crossNearDaily,
			window15mStartSec,
			windowDayStartSec,
		)
		.run();
}

export async function recordCronRunState(
	db: D1Database,
	cron: string,
	summary: Record<string, unknown>,
	nowSec = Math.floor(Date.now() / 1000),
): Promise<void> {
	await db
		.prepare(
			`INSERT INTO app_state (key, value_json, updated_at)
			 VALUES (?1, ?2, ?3)
			 ON CONFLICT(key) DO UPDATE SET
			   value_json = excluded.value_json,
			   updated_at = excluded.updated_at`,
		)
		.bind(cronRunAppStateKey(cron), JSON.stringify(summary), nowSec)
		.run();
}

export async function setAppStateValue(
	db: D1Database,
	key: string,
	value: unknown,
	nowSec = Math.floor(Date.now() / 1000),
): Promise<void> {
	await db
		.prepare(
			`INSERT INTO app_state (key, value_json, updated_at)
			 VALUES (?1, ?2, ?3)
			 ON CONFLICT(key) DO UPDATE SET
			   value_json = excluded.value_json,
			   updated_at = excluded.updated_at`,
		)
		.bind(key, JSON.stringify(value), nowSec)
		.run();
}

export async function readAppStateValue<T>(
	db: D1Database,
	key: string,
): Promise<AppStateEntry<T> | null> {
	const row = await db
		.prepare("SELECT value_json, updated_at FROM app_state WHERE key = ?1")
		.bind(key)
		.first<{ value_json: string; updated_at: number }>();
	if (!row) {
		return null;
	}
	try {
		return {
			value: JSON.parse(row.value_json) as T,
			updatedAt: row.updated_at,
		};
	} catch {
		return null;
	}
}
