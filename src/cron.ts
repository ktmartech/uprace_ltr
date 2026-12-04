// Bộ điều phối Cron Triggers (T2.12 + T3.8 + T4.12 — docs/03 §2.3, docs/18 §5, docs/20 §5 T4.12, rule 02/03/04):
// - Mỗi 5 phút ("*/5 * * * *"): tự chuyển trạng thái sự kiện công khai chưa bị khoá
//   (`upcoming → running → grace → awaiting_finalize`, 0 call Strava, không bao giờ tự sang `finalized`),
//   gỡ `user_blocks` hết hạn (`active` → `expired` + `blocked = 0` + audit `expire_block` cùng batch → chấm lại + báo DO),
//   xử lý lại `webhook_events` đang `pending`/`failed` (`attempts < 5`, lô ≤ 20, cũ nhất trước)
//   và chạy tiếp `backfill_jobs` còn dở, dưới giới hạn thời gian (`maxDurationMs`) và số call Strava (`maxStravaCalls`).
// - Mỗi 3 giờ ("0 */3 * * *"): đối soát tối đa 25 VĐV/lượt (cũ nhất trước, dừng ở 80% quota) trong cửa sổ 72 giờ gần nhất.
// - 00:00 giờ Việt Nam ("0 17 * * *"): dọn `webhook_events` > 30 ngày, `sessions` hết hạn, `rate_limits` cũ > 24h,
//   `backfill_jobs` đã xong > 30 ngày (tuyệt đối KHÔNG đụng `audit_logs`), rồi chấm lại VĐV thuộc sự kiện `running`/`grace`.
// - Ghi mốc chạy cuối + tóm tắt từng cron vào `app_state` để `/api/admin/health` giám sát.

import { purgeExpiredSessions } from "./auth/session";
import { type Env, validateEnvOnce } from "./env";
import { evaluateUser, evaluateUserAllEvents } from "./scoring/evaluate-user";
import { recordCronRunState } from "./services/app-state";
import { prepareAuditInsert } from "./services/audit";
import { notifyLeaderboard } from "./services/notify-leaderboard";
import type { ActivitySource } from "./sources/activity-source";
import { resumePendingBackfills } from "./strava/backfill";
import { isNearLimit } from "./strava/client";
import { type ReconcileSummary, runReconcile } from "./strava/reconcile";
import { listGpsPendingActivities, verifyActivityGps } from "./strava/streams";
import {
	type ProcessWebhookResult,
	processWebhookEvent,
} from "./webhooks/process";

export const CRON_EVERY_5_MIN = "*/5 * * * *";
export const CRON_EVERY_3_HOURS = "0 */3 * * *";
export const CRON_NIGHTLY_VN = "0 17 * * *";

export const MAX_WEBHOOK_RETRY_ATTEMPTS = 5;
export const MAX_WEBHOOK_RETRY_BATCH = 20;
export const DEFAULT_CRON_MAX_DURATION_MS = 25_000;
export const DEFAULT_CRON_MAX_STRAVA_CALLS = 25;
/** Số hoạt động `NO_GPS` tối đa xác minh qua streams mỗi lượt cron 5 phút. */
export const MAX_GPS_VERIFY_BATCH = 5;
/** Giữ `webhook_events` đã xong/bỏ qua/hết lượt thử trong 30 ngày rồi xoá (review P2). */
export const WEBHOOK_RETENTION_SECONDS = 30 * 24 * 60 * 60;
/** Giữ `backfill_jobs` đã hoàn tất (`status = 'done'`) trong 30 ngày rồi xoá (T4.12). */
export const BACKFILL_DONE_RETENTION_SECONDS = 30 * 24 * 60 * 60;
/** Xoá các bucket `rate_limits` cũ hơn 24 giờ trong cron đêm (cửa sổ dài nhất chỉ 10 phút — T4.12). */
export const RATE_LIMIT_RETENTION_SECONDS = 24 * 60 * 60;

export interface CronRunOptions {
	readonly stravaFetch?: typeof fetch;
	readonly activitySource?: ActivitySource;
	/** Thời gian hiện tại (Unix giây UTC) cho logic chấm điểm & đồng bộ. */
	readonly now?: () => number;
	/** Đồng hồ đơn điệu mili-giây để kiểm soát giới hạn thời gian chạy cron. */
	readonly clockMs?: () => number;
	/** Thời lượng chạy tối đa mỗi lần kích hoạt cron (mặc định 25.000 ms). */
	readonly maxDurationMs?: number;
	/** Số lời gọi HTTP tới Strava tối đa mỗi lần kích hoạt cron (mặc định 25). */
	readonly maxStravaCalls?: number;
	/** Kích thước lô `webhook_events` tối đa (mặc định 20, trần 20). */
	readonly webhookBatchSize?: number;
	/** Trần số VĐV tối đa mỗi lượt đối soát 3h (mặc định 25). */
	readonly reconcileMaxUsers?: number;
	/** Ngưỡng tỷ lệ quota Strava để tạm dừng đối soát (mặc định 0.8). */
	readonly nearLimitRatio?: number;
	readonly cronLogSink?: (line: string) => void;
}

export interface EventStatusTransitionResult {
	readonly eventsTransitioned: number;
	readonly toRunning: number;
	readonly toGrace: number;
	readonly toAwaitingFinalize: number;
}

export interface ExpireUserBlocksResult {
	readonly expiredCount: number;
	readonly affectedEventIds: number[];
}

export interface FiveMinCronSummary {
	readonly kind: "five_minute_queue";
	readonly eventsTransitioned: number;
	readonly expiredBlocksProcessed: number;
	readonly webhooksSelected: number;
	readonly webhooksProcessed: number;
	readonly backfillUsersProcessed: number;
	readonly stravaCallsUsed: number;
	readonly stoppedByBudget: boolean;
	readonly webhookOutcomes: ProcessWebhookResult[];
}

export interface ThreeHourReconcileCronSummary extends ReconcileSummary {
	readonly kind: "three_hour_reconcile";
}

export interface NightlyCronSummary {
	readonly kind: "nightly_rescore";
	readonly participantsSelected: number;
	readonly participantsEvaluated: number;
	readonly totalBatchStatements: number;
	readonly totalRowsWritten: number;
	readonly webhookEventsPurged: number;
	readonly expiredSessionsPurged: number;
	readonly rateLimitsPurged: number;
	readonly completedBackfillsPurged: number;
	readonly stoppedByBudget: boolean;
}

export interface UnknownCronSummary {
	readonly kind: "unhandled_cron";
	readonly cron: string;
}

export type CronRunSummary =
	| FiveMinCronSummary
	| ThreeHourReconcileCronSummary
	| NightlyCronSummary
	| UnknownCronSummary;

function isStravaUrl(input: RequestInfo | URL): boolean {
	try {
		const raw =
			typeof input === "string"
				? input
				: input instanceof URL
					? input.toString()
					: input.url;
		return new URL(raw).hostname.endsWith("strava.com");
	} catch {
		return false;
	}
}

/**
 * Tự động chuyển trạng thái vòng đời sự kiện công khai chưa bị khoá trong **một `db.batch`** (0 call Strava):
 * 1) `upcoming → running` tại `start_at`
 * 2) `running → grace` tại `end_at`
 * 3) `grace → awaiting_finalize` tại `end_at + grace_hours * 3600`
 * Tuyệt đối không đụng `draft`, sự kiện chưa xuất bản (`published = 0`), sự kiện đang khoá (`blocked_at IS NOT NULL`, BR-22)
 * và không bao giờ tự chuyển sang `finalized` (BR-15, docs/19 §8.6).
 */
export async function transitionEventStatuses(
	db: D1Database,
	nowSec: number,
): Promise<EventStatusTransitionResult> {
	const batchResults = await db.batch<{ id: number }>([
		db
			.prepare(
				`UPDATE events
				 SET status = 'running'
				 WHERE status = 'upcoming'
				   AND published = 1
				   AND blocked_at IS NULL
				   AND start_at <= ?1
				 RETURNING id`,
			)
			.bind(nowSec),
		db
			.prepare(
				`UPDATE events
				 SET status = 'grace'
				 WHERE status IN ('running', 'upcoming')
				   AND published = 1
				   AND blocked_at IS NULL
				   AND end_at <= ?1
				 RETURNING id`,
			)
			.bind(nowSec),
		db
			.prepare(
				`UPDATE events
				 SET status = 'awaiting_finalize'
				 WHERE status = 'grace'
				   AND published = 1
				   AND blocked_at IS NULL
				   AND (end_at + grace_hours * 3600) <= ?1
				 RETURNING id`,
			)
			.bind(nowSec),
	]);

	const runningRows = batchResults[0]?.results ?? [];
	const graceRows = batchResults[1]?.results ?? [];
	const awaitingRows = batchResults[2]?.results ?? [];

	const transitionedIds = new Set<number>();
	for (const row of runningRows) {
		transitionedIds.add(row.id);
	}
	for (const row of graceRows) {
		transitionedIds.add(row.id);
	}
	for (const row of awaitingRows) {
		transitionedIds.add(row.id);
	}

	return {
		eventsTransitioned: transitionedIds.size,
		toRunning: runningRows.length,
		toGrace: graceRows.length,
		toAwaitingFinalize: awaitingRows.length,
	};
}

interface ExpiredBlockRow {
	id: number;
	user_id: number;
	event_id: number | null;
}

/**
 * Gỡ tự động các bản ghi `user_blocks` đã hết hạn (`status = 'active' AND expires_at <= nowSec`)
 * theo ca 7 của `docs/10 §10`, `docs/20` T4.12, BR-18/19/30:
 * - Mỗi bản ghi chạy nguyên tử trong **1 `db.batch`**:
 *   1) `user_blocks.status = 'expired'`
 *   2) `user_event_stats.blocked = 0` cho các sự kiện chưa `finalized` liên quan (chỉ khi không còn lệnh chặn active chưa hết hạn khác)
 *   3) `audit_logs(action = 'expire_block', actor_role = 'system')`
 * - Sau đó chấm lại VĐV trên các sự kiện liên quan và gộp `notifyLeaderboard` để khôi phục hạng BXH & km đội.
 */
export async function expireUserBlocks(
	env: Env,
	nowSec: number,
	logSink?: (line: string) => void,
): Promise<ExpireUserBlocksResult> {
	const db = env.DB;
	const { results: expiredRows } = await db
		.prepare(
			`SELECT id, user_id, event_id
			 FROM user_blocks
			 WHERE status = 'active'
			   AND expires_at IS NOT NULL
			   AND expires_at <= ?1
			 ORDER BY expires_at ASC, id ASC
			 LIMIT 50`,
		)
		.bind(nowSec)
		.all<ExpiredBlockRow>();

	if (expiredRows.length === 0) {
		return { expiredCount: 0, affectedEventIds: [] };
	}

	const globalUsers = new Set<number>();
	const eventPairs = new Map<string, { userId: number; eventId: number }>();

	for (const row of expiredRows) {
		const unblockStatsStmt =
			row.event_id !== null
				? db
						.prepare(
							`UPDATE user_event_stats
							 SET blocked = 0,
							     updated_at = ?3
							 WHERE event_id = ?1
							   AND user_id = ?2
							   AND blocked = 1
							   AND EXISTS (
							     SELECT 1 FROM events e
							     WHERE e.id = user_event_stats.event_id
							       AND e.status != 'finalized'
							   )
							   AND NOT EXISTS (
							     SELECT 1 FROM user_blocks ub
							     WHERE ub.user_id = ?2
							       AND ub.id != ?4
							       AND ub.status = 'active'
							       AND (ub.event_id = user_event_stats.event_id OR ub.event_id IS NULL)
							       AND (ub.expires_at IS NULL OR ub.expires_at > ?3)
							   )`,
						)
						.bind(row.event_id, row.user_id, nowSec, row.id)
				: db
						.prepare(
							`UPDATE user_event_stats
							 SET blocked = 0,
							     updated_at = ?2
							 WHERE user_id = ?1
							   AND blocked = 1
							   AND EXISTS (
							     SELECT 1 FROM events e
							     WHERE e.id = user_event_stats.event_id
							       AND e.status != 'finalized'
							   )
							   AND NOT EXISTS (
							     SELECT 1 FROM user_blocks ub
							     WHERE ub.user_id = ?1
							       AND ub.id != ?3
							       AND ub.status = 'active'
							       AND (ub.event_id = user_event_stats.event_id OR ub.event_id IS NULL)
							       AND (ub.expires_at IS NULL OR ub.expires_at > ?2)
							   )`,
						)
						.bind(row.user_id, nowSec, row.id);

		await db.batch([
			db
				.prepare(
					"UPDATE user_blocks SET status = 'expired' WHERE id = ?1 AND status = 'active'",
				)
				.bind(row.id),
			unblockStatsStmt,
			prepareAuditInsert(db, {
				eventId: row.event_id,
				actor: { id: null, role: "system" },
				action: "expire_block",
				targetType: "user",
				targetId: row.user_id,
				reason: null,
				result: "expired",
				payload: { block_id: row.id },
				nowSec,
			}),
		]);

		if (row.event_id === null) {
			globalUsers.add(row.user_id);
		} else {
			eventPairs.set(`${row.user_id}:${row.event_id}`, {
				userId: row.user_id,
				eventId: row.event_id,
			});
		}
	}

	const changedEventIds = new Set<number>();
	const affectedUserIds = new Set<number>();

	for (const userId of globalUsers) {
		affectedUserIds.add(userId);
		const evalAll = await evaluateUserAllEvents(db, userId, nowSec);
		for (const evId of evalAll.evaluatedEventIds) {
			changedEventIds.add(evId);
		}
	}

	for (const pair of eventPairs.values()) {
		if (globalUsers.has(pair.userId)) {
			continue;
		}
		affectedUserIds.add(pair.userId);
		const evalRes = await evaluateUser(db, pair.eventId, pair.userId, nowSec);
		if (evalRes.skipped === null) {
			changedEventIds.add(pair.eventId);
		}
	}

	const affectedEventList = [...changedEventIds];
	if (affectedEventList.length > 0) {
		await notifyLeaderboard(env, affectedEventList, [...affectedUserIds], {
			logSink,
		});
	}

	return {
		expiredCount: expiredRows.length,
		affectedEventIds: affectedEventList,
	};
}

async function purgeStaleRateLimits(
	db: D1Database,
	nowSec: number,
): Promise<number> {
	const cutoffSec = nowSec - RATE_LIMIT_RETENTION_SECONDS;
	const cutoffMinuteWindow = Math.floor(cutoffSec / 60);
	const cutoffTenMinWindow = Math.floor(cutoffSec / 600);

	const res = await db
		.prepare(
			`DELETE FROM rate_limits
			 WHERE INSTR(bucket, ':') > 0
			   AND LENGTH(SUBSTR(bucket, INSTR(bucket, ':') + 1)) > 0
			   AND NOT (SUBSTR(bucket, INSTR(bucket, ':') + 1) GLOB '*[^0-9]*')
			   AND CASE
			     WHEN CAST(SUBSTR(bucket, INSTR(bucket, ':') + 1) AS INTEGER) >= 1000000000
			       THEN CAST(SUBSTR(bucket, INSTR(bucket, ':') + 1) AS INTEGER) < ?1
			     WHEN CAST(SUBSTR(bucket, INSTR(bucket, ':') + 1) AS INTEGER) >= 10000000
			       THEN CAST(SUBSTR(bucket, INSTR(bucket, ':') + 1) AS INTEGER) < ?2
			     ELSE CAST(SUBSTR(bucket, INSTR(bucket, ':') + 1) AS INTEGER) < ?3
			   END`,
		)
		.bind(cutoffSec, cutoffMinuteWindow, cutoffTenMinWindow)
		.run();

	return res.meta.changes ?? 0;
}

async function verifyPendingGps(
	env: Env,
	opts: {
		readonly stravaFetch: typeof fetch;
		readonly now: () => number;
		readonly nearLimitRatio?: number;
		readonly shouldStop: () => boolean;
		readonly logSink?: (line: string) => void;
	},
): Promise<void> {
	const pending = await listGpsPendingActivities(env.DB, MAX_GPS_VERIFY_BATCH);
	const changedEventIds = new Set<number>();
	const affectedUserIds = new Set<number>();

	for (const item of pending) {
		if (opts.shouldStop()) break;
		try {
			const res = await verifyActivityGps({
				env,
				userId: item.user_id,
				activityId: item.id,
				stravaFetch: opts.stravaFetch,
				now: opts.now,
			});
			if (res.evalSummary) {
				affectedUserIds.add(item.user_id);
				for (const evId of res.evalSummary.evaluatedEventIds) {
					changedEventIds.add(evId);
				}
			}
			if (
				res.skippedReason === "rate_limited" ||
				isNearLimit(res.rateLimit, opts.nearLimitRatio)
			) {
				break;
			}
		} catch {
			// Lỗi tạm thời (mạng, 5xx, token) → giữ nguyên để lượt sau thử lại, không chặn VĐV khác
			(opts.logSink ?? console.warn)(
				JSON.stringify({
					level: "warn",
					event: "gps_verify_failed",
					activityId: item.id,
				}),
			);
		}
	}

	if (changedEventIds.size > 0) {
		await notifyLeaderboard(env, [...changedEventIds], [...affectedUserIds], {
			logSink: opts.logSink,
		});
	}
}

async function runFiveMinuteQueueCron(
	env: Env,
	options: CronRunOptions,
): Promise<FiveMinCronSummary> {
	const nowFn = options.now ?? (() => Math.floor(Date.now() / 1000));
	const clockMs = options.clockMs ?? (() => performance.now());
	const startedAtMs = clockMs();
	const maxDurationMs = options.maxDurationMs ?? DEFAULT_CRON_MAX_DURATION_MS;
	const maxStravaCalls =
		options.maxStravaCalls ?? DEFAULT_CRON_MAX_STRAVA_CALLS;
	const batchLimit = Math.min(
		MAX_WEBHOOK_RETRY_BATCH,
		Math.max(1, options.webhookBatchSize ?? MAX_WEBHOOK_RETRY_BATCH),
	);
	const baseFetch =
		options.stravaFetch ?? ((input, init) => fetch(input, init));

	let stravaCallsUsed = 0;
	const countingStravaFetch: typeof fetch = (input, init) => {
		if (isStravaUrl(input)) {
			stravaCallsUsed += 1;
		}
		return baseFetch(input, init);
	};

	const isOverTimeBudget = () => clockMs() - startedAtMs >= maxDurationMs;
	const isOverCallBudget = () => stravaCallsUsed >= maxStravaCalls;

	// 0. Tự động chuyển trạng thái vòng đời sự kiện (docs/19 §8.6, BR-15, BR-22 — 1 db.batch, 0 call Strava)
	const lifecycleRes = await transitionEventStatuses(env.DB, nowFn());

	// 1. Gỡ các lệnh chặn `user_blocks` đã hết hạn + chấm lại + báo DO (T4.12, ca 7 docs/10 §10 — 0 call Strava)
	const expiredBlocksRes = await expireUserBlocks(
		env,
		nowFn(),
		options.cronLogSink,
	);

	// 2. Lấy tối đa 20 bản ghi `pending`/`failed` có `attempts < 5`, cũ nhất trước (`idx_webhook_status`)
	//    Bỏ qua bản ghi đang có lease (waitUntil đang xử lý) để không gọi Strava trùng (review B1).
	const { results: candidateRows } = await env.DB.prepare(
		`SELECT id
		 FROM webhook_events
		 WHERE status IN ('pending', 'failed')
		   AND attempts < ?1
		   AND (locked_until IS NULL OR locked_until <= ?3)
		 ORDER BY received_at ASC, id ASC
		 LIMIT ?2`,
	)
		.bind(MAX_WEBHOOK_RETRY_ATTEMPTS, batchLimit, nowFn())
		.all<{ id: number }>();

	const webhookOutcomes: ProcessWebhookResult[] = [];
	let stoppedByBudget = false;
	let hitUpstreamRateLimit = false;

	for (const row of candidateRows) {
		if (isOverTimeBudget() || isOverCallBudget()) {
			stoppedByBudget = true;
			break;
		}

		const res = await processWebhookEvent(row.id, env, {
			stravaFetch: countingStravaFetch,
			now: nowFn,
			logSink: options.cronLogSink,
		});
		webhookOutcomes.push(res);

		if (res.outcome === "rate_limited_pending") {
			hitUpstreamRateLimit = true;
			stoppedByBudget = true;
			break;
		}
	}

	// 3. Chạy tiếp các tiến trình backfill đang dở nếu còn ngân sách thời gian và số call Strava
	let backfillUsersProcessed = 0;
	if (!hitUpstreamRateLimit && !isOverTimeBudget() && !isOverCallBudget()) {
		const remainingCalls = Math.max(0, maxStravaCalls - stravaCallsUsed);
		const backfillRes = await resumePendingBackfills(env, {
			stravaFetch: countingStravaFetch,
			now: nowFn,
			maxTotalStravaCalls: remainingCalls,
			shouldStop: isOverTimeBudget,
			logSink: options.cronLogSink,
		});
		backfillUsersProcessed = backfillRes.processedUsers;
		if (
			backfillRes.results.some(
				(r) =>
					r.outcome === "paused_near_limit" ||
					r.outcome === "paused_rate_limited",
			) ||
			isOverTimeBudget() ||
			isOverCallBudget()
		) {
			stoppedByBudget = true;
		}
	}

	// 4. Xác minh qua streams các hoạt động đang bị `NO_GPS` (backfill, đối soát, dữ liệu cũ — BR-06)
	if (!stoppedByBudget && !isOverTimeBudget() && !isOverCallBudget()) {
		await verifyPendingGps(env, {
			stravaFetch: countingStravaFetch,
			now: nowFn,
			nearLimitRatio: options.nearLimitRatio,
			shouldStop: () => isOverTimeBudget() || isOverCallBudget(),
			logSink: options.cronLogSink,
		});
	}

	return {
		kind: "five_minute_queue",
		eventsTransitioned: lifecycleRes.eventsTransitioned,
		expiredBlocksProcessed: expiredBlocksRes.expiredCount,
		webhooksSelected: candidateRows.length,
		webhooksProcessed: webhookOutcomes.length,
		backfillUsersProcessed,
		stravaCallsUsed,
		stoppedByBudget,
		webhookOutcomes,
	};
}

async function runThreeHourReconcileCron(
	env: Env,
	options: CronRunOptions,
): Promise<ThreeHourReconcileCronSummary> {
	const nowFn = options.now ?? (() => Math.floor(Date.now() / 1000));
	const clockMs = options.clockMs ?? (() => performance.now());
	const startedAtMs = clockMs();
	const maxDurationMs = options.maxDurationMs ?? DEFAULT_CRON_MAX_DURATION_MS;
	const maxStravaCalls = options.maxStravaCalls ?? Number.POSITIVE_INFINITY;
	const baseFetch =
		options.stravaFetch ?? ((input, init) => fetch(input, init));

	let httpStravaCalls = 0;
	const countingStravaFetch: typeof fetch = (input, init) => {
		if (isStravaUrl(input)) {
			httpStravaCalls += 1;
		}
		return baseFetch(input, init);
	};

	const isOverTimeBudget = () => clockMs() - startedAtMs >= maxDurationMs;

	const reconcileRes = await runReconcile(env, {
		activitySource: options.activitySource,
		stravaFetch: countingStravaFetch,
		now: nowFn,
		maxUsers: options.reconcileMaxUsers,
		maxStravaCalls,
		nearLimitRatio: options.nearLimitRatio,
		shouldStop: isOverTimeBudget,
		logSink: options.cronLogSink,
	});

	return {
		kind: "three_hour_reconcile",
		...reconcileRes,
		stravaCallsUsed: Math.max(reconcileRes.stravaCallsUsed, httpStravaCalls),
	};
}

async function runNightlyRescoreCron(
	env: Env,
	options: CronRunOptions,
): Promise<NightlyCronSummary> {
	const nowFn = options.now ?? (() => Math.floor(Date.now() / 1000));
	const now = nowFn();
	const clockMs = options.clockMs ?? (() => performance.now());
	const startedAtMs = clockMs();
	const maxDurationMs = options.maxDurationMs ?? DEFAULT_CRON_MAX_DURATION_MS;

	// 1. Dọn dữ liệu vận hành cũ (tuyệt đối KHÔNG đụng `audit_logs` — rule 03 §7, docs/20 T4.12):
	//    - `webhook_events` đã kết thúc > 30 ngày
	//    - `sessions` đã hết hạn
	//    - `rate_limits` của các cửa sổ cũ > 24 giờ
	//    - `backfill_jobs` đã `done` > 30 ngày
	const [
		purgeWebhooks,
		expiredSessionsPurged,
		rateLimitsPurged,
		purgeBackfills,
	] = await Promise.all([
		env.DB.prepare(
			`DELETE FROM webhook_events
			 WHERE received_at < ?1
			   AND (status IN ('done', 'ignored')
			        OR (status = 'failed' AND attempts >= ?2))`,
		)
			.bind(now - WEBHOOK_RETENTION_SECONDS, MAX_WEBHOOK_RETRY_ATTEMPTS)
			.run(),
		purgeExpiredSessions(env.DB, now),
		purgeStaleRateLimits(env.DB, now),
		env.DB.prepare(
			`DELETE FROM backfill_jobs
			 WHERE status = 'done'
			   AND updated_at < ?1`,
		)
			.bind(now - BACKFILL_DONE_RETENTION_SECONDS)
			.run(),
	]);

	const webhookEventsPurged = purgeWebhooks.meta.changes ?? 0;
	const completedBackfillsPurged = purgeBackfills.meta.changes ?? 0;

	// 2. VĐV lâu chưa chấm nhất đi trước (chưa có stats → đầu tiên): nếu đêm nay hết ngân sách thời gian,
	//    phần còn lại tự lên đầu hàng đêm sau thay vì bị bỏ mãi (review B3).
	const { results: participants } = await env.DB.prepare(
		`SELECT ep.event_id, ep.user_id
		 FROM events e
		 JOIN event_participants ep ON ep.event_id = e.id
		 LEFT JOIN user_event_stats s
		   ON s.event_id = ep.event_id AND s.user_id = ep.user_id
		 WHERE e.status IN ('running', 'grace')
		   AND e.blocked_at IS NULL
		 ORDER BY s.updated_at IS NOT NULL, s.updated_at ASC, e.id ASC, ep.user_id ASC`,
	).all<{ event_id: number; user_id: number }>();

	let participantsEvaluated = 0;
	let totalBatchStatements = 0;
	let totalRowsWritten = 0;
	let stoppedByBudget = false;
	const changedEventIds = new Set<number>();

	for (const pair of participants) {
		if (clockMs() - startedAtMs >= maxDurationMs) {
			stoppedByBudget = true;
			break;
		}

		const evalRes = await evaluateUser(
			env.DB,
			pair.event_id,
			pair.user_id,
			now,
		);
		participantsEvaluated += 1;
		totalBatchStatements += evalRes.batchStatements;
		totalRowsWritten += evalRes.rowsWritten;
		if (evalRes.skipped === null && evalRes.rowsWritten > 0) {
			changedEventIds.add(evalRes.eventId);
		}
	}

	// Gộp theo sự kiện: 100 VĐV trong 1 sự kiện chỉ phát tối đa 1 lệnh POST /changed tới DO (docs/19 T3.8)
	if (changedEventIds.size > 0) {
		await notifyLeaderboard(env, [...changedEventIds], undefined, {
			logSink: options.cronLogSink,
		});
	}

	return {
		kind: "nightly_rescore",
		participantsSelected: participants.length,
		participantsEvaluated,
		totalBatchStatements,
		totalRowsWritten,
		webhookEventsPurged,
		expiredSessionsPurged,
		rateLimitsPurged,
		completedBackfillsPurged,
		stoppedByBudget,
	};
}

function buildCronStateRecord(
	summary: CronRunSummary,
): Record<string, unknown> | null {
	if (summary.kind === "five_minute_queue") {
		return {
			kind: summary.kind,
			eventsTransitioned: summary.eventsTransitioned,
			expiredBlocksProcessed: summary.expiredBlocksProcessed,
			webhooksSelected: summary.webhooksSelected,
			webhooksProcessed: summary.webhooksProcessed,
			backfillUsersProcessed: summary.backfillUsersProcessed,
			stravaCallsUsed: summary.stravaCallsUsed,
			stoppedByBudget: summary.stoppedByBudget,
		};
	}
	if (summary.kind === "three_hour_reconcile") {
		return {
			kind: summary.kind,
			candidatesTotal: summary.candidatesTotal,
			usersProcessed: summary.usersProcessed,
			activitiesUpserted: summary.activitiesUpserted,
			detailsFetched: summary.detailsFetched,
			usersEvaluated: summary.usersEvaluated,
			reauthUsersDetected: summary.reauthUsersDetected,
			failedUsers: summary.failedUsers,
			eventsNotified: summary.eventsNotified,
			stravaCallsUsed: summary.stravaCallsUsed,
			stoppedByBudget: summary.stoppedByBudget,
			stoppedReason: summary.stoppedReason,
		};
	}
	if (summary.kind === "nightly_rescore") {
		return {
			kind: summary.kind,
			participantsSelected: summary.participantsSelected,
			participantsEvaluated: summary.participantsEvaluated,
			totalBatchStatements: summary.totalBatchStatements,
			totalRowsWritten: summary.totalRowsWritten,
			webhookEventsPurged: summary.webhookEventsPurged,
			expiredSessionsPurged: summary.expiredSessionsPurged,
			rateLimitsPurged: summary.rateLimitsPurged,
			completedBackfillsPurged: summary.completedBackfillsPurged,
			stoppedByBudget: summary.stoppedByBudget,
		};
	}
	return null;
}

/**
 * Thực thi một chu kỳ cron theo biểu thức `cron` và trả báo cáo tóm tắt (thuận tiện kiểm thử trực tiếp).
 */
export async function runCronSchedule(
	cron: string,
	env: Env,
	options: CronRunOptions = {},
): Promise<CronRunSummary> {
	const logSink = options.cronLogSink ?? ((line) => console.info(line));
	const nowFn = options.now ?? (() => Math.floor(Date.now() / 1000));
	const envCheck = validateEnvOnce(env);
	if (!envCheck.ok) {
		const keysLabel = envCheck.invalidKeys.join(", ");
		console.error(
			`[CONFIG_ERROR] Cron aborted due to invalid bindings: ${keysLabel}`,
		);
		throw new Error(`Invalid cron configuration: ${keysLabel}`);
	}

	let summary: CronRunSummary;
	if (cron === CRON_EVERY_5_MIN) {
		summary = await runFiveMinuteQueueCron(env, options);
	} else if (cron === CRON_EVERY_3_HOURS) {
		summary = await runThreeHourReconcileCron(env, options);
	} else if (cron === CRON_NIGHTLY_VN) {
		summary = await runNightlyRescoreCron(env, options);
	} else {
		summary = { kind: "unhandled_cron", cron };
	}

	const stateRecord = buildCronStateRecord(summary);
	if (stateRecord !== null) {
		await Promise.resolve()
			.then(() => recordCronRunState(env.DB, cron, stateRecord, nowFn()))
			.catch(() => {});
	}

	logSink(
		JSON.stringify({
			level: "info",
			event: "cron_completed",
			cron,
			kind: summary.kind,
			...(stateRecord ?? {}),
		}),
	);

	return summary;
}

export function createScheduledHandler(options: CronRunOptions = {}) {
	return async (
		controller: ScheduledController,
		env: Env,
		ctx?: ExecutionContext,
	): Promise<CronRunSummary> => {
		const task = runCronSchedule(controller.cron, env, options);
		if (ctx && typeof ctx.waitUntil === "function") {
			ctx.waitUntil(task);
		}
		return task;
	};
}

export const scheduled = createScheduledHandler();
