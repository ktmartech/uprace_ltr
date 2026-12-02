// Bộ điều phối Cron Triggers (T2.12 + docs/19 §8.6 — docs/03 §2.3, docs/18 §5 & §8.7, rule 02, rule 04):
// - Mỗi 5 phút ("*/5 * * * *"): tự chuyển trạng thái sự kiện công khai chưa bị khoá
//   (`upcoming → running → grace → awaiting_finalize`, 0 call Strava, không bao giờ tự sang `finalized`),
//   xử lý lại `webhook_events` đang `pending`/`failed` (`attempts < 5`, lô ≤ 20, cũ nhất trước)
//   và chạy tiếp `backfill_jobs` còn dở, dưới giới hạn thời gian (`maxDurationMs`) và số call Strava (`maxStravaCalls`).
// - 00:00 giờ Việt Nam ("0 17 * * *"): dọn `webhook_events` cũ hơn 30 ngày, rồi chấm lại toàn bộ VĐV thuộc các
//   sự kiện `running`/`grace` chưa bị khoá (VĐV lâu chưa chấm nhất trước).

import { type Env, validateEnvOnce } from "./env";
import { evaluateUser } from "./scoring/evaluate-user";
import { notifyLeaderboard } from "./services/notify-leaderboard";
import { resumePendingBackfills } from "./strava/backfill";
import {
	type ProcessWebhookResult,
	processWebhookEvent,
} from "./webhooks/process";

export const CRON_EVERY_5_MIN = "*/5 * * * *";
export const CRON_NIGHTLY_VN = "0 17 * * *";

export const MAX_WEBHOOK_RETRY_ATTEMPTS = 5;
export const MAX_WEBHOOK_RETRY_BATCH = 20;
export const DEFAULT_CRON_MAX_DURATION_MS = 25_000;
export const DEFAULT_CRON_MAX_STRAVA_CALLS = 25;
/** Giữ `webhook_events` đã xong/bỏ qua/hết lượt thử trong 30 ngày rồi xoá (review P2). */
export const WEBHOOK_RETENTION_SECONDS = 30 * 24 * 60 * 60;

export interface CronRunOptions {
	readonly stravaFetch?: typeof fetch;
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
	readonly cronLogSink?: (line: string) => void;
}

export interface EventStatusTransitionResult {
	readonly eventsTransitioned: number;
	readonly toRunning: number;
	readonly toGrace: number;
	readonly toAwaitingFinalize: number;
}

export interface FiveMinCronSummary {
	readonly kind: "five_minute_queue";
	readonly eventsTransitioned: number;
	readonly webhooksSelected: number;
	readonly webhooksProcessed: number;
	readonly backfillUsersProcessed: number;
	readonly stravaCallsUsed: number;
	readonly stoppedByBudget: boolean;
	readonly webhookOutcomes: ProcessWebhookResult[];
}

export interface NightlyCronSummary {
	readonly kind: "nightly_rescore";
	readonly participantsSelected: number;
	readonly participantsEvaluated: number;
	readonly totalBatchStatements: number;
	readonly totalRowsWritten: number;
	readonly webhookEventsPurged: number;
	readonly stoppedByBudget: boolean;
}

export interface UnknownCronSummary {
	readonly kind: "unhandled_cron";
	readonly cron: string;
}

export type CronRunSummary =
	| FiveMinCronSummary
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

	// 1. Lấy tối đa 20 bản ghi `pending`/`failed` có `attempts < 5`, cũ nhất trước (`idx_webhook_status`)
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

	// 2. Chạy tiếp các tiến trình backfill đang dở nếu còn ngân sách thời gian và số call Strava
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

	return {
		kind: "five_minute_queue",
		eventsTransitioned: lifecycleRes.eventsTransitioned,
		webhooksSelected: candidateRows.length,
		webhooksProcessed: webhookOutcomes.length,
		backfillUsersProcessed,
		stravaCallsUsed,
		stoppedByBudget,
		webhookOutcomes,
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

	// 1. Dọn hàng đợi webhook đã kết thúc quá hạn lưu (dùng `idx_webhook_status`), tránh bảng phình mãi (review P2)
	const purge = await env.DB.prepare(
		`DELETE FROM webhook_events
		 WHERE received_at < ?1
		   AND (status IN ('done', 'ignored')
		        OR (status = 'failed' AND attempts >= ?2))`,
	)
		.bind(now - WEBHOOK_RETENTION_SECONDS, MAX_WEBHOOK_RETRY_ATTEMPTS)
		.run();
	const webhookEventsPurged = purge.meta.changes ?? 0;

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
		stoppedByBudget,
	};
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
	} else if (cron === CRON_NIGHTLY_VN) {
		summary = await runNightlyRescoreCron(env, options);
	} else {
		summary = { kind: "unhandled_cron", cron };
	}

	logSink(
		JSON.stringify({
			level: "info",
			event: "cron_completed",
			cron,
			kind: summary.kind,
			...(summary.kind === "five_minute_queue"
				? {
						eventsTransitioned: summary.eventsTransitioned,
						webhooksProcessed: summary.webhooksProcessed,
						backfillUsersProcessed: summary.backfillUsersProcessed,
						stravaCallsUsed: summary.stravaCallsUsed,
						stoppedByBudget: summary.stoppedByBudget,
					}
				: summary.kind === "nightly_rescore"
					? {
							participantsSelected: summary.participantsSelected,
							participantsEvaluated: summary.participantsEvaluated,
							totalBatchStatements: summary.totalBatchStatements,
							totalRowsWritten: summary.totalRowsWritten,
							webhookEventsPurged: summary.webhookEventsPurged,
							stoppedByBudget: summary.stoppedByBudget,
						}
					: {}),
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
