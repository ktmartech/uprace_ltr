import {
	createExecutionContext,
	env,
	runDurableObjectAlarm,
	waitOnExecutionContext,
} from "cloudflare:test";
import {
	adminAppealRowSchema,
	adminAppealsListResponseSchema,
	adminBlockRowSchema,
	adminBlocksListResponseSchema,
	DEFAULT_PUBLIC_BLOCK_REASONS,
	suspectsListResponseSchema,
	userRiskResponseSchema,
} from "@shared/admin";
import { errorResponseSchema } from "@shared/errors";
import type { EventStatus } from "@shared/events";
import {
	individualLeaderboardResponseSchema,
	wsLeaderboardMessageSchema,
	wsTeamLeaderboardMessageSchema,
} from "@shared/leaderboard";
import {
	appealCreatedResponseSchema,
	CONSENT_VERSION,
	meResponseSchema,
	myProgressSchema,
} from "@shared/me";
import { DEFAULT_RULES, type Rules } from "@shared/rules";
import { afterEach, describe, expect, it } from "vitest";
import { encrypt } from "../src/auth/crypto";
import {
	createSession,
	setSessionCookie,
	type UserRole,
} from "../src/auth/session";
import { type AppOptions, createApp } from "../src/index";
import { type AdminRouteOptions, createAdminRoutes } from "../src/routes/admin";
import { createAdminModerationRoutes } from "../src/routes/admin/moderation";
import { evaluateUser } from "../src/scoring/evaluate-user";
import { isBlocked } from "../src/services/event-access";
import {
	ATHLETE_ACTIVITIES_SUMMARY_PAGE,
	WATCH_RUN_DETAIL,
} from "./fixtures/strava-activities";
import {
	atOrThrow,
	cleanupRealtimeRoomsAndSockets,
	getRoomStub,
	openLiveWebSocket,
} from "./helpers/realtime-ws";

const ORIGIN = "https://race.tenclb.vn";
const BASE_NOW = 1_796_600_000;

const activeClientSockets: WebSocket[] = [];
const activeRoomEventIds = new Set<number>();

afterEach(async () => {
	await cleanupRealtimeRoomsAndSockets(activeClientSockets, activeRoomEventIds);
});

let seq = 85_000_000 + Math.floor(Math.random() * 500_000);

function nextSeq(): number {
	seq += 1;
	return seq;
}

function buildModerationTestApp(opts: AppOptions & AdminRouteOptions = {}) {
	const nowFn = opts.now ?? (() => BASE_NOW);
	const app = createApp({
		...opts,
		now: nowFn,
		requestLogSink: () => {},
	});
	const admin = createAdminRoutes({
		...opts,
		now: nowFn,
	});
	admin.route(
		"/",
		createAdminModerationRoutes({
			...opts,
			now: nowFn,
		}),
	);
	app.route("/api/admin", admin);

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

async function seedUser(
	opts: {
		role?: UserRole;
		sex?: "M" | "F" | null;
		withToken?: boolean;
		nowSec?: number;
	} = {},
): Promise<{ id: number; athleteId: number }> {
	const athleteId = nextSeq();
	const nowSec = opts.nowSec ?? BASE_NOW;
	const row = await env.DB.prepare(
		`INSERT INTO users (
		   strava_athlete_id, display_name, avatar_url, sex, role, status, consent_at, consent_version
		 ) VALUES (?1, ?2, 'https://dgalywyr863hv.cloudfront.net/u.jpg', ?3, ?4, 'active', ?5, ?6)
		 RETURNING id`,
	)
		.bind(
			athleteId,
			`VĐV #${athleteId}`,
			opts.sex === undefined ? "M" : opts.sex,
			opts.role ?? "member",
			nowSec - 1000,
			CONSENT_VERSION,
		)
		.first<{ id: number }>();
	if (!row) throw new Error("Failed to seed user");

	if (opts.withToken) {
		await env.DB.prepare(
			"INSERT INTO strava_tokens (user_id, access_token_enc, refresh_token_enc, expires_at, scope) VALUES (?1, ?2, ?3, ?4, 'read,activity:read_all')",
		)
			.bind(
				row.id,
				await encrypt("access-tok-admin-resync", env.TOKEN_ENC_KEY),
				await encrypt("refresh-tok-admin-resync", env.TOKEN_ENC_KEY),
				nowSec + 86_400,
			)
			.run();
	}

	return { id: row.id, athleteId };
}

async function seedEvent(
	opts: {
		status?: EventStatus;
		rules?: Rules;
		hasTeams?: boolean;
		nowSec?: number;
	} = {},
): Promise<{ id: number; slug: string; startAt: number; endAt: number }> {
	const n = nextSeq();
	const nowSec = opts.nowSec ?? BASE_NOW;
	const slug = `mod-ev-${n}`;
	const status = opts.status ?? "running";
	const startAt = nowSec - 5 * 86_400;
	const endAt = nowSec + 10 * 86_400;
	const rules = opts.rules ?? DEFAULT_RULES;

	const row = await env.DB.prepare(
		`INSERT INTO events (
		   slug, name, category, timezone, registration_open_at, start_at, end_at,
		   team_lock_at, grace_hours, has_teams, status, rules_json, published, finalized_at
		 ) VALUES (?1, ?2, 'team_battle', 'Asia/Ho_Chi_Minh', ?3, ?4, ?5, ?6, 72, ?7, ?8, ?9, 1, ?10)
		 RETURNING id`,
	)
		.bind(
			slug,
			`Giải Giám Sát ${n}`,
			startAt - 86_400,
			startAt,
			endAt,
			endAt,
			opts.hasTeams === false ? 0 : 1,
			status,
			JSON.stringify(rules),
			status === "finalized" ? nowSec - 60 : null,
		)
		.first<{ id: number }>();
	if (!row) throw new Error("Failed to seed event");
	return { id: row.id, slug, startAt, endAt };
}

async function seedTeam(eventId: number, name: string): Promise<number> {
	const row = await env.DB.prepare(
		"INSERT INTO teams (event_id, name) VALUES (?1, ?2) RETURNING id",
	)
		.bind(eventId, name)
		.first<{ id: number }>();
	if (!row) throw new Error("Failed to seed team");
	return row.id;
}

async function seedValidRunAndEvaluate(params: {
	eventId: number;
	userId: number;
	teamId?: number | null;
	distanceKm: number;
	startAt: number;
	nowSec?: number;
}): Promise<number> {
	const actId = nextSeq();
	const nowSec = params.nowSec ?? BASE_NOW;
	const movingTimeS = Math.round(params.distanceKm * 330); // 5:30 /km

	await env.DB.batch([
		env.DB.prepare(
			`INSERT INTO event_participants (event_id, user_id, team_id, joined_at)
			 VALUES (?1, ?2, ?3, ?4)
			 ON CONFLICT(event_id, user_id) DO UPDATE SET team_id = excluded.team_id`,
		).bind(
			params.eventId,
			params.userId,
			params.teamId ?? null,
			params.startAt - 3600,
		),
		env.DB.prepare(
			`INSERT INTO activities (
			   id, user_id, sport_type, name, distance_m, moving_time_s, elapsed_time_s,
			   start_at, manual, trainer, has_gps, device_name, first_seen_at, fetched_at
			 ) VALUES (?1, ?2, 'Run', 'Morning Run', ?3, ?4, ?4, ?5, 0, 0, 1, 'Garmin Forerunner 265', ?5, ?5)`,
		).bind(
			actId,
			params.userId,
			params.distanceKm * 1000,
			movingTimeS,
			params.startAt,
		),
	]);

	await evaluateUser(env.DB, params.eventId, params.userId, nowSec);
	return actId;
}

async function signIn(
	app: ReturnType<typeof buildModerationTestApp>,
	userId: number,
): Promise<string> {
	const res = await app.request(
		`${ORIGIN}/auth/test-login/${userId}`,
		{ method: "POST", headers: { Origin: ORIGIN } },
		env,
	);
	const cookie = res.headers.getSetCookie()[0]?.split(";")[0] ?? "";
	expect(cookie).toMatch(/^sid=/);
	return cookie;
}

function call(
	app: ReturnType<typeof buildModerationTestApp>,
	method: string,
	path: string,
	opts: { cookie?: string; body?: unknown } = {},
) {
	const headers: Record<string, string> = { Origin: ORIGIN };
	if (opts.cookie) headers.Cookie = opts.cookie;
	if (opts.body !== undefined) headers["Content-Type"] = "application/json";
	return app.request(
		`${ORIGIN}${path}`,
		{
			method,
			headers,
			body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
		},
		env,
	);
}

async function expectError(res: Response, status: number, code: string) {
	expect(res.status).toBe(status);
	const body = errorResponseSchema.parse(await res.json());
	expect(body.error.code).toBe(code);
}

describe("T4.8 & T4.13 — Admin moderation, blocks, appeals, and user resync", () => {
	it("ca 9 [BR-18] [BR-29]: enforces guest -> 401, member -> 403 on all admin moderation routes, and REASON_REQUIRED on short/missing reasons", async () => {
		const app = buildModerationTestApp();
		const { id: memberId } = await seedUser({ role: "member" });
		const { id: adminId } = await seedUser({ role: "admin" });
		const ev = await seedEvent();

		const memberCookie = await signIn(app, memberId);
		const adminCookie = await signIn(app, adminId);

		const endpoints: Array<{ method: string; path: string; body?: unknown }> = [
			{ method: "GET", path: `/api/admin/events/${ev.id}/suspects` },
			{
				method: "GET",
				path: `/api/admin/users/${memberId}/risk?event_id=${ev.id}`,
			},
			{
				method: "POST",
				path: `/api/admin/users/${memberId}/suspicion/review`,
				body: {
					event_id: ev.id,
					status: "confirmed",
					note: "Lý do hợp lệ đủ mười ký tự",
				},
			},
			{
				method: "POST",
				path: `/api/admin/users/${memberId}/block`,
				body: {
					event_id: ev.id,
					reason_code: "RULE_VIOLATION",
					reason_internal: "Lý do nội bộ đủ mười ký tự",
				},
			},
			{
				method: "POST",
				path: "/api/admin/blocks/1/unblock",
				body: { note: "Lý do gỡ chặn đủ mười ký tự" },
			},
			{ method: "GET", path: "/api/admin/blocks" },
			{ method: "GET", path: "/api/admin/appeals" },
			{
				method: "POST",
				path: "/api/admin/appeals/1/resolve",
				body: {
					decision: "rejected",
					note: "Lý do từ chối đủ mười ký tự",
				},
			},
			{
				method: "POST",
				path: `/api/admin/users/${memberId}/resync`,
				body: { event_id: ev.id },
			},
		];

		for (const ep of endpoints) {
			await expectError(
				await call(app, ep.method, ep.path, { body: ep.body }),
				401,
				"UNAUTHENTICATED",
			);
			await expectError(
				await call(app, ep.method, ep.path, {
					cookie: memberCookie,
					body: ep.body,
				}),
				403,
				"FORBIDDEN",
			);
		}

		// Kiểm tra REASON_REQUIRED trên cả 4 endpoint phê duyệt của T4.8
		const approvalEndpoints: Array<{ path: string; body: unknown }> = [
			{
				path: `/api/admin/users/${memberId}/suspicion/review`,
				body: { event_id: ev.id, status: "cleared", note: "ngắn" },
			},
			{
				path: `/api/admin/users/${memberId}/block`,
				body: {
					event_id: ev.id,
					reason_code: "RULE_VIOLATION",
					reason_internal: "   9 ký tự  ".slice(0, 8),
				},
			},
			{
				path: "/api/admin/blocks/1/unblock",
				body: { note: "" },
			},
			{
				path: "/api/admin/appeals/1/resolve",
				body: { decision: "accepted", note: "     " },
			},
		];

		for (const ep of approvalEndpoints) {
			await expectError(
				await call(app, "POST", ep.path, {
					cookie: adminCookie,
					body: ep.body,
				}),
				400,
				"REASON_REQUIRED",
			);
		}
	});

	it("ca 14 [BR-17] [BR-30]: lists suspects in priority order, serves detailed user risk timeline, clears patterns for 14 days, and confirms suspicion WITHOUT auto-blocking", async () => {
		const app = buildModerationTestApp();
		const { id: adminId } = await seedUser({ role: "admin" });
		const { id: suspectUserId } = await seedUser({ role: "member" });
		const { id: watchUserId } = await seedUser({ role: "member" });
		const ev = await seedEvent();
		const teamId = await seedTeam(ev.id, "Đội Tia Chớp");

		const adminCookie = await signIn(app, adminId);

		const actReviewId = nextSeq();
		const actOverriddenValidId = nextSeq();
		await env.DB.batch([
			env.DB.prepare(
				"INSERT INTO event_participants (event_id, user_id, team_id, joined_at) VALUES (?1, ?2, ?3, ?4), (?1, ?5, NULL, ?4)",
			).bind(ev.id, suspectUserId, teamId, ev.startAt, watchUserId),
			env.DB.prepare(
				`INSERT INTO activities (
				   id, user_id, sport_type, name, distance_m, moving_time_s, elapsed_time_s,
				   start_at, manual, trainer, has_gps, device_name, gear_id, avg_hr, max_hr, avg_cadence,
				   polyline_hash, stream_hash, metrics_json, first_seen_at, fetched_at
				 ) VALUES
				   (?1, ?3, 'Run', 'Bài nghi vấn', 12000, 2400, 2500, ?5, 0, 0, 1, 'Unknown GPX', 'g123', 112, 130, 82, 'poly-h1', 'stream-h1', '{"gps_jump_count":5}', ?5, ?5),
				   (?2, ?3, 'Run', 'Bài đã duyệt', 8000, 2400, 2420, ?6, 0, 0, 1, 'Garmin', NULL, 152, 171, 88, 'poly-h2', NULL, NULL, ?6, ?6)`,
			).bind(
				actReviewId,
				actOverriddenValidId,
				suspectUserId,
				watchUserId,
				BASE_NOW - 7 * 86_400, // đúng 1 nửa đời (7 ngày) -> decay = 0.5
				BASE_NOW - 86_400,
			),
			env.DB.prepare(
				"INSERT INTO activity_changes (activity_id, field, old_value, new_value, changed_at) VALUES (?1, 'sport_type', 'Ride', 'Run', ?2)",
			).bind(actReviewId, BASE_NOW - 3600),
			env.DB.prepare(
				`INSERT INTO activity_results (
				   event_id, activity_id, user_id, auto_status, reasons_json, risk_score,
				   override_status, override_reason, final_status, local_date, distance_km, counted_km, multiplier, points_km, evaluated_at
				 ) VALUES
				   (?1, ?2, ?4, 'review', '["GPS_JUMPS","PACE_FASTER_THAN_HR"]', 40, NULL, NULL, 'review', '2026-11-25', 12, 0, 1, 0, ?6),
				   (?1, ?3, ?4, 'review', '["GPS_JUMPS"]', 20, 'valid', 'Đã xác minh tracklog thật', 'valid', '2026-12-01', 8, 8, 1, 8, ?6)`,
			).bind(
				ev.id,
				actReviewId,
				actOverriddenValidId,
				suspectUserId,
				watchUserId,
				BASE_NOW,
			),
			env.DB.prepare(
				`INSERT INTO user_suspicion (
				   event_id, user_id, score, level, reasons_json, review_status, cleared_patterns_json,
				   first_flagged_at, last_level_change_at, reviewed_at, updated_at
				 ) VALUES
				   (?1, ?2, 75, 'suspect', '[{"code":"RETYPED","points":40,"activity_id":1},{"code":"GPS_JUMPS","points":20},{"code":"PACE_FASTER_THAN_HR","points":10},{"code":"UNUSUAL_START","points":5}]', 'open', '{}', ?4, ?4, NULL, ?4),
				   (?1, ?3, 42, 'watch', '[{"code":"REPEATED_REVIEW","points":20}]', 'open', '{}', ?4, ?5, ?4, ?4)`,
			).bind(ev.id, suspectUserId, watchUserId, BASE_NOW - 100, BASE_NOW - 200),
		]);

		// 1. GET /events/:id/suspects -> suspect đứng trước watch, top_reasons cắt tối đa 3, is_new chính xác
		const listRes = await call(
			app,
			"GET",
			`/api/admin/events/${ev.id}/suspects`,
			{ cookie: adminCookie },
		);
		expect(listRes.status).toBe(200);
		const suspectsList = suspectsListResponseSchema.parse(await listRes.json());
		expect(suspectsList.items.map((i) => i.user_id)).toEqual([
			suspectUserId,
			watchUserId,
		]);
		expect(suspectsList.items[0]).toMatchObject({
			user_id: suspectUserId,
			team_id: teamId,
			team_name: "Đội Tia Chớp",
			score: 75,
			level: "suspect",
			review_count: 1,
			rejected_count: 0,
			is_blocked: false,
			is_new: true,
		});
		expect(suspectsList.items[0]?.top_reasons).toHaveLength(3);
		expect(suspectsList.items[1]?.is_new).toBe(false);

		// 2. GET /users/:id/risk?event_id= -> trả đầy đủ timeline, decayed_points (0 khi override valid; 40 * 0.5 = 20 sau 7 ngày), changes
		const riskRes = await call(
			app,
			"GET",
			`/api/admin/users/${suspectUserId}/risk?event_id=${ev.id}`,
			{ cookie: adminCookie },
		);
		expect(riskRes.status).toBe(200);
		const risk = userRiskResponseSchema.parse(await riskRes.json());
		expect(risk.user.team_name).toBe("Đội Tia Chớp");
		expect(risk.suspicion.level).toBe("suspect");
		expect(risk.activities).toHaveLength(2);
		const overriddenItem = risk.activities.find(
			(a) => a.activity_id === actOverriddenValidId,
		);
		const reviewItem = risk.activities.find(
			(a) => a.activity_id === actReviewId,
		);
		expect(overriddenItem?.decayed_points).toBe(0);
		expect(reviewItem?.decayed_points).toBe(20);
		expect(reviewItem?.polyline_hash).toBe("poly-h1");
		expect(reviewItem?.stream_hash).toBe("stream-h1");
		expect(reviewItem?.gear_id).toBe("g123");
		expect(reviewItem?.metrics).toEqual({ gps_jump_count: 5 });
		expect(risk.changes).toEqual([
			expect.objectContaining({
				activity_id: actReviewId,
				field: "sport_type",
				old_value: "Ride",
				new_value: "Run",
			}),
		]);

		// 3. POST /users/:id/suspicion/review (cleared) -> miễn 14 ngày + audit clear_suspect + giảm điểm
		const clearRes = await call(
			app,
			"POST",
			`/api/admin/users/${suspectUserId}/suspicion/review`,
			{
				cookie: adminCookie,
				body: {
					event_id: ev.id,
					status: "cleared",
					clear_patterns: ["RETYPED", "GPS_JUMPS"],
					note: "Đã kiểm tra đồng hồ và xác nhận nhiễu GPS toà nhà",
				},
			},
		);
		expect(clearRes.status).toBe(200);
		const clearBody = (await clearRes.json()) as {
			review_status: string;
			cleared_patterns: Record<string, number>;
			score: number;
		};
		expect(clearBody.review_status).toBe("cleared");
		expect(clearBody.cleared_patterns).toEqual({
			RETYPED: BASE_NOW + 14 * 86_400,
			GPS_JUMPS: BASE_NOW + 14 * 86_400,
		});
		expect(clearBody.score).toBeLessThan(30);

		// 4. POST /users/:id/suspicion/review (confirmed) -> chỉ ghi nhận + audit, KHÔNG TỰ TẠO user_blocks [BR-17]
		const confirmRes = await call(
			app,
			"POST",
			`/api/admin/users/${watchUserId}/suspicion/review`,
			{
				cookie: adminCookie,
				body: {
					event_id: ev.id,
					status: "confirmed",
					note: "Xác nhận có dấu hiệu bất thường cần theo dõi sát",
				},
			},
		);
		expect(confirmRes.status).toBe(200);

		const autoBlockCnt = await env.DB.prepare(
			"SELECT COUNT(*) AS cnt FROM user_blocks WHERE user_id IN (?1, ?2)",
		)
			.bind(suspectUserId, watchUserId)
			.first<{ cnt: number }>();
		expect(autoBlockCnt?.cnt).toBe(0);

		const clearAudits = await env.DB.prepare(
			"SELECT result, reason FROM audit_logs WHERE event_id = ?1 AND action = 'clear_suspect' ORDER BY id ASC",
		)
			.bind(ev.id)
			.all<{ result: string; reason: string }>();
		expect(clearAudits.results).toEqual([
			{
				result: "cleared",
				reason: "Đã kiểm tra đồng hồ và xác nhận nhiễu GPS toà nhà",
			},
			{
				result: "confirmed",
				reason: "Xác nhận có dấu hiệu bất thường cần theo dõi sát",
			},
		]);
	});

	it("ca 5 & ca 6 [BR-18] [BR-19] [BR-30]: blocking sets rank=null, deducts team km, and pushes live WS snapshot; unblocking re-evaluates and restores exact rank & team km", async () => {
		const app = buildModerationTestApp();
		const { id: adminId } = await seedUser({ role: "admin" });
		const { id: runnerA } = await seedUser({ role: "member" });
		const { id: runnerB } = await seedUser({ role: "member" });
		const ev = await seedEvent();
		const teamAlpha = await seedTeam(ev.id, "Đội Alpha");

		// Runner A: 25 km (hạng 1), Runner B: 15 km (hạng 2), cùng Đội Alpha (tổng 40 km)
		await seedValidRunAndEvaluate({
			eventId: ev.id,
			userId: runnerA,
			teamId: teamAlpha,
			distanceKm: 25,
			startAt: ev.startAt + 3600,
		});
		await seedValidRunAndEvaluate({
			eventId: ev.id,
			userId: runnerB,
			teamId: teamAlpha,
			distanceKm: 15,
			startAt: ev.startAt + 7200,
		});

		const adminCookie = await signIn(app, adminId);
		const viewerCookie = await signIn(app, runnerB);

		// Mở kết nối WebSocket live để kiểm chứng DO phát snapshot mới khi chặn/gỡ chặn
		const roomStub = getRoomStub(ev.id, activeRoomEventIds);
		const liveConn = await openLiveWebSocket({
			app,
			testEnv: env,
			appOrigin: ORIGIN,
			slug: ev.slug,
			cookie: viewerCookie,
			activeClientSockets,
		});
		// Khi nâng cấp kết nối, DO phát 3 khung khởi tạo: [0]=hello, [1]=leaderboard, [2]=team_leaderboard
		await liveConn.waitForCount(3);

		// ─── Ca 5: Admin chặn Runner A (không truyền reason_public -> dùng mặc định theo mã) ───
		const blockRes = await call(
			app,
			"POST",
			`/api/admin/users/${runnerA}/block`,
			{
				cookie: adminCookie,
				body: {
					event_id: ev.id,
					reason_code: "RULE_VIOLATION",
					reason_internal: "Vi phạm thể lệ sử dụng phương tiện hỗ trợ",
				},
			},
		);
		expect(blockRes.status).toBe(201);
		const createdBlock = adminBlockRowSchema.parse(await blockRes.json());
		expect(createdBlock.reason_public).toBe(
			DEFAULT_PUBLIC_BLOCK_REASONS.RULE_VIOLATION,
		);
		expect(createdBlock.status).toBe("active");

		// Chặn trùng cùng phạm vi -> 409 ALREADY_BLOCKED
		await expectError(
			await call(app, "POST", `/api/admin/users/${runnerA}/block`, {
				cookie: adminCookie,
				body: {
					event_id: ev.id,
					reason_code: "OTHER",
					reason_internal: "Chặn trùng lần hai cùng sự kiện",
				},
			}),
			409,
			"ALREADY_BLOCKED",
		);

		// Chạy alarm debounce của LeaderboardRoom DO -> broadcast [3]=leaderboard + [4]=team_leaderboard
		const ranBlockAlarm = await runDurableObjectAlarm(roomStub);
		expect(ranBlockAlarm).toBe(true);
		await liveConn.waitForCount(5);

		const wsIndBlocked = wsLeaderboardMessageSchema.parse(
			liveConn.parsedMessages[3],
		);
		const wsTeamBlocked = wsTeamLeaderboardMessageSchema.parse(
			liveConn.parsedMessages[4],
		);
		expect(wsIndBlocked.rows).toEqual([
			expect.objectContaining({
				rank: 1,
				user_id: runnerB,
				points_km: 15,
				status: "ok",
			}),
			expect.objectContaining({
				rank: null,
				user_id: runnerA,
				points_km: null,
				total_km: null,
				valid_days: null,
				finished: false,
				status: "blocked",
				block_public_reason: DEFAULT_PUBLIC_BLOCK_REASONS.RULE_VIOLATION,
			}),
		]);
		expect(wsTeamBlocked.rows[0]).toMatchObject({
			team_id: teamAlpha,
			member_count: 1,
			points_km: 15,
			total_km: 15,
		});

		// ─── Ca 6: Admin gỡ chặn Runner A -> chấm lại, phục hồi đúng hạng #1 & tổng km đội 40 km ───
		const unblockRes = await call(
			app,
			"POST",
			`/api/admin/blocks/${createdBlock.id}/unblock`,
			{
				cookie: adminCookie,
				body: {
					note: "BTC đối soát lại dữ liệu Garmin gốc hoàn toàn hợp lệ",
				},
			},
		);
		expect(unblockRes.status).toBe(200);
		const liftedBlock = adminBlockRowSchema.parse(await unblockRes.json());
		expect(liftedBlock.status).toBe("lifted");
		expect(liftedBlock.lifted_by).toBe(adminId);
		expect(liftedBlock.lift_note).toBe(
			"BTC đối soát lại dữ liệu Garmin gốc hoàn toàn hợp lệ",
		);

		const ranUnblockAlarm = await runDurableObjectAlarm(roomStub);
		expect(ranUnblockAlarm).toBe(true);
		await liveConn.waitForCount(7);

		const wsIndRestored = wsLeaderboardMessageSchema.parse(
			liveConn.parsedMessages[5],
		);
		const wsTeamRestored = wsTeamLeaderboardMessageSchema.parse(
			liveConn.parsedMessages[6],
		);
		expect(
			wsIndRestored.rows.map((r) => [r.rank, r.user_id, r.points_km]),
		).toEqual([
			[1, runnerA, 25],
			[2, runnerB, 15],
		]);
		expect(wsTeamRestored.rows[0]).toMatchObject({
			team_id: teamAlpha,
			member_count: 2,
			points_km: 40,
			total_km: 40,
		});

		// Kiểm tra audit_logs có đủ block_user + unblock_user, và bản ghi user_blocks vẫn lưu trữ (status='lifted')
		const audits = await env.DB.prepare(
			"SELECT action, result, reason FROM audit_logs WHERE event_id = ?1 ORDER BY id ASC",
		)
			.bind(ev.id)
			.all<{ action: string; result: string; reason: string }>();
		expect(audits.results).toEqual([
			{
				action: "block_user",
				result: "blocked",
				reason: "Vi phạm thể lệ sử dụng phương tiện hỗ trợ",
			},
			{
				action: "unblock_user",
				result: "lifted",
				reason: "BTC đối soát lại dữ liệu Garmin gốc hoàn toàn hợp lệ",
			},
		]);
	});

	it("ca 7 & ca 8 [BR-19]: active block rejects POST /join & PUT /team with 403 BLOCKED, while expired expires_at is immediately treated as unblocked by isBlocked", async () => {
		let currentNow = BASE_NOW;
		const app = buildModerationTestApp({ now: () => currentNow });
		const { id: adminId } = await seedUser({ role: "admin" });
		const { id: targetUserId } = await seedUser({ role: "member" });
		const ev = await seedEvent();
		const team1 = await seedTeam(ev.id, "Đội 1");

		const adminCookie = await signIn(app, adminId);
		const userCookie = await signIn(app, targetUserId);

		// Chặn có thời hạn 300 giây
		const blockRes = await call(
			app,
			"POST",
			`/api/admin/users/${targetUserId}/block`,
			{
				cookie: adminCookie,
				body: {
					event_id: ev.id,
					reason_code: "OTHER",
					reason_internal: "Tạm chặn 5 phút để kiểm tra hồ sơ",
					expires_at: currentNow + 300,
				},
			},
		);
		expect(blockRes.status).toBe(201);

		expect(await isBlocked(env.DB, targetUserId, ev.id, currentNow)).toBe(true);

		// Ca 8: Đang bị chặn gọi POST /join -> 403 BLOCKED
		await expectError(
			await call(app, "POST", `/api/events/${ev.slug}/join`, {
				cookie: userCookie,
				body: { team_id: team1 },
			}),
			403,
			"BLOCKED",
		);

		// Ca 7: Khi thời gian vượt qua expires_at (ngay cả khi cron */5 chưa chạy) -> isBlocked = false, cho phép join!
		currentNow = BASE_NOW + 301;
		expect(await isBlocked(env.DB, targetUserId, ev.id, currentNow)).toBe(
			false,
		);

		const joinRes = await call(app, "POST", `/api/events/${ev.slug}/join`, {
			cookie: userCookie,
			body: { team_id: team1 },
		});
		expect(joinRes.status).toBe(200);
	});

	it("ca 10 & ca 11 [BR-20] [BR-30]: rejects self-resolution by blocking admin (403 APPEAL_SAME_ADMIN), and resolves accepted/rejected appeals atomically with audit_logs", async () => {
		const app = buildModerationTestApp();
		const { id: admin1 } = await seedUser({ role: "admin" });
		const { id: admin2 } = await seedUser({ role: "admin" });
		const { id: runnerId } = await seedUser({ role: "member" });
		const ev = await seedEvent();

		await seedValidRunAndEvaluate({
			eventId: ev.id,
			userId: runnerId,
			distanceKm: 18,
			startAt: ev.startAt + 3600,
		});

		const admin1Cookie = await signIn(app, admin1);
		const admin2Cookie = await signIn(app, admin2);
		const runnerCookie = await signIn(app, runnerId);

		// Admin 1 chặn runner
		const blockRes = await call(
			app,
			"POST",
			`/api/admin/users/${runnerId}/block`,
			{
				cookie: admin1Cookie,
				body: {
					event_id: ev.id,
					reason_code: "COPIED_DATA",
					reason_internal: "Nghi vấn chạy chung file GPX với tài khoản khác",
				},
			},
		);
		const block = adminBlockRowSchema.parse(await blockRes.json());

		// Runner gửi kháng nghị
		const appealCreateRes = await call(app, "POST", "/api/me/appeals", {
			cookie: runnerCookie,
			body: {
				block_id: block.id,
				message: "Hôm đó nhóm CLB chạy pacer cùng nhau, tôi có ảnh xuất phát!",
			},
		});
		expect(appealCreateRes.status).toBe(201);
		const appeal = appealCreatedResponseSchema.parse(
			await appealCreateRes.json(),
		);

		// Kiểm tra GET /api/admin/blocks & GET /api/admin/appeals
		const blocksList = adminBlocksListResponseSchema.parse(
			await (
				await call(
					app,
					"GET",
					`/api/admin/blocks?status=active&event_id=${ev.id}`,
					{ cookie: admin2Cookie },
				)
			).json(),
		);
		expect(blocksList.items[0]?.open_appeal_id).toBe(appeal.id);

		const appealsList = adminAppealsListResponseSchema.parse(
			await (
				await call(
					app,
					"GET",
					`/api/admin/appeals?status=open&event_id=${ev.id}`,
					{ cookie: admin2Cookie },
				)
			).json(),
		);
		expect(appealsList.items).toHaveLength(1);
		expect(appealsList.items[0]?.id).toBe(appeal.id);

		// Ca 11 [BR-20]: Admin 1 (người đã chặn) tự duyệt kháng nghị -> 403 APPEAL_SAME_ADMIN
		await expectError(
			await call(app, "POST", `/api/admin/appeals/${appeal.id}/resolve`, {
				cookie: admin1Cookie,
				body: {
					decision: "accepted",
					note: "Tự ý duyệt kháng nghị của chính mình",
				},
			}),
			403,
			"APPEAL_SAME_ADMIN",
		);

		// Ca 10: Admin 2 chấp nhận kháng nghị -> gỡ chặn + đóng kháng nghị + 2 dòng audit trong 1 batch + chấm lại + mất banner
		const resolveRes = await call(
			app,
			"POST",
			`/api/admin/appeals/${appeal.id}/resolve`,
			{
				cookie: admin2Cookie,
				body: {
					decision: "accepted",
					note: "Đã xác minh ảnh chạy nhóm pacer hoàn toàn hợp lệ",
				},
			},
		);
		expect(resolveRes.status).toBe(200);
		const resolved = adminAppealRowSchema.parse(await resolveRes.json());
		expect(resolved.status).toBe("accepted");
		expect(resolved.resolved_by).toBe(admin2);

		// Xử lý lại kháng nghị đã đóng -> 409
		await expectError(
			await call(app, "POST", `/api/admin/appeals/${appeal.id}/resolve`, {
				cookie: admin2Cookie,
				body: {
					decision: "rejected",
					note: "Thử xử lý lại kháng nghị đã đóng trước đó",
				},
			}),
			409,
			"VALIDATION_ERROR",
		);

		// Banner trên GET /api/me biến mất, BXH khôi phục hạng #1, audit có đủ resolve_appeal + unblock_user
		const meAfter = meResponseSchema.parse(
			await (
				await call(app, "GET", "/api/me", { cookie: runnerCookie })
			).json(),
		);
		expect(meAfter.blocks).toEqual([]);

		const lbAfter = individualLeaderboardResponseSchema.parse(
			await (
				await call(
					app,
					"GET",
					`/api/events/${ev.slug}/leaderboard?type=individual`,
					{ cookie: runnerCookie },
				)
			).json(),
		);
		expect(lbAfter.rows[0]).toMatchObject({
			rank: 1,
			user_id: runnerId,
			points_km: 18,
			status: "ok",
		});

		const audits = await env.DB.prepare(
			"SELECT action, result, actor_user_id FROM audit_logs WHERE event_id = ?1 ORDER BY id ASC",
		)
			.bind(ev.id)
			.all<{ action: string; result: string; actor_user_id: number }>();
		expect(audits.results).toEqual([
			{ action: "block_user", result: "blocked", actor_user_id: admin1 },
			{ action: "resolve_appeal", result: "accepted", actor_user_id: admin2 },
			{ action: "unblock_user", result: "lifted", actor_user_id: admin2 },
		]);

		// Trường hợp từ chối kháng nghị (decision = "rejected"): block giữ nguyên active, chỉ ghi 1 audit resolve_appeal(rejected)
		const secondBlockRes = await call(
			app,
			"POST",
			`/api/admin/users/${runnerId}/block`,
			{
				cookie: admin1Cookie,
				body: {
					event_id: ev.id,
					reason_code: "FALSE_SPORT",
					reason_internal: "Dữ liệu tốc độ giống xe đạp điện rõ rệt",
				},
			},
		);
		const secondBlock = adminBlockRowSchema.parse(await secondBlockRes.json());
		const secondAppealRes = await call(app, "POST", "/api/me/appeals", {
			cookie: runnerCookie,
			body: {
				block_id: secondBlock.id,
				message: "Xin BTC xem xét lại hoạt động buổi tối của tôi",
			},
		});
		const secondAppeal = appealCreatedResponseSchema.parse(
			await secondAppealRes.json(),
		);

		const rejectRes = await call(
			app,
			"POST",
			`/api/admin/appeals/${secondAppeal.id}/resolve`,
			{
				cookie: admin2Cookie,
				body: {
					decision: "rejected",
					note: "Biểu đồ tốc độ và cadence xác nhận đi xe, giữ nguyên lệnh chặn",
				},
			},
		);
		expect(rejectRes.status).toBe(200);
		expect(adminAppealRowSchema.parse(await rejectRes.json()).status).toBe(
			"rejected",
		);

		const meRejected = meResponseSchema.parse(
			await (
				await call(app, "GET", "/api/me", { cookie: runnerCookie })
			).json(),
		);
		expect(meRejected.blocks).toEqual([
			expect.objectContaining({
				id: secondBlock.id,
				appeal_status: "rejected",
			}),
		]);
	});

	it("ca 12 & ca 13 [BR-15] [BR-18] [BR-19] [BR-27]: global block applies across running events & new joins (leaving finalized events intact), and public_display=hidden hides blocked rows from leaderboard while keeping personal banner", async () => {
		const hiddenRules: Rules = {
			...DEFAULT_RULES,
			suspicion: {
				...DEFAULT_RULES.suspicion,
				public_display: "hidden",
			},
		};
		const app = buildModerationTestApp();
		const { id: adminId } = await seedUser({ role: "admin" });
		const { id: blockedId } = await seedUser({ role: "member" });
		const { id: cleanId } = await seedUser({ role: "member" });

		const evRunningHidden = await seedEvent({ rules: hiddenRules });
		const evNewUpcoming = await seedEvent({
			status: "upcoming",
			hasTeams: false,
		});
		const evFinalized = await seedEvent({
			status: "finalized",
			hasTeams: false,
		});

		await seedValidRunAndEvaluate({
			eventId: evRunningHidden.id,
			userId: blockedId,
			distanceKm: 20,
			startAt: evRunningHidden.startAt + 3600,
		});
		await seedValidRunAndEvaluate({
			eventId: evRunningHidden.id,
			userId: cleanId,
			distanceKm: 10,
			startAt: evRunningHidden.startAt + 3600,
		});
		await env.DB.prepare(
			`INSERT INTO user_event_stats (
			   event_id, user_id, total_km, points_km, valid_days, valid_activities, finished, blocked, reached_at, updated_at
			 ) VALUES (?1, ?2, 50, 50, 10, 10, 1, 0, ?3, ?3)`,
		)
			.bind(evFinalized.id, blockedId, BASE_NOW - 500)
			.run();

		const adminCookie = await signIn(app, adminId);
		const blockedCookie = await signIn(app, blockedId);
		const cleanCookie = await signIn(app, cleanId);

		// Ca 12: Chặn global (`event_id: null`)
		const globalBlockRes = await call(
			app,
			"POST",
			`/api/admin/users/${blockedId}/block`,
			{
				cookie: adminCookie,
				body: {
					event_id: null,
					reason_code: "SHARED_ACCOUNT",
					reason_public: "Tài khoản vi phạm quy chế chung của CLB",
					reason_internal: "Dùng chung tài khoản Strava trên nhiều thiết bị",
				},
			},
		);
		expect(globalBlockRes.status).toBe(201);

		// Giải đã finalized KHÔNG bị sửa `user_event_stats.blocked` [BR-15]
		const finalizedStats = await env.DB.prepare(
			"SELECT blocked FROM user_event_stats WHERE event_id = ?1 AND user_id = ?2",
		)
			.bind(evFinalized.id, blockedId)
			.first<{ blocked: number }>();
		expect(finalizedStats?.blocked).toBe(0);

		// Sự kiện mới sắp diễn ra cũng chặn không cho join -> 403 BLOCKED
		await expectError(
			await call(app, "POST", `/api/events/${evNewUpcoming.slug}/join`, {
				cookie: blockedCookie,
				body: {},
			}),
			403,
			"BLOCKED",
		);

		// Ca 13: `public_display = hidden` -> BXH không trả dòng người bị chặn cho người xem khác
		const lbRes = await call(
			app,
			"GET",
			`/api/events/${evRunningHidden.slug}/leaderboard?type=individual`,
			{ cookie: cleanCookie },
		);
		expect(lbRes.status).toBe(200);
		const lb = individualLeaderboardResponseSchema.parse(await lbRes.json());
		expect(lb.rows.map((r) => r.user_id)).toEqual([cleanId]);

		// Nhưng trang cá nhân của chính họ (`GET /api/me` & `GET /api/events/:slug/me`) vẫn thấy banner, KHÔNG lộ reason_internal/blocked_by
		const meRes = await call(app, "GET", "/api/me", { cookie: blockedCookie });
		const meText = await meRes.text();
		expect(meText).not.toMatch(/reason_internal|blocked_by|nhiều thiết bị/i);
		const me = meResponseSchema.parse(JSON.parse(meText));
		expect(me.blocks).toEqual([
			expect.objectContaining({
				scope: "global",
				reason_public: "Tài khoản vi phạm quy chế chung của CLB",
			}),
		]);

		const eventMeRes = await call(
			app,
			"GET",
			`/api/events/${evRunningHidden.slug}/me`,
			{ cookie: blockedCookie },
		);
		const eventMe = myProgressSchema.parse(await eventMeRes.json());
		expect(eventMe.blocked).toEqual({
			reason_public: "Tài khoản vi phạm quy chế chung của CLB",
			expires_at: null,
		});

		// Khi user đồng thời có cả chặn riêng sự kiện + chặn global: gỡ chặn sự kiện KHÔNG được hạ `user_event_stats.blocked` về 0 khi chặn global vẫn còn!
		const eventSpecificBlockRes = await call(
			app,
			"POST",
			`/api/admin/users/${blockedId}/block`,
			{
				cookie: adminCookie,
				body: {
					event_id: evRunningHidden.id,
					reason_code: "RULE_VIOLATION",
					reason_internal: "Thêm lệnh chặn riêng tại sự kiện đang chạy",
				},
			},
		);
		expect(eventSpecificBlockRes.status).toBe(201);
		const evBlock = adminBlockRowSchema.parse(
			await eventSpecificBlockRes.json(),
		);

		const liftEvOnlyRes = await call(
			app,
			"POST",
			`/api/admin/blocks/${evBlock.id}/unblock`,
			{
				cookie: adminCookie,
				body: {
					note: "Gỡ chặn riêng sự kiện nhưng chặn global vẫn đang active",
				},
			},
		);
		expect(liftEvOnlyRes.status).toBe(200);

		const stillBlockedStats = await env.DB.prepare(
			"SELECT blocked FROM user_event_stats WHERE event_id = ?1 AND user_id = ?2",
		)
			.bind(evRunningHidden.id, blockedId)
			.first<{ blocked: number }>();
		expect(stillBlockedStats?.blocked).toBe(1);
	});

	it("T4.13: POST /api/admin/users/:id/resync resets backfill_jobs to event window, writes resync_user audit in 1 batch, and runs backfill via waitUntil", async () => {
		const syncedActId = nextSeq();
		let stravaListCalls = 0;

		let targetAthleteId = 0;
		const app = buildModerationTestApp({
			stravaFetch: async (input) => {
				const url = new URL(
					typeof input === "string"
						? input
						: input instanceof URL
							? input.toString()
							: input.url,
				);
				if (url.pathname.endsWith("/athlete/activities")) {
					stravaListCalls += 1;
					const page = Number(url.searchParams.get("page") ?? "1");
					if (page === 1) {
						return Response.json([
							{
								...atOrThrow(ATHLETE_ACTIVITIES_SUMMARY_PAGE, 0),
								id: syncedActId,
								athlete: { id: targetAthleteId, resource_state: 1 },
								distance: 6000,
								moving_time: 1800,
								elapsed_time: 1820,
								start_date: new Date((BASE_NOW - 3600) * 1000).toISOString(),
							},
						]);
					}
					return Response.json([]);
				}
				return Response.json({
					...WATCH_RUN_DETAIL,
					id: syncedActId,
					athlete: { id: targetAthleteId, resource_state: 1 },
					distance: 6000,
					moving_time: 1800,
					elapsed_time: 1820,
					start_date: new Date((BASE_NOW - 3600) * 1000).toISOString(),
					device_name: "Garmin Forerunner 265",
					splits_metric: [],
				});
			},
		});

		const { id: adminId } = await seedUser({ role: "admin" });
		const target = await seedUser({ role: "member", withToken: true });
		targetAthleteId = target.athleteId;
		const ev = await seedEvent({ hasTeams: false });

		await env.DB.prepare(
			"INSERT INTO event_participants (event_id, user_id, joined_at) VALUES (?1, ?2, ?3)",
		)
			.bind(ev.id, target.id, ev.startAt)
			.run();

		const adminCookie = await signIn(app, adminId);

		// Dùng ExecutionContext thật để đợi waitUntil(runUserBackfill(...)) hoàn tất
		const ctx = createExecutionContext();
		const res = await app.fetch(
			new Request(`${ORIGIN}/api/admin/users/${target.id}/resync`, {
				method: "POST",
				headers: {
					Origin: ORIGIN,
					Cookie: adminCookie,
					"Content-Type": "application/json",
				},
				body: JSON.stringify({ event_id: ev.id }),
			}),
			env,
			ctx,
		);
		expect(res.status).toBe(200);
		expect(await res.json()).toEqual({ queued: true });

		await waitOnExecutionContext(ctx);
		expect(stravaListCalls).toBeGreaterThanOrEqual(1);

		const auditRow = await env.DB.prepare(
			"SELECT event_id, actor_user_id, action, target_type, target_id, reason, result FROM audit_logs WHERE action = 'resync_user' AND event_id = ?1",
		)
			.bind(ev.id)
			.first<Record<string, unknown>>();
		expect(auditRow).toEqual({
			event_id: ev.id,
			actor_user_id: adminId,
			action: "resync_user",
			target_type: "user",
			target_id: String(target.id),
			reason: null,
			result: "queued",
		});

		const stats = await env.DB.prepare(
			"SELECT total_km, valid_activities FROM user_event_stats WHERE event_id = ?1 AND user_id = ?2",
		)
			.bind(ev.id, target.id)
			.first<{ total_km: number; valid_activities: number }>();
		expect(stats).toEqual({ total_km: 6, valid_activities: 1 });
	});
});
