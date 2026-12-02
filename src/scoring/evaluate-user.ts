/**
 * Chấm điểm toàn bộ hoạt động của 1 VĐV trong 1 sự kiện và ghi kết quả nguyên tử bằng **một `db.batch`**
 * (T2.7 — docs/04 §4, docs/06 §4, rule 03, rule 05, BR-14, BR-15, BR-22).
 */

import type { SuspicionLevel, SuspicionReviewStatus } from "@shared/admin";
import { parseRules } from "@shared/rules";
import {
	listPeerRouteHashesForEvent,
	listUserActivitiesForEvent,
} from "../activities/repo";
import {
	type EvaluatedActivityResult,
	type EvaluatedUserStats,
	type EvaluateOutput,
	evaluate,
	type OverrideStatus,
	type PeerRouteHash,
} from "../rules/evaluate";
import { computeSuspicion, inferFirstSuspectSeenAt } from "../rules/suspicion";
import { prepareAuditInsert } from "../services/audit";

export type EvaluateSkipReason =
	| "event_not_found"
	| "finalized"
	| "event_blocked";

export interface EvaluateUserResult {
	readonly eventId: number;
	readonly userId: number;
	readonly skipped: EvaluateSkipReason | null;
	/** Số câu lệnh SQL trong `db.batch` đã chạy (phục vụ theo dõi quota ghi D1). */
	readonly batchStatements: number;
	/** Số dòng D1 thực sự ghi (`meta.rows_written`) — đơn vị tính quota của D1. */
	readonly rowsWritten: number;
	readonly output: EvaluateOutput | null;
}

export interface EvaluateUserAllEventsResult {
	readonly evaluatedEventIds: number[];
	readonly totalBatchStatements: number;
	readonly totalRowsWritten: number;
	readonly perEvent: EvaluateUserResult[];
}

interface EventScoringRow {
	id: number;
	timezone: string;
	start_at: number;
	end_at: number;
	grace_hours: number;
	status: string;
	blocked_at: number | null;
	rules_json: string;
}

interface ParticipantScoringRow {
	user_id: number;
	team_id: number | null;
	joined_at: number;
	sex: "M" | "F" | null;
	is_blocked: number;
}

interface ExistingOverrideRow {
	activity_id: number;
	override_status: OverrideStatus;
}

interface ExistingSuspicionRow {
	score: number;
	level: SuspicionLevel;
	reasons_json: string;
	review_status: SuspicionReviewStatus;
	cleared_patterns_json: string;
	first_flagged_at: number | null;
	last_level_change_at: number | null;
}

function parseClearedPatternsJson(
	raw: string | null | undefined,
): Record<string, number> {
	if (!raw) return {};
	try {
		const parsed: unknown = JSON.parse(raw);
		if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
			return {};
		}
		const out: Record<string, number> = {};
		for (const [k, v] of Object.entries(parsed)) {
			if (typeof v === "number" && Number.isFinite(v)) {
				out[k] = v;
			}
		}
		return out;
	} catch {
		return {};
	}
}

function parseExistingReasonCodes(raw: string | null | undefined): Set<string> {
	const codes = new Set<string>();
	if (!raw) return codes;
	try {
		const parsed: unknown = JSON.parse(raw);
		if (!Array.isArray(parsed)) return codes;
		for (const item of parsed) {
			if (
				item &&
				typeof item === "object" &&
				"code" in item &&
				typeof (item as { code: unknown }).code === "string"
			) {
				codes.add((item as { code: string }).code);
			}
		}
		return codes;
	} catch {
		return codes;
	}
}

function sumRowsWritten(results: readonly D1Result[]): number {
	let total = 0;
	for (const r of results) {
		const written = (r.meta as { rows_written?: number } | undefined)
			?.rows_written;
		total += typeof written === "number" ? written : 0;
	}
	return total;
}

// 7 hàng × 13 biến bind = 91 ≤ giới hạn 100 biến bind của Cloudflare D1.
const RESULTS_UPSERT_CHUNK_SIZE = 7;
// Tối đa 95 id trong NOT IN (?3.. ?97) để tổng số biến bind ≤ 97 ≤ 100.
const MAX_NOT_IN_IDS = 95;

export function prepareUpsertActivityResults(
	db: D1Database,
	params: {
		eventId: number;
		userId: number;
		results: readonly EvaluatedActivityResult[];
		evaluatedAt: number;
	},
): D1PreparedStatement[] {
	const { eventId, userId, results, evaluatedAt } = params;
	if (results.length === 0) return [];

	const stmts: D1PreparedStatement[] = [];
	for (
		let offset = 0;
		offset < results.length;
		offset += RESULTS_UPSERT_CHUNK_SIZE
	) {
		const chunk = results.slice(offset, offset + RESULTS_UPSERT_CHUNK_SIZE);
		const tuples: string[] = [];
		const bindArgs: (string | number)[] = [];

		for (let i = 0; i < chunk.length; i++) {
			const r = chunk[i];
			if (!r) continue;
			const base = i * 13;
			tuples.push(
				`(?${base + 1}, ?${base + 2}, ?${base + 3}, ?${base + 4}, ?${base + 5}, ?${base + 6}, ?${base + 7}, ?${base + 8}, ?${base + 9}, ?${base + 10}, ?${base + 11}, ?${base + 12}, ?${base + 13})`,
			);
			bindArgs.push(
				eventId,
				r.activity_id,
				userId,
				r.auto_status,
				JSON.stringify(r.reasons),
				r.risk_score,
				r.final_status,
				r.local_date,
				r.distance_km,
				r.counted_km,
				r.multiplier,
				r.points_km,
				evaluatedAt,
			);
		}

		stmts.push(
			db
				.prepare(
					`INSERT INTO activity_results (
					   event_id, activity_id, user_id, auto_status, reasons_json, risk_score,
					   final_status, local_date, distance_km, counted_km, multiplier, points_km, evaluated_at
					 ) VALUES ${tuples.join(", ")}
					 ON CONFLICT (event_id, activity_id) DO UPDATE SET
					   user_id      = excluded.user_id,
					   auto_status  = excluded.auto_status,
					   reasons_json = excluded.reasons_json,
					   risk_score   = excluded.risk_score,
					   final_status = COALESCE(activity_results.override_status, excluded.final_status),
					   local_date   = excluded.local_date,
					   distance_km  = excluded.distance_km,
					   counted_km   = excluded.counted_km,
					   multiplier   = excluded.multiplier,
					   points_km    = excluded.points_km,
					   evaluated_at = excluded.evaluated_at
					 -- Chỉ ghi khi kết quả thực sự đổi: D1 tính quota theo DÒNG ghi, chấm lại không đổi gì
					 -- thì 0 dòng (review P1). Hệ quả: evaluated_at = lần cuối kết quả thay đổi.
					 WHERE activity_results.user_id      IS NOT excluded.user_id
					    OR activity_results.auto_status  IS NOT excluded.auto_status
					    OR activity_results.reasons_json IS NOT excluded.reasons_json
					    OR activity_results.risk_score   IS NOT excluded.risk_score
					    OR activity_results.final_status IS NOT COALESCE(activity_results.override_status, excluded.final_status)
					    OR activity_results.local_date   IS NOT excluded.local_date
					    OR activity_results.distance_km  IS NOT excluded.distance_km
					    OR activity_results.counted_km   IS NOT excluded.counted_km
					    OR activity_results.multiplier   IS NOT excluded.multiplier
					    OR activity_results.points_km    IS NOT excluded.points_km`,
				)
				.bind(...bindArgs),
		);
	}

	return stmts;
}

export function prepareCleanupStaleResults(
	db: D1Database,
	params: {
		eventId: number;
		userId: number;
		eventStartAt: number;
		eventEndAt: number;
		validActivityIds: readonly number[];
	},
): D1PreparedStatement {
	const { eventId, userId, eventStartAt, eventEndAt, validActivityIds } =
		params;

	if (validActivityIds.length === 0) {
		return db
			.prepare(
				"DELETE FROM activity_results WHERE event_id = ?1 AND user_id = ?2",
			)
			.bind(eventId, userId);
	}

	if (validActivityIds.length <= MAX_NOT_IN_IDS) {
		const placeholders = validActivityIds
			.map((_, idx) => `?${idx + 3}`)
			.join(", ");
		return db
			.prepare(
				`DELETE FROM activity_results
				 WHERE event_id = ?1
				   AND user_id = ?2
				   AND activity_id NOT IN (${placeholders})`,
			)
			.bind(eventId, userId, ...validActivityIds);
	}

	// Khi VĐV có > 95 hoạt động trong sự kiện: dùng NOT EXISTS để không chạm trần 100 biến bind của D1.
	return db
		.prepare(
			`DELETE FROM activity_results
			 WHERE event_id = ?1
			   AND user_id = ?2
			   AND NOT EXISTS (
			     SELECT 1 FROM activities a
			     WHERE a.id = activity_results.activity_id
			       AND a.user_id = ?2
			       AND a.deleted_at IS NULL
			       AND a.start_at >= ?3
			       AND a.start_at <= ?4
			   )`,
		)
		.bind(eventId, userId, eventStartAt, eventEndAt);
}

export function prepareUpsertUserEventStats(
	db: D1Database,
	params: {
		eventId: number;
		userId: number;
		teamId: number | null;
		stats: EvaluatedUserStats;
		blocked: boolean;
		updatedAt: number;
	},
): D1PreparedStatement {
	const { eventId, userId, teamId, stats, blocked, updatedAt } = params;
	return db
		.prepare(
			`INSERT INTO user_event_stats (
			   event_id, user_id, team_id, total_km, points_km,
			   valid_days, valid_activities, finished, blocked, reached_at, updated_at
			 ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)
			 ON CONFLICT (event_id, user_id) DO UPDATE SET
			   team_id          = excluded.team_id,
			   total_km         = excluded.total_km,
			   points_km        = excluded.points_km,
			   valid_days       = excluded.valid_days,
			   valid_activities = excluded.valid_activities,
			   finished         = excluded.finished,
			   blocked          = excluded.blocked,
			   reached_at       = excluded.reached_at,
			   updated_at       = excluded.updated_at
			 -- Chỉ ghi khi số liệu tổng hợp thực sự đổi (tiết kiệm quota dòng ghi D1 & tránh đánh thức DO vô ích ở T3.8)
			 WHERE user_event_stats.team_id          IS NOT excluded.team_id
			    OR user_event_stats.total_km         IS NOT excluded.total_km
			    OR user_event_stats.points_km        IS NOT excluded.points_km
			    OR user_event_stats.valid_days       IS NOT excluded.valid_days
			    OR user_event_stats.valid_activities IS NOT excluded.valid_activities
			    OR user_event_stats.finished         IS NOT excluded.finished
			    OR user_event_stats.blocked          IS NOT excluded.blocked
			    OR user_event_stats.reached_at       IS NOT excluded.reached_at`,
		)
		.bind(
			eventId,
			userId,
			teamId,
			stats.total_km,
			stats.points_km,
			stats.valid_days,
			stats.valid_activities,
			stats.finished ? 1 : 0,
			blocked ? 1 : 0,
			stats.reached_at,
			updatedAt,
		);
}

export function prepareUpsertUserSuspicion(
	db: D1Database,
	params: {
		eventId: number;
		userId: number;
		score: number;
		level: SuspicionLevel;
		reasonsJson: string;
		reviewStatus: SuspicionReviewStatus;
		firstFlaggedAt: number | null;
		lastLevelChangeAt: number | null;
		updatedAt: number;
	},
): D1PreparedStatement {
	const {
		eventId,
		userId,
		score,
		level,
		reasonsJson,
		reviewStatus,
		firstFlaggedAt,
		lastLevelChangeAt,
		updatedAt,
	} = params;
	return db
		.prepare(
			`INSERT INTO user_suspicion (
			   event_id, user_id, score, level, reasons_json,
			   review_status, first_flagged_at, last_level_change_at, updated_at
			 ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
			 ON CONFLICT (event_id, user_id) DO UPDATE SET
			   score                = excluded.score,
			   level                = excluded.level,
			   reasons_json         = excluded.reasons_json,
			   review_status        = excluded.review_status,
			   first_flagged_at     = excluded.first_flagged_at,
			   last_level_change_at = excluded.last_level_change_at,
			   updated_at           = excluded.updated_at
			 WHERE user_suspicion.score                IS NOT excluded.score
			    OR user_suspicion.level                IS NOT excluded.level
			    OR user_suspicion.reasons_json         IS NOT excluded.reasons_json
			    OR user_suspicion.review_status        IS NOT excluded.review_status
			    OR user_suspicion.first_flagged_at     IS NOT excluded.first_flagged_at
			    OR user_suspicion.last_level_change_at IS NOT excluded.last_level_change_at`,
		)
		.bind(
			eventId,
			userId,
			score,
			level,
			reasonsJson,
			reviewStatus,
			firstFlaggedAt,
			lastLevelChangeAt,
			updatedAt,
		);
}

/**
 * Chấm lại toàn bộ hoạt động của `userId` trong `eventId` và ghi kết quả trong **một `db.batch`** nguyên tử.
 * - Sự kiện `finalized` (BR-15) hoặc đang khoá `blocked_at IS NOT NULL` (BR-22) được bỏ qua hoàn toàn.
 * - Nếu user không còn trong `event_participants` (ca 15), xoá sạch `activity_results` + `user_event_stats` của user trong sự kiện đó.
 */
export async function evaluateUser(
	db: D1Database,
	eventId: number,
	userId: number,
	now: number,
): Promise<EvaluateUserResult> {
	const eventRow = await db
		.prepare(
			`SELECT id, timezone, start_at, end_at, grace_hours, status, blocked_at, rules_json
			 FROM events
			 WHERE id = ?1`,
		)
		.bind(eventId)
		.first<EventScoringRow>();

	if (!eventRow) {
		return {
			eventId,
			userId,
			skipped: "event_not_found",
			batchStatements: 0,
			rowsWritten: 0,
			output: null,
		};
	}

	if (eventRow.status === "finalized") {
		return {
			eventId,
			userId,
			skipped: "finalized",
			batchStatements: 0,
			rowsWritten: 0,
			output: null,
		};
	}

	if (eventRow.blocked_at !== null) {
		return {
			eventId,
			userId,
			skipped: "event_blocked",
			batchStatements: 0,
			rowsWritten: 0,
			output: null,
		};
	}

	const rules = parseRules(eventRow.rules_json);

	const participantRow = await db
		.prepare(
			`SELECT
			   ep.user_id,
			   ep.team_id,
			   ep.joined_at,
			   u.sex,
			   EXISTS (
			     SELECT 1 FROM user_blocks ub
			     WHERE ub.user_id = ep.user_id
			       AND ub.status = 'active'
			       AND (ub.event_id = ep.event_id OR ub.event_id IS NULL)
			       AND (ub.expires_at IS NULL OR ub.expires_at > ?3)
			   ) AS is_blocked
			 FROM event_participants ep
			 JOIN users u ON u.id = ep.user_id
			 WHERE ep.event_id = ?1 AND ep.user_id = ?2`,
		)
		.bind(eventId, userId, now)
		.first<ParticipantScoringRow>();

	if (!participantRow) {
		const emptyOutput = evaluate({
			event: {
				id: eventRow.id,
				timezone: eventRow.timezone,
				start_at: eventRow.start_at,
				end_at: eventRow.end_at,
				grace_hours: eventRow.grace_hours,
			},
			rules,
			activities: [],
			participant: null,
			now,
		});

		const hasSuspicionRow = await db
			.prepare(
				"SELECT 1 AS present FROM user_suspicion WHERE event_id = ?1 AND user_id = ?2",
			)
			.bind(eventId, userId)
			.first<{ present: number }>();

		const deleteBatch: D1PreparedStatement[] = [
			db
				.prepare(
					"DELETE FROM activity_results WHERE event_id = ?1 AND user_id = ?2",
				)
				.bind(eventId, userId),
			db
				.prepare(
					"DELETE FROM user_event_stats WHERE event_id = ?1 AND user_id = ?2",
				)
				.bind(eventId, userId),
		];
		if (hasSuspicionRow) {
			deleteBatch.push(
				db
					.prepare(
						"DELETE FROM user_suspicion WHERE event_id = ?1 AND user_id = ?2",
					)
					.bind(eventId, userId),
			);
		}
		const deleteResults = await db.batch(deleteBatch);

		return {
			eventId,
			userId,
			skipped: null,
			batchStatements: deleteBatch.length,
			rowsWritten: sumRowsWritten(deleteResults),
			output: emptyOutput,
		};
	}

	const [activities, overrideRows, existingSuspicion] = await Promise.all([
		listUserActivitiesForEvent(db, {
			userId,
			startAt: eventRow.start_at,
			endAt: eventRow.end_at,
		}),
		db
			.prepare(
				`SELECT activity_id, override_status
				 FROM activity_results
				 WHERE event_id = ?1 AND user_id = ?2 AND override_status IS NOT NULL`,
			)
			.bind(eventId, userId)
			.all<ExistingOverrideRow>(),
		db
			.prepare(
				`SELECT
				   score, level, reasons_json, review_status,
				   cleared_patterns_json, first_flagged_at, last_level_change_at
				 FROM user_suspicion
				 WHERE event_id = ?1 AND user_id = ?2`,
			)
			.bind(eventId, userId)
			.first<ExistingSuspicionRow>(),
	]);

	const overrides = new Map<number, OverrideStatus>();
	for (const row of overrideRows.results) {
		overrides.set(row.activity_id, row.override_status);
	}

	let otherAthleteHashes: PeerRouteHash[] = [];
	if (rules.anti_cheat.enabled && activities.length > 0) {
		const candidateStreamHashes = activities
			.map((a) => a.stream_hash)
			.filter((h): h is string => h !== null);
		const candidatePolylineHashes = activities
			.map((a) => a.polyline_hash)
			.filter((h): h is string => h !== null);

		otherAthleteHashes = await listPeerRouteHashesForEvent(db, {
			eventId,
			excludeUserId: userId,
			startAt: eventRow.start_at,
			endAt: eventRow.end_at,
			candidateStreamHashes,
			candidatePolylineHashes,
		});
	}

	const ruleEvent = {
		id: eventRow.id,
		timezone: eventRow.timezone,
		start_at: eventRow.start_at,
		end_at: eventRow.end_at,
		grace_hours: eventRow.grace_hours,
	};
	const ruleParticipant = {
		user_id: participantRow.user_id,
		joined_at: participantRow.joined_at,
		sex: participantRow.sex,
	};

	const baseOutput = evaluate({
		event: ruleEvent,
		rules,
		activities,
		overrides,
		participant: ruleParticipant,
		otherAthleteHashes,
		suspicionHoldAfter: null,
		now,
	});

	const clearedPatterns = parseClearedPatternsJson(
		existingSuspicion?.cleared_patterns_json,
	);
	const nextSuspicion = computeSuspicion({
		results: baseOutput.results,
		activities,
		overrides,
		clearedPatterns,
		rules,
		now,
	});

	const prevLevel: SuspicionLevel = existingSuspicion?.level ?? "ok";
	const prevReasonCodes = parseExistingReasonCodes(
		existingSuspicion?.reasons_json,
	);
	const hasNewReasonCode = nextSuspicion.reasons.some(
		(r) => !prevReasonCodes.has(r.code),
	);

	let nextReviewStatus: SuspicionReviewStatus =
		existingSuspicion?.review_status ?? "open";
	if (
		nextReviewStatus === "cleared" &&
		nextSuspicion.level === "suspect" &&
		(hasNewReasonCode || prevLevel !== "suspect")
	) {
		nextReviewStatus = "open";
	}

	const nextFirstFlaggedAt: number | null =
		nextSuspicion.level === "suspect"
			? (existingSuspicion?.first_flagged_at ?? now)
			: (existingSuspicion?.first_flagged_at ?? null);

	const nextLastLevelChangeAt: number | null =
		existingSuspicion === null
			? nextSuspicion.level !== "ok"
				? now
				: null
			: existingSuspicion.level !== nextSuspicion.level
				? now
				: existingSuspicion.last_level_change_at;

	let output = baseOutput;
	if (
		rules.suspicion.enabled &&
		rules.suspicion.action_on_suspect === "hold_new" &&
		nextSuspicion.level === "suspect" &&
		nextReviewStatus !== "cleared"
	) {
		const holdAfter =
			existingSuspicion?.level === "suspect" &&
			existingSuspicion.first_flagged_at !== null
				? existingSuspicion.first_flagged_at
				: (inferFirstSuspectSeenAt({
						results: baseOutput.results,
						activities,
						overrides,
						clearedPatterns,
						rules,
						now,
					}) ?? nextFirstFlaggedAt);

		if (
			holdAfter !== null &&
			activities.some(
				(a) => a.deleted_at === null && a.first_seen_at > holdAfter,
			)
		) {
			output = evaluate({
				event: ruleEvent,
				rules,
				activities,
				overrides,
				participant: ruleParticipant,
				otherAthleteHashes,
				suspicionHoldAfter: holdAfter,
				now,
			});
		}
	}

	if (!output.stats) {
		return {
			eventId,
			userId,
			skipped: null,
			batchStatements: 0,
			rowsWritten: 0,
			output,
		};
	}

	const batchStatements: D1PreparedStatement[] = [
		...prepareUpsertActivityResults(db, {
			eventId,
			userId,
			results: output.results,
			evaluatedAt: now,
		}),
		prepareCleanupStaleResults(db, {
			eventId,
			userId,
			eventStartAt: eventRow.start_at,
			eventEndAt: eventRow.end_at,
			validActivityIds: output.results.map((r) => r.activity_id),
		}),
		prepareUpsertUserEventStats(db, {
			eventId,
			userId,
			teamId: participantRow.team_id,
			stats: output.stats,
			blocked: participantRow.is_blocked === 1,
			updatedAt: now,
		}),
	];

	const nextReasonsJson = JSON.stringify(nextSuspicion.reasons);
	const suspicionChanged =
		existingSuspicion === null
			? nextSuspicion.score > 0 ||
				nextSuspicion.level !== "ok" ||
				nextSuspicion.reasons.length > 0
			: Math.abs(existingSuspicion.score - nextSuspicion.score) > 1e-9 ||
				existingSuspicion.level !== nextSuspicion.level ||
				existingSuspicion.reasons_json !== nextReasonsJson ||
				existingSuspicion.review_status !== nextReviewStatus;

	if (suspicionChanged) {
		batchStatements.push(
			prepareUpsertUserSuspicion(db, {
				eventId,
				userId,
				score: nextSuspicion.score,
				level: nextSuspicion.level,
				reasonsJson: nextReasonsJson,
				reviewStatus: nextReviewStatus,
				firstFlaggedAt: nextFirstFlaggedAt,
				lastLevelChangeAt: nextLastLevelChangeAt,
				updatedAt: now,
			}),
		);
	}

	// Bất biến 6 (BR-17): chỉ ghi audit auto_flag để báo BTC xem xét, TUYỆT ĐỐI KHÔNG ghi user_blocks!
	if (prevLevel !== "suspect" && nextSuspicion.level === "suspect") {
		batchStatements.push(
			prepareAuditInsert(db, {
				eventId,
				actor: { id: null, role: "system" },
				action: "auto_flag",
				targetType: "user",
				targetId: userId,
				result: "suspect",
				payload: {
					prev_level: prevLevel,
					score: nextSuspicion.score,
				},
				nowSec: now,
			}),
		);
	}

	const batchResults = await db.batch(batchStatements);

	return {
		eventId,
		userId,
		skipped: null,
		batchStatements: batchStatements.length,
		rowsWritten: sumRowsWritten(batchResults),
		output,
	};
}

/**
 * Chấm lại mọi sự kiện `upcoming` / `running` / `grace` / `awaiting_finalize` (không `finalized`, không `draft`, không `blocked`)
 * mà `userId` đang tham gia (T2.7, BR-15, BR-22).
 */
export async function evaluateUserAllEvents(
	db: D1Database,
	userId: number,
	now: number,
): Promise<EvaluateUserAllEventsResult> {
	const { results: eventRows } = await db
		.prepare(
			`SELECT e.id
			 FROM event_participants ep
			 JOIN events e ON e.id = ep.event_id
			 WHERE ep.user_id = ?1
			   AND e.status IN ('upcoming', 'running', 'grace', 'awaiting_finalize')
			   AND e.blocked_at IS NULL
			 ORDER BY e.id ASC`,
		)
		.bind(userId)
		.all<{ id: number }>();

	const perEvent: EvaluateUserResult[] = [];
	let totalBatchStatements = 0;
	let totalRowsWritten = 0;

	for (const row of eventRows) {
		const res = await evaluateUser(db, row.id, userId, now);
		perEvent.push(res);
		totalBatchStatements += res.batchStatements;
		totalRowsWritten += res.rowsWritten;
	}

	return {
		evaluatedEventIds: perEvent
			.filter((r) => r.skipped === null)
			.map((r) => r.eventId),
		totalBatchStatements,
		totalRowsWritten,
		perEvent,
	};
}
