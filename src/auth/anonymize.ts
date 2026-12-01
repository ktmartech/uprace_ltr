/**
 * Ẩn danh VĐV khi huỷ kết nối Strava và nối lại khi họ quay lại (docs/18 §8 ý 14, Strava API Policy §7.4, rule 07).
 *
 * Khi revoke, mọi dữ liệu lấy từ Strava gắn với người phải biến mất: tên, ảnh, giới tính và athlete id gốc.
 * `users.id` được GIỮ để khoá ngoại (`user_event_stats` của giải đã chốt, `user_blocks`, `audit_logs`) vẫn hợp lệ
 * → BXH đã chốt không xê dịch hạng, chỉ hiện "VĐV đã rời #id". Athlete id được thay bằng `-id`
 * (cột NOT NULL UNIQUE) và chỉ còn HMAC(ATHLETE_HASH_KEY) để nối lại đúng tài khoản khi đăng nhập lại.
 */

import { hmacAthleteId } from "./crypto";

export function anonymizedDisplayName(userId: number): string {
	return `VĐV đã rời #${userId}`;
}

/**
 * Câu lệnh ẩn danh `users` — gom vào CÙNG `db.batch` với việc xoá token/hoạt động.
 * Trạng thái `banned` được giữ (huỷ kết nối không phải cách gỡ chặn); còn lại → `revoked`.
 */
export async function prepareAnonymizeUser(
	db: D1Database,
	params: {
		userId: number;
		stravaAthleteId: number;
		athleteHashKey: string;
		now: number;
	},
): Promise<D1PreparedStatement> {
	const hash = await hmacAthleteId(
		params.stravaAthleteId,
		params.athleteHashKey,
	);
	return db
		.prepare(
			`UPDATE users
			 SET strava_athlete_id   = -id,
			     strava_athlete_hash = ?1,
			     firstname           = NULL,
			     lastname            = NULL,
			     avatar_url          = NULL,
			     sex                 = NULL,
			     display_name        = ?2,
			     status              = CASE WHEN status = 'banned' THEN 'banned' ELSE 'revoked' END,
			     updated_at          = ?3
			 WHERE id = ?4`,
		)
		.bind(
			hash,
			anonymizedDisplayName(params.userId),
			params.now,
			params.userId,
		);
}

/** Tìm tài khoản đã ẩn danh của athlete này (nếu có) qua HMAC. */
export async function findAnonymizedUserId(
	db: D1Database,
	stravaAthleteId: number,
	athleteHashKey: string,
): Promise<number | null> {
	const hash = await hmacAthleteId(stravaAthleteId, athleteHashKey);
	const row = await db
		.prepare(
			"SELECT id FROM users WHERE strava_athlete_hash = ?1 AND strava_athlete_id < 0",
		)
		.bind(hash)
		.first<{ id: number }>();
	return row?.id ?? null;
}

/**
 * Câu lệnh nối lại: trả athlete id thật + tên hiển thị, xoá hash. Đặt TRƯỚC upsert user trong batch đăng nhập
 * để upsert `ON CONFLICT(strava_athlete_id)` cập nhật đúng hàng cũ (hồ sơ Strava mới, `revoked` → `active`).
 */
export function prepareRelinkAnonymizedUser(
	db: D1Database,
	params: { userId: number; stravaAthleteId: number; displayName: string },
): D1PreparedStatement {
	return db
		.prepare(
			`UPDATE users
			 SET strava_athlete_id   = ?1,
			     strava_athlete_hash = NULL,
			     display_name        = ?2,
			     updated_at          = unixepoch()
			 WHERE id = ?3 AND strava_athlete_id < 0`,
		)
		.bind(params.stravaAthleteId, params.displayName, params.userId);
}
