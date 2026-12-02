import { env, runDurableObjectAlarm } from "cloudflare:test";
import {
	individualRowSchema,
	teamRowSchema,
	wsHelloMessageSchema,
	wsLeaderboardMessageSchema,
	wsServerMessageSchema,
	wsTeamLeaderboardMessageSchema,
} from "@shared/leaderboard";
import { CONSENT_VERSION } from "@shared/me";
import { DEFAULT_RULES, type Rules } from "@shared/rules";
import { generateSignedCookie } from "hono/cookie";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { prepareUpsertActivity } from "../src/activities/repo";
import { encrypt } from "../src/auth/crypto";
import {
	createSession,
	SESSION_COOKIE_NAME,
	type UserRole,
} from "../src/auth/session";
import { type Env, resetEnvValidationCacheForTests } from "../src/env";
import { createApp } from "../src/index";
import { evaluateUserAllEvents } from "../src/scoring/evaluate-user";
import { notifyLeaderboard } from "../src/services/notify-leaderboard";
import { STRAVA_API_BASE } from "../src/strava/client";
import { mapActivity } from "../src/strava/mapper";
import { processWebhookEvent } from "../src/webhooks/process";
import {
	WATCH_RUN_DETAIL,
	WATCH_RUN_POLYLINE,
} from "./fixtures/strava-activities";
import { GENUINE_RUNNER_STREAM } from "./fixtures/strava-streams";
import {
	atOrThrow,
	cleanupRealtimeRoomsAndSockets,
	getRoomStub as getTrackedRoomStub,
	openLiveWebSocket as openSharedLiveWebSocket,
} from "./helpers/realtime-ws";

const APP_ORIGIN = "https://race.tenclb.vn";
const SUBSCRIPTION_ID = 120_475;
const WEBHOOK_SECRET = "rt2c_webhook_secret_token_2026";
// 2026-12-01 00:00:00 +07:00 -> 2026-12-31 23:59:59 +07:00
const START_AT = 1_796_058_000;
const END_AT = 1_798_736_399;
// 2026-12-05T20:26:40Z (2026-12-06 03:26:40 +07:00)
const NOW = 1_796_500_000;

const FORBIDDEN_MEMBER_KEYS = [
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
	"blocked_by",
	"blocked_reason",
	"rules_json",
] as const;

let seq = 96_000_000;
function nextSeq(): number {
	seq += 1;
	return seq;
}

const activeClientSockets: WebSocket[] = [];
const activeRoomEventIds = new Set<number>();

function getRoomStub(eventId: number) {
	return getTrackedRoomStub(eventId, activeRoomEventIds);
}

function buildTestEnv(overrides: Partial<Env> = {}): Env {
	return {
		...env,
		APP_URL: APP_ORIGIN,
		STRAVA_SUBSCRIPTION_ID: SUBSCRIPTION_ID,
		STRAVA_WEBHOOK_PATH_SECRET: WEBHOOK_SECRET,
		...overrides,
	};
}

function assertNoForbiddenKeys(value: unknown): void {
	if (typeof value !== "object" || value === null) {
		return;
	}
	if (Array.isArray(value)) {
		for (const item of value) {
			assertNoForbiddenKeys(item);
		}
		return;
	}
	for (const [key, nested] of Object.entries(value)) {
		expect(FORBIDDEN_MEMBER_KEYS).not.toContain(key);
		assertNoForbiddenKeys(nested);
	}
}

async function seedUser(opts: {
	displayName: string;
	sex?: "M" | "F";
	role?: UserRole;
}): Promise<{ userId: number; athleteId: number }> {
	const athleteId = nextSeq();
	const avatarSeed = nextSeq();
	const row = await env.DB.prepare(
		`INSERT INTO users (
			strava_athlete_id, display_name, avatar_url, sex, role, status, consent_at, consent_version
		) VALUES (?1, ?2, ?3, ?4, ?5, 'active', ?6, ?7)
		RETURNING id`,
	)
		.bind(
			athleteId,
			opts.displayName,
			`https://dgalywyr863hv.cloudfront.net/avatar-${avatarSeed}.jpg`,
			opts.sex ?? "M",
			opts.role ?? "member",
			START_AT,
			CONSENT_VERSION,
		)
		.first<{ id: number }>();

	if (!row) {
		throw new Error("Failed to insert user");
	}
	return { userId: row.id, athleteId };
}

async function seedEncryptedStravaToken(
	userId: number,
	plainAccessToken: string,
	plainRefreshToken: string,
): Promise<void> {
	const [accessEnc, refreshEnc] = await Promise.all([
		encrypt(plainAccessToken, env.TOKEN_ENC_KEY),
		encrypt(plainRefreshToken, env.TOKEN_ENC_KEY),
	]);

	await env.DB.prepare(
		`INSERT INTO strava_tokens (
			user_id, access_token_enc, refresh_token_enc, expires_at, scope, updated_at
		) VALUES (?1, ?2, ?3, ?4, 'read,activity:read_all', ?5)`,
	)
		.bind(userId, accessEnc, refreshEnc, NOW + 7_200, NOW)
		.run();
}

async function createSignedSessionCookie(
	userId: number,
	sessionSecret: string,
): Promise<string> {
	const sessionNow = Math.max(NOW, Math.floor(Date.now() / 1000));
	const session = await createSession(env.DB, userId, sessionNow);
	const rawSetCookie = await generateSignedCookie(
		SESSION_COOKIE_NAME,
		session.id,
		sessionSecret,
	);
	const cookiePair = rawSetCookie.split(";")[0];
	if (!cookiePair) {
		throw new Error("Failed to serialize signed session cookie");
	}
	return cookiePair;
}

async function seedRunningEvent(opts?: {
	visibility?: "members" | "self_only";
}): Promise<{
	eventId: number;
	slug: string;
	team1Id: number;
	team2Id: number;
}> {
	const suffix = nextSeq();
	const slug = `rt-2clients-${suffix}`;
	const rules: Rules = structuredClone(DEFAULT_RULES);
	rules.anti_cheat.fetch_streams = "always";
	if (opts?.visibility !== undefined) {
		rules.leaderboard.visibility = opts.visibility;
	}

	const eventRow = await env.DB.prepare(
		`INSERT INTO events (
			slug, name, timezone, registration_open_at, start_at, end_at, team_lock_at,
			has_teams, status, published, rules_json
		) VALUES (?1, ?2, 'Asia/Ho_Chi_Minh', ?3, ?4, ?5, ?6, 1, 'running', 1, ?7)
		RETURNING id`,
	)
		.bind(
			slug,
			`Giải Real-time ${slug}`,
			START_AT - 86_400,
			START_AT,
			END_AT,
			END_AT - 86_400,
			JSON.stringify(rules),
		)
		.first<{ id: number }>();

	if (!eventRow) {
		throw new Error("Failed to seed running event");
	}

	const [team1Res, team2Res] = await env.DB.batch<{ id: number }>([
		env.DB.prepare(
			"INSERT INTO teams (event_id, name) VALUES (?1, 'Đội 1') RETURNING id",
		).bind(eventRow.id),
		env.DB.prepare(
			"INSERT INTO teams (event_id, name) VALUES (?1, 'Đội 2') RETURNING id",
		).bind(eventRow.id),
	]);

	const team1Row = team1Res?.results[0];
	const team2Row = team2Res?.results[0];
	if (!team1Row || !team2Row) {
		throw new Error("Failed to seed event teams");
	}

	return {
		eventId: eventRow.id,
		slug,
		team1Id: team1Row.id,
		team2Id: team2Row.id,
	};
}

function build10KmStravaActivityPayload(params: {
	activityId: number;
	athleteId: number;
	distanceMeters?: number;
	startDateUtc?: string;
	startDateLocal?: string;
}) {
	const distanceMeters = params.distanceMeters ?? 10_000;
	const kmCount = Math.max(1, Math.round(distanceMeters / 1_000));
	const movingTimeSec = kmCount * 300;
	const elapsedTimeSec = kmCount * 305;

	// Mặc định: Thứ Bảy 2026-12-05 06:00:00 +07:00 (2026-12-04T23:00:00Z) -> hệ số nhân = 1.0
	const startDateUtc = params.startDateUtc ?? "2026-12-04T23:00:00Z";
	const startDateLocal = params.startDateLocal ?? "2026-12-05T06:00:00Z";

	return {
		...WATCH_RUN_DETAIL,
		id: params.activityId,
		athlete: { id: params.athleteId, resource_state: 1 },
		name: "Chạy 10 km bí mật không được lộ qua WS",
		distance: distanceMeters,
		moving_time: movingTimeSec,
		elapsed_time: elapsedTimeSec,
		type: "Run",
		sport_type: "Run",
		start_date: startDateUtc,
		start_date_local: startDateLocal,
		utc_offset: 25_200,
		average_speed: 3.333,
		max_speed: 4.15,
		average_cadence: 87,
		has_heartrate: true,
		average_heartrate: 152,
		max_heartrate: 171,
		trainer: false,
		manual: false,
		private: false,
		visibility: "everyone",
		flagged: false,
		gear_id: "g1582910",
		device_name: "Garmin Forerunner 265",
		map: {
			id: `a${params.activityId}`,
			summary_polyline: `${WATCH_RUN_POLYLINE}_${params.activityId}`,
			resource_state: 3,
		},
		splits_metric: Array.from({ length: kmCount }, (_, idx) => ({
			distance: 1_000,
			moving_time: 300,
			elapsed_time: 305,
			elevation_difference: 1.0,
			split: idx + 1,
			average_speed: 3.333,
			average_heartrate: 150 + (idx % 5),
			pace_zone: 2,
		})),
	};
}

async function seedPreExistingValidRun(params: {
	userId: number;
	athleteId: number;
	distanceMeters: number;
	startDateUtc: string;
	startDateLocal: string;
}): Promise<void> {
	const actId = nextSeq();
	const raw = build10KmStravaActivityPayload({
		activityId: actId,
		athleteId: params.athleteId,
		distanceMeters: params.distanceMeters,
		startDateUtc: params.startDateUtc,
		startDateLocal: params.startDateLocal,
	});
	const mapped = await mapActivity(raw, {
		userId: params.userId,
		firstSeenAt: NOW - 3_600,
		now: NOW - 3_600,
	});
	await prepareUpsertActivity(env.DB, {
		...mapped,
		streams_checked_at: NOW - 3_600,
	}).run();
}

function openLiveWebSocket(
	app: ReturnType<typeof createApp>,
	testEnv: Env,
	slug: string,
	cookie: string,
) {
	return openSharedLiveWebSocket({
		app,
		testEnv,
		appOrigin: APP_ORIGIN,
		slug,
		cookie,
		activeClientSockets,
	});
}

beforeEach(() => {
	resetEnvValidationCacheForTests();
});

afterEach(async () => {
	vi.restoreAllMocks();
	await cleanupRealtimeRoomsAndSockets(activeClientSockets, activeRoomEventIds);
});

describe("T3.13 — End-to-end 2-client WebSocket real-time updates", () => {
	it("[BR-12] [BR-13] [BR-19] [BR-25] [BR-27] broadcasts live individual and team leaderboard updates to 2 connected WebSocket clients after Strava webhook sync and DO alarm", async () => {
		const testEnv = buildTestEnv();
		const queuedWebhookIds: number[] = [];

		const app = createApp({
			now: () => NOW,
			requestLogSink: () => {},
			webhookLogSink: () => {},
			onLeaderboardChanged: async (e, eventIds, userId) => {
				await notifyLeaderboard(e, eventIds, [userId]);
			},
			// Giữ hàng đợi webhook ở trạng thái 'pending' sau POST /webhooks/strava/:secret để test chủ động gọi processWebhookEvent tường minh
			processWebhookEvent: async (id) => {
				queuedWebhookIds.push(id);
			},
		});

		const { eventId, slug, team1Id, team2Id } = await seedRunningEvent();
		const stub = getRoomStub(eventId);

		const userA = await seedUser({
			displayName: "Nguyễn VĐV A",
			sex: "F",
			role: "member",
		});
		const userB = await seedUser({
			displayName: "Trần VĐV B",
			sex: "M",
			role: "member",
		});
		const userC = await seedUser({
			displayName: "Lê Bị Chặn C",
			sex: "M",
			role: "member",
		});
		const adminBlocker = await seedUser({
			displayName: "Admin Giám Sát",
			sex: "M",
			role: "admin",
		});

		const accessTokenA = `strava-live-access-${userA.athleteId}`;
		const refreshTokenA = `strava-live-refresh-${userA.athleteId}`;
		await seedEncryptedStravaToken(userA.userId, accessTokenA, refreshTokenA);

		// Xác nhận token lưu trong D1 thực sự đã mã hoá AES-GCM (không lưu plaintext)
		const storedTok = await env.DB.prepare(
			"SELECT access_token_enc FROM strava_tokens WHERE user_id = ?1",
		)
			.bind(userA.userId)
			.first<{ access_token_enc: string }>();
		expect(storedTok?.access_token_enc).toBeDefined();
		expect(storedTok?.access_token_enc).not.toContain(accessTokenA);

		const blockReasonPublic = "Vi phạm quy chế tốc độ bất thường";
		const blockReasonInternal =
			"Ghi chú nội bộ nhạy cảm tuyệt đối chỉ dành cho admin";

		await env.DB.batch([
			env.DB.prepare(
				"INSERT INTO event_participants (event_id, user_id, team_id, joined_at) VALUES (?1, ?2, ?3, ?4)",
			).bind(eventId, userA.userId, team1Id, START_AT),
			env.DB.prepare(
				"INSERT INTO event_participants (event_id, user_id, team_id, joined_at) VALUES (?1, ?2, ?3, ?4)",
			).bind(eventId, userB.userId, team2Id, START_AT),
			env.DB.prepare(
				"INSERT INTO event_participants (event_id, user_id, team_id, joined_at) VALUES (?1, ?2, ?3, ?4)",
			).bind(eventId, userC.userId, team2Id, START_AT),
			env.DB.prepare(
				`INSERT INTO user_blocks (
					user_id, event_id, status, reason_code, reason_public, reason_internal, blocked_by, blocked_at
				) VALUES (?1, ?2, 'active', 'RULE_VIOLATION', ?3, ?4, ?5, ?6)`,
			).bind(
				userC.userId,
				eventId,
				blockReasonPublic,
				blockReasonInternal,
				adminBlocker.userId,
				NOW - 300,
			),
		]);

		// Cho userB 4 km hợp lệ và userC (đang bị chặn trên Đội 2) 25 km trước đó để chứng minh BR-19 không cộng km của userC vào Đội 2
		await seedPreExistingValidRun({
			userId: userB.userId,
			athleteId: userB.athleteId,
			distanceMeters: 4_000,
			startDateUtc: "2026-12-03T23:00:00Z",
			startDateLocal: "2026-12-04T06:00:00Z",
		});
		await seedPreExistingValidRun({
			userId: userC.userId,
			athleteId: userC.athleteId,
			distanceMeters: 25_000,
			startDateUtc: "2026-12-02T23:00:00Z",
			startDateLocal: "2026-12-03T06:00:00Z",
		});

		await evaluateUserAllEvents(env.DB, userA.userId, NOW - 120);
		await evaluateUserAllEvents(env.DB, userB.userId, NOW - 120);
		await evaluateUserAllEvents(env.DB, userC.userId, NOW - 120);

		const [cookieA, cookieB] = await Promise.all([
			createSignedSessionCookie(userA.userId, testEnv.SESSION_SECRET),
			createSignedSessionCookie(userB.userId, testEnv.SESSION_SECRET),
		]);

		// Mở 2 kết nối WebSocket thật qua toàn bộ Hono app -> LeaderboardRoom DO
		const clientA = await openLiveWebSocket(app, testEnv, slug, cookieA);
		const clientB = await openLiveWebSocket(app, testEnv, slug, cookieB);

		await clientA.waitForCount(3);
		await clientB.waitForCount(3);

		const helloA = wsHelloMessageSchema.parse(
			atOrThrow(clientA.parsedMessages, 0),
		);
		const helloB = wsHelloMessageSchema.parse(
			atOrThrow(clientB.parsedMessages, 0),
		);
		expect(helloA.version).toBe(1);
		expect(helloB.version).toBe(1);

		const initIndA = wsLeaderboardMessageSchema.parse(
			atOrThrow(clientA.parsedMessages, 1),
		);
		expect(initIndA.rows.map((r) => [r.user_id, r.rank, r.points_km])).toEqual([
			[userB.userId, 1, 4],
			[userA.userId, 2, 0],
			[userC.userId, null, null],
		]);

		// Mock globalThis.fetch cho Strava API (GET /activities/:id + GET /activities/:id/streams)
		const activityId = nextSeq();
		const stravaUrlsCalled: string[] = [];
		const authHeadersSeen: string[] = [];

		vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
			const req = new Request(input, init);
			const url = new URL(req.url);
			stravaUrlsCalled.push(`${url.origin}${url.pathname}`);
			const auth = req.headers.get("Authorization");
			if (auth) {
				authHeadersSeen.push(auth);
			}

			if (
				`${url.origin}${url.pathname}` ===
				`${STRAVA_API_BASE}/activities/${activityId}`
			) {
				return new Response(
					JSON.stringify(
						build10KmStravaActivityPayload({
							activityId,
							athleteId: userA.athleteId,
							distanceMeters: 10_000,
						}),
					),
					{
						status: 200,
						headers: {
							"Content-Type": "application/json",
							"X-RateLimit-Limit": "200,2000",
							"X-RateLimit-Usage": "10,100",
						},
					},
				);
			}

			if (
				`${url.origin}${url.pathname}` ===
				`${STRAVA_API_BASE}/activities/${activityId}/streams`
			) {
				return new Response(JSON.stringify(GENUINE_RUNNER_STREAM), {
					status: 200,
					headers: {
						"Content-Type": "application/json",
						"X-RateLimit-Limit": "200,2000",
						"X-RateLimit-Usage": "11,101",
					},
				});
			}

			return new Response("Unexpected upstream call", { status: 404 });
		});

		// Enqueue Strava webhook qua route HTTP thật POST /webhooks/strava/${secret}
		const webhookRes = await app.fetch(
			new Request(`${APP_ORIGIN}/webhooks/strava/${WEBHOOK_SECRET}`, {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({
					object_type: "activity",
					object_id: activityId,
					aspect_type: "create",
					owner_id: userA.athleteId,
					subscription_id: SUBSCRIPTION_ID,
					event_time: NOW - 15,
					updates: {},
				}),
			}),
			testEnv,
		);
		expect(webhookRes.status).toBe(200);
		expect(await webhookRes.json()).toEqual({ status: "queued" });
		expect(queuedWebhookIds).toHaveLength(1);
		const webhookEventId = atOrThrow(queuedWebhookIds, 0);

		// Xử lý webhook (dùng notifyLeaderboard giống hệt src/index.ts) + kích hoạt DO alarm
		const processed = await processWebhookEvent(webhookEventId, testEnv, {
			now: () => NOW,
		});
		expect(processed).toEqual({
			webhookEventId,
			outcome: "synced",
			userId: userA.userId,
		});

		expect(stravaUrlsCalled).toEqual([
			`${STRAVA_API_BASE}/activities/${activityId}`,
			`${STRAVA_API_BASE}/activities/${activityId}/streams`,
		]);
		expect(authHeadersSeen).toEqual([
			`Bearer ${accessTokenA}`,
			`Bearer ${accessTokenA}`,
		]);

		const alarmRan = await runDurableObjectAlarm(stub);
		expect(alarmRan).toBe(true);

		// Cả Client A lẫn Client B tự động nhận leaderboard + team_leaderboard mới không cần F5
		await clientA.waitForCount(5);
		await clientB.waitForCount(5);

		const liveIndA = wsLeaderboardMessageSchema.parse(
			atOrThrow(clientA.parsedMessages, 3),
		);
		const liveTeamA = wsTeamLeaderboardMessageSchema.parse(
			atOrThrow(clientA.parsedMessages, 4),
		);
		const liveIndB = wsLeaderboardMessageSchema.parse(
			atOrThrow(clientB.parsedMessages, 3),
		);
		const liveTeamB = wsTeamLeaderboardMessageSchema.parse(
			atOrThrow(clientB.parsedMessages, 4),
		);

		expect(liveIndA.board).toBe("individual");
		expect(liveIndA.version).toBe(2);
		expect(liveIndA.version).toBeGreaterThan(helloA.version);
		expect(liveTeamA.version).toBe(2);
		expect(liveIndB).toEqual(liveIndA);
		expect(liveTeamB).toEqual(liveTeamA);

		// BR-12: userA vươn lên hạng 1 với 10 km điểm; userB hạng 2; userC bị chặn nằm cuối với số liệu null
		expect(liveIndA.rows).toHaveLength(3);
		expect(atOrThrow(liveIndA.rows, 0)).toMatchObject({
			rank: 1,
			user_id: userA.userId,
			display_name: "Nguyễn VĐV A",
			team_id: team1Id,
			team: "Đội 1",
			points_km: 10,
			total_km: 10,
			valid_days: 1,
			finished: false,
			status: "ok",
		});
		expect(atOrThrow(liveIndA.rows, 1)).toMatchObject({
			rank: 2,
			user_id: userB.userId,
			team_id: team2Id,
			team: "Đội 2",
			points_km: 4,
			total_km: 4,
			valid_days: 1,
			status: "ok",
		});

		const blockedRow = atOrThrow(liveIndA.rows, 2);
		expect(blockedRow).toMatchObject({
			rank: null,
			user_id: userC.userId,
			team_id: team2Id,
			team: "Đội 2",
			points_km: null,
			total_km: null,
			valid_days: null,
			finished: false,
			status: "blocked",
			block_public_reason: blockReasonPublic,
		});
		expect("reason_internal" in blockedRow).toBe(false);

		// BR-13 & BR-19: Đội 1 hạng 1 (10 km), Đội 2 hạng 2 (chỉ 4 km của userB, loại 25 km của userC bị chặn)
		expect(liveTeamA.rows).toHaveLength(2);
		expect(atOrThrow(liveTeamA.rows, 0)).toMatchObject({
			rank: 1,
			team_id: team1Id,
			name: "Đội 1",
			points_km: 10,
			total_km: 10,
			member_count: 1,
			active_member_count: 1,
		});
		expect(atOrThrow(liveTeamA.rows, 1)).toMatchObject({
			rank: 2,
			team_id: team2Id,
			name: "Đội 2",
			points_km: 4,
			total_km: 4,
			member_count: 1,
			active_member_count: 1,
		});

		// BR-25 & BR-27: mọi dòng đều khớp schema .strict() và tuyệt đối không lộ trường nhạy cảm / nội bộ
		for (const row of liveIndA.rows) {
			individualRowSchema.strict().parse(row);
		}
		for (const row of liveTeamA.rows) {
			teamRowSchema.strict().parse(row);
		}
		for (const client of [clientA, clientB]) {
			for (const parsed of client.parsedMessages) {
				wsServerMessageSchema.parse(parsed);
				assertNoForbiddenKeys(parsed);
			}
			for (const raw of client.rawMessages) {
				expect(raw).not.toContain(blockReasonInternal);
				expect(raw).not.toContain("Chạy 10 km bí mật");
				expect(raw).not.toContain(String(userA.athleteId));
			}
		}
	}, 20_000);

	it("[BR-25] [BR-27] projects self_only leaderboard visibility per WebSocket role so member receives only own row while admin receives full rows", async () => {
		const testEnv = buildTestEnv();
		const queuedWebhookIds: number[] = [];

		const app = createApp({
			now: () => NOW,
			requestLogSink: () => {},
			webhookLogSink: () => {},
			onLeaderboardChanged: async (e, eventIds, userId) => {
				await notifyLeaderboard(e, eventIds, [userId]);
			},
			processWebhookEvent: async (id) => {
				queuedWebhookIds.push(id);
			},
		});

		const { eventId, slug, team1Id, team2Id } = await seedRunningEvent({
			visibility: "self_only",
		});
		const stub = getRoomStub(eventId);

		const userA = await seedUser({
			displayName: "Phạm Member A",
			sex: "F",
			role: "member",
		});
		const userB = await seedUser({
			displayName: "Hoàng Member B",
			sex: "M",
			role: "member",
		});
		const adminUser = await seedUser({
			displayName: "Đỗ Admin Toàn Quyền",
			sex: "M",
			role: "admin",
		});

		const accessTokenA = `strava-self-only-access-${userA.athleteId}`;
		await seedEncryptedStravaToken(
			userA.userId,
			accessTokenA,
			`strava-self-only-refresh-${userA.athleteId}`,
		);

		await env.DB.batch([
			env.DB.prepare(
				"INSERT INTO event_participants (event_id, user_id, team_id, joined_at) VALUES (?1, ?2, ?3, ?4)",
			).bind(eventId, userA.userId, team1Id, START_AT),
			env.DB.prepare(
				"INSERT INTO event_participants (event_id, user_id, team_id, joined_at) VALUES (?1, ?2, ?3, ?4)",
			).bind(eventId, userB.userId, team2Id, START_AT),
		]);

		// userB đã có 15 km hợp lệ (hạng 1); khi userA chạy 10 km, userA đứng hạng 2 nhưng member WS chỉ thấy dòng của chính userA
		await seedPreExistingValidRun({
			userId: userB.userId,
			athleteId: userB.athleteId,
			distanceMeters: 15_000,
			startDateUtc: "2026-12-03T23:00:00Z",
			startDateLocal: "2026-12-04T06:00:00Z",
		});

		await evaluateUserAllEvents(env.DB, userA.userId, NOW - 120);
		await evaluateUserAllEvents(env.DB, userB.userId, NOW - 120);

		const [memberCookieA, adminCookie] = await Promise.all([
			createSignedSessionCookie(userA.userId, testEnv.SESSION_SECRET),
			createSignedSessionCookie(adminUser.userId, testEnv.SESSION_SECRET),
		]);

		const memberWs = await openLiveWebSocket(app, testEnv, slug, memberCookieA);
		const adminWs = await openLiveWebSocket(app, testEnv, slug, adminCookie);

		await memberWs.waitForCount(3);
		await adminWs.waitForCount(3);

		const activityId = nextSeq();
		vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
			const url = new URL(new Request(input, init).url);
			if (
				`${url.origin}${url.pathname}` ===
				`${STRAVA_API_BASE}/activities/${activityId}`
			) {
				return Response.json(
					build10KmStravaActivityPayload({
						activityId,
						athleteId: userA.athleteId,
						distanceMeters: 10_000,
					}),
				);
			}
			if (
				`${url.origin}${url.pathname}` ===
				`${STRAVA_API_BASE}/activities/${activityId}/streams`
			) {
				return Response.json(GENUINE_RUNNER_STREAM);
			}
			return new Response("Not Found", { status: 404 });
		});

		const webhookRes = await app.fetch(
			new Request(`${APP_ORIGIN}/webhooks/strava/${WEBHOOK_SECRET}`, {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({
					object_type: "activity",
					object_id: activityId,
					aspect_type: "create",
					owner_id: userA.athleteId,
					subscription_id: SUBSCRIPTION_ID,
					event_time: NOW - 10,
					updates: {},
				}),
			}),
			testEnv,
		);
		expect(webhookRes.status).toBe(200);
		const webhookEventId = atOrThrow(queuedWebhookIds, 0);

		const processed = await processWebhookEvent(webhookEventId, testEnv, {
			now: () => NOW,
		});
		expect(processed.outcome).toBe("synced");

		expect(await runDurableObjectAlarm(stub)).toBe(true);

		await memberWs.waitForCount(5);
		await adminWs.waitForCount(5);

		const memberLiveInd = wsLeaderboardMessageSchema.parse(
			atOrThrow(memberWs.parsedMessages, 3),
		);
		const memberLiveTeam = wsTeamLeaderboardMessageSchema.parse(
			atOrThrow(memberWs.parsedMessages, 4),
		);
		const adminLiveInd = wsLeaderboardMessageSchema.parse(
			atOrThrow(adminWs.parsedMessages, 3),
		);
		const adminLiveTeam = wsTeamLeaderboardMessageSchema.parse(
			atOrThrow(adminWs.parsedMessages, 4),
		);

		// Member userA CHỈ nhận đúng 1 dòng của chính mình (giữ nguyên hạng thật = 2) và không nhận BXH đội
		expect(memberLiveInd.version).toBe(2);
		expect(memberLiveInd.rows).toHaveLength(1);
		expect(
			individualRowSchema.strict().parse(atOrThrow(memberLiveInd.rows, 0)),
		).toMatchObject({
			rank: 2,
			user_id: userA.userId,
			points_km: 10,
			total_km: 10,
			valid_days: 1,
			status: "ok",
		});
		expect(memberLiveTeam.version).toBe(2);
		expect(memberLiveTeam.rows).toEqual([]);
		for (const raw of memberWs.rawMessages) {
			expect(raw).not.toContain("Hoàng Member B");
		}

		// Admin nhận đầy đủ toàn bộ danh sách cá nhân (2 dòng) và đồng đội (2 đội) ở cùng version = 2
		expect(adminLiveInd.version).toBe(2);
		expect(adminLiveInd.rows).toHaveLength(2);
		expect(
			adminLiveInd.rows.map((r) => [r.user_id, r.rank, r.points_km]),
		).toEqual([
			[userB.userId, 1, 15],
			[userA.userId, 2, 10],
		]);
		expect(adminLiveTeam.version).toBe(2);
		expect(adminLiveTeam.rows).toHaveLength(2);

		for (const row of adminLiveInd.rows) {
			individualRowSchema.strict().parse(row);
		}
		for (const row of adminLiveTeam.rows) {
			teamRowSchema.strict().parse(row);
		}
		for (const client of [memberWs, adminWs]) {
			for (const parsed of client.parsedMessages) {
				assertNoForbiddenKeys(parsed);
			}
		}
	}, 20_000);

	it("[BR-16] immediately closes the revoked athlete's open live WebSockets with code 4001 on Strava deauthorize webhook while keeping other viewers live", async () => {
		const testEnv = buildTestEnv();
		const queuedWebhookIds: number[] = [];

		const app = createApp({
			now: () => NOW,
			requestLogSink: () => {},
			webhookLogSink: () => {},
			onLeaderboardChanged: async (e, eventIds, userId) => {
				await notifyLeaderboard(e, eventIds, [userId]);
			},
			processWebhookEvent: async (id) => {
				queuedWebhookIds.push(id);
			},
		});

		const { eventId, slug, team1Id, team2Id } = await seedRunningEvent();
		const untouched = await seedRunningEvent();
		const stub = getRoomStub(eventId);
		getRoomStub(untouched.eventId);

		const userA = await seedUser({
			displayName: "VĐV Sắp Huỷ Strava",
			sex: "F",
			role: "member",
		});
		const userB = await seedUser({
			displayName: "VĐV Còn Lại Đang Xem",
			sex: "M",
			role: "member",
		});

		await seedEncryptedStravaToken(
			userA.userId,
			`strava-revoke-access-${userA.athleteId}`,
			`strava-revoke-refresh-${userA.athleteId}`,
		);

		await env.DB.batch([
			env.DB.prepare(
				"INSERT INTO event_participants (event_id, user_id, team_id, joined_at) VALUES (?1, ?2, ?3, ?4)",
			).bind(eventId, userA.userId, team1Id, START_AT),
			env.DB.prepare(
				"INSERT INTO event_participants (event_id, user_id, team_id, joined_at) VALUES (?1, ?2, ?3, ?4)",
			).bind(eventId, userB.userId, team2Id, START_AT),
		]);

		await seedPreExistingValidRun({
			userId: userA.userId,
			athleteId: userA.athleteId,
			distanceMeters: 12_000,
			startDateUtc: "2026-12-03T23:00:00Z",
			startDateLocal: "2026-12-04T06:00:00Z",
		});
		await seedPreExistingValidRun({
			userId: userB.userId,
			athleteId: userB.athleteId,
			distanceMeters: 6_000,
			startDateUtc: "2026-12-03T23:00:00Z",
			startDateLocal: "2026-12-04T06:00:00Z",
		});

		await evaluateUserAllEvents(env.DB, userA.userId, NOW - 120);
		await evaluateUserAllEvents(env.DB, userB.userId, NOW - 120);

		const [cookieA, cookieB] = await Promise.all([
			createSignedSessionCookie(userA.userId, testEnv.SESSION_SECRET),
			createSignedSessionCookie(userB.userId, testEnv.SESSION_SECRET),
		]);

		// userA mở kết nối ở cả sự kiện đã tham gia lẫn sự kiện chưa từng tham gia; userB mở kết nối xem chung
		const clientAJoined = await openLiveWebSocket(app, testEnv, slug, cookieA);
		const clientAUntouched = await openLiveWebSocket(
			app,
			testEnv,
			untouched.slug,
			cookieA,
		);
		const clientB = await openLiveWebSocket(app, testEnv, slug, cookieB);

		await clientAJoined.waitForCount(3);
		await clientAUntouched.waitForCount(3);
		await clientB.waitForCount(3);

		// Gửi webhook Strava athlete/update authorized="false"
		const webhookRes = await app.fetch(
			new Request(`${APP_ORIGIN}/webhooks/strava/${WEBHOOK_SECRET}`, {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({
					object_type: "athlete",
					object_id: userA.athleteId,
					aspect_type: "update",
					owner_id: userA.athleteId,
					subscription_id: SUBSCRIPTION_ID,
					event_time: NOW - 5,
					updates: { authorized: "false" },
				}),
			}),
			testEnv,
		);
		expect(webhookRes.status).toBe(200);
		const deauthWebhookId = atOrThrow(queuedWebhookIds, 0);

		const processed = await processWebhookEvent(deauthWebhookId, testEnv, {
			now: () => NOW,
		});
		expect(processed).toEqual({
			webhookEventId: deauthWebhookId,
			outcome: "deauthorized",
			userId: userA.userId,
		});

		// Ngay lập tức (trước cả khi DO alarm chạy): mọi WebSocket của userA bị đóng với mã 4001
		const [closedJoined, closedUntouched] = await Promise.all([
			clientAJoined.waitForClose(),
			clientAUntouched.waitForClose(),
		]);
		expect(closedJoined).toEqual({
			code: 4001,
			reason: "Strava connection revoked",
		});
		expect(closedUntouched).toEqual({
			code: 4001,
			reason: "Strava connection revoked",
		});
		await expect(clientAJoined.waitForCount(4, 500)).rejects.toThrow(
			/WebSocket closed \(code=4001\)/,
		);
		expect(clientB.closeInfo().closed).toBe(false);

		// Phiên cũ của userA không thể kết nối lại (401 UNAUTHENTICATED)
		const reconnectRes = await app.fetch(
			new Request(`${APP_ORIGIN}/api/events/${slug}/live`, {
				method: "GET",
				headers: {
					Origin: APP_ORIGIN,
					Upgrade: "websocket",
					Cookie: cookieA,
				},
			}),
			testEnv,
		);
		await reconnectRes.body?.cancel();
		expect(reconnectRes.status).toBe(401);

		// Khi DO alarm chạy: clientB vẫn sống và nhận version 2 không còn PII/dòng của userA
		expect(await runDurableObjectAlarm(stub)).toBe(true);
		await clientB.waitForCount(5);
		expect(clientAJoined.rawMessages).toHaveLength(3);

		const liveIndB = wsLeaderboardMessageSchema.parse(
			atOrThrow(clientB.parsedMessages, 3),
		);
		expect(liveIndB.version).toBe(2);
		expect(liveIndB.rows.map((r) => r.user_id)).toEqual([userB.userId]);
		expect(atOrThrow(clientB.rawMessages, 3)).not.toContain(
			"VĐV Sắp Huỷ Strava",
		);
	}, 20_000);
});
