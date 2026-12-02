import { env } from "cloudflare:test";
import type { EventStatus } from "@shared/events";
import { CONSENT_VERSION, type MyActivityStatus } from "@shared/me";
import { DEFAULT_RULES } from "@shared/rules";
import { overviewSchema } from "@shared/stats";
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
	createStatsRoutes,
	getCachedOrComputeStatsOverview,
	purgeStatsOverviewCache,
	type StatsRouteOptions,
} from "../src/routes/stats";

const ORIGIN = "https://race.tenclb.vn";
// 2026-12-06 12:00:00 ICT (Chủ nhật tại Asia/Ho_Chi_Minh = 2026-12-06T05:00:00Z)
const BASE_NOW = 1_796_533_200;

let seq = 95_000_000;
function nextSeq(): number {
	seq += 1;
	return seq;
}

interface RecordedSqlExecution {
	readonly sql: string;
	readonly rowsRead: number;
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
						const meta = res.meta as { rows_read?: number } | undefined;
						executions.push({ sql, rowsRead: meta?.rows_read ?? 0 });
						return res;
					};
				}
				if (prop === "first") {
					return async (colName?: string) => {
						const res = await target.all();
						const meta = res.meta as { rows_read?: number } | undefined;
						executions.push({ sql, rowsRead: meta?.rows_read ?? 0 });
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
						const meta = r.meta as { rows_read?: number } | undefined;
						executions.push({
							sql: "[overview_batch]",
							rowsRead: meta?.rows_read ?? 0,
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

function buildTestApp(options: StatsRouteOptions = {}) {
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

	app.route("/api/stats", createStatsRoutes(options));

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
	const displayName = opts.displayName ?? `VĐV Bí Mật Không Được Lộ #${n}`;
	const row = await env.DB.prepare(
		`INSERT INTO users (
			strava_athlete_id, display_name, sex, role, status, consent_at, consent_version
		) VALUES (?1, ?2, 'M', ?3, ?4, ?5, ?6)
		RETURNING id`,
	)
		.bind(
			n,
			displayName,
			opts.role ?? "member",
			opts.status ?? "active",
			opts.consentAt !== undefined ? opts.consentAt : BASE_NOW - 1000,
			opts.consentVersion !== undefined ? opts.consentVersion : CONSENT_VERSION,
		)
		.first<{ id: number }>();
	if (!row) throw new Error("Failed to seed user");
	return { id: row.id, stravaAthleteId: n, displayName };
}

async function seedEvent(opts: {
	slug?: string;
	name?: string;
	status: EventStatus;
	published?: 0 | 1;
	blockedAt?: number | null;
}): Promise<{ id: number; slug: string; name: string }> {
	const n = nextSeq();
	const slug = opts.slug ?? `ev-t411-${n}`;
	const name = opts.name ?? `Giải chạy CLB ${slug}`;
	const row = await env.DB.prepare(
		`INSERT INTO events (
			slug, name, category, timezone,
			registration_open_at, start_at, end_at, grace_hours, has_teams,
			status, rules_json, published, featured,
			blocked_at, blocked_reason, finalized_at
		) VALUES (
			?1, ?2, 'challenge', 'Asia/Ho_Chi_Minh',
			?3, ?4, ?5, 72, 1,
			?6, ?7, ?8, 0,
			?9, ?10, ?11
		)
		RETURNING id`,
	)
		.bind(
			slug,
			name,
			BASE_NOW - 86_400 * 20,
			BASE_NOW - 86_400 * 15,
			BASE_NOW + 86_400 * 15,
			opts.status,
			JSON.stringify(DEFAULT_RULES),
			opts.published ?? 1,
			opts.blockedAt ?? null,
			opts.blockedAt ? "Khoá sự kiện kiểm thử" : null,
			opts.status === "finalized" ? BASE_NOW - 60 : null,
		)
		.first<{ id: number }>();
	if (!row) throw new Error("Failed to seed event");
	return { id: row.id, slug, name };
}

async function seedParticipationStatsAndRun(params: {
	eventId: number;
	userId: number;
	totalKm: number;
	pointsKm?: number;
	blocked?: 0 | 1;
	localDate: string;
	finalStatus?: MyActivityStatus;
	deletedAt?: number | null;
}): Promise<void> {
	const actId = 1_590_000_000 + nextSeq();
	await env.DB.batch([
		env.DB.prepare(
			`INSERT OR IGNORE INTO event_participants (event_id, user_id, joined_at)
			 VALUES (?1, ?2, ?3)`,
		).bind(params.eventId, params.userId, BASE_NOW - 86_400),
		env.DB.prepare(
			`INSERT INTO user_event_stats (
				event_id, user_id, total_km, points_km, valid_days, valid_activities, finished, blocked, updated_at
			) VALUES (?1, ?2, ?3, ?4, 1, 1, 0, ?5, ?6)
			ON CONFLICT(event_id, user_id) DO UPDATE SET
				total_km = user_event_stats.total_km + excluded.total_km,
				points_km = user_event_stats.points_km + excluded.points_km`,
		).bind(
			params.eventId,
			params.userId,
			params.finalStatus === undefined || params.finalStatus === "valid"
				? params.totalKm
				: 0,
			params.pointsKm ?? params.totalKm * 2,
			params.blocked ?? 0,
			BASE_NOW,
		),
		env.DB.prepare(
			`INSERT INTO activities (
				id, user_id, sport_type, name, distance_m, moving_time_s, elapsed_time_s,
				start_at, has_gps, first_seen_at, fetched_at, deleted_at
			) VALUES (?1, ?2, 'Run', 'Tên buổi chạy bí mật', ?3, 3000, 3100, ?4, 1, ?4, ?4, ?5)`,
		).bind(
			actId,
			params.userId,
			params.totalKm * 1000,
			BASE_NOW - 3600,
			params.deletedAt ?? null,
		),
		env.DB.prepare(
			`INSERT INTO activity_results (
				event_id, activity_id, user_id, auto_status, reasons_json, risk_score,
				final_status, local_date, distance_km, counted_km, multiplier, points_km, evaluated_at
			) VALUES (?1, ?2, ?3, ?4, '[]', 0, ?4, ?5, ?6, ?6, 2, ?7, ?8)`,
		).bind(
			params.eventId,
			actId,
			params.userId,
			params.finalStatus ?? "valid",
			params.localDate,
			params.totalKm,
			params.pointsKm ?? params.totalKm * 2,
			BASE_NOW - 1800,
		),
	]);
}

describe("T4.11 — Club Overview Dashboard API (GET /api/stats/overview)", () => {
	beforeEach(async () => {
		await env.DB.batch([
			env.DB.prepare("DELETE FROM activity_results"),
			env.DB.prepare("DELETE FROM activities"),
			env.DB.prepare("DELETE FROM user_event_stats"),
			env.DB.prepare("DELETE FROM event_participants"),
			env.DB.prepare("DELETE FROM user_blocks"),
			env.DB.prepare("DELETE FROM teams"),
			env.DB.prepare("DELETE FROM events"),
		]);
		await purgeStatsOverviewCache();
	});

	it("1) [BR-15] [BR-19] [BR-21] [BR-22] [BR-25] [BR-27] aggregates ONLY public unlocked non-draft events, excludes athlete PII/user_id, rounds real km (not multiplied points_km), marks Sundays in km_14d, and limits top_events to 6", async () => {
		const app = buildTestApp({ now: () => BASE_NOW });
		const athlete1 = await seedUser({
			displayName: "Nguyễn Bí Mật Một",
			role: "member",
		});
		const athlete2 = await seedUser({
			displayName: "Trần Bí Mật Hai",
			role: "member",
		});
		const blockedAthlete = await seedUser({
			displayName: "Lê Đã Chặn",
			role: "member",
		});
		const unconsented = await seedUser({
			consentAt: null,
			consentVersion: null,
		});

		// 7 sự kiện công khai (để kiểm tra top_events lấy tối đa 6)
		const evRunning1 = await seedEvent({ status: "running", published: 1 });
		const evRunning2 = await seedEvent({ status: "running", published: 1 });
		const evUpcoming = await seedEvent({ status: "upcoming", published: 1 });
		const evGrace = await seedEvent({ status: "grace", published: 1 });
		const evAwaitFin = await seedEvent({
			status: "awaiting_finalize",
			published: 1,
		});
		const evFinalized1 = await seedEvent({ status: "finalized", published: 1 });
		const evFinalized2 = await seedEvent({ status: "finalized", published: 1 });

		// 3 sự kiện KHÔNG được tính: draft, unpublished (published=0), locked (blocked_at != NULL)
		const evDraft = await seedEvent({ status: "draft", published: 1 });
		const evUnpublished = await seedEvent({ status: "running", published: 0 });
		const evLocked = await seedEvent({
			status: "running",
			published: 1,
			blockedAt: BASE_NOW - 600,
		});

		// Chèn dữ liệu lớn vào sự kiện nháp, ẩn, khoá -> tuyệt đối KHÔNG được cộng vào overview!
		await seedParticipationStatsAndRun({
			eventId: evDraft.id,
			userId: athlete1.id,
			totalKm: 500,
			localDate: "2026-12-06",
		});
		await seedParticipationStatsAndRun({
			eventId: evUnpublished.id,
			userId: athlete1.id,
			totalKm: 500,
			localDate: "2026-12-06",
		});
		await seedParticipationStatsAndRun({
			eventId: evLocked.id,
			userId: athlete2.id,
			totalKm: 500,
			localDate: "2026-12-06",
		});

		// Dữ liệu trên các sự kiện công khai:
		// athlete1 tham gia 2 sự kiện (evRunning1: 14.4 km Chủ nhật x2 = 28.8 points_km; evGrace: 20.3 km)
		await seedParticipationStatsAndRun({
			eventId: evRunning1.id,
			userId: athlete1.id,
			totalKm: 14.4,
			pointsKm: 28.8, // hệ số CN x2 -> overview chỉ được cộng 14.4 km thực!
			localDate: "2026-12-06", // Chủ nhật (BASE_NOW)
			finalStatus: "valid",
		});
		await seedParticipationStatsAndRun({
			eventId: evGrace.id,
			userId: athlete1.id,
			totalKm: 20.3,
			localDate: "2026-12-05", // Thứ bảy
			finalStatus: "valid",
		});
		// athlete2 tham gia evRunning1 (10.1 km hợp lệ + 1 bài review 8 km)
		await seedParticipationStatsAndRun({
			eventId: evRunning1.id,
			userId: athlete2.id,
			totalKm: 10.1,
			localDate: "2026-12-06",
			finalStatus: "valid",
		});
		await seedParticipationStatsAndRun({
			eventId: evRunning2.id,
			userId: athlete2.id,
			totalKm: 8,
			localDate: "2026-12-04",
			finalStatus: "review", // chưa hợp lệ -> không cộng vào valid_activities
		});
		// blockedAthlete bị chặn (ues.blocked = 1) -> km không được cộng vào total_km / km_14d
		await seedParticipationStatsAndRun({
			eventId: evFinalized1.id,
			userId: blockedAthlete.id,
			totalKm: 99,
			blocked: 1,
			localDate: "2026-12-06",
			finalStatus: "valid",
		});

		// Khách -> 401; chưa consent -> 403
		expect(
			(await app.request(`${ORIGIN}/api/stats/overview`, {}, env)).status,
		).toBe(401);
		const unconsentedCookie = await signIn(app, unconsented.id);
		expect(
			(
				await app.request(
					`${ORIGIN}/api/stats/overview`,
					{ headers: { Cookie: unconsentedCookie } },
					env,
				)
			).status,
		).toBe(403);

		const cookie1 = await signIn(app, athlete1.id);
		const res = await app.request(
			`${ORIGIN}/api/stats/overview`,
			{ headers: { Cookie: cookie1 } },
			env,
		);
		expect(res.status).toBe(200);
		expect(res.headers.get("Cache-Control")).toBe("private, no-store");

		const rawText = await res.text();
		const rawJson: unknown = JSON.parse(rawText);

		// Kiểm tra tuyệt đối không lộ user_id hay tên VĐV / buổi chạy
		const allKeys = collectAllKeysDeep(rawJson);
		for (const forbidden of [
			"user_id",
			"display_name",
			"avatar_url",
			"sex",
			"strava_athlete_id",
			"athlete",
		]) {
			expect(allKeys.has(forbidden)).toBe(false);
		}
		expect(rawText).not.toContain("Nguyễn Bí Mật Một");
		expect(rawText).not.toContain("Trần Bí Mật Hai");
		expect(rawText).not.toContain("Lê Đã Chặn");
		expect(rawText).not.toContain("Tên buổi chạy bí mật");
		expect(rawText).not.toContain(evDraft.slug);
		expect(rawText).not.toContain(evUnpublished.slug);
		expect(rawText).not.toContain(evLocked.slug);

		const parsed = overviewSchema.parse(rawJson);
		expect(parsed.events).toEqual({
			total: 7,
			live: 2,
			upcoming: 1,
			grace: 1,
			ended: 3, // evAwaitFin + evFinalized1 + evFinalized2
		});
		// Lượt tham gia = 5 (athlete1 ở 2 giải, athlete2 ở 2 giải, blockedAthlete ở 1 giải); VĐV duy nhất = 3
		expect(parsed.participations).toBe(5);
		expect(parsed.unique_athletes).toBe(3);
		// Tổng km thực hợp lệ = round(14.4 + 10.1 + 20.3) = round(44.8) = 45
		expect(parsed.total_km).toBe(45);
		// Tổng activity_results = 5; valid (không bị chặn) = 3 -> valid_rate = 3/5 = 0.6
		expect(parsed.activities).toBe(5);
		expect(parsed.valid_activities).toBe(3);
		expect(parsed.valid_rate).toBe(0.6);

		// 14 ngày gần nhất kết thúc ở 2026-12-06 (Chủ nhật)
		expect(parsed.km_14d).toHaveLength(14);
		const lastDay = parsed.km_14d[13];
		const prevDay = parsed.km_14d[12];
		expect(lastDay).toEqual({
			date: "2026-12-06",
			km: 25, // round(14.4 + 10.1 = 24.5) = 25
			sunday: true,
		});
		expect(prevDay).toEqual({
			date: "2026-12-05",
			km: 20, // round(20.3) = 20
			sunday: false,
		});

		// Top 6 sự kiện (từ 7 sự kiện công khai), đứng đầu là evRunning1 (round(24.5)=25) và evGrace (round(20.3)=20)
		expect(parsed.top_events).toHaveLength(6);
		expect(parsed.top_events[0]).toEqual({
			slug: evRunning1.slug,
			name: evRunning1.name,
			status: "running",
			total_km: 25,
		});
		expect(parsed.top_events[1]).toEqual({
			slug: evGrace.slug,
			name: evGrace.name,
			status: "grace",
			total_km: 20,
		});
		// Không bao giờ chứa sự kiện thứ 7 vượt quá top 6
		expect(
			parsed.top_events.every(
				(e) =>
					e.slug !== evDraft.slug &&
					e.slug !== evLocked.slug &&
					e.slug !== evUnpublished.slug,
			),
		).toBe(true);
		// Tham chiếu các sự kiện công khai còn lại để không cảnh báo biến chưa dùng
		expect([evUpcoming.id, evAwaitFin.id, evFinalized2.id].length).toBe(3);
	});

	it("2) [BR-25] caches overview for 60s via Cloudflare Cache API with fixed key (2nd call within 60s reads 0 D1 overview rows across different users, while still rejecting unauthenticated guests, and refreshes after +61s)", async () => {
		let currentNow = BASE_NOW;
		const suffix = `cache-test-${nextSeq()}`;
		await purgeStatsOverviewCache(suffix);

		const app = buildTestApp({
			now: () => currentNow,
			cacheKeySuffix: suffix,
		});

		const userA = await seedUser({ role: "member" });
		const userB = await seedUser({ role: "member" });
		const ev = await seedEvent({ status: "running", published: 1 });

		await seedParticipationStatsAndRun({
			eventId: ev.id,
			userId: userA.id,
			totalKm: 15,
			localDate: "2026-12-06",
		});

		const cookieA = await signIn(app, userA.id);
		const cookieB = await signIn(app, userB.id);

		// Lần 1 (User A): cache miss -> tính từ D1 & ghi vào caches.default
		const res1 = await app.request(
			`${ORIGIN}/api/stats/overview`,
			{ headers: { Cookie: cookieA } },
			env,
		);
		expect(res1.status).toBe(200);
		expect(overviewSchema.parse(await res1.json()).total_km).toBe(15);

		// Chèn thêm 30 km mới vào D1 ngay sau lần 1
		await seedParticipationStatsAndRun({
			eventId: ev.id,
			userId: userB.id,
			totalKm: 30,
			localDate: "2026-12-06",
		});

		// Khách gọi khi cache đã ấm -> vẫn phải bị chặn 401 UNAUTHENTICATED!
		const guestWhileWarm = await app.request(
			`${ORIGIN}/api/stats/overview`,
			{},
			env,
		);
		expect(guestWhileWarm.status).toBe(401);

		// Lần 2 sau +20s (User B khác hoàn toàn User A!): trúng cache khoá cố định -> 0 truy vấn D1 cho overview!
		currentNow = BASE_NOW + 20;
		const httpMetrics = wrapMetricsDb(env.DB);
		const trackedEnv: Env = { ...env, DB: httpMetrics.db };

		const res2 = await app.request(
			`${ORIGIN}/api/stats/overview`,
			{ headers: { Cookie: cookieB } },
			trackedEnv,
		);
		expect(res2.status).toBe(200);
		expect(overviewSchema.parse(await res2.json()).total_km).toBe(15);

		// Trên HTTP: ngoài truy vấn xác thực phiên `FROM sessions`, phần overview tốn ĐÚNG 0 truy vấn & 0 rows_read!
		const overviewExecs = httpMetrics.executions.filter(
			(e) => !e.sql.includes("FROM sessions"),
		);
		expect(overviewExecs).toHaveLength(0);

		// Kiểm tra trực tiếp tầng dịch vụ `getCachedOrComputeStatsOverview`: tổng D1 rows_read = 0 tuyệt đối!
		const directMetrics = wrapMetricsDb(env.DB);
		const cachedDirect = await getCachedOrComputeStatsOverview(
			directMetrics.db,
			{
				nowSec: currentNow,
				defaultTz: env.DEFAULT_TZ,
				cacheKeySuffix: suffix,
			},
		);
		expect(cachedDirect.total_km).toBe(15);
		expect(directMetrics.executions).toHaveLength(0);
		expect(
			directMetrics.executions.reduce((sum, e) => sum + e.rowsRead, 0),
		).toBe(0);

		// Sau +61s (vượt TTL 60s): cache hết hạn -> đọc lại D1 và phản ánh 15 + 30 = 45 km!
		currentNow = BASE_NOW + 61;
		const res3 = await app.request(
			`${ORIGIN}/api/stats/overview`,
			{ headers: { Cookie: cookieB } },
			env,
		);
		expect(res3.status).toBe(200);
		expect(overviewSchema.parse(await res3.json()).total_km).toBe(45);
	});
});
