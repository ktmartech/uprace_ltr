import { env } from "cloudflare:test";
import { errorResponseSchema } from "@shared/errors";
import type { EventStatus } from "@shared/events";
import {
	CONSENT_VERSION,
	type MyActivitiesResponse,
	type MyActivityStatus,
	myActivitiesResponseSchema,
} from "@shared/me";
import { DEFAULT_RULES, type Rules } from "@shared/rules";
import { describe, expect, it } from "vitest";
import {
	createSession,
	setSessionCookie,
	type UserRole,
} from "../src/auth/session";
import type { Env } from "../src/env";
import { createApp } from "../src/index";
import type { MeActivitiesRouteOptions } from "../src/routes/me-activities";
import {
	enforceUserRateLimit,
	MY_ACTIVITIES_RATE_LIMIT_PER_MIN,
	MY_ACTIVITIES_RATE_LIMIT_SCOPE,
	RateLimitError,
} from "../src/services/rate-limit";

const ORIGIN = "https://race.tenclb.vn";
const BASE_NOW = 1_796_500_045; // windowId = 29941667 (29941667 * 60 = 1796500020), now % 60 = 25 -> retryAfterSec = 35

let seq = 84_000_000;

interface RecordedSqlExecution {
	readonly sql: string;
	readonly rowsRead: number;
	readonly rowsWritten: number;
}

function wrapMetricsDb(db: D1Database) {
	const executions: RecordedSqlExecution[] = [];

	const wrapPrepared = (stmt: D1PreparedStatement): D1PreparedStatement =>
		new Proxy(stmt, {
			get(target, prop, receiver) {
				if (prop === "bind") {
					return (...args: unknown[]) => wrapPrepared(target.bind(...args));
				}
				if (prop === "all" || prop === "run") {
					return async (...args: unknown[]) => {
						const fn = Reflect.get(target, prop, receiver) as (
							...a: unknown[]
						) => Promise<D1Result>;
						const res = await fn.apply(target, args);
						const meta = res.meta as
							| { rows_read?: number; rows_written?: number }
							| undefined;
						executions.push({
							sql: lastSql,
							rowsRead: meta?.rows_read ?? 0,
							rowsWritten: meta?.rows_written ?? 0,
						});
						return res;
					};
				}
				if (prop === "first") {
					return async (colName?: string) => {
						const res = await target.all();
						const meta = res.meta as
							| { rows_read?: number; rows_written?: number }
							| undefined;
						executions.push({
							sql: lastSql,
							rowsRead: meta?.rows_read ?? 0,
							rowsWritten: meta?.rows_written ?? 0,
						});
						const firstRow = (res.results[0] ?? null) as Record<
							string,
							unknown
						> | null;
						if (!firstRow) return null;
						return colName !== undefined
							? (firstRow[colName] ?? null)
							: firstRow;
					};
				}
				const value = Reflect.get(target, prop, receiver);
				return typeof value === "function" ? value.bind(target) : value;
			},
		});

	let lastSql = "";
	const proxy = new Proxy(db, {
		get(target, prop, receiver) {
			if (prop === "prepare") {
				return (sql: string) => {
					lastSql = sql;
					return wrapPrepared(target.prepare(sql));
				};
			}
			const value = Reflect.get(target, prop, receiver);
			return typeof value === "function" ? value.bind(target) : value;
		},
	});

	return { db: proxy, executions };
}

async function seedUser(
	opts: {
		role?: UserRole;
		consentAt?: number | null;
		consentVersion?: number | null;
	} = {},
): Promise<{ id: number; stravaAthleteId: number }> {
	seq += 1;
	const stravaAthleteId = seq;
	const row = await env.DB.prepare(
		`INSERT INTO users (
		   strava_athlete_id, display_name, sex, role, status, consent_at, consent_version
		 ) VALUES (?1, ?2, 'M', ?3, 'active', ?4, ?5)
		 RETURNING id`,
	)
		.bind(
			stravaAthleteId,
			`Runner T3.10 #${seq}`,
			opts.role ?? "member",
			opts.consentAt !== undefined ? opts.consentAt : BASE_NOW - 1000,
			opts.consentVersion !== undefined ? opts.consentVersion : CONSENT_VERSION,
		)
		.first<{ id: number }>();

	if (!row) {
		throw new Error("Failed to seed user");
	}
	return { id: row.id, stravaAthleteId };
}

async function seedEvent(
	opts: {
		slug?: string;
		status?: EventStatus;
		published?: 0 | 1;
		blockedAt?: number | null;
		blockedBy?: number | null;
		rules?: Rules;
	} = {},
): Promise<{ id: number; slug: string }> {
	seq += 1;
	const slug = opts.slug ?? `ev-t310-${seq}`;
	const status = opts.status ?? "running";
	const published = opts.published ?? 1;
	const blockedAt = opts.blockedAt ?? null;
	const rules = opts.rules ?? DEFAULT_RULES;

	const row = await env.DB.prepare(
		`INSERT INTO events (
		   slug, name, description, category, timezone,
		   registration_open_at, start_at, end_at, team_lock_at, grace_hours, has_teams,
		   status, rules_json, published, featured,
		   blocked_at, blocked_reason, blocked_by, finalized_at
		 ) VALUES (
		   ?1, ?2, 'Giải kiểm thử T3.10', 'challenge', 'Asia/Ho_Chi_Minh',
		   ?3, ?4, ?5, ?6, 72, 1,
		   ?7, ?8, ?9, 0,
		   ?10, ?11, ?12, ?13
		 )
		 RETURNING id`,
	)
		.bind(
			slug,
			`Sự kiện ${slug}`,
			BASE_NOW - 86_400 * 5,
			BASE_NOW - 86_400 * 3,
			BASE_NOW + 86_400 * 20,
			BASE_NOW + 86_400 * 5,
			status,
			JSON.stringify(rules),
			published,
			blockedAt,
			blockedAt !== null ? "Khoá tạm thời để bảo trì dữ liệu" : null,
			blockedAt !== null ? (opts.blockedBy ?? null) : null,
			status === "finalized" ? BASE_NOW - 60 : null,
		)
		.first<{ id: number }>();

	if (!row) {
		throw new Error("Failed to seed event");
	}
	return { id: row.id, slug };
}

interface SeedActivityParams {
	activityId?: number;
	userId: number;
	eventId: number;
	sportType?: string;
	startAt: number;
	localDate?: string;
	distanceM?: number;
	distanceKm?: number;
	countedKm?: number;
	movingTimeS?: number;
	elapsedTimeS?: number;
	deviceName?: string | null;
	visibility?: "everyone" | "followers_only" | "only_me" | null;
	autoStatus?: MyActivityStatus;
	finalStatus?: MyActivityStatus;
	overrideStatus?: "valid" | "rejected" | null;
	overrideReason?: string | null;
	overrideBy?: number | null;
	reasons?: readonly string[];
	riskScore?: number;
	multiplier?: number;
	pointsKm?: number;
	deletedAt?: number | null;
	gearId?: string | null;
	polylineHash?: string | null;
	streamHash?: string | null;
	metricsJson?: string | null;
}

async function seedActivityWithResult(
	params: SeedActivityParams,
): Promise<number> {
	seq += 1;
	const activityId = params.activityId ?? 1_360_000_000 + seq;
	const distanceM = params.distanceM ?? 10_000;
	const distanceKm = params.distanceKm ?? distanceM / 1000;
	const countedKm = params.countedKm ?? distanceKm;
	const multiplier = params.multiplier ?? 1;
	const pointsKm = params.pointsKm ?? countedKm * multiplier;
	const movingTimeS = params.movingTimeS ?? 3000;
	const elapsedTimeS = params.elapsedTimeS ?? 3300;
	const autoStatus = params.autoStatus ?? "valid";
	const finalStatus = params.finalStatus ?? autoStatus;

	await env.DB.batch([
		env.DB.prepare(
			`INSERT INTO activities (
			   id, user_id, sport_type, name, distance_m, moving_time_s, elapsed_time_s,
			   start_at, start_date_local, manual, trainer, has_gps, device_name,
			   visibility, gear_id, has_heartrate, avg_hr, avg_cadence,
			   start_lat, start_lng, polyline_hash, stream_hash, metrics_json,
			   first_seen_at, fetched_at, deleted_at
			 ) VALUES (
			   ?1, ?2, ?3, 'Buổi chạy bí mật sáng sớm', ?4, ?5, ?6,
			   ?7, '2026-12-06T06:00:00Z', 0, 0, 1, ?8,
			   ?9, ?10, 1, 168.5, 178.0,
			   10.77, 106.69, ?11, ?12, ?13,
			   ?7, ?7, ?14
			 )`,
		).bind(
			activityId,
			params.userId,
			params.sportType ?? "Run",
			distanceM,
			movingTimeS,
			elapsedTimeS,
			params.startAt,
			params.deviceName !== undefined
				? params.deviceName
				: "Garmin Forerunner 265",
			params.visibility !== undefined ? params.visibility : "everyone",
			params.gearId !== undefined ? params.gearId : "b999999",
			params.polylineHash !== undefined
				? params.polylineHash
				: "poly_hash_admin_only_abc",
			params.streamHash !== undefined
				? params.streamHash
				: "stream_hash_admin_only_xyz",
			params.metricsJson !== undefined
				? params.metricsJson
				: '{"peak_speed_60s":9.1,"cadence_zero_pct":0.42}',
			params.deletedAt ?? null,
		),
		env.DB.prepare(
			`INSERT INTO activity_results (
			   event_id, activity_id, user_id, auto_status, reasons_json, risk_score,
			   override_status, override_reason, override_by, override_at,
			   final_status, local_date, distance_km, counted_km, multiplier, points_km, evaluated_at
			 ) VALUES (
			   ?1, ?2, ?3, ?4, ?5, ?6,
			   ?7, ?8, ?9, ?10,
			   ?11, ?12, ?13, ?14, ?15, ?16, ?17
			 )`,
		).bind(
			params.eventId,
			activityId,
			params.userId,
			autoStatus,
			JSON.stringify(params.reasons ?? []),
			params.riskScore ?? 65,
			params.overrideStatus ?? null,
			params.overrideReason ?? null,
			params.overrideBy ?? null,
			params.overrideStatus ? BASE_NOW - 60 : null,
			finalStatus,
			params.localDate ?? "2026-12-06",
			distanceKm,
			countedKm,
			multiplier,
			pointsKm,
			BASE_NOW - 30,
		),
	]);

	return activityId;
}

function buildTestApp(routeOptions: MeActivitiesRouteOptions = {}) {
	const app = createApp({ ...routeOptions, requestLogSink: () => {} });

	app.post("/auth/test-login/:userId", async (c) => {
		const session = await createSession(
			c.env.DB,
			Number(c.req.param("userId")),
		);
		await setSessionCookie(c, session.id);
		return c.body(null, 204);
	});

	return app;
}

async function signIn(
	app: ReturnType<typeof buildTestApp>,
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

function collectAllKeysDeep(
	value: unknown,
	out = new Set<string>(),
): Set<string> {
	if (Array.isArray(value)) {
		for (const item of value) {
			collectAllKeysDeep(item, out);
		}
		return out;
	}
	if (value !== null && typeof value === "object") {
		for (const [key, nested] of Object.entries(value)) {
			out.add(key);
			collectAllKeysDeep(nested, out);
		}
	}
	return out;
}

describe("T3.10 + §8.10 — Owner Activities API (GET /api/events/:slug/me/activities) & D1 Rate Limiter", () => {
	it("1) [BR-25] enforces auth & v2 consent (401 guest, 403 unconsented/v1), sets Cache-Control: private, no-store, and hides draft/unpublished/locked events from members (404) while allowing admins (200)", async () => {
		const app = buildTestApp({ now: () => BASE_NOW });
		const admin = await seedUser({ role: "admin" });
		const member = await seedUser({ role: "member" });
		const unconsented = await seedUser({
			consentAt: null,
			consentVersion: null,
		});
		const legacyV1 = await seedUser({
			consentAt: BASE_NOW - 5000,
			consentVersion: 1,
		});

		const publicEv = await seedEvent({ status: "running", published: 1 });
		const draftEv = await seedEvent({ status: "draft", published: 1 });
		const unpublishedEv = await seedEvent({ status: "running", published: 0 });
		const lockedEv = await seedEvent({
			status: "running",
			published: 1,
			blockedAt: BASE_NOW - 300,
			blockedBy: admin.id,
		});

		// 1a. Guest -> 401 UNAUTHENTICATED + private, no-store
		const guestRes = await app.request(
			`${ORIGIN}/api/events/${publicEv.slug}/me/activities`,
			{ method: "GET" },
			env,
		);
		expect(guestRes.status).toBe(401);
		expect(guestRes.headers.get("Cache-Control")).toBe("private, no-store");
		expect(errorResponseSchema.parse(await guestRes.json()).error.code).toBe(
			"UNAUTHENTICATED",
		);

		// 1b. Unconsented & v1 consent -> 403 CONSENT_REQUIRED (0 rate_limits rows created)
		for (const uid of [unconsented.id, legacyV1.id]) {
			const cookie = await signIn(app, uid);
			const res = await app.request(
				`${ORIGIN}/api/events/${publicEv.slug}/me/activities`,
				{ method: "GET", headers: { Cookie: cookie } },
				env,
			);
			expect(res.status).toBe(403);
			expect(res.headers.get("Cache-Control")).toBe("private, no-store");
			expect(errorResponseSchema.parse(await res.json()).error.code).toBe(
				"CONSENT_REQUIRED",
			);

			const rlRow = await env.DB.prepare(
				"SELECT COUNT(*) AS cnt FROM rate_limits WHERE user_id = ?1",
			)
				.bind(uid)
				.first<{ cnt: number }>();
			expect(rlRow?.cnt).toBe(0);
		}

		// 1c. Hidden / locked / draft / nonexistent -> 404 NOT_FOUND for member, 200 OK for admin
		const memberCookie = await signIn(app, member.id);
		const adminCookie = await signIn(app, admin.id);

		for (const slug of [
			draftEv.slug,
			unpublishedEv.slug,
			lockedEv.slug,
			"khong-ton-tai-slug-2026",
		]) {
			const res = await app.request(
				`${ORIGIN}/api/events/${slug}/me/activities`,
				{ method: "GET", headers: { Cookie: memberCookie } },
				env,
			);
			expect(res.status).toBe(404);
			expect(errorResponseSchema.parse(await res.json()).error.code).toBe(
				"NOT_FOUND",
			);
		}

		for (const hiddenEv of [draftEv, unpublishedEv, lockedEv]) {
			const res = await app.request(
				`${ORIGIN}/api/events/${hiddenEv.slug}/me/activities`,
				{ method: "GET", headers: { Cookie: adminCookie } },
				env,
			);
			expect(res.status).toBe(200);
			expect(res.headers.get("Cache-Control")).toBe("private, no-store");
			expect(myActivitiesResponseSchema.parse(await res.json())).toEqual({
				items: [],
				next_cursor: null,
			});
		}
	});

	it("2) [BR-19] [BR-25] [BR-27] returns ONLY the viewer's own non-deleted activities in the target event, and allows blocked users (user_blocks) to view their own activities", async () => {
		const app = buildTestApp({ now: () => BASE_NOW });
		const admin = await seedUser({ role: "admin" });
		const viewer = await seedUser({ role: "member" });
		const otherUser = await seedUser({ role: "member" });

		const targetEv = await seedEvent({ status: "running", published: 1 });
		const otherEv = await seedEvent({ status: "running", published: 1 });

		// Chặn viewer bằng cả bản ghi chặn riêng sự kiện lẫn chặn global (BR-19: vẫn được đọc hoạt động của chính mình)
		await env.DB.batch([
			env.DB.prepare(
				`INSERT INTO user_blocks (
				   user_id, event_id, status, reason_code, reason_public, reason_internal, blocked_by, blocked_at
				 ) VALUES (?1, ?2, 'active', 'RULE_VIOLATION', 'Đang xác minh kết quả', 'Ghi chú nội bộ mật', ?3, ?4)`,
			).bind(viewer.id, targetEv.id, admin.id, BASE_NOW - 200),
			env.DB.prepare(
				`INSERT INTO user_blocks (
				   user_id, event_id, status, reason_code, reason_public, reason_internal, blocked_by, blocked_at
				 ) VALUES (?1, NULL, 'active', 'OTHER', 'Chặn toàn CLB', 'Nội bộ global', ?2, ?3)`,
			).bind(viewer.id, admin.id, BASE_NOW - 300),
		]);

		// Hoạt động hợp lệ của chính viewer trong targetEv -> PHẢI CÓ
		const ownAct1 = await seedActivityWithResult({
			userId: viewer.id,
			eventId: targetEv.id,
			startAt: BASE_NOW - 3600,
			distanceM: 8000,
			movingTimeS: 2400,
		});
		// Hoạt động bị xoá mềm (deleted_at IS NOT NULL) của viewer trong targetEv -> KHÔNG ĐƯỢC CÓ
		await seedActivityWithResult({
			userId: viewer.id,
			eventId: targetEv.id,
			startAt: BASE_NOW - 1800,
			deletedAt: BASE_NOW - 600,
		});
		// Hoạt động của người khác trong cùng targetEv -> KHÔNG ĐƯỢC CÓ
		await seedActivityWithResult({
			userId: otherUser.id,
			eventId: targetEv.id,
			startAt: BASE_NOW - 1200,
		});
		// Hoạt động của chính viewer nhưng ở sự kiện khác (otherEv) -> KHÔNG ĐƯỢC CÓ
		await seedActivityWithResult({
			userId: viewer.id,
			eventId: otherEv.id,
			startAt: BASE_NOW - 900,
		});

		const viewerCookie = await signIn(app, viewer.id);
		const res = await app.request(
			`${ORIGIN}/api/events/${targetEv.slug}/me/activities`,
			{ method: "GET", headers: { Cookie: viewerCookie } },
			env,
		);

		expect(res.status).toBe(200);
		const body = myActivitiesResponseSchema.parse(await res.json());
		expect(body.items.map((i) => i.id)).toEqual([ownAct1]);
		expect(body.next_cursor).toBeNull();
	});

	it("3) [BR-16] [BR-26] [BR-27] [BR-32] projects exact owner-tier fields, Vietnamese reason labels (MULTIPLIER Sunday/special date, DUPLICATE_OF:<id>, OVERRIDE), override_reason, pace_basis, is_private, strava_url, and strips all admin-only fields at SQL & JSON layers", async () => {
		const customRules: Rules = {
			...DEFAULT_RULES,
			pace_basis: "elapsed_time",
			multipliers: {
				weekday: { "0": 2 },
				dates: { "2026-12-25": 1.5 },
			},
		};
		const app = buildTestApp({ now: () => BASE_NOW });
		const admin = await seedUser({ role: "admin" });
		const owner = await seedUser({ role: "member" });
		const ev = await seedEvent({
			status: "running",
			published: 1,
			rules: customRules,
		});

		// 3a. Hoạt động riêng tư (only_me) ngày đặc biệt 25/12, bị admin override từ review -> valid (BR-16, BR-32)
		const actOverridden = await seedActivityWithResult({
			activityId: 1_360_884_120,
			userId: owner.id,
			eventId: ev.id,
			sportType: "TrailRun",
			startAt: 1_798_153_200,
			localDate: "2026-12-25",
			distanceM: 14_200,
			distanceKm: 14.200000000000003,
			countedKm: 12.3456,
			movingTimeS: 4260, // 300 s/km nếu tính moving_time
			elapsedTimeS: 4516, // 318 s/km khi rules.pace_basis = "elapsed_time"
			deviceName: "Garmin Forerunner 965",
			visibility: "only_me",
			autoStatus: "review",
			overrideStatus: "valid",
			finalStatus: "valid",
			overrideReason: "Đã đối chiếu file gốc trên đồng hồ Garmin hợp lệ",
			overrideBy: admin.id,
			reasons: [
				"PACE_FASTER_THAN_HR",
				"MULTIPLIER",
				"OVERRIDE",
				"UNKNOWN_INTERNAL_CODE",
			],
			riskScore: 85,
			multiplier: 1.5000000000000002,
			pointsKm: 18.5184,
		});

		// 3b. Hoạt động Chủ nhật (2026-12-06) trùng thời gian (DUPLICATE_OF:<winner>) + distance_m = 0 -> pace_s_per_km = null
		const actDuplicate = await seedActivityWithResult({
			activityId: 1_360_884_050,
			userId: owner.id,
			eventId: ev.id,
			sportType: "Run",
			startAt: 1_796_574_600,
			localDate: "2026-12-06", // Chủ nhật
			distanceM: 0,
			distanceKm: 0,
			countedKm: 0,
			movingTimeS: 0,
			elapsedTimeS: 0,
			deviceName: null,
			visibility: "everyone",
			autoStatus: "duplicate",
			finalStatus: "duplicate",
			reasons: ["DUPLICATE_OF:1360884001", "MULTIPLIER"],
			riskScore: 40,
			multiplier: 2,
			pointsKm: 0,
		});

		const ownerCookie = await signIn(app, owner.id);

		// Warm up rate_limits bucket trước để đo chính xác số câu SQL của 1 request bình thường (count > 1)
		await app.request(
			`${ORIGIN}/api/events/${ev.slug}/me/activities`,
			{ method: "GET", headers: { Cookie: ownerCookie } },
			env,
		);

		const metrics = wrapMetricsDb(env.DB);
		const trackedEnv: Env = { ...env, DB: metrics.db };

		const res = await app.request(
			`${ORIGIN}/api/events/${ev.slug}/me/activities`,
			{ method: "GET", headers: { Cookie: ownerCookie } },
			trackedEnv,
		);
		expect(res.status).toBe(200);
		expect(res.headers.get("Cache-Control")).toBe("private, no-store");

		const rawText = await res.text();
		const rawJson: unknown = JSON.parse(rawText);

		// [BR-26] [BR-27] Kiểm tra tuyệt đối KHÔNG có trường nhạy cảm/chỉ dành cho admin ở mọi tầng JSON
		const keysInJson = collectAllKeysDeep(rawJson);
		for (const forbiddenKey of [
			"risk_score",
			"polyline_hash",
			"stream_hash",
			"metrics_json",
			"gear_id",
			"points",
			"directReview",
			"duplicateOfId",
			"strava_athlete_id",
			"avg_hr",
			"max_hr",
			"avg_cadence",
			"start_lat",
			"start_lng",
			"name",
		]) {
			expect(keysInJson.has(forbiddenKey)).toBe(false);
		}
		expect(rawText).not.toContain("poly_hash_admin_only_abc");
		expect(rawText).not.toContain("stream_hash_admin_only_xyz");
		expect(rawText).not.toContain("b999999");
		expect(rawText).not.toContain(String(owner.stravaAthleteId));

		// Kiểm tra ngay cả câu SQL đọc activity_results cũng KHÔNG SELECT cột admin-only
		const activitySelectSql =
			metrics.executions.find((e) => e.sql.includes("FROM activity_results"))
				?.sql ?? "";
		expect(activitySelectSql).toContain("FROM activity_results ar");
		for (const forbiddenCol of [
			"risk_score",
			"polyline_hash",
			"stream_hash",
			"metrics_json",
			"gear_id",
		]) {
			expect(activitySelectSql).not.toContain(forbiddenCol);
		}

		// Request steady-state (count > 1): đúng 3 truy vấn đọc + 1 truy vấn ghi rate_limits (4 câu tổng cộng, 1 dòng ghi)
		expect(metrics.executions).toHaveLength(4);
		expect(metrics.executions.reduce((s, e) => s + e.rowsWritten, 0)).toBe(1);

		const parsed: MyActivitiesResponse =
			myActivitiesResponseSchema.parse(rawJson);
		expect(parsed.next_cursor).toBeNull();
		expect(parsed.items).toEqual([
			{
				id: actOverridden,
				sport_type: "TrailRun",
				start_time: 1_798_153_200,
				local_date: "2026-12-25",
				distance_km: 14.2,
				counted_km: 12.346,
				moving_time_s: 4260,
				pace_s_per_km: 318, // 4516 / 14.2 = 318.028 -> 318 (elapsed_time)
				device_name: "Garmin Forerunner 965",
				is_private: true,
				auto_status: "review",
				final_status: "valid",
				reasons: [
					{
						code: "PACE_FASTER_THAN_HR",
						kind: "review",
						label: "Pace nhanh bất thường so với nhịp tim trung bình",
					},
					{
						code: "MULTIPLIER",
						kind: "info",
						label: "Ngày 25/12 ×1.5",
					},
					{
						code: "OVERRIDE",
						kind: "info",
						label: "Kết quả đã được BTC phê duyệt thủ công",
					},
				],
				override_reason: "Đã đối chiếu file gốc trên đồng hồ Garmin hợp lệ",
				points_km: 18.518,
				multiplier: 1.5,
				strava_url: "https://www.strava.com/activities/1360884120",
			},
			{
				id: actDuplicate,
				sport_type: "Run",
				start_time: 1_796_574_600,
				local_date: "2026-12-06",
				distance_km: 0,
				counted_km: 0,
				moving_time_s: 0,
				pace_s_per_km: null,
				device_name: null,
				is_private: false,
				auto_status: "duplicate",
				final_status: "duplicate",
				reasons: [
					{
						code: "DUPLICATE_OF:1360884001",
						kind: "duplicate",
						label: "Trùng thời gian với hoạt động #1360884001 (đã được tính)",
					},
					{
						code: "MULTIPLIER",
						kind: "info",
						label: "Chủ nhật ×2",
					},
				],
				override_reason: null,
				points_km: 0,
				multiplier: 2,
				strava_url: "https://www.strava.com/activities/1360884050",
			},
		]);
	});

	it("4) [BR-27] paginates deterministically via keyset cursor (start_at DESC, id DESC) including identical start_at tie-breaking, and rejects malformed cursors/limits with 400 VALIDATION_ERROR", async () => {
		const app = buildTestApp({ now: () => BASE_NOW });
		const runner = await seedUser({ role: "member" });
		const ev = await seedEvent({ status: "running", published: 1 });

		const sharedStartAt = 1_796_600_000;
		// 5 hoạt động trong đó 3 hoạt động trùng hệt `start_at` để kiểm tra tie-break theo `id DESC`
		const idNewest = await seedActivityWithResult({
			activityId: 1_361_000_010,
			userId: runner.id,
			eventId: ev.id,
			startAt: sharedStartAt + 300,
			distanceM: 5000,
			movingTimeS: 1500, // pace 300 s/km (moving_time default)
			elapsedTimeS: 1900,
		});
		const idTieHigh = await seedActivityWithResult({
			activityId: 1_361_000_009,
			userId: runner.id,
			eventId: ev.id,
			startAt: sharedStartAt,
		});
		const idTieMid = await seedActivityWithResult({
			activityId: 1_361_000_005,
			userId: runner.id,
			eventId: ev.id,
			startAt: sharedStartAt,
		});
		const idTieLow = await seedActivityWithResult({
			activityId: 1_361_000_002,
			userId: runner.id,
			eventId: ev.id,
			startAt: sharedStartAt,
		});
		const idOldest = await seedActivityWithResult({
			activityId: 1_361_000_001,
			userId: runner.id,
			eventId: ev.id,
			startAt: sharedStartAt - 300,
		});

		const cookie = await signIn(app, runner.id);

		// Trang 1 (limit=2, cursor="" rỗng coi như trang đầu)
		const p1Res = await app.request(
			`${ORIGIN}/api/events/${ev.slug}/me/activities?cursor=&limit=2`,
			{ method: "GET", headers: { Cookie: cookie } },
			env,
		);
		expect(p1Res.status).toBe(200);
		const p1 = myActivitiesResponseSchema.parse(await p1Res.json());
		expect(p1.items.map((x) => x.id)).toEqual([idNewest, idTieHigh]);
		expect(p1.items[0]?.pace_s_per_km).toBe(300); // moving_time default (1500 / 5)
		expect(p1.next_cursor).toBe(`${sharedStartAt}:${idTieHigh}`);

		// Trang 2 (cắt đúng giữa 3 hoạt động trùng start_at, không lặp idTieHigh và không sót idTieMid/idTieLow)
		const p2Res = await app.request(
			`${ORIGIN}/api/events/${ev.slug}/me/activities?cursor=${encodeURIComponent(p1.next_cursor ?? "")}&limit=2`,
			{ method: "GET", headers: { Cookie: cookie } },
			env,
		);
		expect(p2Res.status).toBe(200);
		const p2 = myActivitiesResponseSchema.parse(await p2Res.json());
		expect(p2.items.map((x) => x.id)).toEqual([idTieMid, idTieLow]);
		expect(p2.next_cursor).toBe(`${sharedStartAt}:${idTieLow}`);

		// Trang 3 (còn đúng 1 bản ghi cuối -> next_cursor = null)
		const p3Res = await app.request(
			`${ORIGIN}/api/events/${ev.slug}/me/activities?cursor=${encodeURIComponent(p2.next_cursor ?? "")}&limit=2`,
			{ method: "GET", headers: { Cookie: cookie } },
			env,
		);
		expect(p3Res.status).toBe(200);
		const p3 = myActivitiesResponseSchema.parse(await p3Res.json());
		expect(p3.items.map((x) => x.id)).toEqual([idOldest]);
		expect(p3.next_cursor).toBeNull();

		// Malformed cursors & invalid query params -> 400 VALIDATION_ERROR
		for (const badQuery of [
			"cursor=not-a-cursor",
			"cursor=1796574600:",
			"cursor=:1360884120",
			"cursor=1796574600:0",
			"cursor=1796574600:-5",
			"cursor=1796574600:0123",
			"cursor=-0:123",
			"cursor=01:123",
			"cursor=9007199254740993:123",
			"cursor=1796574600:9007199254740993",
			`cursor=${"1".repeat(65)}`,
			"limit=0",
			"limit=51",
			"limit=abc",
			"unexpected=1",
		]) {
			const badRes = await app.request(
				`${ORIGIN}/api/events/${ev.slug}/me/activities?${badQuery}`,
				{ method: "GET", headers: { Cookie: cookie } },
				env,
			);
			expect(badRes.status).toBe(400);
			const errBody = errorResponseSchema.parse(await badRes.json());
			expect(errBody.error.code).toBe("VALIDATION_ERROR");
		}
	});

	it("5) [BR-25] [BR-27] enforces 60 req/min/user rate limit in D1 (61st -> 429 RATE_LIMITED with Retry-After), isolates users, and resets + prunes stale buckets after +60s without touching other scopes", async () => {
		let currentNow = BASE_NOW; // windowId = 29941667, now % 60 = 25 -> retryAfterSec = 35
		const app = buildTestApp({ now: () => currentNow });

		const userA = await seedUser({ role: "member" });
		const userB = await seedUser({ role: "member" });
		const ev = await seedEvent({ status: "running", published: 1 });

		const cookieA = await signIn(app, userA.id);
		const cookieB = await signIn(app, userB.id);

		// Chèn sẵn một bucket của scope khác và một bucket có ký tự tương tự ('meXactivities') để kiểm tra ESCAPE '\\' trên '_'
		await env.DB.batch([
			env.DB.prepare(
				"INSERT INTO rate_limits (user_id, bucket, count) VALUES (?1, 'other_scope:100', 7)",
			).bind(userA.id),
			env.DB.prepare(
				"INSERT INTO rate_limits (user_id, bucket, count) VALUES (?1, 'meXactivities:100', 9)",
			).bind(userA.id),
		]);

		// 60 request trong cùng phút đầu tiên đều 200 OK
		expect(MY_ACTIVITIES_RATE_LIMIT_PER_MIN).toBe(60);
		for (let i = 1; i <= MY_ACTIVITIES_RATE_LIMIT_PER_MIN; i += 1) {
			const res = await app.request(
				`${ORIGIN}/api/events/${ev.slug}/me/activities`,
				{ method: "GET", headers: { Cookie: cookieA } },
				env,
			);
			expect(res.status).toBe(200);
		}

		// Request thứ 61 trong cùng cửa sổ phút -> 429 RATE_LIMITED + Retry-After = 35
		const limitedRes = await app.request(
			`${ORIGIN}/api/events/${ev.slug}/me/activities`,
			{ method: "GET", headers: { Cookie: cookieA } },
			env,
		);
		expect(limitedRes.status).toBe(429);
		expect(limitedRes.headers.get("Retry-After")).toBe("35");
		expect(limitedRes.headers.get("Cache-Control")).toBe("private, no-store");
		const limitedBody = errorResponseSchema.parse(await limitedRes.json());
		expect(limitedBody.error).toEqual({
			code: "RATE_LIMITED",
			message: "Rate limit exceeded; maximum 60 requests per minute",
		});

		// User B trong cùng thời điểm hoàn toàn độc lập -> 200 OK
		const userBRes = await app.request(
			`${ORIGIN}/api/events/${ev.slug}/me/activities`,
			{ method: "GET", headers: { Cookie: cookieB } },
			env,
		);
		expect(userBRes.status).toBe(200);

		// Dịch đồng hồ +60s sang cửa sổ phút kế tiếp -> User A được reset về count=1 (200 OK) và xoá sạch bucket phút cũ
		const oldBucket = `${MY_ACTIVITIES_RATE_LIMIT_SCOPE}:${Math.floor(BASE_NOW / 60)}`;
		currentNow = BASE_NOW + 60;
		const newBucket = `${MY_ACTIVITIES_RATE_LIMIT_SCOPE}:${Math.floor(currentNow / 60)}`;

		const resetRes = await app.request(
			`${ORIGIN}/api/events/${ev.slug}/me/activities`,
			{ method: "GET", headers: { Cookie: cookieA } },
			env,
		);
		expect(resetRes.status).toBe(200);

		const { results: userABuckets } = await env.DB.prepare(
			"SELECT bucket, count FROM rate_limits WHERE user_id = ?1 ORDER BY bucket ASC",
		)
			.bind(userA.id)
			.all<{ bucket: string; count: number }>();

		// Bucket phút cũ (`oldBucket`) đã bị prune; `newBucket` có count=1; `other_scope:100` và `meXactivities:100` (kiểm chứng escape `_`) còn nguyên!
		expect(userABuckets).toEqual([
			{ bucket: "meXactivities:100", count: 9 },
			{ bucket: newBucket, count: 1 },
			{ bucket: "other_scope:100", count: 7 },
		]);
		expect(userABuckets.some((b) => b.bucket === oldBucket)).toBe(false);

		// Kiểm tra trực tiếp hàm dịch vụ enforceUserRateLimit trả đủ metadata { count, remaining, retryAfterSec } & RateLimitError
		const directOk = await enforceUserRateLimit(env.DB, {
			userId: userB.id,
			scope: "unit_scope_%_test",
			maxPerMinute: 2,
			nowSec: 1_796_500_079, // 29941667 * 60 + 59 -> now % 60 = 59 -> retryAfterSec = 1
		});
		expect(directOk).toEqual({ count: 1, remaining: 1, retryAfterSec: 1 });

		await enforceUserRateLimit(env.DB, {
			userId: userB.id,
			scope: "unit_scope_%_test",
			maxPerMinute: 2,
			nowSec: 1_796_500_079,
		});

		await expect(
			enforceUserRateLimit(env.DB, {
				userId: userB.id,
				scope: "unit_scope_%_test",
				maxPerMinute: 2,
				nowSec: 1_796_500_079,
			}),
		).rejects.toBeInstanceOf(RateLimitError);

		// 429 flood must cause 0 D1 rows_written, scope with ':' throws RangeError, delayed old-window request never prunes newer bucket
		const floodMetrics = wrapMetricsDb(env.DB);
		await expect(
			enforceUserRateLimit(floodMetrics.db, {
				userId: userB.id,
				scope: "unit_scope_%_test",
				maxPerMinute: 2,
				nowSec: 1_796_500_079,
			}),
		).rejects.toBeInstanceOf(RateLimitError);
		expect(
			floodMetrics.executions.reduce((sum, e) => sum + e.rowsWritten, 0),
		).toBe(0);

		await expect(
			enforceUserRateLimit(env.DB, {
				userId: userB.id,
				scope: "bad:scope",
				maxPerMinute: 2,
				nowSec: 1_796_500_079,
			}),
		).rejects.toThrow(RangeError);

		// Delayed request from a prior minute (BASE_NOW - 120) must NOT delete `newBucket`
		await enforceUserRateLimit(env.DB, {
			userId: userA.id,
			scope: MY_ACTIVITIES_RATE_LIMIT_SCOPE,
			maxPerMinute: 60,
			nowSec: BASE_NOW - 120,
		});
		const newerStillExists = await env.DB.prepare(
			"SELECT count FROM rate_limits WHERE user_id = ?1 AND bucket = ?2",
		)
			.bind(userA.id, newBucket)
			.first<{ count: number }>();
		expect(newerStillExists?.count).toBe(1);

		// Corrupted rules_json in D1 -> 500 INTERNAL without leaking Zod issues
		await env.DB.prepare("UPDATE events SET rules_json = '{bad' WHERE id = ?1")
			.bind(ev.id)
			.run();
		const corruptRulesRes = await app.request(
			`${ORIGIN}/api/events/${ev.slug}/me/activities`,
			{ method: "GET", headers: { Cookie: cookieB } },
			env,
		);
		expect(corruptRulesRes.status).toBe(500);
		expect(
			errorResponseSchema.parse(await corruptRulesRes.json()).error,
		).toEqual({
			code: "INTERNAL",
			message: "Owner activities data is inconsistent",
		});
	});
});
