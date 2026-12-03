import { isValidOpsToken } from "@shared/env";
import { AppError } from "@shared/errors";
import {
	type OpsHealthCheckCode,
	type OpsHealthResponse,
	opsHealthResponseSchema,
} from "@shared/health";
import { Hono, type MiddlewareHandler } from "hono";
import { constantTimeEqual } from "../auth/crypto";
import {
	CRON_EVERY_3_HOURS,
	CRON_EVERY_5_MIN,
	CRON_NIGHTLY_VN,
	MAX_WEBHOOK_RETRY_ATTEMPTS,
} from "../cron";
import type { AppEnvConfig } from "../middleware/common";
import {
	APP_STATE_STRAVA_RATE_LIMIT_KEY,
	cronRunAppStateKey,
	type StoredStravaRateLimit,
} from "../services/app-state";

export const MAX_OPS_AUTH_HEADER_LENGTH = 512;
export const OPS_WEBHOOK_BACKLOG_MAX_COUNT = 20;
export const OPS_WEBHOOK_BACKLOG_MAX_AGE_SEC = 30 * 60;
export const OPS_STRAVA_15M_WINDOW_SEC = 15 * 60;
export const OPS_STRAVA_DAILY_WINDOW_SEC = 86_400;
export const OPS_STRAVA_15M_MAX_PCT = 80;
export const OPS_STRAVA_DAILY_MAX_PCT = 70;
export const OPS_FINALIZE_OVERDUE_SEC = 7 * 86_400;

export const OPS_CRON_STALE_THRESHOLDS = [
	{ cron: CRON_EVERY_5_MIN, max_stale_sec: 15 * 60 },
	{ cron: CRON_EVERY_3_HOURS, max_stale_sec: 4 * 3_600 },
	{ cron: CRON_NIGHTLY_VN, max_stale_sec: 26 * 3_600 },
] as const;

export const OPS_WEBHOOK_BACKLOG_SQL = `SELECT
   COUNT(*) AS active_count,
   MIN(received_at) AS oldest_received_at
 FROM webhook_events
 WHERE status IN ('pending', 'failed')
   AND (status = 'pending' OR attempts < ?1)`;

export const OPS_APP_STATE_SQL = `SELECT key, value_json, updated_at
 FROM app_state
 WHERE key IN (?1, ?2, ?3, ?4)`;

export const OPS_FINALIZE_OVERDUE_SQL = `SELECT 1 AS has_overdue
 FROM events e
 WHERE e.status = 'awaiting_finalize'
   AND e.blocked_at IS NULL
   AND MAX(
     e.end_at + e.grace_hours * 3600,
     COALESCE(
       (SELECT al.created_at
        FROM audit_logs al
        WHERE al.event_id = e.id
          AND al.action = 'unfinalize_event'
        ORDER BY al.created_at DESC
        LIMIT 1),
       0
     )
   ) < ?1
 LIMIT 1`;

export interface OpsRouteOptions {
	now?: () => number;
}

interface WebhookBacklogRow {
	active_count: number;
	oldest_received_at: number | null;
}

interface AppStateRow {
	key: string;
	value_json: string;
	updated_at: number;
}

interface OverdueEventRow {
	has_overdue: number;
}

interface ParsedRateLimitRow extends StoredStravaRateLimit {
	readonly updated_at: number;
}

interface OpsHealthSnapshot {
	readonly webhookRow: WebhookBacklogRow | null;
	readonly stateByKey: ReadonlyMap<string, AppStateRow>;
	readonly hasOverdueFinalize: boolean;
}

const BEARER_TOKEN_REGEX = /^[Bb]earer\s+(\S+)$/;
// Hằng so sánh giả (dummy) dùng khi chưa cấu hình OPS_TOKEN để đường thời gian SHA-256 không phân biệt cấu hình thiếu hay sai token.
const TIMING_SAFE_DUMMY_TOKEN = "00000000000000000000000000000000";

function isNonNegativeInt(candidate: unknown): candidate is number {
	return (
		typeof candidate === "number" &&
		Number.isSafeInteger(candidate) &&
		candidate >= 0
	);
}

function hasAsciiControlChars(text: string): boolean {
	for (let i = 0; i < text.length; i++) {
		const code = text.charCodeAt(i);
		if (code < 0x20 || code === 0x7f) {
			return true;
		}
	}
	return false;
}

function extractBearerToken(header: string | undefined): string | null {
	if (
		typeof header !== "string" ||
		header.length === 0 ||
		header.length > MAX_OPS_AUTH_HEADER_LENGTH ||
		hasAsciiControlChars(header)
	) {
		return null;
	}
	const match = BEARER_TOKEN_REGEX.exec(header);
	return match?.[1] ?? null;
}

async function verifyOpsBearerAuth(
	authHeader: string | undefined,
	rawExpectedToken: string | undefined,
): Promise<void> {
	const expectedToken =
		typeof rawExpectedToken === "string" ? rawExpectedToken.trim() : "";
	const isExpectedConfigured = isValidOpsToken(expectedToken);
	const providedToken = extractBearerToken(authHeader);

	const tokenMatched = await constantTimeEqual(
		providedToken ?? "",
		isExpectedConfigured ? expectedToken : TIMING_SAFE_DUMMY_TOKEN,
	);

	if (!isExpectedConfigured || providedToken === null || !tokenMatched) {
		throw new AppError(
			"UNAUTHENTICATED",
			401,
			"Valid Bearer OPS_TOKEN required",
		);
	}
}

/**
 * Đọc `StoredStravaRateLimit` từ dòng `app_state`; trả `null` theo hợp đồng nếu chưa có hoặc JSON sai định dạng.
 */
function parseStoredRateLimit(
	row: AppStateRow | undefined,
): ParsedRateLimitRow | null {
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
			updated_at: Number(row.updated_at),
		};
	} catch {
		return null;
	}
}

async function queryOpsHealthSnapshot(
	db: D1Database,
	nowSec: number,
): Promise<OpsHealthSnapshot> {
	const batchResults = await db.batch([
		db.prepare(OPS_WEBHOOK_BACKLOG_SQL).bind(MAX_WEBHOOK_RETRY_ATTEMPTS),
		db
			.prepare(OPS_APP_STATE_SQL)
			.bind(
				APP_STATE_STRAVA_RATE_LIMIT_KEY,
				cronRunAppStateKey(CRON_EVERY_5_MIN),
				cronRunAppStateKey(CRON_EVERY_3_HOURS),
				cronRunAppStateKey(CRON_NIGHTLY_VN),
			),
		db
			.prepare(OPS_FINALIZE_OVERDUE_SQL)
			.bind(nowSec - OPS_FINALIZE_OVERDUE_SEC),
	]);

	const webhookRow = (batchResults[0]?.results?.[0] ??
		null) as WebhookBacklogRow | null;
	const appStateRows = (batchResults[1]?.results ?? []) as AppStateRow[];
	const overdueRows = (batchResults[2]?.results ?? []) as OverdueEventRow[];

	const stateByKey = new Map<string, AppStateRow>();
	for (const row of appStateRows) {
		stateByKey.set(row.key, row);
	}

	return {
		webhookRow,
		stateByKey,
		hasOverdueFinalize: overdueRows.length > 0,
	};
}

function isWebhookBacklogExceeded(
	webhookRow: WebhookBacklogRow | null,
	nowSec: number,
): boolean {
	const activeCount = Number(webhookRow?.active_count ?? 0);
	const oldestReceivedAt =
		webhookRow?.oldest_received_at !== null &&
		webhookRow?.oldest_received_at !== undefined
			? Number(webhookRow.oldest_received_at)
			: null;

	return (
		activeCount > OPS_WEBHOOK_BACKLOG_MAX_COUNT ||
		(oldestReceivedAt !== null &&
			nowSec - oldestReceivedAt > OPS_WEBHOOK_BACKLOG_MAX_AGE_SEC)
	);
}

function isAnyCronStale(
	stateByKey: ReadonlyMap<string, AppStateRow>,
	nowSec: number,
): boolean {
	return OPS_CRON_STALE_THRESHOLDS.some((spec) => {
		const entry = stateByKey.get(cronRunAppStateKey(spec.cron));
		if (!entry) {
			return false;
		}
		const lastRunAt = Number(entry.updated_at);
		return (
			!Number.isFinite(lastRunAt) || nowSec - lastRunAt > spec.max_stale_sec
		);
	});
}

function isStravaQuotaExceeded(
	row: AppStateRow | undefined,
	nowSec: number,
): boolean {
	const rateLimit = parseStoredRateLimit(row);
	if (rateLimit === null || !Number.isFinite(rateLimit.updated_at)) {
		return false;
	}
	const same15mWindow =
		Math.floor(rateLimit.updated_at / OPS_STRAVA_15M_WINDOW_SEC) ===
		Math.floor(nowSec / OPS_STRAVA_15M_WINDOW_SEC);
	const sameUtcDay =
		Math.floor(rateLimit.updated_at / OPS_STRAVA_DAILY_WINDOW_SEC) ===
		Math.floor(nowSec / OPS_STRAVA_DAILY_WINDOW_SEC);
	const high15m =
		same15mWindow &&
		rateLimit.limit_15m > 0 &&
		rateLimit.usage_15m * 100 > rateLimit.limit_15m * OPS_STRAVA_15M_MAX_PCT;
	const highDaily =
		sameUtcDay &&
		rateLimit.limit_daily > 0 &&
		rateLimit.usage_daily * 100 >
			rateLimit.limit_daily * OPS_STRAVA_DAILY_MAX_PCT;
	return high15m || highDaily;
}

function collectFailingOpsChecks(
	snapshot: OpsHealthSnapshot,
	nowSec: number,
): OpsHealthCheckCode[] {
	const checks: OpsHealthCheckCode[] = [];
	if (isWebhookBacklogExceeded(snapshot.webhookRow, nowSec)) {
		checks.push("webhook_backlog");
	}
	if (isAnyCronStale(snapshot.stateByKey, nowSec)) {
		checks.push("cron_stale");
	}
	if (
		isStravaQuotaExceeded(
			snapshot.stateByKey.get(APP_STATE_STRAVA_RATE_LIMIT_KEY),
			nowSec,
		)
	) {
		checks.push("strava_quota_high");
	}
	if (snapshot.hasOverdueFinalize) {
		checks.push("finalize_overdue");
	}
	return checks;
}

/**
 * Kiểm tra sức khoẻ vận hành tự động trong **1 `db.batch`** (3 câu SELECT trên index).
 * Chỉ trả mã kiểm tra (`OPS_HEALTH_CHECK_CODES`), tuyệt đối không lộ số liệu người dùng hay mốc thời gian (T5.2, docs/07 §5.1).
 */
export async function loadOpsHealth(
	db: D1Database,
	nowSec = Math.floor(Date.now() / 1000),
): Promise<OpsHealthResponse> {
	const snapshot = await queryOpsHealthSnapshot(db, nowSec);
	const checks = collectFailingOpsChecks(snapshot, nowSec);
	const rawPayload =
		checks.length === 0
			? { ok: true as const }
			: { ok: false as const, checks };
	const parsed = opsHealthResponseSchema.safeParse(rawPayload);
	if (!parsed.success) {
		throw new AppError("INTERNAL", 500, "Ops health payload is invalid");
	}
	return parsed.data;
}

const opsNoStore: MiddlewareHandler<AppEnvConfig> = async (c, next) => {
	c.header("Cache-Control", "private, no-store");
	await next();
};

/**
 * Route `GET /api/ops/health` ngoài `/api/admin` — xác thực `Authorization: Bearer <OPS_TOKEN>` (T5.2, docs/07 §5.1).
 */
export function createOpsRoutes(options: OpsRouteOptions = {}) {
	const routes = new Hono<AppEnvConfig>();
	const nowFn = options.now ?? (() => Math.floor(Date.now() / 1000));

	routes.use("*", opsNoStore);

	routes.get("/health", async (c) => {
		await verifyOpsBearerAuth(c.req.header("authorization"), c.env.OPS_TOKEN);
		const payload = await loadOpsHealth(c.env.DB, Math.floor(nowFn()));
		return c.json(payload, payload.ok ? 200 : 503);
	});

	return routes;
}
