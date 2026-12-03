import {
	createExecutionContext,
	env,
	runDurableObjectAlarm,
	runInDurableObject,
	waitOnExecutionContext,
} from "cloudflare:test";
import {
	adminEventDetailSchema,
	adminEventsListResponseSchema,
	reevaluateEventResponseSchema,
} from "@shared/admin";
import { errorResponseSchema } from "@shared/errors";
import type { EventStatus } from "@shared/events";
import {
	wsLeaderboardMessageSchema,
	wsTeamLeaderboardMessageSchema,
} from "@shared/leaderboard";
import { CONSENT_VERSION } from "@shared/me";
import { DEFAULT_RULES, type Rules } from "@shared/rules";
import type { RandomBytesSource } from "@shared/slug";
import { zonedDayEndToEpoch, zonedDayStartToEpoch } from "@shared/time";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
	createSession,
	setSessionCookie,
	type UserRole,
} from "../src/auth/session";
import {
	getLeaderboardRoomStub,
	type LeaderboardRoom,
	type SnapshotEndpointResponse,
} from "../src/do/leaderboard-room";
import type { Env } from "../src/env";
import { type AppOptions, createApp } from "../src/index";
import { escapeCsvCell } from "../src/routes/admin/events";
import { evaluateUser } from "../src/scoring/evaluate-user";
import { atOrThrow, openLiveWebSocket } from "./helpers/realtime-ws";

const ORIGIN = "https://race.tenclb.vn";
const BASE_NOW = 1_797_357_600; // 2026-12-16 01:00:00 ICT
const START_AT = 1_796_058_000; // 2026-12-01 00:00:00 ICT
const END_AT = 1_798_736_399; // 2026-12-31 23:59:59 ICT

let seq = 93_000_000 + Math.floor(Math.random() * 100_000);
function nextSeq(): number {
	seq += 1;
	return seq;
}

const activeRoomStubs = new Set<DurableObjectStub<LeaderboardRoom>>();
const activeClientSockets: WebSocket[] = [];

function trackRoomStub(eventId: number): DurableObjectStub<LeaderboardRoom> {
	if (!env.LEADERBOARD) {
		throw new Error("Expected LEADERBOARD binding");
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
	for (const ws of activeClientSockets.splice(0, activeClientSockets.length)) {
		try {
			ws.close(1000, "cleanup");
		} catch {
			// Ignore closed socket
		}
	}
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

async function seedUser(
	opts: {
		displayName?: string;
		sex?: "M" | "F" | null;
		role?: UserRole;
		athleteId?: number;
	} = {},
): Promise<{ id: number; athleteId: number }> {
	const athleteId = opts.athleteId ?? nextSeq();
	const row = await env.DB.prepare(
		`INSERT INTO users (
			strava_athlete_id, display_name, avatar_url, sex, role, status, consent_at, consent_version
		) VALUES (?1, ?2, NULL, ?3, ?4, 'active', ?5, ?6)
		RETURNING id`,
	)
		.bind(
			athleteId,
			opts.displayName ?? `User #${athleteId}`,
			opts.sex === undefined ? "M" : opts.sex,
			opts.role ?? "member",
			BASE_NOW - 3600,
			CONSENT_VERSION,
		)
		.first<{ id: number }>();
	if (!row) throw new Error("Failed to seed user");
	return { id: row.id, athleteId };
}

async function seedEvent(
	opts: {
		slug?: string;
		name?: string;
		status?: EventStatus;
		published?: 0 | 1;
		featured?: 0 | 1;
		startAt?: number;
		endAt?: number;
		teamLockAt?: number | null;
		graceHours?: number;
		hasTeams?: 0 | 1;
		blockedAt?: number | null;
		blockedBy?: number | null;
		blockedReason?: string | null;
		endedEarlyAt?: number | null;
		finalizedAt?: number | null;
		rules?: Partial<Rules>;
	} = {},
): Promise<{ id: number; slug: string }> {
	const n = nextSeq();
	const slug = opts.slug ?? `ev-admin-${n}`;
	const status = opts.status ?? "running";
	const startAt = opts.startAt ?? START_AT;
	const endAt = opts.endAt ?? END_AT;
	const rulesJson = JSON.stringify({
		...structuredClone(DEFAULT_RULES),
		...opts.rules,
	});

	const row = await env.DB.prepare(
		`INSERT INTO events (
			slug, name, description, category, timezone,
			registration_open_at, start_at, end_at, team_lock_at,
			grace_hours, has_teams, status, rules_json,
			published, featured, blocked_at, blocked_reason, blocked_by, ended_early_at, finalized_at
		) VALUES (?1, ?2, 'Mô tả sự kiện', 'challenge', 'Asia/Ho_Chi_Minh', ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17)
		RETURNING id`,
	)
		.bind(
			slug,
			opts.name ?? `Giải ${slug}`,
			startAt - 86_400,
			startAt,
			endAt,
			opts.teamLockAt ?? null,
			opts.graceHours ?? 72,
			opts.hasTeams ?? 1,
			status,
			rulesJson,
			opts.published ?? 1,
			opts.featured ?? 0,
			opts.blockedAt ?? null,
			opts.blockedReason ?? null,
			opts.blockedBy ?? null,
			opts.endedEarlyAt ?? null,
			opts.finalizedAt ?? null,
		)
		.first<{ id: number }>();
	if (!row) throw new Error("Failed to seed event");
	return { id: row.id, slug };
}

async function seedRawActivity(params: {
	userId: number;
	startAt: number;
	distanceM: number;
	movingTimeS: number;
	deletedAt?: number | null;
}): Promise<number> {
	const actId = 2_100_000_000 + nextSeq();
	await env.DB.prepare(
		`INSERT INTO activities (
			id, user_id, sport_type, name, distance_m, moving_time_s, elapsed_time_s,
			start_at, has_gps, manual, trainer, first_seen_at, fetched_at, deleted_at
		) VALUES (?1, ?2, 'Run', 'Secret Run', ?3, ?4, ?4, ?5, 1, 0, 0, ?6, ?6, ?7)`,
	)
		.bind(
			actId,
			params.userId,
			params.distanceM,
			params.movingTimeS,
			params.startAt,
			params.startAt + params.movingTimeS + 30,
			params.deletedAt ?? null,
		)
		.run();
	return actId;
}

describe("T4.3 + T4.6 — Admin Events Lifecycle, Reevaluate, Finalize & CSV Export", () => {
	it("enforces guest -> 401 and member -> 403 across all admin events endpoints, and [BR-21] has no DELETE /:id route", async () => {
		const app = buildTestApp();
		const admin = await seedUser({ role: "admin" });
		const member = await seedUser({ role: "member" });
		const ev = await seedEvent();

		const adminCookie = await loginCookieFor(app, admin.id);
		const memberCookie = await loginCookieFor(app, member.id);

		const checks: Array<{ method: string; path: string; body?: unknown }> = [
			{ method: "GET", path: "/api/admin/events" },
			{ method: "GET", path: `/api/admin/events/${ev.id}` },
			{ method: "GET", path: `/api/admin/events/${ev.id}/export.csv` },
			{
				method: "POST",
				path: "/api/admin/events",
				body: {
					name: "Sự kiện mới hợp lệ",
					start_date: "2026-12-01",
					end_date: "2026-12-31",
					rules: DEFAULT_RULES,
				},
			},
			{
				method: "PATCH",
				path: `/api/admin/events/${ev.id}`,
				body: { name: "Đổi tên sự kiện" },
			},
			{ method: "POST", path: `/api/admin/events/${ev.id}/publish` },
			{ method: "POST", path: `/api/admin/events/${ev.id}/unpublish` },
			{ method: "POST", path: `/api/admin/events/${ev.id}/duplicate` },
			{
				method: "POST",
				path: `/api/admin/events/${ev.id}/block`,
				body: { reason: "Lý do khoá sự kiện đủ mười ký tự" },
			},
			{
				method: "POST",
				path: `/api/admin/events/${ev.id}/unblock`,
				body: { reason: "Lý do mở khoá sự kiện đủ mười ký tự" },
			},
			{
				method: "POST",
				path: `/api/admin/events/${ev.id}/end-now`,
				body: { reason: "Lý do kết thúc sớm sự kiện đủ dài" },
			},
			{
				method: "PUT",
				path: `/api/admin/events/${ev.id}/participants/${member.id}`,
				body: { remove: true, reason: "Xoá vận động viên khỏi sự kiện" },
			},
			{
				method: "POST",
				path: `/api/admin/events/${ev.id}/reevaluate`,
				body: { reason: "Chấm lại toàn bộ sự kiện kiểm tra" },
			},
			{
				method: "POST",
				path: `/api/admin/events/${ev.id}/finalize`,
				body: { reason: "Chốt kết quả sự kiện chính thức" },
			},
			{
				method: "POST",
				path: `/api/admin/events/${ev.id}/unfinalize`,
				body: { reason: "Mở khoá lại sự kiện đã chốt để kiểm tra" },
			},
		];

		for (const item of checks) {
			const headersBase: Record<string, string> = { Origin: ORIGIN };
			if (item.body !== undefined) {
				headersBase["Content-Type"] = "application/json";
			}

			const guestRes = await execFetch(app, item.path, {
				method: item.method,
				headers: headersBase,
				body: item.body !== undefined ? JSON.stringify(item.body) : undefined,
			});
			expect(guestRes.status).toBe(401);

			const memberRes = await execFetch(app, item.path, {
				method: item.method,
				headers: { ...headersBase, Cookie: memberCookie },
				body: item.body !== undefined ? JSON.stringify(item.body) : undefined,
			});
			expect(memberRes.status).toBe(403);
		}

		// [BR-21] DELETE /api/admin/events/:id MUST NOT exist (404) and event MUST remain in DB
		const delRes = await execFetch(app, `/api/admin/events/${ev.id}`, {
			method: "DELETE",
			headers: { Origin: ORIGIN, Cookie: adminCookie },
		});
		expect([404, 405]).toContain(delRes.status);

		const stillExists = await env.DB.prepare(
			"SELECT id FROM events WHERE id = ?1",
		)
			.bind(ev.id)
			.first<{ id: number }>();
		expect(stillExists?.id).toBe(ev.id);
	});

	it("[BR-33][BR-30] creates event atomically in 1 db.batch with generated slug, slug collision retry, timezone conversion, default board, teams & audit_logs", async () => {
		let callCount = 0;
		const collidingThenUniqueRandom: RandomBytesSource = (buf) => {
			callCount += 1;
			// Calls 1 & 2 produce identical bytes -> 2nd event creation collides on 1st try, then succeeds on retry!
			const fillByte = callCount <= 2 ? 0 : 7;
			buf.fill(fillByte);
		};

		const app = buildTestApp({ randomBytes: collidingThenUniqueRandom });
		const admin = await seedUser({ role: "admin" });
		const captain = await seedUser({ displayName: "Đội Trưởng Hải" });
		const adminCookie = await loginCookieFor(app, admin.id);

		// Reject manual slug via .strict()
		const manualSlugRes = await execFetch(app, "/api/admin/events", {
			method: "POST",
			headers: {
				Origin: ORIGIN,
				Cookie: adminCookie,
				"Content-Type": "application/json",
			},
			body: JSON.stringify({
				name: "Thử thách Đà Lạt 12/2026",
				slug: "custom-slug-forbidden",
				start_date: "2026-12-07",
				end_date: "2026-12-20",
				rules: DEFAULT_RULES,
			}),
		});
		expect(manualSlugRes.status).toBe(400);
		expect(
			errorResponseSchema.parse(await manualSlugRes.json()).error.code,
		).toBe("VALIDATION_ERROR");

		// 1st creation: draft (publish_now = false)
		const res1 = await execFetch(app, "/api/admin/events", {
			method: "POST",
			headers: {
				Origin: ORIGIN,
				Cookie: adminCookie,
				"Content-Type": "application/json",
			},
			body: JSON.stringify({
				name: "Thử thách Đà Lạt 12/2026",
				timezone: "Asia/Ho_Chi_Minh",
				start_date: "2026-12-07",
				end_date: "2026-12-20",
				registration_open_date: "2026-12-01",
				team_lock_date: "2026-12-10",
				publish_now: false,
				rules: DEFAULT_RULES,
				teams: [
					{ name: "Đội Thông Xanh", captain_user_id: captain.id },
					{ name: "Đội Sương Mù" },
				],
			}),
		});
		expect(res1.status).toBe(201);
		const ev1 = adminEventDetailSchema.parse(await res1.json());
		expect(ev1.slug).toBe("thu-thach-da-lat-12-2026-aaaaaaaaa");
		expect(ev1.published).toBe(false);
		expect(ev1.status).toBe("draft");
		expect(ev1.display_status).toBe("draft");
		expect(ev1.has_teams).toBe(true);
		expect(ev1.start_at).toBe(
			zonedDayStartToEpoch("2026-12-07", "Asia/Ho_Chi_Minh"),
		);
		expect(ev1.end_at).toBe(
			zonedDayEndToEpoch("2026-12-20", "Asia/Ho_Chi_Minh"),
		);
		expect(ev1.boards).toHaveLength(1);
		expect(ev1.boards[0]?.slug).toBe("bang-chung");
		expect(ev1.teams).toHaveLength(2);
		expect(ev1.counts.audit).toBe(1); // create_event only

		// 2nd creation with identical name -> 1st attempt collides with 'thu-thach-da-lat-12-2026-aaaaaaaaa', retries and succeeds with '...-hhhhhhhhh'!
		// Also publish_now = true while BASE_NOW is between 2026-12-07 and 2026-12-20 -> status = 'running', 2 audits (create_event + publish_event)
		const res2 = await execFetch(app, "/api/admin/events", {
			method: "POST",
			headers: {
				Origin: ORIGIN,
				Cookie: adminCookie,
				"Content-Type": "application/json",
			},
			body: JSON.stringify({
				name: "Thử thách Đà Lạt 12/2026",
				timezone: "Asia/Ho_Chi_Minh",
				start_date: "2026-12-07",
				end_date: "2026-12-20",
				publish_now: true,
				featured: true,
				rules: DEFAULT_RULES,
			}),
		});
		expect(res2.status).toBe(201);
		const ev2 = adminEventDetailSchema.parse(await res2.json());
		expect(ev2.slug).toBe("thu-thach-da-lat-12-2026-hhhhhhhhh");
		expect(ev2.published).toBe(true);
		expect(ev2.status).toBe("running");
		expect(ev2.display_status).toBe("running");
		expect(ev2.counts.audit).toBe(2);

		const ev2Audits = await env.DB.prepare(
			"SELECT action, target_id FROM audit_logs WHERE event_id = ?1 ORDER BY id ASC",
		)
			.bind(ev2.id)
			.all<{ action: string; target_id: string }>();
		expect(ev2Audits.results).toEqual([
			{ action: "create_event", target_id: String(ev2.id) },
			{ action: "publish_event", target_id: String(ev2.id) },
		]);
	});

	it("computes GET /api/admin/events q/tab filters, tab_counts, and global pending_badge_total accurately", async () => {
		const app = buildTestApp();
		const admin = await seedUser({ role: "admin" });
		const admin2 = await seedUser({ role: "admin" });
		const runner = await seedUser({ displayName: "Runner Pending", sex: "F" });
		const adminCookie = await loginCookieFor(app, admin.id);

		const uniqueTag = `qtag${nextSeq()}`;
		const runningEv = await seedEvent({
			name: `Sự kiện Đang Chạy ${uniqueTag}`,
			status: "running",
			published: 1,
		});
		const draftEv = await seedEvent({
			name: `Sự kiện Nháp ${uniqueTag}`,
			status: "draft",
			published: 0,
		});
		const lockedEv = await seedEvent({
			name: `Sự kiện Khoá ${uniqueTag}`,
			status: "running",
			published: 1,
			blockedAt: BASE_NOW - 60,
			blockedBy: admin.id,
			blockedReason: "Khoá để kiểm thử danh sách",
		});
		const otherEv = await seedEvent({
			name: `Giải Khác Ngoài Tìm Kiếm ${nextSeq()}`,
			status: "running",
			published: 1,
		});

		// Seed 1 review activity on runningEv, 1 open suspect on runningEv, and 1 open appeal on otherEv
		const actId = await seedRawActivity({
			userId: runner.id,
			startAt: START_AT + 1000,
			distanceM: 5000,
			movingTimeS: 1500,
		});
		await env.DB.batch([
			env.DB.prepare(
				`INSERT INTO activity_results (
					event_id, activity_id, user_id, auto_status, final_status, local_date, distance_km, counted_km, multiplier, points_km, evaluated_at
				) VALUES (?1, ?2, ?3, 'review', 'review', '2026-12-02', 5, 0, 1, 0, ?4)`,
			).bind(runningEv.id, actId, runner.id, BASE_NOW),
			env.DB.prepare(
				`INSERT INTO user_suspicion (event_id, user_id, score, level, review_status, updated_at)
				 VALUES (?1, ?2, 75, 'suspect', 'open', ?3)`,
			).bind(runningEv.id, runner.id, BASE_NOW),
		]);

		const blockRow = await env.DB.prepare(
			`INSERT INTO user_blocks (
				user_id, event_id, status, reason_code, reason_public, reason_internal, blocked_by, blocked_at
			) VALUES (?1, ?2, 'active', 'RULE_VIOLATION', 'Tạm chặn', 'Ghi chú nội bộ đủ mười ký tự', ?3, ?4)
			RETURNING id`,
		)
			.bind(runner.id, otherEv.id, admin2.id, BASE_NOW - 30)
			.first<{ id: number }>();
		await env.DB.prepare(
			`INSERT INTO block_appeals (block_id, user_id, message, status, created_at)
			 VALUES (?1, ?2, 'Em xin kháng nghị bản ghi chặn này', 'open', ?3)`,
		)
			.bind(blockRow?.id ?? 0, runner.id, BASE_NOW - 10)
			.run();

		// Query filtered by q=uniqueTag and tab=blocked
		const listRes = await execFetch(
			app,
			`/api/admin/events?q=${uniqueTag}&tab=blocked`,
			{ headers: { Cookie: adminCookie } },
		);
		expect(listRes.status).toBe(200);
		const listBody = adminEventsListResponseSchema.parse(await listRes.json());

		// tab_counts reflects all 3 events matching q=uniqueTag across tabs
		expect(listBody.tab_counts).toEqual({
			all: 3,
			running: 1,
			upcoming: 0,
			grace: 0,
			ended: 0,
			draft: 1,
			blocked: 1,
		});
		expect(listBody.events).toHaveLength(1);
		expect(listBody.events[0]?.id).toBe(lockedEv.id);
		// pending_badge_total includes pending work from ALL events (runningEv: 1+1=2, otherEv: +1=3 >= 3)
		expect(listBody.pending_badge_total).toBeGreaterThanOrEqual(3);

		// Check runningEv pending counts on tab=running
		const runTabRes = await execFetch(
			app,
			`/api/admin/events?q=${uniqueTag}&tab=running`,
			{ headers: { Cookie: adminCookie } },
		);
		const runTabBody = adminEventsListResponseSchema.parse(
			await runTabRes.json(),
		);
		expect(runTabBody.events[0]?.pending).toEqual({
			review: 1,
			suspects: 1,
			appeals: 0,
		});
		expect(draftEv.id).toBeGreaterThan(0);
	});

	it("[BR-24][BR-14][BR-15] PATCH /:id preserves slug, enforces locked/ended/finalized guards, reevaluates on rule changes, and preserves overrides", async () => {
		const app = buildTestApp();
		const admin = await seedUser({ role: "admin" });
		const runner = await seedUser({ displayName: "VĐV Có Override", sex: "M" });
		const adminCookie = await loginCookieFor(app, admin.id);

		const ev = await seedEvent({
			slug: `immutable-slug-${nextSeq()}`,
			status: "running",
			published: 1,
		});
		await env.DB.prepare(
			"INSERT INTO event_participants (event_id, user_id, joined_at) VALUES (?1, ?2, ?3)",
		)
			.bind(ev.id, runner.id, START_AT)
			.run();

		// 1st activity: valid 10 km on Sunday 2026-12-06 (multiplier x2 by default)
		const sundayStart =
			zonedDayStartToEpoch("2026-12-06", "Asia/Ho_Chi_Minh") + 3600;
		await seedRawActivity({
			userId: runner.id,
			startAt: sundayStart,
			distanceM: 10_000,
			movingTimeS: 3000,
		});
		// 2nd activity: pace too slow (2000s/km -> auto rejected), BUT admin overrode to 'valid'!
		const mondayStart =
			zonedDayStartToEpoch("2026-12-07", "Asia/Ho_Chi_Minh") + 3600;
		const slowActId = await seedRawActivity({
			userId: runner.id,
			startAt: mondayStart,
			distanceM: 5_000,
			movingTimeS: 10_000,
		});
		await evaluateUser(env.DB, ev.id, runner.id, BASE_NOW);
		await env.DB.prepare(
			`UPDATE activity_results
			 SET override_status = 'valid', override_reason = 'Đã xác minh GPS thực địa', override_by = ?1, override_at = ?2, final_status = 'valid'
			 WHERE event_id = ?3 AND activity_id = ?4`,
		)
			.bind(admin.id, BASE_NOW, ev.id, slowActId)
			.run();
		await evaluateUser(env.DB, ev.id, runner.id, BASE_NOW);

		// PATCH: rename event + change Sunday multiplier from 2 -> 3
		const updatedRules: Rules = {
			...structuredClone(DEFAULT_RULES),
			multipliers: { weekday: { "0": 3 }, dates: {} },
		};
		const patchRes = await execFetch(app, `/api/admin/events/${ev.id}`, {
			method: "PATCH",
			headers: {
				Origin: ORIGIN,
				Cookie: adminCookie,
				"Content-Type": "application/json",
			},
			body: JSON.stringify({
				name: "Tên Mới Hoàn Toàn Nhưng Slug Giữ Nguyên",
				rules: updatedRules,
			}),
		});
		expect(patchRes.status).toBe(200);
		const patched = adminEventDetailSchema.parse(await patchRes.json());
		expect(patched.slug).toBe(ev.slug); // Slug NEVER changes!
		expect(patched.name).toBe("Tên Mới Hoàn Toàn Nhưng Slug Giữ Nguyên");

		// Verify stats reevaluated: Sunday 10 * 3 = 30 + overridden Monday 5 * 1 = 35 points_km, override preserved!
		const statsRow = await env.DB.prepare(
			"SELECT total_km, points_km FROM user_event_stats WHERE event_id = ?1 AND user_id = ?2",
		)
			.bind(ev.id, runner.id)
			.first<{ total_km: number; points_km: number }>();
		expect(statsRow).toEqual({ total_km: 15, points_km: 35 });

		const overrideRow = await env.DB.prepare(
			"SELECT override_status, override_reason, final_status FROM activity_results WHERE event_id = ?1 AND activity_id = ?2",
		)
			.bind(ev.id, slowActId)
			.first<{
				override_status: string;
				override_reason: string;
				final_status: string;
			}>();
		expect(overrideRow).toEqual({
			override_status: "valid",
			override_reason: "Đã xác minh GPS thực địa",
			final_status: "valid",
		});

		// [BR-24] Locked event cannot change published via PATCH or POST /publish -> 409 EVENT_LOCKED
		const lockedEv = await seedEvent({
			status: "running",
			published: 1,
			blockedAt: BASE_NOW - 100,
			blockedBy: admin.id,
			blockedReason: "Khoá sự kiện kiểm tra BR-24",
		});
		const patchLockedPub = await execFetch(
			app,
			`/api/admin/events/${lockedEv.id}`,
			{
				method: "PATCH",
				headers: {
					Origin: ORIGIN,
					Cookie: adminCookie,
					"Content-Type": "application/json",
				},
				body: JSON.stringify({ published: false }),
			},
		);
		expect(patchLockedPub.status).toBe(409);
		expect(
			errorResponseSchema.parse(await patchLockedPub.json()).error.code,
		).toBe("EVENT_LOCKED");

		const pubLockedRes = await execFetch(
			app,
			`/api/admin/events/${lockedEv.id}/publish`,
			{
				method: "POST",
				headers: { Origin: ORIGIN, Cookie: adminCookie },
			},
		);
		expect(pubLockedRes.status).toBe(409);
		expect(
			errorResponseSchema.parse(await pubLockedRes.json()).error.code,
		).toBe("EVENT_LOCKED");

		// Editing description on locked event is still allowed!
		const patchLockedDesc = await execFetch(
			app,
			`/api/admin/events/${lockedEv.id}`,
			{
				method: "PATCH",
				headers: {
					Origin: ORIGIN,
					Cookie: adminCookie,
					"Content-Type": "application/json",
				},
				body: JSON.stringify({ description: "Cập nhật thông báo bảo trì" }),
			},
		);
		expect(patchLockedDesc.status).toBe(200);

		// [BR-24] Ended event cannot change published -> 409 EVENT_ENDED
		const endedEv = await seedEvent({
			status: "awaiting_finalize",
			published: 1,
		});
		const pubEndedRes = await execFetch(
			app,
			`/api/admin/events/${endedEv.id}/publish`,
			{
				method: "POST",
				headers: { Origin: ORIGIN, Cookie: adminCookie },
			},
		);
		expect(pubEndedRes.status).toBe(409);
		expect(errorResponseSchema.parse(await pubEndedRes.json()).error.code).toBe(
			"EVENT_ENDED",
		);

		// [BR-15] Finalized event cannot change rules -> 409 EVENT_FINALIZED
		const finEv = await seedEvent({
			status: "finalized",
			published: 1,
			finalizedAt: BASE_NOW - 50,
		});
		const patchFinRules = await execFetch(
			app,
			`/api/admin/events/${finEv.id}`,
			{
				method: "PATCH",
				headers: {
					Origin: ORIGIN,
					Cookie: adminCookie,
					"Content-Type": "application/json",
				},
				body: JSON.stringify({ rules: updatedRules }),
			},
		);
		expect(patchFinRules.status).toBe(409);
		expect(
			errorResponseSchema.parse(await patchFinRules.json()).error.code,
		).toBe("EVENT_FINALIZED");
	});

	it("handles publish, unpublish (invalidating DO snapshot), and duplicate (copying boards/teams/rules without participants)", async () => {
		const app = buildTestApp();
		const admin = await seedUser({ role: "admin" });
		const runner = await seedUser({ displayName: "VĐV Gốc" });
		const adminCookie = await loginCookieFor(app, admin.id);

		const ev = await seedEvent({
			name: "Giải Mùa Xuân",
			status: "draft",
			published: 0,
			featured: 1,
			hasTeams: 1,
		});
		const stub = trackRoomStub(ev.id);

		await env.DB.batch([
			env.DB.prepare(
				"INSERT INTO event_boards (event_id, slug, name, format, sex_filter, goal_km, sort_order) VALUES (?1, 'nu', 'Bảng Nữ', 'individual', 'F', 55, 0)",
			).bind(ev.id),
			env.DB.prepare(
				"INSERT INTO teams (event_id, name, captain_user_id) VALUES (?1, 'Đội Mai Vàng', ?2)",
			).bind(ev.id, runner.id),
		]);

		// Publish draft -> running
		const pubRes = await execFetch(app, `/api/admin/events/${ev.id}/publish`, {
			method: "POST",
			headers: { Origin: ORIGIN, Cookie: adminCookie },
		});
		expect(pubRes.status).toBe(200);
		const pubDetail = adminEventDetailSchema.parse(await pubRes.json());
		expect(pubDetail.published).toBe(true);
		expect(pubDetail.status).toBe("running");

		// Add participant + warm DO snapshot
		await env.DB.batch([
			env.DB.prepare(
				"INSERT INTO event_participants (event_id, user_id, joined_at) VALUES (?1, ?2, ?3)",
			).bind(ev.id, runner.id, START_AT),
			env.DB.prepare(
				"INSERT INTO user_event_stats (event_id, user_id, total_km, points_km, valid_days, valid_activities, finished, blocked, updated_at) VALUES (?1, ?2, 20, 20, 2, 2, 0, 0, ?3)",
			).bind(ev.id, runner.id, BASE_NOW),
		]);
		await stub.fetch(`https://do.internal/snapshot?event_id=${ev.id}`);

		// Duplicate -> new draft with copied boards & teams, featured=0, 0 participants!
		const dupRes = await execFetch(
			app,
			`/api/admin/events/${ev.id}/duplicate`,
			{
				method: "POST",
				headers: { Origin: ORIGIN, Cookie: adminCookie },
			},
		);
		expect(dupRes.status).toBe(201);
		const dupDetail = adminEventDetailSchema.parse(await dupRes.json());
		expect(dupDetail.id).not.toBe(ev.id);
		expect(dupDetail.slug).not.toBe(ev.slug);
		expect(dupDetail.name).toBe("Giải Mùa Xuân (Bản sao)");
		expect(dupDetail.published).toBe(false);
		expect(dupDetail.status).toBe("draft");
		expect(dupDetail.featured).toBe(false);
		expect(dupDetail.participant_count).toBe(0);
		expect(dupDetail.boards.map((b) => [b.slug, b.goal_km])).toEqual([
			["nu", 55],
		]);
		expect(dupDetail.teams.map((t) => [t.name, t.captain_user_id])).toEqual([
			["Đội Mai Vàng", null],
		]);

		// Unpublish original -> published = 0, status = 'draft', DO snapshot invalidated!
		const unpubRes = await execFetch(
			app,
			`/api/admin/events/${ev.id}/unpublish`,
			{
				method: "POST",
				headers: { Origin: ORIGIN, Cookie: adminCookie },
			},
		);
		expect(unpubRes.status).toBe(200);
		const unpubDetail = adminEventDetailSchema.parse(await unpubRes.json());
		expect(unpubDetail.published).toBe(false);
		expect(unpubDetail.status).toBe("draft");

		await runInDurableObject(stub, async (_inst, state) => {
			const rows = state.storage.sql
				.exec<{ snapshot_json: string | null }>(
					"SELECT snapshot_json FROM room_state WHERE id = 1",
				)
				.toArray();
			expect(rows[0]?.snapshot_json ?? null).toBeNull();
		});
	});

	it("[BR-22][BR-23][BR-29] enforces REASON_REQUIRED on block/unblock/end-now, hides & skips scoring while locked, scores catch-up on unblock, and enforces one-way end-now", async () => {
		const app = buildTestApp();
		const admin = await seedUser({ role: "admin" });
		const member = await seedUser({ displayName: "VĐV Chạy Khi Khoá" });
		const adminCookie = await loginCookieFor(app, admin.id);
		const memberCookie = await loginCookieFor(app, member.id);

		const ev = await seedEvent({ status: "running", published: 1 });
		trackRoomStub(ev.id);
		await env.DB.prepare(
			"INSERT INTO event_participants (event_id, user_id, joined_at) VALUES (?1, ?2, ?3)",
		)
			.bind(ev.id, member.id, START_AT)
			.run();

		// Short/missing reason -> 400 REASON_REQUIRED on block, unblock, end-now
		for (const action of ["block", "unblock", "end-now"] as const) {
			for (const bad of [{}, { reason: "   quá ngắn  " }]) {
				const badRes = await execFetch(
					app,
					`/api/admin/events/${ev.id}/${action}`,
					{
						method: "POST",
						headers: {
							Origin: ORIGIN,
							Cookie: adminCookie,
							"Content-Type": "application/json",
						},
						body: JSON.stringify(bad),
					},
				);
				expect(badRes.status).toBe(400);
				expect(errorResponseSchema.parse(await badRes.json()).error.code).toBe(
					"REASON_REQUIRED",
				);
			}
		}

		// Lock event (BR-22)
		const blockRes = await execFetch(app, `/api/admin/events/${ev.id}/block`, {
			method: "POST",
			headers: {
				Origin: ORIGIN,
				Cookie: adminCookie,
				"Content-Type": "application/json",
			},
			body: JSON.stringify({
				reason: "Tạm khoá sự kiện để kiểm tra đường truyền webhook",
			}),
		});
		expect(blockRes.status).toBe(200);
		const blockedDetail = adminEventDetailSchema.parse(await blockRes.json());
		expect(blockedDetail.display_status).toBe("blocked");
		expect(blockedDetail.blocked_reason).toBe(
			"Tạm khoá sự kiện để kiểm tra đường truyền webhook",
		);

		// Member cannot see locked event (404)
		const memberViewRes = await execFetch(app, `/api/events/${ev.slug}`, {
			headers: { Cookie: memberCookie },
		});
		expect(memberViewRes.status).toBe(404);

		// Activity uploaded while locked is stored in `activities`, and evaluateUser skips scoring ('event_blocked')!
		await seedRawActivity({
			userId: member.id,
			startAt: START_AT + 7200,
			distanceM: 12_000,
			movingTimeS: 3600,
		});
		const skippedEval = await evaluateUser(env.DB, ev.id, member.id, BASE_NOW);
		expect(skippedEval.skipped).toBe("event_blocked");

		// Unblock -> clears blocked_*, scores buffered 12 km activity, and records unblock_event!
		const unblockRes = await execFetch(
			app,
			`/api/admin/events/${ev.id}/unblock`,
			{
				method: "POST",
				headers: {
					Origin: ORIGIN,
					Cookie: adminCookie,
					"Content-Type": "application/json",
				},
				body: JSON.stringify({
					reason: "Đã kiểm tra xong, mở khoá và chấm bù cho VĐV",
				}),
			},
		);
		expect(unblockRes.status).toBe(200);
		const unblockedDetail = adminEventDetailSchema.parse(
			await unblockRes.json(),
		);
		expect(unblockedDetail.blocked_at).toBeNull();
		expect(unblockedDetail.display_status).toBe("running");
		expect(unblockedDetail.total_km).toBe(12);

		// [BR-23] End early is strictly one-way!
		const endRes1 = await execFetch(app, `/api/admin/events/${ev.id}/end-now`, {
			method: "POST",
			headers: {
				Origin: ORIGIN,
				Cookie: adminCookie,
				"Content-Type": "application/json",
			},
			body: JSON.stringify({
				reason: "Kết thúc sự kiện sớm do thời tiết bão lớn",
			}),
		});
		expect(endRes1.status).toBe(200);
		const endedDetail = adminEventDetailSchema.parse(await endRes1.json());
		expect(endedDetail.end_at).toBe(BASE_NOW);
		expect(endedDetail.ended_early_at).toBe(BASE_NOW);
		expect(endedDetail.status).toBe("grace");

		const endRes2 = await execFetch(app, `/api/admin/events/${ev.id}/end-now`, {
			method: "POST",
			headers: {
				Origin: ORIGIN,
				Cookie: adminCookie,
				"Content-Type": "application/json",
			},
			body: JSON.stringify({
				reason: "Thử gọi kết thúc sớm lần hai phải bị chặn",
			}),
		});
		expect(endRes2.status).toBe(409);
		expect(errorResponseSchema.parse(await endRes2.json()).error.code).toBe(
			"EVENT_ENDED",
		);
	});

	it("[BR-01][BR-29] allows admin to change participant team after team_lock_at and remove participant with audit + stats cleanup", async () => {
		const app = buildTestApp();
		const admin = await seedUser({ role: "admin" });
		const runner = await seedUser({ displayName: "VĐV Đổi Đội Muộn" });
		const adminCookie = await loginCookieFor(app, admin.id);
		const runnerCookie = await loginCookieFor(app, runner.id);

		// team_lock_at is in the PAST -> member self-change is 409 TEAM_LOCKED, admin PUT succeeds!
		const ev = await seedEvent({
			status: "running",
			published: 1,
			hasTeams: 1,
			teamLockAt: BASE_NOW - 3600,
		});
		const t1 = await env.DB.prepare(
			"INSERT INTO teams (event_id, name) VALUES (?1, 'Đội Cũ') RETURNING id",
		)
			.bind(ev.id)
			.first<{ id: number }>();
		const t2 = await env.DB.prepare(
			"INSERT INTO teams (event_id, name) VALUES (?1, 'Đội Mới') RETURNING id",
		)
			.bind(ev.id)
			.first<{ id: number }>();
		const team1 = t1?.id ?? 0;
		const team2 = t2?.id ?? 0;

		await env.DB.prepare(
			"INSERT INTO event_participants (event_id, user_id, team_id, joined_at) VALUES (?1, ?2, ?3, ?4)",
		)
			.bind(ev.id, runner.id, team1, START_AT)
			.run();
		await seedRawActivity({
			userId: runner.id,
			startAt: START_AT + 1800,
			distanceM: 8000,
			movingTimeS: 2400,
		});
		await evaluateUser(env.DB, ev.id, runner.id, BASE_NOW);

		// Member self team change fails with 409 TEAM_LOCKED
		const selfChange = await execFetch(app, `/api/events/${ev.slug}/team`, {
			method: "PUT",
			headers: {
				Origin: ORIGIN,
				Cookie: runnerCookie,
				"Content-Type": "application/json",
			},
			body: JSON.stringify({ team_id: team2 }),
		});
		expect(selfChange.status).toBe(409);
		expect(errorResponseSchema.parse(await selfChange.json()).error.code).toBe(
			"TEAM_LOCKED",
		);

		// Missing reason -> 400 REASON_REQUIRED
		const badReasonRes = await execFetch(
			app,
			`/api/admin/events/${ev.id}/participants/${runner.id}`,
			{
				method: "PUT",
				headers: {
					Origin: ORIGIN,
					Cookie: adminCookie,
					"Content-Type": "application/json",
				},
				body: JSON.stringify({ team_id: team2, reason: "ngắn" }),
			},
		);
		expect(badReasonRes.status).toBe(400);
		expect(
			errorResponseSchema.parse(await badReasonRes.json()).error.code,
		).toBe("REASON_REQUIRED");

		// Admin changes team after team_lock_at -> 200 OK + stats.team_id updated + admin_change_team audit
		const adminChange = await execFetch(
			app,
			`/api/admin/events/${ev.id}/participants/${runner.id}`,
			{
				method: "PUT",
				headers: {
					Origin: ORIGIN,
					Cookie: adminCookie,
					"Content-Type": "application/json",
				},
				body: JSON.stringify({
					team_id: team2,
					reason: "BTC điều chuyển đội theo đơn đăng ký bổ sung",
				}),
			},
		);
		expect(adminChange.status).toBe(200);
		const statsAfterTeam = await env.DB.prepare(
			"SELECT team_id, total_km FROM user_event_stats WHERE event_id = ?1 AND user_id = ?2",
		)
			.bind(ev.id, runner.id)
			.first<{ team_id: number; total_km: number }>();
		expect(statsAfterTeam).toEqual({ team_id: team2, total_km: 8 });

		// Admin removes participant -> deletes participant, cleans up stats & results, records remove_participant audit
		const adminRemove = await execFetch(
			app,
			`/api/admin/events/${ev.id}/participants/${runner.id}`,
			{
				method: "PUT",
				headers: {
					Origin: ORIGIN,
					Cookie: adminCookie,
					"Content-Type": "application/json",
				},
				body: JSON.stringify({
					remove: true,
					reason: "VĐV xin rút khỏi giải vì chấn thương đầu gối",
				}),
			},
		);
		expect(adminRemove.status).toBe(200);

		const statsAfterRemove = await env.DB.prepare(
			"SELECT COUNT(*) AS cnt FROM user_event_stats WHERE event_id = ?1 AND user_id = ?2",
		)
			.bind(ev.id, runner.id)
			.first<{ cnt: number }>();
		expect(statsAfterRemove?.cnt).toBe(0);

		const audits = await env.DB.prepare(
			"SELECT action FROM audit_logs WHERE event_id = ?1 AND target_id = ?2 ORDER BY id ASC",
		)
			.bind(ev.id, String(runner.id))
			.all<{ action: string }>();
		expect(audits.results.map((a) => a.action)).toEqual([
			"admin_change_team",
			"remove_participant",
		]);
	});

	it("[BR-15][BR-14] enforces finalize preconditions (awaiting_finalize + empty review queue), freezes finalized BXH, supports unfinalize & reevaluate", async () => {
		const app = buildTestApp();
		const admin = await seedUser({ role: "admin" });
		const runner = await seedUser({ displayName: "VĐV Chung Kết", sex: "M" });
		const adminCookie = await loginCookieFor(app, admin.id);

		// 1) Running event -> finalize fails with 409 EVENT_NOT_FINALIZABLE
		const runningEv = await seedEvent({ status: "running", published: 1 });
		const notFinalizableRes = await execFetch(
			app,
			`/api/admin/events/${runningEv.id}/finalize`,
			{
				method: "POST",
				headers: {
					Origin: ORIGIN,
					Cookie: adminCookie,
					"Content-Type": "application/json",
				},
				body: JSON.stringify({
					reason: "Cố tình chốt khi giải vẫn đang chạy",
				}),
			},
		);
		expect(notFinalizableRes.status).toBe(409);
		expect(
			errorResponseSchema.parse(await notFinalizableRes.json()).error.code,
		).toBe("EVENT_NOT_FINALIZABLE");

		// 2) awaiting_finalize event with pending review -> 409 REVIEW_QUEUE_NOT_EMPTY
		const ev = await seedEvent({ status: "awaiting_finalize", published: 1 });
		const stub = trackRoomStub(ev.id);
		await env.DB.prepare(
			"INSERT INTO event_participants (event_id, user_id, joined_at) VALUES (?1, ?2, ?3)",
		)
			.bind(ev.id, runner.id, START_AT)
			.run();

		const validAct = await seedRawActivity({
			userId: runner.id,
			startAt: START_AT + 1000,
			distanceM: 15_000,
			movingTimeS: 4500,
		});
		const reviewAct = await seedRawActivity({
			userId: runner.id,
			startAt: START_AT + 90_000,
			distanceM: 10_000,
			movingTimeS: 3000,
		});
		await evaluateUser(env.DB, ev.id, runner.id, BASE_NOW);
		// Mark 2nd activity as pending 'review'
		await env.DB.prepare(
			"UPDATE activity_results SET auto_status = 'review', final_status = 'review' WHERE event_id = ?1 AND activity_id = ?2",
		)
			.bind(ev.id, reviewAct)
			.run();

		const queueNotEmptyRes = await execFetch(
			app,
			`/api/admin/events/${ev.id}/finalize`,
			{
				method: "POST",
				headers: {
					Origin: ORIGIN,
					Cookie: adminCookie,
					"Content-Type": "application/json",
				},
				body: JSON.stringify({
					reason: "Chốt giải khi vẫn còn bài chờ duyệt",
				}),
			},
		);
		expect(queueNotEmptyRes.status).toBe(409);
		expect(
			errorResponseSchema.parse(await queueNotEmptyRes.json()).error.code,
		).toBe("REVIEW_QUEUE_NOT_EMPTY");

		// Resolve review via admin override -> 'valid', then call POST /:id/reevaluate
		await env.DB.prepare(
			"UPDATE activity_results SET override_status = 'valid', override_reason = 'Hợp lệ sau đối soát', final_status = 'valid' WHERE event_id = ?1 AND activity_id = ?2",
		)
			.bind(ev.id, reviewAct)
			.run();

		const reevalRes = await execFetch(
			app,
			`/api/admin/events/${ev.id}/reevaluate`,
			{
				method: "POST",
				headers: {
					Origin: ORIGIN,
					Cookie: adminCookie,
					"Content-Type": "application/json",
				},
				body: JSON.stringify({
					reason: "Chấm lại toàn bộ sự kiện trước khi chốt giải",
				}),
			},
		);
		expect(reevalRes.status).toBe(200);
		const reevalBody = reevaluateEventResponseSchema.parse(
			await reevalRes.json(),
		);
		expect(reevalBody.evaluated_count).toBe(1);
		expect(validAct).toBeGreaterThan(0);

		// Warm DO snapshot at 25 km
		await runDurableObjectAlarm(stub);
		const snapBeforeFinalize = (await (
			await stub.fetch(`https://do.internal/snapshot?event_id=${ev.id}`)
		).json()) as SnapshotEndpointResponse;
		expect(snapBeforeFinalize.snapshot.total_km_event).toBe(25);

		// Finalize -> 200 OK!
		const finRes = await execFetch(app, `/api/admin/events/${ev.id}/finalize`, {
			method: "POST",
			headers: {
				Origin: ORIGIN,
				Cookie: adminCookie,
				"Content-Type": "application/json",
			},
			body: JSON.stringify({
				reason: "Đã duyệt hết hàng chờ, chốt kết quả giải chính thức",
			}),
		});
		expect(finRes.status).toBe(200);
		const finDetail = adminEventDetailSchema.parse(await finRes.json());
		expect(finDetail.status).toBe("finalized");
		expect(finDetail.finalized_at).toBe(BASE_NOW);

		// [BR-15] After finalize: new activity + evaluateUser is skipped ('finalized'), reevaluate returns 409 EVENT_FINALIZED, DO stays frozen at 25 km!
		await seedRawActivity({
			userId: runner.id,
			startAt: START_AT + 180_000,
			distanceM: 20_000,
			movingTimeS: 6000,
		});
		const postFinEval = await evaluateUser(env.DB, ev.id, runner.id, BASE_NOW);
		expect(postFinEval.skipped).toBe("finalized");

		const reevalOnFin = await execFetch(
			app,
			`/api/admin/events/${ev.id}/reevaluate`,
			{
				method: "POST",
				headers: {
					Origin: ORIGIN,
					Cookie: adminCookie,
					"Content-Type": "application/json",
				},
				body: JSON.stringify({
					reason: "Chấm lại giải đã chốt phải bị từ chối",
				}),
			},
		);
		expect(reevalOnFin.status).toBe(409);
		expect(errorResponseSchema.parse(await reevalOnFin.json()).error.code).toBe(
			"EVENT_FINALIZED",
		);

		const snapWhileFin = (await (
			await stub.fetch(`https://do.internal/snapshot?event_id=${ev.id}`)
		).json()) as SnapshotEndpointResponse;
		expect(snapWhileFin.snapshot.total_km_event).toBe(25);

		// Unfinalize -> back to awaiting_finalize, reevaluates new 20 km activity -> total 45 km!
		const unfinRes = await execFetch(
			app,
			`/api/admin/events/${ev.id}/unfinalize`,
			{
				method: "POST",
				headers: {
					Origin: ORIGIN,
					Cookie: adminCookie,
					"Content-Type": "application/json",
				},
				body: JSON.stringify({
					reason: "Mở khoá giải để tính bổ sung bài chạy đồng bộ muộn",
				}),
			},
		);
		expect(unfinRes.status).toBe(200);
		const unfinDetail = adminEventDetailSchema.parse(await unfinRes.json());
		expect(unfinDetail.status).toBe("awaiting_finalize");
		expect(unfinDetail.finalized_at).toBeNull();
		expect(unfinDetail.total_km).toBe(45);
	});

	it("exports UTF-8 BOM CSV with formula injection neutralization, zero strava_athlete_id or standalone sex column, and records export_event_csv audit", async () => {
		// Unit check on escapeCsvCell edge cases (=, +, -, @, \t, \r, leading spaces)
		expect(escapeCsvCell('=HYPERLINK("http://evil.test","Click")')).toBe(
			`"'=HYPERLINK(""http://evil.test"",""Click"")"`,
		);
		expect(escapeCsvCell("+12345")).toBe(`"'+12345"`);
		expect(escapeCsvCell("-SUM(A1:A2)")).toBe(`"'-SUM(A1:A2)"`);
		expect(escapeCsvCell("@cmd")).toBe(`"'@cmd"`);
		expect(escapeCsvCell("\t=1+1")).toBe(`"'\t=1+1"`);
		expect(escapeCsvCell("  =CMD|' /C calc'!A0")).toBe(
			`"'  =CMD|' /C calc'!A0"`,
		);

		const app = buildTestApp();
		const admin = await seedUser({ role: "admin" });
		const cleanFemale = await seedUser({
			displayName: "Nguyễn Thị Hoa",
			sex: "F",
			athleteId: 77_889_900,
		});
		const maliciousRunner = await seedUser({
			displayName: '=HYPERLINK("https://attacker.invalid","Bấm Vào")',
			sex: "M",
			athleteId: 77_889_901,
		});
		const blockedRunner = await seedUser({
			displayName: "Trần Bị Loại",
			sex: "M",
			athleteId: 77_889_902,
		});

		const csvStartAt = zonedDayStartToEpoch("2026-12-01", "Asia/Ho_Chi_Minh");
		const csvEndAt = zonedDayEndToEpoch("2026-12-03", "Asia/Ho_Chi_Minh");
		const ev = await seedEvent({
			slug: `dlpc-csv-${nextSeq()}`,
			status: "finalized",
			published: 1,
			startAt: csvStartAt,
			endAt: csvEndAt,
		});
		const teamRow = await env.DB.prepare(
			"INSERT INTO teams (event_id, name) VALUES (?1, '+Đội Tia Chớp') RETURNING id",
		)
			.bind(ev.id)
			.first<{ id: number }>();
		const teamId = teamRow?.id ?? 0;

		const actDay1Id = 880_000_000 + nextSeq();
		const actDay3Id = 880_000_000 + nextSeq();
		const actBlockedId = 880_000_000 + nextSeq();

		await env.DB.batch([
			env.DB.prepare(
				"INSERT INTO event_boards (event_id, slug, name, format, sex_filter, sort_order) VALUES (?1, 'nam', 'Bảng Nam', 'individual', 'M', 0)",
			).bind(ev.id),
			env.DB.prepare(
				"INSERT INTO event_boards (event_id, slug, name, format, sex_filter, sort_order) VALUES (?1, 'nu', 'Bảng Nữ', 'individual', 'F', 1)",
			).bind(ev.id),
			env.DB.prepare(
				"INSERT INTO event_participants (event_id, user_id, team_id, joined_at) VALUES (?1, ?2, ?3, ?4)",
			).bind(ev.id, cleanFemale.id, teamId, csvStartAt),
			env.DB.prepare(
				"INSERT INTO user_event_stats (event_id, user_id, team_id, total_km, points_km, valid_days, valid_activities, finished, blocked, reached_at, updated_at) VALUES (?1, ?2, ?3, 23.25, 33.75, 2, 2, 1, 0, ?4, ?5)",
			).bind(ev.id, cleanFemale.id, teamId, csvStartAt + 100, BASE_NOW),
			env.DB.prepare(
				"INSERT INTO activities (id, user_id, sport_type, start_at, distance_m, moving_time_s, elapsed_time_s, first_seen_at, fetched_at) VALUES (?1, ?2, 'Run', ?3, 10500, 3150, 3200, ?3, ?3)",
			).bind(actDay1Id, cleanFemale.id, csvStartAt + 3600),
			env.DB.prepare(
				"INSERT INTO activity_results (event_id, activity_id, user_id, auto_status, final_status, local_date, distance_km, counted_km, multiplier, points_km, evaluated_at) VALUES (?1, ?2, ?3, 'valid', 'valid', '2026-12-01', 10.5, 10.5, 2, 21, ?4)",
			).bind(ev.id, actDay1Id, cleanFemale.id, BASE_NOW),
			env.DB.prepare(
				"INSERT INTO activities (id, user_id, sport_type, start_at, distance_m, moving_time_s, elapsed_time_s, first_seen_at, fetched_at) VALUES (?1, ?2, 'Run', ?3, 12750, 3800, 3850, ?3, ?3)",
			).bind(actDay3Id, cleanFemale.id, csvStartAt + 2 * 86_400 + 3600),
			env.DB.prepare(
				"INSERT INTO activity_results (event_id, activity_id, user_id, auto_status, final_status, local_date, distance_km, counted_km, multiplier, points_km, evaluated_at) VALUES (?1, ?2, ?3, 'valid', 'valid', '2026-12-03', 12.75, 12.75, 1, 12.75, ?4)",
			).bind(ev.id, actDay3Id, cleanFemale.id, BASE_NOW),
			env.DB.prepare(
				"INSERT INTO event_participants (event_id, user_id, team_id, joined_at) VALUES (?1, ?2, ?3, ?4)",
			).bind(ev.id, maliciousRunner.id, teamId, csvStartAt),
			env.DB.prepare(
				"INSERT INTO user_event_stats (event_id, user_id, team_id, total_km, points_km, valid_days, valid_activities, finished, blocked, reached_at, updated_at) VALUES (?1, ?2, ?3, 0, 0, 0, 0, 0, 0, NULL, ?4)",
			).bind(ev.id, maliciousRunner.id, teamId, BASE_NOW),
			env.DB.prepare(
				"INSERT INTO event_participants (event_id, user_id, team_id, joined_at) VALUES (?1, ?2, ?3, ?4)",
			).bind(ev.id, blockedRunner.id, teamId, csvStartAt),
			env.DB.prepare(
				"INSERT INTO user_event_stats (event_id, user_id, team_id, total_km, points_km, valid_days, valid_activities, finished, blocked, reached_at, updated_at) VALUES (?1, ?2, ?3, 120, 120, 15, 15, 1, 1, ?4, ?5)",
			).bind(ev.id, blockedRunner.id, teamId, csvStartAt + 50, BASE_NOW),
			env.DB.prepare(
				"INSERT INTO activities (id, user_id, sport_type, start_at, distance_m, moving_time_s, elapsed_time_s, first_seen_at, fetched_at) VALUES (?1, ?2, 'Run', ?3, 15000, 4200, 4200, ?3, ?3)",
			).bind(actBlockedId, blockedRunner.id, csvStartAt + 7200),
			env.DB.prepare(
				"INSERT INTO activity_results (event_id, activity_id, user_id, auto_status, final_status, local_date, distance_km, counted_km, multiplier, points_km, evaluated_at) VALUES (?1, ?2, ?3, 'valid', 'valid', '2026-12-01', 15, 15, 1, 15, ?4)",
			).bind(ev.id, actBlockedId, blockedRunner.id, BASE_NOW),
		]);

		const adminCookie = await loginCookieFor(app, admin.id);
		const csvRes = await execFetch(
			app,
			`/api/admin/events/${ev.id}/export.csv`,
			{ headers: { Cookie: adminCookie } },
		);
		expect(csvRes.status).toBe(200);
		expect(csvRes.headers.get("content-type")).toBe("text/csv; charset=utf-8");
		expect(csvRes.headers.get("content-disposition")).toBe(
			`attachment; filename="results-${ev.slug}.csv"`,
		);

		const rawBytes = new Uint8Array(await csvRes.arrayBuffer());
		// UTF-8 BOM = 0xEF, 0xBB, 0xBF
		expect(Array.from(rawBytes.slice(0, 3))).toEqual([0xef, 0xbb, 0xbf]);

		const csvWithBom = new TextDecoder("utf-8", {
			ignoreBOM: true,
			fatal: false,
		}).decode(rawBytes);
		expect(csvWithBom.startsWith("\uFEFF")).toBe(true);

		// Must NEVER contain strava_athlete_id or standalone Sex column
		expect(csvWithBom).not.toContain("77889900");
		expect(csvWithBom).not.toContain("77889901");
		expect(csvWithBom).not.toContain("77889902");
		expect(csvWithBom).not.toContain("strava_athlete_id");

		const lines = csvWithBom.slice(1).trim().split("\r\n");
		expect(lines[0]).toBe(
			"Hạng,Tên hiển thị,Đội,Bảng,Tổng km thực,Tổng km điểm,Ngày hợp lệ,Hoàn thành,Trạng thái chặn,01/12,02/12,03/12",
		);
		expect(lines).toHaveLength(4); // header + 3 runners
		expect(lines[1]).toContain("Nguyễn Thị Hoa");
		expect(lines[1]).toContain(`"'+Đội Tia Chớp"`);
		expect(lines[1]).toContain("Bảng Nữ");
		expect(lines[1]).toContain("23.25,33.75,2,Hoàn thành,Hợp lệ,10.5,-,12.75");
		expect(lines[2]).toContain(
			`"'=HYPERLINK(""https://attacker.invalid"",""Bấm Vào"")"`,
		);
		expect(lines[2]).toContain("-,-,-,Chưa hoàn thành,Hợp lệ,-,-,-");
		expect(lines[3]).toContain("Trần Bị Loại");
		expect(lines[3]).toContain("-,-,-,Chưa hoàn thành,Bị chặn,-,-,-");

		// Chế độ ?metric=points xuất ô ngày theo Km điểm (đã nhân hệ số ×2 ở ngày 01/12 -> 21)
		const pointsCsvRes = await execFetch(
			app,
			`/api/admin/events/${ev.id}/export.csv?metric=points`,
			{ headers: { Cookie: adminCookie } },
		);
		expect(pointsCsvRes.status).toBe(200);
		expect(pointsCsvRes.headers.get("content-disposition")).toBe(
			`attachment; filename="results-points-${ev.slug}.csv"`,
		);
		const pointsText = new TextDecoder("utf-8", {
			ignoreBOM: true,
			fatal: false,
		}).decode(await pointsCsvRes.arrayBuffer());
		expect(pointsText).toContain("23.25,33.75,2,Hoàn thành,Hợp lệ,21,-,12.75");

		// Verify export_event_csv audit written with reason = null
		const exportAudit = await env.DB.prepare(
			"SELECT action, reason FROM audit_logs WHERE event_id = ?1 AND action = 'export_event_csv' LIMIT 1",
		)
			.bind(ev.id)
			.first<{ action: string; reason: string | null }>();
		expect(exportAudit).toEqual({
			action: "export_event_csv",
			reason: null,
		});
	});

	it("[BR-25][BR-27] immediately invalidates LeaderboardRoom snapshot & WebSocket /live projection on PATCH members -> self_only (even before 2s alarm or with 0 participants)", async () => {
		const liveEnv: Env = { ...env, APP_URL: ORIGIN };
		const app = buildTestApp();
		const admin = await seedUser({ role: "admin" });
		const memberA = await seedUser({ displayName: "VĐV A" });
		const memberB = await seedUser({ displayName: "VĐV B" });
		const adminCookie = await loginCookieFor(app, admin.id);
		const memberACookie = await loginCookieFor(app, memberA.id);

		// 1. Subcase A: 0-participant published event with teams -> warm DO snapshot under `members` -> PATCH `self_only`
		const zeroPartEv = await seedEvent({
			name: "Giải Chưa Có VĐV",
			status: "running",
			published: 1,
			hasTeams: 1,
		});
		const zeroStub = trackRoomStub(zeroPartEv.id);
		await env.DB.prepare(
			"INSERT INTO teams (event_id, name) VALUES (?1, 'Đội Sóng Biển')",
		)
			.bind(zeroPartEv.id)
			.run();

		const preWarmZeroWs = await openLiveWebSocket({
			app,
			testEnv: liveEnv,
			appOrigin: ORIGIN,
			slug: zeroPartEv.slug,
			cookie: memberACookie,
			activeClientSockets,
		});
		await preWarmZeroWs.waitForCount(3);
		expect(
			wsTeamLeaderboardMessageSchema.parse(
				atOrThrow(preWarmZeroWs.parsedMessages, 2),
			).rows,
		).toHaveLength(1);

		const selfOnlyRules: Rules = {
			...structuredClone(DEFAULT_RULES),
			leaderboard: { visibility: "self_only" },
		};
		const patchZeroRes = await execFetch(
			app,
			`/api/admin/events/${zeroPartEv.id}`,
			{
				method: "PATCH",
				headers: {
					Origin: ORIGIN,
					Cookie: adminCookie,
					"Content-Type": "application/json",
				},
				body: JSON.stringify({ rules: selfOnlyRules }),
			},
			liveEnv,
		);
		expect(patchZeroRes.status).toBe(200);

		// Open socket receives 1012 Snapshot invalidated; immediate reconnect BEFORE alarm sees rows: []
		const closeInfoZero = await preWarmZeroWs.waitForClose();
		expect(closeInfoZero.code).toBe(1012);

		const postPatchZeroWs = await openLiveWebSocket({
			app,
			testEnv: liveEnv,
			appOrigin: ORIGIN,
			slug: zeroPartEv.slug,
			cookie: memberACookie,
			activeClientSockets,
		});
		await postPatchZeroWs.waitForCount(3);
		expect(
			wsTeamLeaderboardMessageSchema.parse(
				atOrThrow(postPatchZeroWs.parsedMessages, 2),
			).rows,
		).toEqual([]);
		postPatchZeroWs.ws.close(1000, "done zero");
		await runDurableObjectAlarm(zeroStub);

		// 2. Subcase B: Active multi-participant event -> warm DO snapshot under `members` -> PATCH `self_only` ->
		//    member connecting to `/live` BEFORE 2s alarm sees ONLY self, admin sees ALL rows!
		const activeEv = await seedEvent({
			name: "Giải Đổi Khẩn Cấp Self Only",
			status: "running",
			published: 1,
			hasTeams: 1,
		});
		const activeStub = trackRoomStub(activeEv.id);
		const teamRow = await env.DB.prepare(
			"INSERT INTO teams (event_id, name) VALUES (?1, 'Đội Bình Minh') RETURNING id",
		)
			.bind(activeEv.id)
			.first<{ id: number }>();
		const teamId = teamRow?.id ?? 1;

		await env.DB.batch([
			env.DB.prepare(
				"INSERT INTO event_participants (event_id, user_id, team_id, joined_at) VALUES (?1, ?2, ?3, ?4)",
			).bind(activeEv.id, memberA.id, teamId, START_AT),
			env.DB.prepare(
				"INSERT INTO event_participants (event_id, user_id, team_id, joined_at) VALUES (?1, ?2, ?3, ?4)",
			).bind(activeEv.id, memberB.id, teamId, START_AT),
		]);
		await seedRawActivity({
			userId: memberA.id,
			startAt: START_AT + 3600,
			distanceM: 5_000,
			movingTimeS: 1600,
		});
		await seedRawActivity({
			userId: memberB.id,
			startAt: START_AT + 3600,
			distanceM: 8_000,
			movingTimeS: 2560,
		});
		await evaluateUser(env.DB, activeEv.id, memberA.id, BASE_NOW);
		await evaluateUser(env.DB, activeEv.id, memberB.id, BASE_NOW);

		// Warm DO snapshot under `visibility: "members"`
		const warmWs = await openLiveWebSocket({
			app,
			testEnv: liveEnv,
			appOrigin: ORIGIN,
			slug: activeEv.slug,
			cookie: memberACookie,
			activeClientSockets,
		});
		await warmWs.waitForCount(3);
		expect(
			wsLeaderboardMessageSchema.parse(atOrThrow(warmWs.parsedMessages, 1))
				.rows,
		).toHaveLength(2);

		// Emergency switch to `self_only` WITHOUT waiting for the 2-second DO alarm
		const patchActiveRes = await execFetch(
			app,
			`/api/admin/events/${activeEv.id}`,
			{
				method: "PATCH",
				headers: {
					Origin: ORIGIN,
					Cookie: adminCookie,
					"Content-Type": "application/json",
				},
				body: JSON.stringify({ rules: selfOnlyRules }),
			},
			liveEnv,
		);
		expect(patchActiveRes.status).toBe(200);
		expect((await warmWs.waitForClose()).code).toBe(1012);

		// Connect immediately BEFORE runDurableObjectAlarm -> memberA sees ONLY self, admin sees BOTH!
		const memberSelfWs = await openLiveWebSocket({
			app,
			testEnv: liveEnv,
			appOrigin: ORIGIN,
			slug: activeEv.slug,
			cookie: memberACookie,
			activeClientSockets,
		});
		const adminFullWs = await openLiveWebSocket({
			app,
			testEnv: liveEnv,
			appOrigin: ORIGIN,
			slug: activeEv.slug,
			cookie: adminCookie,
			activeClientSockets,
		});
		await memberSelfWs.waitForCount(3);
		await adminFullWs.waitForCount(3);

		const memberIndFrame = wsLeaderboardMessageSchema.parse(
			atOrThrow(memberSelfWs.parsedMessages, 1),
		);
		const memberTeamFrame = wsTeamLeaderboardMessageSchema.parse(
			atOrThrow(memberSelfWs.parsedMessages, 2),
		);
		expect(memberIndFrame.rows.map((r) => r.user_id)).toEqual([memberA.id]);
		expect(JSON.stringify(memberIndFrame)).not.toContain("VĐV B");
		expect(memberTeamFrame.rows).toEqual([]);

		const adminIndFrame = wsLeaderboardMessageSchema.parse(
			atOrThrow(adminFullWs.parsedMessages, 1),
		);
		const adminTeamFrame = wsTeamLeaderboardMessageSchema.parse(
			atOrThrow(adminFullWs.parsedMessages, 2),
		);
		expect(adminIndFrame.rows).toHaveLength(2);
		expect(adminTeamFrame.rows).toHaveLength(1);

		memberSelfWs.ws.close(1000, "done");
		adminFullWs.ws.close(1000, "done");
		await runDurableObjectAlarm(activeStub);
	});
});
