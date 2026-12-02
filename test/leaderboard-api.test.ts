import {
	createExecutionContext,
	env,
	runDurableObjectAlarm,
	runInDurableObject,
	waitOnExecutionContext,
} from "cloudflare:test";
import { errorResponseSchema } from "@shared/errors";
import type { EventStatus } from "@shared/events";
import {
	leaderboardResponseSchema,
	teamDetailResponseSchema,
} from "@shared/leaderboard";
import {
	type BackfillStatus,
	CONSENT_VERSION,
	type MyActivityStatus,
	myProgressSchema,
} from "@shared/me";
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
import type { LeaderboardRouteOptions } from "../src/routes/leaderboard";

const ORIGIN = "https://race.tenclb.vn";
// 2026-12-15T18:00:00Z -> 2026-12-16 01:00:00 ICT (Asia/Ho_Chi_Minh, UTC+7)
// Chọn thời điểm qua nửa đêm theo giờ Việt Nam nhưng vẫn là ngày hôm trước theo UTC để bắt lỗi lệch múi giờ.
const BASE_NOW = 1_797_357_600;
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
	"polyline_hash",
	"stream_hash",
	"metrics_json",
	"gear_id",
] as const;

let seq = 86_000_000;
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

function buildTestApp(options: LeaderboardRouteOptions & AppOptions = {}) {
	const app = createApp({ requestLogSink: () => {}, ...options });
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
	input: string,
	init: RequestInit = {},
	customEnv: Env = env,
): Promise<Response> {
	const ctx = createExecutionContext();
	const res = await app.fetch(new Request(input, init), customEnv, ctx);
	await waitOnExecutionContext(ctx);
	return res;
}

async function loginCookieFor(
	app: ReturnType<typeof buildTestApp>,
	userId: number,
): Promise<string> {
	const res = await execFetch(app, `${ORIGIN}/auth/test-login/${userId}`, {
		method: "POST",
		headers: { Origin: ORIGIN },
	});
	expect(res.status).toBe(204);
	const setCookie = res.headers.get("set-cookie");
	if (!setCookie) {
		throw new Error("Expected Set-Cookie header from test login");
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

function makeRules(overrides?: Partial<Rules>): Rules {
	return {
		...structuredClone(DEFAULT_RULES),
		...overrides,
	};
}

async function seedUser(
	opts: {
		displayName?: string;
		sex?: "M" | "F" | null;
		role?: UserRole;
		status?: UserStatus;
		consentVersion?: number | null;
		consentAt?: number | null;
		stravaAthleteHash?: string | null;
	} = {},
): Promise<{ id: number; athleteId: number }> {
	const current = nextSeq();
	const athleteId = opts.status === "revoked" ? -current : current;
	const consentVersion =
		opts.consentVersion === undefined ? CONSENT_VERSION : opts.consentVersion;
	const consentAt =
		opts.consentAt === undefined
			? consentVersion !== null
				? BASE_NOW - 3_600
				: null
			: opts.consentAt;

	const row = await env.DB.prepare(
		`INSERT INTO users (
			strava_athlete_id, display_name, avatar_url, sex, role, status,
			strava_athlete_hash, consent_at, consent_version
		) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
		RETURNING id`,
	)
		.bind(
			athleteId,
			opts.displayName ?? `Runner #${current}`,
			`https://dgalywyr863hv.cloudfront.net/avatar-${current}.jpg`,
			opts.sex === undefined ? "M" : opts.sex,
			opts.role ?? "member",
			opts.status ?? "active",
			opts.stravaAthleteHash ?? null,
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
		status?: EventStatus;
		timezone?: string;
		startAt?: number;
		endAt?: number;
		hasTeams?: 0 | 1;
		published?: 0 | 1;
		blockedAt?: number | null;
		blockedBy?: number | null;
		blockedReason?: string | null;
		rules?: Rules;
		rawRulesJson?: string;
	} = {},
): Promise<{ id: number; slug: string }> {
	const current = nextSeq();
	const slug = opts.slug ?? `ev-t36-${current}`;
	const status = opts.status ?? "running";
	const startAt = opts.startAt ?? START_AT;
	const endAt = opts.endAt ?? END_AT;
	const blockedAt = opts.blockedAt ?? null;
	const rulesJson =
		opts.rawRulesJson ?? JSON.stringify(opts.rules ?? DEFAULT_RULES);

	const row = await env.DB.prepare(
		`INSERT INTO events (
			slug, name, description, category, timezone,
			registration_open_at, start_at, end_at, team_lock_at, grace_hours, has_teams,
			status, rules_json, published, featured,
			blocked_at, blocked_reason, blocked_by, finalized_at
		) VALUES (
			?1, ?2, 'Sự kiện kiểm thử T3.6', 'challenge', ?3,
			?4, ?5, ?6, ?7, 72, ?8,
			?9, ?10, ?11, 0,
			?12, ?13, ?14, ?15
		)
		RETURNING id`,
	)
		.bind(
			slug,
			`Giải ${slug}`,
			opts.timezone ?? "Asia/Ho_Chi_Minh",
			startAt - 86_400,
			startAt,
			endAt,
			endAt - 86_400,
			opts.hasTeams ?? 1,
			status,
			rulesJson,
			opts.published ?? 1,
			blockedAt,
			blockedAt !== null
				? (opts.blockedReason ?? "Khoá sự kiện để bảo trì hệ thống")
				: null,
			blockedAt !== null ? (opts.blockedBy ?? null) : null,
			status === "finalized" ? endAt + 3_600 : null,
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

async function seedParticipantStats(params: {
	eventId: number;
	userId: number;
	teamId?: number | null;
	pointsKm: number;
	totalKm: number;
	validDays: number;
	validActivities?: number;
	finished?: boolean;
	blocked?: boolean;
	reachedAt?: number | null;
}): Promise<void> {
	await env.DB.batch([
		env.DB.prepare(
			`INSERT INTO event_participants (event_id, user_id, team_id, joined_at)
			 VALUES (?1, ?2, ?3, ?4)`,
		).bind(params.eventId, params.userId, params.teamId ?? null, START_AT),
		env.DB.prepare(
			`INSERT INTO user_event_stats (
				event_id, user_id, team_id, total_km, points_km,
				valid_days, valid_activities, finished, blocked, reached_at, updated_at
			) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)`,
		).bind(
			params.eventId,
			params.userId,
			params.teamId ?? null,
			params.totalKm,
			params.pointsKm,
			params.validDays,
			params.validActivities ?? Math.max(params.validDays, 0),
			params.finished ? 1 : 0,
			params.blocked ? 1 : 0,
			params.reachedAt ?? null,
			BASE_NOW,
		),
	]);
}

async function seedUserBlock(params: {
	userId: number;
	adminId: number;
	eventId: number | null;
	reasonPublic: string;
	reasonInternal: string;
	expiresAt?: number | null;
}): Promise<number> {
	const row = await env.DB.prepare(
		`INSERT INTO user_blocks (
			user_id, event_id, status, reason_code, reason_public, reason_internal, blocked_by, blocked_at, expires_at
		) VALUES (?1, ?2, 'active', 'RULE_VIOLATION', ?3, ?4, ?5, ?6, ?7)
		RETURNING id`,
	)
		.bind(
			params.userId,
			params.eventId,
			params.reasonPublic,
			params.reasonInternal,
			params.adminId,
			BASE_NOW - 600,
			params.expiresAt ?? null,
		)
		.first<{ id: number }>();
	if (!row) {
		throw new Error("Failed to seed user_block");
	}
	return row.id;
}

async function seedActivityResult(params: {
	eventId: number;
	userId: number;
	startAt: number;
	localDate: string;
	distanceKm: number;
	pointsKm: number;
	countedKm?: number;
	multiplier?: number;
	autoStatus?: MyActivityStatus;
	finalStatus?: MyActivityStatus;
	reasons?: readonly string[];
	riskScore?: number;
	deletedAt?: number | null;
}): Promise<number> {
	const activityId = 1_500_000_000 + nextSeq();
	const autoStatus = params.autoStatus ?? "valid";
	const finalStatus = params.finalStatus ?? autoStatus;
	const countedKm = params.countedKm ?? params.distanceKm;
	const multiplier = params.multiplier ?? 1;

	await env.DB.batch([
		env.DB.prepare(
			`INSERT INTO activities (
				id, user_id, sport_type, name, distance_m, moving_time_s, elapsed_time_s,
				start_at, has_gps, gear_id, polyline_hash, stream_hash, metrics_json,
				first_seen_at, fetched_at, deleted_at
			) VALUES (
				?1, ?2, 'Run', 'Secret Activity Name Never Leak', ?3, 3000, 3120,
				?4, 1, 'g99999', 'poly_secret_hash', 'stream_secret_hash', '{"peak_speed_60s":5.2}',
				?5, ?5, ?6
			)`,
		).bind(
			activityId,
			params.userId,
			params.distanceKm * 1000,
			params.startAt,
			params.startAt + 3200,
			params.deletedAt ?? null,
		),
		env.DB.prepare(
			`INSERT INTO activity_results (
				event_id, activity_id, user_id, auto_status, reasons_json, risk_score,
				final_status, local_date, distance_km, counted_km, multiplier, points_km, evaluated_at
			) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)`,
		).bind(
			params.eventId,
			activityId,
			params.userId,
			autoStatus,
			JSON.stringify(params.reasons ?? []),
			params.riskScore ?? 42,
			finalStatus,
			params.localDate,
			params.distanceKm,
			countedKm,
			multiplier,
			params.pointsKm,
			BASE_NOW,
		),
	]);

	return activityId;
}

describe("T3.6 — Leaderboard, Team Detail & My Progress API", () => {
	describe("Auth, consent, visibility & Cache-Control guards", () => {
		it("[BR-25] returns 401 UNAUTHENTICATED for guests across leaderboard, team detail, and /me", async () => {
			const app = buildTestApp({ now: () => BASE_NOW });
			const event = await seedEvent();
			const teamId = await seedTeam({ eventId: event.id, name: "Đội A" });

			const paths = [
				`/api/events/${event.slug}/leaderboard`,
				`/api/events/${event.slug}/teams/${teamId}`,
				`/api/events/${event.slug}/me`,
			];

			for (const path of paths) {
				const res = await execFetch(app, `${ORIGIN}${path}`);
				expect(res.status).toBe(401);
				expect(res.headers.get("cache-control")).toBe("private, no-store");
				const err = errorResponseSchema.parse(await res.json());
				expect(err.error.code).toBe("UNAUTHENTICATED");
			}
		});

		it("[BR-25] returns 403 CONSENT_REQUIRED when user has not accepted current CONSENT_VERSION", async () => {
			const app = buildTestApp({ now: () => BASE_NOW });
			const noConsent = await seedUser({ consentVersion: null });
			const oldConsent = await seedUser({
				consentVersion: CONSENT_VERSION - 1,
			});
			const event = await seedEvent();
			const teamId = await seedTeam({ eventId: event.id, name: "Đội B" });

			for (const u of [noConsent, oldConsent]) {
				const cookie = await loginCookieFor(app, u.id);
				for (const path of [
					`/api/events/${event.slug}/leaderboard?type=individual`,
					`/api/events/${event.slug}/teams/${teamId}`,
					`/api/events/${event.slug}/me`,
				]) {
					const res = await execFetch(app, `${ORIGIN}${path}`, {
						headers: { Cookie: cookie },
					});
					expect(res.status).toBe(403);
					expect(res.headers.get("cache-control")).toBe("private, no-store");
					const err = errorResponseSchema.parse(await res.json());
					expect(err.error.code).toBe("CONSENT_REQUIRED");
				}
			}
		});

		it("[BR-22] returns 404 NOT_FOUND on hidden/draft/blocked events for member and 200 for admin", async () => {
			const app = buildTestApp({ now: () => BASE_NOW });
			const member = await seedUser({ role: "member" });
			const admin = await seedUser({ role: "admin" });

			const draftEvent = await seedEvent({ status: "draft", published: 0 });
			const unpubEvent = await seedEvent({ status: "running", published: 0 });
			const lockedEvent = await seedEvent({
				status: "running",
				published: 1,
				blockedAt: BASE_NOW - 120,
				blockedBy: admin.id,
			});

			const memberCookie = await loginCookieFor(app, member.id);
			const adminCookie = await loginCookieFor(app, admin.id);

			for (const ev of [draftEvent, unpubEvent, lockedEvent]) {
				trackRoomStub(ev.id);
				const teamId = await seedTeam({ eventId: ev.id, name: "Đội Kín" });

				for (const suffix of ["/leaderboard", `/teams/${teamId}`, "/me"]) {
					const mRes = await execFetch(
						app,
						`${ORIGIN}/api/events/${ev.slug}${suffix}`,
						{ headers: { Cookie: memberCookie } },
					);
					expect(mRes.status).toBe(404);

					const aRes = await execFetch(
						app,
						`${ORIGIN}/api/events/${ev.slug}${suffix}`,
						{ headers: { Cookie: adminCookie } },
					);
					expect(aRes.status).toBe(200);
					expect(aRes.headers.get("cache-control")).toBe("private, no-store");
				}
			}
		});

		it("[BR-19] allows blocked users (active user_blocks) to read leaderboard, team detail, and /me", async () => {
			const app = buildTestApp({ now: () => BASE_NOW });
			const admin = await seedUser({ role: "admin" });
			const blockedViewer = await seedUser({ role: "member", sex: "F" });
			const event = await seedEvent();
			trackRoomStub(event.id);
			const teamId = await seedTeam({ eventId: event.id, name: "Đội Gió" });

			await seedParticipantStats({
				eventId: event.id,
				userId: blockedViewer.id,
				teamId,
				pointsKm: 30,
				totalKm: 30,
				validDays: 3,
				blocked: true,
			});
			await seedUserBlock({
				userId: blockedViewer.id,
				adminId: admin.id,
				eventId: event.id,
				reasonPublic: "Vi phạm thể lệ giải",
				reasonInternal: "Ghi chú điều tra nội bộ chỉ admin đọc",
			});

			const cookie = await loginCookieFor(app, blockedViewer.id);

			const lbRes = await execFetch(
				app,
				`${ORIGIN}/api/events/${event.slug}/leaderboard?type=individual`,
				{ headers: { Cookie: cookie } },
			);
			expect(lbRes.status).toBe(200);
			expect(lbRes.headers.get("cache-control")).toBe("private, no-store");

			const teamRes = await execFetch(
				app,
				`${ORIGIN}/api/events/${event.slug}/teams/${teamId}`,
				{ headers: { Cookie: cookie } },
			);
			expect(teamRes.status).toBe(200);

			const meRes = await execFetch(
				app,
				`${ORIGIN}/api/events/${event.slug}/me`,
				{ headers: { Cookie: cookie } },
			);
			expect(meRes.status).toBe(200);
			const meBody = myProgressSchema.parse(await meRes.json());
			expect(meBody.joined).toBe(true);
			expect(meBody.blocked).toEqual({
				reason_public: "Vi phạm thể lệ giải",
				expires_at: null,
			});
		});

		it("[BR-27] coexists cleanly with /api/events/:slug and /api/events/:slug/me/activities", async () => {
			const app = buildTestApp({ now: () => BASE_NOW });
			const viewer = await seedUser({ role: "member" });
			const event = await seedEvent();
			const cookie = await loginCookieFor(app, viewer.id);

			const detailRes = await execFetch(
				app,
				`${ORIGIN}/api/events/${event.slug}`,
				{ headers: { Cookie: cookie } },
			);
			expect(detailRes.status).toBe(200);

			const actsRes = await execFetch(
				app,
				`${ORIGIN}/api/events/${event.slug}/me/activities`,
				{ headers: { Cookie: cookie } },
			);
			expect(actsRes.status).toBe(200);
		});
	});

	describe("Strict server-side projection", () => {
		it("[BR-26][BR-27] never leaks sensitive or internal fields across individual, team, daily, /teams/:id, and /me", async () => {
			const app = buildTestApp({ now: () => BASE_NOW });
			const admin = await seedUser({ role: "admin" });
			const viewer = await seedUser({
				displayName: "Nguyễn Thị Minh",
				sex: "F",
				role: "member",
			});
			const peer = await seedUser({
				displayName: "Trần Văn Hùng",
				sex: "M",
				role: "member",
			});
			const blockedRunner = await seedUser({
				displayName: "Lê Bị Chặn",
				sex: "M",
				role: "member",
			});

			const event = await seedEvent();
			trackRoomStub(event.id);
			const teamId = await seedTeam({
				eventId: event.id,
				name: "Đội Bình Minh",
				captainUserId: peer.id,
			});

			await seedParticipantStats({
				eventId: event.id,
				userId: viewer.id,
				teamId,
				pointsKm: 42.195,
				totalKm: 35.12,
				validDays: 5,
				finished: false,
				reachedAt: BASE_NOW - 3_000,
			});
			await seedParticipantStats({
				eventId: event.id,
				userId: peer.id,
				teamId,
				pointsKm: 64.5,
				totalKm: 60.5,
				validDays: 12,
				finished: true,
				reachedAt: BASE_NOW - 5_000,
			});
			await seedParticipantStats({
				eventId: event.id,
				userId: blockedRunner.id,
				teamId,
				pointsKm: 120,
				totalKm: 120,
				validDays: 14,
				finished: true,
				blocked: true,
				reachedAt: BASE_NOW - 8_000,
			});

			const secretInternalReason =
				"SECRET_INTERNAL_NOTE_ADMIN_ONLY_998877_DO_NOT_LEAK";
			await seedUserBlock({
				userId: blockedRunner.id,
				adminId: admin.id,
				eventId: event.id,
				reasonPublic: "Dữ liệu không hợp lệ",
				reasonInternal: secretInternalReason,
			});
			await seedUserBlock({
				userId: viewer.id,
				adminId: admin.id,
				eventId: event.id,
				reasonPublic: "Đang xác minh thiết bị",
				reasonInternal: secretInternalReason,
				expiresAt: BASE_NOW + 86_400,
			});

			await seedActivityResult({
				eventId: event.id,
				userId: peer.id,
				startAt: BASE_NOW - 1_800,
				localDate: "2026-12-16",
				distanceKm: 10.25,
				pointsKm: 10.25,
				reasons: ["HR_LOW_FOR_PACE"],
				riskScore: 85,
			});
			await seedActivityResult({
				eventId: event.id,
				userId: viewer.id,
				startAt: BASE_NOW - 1_500,
				localDate: "2026-12-16",
				distanceKm: 8.5,
				pointsKm: 8.5,
				reasons: ["CADENCE_GLITCH"],
				riskScore: 55,
			});

			const cookie = await loginCookieFor(app, viewer.id);

			const endpoints = [
				`/api/events/${event.slug}/leaderboard?type=individual&sex=F`,
				`/api/events/${event.slug}/leaderboard?type=individual`,
				`/api/events/${event.slug}/leaderboard?type=team&sort=total`,
				`/api/events/${event.slug}/leaderboard?type=daily&date=2026-12-16`,
				`/api/events/${event.slug}/teams/${teamId}`,
				`/api/events/${event.slug}/me`,
			];

			for (const ep of endpoints) {
				const res = await execFetch(app, `${ORIGIN}${ep}`, {
					headers: { Cookie: cookie },
				});
				expect(res.status).toBe(200);
				const rawText = await res.text();
				expect(rawText).not.toContain(secretInternalReason);
				expect(rawText).not.toContain("Secret Activity Name Never Leak");
				expect(rawText).not.toContain("poly_secret_hash");
				expect(rawText).not.toContain("stream_secret_hash");

				const parsedJson: unknown = JSON.parse(rawText);
				const allKeys = collectObjectKeysDeep(parsedJson);
				for (const forbidden of FORBIDDEN_MEMBER_KEYS) {
					expect(allKeys.has(forbidden)).toBe(false);
				}
			}
		});

		it("[BR-27] returns 500 INTERNAL when stored rules_json is corrupted", async () => {
			const app = buildTestApp({ now: () => BASE_NOW });
			const viewer = await seedUser();
			const badEvent = await seedEvent({ rawRulesJson: "{broken-json" });
			const teamId = await seedTeam({ eventId: badEvent.id, name: "Đội Lỗi" });
			const cookie = await loginCookieFor(app, viewer.id);

			for (const suffix of ["/leaderboard", `/teams/${teamId}`, "/me"]) {
				const res = await execFetch(
					app,
					`${ORIGIN}/api/events/${badEvent.slug}${suffix}`,
					{ headers: { Cookie: cookie } },
				);
				expect(res.status).toBe(500);
				const err = errorResponseSchema.parse(await res.json());
				expect(err.error.code).toBe("INTERNAL");
			}
		});
	});

	describe("Durable Object snapshot hit vs D1 fallback", () => {
		it("[BR-12][BR-13] serves individual (?sex=F&team=&q=) and team (?sort=avg) from warm DO snapshot with 0 D1 queries beyond getSession + loadVisibleEvent", async () => {
			const app = buildTestApp({ now: () => BASE_NOW });
			const viewer = await seedUser({
				displayName: "Phạm Người Xem",
				sex: "M",
			});
			const fRunner1 = await seedUser({
				displayName: "Nguyễn Ngọc Lan",
				sex: "F",
			});
			const fRunner2 = await seedUser({
				displayName: "Trần Phương Lan Anh",
				sex: "F",
			});
			const mRunner = await seedUser({
				displayName: "Hoàng Minh Tuấn",
				sex: "M",
			});

			const event = await seedEvent();
			const stub = trackRoomStub(event.id);
			const teamAlpha = await seedTeam({
				eventId: event.id,
				name: "Alpha Runners",
			});
			const teamBeta = await seedTeam({
				eventId: event.id,
				name: "Beta Striders",
			});

			await seedParticipantStats({
				eventId: event.id,
				userId: fRunner1.id,
				teamId: teamAlpha,
				pointsKm: 50,
				totalKm: 50,
				validDays: 6,
				reachedAt: BASE_NOW - 5_000,
			});
			await seedParticipantStats({
				eventId: event.id,
				userId: fRunner2.id,
				teamId: teamAlpha,
				pointsKm: 80,
				totalKm: 75,
				validDays: 8,
				reachedAt: BASE_NOW - 4_000,
			});
			await seedParticipantStats({
				eventId: event.id,
				userId: mRunner.id,
				teamId: teamBeta,
				pointsKm: 100,
				totalKm: 100,
				validDays: 10,
				reachedAt: BASE_NOW - 6_000,
			});

			// Khởi tạo snapshot DO qua /changed + alarm để version >= 1 và lưu trong DO SQLite
			const changedRes = await stub.fetch("https://do.internal/changed", {
				method: "POST",
				body: JSON.stringify({ event_id: event.id, user_ids: [fRunner1.id] }),
			});
			expect(changedRes.status).toBe(202);
			await runDurableObjectAlarm(stub);

			const cookie = await loginCookieFor(app, viewer.id);
			const { db: proxyDb, stats } = wrapTelemetryDb(env.DB);
			const spiedEnv: Env = { ...env, DB: proxyDb };

			// 1. Individual leaderboard filtered by sex=F, team=teamAlpha, q=ngọc lan
			const indRes = await execFetch(
				app,
				`${ORIGIN}/api/events/${event.slug}/leaderboard?type=individual&sex=F&team=${teamAlpha}&q=ng%E1%BB%8Dc%20lan`,
				{ headers: { Cookie: cookie } },
				spiedEnv,
			);
			expect(indRes.status).toBe(200);
			const indBody = leaderboardResponseSchema.parse(await indRes.json());
			expect(indBody.type).toBe("individual");
			if (indBody.type === "individual") {
				expect(indBody.version).toBeGreaterThanOrEqual(1);
				expect(indBody.total_km_event).toBe(230);
				expect(indBody.rows).toHaveLength(1);
				expect(indBody.rows[0]?.user_id).toBe(fRunner1.id);
				// Trong nhóm nữ của teamAlpha, fRunner2 (80 km) hạng 1, fRunner1 (50 km) hạng 2; lọc q giữ nguyên rank 2
				expect(indBody.rows[0]?.rank).toBe(2);
			}

			// Chỉ đúng 2 câu SQL trên Worker D1: getSession + loadVisibleEvent (rowsRead <= 3)
			expect(stats.preparedSqls).toHaveLength(2);
			expect(stats.preparedSqls[0]).toContain("FROM sessions");
			expect(stats.preparedSqls[1]).toContain("FROM events");
			expect(stats.rowsRead).toBeGreaterThan(0);
			expect(stats.rowsRead).toBeLessThanOrEqual(4);

			// 2. Team leaderboard sorted by avg_points_km:
			// teamBeta: 100 / 1 = 100 avg; teamAlpha: (50 + 80) / 2 = 65 avg (dù tổng 130 > 100)
			stats.preparedSqls.length = 0;
			stats.rowsRead = 0;
			const teamRes = await execFetch(
				app,
				`${ORIGIN}/api/events/${event.slug}/leaderboard?type=team&sort=avg`,
				{ headers: { Cookie: cookie } },
				spiedEnv,
			);
			expect(teamRes.status).toBe(200);
			const teamBody = leaderboardResponseSchema.parse(await teamRes.json());
			expect(teamBody.type).toBe("team");
			if (teamBody.type === "team") {
				expect(teamBody.version).toBeGreaterThanOrEqual(1);
				expect(teamBody.sort).toBe("avg");
				expect(teamBody.rows.map((r) => r.team_id)).toEqual([
					teamBeta,
					teamAlpha,
				]);
				expect(teamBody.rows[0]?.avg_points_km).toBe(100);
				expect(teamBody.rows[1]?.avg_points_km).toBe(65);
			}

			expect(stats.preparedSqls).toHaveLength(2);
			expect(stats.preparedSqls[0]).toContain("FROM sessions");
			expect(stats.preparedSqls[1]).toContain("FROM events");
			expect(stats.rowsRead).toBeGreaterThan(0);
			expect(stats.rowsRead).toBeLessThanOrEqual(4);
		});

		it("[BR-12][BR-13] falls back to D1 with version 0 and safe warning when DO binding is missing, throws, or returns 500", async () => {
			const app = buildTestApp({ now: () => BASE_NOW });
			const viewer = await seedUser({
				displayName: "Đặng Minh Khôi",
				sex: "M",
			});
			const event = await seedEvent();
			const teamId = await seedTeam({ eventId: event.id, name: "Đội Bền Bỉ" });
			await seedParticipantStats({
				eventId: event.id,
				userId: viewer.id,
				teamId,
				pointsKm: 45.6,
				totalKm: 45.6,
				validDays: 5,
				reachedAt: BASE_NOW - 1_000,
			});

			const cookie = await loginCookieFor(app, viewer.id);
			const warnLines: string[] = [];
			vi.spyOn(console, "warn").mockImplementation((msg: unknown) => {
				warnLines.push(String(msg));
			});

			// Case 1: LEADERBOARD binding undefined
			const noBindingEnv: Env = { ...env, LEADERBOARD: undefined };
			const resNoBinding = await execFetch(
				app,
				`${ORIGIN}/api/events/${event.slug}/leaderboard?type=individual`,
				{ headers: { Cookie: cookie } },
				noBindingEnv,
			);
			expect(resNoBinding.status).toBe(200);
			const bodyNoBinding = leaderboardResponseSchema.parse(
				await resNoBinding.json(),
			);
			expect(bodyNoBinding.version).toBe(0);
			expect(bodyNoBinding.rows).toHaveLength(1);

			// Case 2: LEADERBOARD.get(...) throws exception
			const throwingNamespace = {
				idFromName: () => ({ toString: () => "id" }),
				get: () => {
					throw new Error("Sensitive DO internal failure Đặng Minh Khôi");
				},
			} as unknown as DurableObjectNamespace;

			const resThrows = await execFetch(
				app,
				`${ORIGIN}/api/events/${event.slug}/leaderboard?type=individual`,
				{ headers: { Cookie: cookie } },
				{ ...env, LEADERBOARD: throwingNamespace },
			);
			expect(resThrows.status).toBe(200);
			const bodyThrows = leaderboardResponseSchema.parse(
				await resThrows.json(),
			);
			expect(bodyThrows.version).toBe(0);
			expect(bodyThrows.type).toBe("individual");
			if (bodyThrows.type === "individual") {
				expect(bodyThrows.rows[0]?.user_id).toBe(viewer.id);
			}

			// Case 3: DO stub returns HTTP 500
			const failingStubNamespace = {
				idFromName: () => ({ toString: () => "id" }),
				get: () => ({
					fetch: async () => new Response("Internal DO error", { status: 500 }),
				}),
			} as unknown as DurableObjectNamespace;

			const res500 = await execFetch(
				app,
				`${ORIGIN}/api/events/${event.slug}/leaderboard?type=team&sort=total`,
				{ headers: { Cookie: cookie } },
				{ ...env, LEADERBOARD: failingStubNamespace },
			);
			expect(res500.status).toBe(200);
			const body500 = leaderboardResponseSchema.parse(await res500.json());
			expect(body500.version).toBe(0);
			expect(body500.type).toBe("team");
			expect(body500.rows).toHaveLength(1);

			// Kiểm tra log cấu trúc an toàn, không lộ thông tin cá nhân hay message thô
			expect(warnLines).toHaveLength(3);
			for (const line of warnLines) {
				expect(line).not.toContain("Đặng Minh Khôi");
				expect(line).not.toContain("Sensitive DO internal failure");
				const parsed = JSON.parse(line) as {
					event: string;
					eventId: number;
					reason: string;
				};
				expect(parsed.event).toBe("leaderboard_do_fallback");
				expect(parsed.eventId).toBe(event.id);
			}
		});
	});

	describe("Daily leaderboard & query validation", () => {
		it("[BR-12][BR-19] defaults daily date to today in event.timezone (UTC+7 across UTC midnight) without waking DO", async () => {
			const app = buildTestApp({ now: () => BASE_NOW });
			const admin = await seedUser({ role: "admin" });
			const runner1 = await seedUser({ displayName: "Vũ Hoàng Nam", sex: "M" });
			const runner2 = await seedUser({ displayName: "Bùi Thu Hà", sex: "F" });
			const blockedUser = await seedUser({
				displayName: "Ngô Bị Khoá",
				sex: "M",
			});

			const event = await seedEvent({ timezone: "Asia/Ho_Chi_Minh" });
			await seedParticipantStats({
				eventId: event.id,
				userId: runner1.id,
				pointsKm: 20,
				totalKm: 20,
				validDays: 2,
			});
			await seedParticipantStats({
				eventId: event.id,
				userId: runner2.id,
				pointsKm: 15,
				totalKm: 15,
				validDays: 1,
			});
			await seedParticipantStats({
				eventId: event.id,
				userId: blockedUser.id,
				pointsKm: 50,
				totalKm: 50,
				validDays: 3,
				blocked: true,
			});
			await seedUserBlock({
				userId: blockedUser.id,
				adminId: admin.id,
				eventId: event.id,
				reasonPublic: "Vi phạm quy chế",
				reasonInternal: "Lý do nội bộ test",
			});

			// BASE_NOW = 2026-12-15T18:00:00Z -> ngày địa phương ở Asia/Ho_Chi_Minh là 2026-12-16 (KHÔNG phải 2026-12-15)
			await seedActivityResult({
				eventId: event.id,
				userId: runner1.id,
				startAt: BASE_NOW - 1_200,
				localDate: "2026-12-16",
				distanceKm: 12,
				pointsKm: 12,
			});
			await seedActivityResult({
				eventId: event.id,
				userId: runner2.id,
				startAt: BASE_NOW - 900,
				localDate: "2026-12-16",
				distanceKm: 15,
				pointsKm: 15,
			});
			await seedActivityResult({
				eventId: event.id,
				userId: blockedUser.id,
				startAt: BASE_NOW - 800,
				localDate: "2026-12-16",
				distanceKm: 30,
				pointsKm: 30,
			});
			// Ngày hôm trước theo UTC (2026-12-15) không được lẫn vào mặc định hôm nay 2026-12-16
			await seedActivityResult({
				eventId: event.id,
				userId: runner1.id,
				startAt: BASE_NOW - 50_000,
				localDate: "2026-12-15",
				distanceKm: 8,
				pointsKm: 8,
			});

			let doTouched = false;
			const untouchedDo = {
				idFromName: () => {
					doTouched = true;
					throw new Error("Daily leaderboard must not wake DO");
				},
				get: () => {
					doTouched = true;
					throw new Error("Daily leaderboard must not wake DO");
				},
			} as unknown as DurableObjectNamespace;

			const cookie = await loginCookieFor(app, runner1.id);
			const res = await execFetch(
				app,
				`${ORIGIN}/api/events/${event.slug}/leaderboard?type=daily`,
				{ headers: { Cookie: cookie } },
				{ ...env, LEADERBOARD: untouchedDo },
			);
			expect(res.status).toBe(200);
			expect(doTouched).toBe(false);

			const body = leaderboardResponseSchema.parse(await res.json());
			expect(body.type).toBe("daily");
			if (body.type === "daily") {
				expect(body.date).toBe("2026-12-16");
				expect(body.version).toBe(0);
				expect(body.rows.map((r) => r.user_id)).toEqual([
					runner2.id,
					runner1.id,
				]);
				expect(body.rows[0]?.points_km).toBe(15);
				expect(body.rows[1]?.points_km).toBe(12);
			}
		});

		it("[BR-27] rejects invalid query parameters on GET /:slug/leaderboard with 400 VALIDATION_ERROR", async () => {
			const app = buildTestApp({ now: () => BASE_NOW });
			const viewer = await seedUser();
			const event = await seedEvent();
			const cookie = await loginCookieFor(app, viewer.id);

			const badQueries = [
				"?type=board",
				"?sex=X",
				"?team=0",
				"?team=12abc",
				"?sort=fastest",
				"?date=2026-02-30",
				`?q=${"a".repeat(41)}`,
				"?q=abc%00def",
				"?unexpected=1",
			];

			for (const qs of badQueries) {
				const res = await execFetch(
					app,
					`${ORIGIN}/api/events/${event.slug}/leaderboard${qs}`,
					{ headers: { Cookie: cookie } },
				);
				expect(res.status).toBe(400);
				const err = errorResponseSchema.parse(await res.json());
				expect(err.error.code).toBe("VALIDATION_ERROR");
			}
		});
	});

	describe("self_only leaderboard visibility", () => {
		it("[BR-25][BR-27] restricts member to own row on individual/daily/team-detail and hides team rows when visibility=self_only, while admin sees all", async () => {
			const app = buildTestApp({ now: () => BASE_NOW });
			const admin = await seedUser({ role: "admin", displayName: "Admin CLB" });
			const memberA = await seedUser({
				role: "member",
				displayName: "Thành Viên A",
				sex: "F",
			});
			const memberB = await seedUser({
				role: "member",
				displayName: "Thành Viên B",
				sex: "M",
			});

			const event = await seedEvent({
				rules: makeRules({
					leaderboard: { visibility: "self_only" },
				}),
			});
			const stub = trackRoomStub(event.id);
			const teamId = await seedTeam({
				eventId: event.id,
				name: "Đội Chung Sức",
				captainUserId: memberB.id,
			});

			await seedParticipantStats({
				eventId: event.id,
				userId: memberB.id,
				teamId,
				pointsKm: 90,
				totalKm: 90,
				validDays: 9,
				reachedAt: BASE_NOW - 5_000,
			});
			await seedParticipantStats({
				eventId: event.id,
				userId: memberA.id,
				teamId,
				pointsKm: 40,
				totalKm: 40,
				validDays: 4,
				reachedAt: BASE_NOW - 3_000,
			});

			await seedActivityResult({
				eventId: event.id,
				userId: memberB.id,
				startAt: BASE_NOW - 2_000,
				localDate: "2026-12-16",
				distanceKm: 14,
				pointsKm: 14,
			});
			await seedActivityResult({
				eventId: event.id,
				userId: memberA.id,
				startAt: BASE_NOW - 1_000,
				localDate: "2026-12-16",
				distanceKm: 7,
				pointsKm: 7,
			});

			// Làm nóng snapshot DO để kiểm chứng cả đường nóng DO lẫn đường D1
			await stub.fetch("https://do.internal/changed", {
				method: "POST",
				body: JSON.stringify({ event_id: event.id, user_ids: [memberA.id] }),
			});
			await runDurableObjectAlarm(stub);

			const memberCookie = await loginCookieFor(app, memberA.id);
			const adminCookie = await loginCookieFor(app, admin.id);

			// 1. Individual: memberA chỉ thấy dòng của chính mình (hạng 2, total_km_event = 130); admin thấy đủ 2 dòng
			const mInd = leaderboardResponseSchema.parse(
				await (
					await execFetch(
						app,
						`${ORIGIN}/api/events/${event.slug}/leaderboard?type=individual`,
						{ headers: { Cookie: memberCookie } },
					)
				).json(),
			);
			expect(mInd.visibility).toBe("self_only");
			expect(mInd.total_km_event).toBe(130);
			expect(mInd.rows).toHaveLength(1);
			expect(mInd.type).toBe("individual");
			if (mInd.type === "individual") {
				expect(mInd.rows[0]?.user_id).toBe(memberA.id);
				expect(mInd.rows[0]?.rank).toBe(2);
			}

			const aInd = leaderboardResponseSchema.parse(
				await (
					await execFetch(
						app,
						`${ORIGIN}/api/events/${event.slug}/leaderboard?type=individual`,
						{ headers: { Cookie: adminCookie } },
					)
				).json(),
			);
			expect(aInd.rows).toHaveLength(2);

			// 2. Team: memberA nhận rows rỗng; admin thấy đủ đội
			const mTeam = leaderboardResponseSchema.parse(
				await (
					await execFetch(
						app,
						`${ORIGIN}/api/events/${event.slug}/leaderboard?type=team`,
						{ headers: { Cookie: memberCookie } },
					)
				).json(),
			);
			expect(mTeam.rows).toEqual([]);
			expect(mTeam.total_km_event).toBe(130);

			const aTeam = leaderboardResponseSchema.parse(
				await (
					await execFetch(
						app,
						`${ORIGIN}/api/events/${event.slug}/leaderboard?type=team`,
						{ headers: { Cookie: adminCookie } },
					)
				).json(),
			);
			expect(aTeam.rows).toHaveLength(1);

			// 3. Daily: memberA chỉ thấy kết quả ngày của mình; admin thấy cả hai
			const mDaily = leaderboardResponseSchema.parse(
				await (
					await execFetch(
						app,
						`${ORIGIN}/api/events/${event.slug}/leaderboard?type=daily&date=2026-12-16`,
						{ headers: { Cookie: memberCookie } },
					)
				).json(),
			);
			expect(mDaily.rows).toHaveLength(1);
			expect(mDaily.type).toBe("daily");
			if (mDaily.type === "daily") {
				expect(mDaily.rows[0]?.user_id).toBe(memberA.id);
			}

			const aDaily = leaderboardResponseSchema.parse(
				await (
					await execFetch(
						app,
						`${ORIGIN}/api/events/${event.slug}/leaderboard?type=daily&date=2026-12-16`,
						{ headers: { Cookie: adminCookie } },
					)
				).json(),
			);
			expect(aDaily.rows).toHaveLength(2);

			// 4. /teams/:id: memberA chỉ thấy bản thân trong danh sách thành viên + số tổng đội được che = 0; admin thấy đầy đủ
			const mDetail = teamDetailResponseSchema.parse(
				await (
					await execFetch(
						app,
						`${ORIGIN}/api/events/${event.slug}/teams/${teamId}`,
						{ headers: { Cookie: memberCookie } },
					)
				).json(),
			);
			expect(mDetail.members.map((m) => m.user_id)).toEqual([memberA.id]);
			expect(mDetail.team.member_count).toBe(2);
			expect(mDetail.team.points_km).toBe(0);
			expect(mDetail.team.total_km).toBe(0);
			expect(mDetail.team.avg_points_km).toBe(0);

			const aDetail = teamDetailResponseSchema.parse(
				await (
					await execFetch(
						app,
						`${ORIGIN}/api/events/${event.slug}/teams/${teamId}`,
						{ headers: { Cookie: adminCookie } },
					)
				).json(),
			);
			expect(aDetail.members).toHaveLength(2);
			expect(aDetail.team.points_km).toBe(130);

			// 5. D1 fallback under self_only (LEADERBOARD: undefined) + GET /:slug/me under self_only
			const d1SelfOnlyInd = leaderboardResponseSchema.parse(
				await (
					await execFetch(
						app,
						`${ORIGIN}/api/events/${event.slug}/leaderboard?type=individual`,
						{ headers: { Cookie: memberCookie } },
						{ ...env, LEADERBOARD: undefined },
					)
				).json(),
			);
			if (d1SelfOnlyInd.type === "individual") {
				expect(d1SelfOnlyInd.rows.map((r) => [r.user_id, r.rank])).toEqual([
					[memberA.id, 2],
				]);
				expect(d1SelfOnlyInd.total_km_event).toBe(130);
			}

			const memberAMe = myProgressSchema.parse(
				await (
					await execFetch(app, `${ORIGIN}/api/events/${event.slug}/me`, {
						headers: { Cookie: memberCookie },
					})
				).json(),
			);
			expect(memberAMe).toMatchObject({
				joined: true,
				rank: 2,
			});
		});
	});

	describe("GET /:slug/teams/:id", () => {
		it("[BR-13][BR-19] returns team detail with members ordered by points and excludes blocked member km from team totals", async () => {
			const app = buildTestApp({ now: () => BASE_NOW });
			const admin = await seedUser({ role: "admin" });
			const captain = await seedUser({
				displayName: "Đội Trưởng Hải",
				sex: "M",
			});
			const mate = await seedUser({ displayName: "Đồng Đội Mai", sex: "F" });
			const blockedMate = await seedUser({
				displayName: "Thành Viên Bị Chặn",
				sex: "M",
			});

			const event = await seedEvent();
			const teamId = await seedTeam({
				eventId: event.id,
				name: "Đội Tia Chớp",
				captainUserId: captain.id,
			});

			await seedParticipantStats({
				eventId: event.id,
				userId: captain.id,
				teamId,
				pointsKm: 50.25,
				totalKm: 45.25,
				validDays: 6,
				finished: false,
				reachedAt: BASE_NOW - 4_000,
			});
			await seedParticipantStats({
				eventId: event.id,
				userId: mate.id,
				teamId,
				pointsKm: 69.75,
				totalKm: 62.5,
				validDays: 12,
				finished: true,
				reachedAt: BASE_NOW - 2_000,
			});
			await seedParticipantStats({
				eventId: event.id,
				userId: blockedMate.id,
				teamId,
				pointsKm: 200,
				totalKm: 200,
				validDays: 20,
				finished: true,
				blocked: true,
				reachedAt: BASE_NOW - 9_000,
			});
			await seedUserBlock({
				userId: blockedMate.id,
				adminId: admin.id,
				eventId: event.id,
				reasonPublic: "Gian lận tốc độ",
				reasonInternal: "Bằng chứng nội bộ",
			});

			const cookie = await loginCookieFor(app, mate.id);
			const res = await execFetch(
				app,
				`${ORIGIN}/api/events/${event.slug}/teams/${teamId}`,
				{ headers: { Cookie: cookie } },
			);
			expect(res.status).toBe(200);

			const body = teamDetailResponseSchema.parse(await res.json());
			expect(body.event).toBe(event.slug);
			expect(body.team).toEqual({
				id: teamId,
				name: "Đội Tia Chớp",
				captain_user_id: captain.id,
				captain_display_name: "Đội Trưởng Hải",
				member_count: 2,
				active_member_count: 2,
				points_km: 120,
				total_km: 107.75,
				avg_points_km: 60,
			});

			expect(body.members.map((m) => m.user_id)).toEqual([
				mate.id,
				captain.id,
				blockedMate.id,
			]);
			expect(body.members[1]?.is_captain).toBe(true);
			expect(body.members[2]).toEqual({
				user_id: blockedMate.id,
				display_name: "Thành Viên Bị Chặn",
				avatar_url: expect.any(String),
				is_captain: false,
				points_km: null,
				total_km: null,
				valid_days: null,
				finished: false,
				status: "blocked",
				block_public_reason: "Gian lận tốc độ",
			});
		});

		it("[BR-01][BR-27] returns 404 for missing/cross-event team or has_teams=0, and 400 for invalid :id", async () => {
			const app = buildTestApp({ now: () => BASE_NOW });
			const viewer = await seedUser();
			const eventA = await seedEvent({ hasTeams: 1 });
			const eventB = await seedEvent({ hasTeams: 1 });
			const soloEvent = await seedEvent({ hasTeams: 0 });

			const teamInB = await seedTeam({
				eventId: eventB.id,
				name: "Đội Sự Kiện B",
			});
			const orphanTeamInSolo = await seedTeam({
				eventId: soloEvent.id,
				name: "Đội Thừa",
			});

			const cookie = await loginCookieFor(app, viewer.id);

			// Invalid :id -> 400 VALIDATION_ERROR
			for (const badId of ["0", "-5", "12abc", "9007199254740993"]) {
				const res = await execFetch(
					app,
					`${ORIGIN}/api/events/${eventA.slug}/teams/${badId}`,
					{ headers: { Cookie: cookie } },
				);
				expect(res.status).toBe(400);
				const err = errorResponseSchema.parse(await res.json());
				expect(err.error.code).toBe("VALIDATION_ERROR");
			}

			// Cross-event team_id -> 404 NOT_FOUND
			const crossRes = await execFetch(
				app,
				`${ORIGIN}/api/events/${eventA.slug}/teams/${teamInB}`,
				{ headers: { Cookie: cookie } },
			);
			expect(crossRes.status).toBe(404);

			// Non-existent team_id -> 404 NOT_FOUND
			const missingRes = await execFetch(
				app,
				`${ORIGIN}/api/events/${eventA.slug}/teams/99999999`,
				{ headers: { Cookie: cookie } },
			);
			expect(missingRes.status).toBe(404);

			// Event with has_teams = 0 -> 404 NOT_FOUND
			const noTeamsRes = await execFetch(
				app,
				`${ORIGIN}/api/events/${soloEvent.slug}/teams/${orphanTeamInSolo}`,
				{ headers: { Cookie: cookie } },
			);
			expect(noTeamsRes.status).toBe(404);
		});
	});

	describe("GET /:slug/me", () => {
		it("[BR-19] returns { joined: false, blocked } when viewer has not joined", async () => {
			const app = buildTestApp({ now: () => BASE_NOW });
			const admin = await seedUser({ role: "admin" });
			const cleanUser = await seedUser({ role: "member" });
			const blockedUser = await seedUser({ role: "member" });
			const event = await seedEvent();

			await seedUserBlock({
				userId: blockedUser.id,
				adminId: admin.id,
				eventId: null, // global block
				reasonPublic: "Tài khoản đang bị tạm đình chỉ",
				reasonInternal: "Ghi chú nội bộ global block",
				expiresAt: BASE_NOW + 3_600,
			});

			const cleanCookie = await loginCookieFor(app, cleanUser.id);
			const cleanRes = await execFetch(
				app,
				`${ORIGIN}/api/events/${event.slug}/me`,
				{ headers: { Cookie: cleanCookie } },
			);
			expect(cleanRes.status).toBe(200);
			expect(myProgressSchema.parse(await cleanRes.json())).toEqual({
				joined: false,
				blocked: null,
			});

			const blockedCookie = await loginCookieFor(app, blockedUser.id);
			const blockedRes = await execFetch(
				app,
				`${ORIGIN}/api/events/${event.slug}/me`,
				{ headers: { Cookie: blockedCookie } },
			);
			expect(blockedRes.status).toBe(200);
			expect(myProgressSchema.parse(await blockedRes.json())).toEqual({
				joined: false,
				blocked: {
					reason_public: "Tài khoản đang bị tạm đình chỉ",
					expires_at: BASE_NOW + 3_600,
				},
			});
		});

		it("[BR-11][BR-12] returns sex-specific target_km, true tied RANK(), review_activities, backfill_status, and 14-day daily[]", async () => {
			const app = buildTestApp({ now: () => BASE_NOW });
			const admin = await seedUser({ role: "admin" });

			const leaderA = await seedUser({ displayName: "Leader A", sex: "M" });
			const leaderB = await seedUser({ displayName: "Leader B", sex: "F" });
			const blockedAhead = await seedUser({
				displayName: "Blocked Ahead",
				sex: "M",
			});
			const revokedAhead = await seedUser({
				displayName: "VĐV đã rời",
				sex: null,
				status: "revoked",
				stravaAthleteHash: `hash_${nextSeq()}`,
			});
			const femaleMe = await seedUser({ displayName: "Nữ Runner", sex: "F" });
			const nullSexMe = await seedUser({
				displayName: "Chưa Đặt Giới Tính",
				sex: null,
			});

			const event = await seedEvent({
				timezone: "Asia/Ho_Chi_Minh",
				rules: makeRules({
					finish: {
						min_days: 10,
						min_km: { M: 80, F: 55, default: 65 },
						km_basis: "points_km",
					},
				}),
			});
			const teamId = await seedTeam({
				eventId: event.id,
				name: "Đội Phượng Hoàng",
			});

			// Leader A & Leader B hoà tuyệt đối ở hạng 1 (70 km, 8 ngày, reached_at giống nhau)
			await seedParticipantStats({
				eventId: event.id,
				userId: leaderA.id,
				teamId,
				pointsKm: 70,
				totalKm: 70,
				validDays: 8,
				reachedAt: BASE_NOW - 10_000,
			});
			await seedParticipantStats({
				eventId: event.id,
				userId: leaderB.id,
				teamId,
				pointsKm: 70,
				totalKm: 65,
				validDays: 8,
				reachedAt: BASE_NOW - 10_000,
			});
			// Người bị chặn (200 km) & người đã huỷ kết nối (150 km) KHÔNG được đẩy hạng của femaleMe xuống
			await seedParticipantStats({
				eventId: event.id,
				userId: blockedAhead.id,
				teamId,
				pointsKm: 200,
				totalKm: 200,
				validDays: 12,
				blocked: true,
				reachedAt: BASE_NOW - 20_000,
			});
			await seedUserBlock({
				userId: blockedAhead.id,
				adminId: admin.id,
				eventId: event.id,
				reasonPublic: "Chặn kiểm thử",
				reasonInternal: "Nội bộ",
			});
			await seedParticipantStats({
				eventId: event.id,
				userId: revokedAhead.id,
				teamId,
				pointsKm: 150,
				totalKm: 150,
				validDays: 11,
				reachedAt: BASE_NOW - 15_000,
			});

			// femaleMe xếp sau đúng 2 người hợp lệ (leaderA, leaderB) -> hạng chuẩn RANK() = 3
			await seedParticipantStats({
				eventId: event.id,
				userId: femaleMe.id,
				teamId,
				pointsKm: 58.1234,
				totalKm: 50.9876,
				validDays: 10,
				validActivities: 11,
				finished: true,
				reachedAt: BASE_NOW - 2_000,
			});
			await seedParticipantStats({
				eventId: event.id,
				userId: nullSexMe.id,
				teamId: null,
				pointsKm: 10,
				totalKm: 10,
				validDays: 2,
				validActivities: 2,
				finished: false,
				reachedAt: BASE_NOW - 1_000,
			});

			// Backfill status cho femaleMe
			const backfillStatus: BackfillStatus = "done";
			await env.DB.prepare(
				`INSERT INTO backfill_jobs (user_id, status, updated_at) VALUES (?1, ?2, ?3)`,
			)
				.bind(femaleMe.id, backfillStatus, BASE_NOW)
				.run();

			// Hoạt động của femaleMe trong cửa sổ 14 ngày [2026-12-03 .. 2026-12-16]:
			// - 2026-12-02 (ngoài cửa sổ 14 ngày): 9.5 km valid -> không nằm trong daily[]
			await seedActivityResult({
				eventId: event.id,
				userId: femaleMe.id,
				startAt: START_AT + 86_400,
				localDate: "2026-12-02",
				distanceKm: 9.5,
				pointsKm: 9.5,
				finalStatus: "valid",
			});
			// - 2026-12-03 (ngày đầu cửa sổ): 5.25 km + 3.125 km valid = 8.375 km
			await seedActivityResult({
				eventId: event.id,
				userId: femaleMe.id,
				startAt: START_AT + 86_400 * 2,
				localDate: "2026-12-03",
				distanceKm: 5.25,
				pointsKm: 5.25,
				finalStatus: "valid",
			});
			await seedActivityResult({
				eventId: event.id,
				userId: femaleMe.id,
				startAt: START_AT + 86_400 * 2 + 3_600,
				localDate: "2026-12-03",
				distanceKm: 3.125,
				pointsKm: 3.125,
				finalStatus: "valid",
			});
			// - 2026-12-16 (ngày cuối cửa sổ): 12.4 km valid + 1 bài review + 1 bài review nhưng đã xoá mềm + 1 bài rejected
			await seedActivityResult({
				eventId: event.id,
				userId: femaleMe.id,
				startAt: BASE_NOW - 1_800,
				localDate: "2026-12-16",
				distanceKm: 6.2,
				pointsKm: 12.4,
				multiplier: 2,
				finalStatus: "valid",
			});
			await seedActivityResult({
				eventId: event.id,
				userId: femaleMe.id,
				startAt: BASE_NOW - 1_200,
				localDate: "2026-12-16",
				distanceKm: 15,
				pointsKm: 0,
				autoStatus: "review",
				finalStatus: "review",
			});
			await seedActivityResult({
				eventId: event.id,
				userId: femaleMe.id,
				startAt: BASE_NOW - 900,
				localDate: "2026-12-16",
				distanceKm: 8,
				pointsKm: 0,
				autoStatus: "review",
				finalStatus: "review",
				deletedAt: BASE_NOW - 300,
			});
			await seedActivityResult({
				eventId: event.id,
				userId: femaleMe.id,
				startAt: BASE_NOW - 600,
				localDate: "2026-12-16",
				distanceKm: 4,
				pointsKm: 0,
				autoStatus: "rejected",
				finalStatus: "rejected",
			});

			// Kiểm tra leaderA & leaderB đều nhận rank = 1 khi hoà điểm
			const leaderBCookie = await loginCookieFor(app, leaderB.id);
			const leaderBBody = myProgressSchema.parse(
				await (
					await execFetch(app, `${ORIGIN}/api/events/${event.slug}/me`, {
						headers: { Cookie: leaderBCookie },
					})
				).json(),
			);
			expect(leaderBBody.joined).toBe(true);
			if (leaderBBody.joined) {
				expect(leaderBBody.rank).toBe(1);
			}

			// Kiểm tra femaleMe
			const fCookie = await loginCookieFor(app, femaleMe.id);
			const fRes = await execFetch(
				app,
				`${ORIGIN}/api/events/${event.slug}/me`,
				{ headers: { Cookie: fCookie } },
			);
			expect(fRes.status).toBe(200);
			const fBody = myProgressSchema.parse(await fRes.json());
			expect(fBody.joined).toBe(true);
			if (fBody.joined) {
				expect(fBody.team_id).toBe(teamId);
				expect(fBody.team_name).toBe("Đội Phượng Hoàng");
				expect(fBody.points_km).toBe(58.123);
				expect(fBody.total_km).toBe(50.988);
				expect(fBody.valid_days).toBe(10);
				expect(fBody.valid_activities).toBe(11);
				expect(fBody.review_activities).toBe(1);
				expect(fBody.target_km).toBe(55);
				expect(fBody.target_days).toBe(10);
				expect(fBody.km_basis).toBe("points_km");
				expect(fBody.rank).toBe(3);
				expect(fBody.finished).toBe(true);
				expect(fBody.blocked).toBeNull();
				expect(fBody.backfill_status).toBe("done");

				expect(fBody.daily).toHaveLength(14);
				expect(fBody.daily[0]).toEqual({
					date: "2026-12-03",
					points_km: 8.375,
				});
				expect(fBody.daily[1]).toEqual({
					date: "2026-12-04",
					points_km: 0,
				});
				expect(fBody.daily[13]).toEqual({
					date: "2026-12-16",
					points_km: 12.4,
				});
			}

			// Kiểm tra VĐV chưa có giới tính dùng min_km.default = 65
			const nCookie = await loginCookieFor(app, nullSexMe.id);
			const nBody = myProgressSchema.parse(
				await (
					await execFetch(app, `${ORIGIN}/api/events/${event.slug}/me`, {
						headers: { Cookie: nCookie },
					})
				).json(),
			);
			expect(nBody.joined).toBe(true);
			if (nBody.joined) {
				expect(nBody.target_km).toBe(65);
				expect(nBody.rank).toBe(4);
				expect(nBody.backfill_status).toBeNull();
			}
		});

		it("[BR-15][BR-19] clamps 14-day daily[] to event end date after event ends and masks rank/finished when blocked", async () => {
			// Thời điểm xem sau khi giải đã kết thúc 20 ngày
			const afterEndNow = END_AT + 86_400 * 20;
			const app = buildTestApp({ now: () => afterEndNow });
			const admin = await seedUser({ role: "admin" });
			const runner = await seedUser({ sex: "M" });
			const event = await seedEvent({
				status: "finalized",
				timezone: "Asia/Ho_Chi_Minh",
				startAt: START_AT,
				endAt: END_AT, // 2026-12-31 23:59:59 ICT
			});

			await seedParticipantStats({
				eventId: event.id,
				userId: runner.id,
				pointsKm: 90,
				totalKm: 90,
				validDays: 14,
				finished: true,
				blocked: true,
			});
			await seedUserBlock({
				userId: runner.id,
				adminId: admin.id,
				eventId: event.id,
				reasonPublic: "Kết quả bị huỷ theo quyết định BTC",
				reasonInternal: "Bằng chứng nội bộ giải chốt",
			});
			await seedActivityResult({
				eventId: event.id,
				userId: runner.id,
				startAt: END_AT - 3_600,
				localDate: "2026-12-31",
				distanceKm: 10,
				pointsKm: 10,
				finalStatus: "valid",
			});

			const cookie = await loginCookieFor(app, runner.id);
			const res = await execFetch(
				app,
				`${ORIGIN}/api/events/${event.slug}/me`,
				{ headers: { Cookie: cookie } },
			);
			expect(res.status).toBe(200);
			const body = myProgressSchema.parse(await res.json());
			expect(body.joined).toBe(true);
			if (body.joined) {
				expect(body.rank).toBeNull();
				expect(body.finished).toBe(false);
				expect(body.blocked).toEqual({
					reason_public: "Kết quả bị huỷ theo quyết định BTC",
					expires_at: null,
				});
				expect(body.daily).toHaveLength(14);
				expect(body.daily[0]?.date).toBe("2026-12-18");
				expect(body.daily[13]).toEqual({
					date: "2026-12-31",
					points_km: 10,
				});
			}

			// BR-15: VĐV hoàn thành hợp lệ (`ues.blocked = 0`) trên giải đã chốt KHÔNG bị mất hạng/finished bởi global block phát sinh sau chốt
			const cleanFinisher = await seedUser({ sex: "F" });
			await seedParticipantStats({
				eventId: event.id,
				userId: cleanFinisher.id,
				pointsKm: 80,
				totalKm: 80,
				validDays: 12,
				finished: true,
				blocked: false,
			});
			await seedUserBlock({
				userId: cleanFinisher.id,
				adminId: admin.id,
				eventId: null, // global block sau khi giải này đã chốt
				reasonPublic: "Đình chỉ ở giải sau",
				reasonInternal: "Nội bộ",
			});

			const finisherCookie = await loginCookieFor(app, cleanFinisher.id);
			const finisherRes = await execFetch(
				app,
				`${ORIGIN}/api/events/${event.slug}/me`,
				{ headers: { Cookie: finisherCookie } },
			);
			expect(finisherRes.status).toBe(200);
			const finisherBody = myProgressSchema.parse(await finisherRes.json());
			expect(finisherBody).toMatchObject({
				joined: true,
				rank: 1,
				finished: true,
				blocked: null,
			});

			// Ngược lại trên sự kiện đang chạy (BR-19): VĐV xếp trên bị global block (dù ues.blocked = 0) lập tức bị loại khỏi ME_TRUE_RANK_SQL
			const runningEv = await seedEvent({
				status: "running",
				timezone: "Asia/Ho_Chi_Minh",
				startAt: START_AT,
				endAt: afterEndNow + 86_400,
			});
			await seedParticipantStats({
				eventId: runningEv.id,
				userId: cleanFinisher.id, // đang có global block ở trên, nhưng ues.blocked = 0
				pointsKm: 150,
				totalKm: 150,
				validDays: 15,
				finished: true,
				blocked: false,
			});
			const cleanActiveRunner = await seedUser({ sex: "M" });
			await seedParticipantStats({
				eventId: runningEv.id,
				userId: cleanActiveRunner.id,
				pointsKm: 60,
				totalKm: 60,
				validDays: 6,
				finished: false,
				blocked: false,
			});
			const activeCookie = await loginCookieFor(app, cleanActiveRunner.id);
			const activeMeRes = await execFetch(
				app,
				`${ORIGIN}/api/events/${runningEv.slug}/me`,
				{ headers: { Cookie: activeCookie } },
			);
			expect(activeMeRes.status).toBe(200);
			const activeMeBody = myProgressSchema.parse(await activeMeRes.json());
			expect(activeMeBody).toMatchObject({
				joined: true,
				rank: 1,
				blocked: null,
			});
		});
	});
});
