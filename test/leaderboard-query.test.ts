import { env } from "cloudflare:test";
import { DEFAULT_RULES, type Rules } from "@shared/rules";
import { describe, expect, it } from "vitest";
import {
	buildLeaderboardSnapshot,
	DAILY_LEADERBOARD_SQL,
	escapeLikePattern,
	INDIVIDUAL_LEADERBOARD_SQL,
	type LeaderboardEventContext,
	matchesSearchQuery,
	projectIndividualLeaderboard,
	projectTeamLeaderboard,
	queryDailyLeaderboard,
	queryIndividualLeaderboardD1,
	queryTeamDetail,
	queryTeamLeaderboardD1,
} from "../src/services/leaderboard";

const NOW = 1_796_200_000;
const START_AT = 1_796_058_000;
const END_AT = 1_798_736_399;

const FORBIDDEN_PUBLIC_KEYS = [
	"sex",
	"reasons",
	"reasons_json",
	"risk_score",
	"strava_athlete_id",
	"strava_athlete_hash",
	"start_time",
	"start_at",
	"reached_at",
	"reason_internal",
	"rules_json",
	"blocked_reason",
	"blocked_by",
] as const;

let uniqueSeq = 1;
function nextSeq(): number {
	const v = uniqueSeq;
	uniqueSeq += 1;
	return v;
}

function makeRulesJson(overrides?: Partial<Rules>): string {
	return JSON.stringify({
		...structuredClone(DEFAULT_RULES),
		...overrides,
	});
}

async function createEvent(params?: {
	slug?: string;
	status?: "upcoming" | "running" | "grace" | "awaiting_finalize" | "finalized";
	rules?: Partial<Rules>;
}): Promise<LeaderboardEventContext> {
	const seq = nextSeq();
	const slug = params?.slug ?? `event-bxh-${seq}`;
	const status = params?.status ?? "running";
	const rules_json = makeRulesJson(params?.rules);

	const row = await env.DB.prepare(
		`INSERT INTO events (
			slug, name, registration_open_at, start_at, end_at, status, published, rules_json
		) VALUES (?1, ?2, ?3, ?4, ?5, ?6, 1, ?7)
		RETURNING id, slug, status, rules_json`,
	)
		.bind(
			slug,
			`Giải ${slug}`,
			START_AT - 86_400,
			START_AT,
			END_AT,
			status,
			rules_json,
		)
		.first<LeaderboardEventContext>();

	if (!row) throw new Error("Failed to insert test event");
	return row;
}

async function createTeam(params: {
	eventId: number;
	name: string;
	captainUserId?: number | null;
}): Promise<number> {
	const row = await env.DB.prepare(
		`INSERT INTO teams (event_id, name, captain_user_id)
		 VALUES (?1, ?2, ?3)
		 RETURNING id`,
	)
		.bind(params.eventId, params.name, params.captainUserId ?? null)
		.first<{ id: number }>();
	if (!row) throw new Error("Failed to insert test team");
	return row.id;
}

async function createAthlete(params: {
	displayName: string;
	sex?: "M" | "F" | null;
	role?: "member" | "admin";
	status?: "active" | "revoked" | "banned";
	avatarUrl?: string | null;
	stravaAthleteHash?: string | null;
}): Promise<number> {
	const seq = nextSeq();
	const athleteId =
		params.status === "revoked" ? -(50_000 + seq) : 50_000 + seq;
	const row = await env.DB.prepare(
		`INSERT INTO users (
			strava_athlete_id, display_name, avatar_url, sex, role, status, strava_athlete_hash, consent_at, consent_version
		) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, 2)
		RETURNING id`,
	)
		.bind(
			athleteId,
			params.displayName,
			params.avatarUrl ?? null,
			params.sex ?? null,
			params.role ?? "member",
			params.status ?? "active",
			params.stravaAthleteHash ?? null,
			NOW - 3600,
		)
		.first<{ id: number }>();
	if (!row) throw new Error("Failed to insert test user");
	return row.id;
}

async function seedParticipantAndStats(params: {
	eventId: number;
	userId: number;
	teamId?: number | null;
	pointsKm: number;
	totalKm: number;
	validDays: number;
	validActivities?: number;
	finished?: boolean;
	blocked?: boolean;
	reachedAt?: number | null;
}): Promise<void> {
	await env.DB.batch([
		env.DB.prepare(
			`INSERT INTO event_participants (event_id, user_id, team_id, joined_at)
			 VALUES (?1, ?2, ?3, ?4)`,
		).bind(params.eventId, params.userId, params.teamId ?? null, START_AT),
		env.DB.prepare(
			`INSERT INTO user_event_stats (
				event_id, user_id, team_id, total_km, points_km,
				valid_days, valid_activities, finished, blocked, reached_at, updated_at
			) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)`,
		).bind(
			params.eventId,
			params.userId,
			params.teamId ?? null,
			params.totalKm,
			params.pointsKm,
			params.validDays,
			params.validActivities ?? Math.max(params.validDays, 0),
			params.finished ? 1 : 0,
			params.blocked ? 1 : 0,
			params.reachedAt ?? null,
			NOW,
		),
	]);
}

async function seedActivityWithResult(params: {
	eventId: number;
	userId: number;
	startAt: number;
	localDate: string;
	distanceKm: number;
	pointsKm: number;
	multiplier?: number;
	autoStatus?: "valid" | "rejected" | "review" | "duplicate";
	finalStatus?: "valid" | "rejected" | "review" | "duplicate";
	deletedAt?: number | null;
}): Promise<number> {
	const activityId = 800_000 + nextSeq();
	const autoStatus = params.autoStatus ?? "valid";
	const finalStatus = params.finalStatus ?? autoStatus;
	await env.DB.batch([
		env.DB.prepare(
			`INSERT INTO activities (
				id, user_id, sport_type, name, distance_m, moving_time_s, elapsed_time_s,
				start_at, has_gps, first_seen_at, fetched_at, deleted_at
			) VALUES (?1, ?2, 'Run', 'Morning Run Secret Title', ?3, 3000, 3100, ?4, 1, ?5, ?5, ?6)`,
		).bind(
			activityId,
			params.userId,
			params.distanceKm * 1000,
			params.startAt,
			params.startAt + 3100,
			params.deletedAt ?? null,
		),
		env.DB.prepare(
			`INSERT INTO activity_results (
				event_id, activity_id, user_id, auto_status, reasons_json, risk_score,
				final_status, local_date, distance_km, counted_km, multiplier, points_km, evaluated_at
			) VALUES (?1, ?2, ?3, ?4, '["PACE_TOO_FAST"]', 45, ?5, ?6, ?7, ?7, ?8, ?9, ?10)`,
		).bind(
			params.eventId,
			activityId,
			params.userId,
			autoStatus,
			finalStatus,
			params.localDate,
			params.distanceKm,
			params.multiplier ?? 1,
			params.pointsKm,
			NOW,
		),
	]);
	return activityId;
}

function assertNoSensitiveKeysDeep(payload: unknown): void {
	if (payload === null || typeof payload !== "object") return;
	if (Array.isArray(payload)) {
		for (const item of payload) {
			assertNoSensitiveKeysDeep(item);
		}
		return;
	}
	for (const [key, val] of Object.entries(payload)) {
		expect(FORBIDDEN_PUBLIC_KEYS).not.toContain(key);
		assertNoSensitiveKeysDeep(val);
	}
}

describe("Leaderboard Query & Snapshot Service (T3.5)", () => {
	it("[BR-12] breaks ties by valid_days DESC, then reached_at ASC (non-null before null), and assigns identical RANK (1, 1, 3) when all three match", async () => {
		const event = await createEvent();
		const viewerId = await createAthlete({ displayName: "Viewer", sex: "M" });

		// 1 & 2: identical points_km (100), valid_days (10), reached_at (START_AT + 1000) -> tied at rank 1 (ordered by user_id ASC)
		const uTieHigherIdFirst = await createAthlete({
			displayName: "Tie Runner A",
			sex: "M",
		});
		const uTieSecond = await createAthlete({
			displayName: "Tie Runner B",
			sex: "F",
		});

		// 3: same points_km (100), valid_days (10), later reached_at (START_AT + 2000) -> rank 3 (skips 2!)
		const uLaterReached = await createAthlete({
			displayName: "Later Reached",
			sex: "M",
		});

		// 4: same points_km (100), valid_days (10), reached_at NULL -> rank 4 (NULL reached_at loses to real reached_at)
		const uNullReached = await createAthlete({
			displayName: "Null Reached",
			sex: "M",
		});

		// 5: same points_km (100), fewer valid_days (8), earlier reached_at -> rank 5 (valid_days beats reached_at)
		const uFewerDays = await createAthlete({
			displayName: "Fewer Days",
			sex: "F",
		});

		// 6: lower points_km (85.5), more valid_days (20) -> rank 6 (points_km is primary)
		const uLowerPoints = await createAthlete({
			displayName: "Lower Points",
			sex: "M",
		});

		await seedParticipantAndStats({
			eventId: event.id,
			userId: uLowerPoints,
			pointsKm: 85.5,
			totalKm: 85.5,
			validDays: 20,
			reachedAt: START_AT + 100,
		});
		await seedParticipantAndStats({
			eventId: event.id,
			userId: uFewerDays,
			pointsKm: 100,
			totalKm: 90,
			validDays: 8,
			reachedAt: START_AT + 100,
		});
		await seedParticipantAndStats({
			eventId: event.id,
			userId: uNullReached,
			pointsKm: 100,
			totalKm: 100,
			validDays: 10,
			reachedAt: null,
		});
		await seedParticipantAndStats({
			eventId: event.id,
			userId: uLaterReached,
			pointsKm: 100,
			totalKm: 100,
			validDays: 10,
			reachedAt: START_AT + 2000,
		});
		await seedParticipantAndStats({
			eventId: event.id,
			userId: uTieSecond,
			pointsKm: 100,
			totalKm: 95,
			validDays: 10,
			reachedAt: START_AT + 1000,
		});
		await seedParticipantAndStats({
			eventId: event.id,
			userId: uTieHigherIdFirst,
			pointsKm: 100,
			totalKm: 95,
			validDays: 10,
			reachedAt: START_AT + 1000,
		});

		const snapshot = await buildLeaderboardSnapshot(env.DB, event, NOW);
		const projected = projectIndividualLeaderboard(snapshot, {
			viewer: { id: viewerId, role: "member" },
			version: 7,
		});
		const d1Direct = await queryIndividualLeaderboardD1(env.DB, event, {
			viewer: { id: viewerId, role: "member" },
			version: 7,
			nowSec: NOW,
		});

		expect(projected).toEqual(d1Direct);
		expect(projected.total_km_event).toBe(585.5);
		expect(
			projected.rows.map((r) => ({
				user_id: r.user_id,
				rank: r.rank,
			})),
		).toEqual([
			{ user_id: uTieHigherIdFirst, rank: 1 },
			{ user_id: uTieSecond, rank: 1 },
			{ user_id: uLaterReached, rank: 3 },
			{ user_id: uNullReached, rank: 4 },
			{ user_id: uFewerDays, rank: 5 },
			{ user_id: uLowerPoints, rank: 6 },
		]);
	});

	it("[BR-19] places blocked athletes at bottom with null stats & public reason, excludes their km from team & daily & event totals, and hides them when suspicion.public_display = 'hidden'", async () => {
		const event = await createEvent();
		const adminId = await createAthlete({
			displayName: "BTC Admin",
			role: "admin",
		});
		const teamAlpha = await createTeam({
			eventId: event.id,
			name: "Đội Alpha",
			captainUserId: adminId,
		});

		const activeRunner = await createAthlete({
			displayName: "Active Alpha",
			sex: "M",
		});
		const blockedRunner = await createAthlete({
			displayName: "Blocked Cheater",
			sex: "M",
		});
		const expiredBlockRunner = await createAthlete({
			displayName: "Unblocked Expired",
			sex: "F",
		});

		await seedParticipantAndStats({
			eventId: event.id,
			userId: activeRunner,
			teamId: teamAlpha,
			pointsKm: 40,
			totalKm: 35,
			validDays: 5,
			finished: false,
			blocked: false,
			reachedAt: START_AT + 500,
		});
		await seedParticipantAndStats({
			eventId: event.id,
			userId: blockedRunner,
			teamId: teamAlpha,
			pointsKm: 999,
			totalKm: 999,
			validDays: 25,
			finished: true,
			blocked: true,
			reachedAt: START_AT + 100,
		});
		await seedParticipantAndStats({
			eventId: event.id,
			userId: expiredBlockRunner,
			teamId: teamAlpha,
			pointsKm: 60,
			totalKm: 60,
			validDays: 12,
			finished: true,
			blocked: false,
			reachedAt: START_AT + 800,
		});

		// Insert active block with internal note (must NEVER leak) + expired block
		await env.DB.batch([
			env.DB.prepare(
				`INSERT INTO user_blocks (
					user_id, event_id, status, reason_code, reason_public, reason_internal, blocked_by, blocked_at
				) VALUES (?1, ?2, 'active', 'FALSE_SPORT', 'Vi phạm thể lệ giải', 'Chạy bằng xe máy Honda AirBlade', ?3, ?4)`,
			).bind(blockedRunner, event.id, adminId, NOW - 1000),
			env.DB.prepare(
				`INSERT INTO user_blocks (
					user_id, event_id, status, reason_code, reason_public, reason_internal, blocked_by, blocked_at, expires_at
				) VALUES (?1, ?2, 'active', 'OTHER', 'Tạm khoá hết hạn', 'Ghi chú nội bộ cũ', ?3, ?4, ?5)`,
			).bind(expiredBlockRunner, event.id, adminId, NOW - 7200, NOW - 60),
		]);

		// Seed daily activities on 2026-12-06 for both active and blocked athletes
		await seedActivityWithResult({
			eventId: event.id,
			userId: activeRunner,
			startAt: START_AT + 500,
			localDate: "2026-12-06",
			distanceKm: 10,
			pointsKm: 20,
			multiplier: 2,
		});
		await seedActivityWithResult({
			eventId: event.id,
			userId: blockedRunner,
			startAt: START_AT + 100,
			localDate: "2026-12-06",
			distanceKm: 50,
			pointsKm: 100,
			multiplier: 2,
		});

		const snapshot = await buildLeaderboardSnapshot(env.DB, event, NOW);
		const ind = projectIndividualLeaderboard(snapshot, {
			viewer: { id: activeRunner, role: "member" },
			version: 3,
		});

		// Event total MUST exclude blockedRunner's 999 km (40 + 60 = 100)
		expect(ind.total_km_event).toBe(100);
		expect(ind.rows).toHaveLength(3);
		expect(ind.rows[0]).toMatchObject({
			rank: 1,
			user_id: expiredBlockRunner,
			points_km: 60,
			status: "ok",
		});
		expect(ind.rows[1]).toMatchObject({
			rank: 2,
			user_id: activeRunner,
			points_km: 40,
			status: "ok",
		});
		expect(ind.rows[2]).toEqual({
			rank: null,
			user_id: blockedRunner,
			display_name: "Blocked Cheater",
			avatar_url: null,
			team_id: teamAlpha,
			team: "Đội Alpha",
			points_km: null,
			total_km: null,
			valid_days: null,
			finished: false,
			status: "blocked",
			block_public_reason: "Vi phạm thể lệ giải",
		});
		expect(JSON.stringify(ind)).not.toContain("AirBlade");

		// Team leaderboard & team detail MUST exclude blockedRunner from km, member_count, avg_points_km
		const teamLb = projectTeamLeaderboard(snapshot, {
			sort: "total",
			version: 3,
		});
		expect(teamLb.rows[0]).toMatchObject({
			rank: 1,
			team_id: teamAlpha,
			member_count: 2,
			active_member_count: 2,
			finished_member_count: 1,
			points_km: 100,
			total_km: 95,
			avg_points_km: 50,
		});

		const teamDetail = await queryTeamDetail(env.DB, event, teamAlpha, NOW);
		expect(teamDetail?.team).toMatchObject({
			id: teamAlpha,
			member_count: 2,
			active_member_count: 2,
			points_km: 100,
			total_km: 95,
			avg_points_km: 50,
		});
		expect(teamDetail?.members).toHaveLength(3);
		expect(teamDetail?.members[2]).toMatchObject({
			user_id: blockedRunner,
			points_km: null,
			total_km: null,
			valid_days: null,
			finished: false,
			status: "blocked",
			block_public_reason: "Vi phạm thể lệ giải",
		});

		// Daily leaderboard MUST exclude blockedRunner completely
		const daily = await queryDailyLeaderboard(env.DB, event, "2026-12-06", {
			viewer: { id: activeRunner, role: "member" },
			version: 3,
			nowSec: NOW,
		});
		expect(daily.rows).toHaveLength(1);
		expect(daily.rows[0]?.user_id).toBe(activeRunner);

		// Now switch suspicion.public_display = "hidden" -> blocked row omitted completely
		const hiddenEvent: LeaderboardEventContext = {
			...event,
			rules_json: makeRulesJson({
				suspicion: {
					enabled: true,
					watch_at: 30,
					suspect_at: 60,
					decay_half_life_days: 7,
					action_on_suspect: "flag_only",
					notify_admin: true,
					keep_syncing_when_blocked: true,
					public_display: "hidden",
				},
			}),
		};
		const hiddenSnapshot = await buildLeaderboardSnapshot(
			env.DB,
			hiddenEvent,
			NOW,
		);
		const hiddenInd = projectIndividualLeaderboard(hiddenSnapshot, {
			viewer: { id: activeRunner, role: "member" },
			version: 4,
		});
		const hiddenD1 = await queryIndividualLeaderboardD1(env.DB, hiddenEvent, {
			viewer: { id: activeRunner, role: "member" },
			version: 4,
			nowSec: NOW,
		});
		const hiddenTeamDetail = await queryTeamDetail(
			env.DB,
			hiddenEvent,
			teamAlpha,
			NOW,
		);

		expect(hiddenInd.rows.map((r) => r.user_id)).toEqual([
			expiredBlockRunner,
			activeRunner,
		]);
		expect(hiddenD1).toEqual(hiddenInd);
		expect(hiddenTeamDetail?.members.map((m) => m.user_id)).toEqual([
			expiredBlockRunner,
			activeRunner,
		]);
	});

	it("[BR-25] [BR-27] filters sex = 'F' & recomputes female ranks while leaking ZERO sensitive keys across all responses", async () => {
		const event = await createEvent();
		const team1 = await createTeam({ eventId: event.id, name: "Đội Sáng" });

		const maleTop = await createAthlete({
			displayName: "Nam Top 1",
			sex: "M",
		});
		const femaleFirst = await createAthlete({
			displayName: "Nữ Hạng 1",
			sex: "F",
		});
		const femaleSecond = await createAthlete({
			displayName: "Nữ Hạng 2",
			sex: "F",
		});
		const nullSexRunner = await createAthlete({
			displayName: "Chưa Khai Giới Tính",
			sex: null,
		});

		await seedParticipantAndStats({
			eventId: event.id,
			userId: maleTop,
			teamId: team1,
			pointsKm: 120,
			totalKm: 100,
			validDays: 14,
			finished: true,
			reachedAt: START_AT + 1000,
		});
		await seedParticipantAndStats({
			eventId: event.id,
			userId: femaleFirst,
			teamId: team1,
			pointsKm: 90,
			totalKm: 80,
			validDays: 12,
			finished: true,
			reachedAt: START_AT + 1200,
		});
		await seedParticipantAndStats({
			eventId: event.id,
			userId: femaleSecond,
			teamId: team1,
			pointsKm: 65,
			totalKm: 65,
			validDays: 10,
			finished: true,
			reachedAt: START_AT + 1500,
		});
		await seedParticipantAndStats({
			eventId: event.id,
			userId: nullSexRunner,
			teamId: team1,
			pointsKm: 110,
			totalKm: 110,
			validDays: 13,
			finished: true,
			reachedAt: START_AT + 1100,
		});

		await seedActivityWithResult({
			eventId: event.id,
			userId: femaleFirst,
			startAt: START_AT + 1200,
			localDate: "2026-12-07",
			distanceKm: 12,
			pointsKm: 24,
			multiplier: 2,
		});
		await seedActivityWithResult({
			eventId: event.id,
			userId: maleTop,
			startAt: START_AT + 1000,
			localDate: "2026-12-07",
			distanceKm: 15,
			pointsKm: 30,
			multiplier: 2,
		});

		const snapshot = await buildLeaderboardSnapshot(env.DB, event, NOW);
		const femaleInd = projectIndividualLeaderboard(snapshot, {
			sex: "F",
			viewer: { id: maleTop, role: "member" },
			version: 10,
		});
		const femaleD1 = await queryIndividualLeaderboardD1(env.DB, event, {
			sex: "F",
			viewer: { id: maleTop, role: "member" },
			version: 10,
			nowSec: NOW,
		});
		const teamLb = projectTeamLeaderboard(snapshot, {
			sort: "total",
			version: 10,
		});
		const dailyFemale = await queryDailyLeaderboard(
			env.DB,
			event,
			"2026-12-07",
			{
				sex: "F",
				viewer: { id: maleTop, role: "member" },
				version: 10,
				nowSec: NOW,
			},
		);
		const teamDetail = await queryTeamDetail(env.DB, event, team1, NOW);

		expect(femaleInd).toEqual(femaleD1);
		expect(femaleInd.total_km_event).toBe(385);
		expect(
			femaleInd.rows.map((r) => ({ id: r.user_id, rank: r.rank })),
		).toEqual([
			{ id: femaleFirst, rank: 1 },
			{ id: femaleSecond, rank: 2 },
		]);
		expect(dailyFemale.rows).toHaveLength(1);
		expect(dailyFemale.rows[0]).toMatchObject({
			rank: 1,
			user_id: femaleFirst,
			points_km: 24,
		});

		assertNoSensitiveKeysDeep(femaleInd);
		assertNoSensitiveKeysDeep(femaleD1);
		assertNoSensitiveKeysDeep(teamLb);
		assertNoSensitiveKeysDeep(dailyFemale);
		assertNoSensitiveKeysDeep(teamDetail);
	});

	it("[BR-12] escapes SQL LIKE wildcards (%, _, \\), matches Unicode NFC/NFD Vietnamese case-insensitively, and preserves true rank when searching q", async () => {
		expect(escapeLikePattern("100%_\\test")).toBe("100\\%\\_\\\\test");
		expect(matchesSearchQuery("Đặng Thị Mai", "đa\u0323\u0306ng")).toBe(true);

		const event = await createEvent();
		const r1000 = await createAthlete({ displayName: "1000 Runner", sex: "M" });
		const rAxb = await createAthlete({ displayName: "AXB Runner", sex: "M" });
		const r100Pct = await createAthlete({
			displayName: "100% Runner",
			sex: "F",
		});
		const rAb = await createAthlete({ displayName: "A_B Runner", sex: "F" });
		const rBackslash = await createAthlete({
			displayName: "C\\D Runner",
			sex: "M",
		});
		const rViet = await createAthlete({
			displayName: "Đặng Thị Mai",
			sex: "F",
		});

		await seedParticipantAndStats({
			eventId: event.id,
			userId: r1000,
			pointsKm: 60,
			totalKm: 60,
			validDays: 6,
			reachedAt: START_AT + 100,
		});
		await seedParticipantAndStats({
			eventId: event.id,
			userId: rAxb,
			pointsKm: 50,
			totalKm: 50,
			validDays: 5,
			reachedAt: START_AT + 200,
		});
		await seedParticipantAndStats({
			eventId: event.id,
			userId: r100Pct,
			pointsKm: 40,
			totalKm: 40,
			validDays: 4,
			reachedAt: START_AT + 300,
		});
		await seedParticipantAndStats({
			eventId: event.id,
			userId: rAb,
			pointsKm: 30,
			totalKm: 30,
			validDays: 3,
			reachedAt: START_AT + 400,
		});
		await seedParticipantAndStats({
			eventId: event.id,
			userId: rBackslash,
			pointsKm: 20,
			totalKm: 20,
			validDays: 2,
			reachedAt: START_AT + 500,
		});
		await seedParticipantAndStats({
			eventId: event.id,
			userId: rViet,
			pointsKm: 10,
			totalKm: 10,
			validDays: 1,
			reachedAt: START_AT + 600,
		});

		const snapshot = await buildLeaderboardSnapshot(env.DB, event, NOW);
		const viewer = { id: r1000, role: "member" as const };

		// "100%" matches ONLY "100% Runner" (rank 3 preserved, NOT rank 1!) and NOT "1000 Runner"
		const snapPct = projectIndividualLeaderboard(snapshot, {
			q: "100%",
			viewer,
			version: 1,
		});
		const d1Pct = await queryIndividualLeaderboardD1(env.DB, event, {
			q: "100%",
			viewer,
			version: 1,
			nowSec: NOW,
		});
		expect(snapPct).toEqual(d1Pct);
		expect(snapPct.rows).toHaveLength(1);
		expect(snapPct.rows[0]).toMatchObject({
			user_id: r100Pct,
			display_name: "100% Runner",
			rank: 3,
		});

		// "A_B" matches ONLY "A_B Runner" (rank 4) and NOT "AXB Runner"
		const snapUnderscore = projectIndividualLeaderboard(snapshot, {
			q: "A_B",
			viewer,
			version: 1,
		});
		const d1Underscore = await queryIndividualLeaderboardD1(env.DB, event, {
			q: "A_B",
			viewer,
			version: 1,
			nowSec: NOW,
		});
		expect(snapUnderscore).toEqual(d1Underscore);
		expect(snapUnderscore.rows).toHaveLength(1);
		expect(snapUnderscore.rows[0]).toMatchObject({
			user_id: rAb,
			display_name: "A_B Runner",
			rank: 4,
		});

		// "C\D" matches ONLY "C\D Runner" (rank 5)
		const d1Slash = await queryIndividualLeaderboardD1(env.DB, event, {
			q: "C\\D",
			viewer,
			version: 1,
			nowSec: NOW,
		});
		expect(d1Slash.rows).toHaveLength(1);
		expect(d1Slash.rows[0]).toMatchObject({
			user_id: rBackslash,
			rank: 5,
		});

		// Vietnamese lowercase "đặng" matches "Đặng Thị Mai" (rank 6) in both snapshot & D1
		const snapViet = projectIndividualLeaderboard(snapshot, {
			q: "đặng",
			viewer,
			version: 1,
		});
		const d1Viet = await queryIndividualLeaderboardD1(env.DB, event, {
			q: "đặng",
			viewer,
			version: 1,
			nowSec: NOW,
		});
		expect(snapViet).toEqual(d1Viet);
		expect(snapViet.rows).toHaveLength(1);
		expect(snapViet.rows[0]).toMatchObject({
			user_id: rViet,
			display_name: "Đặng Thị Mai",
			rank: 6,
		});
	});

	it("[BR-15] hides revoked athletes when event is running, and displays them as 'VĐV đã rời #id' when event is finalized", async () => {
		const runningEvent = await createEvent({ status: "running" });
		const teamId = await createTeam({
			eventId: runningEvent.id,
			name: "Đội Bền Bỉ",
		});

		const activeUser = await createAthlete({
			displayName: "Nguyễn Văn A",
			sex: "M",
		});
		const tempRevokedId = await createAthlete({
			displayName: "Temp",
			sex: null,
			status: "revoked",
			stravaAthleteHash: `hmac-revoked-${nextSeq()}`,
		});
		const anonymizedName = `VĐV đã rời #${tempRevokedId}`;
		await env.DB.prepare("UPDATE users SET display_name = ?1 WHERE id = ?2")
			.bind(anonymizedName, tempRevokedId)
			.run();

		await seedParticipantAndStats({
			eventId: runningEvent.id,
			userId: tempRevokedId,
			teamId,
			pointsKm: 150,
			totalKm: 150,
			validDays: 15,
			finished: true,
			reachedAt: START_AT + 500,
		});
		await seedParticipantAndStats({
			eventId: runningEvent.id,
			userId: activeUser,
			teamId,
			pointsKm: 80,
			totalKm: 80,
			validDays: 10,
			finished: false,
			reachedAt: START_AT + 1000,
		});

		const viewer = { id: activeUser, role: "member" as const };

		// 1. Running event: revoked athlete completely excluded from individual, team, team detail, and total_km_event
		const runningSnap = await buildLeaderboardSnapshot(
			env.DB,
			runningEvent,
			NOW,
		);
		const runningInd = projectIndividualLeaderboard(runningSnap, {
			viewer,
			version: 1,
		});
		const runningTeam = projectTeamLeaderboard(runningSnap, {
			sort: "total",
			version: 1,
		});
		const runningDetail = await queryTeamDetail(
			env.DB,
			runningEvent,
			teamId,
			NOW,
		);

		expect(runningInd.total_km_event).toBe(80);
		expect(runningInd.rows).toHaveLength(1);
		expect(runningInd.rows[0]).toMatchObject({
			rank: 1,
			user_id: activeUser,
			points_km: 80,
		});
		expect(runningTeam.rows[0]).toMatchObject({
			member_count: 1,
			points_km: 80,
		});
		expect(runningDetail?.members.map((m) => m.user_id)).toEqual([activeUser]);

		// 2. Finalized event: frozen leaderboard keeps anonymized "VĐV đã rời #id" at rank 1
		const finalizedEvent: LeaderboardEventContext = {
			...runningEvent,
			status: "finalized",
		};
		const finSnap = await buildLeaderboardSnapshot(env.DB, finalizedEvent, NOW);
		const finInd = projectIndividualLeaderboard(finSnap, {
			viewer,
			version: 2,
		});
		const finD1 = await queryIndividualLeaderboardD1(env.DB, finalizedEvent, {
			viewer,
			version: 2,
			nowSec: NOW,
		});
		const finTeam = projectTeamLeaderboard(finSnap, {
			sort: "total",
			version: 2,
		});

		expect(finInd).toEqual(finD1);
		expect(finInd.total_km_event).toBe(230);
		expect(
			finInd.rows.map((r) => ({
				rank: r.rank,
				user_id: r.user_id,
				display_name: r.display_name,
				avatar_url: r.avatar_url,
			})),
		).toEqual([
			{
				rank: 1,
				user_id: tempRevokedId,
				display_name: anonymizedName,
				avatar_url: null,
			},
			{
				rank: 2,
				user_id: activeUser,
				display_name: "Nguyễn Văn A",
				avatar_url: null,
			},
		]);
		expect(finTeam.rows[0]).toMatchObject({
			member_count: 2,
			points_km: 230,
			avg_points_km: 115,
		});
	});

	it("[BR-25] [BR-27] enforces fail-closed leaderboard.visibility = 'self_only' across individual, team, daily, and team detail queries (member vs omitted viewer vs admin)", async () => {
		const event = await createEvent({
			rules: {
				leaderboard: { visibility: "self_only" },
			},
		});

		const adminUser = await createAthlete({
			displayName: "BTC Admin",
			role: "admin",
			sex: "M",
		});
		const rank1User = await createAthlete({
			displayName: "Top 1 Runner",
			sex: "F",
		});
		const rank2Member = await createAthlete({
			displayName: "Member Hạng 2",
			sex: "M",
		});
		const rank3User = await createAthlete({
			displayName: "Top 3 Runner",
			sex: "F",
		});

		const teamAlpha = await createTeam({
			eventId: event.id,
			name: "Đội Alpha",
			captainUserId: rank1User,
		});

		await seedParticipantAndStats({
			eventId: event.id,
			userId: rank1User,
			teamId: teamAlpha,
			pointsKm: 120,
			totalKm: 120,
			validDays: 12,
			reachedAt: START_AT + 100,
		});
		await seedParticipantAndStats({
			eventId: event.id,
			userId: rank2Member,
			teamId: teamAlpha,
			pointsKm: 90,
			totalKm: 90,
			validDays: 9,
			reachedAt: START_AT + 200,
		});
		await seedParticipantAndStats({
			eventId: event.id,
			userId: rank3User,
			pointsKm: 60,
			totalKm: 60,
			validDays: 6,
			reachedAt: START_AT + 300,
		});

		const act1 = 910_000 + nextSeq();
		const act2 = 910_000 + nextSeq();
		await env.DB.batch([
			env.DB.prepare(
				`INSERT INTO activities (id, user_id, sport_type, distance_m, moving_time_s, elapsed_time_s, start_at, has_gps, first_seen_at, fetched_at)
				 VALUES (?1, ?2, 'Run', 15000, 4500, 4600, ?3, 1, ?4, ?4)`,
			).bind(act1, rank1User, START_AT + 50, START_AT + 4650),
			env.DB.prepare(
				`INSERT INTO activity_results (event_id, activity_id, user_id, auto_status, final_status, local_date, distance_km, counted_km, multiplier, points_km, evaluated_at)
				 VALUES (?1, ?2, ?3, 'valid', 'valid', '2026-12-08', 15, 10, 1, 10, ?4)`,
			).bind(event.id, act1, rank1User, NOW),
			env.DB.prepare(
				`INSERT INTO activities (id, user_id, sport_type, distance_m, moving_time_s, elapsed_time_s, start_at, has_gps, first_seen_at, fetched_at)
				 VALUES (?1, ?2, 'Run', 8000, 2400, 2500, ?3, 1, ?4, ?4)`,
			).bind(act2, rank2Member, START_AT + 80, START_AT + 2580),
			env.DB.prepare(
				`INSERT INTO activity_results (event_id, activity_id, user_id, auto_status, final_status, local_date, distance_km, counted_km, multiplier, points_km, evaluated_at)
				 VALUES (?1, ?2, ?3, 'valid', 'valid', '2026-12-08', 8, 8, 1, 8, ?4)`,
			).bind(event.id, act2, rank2Member, NOW),
		]);

		const snapshot = await buildLeaderboardSnapshot(env.DB, event, NOW);

		// Member sees ONLY their own row with true rank = 2 + full event total (270 km)
		const memberView = projectIndividualLeaderboard(snapshot, {
			viewer: { id: rank2Member, role: "member" },
			version: 5,
		});
		const memberD1 = await queryIndividualLeaderboardD1(env.DB, event, {
			viewer: { id: rank2Member, role: "member" },
			version: 5,
			nowSec: NOW,
		});
		expect(memberView).toEqual(memberD1);
		expect(memberView.visibility).toBe("self_only");
		expect(memberView.total_km_event).toBe(270);
		expect(memberView.rows).toHaveLength(1);
		expect(memberView.rows[0]).toMatchObject({
			rank: 2,
			user_id: rank2Member,
			points_km: 90,
		});

		// Member probing ?sex=F (when member is 'M') cannot leak female athletes' rows
		const memberProbeFemale = projectIndividualLeaderboard(snapshot, {
			sex: "F",
			viewer: { id: rank2Member, role: "member" },
			version: 5,
		});
		expect(memberProbeFemale.rows).toEqual([]);
		expect(memberProbeFemale.total_km_event).toBe(270);

		// Team leaderboard under self_only: member & omitted viewer get rows=[], admin sees teams
		expect(
			projectTeamLeaderboard(snapshot, {
				viewer: { id: rank2Member, role: "member" },
				version: 5,
			}).rows,
		).toEqual([]);
		expect(projectTeamLeaderboard(snapshot, { version: 5 }).rows).toEqual([]);
		expect(
			(
				await queryTeamLeaderboardD1(env.DB, event, {
					viewer: { id: rank2Member, role: "member" },
					version: 5,
					nowSec: NOW,
				})
			).rows,
		).toEqual([]);
		expect(
			projectTeamLeaderboard(snapshot, {
				viewer: { id: adminUser, role: "admin" },
				version: 5,
			}).rows,
		).toHaveLength(1);

		// Daily leaderboard under self_only: member sees own row (rank 2), omitted viewer gets [], admin sees all (with counted_km = 10, BR-10)
		const dailyMember = await queryDailyLeaderboard(
			env.DB,
			event,
			"2026-12-08",
			{
				viewer: { id: rank2Member, role: "member" },
				nowSec: NOW,
			},
		);
		expect(dailyMember.rows).toHaveLength(1);
		expect(dailyMember.rows[0]).toMatchObject({
			rank: 2,
			user_id: rank2Member,
			points_km: 8,
			total_km: 8,
		});
		const dailyOmitted = await queryDailyLeaderboard(
			env.DB,
			event,
			"2026-12-08",
			{ nowSec: NOW },
		);
		expect(dailyOmitted.rows).toEqual([]);
		const dailyAdmin = await queryDailyLeaderboard(
			env.DB,
			event,
			"2026-12-08",
			{
				viewer: { id: adminUser, role: "admin" },
				nowSec: NOW,
			},
		);
		expect(dailyAdmin.rows).toHaveLength(2);
		expect(dailyAdmin.rows[0]?.total_km).toBe(10);

		// Team detail under self_only: member sees only self & masked team totals (0), omitted viewer sees [], admin sees all
		const detailMember = await queryTeamDetail(env.DB, event, teamAlpha, {
			viewer: { id: rank2Member, role: "member" },
			nowSec: NOW,
		});
		expect(detailMember?.members).toHaveLength(1);
		expect(detailMember?.members[0]?.user_id).toBe(rank2Member);
		expect(detailMember?.team.points_km).toBe(0);

		const detailOmitted = await queryTeamDetail(env.DB, event, teamAlpha, NOW);
		expect(detailOmitted?.members).toEqual([]);
		expect(detailOmitted?.team.points_km).toBe(0);

		const detailAdmin = await queryTeamDetail(env.DB, event, teamAlpha, {
			viewer: { id: adminUser, role: "admin" },
			nowSec: NOW,
		});
		expect(detailAdmin?.members).toHaveLength(2);
		expect(detailAdmin?.team.points_km).toBe(210);

		// Admin sees all 3 individual rows
		const adminView = projectIndividualLeaderboard(snapshot, {
			viewer: { id: adminUser, role: "admin" },
			version: 5,
		});
		expect(adminView.rows).toHaveLength(3);
		expect(adminView.rows.map((r) => r.user_id)).toEqual([
			rank1User,
			rank2Member,
			rank3User,
		]);
	});

	it("[BR-13] ranks team leaderboard by sort = 'total' vs sort = 'avg' with tie-breaking, and returns null on cross-event teamId in queryTeamDetail", async () => {
		const eventA = await createEvent({ slug: `team-ev-a-${nextSeq()}` });
		const eventB = await createEvent({ slug: `team-ev-b-${nextSeq()}` });

		// Team 1: 4 members, 100 points_km total -> avg = 25
		const teamBig = await createTeam({ eventId: eventA.id, name: "Đội Đông" });
		// Team 2: 2 members, 80 points_km total -> avg = 40
		const teamElite = await createTeam({
			eventId: eventA.id,
			name: "Đội Tinh Nhuệ",
		});
		// Team 3: 0 members -> points = 0, avg = 0
		const teamEmpty = await createTeam({
			eventId: eventA.id,
			name: "Đội Mới Lập",
		});
		// Team belonging to eventB
		const otherEventTeam = await createTeam({
			eventId: eventB.id,
			name: "Đội Giải Khác",
		});

		for (let i = 0; i < 4; i++) {
			const uid = await createAthlete({ displayName: `Big ${i}`, sex: "M" });
			await seedParticipantAndStats({
				eventId: eventA.id,
				userId: uid,
				teamId: teamBig,
				pointsKm: 25,
				totalKm: 25,
				validDays: 3,
				validActivities: i === 3 ? 0 : 3,
				reachedAt: START_AT + 100 + i,
			});
		}
		for (let i = 0; i < 2; i++) {
			const uid = await createAthlete({ displayName: `Elite ${i}`, sex: "F" });
			await seedParticipantAndStats({
				eventId: eventA.id,
				userId: uid,
				teamId: teamElite,
				pointsKm: 40,
				totalKm: 40,
				validDays: 5,
				reachedAt: START_AT + 200 + i,
			});
		}

		const snapshot = await buildLeaderboardSnapshot(env.DB, eventA, NOW);

		const byTotal = projectTeamLeaderboard(snapshot, {
			sort: "total",
			version: 2,
		});
		const byTotalD1 = await queryTeamLeaderboardD1(env.DB, eventA, {
			sort: "total",
			version: 2,
			nowSec: NOW,
		});
		expect(byTotal).toEqual(byTotalD1);
		expect(
			byTotal.rows.map((r) => ({
				team_id: r.team_id,
				rank: r.rank,
				points_km: r.points_km,
				avg_points_km: r.avg_points_km,
				member_count: r.member_count,
				active_member_count: r.active_member_count,
			})),
		).toEqual([
			{
				team_id: teamBig,
				rank: 1,
				points_km: 100,
				avg_points_km: 25,
				member_count: 4,
				active_member_count: 3,
			},
			{
				team_id: teamElite,
				rank: 2,
				points_km: 80,
				avg_points_km: 40,
				member_count: 2,
				active_member_count: 2,
			},
			{
				team_id: teamEmpty,
				rank: 3,
				points_km: 0,
				avg_points_km: 0,
				member_count: 0,
				active_member_count: 0,
			},
		]);

		const byAvg = projectTeamLeaderboard(snapshot, {
			sort: "avg",
			version: 2,
		});
		expect(
			byAvg.rows.map((r) => ({ team_id: r.team_id, rank: r.rank })),
		).toEqual([
			{ team_id: teamElite, rank: 1 },
			{ team_id: teamBig, rank: 2 },
			{ team_id: teamEmpty, rank: 3 },
		]);

		// Cross-event teamId and non-existent teamId MUST return null (404 in T3.6)
		expect(
			await queryTeamDetail(env.DB, eventA, otherEventTeam, NOW),
		).toBeNull();
		expect(await queryTeamDetail(env.DB, eventA, 999_999, NOW)).toBeNull();
	});

	it("[BR-12] aggregates daily leaderboard strictly by local_date and final_status = 'valid', ignoring rejected/review/duplicate/deleted and other dates", async () => {
		const event = await createEvent();
		const team1 = await createTeam({ eventId: event.id, name: "Đội 1" });

		const uMultiRun = await createAthlete({
			displayName: "Runner Hai Buổi",
			sex: "M",
		});
		const uEarlyTie = await createAthlete({
			displayName: "Runner Chạy Sớm",
			sex: "F",
		});
		const uLateTie = await createAthlete({
			displayName: "Runner Chạy Muộn",
			sex: "M",
		});
		const uOnlyRejected = await createAthlete({
			displayName: "Runner Bị Loại",
			sex: "M",
		});

		for (const uid of [uMultiRun, uEarlyTie, uLateTie, uOnlyRejected]) {
			await seedParticipantAndStats({
				eventId: event.id,
				userId: uid,
				teamId: team1,
				pointsKm: 20,
				totalKm: 20,
				validDays: 2,
				reachedAt: START_AT + 100,
			});
		}

		// uMultiRun: 2 valid runs on 2026-12-08 (6 + 9 = 15 points_km) + 1 review + 1 other date
		await seedActivityWithResult({
			eventId: event.id,
			userId: uMultiRun,
			startAt: START_AT + 3600,
			localDate: "2026-12-08",
			distanceKm: 6,
			pointsKm: 6,
			finalStatus: "valid",
		});
		await seedActivityWithResult({
			eventId: event.id,
			userId: uMultiRun,
			startAt: START_AT + 20_000,
			localDate: "2026-12-08",
			distanceKm: 9,
			pointsKm: 9,
			finalStatus: "valid",
		});
		await seedActivityWithResult({
			eventId: event.id,
			userId: uMultiRun,
			startAt: START_AT + 25_000,
			localDate: "2026-12-08",
			distanceKm: 20,
			pointsKm: 0,
			autoStatus: "review",
			finalStatus: "review",
		});
		await seedActivityWithResult({
			eventId: event.id,
			userId: uMultiRun,
			startAt: START_AT + 90_000,
			localDate: "2026-12-09",
			distanceKm: 12,
			pointsKm: 12,
			finalStatus: "valid",
		});

		// uEarlyTie vs uLateTie: both 10 points_km & 10 total_km on 2026-12-08, uEarlyTie started earlier
		await seedActivityWithResult({
			eventId: event.id,
			userId: uLateTie,
			startAt: START_AT + 7200,
			localDate: "2026-12-08",
			distanceKm: 10,
			pointsKm: 10,
			finalStatus: "valid",
		});
		await seedActivityWithResult({
			eventId: event.id,
			userId: uEarlyTie,
			startAt: START_AT + 1800,
			localDate: "2026-12-08",
			distanceKm: 10,
			pointsKm: 10,
			finalStatus: "valid",
		});

		// uOnlyRejected: rejected, duplicate, and soft-deleted valid run on 2026-12-08 -> must not appear
		await seedActivityWithResult({
			eventId: event.id,
			userId: uOnlyRejected,
			startAt: START_AT + 1000,
			localDate: "2026-12-08",
			distanceKm: 15,
			pointsKm: 0,
			autoStatus: "rejected",
			finalStatus: "rejected",
		});
		await seedActivityWithResult({
			eventId: event.id,
			userId: uOnlyRejected,
			startAt: START_AT + 1200,
			localDate: "2026-12-08",
			distanceKm: 8,
			pointsKm: 0,
			autoStatus: "duplicate",
			finalStatus: "duplicate",
		});
		await seedActivityWithResult({
			eventId: event.id,
			userId: uOnlyRejected,
			startAt: START_AT + 1500,
			localDate: "2026-12-08",
			distanceKm: 10,
			pointsKm: 10,
			finalStatus: "valid",
			deletedAt: NOW - 60,
		});

		const daily = await queryDailyLeaderboard(env.DB, event, "2026-12-08", {
			viewer: { id: uMultiRun, role: "member" },
			version: 9,
			nowSec: NOW,
		});

		expect(daily.date).toBe("2026-12-08");
		expect(daily.rows).toEqual([
			{
				rank: 1,
				user_id: uMultiRun,
				display_name: "Runner Hai Buổi",
				avatar_url: null,
				team_id: team1,
				team: "Đội 1",
				points_km: 15,
				total_km: 15,
				activities_count: 2,
			},
			{
				rank: 2,
				user_id: uEarlyTie,
				display_name: "Runner Chạy Sớm",
				avatar_url: null,
				team_id: team1,
				team: "Đội 1",
				points_km: 10,
				total_km: 10,
				activities_count: 1,
			},
			{
				rank: 3,
				user_id: uLateTie,
				display_name: "Runner Chạy Muộn",
				avatar_url: null,
				team_id: team1,
				team: "Đội 1",
				points_km: 10,
				total_km: 10,
				activities_count: 1,
			},
		]);
	});

	it("[BR-12] [BR-13] verifies EXPLAIN QUERY PLAN uses idx_stats_rank & idx_results_event_date (no full scan) and measures exact D1 rows_read for 100 athletes", async () => {
		const event = await createEvent({ slug: `perf-100-athletes-${nextSeq()}` });
		const teamIds: number[] = [];
		for (let t = 1; t <= 4; t++) {
			teamIds.push(
				await createTeam({ eventId: event.id, name: `Đội Tốc Độ ${t}` }),
			);
		}

		// Seed 100 athletes across 4 teams, with 300 activities/results across 3 dates (100 on target date 2026-12-10, 200 on other dates)
		const userIds: number[] = [];
		for (let i = 0; i < 100; i++) {
			const uid = await createAthlete({
				displayName: `VĐV CLB #${i + 1}`,
				sex: i % 2 === 0 ? "M" : "F",
			});
			userIds.push(uid);
		}

		// Batch insert participants + stats + 3 days of activities/results in chunks (staying well within D1 100 bind vars/stmt)
		const batchStmts: D1PreparedStatement[] = [];
		for (let i = 0; i < 100; i++) {
			const uid = userIds[i] ?? 0;
			const teamId = teamIds[i % 4] ?? null;
			const km = 20 + (i % 35) + (i % 3) * 0.5;

			batchStmts.push(
				env.DB.prepare(
					"INSERT INTO event_participants (event_id, user_id, team_id, joined_at) VALUES (?1, ?2, ?3, ?4)",
				).bind(event.id, uid, teamId, START_AT),
				env.DB.prepare(
					`INSERT INTO user_event_stats (
						event_id, user_id, team_id, total_km, points_km, valid_days, valid_activities, finished, blocked, reached_at, updated_at
					) VALUES (?1, ?2, ?3, ?4, ?5, ?6, 3, ?7, 0, ?8, ?9)`,
				).bind(
					event.id,
					uid,
					teamId,
					km,
					km * 1.2,
					3 + (i % 10),
					km >= 60 ? 1 : 0,
					START_AT + 1000 + i * 60,
					NOW,
				),
			);

			const dates = ["2026-12-09", "2026-12-10", "2026-12-11"] as const;
			for (let dIdx = 0; dIdx < dates.length; dIdx++) {
				const actId = 900_000 + nextSeq();
				const localDate = dates[dIdx] ?? "2026-12-10";
				const startAt = START_AT + dIdx * 86_400 + i * 30;
				const runKm = 5 + (i % 10);
				batchStmts.push(
					env.DB.prepare(
						`INSERT INTO activities (
							id, user_id, sport_type, distance_m, moving_time_s, elapsed_time_s, start_at, has_gps, first_seen_at, fetched_at
						) VALUES (?1, ?2, 'Run', ?3, 2400, 2500, ?4, 1, ?5, ?5)`,
					).bind(actId, uid, runKm * 1000, startAt, startAt + 2500),
					env.DB.prepare(
						`INSERT INTO activity_results (
							event_id, activity_id, user_id, auto_status, final_status, local_date, distance_km, counted_km, multiplier, points_km, evaluated_at
						) VALUES (?1, ?2, ?3, 'valid', 'valid', ?4, ?5, ?5, 1, ?5, ?6)`,
					).bind(event.id, actId, uid, localDate, runKm, NOW),
				);
			}
		}
		await env.DB.batch(batchStmts);

		// 1. EXPLAIN QUERY PLAN for Individual Leaderboard
		const indPlanRes = await env.DB.prepare(
			`EXPLAIN QUERY PLAN ${INDIVIDUAL_LEADERBOARD_SQL}`,
		)
			.bind(event.id, NOW, 0, null, null, "%VĐV%", 0, null)
			.all<{ detail: string }>();
		const indPlanDetails = indPlanRes.results.map((r) => r.detail);
		const indPlanText = indPlanDetails.join(" | ");

		expect(indPlanText).toContain("idx_stats_rank");
		expect(indPlanText).not.toMatch(/SCAN (ues|user_event_stats)\b/i);

		// 2. EXPLAIN QUERY PLAN for Daily Leaderboard
		const dailyPlanRes = await env.DB.prepare(
			`EXPLAIN QUERY PLAN ${DAILY_LEADERBOARD_SQL}`,
		)
			.bind(event.id, "2026-12-10", 0, NOW, null, null, null, null)
			.all<{ detail: string }>();
		const dailyPlanDetails = dailyPlanRes.results.map((r) => r.detail);
		const dailyPlanText = dailyPlanDetails.join(" | ");

		expect(dailyPlanText).toContain("idx_results_event_date");
		expect(dailyPlanText).not.toMatch(/SCAN (ar|activity_results)\b/i);

		// 3. Measure exact D1 rows_read for 100-athlete snapshot build & daily query
		const snapshot = await buildLeaderboardSnapshot(env.DB, event, NOW);
		expect(snapshot.individuals).toHaveLength(100);
		expect(snapshot.teams).toHaveLength(4);

		let individualD1RowsRead = 0;
		const indD1 = await queryIndividualLeaderboardD1(env.DB, event, {
			viewer: { id: userIds[0] ?? 1, role: "member" },
			version: 1,
			nowSec: NOW,
			onQueryMeta: ({ rowsRead }) => {
				individualD1RowsRead = rowsRead;
			},
		});
		expect(indD1.rows).toHaveLength(100);

		let dailyRowsRead = 0;
		const daily = await queryDailyLeaderboard(env.DB, event, "2026-12-10", {
			viewer: { id: userIds[0] ?? 1, role: "member" },
			version: 1,
			nowSec: NOW,
			onQueryMeta: ({ rowsRead }) => {
				dailyRowsRead = rowsRead;
			},
		});
		expect(daily.rows).toHaveLength(100);

		console.info(
			JSON.stringify({
				benchmark: "100_athletes_d1_leaderboard",
				individual_plan: indPlanDetails,
				daily_plan: dailyPlanDetails,
				snapshot_rows_read: snapshot.rows_read,
				individual_d1_rows_read: individualD1RowsRead,
				daily_rows_read: dailyRowsRead,
			}),
		);

		expect(snapshot.rows_read).toBeGreaterThan(0);
		expect(snapshot.rows_read).toBeLessThanOrEqual(1250);
		expect(individualD1RowsRead).toBe(704);
		expect(dailyRowsRead).toBeGreaterThan(0);
		expect(dailyRowsRead).toBeLessThanOrEqual(1015);

		// Add 200 extra activity_results on OTHER dates and verify dailyRowsRead on 2026-12-10 increases by ZERO rows!
		const extraStmts: D1PreparedStatement[] = [];
		for (let i = 0; i < 100; i++) {
			const uid = userIds[i] ?? 0;
			for (const otherDate of ["2026-12-12", "2026-12-13"] as const) {
				const actId = 950_000 + nextSeq();
				const startAt = START_AT + 400_000 + nextSeq() * 10;
				extraStmts.push(
					env.DB.prepare(
						`INSERT INTO activities (
							id, user_id, sport_type, distance_m, moving_time_s, elapsed_time_s, start_at, has_gps, first_seen_at, fetched_at
						) VALUES (?1, ?2, 'Run', 8000, 2400, 2500, ?3, 1, ?4, ?4)`,
					).bind(actId, uid, startAt, startAt + 2500),
					env.DB.prepare(
						`INSERT INTO activity_results (
							event_id, activity_id, user_id, auto_status, final_status, local_date, distance_km, counted_km, multiplier, points_km, evaluated_at
						) VALUES (?1, ?2, ?3, 'valid', 'valid', ?4, 8, 8, 1, 8, ?5)`,
					).bind(event.id, actId, uid, otherDate, NOW),
				);
			}
		}
		await env.DB.batch(extraStmts);

		let dailyRowsReadAfterMoreDates = 0;
		await queryDailyLeaderboard(env.DB, event, "2026-12-10", {
			viewer: { id: userIds[0] ?? 1, role: "member" },
			version: 1,
			nowSec: NOW,
			onQueryMeta: ({ rowsRead }) => {
				dailyRowsReadAfterMoreDates = rowsRead;
			},
		});
		expect(dailyRowsReadAfterMoreDates).toBe(dailyRowsRead);
	});

	it("[BR-15] [BR-19] masks active individual & team BXH immediately on global user_blocks (even when ues.blocked = 0) and ignores post-finalize blocks on finalized events", async () => {
		const runningEvent = await createEvent({ status: "running" });
		const finalizedEvent = await createEvent({ status: "finalized" });

		const runningTeam = await createTeam({
			eventId: runningEvent.id,
			name: "Đội Đang Chạy",
		});
		const finalizedTeam = await createTeam({
			eventId: finalizedEvent.id,
			name: "Đội Đã Chốt",
		});

		const adminId = await createAthlete({
			displayName: "Admin Toàn Cục",
			role: "admin",
		});
		const globalBlockedUser = await createAthlete({
			displayName: "VĐV Bị Chặn Global",
			sex: "M",
		});
		const cleanUser = await createAthlete({
			displayName: "VĐV Hợp Lệ",
			sex: "M",
		});

		for (const [ev, teamId] of [
			[runningEvent, runningTeam],
			[finalizedEvent, finalizedTeam],
		] as const) {
			await seedParticipantAndStats({
				eventId: ev.id,
				userId: globalBlockedUser,
				teamId,
				pointsKm: 120,
				totalKm: 120,
				validDays: 12,
				finished: true,
				blocked: false,
				reachedAt: START_AT + 100,
			});
			await seedParticipantAndStats({
				eventId: ev.id,
				userId: cleanUser,
				teamId,
				pointsKm: 75,
				totalKm: 75,
				validDays: 8,
				finished: true,
				blocked: false,
				reachedAt: START_AT + 200,
			});
		}

		// Chèn bản ghi chặn global (event_id IS NULL) trong khi ues.blocked ở cả 2 sự kiện vẫn đang = 0
		await env.DB.prepare(
			`INSERT INTO user_blocks (
				user_id, event_id, status, reason_code, reason_public, reason_internal, blocked_by, blocked_at
			) VALUES (?1, NULL, 'active', 'SHARED_ACCOUNT', 'Đình chỉ toàn CLB', 'Ghi chú nội bộ mật không được lộ', ?2, ?3)`,
		)
			.bind(globalBlockedUser, adminId, NOW - 60)
			.run();

		const viewer = { id: cleanUser, role: "member" as const };

		// 1) Giải đang hoạt động (BR-19): ẩn điểm & hạ xuống cuối ngay lập tức ở cả cá nhân, lọc giới tính, lẫn đồng đội
		const runSnap = await buildLeaderboardSnapshot(env.DB, runningEvent, NOW);
		const runInd = projectIndividualLeaderboard(runSnap, {
			viewer,
			version: 1,
		});
		const runIndD1 = await queryIndividualLeaderboardD1(env.DB, runningEvent, {
			viewer,
			version: 1,
			nowSec: NOW,
		});
		const runMaleD1 = await queryIndividualLeaderboardD1(env.DB, runningEvent, {
			sex: "M",
			viewer,
			version: 1,
			nowSec: NOW,
		});
		const runTeamSnap = projectTeamLeaderboard(runSnap, {
			sort: "total",
			version: 1,
		});
		const runTeamD1 = await queryTeamLeaderboardD1(env.DB, runningEvent, {
			sort: "total",
			version: 1,
			nowSec: NOW,
		});

		expect(runInd).toEqual(runIndD1);
		expect(runInd).toEqual(runMaleD1);
		expect(runInd.total_km_event).toBe(75);
		expect(runInd.rows).toHaveLength(2);
		expect(runInd.rows[0]).toMatchObject({
			rank: 1,
			user_id: cleanUser,
			points_km: 75,
			status: "ok",
		});
		expect(runInd.rows[1]).toMatchObject({
			rank: null,
			user_id: globalBlockedUser,
			points_km: null,
			total_km: null,
			valid_days: null,
			finished: false,
			status: "blocked",
			block_public_reason: "Đình chỉ toàn CLB",
		});
		expect(JSON.stringify(runInd)).not.toContain("Ghi chú nội bộ mật");

		expect(runTeamSnap).toEqual(runTeamD1);
		expect(runTeamD1.total_km_event).toBe(75);
		expect(runTeamSnap.rows[0]).toMatchObject({
			team_id: runningTeam,
			member_count: 1,
			active_member_count: 1,
			finished_member_count: 1,
			points_km: 75,
			total_km: 75,
			avg_points_km: 75,
		});

		// 2) Giải đã chốt (BR-15): đóng băng theo ues.blocked = 0 lúc chốt, bỏ qua hoàn toàn user_blocks phát sinh sau
		const finSnap = await buildLeaderboardSnapshot(env.DB, finalizedEvent, NOW);
		const finInd = projectIndividualLeaderboard(finSnap, {
			viewer,
			version: 2,
		});
		const finIndD1 = await queryIndividualLeaderboardD1(
			env.DB,
			finalizedEvent,
			{
				viewer,
				version: 2,
				nowSec: NOW,
			},
		);
		const finMaleD1 = await queryIndividualLeaderboardD1(
			env.DB,
			finalizedEvent,
			{
				sex: "M",
				viewer,
				version: 2,
				nowSec: NOW,
			},
		);
		const finTeamSnap = projectTeamLeaderboard(finSnap, {
			sort: "total",
			version: 2,
		});
		const finTeamD1 = await queryTeamLeaderboardD1(env.DB, finalizedEvent, {
			sort: "total",
			version: 2,
			nowSec: NOW,
		});

		expect(finInd).toEqual(finIndD1);
		expect(finInd).toEqual(finMaleD1);
		expect(finInd.total_km_event).toBe(195);
		expect(
			finInd.rows.map((r) => [r.user_id, r.rank, r.points_km, r.status]),
		).toEqual([
			[globalBlockedUser, 1, 120, "ok"],
			[cleanUser, 2, 75, "ok"],
		]);

		expect(finTeamSnap).toEqual(finTeamD1);
		expect(finTeamD1.total_km_event).toBe(195);
		expect(finTeamSnap.rows[0]).toMatchObject({
			team_id: finalizedTeam,
			member_count: 2,
			points_km: 195,
			total_km: 195,
			avg_points_km: 97.5,
		});
	});
});
