/**
 * Backfill hoạt động Strava khi VĐV mới kết nối hoặc tham gia sự kiện (T2.10 — docs/05 §6, docs/18 §8.2 & §8.10, rule 02/04).
 * - Phạm vi: từ `min(start_at)` của các sự kiện `upcoming`/`running`/`grace` user tham gia đến `now`.
 * - Phân trang `listActivities` (100/trang) → dừng ngay khi gặp trang rỗng `[]` → chỉ lưu hoạt động nằm trong cửa sổ sự kiện.
 * - `first_seen_at = start_at + elapsed_time_s` cho hoạt động phát hiện qua backfill (tránh `LATE_SYNC` oan).
 * - Chỉ gọi `getActivity` chi tiết cho môn hợp lệ khi luật sự kiện thực sự cần (`split_check.enabled` / `device_name` cho dedupe & anti-cheat).
 * - Khi `isNearLimit(rateLimit)` hoặc gặp `429 RateLimitedError` / chạm trần call mỗi lượt: lưu con trỏ vào `backfill_jobs`
 *   để cron 5 phút/lần (T2.12) chạy tiếp đúng trang / danh sách chi tiết còn dở.
 */

import { AppError } from "@shared/errors";
import { parseRules, type Rules } from "@shared/rules";
import { prepareSoftDelete, prepareUpsertActivity } from "../activities/repo";
import type { UserStatus } from "../auth/session";
import type { Env } from "../env";
import { evaluateUserAllEvents } from "../scoring/evaluate-user";
import {
	changedEventIdsFromEvaluation,
	notifyLeaderboard,
} from "../services/notify-leaderboard";
import type { ActivitySource } from "../sources/activity-source";
import { toSafeWebhookErrorCode } from "../webhooks/process";
import { DEFAULT_PER_PAGE, StravaActivitySource } from "./activity-source";
import {
	isNearLimit,
	NEAR_LIMIT_RATIO,
	RateLimitedError,
	StravaApiError,
	StravaClient,
	StravaReauthRequiredError,
} from "./client";
import { shouldFetchActivityDetail } from "./mapper";

const MAX_IN_CLAUSE_IDS = 90;
const UPSERT_BATCH_CHUNK = 50;
/** Việc `failed` được cron thử lại sau khoảng nghỉ này (trừ khi VĐV phải kết nối lại Strava). */
export const BACKFILL_FAILED_RETRY_SECONDS = 3 * 60 * 60;

export type BackfillOutcome =
	| "completed"
	| "no_active_events"
	| "ignored_unknown_or_revoked"
	| "paused_near_limit"
	| "paused_rate_limited"
	| "reauth_required"
	| "failed";

export interface BackfillResult {
	readonly userId: number;
	readonly outcome: BackfillOutcome;
	readonly pagesFetched: number;
	readonly summariesUpserted: number;
	readonly detailsFetched: number;
	readonly stravaCalls: number;
	readonly nextPage: number | null;
	readonly pendingDetailCount: number;
	readonly errorCode?: string;
}

export interface BackfillOptions {
	readonly activitySource?: ActivitySource;
	readonly stravaFetch?: typeof fetch;
	readonly now?: () => number;
	readonly perPage?: number;
	readonly nearLimitRatio?: number;
	/** Trần số call Strava tối đa cho một lần chạy (dùng bởi cron T2.12). */
	readonly maxStravaCalls?: number;
	/** Callback kiểm tra vượt ngân sách thời gian của cron. */
	readonly shouldStop?: () => boolean;
	/** Sink ghi log JSON (dùng cho thông báo lỗi DO). */
	readonly logSink?: (line: string) => void;
}

export interface ResumeBackfillsOptions extends BackfillOptions {
	readonly maxUsers?: number;
	readonly maxTotalStravaCalls?: number;
}

export interface ResumeBackfillsResult {
	readonly processedUsers: number;
	readonly totalStravaCalls: number;
	readonly results: BackfillResult[];
}

interface UserRow {
	id: number;
	strava_athlete_id: number;
	status: UserStatus;
}

interface ParticipatingEventRow {
	id: number;
	start_at: number;
	end_at: number;
	rules_json: string;
}

interface ParsedParticipatingEvent {
	readonly id: number;
	readonly startAt: number;
	readonly endAt: number;
	readonly rules: Rules;
}

interface BackfillJobRow {
	user_id: number;
	after_ts: number | null;
	before_ts: number | null;
	next_page: number;
	pending_detail_ids_json: string;
	status: "pending" | "running" | "done" | "failed";
}

interface ExistingActivityDetailState {
	id: number;
	distance_m: number;
	splits_json: string | null;
	device_name: string | null;
}

function parsePendingIds(raw: string | null | undefined): number[] {
	if (!raw) return [];
	try {
		const parsed: unknown = JSON.parse(raw);
		if (!Array.isArray(parsed)) return [];
		const seen = new Set<number>();
		for (const item of parsed) {
			if (typeof item === "number" && Number.isSafeInteger(item) && item > 0) {
				seen.add(item);
			}
		}
		return [...seen];
	} catch {
		return [];
	}
}

function resolveActivitySource(
	env: Env,
	nowFn: () => number,
	options: BackfillOptions,
): ActivitySource {
	if (options.activitySource) {
		return options.activitySource;
	}
	const client = new StravaClient({
		db: env.DB,
		clientId: env.STRAVA_CLIENT_ID,
		clientSecret: env.STRAVA_CLIENT_SECRET,
		tokenEncKey: env.TOKEN_ENC_KEY,
		fetch: options.stravaFetch,
		now: nowFn,
	});
	return new StravaActivitySource({
		client,
		now: nowFn,
	});
}

/**
 * Chuẩn bị câu lệnh xếp hàng / đặt lại tiến độ backfill về đầu cho `userId` (dùng khi `event:join` hoặc đăng nhập lần đầu).
 */
export function prepareEnqueueBackfill(
	db: D1Database,
	userId: number,
	nowSec = Math.floor(Date.now() / 1000),
): D1PreparedStatement {
	return db
		.prepare(
			`INSERT INTO backfill_jobs (
			   user_id, after_ts, before_ts, next_page, pending_detail_ids_json, status, last_error, updated_at
			 ) VALUES (?1, NULL, NULL, 1, '[]', 'pending', NULL, ?2)
			 ON CONFLICT(user_id) DO UPDATE SET
			   after_ts                = NULL,
			   before_ts               = NULL,
			   next_page               = 1,
			   pending_detail_ids_json = '[]',
			   status                  = 'pending',
			   last_error              = NULL,
			   updated_at              = excluded.updated_at`,
		)
		.bind(userId, nowSec);
}

export async function enqueueUserBackfill(
	db: D1Database,
	userId: number,
	nowSec = Math.floor(Date.now() / 1000),
): Promise<void> {
	await prepareEnqueueBackfill(db, userId, nowSec).run();
}

async function saveBackfillProgress(
	db: D1Database,
	params: {
		userId: number;
		afterTs: number | null;
		beforeTs: number | null;
		nextPage: number;
		pendingDetailIds: readonly number[];
		status: "pending" | "running" | "done" | "failed";
		lastError: string | null;
		now: number;
	},
): Promise<void> {
	await db
		.prepare(
			`INSERT INTO backfill_jobs (
			   user_id, after_ts, before_ts, next_page, pending_detail_ids_json, status, last_error, updated_at
			 ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
			 ON CONFLICT(user_id) DO UPDATE SET
			   after_ts                = excluded.after_ts,
			   before_ts               = excluded.before_ts,
			   next_page               = excluded.next_page,
			   pending_detail_ids_json = excluded.pending_detail_ids_json,
			   status                  = excluded.status,
			   last_error              = excluded.last_error,
			   updated_at              = excluded.updated_at`,
		)
		.bind(
			params.userId,
			params.afterTs,
			params.beforeTs,
			params.nextPage,
			JSON.stringify(params.pendingDetailIds),
			params.status,
			params.lastError,
			params.now,
		)
		.run();
}

async function loadExistingDetailStates(
	db: D1Database,
	activityIds: readonly number[],
): Promise<Map<number, ExistingActivityDetailState>> {
	const map = new Map<number, ExistingActivityDetailState>();
	if (activityIds.length === 0) return map;

	for (
		let offset = 0;
		offset < activityIds.length;
		offset += MAX_IN_CLAUSE_IDS
	) {
		const chunk = activityIds.slice(offset, offset + MAX_IN_CLAUSE_IDS);
		const placeholders = chunk.map((_, idx) => `?${idx + 1}`).join(", ");
		const { results } = await db
			.prepare(
				`SELECT id, distance_m, splits_json, device_name
				 FROM activities
				 WHERE id IN (${placeholders})`,
			)
			.bind(...chunk)
			.all<ExistingActivityDetailState>();
		for (const r of results) {
			map.set(r.id, r);
		}
	}
	return map;
}

async function runChunkedBatch(
	db: D1Database,
	statements: readonly D1PreparedStatement[],
): Promise<void> {
	for (
		let offset = 0;
		offset < statements.length;
		offset += UPSERT_BATCH_CHUNK
	) {
		const slice = statements.slice(offset, offset + UPSERT_BATCH_CHUNK);
		if (slice.length > 0) {
			await db.batch([...slice]);
		}
	}
}

/**
 * Thực thi (hoặc chạy tiếp) backfill cho một `userId`.
 */
export async function runUserBackfill(
	userId: number,
	env: Env,
	options: BackfillOptions = {},
): Promise<BackfillResult> {
	const db = env.DB;
	const nowFn = options.now ?? (() => Math.floor(Date.now() / 1000));
	const now = nowFn();
	const perPage = options.perPage ?? DEFAULT_PER_PAGE;
	const nearLimitRatio = options.nearLimitRatio ?? NEAR_LIMIT_RATIO;
	const maxStravaCalls = options.maxStravaCalls ?? Number.POSITIVE_INFINITY;

	const user = await db
		.prepare("SELECT id, strava_athlete_id, status FROM users WHERE id = ?1")
		.bind(userId)
		.first<UserRow>();

	if (!user || user.status === "revoked") {
		if (user) {
			await db
				.prepare("DELETE FROM backfill_jobs WHERE user_id = ?1")
				.bind(userId)
				.run();
		}
		return {
			userId,
			outcome: "ignored_unknown_or_revoked",
			pagesFetched: 0,
			summariesUpserted: 0,
			detailsFetched: 0,
			stravaCalls: 0,
			nextPage: null,
			pendingDetailCount: 0,
		};
	}

	const { results: rawEvents } = await db
		.prepare(
			`SELECT e.id, e.start_at, e.end_at, e.rules_json
			 FROM event_participants ep
			 JOIN events e ON e.id = ep.event_id
			 WHERE ep.user_id = ?1
			   AND e.status IN ('upcoming', 'running', 'grace', 'awaiting_finalize')
			   AND e.blocked_at IS NULL
			 ORDER BY e.start_at ASC, e.id ASC`,
		)
		.bind(userId)
		.all<ParticipatingEventRow>();

	const existingJob = await db
		.prepare(
			`SELECT user_id, after_ts, before_ts, next_page, pending_detail_ids_json, status
			 FROM backfill_jobs
			 WHERE user_id = ?1`,
		)
		.bind(userId)
		.first<BackfillJobRow>();

	if (rawEvents.length === 0) {
		if (existingJob) {
			await saveBackfillProgress(db, {
				userId,
				afterTs: null,
				beforeTs: null,
				nextPage: 0,
				pendingDetailIds: [],
				status: "done",
				lastError: null,
				now,
			});
		}
		return {
			userId,
			outcome: "no_active_events",
			pagesFetched: 0,
			summariesUpserted: 0,
			detailsFetched: 0,
			stravaCalls: 0,
			nextPage: null,
			pendingDetailCount: 0,
		};
	}

	const events: ParsedParticipatingEvent[] = rawEvents.map((ev) => ({
		id: ev.id,
		startAt: ev.start_at,
		endAt: ev.end_at,
		rules: parseRules(ev.rules_json),
	}));

	const minStartAt = Math.min(...events.map((e) => e.startAt));
	const evaluateAndNotifyUser = async (): Promise<void> => {
		const evalRes = await evaluateUserAllEvents(db, userId, now);
		await notifyLeaderboard(
			env,
			changedEventIdsFromEvaluation(evalRes),
			[userId],
			{ logSink: options.logSink },
		);
	};

	// Chỉ tham gia sự kiện upcoming chưa tới giờ mở màn → không có hoạt động quá khứ để lấy từ Strava
	if (minStartAt > now) {
		await evaluateAndNotifyUser();
		await saveBackfillProgress(db, {
			userId,
			afterTs: minStartAt,
			beforeTs: now,
			nextPage: 0,
			pendingDetailIds: [],
			status: "done",
			lastError: null,
			now,
		});
		return {
			userId,
			outcome: "completed",
			pagesFetched: 0,
			summariesUpserted: 0,
			detailsFetched: 0,
			stravaCalls: 0,
			nextPage: null,
			pendingDetailCount: 0,
		};
	}

	const canResumeExisting =
		existingJob !== null &&
		existingJob.status !== "done" &&
		existingJob.after_ts !== null &&
		existingJob.before_ts !== null;

	const afterTs = canResumeExisting
		? (existingJob.after_ts as number)
		: minStartAt;
	const beforeTs = canResumeExisting ? (existingJob.before_ts as number) : now;
	let nextPage = canResumeExisting ? existingJob.next_page : 1;
	const pendingDetailIds = canResumeExisting
		? parsePendingIds(existingJob.pending_detail_ids_json)
		: [];
	const pendingSet = new Set<number>(pendingDetailIds);

	let pagesFetched = 0;
	let summariesUpserted = 0;
	let detailsFetched = 0;
	let stravaCalls = 0;
	let mutatedActivities = false;

	await saveBackfillProgress(db, {
		userId,
		afterTs,
		beforeTs,
		nextPage,
		pendingDetailIds,
		status: "running",
		lastError: null,
		now,
	});

	const source = resolveActivitySource(env, nowFn, options);

	try {
		// ─── Pha 1: Phân trang danh sách tóm tắt (`per_page = 100`), dừng ở trang rỗng ───
		while (nextPage >= 1) {
			if (stravaCalls >= maxStravaCalls || options.shouldStop?.() === true) {
				if (mutatedActivities) {
					await evaluateAndNotifyUser();
				}
				await saveBackfillProgress(db, {
					userId,
					afterTs,
					beforeTs,
					nextPage,
					pendingDetailIds,
					status: "pending",
					lastError: null,
					now,
				});
				return {
					userId,
					outcome: "paused_near_limit",
					pagesFetched,
					summariesUpserted,
					detailsFetched,
					stravaCalls,
					nextPage,
					pendingDetailCount: pendingDetailIds.length,
				};
			}

			const pageRes = await source.listActivities(userId, {
				after: afterTs,
				before: beforeTs,
				page: nextPage,
				perPage,
				now,
			});
			stravaCalls += 1;
			pagesFetched += 1;

			// Dừng ngay khi gặp trang rỗng `[]`
			if (pageRes.activities.length === 0) {
				nextPage = 0;
				if (
					isNearLimit(pageRes.rateLimit, nearLimitRatio) &&
					pendingDetailIds.length > 0
				) {
					if (mutatedActivities) {
						await evaluateAndNotifyUser();
					}
					await saveBackfillProgress(db, {
						userId,
						afterTs,
						beforeTs,
						nextPage: 0,
						pendingDetailIds,
						status: "pending",
						lastError: null,
						now,
					});
					return {
						userId,
						outcome: "paused_near_limit",
						pagesFetched,
						summariesUpserted,
						detailsFetched,
						stravaCalls,
						nextPage: null,
						pendingDetailCount: pendingDetailIds.length,
					};
				}
				break;
			}

			// Chỉ giữ hoạt động của đúng chủ tài khoản và nằm trong cửa sổ `[start_at, end_at]` của ≥ 1 sự kiện đang tham gia
			const inWindow = pageRes.activities.filter((item) => {
				if (item.ownerExternalId !== String(user.strava_athlete_id)) {
					return false;
				}
				return events.some(
					(ev) =>
						item.row.start_at >= ev.startAt && item.row.start_at <= ev.endAt,
				);
			});

			if (inWindow.length > 0) {
				const existingMap = await loadExistingDetailStates(
					db,
					inWindow.map((item) => item.row.id),
				);

				await runChunkedBatch(
					db,
					inWindow.map((item) => prepareUpsertActivity(db, item.row)),
				);
				summariesUpserted += inWindow.length;
				mutatedActivities = true;

				for (const item of inWindow) {
					const matchingEvents = events.filter(
						(ev) =>
							item.row.start_at >= ev.startAt && item.row.start_at <= ev.endAt,
					);
					const needsDetailByRule = matchingEvents.some((ev) =>
						shouldFetchActivityDetail(item.row, ev.rules),
					);
					if (!needsDetailByRule) continue;

					const prev = existingMap.get(item.row.id);
					const alreadyHasDetail =
						prev !== undefined &&
						Math.abs(prev.distance_m - item.row.distance_m) <= 1e-6 &&
						prev.splits_json !== null &&
						prev.device_name !== null;

					if (!alreadyHasDetail && !pendingSet.has(item.row.id)) {
						pendingSet.add(item.row.id);
						pendingDetailIds.push(item.row.id);
					}
				}
			}

			nextPage += 1;

			if (
				isNearLimit(pageRes.rateLimit, nearLimitRatio) ||
				stravaCalls >= maxStravaCalls
			) {
				if (mutatedActivities) {
					await evaluateAndNotifyUser();
				}
				await saveBackfillProgress(db, {
					userId,
					afterTs,
					beforeTs,
					nextPage,
					pendingDetailIds,
					status: "pending",
					lastError: null,
					now,
				});
				return {
					userId,
					outcome: "paused_near_limit",
					pagesFetched,
					summariesUpserted,
					detailsFetched,
					stravaCalls,
					nextPage,
					pendingDetailCount: pendingDetailIds.length,
				};
			}
		}

		// ─── Pha 2: Lấy chi tiết (`getActivity`) cho các hoạt động môn hợp lệ cần splits/device ───
		while (pendingDetailIds.length > 0) {
			if (stravaCalls >= maxStravaCalls || options.shouldStop?.() === true) {
				if (mutatedActivities) {
					await evaluateAndNotifyUser();
				}
				await saveBackfillProgress(db, {
					userId,
					afterTs,
					beforeTs,
					nextPage: 0,
					pendingDetailIds,
					status: "pending",
					lastError: null,
					now,
				});
				return {
					userId,
					outcome: "paused_near_limit",
					pagesFetched,
					summariesUpserted,
					detailsFetched,
					stravaCalls,
					nextPage: null,
					pendingDetailCount: pendingDetailIds.length,
				};
			}

			const actId = pendingDetailIds[0];
			if (actId === undefined) break;

			const detailRes = await source.getActivity(userId, String(actId), {
				now,
			});
			stravaCalls += 1;
			pendingDetailIds.shift();
			pendingSet.delete(actId);

			if (detailRes.activity === null) {
				await prepareSoftDelete(db, actId, now, userId).run();
				mutatedActivities = true;
			} else if (
				detailRes.activity.ownerExternalId === String(user.strava_athlete_id)
			) {
				// Bảo toàn `first_seen_at = start_at + elapsed_time_s` cho backfill (docs/18 §8.2)
				const backfillRow = {
					...detailRes.activity.row,
					first_seen_at:
						detailRes.activity.row.start_at +
						detailRes.activity.row.elapsed_time_s,
				};
				await prepareUpsertActivity(db, backfillRow).run();
				detailsFetched += 1;
				mutatedActivities = true;
			}

			if (
				pendingDetailIds.length > 0 &&
				(isNearLimit(detailRes.rateLimit, nearLimitRatio) ||
					stravaCalls >= maxStravaCalls)
			) {
				await evaluateAndNotifyUser();
				await saveBackfillProgress(db, {
					userId,
					afterTs,
					beforeTs,
					nextPage: 0,
					pendingDetailIds,
					status: "pending",
					lastError: null,
					now,
				});
				return {
					userId,
					outcome: "paused_near_limit",
					pagesFetched,
					summariesUpserted,
					detailsFetched,
					stravaCalls,
					nextPage: null,
					pendingDetailCount: pendingDetailIds.length,
				};
			}
		}

		// Hoàn tất toàn bộ trang tóm tắt + chi tiết → chấm lại toàn bộ sự kiện liên quan & báo DO 1 lần
		await evaluateAndNotifyUser();
		await saveBackfillProgress(db, {
			userId,
			afterTs,
			beforeTs,
			nextPage: 0,
			pendingDetailIds: [],
			status: "done",
			lastError: null,
			now,
		});

		return {
			userId,
			outcome: "completed",
			pagesFetched,
			summariesUpserted,
			detailsFetched,
			stravaCalls,
			nextPage: null,
			pendingDetailCount: 0,
		};
	} catch (err) {
		if (mutatedActivities) {
			await evaluateAndNotifyUser().catch(() => {});
		}

		if (
			err instanceof RateLimitedError ||
			(err instanceof AppError && err.code === "RATE_LIMITED")
		) {
			await saveBackfillProgress(db, {
				userId,
				afterTs,
				beforeTs,
				nextPage,
				pendingDetailIds,
				status: "pending",
				lastError: "RATE_LIMITED",
				now,
			});
			return {
				userId,
				outcome: "paused_rate_limited",
				pagesFetched,
				summariesUpserted,
				detailsFetched,
				stravaCalls,
				nextPage: nextPage >= 1 ? nextPage : null,
				pendingDetailCount: pendingDetailIds.length,
				errorCode: "RATE_LIMITED",
			};
		}

		if (
			err instanceof StravaReauthRequiredError ||
			(err instanceof AppError && err.code === "STRAVA_REAUTH_REQUIRED")
		) {
			await db.batch([
				db.prepare("DELETE FROM strava_tokens WHERE user_id = ?1").bind(userId),
				db
					.prepare(
						"UPDATE backfill_jobs SET status = 'failed', last_error = 'STRAVA_REAUTH_REQUIRED', updated_at = ?1 WHERE user_id = ?2",
					)
					.bind(now, userId),
			]);
			return {
				userId,
				outcome: "reauth_required",
				pagesFetched,
				summariesUpserted,
				detailsFetched,
				stravaCalls,
				nextPage: nextPage >= 1 ? nextPage : null,
				pendingDetailCount: pendingDetailIds.length,
				errorCode: "STRAVA_REAUTH_REQUIRED",
			};
		}

		const safeCode = toSafeWebhookErrorCode(err);
		const isTransientUpstream =
			err instanceof StravaApiError &&
			(err.upstreamStatus === 0 || err.upstreamStatus >= 500);
		await saveBackfillProgress(db, {
			userId,
			afterTs,
			beforeTs,
			nextPage,
			pendingDetailIds,
			status: isTransientUpstream ? "pending" : "failed",
			lastError: safeCode,
			now,
		});
		return {
			userId,
			outcome: "failed",
			pagesFetched,
			summariesUpserted,
			detailsFetched,
			stravaCalls,
			nextPage: nextPage >= 1 ? nextPage : null,
			pendingDetailCount: pendingDetailIds.length,
			errorCode: safeCode,
		};
	}
}

/**
 * Quét các bản ghi `backfill_jobs` còn dở (`pending` / `running`) theo thứ tự cũ nhất trước để chạy tiếp (dùng ở cron T2.12),
 * sau đó thử lại việc `failed` đã nghỉ đủ `BACKFILL_FAILED_RETRY_SECONDS`.
 */
export async function resumePendingBackfills(
	env: Env,
	options: ResumeBackfillsOptions = {},
): Promise<ResumeBackfillsResult> {
	const maxUsers = options.maxUsers ?? 10;
	const maxTotalCalls = options.maxTotalStravaCalls ?? Number.POSITIVE_INFINITY;

	const now = options.now?.() ?? Math.floor(Date.now() / 1000);

	const { results: jobs } = await env.DB.prepare(
		`SELECT user_id
		 FROM backfill_jobs
		 WHERE status IN ('pending', 'running')
		    OR (status = 'failed'
		        AND COALESCE(last_error, '') != 'STRAVA_REAUTH_REQUIRED'
		        AND updated_at <= ?2)
		 ORDER BY status = 'failed', updated_at ASC
		 LIMIT ?1`,
	)
		.bind(maxUsers, now - BACKFILL_FAILED_RETRY_SECONDS)
		.all<{ user_id: number }>();

	const results: BackfillResult[] = [];
	let totalStravaCalls = 0;

	for (const job of jobs) {
		const remainingBudget = maxTotalCalls - totalStravaCalls;
		if (remainingBudget <= 0 || options.shouldStop?.() === true) break;

		const perUserCap =
			options.maxStravaCalls !== undefined
				? Math.min(options.maxStravaCalls, remainingBudget)
				: remainingBudget;

		const res = await runUserBackfill(job.user_id, env, {
			...options,
			maxStravaCalls: perUserCap,
		});
		results.push(res);
		totalStravaCalls += res.stravaCalls;

		if (
			res.outcome === "paused_near_limit" ||
			res.outcome === "paused_rate_limited"
		) {
			break;
		}
	}

	return {
		processedUsers: results.length,
		totalStravaCalls,
		results,
	};
}
