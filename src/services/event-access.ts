import { AppError } from "@shared/errors";
import type { EventCategory, EventStatus } from "@shared/events";
import type { AuthUser } from "../auth/session";

export const MAX_EVENT_SLUG_LENGTH = 120;

export interface EventAccessRow {
	id: number;
	slug: string;
	name: string;
	description: string | null;
	category: EventCategory;
	timezone: string;
	registration_open_at: number;
	start_at: number;
	end_at: number;
	team_lock_at: number | null;
	grace_hours: number;
	has_teams: number;
	status: EventStatus;
	rules_json: string;
	published: number;
	featured: number;
	blocked_at: number | null;
	ended_early_at: number | null;
	finalized_at: number | null;
	created_at: number;
}

export interface ActiveUserBlock {
	id: number;
	event_id: number | null;
	reason_public: string;
	expires_at: number | null;
}

const SELECT_EVENT_BY_SLUG_ADMIN_SQL = `SELECT
	id, slug, name, description, category, timezone,
	registration_open_at, start_at, end_at, team_lock_at,
	grace_hours, has_teams, status, rules_json,
	published, featured, blocked_at, ended_early_at, finalized_at, created_at
FROM events
WHERE slug = ?1`;

const SELECT_EVENT_BY_SLUG_MEMBER_SQL = `SELECT
	id, slug, name, description, category, timezone,
	registration_open_at, start_at, end_at, team_lock_at,
	grace_hours, has_teams, status, rules_json,
	published, featured, blocked_at, ended_early_at, finalized_at, created_at
FROM events
WHERE slug = ?1
  AND published = 1
  AND blocked_at IS NULL
  AND status != 'draft'`;

/**
 * Đọc sự kiện theo `slug` kèm kiểm tra quyền nhìn thấy theo vai trò (`T3.2`, `docs/12 §2–3`, rule 09):
 * - `admin`: xem được mọi sự kiện (kể cả `draft`, `published = 0`, hoặc đang khoá `blocked_at IS NOT NULL`).
 * - `member`: chỉ xem được sự kiện `published = 1 AND blocked_at IS NULL AND status != 'draft'`.
 * - Không tồn tại hoặc không có quyền xem đều trả `404 NOT_FOUND` để không lộ sự tồn tại của sự kiện ẩn/nháp/khoá.
 * - Không chặn user có bản ghi trong `user_blocks` đọc sự kiện/BXH/tiến độ (BR-19).
 */
export async function loadVisibleEvent(
	db: D1Database,
	slug: string,
	viewer: Pick<AuthUser, "id" | "role">,
): Promise<EventAccessRow> {
	if (
		typeof slug !== "string" ||
		slug.length === 0 ||
		slug.length > MAX_EVENT_SLUG_LENGTH
	) {
		throw new AppError("NOT_FOUND", 404, "Event not found");
	}

	const sql =
		viewer.role === "admin"
			? SELECT_EVENT_BY_SLUG_ADMIN_SQL
			: SELECT_EVENT_BY_SLUG_MEMBER_SQL;

	const row = await db.prepare(sql).bind(slug).first<EventAccessRow>();
	if (!row) {
		throw new AppError("NOT_FOUND", 404, "Event not found");
	}

	return row;
}

/**
 * Tra cứu bản ghi chặn đang có hiệu lực của `userId` tại `eventId` (ưu tiên chặn riêng sự kiện trước chặn global, mới nhất trước).
 * Chỉ chọn các trường công khai (`id, event_id, reason_public, expires_at`), tuyệt đối không đọc `reason_internal` (rule 07).
 * Dùng để chặn thao tác ghi ở `T3.4` và hiển thị `BlockedBanner` ở `T3.6` (BR-19).
 */
export async function findActiveUserBlock(
	db: D1Database,
	userId: number,
	eventId: number,
	nowSec = Math.floor(Date.now() / 1000),
): Promise<ActiveUserBlock | null> {
	const row = await db
		.prepare(
			`SELECT id, event_id, reason_public, expires_at
			 FROM user_blocks
			 WHERE user_id = ?1
			   AND status = 'active'
			   AND (event_id IS NULL OR event_id = ?2)
			   AND (expires_at IS NULL OR expires_at > ?3)
			 ORDER BY CASE WHEN event_id = ?2 THEN 0 ELSE 1 END, id DESC
			 LIMIT 1`,
		)
		.bind(userId, eventId, nowSec)
		.first<ActiveUserBlock>();

	return row ?? null;
}

/**
 * Kiểm tra nhanh `userId` có đang bị chặn hiệu lực (`status = 'active'` và chưa hết hạn `expires_at > nowSec`)
 * ngay cả khi cron gỡ chặn chưa chạy (`T4.8`, `docs/10 §4–5`, `BR-19`):
 * - `eventId` là số nguyên dương: kiểm tra cả chặn riêng sự kiện lẫn chặn `global` (`event_id IS NULL`).
 * - `eventId === null`: chỉ kiểm tra chặn `global` (`event_id IS NULL`).
 */
export async function isBlocked(
	db: D1Database,
	userId: number,
	eventId: number | null = null,
	nowSec = Math.floor(Date.now() / 1000),
): Promise<boolean> {
	if (eventId !== null) {
		const active = await findActiveUserBlock(db, userId, eventId, nowSec);
		return active !== null;
	}

	const row = await db
		.prepare(
			`SELECT id
			 FROM user_blocks
			 WHERE user_id = ?1
			   AND event_id IS NULL
			   AND status = 'active'
			   AND (expires_at IS NULL OR expires_at > ?2)
			 LIMIT 1`,
		)
		.bind(userId, nowSec)
		.first<{ id: number }>();

	return row !== null;
}
