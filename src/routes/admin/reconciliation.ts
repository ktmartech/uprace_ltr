import {
	type AdminReconciliationResponse,
	type AdminStravaCheckResponse,
	adminReconciliationResponseSchema,
	adminStravaCheckResponseSchema,
	type ReconciliationBreakdownItem,
	type ReconciliationCounts,
	type ReconciliationRow,
	type StravaCheckMissingActivity,
} from "@shared/admin";
import { AppError } from "@shared/errors";
import {
	extractEnabledSportTypes,
	parseRules,
	type Rules,
} from "@shared/rules";
import { type Context, Hono, type MiddlewareHandler } from "hono";
import { type AuthUser, requireAdmin, requireAuth } from "../../auth/session";
import type { Env } from "../../env";
import type { AppEnvConfig } from "../../middleware/common";
import { parseDuplicateOfReason, resolveReason } from "../../rules/reasons";
import {
	type AdminEventRow,
	loadAdminEvent,
	parsePositiveIntId,
} from "../../services/admin-event";
import {
	APP_STATE_STRAVA_RATE_LIMIT_KEY,
	type AppStateEntry,
	readAppStateValue,
} from "../../services/app-state";
import { prepareAuditInsert } from "../../services/audit";
import { roundKm } from "../../services/leaderboard";
import type {
	ActivitySource,
	SummarySourceActivity,
} from "../../sources/activity-source";
import { StravaActivitySource } from "../../strava/activity-source";
import {
	isNearLimit,
	NEAR_LIMIT_RATIO,
	RateLimitedError,
	type RateLimitInfo,
	StravaClient,
	StravaReauthRequiredError,
} from "../../strava/client";
import { escapeCsvCell } from "./events";
import type { AdminRouteOptions } from "./index";

const METERS_PER_KM = 1000;
const EPSILON_KM = 1e-9;
export const UNEXPLAINED_TOLERANCE_KM = 0.005;
const MAX_DIRECT_SPORT_BINDS = 90;
const STRAVA_15M_WINDOW_SEC = 15 * 60;
const STRAVA_DAILY_WINDOW_SEC = 86_400;
const STRAVA_CHECK_PER_PAGE = 100;
const MAX_STRAVA_CHECK_PAGES = 10;

const INFO_ONLY_CODES: ReadonlySet<string> = new Set([
	"MULTIPLIER",
	"DAILY_CAP",
	"PENDING_CHECKS",
	"OVERRIDE",
]);

const RECONCILIATION_CSV_HEADERS = [
	"Tên hiển thị",
	"Đội",
	"Km Strava",
	"Km hợp lệ",
	"Km điểm",
	"Chênh lệch (km)",
	"Hợp lệ",
	"Chờ duyệt",
	"Bị loại",
	"Trùng",
	"Phân rã theo mã lý do",
	"Trạng thái đối soát",
] as const;

interface ReconciliationParticipantDbRow {
	user_id: number;
	display_name: string;
	user_status: "active" | "revoked" | "banned";
	is_anonymized: number;
	team_id: number | null;
	team_name: string | null;
	valid_km: number;
	points_km: number;
	is_blocked: number;
}

interface ReconciliationActivityDbRow {
	activity_id: number;
	user_id: number;
	distance_m: number;
	first_seen_at: number;
	fetched_at: number;
	auto_status: "valid" | "rejected" | "review" | "duplicate" | null;
	final_status: "valid" | "rejected" | "review" | "duplicate" | null;
	override_status: "valid" | "rejected" | null;
	reasons_json: string | null;
	counted_km: number | null;
}

interface StravaCheckParticipantDbRow {
	user_id: number;
	user_status: "active" | "revoked" | "banned";
	strava_athlete_id: number;
	strava_athlete_hash: string | null;
	has_token: number;
}

interface BreakdownBucket {
	km: number;
	count: number;
}

interface StravaWindowScanResult {
	readonly matchedOnStrava: ReadonlyMap<number, SummarySourceActivity>;
	readonly pagesChecked: number;
	readonly stoppedByQuota: boolean;
}

/**
 * Truy vấn danh sách VĐV tham gia sự kiện phục vụ đối soát (T5.1).
 * Bind params:
 *   ?1 = event_id
 *   ?2 = is_finalized (0 | 1)
 *   ?3 = now_sec
 *   ?4 = has_teams (0 | 1)
 */
export const RECONCILIATION_PARTICIPANTS_SQL = `
WITH active_blocks AS MATERIALIZED (
	SELECT ub.user_id
	FROM user_blocks ub INDEXED BY idx_blocks_event
	WHERE ?2 = 0
		AND ub.event_id = ?1
		AND ub.status = 'active'
		AND (ub.expires_at IS NULL OR +ub.expires_at > ?3)
	UNION
	SELECT ub.user_id
	FROM user_blocks ub INDEXED BY idx_blocks_event
	WHERE ?2 = 0
		AND ub.event_id IS NULL
		AND ub.status = 'active'
		AND (ub.expires_at IS NULL OR +ub.expires_at > ?3)
	UNION
	SELECT -1 WHERE 0
	UNION
	SELECT -2 WHERE 0
)
SELECT
	ep.user_id,
	u.display_name,
	u.status AS user_status,
	CASE WHEN u.strava_athlete_hash IS NOT NULL THEN 1 ELSE 0 END AS is_anonymized,
	CASE WHEN ?4 = 1 THEN t.id ELSE NULL END AS team_id,
	CASE WHEN ?4 = 1 THEN t.name ELSE NULL END AS team_name,
	COALESCE(ues.total_km, 0) AS valid_km,
	COALESCE(ues.points_km, 0) AS points_km,
	CASE WHEN COALESCE(ues.blocked, 0) = 1 OR ab.user_id IS NOT NULL THEN 1 ELSE 0 END AS is_blocked
FROM event_participants ep
JOIN users u ON u.id = ep.user_id
LEFT JOIN teams t ON t.id = ep.team_id AND t.event_id = ep.event_id
LEFT JOIN user_event_stats ues ON ues.event_id = ep.event_id AND ues.user_id = ep.user_id
LEFT JOIN active_blocks ab ON ab.user_id = ep.user_id
WHERE ep.event_id = ?1
	AND (?2 = 1 OR (u.status != 'revoked' AND u.strava_athlete_hash IS NULL))
ORDER BY ep.user_id ASC
`;

/**
 * Truy vấn mọi hoạt động chưa xoá cùng bộ môn trong cửa sổ sự kiện của các VĐV tham gia (T5.1).
 * Ép `CROSS JOIN` từ `event_participants` (PK `(event_id, user_id)`) sang `idx_activities_user_start(user_id, start_at)`
 * và `LEFT JOIN activity_results` (PK `(event_id, activity_id)`): 0 N+1, 0 quét toàn bảng, ≤ 93 biến bind D1.
 */
export function buildReconciliationActivitiesSql(sportCount: number): string {
	const sportClause =
		sportCount <= MAX_DIRECT_SPORT_BINDS
			? `a.sport_type IN (${Array.from(
					{ length: sportCount },
					(_, idx) => `?${idx + 4}`,
				).join(", ")})`
			: "a.sport_type IN (SELECT value FROM json_each(?4))";
	return `
SELECT
	a.id AS activity_id,
	a.user_id,
	a.distance_m,
	a.first_seen_at,
	a.fetched_at,
	ar.auto_status,
	ar.final_status,
	ar.override_status,
	ar.reasons_json,
	ar.counted_km
FROM event_participants ep
CROSS JOIN activities a INDEXED BY idx_activities_user_start
LEFT JOIN activity_results ar ON ar.event_id = ep.event_id AND ar.activity_id = a.id
WHERE ep.event_id = ?1
	AND a.user_id = ep.user_id
	AND a.start_at >= ?2
	AND a.start_at <= ?3
	AND a.deleted_at IS NULL
	AND ${sportClause}
ORDER BY ep.user_id ASC, a.start_at ASC, a.id ASC
`;
}

function bindSportTypesArgs(enabledSports: readonly string[]): string[] {
	return enabledSports.length <= MAX_DIRECT_SPORT_BINDS
		? [...enabledSports]
		: [JSON.stringify(enabledSports)];
}

export const STRAVA_CHECK_PARTICIPANT_SQL = `
SELECT
	u.id AS user_id,
	u.status AS user_status,
	u.strava_athlete_id,
	u.strava_athlete_hash,
	CASE WHEN st.user_id IS NOT NULL THEN 1 ELSE 0 END AS has_token
FROM event_participants ep
JOIN users u ON u.id = ep.user_id
LEFT JOIN strava_tokens st ON st.user_id = u.id
WHERE ep.event_id = ?1 AND ep.user_id = ?2
`;

export const STRAVA_CHECK_EXISTING_IDS_SQL = `
SELECT a.id
FROM activities a INDEXED BY idx_activities_user_start
WHERE a.user_id = ?1
	AND a.start_at >= ?2
	AND a.start_at <= ?3
	AND a.deleted_at IS NULL
`;

const adminNoStoreHeader: MiddlewareHandler<AppEnvConfig> = async (c, next) => {
	c.header("Cache-Control", "private, no-store");
	await next();
};

function currentAdmin(c: Context<AppEnvConfig>): AuthUser {
	const user = c.get("user");
	if (!user) {
		throw new AppError("UNAUTHENTICATED", 401, "Authentication required");
	}
	if (user.role !== "admin") {
		throw new AppError("FORBIDDEN", 403, "Admin access required");
	}
	return user;
}

function parseReasonCodes(reasonsJson: string | null): string[] {
	if (!reasonsJson) return [];
	try {
		const parsed: unknown = JSON.parse(reasonsJson);
		if (!Array.isArray(parsed)) return [];
		return parsed.filter(
			(item): item is string => typeof item === "string" && item.length > 0,
		);
	} catch {
		return [];
	}
}

function pickPrimaryExclusionCode(
	reasonsJson: string | null,
	finalStatus: "rejected" | "review" | "duplicate",
): string {
	const rawCodes = parseReasonCodes(reasonsJson);

	for (const raw of rawCodes) {
		if (parseDuplicateOfReason(raw) !== null || raw === "DUPLICATE_OF") {
			return "DUPLICATE_OF";
		}
		const resolved = resolveReason(raw);
		if (
			resolved &&
			(resolved.kind === "reject" ||
				resolved.kind === "review" ||
				resolved.kind === "duplicate")
		) {
			return resolved.baseCode;
		}
	}

	if (finalStatus === "review" && rawCodes.includes("HELD_SUSPECT")) {
		return "HELD_SUSPECT";
	}

	for (const raw of rawCodes) {
		if (!INFO_ONLY_CODES.has(raw)) {
			return raw;
		}
	}

	if (finalStatus === "duplicate") return "DUPLICATE_OF";
	return finalStatus === "review" ? "REVIEW_PENDING" : "REJECTED";
}

function classifyEvaluatedActivityDiscrepancy(
	activity: ReconciliationActivityDbRow,
	activityKm: number,
	finalStatus: "valid" | "rejected" | "review" | "duplicate",
	rules: Rules,
): { code: string; km: number } | null {
	const countedKm = Math.max(0, Number(activity.counted_km ?? 0));
	const diffKm = Math.max(0, activityKm - countedKm);
	if (diffKm <= EPSILON_KM) {
		return null;
	}

	const isCountedByRule =
		countedKm > 0 ||
		finalStatus === "valid" ||
		(finalStatus === "review" && rules.review_counts);

	if (isCountedByRule) {
		return { code: "daily_cap", km: diffKm };
	}
	if (activity.override_status === "rejected") {
		return { code: "override", km: activityKm };
	}
	if (finalStatus === "duplicate") {
		return { code: "DUPLICATE_OF", km: activityKm };
	}
	return {
		code: pickPrimaryExclusionCode(activity.reasons_json, finalStatus),
		km: activityKm,
	};
}

function finalizeBreakdownList(
	buckets: ReadonlyMap<string, BreakdownBucket>,
): ReconciliationBreakdownItem[] {
	const breakdown: ReconciliationBreakdownItem[] = [];
	for (const [code, entry] of buckets.entries()) {
		const roundedKm = Math.max(0, roundKm(entry.km));
		if (roundedKm > 0 && entry.count > 0) {
			breakdown.push({
				code,
				km: roundedKm,
				count: entry.count,
			});
		}
	}
	breakdown.sort((a, b) => b.km - a.km || a.code.localeCompare(b.code));
	return breakdown;
}

function groupActivitiesByUser(
	activityRows: readonly ReconciliationActivityDbRow[],
): Map<number, ReconciliationActivityDbRow[]> {
	const byUser = new Map<number, ReconciliationActivityDbRow[]>();
	for (const row of activityRows) {
		const uid = Number(row.user_id);
		const existing = byUser.get(uid);
		if (existing) {
			existing.push(row);
		} else {
			byUser.set(uid, [row]);
		}
	}
	return byUser;
}

function buildParticipantReconciliationRow(params: {
	participant: ReconciliationParticipantDbRow;
	userActivities: readonly ReconciliationActivityDbRow[];
	event: AdminEventRow;
	rules: Rules;
}): {
	row: ReconciliationRow;
	rawStravaMeters: number;
	rawValidKm: number;
	rawPointsKm: number;
	hasDiscrepancy: boolean;
} {
	const { participant, userActivities, event, rules } = params;
	const uid = Number(participant.user_id);
	const rawValidKm = Math.max(0, Number(participant.valid_km ?? 0));
	const rawPointsKm = Math.max(0, Number(participant.points_km ?? 0));

	let rawStravaMeters = 0;
	let rawExplainedKm = 0;
	const counts: ReconciliationCounts = {
		total: 0,
		valid: 0,
		review: 0,
		rejected: 0,
		duplicate: 0,
		unevaluated: 0,
	};
	const breakdownBuckets = new Map<string, BreakdownBucket>();

	for (const act of userActivities) {
		const actMeters = Math.max(0, Number(act.distance_m ?? 0));
		const actKm = actMeters / METERS_PER_KM;
		rawStravaMeters += actMeters;
		counts.total += 1;

		if (act.final_status !== null) {
			counts[act.final_status] += 1;
			const explained = classifyEvaluatedActivityDiscrepancy(
				act,
				actKm,
				act.final_status,
				rules,
			);
			if (explained) {
				const prev = breakdownBuckets.get(explained.code);
				breakdownBuckets.set(explained.code, {
					km: (prev?.km ?? 0) + explained.km,
					count: (prev?.count ?? 0) + 1,
				});
				rawExplainedKm += explained.km;
			}
			continue;
		}

		// BR-15: hoạt động chỉ xuất hiện trong D1 từ/sau thời điểm chốt giải (qua webhook `first_seen_at >= finalized_at`
		// hoặc backfill/resync sự kiện khác `fetched_at >= finalized_at`) bị đóng băng, không đổi kết quả giải đã chốt.
		const arrivedInDbAt = Math.max(
			Number(act.first_seen_at ?? 0),
			Number(act.fetched_at ?? 0),
		);
		if (
			event.status === "finalized" &&
			event.finalized_at !== null &&
			arrivedInDbAt >= Number(event.finalized_at)
		) {
			counts.rejected += 1;
			const prev = breakdownBuckets.get("LATE_SYNC");
			breakdownBuckets.set("LATE_SYNC", {
				km: (prev?.km ?? 0) + actKm,
				count: (prev?.count ?? 0) + 1,
			});
			rawExplainedKm += actKm;
			continue;
		}

		counts.unevaluated += 1;
	}

	const breakdown = finalizeBreakdownList(breakdownBuckets);
	// Cộng mét trước rồi mới chia 1000 một lần để khớp 100% với `SUM(MAX(distance_m, 0)) / 1000.0` ở `/me`.
	const rawStravaKm = rawStravaMeters / METERS_PER_KM;
	const rawDelta = rawStravaKm - rawValidKm;
	const deltaKm = roundKm(rawDelta);

	// VĐV đã ngắt kết nối (ẩn danh) ở giải đã chốt: hoạt động gốc đã xoá theo Strava Policy §7.4, giữ kết quả ẩn danh.
	const isRevokedFinalized =
		event.status === "finalized" &&
		(participant.user_status === "revoked" || participant.is_anonymized === 1);

	const rawUnexplained = rawDelta - rawExplainedKm;
	const unexplained = isRevokedFinalized
		? false
		: Math.abs(rawUnexplained) > UNEXPLAINED_TOLERANCE_KM ||
			counts.unevaluated > 0;
	const unexplainedKm = unexplained ? roundKm(rawUnexplained) : 0;

	const hasDiscrepancy =
		Math.abs(deltaKm) > UNEXPLAINED_TOLERANCE_KM ||
		breakdown.length > 0 ||
		unexplained;

	return {
		row: {
			user_id: uid,
			display_name: participant.display_name,
			user_status: participant.user_status,
			team_id:
				participant.team_id !== null ? Number(participant.team_id) : null,
			team_name: participant.team_name ?? null,
			blocked: participant.is_blocked === 1,
			strava_km: Math.max(0, roundKm(rawStravaKm)),
			valid_km: Math.max(0, roundKm(rawValidKm)),
			points_km: Math.max(0, roundKm(rawPointsKm)),
			delta_km: deltaKm,
			unexplained_km: unexplainedKm,
			unexplained,
			counts,
			breakdown,
		},
		rawStravaMeters,
		rawValidKm,
		rawPointsKm,
		hasDiscrepancy,
	};
}

function sortReconciliationRows(
	rows: ReconciliationRow[],
): ReconciliationRow[] {
	return [...rows].sort((a, b) => {
		if (a.unexplained !== b.unexplained) {
			return a.unexplained ? -1 : 1;
		}
		const absDiff = Math.abs(b.delta_km) - Math.abs(a.delta_km);
		if (Math.abs(absDiff) > EPSILON_KM) {
			return absDiff;
		}
		if (b.strava_km !== a.strava_km) {
			return b.strava_km - a.strava_km;
		}
		return a.user_id - b.user_id;
	});
}

async function computeReconciliationData(params: {
	db: D1Database;
	event: AdminEventRow;
	rules: Rules;
	nowSec: number;
	auditStatement?: D1PreparedStatement;
}): Promise<AdminReconciliationResponse> {
	const { db, event, rules, nowSec, auditStatement } = params;
	const isFinalized: 0 | 1 = event.status === "finalized" ? 1 : 0;
	const hasTeams: 0 | 1 = event.has_teams === 1 ? 1 : 0;
	const enabledSports = extractEnabledSportTypes(rules);

	const stmts: D1PreparedStatement[] = [
		db
			.prepare(RECONCILIATION_PARTICIPANTS_SQL)
			.bind(event.id, isFinalized, nowSec, hasTeams),
	];

	const hasSportQuery = enabledSports.length > 0;
	if (hasSportQuery) {
		stmts.push(
			db
				.prepare(buildReconciliationActivitiesSql(enabledSports.length))
				.bind(
					event.id,
					event.start_at,
					event.end_at,
					...bindSportTypesArgs(enabledSports),
				),
		);
	}
	if (auditStatement) {
		stmts.push(auditStatement);
	}

	const batchRes = await db.batch(stmts);
	const participantRows = (batchRes[0]?.results ??
		[]) as ReconciliationParticipantDbRow[];
	const activityRows = hasSportQuery
		? ((batchRes[1]?.results ?? []) as ReconciliationActivityDbRow[])
		: [];

	const activitiesByUser = groupActivitiesByUser(activityRows);

	let totalStravaMeters = 0;
	let totalValidRaw = 0;
	let totalPointsRaw = 0;
	let discrepancyCount = 0;
	let unexplainedCount = 0;

	const builtRows: ReconciliationRow[] = participantRows.map((participant) => {
		const built = buildParticipantReconciliationRow({
			participant,
			userActivities: activitiesByUser.get(Number(participant.user_id)) ?? [],
			event,
			rules,
		});
		if (built.hasDiscrepancy) {
			discrepancyCount += 1;
		}
		if (built.row.unexplained) {
			unexplainedCount += 1;
		}
		totalStravaMeters += built.rawStravaMeters;
		totalValidRaw += built.rawValidKm;
		totalPointsRaw += built.rawPointsKm;
		return built.row;
	});

	const items = sortReconciliationRows(builtRows);

	return adminReconciliationResponseSchema.parse({
		event_id: event.id,
		summary: {
			participants_count: items.length,
			discrepancy_count: discrepancyCount,
			unexplained_count: unexplainedCount,
			total_strava_km: Math.max(0, roundKm(totalStravaMeters / METERS_PER_KM)),
			total_valid_km: Math.max(0, roundKm(totalValidRaw)),
			total_points_km: Math.max(0, roundKm(totalPointsRaw)),
		},
		items,
	});
}

function formatReconciliationCsv(report: AdminReconciliationResponse): string {
	const csvLines: string[] = [
		RECONCILIATION_CSV_HEADERS.map((col) => escapeCsvCell(col)).join(","),
	];

	for (const row of report.items) {
		const breakdownText = row.breakdown
			.map((b) => `${b.code}: ${b.km} km (${b.count})`)
			.join(" | ");
		const statusLabel = row.unexplained
			? `Chưa giải thích (${row.unexplained_km} km)`
			: "Khớp";

		const cells = [
			row.display_name,
			row.team_name ?? "",
			row.strava_km,
			row.valid_km,
			row.points_km,
			row.delta_km,
			row.counts.valid,
			row.counts.review,
			row.counts.rejected,
			row.counts.duplicate,
			breakdownText,
			statusLabel,
		];

		csvLines.push(cells.map((cell) => escapeCsvCell(cell)).join(","));
	}

	return `\uFEFF${csvLines.join("\r\n")}\r\n`;
}

function readNumericField(
	record: Record<string, unknown>,
	primaryKey: string,
	fallbackKey: string,
): number | null {
	const primary = record[primaryKey];
	if (typeof primary === "number") return primary;
	const fallback = record[fallbackKey];
	return typeof fallback === "number" ? fallback : null;
}

function toWindowAwareRateLimitInfo(
	entry: AppStateEntry<unknown> | null,
	nowSec: number,
): RateLimitInfo | null {
	if (!entry?.value || typeof entry.value !== "object") {
		return null;
	}
	const raw = entry.value as Record<string, unknown>;
	const limit15min = readNumericField(raw, "limit_15m", "limit15min");
	const usage15min = readNumericField(raw, "usage_15m", "usage15min");
	const limitDaily = readNumericField(raw, "limit_daily", "limitDaily");
	const usageDaily = readNumericField(raw, "usage_daily", "usageDaily");

	if (
		limit15min === null ||
		usage15min === null ||
		limitDaily === null ||
		usageDaily === null
	) {
		return null;
	}

	const window15mStart =
		Math.floor(nowSec / STRAVA_15M_WINDOW_SEC) * STRAVA_15M_WINDOW_SEC;
	const windowDayStart =
		Math.floor(nowSec / STRAVA_DAILY_WINDOW_SEC) * STRAVA_DAILY_WINDOW_SEC;

	return {
		limit15min,
		usage15min: entry.updatedAt >= window15mStart ? usage15min : 0,
		limitDaily,
		usageDaily: entry.updatedAt >= windowDayStart ? usageDaily : 0,
	};
}

function resolveActivitySource(
	env: Env,
	nowFn: () => number,
	options: AdminRouteOptions,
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

function parseEventRulesSafe(rawRulesJson: string): Rules {
	try {
		return parseRules(rawRulesJson);
	} catch {
		throw new AppError(
			"INTERNAL",
			500,
			"Event rules configuration is corrupted",
		);
	}
}

async function loadConnectedStravaParticipant(
	db: D1Database,
	eventId: number,
	targetUserId: number,
): Promise<StravaCheckParticipantDbRow> {
	const participant = await db
		.prepare(STRAVA_CHECK_PARTICIPANT_SQL)
		.bind(eventId, targetUserId)
		.first<StravaCheckParticipantDbRow>();

	if (!participant) {
		throw new AppError("NOT_FOUND", 404, "Participant not found in this event");
	}

	if (
		participant.user_status === "revoked" ||
		participant.strava_athlete_hash !== null ||
		participant.strava_athlete_id <= 0 ||
		participant.has_token === 0
	) {
		throw new AppError(
			"STRAVA_REAUTH_REQUIRED",
			409,
			"Athlete has no active Strava connection; re-authentication required",
		);
	}

	return participant;
}

async function scanStravaActivitiesInWindow(params: {
	db: D1Database;
	source: ActivitySource;
	targetUserId: number;
	expectedOwnerId: string;
	event: AdminEventRow;
	enabledSportSet: ReadonlySet<string>;
	nowSec: number;
}): Promise<StravaWindowScanResult> {
	const {
		db,
		source,
		targetUserId,
		expectedOwnerId,
		event,
		enabledSportSet,
		nowSec,
	} = params;

	// Strava `/athlete/activities` dùng so sánh chặt `start_date > after` và `start_date < before`,
	// nên lùi `after = start_at - 1` và tiến `before = end_at + 1` để bao trùm biên `[start_at, end_at]`.
	const after = Math.max(0, event.start_at - 1);
	const before = event.end_at + 1;
	const matchedOnStrava = new Map<number, SummarySourceActivity>();
	let pagesChecked = 0;
	let stoppedByQuota = false;

	for (let page = 1; page <= MAX_STRAVA_CHECK_PAGES; page++) {
		let pageRes: Awaited<ReturnType<ActivitySource["listActivities"]>>;
		try {
			pageRes = await source.listActivities(targetUserId, {
				after,
				before,
				page,
				perPage: STRAVA_CHECK_PER_PAGE,
				now: nowSec,
			});
		} catch (err) {
			if (
				err instanceof StravaReauthRequiredError ||
				(err instanceof AppError && err.code === "STRAVA_REAUTH_REQUIRED")
			) {
				await db
					.prepare("DELETE FROM strava_tokens WHERE user_id = ?1")
					.bind(targetUserId)
					.run();
				throw new AppError(
					"STRAVA_REAUTH_REQUIRED",
					409,
					"Athlete Strava authorization expired; re-authentication required",
				);
			}
			if (
				err instanceof RateLimitedError ||
				(err instanceof AppError && err.code === "RATE_LIMITED")
			) {
				stoppedByQuota = true;
				break;
			}
			throw err;
		}

		pagesChecked += 1;

		for (const item of pageRes.activities) {
			if (item.ownerExternalId !== expectedOwnerId) continue;
			if (
				item.row.start_at < event.start_at ||
				item.row.start_at > event.end_at
			) {
				continue;
			}
			if (!enabledSportSet.has(item.row.sport_type)) continue;
			matchedOnStrava.set(item.row.id, item);
		}

		if (pageRes.activities.length < STRAVA_CHECK_PER_PAGE) {
			break;
		}
		if (
			isNearLimit(pageRes.rateLimit, NEAR_LIMIT_RATIO) ||
			page === MAX_STRAVA_CHECK_PAGES
		) {
			stoppedByQuota = true;
			break;
		}
	}

	return { matchedOnStrava, pagesChecked, stoppedByQuota };
}

async function findMissingStravaActivities(
	db: D1Database,
	targetUserId: number,
	event: AdminEventRow,
	matchedOnStrava: ReadonlyMap<number, SummarySourceActivity>,
): Promise<StravaCheckMissingActivity[]> {
	if (matchedOnStrava.size === 0) {
		return [];
	}

	const { results: existingRows } = await db
		.prepare(STRAVA_CHECK_EXISTING_IDS_SQL)
		.bind(targetUserId, event.start_at, event.end_at)
		.all<{ id: number }>();

	const existingIds = new Set(existingRows.map((r) => Number(r.id)));
	const missing: StravaCheckMissingActivity[] = [];

	for (const item of matchedOnStrava.values()) {
		if (existingIds.has(item.row.id)) continue;
		missing.push({
			id: item.row.id,
			sport_type: item.row.sport_type,
			start_at: item.row.start_at,
			distance_km: Math.max(0, roundKm(item.row.distance_m / METERS_PER_KM)),
			moving_time_s: item.row.moving_time_s,
			manual: item.row.manual === 1,
			trainer: item.row.trainer === 1,
		});
	}

	missing.sort((a, b) => b.start_at - a.start_at || b.id - a.id);
	return missing;
}

/**
 * Router đối soát km theo VĐV (`T5.1`, mount tại `/api/admin/events`, `docs/07 §5`, `docs/21 T5.1`):
 * - `GET /:id/reconciliation`
 * - `GET /:id/reconciliation.csv`
 * - `POST /:id/reconciliation/:userId/strava-check`
 */
export function createAdminReconciliationRoutes(
	options: AdminRouteOptions = {},
): Hono<AppEnvConfig> {
	const routes = new Hono<AppEnvConfig>();
	const nowFn = options.now ?? (() => Math.floor(Date.now() / 1000));

	routes.use("*", adminNoStoreHeader);
	routes.use("*", requireAuth);
	routes.use("*", requireAdmin);

	routes.get("/:id/reconciliation", async (c) => {
		currentAdmin(c);
		const db = c.env.DB;
		const eventId = parsePositiveIntId(c.req.param("id"), "id");
		const event = await loadAdminEvent(db, eventId);
		const rules = parseEventRulesSafe(event.rules_json);

		const report = await computeReconciliationData({
			db,
			event,
			rules,
			nowSec: nowFn(),
		});
		return c.json(report);
	});

	routes.get("/:id/reconciliation.csv", async (c) => {
		const admin = currentAdmin(c);
		const db = c.env.DB;
		const now = nowFn();
		const eventId = parsePositiveIntId(c.req.param("id"), "id");
		const event = await loadAdminEvent(db, eventId);
		const rules = parseEventRulesSafe(event.rules_json);

		const auditStmt = prepareAuditInsert(db, {
			eventId: event.id,
			actor: { id: admin.id, role: "admin" },
			action: "export_event_csv",
			targetType: "event",
			targetId: event.id,
			reason: null,
			result: "exported",
			payload: { slug: event.slug, report: "reconciliation" },
			nowSec: now,
		});

		const report = await computeReconciliationData({
			db,
			event,
			rules,
			nowSec: now,
			auditStatement: auditStmt,
		});

		return new Response(formatReconciliationCsv(report), {
			status: 200,
			headers: {
				"Content-Type": "text/csv; charset=utf-8",
				"Content-Disposition": `attachment; filename="reconciliation-${event.slug}.csv"`,
				"Cache-Control": "private, no-store",
			},
		});
	});

	routes.post("/:id/reconciliation/:userId/strava-check", async (c) => {
		const admin = currentAdmin(c);
		const db = c.env.DB;
		const now = nowFn();
		const eventId = parsePositiveIntId(c.req.param("id"), "id");
		const targetUserId = parsePositiveIntId(c.req.param("userId"), "userId");

		const event = await loadAdminEvent(db, eventId);
		const rules = parseEventRulesSafe(event.rules_json);
		const enabledSportSet = new Set(extractEnabledSportTypes(rules));
		const participant = await loadConnectedStravaParticipant(
			db,
			event.id,
			targetUserId,
		);

		const storedQuota = await readAppStateValue<unknown>(
			db,
			APP_STATE_STRAVA_RATE_LIMIT_KEY,
		);
		const preCheckNearLimit = isNearLimit(
			toWindowAwareRateLimitInfo(storedQuota, now),
			NEAR_LIMIT_RATIO,
		);

		const scan: StravaWindowScanResult =
			!preCheckNearLimit && now >= event.start_at && enabledSportSet.size > 0
				? await scanStravaActivitiesInWindow({
						db,
						source: resolveActivitySource(c.env, () => now, options),
						targetUserId,
						expectedOwnerId: String(participant.strava_athlete_id),
						event,
						enabledSportSet,
						nowSec: now,
					})
				: {
						matchedOnStrava: new Map(),
						pagesChecked: 0,
						stoppedByQuota: preCheckNearLimit,
					};

		const missingActivities = await findMissingStravaActivities(
			db,
			targetUserId,
			event,
			scan.matchedOnStrava,
		);

		const checkedCount = scan.matchedOnStrava.size;
		const auditResult =
			missingActivities.length > 0
				? "missing_found"
				: scan.stoppedByQuota
					? "stopped_by_quota"
					: "matched";

		await db.batch([
			prepareAuditInsert(db, {
				eventId: event.id,
				actor: { id: admin.id, role: "admin" },
				action: "reconcile_user",
				targetType: "user",
				targetId: targetUserId,
				reason: null,
				result: auditResult,
				payload: {
					checked_count: checkedCount,
					missing_count: missingActivities.length,
					pages_checked: scan.pagesChecked,
					stopped_by_quota: scan.stoppedByQuota,
				},
				nowSec: now,
			}),
		]);

		const response: AdminStravaCheckResponse =
			adminStravaCheckResponseSchema.parse({
				event_id: event.id,
				user_id: targetUserId,
				checked_count: checkedCount,
				pages_checked: scan.pagesChecked,
				stopped_by_quota: scan.stoppedByQuota,
				missing_activities: missingActivities,
			});

		return c.json(response);
	});

	return routes;
}
