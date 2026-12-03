import { env } from "cloudflare:test";
import {
	overrideResponseSchema,
	reviewQueueResponseSchema,
} from "@shared/admin";
import { auditLogListResponseSchema } from "@shared/audit";
import { errorResponseSchema } from "@shared/errors";
import type { EventStatus } from "@shared/events";
import {
	CONSENT_VERSION,
	type MyActivityStatus,
	myActivitiesResponseSchema,
} from "@shared/me";
import { DEFAULT_RULES, type Rules } from "@shared/rules";
import { Hono } from "hono";
import { describe, expect, it } from "vitest";
import {
	createSession,
	setSessionCookie,
	type UserRole,
} from "../src/auth/session";
import type { LeaderboardRoom } from "../src/do/leaderboard-room";
import { type Env, envConfigMiddleware } from "../src/env";
import {
	type AppEnvConfig,
	appCsrf,
	appEtag,
	appRequestId,
	appSecureHeaders,
	handleAppError,
	handleNotFound,
} from "../src/middleware/common";
import { type AdminRouteOptions, createAdminRoutes } from "../src/routes/admin";
import {
	createAdminEventAuditRoutes,
	createAdminSystemAuditRoutes,
} from "../src/routes/admin/audit";
import { createAdminReviewRoutes } from "../src/routes/admin/review";
import { createMeActivitiesRoutes } from "../src/routes/me-activities";
import {
	evaluateUser,
	evaluateUserAllEvents,
} from "../src/scoring/evaluate-user";
import { prepareAuditInsert } from "../src/services/audit";

const ORIGIN = "https://race.tenclb.vn";
const START_AT = 1_796_058_000;
const END_AT = 1_798_736_399;
const BASE_NOW = 1_796_500_000;

let seq = 88_000_000 + Math.floor(Math.random() * 400_000);
function nextSeq(): number {
	seq += 1;
	return seq;
}

interface RecordedDoCall {
	readonly roomName: string;
	readonly method: string;
	readonly url: string;
	readonly bodyText: string;
}

function createSpyLeaderboardNamespace(): {
	namespace: DurableObjectNamespace;
	calls: RecordedDoCall[];
} {
	const calls: RecordedDoCall[] = [];
	const realNs = env.LEADERBOARD as DurableObjectNamespace<LeaderboardRoom>;

	const namespace = {
		idFromName(name: string): DurableObjectId {
			return realNs.idFromName(name);
		},
		idFromString(hexId: string): DurableObjectId {
			return realNs.idFromString(hexId);
		},
		newUniqueId(
			opts?: DurableObjectNamespaceNewUniqueIdOptions,
		): DurableObjectId {
			return realNs.newUniqueId(opts);
		},
		jurisdiction(_jd: DurableObjectJurisdiction): DurableObjectNamespace {
			return namespace;
		},
		get(id: DurableObjectId): DurableObjectStub {
			const roomName = id.name ?? id.toString();
			return {
				id,
				name: id.name,
				fetch: async (
					input: RequestInfo | URL,
					init?: RequestInit,
				): Promise<Response> => {
					const req = new Request(input, init);
					const bodyText =
						req.method === "GET" || req.method === "HEAD"
							? ""
							: await req.clone().text();
					calls.push({
						roomName,
						method: req.method,
						url: req.url,
						bodyText,
					});
					return Response.json(
						{ ok: true, alarm_scheduled: true },
						{ status: 202 },
					);
				},
			} as unknown as DurableObjectStub;
		},
	} as unknown as DurableObjectNamespace;

	return { namespace, calls };
}

function buildTestApp(adminOptions: AdminRouteOptions = {}) {
	const nowFn = adminOptions.now ?? (() => BASE_NOW);
	const app = new Hono<AppEnvConfig>();
	app.use("*", appSecureHeaders);
	app.use("*", appRequestId);
	app.use("*", envConfigMiddleware);
	app.use("/api/*", appCsrf);
	app.use("/auth/*", appCsrf);
	app.use("/api/*", appEtag);
	app.notFound(handleNotFound);
	app.onError(handleAppError);

	app.route("/api/events", createMeActivitiesRoutes({ now: nowFn }));

	const admin = createAdminRoutes(adminOptions);
	admin.route("/events", createAdminReviewRoutes(adminOptions));
	admin.route("/events", createAdminEventAuditRoutes(adminOptions));
	admin.route("/audit", createAdminSystemAuditRoutes(adminOptions));
	app.route("/api/admin", admin);

	app.post("/auth/test-login/:userId", async (c) => {
		const sessionNow = Math.max(nowFn(), Math.floor(Date.now() / 1000));
		const session = await createSession(
			c.env.DB,
			Number(c.req.param("userId")),
			sessionNow,
		);
		await setSessionCookie(c, session.id);
		return c.body(null, 204);
	});

	return app;
}

async function signIn(
	app: ReturnType<typeof buildTestApp>,
	userId: number,
	customEnv: Env = env,
): Promise<string> {
	const res = await app.request(
		`${ORIGIN}/auth/test-login/${userId}`,
		{ method: "POST", headers: { Origin: ORIGIN } },
		customEnv,
	);
	expect(res.status).toBe(204);
	const cookie = res.headers.getSetCookie()[0]?.split(";")[0] ?? "";
	expect(cookie).toMatch(/^sid=/);
	return cookie;
}

async function seedUser(
	opts: {
		role?: UserRole;
		displayName?: string;
		avatarUrl?: string | null;
	} = {},
): Promise<{ id: number; athleteId: number; displayName: string }> {
	const athleteId = nextSeq();
	const displayName = opts.displayName ?? `VĐV #${athleteId}`;
	const avatarUrl =
		opts.avatarUrl !== undefined
			? opts.avatarUrl
			: `https://dgalywyr863hv.cloudfront.net/${athleteId}.jpg`;

	const row = await env.DB.prepare(
		`INSERT INTO users (
		   strava_athlete_id, display_name, avatar_url, sex, role, status, consent_at, consent_version
		 ) VALUES (?1, ?2, ?3, 'M', ?4, 'active', ?5, ?6)
		 RETURNING id`,
	)
		.bind(
			athleteId,
			displayName,
			avatarUrl,
			opts.role ?? "member",
			START_AT,
			CONSENT_VERSION,
		)
		.first<{ id: number }>();

	if (!row) {
		throw new Error("Failed to seed user");
	}
	return { id: row.id, athleteId, displayName };
}

async function seedEvent(
	opts: {
		slug?: string;
		name?: string;
		status?: EventStatus;
		published?: 0 | 1;
		rules?: Rules;
	} = {},
): Promise<{ id: number; slug: string; name: string }> {
	const suffix = nextSeq();
	const slug = opts.slug ?? `ev-t45-${suffix}`;
	const name = opts.name ?? `Giải Chạy ${slug}`;
	const status = opts.status ?? "running";
	const published = opts.published ?? 1;
	const rules = opts.rules ?? DEFAULT_RULES;

	const row = await env.DB.prepare(
		`INSERT INTO events (
		   slug, name, description, category, timezone,
		   registration_open_at, start_at, end_at, grace_hours, has_teams,
		   status, rules_json, published, finalized_at
		 ) VALUES (
		   ?1, ?2, 'Sự kiện kiểm thử T4.5 & T4.9', 'challenge', 'Asia/Ho_Chi_Minh',
		   ?3, ?4, ?5, 72, 1,
		   ?6, ?7, ?8, ?9
		 )
		 RETURNING id`,
	)
		.bind(
			slug,
			name,
			START_AT - 86_400,
			START_AT,
			END_AT,
			status,
			JSON.stringify(rules),
			published,
			status === "finalized" ? BASE_NOW - 100 : null,
		)
		.first<{ id: number }>();

	if (!row) {
		throw new Error("Failed to seed event");
	}
	return { id: row.id, slug, name };
}

async function seedTeam(eventId: number, name: string): Promise<number> {
	const row = await env.DB.prepare(
		"INSERT INTO teams (event_id, name) VALUES (?1, ?2) RETURNING id",
	)
		.bind(eventId, name)
		.first<{ id: number }>();
	if (!row) {
		throw new Error("Failed to seed team");
	}
	return row.id;
}

async function joinParticipant(
	eventId: number,
	userId: number,
	teamId: number | null = null,
): Promise<void> {
	await env.DB.prepare(
		"INSERT INTO event_participants (event_id, user_id, team_id, joined_at) VALUES (?1, ?2, ?3, ?4)",
	)
		.bind(eventId, userId, teamId, START_AT)
		.run();
}

interface SeedActivityOptions {
	activityId?: number;
	userId: number;
	sportType?: string;
	name?: string | null;
	distanceM?: number;
	movingTimeS?: number;
	elapsedTimeS?: number;
	startAt: number;
	deviceName?: string | null;
	flagged?: 0 | 1;
	splitsJson?: string | null;
	deletedAt?: number | null;
}

async function seedRawActivity(opts: SeedActivityOptions): Promise<number> {
	const activityId = opts.activityId ?? 1_500_000_000 + nextSeq();
	await env.DB.prepare(
		`INSERT INTO activities (
		   id, user_id, sport_type, name, distance_m, moving_time_s, elapsed_time_s,
		   start_at, start_date_local, manual, trainer, has_gps, device_name,
		   splits_json, visibility, flagged, has_heartrate,
		   first_seen_at, fetched_at, deleted_at
		 ) VALUES (
		   ?1, ?2, ?3, ?4, ?5, ?6, ?7,
		   ?8, '2026-12-06T06:00:00Z', 0, 0, 1, ?9,
		   ?10, 'everyone', ?11, 1,
		   ?8, ?8, ?12
		 )`,
	)
		.bind(
			activityId,
			opts.userId,
			opts.sportType ?? "Run",
			opts.name !== undefined ? opts.name : "Chạy sáng Hồ Tây",
			opts.distanceM ?? 10_000,
			opts.movingTimeS ?? 3_000,
			opts.elapsedTimeS ?? 3_120,
			opts.startAt,
			opts.deviceName !== undefined ? opts.deviceName : "Garmin Forerunner 265",
			opts.splitsJson ?? null,
			opts.flagged ?? 0,
			opts.deletedAt ?? null,
		)
		.run();

	return activityId;
}

async function seedManualResult(params: {
	eventId: number;
	activityId: number;
	userId: number;
	autoStatus: MyActivityStatus;
	finalStatus: MyActivityStatus;
	overrideStatus?: "valid" | "rejected" | null;
	overrideReason?: string | null;
	overrideBy?: number | null;
	reasons?: readonly string[];
	riskScore?: number;
	localDate?: string;
	distanceKm?: number;
	multiplier?: number;
}): Promise<void> {
	const distanceKm = params.distanceKm ?? 10;
	const multiplier = params.multiplier ?? 1;
	const countedKm = params.finalStatus === "valid" ? distanceKm : 0;
	const pointsKm = countedKm * multiplier;

	await env.DB.prepare(
		`INSERT INTO activity_results (
		   event_id, activity_id, user_id, auto_status, reasons_json, risk_score,
		   override_status, override_reason, override_by, override_at,
		   final_status, local_date, distance_km, counted_km, multiplier, points_km, evaluated_at
		 ) VALUES (
		   ?1, ?2, ?3, ?4, ?5, ?6,
		   ?7, ?8, ?9, ?10,
		   ?11, ?12, ?13, ?14, ?15, ?16, ?17
		 )`,
	)
		.bind(
			params.eventId,
			params.activityId,
			params.userId,
			params.autoStatus,
			JSON.stringify(params.reasons ?? []),
			params.riskScore ?? 45,
			params.overrideStatus ?? null,
			params.overrideReason ?? null,
			params.overrideBy ?? null,
			params.overrideStatus ? BASE_NOW - 60 : null,
			params.finalStatus,
			params.localDate ?? "2026-12-06",
			distanceKm,
			countedKm,
			multiplier,
			pointsKm,
			BASE_NOW - 30,
		)
		.run();
}

describe("T4.5 & T4.9 — Review Queue, Activity Override & Decision Audit Log", () => {
	it("1) enforces RBAC (guest -> 401, member -> 403, admin -> 200) and Cache-Control: private, no-store on all review & audit endpoints", async () => {
		const app = buildTestApp();
		const member = await seedUser({ role: "member" });
		const admin = await seedUser({ role: "admin" });
		const ev = await seedEvent();

		const memberCookie = await signIn(app, member.id);
		const adminCookie = await signIn(app, admin.id);

		const getPaths = [
			`/api/admin/events/${ev.id}/review-queue`,
			`/api/admin/events/${ev.id}/audit-log`,
			"/api/admin/audit",
		];

		for (const path of getPaths) {
			const guestRes = await app.request(`${ORIGIN}${path}`, {}, env);
			expect(guestRes.status).toBe(401);
			expect(guestRes.headers.get("Cache-Control")).toBe("private, no-store");
			expect(errorResponseSchema.parse(await guestRes.json()).error.code).toBe(
				"UNAUTHENTICATED",
			);

			const memberRes = await app.request(
				`${ORIGIN}${path}`,
				{ headers: { Cookie: memberCookie } },
				env,
			);
			expect(memberRes.status).toBe(403);
			expect(errorResponseSchema.parse(await memberRes.json()).error.code).toBe(
				"FORBIDDEN",
			);

			const adminRes = await app.request(
				`${ORIGIN}${path}`,
				{ headers: { Cookie: adminCookie } },
				env,
			);
			expect(adminRes.status).toBe(200);
			expect(adminRes.headers.get("Cache-Control")).toBe("private, no-store");
		}

		// POST override RBAC check
		const overrideUrl = `${ORIGIN}/api/admin/events/${ev.id}/activities/12345/override`;
		const guestPost = await app.request(
			overrideUrl,
			{
				method: "POST",
				headers: { Origin: ORIGIN, "Content-Type": "application/json" },
				body: JSON.stringify({
					status: "valid",
					reason: "Lý do đủ mười ký tự trở lên",
				}),
			},
			env,
		);
		expect(guestPost.status).toBe(401);

		const memberPost = await app.request(
			overrideUrl,
			{
				method: "POST",
				headers: {
					Origin: ORIGIN,
					Cookie: memberCookie,
					"Content-Type": "application/json",
				},
				body: JSON.stringify({
					status: "valid",
					reason: "Lý do đủ mười ký tự trở lên",
				}),
			},
			env,
		);
		expect(memberPost.status).toBe(403);
	});

	it("2) GET /api/admin/events/:id/review-queue returns only un-overridden non-deleted review activities, oldest first (start_at ASC, id ASC), with decoded Vietnamese reasons and stable cursor pagination", async () => {
		const customRules: Rules = {
			...DEFAULT_RULES,
			pace_basis: "elapsed_time",
			multipliers: {
				weekday: { "0": 2 },
				dates: { "2026-12-25": 1.5 },
			},
		};
		const app = buildTestApp();
		const admin = await seedUser({ role: "admin" });
		const runnerA = await seedUser({ displayName: "Nguyễn Văn An" });
		const runnerB = await seedUser({
			displayName: "Trần Thị Bình",
			avatarUrl: null,
		});
		const ev = await seedEvent({ rules: customRules });
		const otherEv = await seedEvent();

		const teamAlpha = await seedTeam(ev.id, "Đội Tia Chớp");
		await joinParticipant(ev.id, runnerA.id, teamAlpha);
		await joinParticipant(ev.id, runnerB.id, null);

		const tTie = START_AT + 10_000;

		// 3 hoạt động cần duyệt hợp lệ: tOldest -> tTie (id thấp) -> tTie (id cao)
		const actOldest = await seedRawActivity({
			activityId: 1_610_000_001,
			userId: runnerA.id,
			name: "Bài biến tốc sáng Chủ nhật",
			distanceM: 10_000,
			movingTimeS: 2_800,
			elapsedTimeS: 3_150, // pace elapsed = 315 s/km
			startAt: START_AT + 3_600,
			deviceName: "Coros Pace 3",
		});
		await seedManualResult({
			eventId: ev.id,
			activityId: actOldest,
			userId: runnerA.id,
			autoStatus: "review",
			finalStatus: "review",
			reasons: ["SPLIT_TOO_FAST", "STRAVA_FLAGGED", "MULTIPLIER"],
			riskScore: 45,
			localDate: "2026-12-06", // Chủ nhật
			distanceKm: 10,
			multiplier: 2,
		});

		const actTieLow = await seedRawActivity({
			activityId: 1_610_000_010,
			userId: runnerB.id,
			name: null,
			distanceM: 5_000,
			movingTimeS: 1_500,
			elapsedTimeS: 1_600,
			startAt: tTie,
			deviceName: null,
		});
		await seedManualResult({
			eventId: ev.id,
			activityId: actTieLow,
			userId: runnerB.id,
			autoStatus: "review",
			finalStatus: "review",
			reasons: ["FILE_UPLOAD", "MULTIPLIER"],
			riskScore: 15,
			localDate: "2026-12-25",
			distanceKm: 5,
			multiplier: 1.5,
		});

		const actTieHigh = await seedRawActivity({
			activityId: 1_610_000_020,
			userId: runnerA.id,
			startAt: tTie,
		});
		await seedManualResult({
			eventId: ev.id,
			activityId: actTieHigh,
			userId: runnerA.id,
			autoStatus: "review",
			finalStatus: "review",
			reasons: ["GPS_JUMPS"],
			riskScore: 20,
			localDate: "2026-12-07",
		});

		// Các hoạt động KHÔNG được lọt vào hàng chờ duyệt:
		// (a) đã override
		const actAlreadyOverridden = await seedRawActivity({
			activityId: 1_610_000_030,
			userId: runnerA.id,
			startAt: START_AT + 1_000,
		});
		await seedManualResult({
			eventId: ev.id,
			activityId: actAlreadyOverridden,
			userId: runnerA.id,
			autoStatus: "review",
			finalStatus: "valid",
			overrideStatus: "valid",
			overrideReason: "Đã duyệt trước đó",
			overrideBy: admin.id,
		});

		// (b) hoạt động bị xoá mềm (deleted_at IS NOT NULL)
		const actDeleted = await seedRawActivity({
			activityId: 1_610_000_040,
			userId: runnerA.id,
			startAt: START_AT + 1_200,
			deletedAt: BASE_NOW - 50,
		});
		await seedManualResult({
			eventId: ev.id,
			activityId: actDeleted,
			userId: runnerA.id,
			autoStatus: "review",
			finalStatus: "review",
		});

		// (c) hoạt động ở sự kiện khác
		const actOtherEvent = await seedRawActivity({
			activityId: 1_610_000_050,
			userId: runnerA.id,
			startAt: START_AT + 1_500,
		});
		await seedManualResult({
			eventId: otherEv.id,
			activityId: actOtherEvent,
			userId: runnerA.id,
			autoStatus: "review",
			finalStatus: "review",
		});

		const adminCookie = await signIn(app, admin.id);

		// Trang 1 (limit = 2)
		const p1Res = await app.request(
			`${ORIGIN}/api/admin/events/${ev.id}/review-queue?limit=2`,
			{ headers: { Cookie: adminCookie } },
			env,
		);
		expect(p1Res.status).toBe(200);
		const p1 = reviewQueueResponseSchema.parse(await p1Res.json());
		expect(p1.items.map((i) => i.activity_id)).toEqual([actOldest, actTieLow]);
		expect(p1.next_cursor).toBe(`${tTie}:${actTieLow}`);

		expect(p1.items[0]).toEqual({
			activity_id: actOldest,
			user_id: runnerA.id,
			display_name: "Nguyễn Văn An",
			avatar_url: expect.stringContaining(String(runnerA.athleteId)),
			team_name: "Đội Tia Chớp",
			sport_type: "Run",
			name: "Bài biến tốc sáng Chủ nhật",
			start_at: START_AT + 3_600,
			local_date: "2026-12-06",
			distance_km: 10,
			moving_time_s: 2_800,
			pace_s_per_km: 315, // elapsed_time 3150 / 10
			device_name: "Coros Pace 3",
			auto_status: "review",
			final_status: "review",
			risk_score: 45,
			reasons: [
				{
					code: "SPLIT_TOO_FAST",
					kind: "review",
					label: "Có km chạy nhanh bất thường; chuyển chờ duyệt",
				},
				{
					code: "STRAVA_FLAGGED",
					kind: "review",
					label: "Hoạt động bị Strava gắn cờ bất thường",
				},
				{
					code: "MULTIPLIER",
					kind: "info",
					label: "Chủ nhật ×2",
				},
			],
			strava_url: `https://www.strava.com/activities/${actOldest}`,
		});

		expect(p1.items[1]?.team_name).toBeNull();
		expect(p1.items[1]?.reasons[1]).toEqual({
			code: "MULTIPLIER",
			kind: "info",
			label: "Ngày 25/12 ×1.5",
		});

		// Dù actOldest vừa được duyệt trước khi sang trang 2, cursor keyset vẫn lấy chuẩn xác actTieHigh (không bị trượt như OFFSET)
		await env.DB.prepare(
			"UPDATE activity_results SET override_status = 'valid', final_status = 'valid' WHERE event_id = ?1 AND activity_id = ?2",
		)
			.bind(ev.id, actOldest)
			.run();

		const p2Res = await app.request(
			`${ORIGIN}/api/admin/events/${ev.id}/review-queue?limit=2&cursor=${encodeURIComponent(p1.next_cursor ?? "")}`,
			{ headers: { Cookie: adminCookie } },
			env,
		);
		expect(p2Res.status).toBe(200);
		const p2 = reviewQueueResponseSchema.parse(await p2Res.json());
		expect(p2.items.map((i) => i.activity_id)).toEqual([actTieHigh]);
		expect(p2.next_cursor).toBeNull();

		// Sự kiện không tồn tại -> 404; cursor hỏng -> 400
		const notFoundRes = await app.request(
			`${ORIGIN}/api/admin/events/99999999/review-queue`,
			{ headers: { Cookie: adminCookie } },
			env,
		);
		expect(notFoundRes.status).toBe(404);

		const badCursorRes = await app.request(
			`${ORIGIN}/api/admin/events/${ev.id}/review-queue?cursor=bad_cursor`,
			{ headers: { Cookie: adminCookie } },
			env,
		);
		expect(badCursorRes.status).toBe(400);
		expect(
			errorResponseSchema.parse(await badCursorRes.json()).error.code,
		).toBe("VALIDATION_ERROR");
	});

	it("3) [BR-14] [BR-30] [BR-32] overriding a review activity to 'valid' updates stats, notifies DO once, survives nightly re-evaluation, and cancelling (status: null) restores auto_status", async () => {
		const { namespace, calls } = createSpyLeaderboardNamespace();
		const testEnv: Env = {
			...env,
			APP_URL: ORIGIN,
			LEADERBOARD: namespace,
		};

		const callbackCalls: Array<{
			eventIds: readonly number[];
			userIds?: readonly number[];
		}> = [];

		let currentNow = BASE_NOW;
		const app = buildTestApp({
			now: () => currentNow,
			logSink: () => {},
		});

		const admin = await seedUser({
			role: "admin",
			displayName: "Admin Duyệt Bài",
		});
		const runner = await seedUser({
			role: "member",
			displayName: "Lê Chạy Bộ",
		});
		const ev = await seedEvent({ status: "running", published: 1 });
		await joinParticipant(ev.id, runner.id);

		// Tạo hoạt động có split 1km quá nhanh (140s < fastest_split_pace_s=150s) -> evaluateUser tự động gắn `auto_status = 'review'`
		const actId = await seedRawActivity({
			userId: runner.id,
			distanceM: 12_000,
			movingTimeS: 3_600,
			elapsedTimeS: 3_700,
			startAt: START_AT + 7_200,
			splitsJson: JSON.stringify([
				{ d: 1000, t: 140 },
				{ d: 11000, t: 3460 },
			]),
		});

		const initialEval = await evaluateUser(
			env.DB,
			ev.id,
			runner.id,
			currentNow - 60,
		);
		expect(initialEval.output?.results[0]?.auto_status).toBe("review");
		expect(initialEval.output?.results[0]?.final_status).toBe("review");
		expect(initialEval.output?.stats?.total_km).toBe(0);

		const adminCookie = await signIn(app, admin.id, testEnv);
		const runnerCookie = await signIn(app, runner.id, testEnv);

		// Bước 1: Admin duyệt hợp lệ (`status: 'valid'`)
		const approveReason =
			"Đã kiểm tra file FIT gốc trên đồng hồ Garmin, km đầu lỗi GPS nhẹ ở hầm";
		const approveRes = await app.request(
			`${ORIGIN}/api/admin/events/${ev.id}/activities/${actId}/override`,
			{
				method: "POST",
				headers: {
					Origin: ORIGIN,
					Cookie: adminCookie,
					"Content-Type": "application/json",
				},
				body: JSON.stringify({
					status: "valid",
					reason: `  ${approveReason}  `,
				}),
			},
			testEnv,
		);

		expect(approveRes.status).toBe(200);
		expect(overrideResponseSchema.parse(await approveRes.json())).toEqual({
			activity_id: actId,
			override_status: "valid",
			final_status: "valid",
		});

		// DO nhận ĐÚNG 1 lời gọi POST /changed
		expect(calls).toHaveLength(1);
		expect(calls[0]).toMatchObject({
			roomName: String(ev.id),
			method: "POST",
			url: "https://do.internal/changed",
		});
		expect(JSON.parse(calls[0]?.bodyText ?? "{}")).toEqual({
			event_id: ev.id,
			user_ids: [runner.id],
		});

		// Stats của VĐV được cộng ngay 12 km
		const statsAfterApprove = await env.DB.prepare(
			"SELECT total_km, points_km, valid_days, valid_activities FROM user_event_stats WHERE event_id = ?1 AND user_id = ?2",
		)
			.bind(ev.id, runner.id)
			.first<{
				total_km: number;
				points_km: number;
				valid_days: number;
				valid_activities: number;
			}>();
		expect(statsAfterApprove).toEqual({
			total_km: 12,
			points_km: 12,
			valid_days: 1,
			valid_activities: 1,
		});

		// [BR-32] Chủ hoạt động thấy `override_reason` ở `/me/activities`
		const myActRes = await app.request(
			`${ORIGIN}/api/events/${ev.slug}/me/activities`,
			{ headers: { Cookie: runnerCookie } },
			testEnv,
		);
		expect(myActRes.status).toBe(200);
		const myActs = myActivitiesResponseSchema.parse(await myActRes.json());
		expect(myActs.items[0]?.override_reason).toBe(approveReason);
		expect(myActs.items[0]?.final_status).toBe("valid");
		expect(myActs.items[0]?.reasons.some((r) => r.code === "OVERRIDE")).toBe(
			true,
		);

		// [BR-14] Giả lập cron đêm chấm lại toàn bộ (`evaluateUser` + `evaluateUserAllEvents`) -> override_status = 'valid' và stats giữ nguyên!
		currentNow += 86_400;
		const cronEval = await evaluateUserAllEvents(env.DB, runner.id, currentNow);
		expect(cronEval.evaluatedEventIds).toContain(ev.id);

		const resultAfterCron = await env.DB.prepare(
			"SELECT auto_status, override_status, override_reason, override_by, final_status, counted_km FROM activity_results WHERE event_id = ?1 AND activity_id = ?2",
		)
			.bind(ev.id, actId)
			.first<{
				auto_status: string;
				override_status: string | null;
				override_reason: string | null;
				override_by: number | null;
				final_status: string;
				counted_km: number;
			}>();
		expect(resultAfterCron).toEqual({
			auto_status: "review",
			override_status: "valid",
			override_reason: approveReason,
			override_by: admin.id,
			final_status: "valid",
			counted_km: 12,
		});

		// Bước 2: Huỷ override (`status: null` kèm lý do >= 10 ký tự) + kiểm tra callback `onLeaderboardChanged`
		const appWithCallback = buildTestApp({
			now: () => currentNow + 120,
			onLeaderboardChanged: (_e, eventIds, userIds) => {
				callbackCalls.push({ eventIds, userIds });
			},
		});
		const adminCookieCb = await signIn(appWithCallback, admin.id, testEnv);

		const cancelReason =
			"Huỷ duyệt thủ công để đưa hoạt động về trạng thái máy";
		const cancelRes = await appWithCallback.request(
			`${ORIGIN}/api/admin/events/${ev.id}/activities/${actId}/override`,
			{
				method: "POST",
				headers: {
					Origin: ORIGIN,
					Cookie: adminCookieCb,
					"Content-Type": "application/json",
				},
				body: JSON.stringify({
					status: null,
					reason: cancelReason,
				}),
			},
			testEnv,
		);
		expect(cancelRes.status).toBe(200);
		expect(overrideResponseSchema.parse(await cancelRes.json())).toEqual({
			activity_id: actId,
			override_status: null,
			final_status: "review",
		});
		expect(callbackCalls).toEqual([
			{ eventIds: [ev.id], userIds: [runner.id] },
		]);

		const resultAfterCancel = await env.DB.prepare(
			"SELECT auto_status, override_status, override_reason, override_by, override_at, final_status, counted_km FROM activity_results WHERE event_id = ?1 AND activity_id = ?2",
		)
			.bind(ev.id, actId)
			.first<{
				auto_status: string;
				override_status: string | null;
				override_reason: string | null;
				override_by: number | null;
				override_at: number | null;
				final_status: string;
				counted_km: number;
			}>();
		expect(resultAfterCancel).toEqual({
			auto_status: "review",
			override_status: null,
			override_reason: null,
			override_by: null,
			override_at: null,
			final_status: "review",
			counted_km: 0,
		});

		const statsAfterCancel = await env.DB.prepare(
			"SELECT total_km, points_km, valid_days, valid_activities FROM user_event_stats WHERE event_id = ?1 AND user_id = ?2",
		)
			.bind(ev.id, runner.id)
			.first<{
				total_km: number;
				points_km: number;
				valid_days: number;
				valid_activities: number;
			}>();
		expect(statsAfterCancel).toEqual({
			total_km: 0,
			points_km: 0,
			valid_days: 0,
			valid_activities: 0,
		});

		// Kiểm tra đủ 2 dòng audit_logs cho 2 quyết định (duyệt + huỷ duyệt)
		const { results: audits } = await env.DB.prepare(
			"SELECT action, target_type, target_id, reason, result, payload_json FROM audit_logs WHERE event_id = ?1 ORDER BY id ASC",
		)
			.bind(ev.id)
			.all<{
				action: string;
				target_type: string;
				target_id: string;
				reason: string;
				result: string;
				payload_json: string;
			}>();
		expect(audits).toHaveLength(2);
		expect(audits[0]).toMatchObject({
			action: "override_activity",
			target_type: "activity",
			target_id: String(actId),
			reason: approveReason,
			result: "valid",
		});
		expect(JSON.parse(audits[0]?.payload_json ?? "{}")).toEqual({
			prev_override: null,
			next_override: "valid",
			prev_final: "review",
			next_final: "valid",
		});
		expect(audits[1]).toMatchObject({
			action: "override_activity",
			target_type: "activity",
			target_id: String(actId),
			reason: cancelReason,
			result: "review",
		});
		expect(JSON.parse(audits[1]?.payload_json ?? "{}")).toEqual({
			prev_override: "valid",
			next_override: null,
			prev_final: "valid",
			next_final: "review",
		});
	});

	it("4) [BR-15] [BR-29] rejects override on finalized events with 409 EVENT_FINALIZED, missing/short reasons with 400 REASON_REQUIRED, and missing/deleted activities with 404 NOT_FOUND", async () => {
		const app = buildTestApp();
		const admin = await seedUser({ role: "admin" });
		const runner = await seedUser({ role: "member" });
		const runningEv = await seedEvent({ status: "running" });
		const finalizedEv = await seedEvent({ status: "finalized" });

		const actRunning = await seedRawActivity({
			userId: runner.id,
			startAt: START_AT + 1_000,
		});
		await seedManualResult({
			eventId: runningEv.id,
			activityId: actRunning,
			userId: runner.id,
			autoStatus: "review",
			finalStatus: "review",
		});

		const actDeleted = await seedRawActivity({
			userId: runner.id,
			startAt: START_AT + 1_200,
			deletedAt: BASE_NOW - 10,
		});
		await seedManualResult({
			eventId: runningEv.id,
			activityId: actDeleted,
			userId: runner.id,
			autoStatus: "review",
			finalStatus: "review",
		});

		const actFinalized = await seedRawActivity({
			userId: runner.id,
			startAt: START_AT + 2_000,
		});
		await seedManualResult({
			eventId: finalizedEv.id,
			activityId: actFinalized,
			userId: runner.id,
			autoStatus: "review",
			finalStatus: "review",
		});

		const adminCookie = await signIn(app, admin.id);

		// [BR-29] Thiếu / rỗng / dưới 10 ký tự lý do (kể cả khi status: null) -> 400 REASON_REQUIRED
		for (const badPayload of [
			{ status: "valid" },
			{ status: "rejected", reason: "   " },
			{ status: "valid", reason: "quá ngắn" },
			{ status: null, reason: "123456789" },
		]) {
			const res = await app.request(
				`${ORIGIN}/api/admin/events/${runningEv.id}/activities/${actRunning}/override`,
				{
					method: "POST",
					headers: {
						Origin: ORIGIN,
						Cookie: adminCookie,
						"Content-Type": "application/json",
					},
					body: JSON.stringify(badPayload),
				},
				env,
			);
			expect(res.status).toBe(400);
			expect(errorResponseSchema.parse(await res.json()).error.code).toBe(
				"REASON_REQUIRED",
			);
		}

		// Sai enum status -> 400 VALIDATION_ERROR
		const badStatusRes = await app.request(
			`${ORIGIN}/api/admin/events/${runningEv.id}/activities/${actRunning}/override`,
			{
				method: "POST",
				headers: {
					Origin: ORIGIN,
					Cookie: adminCookie,
					"Content-Type": "application/json",
				},
				body: JSON.stringify({
					status: "unknown_status",
					reason: "Lý do hợp lệ từ mười ký tự trở lên",
				}),
			},
			env,
		);
		expect(badStatusRes.status).toBe(400);
		expect(
			errorResponseSchema.parse(await badStatusRes.json()).error.code,
		).toBe("VALIDATION_ERROR");

		// [BR-15] Sự kiện đã chốt -> 409 EVENT_FINALIZED, không ghi audit
		const finRes = await app.request(
			`${ORIGIN}/api/admin/events/${finalizedEv.id}/activities/${actFinalized}/override`,
			{
				method: "POST",
				headers: {
					Origin: ORIGIN,
					Cookie: adminCookie,
					"Content-Type": "application/json",
				},
				body: JSON.stringify({
					status: "valid",
					reason: "Cố tình ghi đè sau khi đã chốt giải",
				}),
			},
			env,
		);
		expect(finRes.status).toBe(409);
		expect(errorResponseSchema.parse(await finRes.json()).error.code).toBe(
			"EVENT_FINALIZED",
		);

		const finAudits = await env.DB.prepare(
			"SELECT COUNT(*) AS cnt FROM audit_logs WHERE event_id = ?1",
		)
			.bind(finalizedEv.id)
			.first<{ cnt: number }>();
		expect(finAudits?.cnt).toBe(0);

		// Hoạt động đã xoá mềm hoặc không thuộc sự kiện -> 404 NOT_FOUND
		for (const missingActId of [actDeleted, 999_888_777]) {
			const res = await app.request(
				`${ORIGIN}/api/admin/events/${runningEv.id}/activities/${missingActId}/override`,
				{
					method: "POST",
					headers: {
						Origin: ORIGIN,
						Cookie: adminCookie,
						"Content-Type": "application/json",
					},
					body: JSON.stringify({
						status: "rejected",
						reason: "Loại hoạt động do vi phạm tốc độ",
					}),
				},
				env,
			);
			expect(res.status).toBe(404);
			expect(errorResponseSchema.parse(await res.json()).error.code).toBe(
				"NOT_FOUND",
			);
		}
	});

	it("5) T4.9 filters event audit logs by action/actor/target, maintains stable keyset cursor when new rows are inserted mid-pagination, serves global system audit logs, and blocks PATCH/PUT/DELETE", async () => {
		const app = buildTestApp();
		const admin1 = await seedUser({
			role: "admin",
			displayName: "BTC Minh Quân",
		});
		const admin2 = await seedUser({
			role: "admin",
			displayName: "BTC Thu Hà",
		});
		const member = await seedUser({
			role: "member",
			displayName: "VĐV Hoàng Nam",
		});
		const ev = await seedEvent({
			slug: `audit-ev-${nextSeq()}`,
			name: "Giải Mùa Đông CLB",
		});

		const tBase = BASE_NOW + 200_000;

		// Chèn 5 bản ghi cho sự kiện (trong đó 2 bản ghi trùng hệt `created_at` để kiểm tra tie-break `id DESC`)
		await env.DB.batch([
			prepareAuditInsert(env.DB, {
				eventId: ev.id,
				actor: { id: admin1.id, role: "admin" },
				action: "create_event",
				targetType: "event",
				targetId: ev.id,
				nowSec: tBase + 10,
			}),
			prepareAuditInsert(env.DB, {
				eventId: ev.id,
				actor: { id: admin1.id, role: "admin" },
				action: "override_activity",
				targetType: "activity",
				targetId: 7001,
				reason: "Duyệt bài chạy sáng hợp lệ của VĐV",
				result: "valid",
				payload: { prev_final: "review", next_final: "valid" },
				nowSec: tBase + 20,
			}),
			prepareAuditInsert(env.DB, {
				eventId: ev.id,
				actor: { id: admin2.id, role: "admin" },
				action: "override_activity",
				targetType: "activity",
				targetId: 7002,
				reason: "Loại bài chạy do sai dữ liệu GPS",
				result: "rejected",
				payload: { prev_final: "review", next_final: "rejected" },
				nowSec: tBase + 20, // Trùng created_at với 7001!
			}),
			prepareAuditInsert(env.DB, {
				eventId: ev.id,
				actor: { id: null, role: "system" },
				action: "auto_flag",
				targetType: "user",
				targetId: member.id,
				result: "suspect",
				payload: { score: 68 },
				nowSec: tBase + 30,
			}),
			prepareAuditInsert(env.DB, {
				eventId: ev.id,
				actor: { id: admin2.id, role: "admin" },
				action: "block_user",
				targetType: "user",
				targetId: member.id,
				reason: "Chặn do tải lại tệp GPX của người khác",
				result: "blocked",
				payload: { reason_code: "COPIED_DATA" },
				nowSec: tBase + 40,
			}),
			// Hành động toàn hệ thống (`event_id = NULL`): grant_admin & delete_account
			prepareAuditInsert(env.DB, {
				eventId: null,
				actor: { id: admin1.id, role: "admin" },
				action: "grant_admin",
				targetType: "user",
				targetId: admin2.id,
				reason: "Bổ sung người trực kháng nghị cho giải",
				payload: { role: "admin" },
				nowSec: tBase + 50,
			}),
			prepareAuditInsert(env.DB, {
				eventId: null,
				actor: { id: admin1.id, role: "admin" },
				action: "delete_account",
				targetType: "user",
				targetId: member.id,
				reason: "Xoá tài khoản theo yêu cầu trực tiếp từ vận động viên",
				nowSec: tBase + 60,
			}),
		]);

		const adminCookie = await signIn(app, admin1.id);

		// 5a. Lọc theo `action`, `actor`, `target` (cả `<id>` lẫn `<type>:<id>`)
		const byActionRes = await app.request(
			`${ORIGIN}/api/admin/events/${ev.id}/audit-log?action=override_activity`,
			{ headers: { Cookie: adminCookie } },
			env,
		);
		expect(byActionRes.status).toBe(200);
		const byAction = auditLogListResponseSchema.parse(await byActionRes.json());
		expect(byAction.items.map((r) => r.target_id)).toEqual(["7002", "7001"]);
		expect(byAction.items[0]?.actor_display_name).toBe("BTC Thu Hà");
		expect(byAction.items[1]?.actor_display_name).toBe("BTC Minh Quân");

		const byActorRes = await app.request(
			`${ORIGIN}/api/admin/events/${ev.id}/audit-log?actor=${admin2.id}`,
			{ headers: { Cookie: adminCookie } },
			env,
		);
		const byActor = auditLogListResponseSchema.parse(await byActorRes.json());
		expect(byActor.items.map((r) => r.action)).toEqual([
			"block_user",
			"override_activity",
		]);

		const byBareTargetRes = await app.request(
			`${ORIGIN}/api/admin/events/${ev.id}/audit-log?target=7001`,
			{ headers: { Cookie: adminCookie } },
			env,
		);
		const byBareTarget = auditLogListResponseSchema.parse(
			await byBareTargetRes.json(),
		);
		expect(byBareTarget.items).toHaveLength(1);
		expect(byBareTarget.items[0]?.target_id).toBe("7001");
		expect(byBareTarget.items[0]?.payload).toEqual({
			prev_final: "review",
			next_final: "valid",
		});

		const byTypedTargetRes = await app.request(
			`${ORIGIN}/api/admin/events/${ev.id}/audit-log?target=${encodeURIComponent(`user:${member.id}`)}`,
			{ headers: { Cookie: adminCookie } },
			env,
		);
		const byTypedTarget = auditLogListResponseSchema.parse(
			await byTypedTargetRes.json(),
		);
		expect(byTypedTarget.items.map((r) => r.action)).toEqual([
			"block_user",
			"auto_flag",
		]);
		expect(byTypedTarget.items[1]?.actor_display_name).toBeNull();

		// 5b. Phân trang cursor ổn định ngay cả khi chèn bản ghi mới giữa trang 1 và trang 2
		const p1Res = await app.request(
			`${ORIGIN}/api/admin/events/${ev.id}/audit-log?limit=2`,
			{ headers: { Cookie: adminCookie } },
			env,
		);
		const p1 = auditLogListResponseSchema.parse(await p1Res.json());
		expect(p1.items.map((r) => r.action)).toEqual(["block_user", "auto_flag"]);
		expect(p1.next_cursor).toBeTruthy();

		// Chèn thêm 2 bản ghi MỚI vào cùng sự kiện ngay lúc admin đang xem trang 1!
		await env.DB.batch([
			prepareAuditInsert(env.DB, {
				eventId: ev.id,
				actor: { id: admin1.id, role: "admin" },
				action: "publish_event",
				targetType: "event",
				targetId: ev.id,
				nowSec: tBase + 100,
			}),
			prepareAuditInsert(env.DB, {
				eventId: ev.id,
				actor: { id: admin1.id, role: "admin" },
				action: "export_event_csv",
				targetType: "event",
				targetId: ev.id,
				nowSec: tBase + 30, // Trùng đúng mốc `tBase + 30` của phần tử cuối trang 1 (`auto_flag`) nhưng có `id` lớn hơn!
			}),
		]);

		const p2Res = await app.request(
			`${ORIGIN}/api/admin/events/${ev.id}/audit-log?limit=2&cursor=${encodeURIComponent(p1.next_cursor ?? "")}`,
			{ headers: { Cookie: adminCookie } },
			env,
		);
		const p2 = auditLogListResponseSchema.parse(await p2Res.json());
		expect(p2.items.map((r) => `${r.action}:${r.target_id}`)).toEqual([
			"override_activity:7002",
			"override_activity:7001",
		]);
		expect(p2.next_cursor).toBeTruthy();

		const p3Res = await app.request(
			`${ORIGIN}/api/admin/events/${ev.id}/audit-log?limit=2&cursor=${encodeURIComponent(p2.next_cursor ?? "")}`,
			{ headers: { Cookie: adminCookie } },
			env,
		);
		const p3 = auditLogListResponseSchema.parse(await p3Res.json());
		expect(p3.items.map((r) => r.action)).toEqual(["create_event"]);
		expect(p3.next_cursor).toBeNull();

		// 5c. Nhật ký toàn hệ thống `GET /api/admin/audit` trả cả `event_id IS NULL` và kèm `event_slug` / `event_name`
		const sysRes = await app.request(
			`${ORIGIN}/api/admin/audit?limit=5`,
			{ headers: { Cookie: adminCookie } },
			env,
		);
		expect(sysRes.status).toBe(200);
		const sysLog = auditLogListResponseSchema.parse(await sysRes.json());
		expect(sysLog.items.slice(0, 3).map((r) => r.action)).toEqual([
			"publish_event",
			"delete_account",
			"grant_admin",
		]);
		expect(sysLog.items[0]?.event_slug).toBe(ev.slug);
		expect(sysLog.items[0]?.event_name).toBe("Giải Mùa Đông CLB");
		expect(sysLog.items[1]?.event_id).toBeNull();
		expect(sysLog.items[1]?.event_slug).toBeNull();
		expect(sysLog.items[2]?.event_id).toBeNull();

		const sysGrantOnlyRes = await app.request(
			`${ORIGIN}/api/admin/audit?action=grant_admin&limit=5`,
			{ headers: { Cookie: adminCookie } },
			env,
		);
		const sysGrantOnly = auditLogListResponseSchema.parse(
			await sysGrantOnlyRes.json(),
		);
		expect(sysGrantOnly.items.length).toBeGreaterThanOrEqual(1);
		expect(sysGrantOnly.items.every((r) => r.action === "grant_admin")).toBe(
			true,
		);

		// Phân trang cursor ổn định trên `/api/admin/audit` khi có bản ghi hệ thống mới chèn giữa trang 1 và trang 2
		const sysP1Res = await app.request(
			`${ORIGIN}/api/admin/audit?limit=2`,
			{ headers: { Cookie: adminCookie } },
			env,
		);
		const sysP1 = auditLogListResponseSchema.parse(await sysP1Res.json());
		expect(sysP1.items.map((r) => r.action)).toEqual([
			"publish_event",
			"delete_account",
		]);
		expect(sysP1.next_cursor).toBeTruthy();

		// Chèn thêm 1 bản ghi global mới hơn giữa lúc phân trang
		await prepareAuditInsert(env.DB, {
			eventId: null,
			actor: { id: admin1.id, role: "admin" },
			action: "revoke_admin",
			targetType: "user",
			targetId: admin2.id,
			reason: "Người trực đã bàn giao xong ca trực",
			nowSec: tBase + 200,
		}).run();

		const sysP2Res = await app.request(
			`${ORIGIN}/api/admin/audit?limit=2&cursor=${encodeURIComponent(sysP1.next_cursor ?? "")}`,
			{ headers: { Cookie: adminCookie } },
			env,
		);
		const sysP2 = auditLogListResponseSchema.parse(await sysP2Res.json());
		expect(sysP2.items.map((r) => r.action)).toEqual([
			"grant_admin",
			"block_user",
		]);

		// 5d. EXPLAIN QUERY PLAN xác nhận dùng `idx_audit_event_created` và `idx_audit_created`
		const eventPlan = await env.DB.prepare(
			`EXPLAIN QUERY PLAN
			 SELECT al.id FROM audit_logs al
			 WHERE al.event_id = ?1 AND al.created_at <= ?2
			 ORDER BY al.created_at DESC, al.id DESC LIMIT 30`,
		)
			.bind(ev.id, tBase + 100)
			.all<{ detail: string }>();
		expect(eventPlan.results.map((r) => r.detail).join(" ")).toContain(
			"idx_audit_event_created",
		);

		const sysPlan = await env.DB.prepare(
			`EXPLAIN QUERY PLAN
			 SELECT al.id FROM audit_logs al
			 WHERE al.created_at <= ?1
			 ORDER BY al.created_at DESC, al.id DESC LIMIT 30`,
		)
			.bind(tBase + 100)
			.all<{ detail: string }>();
		expect(sysPlan.results.map((r) => r.detail).join(" ")).toContain(
			"idx_audit_created",
		);

		// 5e. Tuyệt đối KHÔNG có endpoint sửa/xoá nhật ký (PATCH / PUT / DELETE -> 404/405)
		for (const method of ["PATCH", "PUT", "DELETE"] as const) {
			for (const targetUrl of [
				`${ORIGIN}/api/admin/audit`,
				`${ORIGIN}/api/admin/audit/1`,
				`${ORIGIN}/api/admin/events/${ev.id}/audit-log`,
			]) {
				const mutRes = await app.request(
					targetUrl,
					{
						method,
						headers: {
							Origin: ORIGIN,
							Cookie: adminCookie,
							"Content-Type": "application/json",
						},
						body: method === "DELETE" ? undefined : JSON.stringify({}),
					},
					env,
				);
				expect([404, 405]).toContain(mutRes.status);
			}
		}
	});

	it("6) [BR-30] rolls back both activity_results override and audit_logs if D1 batch fails mid-transaction, and safely maps non-object/corrupted payload_json to null", async () => {
		const app = buildTestApp();
		const admin = await seedUser({ role: "admin" });
		const runner = await seedUser({ role: "member" });
		const ev = await seedEvent({ status: "running" });

		const actId = await seedRawActivity({
			userId: runner.id,
			startAt: START_AT + 4_000,
		});
		await seedManualResult({
			eventId: ev.id,
			activityId: actId,
			userId: runner.id,
			autoStatus: "review",
			finalStatus: "review",
		});

		const adminCookie = await signIn(app, admin.id);

		// Bọc D1Database để mô phỏng lỗi giữa chừng bên trong `db.batch` -> cả UPDATE activity_results lẫn INSERT audit_logs phải rollback
		const failingBatchDb = new Proxy(env.DB, {
			get(target, prop, receiver) {
				if (prop === "batch") {
					return async (stmts: D1PreparedStatement[]) => {
						return target.batch([
							...stmts,
							target
								.prepare(
									"UPDATE events SET status = 'INVALID_STATUS_FORCE_ROLLBACK' WHERE id = ?1",
								)
								.bind(ev.id),
						]);
					};
				}
				const val = Reflect.get(target, prop, receiver);
				return typeof val === "function" ? val.bind(target) : val;
			},
		});

		const rollbackRes = await app.request(
			`${ORIGIN}/api/admin/events/${ev.id}/activities/${actId}/override`,
			{
				method: "POST",
				headers: {
					Origin: ORIGIN,
					Cookie: adminCookie,
					"Content-Type": "application/json",
				},
				body: JSON.stringify({
					status: "valid",
					reason: "Kiểm tra tính nguyên tử của db.batch khi xảy ra lỗi",
				}),
			},
			{ ...env, DB: failingBatchDb },
		);
		expect(rollbackRes.status).toBe(500);

		const unchangedResult = await env.DB.prepare(
			"SELECT override_status, override_reason, final_status FROM activity_results WHERE event_id = ?1 AND activity_id = ?2",
		)
			.bind(ev.id, actId)
			.first<{
				override_status: string | null;
				override_reason: string | null;
				final_status: string;
			}>();
		expect(unchangedResult).toEqual({
			override_status: null,
			override_reason: null,
			final_status: "review",
		});

		const rolledBackAudits = await env.DB.prepare(
			"SELECT COUNT(*) AS cnt FROM audit_logs WHERE event_id = ?1",
		)
			.bind(ev.id)
			.first<{ cnt: number }>();
		expect(rolledBackAudits?.cnt).toBe(0);

		// Kiểm tra giải mã an toàn `payload_json` (corrupted JSON, JSON array, null) -> đều trả `payload: null`
		await env.DB.batch([
			env.DB.prepare(
				`INSERT INTO audit_logs (event_id, actor_user_id, actor_role, action, target_type, target_id, payload_json, created_at)
				 VALUES (?1, ?2, 'admin', 'publish_event', 'event', ?3, '{corrupted_json', ?4)`,
			).bind(ev.id, admin.id, String(ev.id), BASE_NOW + 300_001),
			env.DB.prepare(
				`INSERT INTO audit_logs (event_id, actor_user_id, actor_role, action, target_type, target_id, payload_json, created_at)
				 VALUES (?1, ?2, 'admin', 'unpublish_event', 'event', ?3, '[1,2,3]', ?4)`,
			).bind(ev.id, admin.id, String(ev.id), BASE_NOW + 300_002),
		]);

		const safeLogRes = await app.request(
			`${ORIGIN}/api/admin/events/${ev.id}/audit-log`,
			{ headers: { Cookie: adminCookie } },
			env,
		);
		expect(safeLogRes.status).toBe(200);
		const safeLog = auditLogListResponseSchema.parse(await safeLogRes.json());
		expect(safeLog.items).toHaveLength(2);
		expect(safeLog.items[0]?.payload).toBeNull();
		expect(safeLog.items[1]?.payload).toBeNull();
	});
});
