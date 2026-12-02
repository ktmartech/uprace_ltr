import {
	type AdminHealthResponse,
	adminHealthResponseSchema,
	type CronStatusItem,
} from "@shared/admin";
import { AppError } from "@shared/errors";
import { Hono, type MiddlewareHandler } from "hono";
import { requireAdmin } from "../../auth/session";
import {
	CRON_EVERY_3_HOURS,
	CRON_EVERY_5_MIN,
	CRON_NIGHTLY_VN,
	MAX_WEBHOOK_RETRY_ATTEMPTS,
} from "../../cron";
import type { AppEnvConfig } from "../../middleware/common";
import {
	APP_STATE_STRAVA_RATE_LIMIT_KEY,
	cronRunAppStateKey,
} from "../../services/app-state";
import type { AdminRouteOptions } from "./index";

export const ADMIN_HEALTH_CRON_SPECS = [
	{ cron: CRON_EVERY_5_MIN, expected_interval_sec: 300 },
	{ cron: CRON_EVERY_3_HOURS, expected_interval_sec: 10_800 },
	{ cron: CRON_NIGHTLY_VN, expected_interval_sec: 86_400 },
] as const;

interface WebhookHealthRow {
	pending_count: number;
	failed_count: number;
	oldest_pending_at: number | null;
}

interface BackfillHealthRow {
	incomplete_count: number;
	failed_count: number;
}

interface CountRow {
	cnt: number;
}

interface AppStateRow {
	key: string;
	value_json: string;
	updated_at: number;
}

function isNonNegativeInt(v: unknown): v is number {
	return typeof v === "number" && Number.isInteger(v) && v >= 0;
}

function parseStoredRateLimit(
	row: AppStateRow | undefined,
): AdminHealthResponse["strava_rate_limit"] {
	if (!row) {
		return null;
	}
	try {
		const parsed: unknown = JSON.parse(row.value_json);
		if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
			return null;
		}
		const rec = parsed as Record<string, unknown>;
		if (
			!isNonNegativeInt(rec.limit_15m) ||
			!isNonNegativeInt(rec.usage_15m) ||
			!isNonNegativeInt(rec.limit_daily) ||
			!isNonNegativeInt(rec.usage_daily)
		) {
			return null;
		}
		return {
			limit_15m: rec.limit_15m,
			usage_15m: rec.usage_15m,
			limit_daily: rec.limit_daily,
			usage_daily: rec.usage_daily,
			updated_at: row.updated_at,
		};
	} catch {
		return null;
	}
}

function parseCronSummaryJson(
	rawJson: string | undefined,
): Record<string, unknown> | null {
	if (!rawJson) {
		return null;
	}
	try {
		const parsed: unknown = JSON.parse(rawJson);
		if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
			return null;
		}
		return parsed as Record<string, unknown>;
	} catch {
		return null;
	}
}

/**
 * Đọc toàn bộ số liệu sức khoẻ vận hành trong **1 `db.batch`** (7 câu SELECT nhẹ trên index).
 * Tuyệt đối không đọc hay trả bất kỳ token, secret hay `strava_athlete_id` nào (rule 06, rule 07).
 */
export async function loadAdminHealth(
	db: D1Database,
	nowSec = Math.floor(Date.now() / 1000),
): Promise<AdminHealthResponse> {
	const cronKey5m = cronRunAppStateKey(CRON_EVERY_5_MIN);
	const cronKey3h = cronRunAppStateKey(CRON_EVERY_3_HOURS);
	const cronKeyNightly = cronRunAppStateKey(CRON_NIGHTLY_VN);

	const batchResults = await db.batch([
		db
			.prepare(
				`SELECT
				   COALESCE(SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END), 0) AS pending_count,
				   COALESCE(SUM(CASE WHEN status = 'failed' AND attempts < ?1 THEN 1 ELSE 0 END), 0) AS failed_count,
				   MIN(CASE WHEN status = 'pending' THEN received_at ELSE NULL END) AS oldest_pending_at
				 FROM webhook_events
				 WHERE status IN ('pending', 'failed')`,
			)
			.bind(MAX_WEBHOOK_RETRY_ATTEMPTS),
		db.prepare(
			`SELECT
			   COALESCE(SUM(CASE WHEN status IN ('pending', 'running') THEN 1 ELSE 0 END), 0) AS incomplete_count,
			   COALESCE(SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END), 0) AS failed_count
			 FROM backfill_jobs
			 WHERE status IN ('pending', 'running', 'failed')`,
		),
		db.prepare(
			`SELECT COUNT(*) AS cnt
			 FROM users u
			 WHERE u.status = 'active'
			   AND NOT EXISTS (
			     SELECT 1 FROM strava_tokens t WHERE t.user_id = u.id
			   )`,
		),
		db
			.prepare(
				`SELECT key, value_json, updated_at
				 FROM app_state
				 WHERE key IN (?1, ?2, ?3, ?4)`,
			)
			.bind(
				APP_STATE_STRAVA_RATE_LIMIT_KEY,
				cronKey5m,
				cronKey3h,
				cronKeyNightly,
			),
		db.prepare(
			`SELECT COUNT(*) AS cnt
			 FROM events
			 WHERE status = 'awaiting_finalize'
			   AND blocked_at IS NULL`,
		),
		db.prepare(
			`SELECT COUNT(*) AS cnt
			 FROM user_suspicion
			 WHERE level = 'suspect'
			   AND review_status = 'open'`,
		),
		db.prepare(
			`SELECT COUNT(*) AS cnt
			 FROM block_appeals
			 WHERE status = 'open'`,
		),
	]);

	const webhookRow = (batchResults[0]?.results?.[0] ??
		null) as WebhookHealthRow | null;
	const backfillRow = (batchResults[1]?.results?.[0] ??
		null) as BackfillHealthRow | null;
	const reauthRow = (batchResults[2]?.results?.[0] ?? null) as CountRow | null;
	const appStateRows = (batchResults[3]?.results ?? []) as AppStateRow[];
	const awaitingRow = (batchResults[4]?.results?.[0] ??
		null) as CountRow | null;
	const suspectsRow = (batchResults[5]?.results?.[0] ??
		null) as CountRow | null;
	const appealsRow = (batchResults[6]?.results?.[0] ?? null) as CountRow | null;

	const stateByKey = new Map<string, AppStateRow>();
	for (const row of appStateRows) {
		stateByKey.set(row.key, row);
	}

	const webhooks = {
		pending: Number(webhookRow?.pending_count ?? 0),
		failed: Number(webhookRow?.failed_count ?? 0),
		oldest_pending_at:
			webhookRow?.oldest_pending_at !== null &&
			webhookRow?.oldest_pending_at !== undefined
				? Number(webhookRow.oldest_pending_at)
				: null,
	};

	const backfills = {
		incomplete: Number(backfillRow?.incomplete_count ?? 0),
		failed: Number(backfillRow?.failed_count ?? 0),
	};

	const stravaRateLimit = parseStoredRateLimit(
		stateByKey.get(APP_STATE_STRAVA_RATE_LIMIT_KEY),
	);

	const crons: CronStatusItem[] = ADMIN_HEALTH_CRON_SPECS.map((spec) => {
		const entry = stateByKey.get(cronRunAppStateKey(spec.cron));
		const lastRunAt = entry ? Number(entry.updated_at) : null;
		const stale =
			lastRunAt !== null && nowSec - lastRunAt > spec.expected_interval_sec * 2;
		return {
			cron: spec.cron,
			last_run_at: lastRunAt,
			expected_interval_sec: spec.expected_interval_sec,
			stale,
			summary: parseCronSummaryJson(entry?.value_json),
		};
	});

	const ops = {
		events_awaiting_finalize: Number(awaitingRow?.cnt ?? 0),
		open_suspects: Number(suspectsRow?.cnt ?? 0),
		open_appeals: Number(appealsRow?.cnt ?? 0),
	};

	const ok = webhooks.failed === 0 && !crons.some((c) => c.stale);

	const parsed = adminHealthResponseSchema.safeParse({
		ok,
		checked_at: nowSec,
		webhooks,
		backfills,
		strava_rate_limit: stravaRateLimit,
		reauth_required_users: Number(reauthRow?.cnt ?? 0),
		crons,
		ops,
	});
	if (!parsed.success) {
		throw new AppError("INTERNAL", 500, "Health status payload is invalid");
	}
	return parsed.data;
}

const adminHealthNoStore: MiddlewareHandler<AppEnvConfig> = async (c, next) => {
	c.header("Cache-Control", "private, no-store");
	await next();
};

/**
 * Route `GET /api/admin/health` (mount tại `/api/admin/health`, handler `GET /` — T4.12, docs/20 §5 T4.12).
 */
export function createAdminHealthRoutes(options: AdminRouteOptions = {}) {
	const routes = new Hono<AppEnvConfig>();
	const nowFn = options.now ?? (() => Math.floor(Date.now() / 1000));

	routes.use("*", adminHealthNoStore);
	routes.use("*", requireAdmin);

	routes.get("/", async (c) => {
		const payload = await loadAdminHealth(c.env.DB, Math.floor(nowFn()));
		return c.json(payload);
	});

	return routes;
}
