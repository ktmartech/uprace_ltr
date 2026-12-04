/**
 * Kho lưu trữ & truy vấn bảng `activities` và `activity_changes` trên D1 (T2.6 — rule 03, docs/04 §2).
 * - Mọi thao tác ghi trả `D1PreparedStatement` (hoặc mảng statement) để gom vào `db.batch([...])`.
 * - Upsert giữ `first_seen_at` nhỏ nhất, cập nhật `fetched_at`, bảo toàn `splits_json` / chỉ số stream
 *   khi bản cập nhật là tóm tắt hoặc tuyến đường/cự ly không đổi.
 * - Truy vấn chấm điểm bám đúng `idx_activities_user_start`, `idx_activities_stream_hash`, `idx_activities_polyline_hash`.
 */

import type {
	ActivitySplit,
	PeerRouteHash,
	RuleActivityInput,
	StreamDerivedMetrics,
} from "../rules/evaluate";
import type {
	ActivityChangeRecord,
	ActivityRow,
	DiffableActivitySnapshot,
} from "../strava/mapper";

const UPSERT_ACTIVITY_SQL = `INSERT INTO activities (
  id, user_id, sport_type, name, distance_m, moving_time_s, elapsed_time_s,
  start_at, start_date_local, manual, trainer, has_gps, device_name,
  average_speed, max_speed, splits_json, visibility,
  gear_id, external_id, upload_id, flagged, elev_gain_m, elev_high_m, elev_low_m,
  avg_cadence, avg_watts, max_watts, weighted_avg_watts, device_watts, kilojoules, calories,
  laps_json, best_efforts_json, has_heartrate, avg_hr, max_hr,
  hr_coverage, hr_speed_corr, hr_warmup_rise, hr_efficiency,
  utc_offset, start_lat, start_lng, polyline_hash, stream_hash,
  metrics_json, streams_checked_at, first_seen_at, fetched_at, deleted_at
) VALUES (
  ?1, ?2, ?3, ?4, ?5, ?6, ?7,
  ?8, ?9, ?10, ?11, ?12, ?13,
  ?14, ?15, ?16, ?17,
  ?18, ?19, ?20, ?21, ?22, ?23, ?24,
  ?25, ?26, ?27, ?28, ?29, ?30, ?31,
  ?32, ?33, ?34, ?35, ?36,
  ?37, ?38, ?39, ?40,
  ?41, ?42, ?43, ?44, ?45,
  ?46, ?47, ?48, ?49, ?50
)
ON CONFLICT(id) DO UPDATE SET
  user_id          = excluded.user_id,
  sport_type       = excluded.sport_type,
  name             = excluded.name,
  distance_m       = excluded.distance_m,
  moving_time_s    = excluded.moving_time_s,
  elapsed_time_s   = excluded.elapsed_time_s,
  start_at         = excluded.start_at,
  start_date_local = excluded.start_date_local,
  manual           = excluded.manual,
  trainer          = excluded.trainer,
  has_gps          = CASE
    WHEN excluded.has_gps = 1 THEN 1
    WHEN activities.has_gps = 1 AND activities.stream_hash IS NOT NULL AND activities.polyline_hash IS excluded.polyline_hash AND abs(excluded.distance_m - activities.distance_m) <= 1e-6 THEN 1
    ELSE excluded.has_gps
  END,
  device_name      = COALESCE(excluded.device_name, activities.device_name),
  average_speed    = excluded.average_speed,
  max_speed        = excluded.max_speed,
  splits_json      = CASE
    WHEN excluded.splits_json IS NOT NULL THEN excluded.splits_json
    WHEN abs(excluded.distance_m - activities.distance_m) <= 1e-6 THEN activities.splits_json
    ELSE NULL
  END,
  visibility       = excluded.visibility,
  gear_id          = excluded.gear_id,
  external_id      = COALESCE(excluded.external_id, activities.external_id),
  upload_id        = COALESCE(excluded.upload_id, activities.upload_id),
  flagged          = excluded.flagged,
  elev_gain_m      = excluded.elev_gain_m,
  elev_high_m      = COALESCE(excluded.elev_high_m, activities.elev_high_m),
  elev_low_m       = COALESCE(excluded.elev_low_m, activities.elev_low_m),
  avg_cadence      = excluded.avg_cadence,
  avg_watts        = excluded.avg_watts,
  max_watts        = COALESCE(excluded.max_watts, activities.max_watts),
  weighted_avg_watts = COALESCE(excluded.weighted_avg_watts, activities.weighted_avg_watts),
  device_watts     = COALESCE(excluded.device_watts, activities.device_watts),
  kilojoules       = COALESCE(excluded.kilojoules, activities.kilojoules),
  calories         = CASE
    WHEN excluded.calories IS NOT NULL THEN excluded.calories
    WHEN abs(excluded.distance_m - activities.distance_m) <= 1e-6 THEN activities.calories
    ELSE NULL
  END,
  laps_json        = CASE
    WHEN excluded.laps_json IS NOT NULL THEN excluded.laps_json
    WHEN abs(excluded.distance_m - activities.distance_m) <= 1e-6 THEN activities.laps_json
    ELSE NULL
  END,
  best_efforts_json = CASE
    WHEN excluded.best_efforts_json IS NOT NULL THEN excluded.best_efforts_json
    WHEN abs(excluded.distance_m - activities.distance_m) <= 1e-6 THEN activities.best_efforts_json
    ELSE NULL
  END,
  has_heartrate    = excluded.has_heartrate,
  avg_hr           = excluded.avg_hr,
  max_hr           = excluded.max_hr,
  hr_coverage      = CASE
    WHEN excluded.streams_checked_at IS NOT NULL THEN excluded.hr_coverage
    WHEN activities.polyline_hash IS excluded.polyline_hash AND abs(excluded.distance_m - activities.distance_m) <= 1e-6 THEN activities.hr_coverage
    ELSE NULL
  END,
  hr_speed_corr    = CASE
    WHEN excluded.streams_checked_at IS NOT NULL THEN excluded.hr_speed_corr
    WHEN activities.polyline_hash IS excluded.polyline_hash AND abs(excluded.distance_m - activities.distance_m) <= 1e-6 THEN activities.hr_speed_corr
    ELSE NULL
  END,
  hr_warmup_rise   = CASE
    WHEN excluded.streams_checked_at IS NOT NULL THEN excluded.hr_warmup_rise
    WHEN activities.polyline_hash IS excluded.polyline_hash AND abs(excluded.distance_m - activities.distance_m) <= 1e-6 THEN activities.hr_warmup_rise
    ELSE NULL
  END,
  hr_efficiency    = excluded.hr_efficiency,
  utc_offset       = excluded.utc_offset,
  start_lat        = excluded.start_lat,
  start_lng        = excluded.start_lng,
  polyline_hash    = excluded.polyline_hash,
  stream_hash      = CASE
    WHEN excluded.streams_checked_at IS NOT NULL THEN excluded.stream_hash
    WHEN activities.polyline_hash IS excluded.polyline_hash AND abs(excluded.distance_m - activities.distance_m) <= 1e-6 THEN activities.stream_hash
    ELSE NULL
  END,
  metrics_json     = CASE
    WHEN excluded.streams_checked_at IS NOT NULL THEN excluded.metrics_json
    WHEN activities.polyline_hash IS excluded.polyline_hash AND abs(excluded.distance_m - activities.distance_m) <= 1e-6 THEN activities.metrics_json
    ELSE NULL
  END,
  streams_checked_at = CASE
    WHEN excluded.streams_checked_at IS NOT NULL THEN excluded.streams_checked_at
    WHEN activities.polyline_hash IS excluded.polyline_hash AND abs(excluded.distance_m - activities.distance_m) <= 1e-6 THEN activities.streams_checked_at
    ELSE NULL
  END,
  first_seen_at    = min(activities.first_seen_at, excluded.first_seen_at),
  fetched_at       = excluded.fetched_at,
  deleted_at       = excluded.deleted_at`;

/**
 * Chuẩn bị câu lệnh upsert `activities` (50 tham số bind).
 * Giữ `first_seen_at` nhỏ nhất (`min(activities.first_seen_at, excluded.first_seen_at)`) và cập nhật `fetched_at`.
 */
export function prepareUpsertActivity(
	db: D1Database,
	row: ActivityRow,
): D1PreparedStatement {
	return db
		.prepare(UPSERT_ACTIVITY_SQL)
		.bind(
			row.id,
			row.user_id,
			row.sport_type,
			row.name,
			row.distance_m,
			row.moving_time_s,
			row.elapsed_time_s,
			row.start_at,
			row.start_date_local,
			row.manual,
			row.trainer,
			row.has_gps,
			row.device_name,
			row.average_speed,
			row.max_speed,
			row.splits_json,
			row.visibility,
			row.gear_id,
			row.external_id,
			row.upload_id,
			row.flagged,
			row.elev_gain_m,
			row.elev_high_m,
			row.elev_low_m,
			row.avg_cadence,
			row.avg_watts,
			row.max_watts,
			row.weighted_avg_watts,
			row.device_watts,
			row.kilojoules,
			row.calories,
			row.laps_json,
			row.best_efforts_json,
			row.has_heartrate,
			row.avg_hr,
			row.max_hr,
			row.hr_coverage,
			row.hr_speed_corr,
			row.hr_warmup_rise,
			row.hr_efficiency,
			row.utc_offset,
			row.start_lat,
			row.start_lng,
			row.polyline_hash,
			row.stream_hash,
			row.metrics_json,
			row.streams_checked_at,
			row.first_seen_at,
			row.fetched_at,
			row.deleted_at,
		);
}

/**
 * Chuẩn bị câu lệnh xoá mềm hoạt động (giữ hàng trong `activities` để audit; bảo toàn `deleted_at` đầu tiên nếu gọi lại).
 * Truyền `userId` khi xử lý webhook chưa ký để không bao giờ xoá nhầm hoạt động của người khác.
 */
export function prepareSoftDelete(
	db: D1Database,
	activityId: number,
	now: number,
	userId?: number,
): D1PreparedStatement {
	if (userId !== undefined) {
		return db
			.prepare(
				`UPDATE activities
				 SET deleted_at = COALESCE(deleted_at, ?1),
				     fetched_at = ?1
				 WHERE id = ?2 AND user_id = ?3`,
			)
			.bind(now, activityId, userId);
	}
	return db
		.prepare(
			`UPDATE activities
			 SET deleted_at = COALESCE(deleted_at, ?1),
			     fetched_at = ?1
			 WHERE id = ?2`,
		)
		.bind(now, activityId);
}

/** Chuẩn bị xoá cứng lịch sử thay đổi hoạt động của user khi huỷ kết nối Strava (`authorized=false`, rule 04). */
export function prepareHardDeleteUserActivityChanges(
	db: D1Database,
	userId: number,
): D1PreparedStatement {
	return db
		.prepare(
			`DELETE FROM activity_changes
			 WHERE activity_id IN (SELECT id FROM activities WHERE user_id = ?1)`,
		)
		.bind(userId);
}

/** Chuẩn bị xoá cứng toàn bộ hoạt động của user khi huỷ kết nối Strava (`authorized=false`, rule 04). */
export function prepareHardDeleteUserActivities(
	db: D1Database,
	userId: number,
): D1PreparedStatement {
	return db.prepare("DELETE FROM activities WHERE user_id = ?1").bind(userId);
}

export interface UpdateActivityStreamsParams {
	readonly activityId: number;
	readonly userId: number;
	readonly streamHash: string | null;
	readonly metricsJson: string | null;
	readonly hrCoverage: number | null;
	readonly hrSpeedCorr: number | null;
	readonly hrWarmupRise: number | null;
	readonly streamsCheckedAt: number;
}

/**
 * Chuẩn bị cập nhật chỉ số dẫn xuất từ `/activities/{id}/streams` (T2.11 — rule 07, rule 08).
 * Chỉ ghi con số dẫn xuất + hash; tuyệt đối không lưu mảng latlng/HR/velocity thô.
 */
export function prepareUpdateActivityStreams(
	db: D1Database,
	params: UpdateActivityStreamsParams,
): D1PreparedStatement {
	return db
		.prepare(
			`UPDATE activities
			 SET has_gps            = CASE WHEN ?1 IS NOT NULL THEN 1 ELSE has_gps END,
				     stream_hash        = ?1,
			     metrics_json       = ?2,
			     hr_coverage        = ?3,
			     hr_speed_corr      = ?4,
			     hr_warmup_rise     = ?5,
			     streams_checked_at = ?6
			 WHERE id = ?7 AND user_id = ?8`,
		)
		.bind(
			params.streamHash,
			params.metricsJson,
			params.hrCoverage,
			params.hrSpeedCorr,
			params.hrWarmupRise,
			params.streamsCheckedAt,
			params.activityId,
			params.userId,
		);
}

const MAX_CHANGES_PER_STMT = 20; // 20 × 5 cột = 100 biến bind (trần D1)

/**
 * Chuẩn bị các câu lệnh `INSERT INTO activity_changes` để gom vào `db.batch`.
 * Trả mảng rỗng nếu `changes` rỗng.
 */
export function prepareRecordChanges(
	db: D1Database,
	changes: readonly ActivityChangeRecord[],
): D1PreparedStatement[] {
	if (changes.length === 0) return [];

	const stmts: D1PreparedStatement[] = [];
	for (
		let offset = 0;
		offset < changes.length;
		offset += MAX_CHANGES_PER_STMT
	) {
		const chunk = changes.slice(offset, offset + MAX_CHANGES_PER_STMT);
		const valueTuples: string[] = [];
		const bindArgs: (string | number | null)[] = [];

		for (let i = 0; i < chunk.length; i++) {
			const c = chunk[i];
			if (!c) continue;
			const base = i * 5;
			valueTuples.push(
				`(?${base + 1}, ?${base + 2}, ?${base + 3}, ?${base + 4}, ?${base + 5})`,
			);
			bindArgs.push(
				c.activity_id,
				c.field,
				c.old_value,
				c.new_value,
				c.changed_at,
			);
		}

		stmts.push(
			db
				.prepare(
					`INSERT INTO activity_changes (activity_id, field, old_value, new_value, changed_at)
					 VALUES ${valueTuples.join(", ")}`,
				)
				.bind(...bindArgs),
		);
	}
	return stmts;
}

export interface StoredActivityDiffSnapshot extends DiffableActivitySnapshot {
	readonly user_id: number;
}

/** Đọc bản chụp tối thiểu của hoạt động hiện có để `diffActivity` trước khi upsert bản mới (T2.9). */
export async function getActivitySnapshotForDiff(
	db: D1Database,
	activityId: number,
): Promise<StoredActivityDiffSnapshot | null> {
	return db
		.prepare(
			"SELECT id, user_id, sport_type, distance_m, visibility, manual FROM activities WHERE id = ?1",
		)
		.bind(activityId)
		.first<StoredActivityDiffSnapshot>();
}

// ───────────── Đọc dữ liệu phục vụ chấm điểm (`evaluateUser`) ─────────────

export const SELECT_USER_SCORING_ACTIVITIES_SQL = `SELECT
  id, sport_type, distance_m, moving_time_s, elapsed_time_s, start_at,
  manual, trainer, has_gps, device_name, average_speed, max_speed,
  splits_json, visibility, gear_id, external_id, flagged, elev_gain_m,
  avg_cadence, avg_watts, device_watts, has_heartrate, avg_hr, max_hr,
  hr_coverage, hr_speed_corr, hr_warmup_rise, hr_efficiency,
  start_lat, start_lng, polyline_hash, stream_hash, streams_checked_at,
  metrics_json, first_seen_at, deleted_at
FROM activities
WHERE user_id = ?1
  AND start_at >= ?2
  AND start_at <= ?3
  AND deleted_at IS NULL
ORDER BY start_at ASC, id ASC`;

interface ScoringActivityDbRow {
	id: number;
	sport_type: string;
	distance_m: number;
	moving_time_s: number;
	elapsed_time_s: number;
	start_at: number;
	manual: number;
	trainer: number;
	has_gps: number;
	device_name: string | null;
	average_speed: number | null;
	max_speed: number | null;
	splits_json: string | null;
	visibility: string | null;
	gear_id: string | null;
	external_id: string | null;
	flagged: number;
	elev_gain_m: number | null;
	avg_cadence: number | null;
	avg_watts: number | null;
	device_watts: number | null;
	has_heartrate: number;
	avg_hr: number | null;
	max_hr: number | null;
	hr_coverage: number | null;
	hr_speed_corr: number | null;
	hr_warmup_rise: number | null;
	hr_efficiency: number | null;
	start_lat: number | null;
	start_lng: number | null;
	polyline_hash: string | null;
	stream_hash: string | null;
	streams_checked_at: number | null;
	metrics_json: string | null;
	first_seen_at: number;
	deleted_at: number | null;
}

function parseSplitsColumn(raw: string | null): ActivitySplit[] | null {
	if (!raw) return null;
	try {
		const parsed: unknown = JSON.parse(raw);
		return Array.isArray(parsed) ? (parsed as ActivitySplit[]) : null;
	} catch {
		return null;
	}
}

function parseMetricsColumn(raw: string | null): StreamDerivedMetrics | null {
	if (!raw) return null;
	try {
		const parsed: unknown = JSON.parse(raw);
		return parsed && typeof parsed === "object" && !Array.isArray(parsed)
			? (parsed as StreamDerivedMetrics)
			: null;
	} catch {
		return null;
	}
}

const MAX_IN_IDS = 90;

async function readPreviousSportTypesByActivity(
	db: D1Database,
	activityIds: readonly number[],
): Promise<Map<number, string[]>> {
	const out = new Map<number, string[]>();
	if (activityIds.length === 0) return out;

	for (let offset = 0; offset < activityIds.length; offset += MAX_IN_IDS) {
		const chunk = activityIds.slice(offset, offset + MAX_IN_IDS);
		const placeholders = chunk.map((_, idx) => `?${idx + 1}`).join(", ");
		const { results } = await db
			.prepare(
				`SELECT activity_id, old_value
				 FROM activity_changes
				 WHERE activity_id IN (${placeholders})
				   AND field = 'sport_type'
				   AND old_value IS NOT NULL
				 ORDER BY id ASC`,
			)
			.bind(...chunk)
			.all<{ activity_id: number; old_value: string }>();

		for (const row of results) {
			let list = out.get(row.activity_id);
			if (!list) {
				list = [];
				out.set(row.activity_id, list);
			}
			if (!list.includes(row.old_value)) {
				list.push(row.old_value);
			}
		}
	}
	return out;
}

export interface ListUserEventActivitiesOptions {
	readonly userId: number;
	readonly startAt: number;
	readonly endAt: number;
}

/**
 * Đọc hoạt động còn sống của VĐV trong cửa sổ `[startAt, endAt]` (dùng `idx_activities_user_start`)
 * kèm lịch sử đổi môn từ `activity_changes` (`idx_changes_activity`), sẵn sàng truyền vào `evaluate()`.
 */
export async function listUserActivitiesForEvent(
	db: D1Database,
	opts: ListUserEventActivitiesOptions,
): Promise<RuleActivityInput[]> {
	const { results } = await db
		.prepare(SELECT_USER_SCORING_ACTIVITIES_SQL)
		.bind(opts.userId, opts.startAt, opts.endAt)
		.all<ScoringActivityDbRow>();

	if (results.length === 0) return [];

	const prevSportMap = await readPreviousSportTypesByActivity(
		db,
		results.map((r) => r.id),
	);

	return results.map((r) => ({
		id: r.id,
		sport_type: r.sport_type,
		distance_m: r.distance_m,
		moving_time_s: r.moving_time_s,
		elapsed_time_s: r.elapsed_time_s,
		start_at: r.start_at,
		manual: r.manual === 1,
		trainer: r.trainer === 1,
		has_gps: r.has_gps === 1,
		device_name: r.device_name,
		average_speed: r.average_speed,
		max_speed: r.max_speed,
		splits: parseSplitsColumn(r.splits_json),
		visibility: r.visibility,
		gear_id: r.gear_id,
		external_id: r.external_id,
		flagged: r.flagged === 1,
		elev_gain_m: r.elev_gain_m,
		avg_cadence: r.avg_cadence,
		avg_watts: r.avg_watts,
		device_watts: r.device_watts === null ? null : r.device_watts === 1,
		has_heartrate: r.has_heartrate === 1,
		avg_hr: r.avg_hr,
		max_hr: r.max_hr,
		hr_coverage: r.hr_coverage,
		hr_speed_corr: r.hr_speed_corr,
		hr_warmup_rise: r.hr_warmup_rise,
		hr_efficiency: r.hr_efficiency,
		start_lat: r.start_lat,
		start_lng: r.start_lng,
		polyline_hash: r.polyline_hash,
		stream_hash: r.stream_hash,
		streams_checked_at: r.streams_checked_at,
		metrics: parseMetricsColumn(r.metrics_json),
		previous_sport_types: prevSportMap.get(r.id) ?? [],
		first_seen_at: r.first_seen_at,
		deleted_at: r.deleted_at,
	}));
}

export interface ListPeerRouteHashesOptions {
	readonly eventId: number;
	readonly excludeUserId: number;
	readonly startAt: number;
	readonly endAt: number;
	/**
	 * Nếu truyền danh sách hash ứng viên của VĐV đang chấm, truy vấn chỉ tra theo partial index
	 * `idx_activities_stream_hash` / `idx_activities_polyline_hash` (đọc O(1) dòng thay vì toàn giải).
	 * Nếu bỏ trống, đọc toàn bộ hash của VĐV khác trong sự kiện qua `idx_activities_user_start`.
	 */
	readonly candidateStreamHashes?: readonly string[];
	readonly candidatePolylineHashes?: readonly string[];
}

export function buildPeerStreamHashQuerySql(hashCount: number): string {
	const placeholders = Array.from(
		{ length: hashCount },
		(_, idx) => `?${idx + 5}`,
	).join(", ");
	return `SELECT a.user_id, a.id AS activity_id, a.start_at, a.stream_hash, a.polyline_hash
FROM activities a
WHERE a.stream_hash IS NOT NULL
  AND a.stream_hash IN (${placeholders})
  AND a.user_id != ?2
  AND a.start_at >= ?3
  AND a.start_at <= ?4
  AND a.deleted_at IS NULL
  AND EXISTS (
    SELECT 1 FROM event_participants ep
    WHERE ep.event_id = ?1 AND ep.user_id = a.user_id
  )`;
}

export function buildPeerPolylineHashQuerySql(hashCount: number): string {
	const placeholders = Array.from(
		{ length: hashCount },
		(_, idx) => `?${idx + 5}`,
	).join(", ");
	return `SELECT a.user_id, a.id AS activity_id, a.start_at, a.stream_hash, a.polyline_hash
FROM activities a
WHERE a.polyline_hash IS NOT NULL
  AND a.polyline_hash IN (${placeholders})
  AND a.user_id != ?2
  AND a.start_at >= ?3
  AND a.start_at <= ?4
  AND a.deleted_at IS NULL
  AND EXISTS (
    SELECT 1 FROM event_participants ep
    WHERE ep.event_id = ?1 AND ep.user_id = a.user_id
  )`;
}

export const SELECT_ALL_EVENT_PEER_HASHES_SQL = `SELECT a.user_id, a.id AS activity_id, a.start_at, a.stream_hash, a.polyline_hash
FROM event_participants ep
JOIN activities a ON a.user_id = ep.user_id
WHERE ep.event_id = ?1
  AND ep.user_id != ?2
  AND a.start_at >= ?3
  AND a.start_at <= ?4
  AND a.deleted_at IS NULL
  AND (a.stream_hash IS NOT NULL OR a.polyline_hash IS NOT NULL)`;

const MAX_HASH_CHUNK = 90;

/**
 * Đọc danh sách hash tuyến đường của các VĐV khác trong cùng sự kiện để kiểm tra `COPIED_ROUTE`.
 */
export async function listPeerRouteHashesForEvent(
	db: D1Database,
	opts: ListPeerRouteHashesOptions,
): Promise<PeerRouteHash[]> {
	const hasTargetedFilter =
		opts.candidateStreamHashes !== undefined ||
		opts.candidatePolylineHashes !== undefined;

	if (!hasTargetedFilter) {
		const { results } = await db
			.prepare(SELECT_ALL_EVENT_PEER_HASHES_SQL)
			.bind(opts.eventId, opts.excludeUserId, opts.startAt, opts.endAt)
			.all<PeerRouteHash>();
		return results;
	}

	const uniqueStreams = [...new Set(opts.candidateStreamHashes ?? [])];
	const uniquePolylines = [...new Set(opts.candidatePolylineHashes ?? [])];
	if (uniqueStreams.length === 0 && uniquePolylines.length === 0) {
		return [];
	}

	const byActivityId = new Map<number, PeerRouteHash>();

	for (
		let offset = 0;
		offset < uniqueStreams.length;
		offset += MAX_HASH_CHUNK
	) {
		const chunk = uniqueStreams.slice(offset, offset + MAX_HASH_CHUNK);
		const { results } = await db
			.prepare(buildPeerStreamHashQuerySql(chunk.length))
			.bind(
				opts.eventId,
				opts.excludeUserId,
				opts.startAt,
				opts.endAt,
				...chunk,
			)
			.all<PeerRouteHash>();
		for (const r of results) {
			byActivityId.set(r.activity_id, r);
		}
	}

	for (
		let offset = 0;
		offset < uniquePolylines.length;
		offset += MAX_HASH_CHUNK
	) {
		const chunk = uniquePolylines.slice(offset, offset + MAX_HASH_CHUNK);
		const { results } = await db
			.prepare(buildPeerPolylineHashQuerySql(chunk.length))
			.bind(
				opts.eventId,
				opts.excludeUserId,
				opts.startAt,
				opts.endAt,
				...chunk,
			)
			.all<PeerRouteHash>();
		for (const r of results) {
			byActivityId.set(r.activity_id, r);
		}
	}

	return [...byActivityId.values()];
}
