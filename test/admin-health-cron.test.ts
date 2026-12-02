import {
	createExecutionContext,
	createScheduledController,
	env,
	waitOnExecutionContext,
} from "cloudflare:test";
import { adminHealthResponseSchema } from "@shared/admin";
import { errorResponseSchema } from "@shared/errors";
import { DEFAULT_RULES } from "@shared/rules";
import { beforeEach, describe, expect, it } from "vitest";
import { prepareUpsertActivity } from "../src/activities/repo";
import {
	createSession,
	setSessionCookie,
	type UserRole,
} from "../src/auth/session";
import {
	BACKFILL_DONE_RETENTION_SECONDS,
	CRON_EVERY_3_HOURS,
	CRON_EVERY_5_MIN,
	CRON_NIGHTLY_VN,
	createScheduledHandler,
	runCronSchedule,
} from "../src/cron";
import { resetEnvValidationCacheForTests } from "../src/env";
import { createApp } from "../src/index";
import { evaluateUser } from "../src/scoring/evaluate-user";
import {
	APP_STATE_STRAVA_RATE_LIMIT_KEY,
	readAppStateValue,
} from "../src/services/app-state";
import { buildLeaderboardSnapshot } from "../src/services/leaderboard";
import { RateLimitedError, StravaClient } from "../src/strava/client";
import { mapActivity } from "../src/strava/mapper";
import { MAX_RECONCILE_USERS_PER_RUN } from "../src/strava/reconcile";
import {
	ATHLETE_ACTIVITIES_SUMMARY_PAGE,
	WATCH_RUN_DETAIL,
} from "./fixtures/strava-activities";

const ORIGIN = "https://race.tenclb.vn";
const START_AT = 1_796_058_000; // 2026-12-01 00:00 +07:00
const END_AT = 1_798_736_399; // 2026-12-31 23:59:59 +07:00
const NOW = 1_796_600_000; // 2026-12-07 06:33:20 +07:00

let seq = 92_000_000 + Math.floor(Math.random() * 500_000);

async function seedUser(opts: {
	role?: UserRole;
	status?: "active" | "revoked" | "banned";
	withToken?: boolean;
	nowSec?: number;
}): Promise<{ userId: number; athleteId: number }> {
	seq += 1;
	const athleteId = seq;
	const role = opts.role ?? "member";
	const status = opts.status ?? "active";
	const nowSec = opts.nowSec ?? NOW;

	const row = await env.DB.prepare(
		`INSERT INTO users (strava_athlete_id, display_name, sex, role, status, consent_at)
		 VALUES (?1, ?2, 'M', ?3, ?4, ?5)
		 RETURNING id`,
	)
		.bind(athleteId, `Runner ${athleteId}`, role, status, START_AT)
		.first<{ id: number }>();
	if (!row) throw new Error("Failed to seed user");

	if (opts.withToken !== false) {
		const client = new StravaClient({
			db: env.DB,
			clientId: env.STRAVA_CLIENT_ID,
			clientSecret: env.STRAVA_CLIENT_SECRET,
			tokenEncKey: env.TOKEN_ENC_KEY,
			now: () => nowSec,
		});
		await client.storeTokens(row.id, {
			access_token: `acc-secret-${athleteId}`,
			refresh_token: `ref-secret-${athleteId}`,
			expires_at: nowSec + 7 * 86_400,
			scope: "read,activity:read_all",
		});
	}

	return { userId: row.id, athleteId };
}

async function seedEvent(opts: {
	status?:
		| "draft"
		| "upcoming"
		| "running"
		| "grace"
		| "awaiting_finalize"
		| "finalized";
	published?: 0 | 1;
	blockedAt?: number | null;
}): Promise<{ eventId: number; slug: string }> {
	seq += 1;
	const slug = `ev-ops-${seq}`;
	const status = opts.status ?? "running";
	const published = opts.published ?? 1;
	const blockedAt = opts.blockedAt ?? null;

	const row = await env.DB.prepare(
		`INSERT INTO events (
		   slug, name, timezone, registration_open_at, start_at, end_at, grace_hours,
		   status, rules_json, published, blocked_at, blocked_reason, finalized_at
		 ) VALUES (?1, ?2, 'Asia/Ho_Chi_Minh', ?3, ?4, ?5, 72, ?6, ?7, ?8, ?9, ?10, ?11)
		 RETURNING id`,
	)
		.bind(
			slug,
			`Giải Vận Hành ${seq}`,
			START_AT - 86_400,
			START_AT,
			END_AT,
			status,
			JSON.stringify(DEFAULT_RULES),
			published,
			blockedAt,
			blockedAt !== null ? "Khoá sự kiện kiểm thử" : null,
			status === "finalized" ? NOW - 100 : null,
		)
		.first<{ id: number }>();
	if (!row) throw new Error("Failed to seed event");

	return { eventId: row.id, slug };
}

function buildHealthTestApp(nowFn: () => number = () => NOW) {
	const app = createApp({ now: nowFn });

	app.post("/auth/test-login/:userId", async (c) => {
		const session = await createSession(
			c.env.DB,
			Number(c.req.param("userId")),
			nowFn(),
		);
		await setSessionCookie(c, session.id);
		return c.body(null, 204);
	});

	return app;
}

async function signIn(
	app: ReturnType<typeof buildHealthTestApp>,
	userId: number,
): Promise<string> {
	const res = await app.request(
		`${ORIGIN}/auth/test-login/${userId}`,
		{ method: "POST", headers: { Origin: ORIGIN } },
		env,
	);
	return res.headers.getSetCookie()[0]?.split(";")[0] ?? "";
}

describe("T4.12 — Operational Crons (3h reconcile, */5 block expiry, 0 17 cleanup, app_state) & GET /api/admin/health", () => {
	beforeEach(async () => {
		resetEnvValidationCacheForTests();
		await env.DB.batch([
			env.DB.prepare("DELETE FROM block_appeals"),
			env.DB.prepare("DELETE FROM user_blocks"),
			env.DB.prepare("DELETE FROM user_suspicion"),
			env.DB.prepare("DELETE FROM webhook_events"),
			env.DB.prepare("DELETE FROM backfill_jobs"),
			env.DB.prepare("DELETE FROM rate_limits"),
			env.DB.prepare("DELETE FROM sessions"),
			env.DB.prepare("DELETE FROM app_state"),
			env.DB.prepare(
				`UPDATE users
				 SET status = 'revoked'
				 WHERE status = 'active'
				   AND NOT EXISTS (SELECT 1 FROM strava_tokens t WHERE t.user_id = users.id)`,
			),
			env.DB.prepare(
				"UPDATE events SET status = 'finalized', finalized_at = ?1 WHERE status != 'finalized'",
			).bind(NOW - 10),
		]);
	});

	it("1) 0 */3 * * * (reconcile): catches missed-webhook activity via scheduled() with first_seen_at = now, scores & notifies DO, and performs 0 D1 writes when unchanged on repeat run", async () => {
		const { userId, athleteId } = await seedUser({ status: "active" });
		const { eventId } = await seedEvent({ status: "running", published: 1 });
		await env.DB.prepare(
			"INSERT INTO event_participants (event_id, user_id, team_id, joined_at) VALUES (?1, ?2, NULL, ?3)",
		)
			.bind(eventId, userId, START_AT)
			.run();

		const missedActId = seq + 501;
		const existingWebhookActId = seq + 502;
		const earlierWebhookSeenAt = NOW - 5_000;

		// Bài existingWebhookActId đã có đủ detail từ webhook trước đó -> lượt đối soát không được gọi detail hay ghi D1 lại
		const preExistingRow = await mapActivity(
			{
				...WATCH_RUN_DETAIL,
				id: existingWebhookActId,
				athlete: { id: athleteId, resource_state: 1 },
				start_date: "2026-12-06T01:00:00Z",
				distance: 4000,
			},
			{
				userId,
				firstSeenAt: earlierWebhookSeenAt,
				now: earlierWebhookSeenAt,
			},
		);
		await prepareUpsertActivity(env.DB, preExistingRow).run();
		await evaluateUser(env.DB, eventId, userId, earlierWebhookSeenAt);

		const stravaPaths: string[] = [];
		let lastAfterParam: string | null = null;
		let lastPerPageParam: string | null = null;

		const handler = createScheduledHandler({
			now: () => NOW,
			cronLogSink: () => {},
			stravaFetch: async (input) => {
				const url = new URL(new Request(input).url);
				stravaPaths.push(url.pathname);
				if (url.pathname === "/api/v3/athlete/activities") {
					lastAfterParam = url.searchParams.get("after");
					lastPerPageParam = url.searchParams.get("per_page");
					return Response.json(
						[
							{
								...ATHLETE_ACTIVITIES_SUMMARY_PAGE[0],
								id: existingWebhookActId,
								athlete: { id: athleteId, resource_state: 1 },
								start_date: "2026-12-06T01:00:00Z",
								distance: 4000,
							},
							{
								...ATHLETE_ACTIVITIES_SUMMARY_PAGE[0],
								id: missedActId,
								athlete: { id: athleteId, resource_state: 1 },
								start_date: "2026-12-06T23:00:00Z",
								distance: 7500,
							},
						],
						{
							headers: {
								"X-RateLimit-Limit": "200,2000",
								"X-RateLimit-Usage": "12,150",
							},
						},
					);
				}
				if (url.pathname === `/api/v3/activities/${missedActId}`) {
					return Response.json(
						{
							...WATCH_RUN_DETAIL,
							id: missedActId,
							athlete: { id: athleteId, resource_state: 1 },
							start_date: "2026-12-06T23:00:00Z",
							distance: 7500,
						},
						{
							headers: {
								"X-RateLimit-Limit": "200,2000",
								"X-RateLimit-Usage": "13,151",
							},
						},
					);
				}
				throw new Error(`Unexpected Strava call: ${url.pathname}`);
			},
		});

		const ctrl1 = createScheduledController({
			cron: CRON_EVERY_3_HOURS,
			scheduledTime: NOW * 1000,
		});
		const ctx1 = createExecutionContext();
		const summary1 = await handler(ctrl1, env, ctx1);
		await waitOnExecutionContext(ctx1);

		expect(lastAfterParam).toBe(String(NOW - 72 * 3600));
		expect(lastPerPageParam).toBe("50");
		expect(stravaPaths).toEqual([
			"/api/v3/athlete/activities",
			`/api/v3/activities/${missedActId}`, // Không gọi getActivity cho existingWebhookActId!
		]);
		expect(summary1).toMatchObject({
			kind: "three_hour_reconcile",
			candidatesTotal: 1,
			usersProcessed: 1,
			activitiesUpserted: 1,
			detailsFetched: 1,
			usersEvaluated: 1,
			eventsNotified: 1,
			stravaCallsUsed: 2,
			stoppedByBudget: false,
			stoppedReason: null,
		});

		// Bài mới lỡ webhook phải có first_seen_at = NOW; bài cũ giữ nguyên earlierWebhookSeenAt
		const actRows = await env.DB.prepare(
			"SELECT id, first_seen_at, fetched_at FROM activities WHERE id IN (?1, ?2) ORDER BY id ASC",
		)
			.bind(missedActId, existingWebhookActId)
			.all<{ id: number; first_seen_at: number; fetched_at: number }>();
		expect(actRows.results).toEqual([
			{ id: missedActId, first_seen_at: NOW, fetched_at: NOW },
			{
				id: existingWebhookActId,
				first_seen_at: earlierWebhookSeenAt,
				fetched_at: earlierWebhookSeenAt,
			},
		]);

		const statsAfter1 = await env.DB.prepare(
			"SELECT total_km, valid_activities FROM user_event_stats WHERE event_id = ?1 AND user_id = ?2",
		)
			.bind(eventId, userId)
			.first<{ total_km: number; valid_activities: number }>();
		expect(statsAfter1).toEqual({ total_km: 11.5, valid_activities: 2 });

		// Lượt 2 (+3 giờ): cả 2 hoạt động đều không đổi -> 0 ghi vào activities/results/stats, 0 detail call, 0 notify!
		stravaPaths.length = 0;
		let activityTableWrites = 0;
		const writeSpyDb = new Proxy(env.DB, {
			get(target, prop, receiver) {
				if (prop === "prepare") {
					return (sql: string) => {
						if (
							/INSERT\s+INTO\s+activities|UPDATE\s+activities|INSERT\s+INTO\s+activity_results|INSERT\s+INTO\s+user_event_stats/i.test(
								sql,
							)
						) {
							activityTableWrites += 1;
						}
						return target.prepare(sql);
					};
				}
				const value = Reflect.get(target, prop, receiver);
				return typeof value === "function" ? value.bind(target) : value;
			},
		});

		const summary2 = await runCronSchedule(
			CRON_EVERY_3_HOURS,
			{ ...env, DB: writeSpyDb },
			{
				now: () => NOW + 10_800,
				cronLogSink: () => {},
				stravaFetch: async (input) => {
					const url = new URL(new Request(input).url);
					stravaPaths.push(url.pathname);
					return Response.json([
						{
							...ATHLETE_ACTIVITIES_SUMMARY_PAGE[0],
							id: existingWebhookActId,
							athlete: { id: athleteId, resource_state: 1 },
							start_date: "2026-12-06T01:00:00Z",
							distance: 4000,
						},
						{
							...ATHLETE_ACTIVITIES_SUMMARY_PAGE[0],
							id: missedActId,
							athlete: { id: athleteId, resource_state: 1 },
							start_date: "2026-12-06T23:00:00Z",
							distance: 7500,
						},
					]);
				},
			},
		);

		expect(stravaPaths).toEqual(["/api/v3/athlete/activities"]);
		expect(activityTableWrites).toBe(0);
		expect(summary2).toMatchObject({
			kind: "three_hour_reconcile",
			candidatesTotal: 1,
			usersProcessed: 1,
			activitiesUpserted: 0,
			detailsFetched: 0,
			usersEvaluated: 0,
			eventsNotified: 0,
			stravaCallsUsed: 1,
		});
	});

	it("2) 0 */3 * * *: enforces MAX_RECONCILE_USERS_PER_RUN = 25 cap, pauses at >= 80% Strava quota (isNearLimit), and resumes remaining oldest-unreconciled athletes next cycle", async () => {
		const { eventId } = await seedEvent({ status: "grace", published: 1 });
		// Tạo thêm các user không đủ điều kiện (revoked, thiếu token, sự kiện locked) để khẳng định bộ lọc bỏ qua
		const revokedUser = await seedUser({ status: "revoked" });
		const noTokenUser = await seedUser({ status: "active", withToken: false });
		const lockedEvent = await seedEvent({
			status: "running",
			published: 1,
			blockedAt: NOW - 60,
		});
		const lockedOnlyRunner = await seedUser({ status: "active" });

		await env.DB.batch([
			env.DB.prepare(
				"INSERT INTO event_participants (event_id, user_id, joined_at) VALUES (?1, ?2, ?3)",
			).bind(eventId, revokedUser.userId, START_AT),
			env.DB.prepare(
				"INSERT INTO event_participants (event_id, user_id, joined_at) VALUES (?1, ?2, ?3)",
			).bind(eventId, noTokenUser.userId, START_AT),
			env.DB.prepare(
				"INSERT INTO event_participants (event_id, user_id, joined_at) VALUES (?1, ?2, ?3)",
			).bind(lockedEvent.eventId, lockedOnlyRunner.userId, START_AT),
		]);

		const runners: Array<{ userId: number; athleteId: number }> = [];
		for (let i = 0; i < 27; i++) {
			const r = await seedUser({ status: "active" });
			runners.push(r);
			await env.DB.prepare(
				"INSERT INTO event_participants (event_id, user_id, joined_at) VALUES (?1, ?2, ?3)",
			)
				.bind(eventId, r.userId, START_AT)
				.run();
		}

		// Lượt 1: Dừng ở 80% quota sau VĐV thứ 2 (`usage = 160/200`)
		let listCallsRun1 = 0;
		const resNearLimit = await runCronSchedule(CRON_EVERY_3_HOURS, env, {
			now: () => NOW,
			cronLogSink: () => {},
			stravaFetch: async () => {
				listCallsRun1 += 1;
				const usage15m = listCallsRun1 >= 2 ? 160 : 120;
				return Response.json([], {
					headers: {
						"X-RateLimit-Limit": "200,2000",
						"X-RateLimit-Usage": `${usage15m},400`,
					},
				});
			},
		});
		expect(resNearLimit).toMatchObject({
			kind: "three_hour_reconcile",
			candidatesTotal: 27,
			usersProcessed: 2,
			stravaCallsUsed: 2,
			stoppedByBudget: true,
			stoppedReason: "near_limit",
		});

		// Lượt 2 (+3 giờ, quota đã reset): 25 VĐV chưa từng đối soát đi trước, chạm trần MAX_RECONCILE_USERS_PER_RUN = 25!
		const resCap25 = await runCronSchedule(CRON_EVERY_3_HOURS, env, {
			now: () => NOW + 10_800,
			cronLogSink: () => {},
			stravaFetch: async () =>
				Response.json([], {
					headers: {
						"X-RateLimit-Limit": "200,2000",
						"X-RateLimit-Usage": "25,425",
					},
				}),
		});
		expect(MAX_RECONCILE_USERS_PER_RUN).toBe(25);
		expect(resCap25).toMatchObject({
			kind: "three_hour_reconcile",
			candidatesTotal: 27,
			usersProcessed: 25,
			stravaCallsUsed: 25,
			stoppedByBudget: true,
			stoppedReason: "user_cap",
		});

		// Lúc này 2 VĐV đầu tiên có lastReconciledAt = NOW (cũ hơn 25 VĐV vừa chạy ở NOW + 10_800) ->
		// Lượt 3 với reconcileMaxUsers = 2 phải chọn đúng 2 VĐV đầu tiên!
		const cursorsBefore3 = await readAppStateValue<Record<string, number>>(
			env.DB,
			"reconcile:user_cursors",
		);
		expect(cursorsBefore3?.value[String(runners[0]?.userId)]).toBe(NOW);
		expect(cursorsBefore3?.value[String(runners[2]?.userId)]).toBe(
			NOW + 10_800,
		);

		await runCronSchedule(CRON_EVERY_3_HOURS, env, {
			now: () => NOW + 21_600,
			reconcileMaxUsers: 2,
			cronLogSink: () => {},
			stravaFetch: async () => Response.json([]),
		});

		const cursorsAfter3 = await readAppStateValue<Record<string, number>>(
			env.DB,
			"reconcile:user_cursors",
		);
		expect(cursorsAfter3?.value[String(runners[0]?.userId)]).toBe(NOW + 21_600);
		expect(cursorsAfter3?.value[String(runners[1]?.userId)]).toBe(NOW + 21_600);
		expect(cursorsAfter3?.value[String(runners[2]?.userId)]).toBe(NOW + 10_800);
	});

	it("3) [BR-18, BR-19, BR-30] Ca 7 docs/10 §10 — */5 * * * *: expires due user_blocks atomically with expire_block system audit, preserves blocks when another active block exists, and restores athlete rank & team km on BXH", async () => {
		const admin = await seedUser({ role: "admin" });
		const runnerTop = await seedUser({ status: "active" }); // 15 km, chặn tạm thời đã hết hạn
		const runnerSecond = await seedUser({ status: "active" }); // 10 km, không bị chặn
		const runnerStillBlocked = await seedUser({ status: "active" }); // hạn còn ở tương lai
		const runnerDualBlocked = await seedUser({ status: "active" }); // chặn sự kiện hết hạn nhưng còn chặn global active

		const { eventId, slug } = await seedEvent({
			status: "running",
			published: 1,
		});
		const teamRow = await env.DB.prepare(
			"INSERT INTO teams (event_id, name, created_at) VALUES (?1, 'Đội Tia Chớp', ?2) RETURNING id",
		)
			.bind(eventId, START_AT)
			.first<{ id: number }>();
		const teamId = teamRow?.id ?? 0;

		for (const r of [
			runnerTop,
			runnerSecond,
			runnerStillBlocked,
			runnerDualBlocked,
		]) {
			await env.DB.prepare(
				"INSERT INTO event_participants (event_id, user_id, team_id, joined_at) VALUES (?1, ?2, ?3, ?4)",
			)
				.bind(eventId, r.userId, teamId, START_AT)
				.run();
		}

		// Ghi hoạt động cho runnerTop (15 km) và runnerSecond (10 km)
		const topAct = await mapActivity(
			{
				...WATCH_RUN_DETAIL,
				id: seq + 701,
				athlete: { id: runnerTop.athleteId, resource_state: 1 },
				start_date: "2026-12-04T00:00:00Z",
				distance: 15_000,
				moving_time: 4_500,
				elapsed_time: 4_600,
			},
			{ userId: runnerTop.userId, firstSeenAt: NOW - 3600, now: NOW - 3600 },
		);
		const secondAct = await mapActivity(
			{
				...WATCH_RUN_DETAIL,
				id: seq + 702,
				athlete: { id: runnerSecond.athleteId, resource_state: 1 },
				start_date: "2026-12-04T01:00:00Z",
				distance: 10_000,
				moving_time: 3_200,
				elapsed_time: 3_300,
				map: {
					id: `a${seq + 702}`,
					summary_polyline: "distinct_polyline_runner_second_abc123",
					resource_state: 3,
				},
			},
			{ userId: runnerSecond.userId, firstSeenAt: NOW - 3600, now: NOW - 3600 },
		);
		await env.DB.batch([
			prepareUpsertActivity(env.DB, topAct),
			prepareUpsertActivity(env.DB, secondAct),
		]);

		// Tạo các bản ghi chặn
		const expiredBlockInsert = await env.DB.prepare(
			`INSERT INTO user_blocks (user_id, event_id, status, reason_code, reason_public, reason_internal, blocked_by, blocked_at, expires_at)
			 VALUES (?1, ?2, 'active', 'RULE_VIOLATION', 'Tạm đình chỉ chờ xác minh', 'Tạm chặn 24h kiểm tra thiết bị', ?3, ?4, ?5)
			 RETURNING id`,
		)
			.bind(runnerTop.userId, eventId, admin.userId, NOW - 86_400, NOW - 5)
			.first<{ id: number }>();
		const expiredBlockId = expiredBlockInsert?.id ?? 0;

		await env.DB.batch([
			// Chặn chưa hết hạn
			env.DB.prepare(
				`INSERT INTO user_blocks (user_id, event_id, status, reason_code, reason_public, reason_internal, blocked_by, blocked_at, expires_at)
				 VALUES (?1, ?2, 'active', 'RULE_VIOLATION', 'Đang bị chặn', 'Chưa hết hạn gỡ chặn', ?3, ?4, ?5)`,
			).bind(
				runnerStillBlocked.userId,
				eventId,
				admin.userId,
				NOW - 3600,
				NOW + 3600,
			),
			// Chặn theo sự kiện hết hạn + chặn global còn hiệu lực
			env.DB.prepare(
				`INSERT INTO user_blocks (user_id, event_id, status, reason_code, reason_public, reason_internal, blocked_by, blocked_at, expires_at)
				 VALUES (?1, ?2, 'active', 'OTHER', 'Chặn sự kiện hết hạn', 'Chặn tạm sự kiện đã hết hạn', ?3, ?4, ?5)`,
			).bind(
				runnerDualBlocked.userId,
				eventId,
				admin.userId,
				NOW - 7200,
				NOW - 1,
			),
			env.DB.prepare(
				`INSERT INTO user_blocks (user_id, event_id, status, reason_code, reason_public, reason_internal, blocked_by, blocked_at, expires_at)
				 VALUES (?1, NULL, 'active', 'TAMPERED_DATA', 'Chặn toàn hệ thống', 'Chặn vĩnh viễn toàn hệ thống', ?2, ?3, NULL)`,
			).bind(runnerDualBlocked.userId, admin.userId, NOW - 7200),
		]);

		// Đặt trạng thái stats ban đầu khi đang bị chặn (trước mốc hết hạn)
		await evaluateUser(env.DB, eventId, runnerTop.userId, NOW - 60);
		await evaluateUser(env.DB, eventId, runnerSecond.userId, NOW - 60);
		await evaluateUser(env.DB, eventId, runnerStillBlocked.userId, NOW - 60);
		await evaluateUser(env.DB, eventId, runnerDualBlocked.userId, NOW - 60);

		const snapBefore = await buildLeaderboardSnapshot(
			env.DB,
			{
				id: eventId,
				slug,
				status: "running",
				rules_json: JSON.stringify(DEFAULT_RULES),
			},
			NOW - 60,
		);
		const topBefore = snapBefore.individuals.find(
			(r) => r.user_id === runnerTop.userId,
		);
		expect(topBefore?.status).toBe("blocked");
		expect(topBefore?.rank).toBeNull();
		expect(snapBefore.teams[0]?.total_km).toBe(10); // Chỉ tính 10 km của runnerSecond

		// Chạy cron */5 tại NOW
		const scheduledHandler = createScheduledHandler({
			now: () => NOW,
			cronLogSink: () => {},
		});
		const summary = await scheduledHandler(
			createScheduledController({
				cron: CRON_EVERY_5_MIN,
				scheduledTime: NOW * 1000,
			}),
			env,
		);
		expect(summary).toMatchObject({
			kind: "five_minute_queue",
			expiredBlocksProcessed: 2,
			stravaCallsUsed: 0,
		});

		// 1) Bản ghi chặn của runnerTop đã chuyển sang 'expired' + stats.blocked = 0 + đúng 1 audit 'expire_block'
		const blockAfter = await env.DB.prepare(
			"SELECT status FROM user_blocks WHERE id = ?1",
		)
			.bind(expiredBlockId)
			.first<{ status: string }>();
		expect(blockAfter?.status).toBe("expired");

		const audits = await env.DB.prepare(
			`SELECT event_id, actor_user_id, actor_role, action, target_type, target_id, reason, result, payload_json
			 FROM audit_logs
			 WHERE action = 'expire_block' AND target_id = ?1`,
		)
			.bind(String(runnerTop.userId))
			.all<{
				event_id: number | null;
				actor_user_id: number | null;
				actor_role: string | null;
				action: string;
				target_type: string | null;
				target_id: string | null;
				reason: string | null;
				result: string | null;
				payload_json: string | null;
			}>();
		expect(audits.results).toEqual([
			{
				event_id: eventId,
				actor_user_id: null,
				actor_role: "system",
				action: "expire_block",
				target_type: "user",
				target_id: String(runnerTop.userId),
				reason: null,
				result: "expired",
				payload_json: JSON.stringify({ block_id: expiredBlockId }),
			},
		]);

		// 2) runnerTop trở lại đúng hạng #1 trên BXH và km đội cộng lại thành 25 km!
		const snapAfter = await buildLeaderboardSnapshot(
			env.DB,
			{
				id: eventId,
				slug,
				status: "running",
				rules_json: JSON.stringify(DEFAULT_RULES),
			},
			NOW,
		);
		const topAfter = snapAfter.individuals.find(
			(r) => r.user_id === runnerTop.userId,
		);
		const secondAfter = snapAfter.individuals.find(
			(r) => r.user_id === runnerSecond.userId,
		);
		expect(topAfter?.status).toBe("ok");
		expect(topAfter?.rank).toBe(1);
		expect(secondAfter?.rank).toBe(2);
		expect(snapAfter.teams[0]?.total_km).toBe(25);

		// 3) runnerStillBlocked vẫn bị chặn; runnerDualBlocked vẫn blocked = 1 vì còn chặn global active!
		const dualStats = await env.DB.prepare(
			"SELECT blocked FROM user_event_stats WHERE event_id = ?1 AND user_id = ?2",
		)
			.bind(eventId, runnerDualBlocked.userId)
			.first<{ blocked: number }>();
		expect(dualStats?.blocked).toBe(1);

		const stillBlockedRow = await env.DB.prepare(
			"SELECT status FROM user_blocks WHERE user_id = ?1",
		)
			.bind(runnerStillBlocked.userId)
			.first<{ status: string }>();
		expect(stillBlockedRow?.status).toBe("active");
	});

	it("4) [BR-30] 0 17 * * * (nightly): purges expired sessions, stale rate_limits (> 24h), and done backfill_jobs (> 30d) while NEVER touching audit_logs", async () => {
		const u1 = await seedUser({ status: "active" });
		const u2 = await seedUser({ status: "active" });
		const u3 = await seedUser({ status: "active" });
		const u4 = await seedUser({ status: "active" });

		const oldMinuteBucket = `me_activities:${Math.floor((NOW - 2 * 86_400) / 60)}`;
		const activeMinuteBucket = `me_activities:${Math.floor(NOW / 60)}`;
		const oldTenMinBucket = `resync:${Math.floor((NOW - 2 * 86_400) / 600)}`;
		const activeTenMinBucket = `resync:${Math.floor(NOW / 600)}`;

		await env.DB.batch([
			// Sessions: 1 hết hạn, 1 còn hạn
			env.DB.prepare(
				"INSERT INTO sessions (id, user_id, expires_at, created_at) VALUES ('sess-expired', ?1, ?2, ?3)",
			).bind(u1.userId, NOW - 1, NOW - 86_400),
			env.DB.prepare(
				"INSERT INTO sessions (id, user_id, expires_at, created_at) VALUES ('sess-valid', ?1, ?2, ?3)",
			).bind(u1.userId, NOW + 3600, NOW - 60),
			// Rate limits: 2 cũ > 24h, 2 đang active
			env.DB.prepare(
				"INSERT INTO rate_limits (user_id, bucket, count) VALUES (?1, ?2, 15)",
			).bind(u1.userId, oldMinuteBucket),
			env.DB.prepare(
				"INSERT INTO rate_limits (user_id, bucket, count) VALUES (?1, ?2, 3)",
			).bind(u1.userId, activeMinuteBucket),
			env.DB.prepare(
				"INSERT INTO rate_limits (user_id, bucket, count) VALUES (?1, ?2, 1)",
			).bind(u2.userId, oldTenMinBucket),
			env.DB.prepare(
				"INSERT INTO rate_limits (user_id, bucket, count) VALUES (?1, ?2, 1)",
			).bind(u2.userId, activeTenMinBucket),
			// Backfill jobs: u1 done > 30d (xoá), u2 done gần đây (giữ), u3 pending > 30d (giữ), u4 failed > 30d (giữ)
			env.DB.prepare(
				"INSERT INTO backfill_jobs (user_id, next_page, status, updated_at) VALUES (?1, 0, 'done', ?2)",
			).bind(u1.userId, NOW - BACKFILL_DONE_RETENTION_SECONDS - 10),
			env.DB.prepare(
				"INSERT INTO backfill_jobs (user_id, next_page, status, updated_at) VALUES (?1, 0, 'done', ?2)",
			).bind(u2.userId, NOW - 86_400),
			env.DB.prepare(
				"INSERT INTO backfill_jobs (user_id, next_page, status, updated_at) VALUES (?1, 2, 'pending', ?2)",
			).bind(u3.userId, NOW - BACKFILL_DONE_RETENTION_SECONDS - 500),
			env.DB.prepare(
				"INSERT INTO backfill_jobs (user_id, next_page, status, last_error, updated_at) VALUES (?1, 1, 'failed', 'STRAVA_REAUTH_REQUIRED', ?2)",
			).bind(u4.userId, NOW - BACKFILL_DONE_RETENTION_SECONDS - 500),
			// Audit log rất cũ (> 1 năm) -> tuyệt đối không được đụng vào
			env.DB.prepare(
				`INSERT INTO audit_logs (event_id, actor_user_id, actor_role, action, target_type, target_id, reason, result, created_at)
				 VALUES (NULL, NULL, 'system', 'grant_admin', 'user', ?1, NULL, 'admin', ?2)`,
			).bind(String(u1.userId), NOW - 400 * 86_400),
		]);

		const auditCountBefore =
			(
				await env.DB.prepare("SELECT COUNT(*) AS cnt FROM audit_logs").first<{
					cnt: number;
				}>()
			)?.cnt ?? 0;

		const summary = await runCronSchedule(CRON_NIGHTLY_VN, env, {
			now: () => NOW,
			cronLogSink: () => {},
		});

		expect(summary).toMatchObject({
			kind: "nightly_rescore",
			expiredSessionsPurged: 1,
			rateLimitsPurged: 2,
			completedBackfillsPurged: 1,
		});

		const remainingSessions = await env.DB.prepare(
			"SELECT id FROM sessions",
		).all<{ id: string }>();
		expect(remainingSessions.results.map((r) => r.id)).toEqual(["sess-valid"]);

		const remainingRateLimits = await env.DB.prepare(
			"SELECT bucket FROM rate_limits ORDER BY bucket ASC",
		).all<{ bucket: string }>();
		expect(remainingRateLimits.results.map((r) => r.bucket)).toEqual(
			[activeMinuteBucket, activeTenMinBucket].sort(),
		);

		const remainingBackfills = await env.DB.prepare(
			"SELECT user_id, status FROM backfill_jobs ORDER BY user_id ASC",
		).all<{ user_id: number; status: string }>();
		expect(remainingBackfills.results).toEqual([
			{ user_id: u2.userId, status: "done" },
			{ user_id: u3.userId, status: "pending" },
			{ user_id: u4.userId, status: "failed" },
		]);

		const auditCountAfter =
			(
				await env.DB.prepare("SELECT COUNT(*) AS cnt FROM audit_logs").first<{
					cnt: number;
				}>()
			)?.cnt ?? 0;
		expect(auditCountAfter).toBe(auditCountBefore);
	});

	it("5) StravaClient records X-RateLimit-* into app_state throttled to <= 1 write/min (including 429 RateLimitedError) and never fails if app_state write errors", async () => {
		const { userId } = await seedUser({ status: "active", nowSec: NOW });
		let currentNow = NOW;
		let callIdx = 0;

		const responses = [
			new Response(JSON.stringify({ id: 1 }), {
				status: 200,
				headers: {
					"Content-Type": "application/json",
					"X-RateLimit-Limit": "200,2000",
					"X-RateLimit-Usage": "25,310",
				},
			}),
			// Sau 20s (< 60s): không được ghi đè app_state
			new Response(JSON.stringify({ id: 2 }), {
				status: 200,
				headers: {
					"Content-Type": "application/json",
					"X-RateLimit-Limit": "200,2000",
					"X-RateLimit-Usage": "26,311",
				},
			}),
			// Sau 65s (>= 60s) gặp 429: vẫn phải ghi nhận usage 201/999 vào app_state trước khi ném RateLimitedError!
			new Response(JSON.stringify({ message: "Rate Limit Exceeded" }), {
				status: 429,
				headers: {
					"Content-Type": "application/json",
					"X-RateLimit-Limit": "200,2000",
					"X-RateLimit-Usage": "201,999",
				},
			}),
		];

		const client = new StravaClient({
			db: env.DB,
			clientId: env.STRAVA_CLIENT_ID,
			clientSecret: env.STRAVA_CLIENT_SECRET,
			tokenEncKey: env.TOKEN_ENC_KEY,
			now: () => currentNow,
			fetch: async () => {
				const r = responses[callIdx];
				callIdx += 1;
				if (!r) throw new Error("Unexpected call");
				return r;
			},
		});

		await client.request(userId, "/athlete");
		const state1 = await readAppStateValue<Record<string, number>>(
			env.DB,
			APP_STATE_STRAVA_RATE_LIMIT_KEY,
		);
		expect(state1).toEqual({
			updatedAt: NOW,
			value: {
				limit_15m: 200,
				usage_15m: 25,
				limit_daily: 2000,
				usage_daily: 310,
			},
		});

		currentNow = NOW + 20;
		await client.request(userId, "/athlete");
		const stateWithin60s = await readAppStateValue<Record<string, number>>(
			env.DB,
			APP_STATE_STRAVA_RATE_LIMIT_KEY,
		);
		expect(stateWithin60s?.updatedAt).toBe(NOW);
		expect(stateWithin60s?.value.usage_15m).toBe(25);

		currentNow = NOW + 65;
		await expect(client.request(userId, "/athlete")).rejects.toBeInstanceOf(
			RateLimitedError,
		);
		const stateAfter429 = await readAppStateValue<Record<string, number>>(
			env.DB,
			APP_STATE_STRAVA_RATE_LIMIT_KEY,
		);
		expect(stateAfter429).toEqual({
			updatedAt: NOW + 65,
			value: {
				limit_15m: 200,
				usage_15m: 201,
				limit_daily: 2000,
				usage_daily: 999,
			},
		});

		// Nếu ghi app_state bị lỗi, lời gọi Strava chính vẫn thành công bình thường
		const brokenAppStateDb = new Proxy(env.DB, {
			get(target, prop, receiver) {
				if (prop === "prepare") {
					return (sql: string) => {
						if (sql.includes("app_state")) {
							throw new Error("Simulated app_state D1 failure");
						}
						return target.prepare(sql);
					};
				}
				const value = Reflect.get(target, prop, receiver);
				return typeof value === "function" ? value.bind(target) : value;
			},
		});
		const resilientClient = new StravaClient({
			db: brokenAppStateDb,
			clientId: env.STRAVA_CLIENT_ID,
			clientSecret: env.STRAVA_CLIENT_SECRET,
			tokenEncKey: env.TOKEN_ENC_KEY,
			now: () => NOW + 200,
			fetch: async () =>
				new Response(JSON.stringify({ ok: true }), {
					status: 200,
					headers: {
						"Content-Type": "application/json",
						"X-RateLimit-Limit": "200,2000",
						"X-RateLimit-Usage": "10,100",
					},
				}),
		});
		const okRes = await resilientClient.request(userId, "/athlete");
		expect(okRes.data).toEqual({ ok: true });
	});

	it("6) [BR-27] GET /api/admin/health: enforces RBAC (guest 401, member 403, admin 200), returns accurate metrics, flags stale crons (> 2 cycles) & failed webhooks, and leaks 0 tokens/athlete IDs", async () => {
		let currentNow = NOW;
		const app = buildHealthTestApp(() => currentNow);

		const adminUser = await seedUser({ role: "admin" });
		const memberUser = await seedUser({ role: "member" });
		const reauthActiveUser = await seedUser({
			role: "member",
			status: "active",
			withToken: false,
		});
		const revokedNoTokenUser = await seedUser({
			role: "member",
			status: "revoked",
			withToken: false,
		});
		void revokedNoTokenUser;

		const memberCookie = await signIn(app, memberUser.userId);
		const adminCookie = await signIn(app, adminUser.userId);

		// RBAC: khách -> 401, member -> 403
		const guestRes = await app.request(`${ORIGIN}/api/admin/health`, {}, env);
		expect(guestRes.status).toBe(401);
		expect(errorResponseSchema.parse(await guestRes.json()).error.code).toBe(
			"UNAUTHENTICATED",
		);

		const memberRes = await app.request(
			`${ORIGIN}/api/admin/health`,
			{ headers: { Cookie: memberCookie } },
			env,
		);
		expect(memberRes.status).toBe(403);
		expect(errorResponseSchema.parse(await memberRes.json()).error.code).toBe(
			"FORBIDDEN",
		);

		// Khi chưa chạy cron / chưa có lời gọi Strava nào -> strava_rate_limit = null, stale = false, ok = true
		const initialRes = await app.request(
			`${ORIGIN}/api/admin/health`,
			{ headers: { Cookie: adminCookie } },
			env,
		);
		expect(initialRes.status).toBe(200);
		expect(initialRes.headers.get("Cache-Control")).toBe("private, no-store");
		const initialHealth = adminHealthResponseSchema.parse(
			await initialRes.json(),
		);
		expect(initialHealth.ok).toBe(true);
		expect(initialHealth.strava_rate_limit).toBeNull();
		expect(initialHealth.reauth_required_users).toBe(1);
		expect(initialHealth.crons.map((c) => c.cron)).toEqual([
			CRON_EVERY_5_MIN,
			CRON_EVERY_3_HOURS,
			CRON_NIGHTLY_VN,
		]);
		expect(
			initialHealth.crons.every((c) => c.last_run_at === null && !c.stale),
		).toBe(true);

		// Chạy cả 3 cron để ghi mốc vào app_state
		await runCronSchedule(CRON_EVERY_5_MIN, env, {
			now: () => currentNow,
			cronLogSink: () => {},
		});
		await runCronSchedule(CRON_EVERY_3_HOURS, env, {
			now: () => currentNow,
			cronLogSink: () => {},
			stravaFetch: async () =>
				Response.json([], {
					headers: {
						"X-RateLimit-Limit": "200,2000",
						"X-RateLimit-Usage": "44,512",
					},
				}),
		});
		await runCronSchedule(CRON_NIGHTLY_VN, env, {
			now: () => currentNow,
			cronLogSink: () => {},
		});

		// Dựng dữ liệu vận hành: webhooks, backfills, awaiting_finalize, open_suspects, open_appeals
		const awaitingEv = await seedEvent({
			status: "awaiting_finalize",
			published: 1,
		});
		await seedEvent({
			status: "awaiting_finalize",
			published: 1,
			blockedAt: currentNow - 30, // Đang khoá -> không tính vào events_awaiting_finalize
		});

		const blockInsert = await env.DB.prepare(
			`INSERT INTO user_blocks (user_id, event_id, status, reason_code, reason_public, reason_internal, blocked_by, blocked_at)
			 VALUES (?1, ?2, 'active', 'OTHER', 'Chặn kiểm thử', 'Lý do nội bộ đủ 10 ký tự', ?3, ?4)
			 RETURNING id`,
		)
			.bind(memberUser.userId, awaitingEv.eventId, adminUser.userId, currentNow)
			.first<{ id: number }>();

		await env.DB.batch([
			// Webhooks: 2 pending (cũ nhất NOW - 420), 1 failed attempts=3 (<5 -> tính), 1 failed attempts=5 (đã cạn lượt -> không tính)
			env.DB.prepare(
				"INSERT INTO webhook_events (object_type, object_id, aspect_type, owner_id, event_time, status, attempts, received_at) VALUES ('activity', ?1, 'create', 1, ?2, 'pending', 0, ?2)",
			).bind(seq + 901, currentNow - 420),
			env.DB.prepare(
				"INSERT INTO webhook_events (object_type, object_id, aspect_type, owner_id, event_time, status, attempts, received_at) VALUES ('activity', ?1, 'create', 1, ?2, 'pending', 0, ?2)",
			).bind(seq + 902, currentNow - 120),
			env.DB.prepare(
				"INSERT INTO webhook_events (object_type, object_id, aspect_type, owner_id, event_time, status, attempts, received_at) VALUES ('activity', ?1, 'create', 1, ?2, 'failed', 3, ?2)",
			).bind(seq + 903, currentNow - 300),
			env.DB.prepare(
				"INSERT INTO webhook_events (object_type, object_id, aspect_type, owner_id, event_time, status, attempts, received_at) VALUES ('activity', ?1, 'create', 1, ?2, 'failed', 5, ?2)",
			).bind(seq + 904, currentNow - 900),
			// Backfills: 1 pending + 1 running (incomplete = 2), 1 failed
			env.DB.prepare(
				"INSERT INTO backfill_jobs (user_id, next_page, status, updated_at) VALUES (?1, 1, 'pending', ?2)",
			).bind(adminUser.userId, currentNow),
			env.DB.prepare(
				"INSERT INTO backfill_jobs (user_id, next_page, status, updated_at) VALUES (?1, 2, 'running', ?2)",
			).bind(memberUser.userId, currentNow),
			env.DB.prepare(
				"INSERT INTO backfill_jobs (user_id, next_page, status, updated_at) VALUES (?1, 1, 'failed', ?2)",
			).bind(reauthActiveUser.userId, currentNow),
			// Suspects: 1 suspect open (tính), 1 watch open (không tính), 1 suspect cleared (không tính)
			env.DB.prepare(
				"INSERT INTO user_suspicion (event_id, user_id, score, level, review_status, updated_at) VALUES (?1, ?2, 78, 'suspect', 'open', ?3)",
			).bind(awaitingEv.eventId, memberUser.userId, currentNow),
			env.DB.prepare(
				"INSERT INTO user_suspicion (event_id, user_id, score, level, review_status, updated_at) VALUES (?1, ?2, 42, 'watch', 'open', ?3)",
			).bind(awaitingEv.eventId, adminUser.userId, currentNow),
			env.DB.prepare(
				"INSERT INTO user_suspicion (event_id, user_id, score, level, review_status, updated_at) VALUES (?1, ?2, 81, 'suspect', 'cleared', ?3)",
			).bind(awaitingEv.eventId, reauthActiveUser.userId, currentNow),
			// Appeals: 1 open
			env.DB.prepare(
				"INSERT INTO block_appeals (block_id, user_id, message, status, created_at) VALUES (?1, ?2, 'Xin xem xét lại kết quả', 'open', ?3)",
			).bind(blockInsert?.id ?? 0, memberUser.userId, currentNow),
		]);

		// Lưu rate limit trực tiếp qua StravaClient để xác thực tích hợp đầu-cuối với /api/admin/health
		const rlClient = new StravaClient({
			db: env.DB,
			clientId: env.STRAVA_CLIENT_ID,
			clientSecret: env.STRAVA_CLIENT_SECRET,
			tokenEncKey: env.TOKEN_ENC_KEY,
			now: () => currentNow + 120,
			fetch: async () =>
				new Response(JSON.stringify({ id: 1 }), {
					status: 200,
					headers: {
						"Content-Type": "application/json",
						"X-RateLimit-Limit": "200,2000",
						"X-RateLimit-Usage": "44,512",
					},
				}),
		});
		await rlClient.request(adminUser.userId, "/athlete");

		currentNow = NOW + 600; // Đúng bằng 2 chu kỳ của */5 (600s) -> chưa stale (`> 600` mới stale)
		const populatedRes = await app.request(
			`${ORIGIN}/api/admin/health`,
			{ headers: { Cookie: adminCookie } },
			env,
		);
		expect(populatedRes.status).toBe(200);
		const rawBodyText = await populatedRes.text();
		const populated = adminHealthResponseSchema.parse(JSON.parse(rawBodyText));

		expect(populated).toMatchObject({
			ok: false, // webhooks.failed === 1 -> ok = false
			checked_at: NOW + 600,
			webhooks: {
				pending: 2,
				failed: 1,
				oldest_pending_at: NOW - 420,
			},
			backfills: {
				incomplete: 2,
				failed: 1,
			},
			strava_rate_limit: {
				limit_15m: 200,
				usage_15m: 44,
				limit_daily: 2000,
				usage_daily: 512,
				updated_at: NOW + 120,
			},
			reauth_required_users: 1,
			ops: {
				events_awaiting_finalize: 1,
				open_suspects: 1,
				open_appeals: 1,
			},
		});
		expect(populated.crons.every((c) => c.stale === false)).toBe(true);

		// Xoá webhook failed và đẩy đồng hồ sang NOW + 601 (> 2 chu kỳ 300s của */5) -> stale = true, ok = false
		await env.DB.prepare(
			"UPDATE webhook_events SET status = 'done' WHERE status = 'failed'",
		).run();
		currentNow = NOW + 601;
		const staleRes = await app.request(
			`${ORIGIN}/api/admin/health`,
			{ headers: { Cookie: adminCookie } },
			env,
		);
		const staleHealth = adminHealthResponseSchema.parse(await staleRes.json());
		expect(staleHealth.webhooks.failed).toBe(0);
		expect(staleHealth.crons[0]).toMatchObject({
			cron: CRON_EVERY_5_MIN,
			expected_interval_sec: 300,
			stale: true,
		});
		expect(staleHealth.crons[1]?.stale).toBe(false);
		expect(staleHealth.crons[2]?.stale).toBe(false);
		expect(staleHealth.ok).toBe(false);

		// Bảo mật: tuyệt đối không lộ token hay strava_athlete_id trong JSON
		expect(rawBodyText).not.toContain("acc-secret-");
		expect(rawBodyText).not.toContain("ref-secret-");
		expect(rawBodyText).not.toContain("strava_athlete_id");
		expect(rawBodyText).not.toContain(String(adminUser.athleteId));
		expect(rawBodyText).not.toContain(String(memberUser.athleteId));
	});

	it("7) [BR-30] handles 429 RateLimitedError in 0 */3 * * * without advancing athlete cursor, and keeps expireUserBlocks batch atomic on failure", async () => {
		const admin = await seedUser({ role: "admin" });
		const runner = await seedUser({ status: "active" });
		const { eventId } = await seedEvent({ status: "running", published: 1 });
		await env.DB.prepare(
			"INSERT INTO event_participants (event_id, user_id, joined_at) VALUES (?1, ?2, ?3)",
		)
			.bind(eventId, runner.userId, START_AT)
			.run();

		// 7a) 429 trên listActivities -> dừng ngay với stoppedReason = "rate_limited", không cập nhật con trỏ user
		const rateLimitedRes = await runCronSchedule(CRON_EVERY_3_HOURS, env, {
			now: () => NOW,
			cronLogSink: () => {},
			stravaFetch: async () =>
				new Response(JSON.stringify({ message: "Rate Limit Exceeded" }), {
					status: 429,
					headers: {
						"Content-Type": "application/json",
						"X-RateLimit-Limit": "200,2000",
						"X-RateLimit-Usage": "201,850",
					},
				}),
		});
		expect(rateLimitedRes).toMatchObject({
			kind: "three_hour_reconcile",
			candidatesTotal: 1,
			usersProcessed: 0,
			stoppedByBudget: true,
			stoppedReason: "rate_limited",
		});
		const cursorsAfter429 = await readAppStateValue<Record<string, number>>(
			env.DB,
			"reconcile:user_cursors",
		);
		expect(cursorsAfter429).toBeNull();

		// 7b) Atomic batch cho expireUserBlocks: nếu câu lệnh cuối trong db.batch lỗi thì không đổi user_blocks lẫn không có audit
		const blockRow = await env.DB.prepare(
			`INSERT INTO user_blocks (user_id, event_id, status, reason_code, reason_public, reason_internal, blocked_by, blocked_at, expires_at)
			 VALUES (?1, ?2, 'active', 'OTHER', 'Tạm chặn', 'Kiểm tra nguyên tử batch hết hạn', ?3, ?4, ?5)
			 RETURNING id`,
		)
			.bind(runner.userId, eventId, admin.userId, NOW - 3600, NOW - 1)
			.first<{ id: number }>();
		const blockId = blockRow?.id ?? 0;

		const failingBatchDb = new Proxy(env.DB, {
			get(target, prop, receiver) {
				if (prop === "batch") {
					return (stmts: D1PreparedStatement[]) => {
						const hasExpireAudit = stmts.length === 3;
						if (hasExpireAudit) {
							return target.batch([
								...stmts,
								target.prepare("INSERT INTO non_existent_table_xyz VALUES (1)"),
							]);
						}
						return target.batch(stmts);
					};
				}
				const value = Reflect.get(target, prop, receiver);
				return typeof value === "function" ? value.bind(target) : value;
			},
		});

		await expect(
			runCronSchedule(
				CRON_EVERY_5_MIN,
				{ ...env, DB: failingBatchDb },
				{ now: () => NOW, cronLogSink: () => {} },
			),
		).rejects.toThrow();

		const blockStillActive = await env.DB.prepare(
			"SELECT status FROM user_blocks WHERE id = ?1",
		)
			.bind(blockId)
			.first<{ status: string }>();
		expect(blockStillActive?.status).toBe("active");

		const strayAudit = await env.DB.prepare(
			"SELECT COUNT(*) AS cnt FROM audit_logs WHERE action = 'expire_block' AND target_id = ?1",
		)
			.bind(String(runner.userId))
			.first<{ cnt: number }>();
		expect(strayAudit?.cnt).toBe(0);
	});
});
