import type { AdminEventDisplayStatus } from "@shared/admin";
import { AppError } from "@shared/errors";
import type { EventCategory, EventStatus } from "@shared/events";

const POSITIVE_INT_PARAM_RE = /^[1-9]\d*$/;

export interface AdminEventRow {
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
	blocked_reason: string | null;
	blocked_by: number | null;
	ended_early_at: number | null;
	finalized_at: number | null;
	created_at: number;
}

const SELECT_ADMIN_EVENT_SQL = `SELECT
	id, slug, name, description, category, timezone,
	registration_open_at, start_at, end_at, team_lock_at,
	grace_hours, has_teams, status, rules_json,
	published, featured, blocked_at, blocked_reason, blocked_by,
	ended_early_at, finalized_at, created_at
FROM events
WHERE id = ?1`;

export function parsePositiveIntId(
	raw: string | undefined,
	name = "id",
): number {
	if (typeof raw !== "string" || !POSITIVE_INT_PARAM_RE.test(raw)) {
		throw new AppError(
			"VALIDATION_ERROR",
			400,
			`${name}: Must be a positive integer`,
		);
	}
	const parsed = Number(raw);
	if (!Number.isSafeInteger(parsed) || parsed <= 0) {
		throw new AppError(
			"VALIDATION_ERROR",
			400,
			`${name}: Must be a positive safe integer`,
		);
	}
	return parsed;
}

/**
 * Đọc sự kiện cho admin theo `id` (thấy cả bản nháp, chưa xuất bản và đang khoá — T4.2, docs/12 §2).
 * Trả `404 NOT_FOUND` nếu không tồn tại.
 */
export async function loadAdminEvent(
	db: D1Database,
	id: number,
): Promise<AdminEventRow> {
	const row = await db
		.prepare(SELECT_ADMIN_EVENT_SQL)
		.bind(id)
		.first<AdminEventRow>();
	if (!row) {
		throw new AppError("NOT_FOUND", 404, "Event not found");
	}
	return row;
}

/**
 * Suy ra trạng thái hiển thị trên giao diện Quản lý sự kiện theo đúng bảng ưu tiên `docs/12 §2`:
 * 1) `blocked_at !== null` -> `"blocked"` (ưu tiên cao nhất)
 * 2) `published === 0` hoặc `status === "draft"` -> `"draft"`
 * 3) `status === "awaiting_finalize"` hoặc `status === "finalized"` -> `"ended"`
 * 4) Tính theo mốc thời gian `nowSec` với `start_at`, `end_at`, `grace_hours`:
 *    - `nowSec < start_at` -> `"upcoming"`
 *    - `nowSec <= end_at` -> `"running"`
 *    - `nowSec <= end_at + grace_hours * 3600` -> `"grace"`
 *    - Sau hạn ân hạn -> `"ended"`
 */
export function deriveAdminEventDisplayStatus(
	event: Pick<
		AdminEventRow,
		| "status"
		| "published"
		| "blocked_at"
		| "start_at"
		| "end_at"
		| "grace_hours"
	>,
	nowSec: number,
): AdminEventDisplayStatus {
	if (event.blocked_at !== null) {
		return "blocked";
	}
	if (event.published === 0 || event.status === "draft") {
		return "draft";
	}
	if (event.status === "awaiting_finalize" || event.status === "finalized") {
		return "ended";
	}
	if (nowSec < event.start_at) {
		return "upcoming";
	}
	if (nowSec <= event.end_at) {
		return "running";
	}
	if (nowSec <= event.end_at + event.grace_hours * 3600) {
		return "grace";
	}
	return "ended";
}

/**
 * Kiểm tra sự kiện đã kết thúc (`ended_early_at`, `awaiting_finalize`, `finalized`, hoặc quá hạn ân hạn).
 */
export function isAdminEventEnded(
	event: Pick<
		AdminEventRow,
		"status" | "ended_early_at" | "end_at" | "grace_hours"
	>,
	nowSec: number,
): boolean {
	if (
		event.status === "awaiting_finalize" ||
		event.status === "finalized" ||
		event.ended_early_at !== null
	) {
		return true;
	}
	return nowSec > event.end_at + event.grace_hours * 3600;
}
