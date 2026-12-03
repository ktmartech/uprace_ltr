import {
	createExecutionContext,
	env,
	waitOnExecutionContext,
} from "cloudflare:test";
import {
	adminReconciliationResponseSchema,
	adminStravaCheckResponseSchema,
} from "@shared/admin";
import { errorResponseSchema } from "@shared/errors";
import { CONSENT_VERSION, myProgressSchema } from "@shared/me";
import { DEFAULT_RULES, type Rules } from "@shared/rules";
import { describe, expect, it, vi } from "vitest";
import {
	createSession,
	setSessionCookie,
	type UserRole,
	type UserStatus,
} from "../src/auth/session";
import type { Env } from "../src/env";
import { type AppOptions, createApp } from "../src/index";
import {
	buildReconciliationActivitiesSql,
	RECONCILIATION_PARTICIPANTS_SQL,
	STRAVA_CHECK_EXISTING_IDS_SQL,
} from "../src/routes/admin/reconciliation";
import { buildMeStravaKmSql } from "../src/routes/leaderboard";
import { evaluateUser } from "../src/scoring/evaluate-user";
import {
	APP_STATE_STRAVA_RATE_LIMIT_KEY,
	setAppStateValue,
} from "../src/services/app-state";
import {
	RateLimitedError,
	StravaApiError,
	StravaClient,
	StravaReauthRequiredError,
} from "../src/strava/client";

const ORIGIN = "https://race.tenclb.vn";
const BASE_NOW = 1_796_700_000;
const START_AT = 1_796_058_000; // 2026-12-01 00:00:00 ICT
const END_AT = 1_798_736_399; // 2026-12-31 23:59:59 ICT

let seq = 98_500_000 + Math.floor(Math.random() * 50_000);
function nextSeq(): number {
	seq += 1;
	return seq;
}

function buildTestApp(options: AppOptions = {}) {
	const mergedNow = options.now ?? (() => BASE_NOW);
	const app = createApp({
		now: mergedNow,
		requestLogSink: () => {},
		...options,
	});
	app.post("/auth/test-login/:userId", async (c) => {
		const sessionNow = Math.max(BASE_NOW, Math.floor(Date.now() / 1000));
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

async function execFetch(
	app: ReturnType<typeof buildTestApp>,
	path: string,
	init: RequestInit = {},
	overrideEnv: Env = env,
): Promise<Response> {
	const ctx = createExecutionContext();
	const res = await app.fetch(
		new Request(`${ORIGIN}${path}`, init),
		overrideEnv,
		ctx,
	);
	await waitOnExecutionContext(ctx);
	return res;
}

async function loginCookie(
	app: ReturnType<typeof buildTestApp>,
	userId: number,
): Promise<string> {
	const res = await execFetch(app, `/auth/test-login/${userId}`, {
		method: "POST",
		headers: { Origin: ORIGIN },
	});
	expect(res.status).toBe(204);
	const raw = res.headers.get("set-cookie") ?? "";
	return raw.split(";")[0]?.trim() ?? "";
}

function collectObjectKeysDeep(
	value: unknown,
	out = new Set<string>(),
): Set<string> {
	if (Array.isArray(value)) {
		for (const item of value) {
			collectObjectKeysDeep(item, out);
		}
		return out;
	}
	if (typeof value === "object" && value !== null) {
		for (const [k, v] of Object.entries(value)) {
			out.add(k);
			collectObjectKeysDeep(v, out);
		}
	}
	return out;
}

async function seedUser(
	opts: {
		role?: UserRole;
		status?: UserStatus;
		displayName?: string;
		sex?: "M" | "F";
		withToken?: boolean;
		stravaAthleteHash?: string | null;
	} = {},
): Promise<{ id: number; athleteId: number }> {
	const rawId = nextSeq();
	const athleteId = opts.status === "revoked" ? -rawId : rawId;
	const row = await env.DB.prepare(
		`INSERT INTO users (
		   strava_athlete_id, strava_athlete_hash, display_name, sex, role, status,
		   consent_version, consent_at, created_at, updated_at
		 ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?8, ?8)
		 RETURNING id`,
	)
		.bind(
			athleteId,
			opts.stravaAthleteHash ?? null,
			opts.displayName ?? `VĐV Đối Soát ${rawId}`,
			opts.sex ?? "M",
			opts.role ?? "member",
			opts.status ?? "active",
			CONSENT_VERSION,
			BASE_NOW - 3600,
		)
		.first<{ id: number }>();
	if (!row) throw new Error("Failed to seed user");

	if (opts.withToken) {
		const client = new StravaClient({
			db: env.DB,
			clientId: env.STRAVA_CLIENT_ID,
			clientSecret: env.STRAVA_CLIENT_SECRET,
			tokenEncKey: env.TOKEN_ENC_KEY,
			now: () => BASE_NOW,
		});
		await client.storeTokens(row.id, {
			access_token: `at_${rawId}`,
			refresh_token: `rt_${rawId}`,
			expires_at: BASE_NOW + 7200,
			scope: "read,activity:read_all",
		});
	}

	return { id: row.id, athleteId };
}

async function seedEvent(
	opts: {
		status?:
			| "draft"
			| "upcoming"
			| "running"
			| "grace"
			| "awaiting_finalize"
			| "finalized";
		hasTeams?: 0 | 1;
		finalizedAt?: number | null;
		rules?: Rules;
	} = {},
): Promise<{ id: number; slug: string }> {
	const n = nextSeq();
	const slug = `rec-ev-${n}`;
	const status = opts.status ?? "running";
	const finalizedAt =
		opts.finalizedAt !== undefined
			? opts.finalizedAt
			: status === "finalized"
				? BASE_NOW - 600
				: null;

	const row = await env.DB.prepare(
		`INSERT INTO events (
		   slug, name, timezone, registration_open_at, start_at, end_at, grace_hours,
		   status, has_teams, rules_json, published, finalized_at, created_at
		 ) VALUES (?1, ?2, 'Asia/Ho_Chi_Minh', ?3, ?4, ?5, 72, ?6, ?7, ?8, 1, ?9, ?10)
		 RETURNING id`,
	)
		.bind(
			slug,
			`Giải Đối Soát ${n}`,
			START_AT - 86_400,
			START_AT,
			END_AT,
			status,
			opts.hasTeams ?? 1,
			JSON.stringify(opts.rules ?? DEFAULT_RULES),
			finalizedAt,
			START_AT - 100_000,
		)
		.first<{ id: number }>();
	if (!row) throw new Error("Failed to seed event");
	return { id: row.id, slug };
}

async function seedParticipant(params: {
	eventId: number;
	userId: number;
	teamId?: number | null;
	joinedAt?: number;
}): Promise<void> {
	await env.DB.prepare(
		`INSERT INTO event_participants (event_id, user_id, team_id, joined_at)
		 VALUES (?1, ?2, ?3, ?4)`,
	)
		.bind(
			params.eventId,
			params.userId,
			params.teamId ?? null,
			params.joinedAt ?? START_AT,
		)
		.run();
}

async function seedActivity(params: {
	userId: number;
	startAt: number;
	distanceM: number;
	movingTimeS?: number;
	elapsedTimeS?: number;
	sportType?: string;
	manual?: 0 | 1;
	trainer?: 0 | 1;
	hasGps?: 0 | 1;
	deviceName?: string | null;
	firstSeenAt?: number;
	fetchedAt?: number;
	deletedAt?: number | null;
}): Promise<number> {
	const actId = nextSeq();
	const moving = params.movingTimeS ?? 3000;
	const elapsed = params.elapsedTimeS ?? moving;
	const firstSeen = params.firstSeenAt ?? params.startAt + elapsed + 30;
	const fetched = params.fetchedAt ?? firstSeen;

	await env.DB.prepare(
		`INSERT INTO activities (
		   id, user_id, sport_type, name, distance_m, moving_time_s, elapsed_time_s,
		   start_at, manual, trainer, has_gps, device_name, visibility,
		   polyline_hash, stream_hash, metrics_json,
		   first_seen_at, fetched_at, deleted_at
		 ) VALUES (
		   ?1, ?2, ?3, 'Bài chạy riêng tư nhạy cảm', ?4, ?5, ?6,
		   ?7, ?8, ?9, ?10, ?11, 'everyone',
		   ?14, ?15, '{"peak_speed_60s":4.5}',
		   ?12, ?16, ?13
		 )`,
	)
		.bind(
			actId,
			params.userId,
			params.sportType ?? "Run",
			params.distanceM,
			moving,
			elapsed,
			params.startAt,
			params.manual ?? 0,
			params.trainer ?? 0,
			params.hasGps ?? 1,
			params.deviceName ?? "Garmin Forerunner 265",
			firstSeen,
			params.deletedAt ?? null,
			`poly_${actId}`,
			`stream_${actId}`,
			fetched,
		)
		.run();
	return actId;
}

describe("T5.1 — Báo cáo đối soát km theo VĐV & Owner strava_km", () => {
	it("[BR-11][BR-14][BR-15] decomposes MANUAL, LATE_SYNC, DUPLICATE_OF, daily_cap, and override accurately with unexplained: false and 0 Strava calls", async () => {
		const stravaFetchSpy = vi.fn<typeof fetch>(() => {
			throw new Error("GET /reconciliation MUST NOT call Strava");
		});
		const app = buildTestApp({ stravaFetch: stravaFetchSpy });

		const admin = await seedUser({ role: "admin", displayName: "Admin BTC" });
		const runner = await seedUser({
			role: "member",
			displayName: "Nguyễn Minh Tuấn",
		});
		const adminCookie = await loginCookie(app, admin.id);

		const rules: Rules = {
			...structuredClone(DEFAULT_RULES),
			daily_cap_km: 10,
		};
		const ev = await seedEvent({ rules, hasTeams: 0 });
		await seedParticipant({ eventId: ev.id, userId: runner.id });

		// 1. Valid 12 km trên Ngày 1 -> vượt trần ngày 10 km -> daily_cap: 2 km, counted: 10 km
		await seedActivity({
			userId: runner.id,
			startAt: START_AT + 6 * 3600,
			distanceM: 12_000,
			movingTimeS: 3600,
		});

		// 2. Valid 6 km trên Ngày 2 (Garmin) + 1 bài trùng giờ 6 km (App điện thoại) -> DUPLICATE_OF: 6 km
		await seedActivity({
			userId: runner.id,
			startAt: START_AT + 86_400 + 6 * 3600,
			distanceM: 6_000,
			movingTimeS: 1800,
			elapsedTimeS: 1800,
			deviceName: "Garmin Forerunner 265",
		});
		await seedActivity({
			userId: runner.id,
			startAt: START_AT + 86_400 + 6 * 3600 + 60,
			distanceM: 6_000,
			movingTimeS: 1800,
			elapsedTimeS: 1800,
			deviceName: "Strava iPhone App",
		});

		// 3. Hoạt động nhập tay 5 km -> MANUAL: 5 km
		await seedActivity({
			userId: runner.id,
			startAt: START_AT + 2 * 86_400 + 6 * 3600,
			distanceM: 5_000,
			movingTimeS: 1500,
			manual: 1,
		});

		// 4. Hoạt động đồng bộ trễ > 72h (8.2 km) -> LATE_SYNC: 8.2 km
		await seedActivity({
			userId: runner.id,
			startAt: START_AT + 3 * 86_400 + 6 * 3600,
			distanceM: 8_200,
			movingTimeS: 2460,
			firstSeenAt: START_AT + 3 * 86_400 + 6 * 3600 + 80 * 3600,
		});

		// 5. Hoạt động 4 km hợp lệ nhưng bị Admin override 'rejected' -> override: 4 km
		const toRejectId = await seedActivity({
			userId: runner.id,
			startAt: START_AT + 4 * 86_400 + 6 * 3600,
			distanceM: 4_000,
			movingTimeS: 1200,
		});

		// Nhiễu ngoài phạm vi (khác môn Ride, đã xoá mềm, ngoài cửa sổ sự kiện) -> KHÔNG được cộng vào strava_km
		await seedActivity({
			userId: runner.id,
			startAt: START_AT + 5 * 86_400,
			distanceM: 25_000,
			movingTimeS: 3600,
			sportType: "Ride",
		});
		await seedActivity({
			userId: runner.id,
			startAt: START_AT + 5 * 86_400 + 3600,
			distanceM: 9_000,
			movingTimeS: 2700,
			deletedAt: BASE_NOW - 100,
		});
		await seedActivity({
			userId: runner.id,
			startAt: START_AT - 3600,
			distanceM: 7_000,
			movingTimeS: 2100,
		});

		await evaluateUser(env.DB, ev.id, runner.id, BASE_NOW);

		const ovRes = await execFetch(
			app,
			`/api/admin/events/${ev.id}/activities/${toRejectId}/override`,
			{
				method: "POST",
				headers: {
					Origin: ORIGIN,
					Cookie: adminCookie,
					"Content-Type": "application/json",
				},
				body: JSON.stringify({
					status: "rejected",
					reason: "Dữ liệu thiết bị không hợp lệ theo đối soát BTC",
				}),
			},
		);
		expect(ovRes.status).toBe(200);

		const res = await execFetch(
			app,
			`/api/admin/events/${ev.id}/reconciliation`,
			{
				headers: { Cookie: adminCookie },
			},
		);
		expect(res.status).toBe(200);
		expect(stravaFetchSpy).not.toHaveBeenCalled();

		const rawJson: unknown = await res.json();
		const keys = collectObjectKeysDeep(rawJson);
		expect(keys.has("strava_athlete_id")).toBe(false);

		const parsed = adminReconciliationResponseSchema.parse(rawJson);
		expect(parsed.summary.participants_count).toBe(1);
		expect(parsed.summary.unexplained_count).toBe(0);
		expect(parsed.summary.total_strava_km).toBe(41.2);
		expect(parsed.summary.total_valid_km).toBe(16);

		const row = parsed.items[0];
		expect(row).toBeDefined();
		expect(row?.strava_km).toBe(41.2);
		expect(row?.valid_km).toBe(16);
		expect(row?.delta_km).toBe(25.2);
		expect(row?.unexplained).toBe(false);
		expect(row?.unexplained_km).toBe(0);
		expect(row?.counts).toEqual({
			total: 6,
			valid: 2,
			review: 0,
			rejected: 3,
			duplicate: 1,
			unevaluated: 0,
		});
		expect(row?.breakdown).toEqual([
			{ code: "LATE_SYNC", km: 8.2, count: 1 },
			{ code: "DUPLICATE_OF", km: 6, count: 1 },
			{ code: "MANUAL", km: 5, count: 1 },
			{ code: "override", km: 4, count: 1 },
			{ code: "daily_cap", km: 2, count: 1 },
		]);
	});

	it("[BR-11][BR-15] flags unexplained: true when an activity is unevaluated, and handles post-finalize LATE_SYNC + revoked finalized users cleanly", async () => {
		const app = buildTestApp();
		const admin = await seedUser({ role: "admin" });
		const adminCookie = await loginCookie(app, admin.id);

		// Kịch bản A: Giải đang chạy, có 1 hoạt động chưa chấm (thiếu dòng activity_results)
		const runningEv = await seedEvent({ status: "running", hasTeams: 0 });
		const u1 = await seedUser({ displayName: "VĐV Chưa Chấm" });
		await seedParticipant({ eventId: runningEv.id, userId: u1.id });
		await seedActivity({
			userId: u1.id,
			startAt: START_AT + 3600,
			distanceM: 10_000,
		});
		await evaluateUser(env.DB, runningEv.id, u1.id, BASE_NOW);
		// Thêm trực tiếp 1 bài 7.5 km vào `activities` mà KHÔNG gọi evaluateUser
		await seedActivity({
			userId: u1.id,
			startAt: START_AT + 7200,
			distanceM: 7_500,
		});

		const resRunning = await execFetch(
			app,
			`/api/admin/events/${runningEv.id}/reconciliation`,
			{ headers: { Cookie: adminCookie } },
		);
		expect(resRunning.status).toBe(200);
		const bodyRunning = adminReconciliationResponseSchema.parse(
			await resRunning.json(),
		);
		expect(bodyRunning.summary.unexplained_count).toBe(1);
		expect(bodyRunning.items[0]?.strava_km).toBe(17.5);
		expect(bodyRunning.items[0]?.valid_km).toBe(10);
		expect(bodyRunning.items[0]?.delta_km).toBe(7.5);
		expect(bodyRunning.items[0]?.unexplained).toBe(true);
		expect(bodyRunning.items[0]?.unexplained_km).toBe(7.5);
		expect(bodyRunning.items[0]?.counts.unevaluated).toBe(1);

		// Kịch bản B: Giải đã chốt (`finalized`), 1 VĐV có bài mới đồng bộ sau `finalized_at` (LATE_SYNC)
		// và 1 VĐV đã ngắt kết nối (`revoked`) chỉ còn kết quả ẩn danh
		const finalizedAt = BASE_NOW - 1000;
		const finEv = await seedEvent({
			status: "awaiting_finalize",
			finalizedAt: null,
			hasTeams: 0,
		});
		const uLate = await seedUser({ displayName: "VĐV Về Trễ Sau Chốt" });
		const uRevoked = await seedUser({
			status: "revoked",
			displayName: "VĐV đã rời #999",
			stravaAthleteHash: `hash_${nextSeq()}`,
		});
		await seedParticipant({ eventId: finEv.id, userId: uLate.id });
		await seedParticipant({ eventId: finEv.id, userId: uRevoked.id });

		await seedActivity({
			userId: uLate.id,
			startAt: START_AT + 3600,
			distanceM: 10_000,
			firstSeenAt: START_AT + 7200,
		});
		await evaluateUser(env.DB, finEv.id, uLate.id, finalizedAt - 100);

		await env.DB.prepare(
			"UPDATE events SET status = 'finalized', finalized_at = ?1 WHERE id = ?2",
		)
			.bind(finalizedAt, finEv.id)
			.run();

		// Hoạt động đồng bộ sau `finalized_at` (không chạy chấm lại vì giải đã chốt BR-15)
		await seedActivity({
			userId: uLate.id,
			startAt: START_AT + 10_000,
			distanceM: 6_400,
			firstSeenAt: finalizedAt + 300,
		});

		// VĐV đã rời: hoạt động đã bị xoá theo Strava Policy §7.4 nhưng giữ user_event_stats ẩn danh
		await env.DB.prepare(
			`INSERT INTO user_event_stats (
			   event_id, user_id, team_id, total_km, points_km,
			   valid_days, valid_activities, finished, blocked, reached_at, updated_at
			 ) VALUES (?1, ?2, NULL, 42.5, 42.5, 8, 8, 0, 0, ?3, ?3)`,
		)
			.bind(finEv.id, uRevoked.id, finalizedAt - 200)
			.run();

		const resFin = await execFetch(
			app,
			`/api/admin/events/${finEv.id}/reconciliation`,
			{ headers: { Cookie: adminCookie } },
		);
		expect(resFin.status).toBe(200);
		const bodyFin = adminReconciliationResponseSchema.parse(
			await resFin.json(),
		);
		expect(bodyFin.summary.unexplained_count).toBe(0);

		const lateRow = bodyFin.items.find((r) => r.user_id === uLate.id);
		expect(lateRow?.unexplained).toBe(false);
		expect(lateRow?.breakdown).toEqual([
			{ code: "LATE_SYNC", km: 6.4, count: 1 },
		]);

		const revokedRow = bodyFin.items.find((r) => r.user_id === uRevoked.id);
		expect(revokedRow?.unexplained).toBe(false);
		expect(revokedRow?.unexplained_km).toBe(0);
	});

	it("[BR-15][BR-11] classifies post-finalize backfill/resync (fetched_at >= finalized_at) and exact-second webhook as LATE_SYNC while keeping pre-finalize unevaluated rows unexplained", async () => {
		const app = buildTestApp();
		const admin = await seedUser({ role: "admin" });
		const adminCookie = await loginCookie(app, admin.id);

		const finalizedAt = BASE_NOW - 500;
		const finEv = await seedEvent({
			status: "awaiting_finalize",
			finalizedAt: null,
			hasTeams: 0,
		});
		const uBackfillAfterFin = await seedUser({
			displayName: "VĐV Backfill Giải Mới",
		});
		const uPreFinMissing = await seedUser({
			displayName: "VĐV Thiếu Chấm Trước Chốt",
		});
		await seedParticipant({ eventId: finEv.id, userId: uBackfillAfterFin.id });
		await seedParticipant({ eventId: finEv.id, userId: uPreFinMissing.id });

		await seedActivity({
			userId: uBackfillAfterFin.id,
			startAt: START_AT + 3600,
			distanceM: 10_000,
			firstSeenAt: START_AT + 7200,
		});
		await evaluateUser(
			env.DB,
			finEv.id,
			uBackfillAfterFin.id,
			finalizedAt - 60,
		);

		// Hoạt động đã nằm trong DB TRƯỚC finalized_at nhưng chưa từng chạy evaluateUser -> phải giữ unexplained: true
		await seedActivity({
			userId: uPreFinMissing.id,
			startAt: START_AT + 5000,
			distanceM: 4_500,
			firstSeenAt: START_AT + 8000,
			fetchedAt: finalizedAt - 10,
		});

		await env.DB.prepare(
			"UPDATE events SET status = 'finalized', finalized_at = ?1 WHERE id = ?2",
		)
			.bind(finalizedAt, finEv.id)
			.run();

		// 1) Backfill / POST /api/me/resync cho sự kiện kế tiếp sau khi giải này đã chốt:
		//    `first_seen_at = start_at + elapsed_time_s < finalized_at`, nhưng `fetched_at >= finalized_at`
		await seedActivity({
			userId: uBackfillAfterFin.id,
			startAt: START_AT + 86_400,
			distanceM: 7_200,
			movingTimeS: 2160,
			elapsedTimeS: 2200,
			firstSeenAt: START_AT + 86_400 + 2200,
			fetchedAt: finalizedAt + 120,
		});
		// 2) Webhook về đúng giây `finalized_at` sau khi lệnh chốt vừa commit (`first_seen_at === finalized_at`)
		await seedActivity({
			userId: uBackfillAfterFin.id,
			startAt: START_AT + 2 * 86_400,
			distanceM: 3_000,
			movingTimeS: 900,
			firstSeenAt: finalizedAt,
			fetchedAt: finalizedAt,
		});

		const res = await execFetch(
			app,
			`/api/admin/events/${finEv.id}/reconciliation`,
			{ headers: { Cookie: adminCookie } },
		);
		expect(res.status).toBe(200);
		const body = adminReconciliationResponseSchema.parse(await res.json());

		const backfillRow = body.items.find(
			(r) => r.user_id === uBackfillAfterFin.id,
		);
		expect(backfillRow?.strava_km).toBe(20.2);
		expect(backfillRow?.valid_km).toBe(10);
		expect(backfillRow?.delta_km).toBe(10.2);
		expect(backfillRow?.unexplained).toBe(false);
		expect(backfillRow?.unexplained_km).toBe(0);
		expect(backfillRow?.counts.unevaluated).toBe(0);
		expect(backfillRow?.breakdown).toEqual([
			{ code: "LATE_SYNC", km: 10.2, count: 2 },
		]);

		const preFinRow = body.items.find((r) => r.user_id === uPreFinMissing.id);
		expect(preFinRow?.unexplained).toBe(true);
		expect(preFinRow?.unexplained_km).toBe(4.5);
		expect(preFinRow?.counts.unevaluated).toBe(1);
	});

	it("[BR-25] enforces 401 for guest and 403 for member on all reconciliation endpoints", async () => {
		const app = buildTestApp();
		const member = await seedUser({ role: "member" });
		const memberCookie = await loginCookie(app, member.id);
		const ev = await seedEvent({ hasTeams: 0 });

		const cases: Array<{ method: "GET" | "POST"; path: string }> = [
			{ method: "GET", path: `/api/admin/events/${ev.id}/reconciliation` },
			{ method: "GET", path: `/api/admin/events/${ev.id}/reconciliation.csv` },
			{
				method: "POST",
				path: `/api/admin/events/${ev.id}/reconciliation/${member.id}/strava-check`,
			},
		];

		for (const c of cases) {
			const guestRes = await execFetch(app, c.path, {
				method: c.method,
				headers: { Origin: ORIGIN },
			});
			expect(guestRes.status).toBe(401);
			expect(errorResponseSchema.parse(await guestRes.json()).error.code).toBe(
				"UNAUTHENTICATED",
			);

			const memRes = await execFetch(app, c.path, {
				method: c.method,
				headers: { Origin: ORIGIN, Cookie: memberCookie },
			});
			expect(memRes.status).toBe(403);
			expect(errorResponseSchema.parse(await memRes.json()).error.code).toBe(
				"FORBIDDEN",
			);
		}
	});

	it("[BR-26][BR-27] GET /api/events/:slug/me includes exact owner strava_km and leaks zero admin-only or internal fields", async () => {
		const app = buildTestApp();
		const owner = await seedUser({ role: "member", displayName: "Lê Minh Hà" });
		const ownerCookie = await loginCookie(app, owner.id);
		const ev = await seedEvent({ hasTeams: 0 });
		await seedParticipant({ eventId: ev.id, userId: owner.id });

		// 10 km hợp lệ + 5.5 km nhập tay (bị loại) + 20 km đạp xe (khác môn, không tính vào strava_km)
		await seedActivity({
			userId: owner.id,
			startAt: START_AT + 3600,
			distanceM: 10_000,
			movingTimeS: 3000,
		});
		await seedActivity({
			userId: owner.id,
			startAt: START_AT + 86_400,
			distanceM: 5_500,
			movingTimeS: 1650,
			manual: 1,
		});
		await seedActivity({
			userId: owner.id,
			startAt: START_AT + 2 * 86_400,
			distanceM: 20_000,
			movingTimeS: 3600,
			sportType: "Ride",
		});

		await evaluateUser(env.DB, ev.id, owner.id, BASE_NOW);

		const res = await execFetch(app, `/api/events/${ev.slug}/me`, {
			headers: { Cookie: ownerCookie },
		});
		expect(res.status).toBe(200);

		const rawBody: unknown = await res.json();
		const allKeys = collectObjectKeysDeep(rawBody);
		for (const forbidden of [
			"risk_score",
			"polyline_hash",
			"stream_hash",
			"metrics_json",
			"gear_id",
			"reason_internal",
			"blocked_by",
			"strava_athlete_id",
		]) {
			expect(allKeys.has(forbidden)).toBe(false);
		}

		const parsed = myProgressSchema.parse(rawBody);
		expect(parsed.joined).toBe(true);
		if (parsed.joined) {
			expect(parsed.total_km).toBe(10);
			expect(parsed.strava_km).toBe(15.5);
		}
	});

	it("[BR-30] POST .../strava-check detects missing Strava activities, audits reconcile_user (reason: null), enforces 409 without token, and stops at >= 80% Strava quota", async () => {
		const admin = await seedUser({ role: "admin" });
		const connectedRunner = await seedUser({
			role: "member",
			withToken: true,
			displayName: "Phạm Quốc Bảo",
		});
		const disconnectedRunner = await seedUser({
			role: "member",
			withToken: false,
			displayName: "Chưa Kết Nối",
		});

		const ev = await seedEvent({ hasTeams: 0 });
		await seedParticipant({ eventId: ev.id, userId: connectedRunner.id });
		await seedParticipant({ eventId: ev.id, userId: disconnectedRunner.id });

		// Đảm bảo hạn mức ban đầu dưới 80%
		await setAppStateValue(
			env.DB,
			APP_STATE_STRAVA_RATE_LIMIT_KEY,
			{ limit_15m: 200, usage_15m: 20, limit_daily: 2000, usage_daily: 120 },
			BASE_NOW,
		);

		const savedActId = await seedActivity({
			userId: connectedRunner.id,
			startAt: START_AT + 10_000,
			distanceM: 8_000,
		});
		const softDeletedActId = await seedActivity({
			userId: connectedRunner.id,
			startAt: START_AT + 20_000,
			distanceM: 5_200,
			deletedAt: BASE_NOW - 50,
		});
		const missingStravaActId = nextSeq();
		const wrongSportStravaId = nextSeq();

		const stravaCalls: string[] = [];
		const mockStravaFetch: typeof fetch = async (input) => {
			const url =
				typeof input === "string"
					? input
					: input instanceof URL
						? input.toString()
						: input.url;
			stravaCalls.push(url);
			const items = [
				{
					id: savedActId,
					athlete: { id: connectedRunner.athleteId },
					name: "Chạy sáng Hồ Tây (không được lộ)",
					sport_type: "Run",
					distance: 8000,
					moving_time: 2400,
					elapsed_time: 2450,
					start_date: new Date((START_AT + 10_000) * 1000).toISOString(),
					manual: false,
					trainer: false,
					map: { summary_polyline: "secret_polyline_1" },
				},
				{
					id: softDeletedActId,
					athlete: { id: connectedRunner.athleteId },
					name: "Bài đã xoá mềm trong D1 nhưng Strava vẫn còn",
					sport_type: "TrailRun",
					distance: 5200,
					moving_time: 1800,
					elapsed_time: 1850,
					start_date: new Date((START_AT + 20_000) * 1000).toISOString(),
					manual: false,
					trainer: false,
					map: { summary_polyline: "secret_polyline_2" },
				},
				{
					id: missingStravaActId,
					athlete: { id: connectedRunner.athleteId },
					name: "Bài lỡ webhook nhạy cảm",
					sport_type: "Run",
					distance: 10_500,
					moving_time: 3150,
					elapsed_time: 3200,
					start_date: new Date((START_AT + 30_000) * 1000).toISOString(),
					manual: true,
					trainer: false,
					map: { summary_polyline: "secret_polyline_3" },
				},
				{
					id: wrongSportStravaId,
					athlete: { id: connectedRunner.athleteId },
					name: "Đạp xe cuối tuần",
					sport_type: "Ride",
					distance: 40_000,
					moving_time: 5400,
					elapsed_time: 5600,
					start_date: new Date((START_AT + 40_000) * 1000).toISOString(),
					manual: false,
					trainer: false,
				},
			];
			return new Response(JSON.stringify(items), {
				status: 200,
				headers: {
					"Content-Type": "application/json",
					"X-RateLimit-Limit": "200,2000",
					"X-RateLimit-Usage": "25,125",
				},
			});
		};

		const app = buildTestApp({ stravaFetch: mockStravaFetch });
		const adminCookie = await loginCookie(app, admin.id);

		// 1. User không có strava_tokens -> 409 STRAVA_REAUTH_REQUIRED
		const noTokenRes = await execFetch(
			app,
			`/api/admin/events/${ev.id}/reconciliation/${disconnectedRunner.id}/strava-check`,
			{
				method: "POST",
				headers: { Origin: ORIGIN, Cookie: adminCookie },
			},
		);
		expect(noTokenRes.status).toBe(409);
		expect(errorResponseSchema.parse(await noTokenRes.json()).error.code).toBe(
			"STRAVA_REAUTH_REQUIRED",
		);
		expect(stravaCalls).toHaveLength(0);

		// 2. Đối chiếu trực tiếp thành công -> phát hiện đúng 2 bài thiếu (1 chưa từng lưu + 1 đã xoá mềm)
		const checkRes = await execFetch(
			app,
			`/api/admin/events/${ev.id}/reconciliation/${connectedRunner.id}/strava-check`,
			{
				method: "POST",
				headers: { Origin: ORIGIN, Cookie: adminCookie },
			},
		);
		expect(checkRes.status).toBe(200);
		expect(stravaCalls).toHaveLength(1);

		const rawCheckJson: unknown = await checkRes.json();
		const checkKeys = collectObjectKeysDeep(rawCheckJson);
		expect(checkKeys.has("name")).toBe(false);
		expect(checkKeys.has("summary_polyline")).toBe(false);
		expect(checkKeys.has("strava_athlete_id")).toBe(false);

		const checkBody = adminStravaCheckResponseSchema.parse(rawCheckJson);
		expect(checkBody.checked_count).toBe(3);
		expect(checkBody.pages_checked).toBe(1);
		expect(checkBody.stopped_by_quota).toBe(false);
		expect(checkBody.missing_activities).toEqual([
			{
				id: missingStravaActId,
				sport_type: "Run",
				start_at: START_AT + 30_000,
				distance_km: 10.5,
				moving_time_s: 3150,
				manual: true,
				trainer: false,
			},
			{
				id: softDeletedActId,
				sport_type: "TrailRun",
				start_at: START_AT + 20_000,
				distance_km: 5.2,
				moving_time_s: 1800,
				manual: false,
				trainer: false,
			},
		]);

		const auditRow = await env.DB.prepare(
			`SELECT action, target_type, target_id, reason, result, payload_json
			 FROM audit_logs
			 WHERE event_id = ?1 AND action = 'reconcile_user'
			 ORDER BY id DESC LIMIT 1`,
		)
			.bind(ev.id)
			.first<{
				action: string;
				target_type: string;
				target_id: string;
				reason: string | null;
				result: string;
				payload_json: string;
			}>();
		expect(auditRow).not.toBeNull();
		expect(auditRow?.target_type).toBe("user");
		expect(auditRow?.target_id).toBe(String(connectedRunner.id));
		expect(auditRow?.reason).toBeNull();
		expect(auditRow?.result).toBe("missing_found");
		expect(JSON.parse(auditRow?.payload_json ?? "{}")).toEqual({
			checked_count: 3,
			missing_count: 2,
			pages_checked: 1,
			stopped_by_quota: false,
		});

		// 3. Khi quota đã >= 80% (160/200) -> dừng ngay trước khi gọi Strava (0 request mới)
		stravaCalls.length = 0;
		await setAppStateValue(
			env.DB,
			APP_STATE_STRAVA_RATE_LIMIT_KEY,
			{ limit_15m: 200, usage_15m: 160, limit_daily: 2000, usage_daily: 500 },
			BASE_NOW,
		);

		const quotaStoppedRes = await execFetch(
			app,
			`/api/admin/events/${ev.id}/reconciliation/${connectedRunner.id}/strava-check`,
			{
				method: "POST",
				headers: { Origin: ORIGIN, Cookie: adminCookie },
			},
		);
		expect(quotaStoppedRes.status).toBe(200);
		expect(stravaCalls).toHaveLength(0);

		const quotaBody = adminStravaCheckResponseSchema.parse(
			await quotaStoppedRes.json(),
		);
		expect(quotaBody.stopped_by_quota).toBe(true);
		expect(quotaBody.pages_checked).toBe(0);
		expect(quotaBody.missing_activities).toEqual([]);
	});

	it("[BR-25][BR-30] GET .../reconciliation.csv writes UTF-8 BOM, neutralizes CSV formula injection, omits strava_athlete_id, and records export_event_csv audit", async () => {
		const app = buildTestApp();
		const admin = await seedUser({ role: "admin" });
		const adminCookie = await loginCookie(app, admin.id);

		const ev = await seedEvent({ hasTeams: 1 });
		const teamRow = await env.DB.prepare(
			"INSERT INTO teams (event_id, name) VALUES (?1, ?2) RETURNING id",
		)
			.bind(ev.id, "+Đội Công Thức")
			.first<{ id: number }>();

		const formulaUser = await seedUser({
			displayName: "=CMD|' /C calc'!A0",
		});
		await seedParticipant({
			eventId: ev.id,
			userId: formulaUser.id,
			teamId: teamRow?.id ?? null,
		});
		await seedActivity({
			userId: formulaUser.id,
			startAt: START_AT + 3600,
			distanceM: 5_000,
			manual: 1,
		});
		await evaluateUser(env.DB, ev.id, formulaUser.id, BASE_NOW);

		const csvRes = await execFetch(
			app,
			`/api/admin/events/${ev.id}/reconciliation.csv`,
			{ headers: { Cookie: adminCookie } },
		);
		expect(csvRes.status).toBe(200);
		expect(csvRes.headers.get("cache-control")).toBe("private, no-store");
		expect(csvRes.headers.get("content-type")).toContain("text/csv");

		const rawBytes = new Uint8Array(await csvRes.arrayBuffer());
		// UTF-8 BOM: EF BB BF
		expect(Array.from(rawBytes.slice(0, 3))).toEqual([0xef, 0xbb, 0xbf]);

		const csvText = new TextDecoder("utf-8").decode(rawBytes.slice(3));
		expect(csvText).toContain("\r\n");
		expect(csvText).toContain("\"'=CMD|' /C calc'!A0\"");
		expect(csvText).toContain('"\'+Đội Công Thức"');
		expect(csvText).toContain("MANUAL: 5 km (1)");
		expect(csvText).not.toContain(String(formulaUser.athleteId));

		const audit = await env.DB.prepare(
			`SELECT action, reason, result, payload_json
			 FROM audit_logs
			 WHERE event_id = ?1 AND action = 'export_event_csv'
			 ORDER BY id DESC LIMIT 1`,
		)
			.bind(ev.id)
			.first<{
				action: string;
				reason: string | null;
				result: string;
				payload_json: string;
			}>();
		expect(audit?.reason).toBeNull();
		expect(audit?.result).toBe("exported");
		expect(JSON.parse(audit?.payload_json ?? "{}")).toEqual({
			slug: ev.slug,
			report: "reconciliation",
		});
	});

	it("EXPLAIN QUERY PLAN proves index usage and zero full-table scans across all reconciliation & strava_km SQL queries", async () => {
		const queries: Array<{
			name: string;
			sql: string;
			binds: readonly unknown[];
		}> = [
			{
				name: "RECONCILIATION_PARTICIPANTS_SQL",
				sql: RECONCILIATION_PARTICIPANTS_SQL,
				binds: [1, 0, BASE_NOW, 1],
			},
			{
				name: "RECONCILIATION_ACTIVITIES_SQL",
				sql: buildReconciliationActivitiesSql(2),
				binds: [1, START_AT, END_AT, "Run", "TrailRun"],
			},
			{
				name: "STRAVA_CHECK_EXISTING_IDS_SQL",
				sql: STRAVA_CHECK_EXISTING_IDS_SQL,
				binds: [1, START_AT, END_AT],
			},
			{
				name: "ME_STRAVA_KM_SQL",
				sql: buildMeStravaKmSql(2),
				binds: [1, START_AT, END_AT, "Run", "TrailRun"],
			},
			{
				name: "RECONCILIATION_ACTIVITIES_SQL_JSON_EACH",
				sql: buildReconciliationActivitiesSql(120),
				binds: [1, START_AT, END_AT, JSON.stringify(["Run", "TrailRun"])],
			},
			{
				name: "ME_STRAVA_KM_SQL_JSON_EACH",
				sql: buildMeStravaKmSql(120),
				binds: [1, START_AT, END_AT, JSON.stringify(["Run", "TrailRun"])],
			},
		];

		for (const q of queries) {
			const { results } = await env.DB.prepare(`EXPLAIN QUERY PLAN ${q.sql}`)
				.bind(...q.binds)
				.all<{ detail: string }>();
			const details = results.map((r) => r.detail).join(" | ");

			expect(details.length, `Empty plan for ${q.name}`).toBeGreaterThan(0);
			expect(details, `Full scan on activities in ${q.name}`).not.toMatch(
				/\bSCAN\s+activities\b|\bSCAN\s+a\b/i,
			);
			expect(details, `Full scan on activity_results in ${q.name}`).not.toMatch(
				/\bSCAN\s+activity_results\b|\bSCAN\s+ar\b/i,
			);
			expect(details, `Full scan on users in ${q.name}`).not.toMatch(
				/\bSCAN\s+users\b|\bSCAN\s+u\b/i,
			);
			expect(details, `Full scan on user_event_stats in ${q.name}`).not.toMatch(
				/\bSCAN\s+user_event_stats\b|\bSCAN\s+ues\b/i,
			);
			expect(
				details,
				`Full scan on event_participants in ${q.name}`,
			).not.toMatch(/\bSCAN\s+event_participants\b|\bSCAN\s+ep\b/i);
		}

		// Kiểm tra tường minh `idx_activities_user_start` được dùng cho cả 3 truy vấn đọc bảng `activities`
		for (const sql of [
			buildReconciliationActivitiesSql(2),
			STRAVA_CHECK_EXISTING_IDS_SQL,
			buildMeStravaKmSql(2),
		]) {
			const { results } = await env.DB.prepare(`EXPLAIN QUERY PLAN ${sql}`)
				.bind(
					1,
					START_AT,
					END_AT,
					...(sql.includes("IN (") ? ["Run", "TrailRun"] : []),
				)
				.all<{ detail: string }>();
			const planText = results.map((r) => r.detail).join(" | ");
			expect(planText).toContain("idx_activities_user_start");
		}
	});

	it("[BR-11][BR-15][BR-19] guarantees exact owner strava_km === admin strava_km across IEEE-754 half-meter boundaries, blocked athletes, and finalized events", async () => {
		const app = buildTestApp();
		const admin = await seedUser({ role: "admin" });
		const athlete = await seedUser({
			role: "member",
			displayName: "Đặng Minh",
		});
		const adminCookie = await loginCookie(app, admin.id);
		const athleteCookie = await loginCookie(app, athlete.id);

		const ev = await seedEvent({ status: "awaiting_finalize", hasTeams: 0 });
		await seedParticipant({ eventId: ev.id, userId: athlete.id });

		// 1000.2 + 1000.2 + 1000.1 = 3000.5 m -> 3.001 km (nếu cộng km lẻ trước sẽ ra 3.0004999999999997 -> 3.0!)
		await seedActivity({
			userId: athlete.id,
			startAt: START_AT + 3600,
			distanceM: 1000.2,
			movingTimeS: 360,
		});
		await seedActivity({
			userId: athlete.id,
			startAt: START_AT + 86_400 + 3600,
			distanceM: 1000.2,
			movingTimeS: 360,
		});
		await seedActivity({
			userId: athlete.id,
			startAt: START_AT + 2 * 86_400 + 3600,
			distanceM: 1000.1,
			movingTimeS: 360,
			manual: 1,
		});

		await evaluateUser(env.DB, ev.id, athlete.id, BASE_NOW);

		// Chặn VĐV: owner strava_km vẫn phải khớp 100% với admin strava_km
		const blockRes = await execFetch(
			app,
			`/api/admin/users/${athlete.id}/block`,
			{
				method: "POST",
				headers: {
					Origin: ORIGIN,
					Cookie: adminCookie,
					"Content-Type": "application/json",
				},
				body: JSON.stringify({
					event_id: ev.id,
					reason_code: "RULE_VIOLATION",
					reason_internal: "Kiểm thử đối chiếu strava_km khi bị chặn",
				}),
			},
		);
		expect(blockRes.status).toBe(201);

		const [meBlockedRes, adminBlockedRes] = await Promise.all([
			execFetch(app, `/api/events/${ev.slug}/me`, {
				headers: { Cookie: athleteCookie },
			}),
			execFetch(app, `/api/admin/events/${ev.id}/reconciliation`, {
				headers: { Cookie: adminCookie },
			}),
		]);
		const meBlocked = myProgressSchema.parse(await meBlockedRes.json());
		const adminBlocked = adminReconciliationResponseSchema.parse(
			await adminBlockedRes.json(),
		);
		expect(meBlocked.joined).toBe(true);
		if (meBlocked.joined) {
			expect(meBlocked.strava_km).toBe(3.001);
			expect(adminBlocked.items[0]?.strava_km).toBe(3.001);
			expect(meBlocked.strava_km).toBe(adminBlocked.items[0]?.strava_km);
			expect(adminBlocked.items[0]?.blocked).toBe(true);
		}

		// Chốt giải: owner strava_km tiếp tục khớp tuyệt đối với admin strava_km
		const finRes = await execFetch(app, `/api/admin/events/${ev.id}/finalize`, {
			method: "POST",
			headers: {
				Origin: ORIGIN,
				Cookie: adminCookie,
				"Content-Type": "application/json",
			},
			body: JSON.stringify({
				reason: "Chốt giải để kiểm thử đối soát sau chốt",
			}),
		});
		expect(finRes.status).toBe(200);

		const [meFinRes, adminFinRes] = await Promise.all([
			execFetch(app, `/api/events/${ev.slug}/me`, {
				headers: { Cookie: athleteCookie },
			}),
			execFetch(app, `/api/admin/events/${ev.id}/reconciliation`, {
				headers: { Cookie: adminCookie },
			}),
		]);
		const meFin = myProgressSchema.parse(await meFinRes.json());
		const adminFin = adminReconciliationResponseSchema.parse(
			await adminFinRes.json(),
		);
		if (meFin.joined) {
			expect(meFin.strava_km).toBe(3.001);
			expect(adminFin.items[0]?.strava_km).toBe(3.001);
		}
	});

	it("[BR-11][BR-14] handles review_counts true/false, override_status='valid' + DAILY_CAP, multi-activity rounding noise vs >=0.01 km real discrepancy, and negative CSV delta_km", async () => {
		const app = buildTestApp();
		const admin = await seedUser({ role: "admin" });
		const adminCookie = await loginCookie(app, admin.id);

		// 1. review_counts = true + daily_cap_km = 10 trên hoạt động review (flagged = 1 -> STRAVA_FLAGGED 30 pts -> review)
		const reviewCountsEv = await seedEvent({
			hasTeams: 0,
			rules: {
				...structuredClone(DEFAULT_RULES),
				review_counts: true,
				daily_cap_km: 10,
			},
		});
		const uReviewCounted = await seedUser({
			displayName: "VĐV Review Tính Điểm",
		});
		await seedParticipant({
			eventId: reviewCountsEv.id,
			userId: uReviewCounted.id,
		});
		const flaggedActId = nextSeq();
		await env.DB.prepare(
			`INSERT INTO activities (
			   id, user_id, sport_type, name, distance_m, moving_time_s, elapsed_time_s,
			   start_at, manual, trainer, has_gps, flagged, visibility, first_seen_at, fetched_at
			 ) VALUES (?1, ?2, 'Run', 'Flagged Run', 12500, 3750, 3750, ?3, 0, 0, 1, 1, 'everyone', ?4, ?4)`,
		)
			.bind(flaggedActId, uReviewCounted.id, START_AT + 3600, START_AT + 7200)
			.run();
		await evaluateUser(env.DB, reviewCountsEv.id, uReviewCounted.id, BASE_NOW);

		const rcTrueRes = await execFetch(
			app,
			`/api/admin/events/${reviewCountsEv.id}/reconciliation`,
			{ headers: { Cookie: adminCookie } },
		);
		const rcTrueBody = adminReconciliationResponseSchema.parse(
			await rcTrueRes.json(),
		);
		expect(rcTrueBody.items[0]?.valid_km).toBe(10);
		expect(rcTrueBody.items[0]?.delta_km).toBe(2.5);
		expect(rcTrueBody.items[0]?.unexplained).toBe(false);
		expect(rcTrueBody.items[0]?.breakdown).toEqual([
			{ code: "daily_cap", km: 2.5, count: 1 },
		]);

		// 2. review_counts = false + override_status = 'valid' kết hợp DAILY_CAP + 15 hoạt động lẻ 3333.4 m
		const capEv = await seedEvent({
			hasTeams: 0,
			rules: {
				...structuredClone(DEFAULT_RULES),
				review_counts: false,
				daily_cap_km: 10,
			},
		});
		const uCapOverride = await seedUser({
			displayName: "VĐV Override Trần Ngày",
		});
		const uRounding = await seedUser({ displayName: "VĐV 15 Bài Lẻ" });
		const uRealGap = await seedUser({ displayName: "VĐV Lệch 0.01 Km" });
		await seedParticipant({ eventId: capEv.id, userId: uCapOverride.id });
		await seedParticipant({ eventId: capEv.id, userId: uRounding.id });
		await seedParticipant({ eventId: capEv.id, userId: uRealGap.id });

		// Bài manual 13 km được Admin duyệt hợp lệ ('valid') nhưng bị cắt trần ngày 10 km -> daily_cap: 3 km
		const manualToApproveId = await seedActivity({
			userId: uCapOverride.id,
			startAt: START_AT + 3600,
			distanceM: 13_000,
			movingTimeS: 3900,
			manual: 1,
		});
		// Thêm 1 bài review (STRAVA_FLAGGED) 6 km trên ngày khác khi review_counts = false -> STRAVA_FLAGGED: 6 km
		const reviewUnapprovedId = nextSeq();
		await env.DB.prepare(
			`INSERT INTO activities (
			   id, user_id, sport_type, name, distance_m, moving_time_s, elapsed_time_s,
			   start_at, manual, trainer, has_gps, flagged, visibility, first_seen_at, fetched_at
			 ) VALUES (?1, ?2, 'Run', 'Review Run', 6000, 1800, 1800, ?3, 0, 0, 1, 1, 'everyone', ?4, ?4)`,
		)
			.bind(
				reviewUnapprovedId,
				uCapOverride.id,
				START_AT + 86_400 + 3600,
				START_AT + 86_400 + 5500,
			)
			.run();

		// 15 hoạt động lẻ 3333.4 m (3.3334 km) rải qua 15 ngày + 1 bài manual lẻ 1000.2 m
		for (let day = 0; day < 15; day++) {
			await seedActivity({
				userId: uRounding.id,
				startAt: START_AT + day * 86_400 + 3600,
				distanceM: 3333.4,
				movingTimeS: 1000,
			});
		}

		await seedActivity({
			userId: uRealGap.id,
			startAt: START_AT + 3600,
			distanceM: 5_000,
			movingTimeS: 1500,
		});

		await evaluateUser(env.DB, capEv.id, uCapOverride.id, BASE_NOW);
		await evaluateUser(env.DB, capEv.id, uRounding.id, BASE_NOW);
		await evaluateUser(env.DB, capEv.id, uRealGap.id, BASE_NOW);

		const approveRes = await execFetch(
			app,
			`/api/admin/events/${capEv.id}/activities/${manualToApproveId}/override`,
			{
				method: "POST",
				headers: {
					Origin: ORIGIN,
					Cookie: adminCookie,
					"Content-Type": "application/json",
				},
				body: JSON.stringify({
					status: "valid",
					reason: "Xác nhận VĐV quên bật đồng hồ, cho phép tính theo trần ngày",
				}),
			},
		);
		expect(approveRes.status).toBe(200);

		// Mô phỏng nhiễu làm tròn 0.002 km (<= 0.005 km) ở uRounding và lệch thật 0.01 km ở uRealGap
		await env.DB.prepare(
			"UPDATE user_event_stats SET total_km = total_km - 0.002 WHERE event_id = ?1 AND user_id = ?2",
		)
			.bind(capEv.id, uRounding.id)
			.run();
		await env.DB.prepare(
			"UPDATE user_event_stats SET total_km = total_km - 0.01 WHERE event_id = ?1 AND user_id = ?2",
		)
			.bind(capEv.id, uRealGap.id)
			.run();

		const capRecRes = await execFetch(
			app,
			`/api/admin/events/${capEv.id}/reconciliation`,
			{ headers: { Cookie: adminCookie } },
		);
		const capRec = adminReconciliationResponseSchema.parse(
			await capRecRes.json(),
		);

		const rowCapOv = capRec.items.find((r) => r.user_id === uCapOverride.id);
		expect(rowCapOv?.unexplained).toBe(false);
		expect(rowCapOv?.unexplained_km).toBe(0);
		expect(rowCapOv?.valid_km).toBe(10);
		expect(rowCapOv?.delta_km).toBe(9);
		expect(rowCapOv?.breakdown).toEqual([
			{ code: "STRAVA_FLAGGED", km: 6, count: 1 },
			{ code: "daily_cap", km: 3, count: 1 },
		]);

		const rowRounding = capRec.items.find((r) => r.user_id === uRounding.id);
		expect(rowRounding?.unexplained).toBe(false);
		expect(rowRounding?.unexplained_km).toBe(0);

		const rowRealGap = capRec.items.find((r) => r.user_id === uRealGap.id);
		expect(rowRealGap?.unexplained).toBe(true);
		expect(rowRealGap?.unexplained_km).toBe(0.01);

		// 3. Kiểm tra CSV với số âm ở cột số `delta_km` (-42.5) không bị biến thành `'-42.5`, trong khi tên bắt đầu bằng `-` bị escape
		const finNegEv = await seedEvent({ status: "finalized", hasTeams: 0 });
		const negRunner = await seedUser({
			status: "revoked",
			displayName: "-Tên Nguy Hiểm",
			stravaAthleteHash: `hash_neg_${nextSeq()}`,
		});
		await seedParticipant({ eventId: finNegEv.id, userId: negRunner.id });
		await env.DB.prepare(
			`INSERT INTO user_event_stats (
			   event_id, user_id, team_id, total_km, points_km,
			   valid_days, valid_activities, finished, blocked, reached_at, updated_at
			 ) VALUES (?1, ?2, NULL, 42.5, 42.5, 5, 5, 0, 0, ?3, ?3)`,
		)
			.bind(finNegEv.id, negRunner.id, BASE_NOW - 500)
			.run();

		const negCsvRes = await execFetch(
			app,
			`/api/admin/events/${finNegEv.id}/reconciliation.csv`,
			{ headers: { Cookie: adminCookie } },
		);
		const negCsvText = new TextDecoder("utf-8").decode(
			new Uint8Array(await negCsvRes.arrayBuffer()).slice(3),
		);
		expect(negCsvText).toContain('"\'-Tên Nguy Hiểm"');
		expect(negCsvText).toContain(",0,42.5,42.5,-42.5,");
		expect(negCsvText).not.toContain("'-42.5");
	});

	it("[BR-30] POST .../strava-check covers exact [start_at, end_at] boundaries, cleans strava_tokens on 409 reauth, stops on 429/partial quota with stopped_by_quota audit, and propagates 502 UPSTREAM_ERROR", async () => {
		await setAppStateValue(
			env.DB,
			APP_STATE_STRAVA_RATE_LIMIT_KEY,
			{ limit_15m: 200, usage_15m: 10, limit_daily: 2000, usage_daily: 50 },
			BASE_NOW,
		);

		const admin = await seedUser({ role: "admin" });
		const runner = await seedUser({
			role: "member",
			withToken: true,
			displayName: "VĐV Biên Thời Gian",
		});
		const ev = await seedEvent({ hasTeams: 0 });
		await seedParticipant({ eventId: ev.id, userId: runner.id });

		const exactStartActId = nextSeq();
		const exactEndActId = nextSeq();

		// 1. Hoạt động nằm đúng biên `START_AT` và `END_AT` (kể cả `END_AT > BASE_NOW`) đều không bị bỏ sót
		let capturedQuery: { after: number; before?: number } | null = null;
		const appBoundary = buildTestApp({
			activitySource: {
				name: "strava",
				getActivity: async () => ({ activity: null, rateLimit: null }),
				listAllActivities: async () => ({
					activities: [],
					nextPage: null,
					stoppedEarly: false,
					rateLimit: null,
				}),
				listActivities: async (_uid, opts) => {
					capturedQuery = { after: opts.after, before: opts.before };
					return {
						rateLimit: {
							limit15min: 200,
							usage15min: 165, // >= 80% trên trang 1 đầy 100 phần tử -> dừng ở trang 1!
							limitDaily: 2000,
							usageDaily: 200,
						},
						activities: Array.from({ length: 100 }, (_, idx) => {
							const id =
								idx === 0
									? exactStartActId
									: idx === 1
										? exactEndActId
										: nextSeq();
							const startAt =
								idx === 0
									? START_AT
									: idx === 1
										? END_AT
										: START_AT + 100 + idx;
							return {
								source: "strava" as const,
								externalId: String(id),
								ownerExternalId: String(runner.athleteId),
								needsDetailFetch: false,
								row: {
									id,
									user_id: runner.id,
									sport_type: idx < 2 ? "Run" : "Ride",
									name: null,
									distance_m: 5000,
									moving_time_s: 1500,
									elapsed_time_s: 1500,
									start_at: startAt,
									start_date_local: null,
									manual: 0,
									trainer: 0,
									has_gps: 1,
									device_name: null,
									average_speed: 3.3,
									max_speed: 4.0,
									splits_json: null,
									visibility: "everyone",
									gear_id: null,
									external_id: null,
									upload_id: null,
									flagged: 0,
									elev_gain_m: null,
									elev_high_m: null,
									elev_low_m: null,
									avg_cadence: null,
									avg_watts: null,
									max_watts: null,
									weighted_avg_watts: null,
									device_watts: null,
									kilojoules: null,
									calories: null,
									laps_json: null,
									best_efforts_json: null,
									has_heartrate: 0,
									avg_hr: null,
									max_hr: null,
									hr_coverage: null,
									hr_speed_corr: null,
									hr_warmup_rise: null,
									hr_efficiency: null,
									utc_offset: null,
									start_lat: null,
									start_lng: null,
									polyline_hash: null,
									stream_hash: null,
									metrics_json: null,
									streams_checked_at: null,
									first_seen_at: startAt + 1500,
									fetched_at: BASE_NOW,
									deleted_at: null,
								},
							};
						}),
					};
				},
			},
		});
		const adminCookie1 = await loginCookie(appBoundary, admin.id);
		const boundRes = await execFetch(
			appBoundary,
			`/api/admin/events/${ev.id}/reconciliation/${runner.id}/strava-check`,
			{ method: "POST", headers: { Origin: ORIGIN, Cookie: adminCookie1 } },
		);
		expect(boundRes.status).toBe(200);
		expect(capturedQuery).toEqual({ after: START_AT - 1, before: END_AT + 1 });
		const boundBody = adminStravaCheckResponseSchema.parse(
			await boundRes.json(),
		);
		expect(boundBody.stopped_by_quota).toBe(true);
		expect(boundBody.pages_checked).toBe(1);
		expect(boundBody.missing_activities.map((a) => a.id)).toEqual([
			exactEndActId,
			exactStartActId,
		]);

		// 2. Khi RateLimitedError (429) xảy ra -> trả 200 stopped_by_quota: true + audit 'stopped_by_quota'
		const app429 = buildTestApp({
			activitySource: {
				name: "strava",
				getActivity: async () => ({ activity: null, rateLimit: null }),
				listAllActivities: async () => ({
					activities: [],
					nextPage: null,
					stoppedEarly: false,
					rateLimit: null,
				}),
				listActivities: async () => {
					throw new RateLimitedError(null);
				},
			},
		});
		const adminCookie429 = await loginCookie(app429, admin.id);
		const res429 = await execFetch(
			app429,
			`/api/admin/events/${ev.id}/reconciliation/${runner.id}/strava-check`,
			{ method: "POST", headers: { Origin: ORIGIN, Cookie: adminCookie429 } },
		);
		expect(res429.status).toBe(200);
		expect(
			adminStravaCheckResponseSchema.parse(await res429.json())
				.stopped_by_quota,
		).toBe(true);
		const lastAudit429 = await env.DB.prepare(
			"SELECT result FROM audit_logs WHERE event_id = ?1 AND action = 'reconcile_user' ORDER BY id DESC LIMIT 1",
		)
			.bind(ev.id)
			.first<{ result: string }>();
		expect(lastAudit429?.result).toBe("stopped_by_quota");

		// 3. Khi StravaApiError (500 upstream kể cả khi rateLimit >= 80%) -> KHÔNG nuốt lỗi thành 200, trả 502 UPSTREAM_ERROR
		const app502 = buildTestApp({
			activitySource: {
				name: "strava",
				getActivity: async () => ({ activity: null, rateLimit: null }),
				listAllActivities: async () => ({
					activities: [],
					nextPage: null,
					stoppedEarly: false,
					rateLimit: null,
				}),
				listActivities: async () => {
					throw new StravaApiError(503, "Strava returned 503 after 3 retries", {
						limit15min: 200,
						usage15min: 180,
						limitDaily: 2000,
						usageDaily: 1700,
					});
				},
			},
		});
		const adminCookie502 = await loginCookie(app502, admin.id);
		const res502 = await execFetch(
			app502,
			`/api/admin/events/${ev.id}/reconciliation/${runner.id}/strava-check`,
			{ method: "POST", headers: { Origin: ORIGIN, Cookie: adminCookie502 } },
		);
		expect(res502.status).toBe(502);
		expect(errorResponseSchema.parse(await res502.json()).error.code).toBe(
			"UPSTREAM_ERROR",
		);

		// 4. Khi StravaReauthRequiredError -> xoá dòng `strava_tokens` và trả 409 STRAVA_REAUTH_REQUIRED
		const appReauth = buildTestApp({
			activitySource: {
				name: "strava",
				getActivity: async () => ({ activity: null, rateLimit: null }),
				listAllActivities: async () => ({
					activities: [],
					nextPage: null,
					stoppedEarly: false,
					rateLimit: null,
				}),
				listActivities: async () => {
					throw new StravaReauthRequiredError();
				},
			},
		});
		const adminCookieReauth = await loginCookie(appReauth, admin.id);
		const resReauth = await execFetch(
			appReauth,
			`/api/admin/events/${ev.id}/reconciliation/${runner.id}/strava-check`,
			{
				method: "POST",
				headers: { Origin: ORIGIN, Cookie: adminCookieReauth },
			},
		);
		expect(resReauth.status).toBe(409);
		expect(errorResponseSchema.parse(await resReauth.json()).error.code).toBe(
			"STRAVA_REAUTH_REQUIRED",
		);
		const tokenLeft = await env.DB.prepare(
			"SELECT 1 AS ok FROM strava_tokens WHERE user_id = ?1",
		)
			.bind(runner.id)
			.first<{ ok: number }>();
		expect(tokenLeft).toBeNull();
	});
});
