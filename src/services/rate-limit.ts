import { AppError } from "@shared/errors";

export const MY_ACTIVITIES_RATE_LIMIT_PER_MIN = 60;
export const MY_ACTIVITIES_RATE_LIMIT_SCOPE = "me_activities";

export interface UserRateLimitParams {
	userId: number;
	scope: string;
	maxPerMinute?: number;
	nowSec?: number;
}

export interface UserRateLimitResult {
	readonly count: number;
	readonly remaining: number;
	readonly retryAfterSec: number;
}

export class RateLimitError extends AppError {
	readonly retryAfterSec: number;

	constructor(maxPerMinute: number, retryAfterSec: number) {
		super(
			"RATE_LIMITED",
			429,
			`Rate limit exceeded; maximum ${maxPerMinute} requests per minute`,
		);
		this.name = "RateLimitError";
		this.retryAfterSec = retryAfterSec;
	}
}

function escapeLikeScope(scope: string): string {
	return scope.replace(/[\\%_]/g, "\\$&");
}

const INCREMENT_RATE_LIMIT_SQL = `INSERT INTO rate_limits (user_id, bucket, count)
VALUES (?1, ?2, 1)
ON CONFLICT(user_id, bucket) DO UPDATE SET count = rate_limits.count + 1
WHERE rate_limits.count < ?3
RETURNING count`;

const PRUNE_STALE_BUCKETS_SQL = `DELETE FROM rate_limits
WHERE user_id = ?1
  AND bucket LIKE ?2 ESCAPE '\\'
  AND CAST(SUBSTR(bucket, ?3) AS INTEGER) < ?4`;

/**
 * Giới hạn tốc độ theo user trên cửa sổ cố định 1 phút trong D1 (`docs/19 §8.10`, rule 07 §Chống thu thập).
 * - Đếm nguyên tử bằng `INSERT ... ON CONFLICT DO UPDATE ... WHERE count < limit RETURNING count`
 *   (0 lần ghi D1 khi user vượt trần và tiếp tục spam `429`).
 * - Chỉ dọn các bucket phút cũ (`< windowId`) của cùng `(user_id, scope)` đúng 1 lần mỗi phút khi `count === 1`.
 */
export async function enforceUserRateLimit(
	db: D1Database,
	params: UserRateLimitParams,
): Promise<UserRateLimitResult> {
	if (!Number.isSafeInteger(params.userId) || params.userId <= 0) {
		throw new RangeError("userId must be a positive safe integer");
	}
	if (
		typeof params.scope !== "string" ||
		params.scope.trim().length === 0 ||
		params.scope.includes(":")
	) {
		throw new RangeError(
			"scope must be a non-empty string without ':' delimiter",
		);
	}

	const limit = params.maxPerMinute ?? MY_ACTIVITIES_RATE_LIMIT_PER_MIN;
	if (!Number.isSafeInteger(limit) || limit < 1) {
		throw new RangeError("maxPerMinute must be a safe integer >= 1");
	}

	const now = Math.floor(params.nowSec ?? Date.now() / 1000);
	if (!Number.isSafeInteger(now)) {
		throw new RangeError("nowSec must be a finite safe integer");
	}

	const windowId = Math.floor(now / 60);
	const bucket = `${params.scope}:${windowId}`;
	const mod = ((now % 60) + 60) % 60;
	const retryAfterSec = 60 - mod;

	const row = await db
		.prepare(INCREMENT_RATE_LIMIT_SQL)
		.bind(params.userId, bucket, limit)
		.first<{ count: number }>();

	if (row === null) {
		throw new RateLimitError(limit, retryAfterSec);
	}
	if (typeof row.count !== "number") {
		throw new AppError("INTERNAL", 500, "Failed to update rate limit counter");
	}

	if (row.count === 1) {
		const scopeLikePattern = `${escapeLikeScope(params.scope)}:%`;
		const suffixStartPos = params.scope.length + 2;
		await db
			.prepare(PRUNE_STALE_BUCKETS_SQL)
			.bind(params.userId, scopeLikePattern, suffixStartPos, windowId)
			.run();
	}

	return {
		count: row.count,
		remaining: limit - row.count,
		retryAfterSec,
	};
}
