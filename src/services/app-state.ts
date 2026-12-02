import type { RateLimitInfo } from "../strava/client";

export const APP_STATE_STRAVA_RATE_LIMIT_KEY = "strava:rate_limit";
export const STRAVA_RATE_LIMIT_WRITE_MIN_INTERVAL_SEC = 60;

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
 * ngay trong câu lệnh `ON CONFLICT ... WHERE updated_at <= now - 60` (0 dòng ghi D1 khi đang trong cửa sổ 60s — docs/20 §8.10).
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

	await db
		.prepare(
			`INSERT INTO app_state (key, value_json, updated_at)
			 VALUES (?1, ?2, ?3)
			 ON CONFLICT(key) DO UPDATE SET
			   value_json = excluded.value_json,
			   updated_at = excluded.updated_at
			 WHERE app_state.updated_at <= ?4`,
		)
		.bind(
			APP_STATE_STRAVA_RATE_LIMIT_KEY,
			JSON.stringify(payload),
			nowSec,
			nowSec - STRAVA_RATE_LIMIT_WRITE_MIN_INTERVAL_SEC,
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
