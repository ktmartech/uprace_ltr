import { env } from "cloudflare:test";
import {
	activityAdminSchema,
	activityLogResponseSchema,
	activityMemberSchema,
	activityOwnerSchema,
	activityStreamsResponseSchema,
} from "@shared/activities";
import { errorResponseSchema } from "@shared/errors";
import type { EventStatus } from "@shared/events";
import { CONSENT_VERSION, type MyActivityStatus } from "@shared/me";
import { DEFAULT_RULES, type Rules } from "@shared/rules";
import { Hono } from "hono";
import { beforeEach, describe, expect, it } from "vitest";
import {
	createSession,
	setSessionCookie,
	type UserRole,
	type UserStatus,
} from "../src/auth/session";
import { type Env, envConfigMiddleware } from "../src/env";
import {
	type AppEnvConfig,
	appCsrf,
	appEtag,
	appRequestId,
	appSecureHeaders,
	createSafeLogger,
	handleAppError,
	handleNotFound,
} from "../src/middleware/common";
import {
	ACTIVITY_STREAMS_RATE_LIMIT_PER_MIN,
	type ActivitiesRouteOptions,
	clearStreamsMemoryCacheForTest,
	createActivitiesRoutes,
	SELECT_ACTIVITY_AUDIT_TIMELINE_SQL,
	SELECT_ACTIVITY_WEBHOOK_TIMELINE_SQL,
} from "../src/routes/activities";
import {
	CLUB_ACTIVITIES_ADMIN_SQL,
	CLUB_ACTIVITIES_MEMBER_BY_USER_SQL,
	CLUB_ACTIVITIES_MEMBER_SQL,
	CLUB_ACTIVITIES_RATE_LIMIT_PER_MIN,
	createEventActivitiesRoutes,
	type EventActivitiesRouteOptions,
} from "../src/routes/event-activities";
import {
	APP_STATE_STRAVA_RATE_LIMIT_KEY,
	setAppStateValue,
} from "../src/services/app-state";
import { prepareAuditInsert } from "../src/services/audit";
import { StravaClient } from "../src/strava/client";

const ORIGIN = "https://race.tenclb.vn";
const BASE_NOW = 1_796_500_045; // windowId = 29941667, now % 60 = 25 -> retryAfterSec = 35

let seq = 91_000_000;
function nextSeq(): number {
	seq += 1;
	return seq;
}

interface RecordedSqlExecution {
	readonly sql: string;
	readonly rowsRead: number;
	readonly rowsWritten: number;
}

function wrapMetricsDb(db: D1Database) {
	const executions: RecordedSqlExecution[] = [];

	const wrapPrepared = (
		stmt: D1PreparedStatement,
		sql: string,
	): D1PreparedStatement =>
		new Proxy(stmt, {
			get(target, prop, receiver) {
				if (prop === "bind") {
					return (...args: unknown[]) =>
						wrapPrepared(target.bind(...args), sql);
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
							sql,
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
							sql,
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

	const proxy = new Proxy(db, {
		get(target, prop, receiver) {
			if (prop === "prepare") {
				return (sql: string) => wrapPrepared(target.prepare(sql), sql);
			}
			if (prop === "batch") {
				return async (stmts: D1PreparedStatement[]) => {
					const results = await target.batch(stmts);
					for (const r of results) {
						const meta = r.meta as
							| { rows_read?: number; rows_written?: number }
							| undefined;
						executions.push({
							sql: "[batch]",
							rowsRead: meta?.rows_read ?? 0,
							rowsWritten: meta?.rows_written ?? 0,
						});
					}
					return results;
				};
			}
			const value = Reflect.get(target, prop, receiver);
			return typeof value === "function" ? value.bind(target) : value;
		},
	});

	return { db: proxy, executions };
}

function buildTestApp(
	options: EventActivitiesRouteOptions & ActivitiesRouteOptions = {},
) {
	const app = new Hono<AppEnvConfig>();
	app.use("*", appSecureHeaders);
	app.use("*", appRequestId);
	app.use(
		"*",
		createSafeLogger(() => {}),
	);
	app.use("*", envConfigMiddleware);
	app.use("/api/*", appCsrf);
	app.use("/auth/*", appCsrf);
	app.use("/api/*", appEtag);
	app.notFound(handleNotFound);
	app.onError(handleAppError);

	app.route("/api/events", createEventActivitiesRoutes(options));
	app.route("/api/activities", createActivitiesRoutes(options));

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

async function seedUser(
	opts: {
		displayName?: string;
		role?: UserRole;
		status?: UserStatus;
		consentAt?: number | null;
		consentVersion?: number | null;
	} = {},
): Promise<{ id: number; stravaAthleteId: number; displayName: string }> {
	const n = nextSeq();
	const displayName = opts.displayName ?? `Runner T4.10 #${n}`;
	const row = await env.DB.prepare(
		`INSERT INTO users (
			strava_athlete_id, display_name, avatar_url, sex, role, status, consent_at, consent_version
		) VALUES (?1, ?2, ?3, 'M', ?4, ?5, ?6, ?7)
		RETURNING id`,
	)
		.bind(
			n,
			displayName,
			`https://dgalywyr863hv.cloudfront.net/pictures/athletes/${n}.jpg`,
			opts.role ?? "member",
			opts.status ?? "active",
			opts.consentAt !== undefined ? opts.consentAt : BASE_NOW - 1000,
			opts.consentVersion !== undefined ? opts.consentVersion : CONSENT_VERSION,
		)
		.first<{ id: number }>();
	if (!row) {
		throw new Error("Failed to seed user");
	}
	return { id: row.id, stravaAthleteId: n, displayName };
}

async function seedEvent(
	opts: {
		slug?: string;
		status?: EventStatus;
		published?: 0 | 1;
		blockedAt?: number | null;
		blockedBy?: number | null;
		hasTeams?: 0 | 1;
		rules?: Rules;
	} = {},
): Promise<{ id: number; slug: string }> {
	const n = nextSeq();
	const slug = opts.slug ?? `ev-t410-${n}`;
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
			?1, ?2, 'Giải kiểm thử T4.10', 'challenge', 'Asia/Ho_Chi_Minh',
			?3, ?4, ?5, ?6, 72, ?7,
			?8, ?9, ?10, 0,
			?11, ?12, ?13, ?14
		)
		RETURNING id`,
	)
		.bind(
			slug,
			`Sự kiện ${slug}`,
			BASE_NOW - 86_400 * 10,
			BASE_NOW - 86_400 * 5,
			BASE_NOW + 86_400 * 20,
			BASE_NOW + 86_400 * 5,
			opts.hasTeams ?? 1,
			status,
			JSON.stringify(rules),
			published,
			blockedAt,
			blockedAt !== null ? "Khoá sự kiện để kiểm tra dữ liệu" : null,
			blockedAt !== null ? (opts.blockedBy ?? null) : null,
			status === "finalized" ? BASE_NOW - 60 : null,
		)
		.first<{ id: number }>();

	if (!row) {
		throw new Error("Failed to seed event");
	}
	return { id: row.id, slug };
}

async function seedTeam(eventId: number, name: string): Promise<number> {
	const row = await env.DB.prepare(
		"INSERT INTO teams (event_id, name, created_at) VALUES (?1, ?2, ?3) RETURNING id",
	)
		.bind(eventId, name, BASE_NOW - 86_400)
		.first<{ id: number }>();
	if (!row) throw new Error("Failed to seed team");
	return row.id;
}

async function seedParticipantAndStats(params: {
	eventId: number;
	userId: number;
	teamId?: number | null;
	blocked?: 0 | 1;
	totalKm?: number;
	pointsKm?: number;
}): Promise<void> {
	await env.DB.batch([
		env.DB.prepare(
			"INSERT INTO event_participants (event_id, user_id, team_id, joined_at) VALUES (?1, ?2, ?3, ?4)",
		).bind(
			params.eventId,
			params.userId,
			params.teamId ?? null,
			BASE_NOW - 7200,
		),
		env.DB.prepare(
			`INSERT INTO user_event_stats (
				event_id, user_id, team_id, total_km, points_km, valid_days, valid_activities, finished, blocked, reached_at, updated_at
			) VALUES (?1, ?2, ?3, ?4, ?5, 1, 1, 0, ?6, ?7, ?7)`,
		).bind(
			params.eventId,
			params.userId,
			params.teamId ?? null,
			params.totalKm ?? 10,
			params.pointsKm ?? 10,
			params.blocked ?? 0,
			BASE_NOW - 100,
		),
	]);
}

async function seedActivityWithResult(params: {
	activityId?: number;
	userId: number;
	eventId: number;
	name?: string | null;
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
	gearId?: string | null;
	avgHr?: number | null;
	maxHr?: number | null;
	avgCadence?: number | null;
	elevGainM?: number | null;
	splitsJson?: string | null;
	polylineHash?: string | null;
	streamHash?: string | null;
	metricsJson?: string | null;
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
	firstSeenAt?: number;
	evaluatedAt?: number;
}): Promise<number> {
	const activityId = params.activityId ?? 1_460_000_000 + nextSeq();
	const distanceM = params.distanceM ?? 10_000;
	const distanceKm = params.distanceKm ?? distanceM / 1000;
	const countedKm = params.countedKm ?? distanceKm;
	const multiplier = params.multiplier ?? 1;
	const pointsKm = params.pointsKm ?? countedKm * multiplier;
	const movingTimeS = params.movingTimeS ?? 3000;
	const elapsedTimeS = params.elapsedTimeS ?? 3240;
	const autoStatus = params.autoStatus ?? "valid";
	const finalStatus = params.finalStatus ?? autoStatus;
	const avgHr = params.avgHr !== undefined ? params.avgHr : 164.2;

	await env.DB.batch([
		env.DB.prepare(
			`INSERT INTO activities (
				id, user_id, sport_type, name, distance_m, moving_time_s, elapsed_time_s,
				start_at, start_date_local, manual, trainer, has_gps, device_name,
				splits_json, visibility, gear_id, elev_gain_m, avg_cadence,
				has_heartrate, avg_hr, max_hr,
				start_lat, start_lng, polyline_hash, stream_hash, metrics_json,
				first_seen_at, fetched_at, deleted_at
			) VALUES (
				?1, ?2, ?3, ?4, ?5, ?6, ?7,
				?8, '2026-12-06T05:30:00Z', 0, 0, 1, ?9,
				?10, ?11, ?12, ?13, ?14,
				?15, ?16, ?17,
				10.775, 106.701, ?18, ?19, ?20,
				?21, ?21, ?22
			)`,
		).bind(
			activityId,
			params.userId,
			params.sportType ?? "Run",
			params.name !== undefined
				? params.name
				: "Chạy sáng Hồ Xuân Hương bí mật",
			distanceM,
			movingTimeS,
			elapsedTimeS,
			params.startAt,
			params.deviceName !== undefined
				? params.deviceName
				: "Garmin Forerunner 965",
			params.splitsJson !== undefined
				? params.splitsJson
				: JSON.stringify([
						{ d: 1000, t: 298 },
						{ d: 1000, t: 302 },
					]),
			params.visibility !== undefined ? params.visibility : "everyone",
			params.gearId !== undefined ? params.gearId : "g888777",
			params.elevGainM !== undefined ? params.elevGainM : 42.5,
			params.avgCadence !== undefined ? params.avgCadence : 178,
			avgHr !== null ? 1 : 0,
			avgHr,
			params.maxHr !== undefined ? params.maxHr : avgHr !== null ? 182 : null,
			params.polylineHash !== undefined
				? params.polylineHash
				: "poly_hash_secret_admin_only",
			params.streamHash !== undefined
				? params.streamHash
				: "stream_hash_secret_admin_only",
			params.metricsJson !== undefined
				? params.metricsJson
				: '{"peak_speed_60s":6.4,"gps_jump_count":0}',
			params.firstSeenAt ?? params.startAt + 3600,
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
			params.riskScore ?? 35,
			params.overrideStatus ?? null,
			params.overrideReason ?? null,
			params.overrideBy ?? null,
			params.overrideStatus ? BASE_NOW - 120 : null,
			finalStatus,
			params.localDate ?? "2026-12-06",
			distanceKm,
			countedKm,
			multiplier,
			pointsKm,
			params.evaluatedAt ?? BASE_NOW - 60,
		),
	]);

	return activityId;
}

describe("T4.10 — Club Activity Log, 3-Tier Activity Detail & On-Demand Streams", () => {
	beforeEach(async () => {
		clearStreamsMemoryCacheForTest();
		await env.DB.prepare("DELETE FROM app_state WHERE key = ?1")
			.bind(APP_STATE_STRAVA_RATE_LIMIT_KEY)
			.run();
	});

	it("1) [BR-25] [BR-28] enforces auth & consent, hides draft/unpublished/locked events from members, and returns 403 ACTIVITY_LOG_OFF for members when visibility='off' while allowing admins", async () => {
		const app = buildTestApp({ now: () => BASE_NOW });
		const admin = await seedUser({ role: "admin" });
		const member = await seedUser({ role: "member" });
		const unconsented = await seedUser({
			consentAt: null,
			consentVersion: null,
		});

		const offRules: Rules = {
			...DEFAULT_RULES,
			activity_log: {
				visibility: "off",
				map_hr_cadence: "owner_and_admin",
			},
		};
		const evOff = await seedEvent({ rules: offRules });
		const evDraft = await seedEvent({ status: "draft", published: 1 });
		const evLocked = await seedEvent({
			status: "running",
			published: 1,
			blockedAt: BASE_NOW - 300,
			blockedBy: admin.id,
		});

		// Guest -> 401
		const guestRes = await app.request(
			`${ORIGIN}/api/events/${evOff.slug}/activities`,
			{ method: "GET" },
			env,
		);
		expect(guestRes.status).toBe(401);
		expect(guestRes.headers.get("Cache-Control")).toBe("private, no-store");
		expect(errorResponseSchema.parse(await guestRes.json()).error.code).toBe(
			"UNAUTHENTICATED",
		);

		// Unconsented -> 403 CONSENT_REQUIRED
		const unconsentedCookie = await signIn(app, unconsented.id);
		const unconsentedRes = await app.request(
			`${ORIGIN}/api/events/${evOff.slug}/activities`,
			{ method: "GET", headers: { Cookie: unconsentedCookie } },
			env,
		);
		expect(unconsentedRes.status).toBe(403);
		expect(
			errorResponseSchema.parse(await unconsentedRes.json()).error.code,
		).toBe("CONSENT_REQUIRED");

		const memberCookie = await signIn(app, member.id);
		const adminCookie = await signIn(app, admin.id);

		// Draft / locked -> 404 for member
		for (const slug of [evDraft.slug, evLocked.slug]) {
			const r = await app.request(
				`${ORIGIN}/api/events/${slug}/activities`,
				{ method: "GET", headers: { Cookie: memberCookie } },
				env,
			);
			expect(r.status).toBe(404);
		}

		// visibility = "off" -> 403 ACTIVITY_LOG_OFF for member, 200 OK for admin
		const memberOffRes = await app.request(
			`${ORIGIN}/api/events/${evOff.slug}/activities`,
			{ method: "GET", headers: { Cookie: memberCookie } },
			env,
		);
		expect(memberOffRes.status).toBe(403);
		expect(
			errorResponseSchema.parse(await memberOffRes.json()).error.code,
		).toBe("ACTIVITY_LOG_OFF");

		const adminOffRes = await app.request(
			`${ORIGIN}/api/events/${evOff.slug}/activities`,
			{ method: "GET", headers: { Cookie: adminCookie } },
			env,
		);
		expect(adminOffRes.status).toBe(200);
		const adminOffBody = activityLogResponseSchema.parse(
			await adminOffRes.json(),
		);
		expect(adminOffBody.tier).toBe("admin");
		expect(adminOffBody.visibility).toBe("off");
	});

	it("2) [BR-16] [BR-19] [BR-25] [BR-26] [BR-27] projects club activity log strictly by role: masks review->processing, masks only_me metrics to null, forces blocked athletes to rejected/0km, and strips all private/admin fields from member SQL & JSON", async () => {
		const app = buildTestApp({ now: () => BASE_NOW });
		const admin = await seedUser({ role: "admin" });
		const viewer = await seedUser({ role: "member" });
		const normalRunner = await seedUser({
			displayName: "Nguyễn Tất Thủy",
			role: "member",
		});
		const blockedRunner = await seedUser({
			displayName: "Đặng Minh Hoàng",
			role: "member",
		});

		const ev = await seedEvent({ status: "running", published: 1 });
		const teamFlash = await seedTeam(ev.id, "Đội Tia Chớp");
		await seedParticipantAndStats({
			eventId: ev.id,
			userId: normalRunner.id,
			teamId: teamFlash,
		});
		await seedParticipantAndStats({
			eventId: ev.id,
			userId: blockedRunner.id,
			teamId: teamFlash,
			blocked: 0, // blocked via active user_blocks row below
		});

		await env.DB.prepare(
			`INSERT INTO user_blocks (
				user_id, event_id, status, reason_code, reason_public, reason_internal, blocked_by, blocked_at
			) VALUES (?1, ?2, 'active', 'RULE_VIOLATION', 'Vi phạm nội quy', 'Ghi chú mật admin 999', ?3, ?4)`,
		)
			.bind(blockedRunner.id, ev.id, admin.id, BASE_NOW - 500)
			.run();

		// 1. Hoạt động review -> member thấy "processing", admin thấy final_status="review" + reasons + risk_score
		const actReview = await seedActivityWithResult({
			userId: normalRunner.id,
			eventId: ev.id,
			startAt: BASE_NOW - 1000,
			distanceM: 12_000,
			movingTimeS: 3600,
			autoStatus: "review",
			finalStatus: "review",
			reasons: ["SPLIT_TOO_FAST", "MULTIPLIER"],
			riskScore: 45,
			multiplier: 2,
			pointsKm: 0,
			countedKm: 0,
		});

		// 2. Hoạt động riêng tư (only_me, BR-16) -> member thấy is_private=true & toàn bộ số liệu cự ly/pace/điểm = null
		const actPrivate = await seedActivityWithResult({
			userId: normalRunner.id,
			eventId: ev.id,
			startAt: BASE_NOW - 2000,
			visibility: "only_me",
			distanceM: 10_000,
			movingTimeS: 3000,
			autoStatus: "valid",
			finalStatus: "valid",
			multiplier: 2,
			pointsKm: 20,
			countedKm: 10,
		});

		// 3. Hoạt động của VĐV bị chặn (BR-19) -> member thấy status="rejected", counted_km=0, points_km=0
		const actBlocked = await seedActivityWithResult({
			userId: blockedRunner.id,
			eventId: ev.id,
			startAt: BASE_NOW - 3000,
			distanceM: 8000,
			movingTimeS: 2400,
			autoStatus: "valid",
			finalStatus: "valid",
			multiplier: 1,
			pointsKm: 8,
			countedKm: 8,
		});

		const viewerCookie = await signIn(app, viewer.id);
		const adminCookie = await signIn(app, admin.id);

		const metrics = wrapMetricsDb(env.DB);
		const trackedEnv: Env = { ...env, DB: metrics.db };

		const memberRes = await app.request(
			`${ORIGIN}/api/events/${ev.slug}/activities`,
			{ method: "GET", headers: { Cookie: viewerCookie } },
			trackedEnv,
		);
		expect(memberRes.status).toBe(200);
		const rawMemberText = await memberRes.text();
		const rawMemberJson: unknown = JSON.parse(rawMemberText);

		// Không một trường nhạy cảm nào được xuất hiện trong JSON của member
		const memberKeys = collectAllKeysDeep(rawMemberJson);
		for (const forbidden of [
			"start_time",
			"device_name",
			"reasons",
			"risk_score",
			"name",
			"final_status",
			"override_reason",
			"polyline_hash",
			"stream_hash",
			"metrics_json",
			"gear_id",
			"strava_athlete_id",
			"avg_hr",
			"max_hr",
			"avg_cadence",
		]) {
			expect(memberKeys.has(forbidden)).toBe(false);
		}
		expect(rawMemberText).not.toContain("Chạy sáng Hồ Xuân Hương bí mật");
		expect(rawMemberText).not.toContain("Garmin Forerunner 965");
		expect(rawMemberText).not.toContain("poly_hash_secret_admin_only");
		expect(rawMemberText).not.toContain("Ghi chú mật admin 999");

		// Câu SQL đọc danh sách cho member cũng không SELECT cột nhạy cảm
		const memberSelectSql =
			metrics.executions.find((e) => e.sql.includes("FROM activity_results ar"))
				?.sql ?? "";
		for (const forbiddenCol of [
			"a.name",
			"device_name",
			"reasons_json",
			"risk_score",
			"polyline_hash",
			"stream_hash",
			"metrics_json",
			"gear_id",
		]) {
			expect(memberSelectSql).not.toContain(forbiddenCol);
		}

		const memberParsed = activityLogResponseSchema.parse(rawMemberJson);
		expect(memberParsed.tier).toBe("member");
		expect(memberParsed.items).toEqual([
			{
				id: actReview,
				user_id: normalRunner.id,
				display_name: "Nguyễn Tất Thủy",
				avatar_url: expect.any(String),
				team_id: teamFlash,
				team_name: "Đội Tia Chớp",
				local_date: "2026-12-06",
				sport_type: "Run",
				is_private: false,
				distance_km: 12,
				moving_time_s: 3600,
				pace_s_per_km: 300,
				counted_km: 0,
				multiplier: 2,
				points_km: 0,
				status: "processing",
			},
			{
				id: actPrivate,
				user_id: normalRunner.id,
				display_name: "Nguyễn Tất Thủy",
				avatar_url: expect.any(String),
				team_id: teamFlash,
				team_name: "Đội Tia Chớp",
				local_date: "2026-12-06",
				sport_type: "Run",
				is_private: true,
				distance_km: null,
				moving_time_s: null,
				pace_s_per_km: null,
				counted_km: null,
				multiplier: null,
				points_km: null,
				status: "valid",
			},
			{
				id: actBlocked,
				user_id: blockedRunner.id,
				display_name: "Đặng Minh Hoàng",
				avatar_url: expect.any(String),
				team_id: teamFlash,
				team_name: "Đội Tia Chớp",
				local_date: "2026-12-06",
				sport_type: "Run",
				is_private: false,
				distance_km: 8,
				moving_time_s: 2400,
				pace_s_per_km: 300,
				counted_km: 0,
				points_km: 0,
				multiplier: 1,
				status: "rejected",
			},
		]);

		// Admin thấy đủ start_time, name, device_name, final_status, risk_score, reasons và số liệu thật của only_me
		const adminRes = await app.request(
			`${ORIGIN}/api/events/${ev.slug}/activities`,
			{ method: "GET", headers: { Cookie: adminCookie } },
			env,
		);
		expect(adminRes.status).toBe(200);
		const adminParsed = activityLogResponseSchema.parse(await adminRes.json());
		expect(adminParsed.tier).toBe("admin");
		const adminFirst = adminParsed.items[0];
		const adminPrivate = adminParsed.items[1];
		expect(
			adminFirst && "risk_score" in adminFirst ? adminFirst : null,
		).toMatchObject({
			id: actReview,
			final_status: "review",
			status: "processing",
			risk_score: 45,
			device_name: "Garmin Forerunner 965",
			name: "Chạy sáng Hồ Xuân Hương bí mật",
		});
		expect(adminPrivate?.distance_km).toBe(10);
		expect(adminPrivate?.points_km).toBe(20);
	});

	it("3) [BR-15] [BR-25] [BR-27] supports filters (athlete, team, status, Unicode NFC q & numeric activity id), keyset cursor pagination, and hides revoked users unless event is finalized", async () => {
		const app = buildTestApp({ now: () => BASE_NOW });
		const viewer = await seedUser({ role: "member" });
		const runnerA = await seedUser({ displayName: "Đặng Thu Thủy" });
		const runnerRevoked = await seedUser({
			displayName: "VĐV Đã Rời",
			status: "revoked",
		});

		const evRunning = await seedEvent({ status: "running", published: 1 });
		const evFinalized = await seedEvent({ status: "finalized", published: 1 });
		const team1 = await seedTeam(evRunning.id, "Đội 1");
		const team2 = await seedTeam(evRunning.id, "Đội 2");

		await seedParticipantAndStats({
			eventId: evRunning.id,
			userId: runnerA.id,
			teamId: team1,
		});
		await seedParticipantAndStats({
			eventId: evRunning.id,
			userId: viewer.id,
			teamId: team2,
		});
		await seedParticipantAndStats({
			eventId: evRunning.id,
			userId: runnerRevoked.id,
			teamId: team1,
		});
		await seedParticipantAndStats({
			eventId: evFinalized.id,
			userId: runnerRevoked.id,
		});

		const sharedStart = BASE_NOW - 900;
		const actA1 = await seedActivityWithResult({
			activityId: 1_470_000_010,
			userId: runnerA.id,
			eventId: evRunning.id,
			startAt: sharedStart,
			autoStatus: "valid",
			finalStatus: "valid",
		});
		const actA2 = await seedActivityWithResult({
			activityId: 1_470_000_005,
			userId: runnerA.id,
			eventId: evRunning.id,
			startAt: sharedStart,
			autoStatus: "duplicate",
			finalStatus: "duplicate",
		});
		const actViewer = await seedActivityWithResult({
			activityId: 1_470_000_001,
			userId: viewer.id,
			eventId: evRunning.id,
			startAt: sharedStart - 300,
			autoStatus: "rejected",
			finalStatus: "rejected",
		});
		// Hoạt động bị xoá mềm & hoạt động của user đã revoked trong giải đang chạy -> bị ẩn
		await seedActivityWithResult({
			userId: runnerA.id,
			eventId: evRunning.id,
			startAt: sharedStart + 100,
			deletedAt: BASE_NOW - 10,
		});
		await seedActivityWithResult({
			userId: runnerRevoked.id,
			eventId: evRunning.id,
			startAt: sharedStart + 200,
		});
		// Giải đã finalized -> giữ kết quả của VĐV đã rời (BR-15)
		const actFinalizedRevoked = await seedActivityWithResult({
			userId: runnerRevoked.id,
			eventId: evFinalized.id,
			startAt: sharedStart,
		});

		const cookie = await signIn(app, viewer.id);

		// Phân trang cursor với tie-break id DESC
		const p1 = activityLogResponseSchema.parse(
			await (
				await app.request(
					`${ORIGIN}/api/events/${evRunning.slug}/activities?limit=2`,
					{ headers: { Cookie: cookie } },
					env,
				)
			).json(),
		);
		expect(p1.items.map((x) => x.id)).toEqual([actA1, actA2]);
		expect(p1.next_cursor).toBeTruthy();
		// BR-27 / Strava Privacy: next_cursor phải được mã hoá opaque, KHÔNG lộ start_at thô cho member
		expect(p1.next_cursor).not.toContain(String(sharedStart));
		expect(p1.next_cursor).not.toContain(String(actA2));

		const p2 = activityLogResponseSchema.parse(
			await (
				await app.request(
					`${ORIGIN}/api/events/${evRunning.slug}/activities?limit=2&cursor=${encodeURIComponent(p1.next_cursor ?? "")}`,
					{ headers: { Cookie: cookie } },
					env,
				)
			).json(),
		);
		expect(p2.items.map((x) => x.id)).toEqual([actViewer]);
		expect(p2.next_cursor).toBeNull();

		// Lọc theo team, athlete, status
		const byTeam = activityLogResponseSchema.parse(
			await (
				await app.request(
					`${ORIGIN}/api/events/${evRunning.slug}/activities?team=${team2}`,
					{ headers: { Cookie: cookie } },
					env,
				)
			).json(),
		);
		expect(byTeam.items.map((x) => x.id)).toEqual([actViewer]);

		const byAthleteStatus = activityLogResponseSchema.parse(
			await (
				await app.request(
					`${ORIGIN}/api/events/${evRunning.slug}/activities?athlete=${runnerA.id}&status=duplicate`,
					{ headers: { Cookie: cookie } },
					env,
				)
			).json(),
		);
		expect(byAthleteStatus.items.map((x) => x.id)).toEqual([actA2]);

		// Tìm kiếm q theo Unicode NFD ("đă\u0323ng thu\u0309y" -> khớp "Đặng Thu Thủy") và theo mã hoạt động số
		const nfdQuery = "đă\u0323ng thu thu\u0309y";
		const byUnicodeQ = activityLogResponseSchema.parse(
			await (
				await app.request(
					`${ORIGIN}/api/events/${evRunning.slug}/activities?q=${encodeURIComponent(nfdQuery)}`,
					{ headers: { Cookie: cookie } },
					env,
				)
			).json(),
		);
		expect(byUnicodeQ.items.map((x) => x.id)).toEqual([actA1, actA2]);

		const byNumericCode = activityLogResponseSchema.parse(
			await (
				await app.request(
					`${ORIGIN}/api/events/${evRunning.slug}/activities?q=%23${actViewer}`,
					{ headers: { Cookie: cookie } },
					env,
				)
			).json(),
		);
		expect(byNumericCode.items.map((x) => x.id)).toEqual([actViewer]);

		// Giải đã chốt giữ VĐV đã rời
		const finLog = activityLogResponseSchema.parse(
			await (
				await app.request(
					`${ORIGIN}/api/events/${evFinalized.slug}/activities`,
					{ headers: { Cookie: cookie } },
					env,
				)
			).json(),
		);
		expect(finLog.items.map((x) => x.id)).toEqual([actFinalizedRevoked]);
	});

	it("4) [BR-16] [BR-25] [BR-26] [BR-27] [BR-28] [BR-32] GET /api/activities/:id enforces 3-tier strict schemas, hides only_me with 404 for members, conditionally includes splits on full visibility, builds timeline (hiding admin name from owner), and records view_private_activity audit", async () => {
		const app = buildTestApp({ now: () => BASE_NOW });
		const adminApprover = await seedUser({
			displayName: "Admin Lê Phê Duyệt",
			role: "admin",
		});
		const adminViewer = await seedUser({
			displayName: "Admin Trần Giám Sát",
			role: "admin",
		});
		const owner = await seedUser({
			displayName: "VĐV Chính Chủ",
			role: "member",
		});
		const otherMember = await seedUser({
			displayName: "Thành Viên Khác",
			role: "member",
		});

		const evSummary = await seedEvent({
			rules: {
				...DEFAULT_RULES,
				activity_log: {
					visibility: "summary",
					map_hr_cadence: "owner_and_admin",
				},
			},
		});
		const evFull = await seedEvent({
			rules: {
				...DEFAULT_RULES,
				activity_log: {
					visibility: "full",
					map_hr_cadence: "owner_and_admin",
				},
			},
		});
		const evUnrelatedOpen = await seedEvent();

		const teamAlpha = await seedTeam(evSummary.id, "Đội Alpha");
		await seedParticipantAndStats({
			eventId: evSummary.id,
			userId: owner.id,
			teamId: teamAlpha,
		});

		const actPublic = await seedActivityWithResult({
			activityId: 1_480_000_100,
			userId: owner.id,
			eventId: evSummary.id,
			startAt: BASE_NOW - 7200,
			firstSeenAt: BASE_NOW - 7000,
			evaluatedAt: BASE_NOW - 6900,
			autoStatus: "review",
			overrideStatus: "valid",
			finalStatus: "valid",
			overrideReason: "Đã xác minh file FIT gốc hợp lệ từ đồng hồ",
			overrideBy: adminApprover.id,
			reasons: ["PACE_FASTER_THAN_HR", "OVERRIDE"],
			riskScore: 55,
		});

		// Thêm bản ghi ở evFull để kiểm tra ?event=evFull trả splits cho member
		await env.DB.prepare(
			`INSERT INTO activity_results (
				event_id, activity_id, user_id, auto_status, reasons_json, risk_score,
				final_status, local_date, distance_km, counted_km, multiplier, points_km, evaluated_at
			) VALUES (?1, ?2, ?3, 'valid', '[]', 10, 'valid', '2026-12-06', 10, 10, 1, 10, ?4)`,
		)
			.bind(evFull.id, actPublic, owner.id, BASE_NOW - 7100)
			.run();

		// Ghi webhook_events + audit_logs override_activity cho timeline
		await env.DB.batch([
			env.DB.prepare(
				`INSERT INTO webhook_events (
					object_type, object_id, aspect_type, owner_id, event_time, status, received_at
				) VALUES ('activity', ?1, 'create', ?2, ?3, 'done', ?3)`,
			).bind(actPublic, owner.stravaAthleteId, BASE_NOW - 7050),
			prepareAuditInsert(env.DB, {
				eventId: evSummary.id,
				actor: { id: adminApprover.id, role: "admin" },
				action: "override_activity",
				targetType: "activity",
				targetId: actPublic,
				reason: "Đã xác minh file FIT gốc hợp lệ từ đồng hồ",
				result: "valid",
				payload: { before: "review", after: "valid" },
				nowSec: BASE_NOW - 6800,
			}),
		]);

		// Hoạt động only_me
		const actOnlyMe = await seedActivityWithResult({
			activityId: 1_480_000_200,
			userId: owner.id,
			eventId: evSummary.id,
			startAt: BASE_NOW - 3600,
			visibility: "only_me",
		});

		// Hoạt động của chính adminViewer & hoạt động công khai không có HR/splits
		const actAdminOwn = await seedActivityWithResult({
			userId: adminViewer.id,
			eventId: evSummary.id,
			startAt: BASE_NOW - 3000,
			visibility: "only_me",
		});
		const actPublicNoPrivateFields = await seedActivityWithResult({
			userId: owner.id,
			eventId: evSummary.id,
			startAt: BASE_NOW - 2500,
			visibility: "everyone",
			avgHr: null,
			maxHr: null,
			splitsJson: null,
		});

		const memberCookie = await signIn(app, otherMember.id);
		const ownerCookie = await signIn(app, owner.id);
		const adminCookie = await signIn(app, adminViewer.id);

		// 4a. only_me -> 404 NOT_FOUND cho thành viên khác, 200 cho owner & admin
		const onlyMeMemberRes = await app.request(
			`${ORIGIN}/api/activities/${actOnlyMe}`,
			{ headers: { Cookie: memberCookie } },
			env,
		);
		expect(onlyMeMemberRes.status).toBe(404);

		// Chặn bypass sang sự kiện khác mà hoạt động không thuộc về
		const crossEventBypassRes = await app.request(
			`${ORIGIN}/api/activities/${actPublic}?event=${evUnrelatedOpen.slug}`,
			{ headers: { Cookie: memberCookie } },
			env,
		);
		expect(crossEventBypassRes.status).toBe(404);

		// 4b. Tier member với visibility="summary" -> KHÔNG có splits và mọi trường nhạy cảm
		const memberSummaryRes = await app.request(
			`${ORIGIN}/api/activities/${actPublic}?event=${evSummary.slug}`,
			{ headers: { Cookie: memberCookie } },
			env,
		);
		expect(memberSummaryRes.status).toBe(200);
		const rawMemberSummary: Record<string, unknown> =
			await memberSummaryRes.json();
		expect("splits" in rawMemberSummary).toBe(false);
		const memberSummaryKeys = collectAllKeysDeep(rawMemberSummary);
		for (const forbidden of [
			"splits",
			"laps",
			"best_efforts",
			"calories",
			"avg_watts",
			"max_pace_s_per_km",
			"avg_stride_m",
			"start_time",
			"device_name",
			"reasons",
			"override_reason",
			"avg_hr",
			"max_hr",
			"avg_cadence",
			"elev_gain_m",
			"risk_score",
			"metrics",
			"hashes",
			"gear_id",
			"strava_url",
			"timeline",
		]) {
			expect(memberSummaryKeys.has(forbidden)).toBe(false);
		}
		const parsedMember = activityMemberSchema.parse(rawMemberSummary);
		expect(parsedMember.athlete.team).toBe("Đội Alpha");
		expect(parsedMember.result?.status).toBe("valid");

		// Tier member với visibility="full" -> CÓ splits
		const memberFullRes = await app.request(
			`${ORIGIN}/api/activities/${actPublic}?event=${evFull.slug}`,
			{ headers: { Cookie: memberCookie } },
			env,
		);
		expect(memberFullRes.status).toBe(200);
		const parsedMemberFull = activityMemberSchema.parse(
			await memberFullRes.json(),
		);
		expect(parsedMemberFull.splits).toEqual([
			{ d: 1000, t: 298 },
			{ d: 1000, t: 302 },
		]);

		// 4c. Admin xem hoạt động có HR/splits của owner -> ghi đúng 1 audit view_private_activity (result='detail')
		const adminDetailRes = await app.request(
			`${ORIGIN}/api/activities/${actPublic}?event=${evSummary.slug}`,
			{ headers: { Cookie: adminCookie } },
			env,
		);
		expect(adminDetailRes.status).toBe(200);
		const parsedAdmin = activityAdminSchema.parse(await adminDetailRes.json());
		expect(parsedAdmin.risk_score).toBe(55);
		expect(parsedAdmin.hashes.polyline_hash).toBe(
			"poly_hash_secret_admin_only",
		);
		expect(parsedAdmin.timeline.map((t) => t.kind)).toEqual([
			"synced",
			"evaluated",
			"decision",
		]);
		expect(parsedAdmin.timeline[2]?.actor_display_name).toBe(
			"Admin Lê Phê Duyệt",
		);

		// Admin xem hoạt động của chính mình hoặc hoạt động không có HR/splits/only_me -> KHÔNG ghi audit
		expect(
			(
				await app.request(
					`${ORIGIN}/api/activities/${actAdminOwn}`,
					{ headers: { Cookie: adminCookie } },
					env,
				)
			).status,
		).toBe(200);
		expect(
			(
				await app.request(
					`${ORIGIN}/api/activities/${actPublicNoPrivateFields}`,
					{ headers: { Cookie: adminCookie } },
					env,
				)
			).status,
		).toBe(200);

		const { results: detailAudits } = await env.DB.prepare(
			`SELECT actor_user_id, target_id, result, payload_json
			 FROM audit_logs
			 WHERE action = 'view_private_activity' AND result = 'detail'`,
		).all<{
			actor_user_id: number;
			target_id: string;
			result: string;
			payload_json: string;
		}>();
		expect(detailAudits).toEqual([
			{
				actor_user_id: adminViewer.id,
				target_id: String(actPublic),
				result: "detail",
				payload_json: JSON.stringify({ owner_user_id: owner.id }),
			},
		]);

		// 4d. Owner xem hoạt động của mình -> KHÔNG có risk_score/hashes/metrics/gear_id, KHÔNG lộ tên admin, KHÔNG lẫn view_private_activity vào timeline
		const ownerDetailRes = await app.request(
			`${ORIGIN}/api/activities/${actPublic}?event=${evSummary.slug}`,
			{ headers: { Cookie: ownerCookie } },
			env,
		);
		expect(ownerDetailRes.status).toBe(200);
		const rawOwnerText = await ownerDetailRes.text();
		expect(rawOwnerText).not.toContain("Admin Lê Phê Duyệt");
		expect(rawOwnerText).not.toContain("Admin Trần Giám Sát");
		const rawOwnerJson: unknown = JSON.parse(rawOwnerText);
		const ownerKeys = collectAllKeysDeep(rawOwnerJson);
		for (const forbidden of [
			"risk_score",
			"metrics",
			"hashes",
			"polyline_hash",
			"stream_hash",
			"gear_id",
			"actor_display_name",
		]) {
			expect(ownerKeys.has(forbidden)).toBe(false);
		}
		const parsedOwner = activityOwnerSchema.parse(rawOwnerJson);
		expect(parsedOwner.timeline).toHaveLength(3);
		expect(parsedOwner.timeline[2]).toEqual({
			at: BASE_NOW - 6800,
			kind: "decision",
			label: "BTC phê duyệt: Hợp lệ",
			reason: "Đã xác minh file FIT gốc hợp lệ từ đồng hồ",
		});
	});

	it("5) [BR-25] [BR-27] [BR-30] GET /api/activities/:id/streams enforces owner/admin access, proxies via owner Strava token, normalizes SVG points in [0..100] without raw lat/lng, caches 5m in isolate RAM (0 D1 stream writes), audits admin even on cache hit, and returns 503 near quota / 404 when token lost", async () => {
		let currentNow = BASE_NOW;
		const stravaCalls: { url: string; auth: string }[] = [];

		// Tạo 320 điểm GPS chạy từ Nam (10.70) lên Bắc (10.80) để kiểm tra giảm mẫu <= 200 + lật trục y Bắc ở trên
		const rawLatLng: [number, number][] = [];
		const rawDist: number[] = [];
		const rawTime: number[] = [];
		const rawHr: number[] = [];
		const rawAlt: number[] = [];
		for (let i = 0; i < 320; i++) {
			rawLatLng.push([10.7 + (i / 319) * 0.1, 106.65 + (i / 319) * 0.05]);
			rawDist.push(i * 10); // tổng 3190 m (~3.19 km)
			rawTime.push(i * 3); // 300 s/km
			rawHr.push(150 + (i % 10));
			rawAlt.push(12 + (i % 5));
		}

		let mockStravaMode: "ok" | "429" | "404" = "ok";
		const stravaFetch: typeof fetch = async (input, init) => {
			const url = typeof input === "string" ? input : input.toString();
			const headers = new Headers(init?.headers);
			stravaCalls.push({
				url,
				auth: headers.get("Authorization") ?? "",
			});
			if (mockStravaMode === "429") {
				return new Response("Too Many Requests", {
					status: 429,
					headers: {
						"X-RateLimit-Limit": "200,2000",
						"X-RateLimit-Usage": "200,800",
					},
				});
			}
			if (mockStravaMode === "404") {
				return new Response("Not Found", { status: 404 });
			}
			return Response.json({
				distance: { data: rawDist },
				time: { data: rawTime },
				velocity_smooth: { data: rawDist.map(() => 3.33) },
				heartrate: { data: rawHr },
				altitude: { data: rawAlt },
				cadence: { data: rawDist.map(() => 88) },
				watts: { data: rawDist.map(() => 240) },
				grade_smooth: { data: rawDist.map((_, idx) => (idx % 3) - 1) },
				temp: { data: rawDist.map(() => 26) },
				moving: { data: rawDist.map(() => true) },
				latlng: { data: rawLatLng },
			});
		};

		const app = buildTestApp({
			now: () => currentNow,
			stravaFetch,
		});

		const owner = await seedUser({ role: "member" });
		const otherMember = await seedUser({ role: "member" });
		const admin = await seedUser({ role: "admin" });
		const ownerNoToken = await seedUser({ role: "member" });
		const ev = await seedEvent();

		const tokenSeedClient = new StravaClient({
			db: env.DB,
			clientId: env.STRAVA_CLIENT_ID,
			clientSecret: env.STRAVA_CLIENT_SECRET,
			tokenEncKey: env.TOKEN_ENC_KEY,
			now: () => currentNow,
		});
		await tokenSeedClient.storeTokens(owner.id, {
			access_token: "owner_access_token_secret_xyz",
			refresh_token: "owner_refresh_token_secret_xyz",
			expires_at: currentNow + 7200,
			scope: "read,activity:read_all",
		});

		const actId = await seedActivityWithResult({
			userId: owner.id,
			eventId: ev.id,
			startAt: currentNow - 3600,
		});
		const actId2 = await seedActivityWithResult({
			userId: owner.id,
			eventId: ev.id,
			startAt: currentNow - 1800,
		});
		const actNoToken = await seedActivityWithResult({
			userId: ownerNoToken.id,
			eventId: ev.id,
			startAt: currentNow - 1200,
		});

		const ownerCookie = await signIn(app, owner.id);
		const memberCookie = await signIn(app, otherMember.id);
		const adminCookie = await signIn(app, admin.id);

		// Member khác -> 403 FORBIDDEN (0 Strava calls)
		const forbiddenRes = await app.request(
			`${ORIGIN}/api/activities/${actId}/streams`,
			{ headers: { Cookie: memberCookie } },
			env,
		);
		expect(forbiddenRes.status).toBe(403);
		expect(stravaCalls).toHaveLength(0);

		// Owner gọi lần 1 (cache miss) -> dùng đúng token chủ hoạt động, trả track đường phố + cọc km + mẫu liên tục + HR/Pace zones, 0 ghi streams vào D1
		const metrics = wrapMetricsDb(env.DB);
		const ownerStreamRes = await app.request(
			`${ORIGIN}/api/activities/${actId}/streams`,
			{ headers: { Cookie: ownerCookie } },
			{ ...env, DB: metrics.db },
		);
		expect(ownerStreamRes.status).toBe(200);
		const rawStreamText = await ownerStreamRes.text();
		for (const exec of metrics.executions) {
			expect(exec.sql.toUpperCase()).not.toContain("UPDATE ACTIVITIES");
			expect(exec.sql.toUpperCase()).not.toContain("INSERT INTO ACTIVITIES");
		}

		expect(stravaCalls).toHaveLength(1);
		expect(stravaCalls[0]?.auth).toBe("Bearer owner_access_token_secret_xyz");
		expect(stravaCalls[0]?.url).toContain(
			`/activities/${actId}/streams?keys=distance%2Ctime%2Cvelocity_smooth%2Cheartrate%2Caltitude%2Ccadence%2Cwatts%2Cgrade_smooth%2Ctemp%2Cmoving%2Clatlng&key_by_type=true`,
		);

		const parsedStreams = activityStreamsResponseSchema.parse(
			JSON.parse(rawStreamText),
		);
		expect(parsedStreams.cached).toBe(false);
		expect(parsedStreams.track.length).toBe(320);
		expect(parsedStreams.points.length).toBe(200);
		expect(parsedStreams.km_markers.map((m) => m.km)).toEqual([1, 2, 3]);
		expect(parsedStreams.samples.length).toBe(320);
		// Run cadence 88 rpm -> chuẩn hoá 176 spm + tính sải chân & GAP (không trả hr_zones/pace_zones)
		expect(parsedStreams.samples[1]?.cadence).toBe(176);
		expect(parsedStreams.samples[1]?.watts).toBe(240);
		expect(parsedStreams.samples[1]?.temp_c).toBe(26);
		expect(parsedStreams.samples[1]?.stride_m).toBeGreaterThan(1);
		expect("hr_zones" in parsedStreams).toBe(false);
		expect("pace_zones" in parsedStreams).toBe(false);
		// Điểm đầu ở phía Nam (y lớn hơn) -> điểm cuối ở phía Bắc (y nhỏ hơn = 0)
		const startPt = parsedStreams.points[0];
		const endPt = parsedStreams.points[parsedStreams.points.length - 1];
		expect((startPt?.y ?? 0) > (endPt?.y ?? 100)).toBe(true);
		expect(parsedStreams.km_series.map((k) => k.km)).toEqual([1, 2, 3, 4]);
		expect(parsedStreams.km_series[0]?.pace_s_per_km).toBe(300);
		expect(parsedStreams.km_series[0]?.cadence).toBe(176);
		expect(parsedStreams.km_series[0]?.watts).toBe(240);

		// Admin gọi trong cửa sổ 300s -> trả từ cache isolate (cached=true, 0 Strava call mới) VÀ vẫn ghi audit view_private_activity(result='streams')!
		currentNow += 120;
		const adminCachedRes = await app.request(
			`${ORIGIN}/api/activities/${actId}/streams`,
			{ headers: { Cookie: adminCookie } },
			env,
		);
		expect(adminCachedRes.status).toBe(200);
		const adminCachedBody = activityStreamsResponseSchema.parse(
			await adminCachedRes.json(),
		);
		expect(adminCachedBody.cached).toBe(true);
		expect(stravaCalls).toHaveLength(1);

		// Sau 300s (TTL hết hạn) -> Admin gọi lại (cache miss) -> gọi Strava + thêm 1 audit nữa
		currentNow += 200;
		const adminFreshRes = await app.request(
			`${ORIGIN}/api/activities/${actId}/streams`,
			{ headers: { Cookie: adminCookie } },
			env,
		);
		expect(adminFreshRes.status).toBe(200);
		expect(
			activityStreamsResponseSchema.parse(await adminFreshRes.json()).cached,
		).toBe(false);
		expect(stravaCalls).toHaveLength(2);

		const { results: streamAudits } = await env.DB.prepare(
			`SELECT actor_user_id, result FROM audit_logs
			 WHERE action = 'view_private_activity' AND target_id = ?1 AND result = 'streams'`,
		)
			.bind(String(actId))
			.all<{ actor_user_id: number; result: string }>();
		expect(streamAudits).toHaveLength(2);

		// Chủ mất token (StravaReauthRequiredError) -> 404 NOT_FOUND
		const lostTokenRes = await app.request(
			`${ORIGIN}/api/activities/${actNoToken}/streams`,
			{ headers: { Cookie: adminCookie } },
			env,
		);
		expect(lostTokenRes.status).toBe(404);

		// Strava 429 -> 503 UPSTREAM_ERROR
		mockStravaMode = "429";
		const rateLimitedUpstreamRes = await app.request(
			`${ORIGIN}/api/activities/${actId2}/streams`,
			{ headers: { Cookie: ownerCookie } },
			env,
		);
		expect(rateLimitedUpstreamRes.status).toBe(503);
		expect(
			errorResponseSchema.parse(await rateLimitedUpstreamRes.json()).error.code,
		).toBe("UPSTREAM_ERROR");

		// app_state báo gần quota (>= 80%) -> chặn ngay trước khi gọi Strava với 503 UPSTREAM_ERROR
		mockStravaMode = "ok";
		const callsBeforeNearQuota = stravaCalls.length;
		await setAppStateValue(
			env.DB,
			APP_STATE_STRAVA_RATE_LIMIT_KEY,
			{ limit_15m: 200, usage_15m: 165, limit_daily: 2000, usage_daily: 400 },
			currentNow,
		);
		const nearQuotaRes = await app.request(
			`${ORIGIN}/api/activities/${actId2}/streams`,
			{ headers: { Cookie: ownerCookie } },
			env,
		);
		expect(nearQuotaRes.status).toBe(503);
		expect(stravaCalls).toHaveLength(callsBeforeNearQuota);
	});

	it("6) [BR-25] [BR-27] enforces 60/min club activities rate limit, 10/min streams rate limit (with Retry-After), and confirms 0 full table scans via EXPLAIN QUERY PLAN", async () => {
		const app = buildTestApp({
			now: () => BASE_NOW,
			stravaFetch: async () =>
				Response.json({
					distance: { data: [0, 1000] },
					time: { data: [0, 300] },
					latlng: {
						data: [
							[10.77, 106.69],
							[10.78, 106.7],
						],
					},
				}),
		});

		const runner = await seedUser({ role: "member" });
		const ev = await seedEvent();
		const actId = await seedActivityWithResult({
			userId: runner.id,
			eventId: ev.id,
			startAt: BASE_NOW - 600,
		});

		const tokenSeedClient = new StravaClient({
			db: env.DB,
			clientId: env.STRAVA_CLIENT_ID,
			clientSecret: env.STRAVA_CLIENT_SECRET,
			tokenEncKey: env.TOKEN_ENC_KEY,
			now: () => BASE_NOW,
		});
		await tokenSeedClient.storeTokens(runner.id, {
			access_token: "rl_test_access_token",
			refresh_token: "rl_test_refresh_token",
			expires_at: BASE_NOW + 7200,
			scope: "read,activity:read_all",
		});

		const cookie = await signIn(app, runner.id);

		// 60 req/phút trên nhật ký CLB -> lần 61 trả 429 + Retry-After = 35
		expect(CLUB_ACTIVITIES_RATE_LIMIT_PER_MIN).toBe(60);
		for (let i = 1; i <= CLUB_ACTIVITIES_RATE_LIMIT_PER_MIN; i++) {
			const r = await app.request(
				`${ORIGIN}/api/events/${ev.slug}/activities`,
				{ headers: { Cookie: cookie } },
				env,
			);
			expect(r.status).toBe(200);
		}
		const rl61 = await app.request(
			`${ORIGIN}/api/events/${ev.slug}/activities`,
			{ headers: { Cookie: cookie } },
			env,
		);
		expect(rl61.status).toBe(429);
		expect(rl61.headers.get("Retry-After")).toBe("35");

		// 10 req/phút trên streams (scope độc lập với club_activities!) -> lần 11 trả 429 + Retry-After = 35
		expect(ACTIVITY_STREAMS_RATE_LIMIT_PER_MIN).toBe(10);
		for (let i = 1; i <= ACTIVITY_STREAMS_RATE_LIMIT_PER_MIN; i++) {
			const r = await app.request(
				`${ORIGIN}/api/activities/${actId}/streams`,
				{ headers: { Cookie: cookie } },
				env,
			);
			expect(r.status).toBe(200);
		}
		const rl11 = await app.request(
			`${ORIGIN}/api/activities/${actId}/streams`,
			{ headers: { Cookie: cookie } },
			env,
		);
		expect(rl11.status).toBe(429);
		expect(rl11.headers.get("Retry-After")).toBe("35");

		// EXPLAIN QUERY PLAN: khẳng định dùng index, KHÔNG có bất kỳ SCAN bảng nào!
		const queriesToVerify: { name: string; sql: string; binds: unknown[] }[] = [
			{
				name: "CLUB_ACTIVITIES_MEMBER_SQL",
				sql: CLUB_ACTIVITIES_MEMBER_SQL,
				binds: [
					ev.id,
					0,
					BASE_NOW,
					null,
					null,
					null,
					0,
					null,
					null,
					null,
					null,
					25,
					1,
				],
			},
			{
				name: "CLUB_ACTIVITIES_ADMIN_SQL",
				sql: CLUB_ACTIVITIES_ADMIN_SQL,
				binds: [
					ev.id,
					0,
					BASE_NOW,
					null,
					null,
					null,
					0,
					null,
					null,
					null,
					null,
					25,
					1,
				],
			},
			{
				name: "CLUB_ACTIVITIES_MEMBER_BY_USER_SQL",
				sql: CLUB_ACTIVITIES_MEMBER_BY_USER_SQL,
				binds: [
					ev.id,
					0,
					BASE_NOW,
					runner.id,
					null,
					null,
					0,
					null,
					null,
					null,
					null,
					25,
					1,
				],
			},
			{
				name: "SELECT_ACTIVITY_WEBHOOK_TIMELINE_SQL",
				sql: SELECT_ACTIVITY_WEBHOOK_TIMELINE_SQL,
				binds: [actId],
			},
			{
				name: "SELECT_ACTIVITY_AUDIT_TIMELINE_SQL",
				sql: SELECT_ACTIVITY_AUDIT_TIMELINE_SQL,
				binds: [String(actId), ev.id],
			},
		];

		for (const q of queriesToVerify) {
			const { results: planRows } = await env.DB.prepare(
				`EXPLAIN QUERY PLAN ${q.sql}`,
			)
				.bind(...q.binds)
				.all<{ detail: string }>();
			const planDetails = planRows.map((r) => r.detail).join(" | ");
			expect(planDetails, `${q.name}: ${planDetails}`).toContain("SEARCH");
			expect(planDetails, `${q.name}: ${planDetails}`).not.toMatch(/\bSCAN\b/);
		}
	});
});
