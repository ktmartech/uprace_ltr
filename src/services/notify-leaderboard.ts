/**
 * Thông báo thay đổi điểm số từ đường chấm (`evaluateUser` / webhook / backfill / cron)
 * sang Durable Object `LeaderboardRoom` (`POST /changed` — `T3.8`, `docs/03 §2.2`, `docs/07 §6`, `docs/19 §5, §7`).
 *
 * Nguyên tắc bất biến:
 * - Chỉ đánh thức DO của sự kiện công khai đang hoạt động (`published = 1`, `status != 'draft'`,
 *   `blocked_at IS NULL` [BR-22], `status != 'finalized'` [BR-15]).
 * - Không bao giờ ném lỗi ra ngoài làm gãy luồng webhook, backfill hay cron: mọi lỗi D1/DO
 *   đều được bắt lại và ghi log JSON có cấu trúc (`event: "leaderboard_notify_error"`) không chứa PII/token/stack.
 */

import { AppError } from "@shared/errors";
import { getLeaderboardRoomStub } from "../do/leaderboard-room";
import type { Env } from "../env";
import type { EvaluateUserAllEventsResult } from "../scoring/evaluate-user";

const MAX_EVENT_IN_CHUNK = 90;
const SAFE_NOTIFY_ERROR_CODE_RE = /^[A-Za-z0-9_:-]{1,64}$/;

export interface NotifyLeaderboardOptions {
	readonly logSink?: (line: string) => void;
}

export interface NotifyLeaderboardResult {
	readonly notifiedEventIds: number[];
	readonly failedEventIds: number[];
}

function dedupePositiveSafeInts(
	values: readonly number[] | undefined,
): number[] {
	if (!values || values.length === 0) {
		return [];
	}
	const seen = new Set<number>();
	for (const item of values) {
		if (typeof item === "number" && Number.isSafeInteger(item) && item > 0) {
			seen.add(item);
		}
	}
	return [...seen];
}

export function toSafeNotifyErrorCode(err: unknown): string {
	if (err instanceof AppError) {
		return err.code;
	}
	if (
		err instanceof Error &&
		err.name !== "Error" &&
		SAFE_NOTIFY_ERROR_CODE_RE.test(err.name)
	) {
		return err.name;
	}
	return "DO_NOTIFY_FAILED";
}

function emitNotifyErrorLog(
	logSink: (line: string) => void,
	eventId: number,
	errorCode: string,
): void {
	try {
		logSink(
			JSON.stringify({
				level: "warn",
				event: "leaderboard_notify_error",
				eventId,
				errorCode,
			}),
		);
	} catch {
		// Không để lỗi ở logSink làm hỏng luồng gọi
	}
}

/**
 * Lọc danh sách `eventId` thực sự có ghi thay đổi vào D1 (`skipped === null && rowsWritten > 0`).
 */
export function changedEventIdsFromEvaluation(
	evalAll: EvaluateUserAllEventsResult,
): number[] {
	return evalAll.perEvent
		.filter((entry) => entry.skipped === null && entry.rowsWritten > 0)
		.map((entry) => entry.eventId);
}

/**
 * Gửi `POST https://do.internal/changed` tới `LeaderboardRoom` của từng sự kiện đủ điều kiện.
 * Không bao giờ ném ngoại lệ ra ngoài.
 */
export async function notifyLeaderboard(
	env: Env,
	eventIds: readonly number[],
	userIds?: readonly number[],
	options?: NotifyLeaderboardOptions,
): Promise<NotifyLeaderboardResult> {
	const cleanEventIds = dedupePositiveSafeInts(eventIds);
	const namespace = env.LEADERBOARD;
	if (cleanEventIds.length === 0 || !namespace) {
		return { notifiedEventIds: [], failedEventIds: [] };
	}

	const cleanUserIds = dedupePositiveSafeInts(userIds);
	const logSink = options?.logSink ?? ((line: string) => console.warn(line));

	const eligibleSet = new Set<number>();
	try {
		for (
			let offset = 0;
			offset < cleanEventIds.length;
			offset += MAX_EVENT_IN_CHUNK
		) {
			const chunk = cleanEventIds.slice(offset, offset + MAX_EVENT_IN_CHUNK);
			const placeholders = chunk.map((_, idx) => `?${idx + 1}`).join(", ");
			const { results } = await env.DB.prepare(
				`SELECT id
				 FROM events
				 WHERE id IN (${placeholders})
				   AND blocked_at IS NULL
				   AND status != 'finalized'
				   AND published = 1
				   AND status != 'draft'`,
			)
				.bind(...chunk)
				.all<{ id: number }>();

			for (const row of results) {
				eligibleSet.add(row.id);
			}
		}
	} catch (err) {
		const errorCode = toSafeNotifyErrorCode(err);
		for (const eventId of cleanEventIds) {
			emitNotifyErrorLog(logSink, eventId, errorCode);
		}
		return {
			notifiedEventIds: [],
			failedEventIds: [...cleanEventIds],
		};
	}

	const eligibleEventIds = cleanEventIds.filter((id) => eligibleSet.has(id));
	if (eligibleEventIds.length === 0) {
		return { notifiedEventIds: [], failedEventIds: [] };
	}

	const notifiedEventIds: number[] = [];
	const failedEventIds: number[] = [];

	const NOTIFY_CONCURRENCY = 16;
	for (
		let offset = 0;
		offset < eligibleEventIds.length;
		offset += NOTIFY_CONCURRENCY
	) {
		const batch = eligibleEventIds.slice(offset, offset + NOTIFY_CONCURRENCY);
		const outcomes = await Promise.all(
			batch.map(
				async (
					eventId,
				): Promise<{ eventId: number; errorCode: string | null }> => {
					try {
						const bodyPayload =
							cleanUserIds.length > 0
								? { event_id: eventId, user_ids: cleanUserIds }
								: { event_id: eventId };

						const res = await getLeaderboardRoomStub(namespace, eventId).fetch(
							"https://do.internal/changed",
							{
								method: "POST",
								headers: {
									"Content-Type": "application/json",
									"x-event-id": String(eventId),
								},
								body: JSON.stringify(bodyPayload),
							},
						);

						await res.body?.cancel().catch(() => {});
						if (!res.ok) {
							return { eventId, errorCode: `DO_HTTP_${res.status}` };
						}
						return { eventId, errorCode: null };
					} catch (err) {
						return { eventId, errorCode: toSafeNotifyErrorCode(err) };
					}
				},
			),
		);

		for (const outcome of outcomes) {
			if (outcome.errorCode !== null) {
				failedEventIds.push(outcome.eventId);
				emitNotifyErrorLog(logSink, outcome.eventId, outcome.errorCode);
			} else {
				notifiedEventIds.push(outcome.eventId);
			}
		}
	}

	return { notifiedEventIds, failedEventIds };
}

/**
 * Khi VĐV huỷ kết nối Strava (`deauthorize` — Strava API Policy §7.4, `docs/19 §8.11`, `[BR-16]`):
 * - Gửi `POST /revoke-user` tới mọi phòng không phải `draft` để đóng tức thì mọi WebSocket đang mở của `user:<id>` (`4001`).
 * - Với sự kiện có liên quan tới VĐV (`touched = 1` trong `event_participants`, `user_event_stats`, hoặc `teams.captain_user_id`):
 *   + Nếu sự kiện đang hoạt động công khai (`published = 1`, `status != 'finalized'`, `blocked_at IS NULL`): kích hoạt thêm `POST /changed`.
 *   + Mọi trường hợp `touched = 1` còn lại (`published = 0`, `finalized`, hoặc `blocked_at IS NOT NULL`): truyền `invalidate_snapshot: true`
 *     để xoá `snapshot_json` cũ và đóng kết nối người xem còn lại (`1012`).
 */
export async function purgeRevokedFromLeaderboardRooms(
	env: Env,
	userId: number,
	options?: NotifyLeaderboardOptions,
): Promise<void> {
	if (!Number.isSafeInteger(userId) || userId <= 0 || !env.LEADERBOARD) {
		return;
	}
	const logSink = options?.logSink ?? ((line: string) => console.warn(line));

	let rows: Array<{
		id: number;
		published: number;
		status: string;
		blocked_at: number | null;
		touched: number;
	}>;
	try {
		const res = await env.DB.prepare(
			`SELECT
				e.id,
				e.published,
				e.status,
				e.blocked_at,
				CASE WHEN (
					EXISTS (
						SELECT 1 FROM event_participants ep
						WHERE ep.event_id = e.id AND ep.user_id = ?1
					)
					OR EXISTS (
						SELECT 1 FROM user_event_stats ues
						WHERE ues.event_id = e.id AND ues.user_id = ?1
					)
					OR EXISTS (
						SELECT 1 FROM teams t
						WHERE t.event_id = e.id AND t.captain_user_id = ?1
					)
				) THEN 1 ELSE 0 END AS touched
			 FROM events e
			 WHERE e.status != 'draft'`,
		)
			.bind(userId)
			.all<{
				id: number;
				published: number;
				status: string;
				blocked_at: number | null;
				touched: number;
			}>();
		rows = res.results;
	} catch (err) {
		emitNotifyErrorLog(logSink, 0, toSafeNotifyErrorCode(err));
		return;
	}

	const namespace = env.LEADERBOARD;
	const activeTouchedIds: number[] = [];

	for (const row of rows) {
		const isTouched = row.touched === 1;
		const isActive =
			row.published === 1 &&
			row.status !== "finalized" &&
			row.blocked_at === null;
		if (isTouched && isActive) {
			activeTouchedIds.push(row.id);
		}
	}

	const REVOKE_CONCURRENCY = 16;
	for (let offset = 0; offset < rows.length; offset += REVOKE_CONCURRENCY) {
		const batch = rows.slice(offset, offset + REVOKE_CONCURRENCY);
		const outcomes = await Promise.all(
			batch.map(
				async (row): Promise<{ eventId: number; errorCode: string | null }> => {
					const isTouched = row.touched === 1;
					const isActive =
						row.published === 1 &&
						row.status !== "finalized" &&
						row.blocked_at === null;
					const invalidateSnapshot = isTouched && !isActive;

					try {
						const res = await getLeaderboardRoomStub(namespace, row.id).fetch(
							"https://do.internal/revoke-user",
							{
								method: "POST",
								headers: {
									"Content-Type": "application/json",
									"x-event-id": String(row.id),
								},
								body: JSON.stringify({
									user_id: userId,
									invalidate_snapshot: invalidateSnapshot,
								}),
							},
						);
						await res.body?.cancel().catch(() => {});
						if (!res.ok) {
							return { eventId: row.id, errorCode: `DO_HTTP_${res.status}` };
						}
						return { eventId: row.id, errorCode: null };
					} catch (err) {
						return { eventId: row.id, errorCode: toSafeNotifyErrorCode(err) };
					}
				},
			),
		);

		for (const outcome of outcomes) {
			if (outcome.errorCode !== null) {
				emitNotifyErrorLog(logSink, outcome.eventId, outcome.errorCode);
			}
		}
	}

	if (activeTouchedIds.length > 0) {
		await notifyLeaderboard(env, activeTouchedIds, [userId], options);
	}
}

/**
 * Đóng mọi WebSocket của `userId` ở các phòng BXH (đổi vai trò admin — docs/24 §6.1).
 * Client tự kết nối lại và được gắn vai trò mới. Không ném lỗi ra ngoài.
 */
export async function disconnectUserSockets(
	env: Env,
	userId: number,
	options?: NotifyLeaderboardOptions,
): Promise<void> {
	const namespace = env.LEADERBOARD;
	if (!namespace) return;
	const logSink = options?.logSink ?? ((line: string) => console.warn(line));
	try {
		const { results } = await env.DB.prepare(
			"SELECT id FROM events WHERE published = 1 AND status != 'draft'",
		).all<{ id: number }>();
		await Promise.all(
			results.map(async ({ id }) => {
				try {
					const res = await getLeaderboardRoomStub(namespace, id).fetch(
						"https://do.internal/disconnect-user",
						{
							method: "POST",
							headers: {
								"Content-Type": "application/json",
								"x-event-id": String(id),
							},
							body: JSON.stringify({ user_id: userId }),
						},
					);
					await res.body?.cancel().catch(() => {});
					if (!res.ok) emitNotifyErrorLog(logSink, id, `DO_HTTP_${res.status}`);
				} catch (err) {
					emitNotifyErrorLog(logSink, id, toSafeNotifyErrorCode(err));
				}
			}),
		);
	} catch (err) {
		emitNotifyErrorLog(logSink, 0, toSafeNotifyErrorCode(err));
	}
}
