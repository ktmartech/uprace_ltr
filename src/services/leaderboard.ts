/**
 * Tầng truy vấn BXH & xây dựng snapshot dùng chung cho Durable Object `LeaderboardRoom`
 * và D1 fallback / BXH theo ngày / chi tiết đội (`T3.5`, `docs/04 §3`, `docs/07 §3`, `docs/10 §5`, `docs/19`).
 *
 * Nguyên tắc bất biến:
 * - Thuần SQL tham số hoá + chiếu dữ liệu (projection), KHÔNG phụ thuộc HTTP/Hono.
 * - Mọi đầu ra công khai đều qua schema `.strict()` của `@shared/leaderboard` (BR-25, BR-27):
 *   tuyệt đối không để lọt `sex`, `reached_at`, `reasons`, `risk_score`, `strava_athlete_id`, `start_time`, `reason_internal`.
 * - VĐV `revoked` ẩn hoàn toàn khi sự kiện chưa `finalized`; giữ dòng ẩn danh `"VĐV đã rời #id"` khi `finalized` (BR-15, docs/19 §8.11).
 * - VĐV bị chặn (`blocked = 1` hoặc `user_blocks` active): xếp cuối với `rank: null` & số liệu `null` (hoặc ẩn nếu `public_display = "hidden"`),
 *   không bao giờ cộng km vào đội hay `total_km_event` (BR-19).
 */

import {
	type DailyLeaderboardResponse,
	type DailyRow,
	dailyLeaderboardResponseSchema,
	type IndividualLeaderboardResponse,
	type IndividualRow,
	individualLeaderboardResponseSchema,
	type LeaderboardSort,
	type TeamDetailResponse,
	type TeamLeaderboardResponse,
	type TeamMemberRow,
	type TeamRow,
	teamDetailResponseSchema,
	teamLeaderboardResponseSchema,
} from "@shared/leaderboard";
import {
	type FinishRules,
	type LeaderboardVisibility,
	parseRules,
} from "@shared/rules";

export interface LeaderboardEventContext {
	readonly id: number;
	readonly slug: string;
	readonly status: string;
	readonly rules_json: string;
}

export interface LeaderboardViewer {
	readonly id: number;
	readonly role: "member" | "admin";
}

export interface QueryMeta {
	readonly rowsRead: number;
}

export interface SnapshotIndividualEntry {
	readonly rank: number | null;
	readonly user_id: number;
	readonly display_name: string;
	readonly avatar_url: string | null;
	/** Chỉ lưu nội bộ trong snapshot DO để lọc `?sex=M|F` tại Worker; bị loại bỏ hoàn toàn khi chiếu ra ngoài (BR-27). */
	readonly sex: "M" | "F" | null;
	readonly team_id: number | null;
	readonly team: string | null;
	readonly points_km: number | null;
	readonly total_km: number | null;
	readonly valid_days: number | null;
	/** Chỉ lưu nội bộ trong snapshot DO để tính lại tie-break `RANK()` khi lọc giới tính/đội (BR-12). */
	readonly reached_at: number | null;
	readonly finished: boolean;
	readonly status: "ok" | "blocked";
	readonly block_public_reason?: string | null;
}

export interface SnapshotTeamEntry {
	readonly team_id: number;
	readonly name: string;
	readonly captain_display_name: string | null;
	readonly member_count: number;
	readonly active_member_count: number;
	readonly finished_member_count: number;
	readonly points_km: number;
	readonly total_km: number;
	readonly avg_points_km: number;
}

export interface SnapshotBoardEntry {
	readonly id: number;
	readonly slug: string;
	readonly name: string;
	readonly format: "individual" | "team" | "open";
	readonly sex_filter: "all" | "M" | "F";
	readonly goal_km: number | null;
	readonly goal_days: number | null;
	readonly sort_order: number;
}

export interface BoardFinishPolicy {
	readonly rulesFinish: FinishRules;
	readonly boardGoalKm: number | null;
	readonly boardGoalDays: number | null;
}

export const DEFAULT_VIRTUAL_BOARD: SnapshotBoardEntry = {
	id: 1,
	slug: "bang-chung",
	name: "Bảng chung toàn CLB",
	format: "open",
	sex_filter: "all",
	goal_km: null,
	goal_days: null,
	sort_order: 0,
};

export interface LeaderboardSnapshot {
	readonly event_id: number;
	readonly event_slug: string;
	readonly updated_at: number;
	readonly visibility: LeaderboardVisibility;
	readonly public_display: "badge" | "hidden";
	readonly total_km_event: number;
	readonly individuals: readonly SnapshotIndividualEntry[];
	readonly teams: readonly SnapshotTeamEntry[];
	readonly boards?: readonly SnapshotBoardEntry[];
	/** Tổng `meta.rows_read` từ D1 trong lần build snapshot (theo dõi ngân sách quota D1). */
	readonly rows_read: number;
}

export interface ProjectIndividualOptions {
	readonly sex?: "M" | "F";
	readonly team?: number;
	readonly q?: string;
	readonly viewer: LeaderboardViewer;
	readonly version: number;
	readonly finishPolicy?: BoardFinishPolicy;
}

export interface ProjectTeamOptions {
	readonly sort?: LeaderboardSort;
	readonly viewer?: LeaderboardViewer;
	readonly version: number;
}

export interface QueryIndividualD1Options {
	readonly sex?: "M" | "F";
	readonly team?: number;
	readonly q?: string;
	readonly viewer: LeaderboardViewer;
	readonly version?: number;
	readonly nowSec?: number;
	readonly finishPolicy?: BoardFinishPolicy;
	readonly onQueryMeta?: (meta: QueryMeta) => void;
}

export interface QueryTeamD1Options {
	readonly sort?: LeaderboardSort;
	readonly viewer?: LeaderboardViewer;
	readonly version?: number;
	readonly nowSec?: number;
	readonly onQueryMeta?: (meta: QueryMeta) => void;
}

export interface QueryDailyOptions {
	readonly sex?: "M" | "F";
	readonly team?: number;
	readonly q?: string;
	readonly viewer?: LeaderboardViewer;
	readonly version?: number;
	readonly nowSec?: number;
	readonly onQueryMeta?: (meta: QueryMeta) => void;
}

export interface QueryTeamDetailOptions {
	readonly nowSec?: number;
	readonly viewer?: LeaderboardViewer;
	readonly onQueryMeta?: (meta: QueryMeta) => void;
}

function hasNonAsciiChar(value: string): boolean {
	for (let i = 0; i < value.length; i++) {
		if (value.charCodeAt(i) > 0x7f) return true;
	}
	return false;
}

/** Làm tròn cự ly/điểm về tối đa 3 chữ số thập phân (độ chính xác 1 mét), khử nhiễu số thực IEEE-754. */
export function roundKm(value: number): number {
	const rounded = Math.round((value + Number.EPSILON) * 1000) / 1000;
	return rounded === 0 ? 0 : rounded;
}

/**
 * Escape ký tự đại diện `\`, `%`, `_` để dùng an toàn với mệnh đề `LIKE ? ESCAPE '\'` trong SQLite/D1.
 */
export function escapeLikePattern(q: string): string {
	return q.replace(/[\\%_]/g, "\\$&");
}

/** Chuẩn hoá chuỗi tìm kiếm Unicode tiếng Việt (NFC + chữ thường theo locale `vi`). */
export function normalizeSearchText(value: string): string {
	return value.normalize("NFC").toLocaleLowerCase("vi");
}

/** So khớp chuỗi con không phân biệt hoa/thường (NFC, hỗ trợ đầy đủ `Đ/đ` và dấu tiếng Việt), không xem `%`/`_` là wildcard. */
export function matchesSearchQuery(displayName: string, q: string): boolean {
	const needle = normalizeSearchText(q.trim());
	if (needle.length === 0) return true;
	return normalizeSearchText(displayName).includes(needle);
}

function toSqlAsciiLikeParam(q: string | undefined): string | null {
	if (q === undefined) return null;
	const trimmed = q.normalize("NFC").trim();
	if (trimmed.length === 0) return null;
	// SQLite mặc định chỉ gập hoa/thường cho ASCII (`A-Z`); với chuỗi có ký tự Unicode ngoài ASCII (`Đ/đ`, dấu tiếng Việt)
	// ta lọc chính xác bằng `matchesSearchQuery` ở tầng dịch vụ sau khi SQL đã tính `RANK()`.
	if (
		hasNonAsciiChar(trimmed) &&
		trimmed.toLocaleLowerCase("vi") !== trimmed.toLocaleUpperCase("vi")
	) {
		return null;
	}
	return `%${escapeLikePattern(trimmed)}%`;
}

function sumRowsRead(results: readonly D1Result[]): number {
	let total = 0;
	for (const r of results) {
		const read = (r.meta as { rows_read?: number } | undefined)?.rows_read;
		total += typeof read === "number" ? read : 0;
	}
	return total;
}

// ───────────── SQL Statements (export phục vụ kiểm tra `EXPLAIN QUERY PLAN`) ─────────────

/**
 * Truy vấn BXH cá nhân trực tiếp trên `user_event_stats` dùng `idx_stats_rank` (BR-12, BR-15, BR-19).
 * Bind params:
 *   ?1 = event_id
 *   ?2 = now_sec
 *   ?3 = is_finalized (0 | 1)
 *   ?4 = sex ('M' | 'F' | NULL)
 *   ?5 = team_id (INTEGER | NULL)
 *   ?6 = ascii_like_pattern ('%...%' | NULL) với `ESCAPE '\'`
 *   ?7 = hide_blocked (0 | 1)
 *   ?8 = self_only_user_id (INTEGER | NULL)
 */
export const INDIVIDUAL_LEADERBOARD_SQL = `
WITH active_blocks AS MATERIALIZED (
	SELECT ub.user_id
	FROM user_blocks ub INDEXED BY idx_blocks_event
	WHERE ?3 = 0
		AND ub.event_id = ?1
		AND ub.status = 'active'
		AND (ub.expires_at IS NULL OR +ub.expires_at > ?2)
	UNION
	SELECT ub.user_id
	FROM user_blocks ub INDEXED BY idx_blocks_event
	WHERE ?3 = 0
		AND ub.event_id IS NULL
		AND ub.status = 'active'
		AND (ub.expires_at IS NULL OR +ub.expires_at > ?2)
	UNION
	SELECT -1 WHERE 0
	UNION
	SELECT -2 WHERE 0
),
ranked AS (
	SELECT
		CASE WHEN ues.blocked = 0 AND ab.user_id IS NULL THEN
			RANK() OVER (
				PARTITION BY CASE WHEN ues.blocked = 1 OR ab.user_id IS NOT NULL THEN 1 ELSE 0 END
				ORDER BY
					ROUND(ues.points_km, 3) DESC,
					ues.valid_days DESC,
					CASE WHEN ues.reached_at IS NULL THEN 1 ELSE 0 END ASC,
					ues.reached_at ASC
			)
		ELSE NULL END AS rank,
		ues.user_id,
		u.display_name,
		u.avatar_url,
		u.sex,
		t.id AS team_id,
		t.name AS team,
		ROUND(ues.points_km, 3) AS points_km,
		ROUND(ues.total_km, 3) AS total_km,
		ues.valid_days,
		ues.finished,
		ues.reached_at,
		CASE WHEN ues.blocked = 1 OR ab.user_id IS NOT NULL THEN 1 ELSE 0 END AS is_blocked
	FROM user_event_stats ues INDEXED BY idx_stats_rank
	JOIN users u ON u.id = ues.user_id
	LEFT JOIN teams t ON t.id = ues.team_id AND t.event_id = ues.event_id
	LEFT JOIN active_blocks ab ON ab.user_id = ues.user_id
	WHERE ues.event_id = ?1
		AND (?3 = 1 OR (u.status != 'revoked' AND u.strava_athlete_hash IS NULL))
		AND (?4 IS NULL OR u.sex = ?4)
		AND (?5 IS NULL OR t.id = ?5)
		AND (?7 = 0 OR (ues.blocked = 0 AND ab.user_id IS NULL))
)
SELECT
	r.rank,
	r.user_id,
	r.display_name,
	r.avatar_url,
	r.sex,
	r.team_id,
	r.team,
	CASE WHEN r.is_blocked = 1 THEN NULL ELSE r.points_km END AS points_km,
	CASE WHEN r.is_blocked = 1 THEN NULL ELSE r.total_km END AS total_km,
	CASE WHEN r.is_blocked = 1 THEN NULL ELSE r.valid_days END AS valid_days,
	CASE WHEN r.is_blocked = 1 THEN 0 ELSE r.finished END AS finished,
	CASE WHEN r.is_blocked = 1 THEN NULL ELSE r.reached_at END AS reached_at,
	r.is_blocked,
	CASE WHEN r.is_blocked = 1 THEN (
		SELECT ub.reason_public
		FROM user_blocks ub
		WHERE ub.user_id = r.user_id
			AND ub.status = 'active'
			AND (ub.event_id = ?1 OR ub.event_id IS NULL)
			AND (ub.expires_at IS NULL OR ub.expires_at > ?2)
		ORDER BY CASE WHEN ub.event_id = ?1 THEN 0 ELSE 1 END ASC, ub.blocked_at DESC, ub.id DESC
		LIMIT 1
	) ELSE NULL END AS block_public_reason
FROM ranked r
WHERE (?6 IS NULL OR r.display_name LIKE ?6 ESCAPE '\\')
	AND (?8 IS NULL OR r.user_id = ?8)
ORDER BY r.is_blocked ASC, r.rank ASC, r.user_id ASC
`;

const EVENT_TOTAL_POINTS_SQL = `
WITH active_blocks AS MATERIALIZED (
	SELECT ub.user_id
	FROM user_blocks ub
	WHERE ?2 = 0
		AND ub.event_id = ?1
		AND ub.status = 'active'
		AND (ub.expires_at IS NULL OR ub.expires_at > ?3)
	UNION
	SELECT ub.user_id
	FROM user_blocks ub
	WHERE ?2 = 0
		AND ub.event_id IS NULL
		AND ub.status = 'active'
		AND (ub.expires_at IS NULL OR ub.expires_at > ?3)
)
SELECT ROUND(COALESCE(SUM(ROUND(ues.points_km, 3)), 0), 3) AS total_km_event
FROM user_event_stats ues INDEXED BY idx_stats_rank
JOIN users u ON u.id = ues.user_id
LEFT JOIN active_blocks ab ON ab.user_id = ues.user_id
WHERE ues.event_id = ?1
	AND (?2 = 1 OR (u.status != 'revoked' AND u.strava_athlete_hash IS NULL))
	AND ues.blocked = 0
	AND ab.user_id IS NULL
`;

/**
 * Truy vấn tổng hợp BXH đồng đội của sự kiện (BR-13, BR-15, BR-19).
 * Bind params:
 *   ?1 = event_id
 *   ?2 = now_sec
 *   ?3 = is_finalized (0 | 1)
 */
export const SNAPSHOT_TEAM_SQL = `
WITH active_blocks AS MATERIALIZED (
	SELECT ub.user_id
	FROM user_blocks ub INDEXED BY idx_blocks_event
	WHERE ?3 = 0
		AND ub.event_id = ?1
		AND ub.status = 'active'
		AND (ub.expires_at IS NULL OR +ub.expires_at > ?2)
	UNION
	SELECT ub.user_id
	FROM user_blocks ub INDEXED BY idx_blocks_event
	WHERE ?3 = 0
		AND ub.event_id IS NULL
		AND ub.status = 'active'
		AND (ub.expires_at IS NULL OR +ub.expires_at > ?2)
	UNION
	SELECT -1 WHERE 0
	UNION
	SELECT -2 WHERE 0
)
SELECT
	m.team_id,
	m.team_name AS name,
	m.captain_display_name,
	SUM(m.is_eligible) AS member_count,
	SUM(CASE WHEN m.is_eligible = 1 AND m.valid_activities > 0 THEN 1 ELSE 0 END) AS active_member_count,
	SUM(CASE WHEN m.is_eligible = 1 AND m.finished = 1 THEN 1 ELSE 0 END) AS finished_member_count,
	ROUND(SUM(CASE WHEN m.is_eligible = 1 THEN m.points_km ELSE 0 END), 3) AS points_km,
	ROUND(SUM(CASE WHEN m.is_eligible = 1 THEN m.total_km ELSE 0 END), 3) AS total_km
FROM (
	SELECT
		t.id AS team_id,
		t.name AS team_name,
		CASE
			WHEN cap.id IS NOT NULL AND (?3 = 1 OR (cap.status != 'revoked' AND cap.strava_athlete_hash IS NULL))
			THEN cap.display_name
			ELSE NULL
		END AS captain_display_name,
		ROUND(COALESCE(ues.points_km, 0), 3) AS points_km,
		ROUND(COALESCE(ues.total_km, 0), 3) AS total_km,
		COALESCE(ues.valid_activities, 0) AS valid_activities,
		COALESCE(ues.finished, 0) AS finished,
		CASE
			WHEN ep.user_id IS NULL OR u.id IS NULL THEN 0
			WHEN ?3 = 0 AND (u.status = 'revoked' OR u.strava_athlete_hash IS NOT NULL) THEN 0
			WHEN COALESCE(ues.blocked, 0) = 1 THEN 0
			WHEN ?3 = 0 AND ab.user_id IS NOT NULL THEN 0
			ELSE 1
		END AS is_eligible
	FROM teams t
	LEFT JOIN users cap ON cap.id = t.captain_user_id
	LEFT JOIN event_participants ep ON ep.event_id = t.event_id AND ep.team_id = t.id
	LEFT JOIN users u ON u.id = ep.user_id
	LEFT JOIN user_event_stats ues ON ues.event_id = ep.event_id AND ues.user_id = ep.user_id
	LEFT JOIN active_blocks ab ON ab.user_id = ep.user_id
	WHERE t.event_id = ?1
) m
GROUP BY m.team_id
ORDER BY m.team_id ASC
`;

/**
 * Truy vấn BXH theo ngày (`local_date`) dùng `idx_results_event_date` (T3.5, docs/19 §8.5).
 * Bind params:
 *   ?1 = event_id
 *   ?2 = local_date ('YYYY-MM-DD')
 *   ?3 = is_finalized (0 | 1)
 *   ?4 = now_sec
 *   ?5 = sex ('M' | 'F' | NULL)
 *   ?6 = team_id (INTEGER | NULL)
 *   ?7 = ascii_like_pattern ('%...%' | NULL) với `ESCAPE '\'`
 *   ?8 = self_only_user_id (INTEGER | NULL)
 */
export const DAILY_LEADERBOARD_SQL = `
WITH active_blocks AS MATERIALIZED (
	SELECT ub.user_id
	FROM user_blocks ub
	WHERE ?3 = 0
		AND ub.event_id = ?1
		AND ub.status = 'active'
		AND (ub.expires_at IS NULL OR ub.expires_at > ?4)
	UNION
	SELECT ub.user_id
	FROM user_blocks ub
	WHERE ?3 = 0
		AND ub.event_id IS NULL
		AND ub.status = 'active'
		AND (ub.expires_at IS NULL OR ub.expires_at > ?4)
),
daily_runs AS (
	SELECT
		ar.user_id,
		ROUND(SUM(ar.points_km), 3) AS points_km,
		ROUND(SUM(ar.counted_km), 3) AS total_km,
		COUNT(ar.activity_id) AS activities_count,
		MIN(a.start_at) AS first_start_at
	FROM activity_results ar INDEXED BY idx_results_event_date
	JOIN activities a ON a.id = ar.activity_id
	WHERE ar.event_id = ?1
		AND ar.local_date = ?2
		AND ar.final_status = 'valid'
		AND a.deleted_at IS NULL
	GROUP BY ar.user_id
),
ranked AS (
	SELECT
		RANK() OVER (
			ORDER BY
				dr.points_km DESC,
				dr.total_km DESC,
				dr.first_start_at ASC
		) AS rank,
		dr.user_id,
		u.display_name,
		u.avatar_url,
		t.id AS team_id,
		t.name AS team,
		dr.points_km,
		dr.total_km,
		dr.activities_count
	FROM daily_runs dr
	JOIN users u ON u.id = dr.user_id
	LEFT JOIN user_event_stats ues ON ues.event_id = ?1 AND ues.user_id = dr.user_id
	LEFT JOIN active_blocks ab ON ab.user_id = dr.user_id
	LEFT JOIN teams t ON t.id = CASE
		WHEN ues.user_id IS NOT NULL THEN ues.team_id
		ELSE (SELECT ep.team_id FROM event_participants ep WHERE ep.event_id = ?1 AND ep.user_id = dr.user_id)
	END AND t.event_id = ?1
	WHERE (?3 = 1 OR (u.status != 'revoked' AND u.strava_athlete_hash IS NULL))
		AND COALESCE(ues.blocked, 0) = 0
		AND ab.user_id IS NULL
		AND (?5 IS NULL OR u.sex = ?5)
		AND (?6 IS NULL OR t.id = ?6)
)
SELECT
	r.rank,
	r.user_id,
	r.display_name,
	r.avatar_url,
	r.team_id,
	r.team,
	r.points_km,
	r.total_km,
	r.activities_count
FROM ranked r
WHERE (?7 IS NULL OR r.display_name LIKE ?7 ESCAPE '\\')
	AND (?8 IS NULL OR r.user_id = ?8)
ORDER BY r.rank ASC, r.user_id ASC
`;

const TEAM_HEADER_SQL = `
SELECT
	t.id,
	t.name,
	CASE
		WHEN cap.id IS NOT NULL AND (?3 = 1 OR (cap.status != 'revoked' AND cap.strava_athlete_hash IS NULL))
		THEN t.captain_user_id
		ELSE NULL
	END AS captain_user_id,
	CASE
		WHEN cap.id IS NOT NULL AND (?3 = 1 OR (cap.status != 'revoked' AND cap.strava_athlete_hash IS NULL))
		THEN cap.display_name
		ELSE NULL
	END AS captain_display_name
FROM teams t
LEFT JOIN users cap ON cap.id = t.captain_user_id
WHERE t.id = ?1 AND t.event_id = ?2
`;

export const TEAM_DETAIL_MEMBERS_SQL = `
WITH active_blocks AS MATERIALIZED (
	SELECT ub.user_id, ub.reason_public
	FROM (
		SELECT
			b.user_id,
			b.reason_public,
			ROW_NUMBER() OVER (
				PARTITION BY b.user_id
				ORDER BY b.scope_rank ASC, b.blocked_at DESC, b.id DESC
			) AS rn
		FROM (
			SELECT user_id, reason_public, 0 AS scope_rank, blocked_at, id
			FROM user_blocks
			WHERE ?4 = 0 AND event_id = ?2 AND status = 'active' AND (expires_at IS NULL OR expires_at > ?3)
			UNION ALL
			SELECT user_id, reason_public, 1 AS scope_rank, blocked_at, id
			FROM user_blocks
			WHERE ?4 = 0 AND event_id IS NULL AND status = 'active' AND (expires_at IS NULL OR expires_at > ?3)
		) b
	) ub
	WHERE ub.rn = 1
),
team_members AS (
	SELECT
		ep.user_id,
		u.display_name,
		u.avatar_url,
		CASE WHEN t.captain_user_id = ep.user_id THEN 1 ELSE 0 END AS is_captain,
		ROUND(COALESCE(ues.points_km, 0), 3) AS points_km,
		ROUND(COALESCE(ues.total_km, 0), 3) AS total_km,
		COALESCE(ues.valid_days, 0) AS valid_days,
		COALESCE(ues.valid_activities, 0) AS valid_activities,
		COALESCE(ues.finished, 0) AS finished,
		ues.reached_at,
		CASE
			WHEN COALESCE(ues.blocked, 0) = 1 THEN 1
			WHEN ?4 = 0 AND ab.user_id IS NOT NULL THEN 1
			ELSE 0
		END AS is_blocked,
		ab.reason_public
	FROM event_participants ep
	JOIN teams t ON t.id = ep.team_id AND t.event_id = ep.event_id
	JOIN users u ON u.id = ep.user_id
	LEFT JOIN user_event_stats ues ON ues.event_id = ep.event_id AND ues.user_id = ep.user_id
	LEFT JOIN active_blocks ab ON ab.user_id = ep.user_id
	WHERE ep.event_id = ?2
		AND ep.team_id = ?1
		AND (?4 = 1 OR (u.status != 'revoked' AND u.strava_athlete_hash IS NULL))
)
SELECT
	tm.user_id,
	tm.display_name,
	tm.avatar_url,
	tm.is_captain,
	tm.points_km,
	tm.total_km,
	tm.valid_days,
	tm.valid_activities,
	tm.finished,
	tm.reached_at,
	tm.is_blocked,
	CASE WHEN tm.is_blocked = 1 THEN tm.reason_public ELSE NULL END AS block_public_reason
FROM team_members tm
ORDER BY
	tm.is_blocked ASC,
	tm.points_km DESC,
	tm.valid_days DESC,
	CASE WHEN tm.reached_at IS NULL THEN 1 ELSE 0 END ASC,
	tm.reached_at ASC,
	tm.user_id ASC
`;

// ───────────── Internal Row Types (D1 raw results) ─────────────

interface RawIndividualDbRow {
	rank: number | null;
	user_id: number;
	display_name: string;
	avatar_url: string | null;
	sex: "M" | "F" | null;
	team_id: number | null;
	team: string | null;
	points_km: number | null;
	total_km: number | null;
	valid_days: number | null;
	finished: number;
	reached_at: number | null;
	is_blocked: number;
	block_public_reason: string | null;
}

interface RawTeamDbRow {
	team_id: number;
	name: string;
	captain_display_name: string | null;
	member_count: number;
	active_member_count: number;
	finished_member_count: number;
	points_km: number;
	total_km: number;
}

interface RawDailyDbRow {
	rank: number;
	user_id: number;
	display_name: string;
	avatar_url: string | null;
	team_id: number | null;
	team: string | null;
	points_km: number;
	total_km: number;
	activities_count: number;
}

interface RawTeamHeaderRow {
	id: number;
	name: string;
	captain_user_id: number | null;
	captain_display_name: string | null;
}

export const SNAPSHOT_BOARDS_SQL = `
SELECT
	id,
	slug,
	name,
	format,
	sex_filter,
	goal_km,
	goal_days,
	sort_order
FROM event_boards
WHERE event_id = ?1
ORDER BY sort_order ASC, id ASC
`;

interface RawBoardDbRow {
	id: number;
	slug: string;
	name: string;
	format: "individual" | "team" | "open";
	sex_filter: "all" | "M" | "F";
	goal_km: number | null;
	goal_days: number | null;
	sort_order: number;
}

interface RawTeamMemberDbRow {
	user_id: number;
	display_name: string;
	avatar_url: string | null;
	is_captain: number;
	points_km: number;
	total_km: number;
	valid_days: number;
	valid_activities: number;
	finished: number;
	reached_at: number | null;
	is_blocked: number;
	block_public_reason: string | null;
}

// ───────────── Mapping & Ranking Helpers ─────────────

function mapRawToSnapshotBoard(row: RawBoardDbRow): SnapshotBoardEntry {
	return {
		id: Number(row.id),
		slug: row.slug,
		name: row.name,
		format: row.format,
		sex_filter: row.sex_filter,
		goal_km: row.goal_km === null ? null : roundKm(Number(row.goal_km)),
		goal_days: row.goal_days === null ? null : Number(row.goal_days),
		sort_order: Number(row.sort_order ?? 0),
	};
}

export function resolveEffectiveBoards(
	boards: readonly SnapshotBoardEntry[],
): readonly SnapshotBoardEntry[] {
	return boards.length > 0 ? boards : [DEFAULT_VIRTUAL_BOARD];
}

export async function queryEventBoardsD1(
	db: D1Database,
	eventId: number,
): Promise<SnapshotBoardEntry[]> {
	const { results } = await db
		.prepare(SNAPSHOT_BOARDS_SQL)
		.bind(eventId)
		.all<RawBoardDbRow>();
	return results.map(mapRawToSnapshotBoard);
}

/**
 * Tính lại trạng thái `finished` của một VĐV hợp lệ (`status = 'ok'`) theo mục tiêu hiệu lực của bảng (BR-35):
 * - `effectiveGoalKm = board.goal_km ?? (sex ? rules.finish.min_km[sex] : undefined) ?? rules.finish.min_km.default`
 * - `effectiveGoalDays = board.goal_days ?? rules.finish.min_days`
 * - Cơ sở cự ly theo `rules.finish.km_basis` (`total_km` | `points_km`).
 */
export function computeBoardEntryFinished(
	entry: Pick<
		SnapshotIndividualEntry,
		"status" | "sex" | "points_km" | "total_km" | "valid_days"
	>,
	policy: BoardFinishPolicy,
): boolean {
	if (entry.status !== "ok") {
		return false;
	}
	const sexMinKm = entry.sex ? policy.rulesFinish.min_km[entry.sex] : undefined;
	const effectiveGoalKm =
		policy.boardGoalKm ?? sexMinKm ?? policy.rulesFinish.min_km.default;
	const effectiveGoalDays = policy.boardGoalDays ?? policy.rulesFinish.min_days;
	const basisKm =
		policy.rulesFinish.km_basis === "points_km"
			? (entry.points_km ?? 0)
			: (entry.total_km ?? 0);
	const validDays = entry.valid_days ?? 0;
	return validDays >= effectiveGoalDays && basisKm >= effectiveGoalKm;
}

function applyFinishPolicyToEntry(
	entry: SnapshotIndividualEntry,
	policy: BoardFinishPolicy | undefined,
): SnapshotIndividualEntry {
	if (policy === undefined || entry.status !== "ok") {
		return entry;
	}
	return {
		...entry,
		finished: computeBoardEntryFinished(entry, policy),
	};
}

function mapRawToSnapshotIndividual(
	row: RawIndividualDbRow,
): SnapshotIndividualEntry {
	if (row.is_blocked === 1) {
		return {
			rank: null,
			user_id: row.user_id,
			display_name: row.display_name,
			avatar_url: row.avatar_url,
			sex: row.sex,
			team_id: row.team_id,
			team: row.team,
			points_km: null,
			total_km: null,
			valid_days: null,
			reached_at: null,
			finished: false,
			status: "blocked",
			block_public_reason: row.block_public_reason ?? null,
		};
	}

	return {
		rank: row.rank,
		user_id: row.user_id,
		display_name: row.display_name,
		avatar_url: row.avatar_url,
		sex: row.sex,
		team_id: row.team_id,
		team: row.team,
		points_km: roundKm(row.points_km ?? 0),
		total_km: roundKm(row.total_km ?? 0),
		valid_days: row.valid_days ?? 0,
		reached_at: row.reached_at,
		finished: row.finished === 1,
		status: "ok",
	};
}

function mapRawToSnapshotTeam(row: RawTeamDbRow): SnapshotTeamEntry {
	const memberCount = Number(row.member_count ?? 0);
	const pointsKm = roundKm(Number(row.points_km ?? 0));
	const totalKm = roundKm(Number(row.total_km ?? 0));
	const avgPointsKm = memberCount > 0 ? roundKm(pointsKm / memberCount) : 0;

	return {
		team_id: row.team_id,
		name: row.name,
		captain_display_name: row.captain_display_name,
		member_count: memberCount,
		active_member_count: Number(row.active_member_count ?? 0),
		finished_member_count: Number(row.finished_member_count ?? 0),
		points_km: pointsKm,
		total_km: totalKm,
		avg_points_km: avgPointsKm,
	};
}

function compareActiveIndividualEntries(
	a: SnapshotIndividualEntry,
	b: SnapshotIndividualEntry,
): number {
	const aPoints = a.points_km ?? 0;
	const bPoints = b.points_km ?? 0;
	if (bPoints !== aPoints) return bPoints - aPoints;

	const aDays = a.valid_days ?? 0;
	const bDays = b.valid_days ?? 0;
	if (bDays !== aDays) return bDays - aDays;

	const aReachedNull = a.reached_at === null ? 1 : 0;
	const bReachedNull = b.reached_at === null ? 1 : 0;
	if (aReachedNull !== bReachedNull) return aReachedNull - bReachedNull;

	if (a.reached_at !== null && b.reached_at !== null) {
		if (a.reached_at !== b.reached_at) return a.reached_at - b.reached_at;
	}

	return a.user_id - b.user_id;
}

function hasSameIndividualRankTuple(
	a: SnapshotIndividualEntry,
	b: SnapshotIndividualEntry,
): boolean {
	return (
		(a.points_km ?? 0) === (b.points_km ?? 0) &&
		(a.valid_days ?? 0) === (b.valid_days ?? 0) &&
		a.reached_at === b.reached_at
	);
}

function reRankActiveEntries(
	entries: readonly SnapshotIndividualEntry[],
): SnapshotIndividualEntry[] {
	const sorted = [...entries].sort(compareActiveIndividualEntries);
	const ranked: SnapshotIndividualEntry[] = [];

	for (let i = 0; i < sorted.length; i++) {
		const curr = sorted[i];
		if (!curr) continue;
		const prev = i > 0 ? sorted[i - 1] : undefined;
		const prevRanked = i > 0 ? ranked[i - 1] : undefined;
		const rank =
			prev !== undefined &&
			prevRanked !== undefined &&
			hasSameIndividualRankTuple(prev, curr)
				? (prevRanked.rank ?? i + 1)
				: i + 1;

		ranked.push({
			...curr,
			rank,
		});
	}

	return ranked;
}

function toPublicIndividualRow(entry: SnapshotIndividualEntry): IndividualRow {
	if (entry.status === "blocked") {
		return {
			rank: null,
			user_id: entry.user_id,
			display_name: entry.display_name,
			avatar_url: entry.avatar_url,
			team_id: entry.team_id,
			team: entry.team,
			points_km: null,
			total_km: null,
			valid_days: null,
			finished: false,
			status: "blocked",
			block_public_reason: entry.block_public_reason ?? null,
		};
	}

	return {
		rank: entry.rank,
		user_id: entry.user_id,
		display_name: entry.display_name,
		avatar_url: entry.avatar_url,
		team_id: entry.team_id,
		team: entry.team,
		points_km: entry.points_km,
		total_km: entry.total_km,
		valid_days: entry.valid_days,
		finished: entry.finished,
		status: "ok",
	};
}

// ───────────── Public Service API ─────────────

/**
 * Xây dựng snapshot BXH cá nhân + đồng đội trong một lượt `db.batch` (phục vụ DO `LeaderboardRoom` & fallback D1).
 */
export async function buildLeaderboardSnapshot(
	db: D1Database,
	event: LeaderboardEventContext,
	nowSec?: number,
): Promise<LeaderboardSnapshot> {
	const now = nowSec ?? Math.floor(Date.now() / 1000);
	const rules = parseRules(event.rules_json);
	const visibility = rules.leaderboard.visibility;
	const publicDisplay = rules.suspicion?.public_display ?? "badge";
	const isFinalized = event.status === "finalized" ? 1 : 0;
	const hideBlocked = publicDisplay === "hidden" ? 1 : 0;

	const indStmt = db
		.prepare(INDIVIDUAL_LEADERBOARD_SQL)
		.bind(event.id, now, isFinalized, null, null, null, hideBlocked, null);
	const teamStmt = db
		.prepare(SNAPSHOT_TEAM_SQL)
		.bind(event.id, now, isFinalized);
	const boardsStmt = db.prepare(SNAPSHOT_BOARDS_SQL).bind(event.id);

	const [indRes, teamRes, boardsRes] = await db.batch([
		indStmt,
		teamStmt,
		boardsStmt,
	]);
	const rowsRead = sumRowsRead(
		[indRes, teamRes, boardsRes].filter((r): r is D1Result => r !== undefined),
	);

	const rawIndividuals = (indRes?.results ?? []) as RawIndividualDbRow[];
	const rawTeams = (teamRes?.results ?? []) as RawTeamDbRow[];
	const rawBoards = (boardsRes?.results ?? []) as RawBoardDbRow[];

	const individuals = rawIndividuals.map(mapRawToSnapshotIndividual);
	let totalKmSum = 0;
	for (const entry of individuals) {
		if (entry.status === "ok" && entry.points_km !== null) {
			totalKmSum += entry.points_km;
		}
	}

	const teams = rawTeams.map(mapRawToSnapshotTeam);
	const boards = rawBoards.map(mapRawToSnapshotBoard);

	return {
		event_id: event.id,
		event_slug: event.slug,
		updated_at: now,
		visibility,
		public_display: publicDisplay,
		total_km_event: roundKm(totalKmSum),
		individuals,
		teams,
		boards,
		rows_read: rowsRead,
	};
}

/**
 * Chiếu BXH cá nhân từ snapshot trong bộ nhớ (0 D1 reads ở Worker — `T3.6` / `docs/19 §8.3`):
 * 1. Nếu lọc `sex` hoặc `team`: lọc trước rồi tính lại `RANK()` trên các VĐV hợp lệ (`status = 'ok'`).
 * 2. Nếu có `q`: lọc theo `display_name` (NFC, không phân biệt hoa/thường) **giữ nguyên** hạng.
 * 3. Nếu `visibility = 'self_only'` và `viewer.role !== 'admin'`: chỉ giữ dòng của chính `viewer.id` + `total_km_event`.
 * 4. Nếu có `finishPolicy` (`?board=<slug>`, BR-35): tính lại `finished` theo mục tiêu hiệu lực của bảng.
 * 5. Loại bỏ hoàn toàn `sex` và `reached_at`, validate nghiêm ngặt bằng `individualLeaderboardResponseSchema`.
 */
export function projectIndividualLeaderboard(
	snapshot: LeaderboardSnapshot,
	options: ProjectIndividualOptions,
): IndividualLeaderboardResponse {
	let entries =
		snapshot.public_display === "hidden"
			? snapshot.individuals.filter((e) => e.status !== "blocked")
			: [...snapshot.individuals];

	if (options.sex !== undefined || options.team !== undefined) {
		const filtered = entries.filter((entry) => {
			if (options.sex !== undefined && entry.sex !== options.sex) {
				return false;
			}
			if (options.team !== undefined && entry.team_id !== options.team) {
				return false;
			}
			return true;
		});

		const active = reRankActiveEntries(
			filtered.filter((e) => e.status === "ok"),
		);
		const blocked = filtered
			.filter((e) => e.status === "blocked")
			.sort((a, b) => a.user_id - b.user_id);

		entries = [...active, ...blocked];
	}

	if (options.q !== undefined && options.q.trim().length > 0) {
		const q = options.q;
		entries = entries.filter((e) => matchesSearchQuery(e.display_name, q));
	}

	if (snapshot.visibility === "self_only" && options.viewer.role !== "admin") {
		entries = entries.filter((e) => e.user_id === options.viewer.id);
	}

	const rows: IndividualRow[] = entries.map((entry) =>
		toPublicIndividualRow(
			applyFinishPolicyToEntry(entry, options.finishPolicy),
		),
	);

	return individualLeaderboardResponseSchema.parse({
		event: snapshot.event_slug,
		type: "individual",
		version: options.version,
		updated_at: snapshot.updated_at,
		visibility: snapshot.visibility,
		total_km_event: snapshot.total_km_event,
		rows,
	});
}

/**
 * Chiếu BXH đồng đội từ snapshot (`sort = "total" | "avg"`), xếp hạng `RANK()` chuẩn khi đồng điểm (BR-13).
 */
export function projectTeamLeaderboard(
	snapshot: LeaderboardSnapshot,
	options: ProjectTeamOptions,
): TeamLeaderboardResponse {
	const sort: LeaderboardSort = options.sort ?? "total";

	if (snapshot.visibility === "self_only" && options.viewer?.role !== "admin") {
		return teamLeaderboardResponseSchema.parse({
			event: snapshot.event_slug,
			type: "team",
			version: options.version,
			updated_at: snapshot.updated_at,
			visibility: snapshot.visibility,
			total_km_event: snapshot.total_km_event,
			sort,
			rows: [],
		});
	}

	const compareTeams = (a: SnapshotTeamEntry, b: SnapshotTeamEntry): number => {
		if (sort === "avg") {
			if (b.avg_points_km !== a.avg_points_km) {
				return b.avg_points_km - a.avg_points_km;
			}
			if (b.points_km !== a.points_km) return b.points_km - a.points_km;
			if (b.total_km !== a.total_km) return b.total_km - a.total_km;
			return a.team_id - b.team_id;
		}
		if (b.points_km !== a.points_km) return b.points_km - a.points_km;
		if (b.total_km !== a.total_km) return b.total_km - a.total_km;
		return a.team_id - b.team_id;
	};

	const hasSameTeamScore = (
		a: SnapshotTeamEntry,
		b: SnapshotTeamEntry,
	): boolean => {
		if (sort === "avg") {
			return (
				a.avg_points_km === b.avg_points_km &&
				a.points_km === b.points_km &&
				a.total_km === b.total_km
			);
		}
		return a.points_km === b.points_km && a.total_km === b.total_km;
	};

	const sorted = [...snapshot.teams].sort(compareTeams);
	const rows: TeamRow[] = [];

	for (let i = 0; i < sorted.length; i++) {
		const curr = sorted[i];
		if (!curr) continue;
		const prev = i > 0 ? sorted[i - 1] : undefined;
		const prevRow = i > 0 ? rows[i - 1] : undefined;
		const rank =
			prev !== undefined &&
			prevRow !== undefined &&
			hasSameTeamScore(prev, curr)
				? prevRow.rank
				: i + 1;

		rows.push({
			rank,
			team_id: curr.team_id,
			name: curr.name,
			member_count: curr.member_count,
			active_member_count: curr.active_member_count,
			points_km: curr.points_km,
			total_km: curr.total_km,
			avg_points_km: curr.avg_points_km,
			captain_display_name: curr.captain_display_name,
			finished_member_count: curr.finished_member_count,
		});
	}

	return teamLeaderboardResponseSchema.parse({
		event: snapshot.event_slug,
		type: "team",
		version: options.version,
		updated_at: snapshot.updated_at,
		visibility: snapshot.visibility,
		total_km_event: snapshot.total_km_event,
		sort,
		rows,
	});
}

/**
 * Truy vấn BXH cá nhân trực tiếp từ D1 bằng SQL tham số hoá (`idx_stats_rank` + `LIKE ? ESCAPE '\'`).
 */
export async function queryIndividualLeaderboardD1(
	db: D1Database,
	event: LeaderboardEventContext,
	options: QueryIndividualD1Options,
): Promise<IndividualLeaderboardResponse> {
	const now = options.nowSec ?? Math.floor(Date.now() / 1000);
	const version = options.version ?? 0;
	const rules = parseRules(event.rules_json);
	const visibility = rules.leaderboard.visibility;
	const publicDisplay = rules.suspicion?.public_display ?? "badge";
	const isFinalized = event.status === "finalized" ? 1 : 0;
	const hideBlocked = publicDisplay === "hidden" ? 1 : 0;
	const selfOnlyUserId =
		visibility === "self_only" && options.viewer.role !== "admin"
			? options.viewer.id
			: null;
	const sqlLike = toSqlAsciiLikeParam(options.q);

	const hasRowFilters =
		options.sex !== undefined ||
		options.team !== undefined ||
		(options.q !== undefined && options.q.trim().length > 0) ||
		selfOnlyUserId !== null;

	const indStmt = db
		.prepare(INDIVIDUAL_LEADERBOARD_SQL)
		.bind(
			event.id,
			now,
			isFinalized,
			options.sex ?? null,
			options.team ?? null,
			sqlLike,
			hideBlocked,
			selfOnlyUserId,
		);

	let rawRows: RawIndividualDbRow[];
	let totalKmEvent = 0;

	if (hasRowFilters) {
		const totalStmt = db
			.prepare(EVENT_TOTAL_POINTS_SQL)
			.bind(event.id, isFinalized, now);
		const [indRes, totalRes] = await db.batch([indStmt, totalStmt]);
		options.onQueryMeta?.({
			rowsRead: sumRowsRead(
				[indRes, totalRes].filter((r): r is D1Result => r !== undefined),
			),
		});
		rawRows = (indRes?.results ?? []) as RawIndividualDbRow[];
		const totalRow = (
			totalRes?.results as { total_km_event: number }[] | undefined
		)?.[0];
		totalKmEvent = roundKm(Number(totalRow?.total_km_event ?? 0));
	} else {
		const indRes = await indStmt.all<RawIndividualDbRow>();
		options.onQueryMeta?.({ rowsRead: sumRowsRead([indRes]) });
		rawRows = indRes.results;
		let sum = 0;
		for (const r of rawRows) {
			if (r.is_blocked === 0 && r.points_km !== null) {
				sum += r.points_km;
			}
		}
		totalKmEvent = roundKm(sum);
	}

	let entries = rawRows.map(mapRawToSnapshotIndividual);
	if (options.q !== undefined && options.q.trim().length > 0) {
		const q = options.q;
		entries = entries.filter((e) => matchesSearchQuery(e.display_name, q));
	}

	const rows = entries.map((entry) =>
		toPublicIndividualRow(
			applyFinishPolicyToEntry(entry, options.finishPolicy),
		),
	);

	return individualLeaderboardResponseSchema.parse({
		event: event.slug,
		type: "individual",
		version,
		updated_at: now,
		visibility,
		total_km_event: totalKmEvent,
		rows,
	});
}

/**
 * Truy vấn BXH đồng đội trực tiếp từ D1 (fallback khi DO chưa có snapshot).
 */
export async function queryTeamLeaderboardD1(
	db: D1Database,
	event: LeaderboardEventContext,
	options: QueryTeamD1Options = {},
): Promise<TeamLeaderboardResponse> {
	const now = options.nowSec ?? Math.floor(Date.now() / 1000);
	const version = options.version ?? 0;
	const rules = parseRules(event.rules_json);
	const visibility = rules.leaderboard.visibility;
	const isFinalized = event.status === "finalized" ? 1 : 0;

	if (visibility === "self_only" && options.viewer?.role !== "admin") {
		const totalRes = await db
			.prepare(EVENT_TOTAL_POINTS_SQL)
			.bind(event.id, isFinalized, now)
			.all<{ total_km_event: number }>();
		options.onQueryMeta?.({ rowsRead: sumRowsRead([totalRes]) });
		const totalKmEvent = roundKm(
			Number(totalRes.results[0]?.total_km_event ?? 0),
		);
		return teamLeaderboardResponseSchema.parse({
			event: event.slug,
			type: "team",
			version,
			updated_at: now,
			visibility,
			total_km_event: totalKmEvent,
			sort: options.sort ?? "total",
			rows: [],
		});
	}

	const teamStmt = db
		.prepare(SNAPSHOT_TEAM_SQL)
		.bind(event.id, now, isFinalized);
	const totalStmt = db
		.prepare(EVENT_TOTAL_POINTS_SQL)
		.bind(event.id, isFinalized, now);

	const [teamRes, totalRes] = await db.batch([teamStmt, totalStmt]);
	options.onQueryMeta?.({
		rowsRead: sumRowsRead(
			[teamRes, totalRes].filter((r): r is D1Result => r !== undefined),
		),
	});

	const rawTeams = (teamRes?.results ?? []) as RawTeamDbRow[];
	const totalRow = (
		totalRes?.results as { total_km_event: number }[] | undefined
	)?.[0];

	const partialSnapshot: LeaderboardSnapshot = {
		event_id: event.id,
		event_slug: event.slug,
		updated_at: now,
		visibility,
		public_display: rules.suspicion?.public_display ?? "badge",
		total_km_event: roundKm(Number(totalRow?.total_km_event ?? 0)),
		individuals: [],
		teams: rawTeams.map(mapRawToSnapshotTeam),
		rows_read: 0,
	};

	return projectTeamLeaderboard(partialSnapshot, {
		sort: options.sort,
		viewer: options.viewer,
		version,
	});
}

/**
 * Truy vấn BXH theo ngày (`local_date` `YYYY-MM-DD`) từ `activity_results` qua `idx_results_event_date` (T3.5, docs/19 §8.5).
 */
export async function queryDailyLeaderboard(
	db: D1Database,
	event: LeaderboardEventContext,
	date: string,
	options: QueryDailyOptions = {},
): Promise<DailyLeaderboardResponse> {
	const now = options.nowSec ?? Math.floor(Date.now() / 1000);
	const version = options.version ?? 0;
	const rules = parseRules(event.rules_json);
	const visibility = rules.leaderboard.visibility;
	const isFinalized = event.status === "finalized" ? 1 : 0;

	if (visibility === "self_only" && options.viewer?.role !== "admin") {
		if (options.viewer === undefined) {
			options.onQueryMeta?.({ rowsRead: 0 });
			return dailyLeaderboardResponseSchema.parse({
				event: event.slug,
				type: "daily",
				version,
				updated_at: now,
				visibility,
				date,
				rows: [],
			});
		}
	}

	const selfOnlyUserId =
		visibility === "self_only" && options.viewer?.role !== "admin"
			? (options.viewer?.id ?? -1)
			: null;
	const sqlLike = toSqlAsciiLikeParam(options.q);

	const res = await db
		.prepare(DAILY_LEADERBOARD_SQL)
		.bind(
			event.id,
			date,
			isFinalized,
			now,
			options.sex ?? null,
			options.team ?? null,
			sqlLike,
			selfOnlyUserId,
		)
		.all<RawDailyDbRow>();

	options.onQueryMeta?.({ rowsRead: sumRowsRead([res]) });

	let rawRows = res.results;
	if (options.q !== undefined && options.q.trim().length > 0) {
		const q = options.q;
		rawRows = rawRows.filter((r) => matchesSearchQuery(r.display_name, q));
	}

	const rows: DailyRow[] = rawRows.map((r) => ({
		rank: Number(r.rank),
		user_id: r.user_id,
		display_name: r.display_name,
		avatar_url: r.avatar_url,
		team_id: r.team_id,
		team: r.team,
		points_km: roundKm(Number(r.points_km)),
		total_km: roundKm(Number(r.total_km)),
		activities_count: Number(r.activities_count),
	}));

	return dailyLeaderboardResponseSchema.parse({
		event: event.slug,
		type: "daily",
		version,
		updated_at: now,
		visibility,
		date,
		rows,
	});
}

/**
 * Truy vấn chi tiết đội + danh sách thành viên (`GET /api/events/:slug/teams/:id` — T3.6).
 * Trả `null` nếu `teamId` không thuộc `event.id` (caller ném `404 NOT_FOUND`).
 */
export async function queryTeamDetail(
	db: D1Database,
	event: LeaderboardEventContext,
	teamId: number,
	nowSecOrOptions?: number | QueryTeamDetailOptions,
): Promise<TeamDetailResponse | null> {
	const opts: QueryTeamDetailOptions =
		typeof nowSecOrOptions === "number"
			? { nowSec: nowSecOrOptions }
			: (nowSecOrOptions ?? {});
	const now = opts.nowSec ?? Math.floor(Date.now() / 1000);
	const rules = parseRules(event.rules_json);
	const publicDisplay = rules.suspicion?.public_display ?? "badge";
	const visibility = rules.leaderboard.visibility;
	const isFinalized = event.status === "finalized" ? 1 : 0;

	const headerStmt = db
		.prepare(TEAM_HEADER_SQL)
		.bind(teamId, event.id, isFinalized);
	const membersStmt = db
		.prepare(TEAM_DETAIL_MEMBERS_SQL)
		.bind(teamId, event.id, now, isFinalized);

	const [headerRes, membersRes] = await db.batch([headerStmt, membersStmt]);
	opts.onQueryMeta?.({
		rowsRead: sumRowsRead(
			[headerRes, membersRes].filter((r): r is D1Result => r !== undefined),
		),
	});

	const header = (headerRes?.results as RawTeamHeaderRow[] | undefined)?.[0];
	if (!header) {
		return null;
	}

	const rawMembers = (membersRes?.results ?? []) as RawTeamMemberDbRow[];

	let memberCount = 0;
	let activeMemberCount = 0;
	let pointsKmSum = 0;
	let totalKmSum = 0;
	const members: TeamMemberRow[] = [];

	for (const m of rawMembers) {
		if (m.is_blocked === 1) {
			if (publicDisplay === "hidden") {
				continue;
			}
			members.push({
				user_id: m.user_id,
				display_name: m.display_name,
				avatar_url: m.avatar_url,
				is_captain: m.is_captain === 1,
				points_km: null,
				total_km: null,
				valid_days: null,
				finished: false,
				status: "blocked",
				block_public_reason: m.block_public_reason ?? null,
			});
			continue;
		}

		const memberPointsKm = roundKm(Number(m.points_km));
		const memberTotalKm = roundKm(Number(m.total_km));
		memberCount += 1;
		if (Number(m.valid_activities) > 0) {
			activeMemberCount += 1;
		}
		pointsKmSum += memberPointsKm;
		totalKmSum += memberTotalKm;

		members.push({
			user_id: m.user_id,
			display_name: m.display_name,
			avatar_url: m.avatar_url,
			is_captain: m.is_captain === 1,
			points_km: memberPointsKm,
			total_km: memberTotalKm,
			valid_days: Number(m.valid_days),
			finished: m.finished === 1,
			status: "ok",
		});
	}

	const pointsKm = roundKm(pointsKmSum);
	const totalKm = roundKm(totalKmSum);
	const avgPointsKm = memberCount > 0 ? roundKm(pointsKm / memberCount) : 0;

	const restrictSelfOnly =
		visibility === "self_only" && opts.viewer?.role !== "admin";
	const visibleMembers = restrictSelfOnly
		? opts.viewer !== undefined
			? members.filter((m) => m.user_id === opts.viewer?.id)
			: []
		: members;

	return teamDetailResponseSchema.parse({
		event: event.slug,
		team: {
			id: header.id,
			name: header.name,
			captain_user_id: header.captain_user_id,
			captain_display_name: header.captain_display_name,
			member_count: memberCount,
			active_member_count: restrictSelfOnly ? 0 : activeMemberCount,
			points_km: restrictSelfOnly ? 0 : pointsKm,
			total_km: restrictSelfOnly ? 0 : totalKm,
			avg_points_km: restrictSelfOnly ? 0 : avgPointsKm,
		},
		members: visibleMembers,
	});
}
