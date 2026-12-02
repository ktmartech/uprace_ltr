// Đối soát định kỳ 3 giờ/lần ("0 */3 * * *" — T4.12, docs/03 §2.3 & §5, docs/20 §5 T4.12, rule 02/03/04):
// - Tìm VĐV `u.status = 'active'` có dòng trong `strava_tokens` thuộc ≥ 1 sự kiện `running`/`grace` công khai chưa bị khoá.
// - Sắp xếp theo lần đối soát cũ nhất trước (lưu con trỏ `{ [userId]: lastReconciledEpoch }` tại `app_state["reconcile:user_cursors"]`;
//   VĐV chưa từng đối soát đi đầu tiên để khi chạm trần 25 VĐV hoặc dừng ở 80% quota thì chu kỳ kế tiếp tự chạy tiếp phần còn lại).
// - Gọi `listActivities(after = now - 72h, page = 1, perPage = 50)`.
// - Hoạt động đã tồn tại trong `activities` và không đổi gì (đủ chi tiết khi luật yêu cầu) → 0 ghi D1, 0 chấm lại.
// - Hoạt động mới lỡ webhook đặt `first_seen_at = now` (docs/18 §8.2; bài cũ giữ `min(activities.first_seen_at, now)` qua `prepareUpsertActivity`).
// - Cuối lượt đối soát: gộp đúng 1 lần `notifyLeaderboard` cho mọi sự kiện có thay đổi.

import { AppError } from "@shared/errors";
import { parseRules, type Rules } from "@shared/rules";
import {
	prepareRecordChanges,
	prepareSoftDelete,
	prepareUpsertActivity,
} from "../activities/repo";
import type { Env } from "../env";
import { evaluateUserAllEvents } from "../scoring/evaluate-user";
import { readAppStateValue, setAppStateValue } from "../services/app-state";
import {
	changedEventIdsFromEvaluation,
	notifyLeaderboard,
} from "../services/notify-leaderboard";
import type { ActivitySource } from "../sources/activity-source";
import { StravaActivitySource } from "./activity-source";
import {
	isNearLimit,
	NEAR_LIMIT_RATIO,
	RateLimitedError,
	StravaApiError,
	StravaClient,
	StravaReauthRequiredError,
} from "./client";
import {
	type ActivityRow,
	diffActivity,
	shouldFetchActivityDetail,
} from "./mapper";

export const APP_STATE_RECONCILE_CURSORS_KEY = "reconcile:user_cursors";
export const MAX_RECONCILE_USERS_PER_RUN = 25;
export const RECONCILE_LOOKBACK_SECONDS = 72 * 3600;
export const RECONCILE_PER_PAGE = 50;

const MAX_IN_CLAUSE_IDS = 90;
const UPSERT_BATCH_CHUNK = 50;
const CURSOR_RETENTION_SECONDS = 30 * 86_400;

export type ReconcileStoppedReason =
	| "user_cap"
	| "near_limit"
	| "rate_limited"
	| "call_budget"
	| "time_budget"
	| null;

export interface ReconcileOptions {
	readonly activitySource?: ActivitySource;
	readonly stravaFetch?: typeof fetch;
	readonly now?: () => number;
	readonly maxUsers?: number;
	readonly maxStravaCalls?: number;
	readonly nearLimitRatio?: number;
	readonly shouldStop?: () => boolean;
	readonly logSink?: (line: string) => void;
}

export interface ReconcileSummary {
	readonly candidatesTotal: number;
	readonly usersProcessed: number;
	readonly activitiesUpserted: number;
	readonly detailsFetched: number;
	readonly usersEvaluated: number;
	readonly reauthUsersDetected: number;
	readonly failedUsers: number;
	readonly eventsNotified: number;
	readonly stravaCallsUsed: number;
	readonly stoppedByBudget: boolean;
	readonly stoppedReason: ReconcileStoppedReason;
}

interface ActiveEventRow {
	id: number;
	start_at: number;
	end_at: number;
	rules_json: string;
}

interface ParsedReconcileEvent {
	readonly id: number;
	readonly startAt: number;
	readonly endAt: number;
	readonly rules: Rules;
}

interface CandidateJoinRow {
	user_id: number;
	strava_athlete_id: number;
	event_id: number;
}

interface ReconcileCandidate {
	readonly userId: number;
	readonly stravaAthleteId: number;
	readonly events: readonly ParsedReconcileEvent[];
	readonly lastReconciledAt: number | null;
}

interface ExistingActivityStateRow {
	id: number;
	distance_m: number;
	moving_time_s: number;
	elapsed_time_s: number;
	sport_type: string;
	visibility: string | null;
	manual: number;
	splits_json: string | null;
	device_name: string | null;
	deleted_at: number | null;
}

function parseReconcileCursors(
	raw: unknown,
	minKeepEpoch: number,
): Record<string, number> {
	const out: Record<string, number> = {};
	if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
		return out;
	}
	for (const [k, v] of Object.entries(raw)) {
		if (
			/^[1-9]\d*$/.test(k) &&
			typeof v === "number" &&
			Number.isFinite(v) &&
			v >= minKeepEpoch
		) {
			out[k] = Math.floor(v);
		}
	}
	return out;
}

function resolveActivitySource(
	env: Env,
	nowFn: () => number,
	options: ReconcileOptions,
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

async function loadExistingActivityStates(
	db: D1Database,
	activityIds: readonly number[],
): Promise<Map<number, ExistingActivityStateRow>> {
	const map = new Map<number, ExistingActivityStateRow>();
	if (activityIds.length === 0) {
		return map;
	}

	for (
		let offset = 0;
		offset < activityIds.length;
		offset += MAX_IN_CLAUSE_IDS
	) {
		const chunk = activityIds.slice(offset, offset + MAX_IN_CLAUSE_IDS);
		const placeholders = chunk.map((_, idx) => `?${idx + 1}`).join(", ");
		const { results } = await db
			.prepare(
				`SELECT
				   id, distance_m, moving_time_s, elapsed_time_s,
				   sport_type, visibility, manual, splits_json, device_name, deleted_at
				 FROM activities
				 WHERE id IN (${placeholders})`,
			)
			.bind(...chunk)
			.all<ExistingActivityStateRow>();

		for (const row of results) {
			map.set(row.id, row);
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

function isSummaryUnchanged(
	prev: ExistingActivityStateRow,
	next: ActivityRow,
): boolean {
	return (
		prev.deleted_at === null &&
		Math.abs(prev.distance_m - next.distance_m) <= 1e-6 &&
		prev.moving_time_s === next.moving_time_s &&
		prev.elapsed_time_s === next.elapsed_time_s &&
		prev.sport_type === next.sport_type &&
		(prev.visibility ?? null) === (next.visibility ?? null) &&
		prev.manual === next.manual
	);
}

function needsDetailForEvents(
	prev: ExistingActivityStateRow | undefined,
	summaryRow: ActivityRow,
	matchingEvents: readonly ParsedReconcileEvent[],
): boolean {
	const effectiveRow = {
		...summaryRow,
		device_name: summaryRow.device_name ?? prev?.device_name ?? null,
	};

	const needsByRule = matchingEvents.some((ev) =>
		shouldFetchActivityDetail(effectiveRow, ev.rules),
	);
	if (!needsByRule) {
		return false;
	}

	if (prev === undefined || prev.deleted_at !== null) {
		return true;
	}

	if (Math.abs(prev.distance_m - summaryRow.distance_m) > 1e-6) {
		return true;
	}

	const needsSplits = matchingEvents.some(
		(ev) =>
			shouldFetchActivityDetail(effectiveRow, ev.rules) &&
			ev.rules.split_check.enabled,
	);
	if (needsSplits && prev.splits_json === null) {
		return true;
	}

	const needsDevice = matchingEvents.some(
		(ev) =>
			shouldFetchActivityDetail(summaryRow, ev.rules) &&
			(ev.rules.dedupe.enabled ||
				ev.rules.anti_cheat.enabled ||
				ev.rules.wearable_required_above_km !== null),
	);
	if (
		needsDevice &&
		prev.device_name === null &&
		summaryRow.device_name === null
	) {
		return true;
	}

	return false;
}

export async function runReconcile(
	env: Env,
	options: ReconcileOptions = {},
): Promise<ReconcileSummary> {
	const db = env.DB;
	const nowFn = options.now ?? (() => Math.floor(Date.now() / 1000));
	const now = nowFn();
	const maxUsers = Math.max(1, options.maxUsers ?? MAX_RECONCILE_USERS_PER_RUN);
	const maxStravaCalls = options.maxStravaCalls ?? Number.POSITIVE_INFINITY;
	const nearLimitRatio = options.nearLimitRatio ?? NEAR_LIMIT_RATIO;

	// 1. Tải các sự kiện công khai đang `running`/`grace` chưa bị khoá (parse rules 1 lần/sự kiện, tránh N+1)
	const { results: rawEvents } = await db
		.prepare(
			`SELECT id, start_at, end_at, rules_json
			 FROM events
			 WHERE status IN ('running', 'grace')
			   AND blocked_at IS NULL
			   AND published = 1
			 ORDER BY id ASC`,
		)
		.all<ActiveEventRow>();

	if (rawEvents.length === 0) {
		return {
			candidatesTotal: 0,
			usersProcessed: 0,
			activitiesUpserted: 0,
			detailsFetched: 0,
			usersEvaluated: 0,
			reauthUsersDetected: 0,
			failedUsers: 0,
			eventsNotified: 0,
			stravaCallsUsed: 0,
			stoppedByBudget: false,
			stoppedReason: null,
		};
	}

	const eventsById = new Map<number, ParsedReconcileEvent>();
	for (const ev of rawEvents) {
		eventsById.set(ev.id, {
			id: ev.id,
			startAt: ev.start_at,
			endAt: ev.end_at,
			rules: parseRules(ev.rules_json),
		});
	}

	// 2. Tải VĐV `active` có dòng trong `strava_tokens` đang tham gia các sự kiện trên
	const { results: joinRows } = await db
		.prepare(
			`SELECT u.id AS user_id, u.strava_athlete_id, ep.event_id
			 FROM users u
			 JOIN strava_tokens st ON st.user_id = u.id
			 JOIN event_participants ep ON ep.user_id = u.id
			 JOIN events e ON e.id = ep.event_id
			 WHERE u.status = 'active'
			   AND e.status IN ('running', 'grace')
			   AND e.blocked_at IS NULL
			   AND e.published = 1
			 ORDER BY u.id ASC, ep.event_id ASC`,
		)
		.all<CandidateJoinRow>();

	if (joinRows.length === 0) {
		return {
			candidatesTotal: 0,
			usersProcessed: 0,
			activitiesUpserted: 0,
			detailsFetched: 0,
			usersEvaluated: 0,
			reauthUsersDetected: 0,
			failedUsers: 0,
			eventsNotified: 0,
			stravaCallsUsed: 0,
			stoppedByBudget: false,
			stoppedReason: null,
		};
	}

	// 3. Đọc con trỏ đối soát lần cuối từ `app_state` và sắp xếp cũ nhất trước (chưa từng đối soát đi đầu tiên)
	const storedCursors = await readAppStateValue<Record<string, unknown>>(
		db,
		APP_STATE_RECONCILE_CURSORS_KEY,
	);
	const cursors = parseReconcileCursors(
		storedCursors?.value,
		now - CURSOR_RETENTION_SECONDS,
	);

	const grouped = new Map<
		number,
		{ stravaAthleteId: number; events: ParsedReconcileEvent[] }
	>();
	for (const row of joinRows) {
		const ev = eventsById.get(row.event_id);
		if (!ev) continue;
		let entry = grouped.get(row.user_id);
		if (!entry) {
			entry = { stravaAthleteId: row.strava_athlete_id, events: [] };
			grouped.set(row.user_id, entry);
		}
		entry.events.push(ev);
	}

	const candidates: ReconcileCandidate[] = [];
	for (const [userId, data] of grouped.entries()) {
		const lastTs = cursors[String(userId)];
		candidates.push({
			userId,
			stravaAthleteId: data.stravaAthleteId,
			events: data.events,
			lastReconciledAt: typeof lastTs === "number" ? lastTs : null,
		});
	}

	candidates.sort((a, b) => {
		if (a.lastReconciledAt === null && b.lastReconciledAt !== null) return -1;
		if (a.lastReconciledAt !== null && b.lastReconciledAt === null) return 1;
		if (
			a.lastReconciledAt !== null &&
			b.lastReconciledAt !== null &&
			a.lastReconciledAt !== b.lastReconciledAt
		) {
			return a.lastReconciledAt - b.lastReconciledAt;
		}
		return a.userId - b.userId;
	});

	const source = resolveActivitySource(env, nowFn, options);
	const after = Math.max(0, now - RECONCILE_LOOKBACK_SECONDS);

	let usersProcessed = 0;
	let activitiesUpserted = 0;
	let detailsFetched = 0;
	let usersEvaluated = 0;
	let reauthUsersDetected = 0;
	let failedUsers = 0;
	let stravaCallsUsed = 0;
	let stoppedByBudget = false;
	let stoppedReason: ReconcileStoppedReason = null;
	let nearLimitReached = false;
	let cursorsDirty = false;
	const changedEventIds = new Set<number>();

	for (const candidate of candidates) {
		if (usersProcessed >= maxUsers) {
			stoppedByBudget = true;
			stoppedReason = "user_cap";
			break;
		}
		if (nearLimitReached) {
			stoppedByBudget = true;
			stoppedReason = "near_limit";
			break;
		}
		if (options.shouldStop?.() === true) {
			stoppedByBudget = true;
			stoppedReason = "time_budget";
			break;
		}
		if (stravaCallsUsed >= maxStravaCalls) {
			stoppedByBudget = true;
			stoppedReason = "call_budget";
			break;
		}

		let pageRes: Awaited<ReturnType<ActivitySource["listActivities"]>>;
		try {
			pageRes = await source.listActivities(candidate.userId, {
				after,
				page: 1,
				perPage: RECONCILE_PER_PAGE,
				now,
			});
			stravaCallsUsed += 1;
		} catch (err) {
			stravaCallsUsed += 1;
			if (
				err instanceof RateLimitedError ||
				(err instanceof AppError && err.code === "RATE_LIMITED")
			) {
				stoppedByBudget = true;
				stoppedReason = "rate_limited";
				break;
			}
			if (
				err instanceof StravaReauthRequiredError ||
				(err instanceof AppError && err.code === "STRAVA_REAUTH_REQUIRED")
			) {
				await db
					.prepare("DELETE FROM strava_tokens WHERE user_id = ?1")
					.bind(candidate.userId)
					.run();
				reauthUsersDetected += 1;
				delete cursors[String(candidate.userId)];
				cursorsDirty = true;
				usersProcessed += 1;
				continue;
			}
			if (
				err instanceof StravaApiError &&
				isNearLimit(err.rateLimit, nearLimitRatio)
			) {
				failedUsers += 1;
				stoppedByBudget = true;
				stoppedReason = "near_limit";
				break;
			}
			failedUsers += 1;
			continue;
		}

		if (isNearLimit(pageRes.rateLimit, nearLimitRatio)) {
			nearLimitReached = true;
		}

		const inWindow = pageRes.activities.filter((item) => {
			if (item.ownerExternalId !== String(candidate.stravaAthleteId)) {
				return false;
			}
			return candidate.events.some(
				(ev) =>
					item.row.start_at >= ev.startAt && item.row.start_at <= ev.endAt,
			);
		});

		let incompleteDetailForUser = false;
		let hitRateLimitDuringDetail = false;
		let hitReauthDuringDetail = false;

		if (inWindow.length > 0) {
			const existingMap = await loadExistingActivityStates(
				db,
				inWindow.map((item) => item.row.id),
			);

			const userStatements: D1PreparedStatement[] = [];
			let mutatedForUser = false;

			for (const item of inWindow) {
				// Bài mới phát hiện qua đối soát đặt `first_seen_at = now` (docs/18 §8.2, docs/20 T4.12);
				// nếu bài đã tồn tại, `prepareUpsertActivity` tự giữ `min(activities.first_seen_at, excluded.first_seen_at)`.
				const summaryRow: ActivityRow = {
					...item.row,
					first_seen_at: now,
				};
				const prev = existingMap.get(summaryRow.id);
				const isNew = prev === undefined;
				const summaryChanged = !isNew && !isSummaryUnchanged(prev, summaryRow);

				const matchingEvents = candidate.events.filter(
					(ev) =>
						summaryRow.start_at >= ev.startAt &&
						summaryRow.start_at <= ev.endAt,
				);
				const missingDetail = needsDetailForEvents(
					prev,
					summaryRow,
					matchingEvents,
				);

				// Hoạt động đã có và không đổi gì (đủ chi tiết) → 0 ghi D1!
				if (!isNew && !summaryChanged && !missingDetail) {
					continue;
				}

				if (missingDetail) {
					const canFetchDetail =
						!nearLimitReached &&
						stravaCallsUsed < maxStravaCalls &&
						options.shouldStop?.() !== true;

					if (canFetchDetail) {
						try {
							const detailRes = await source.getActivity(
								candidate.userId,
								String(summaryRow.id),
								{
									firstSeenAt: now,
									now,
								},
							);
							stravaCallsUsed += 1;
							if (isNearLimit(detailRes.rateLimit, nearLimitRatio)) {
								nearLimitReached = true;
							}

							if (detailRes.activity === null) {
								if (prev !== undefined && prev.deleted_at === null) {
									userStatements.push(
										prepareSoftDelete(db, summaryRow.id, now, candidate.userId),
									);
									mutatedForUser = true;
								}
							} else if (
								detailRes.activity.ownerExternalId ===
								String(candidate.stravaAthleteId)
							) {
								const detailRow: ActivityRow = {
									...detailRes.activity.row,
									first_seen_at: now,
								};
								if (prev !== undefined) {
									const changes = diffActivity(prev, detailRow, now);
									userStatements.push(...prepareRecordChanges(db, changes));
								}
								userStatements.push(prepareUpsertActivity(db, detailRow));
								activitiesUpserted += 1;
								detailsFetched += 1;
								mutatedForUser = true;
							}
							continue;
						} catch (err) {
							stravaCallsUsed += 1;
							if (
								err instanceof RateLimitedError ||
								(err instanceof AppError && err.code === "RATE_LIMITED")
							) {
								hitRateLimitDuringDetail = true;
								incompleteDetailForUser = true;
								if (isNew || summaryChanged) {
									if (prev !== undefined) {
										const changes = diffActivity(prev, summaryRow, now);
										userStatements.push(...prepareRecordChanges(db, changes));
									}
									userStatements.push(prepareUpsertActivity(db, summaryRow));
									activitiesUpserted += 1;
									mutatedForUser = true;
								}
								break;
							}
							if (
								err instanceof StravaReauthRequiredError ||
								(err instanceof AppError &&
									err.code === "STRAVA_REAUTH_REQUIRED")
							) {
								await db
									.prepare("DELETE FROM strava_tokens WHERE user_id = ?1")
									.bind(candidate.userId)
									.run();
								reauthUsersDetected += 1;
								delete cursors[String(candidate.userId)];
								cursorsDirty = true;
								hitReauthDuringDetail = true;
								break;
							}
							if (
								err instanceof StravaApiError &&
								isNearLimit(err.rateLimit, nearLimitRatio)
							) {
								nearLimitReached = true;
							}
							incompleteDetailForUser = true;
							if (isNew || summaryChanged) {
								if (prev !== undefined) {
									const changes = diffActivity(prev, summaryRow, now);
									userStatements.push(...prepareRecordChanges(db, changes));
								}
								userStatements.push(prepareUpsertActivity(db, summaryRow));
								activitiesUpserted += 1;
								mutatedForUser = true;
							}
							continue;
						}
					}

					// Chạm ngưỡng 80% quota / trần call / thời gian trước khi lấy chi tiết:
					// vẫn lưu bản tóm tắt mới/đổi ngay nhưng giữ con trỏ VĐV để chu kỳ sau lấy nốt chi tiết.
					incompleteDetailForUser = true;
					if (isNew || summaryChanged) {
						if (prev !== undefined) {
							const changes = diffActivity(prev, summaryRow, now);
							userStatements.push(...prepareRecordChanges(db, changes));
						}
						userStatements.push(prepareUpsertActivity(db, summaryRow));
						activitiesUpserted += 1;
						mutatedForUser = true;
					}
					continue;
				}

				if (prev !== undefined) {
					const changes = diffActivity(prev, summaryRow, now);
					userStatements.push(...prepareRecordChanges(db, changes));
				}
				userStatements.push(prepareUpsertActivity(db, summaryRow));
				activitiesUpserted += 1;
				mutatedForUser = true;
			}

			if (userStatements.length > 0 && !hitReauthDuringDetail) {
				await runChunkedBatch(db, userStatements);
			}

			if (mutatedForUser && !hitReauthDuringDetail) {
				const evalRes = await evaluateUserAllEvents(db, candidate.userId, now);
				usersEvaluated += 1;
				for (const evId of changedEventIdsFromEvaluation(evalRes)) {
					changedEventIds.add(evId);
				}
			}
		}

		usersProcessed += 1;

		if (!incompleteDetailForUser && !hitReauthDuringDetail) {
			cursors[String(candidate.userId)] = now;
			cursorsDirty = true;
		}

		if (hitRateLimitDuringDetail) {
			stoppedByBudget = true;
			stoppedReason = "rate_limited";
			break;
		}
		if (incompleteDetailForUser) {
			stoppedByBudget = true;
			stoppedReason = nearLimitReached
				? "near_limit"
				: options.shouldStop?.() === true
					? "time_budget"
					: "call_budget";
			break;
		}
	}

	if (
		!stoppedByBudget &&
		nearLimitReached &&
		usersProcessed < candidates.length
	) {
		stoppedByBudget = true;
		stoppedReason = "near_limit";
	}

	if (cursorsDirty) {
		await setAppStateValue(db, APP_STATE_RECONCILE_CURSORS_KEY, cursors, now);
	}

	if (changedEventIds.size > 0) {
		await notifyLeaderboard(env, [...changedEventIds], undefined, {
			logSink: options.logSink,
		});
	}

	return {
		candidatesTotal: candidates.length,
		usersProcessed,
		activitiesUpserted,
		detailsFetched,
		usersEvaluated,
		reauthUsersDetected,
		failedUsers,
		eventsNotified: changedEventIds.size,
		stravaCallsUsed,
		stoppedByBudget,
		stoppedReason,
	};
}
