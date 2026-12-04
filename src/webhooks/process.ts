/**
 * Bộ xử lý hàng đợi `webhook_events` từ Strava (T2.9 — docs/03 §2.2, docs/05 §3, docs/18 §8.7 & §8.10, rule 03/04/08).
 * - Không tin payload webhook: luôn tra user theo `owner_id`, gọi `getActivity` lấy chi tiết mới nhất và kiểm `athlete.id == owner_id`.
 * - Chỉ lưu hoạt động nằm trong cửa sổ `[start_at, end_at]` của ít nhất một sự kiện chưa `finalized` mà user tham gia.
 * - Ghi nguyên tử `activities` + `activity_changes` bằng `db.batch`, rồi chấm lại bằng `evaluateUserAllEvents`.
 * - Xử lý xoá mềm (`activity/delete`, `404`/`403`), huỷ kết nối (`athlete/update` + `authorized="false"`),
 *   giữ `pending` khi gặp `RateLimitedError`, đánh dấu `ignored` khi `STRAVA_REAUTH_REQUIRED`,
 *   và ghi `failed` + `attempts + 1` + mã lỗi sạch (không lộ token/payload) cho các lỗi khác.
 */

import { AppError } from "@shared/errors";
import {
	getActivitySnapshotForDiff,
	prepareHardDeleteUserActivities,
	prepareHardDeleteUserActivityChanges,
	prepareRecordChanges,
	prepareSoftDelete,
	prepareUpsertActivity,
} from "../activities/repo";
import { prepareAnonymizeUser } from "../auth/anonymize";
import type { UserStatus } from "../auth/session";
import type { Env } from "../env";
import { evaluateUserAllEvents } from "../scoring/evaluate-user";
import {
	changedEventIdsFromEvaluation,
	notifyLeaderboard,
	purgeRevokedFromLeaderboardRooms,
} from "../services/notify-leaderboard";
import type { ActivitySource } from "../sources/activity-source";
import { StravaActivitySource } from "../strava/activity-source";
import {
	RateLimitedError,
	StravaApiError,
	StravaClient,
	StravaReauthRequiredError,
} from "../strava/client";
import { diffActivity } from "../strava/mapper";
import {
	maybeEnrichActivityWithStreams,
	verifyActivityGps,
} from "../strava/streams";

const SAFE_ERROR_CODE_RE = /^[A-Za-z0-9_:-]{1,64}$/;

/**
 * Thời hạn lease xử lý một `webhook_events` (giây). Đủ dài cho 1–2 call Strava + chấm lại,
 * đủ ngắn để cron 5 phút nhận lại nếu isolate chết giữa chừng (review B1, migration 0004).
 */
export const WEBHOOK_LEASE_SECONDS = 120;

export type WebhookProcessOutcome =
	| "not_found"
	| "already_processed"
	| "locked"
	| "ignored_unknown_user"
	| "ignored_revoked_user"
	| "ignored_athlete_event"
	| "ignored_unsupported_event"
	| "ignored_owner_mismatch"
	| "ignored_outside_event_window"
	| "ignored_reauth_required"
	| "synced"
	| "deleted"
	| "deleted_missing_upstream"
	| "deauthorized"
	| "rate_limited_pending"
	| "failed";

export interface ProcessWebhookResult {
	readonly webhookEventId: number;
	readonly outcome: WebhookProcessOutcome;
	readonly userId: number | null;
	readonly errorCode?: string;
}

export interface ProcessWebhookOptions {
	/** Cho phép tiêm `ActivitySource` giả lập trong unit/integration test. */
	readonly activitySource?: ActivitySource;
	/** Cho phép tiêm `fetch` giả lập cho `StravaClient` mặc định. */
	readonly stravaFetch?: typeof fetch;
	/** Thời gian hiện tại (Unix giây UTC). */
	readonly now?: () => number;
	/** Sink ghi log JSON (dùng kiểm thử lỗi thông báo DO mà không làm bẩn stderr). */
	readonly logSink?: (line: string) => void;
}

interface WebhookEventDbRow {
	id: number;
	object_type: string;
	object_id: number;
	aspect_type: string;
	owner_id: number;
	event_time: number;
	updates_json: string | null;
	status: "pending" | "done" | "failed" | "ignored";
	attempts: number;
}

interface UserLookupRow {
	id: number;
	strava_athlete_id: number;
	status: UserStatus;
}

interface EventWindowRow {
	id: number;
	start_at: number;
	end_at: number;
}

interface SanitizedWebhookUpdates {
	readonly type?: unknown;
	readonly authorized?: unknown;
	readonly private?: unknown;
}

function parseWebhookUpdates(
	updatesJson: string | null,
): SanitizedWebhookUpdates | null {
	if (!updatesJson) return null;
	try {
		const parsed: unknown = JSON.parse(updatesJson);
		if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
			return parsed as SanitizedWebhookUpdates;
		}
		return null;
	} catch {
		return null;
	}
}

function isDeauthorizeUpdate(
	row: Pick<WebhookEventDbRow, "object_type" | "aspect_type">,
	updates: SanitizedWebhookUpdates | null,
): boolean {
	if (row.object_type !== "athlete" || row.aspect_type !== "update") {
		return false;
	}
	return updates?.authorized === "false" || updates?.authorized === false;
}

/**
 * Chuyển đối tượng lỗi bất kỳ thành mã lỗi ngắn, tuyệt đối không chứa token, secret hay payload phản hồi.
 */
export function toSafeWebhookErrorCode(err: unknown): string {
	if (err instanceof RateLimitedError) {
		return "RATE_LIMITED";
	}
	if (err instanceof StravaReauthRequiredError) {
		return "STRAVA_REAUTH_REQUIRED";
	}
	if (err instanceof StravaApiError) {
		if (err.upstreamStatus >= 400) {
			return `STRAVA_HTTP_${err.upstreamStatus}`;
		}
		return err.upstreamStatus > 0
			? "STRAVA_MALFORMED_RESPONSE"
			: "STRAVA_NETWORK_ERROR";
	}
	if (err instanceof AppError) {
		return err.code;
	}
	if (err instanceof Error && SAFE_ERROR_CODE_RE.test(err.name)) {
		return err.name;
	}
	return "INTERNAL_ERROR";
}

async function markWebhookStatus(
	db: D1Database,
	webhookEventId: number,
	status: "done" | "ignored" | "pending",
	lastError: string | null = null,
): Promise<void> {
	await db
		.prepare(
			"UPDATE webhook_events SET status = ?1, last_error = ?2, locked_until = NULL WHERE id = ?3",
		)
		.bind(status, lastError, webhookEventId)
		.run();
}

async function markWebhookFailed(
	db: D1Database,
	webhookEventId: number,
	errorCode: string,
): Promise<void> {
	await db
		.prepare(
			`UPDATE webhook_events
			 SET status = 'failed',
			     attempts = attempts + 1,
			     last_error = ?1,
			     locked_until = NULL
			 WHERE id = ?2`,
		)
		.bind(errorCode, webhookEventId)
		.run();
}

function resolveActivitySource(
	env: Env,
	nowFn: () => number,
	options: ProcessWebhookOptions,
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
 * Xử lý một bản ghi `webhook_events` theo `id`.
 * An toàn khi gọi lại nhiều lần (idempotent): bản ghi `done`/`ignored` trả ngay không ghi lặp.
 */
export async function processWebhookEvent(
	webhookEventId: number,
	env: Env,
	options: ProcessWebhookOptions = {},
): Promise<ProcessWebhookResult> {
	const db = env.DB;
	const nowFn = options.now ?? (() => Math.floor(Date.now() / 1000));
	const now = nowFn();

	const webhookRow = await db
		.prepare(
			`SELECT id, object_type, object_id, aspect_type, owner_id, event_time, updates_json, status, attempts
			 FROM webhook_events
			 WHERE id = ?1`,
		)
		.bind(webhookEventId)
		.first<WebhookEventDbRow>();

	if (!webhookRow) {
		return {
			webhookEventId,
			outcome: "not_found",
			userId: null,
		};
	}

	if (webhookRow.status === "done" || webhookRow.status === "ignored") {
		return {
			webhookEventId,
			outcome: "already_processed",
			userId: null,
		};
	}

	// Nhận việc nguyên tử: chỉ một tiến trình (waitUntil hoặc cron) giữ lease tại một thời điểm (review B1)
	const claimed = await db
		.prepare(
			`UPDATE webhook_events
			 SET locked_until = ?1
			 WHERE id = ?2
			   AND status IN ('pending', 'failed')
			   AND (locked_until IS NULL OR locked_until <= ?3)
			 RETURNING id`,
		)
		.bind(now + WEBHOOK_LEASE_SECONDS, webhookEventId, now)
		.first<{ id: number }>();
	if (!claimed) {
		return {
			webhookEventId,
			outcome: "locked",
			userId: null,
		};
	}

	const user = await db
		.prepare(
			`SELECT id, strava_athlete_id, status
			 FROM users
			 WHERE strava_athlete_id = ?1`,
		)
		.bind(webhookRow.owner_id)
		.first<UserLookupRow>();

	if (!user) {
		await markWebhookStatus(db, webhookRow.id, "ignored");
		return {
			webhookEventId,
			outcome: "ignored_unknown_user",
			userId: null,
		};
	}

	const updates = parseWebhookUpdates(webhookRow.updates_json);

	try {
		// 1. Luồng athlete/update (huỷ kết nối authorized="false" — rule 03 §5, rule 04 §Tuân thủ)
		if (webhookRow.object_type === "athlete") {
			if (!isDeauthorizeUpdate(webhookRow, updates)) {
				await markWebhookStatus(db, webhookRow.id, "ignored");
				return {
					webhookEventId,
					outcome: "ignored_athlete_event",
					userId: user.id,
				};
			}

			// Nguyên tử: xoá token + tiến độ backfill + lịch sử thay đổi + xoá cứng activities + phiên đăng nhập,
			// và ẩn danh `users` (xoá tên/ảnh/giới tính/athlete id gốc, giữ users.id) — Strava API Policy §7.4,
			// docs/18 §8 ý 14. Kết quả giải đã chốt còn lại chỉ gắn với "VĐV đã rời #id".
			const anonymizeUser = await prepareAnonymizeUser(db, {
				userId: user.id,
				stravaAthleteId: user.strava_athlete_id,
				athleteHashKey: env.ATHLETE_HASH_KEY,
				now,
			});
			await db.batch([
				db
					.prepare("DELETE FROM strava_tokens WHERE user_id = ?1")
					.bind(user.id),
				db
					.prepare("DELETE FROM backfill_jobs WHERE user_id = ?1")
					.bind(user.id),
				prepareHardDeleteUserActivityChanges(db, user.id),
				prepareHardDeleteUserActivities(db, user.id),
				db.prepare("DELETE FROM sessions WHERE user_id = ?1").bind(user.id),
				anonymizeUser,
			]);

			await evaluateUserAllEvents(db, user.id, now);
			await markWebhookStatus(db, webhookRow.id, "done");
			// VĐV vừa chuyển sang `revoked`: báo mọi sự kiện liên quan (cả giải đang chạy & xoá cache giải đã chốt — Strava §7.4, docs/19 §8.11)
			await purgeRevokedFromLeaderboardRooms(env, user.id, {
				logSink: options.logSink,
			});

			return {
				webhookEventId,
				outcome: "deauthorized",
				userId: user.id,
			};
		}

		// 2. User đã revoke thì bỏ qua mọi sự kiện hoạt động tiếp theo cho tới khi kết nối lại
		if (user.status === "revoked") {
			await markWebhookStatus(db, webhookRow.id, "ignored");
			return {
				webhookEventId,
				outcome: "ignored_revoked_user",
				userId: user.id,
			};
		}

		if (webhookRow.object_type !== "activity") {
			await markWebhookStatus(db, webhookRow.id, "ignored");
			return {
				webhookEventId,
				outcome: "ignored_unsupported_event",
				userId: user.id,
			};
		}

		// 3. activity/delete: không gọi Strava, xoá mềm (khoá theo user_id) → chấm lại
		if (webhookRow.aspect_type === "delete") {
			await prepareSoftDelete(db, webhookRow.object_id, now, user.id).run();
			const evalRes = await evaluateUserAllEvents(db, user.id, now);
			await markWebhookStatus(db, webhookRow.id, "done");
			await notifyLeaderboard(
				env,
				changedEventIdsFromEvaluation(evalRes),
				[user.id],
				{ logSink: options.logSink },
			);

			return {
				webhookEventId,
				outcome: "deleted",
				userId: user.id,
			};
		}

		if (
			webhookRow.aspect_type !== "create" &&
			webhookRow.aspect_type !== "update"
		) {
			await markWebhookStatus(db, webhookRow.id, "ignored");
			return {
				webhookEventId,
				outcome: "ignored_unsupported_event",
				userId: user.id,
			};
		}

		// 4. activity/create|update: gọi Strava lấy chi tiết (first_seen_at = min(event_time, now) theo docs/18 §8.2)
		const source = resolveActivitySource(env, nowFn, options);
		const firstSeenAt = Math.min(webhookRow.event_time, now);
		const { activity, rateLimit } = await source.getActivity(
			user.id,
			String(webhookRow.object_id),
			{ firstSeenAt, now },
		);

		// 4a. 404/403 từ Strava → coi như hoạt động đã xoá hoặc mất quyền truy cập → xoá mềm → chấm lại
		if (activity === null) {
			await prepareSoftDelete(db, webhookRow.object_id, now, user.id).run();
			const evalRes = await evaluateUserAllEvents(db, user.id, now);
			await markWebhookStatus(db, webhookRow.id, "done");
			await notifyLeaderboard(
				env,
				changedEventIdsFromEvaluation(evalRes),
				[user.id],
				{ logSink: options.logSink },
			);

			return {
				webhookEventId,
				outcome: "deleted_missing_upstream",
				userId: user.id,
			};
		}

		// 4b. Không tin payload: đối chiếu `athlete.id` thực tế từ Strava API với `owner_id`
		if (activity.ownerExternalId !== String(webhookRow.owner_id)) {
			await markWebhookStatus(db, webhookRow.id, "ignored");
			return {
				webhookEventId,
				outcome: "ignored_owner_mismatch",
				userId: user.id,
			};
		}

		const [existingSnapshot, eventWindowsResult] = await Promise.all([
			getActivitySnapshotForDiff(db, activity.row.id),
			db
				.prepare(
					`SELECT e.id, e.start_at, e.end_at
					 FROM event_participants ep
					 JOIN events e ON e.id = ep.event_id
					 WHERE ep.user_id = ?1
					   AND e.status != 'finalized'`,
				)
				.bind(user.id)
				.all<EventWindowRow>(),
		]);

		if (existingSnapshot && existingSnapshot.user_id !== user.id) {
			await markWebhookStatus(db, webhookRow.id, "ignored");
			return {
				webhookEventId,
				outcome: "ignored_owner_mismatch",
				userId: user.id,
			};
		}

		// 4c. Kiểm cửa sổ sự kiện chưa finalized mà user đang tham gia (docs/18 §8.10)
		const inAnyWindow = eventWindowsResult.results.some(
			(w) =>
				activity.row.start_at >= w.start_at &&
				activity.row.start_at <= w.end_at,
		);
		if (!inAnyWindow) {
			// Nếu trước đó hoạt động từng nằm trong giải rồi bị sửa giờ ra ngoài cửa sổ → xoá mềm + chấm lại
			let movedOutEventIds: number[] = [];
			if (existingSnapshot) {
				await prepareSoftDelete(db, activity.row.id, now, user.id).run();
				const evalRes = await evaluateUserAllEvents(db, user.id, now);
				movedOutEventIds = changedEventIdsFromEvaluation(evalRes);
			}
			await markWebhookStatus(db, webhookRow.id, "ignored");
			if (movedOutEventIds.length > 0) {
				await notifyLeaderboard(env, movedOutEventIds, [user.id], {
					logSink: options.logSink,
				});
			}
			return {
				webhookEventId,
				outcome: "ignored_outside_event_window",
				userId: user.id,
			};
		}

		// Webhook `update` cho bài chưa từng lưu: giờ sửa không phải giờ đồng bộ (BR-07).
		// Lấy giờ của webhook `create` nếu đã nhận; không có thì tính như backfill (docs/18 §8.2).
		if (webhookRow.aspect_type === "update" && !existingSnapshot) {
			const created = await db
				.prepare(
					`SELECT MIN(event_time) AS at FROM webhook_events
					 WHERE object_type = 'activity' AND aspect_type = 'create'
					   AND object_id = ?1 AND owner_id = ?2`,
				)
				.bind(webhookRow.object_id, webhookRow.owner_id)
				.first<{ at: number | null }>();
			const syncedAt =
				created?.at ?? activity.row.start_at + activity.row.elapsed_time_s;
			activity.row.first_seen_at = Math.min(
				activity.row.first_seen_at,
				syncedAt,
			);
		}

		// 4d. So sánh thay đổi với bản đã lưu (nguồn duy nhất của `RETYPED`). Không dùng `updates.type`:
		//     Strava gửi môn MỚI, không gửi môn cũ, nên không suy ra được `old_value` (review B2).
		const changes = diffActivity(existingSnapshot, activity.row, now);

		await db.batch([
			prepareUpsertActivity(db, activity.row),
			...prepareRecordChanges(db, changes),
		]);

		const evalSummary = await evaluateUserAllEvents(db, user.id, now);
		// Bị `NO_GPS` vì Strava không trả tuyến đường → hỏi streams trước khi kết luận (BR-06)
		const gpsRes = await verifyActivityGps({
			env,
			userId: user.id,
			activityId: activity.row.id,
			stravaFetch: options.stravaFetch,
			now: nowFn,
		});
		const streamRes = await maybeEnrichActivityWithStreams({
			env,
			userId: user.id,
			activityId: activity.row.id,
			evalSummary,
			lastRateLimit: gpsRes.rateLimit ?? rateLimit,
			stravaFetch: options.stravaFetch,
			now: nowFn,
		});
		await markWebhookStatus(db, webhookRow.id, "done");

		const changedEventIds = [
			...changedEventIdsFromEvaluation(evalSummary),
			...(gpsRes.evalSummary
				? changedEventIdsFromEvaluation(gpsRes.evalSummary)
				: []),
			...(streamRes.evalSummary
				? changedEventIdsFromEvaluation(streamRes.evalSummary)
				: []),
		];
		await notifyLeaderboard(env, changedEventIds, [user.id], {
			logSink: options.logSink,
		});

		return {
			webhookEventId,
			outcome: "synced",
			userId: user.id,
		};
	} catch (err) {
		if (
			err instanceof RateLimitedError ||
			(err instanceof AppError && err.code === "RATE_LIMITED")
		) {
			await markWebhookStatus(db, webhookRow.id, "pending", "RATE_LIMITED");
			return {
				webhookEventId,
				outcome: "rate_limited_pending",
				userId: user.id,
				errorCode: "RATE_LIMITED",
			};
		}

		if (
			err instanceof StravaReauthRequiredError ||
			(err instanceof AppError && err.code === "STRAVA_REAUTH_REQUIRED")
		) {
			await db.batch([
				db
					.prepare("DELETE FROM strava_tokens WHERE user_id = ?1")
					.bind(user.id),
				db
					.prepare(
						"UPDATE webhook_events SET status = 'ignored', last_error = 'STRAVA_REAUTH_REQUIRED', locked_until = NULL WHERE id = ?1",
					)
					.bind(webhookRow.id),
			]);
			return {
				webhookEventId,
				outcome: "ignored_reauth_required",
				userId: user.id,
				errorCode: "STRAVA_REAUTH_REQUIRED",
			};
		}

		const safeCode = toSafeWebhookErrorCode(err);
		if (err instanceof StravaApiError && err.invalidFields.length > 0) {
			(options.logSink ?? console.warn)(
				JSON.stringify({
					level: "warn",
					event: "strava_malformed_response",
					webhookEventId: webhookRow.id,
					fields: err.invalidFields,
				}),
			);
		}
		await markWebhookFailed(db, webhookRow.id, safeCode);
		return {
			webhookEventId,
			outcome: "failed",
			userId: user.id,
			errorCode: safeCode,
		};
	}
}
