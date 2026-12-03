import {
	createExecutionContext,
	env,
	waitOnExecutionContext,
} from "cloudflare:test";
import { errorResponseSchema } from "@shared/errors";
import {
	type EventCategory,
	type EventStatus,
	eventDetailSchema,
	eventsListResponseSchema,
	rulesReadable,
} from "@shared/events";
import { CONSENT_VERSION } from "@shared/me";
import { DEFAULT_RULES, type Rules } from "@shared/rules";
import { eventStatsSchema } from "@shared/stats";
import { describe, expect, it } from "vitest";
import { prepareAnonymizeUser } from "../src/auth/anonymize";
import {
	createSession,
	setSessionCookie,
	type UserRole,
	type UserStatus,
} from "../src/auth/session";
import type { Env } from "../src/env";
import { createApp } from "../src/index";
import type { EventsRouteOptions } from "../src/routes/events";
import { evaluateUser } from "../src/scoring/evaluate-user";
import { StravaClient } from "../src/strava/client";
import {
	WATCH_RUN_DETAIL,
	WATCH_RUN_POLYLINE,
} from "./fixtures/strava-activities";

const ORIGIN = "https://race.tenclb.vn";
const BASE_NOW = 1_796_500_000;

let seq = 83_000_000;

interface DbTelemetry {
	readonly preparedSqls: string[];
	readonly batchSizes: number[];
	rowsRead: number;
	rowsWritten: number;
}

function wrapTelemetryDb(db: D1Database): {
	db: D1Database;
	stats: DbTelemetry;
} {
	const stats: DbTelemetry = {
		preparedSqls: [],
		batchSizes: [],
		rowsRead: 0,
		rowsWritten: 0,
	};

	const recordMeta = (res: unknown) => {
		if (!res || typeof res !== "object" || !("meta" in res)) return;
		const meta = (
			res as { meta?: { rows_read?: number; rows_written?: number } }
		).meta;
		if (typeof meta?.rows_read === "number") {
			stats.rowsRead += meta.rows_read;
		}
		if (typeof meta?.rows_written === "number") {
			stats.rowsWritten += meta.rows_written;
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
						// `stmt.first()` trong D1 không trả meta; dùng `target.raw({ columnNames: false })`?
						// Giữ nguyên hành vi thật của D1 `target.first(...)` và ước lượng 1 row read khi khác null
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
					stats.batchSizes.push(stmts.length);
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

function buildTestApp(options: EventsRouteOptions = {}) {
	const app = createApp({ ...options, requestLogSink: () => {} });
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

async function seedUser(
	opts: {
		role?: UserRole;
		status?: UserStatus;
		sex?: "M" | "F" | null;
		displayName?: string;
		consentAt?: number | null;
		consentVersion?: number | null;
	} = {},
): Promise<{ id: number; athleteId: number }> {
	seq += 1;
	const athleteId = seq;
	const consentVersion =
		opts.consentVersion === undefined ? CONSENT_VERSION : opts.consentVersion;
	const consentAt =
		opts.consentAt === undefined
			? consentVersion !== null
				? BASE_NOW - 1_000
				: null
			: opts.consentAt;

	const row = await env.DB.prepare(
		`INSERT INTO users (
			strava_athlete_id, display_name, avatar_url, sex, role, status, consent_at, consent_version
		) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
		RETURNING id`,
	)
		.bind(
			athleteId,
			opts.displayName ?? `Runner #${athleteId}`,
			"https://dgalywyr863hv.cloudfront.net/avatar.jpg",
			opts.sex === undefined ? "M" : opts.sex,
			opts.role ?? "member",
			opts.status ?? "active",
			consentAt,
			consentVersion,
		)
		.first<{ id: number }>();

	if (!row) {
		throw new Error("Failed to seed user");
	}
	return { id: row.id, athleteId };
}

async function seedEvent(
	opts: {
		slug?: string;
		name?: string;
		description?: string | null;
		category?: EventCategory;
		status?: EventStatus;
		registrationOpenAt?: number;
		startAt?: number;
		endAt?: number;
		teamLockAt?: number | null;
		graceHours?: number;
		hasTeams?: 0 | 1;
		published?: 0 | 1;
		featured?: 0 | 1;
		blockedAt?: number | null;
		blockedBy?: number | null;
		blockedReason?: string | null;
		endedEarlyAt?: number | null;
		rules?: Rules;
		rawRulesJson?: string;
	} = {},
): Promise<{ id: number; slug: string }> {
	seq += 1;
	const slug = opts.slug ?? `ev-t33-${seq}`;
	const status = opts.status ?? "running";
	const startAt =
		opts.startAt ??
		(status === "upcoming" ? BASE_NOW + 10_000 : BASE_NOW - 10_000);
	const endAt = opts.endAt ?? BASE_NOW + 86_400;
	const registrationOpenAt = opts.registrationOpenAt ?? BASE_NOW - 86_400;
	const teamLockAt =
		opts.teamLockAt === undefined ? BASE_NOW + 43_200 : opts.teamLockAt;
	const blockedAt = opts.blockedAt ?? null;
	const rulesJson =
		opts.rawRulesJson ?? JSON.stringify(opts.rules ?? DEFAULT_RULES);

	const row = await env.DB.prepare(
		`INSERT INTO events (
			slug, name, description, category, timezone,
			registration_open_at, start_at, end_at, team_lock_at, grace_hours, has_teams,
			status, rules_json, published, featured,
			blocked_at, blocked_reason, blocked_by, ended_early_at, finalized_at
		) VALUES (
			?1, ?2, ?3, ?4, 'Asia/Ho_Chi_Minh',
			?5, ?6, ?7, ?8, ?9, ?10,
			?11, ?12, ?13, ?14,
			?15, ?16, ?17, ?18, ?19
		)
		RETURNING id`,
	)
		.bind(
			slug,
			opts.name ?? `Sự kiện ${slug}`,
			opts.description === undefined
				? "Mô tả chi tiết giải chạy"
				: opts.description,
			opts.category ?? "challenge",
			registrationOpenAt,
			startAt,
			endAt,
			teamLockAt,
			opts.graceHours ?? 72,
			opts.hasTeams ?? 1,
			status,
			rulesJson,
			opts.published ?? 1,
			opts.featured ?? 0,
			blockedAt,
			blockedAt !== null
				? (opts.blockedReason ?? "Tạm khoá sự kiện để đối soát dữ liệu")
				: null,
			blockedAt !== null ? (opts.blockedBy ?? null) : null,
			opts.endedEarlyAt ?? null,
			status === "finalized" ? BASE_NOW - 60 : null,
		)
		.first<{ id: number }>();

	if (!row) {
		throw new Error("Failed to seed event");
	}
	return { id: row.id, slug };
}

async function seedTeam(params: {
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
	if (!row) {
		throw new Error("Failed to seed team");
	}
	return row.id;
}

async function seedActivity(params: {
	userId: number;
	startAt: number;
	distanceM?: number;
	movingTimeS?: number;
	sportType?: string;
	deletedAt?: number | null;
}): Promise<number> {
	seq += 1;
	const activityId = seq * 10;
	const distanceM = params.distanceM ?? 10_000;
	const movingTimeS = params.movingTimeS ?? 3_000;
	await env.DB.prepare(
		`INSERT INTO activities (
			id, user_id, sport_type, name, distance_m, moving_time_s, elapsed_time_s,
			start_at, manual, trainer, has_gps, first_seen_at, fetched_at, deleted_at
		) VALUES (
			?1, ?2, ?3, 'Morning Run Secret Name', ?4, ?5, ?5,
			?6, 0, 0, 1, ?7, ?7, ?8
		)`,
	)
		.bind(
			activityId,
			params.userId,
			params.sportType ?? "Run",
			distanceM,
			movingTimeS,
			params.startAt,
			params.startAt + movingTimeS,
			params.deletedAt ?? null,
		)
		.run();
	return activityId;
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

function callApi(
	app: ReturnType<typeof buildTestApp>,
	method: string,
	path: string,
	opts: {
		cookie?: string;
		body?: unknown;
		rawBody?: string;
		headers?: Record<string, string>;
		origin?: string;
		customEnv?: Env;
		executionCtx?: ExecutionContext;
	} = {},
) {
	const headers: Record<string, string> = {
		Origin: opts.origin ?? ORIGIN,
		...opts.headers,
	};
	if (opts.cookie) {
		headers.Cookie = opts.cookie;
	}
	let payload: string | undefined;
	if (opts.rawBody !== undefined) {
		payload = opts.rawBody;
	} else if (opts.body !== undefined) {
		headers["Content-Type"] = "application/json";
		payload = JSON.stringify(opts.body);
	}

	const targetEnv = opts.customEnv ?? env;
	if (opts.executionCtx) {
		return app.request(
			`${ORIGIN}${path}`,
			{ method, headers, body: payload },
			targetEnv,
			opts.executionCtx,
		);
	}
	return app.request(
		`${ORIGIN}${path}`,
		{ method, headers, body: payload },
		targetEnv,
	);
}

async function expectError(res: Response, status: number, code: string) {
	expect(res.status).toBe(status);
	const body = errorResponseSchema.parse(await res.json());
	expect(body.error.code).toBe(code);
}

describe("T3.3 & T3.4 — Events & Participation API (/api/events)", () => {
	it("1) [BR-25] enforces authentication (401), current consent version (403 CONSENT_REQUIRED), and CSRF protection across all endpoints", async () => {
		const app = buildTestApp({ now: () => BASE_NOW });
		const ev = await seedEvent({ status: "upcoming" });
		const teamId = await seedTeam({ eventId: ev.id, name: "Đội A" });

		const endpoints: ReadonlyArray<{
			method: string;
			path: string;
			body?: unknown;
		}> = [
			{ method: "GET", path: "/api/events" },
			{ method: "GET", path: `/api/events/${ev.slug}` },
			{ method: "POST", path: `/api/events/${ev.slug}/join` },
			{ method: "POST", path: `/api/events/${ev.slug}/leave` },
			{
				method: "PUT",
				path: `/api/events/${ev.slug}/team`,
				body: { team_id: teamId },
			},
		];

		// Guest -> 401 UNAUTHENTICATED
		for (const ep of endpoints) {
			const res = await callApi(app, ep.method, ep.path, { body: ep.body });
			expect(res.headers.get("Cache-Control")).toBe("private, no-store");
			await expectError(res, 401, "UNAUTHENTICATED");
		}

		// Unconsented (consent_version = null) -> 403 CONSENT_REQUIRED
		const noConsentUser = await seedUser({
			consentAt: null,
			consentVersion: null,
		});
		const noConsentCookie = await signIn(app, noConsentUser.id);
		for (const ep of endpoints) {
			const res = await callApi(app, ep.method, ep.path, {
				cookie: noConsentCookie,
				body: ep.body,
			});
			expect(res.headers.get("Cache-Control")).toBe("private, no-store");
			await expectError(res, 403, "CONSENT_REQUIRED");
		}

		// Legacy consent v1 -> 403 CONSENT_REQUIRED
		const v1User = await seedUser({
			consentAt: BASE_NOW - 500,
			consentVersion: 1,
		});
		const v1Cookie = await signIn(app, v1User.id);
		for (const ep of endpoints) {
			const res = await callApi(app, ep.method, ep.path, {
				cookie: v1Cookie,
				body: ep.body,
			});
			await expectError(res, 403, "CONSENT_REQUIRED");
		}

		// Cross-site mutation -> 403 FORBIDDEN (CSRF)
		const activeUser = await seedUser();
		const activeCookie = await signIn(app, activeUser.id);
		const csrfRes = await callApi(app, "POST", `/api/events/${ev.slug}/join`, {
			cookie: activeCookie,
			origin: "https://evil.attacker.example",
		});
		await expectError(csrfRes, 403, "FORBIDDEN");
	});

	it("2) [BR-22, BR-27] GET /api/events sorts running -> upcoming -> grace -> awaiting_finalize -> finalized (-> draft for admin), hides draft/unpublished/locked from members, and projects viewer participation + participant_count", async () => {
		const app = buildTestApp({ now: () => BASE_NOW });
		const admin = await seedUser({ role: "admin" });
		const viewer = await seedUser({ role: "member" });
		const activePeer = await seedUser({ role: "member" });
		const revokedPeer = await seedUser({ role: "member" });

		// Seed events in scrambled order to verify deterministic sorting
		const evFinalized = await seedEvent({
			slug: "sort-finalized",
			status: "finalized",
			startAt: BASE_NOW - 200_000,
			endAt: BASE_NOW - 100_000,
		});
		const evDraft = await seedEvent({
			slug: "sort-draft",
			status: "draft",
			published: 0,
			startAt: BASE_NOW + 50_000,
		});
		const evRunningLater = await seedEvent({
			slug: "sort-running-2",
			status: "running",
			startAt: BASE_NOW - 1_000,
			featured: 1,
		});
		const evAwaiting = await seedEvent({
			slug: "sort-awaiting",
			status: "awaiting_finalize",
			startAt: BASE_NOW - 150_000,
			endAt: BASE_NOW - 50_000,
		});
		const evUpcoming = await seedEvent({
			slug: "sort-upcoming",
			status: "upcoming",
			startAt: BASE_NOW + 10_000,
			hasTeams: 0,
		});
		const evRunningEarlier = await seedEvent({
			slug: "sort-running-1",
			status: "running",
			startAt: BASE_NOW - 5_000,
		});
		const evGrace = await seedEvent({
			slug: "sort-grace",
			status: "grace",
			startAt: BASE_NOW - 90_000,
			endAt: BASE_NOW - 3_600,
		});
		const evUnpublished = await seedEvent({
			slug: "hidden-unpublished",
			status: "running",
			published: 0,
		});
		const evLocked = await seedEvent({
			slug: "hidden-locked",
			status: "running",
			published: 1,
			blockedAt: BASE_NOW - 100,
			blockedBy: admin.id,
			blockedReason: "Khoá sự kiện kiểm tra",
		});

		const teamRunning2 = await seedTeam({
			eventId: evRunningLater.id,
			name: "Đội Tia Chớp",
		});

		// Viewer + activePeer + revokedPeer join evRunningLater and evFinalized
		await env.DB.batch([
			env.DB.prepare(
				"INSERT INTO event_participants (event_id, user_id, team_id, joined_at) VALUES (?1, ?2, ?3, ?4)",
			).bind(evRunningLater.id, viewer.id, teamRunning2, BASE_NOW - 500),
			env.DB.prepare(
				"INSERT INTO event_participants (event_id, user_id, team_id, joined_at) VALUES (?1, ?2, NULL, ?3)",
			).bind(evRunningLater.id, activePeer.id, BASE_NOW - 500),
			env.DB.prepare(
				"INSERT INTO event_participants (event_id, user_id, team_id, joined_at) VALUES (?1, ?2, NULL, ?3)",
			).bind(evRunningLater.id, revokedPeer.id, BASE_NOW - 500),
			env.DB.prepare(
				"INSERT INTO event_participants (event_id, user_id, team_id, joined_at) VALUES (?1, ?2, NULL, ?3)",
			).bind(evFinalized.id, activePeer.id, BASE_NOW - 150_000),
			env.DB.prepare(
				"INSERT INTO event_participants (event_id, user_id, team_id, joined_at) VALUES (?1, ?2, NULL, ?3)",
			).bind(evFinalized.id, revokedPeer.id, BASE_NOW - 150_000),
		]);

		// Anonymize revokedPeer as revoked
		const anonStmt = await prepareAnonymizeUser(env.DB, {
			userId: revokedPeer.id,
			stravaAthleteId: revokedPeer.athleteId,
			athleteHashKey: env.ATHLETE_HASH_KEY,
			now: BASE_NOW - 10,
		});
		await anonStmt.run();

		const memberCookie = await signIn(app, viewer.id);
		const memberRes = await callApi(app, "GET", "/api/events", {
			cookie: memberCookie,
		});
		expect(memberRes.status).toBe(200);
		expect(memberRes.headers.get("Cache-Control")).toBe("private, no-store");

		const rawText = await memberRes.text();
		expect(rawText).not.toMatch(
			/rules_json|blocked_at|blocked_by|blocked_reason|ended_early|published/,
		);
		const memberPayload = eventsListResponseSchema.parse(JSON.parse(rawText));
		const test2Slugs = new Set([
			evFinalized.slug,
			evDraft.slug,
			evRunningLater.slug,
			evAwaiting.slug,
			evUpcoming.slug,
			evRunningEarlier.slug,
			evGrace.slug,
			evUnpublished.slug,
			evLocked.slug,
		]);

		expect(
			memberPayload.events.map((e) => e.slug).filter((s) => test2Slugs.has(s)),
		).toEqual([
			evRunningEarlier.slug,
			evRunningLater.slug,
			evUpcoming.slug,
			evGrace.slug,
			evAwaiting.slug,
			evFinalized.slug,
		]);

		const running2Summary = memberPayload.events.find(
			(e) => e.slug === evRunningLater.slug,
		);
		expect(running2Summary).toMatchObject({
			joined: true,
			my_team_id: teamRunning2,
			// revokedPeer bị ẩn ở sự kiện chưa finalized -> chỉ tính viewer + activePeer = 2
			participant_count: 2,
			featured: true,
			has_teams: true,
			sports: ["Run", "TrailRun"],
		});

		const upcomingSummary = memberPayload.events.find(
			(e) => e.slug === evUpcoming.slug,
		);
		expect(upcomingSummary).toMatchObject({
			joined: false,
			my_team_id: null,
			participant_count: 0,
			has_teams: false,
		});

		const finalizedSummary = memberPayload.events.find(
			(e) => e.slug === evFinalized.slug,
		);
		// Sự kiện đã chốt (finalized) giữ lại cả VĐV đã rời trong participant_count (= 2)
		expect(finalizedSummary?.participant_count).toBe(2);

		// Admin sees all 9 events including unpublished, locked, and draft (draft last)
		const adminCookie = await signIn(app, admin.id);
		const adminRes = await callApi(app, "GET", "/api/events", {
			cookie: adminCookie,
		});
		expect(adminRes.status).toBe(200);
		const adminPayload = eventsListResponseSchema.parse(await adminRes.json());
		const adminSlugs = adminPayload.events.map((e) => e.slug);
		expect(adminSlugs).toContain(evUnpublished.slug);
		expect(adminSlugs).toContain(evLocked.slug);
		expect(adminSlugs.at(-1)).toBe(evDraft.slug);
	});

	it("3) [BR-27, BR-19, BR-22] GET /api/events/:slug returns teams, rules_readable, rules_summary, total_km_event & valid_activities_count (excluding blocked & revoked), hides revoked captains when unfinalized, and strictly omits internal columns", async () => {
		const app = buildTestApp({ now: () => BASE_NOW });
		const admin = await seedUser({ role: "admin" });
		const memberA = await seedUser({
			displayName: "Nguyễn A",
			sex: "F",
		});
		const memberB = await seedUser({
			displayName: "Trần B",
			sex: "M",
		});
		const blockedMember = await seedUser({
			displayName: "Lê Chặn",
			sex: "M",
		});
		const revokedCaptain = await seedUser({
			displayName: "Phạm Rời",
			sex: "M",
		});

		const customRules: Rules = {
			...DEFAULT_RULES,
			sports: {
				...DEFAULT_RULES.sports,
				walk: {
					sport_types: ["Walk", "Hike"],
					enabled: true,
					pace_min_s: 360,
					pace_max_s: 1200,
					min_distance_km: 1,
				},
			},
			daily_cap_km: 25,
			leaderboard: { visibility: "self_only" },
		};

		const ev = await seedEvent({
			slug: "detail-race-2026",
			status: "running",
			startAt: BASE_NOW - 20_000,
			endAt: BASE_NOW + 86_400,
			endedEarlyAt: BASE_NOW + 50_000,
			rules: customRules,
		});

		const team1 = await seedTeam({
			eventId: ev.id,
			name: "Đội Bình Minh",
			captainUserId: memberA.id,
		});
		const team2 = await seedTeam({
			eventId: ev.id,
			name: "Đội Hoàng Hôn",
			captainUserId: revokedCaptain.id,
		});

		// Block blockedMember on this event
		await env.DB.prepare(
			`INSERT INTO user_blocks (
				user_id, event_id, status, reason_code, reason_public, reason_internal, blocked_by, blocked_at
			) VALUES (?1, ?2, 'active', 'RULE_VIOLATION', 'Vi phạm điều lệ', 'Ghi chú mật BTC', ?3, ?4)`,
		)
			.bind(blockedMember.id, ev.id, admin.id, BASE_NOW - 100)
			.run();

		// Join all 4 users
		await env.DB.batch([
			env.DB.prepare(
				"INSERT INTO event_participants (event_id, user_id, team_id, joined_at) VALUES (?1, ?2, ?3, ?4)",
			).bind(ev.id, memberA.id, team1, BASE_NOW - 15_000),
			env.DB.prepare(
				"INSERT INTO event_participants (event_id, user_id, team_id, joined_at) VALUES (?1, ?2, ?3, ?4)",
			).bind(ev.id, memberB.id, team1, BASE_NOW - 15_000),
			env.DB.prepare(
				"INSERT INTO event_participants (event_id, user_id, team_id, joined_at) VALUES (?1, ?2, ?3, ?4)",
			).bind(ev.id, blockedMember.id, team2, BASE_NOW - 15_000),
			env.DB.prepare(
				"INSERT INTO event_participants (event_id, user_id, team_id, joined_at) VALUES (?1, ?2, ?3, ?4)",
			).bind(ev.id, revokedCaptain.id, team2, BASE_NOW - 15_000),
		]);

		// Seed activities:
		// memberA: 10 km valid + 1 soft-deleted activity
		await seedActivity({
			userId: memberA.id,
			startAt: BASE_NOW - 12_000,
			distanceM: 10_000,
			movingTimeS: 3_000,
		});
		await seedActivity({
			userId: memberA.id,
			startAt: BASE_NOW - 9_000,
			distanceM: 5_000,
			movingTimeS: 1_500,
			deletedAt: BASE_NOW - 1_000,
		});
		// memberB: 6.5 km valid + 0.4 km rejected (too short)
		await seedActivity({
			userId: memberB.id,
			startAt: BASE_NOW - 11_000,
			distanceM: 6_500,
			movingTimeS: 2_000,
		});
		await seedActivity({
			userId: memberB.id,
			startAt: BASE_NOW - 8_000,
			distanceM: 400,
			movingTimeS: 150,
		});
		// blockedMember: 12 km (must NOT count in total_km_event or valid_activities_count)
		await seedActivity({
			userId: blockedMember.id,
			startAt: BASE_NOW - 10_000,
			distanceM: 12_000,
			movingTimeS: 3_600,
		});
		// revokedCaptain: 8 km before revoking (must NOT count when unfinalized)
		await seedActivity({
			userId: revokedCaptain.id,
			startAt: BASE_NOW - 10_500,
			distanceM: 8_000,
			movingTimeS: 2_400,
		});

		for (const uid of [
			memberA.id,
			memberB.id,
			blockedMember.id,
			revokedCaptain.id,
		]) {
			await evaluateUser(env.DB, ev.id, uid, BASE_NOW);
		}

		// Revoke & anonymize revokedCaptain (keep stats row to ensure SQL filters revoked even if stats remain)
		const anonStmt = await prepareAnonymizeUser(env.DB, {
			userId: revokedCaptain.id,
			stravaAthleteId: revokedCaptain.athleteId,
			athleteHashKey: env.ATHLETE_HASH_KEY,
			now: BASE_NOW - 5,
		});
		await anonStmt.run();

		const cookieA = await signIn(app, memberA.id);
		const res = await callApi(app, "GET", `/api/events/${ev.slug}`, {
			cookie: cookieA,
		});
		expect(res.status).toBe(200);
		expect(res.headers.get("Cache-Control")).toBe("private, no-store");

		const rawJsonText = await res.text();
		const parsedRaw = JSON.parse(rawJsonText) as Record<string, unknown>;
		for (const forbiddenKey of [
			"id",
			"rules_json",
			"blocked_at",
			"blocked_by",
			"blocked_reason",
			"ended_early_at",
			"ended_early_by",
			"published",
			"finalized_at",
			"created_at",
		]) {
			expect(forbiddenKey in parsedRaw).toBe(false);
		}

		const detail = eventDetailSchema.parse(parsedRaw);
		expect(detail.joined).toBe(true);
		expect(detail.my_team_id).toBe(team1);
		// 3 non-revoked participants (memberA, memberB, blockedMember)
		expect(detail.participant_count).toBe(3);
		expect(detail.rules_readable).toBe(rulesReadable(customRules));
		expect(detail.rules_summary.length).toBeGreaterThanOrEqual(4);
		expect(detail.leaderboard_visibility).toBe("self_only");
		expect(detail.sports).toEqual(["Run", "TrailRun", "Walk", "Hike"]);
		// Only memberA (10 km) + memberB (6.5 km) — assuming non-Sunday date at BASE_NOW
		// Verify exact sum from memberA + memberB points_km in user_event_stats
		const expectedPoints = await env.DB.prepare(
			"SELECT ROUND(SUM(points_km), 3) AS s FROM user_event_stats WHERE event_id = ?1 AND user_id IN (?2, ?3)",
		)
			.bind(ev.id, memberA.id, memberB.id)
			.first<{ s: number }>();
		expect(detail.total_km_event).toBe(expectedPoints?.s);
		expect(detail.valid_activities_count).toBe(2);

		// Số liệu tab Tổng quan: bỏ hoạt động xoá mềm và VĐV đã rời; VĐV bị chặn không tính hợp lệ
		const statsRes = await callApi(app, "GET", `/api/events/${ev.slug}/stats`, {
			cookie: cookieA,
		});
		expect(statsRes.status).toBe(200);
		expect(statsRes.headers.get("Cache-Control")).toBe("private, no-store");
		const stats = eventStatsSchema.parse(await statsRes.json());
		expect(stats.activities).toBe(4);
		expect(stats.valid_activities).toBe(2);
		expect(stats.valid_rate).toBe(0.5);
		expect(stats.km_14d.length).toBeGreaterThan(0);
		expect(stats.km_14d.reduce((sum, day) => sum + day.km, 0)).toBe(
			Math.round(16.5),
		);
		await expectError(
			await callApi(app, "GET", `/api/events/${ev.slug}/stats`),
			401,
			"UNAUTHENTICATED",
		);

		expect(detail.teams).toEqual([
			{
				id: team1,
				name: "Đội Bình Minh",
				captain_user_id: memberA.id,
				captain_display_name: "Nguyễn A",
				member_count: 2,
			},
			{
				id: team2,
				name: "Đội Hoàng Hôn",
				// Đội trưởng đã revoke nên bị ẩn khi sự kiện chưa chốt
				captain_user_id: null,
				captain_display_name: null,
				// Chỉ còn blockedMember (revokedCaptain bị ẩn)
				member_count: 1,
			},
		]);

		// Hidden event -> 404 NOT_FOUND for member, 200 for admin (still without internal columns!)
		const lockedEv = await seedEvent({
			slug: "locked-detail-2026",
			status: "running",
			published: 1,
			blockedAt: BASE_NOW - 30,
			blockedBy: admin.id,
			blockedReason: "Khoá sự kiện khẩn cấp",
		});
		await expectError(
			await callApi(app, "GET", `/api/events/${lockedEv.slug}`, {
				cookie: cookieA,
			}),
			404,
			"NOT_FOUND",
		);

		const adminCookie = await signIn(app, admin.id);
		const adminLockedRes = await callApi(
			app,
			"GET",
			`/api/events/${lockedEv.slug}`,
			{ cookie: adminCookie },
		);
		expect(adminLockedRes.status).toBe(200);
		const adminLockedJson = (await adminLockedRes.json()) as Record<
			string,
			unknown
		>;
		expect("blocked_at" in adminLockedJson).toBe(false);
		expect("blocked_reason" in adminLockedJson).toBe(false);
		expect("blocked_by" in adminLockedJson).toBe(false);

		// Corrupted stored rules_json -> 500 INTERNAL without leaking Zod details
		const brokenEv = await seedEvent({
			slug: "broken-rules-2026",
			rawRulesJson: '{"sports":{}}',
		});
		try {
			const brokenRes = await callApi(
				app,
				"GET",
				`/api/events/${brokenEv.slug}`,
				{ cookie: cookieA },
			);
			expect(brokenRes.status).toBe(500);
			const brokenErr = errorResponseSchema.parse(await brokenRes.json());
			expect(brokenErr.error).toEqual({
				code: "INTERNAL",
				message: "Event response projection failed",
			});
		} finally {
			await env.DB.prepare("DELETE FROM events WHERE id = ?1")
				.bind(brokenEv.id)
				.run();
		}
	});

	it("4) [BR-01, BR-02] POST /api/events/:slug/join atomically writes event_participants + backfill_jobs in db.batch, creates user_event_stats via evaluateUser, invokes onLeaderboardChanged, and runs waitUntil(runUserBackfill) when ExecutionContext is present", async () => {
		const changedNotifications: Array<{
			eventIds: readonly number[];
			userId: number;
		}> = [];

		const runStartAt = BASE_NOW - 3_600;
		const runId = 991_122_334;
		let stravaListCalls = 0;

		const stravaFetch: typeof fetch = async (input) => {
			const url =
				typeof input === "string"
					? input
					: input instanceof URL
						? input.toString()
						: input.url;
			if (url.includes("/athlete/activities")) {
				stravaListCalls += 1;
				const u = new URL(url);
				const page = Number(u.searchParams.get("page") ?? "1");
				if (page === 1) {
					const iso = new Date(runStartAt * 1000).toISOString();
					return new Response(
						JSON.stringify([
							{
								id: runId,
								athlete: { id: runner.athleteId, resource_state: 1 },
								name: "Backfill Join Run",
								type: "Run",
								sport_type: "Run",
								distance: 8_000,
								moving_time: 2_400,
								elapsed_time: 2_450,
								total_elevation_gain: 10,
								start_date: iso,
								start_date_local: iso,
								utc_offset: 25_200,
								start_latlng: [10.78, 106.7],
								end_latlng: [10.78, 106.7],
								map: { summary_polyline: WATCH_RUN_POLYLINE },
								trainer: false,
								manual: false,
								private: false,
								visibility: "everyone",
								flagged: false,
								gear_id: "g111111",
								device_name: "Garmin Forerunner 265",
								average_speed: 3.33,
								max_speed: 4.1,
								has_heartrate: true,
								average_heartrate: 150,
								max_heartrate: 168,
							},
						]),
						{
							status: 200,
							headers: {
								"content-type": "application/json",
								"X-RateLimit-Limit": "200,2000",
								"X-RateLimit-Usage": "5,50",
							},
						},
					);
				}
				return new Response("[]", {
					status: 200,
					headers: {
						"content-type": "application/json",
						"X-RateLimit-Limit": "200,2000",
						"X-RateLimit-Usage": "6,51",
					},
				});
			}
			if (url.includes(`/activities/${runId}`)) {
				const iso = new Date(runStartAt * 1000).toISOString();
				return new Response(
					JSON.stringify({
						...WATCH_RUN_DETAIL,
						id: runId,
						athlete: { id: runner.athleteId, resource_state: 1 },
						distance: 8_000,
						moving_time: 2_400,
						elapsed_time: 2_450,
						start_date: iso,
						start_date_local: iso,
					}),
					{
						status: 200,
						headers: {
							"content-type": "application/json",
							"X-RateLimit-Limit": "200,2000",
							"X-RateLimit-Usage": "7,52",
						},
					},
				);
			}
			return new Response("Not Found", { status: 404 });
		};

		const app = buildTestApp({
			now: () => BASE_NOW,
			stravaFetch,
			onLeaderboardChanged: (_env, eventIds, userId) => {
				changedNotifications.push({ eventIds, userId });
			},
		});

		const runner = await seedUser({ sex: "M" });
		const plainJoiner = await seedUser({ sex: "F" });

		// Store valid Strava token for `runner` so waitUntil(runUserBackfill) can call Strava API
		const stravaClient = new StravaClient({
			db: env.DB,
			clientId: env.STRAVA_CLIENT_ID,
			clientSecret: env.STRAVA_CLIENT_SECRET,
			tokenEncKey: env.TOKEN_ENC_KEY,
			now: () => BASE_NOW,
		});
		await stravaClient.storeTokens(runner.id, {
			access_token: "access-token-join-test",
			refresh_token: "refresh-token-join-test",
			expires_at: BASE_NOW + 7_200,
			scope: "read,activity:read_all",
		});

		const ev = await seedEvent({
			slug: "join-backfill-2026",
			status: "running",
			startAt: BASE_NOW - 10_000,
			endAt: BASE_NOW + 86_400,
		});
		const teamId = await seedTeam({ eventId: ev.id, name: "Đội Chiến Binh" });

		// 4a. Plain join WITHOUT ExecutionContext and with empty body (Content-Length: 0)
		const plainCookie = await signIn(app, plainJoiner.id);
		const plainRes = await callApi(app, "POST", `/api/events/${ev.slug}/join`, {
			cookie: plainCookie,
			headers: { "Content-Length": "0" },
		});
		expect(plainRes.status).toBe(200);
		expect(plainRes.headers.get("Cache-Control")).toBe("private, no-store");
		expect(await plainRes.json()).toEqual({
			joined: true,
			event: ev.slug,
			team_id: null,
			joined_at: BASE_NOW,
		});

		// Verify atomic creation of event_participants + backfill_jobs + immediate user_event_stats
		const plainJob = await env.DB.prepare(
			"SELECT status, next_page FROM backfill_jobs WHERE user_id = ?1",
		)
			.bind(plainJoiner.id)
			.first<{ status: string; next_page: number }>();
		expect(plainJob).toEqual({ status: "pending", next_page: 1 });

		const plainStats = await env.DB.prepare(
			"SELECT total_km, points_km, team_id FROM user_event_stats WHERE event_id = ?1 AND user_id = ?2",
		)
			.bind(ev.id, plainJoiner.id)
			.first<{ total_km: number; points_km: number; team_id: number | null }>();
		expect(plainStats).toEqual({ total_km: 0, points_km: 0, team_id: null });
		expect(changedNotifications).toEqual([
			{ eventIds: [ev.id], userId: plainJoiner.id },
		]);

		// 4b. Join WITH ExecutionContext + { team_id } -> waitUntil(runUserBackfill) executes and scores activity!
		const runnerCookie = await signIn(app, runner.id);
		const execCtx = createExecutionContext();
		const ctxRes = await callApi(app, "POST", `/api/events/${ev.slug}/join`, {
			cookie: runnerCookie,
			body: { team_id: teamId },
			executionCtx: execCtx,
		});
		expect(ctxRes.status).toBe(200);
		expect(await ctxRes.json()).toEqual({
			joined: true,
			event: ev.slug,
			team_id: teamId,
			joined_at: BASE_NOW,
		});

		await waitOnExecutionContext(execCtx);

		expect(stravaListCalls).toBeGreaterThanOrEqual(2);
		const runnerJob = await env.DB.prepare(
			"SELECT status FROM backfill_jobs WHERE user_id = ?1",
		)
			.bind(runner.id)
			.first<{ status: string }>();
		expect(runnerJob?.status).toBe("done");

		const runnerStats = await env.DB.prepare(
			"SELECT total_km, valid_activities, team_id FROM user_event_stats WHERE event_id = ?1 AND user_id = ?2",
		)
			.bind(ev.id, runner.id)
			.first<{
				total_km: number;
				valid_activities: number;
				team_id: number | null;
			}>();
		expect(runnerStats).toEqual({
			total_km: 8,
			valid_activities: 1,
			team_id: teamId,
		});
	});

	it("5) [BR-01] enforces team_lock_at, has_teams, cross-event team_id, and strict payload validation on POST /join and PUT /team", async () => {
		const notifications: Array<{
			eventIds: readonly number[];
			userId: number;
		}> = [];
		let currentNow = BASE_NOW;
		const app = buildTestApp({
			now: () => currentNow,
			onLeaderboardChanged: (_env, eventIds, userId) => {
				notifications.push({ eventIds, userId });
			},
		});

		const user1 = await seedUser();
		const user2 = await seedUser();
		const unjoinedUser = await seedUser();

		const teamLockAt = BASE_NOW + 1_800;
		const evTeams = await seedEvent({
			slug: "teams-lock-ev",
			status: "running",
			teamLockAt,
			hasTeams: 1,
		});
		const evOther = await seedEvent({
			slug: "other-teams-ev",
			status: "running",
			hasTeams: 1,
		});
		const evSolo = await seedEvent({
			slug: "solo-no-teams-ev",
			status: "running",
			hasTeams: 0,
			teamLockAt: null,
		});

		const teamA = await seedTeam({ eventId: evTeams.id, name: "Đội Alpha" });
		const teamB = await seedTeam({ eventId: evTeams.id, name: "Đội Beta" });
		const foreignTeam = await seedTeam({
			eventId: evOther.id,
			name: "Đội Giải Khác",
		});

		const cookie1 = await signIn(app, user1.id);
		const cookie2 = await signIn(app, user2.id);
		const unjoinedCookie = await signIn(app, unjoinedUser.id);

		// Strict schema validation on POST /join: unknown field, bad JSON, non-positive team_id
		await expectError(
			await callApi(app, "POST", `/api/events/${evTeams.slug}/join`, {
				cookie: cookie1,
				body: { team_id: teamA, extra: "nope" },
			}),
			400,
			"VALIDATION_ERROR",
		);
		await expectError(
			await callApi(app, "POST", `/api/events/${evTeams.slug}/join`, {
				cookie: cookie1,
				rawBody: "{bad-json",
				headers: { "Content-Type": "application/json" },
			}),
			400,
			"VALIDATION_ERROR",
		);
		await expectError(
			await callApi(app, "POST", `/api/events/${evTeams.slug}/join`, {
				cookie: cookie1,
				body: { team_id: 0 },
			}),
			400,
			"VALIDATION_ERROR",
		);

		// POST /join with team_id on event with has_teams = 0 -> 400 VALIDATION_ERROR
		await expectError(
			await callApi(app, "POST", `/api/events/${evSolo.slug}/join`, {
				cookie: cookie1,
				body: { team_id: teamA },
			}),
			400,
			"VALIDATION_ERROR",
		);

		// POST /join with cross-event team_id -> 400 VALIDATION_ERROR
		await expectError(
			await callApi(app, "POST", `/api/events/${evTeams.slug}/join`, {
				cookie: cookie1,
				body: { team_id: foreignTeam },
			}),
			400,
			"VALIDATION_ERROR",
		);

		// User1 joins teamA before team_lock_at -> 200
		const joinRes = await callApi(
			app,
			"POST",
			`/api/events/${evTeams.slug}/join`,
			{
				cookie: cookie1,
				body: { team_id: teamA },
			},
		);
		expect(joinRes.status).toBe(200);

		// PUT /team when not participating -> 404 NOT_FOUND
		await expectError(
			await callApi(app, "PUT", `/api/events/${evTeams.slug}/team`, {
				cookie: unjoinedCookie,
				body: { team_id: teamB },
			}),
			404,
			"NOT_FOUND",
		);

		// PUT /team with cross-event team_id -> 400 VALIDATION_ERROR
		await expectError(
			await callApi(app, "PUT", `/api/events/${evTeams.slug}/team`, {
				cookie: cookie1,
				body: { team_id: foreignTeam },
			}),
			400,
			"VALIDATION_ERROR",
		);

		// PUT /team with unknown field -> 400 VALIDATION_ERROR
		await expectError(
			await callApi(app, "PUT", `/api/events/${evTeams.slug}/team`, {
				cookie: cookie1,
				body: { team_id: teamB, reason: "extra" },
			}),
			400,
			"VALIDATION_ERROR",
		);

		// PUT /team on event without teams -> 400 VALIDATION_ERROR
		await callApi(app, "POST", `/api/events/${evSolo.slug}/join`, {
			cookie: cookie1,
		});
		await expectError(
			await callApi(app, "PUT", `/api/events/${evSolo.slug}/team`, {
				cookie: cookie1,
				body: { team_id: teamA },
			}),
			400,
			"VALIDATION_ERROR",
		);

		// PUT /team before team_lock_at -> 200 + updates user_event_stats.team_id + notifies DO
		notifications.length = 0;
		const changeRes = await callApi(
			app,
			"PUT",
			`/api/events/${evTeams.slug}/team`,
			{
				cookie: cookie1,
				body: { team_id: teamB },
			},
		);
		expect(changeRes.status).toBe(200);
		expect(changeRes.headers.get("Cache-Control")).toBe("private, no-store");
		expect(await changeRes.json()).toEqual({
			joined: true,
			event: evTeams.slug,
			team_id: teamB,
		});

		const statsAfterChange = await env.DB.prepare(
			"SELECT team_id FROM user_event_stats WHERE event_id = ?1 AND user_id = ?2",
		)
			.bind(evTeams.id, user1.id)
			.first<{ team_id: number | null }>();
		expect(statsAfterChange?.team_id).toBe(teamB);
		expect(notifications).toEqual([
			{ eventIds: [evTeams.id], userId: user1.id },
		]);

		// Advance clock to exact team_lock_at -> both PUT /team and POST /join with team_id return 409 TEAM_LOCKED
		currentNow = teamLockAt;
		await expectError(
			await callApi(app, "PUT", `/api/events/${evTeams.slug}/team`, {
				cookie: cookie1,
				body: { team_id: teamA },
			}),
			409,
			"TEAM_LOCKED",
		);
		await expectError(
			await callApi(app, "POST", `/api/events/${evTeams.slug}/join`, {
				cookie: cookie2,
				body: { team_id: teamA },
			}),
			409,
			"TEAM_LOCKED",
		);

		// Joining WITHOUT team_id after team_lock_at while event is running is still allowed
		const soloJoinAfterLock = await callApi(
			app,
			"POST",
			`/api/events/${evTeams.slug}/join`,
			{ cookie: cookie2, body: {} },
		);
		expect(soloJoinAfterLock.status).toBe(200);
	});

	it("6) [BR-19] allows blocked users (event-scoped or global user_blocks) to GET events & event detail (200), while rejecting POST /join and PUT /team with 403 BLOCKED", async () => {
		const app = buildTestApp({ now: () => BASE_NOW });
		const admin = await seedUser({ role: "admin" });
		const eventBlockedUser = await seedUser();
		const globalBlockedUser = await seedUser();

		const ev1 = await seedEvent({ slug: "block-ev-1", status: "running" });
		const ev2 = await seedEvent({ slug: "block-ev-2", status: "running" });
		const team1 = await seedTeam({ eventId: ev1.id, name: "Đội 1" });
		const team2 = await seedTeam({ eventId: ev1.id, name: "Đội 2" });

		// eventBlockedUser joins ev1 first, THEN gets event-blocked on ev1 (so we can test PUT /team too!)
		const ebCookie = await signIn(app, eventBlockedUser.id);
		const gbCookie = await signIn(app, globalBlockedUser.id);

		const initialJoin = await callApi(
			app,
			"POST",
			`/api/events/${ev1.slug}/join`,
			{ cookie: ebCookie, body: { team_id: team1 } },
		);
		expect(initialJoin.status).toBe(200);

		await env.DB.batch([
			env.DB.prepare(
				`INSERT INTO user_blocks (
					user_id, event_id, status, reason_code, reason_public, reason_internal, blocked_by, blocked_at
				) VALUES (?1, ?2, 'active', 'TAMPERED_DATA', 'Chặn tại giải 1', 'Nội bộ', ?3, ?4)`,
			).bind(eventBlockedUser.id, ev1.id, admin.id, BASE_NOW - 10),
			env.DB.prepare(
				`INSERT INTO user_blocks (
					user_id, event_id, status, reason_code, reason_public, reason_internal, blocked_by, blocked_at, expires_at
				) VALUES (?1, NULL, 'active', 'SHARED_ACCOUNT', 'Chặn toàn hệ thống', 'Nội bộ', ?2, ?3, ?4)`,
			).bind(globalBlockedUser.id, admin.id, BASE_NOW - 10, BASE_NOW + 3_600),
		]);

		// Both blocked users can still read GET /api/events and GET /api/events/:slug (200)
		for (const cookie of [ebCookie, gbCookie]) {
			expect(
				(await callApi(app, "GET", "/api/events", { cookie })).status,
			).toBe(200);
			expect(
				(await callApi(app, "GET", `/api/events/${ev1.slug}`, { cookie }))
					.status,
			).toBe(200);
		}

		// Event-blocked user: PUT /team on ev1 -> 403 BLOCKED; POST /join on ev1 -> 403 BLOCKED; POST /join on ev2 -> 200 OK!
		await expectError(
			await callApi(app, "PUT", `/api/events/${ev1.slug}/team`, {
				cookie: ebCookie,
				body: { team_id: team2 },
			}),
			403,
			"BLOCKED",
		);
		await expectError(
			await callApi(app, "POST", `/api/events/${ev1.slug}/join`, {
				cookie: ebCookie,
			}),
			403,
			"BLOCKED",
		);
		expect(
			(
				await callApi(app, "POST", `/api/events/${ev2.slug}/join`, {
					cookie: ebCookie,
				})
			).status,
		).toBe(200);

		// Globally blocked user: POST /join on both ev1 and ev2 -> 403 BLOCKED
		await expectError(
			await callApi(app, "POST", `/api/events/${ev1.slug}/join`, {
				cookie: gbCookie,
			}),
			403,
			"BLOCKED",
		);
		await expectError(
			await callApi(app, "POST", `/api/events/${ev2.slug}/join`, {
				cookie: gbCookie,
			}),
			403,
			"BLOCKED",
		);
	});

	it("7) [BR-02] enforces duplicate join (409 ALREADY_JOINED, including race-condition rollback), registration windows & statuses (409 EVENT_NOT_JOINABLE), and pre-start leave cleanup vs post-start 409 LEAVE_NOT_ALLOWED", async () => {
		const notifications: Array<{
			eventIds: readonly number[];
			userId: number;
		}> = [];
		let currentNow = BASE_NOW;
		const app = buildTestApp({
			now: () => currentNow,
			onLeaderboardChanged: (_env, eventIds, userId) => {
				notifications.push({ eventIds, userId });
			},
		});

		const admin = await seedUser({ role: "admin" });
		const runner = await seedUser();
		const cookie = await signIn(app, runner.id);
		const adminCookie = await signIn(app, admin.id);

		// Non-joinable events: before registration_open_at, after end_at, grace, awaiting_finalize, finalized, locked
		const evNotOpenYet = await seedEvent({
			slug: "not-open-yet",
			status: "upcoming",
			registrationOpenAt: BASE_NOW + 3_600,
			startAt: BASE_NOW + 7_200,
			endAt: BASE_NOW + 86_400,
		});
		const evPastEnd = await seedEvent({
			slug: "past-end-running",
			status: "running",
			registrationOpenAt: BASE_NOW - 86_400,
			startAt: BASE_NOW - 50_000,
			endAt: BASE_NOW - 1,
		});
		const evGrace = await seedEvent({ slug: "grace-ev", status: "grace" });
		const evAwaiting = await seedEvent({
			slug: "awaiting-ev",
			status: "awaiting_finalize",
		});
		const evFinalized = await seedEvent({
			slug: "finalized-ev",
			status: "finalized",
		});
		const evLocked = await seedEvent({
			slug: "locked-join-ev",
			status: "running",
			blockedAt: BASE_NOW - 10,
			blockedBy: admin.id,
			blockedReason: "Đang khoá sự kiện",
		});

		for (const ev of [
			evNotOpenYet,
			evPastEnd,
			evGrace,
			evAwaiting,
			evFinalized,
		]) {
			await expectError(
				await callApi(app, "POST", `/api/events/${ev.slug}/join`, { cookie }),
				409,
				"EVENT_NOT_JOINABLE",
			);
		}
		// Admin can see locked event via loadVisibleEvent, but POST /join still rejects with 409 EVENT_NOT_JOINABLE
		await expectError(
			await callApi(app, "POST", `/api/events/${evLocked.slug}/join`, {
				cookie: adminCookie,
			}),
			409,
			"EVENT_NOT_JOINABLE",
		);

		// Upcoming event lifecycle: join -> duplicate join (409) -> leave before start_at (200 + cleanup) -> leave again (404)
		const upcomingStart = BASE_NOW + 7_200;
		const evUpcoming = await seedEvent({
			slug: "upcoming-leave-ev",
			status: "upcoming",
			registrationOpenAt: BASE_NOW - 3_600,
			startAt: upcomingStart,
			endAt: upcomingStart + 86_400,
		});

		// Seed an activity inside upcoming window to verify leave cleans both activity_results & user_event_stats
		await seedActivity({
			userId: runner.id,
			startAt: upcomingStart + 600,
			distanceM: 5_000,
			movingTimeS: 1_500,
		});

		const joinOk = await callApi(
			app,
			"POST",
			`/api/events/${evUpcoming.slug}/join`,
			{ cookie },
		);
		expect(joinOk.status).toBe(200);

		// Duplicate join -> 409 ALREADY_JOINED
		await expectError(
			await callApi(app, "POST", `/api/events/${evUpcoming.slug}/join`, {
				cookie,
			}),
			409,
			"ALREADY_JOINED",
		);

		// Verify stats & activity_results exist before leave
		expect(
			await env.DB.prepare(
				"SELECT COUNT(*) AS c FROM user_event_stats WHERE event_id = ?1 AND user_id = ?2",
			)
				.bind(evUpcoming.id, runner.id)
				.first<{ c: number }>(),
		).toEqual({ c: 1 });
		expect(
			await env.DB.prepare(
				"SELECT COUNT(*) AS c FROM activity_results WHERE event_id = ?1 AND user_id = ?2",
			)
				.bind(evUpcoming.id, runner.id)
				.first<{ c: number }>(),
		).toEqual({ c: 1 });

		// Leave before start_at -> 200 + cleans stats & activity_results + notifies DO
		notifications.length = 0;
		const leaveOk = await callApi(
			app,
			"POST",
			`/api/events/${evUpcoming.slug}/leave`,
			{ cookie },
		);
		expect(leaveOk.status).toBe(200);
		expect(leaveOk.headers.get("Cache-Control")).toBe("private, no-store");
		expect(await leaveOk.json()).toEqual({
			joined: false,
			event: evUpcoming.slug,
		});
		expect(notifications).toEqual([
			{ eventIds: [evUpcoming.id], userId: runner.id },
		]);

		expect(
			await env.DB.prepare(
				"SELECT COUNT(*) AS c FROM event_participants WHERE event_id = ?1 AND user_id = ?2",
			)
				.bind(evUpcoming.id, runner.id)
				.first<{ c: number }>(),
		).toEqual({ c: 0 });
		expect(
			await env.DB.prepare(
				"SELECT COUNT(*) AS c FROM user_event_stats WHERE event_id = ?1 AND user_id = ?2",
			)
				.bind(evUpcoming.id, runner.id)
				.first<{ c: number }>(),
		).toEqual({ c: 0 });
		expect(
			await env.DB.prepare(
				"SELECT COUNT(*) AS c FROM activity_results WHERE event_id = ?1 AND user_id = ?2",
			)
				.bind(evUpcoming.id, runner.id)
				.first<{ c: number }>(),
		).toEqual({ c: 0 });

		// Leave when not participating -> 404 NOT_FOUND
		await expectError(
			await callApi(app, "POST", `/api/events/${evUpcoming.slug}/leave`, {
				cookie,
			}),
			404,
			"NOT_FOUND",
		);

		// Re-join upcoming event, then advance clock to start_at -> POST /leave returns 409 LEAVE_NOT_ALLOWED
		expect(
			(
				await callApi(app, "POST", `/api/events/${evUpcoming.slug}/join`, {
					cookie,
				})
			).status,
		).toBe(200);
		currentNow = upcomingStart;
		await expectError(
			await callApi(app, "POST", `/api/events/${evUpcoming.slug}/leave`, {
				cookie,
			}),
			409,
			"LEAVE_NOT_ALLOWED",
		);

		// Running event -> POST /leave returns 409 LEAVE_NOT_ALLOWED
		const evRunning = await seedEvent({
			slug: "running-no-leave-ev",
			status: "running",
			startAt: BASE_NOW - 3_600,
			endAt: BASE_NOW + 86_400,
		});
		await callApi(app, "POST", `/api/events/${evRunning.slug}/join`, {
			cookie,
		});
		await expectError(
			await callApi(app, "POST", `/api/events/${evRunning.slug}/leave`, {
				cookie,
			}),
			409,
			"LEAVE_NOT_ALLOWED",
		);

		// Simulate concurrent UNIQUE constraint race inside db.batch -> translated to 409 ALREADY_JOINED & rolls back backfill_jobs
		const raceUser = await seedUser();
		const raceCookie = await signIn(app, raceUser.id);
		const evRace = await seedEvent({ slug: "race-cond-ev", status: "running" });

		const raceDbProxy = new Proxy(env.DB, {
			get(target, prop, receiver) {
				if (prop === "batch") {
					return async (stmts: D1PreparedStatement[]) => {
						// Another request inserts the participant right before our batch executes!
						await target
							.prepare(
								"INSERT INTO event_participants (event_id, user_id, team_id, joined_at) VALUES (?1, ?2, NULL, ?3)",
							)
							.bind(evRace.id, raceUser.id, currentNow - 1)
							.run();
						return target.batch(stmts);
					};
				}
				const value = Reflect.get(target, prop, receiver);
				return typeof value === "function" ? value.bind(target) : value;
			},
		});

		const raceRes = await callApi(
			app,
			"POST",
			`/api/events/${evRace.slug}/join`,
			{
				cookie: raceCookie,
				customEnv: { ...env, DB: raceDbProxy },
			},
		);
		await expectError(raceRes, 409, "ALREADY_JOINED");

		// Verify prepareEnqueueBackfill in the failed batch was rolled back atomically!
		const rolledBackJob = await env.DB.prepare(
			"SELECT user_id FROM backfill_jobs WHERE user_id = ?1",
		)
			.bind(raceUser.id)
			.first();
		expect(rolledBackJob).toBeNull();
	});

	it("8) [BR-27] measures and bounds D1 read/write statement & batch counts across all 5 endpoints", async () => {
		const app = buildTestApp({ now: () => BASE_NOW });
		const user = await seedUser();
		const cookie = await signIn(app, user.id);

		const ev = await seedEvent({
			slug: "quota-measure-ev",
			status: "upcoming",
			registrationOpenAt: BASE_NOW - 3_600,
			startAt: BASE_NOW + 3_600,
			endAt: BASE_NOW + 86_400,
			teamLockAt: BASE_NOW + 10_000,
		});
		const team1 = await seedTeam({ eventId: ev.id, name: "Đội Quota 1" });
		const team2 = await seedTeam({ eventId: ev.id, name: "Đội Quota 2" });

		const measure = async (
			method: string,
			path: string,
			body?: unknown,
		): Promise<{ status: number; stats: DbTelemetry }> => {
			const { db, stats } = wrapTelemetryDb(env.DB);
			const res = await callApi(app, method, path, {
				cookie,
				body,
				customEnv: { ...env, DB: db },
			});
			return { status: res.status, stats };
		};

		const listM = await measure("GET", "/api/events");
		expect(listM.status).toBe(200);
		// 1 getSession + 1 LIST_EVENTS_SQL = 2 statements, 0 writes
		expect(listM.stats.preparedSqls).toHaveLength(2);
		expect(listM.stats.rowsWritten).toBe(0);

		const detailM = await measure("GET", `/api/events/${ev.slug}`);
		expect(detailM.status).toBe(200);
		// 1 getSession + 1 loadVisibleEvent + 1 batch(3) = 5 prepared statements, 1 batch, 0 writes
		expect(detailM.stats.batchSizes).toEqual([3]);
		expect(detailM.stats.rowsWritten).toBe(0);

		const joinM = await measure("POST", `/api/events/${ev.slug}/join`, {
			team_id: team1,
		});
		expect(joinM.status).toBe(200);
		// Writes: 1 atomic join+backfill batch(2) + 1 evaluateUser batch(2)
		expect(joinM.stats.batchSizes).toEqual([2, 2]);
		expect(joinM.stats.rowsWritten).toBeGreaterThanOrEqual(3);

		const teamM = await measure("PUT", `/api/events/${ev.slug}/team`, {
			team_id: team2,
		});
		expect(teamM.status).toBe(200);
		// 1 read batch(2) + 1 UPDATE event_participants + 1 evaluateUser batch(2)
		expect(teamM.stats.batchSizes).toEqual([2, 2]);
		expect(teamM.stats.rowsWritten).toBeGreaterThanOrEqual(2);

		const leaveM = await measure("POST", `/api/events/${ev.slug}/leave`);
		expect(leaveM.status).toBe(200);
		// 1 DELETE event_participants + 1 evaluateUser cleanup batch(2)
		expect(leaveM.stats.batchSizes).toEqual([2]);
		expect(leaveM.stats.rowsWritten).toBeGreaterThanOrEqual(2);
	});

	it("9) [BR-01, BR-27] handles finalized-event revoked anonymization in GET /:slug, idempotent same-team PUT /:slug/team, empty JSON body on POST /:slug/join, and strict outgoing safeParse failure -> 500 INTERNAL", async () => {
		const app = buildTestApp({ now: () => BASE_NOW });
		const viewer = await seedUser({ displayName: "VĐV Xem" });
		const revokedCap = await seedUser({ displayName: "Đội Trưởng Cũ" });
		const cookie = await signIn(app, viewer.id);

		// 9a. Finalized event preserves anonymized revoked captain & revoked stats
		const evFinal = await seedEvent({
			slug: "finalized-revoked-detail",
			status: "running",
			startAt: BASE_NOW - 100_000,
			endAt: BASE_NOW - 10_000,
		});
		const finalTeam = await seedTeam({
			eventId: evFinal.id,
			name: "Đội Chung Cuộc",
			captainUserId: revokedCap.id,
		});
		await env.DB.prepare(
			"INSERT INTO event_participants (event_id, user_id, team_id, joined_at) VALUES (?1, ?2, ?3, ?4)",
		)
			.bind(evFinal.id, revokedCap.id, finalTeam, BASE_NOW - 90_000)
			.run();
		await seedActivity({
			userId: revokedCap.id,
			startAt: BASE_NOW - 80_000,
			distanceM: 7_500,
			movingTimeS: 2_200,
		});
		await evaluateUser(env.DB, evFinal.id, revokedCap.id, BASE_NOW - 15_000);

		// Finalize event, then revoke captain (note: on real revoke activities are deleted, stats remain for finalized events)
		await env.DB.prepare(
			"UPDATE events SET status = 'finalized', finalized_at = ?1 WHERE id = ?2",
		)
			.bind(BASE_NOW - 5_000, evFinal.id)
			.run();
		const anonStmt = await prepareAnonymizeUser(env.DB, {
			userId: revokedCap.id,
			stravaAthleteId: revokedCap.athleteId,
			athleteHashKey: env.ATHLETE_HASH_KEY,
			now: BASE_NOW - 1_000,
		});
		await anonStmt.run();

		const finalDetailRes = await callApi(
			app,
			"GET",
			`/api/events/${evFinal.slug}`,
			{ cookie },
		);
		expect(finalDetailRes.status).toBe(200);
		const finalDetail = eventDetailSchema.parse(await finalDetailRes.json());
		expect(finalDetail.participant_count).toBe(1);
		expect(finalDetail.total_km_event).toBeGreaterThan(0);
		expect(finalDetail.teams).toEqual([
			{
				id: finalTeam,
				name: "Đội Chung Cuộc",
				captain_user_id: revokedCap.id,
				captain_display_name: `VĐV đã rời #${revokedCap.id}`,
				member_count: 1,
			},
		]);

		// [BR-15] Post-finalize active user_blocks (event or global) must NOT alter finalized total_km_event or valid_activities_count
		const frozenTotalKm = finalDetail.total_km_event;
		const frozenValidCount = finalDetail.valid_activities_count;
		const blockerAdmin = await seedUser({ role: "admin" });
		await env.DB.prepare(
			`INSERT INTO user_blocks (
				user_id, event_id, status, reason_code, reason_public, reason_internal, blocked_by, blocked_at
			) VALUES (?1, NULL, 'active', 'RULE_VIOLATION', 'Chặn ở giải sau', 'Nội bộ', ?2, ?3)`,
		)
			.bind(revokedCap.id, blockerAdmin.id, BASE_NOW)
			.run();
		const finalAfterBlockRes = await callApi(
			app,
			"GET",
			`/api/events/${evFinal.slug}`,
			{ cookie },
		);
		expect(finalAfterBlockRes.status).toBe(200);
		const finalAfterBlock = eventDetailSchema.parse(
			await finalAfterBlockRes.json(),
		);
		expect(finalAfterBlock.total_km_event).toBe(frozenTotalKm);
		expect(finalAfterBlock.valid_activities_count).toBe(frozenValidCount);

		// 9b. Empty string body with Content-Type: application/json on POST /join + idempotent PUT /team with same team_id
		const evIdem = await seedEvent({ slug: "idem-team-ev", status: "running" });
		const idemTeam = await seedTeam({
			eventId: evIdem.id,
			name: "Đội Giữ Nguyên",
		});

		const emptyJsonJoin = await callApi(
			app,
			"POST",
			`/api/events/${evIdem.slug}/join`,
			{
				cookie,
				rawBody: "   ",
				headers: { "Content-Type": "application/json" },
			},
		);
		expect(emptyJsonJoin.status).toBe(200);

		expect(
			(
				await callApi(app, "PUT", `/api/events/${evIdem.slug}/team`, {
					cookie,
					body: { team_id: idemTeam },
				})
			).status,
		).toBe(200);
		// Second PUT with identical team_id remains 200 OK
		const secondPut = await callApi(
			app,
			"PUT",
			`/api/events/${evIdem.slug}/team`,
			{
				cookie,
				body: { team_id: idemTeam },
			},
		);
		expect(secondPut.status).toBe(200);

		// 9b-2. Oversized > 4KB body rejected immediately with 400 VALIDATION_ERROR on both join and PUT /team
		const oversizedPayload = JSON.stringify({
			team_id: idemTeam,
			pad: "x".repeat(5_000),
		});
		const oversizedJoin = await callApi(
			app,
			"POST",
			`/api/events/${evIdem.slug}/join`,
			{
				cookie,
				rawBody: oversizedPayload,
				headers: { "Content-Type": "application/json" },
			},
		);
		await expectError(oversizedJoin, 400, "VALIDATION_ERROR");

		const oversizedTeam = await callApi(
			app,
			"PUT",
			`/api/events/${evIdem.slug}/team`,
			{
				cookie,
				rawBody: oversizedPayload,
				headers: { "Content-Type": "application/json" },
			},
		);
		await expectError(oversizedTeam, 400, "VALIDATION_ERROR");

		// 9b-3. Admin previewing unpublished event cannot join/leave/change team (409), and blocked user cannot leave (403 BLOCKED)
		const adminUser = await seedUser({ role: "admin" });
		const adminCookie = await signIn(app, adminUser.id);
		const evUnpub = await seedEvent({
			status: "upcoming",
			published: 0,
			hasTeams: 1,
			startAt: BASE_NOW + 10_000,
			endAt: BASE_NOW + 90_000,
			teamLockAt: BASE_NOW + 50_000,
		});
		const unpubTeam = await seedTeam({ eventId: evUnpub.id, name: "Đội Ẩn" });
		await expectError(
			await callApi(app, "POST", `/api/events/${evUnpub.slug}/join`, {
				cookie: adminCookie,
			}),
			409,
			"EVENT_NOT_JOINABLE",
		);
		await expectError(
			await callApi(app, "POST", `/api/events/${evUnpub.slug}/leave`, {
				cookie: adminCookie,
			}),
			409,
			"LEAVE_NOT_ALLOWED",
		);
		await expectError(
			await callApi(app, "PUT", `/api/events/${evUnpub.slug}/team`, {
				cookie: adminCookie,
				body: { team_id: unpubTeam },
			}),
			409,
			"TEAM_LOCKED",
		);

		const leaveMember = await seedUser();
		const leaveCookie = await signIn(app, leaveMember.id);
		const evBlockLeave = await seedEvent({
			status: "upcoming",
			startAt: BASE_NOW + 10_000,
			endAt: BASE_NOW + 90_000,
		});
		expect(
			(
				await callApi(app, "POST", `/api/events/${evBlockLeave.slug}/join`, {
					cookie: leaveCookie,
				})
			).status,
		).toBe(200);
		await env.DB.prepare(
			`INSERT INTO user_blocks (
				user_id, event_id, status, reason_code, reason_public, reason_internal, blocked_by, blocked_at
			) VALUES (?1, ?2, 'active', 'TAMPERED_DATA', 'Tài khoản bị khoá', 'Audit', ?3, ?4)`,
		)
			.bind(leaveMember.id, evBlockLeave.id, adminUser.id, BASE_NOW)
			.run();
		await expectError(
			await callApi(app, "POST", `/api/events/${evBlockLeave.slug}/leave`, {
				cookie: leaveCookie,
			}),
			403,
			"BLOCKED",
		);

		// 9c. Outgoing Zod safeParse failure (e.g. negative grace_hours from corrupted DB row) -> 500 INTERNAL without leaking Zod paths
		const corruptProjectionDb = new Proxy(env.DB, {
			get(target, prop, receiver) {
				if (prop === "prepare") {
					return (sql: string) => {
						const stmt = target.prepare(sql);
						if (
							!sql.includes("FROM events") ||
							!sql.includes("WHERE slug = ?1")
						) {
							return stmt;
						}
						return new Proxy(stmt, {
							get(sTarget, sProp, sReceiver) {
								if (sProp === "bind") {
									return (...args: unknown[]) => {
										const bound = sTarget.bind(...args);
										return new Proxy(bound, {
											get(bTarget, bProp, bReceiver) {
												if (bProp === "first") {
													return async () => {
														const row =
															await bTarget.first<Record<string, unknown>>();
														return row ? { ...row, grace_hours: -5 } : null;
													};
												}
												const v = Reflect.get(bTarget, bProp, bReceiver);
												return typeof v === "function" ? v.bind(bTarget) : v;
											},
										});
									};
								}
								const v = Reflect.get(sTarget, sProp, sReceiver);
								return typeof v === "function" ? v.bind(sTarget) : v;
							},
						});
					};
				}
				const value = Reflect.get(target, prop, receiver);
				return typeof value === "function" ? value.bind(target) : value;
			},
		});

		const badProjRes = await callApi(app, "GET", `/api/events/${evIdem.slug}`, {
			cookie,
			customEnv: { ...env, DB: corruptProjectionDb },
		});
		expect(badProjRes.status).toBe(500);
		const badProjErr = errorResponseSchema.parse(await badProjRes.json());
		expect(badProjErr.error).toEqual({
			code: "INTERNAL",
			message: "Event response projection failed",
		});
	});
});
