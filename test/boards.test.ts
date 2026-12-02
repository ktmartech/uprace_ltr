import {
	createExecutionContext,
	env,
	runDurableObjectAlarm,
	runInDurableObject,
	waitOnExecutionContext,
} from "cloudflare:test";
import { adminEventDetailSchema } from "@shared/admin";
import { errorResponseSchema } from "@shared/errors";
import type { EventStatus } from "@shared/events";
import {
	eventBoardsResponseSchema,
	leaderboardResponseSchema,
} from "@shared/leaderboard";
import { CONSENT_VERSION } from "@shared/me";
import { DEFAULT_RULES, type Rules } from "@shared/rules";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
	createSession,
	setSessionCookie,
	type UserRole,
	type UserStatus,
} from "../src/auth/session";
import {
	getLeaderboardRoomStub,
	type LeaderboardRoom,
} from "../src/do/leaderboard-room";
import type { Env } from "../src/env";
import { type AppOptions, createApp } from "../src/index";
import { createAdminRoutes } from "../src/routes/admin";
import { boardsPutResponseSchema } from "../src/routes/admin/boards";
import { createAdminEventsRoutes } from "../src/routes/admin/events";
import { createBoardsPublicRoutes } from "../src/routes/boards-public";

const ORIGIN = "https://race.tenclb.vn";
const BASE_NOW = 1_797_357_600; // 2026-12-16 01:00:00 ICT
const START_AT = 1_796_058_000; // 2026-12-01 00:00:00 ICT
const END_AT = 1_798_736_399; // 2026-12-31 23:59:59 ICT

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
	"rules_json",
	"blocked_reason",
] as const;

let seq = 91_000_000 + Math.floor(Math.random() * 100_000);
function nextSeq(): number {
	seq += 1;
	return seq;
}

const activeRoomStubs = new Set<DurableObjectStub<LeaderboardRoom>>();

function trackRoomStub(eventId: number): DurableObjectStub<LeaderboardRoom> {
	if (!env.LEADERBOARD) {
		throw new Error("Expected LEADERBOARD binding in test environment");
	}
	const stub = getLeaderboardRoomStub(
		env.LEADERBOARD as DurableObjectNamespace<LeaderboardRoom>,
		eventId,
	);
	activeRoomStubs.add(stub);
	return stub;
}

afterEach(async () => {
	vi.restoreAllMocks();
	for (const stub of activeRoomStubs) {
		try {
			await runInDurableObject(stub, async (_instance, state) => {
				await state.storage.deleteAlarm();
				for (const ws of state.getWebSockets()) {
					try {
						ws.close(1000, "cleanup");
					} catch {
						// Ignore closed socket
					}
				}
			});
		} catch {
			// Ignore uninstantiated room
		}
	}
	activeRoomStubs.clear();
});

interface DbTelemetry {
	readonly preparedSqls: string[];
	rowsRead: number;
}

function wrapTelemetryDb(db: D1Database): {
	db: D1Database;
	stats: DbTelemetry;
} {
	const stats: DbTelemetry = {
		preparedSqls: [],
		rowsRead: 0,
	};

	const recordMeta = (res: unknown) => {
		if (!res || typeof res !== "object" || !("meta" in res)) return;
		const meta = (res as { meta?: { rows_read?: number } }).meta;
		if (typeof meta?.rows_read === "number") {
			stats.rowsRead += meta.rows_read;
		}
	};

	const wrapStmt = (stmt: D1PreparedStatement): D1PreparedStatement =>
		new Proxy(stmt, {
			get(target, prop, receiver) {
				if (prop === "bind") {
					return (...args: unknown[]) => wrapStmt(target.bind(...args));
				}
				if (prop === "all") {
					return async (...args: unknown[]) => {
						const out = await (
							target.all as (...a: unknown[]) => Promise<D1Result>
						)(...args);
						recordMeta(out);
						return out;
					};
				}
				if (prop === "run") {
					return async (...args: unknown[]) => {
						const out = await (
							target.run as (...a: unknown[]) => Promise<D1Result>
						)(...args);
						recordMeta(out);
						return out;
					};
				}
				if (prop === "first") {
					return async (...args: unknown[]) => {
						const out = await (
							target.first as (...a: unknown[]) => Promise<unknown>
						)(...args);
						if (out !== null && out !== undefined) {
							stats.rowsRead += 1;
						}
						return out;
					};
				}
				const value = Reflect.get(target, prop, receiver);
				return typeof value === "function" ? value.bind(target) : value;
			},
		});

	const proxy = new Proxy(db, {
		get(target, prop, receiver) {
			if (prop === "prepare") {
				return (sql: string) => {
					stats.preparedSqls.push(sql);
					return wrapStmt(target.prepare(sql));
				};
			}
			if (prop === "batch") {
				return async (stmts: D1PreparedStatement[]) => {
					const results = await target.batch(stmts);
					for (const r of results) {
						recordMeta(r);
					}
					return results;
				};
			}
			const value = Reflect.get(target, prop, receiver);
			return typeof value === "function" ? value.bind(target) : value;
		},
	});

	return { db: proxy, stats };
}

function buildTestApp(options: AppOptions = {}) {
	const mergedOptions = {
		now: () => BASE_NOW,
		requestLogSink: () => {},
		...options,
	};
	const app = createApp(mergedOptions);
	app.route(
		"/api/events",
		createBoardsPublicRoutes({ now: mergedOptions.now }),
	);

	const admin = createAdminRoutes({
		now: mergedOptions.now,
		logSink: mergedOptions.logSink,
	});
	admin.route(
		"/events",
		createAdminEventsRoutes({
			now: mergedOptions.now,
			logSink: mergedOptions.logSink,
		}),
	);
	app.route("/api/admin", admin);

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
	customEnv: Env = env,
): Promise<Response> {
	const ctx = createExecutionContext();
	const res = await app.fetch(
		new Request(`${ORIGIN}${path}`, init),
		customEnv,
		ctx,
	);
	await waitOnExecutionContext(ctx);
	return res;
}

async function loginCookieFor(
	app: ReturnType<typeof buildTestApp>,
	userId: number,
): Promise<string> {
	const res = await execFetch(app, `/auth/test-login/${userId}`, {
		method: "POST",
		headers: { Origin: ORIGIN },
	});
	expect(res.status).toBe(204);
	const setCookie = res.headers.get("set-cookie");
	if (!setCookie) {
		throw new Error("Expected Set-Cookie header");
	}
	return setCookie.split(";")[0] ?? "";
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
		displayName?: string;
		sex?: "M" | "F" | null;
		role?: UserRole;
		status?: UserStatus;
		consentVersion?: number | null;
	} = {},
): Promise<number> {
	const n = nextSeq();
	const consentVersion =
		opts.consentVersion === undefined ? CONSENT_VERSION : opts.consentVersion;
	const consentAt = consentVersion !== null ? BASE_NOW - 3600 : null;
	const row = await env.DB.prepare(
		`INSERT INTO users (
			strava_athlete_id, display_name, avatar_url, sex, role, status, consent_at, consent_version
		) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
		RETURNING id`,
	)
		.bind(
			n,
			opts.displayName ?? `VĐV #${n}`,
			null,
			opts.sex === undefined ? "M" : opts.sex,
			opts.role ?? "member",
			opts.status ?? "active",
			consentAt,
			consentVersion,
		)
		.first<{ id: number }>();
	if (!row) throw new Error("Failed to seed user");
	return row.id;
}

async function seedEvent(
	opts: {
		slug?: string;
		status?: EventStatus;
		published?: 0 | 1;
		startAt?: number;
		endAt?: number;
		hasTeams?: 0 | 1;
		blockedAt?: number | null;
		rules?: Partial<Rules>;
	} = {},
): Promise<{ id: number; slug: string }> {
	const n = nextSeq();
	const slug = opts.slug ?? `ev-boards-${n}`;
	const status = opts.status ?? "running";
	const startAt = opts.startAt ?? START_AT;
	const endAt = opts.endAt ?? END_AT;
	const rulesJson = JSON.stringify({
		...structuredClone(DEFAULT_RULES),
		...opts.rules,
	});

	const row = await env.DB.prepare(
		`INSERT INTO events (
			slug, name, category, timezone, registration_open_at, start_at, end_at,
			grace_hours, has_teams, status, rules_json, published, blocked_at, blocked_reason
		) VALUES (?1, ?2, 'challenge', 'Asia/Ho_Chi_Minh', ?3, ?4, ?5, 72, ?6, ?7, ?8, ?9, ?10, ?11)
		RETURNING id`,
	)
		.bind(
			slug,
			`Giải ${slug}`,
			startAt - 86_400,
			startAt,
			endAt,
			opts.hasTeams ?? 0,
			status,
			rulesJson,
			opts.published ?? 1,
			opts.blockedAt ?? null,
			opts.blockedAt ? "Đang khoá kiểm thử" : null,
		)
		.first<{ id: number }>();
	if (!row) throw new Error("Failed to seed event");
	return { id: row.id, slug };
}

async function seedParticipantStats(params: {
	eventId: number;
	userId: number;
	teamId?: number | null;
	pointsKm: number;
	totalKm: number;
	validDays: number;
	finished?: boolean;
	reachedAt?: number | null;
}): Promise<void> {
	await env.DB.batch([
		env.DB.prepare(
			"INSERT INTO event_participants (event_id, user_id, team_id, joined_at) VALUES (?1, ?2, ?3, ?4)",
		).bind(params.eventId, params.userId, params.teamId ?? null, START_AT),
		env.DB.prepare(
			`INSERT INTO user_event_stats (
				event_id, user_id, team_id, total_km, points_km,
				valid_days, valid_activities, finished, blocked, reached_at, updated_at
			) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, 0, ?9, ?10)`,
		).bind(
			params.eventId,
			params.userId,
			params.teamId ?? null,
			params.totalKm,
			params.pointsKm,
			params.validDays,
			Math.max(params.validDays, 1),
			params.finished ? 1 : 0,
			params.reachedAt ?? START_AT + 600,
			BASE_NOW,
		),
	]);
}

describe("T4.4 — Event Competition Boards (event_boards, PUT /:id/boards, GET /:slug/boards, ?board=)", () => {
	it("[BR-25] enforces auth, consent, Cache-Control, and visibility on GET /:slug/boards & RBAC on PUT /:id/boards", async () => {
		const app = buildTestApp();
		const adminId = await seedUser({ role: "admin" });
		const memberId = await seedUser({ role: "member" });
		const noConsentId = await seedUser({
			role: "member",
			consentVersion: null,
		});

		const pubEvent = await seedEvent({ status: "running", published: 1 });
		const draftEvent = await seedEvent({ status: "draft", published: 0 });
		const lockedEvent = await seedEvent({
			status: "running",
			published: 1,
			blockedAt: BASE_NOW - 100,
		});

		const adminCookie = await loginCookieFor(app, adminId);
		const memberCookie = await loginCookieFor(app, memberId);
		const noConsentCookie = await loginCookieFor(app, noConsentId);

		// Guest -> 401 on public boards & admin PUT boards
		const guestBoardsRes = await execFetch(
			app,
			`/api/events/${pubEvent.slug}/boards`,
		);
		expect(guestBoardsRes.status).toBe(401);
		expect(guestBoardsRes.headers.get("cache-control")).toBe(
			"private, no-store",
		);

		const guestPutRes = await execFetch(
			app,
			`/api/admin/events/${pubEvent.id}/boards`,
			{
				method: "PUT",
				headers: { Origin: ORIGIN, "Content-Type": "application/json" },
				body: JSON.stringify({
					boards: [{ name: "Bảng chung", format: "open", sex_filter: "all" }],
				}),
			},
		);
		expect(guestPutRes.status).toBe(401);

		// Member without consent -> 403 CONSENT_REQUIRED on GET /:slug/boards
		const noConsentRes = await execFetch(
			app,
			`/api/events/${pubEvent.slug}/boards`,
			{ headers: { Cookie: noConsentCookie } },
		);
		expect(noConsentRes.status).toBe(403);
		expect(
			errorResponseSchema.parse(await noConsentRes.json()).error.code,
		).toBe("CONSENT_REQUIRED");

		// Member -> 403 FORBIDDEN on PUT /api/admin/events/:id/boards
		const memberPutRes = await execFetch(
			app,
			`/api/admin/events/${pubEvent.id}/boards`,
			{
				method: "PUT",
				headers: {
					Origin: ORIGIN,
					Cookie: memberCookie,
					"Content-Type": "application/json",
				},
				body: JSON.stringify({
					boards: [{ name: "Bảng chung", format: "open", sex_filter: "all" }],
				}),
			},
		);
		expect(memberPutRes.status).toBe(403);

		// Draft/locked -> 404 for member, 200 for admin
		for (const hiddenEv of [draftEvent, lockedEvent]) {
			const mRes = await execFetch(app, `/api/events/${hiddenEv.slug}/boards`, {
				headers: { Cookie: memberCookie },
			});
			expect(mRes.status).toBe(404);

			const aRes = await execFetch(app, `/api/events/${hiddenEv.slug}/boards`, {
				headers: { Cookie: adminCookie },
			});
			expect(aRes.status).toBe(200);
		}
	});

	it("[BR-33][BR-34] validates board & team invariants, preserves board/team IDs on update, and records update_boards audit", async () => {
		const app = buildTestApp();
		const adminId = await seedUser({ role: "admin" });
		const captainId = await seedUser({
			displayName: "Đội Trưởng Minh",
			sex: "M",
		});
		const adminCookie = await loginCookieFor(app, adminId);

		// Create event via POST /api/admin/events -> must auto-create 1 default open board (BR-33)
		const createRes = await execFetch(app, "/api/admin/events", {
			method: "POST",
			headers: {
				Origin: ORIGIN,
				Cookie: adminCookie,
				"Content-Type": "application/json",
			},
			body: JSON.stringify({
				name: "Giải Mùa Đông Đà Lạt",
				start_date: "2026-12-20",
				end_date: "2026-12-30",
				rules: DEFAULT_RULES,
			}),
		});
		expect(createRes.status).toBe(201);
		const created = adminEventDetailSchema.parse(await createRes.json());
		expect(created.boards).toHaveLength(1);
		expect(created.boards[0]).toMatchObject({
			slug: "bang-chung",
			name: "Bảng chung toàn CLB",
			format: "open",
			sex_filter: "all",
			goal_km: null,
			goal_days: null,
			sort_order: 0,
		});
		const defaultBoardId = created.boards[0]?.id ?? 0;

		// BR-33: reject empty boards []
		const emptyRes = await execFetch(
			app,
			`/api/admin/events/${created.id}/boards`,
			{
				method: "PUT",
				headers: {
					Origin: ORIGIN,
					Cookie: adminCookie,
					"Content-Type": "application/json",
				},
				body: JSON.stringify({ boards: [], teams: [] }),
			},
		);
		expect(emptyRes.status).toBe(400);
		expect(errorResponseSchema.parse(await emptyRes.json()).error.code).toBe(
			"VALIDATION_ERROR",
		);

		// BR-33: reject duplicate board names (case-insensitive Vietnamese)
		const dupNameRes = await execFetch(
			app,
			`/api/admin/events/${created.id}/boards`,
			{
				method: "PUT",
				headers: {
					Origin: ORIGIN,
					Cookie: adminCookie,
					"Content-Type": "application/json",
				},
				body: JSON.stringify({
					boards: [
						{ name: "Bảng Đua Nam", format: "individual", sex_filter: "M" },
						{ name: "bảng đua nam", format: "individual", sex_filter: "F" },
					],
				}),
			},
		);
		expect(dupNameRes.status).toBe(400);

		// BR-34: team board requires sex_filter = 'all', positive goal_km, and >= 2 unique teams
		for (const invalidTeamPayload of [
			{
				boards: [
					{
						name: "Đồng Đội Lỗi Sex",
						format: "team",
						sex_filter: "M",
						goal_km: 800,
					},
				],
				teams: [{ name: "Đội 1" }, { name: "Đội 2" }],
			},
			{
				boards: [
					{
						name: "Đồng Đội Thiếu Km",
						format: "team",
						sex_filter: "all",
						goal_km: null,
					},
				],
				teams: [{ name: "Đội 1" }, { name: "Đội 2" }],
			},
			{
				boards: [
					{
						name: "Đồng Đội 1 Đội",
						format: "team",
						sex_filter: "all",
						goal_km: 800,
					},
				],
				teams: [{ name: "Đội Duy Nhất" }],
			},
			{
				boards: [
					{
						name: "Đồng Đội Trùng Tên",
						format: "team",
						sex_filter: "all",
						goal_km: 800,
					},
				],
				teams: [{ name: "Đội Ánh Sáng" }, { name: "đội ánh sáng" }],
			},
		]) {
			const badRes = await execFetch(
				app,
				`/api/admin/events/${created.id}/boards`,
				{
					method: "PUT",
					headers: {
						Origin: ORIGIN,
						Cookie: adminCookie,
						"Content-Type": "application/json",
					},
					body: JSON.stringify(invalidTeamPayload),
				},
			);
			expect(badRes.status).toBe(400);
		}

		// Valid PUT: keep 'bang-chung' slug -> preserves defaultBoardId, add Nam/Nữ/Team boards + 2 teams
		const putRes1 = await execFetch(
			app,
			`/api/admin/events/${created.id}/boards`,
			{
				method: "PUT",
				headers: {
					Origin: ORIGIN,
					Cookie: adminCookie,
					"Content-Type": "application/json",
				},
				body: JSON.stringify({
					boards: [
						{
							slug: "nam",
							name: "VĐV Nam",
							format: "individual",
							sex_filter: "M",
							goal_km: null,
							goal_days: null,
						},
						{
							slug: "nu",
							name: "VĐV Nữ",
							format: "individual",
							sex_filter: "F",
							goal_km: 50,
							goal_days: 10,
						},
						{
							name: "Đồng đội CLB",
							format: "team",
							sex_filter: "all",
							goal_km: 800,
						},
						{
							slug: "bang-chung",
							name: "Bảng chung mở rộng",
							format: "open",
							sex_filter: "all",
						},
					],
					teams: [
						{ name: "Đội Bình Minh", captain_user_id: captainId },
						{ name: "Đội Hoàng Hôn" },
					],
				}),
			},
		);
		expect(putRes1.status).toBe(200);
		const putBody1 = boardsPutResponseSchema.parse(await putRes1.json());
		expect(putBody1.has_teams).toBe(true);
		expect(putBody1.boards).toHaveLength(4);
		expect(putBody1.boards[2]?.slug).toBe("dong-doi-clb");
		// Preserved ID on matching slug 'bang-chung'
		const keptGeneral = putBody1.boards.find((b) => b.slug === "bang-chung");
		expect(keptGeneral?.id).toBe(defaultBoardId);
		expect(keptGeneral?.sort_order).toBe(3);

		const team1Id = putBody1.teams[0]?.id ?? 0;
		const team2Id = putBody1.teams[1]?.id ?? 0;
		expect(putBody1.teams[0]?.captain_display_name).toBe("Đội Trưởng Minh");

		// Swap board names & rename team1 by id in a single PUT -> no UNIQUE constraint collision, IDs preserved!
		const putRes2 = await execFetch(
			app,
			`/api/admin/events/${created.id}/boards`,
			{
				method: "PUT",
				headers: {
					Origin: ORIGIN,
					Cookie: adminCookie,
					"Content-Type": "application/json",
				},
				body: JSON.stringify({
					boards: [
						{
							slug: "nam",
							name: "VĐV Nữ",
							format: "individual",
							sex_filter: "M",
						},
						{
							slug: "nu",
							name: "VĐV Nam",
							format: "individual",
							sex_filter: "F",
							goal_km: 50,
							goal_days: 10,
						},
						{
							slug: "dong-doi-clb",
							name: "Đồng đội CLB",
							format: "team",
							sex_filter: "all",
							goal_km: 900,
						},
					],
					teams: [
						{ id: team1Id, name: "Đội Hoàng Hôn", captain_user_id: captainId },
						{ id: team2Id, name: "Đội Bình Minh" },
					],
				}),
			},
		);
		expect(putRes2.status).toBe(200);
		const putBody2 = boardsPutResponseSchema.parse(await putRes2.json());
		expect(putBody2.boards).toHaveLength(3);
		expect(putBody2.teams.map((t) => [t.id, t.name])).toEqual([
			[team1Id, "Đội Hoàng Hôn"],
			[team2Id, "Đội Bình Minh"],
		]);

		// Verify audit_logs recorded update_boards
		const audits = await env.DB.prepare(
			"SELECT action, reason, payload_json FROM audit_logs WHERE event_id = ?1 AND action = 'update_boards' ORDER BY id ASC",
		)
			.bind(created.id)
			.all<{ action: string; reason: string | null; payload_json: string }>();
		expect(audits.results).toHaveLength(2);
		expect(audits.results[0]?.reason).toBeNull();
	});

	it("[BR-36][BR-15] blocks deleting/mutating boards & teams with participants after event start, while allowing goal/name edits and empty board removal", async () => {
		const app = buildTestApp();
		const adminId = await seedUser({ role: "admin" });
		const maleRunner = await seedUser({ displayName: "Nam Runner", sex: "M" });
		const adminCookie = await loginCookieFor(app, adminId);

		// 1) Upcoming event BEFORE start_at -> even with registered male participant, replacing/changing boards is ALLOWED
		const upcomingEv = await seedEvent({
			status: "upcoming",
			published: 1,
			startAt: BASE_NOW + 86_400,
			endAt: BASE_NOW + 10 * 86_400,
		});
		await env.DB.prepare(
			`INSERT INTO event_boards (event_id, slug, name, format, sex_filter, sort_order)
			 VALUES (?1, 'nam', 'Bảng Nam', 'individual', 'M', 0)`,
		)
			.bind(upcomingEv.id)
			.run();
		await seedParticipantStats({
			eventId: upcomingEv.id,
			userId: maleRunner,
			pointsKm: 0,
			totalKm: 0,
			validDays: 0,
		});

		const preStartPut = await execFetch(
			app,
			`/api/admin/events/${upcomingEv.id}/boards`,
			{
				method: "PUT",
				headers: {
					Origin: ORIGIN,
					Cookie: adminCookie,
					"Content-Type": "application/json",
				},
				body: JSON.stringify({
					boards: [
						{
							slug: "bang-chung",
							name: "Bảng Chung",
							format: "open",
							sex_filter: "all",
						},
					],
				}),
			},
		);
		expect(preStartPut.status).toBe(200);

		// 2) Started running event -> maleRunner in Team A, 0 female runners!
		const runningEv = await seedEvent({
			status: "running",
			published: 1,
			hasTeams: 1,
		});
		const teamARow = await env.DB.prepare(
			"INSERT INTO teams (event_id, name) VALUES (?1, 'Đội Có Người') RETURNING id",
		)
			.bind(runningEv.id)
			.first<{ id: number }>();
		const teamBRow = await env.DB.prepare(
			"INSERT INTO teams (event_id, name) VALUES (?1, 'Đội Trống 1') RETURNING id",
		)
			.bind(runningEv.id)
			.first<{ id: number }>();
		const teamCRow = await env.DB.prepare(
			"INSERT INTO teams (event_id, name) VALUES (?1, 'Đội Trống 2') RETURNING id",
		)
			.bind(runningEv.id)
			.first<{ id: number }>();
		const teamA = teamARow?.id ?? 0;
		const teamB = teamBRow?.id ?? 0;
		const teamC = teamCRow?.id ?? 0;

		await env.DB.batch([
			env.DB.prepare(
				"INSERT INTO event_boards (event_id, slug, name, format, sex_filter, sort_order) VALUES (?1, 'nam', 'Bảng Nam', 'individual', 'M', 0)",
			).bind(runningEv.id),
			env.DB.prepare(
				"INSERT INTO event_boards (event_id, slug, name, format, sex_filter, sort_order) VALUES (?1, 'nu', 'Bảng Nữ', 'individual', 'F', 1)",
			).bind(runningEv.id),
			env.DB.prepare(
				"INSERT INTO event_boards (event_id, slug, name, format, sex_filter, goal_km, sort_order) VALUES (?1, 'dong-doi', 'Bảng Đội', 'team', 'all', 500, 2)",
			).bind(runningEv.id),
		]);

		await seedParticipantStats({
			eventId: runningEv.id,
			userId: maleRunner,
			teamId: teamA,
			pointsKm: 25,
			totalKm: 25,
			validDays: 3,
		});

		// 2a) Deleting 'nam' (has maleRunner) -> 409 BOARD_HAS_PARTICIPANTS
		const delMaleRes = await execFetch(
			app,
			`/api/admin/events/${runningEv.id}/boards`,
			{
				method: "PUT",
				headers: {
					Origin: ORIGIN,
					Cookie: adminCookie,
					"Content-Type": "application/json",
				},
				body: JSON.stringify({
					boards: [
						{
							slug: "nu",
							name: "Bảng Nữ",
							format: "individual",
							sex_filter: "F",
						},
						{
							slug: "dong-doi",
							name: "Bảng Đội",
							format: "team",
							sex_filter: "all",
							goal_km: 500,
						},
					],
					teams: [
						{ id: teamA, name: "Đội Có Người" },
						{ id: teamB, name: "Đội Trống 1" },
					],
				}),
			},
		);
		expect(delMaleRes.status).toBe(409);
		expect(errorResponseSchema.parse(await delMaleRes.json()).error.code).toBe(
			"BOARD_HAS_PARTICIPANTS",
		);

		// 2b) Changing sex_filter of 'nam' from 'M' -> 'all' -> 409 BOARD_HAS_PARTICIPANTS
		const changeSexRes = await execFetch(
			app,
			`/api/admin/events/${runningEv.id}/boards`,
			{
				method: "PUT",
				headers: {
					Origin: ORIGIN,
					Cookie: adminCookie,
					"Content-Type": "application/json",
				},
				body: JSON.stringify({
					boards: [
						{
							slug: "nam",
							name: "Bảng Nam",
							format: "individual",
							sex_filter: "all",
						},
						{
							slug: "nu",
							name: "Bảng Nữ",
							format: "individual",
							sex_filter: "F",
						},
						{
							slug: "dong-doi",
							name: "Bảng Đội",
							format: "team",
							sex_filter: "all",
							goal_km: 500,
						},
					],
					teams: [
						{ id: teamA, name: "Đội Có Người" },
						{ id: teamB, name: "Đội Trống 1" },
					],
				}),
			},
		);
		expect(changeSexRes.status).toBe(409);
		expect(
			errorResponseSchema.parse(await changeSexRes.json()).error.code,
		).toBe("BOARD_HAS_PARTICIPANTS");

		// 2c) Deleting teamA (has maleRunner) -> 409 BOARD_HAS_PARTICIPANTS
		const delTeamRes = await execFetch(
			app,
			`/api/admin/events/${runningEv.id}/boards`,
			{
				method: "PUT",
				headers: {
					Origin: ORIGIN,
					Cookie: adminCookie,
					"Content-Type": "application/json",
				},
				body: JSON.stringify({
					boards: [
						{
							slug: "nam",
							name: "Bảng Nam",
							format: "individual",
							sex_filter: "M",
						},
						{
							slug: "dong-doi",
							name: "Bảng Đội",
							format: "team",
							sex_filter: "all",
							goal_km: 500,
						},
					],
					teams: [
						{ id: teamB, name: "Đội Trống 1" },
						{ id: teamC, name: "Đội Trống 2" },
					],
				}),
			},
		);
		expect(delTeamRes.status).toBe(409);
		expect(errorResponseSchema.parse(await delTeamRes.json()).error.code).toBe(
			"BOARD_HAS_PARTICIPANTS",
		);

		// 2d) Deleting empty 'nu' board + deleting empty teamC + renaming 'nam' + updating goal_km -> 200 OK!
		const validRunningPut = await execFetch(
			app,
			`/api/admin/events/${runningEv.id}/boards`,
			{
				method: "PUT",
				headers: {
					Origin: ORIGIN,
					Cookie: adminCookie,
					"Content-Type": "application/json",
				},
				body: JSON.stringify({
					boards: [
						{
							slug: "nam",
							name: "Bảng Nam Nâng Cao",
							format: "individual",
							sex_filter: "M",
							goal_km: 100,
							goal_days: 15,
						},
						{
							slug: "dong-doi",
							name: "Bảng Đội CLB",
							format: "team",
							sex_filter: "all",
							goal_km: 600,
						},
					],
					teams: [
						{ id: teamA, name: "Đội Có Người" },
						{ id: teamB, name: "Đội Trống 1" },
					],
				}),
			},
		);
		expect(validRunningPut.status).toBe(200);
		const updatedRunning = boardsPutResponseSchema.parse(
			await validRunningPut.json(),
		);
		expect(updatedRunning.boards.map((b) => b.slug)).toEqual([
			"nam",
			"dong-doi",
		]);

		// 3) Finalized event -> 409 EVENT_FINALIZED (BR-15)
		const finalizedEv = await seedEvent({ status: "finalized", published: 1 });
		const finPut = await execFetch(
			app,
			`/api/admin/events/${finalizedEv.id}/boards`,
			{
				method: "PUT",
				headers: {
					Origin: ORIGIN,
					Cookie: adminCookie,
					"Content-Type": "application/json",
				},
				body: JSON.stringify({
					boards: [{ name: "Bảng Chung", format: "open", sex_filter: "all" }],
				}),
			},
		);
		expect(finPut.status).toBe(409);
		expect(errorResponseSchema.parse(await finPut.json()).error.code).toBe(
			"EVENT_FINALIZED",
		);
	});

	it("[BR-35][BR-27] serves GET /:slug/boards and GET /:slug/leaderboard?board=<slug> with goal override, sex=null rules, no leaked fields, and 0 D1 leaderboard reads on warm DO snapshot", async () => {
		const app = buildTestApp();
		const viewerId = await seedUser({ displayName: "Viewer CLB", sex: "M" });
		const femaleA = await seedUser({ displayName: "Nguyễn Nữ A", sex: "F" });
		const femaleB = await seedUser({ displayName: "Trần Nữ B", sex: "F" });
		const maleA = await seedUser({ displayName: "Lê Nam A", sex: "M" });
		const unknownSexRunner = await seedUser({
			displayName: "Phạm Chưa Rõ Giới Tính",
			sex: null,
		});

		const event = await seedEvent({
			status: "running",
			published: 1,
			hasTeams: 1,
			rules: {
				finish: {
					min_days: 10,
					min_km: { M: 72, F: 60, default: 65 },
					km_basis: "total_km",
				},
			},
		});
		const stub = trackRoomStub(event.id);

		// Legacy check first (0 rows in event_boards) -> GET /:slug/boards returns 1 virtual default board
		const viewerCookie = await loginCookieFor(app, viewerId);
		const legacyBoardsRes = await execFetch(
			app,
			`/api/events/${event.slug}/boards`,
			{ headers: { Cookie: viewerCookie } },
		);
		expect(legacyBoardsRes.status).toBe(200);
		const legacyBoards = eventBoardsResponseSchema.parse(
			await legacyBoardsRes.json(),
		);
		expect(legacyBoards.boards).toHaveLength(1);
		expect(legacyBoards.boards[0]).toMatchObject({
			slug: "bang-chung",
			format: "open",
			sex_filter: "all",
			goal_km: 65,
			goal_days: 10,
			is_goal_overridden: false,
			participant_count: 0,
		});

		// Seed 2 teams + 4 boards (nam inherits 72/10, nu overrides goal_km=80 & goal_days=8, bang-chung overrides goal_km=40 & goal_days=5, dong-doi team 800)
		const t1Row = await env.DB.prepare(
			"INSERT INTO teams (event_id, name) VALUES (?1, 'Đội Tia Chớp') RETURNING id",
		)
			.bind(event.id)
			.first<{ id: number }>();
		const t2Row = await env.DB.prepare(
			"INSERT INTO teams (event_id, name) VALUES (?1, 'Đội Bền Bỉ') RETURNING id",
		)
			.bind(event.id)
			.first<{ id: number }>();
		const team1 = t1Row?.id ?? 0;
		const team2 = t2Row?.id ?? 0;

		await env.DB.batch([
			env.DB.prepare(
				"INSERT INTO event_boards (event_id, slug, name, format, sex_filter, goal_km, goal_days, sort_order) VALUES (?1, 'nam', '50Y-ĐLPC (Nam)', 'individual', 'M', NULL, NULL, 0)",
			).bind(event.id),
			env.DB.prepare(
				"INSERT INTO event_boards (event_id, slug, name, format, sex_filter, goal_km, goal_days, sort_order) VALUES (?1, 'nu', '50Y-ĐLPC (Nữ Elite)', 'individual', 'F', 80, 8, 1)",
			).bind(event.id),
			env.DB.prepare(
				"INSERT INTO event_boards (event_id, slug, name, format, sex_filter, goal_km, goal_days, sort_order) VALUES (?1, 'dong-doi', 'Đồng Đội CLB', 'team', 'all', 800, NULL, 2)",
			).bind(event.id),
			env.DB.prepare(
				"INSERT INTO event_boards (event_id, slug, name, format, sex_filter, goal_km, goal_days, sort_order) VALUES (?1, 'bang-chung', 'Bảng Chung Phong Trào', 'open', 'all', 40, 5, 3)",
			).bind(event.id),
		]);

		// femaleA: 85 km, 10 days -> finished in rules (60/10), finished in 'nu' (80/8), finished in 'bang-chung' (40/5)
		await seedParticipantStats({
			eventId: event.id,
			userId: femaleA,
			teamId: team1,
			pointsKm: 85,
			totalKm: 85,
			validDays: 10,
			finished: true,
			reachedAt: START_AT + 100,
		});
		// femaleB: 65 km, 10 days -> finished in rules (60/10 => finished=true in user_event_stats!),
		// BUT in 'nu' (goal_km=80) -> finished MUST become FALSE! And in 'bang-chung' (40/5) -> TRUE!
		await seedParticipantStats({
			eventId: event.id,
			userId: femaleB,
			teamId: team1,
			pointsKm: 65,
			totalKm: 65,
			validDays: 10,
			finished: true,
			reachedAt: START_AT + 200,
		});
		// maleA: 50 km, 6 days -> finished=false in rules (72/10) & 'nam', BUT finished=TRUE in 'bang-chung' (40/5)!
		await seedParticipantStats({
			eventId: event.id,
			userId: maleA,
			teamId: team2,
			pointsKm: 50,
			totalKm: 50,
			validDays: 6,
			finished: false,
			reachedAt: START_AT + 300,
		});
		// unknownSexRunner (sex = null, teamId = null): 45 km, 6 days -> ONLY in 'bang-chung' (not 'nam', not 'nu', not team count)!
		await seedParticipantStats({
			eventId: event.id,
			userId: unknownSexRunner,
			teamId: null,
			pointsKm: 45,
			totalKm: 45,
			validDays: 6,
			finished: false,
			reachedAt: START_AT + 400,
		});

		// Verify GET /:slug/boards participant_count & effective goals (BR-35)
		const boardsRes = await execFetch(app, `/api/events/${event.slug}/boards`, {
			headers: { Cookie: viewerCookie },
		});
		expect(boardsRes.status).toBe(200);
		const boardsPayload = eventBoardsResponseSchema.parse(
			await boardsRes.json(),
		);
		expect(boardsPayload.sports).toEqual(["Run", "TrailRun"]);
		expect(boardsPayload.boards).toEqual([
			{
				id: expect.any(Number),
				slug: "nam",
				name: "50Y-ĐLPC (Nam)",
				format: "individual",
				sex_filter: "M",
				goal_km: 72,
				goal_days: 10,
				is_goal_overridden: false,
				sort_order: 0,
				participant_count: 1, // maleA only (unknownSexRunner excluded)
			},
			{
				id: expect.any(Number),
				slug: "nu",
				name: "50Y-ĐLPC (Nữ Elite)",
				format: "individual",
				sex_filter: "F",
				goal_km: 80,
				goal_days: 8,
				is_goal_overridden: true,
				sort_order: 1,
				participant_count: 2, // femaleA + femaleB
			},
			{
				id: expect.any(Number),
				slug: "dong-doi",
				name: "Đồng Đội CLB",
				format: "team",
				sex_filter: "all",
				goal_km: 800,
				goal_days: 10,
				is_goal_overridden: true,
				sort_order: 2,
				participant_count: 3, // 3 runners assigned team_id
			},
			{
				id: expect.any(Number),
				slug: "bang-chung",
				name: "Bảng Chung Phong Trào",
				format: "open",
				sex_filter: "all",
				goal_km: 40,
				goal_days: 5,
				is_goal_overridden: true,
				sort_order: 3,
				participant_count: 4, // all 4 runners including sex = null
			},
		]);

		// Test D1 fallback first (LEADERBOARD binding undefined) for ?board=nu
		const coldEnv: Env = { ...env, LEADERBOARD: undefined };
		const coldNuRes = await execFetch(
			app,
			`/api/events/${event.slug}/leaderboard?board=nu`,
			{ headers: { Cookie: viewerCookie } },
			coldEnv,
		);
		expect(coldNuRes.status).toBe(200);
		const coldNuBody = leaderboardResponseSchema.parse(await coldNuRes.json());
		expect(coldNuBody.type).toBe("individual");
		if (coldNuBody.type === "individual") {
			expect(
				coldNuBody.rows.map((r) => [r.user_id, r.rank, r.finished]),
			).toEqual([
				[femaleA, 1, true],
				[femaleB, 2, false], // Overridden goal_km=80 flipped finished -> false!
			]);
		}

		// Warm DO snapshot via /changed + alarm
		const changedRes = await stub.fetch("https://do.internal/changed", {
			method: "POST",
			body: JSON.stringify({ event_id: event.id }),
		});
		expect(changedRes.status).toBe(202);
		await runDurableObjectAlarm(stub);

		// Wrap Worker D1 with telemetry spy to prove 0 leaderboard/event_boards D1 reads on warm DO snapshot!
		const { db: proxyDb, stats } = wrapTelemetryDb(env.DB);
		const spiedEnv: Env = { ...env, DB: proxyDb };

		// 1) ?board=nu on warm DO snapshot
		const warmNuRes = await execFetch(
			app,
			`/api/events/${event.slug}/leaderboard?board=nu`,
			{ headers: { Cookie: viewerCookie } },
			spiedEnv,
		);
		expect(warmNuRes.status).toBe(200);
		const warmNuRaw = await warmNuRes.text();
		const warmNuJson: unknown = JSON.parse(warmNuRaw);
		const nuKeys = collectObjectKeysDeep(warmNuJson);
		for (const forbidden of FORBIDDEN_MEMBER_KEYS) {
			expect(nuKeys.has(forbidden)).toBe(false);
		}
		const warmNuBody = leaderboardResponseSchema.parse(warmNuJson);
		expect(warmNuBody.version).toBeGreaterThanOrEqual(1);
		expect(warmNuBody.type).toBe("individual");
		if (warmNuBody.type === "individual") {
			expect(
				warmNuBody.rows.map((r) => [r.user_id, r.rank, r.finished]),
			).toEqual([
				[femaleA, 1, true],
				[femaleB, 2, false],
			]);
		}

		// Only 2 SQL queries (getSession + loadVisibleEvent), ZERO queries to event_boards/user_event_stats/teams!
		expect(stats.preparedSqls).toHaveLength(2);
		expect(stats.preparedSqls[0]).toContain("FROM sessions");
		expect(stats.preparedSqls[1]).toContain("FROM events");
		expect(
			stats.preparedSqls.some(
				(s) =>
					s.includes("event_boards") ||
					s.includes("user_event_stats") ||
					s.includes("FROM teams"),
			),
		).toBe(false);

		// 2) ?board=bang-chung on warm DO snapshot -> includes sex=null runner & recalculates finished=true (40km / 5d)
		stats.preparedSqls.length = 0;
		stats.rowsRead = 0;
		const warmOpenRes = await execFetch(
			app,
			`/api/events/${event.slug}/leaderboard?board=bang-chung`,
			{ headers: { Cookie: viewerCookie } },
			spiedEnv,
		);
		expect(warmOpenRes.status).toBe(200);
		const warmOpenBody = leaderboardResponseSchema.parse(
			await warmOpenRes.json(),
		);
		expect(warmOpenBody.type).toBe("individual");
		if (warmOpenBody.type === "individual") {
			expect(
				warmOpenBody.rows.map((r) => [r.user_id, r.rank, r.finished]),
			).toEqual([
				[femaleA, 1, true],
				[femaleB, 2, true],
				[maleA, 3, true],
				[unknownSexRunner, 4, true],
			]);
		}
		expect(stats.preparedSqls).toHaveLength(2);

		// 3) ?board=dong-doi on warm DO snapshot -> maps to team leaderboard with 0 leaderboard D1 reads!
		stats.preparedSqls.length = 0;
		stats.rowsRead = 0;
		const warmTeamRes = await execFetch(
			app,
			`/api/events/${event.slug}/leaderboard?board=dong-doi&sort=total`,
			{ headers: { Cookie: viewerCookie } },
			spiedEnv,
		);
		expect(warmTeamRes.status).toBe(200);
		const warmTeamBody = leaderboardResponseSchema.parse(
			await warmTeamRes.json(),
		);
		expect(warmTeamBody.type).toBe("team");
		if (warmTeamBody.type === "team") {
			expect(warmTeamBody.rows.map((r) => [r.team_id, r.points_km])).toEqual([
				[team1, 150],
				[team2, 50],
			]);
		}
		expect(stats.preparedSqls).toHaveLength(2);

		// 4) Unknown ?board=khong-ton-tai -> 404 NOT_FOUND without touching D1 for boards!
		stats.preparedSqls.length = 0;
		const unknownBoardRes = await execFetch(
			app,
			`/api/events/${event.slug}/leaderboard?board=khong-ton-tai`,
			{ headers: { Cookie: viewerCookie } },
			spiedEnv,
		);
		expect(unknownBoardRes.status).toBe(404);
		expect(
			errorResponseSchema.parse(await unknownBoardRes.json()).error.code,
		).toBe("NOT_FOUND");
		expect(stats.preparedSqls).toHaveLength(2);

		// 5) Legacy ?type=individual&sex=F still uses original user_event_stats.finished (femaleB finished = true under 60km rule)!
		const legacySexRes = await execFetch(
			app,
			`/api/events/${event.slug}/leaderboard?type=individual&sex=F`,
			{ headers: { Cookie: viewerCookie } },
			spiedEnv,
		);
		expect(legacySexRes.status).toBe(200);
		const legacySexBody = leaderboardResponseSchema.parse(
			await legacySexRes.json(),
		);
		if (legacySexBody.type === "individual") {
			expect(legacySexBody.rows.map((r) => [r.user_id, r.finished])).toEqual([
				[femaleA, true],
				[femaleB, true],
			]);
		}
	});
});
