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

	for (const eventId of eligibleEventIds) {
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

			if (!res.ok) {
				await res.body?.cancel().catch(() => {});
				failedEventIds.push(eventId);
				emitNotifyErrorLog(logSink, eventId, `DO_HTTP_${res.status}`);
				continue;
			}

			await res.body?.cancel().catch(() => {});
			notifiedEventIds.push(eventId);
		} catch (err) {
			failedEventIds.push(eventId);
			emitNotifyErrorLog(logSink, eventId, toSafeNotifyErrorCode(err));
		}
	}

	return { notifiedEventIds, failedEventIds };
}

/**
 * Khi VĐV huỷ kết nối Strava (`deauthorize` — Strava API Policy §7.4, `docs/19 §8.11`):
 * - Với sự kiện đang hoạt động (kể cả khi user chỉ là đội trưởng): gửi `POST /changed` để cập nhật snapshot & đẩy live WS.
 * - Với sự kiện đã chốt (`finalized`) hoặc đang khoá (`blocked_at !== null`): xoá `snapshot_json` cache trong DO
 *   qua `POST /invalidate` để lần đọc `/snapshot` kế tiếp hiển thị ngay bản ẩn danh `"VĐV đã rời #id"`, không giữ tên/ảnh cũ.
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
	}>;
	try {
		const res = await env.DB.prepare(
			`SELECT DISTINCT e.id, e.published, e.status, e.blocked_at
			 FROM events e
			 WHERE e.id IN (
				SELECT ep.event_id FROM event_participants ep WHERE ep.user_id = ?1
				UNION
				SELECT t.event_id FROM teams t WHERE t.captain_user_id = ?1
				UNION
				SELECT ues.event_id FROM user_event_stats ues WHERE ues.user_id = ?1
			 )`,
		)
			.bind(userId)
			.all<{
				id: number;
				published: number;
				status: string;
				blocked_at: number | null;
			}>();
		rows = res.results;
	} catch (err) {
		emitNotifyErrorLog(logSink, 0, toSafeNotifyErrorCode(err));
		return;
	}

	const activeIds: number[] = [];
	const frozenIds: number[] = [];
	for (const row of rows) {
		if (row.published !== 1 || row.status === "draft") {
			continue;
		}
		if (row.status !== "finalized" && row.blocked_at === null) {
			activeIds.push(row.id);
		} else {
			frozenIds.push(row.id);
		}
	}

	if (activeIds.length > 0) {
		await notifyLeaderboard(env, activeIds, [userId], options);
	}

	const namespace = env.LEADERBOARD;
	for (const eventId of frozenIds) {
		try {
			const res = await getLeaderboardRoomStub(namespace, eventId).fetch(
				"https://do.internal/invalidate",
				{ method: "POST" },
			);
			await res.body?.cancel().catch(() => {});
			if (!res.ok) {
				emitNotifyErrorLog(logSink, eventId, `DO_HTTP_${res.status}`);
			}
		} catch (err) {
			emitNotifyErrorLog(logSink, eventId, toSafeNotifyErrorCode(err));
		}
	}
}
