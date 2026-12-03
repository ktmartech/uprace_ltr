import {
	createExecutionContext,
	createScheduledController,
	env,
	waitOnExecutionContext,
} from "cloudflare:test";
import {
	REASON_REQUIRED_ACTIONS,
	type ReasonRequiredAction,
} from "@shared/audit";
import { errorResponseSchema } from "@shared/errors";
import {
	individualLeaderboardResponseSchema,
	teamLeaderboardResponseSchema,
} from "@shared/leaderboard";
import {
	CONSENT_VERSION,
	meResponseSchema,
	myProgressSchema,
} from "@shared/me";
import { DEFAULT_RULES, type Rules } from "@shared/rules";
import { afterEach, describe, expect, it } from "vitest";
import {
	createSession,
	setSessionCookie,
	type UserRole,
} from "../src/auth/session";
import { CRON_EVERY_5_MIN, createScheduledHandler } from "../src/cron";
import type { Env } from "../src/env";
import { type AppOptions, createApp } from "../src/index";
import { evaluateUser } from "../src/scoring/evaluate-user";
import {
	cleanupRealtimeRoomsAndSockets,
	openLiveWebSocket,
} from "./helpers/realtime-ws";

const ORIGIN = "https://race.tenclb.vn";
const BASE_NOW = 1_796_700_000;
const START_AT = 1_796_058_000;
const END_AT = 1_798_736_399;

interface ViteGlobMeta {
	glob(
		pattern: string,
		options: { query: string; import: string; eager: true },
	): Record<string, string>;
}

const SRC_RAW_MODULES = (import.meta as unknown as ViteGlobMeta).glob(
	"../src/**/*.ts",
	{
		query: "?raw",
		import: "default",
		eager: true,
	},
);

const activeClientSockets: WebSocket[] = [];
const activeRoomEventIds = new Set<number>();

afterEach(async () => {
	await cleanupRealtimeRoomsAndSockets(activeClientSockets, activeRoomEventIds);
});

let seq = 97_000_000 + Math.floor(Math.random() * 100_000);
function nextSeq(): number {
	seq += 1;
	return seq;
}

function buildMatrixApp(options: AppOptions = {}) {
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
	app: ReturnType<typeof buildMatrixApp>,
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
	app: ReturnType<typeof buildMatrixApp>,
	userId: number,
): Promise<string> {
	const res = await execFetch(app, `/auth/test-login/${userId}`, {
		method: "POST",
		headers: { Origin: ORIGIN },
	});
	expect(res.status).toBe(204);
	const raw = res.headers.get("set-cookie") ?? "";
	const pair = raw.split(";")[0]?.trim() ?? "";
	expect(pair.length).toBeGreaterThan(5);
	return pair;
}

async function seedUser(
	opts: {
		role?: UserRole;
		displayName?: string;
		sex?: "M" | "F";
		consented?: boolean;
	} = {},
): Promise<{ id: number; athleteId: number }> {
	const athleteId = nextSeq();
	const row = await env.DB.prepare(
		`INSERT INTO users (
		   strava_athlete_id, strava_athlete_hash, display_name, sex, role, status,
		   consent_version, consent_at, created_at, updated_at
		 ) VALUES (?1, NULL, ?2, ?3, ?4, 'active', ?5, ?6, ?7, ?7)
		 RETURNING id`,
	)
		.bind(
			athleteId,
			opts.displayName ?? `VĐV Matrix ${athleteId}`,
			opts.sex ?? "M",
			opts.role ?? "member",
			opts.consented === false ? null : CONSENT_VERSION,
			opts.consented === false ? null : BASE_NOW - 3600,
			BASE_NOW - 3600,
		)
		.first<{ id: number }>();
	if (!row) throw new Error("Failed to seed user");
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
		published?: 0 | 1;
		hasTeams?: 0 | 1;
		blockedAt?: number | null;
		rules?: Rules;
	} = {},
): Promise<{ id: number; slug: string }> {
	const n = nextSeq();
	const slug = `mat-ev-${n}`;
	const status = opts.status ?? "running";
	const row = await env.DB.prepare(
		`INSERT INTO events (
		   slug, name, timezone, registration_open_at, start_at, end_at, grace_hours,
		   status, has_teams, rules_json, published, blocked_at, blocked_reason, finalized_at, created_at
		 ) VALUES (?1, ?2, 'Asia/Ho_Chi_Minh', ?3, ?4, ?5, 72, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)
		 RETURNING id`,
	)
		.bind(
			slug,
			`Giải Matrix ${n}`,
			START_AT - 86_400,
			START_AT,
			END_AT,
			status,
			opts.hasTeams ?? 0,
			JSON.stringify(opts.rules ?? DEFAULT_RULES),
			opts.published ?? 1,
			opts.blockedAt ?? null,
			opts.blockedAt != null ? "Tạm khoá đối soát" : null,
			status === "finalized" ? BASE_NOW - 600 : null,
			START_AT - 100_000,
		)
		.first<{ id: number }>();
	if (!row) throw new Error("Failed to seed event");
	return { id: row.id, slug };
}

async function seedActivity(opts: {
	userId: number;
	startAt?: number;
	distanceM?: number;
	movingTimeS?: number;
	elapsedTimeS?: number;
	sportType?: string;
	flagged?: number;
	polylineHash?: string | null;
	retypedFrom?: string | null;
	splitsJson?: string | null;
	metricsJson?: string | null;
	firstSeenAt?: number;
}): Promise<number> {
	const actId = nextSeq();
	const startAt = opts.startAt ?? START_AT + 43_200;
	const moving = opts.movingTimeS ?? 3000;
	const firstSeen = opts.firstSeenAt ?? startAt + 60;
	await env.DB.prepare(
		`INSERT INTO activities (
		   id, user_id, sport_type, name, start_at, moving_time_s, elapsed_time_s,
		   distance_m, manual, trainer, has_gps, flagged, visibility, polyline_hash, splits_json, metrics_json,
		   first_seen_at, fetched_at
		 ) VALUES (?1, ?2, ?3, 'Chạy kiểm thử', ?4, ?5, ?6, ?7, 0, 0, 1, ?8, 'everyone', ?9, ?10, ?11, ?12, ?12)`,
	)
		.bind(
			actId,
			opts.userId,
			opts.sportType ?? "Run",
			startAt,
			moving,
			opts.elapsedTimeS ?? moving,
			opts.distanceM ?? 10_000,
			opts.flagged ?? 0,
			opts.polylineHash ?? null,
			opts.splitsJson ?? null,
			opts.metricsJson ?? null,
			firstSeen,
		)
		.run();
	if (opts.retypedFrom) {
		await env.DB.prepare(
			`INSERT INTO activity_changes (activity_id, field, old_value, new_value, changed_at)
			 VALUES (?1, 'sport_type', ?2, ?3, ?4)`,
		)
			.bind(actId, opts.retypedFrom, opts.sportType ?? "Run", firstSeen + 10)
			.run();
	}
	return actId;
}

/**
 * Bọc `D1Database` để ghi lại mọi lời gọi `db.batch([...])` kèm danh sách câu SQL bên trong,
 * xác minh tính nguyên tử (cùng 1 batch) giữa cập nhật nghiệp vụ và `INSERT INTO audit_logs`.
 */
function wrapBatchAuditSpyDb(db: D1Database) {
	const batches: string[][] = [];
	const stmtSql = new WeakMap<object, string>();

	const wrapStmt = (
		stmt: D1PreparedStatement,
		sql: string,
	): D1PreparedStatement => {
		const proxy = new Proxy(stmt, {
			get(target, prop, receiver) {
				if (prop === "bind") {
					return (...args: unknown[]) => wrapStmt(target.bind(...args), sql);
				}
				const val = Reflect.get(target, prop, receiver);
				return typeof val === "function" ? val.bind(target) : val;
			},
		});
		stmtSql.set(proxy, sql);
		return proxy;
	};

	const proxyDb = new Proxy(db, {
		get(target, prop, receiver) {
			if (prop === "prepare") {
				return (sql: string) => wrapStmt(target.prepare(sql), sql);
			}
			if (prop === "batch") {
				return async <T = unknown>(stmts: D1PreparedStatement[]) => {
					const sqlList = stmts.map((s) => stmtSql.get(s) ?? "<unknown>");
					batches.push(sqlList);
					return target.batch<T>(stmts);
				};
			}
			const val = Reflect.get(target, prop, receiver);
			return typeof val === "function" ? val.bind(target) : val;
		},
	});

	return { db: proxyDb, batches };
}

describe("T4.16 — Automated Admin RBAC, REASON_REQUIRED, Atomic Audit Matrix & 14 Supervision Cases", () => {
	it("[BR-21][BR-25][BR-30] static SQL invariant scan: zero UPDATE/DELETE on audit_logs, zero DELETE FROM events, zero auto-block outside admin moderation", () => {
		const files = Object.entries(SRC_RAW_MODULES);
		expect(files.length).toBeGreaterThan(20);

		for (const [filePath, source] of files) {
			expect(source, `Forbidden UPDATE audit_logs in ${filePath}`).not.toMatch(
				/\bUPDATE\s+audit_logs\b/i,
			);
			expect(
				source,
				`Forbidden DELETE FROM audit_logs in ${filePath}`,
			).not.toMatch(/\bDELETE\s+FROM\s+audit_logs\b/i);
			expect(source, `Forbidden DELETE FROM events in ${filePath}`).not.toMatch(
				/\bDELETE\s+FROM\s+events\b/i,
			);

			if (!filePath.endsWith("routes/admin/moderation.ts")) {
				expect(
					source,
					`Forbidden INSERT INTO user_blocks outside admin moderation in ${filePath}`,
				).not.toMatch(/\bINSERT\s+INTO\s+user_blocks\b/i);
			}
		}
	});

	it("[BR-25][BR-21] enumerates EVERY registered /api/admin/* route from Hono router and enforces 401 for guest, 403 for member, Cache-Control: private, no-store, and zero DELETE routes", async () => {
		const app = buildMatrixApp();
		const member = await seedUser({ role: "member" });
		const memberCookie = await loginCookie(app, member.id);

		const seen = new Set<string>();
		const adminRoutes: { method: string; path: string }[] = [];

		for (const r of app.routes) {
			if (!r.path.startsWith("/api/admin")) continue;
			if (r.method === "ALL" || r.path.includes("*")) continue;
			const key = `${r.method} ${r.path}`;
			if (seen.has(key)) continue;
			seen.add(key);
			adminRoutes.push({ method: r.method, path: r.path });
		}

		// Phải tìm thấy toàn bộ >= 25 endpoint quản trị của Sprint 4
		expect(adminRoutes.length).toBeGreaterThanOrEqual(25);
		// BR-21: Không có bất kỳ route DELETE nào trên sự kiện dưới /api/admin; chỉ cho phép DELETE /api/admin/users/:id
		expect(
			adminRoutes.filter(
				(r) => r.method === "DELETE" && r.path.startsWith("/api/admin/events"),
			),
		).toEqual([]);
		expect(adminRoutes.filter((r) => r.method === "DELETE")).toEqual([
			{ method: "DELETE", path: "/api/admin/users/:id" },
		]);

		for (const route of adminRoutes) {
			const concretePath = route.path.replace(/:[A-Za-z0-9_]+/g, "1");
			const hasBody =
				route.method === "POST" ||
				route.method === "PUT" ||
				route.method === "PATCH" ||
				route.method === "DELETE";

			const guestRes = await execFetch(app, concretePath, {
				method: route.method,
				headers: {
					Origin: ORIGIN,
					...(hasBody ? { "Content-Type": "application/json" } : {}),
				},
				body: hasBody ? "{}" : undefined,
			});
			expect(
				guestRes.status,
				`Expected 401 for guest on ${route.method} ${route.path}`,
			).toBe(401);
			expect(guestRes.headers.get("cache-control")).toBe("private, no-store");
			expect(errorResponseSchema.parse(await guestRes.json()).error.code).toBe(
				"UNAUTHENTICATED",
			);

			const memberRes = await execFetch(app, concretePath, {
				method: route.method,
				headers: {
					Origin: ORIGIN,
					Cookie: memberCookie,
					...(hasBody ? { "Content-Type": "application/json" } : {}),
				},
				body: hasBody ? "{}" : undefined,
			});
			expect(
				memberRes.status,
				`Expected 403 for member on ${route.method} ${route.path}`,
			).toBe(403);
			expect(memberRes.headers.get("cache-control")).toBe("private, no-store");
			expect(errorResponseSchema.parse(await memberRes.json()).error.code).toBe(
				"FORBIDDEN",
			);
		}
	});

	it("[BR-30] enforces 400 REASON_REQUIRED (< 10 chars trimmed) and atomic same-db.batch audit_logs write across ALL REASON_REQUIRED_ACTIONS", async () => {
		const app = buildMatrixApp();
		const admin1 = await seedUser({ role: "admin", displayName: "Admin Một" });
		const admin2 = await seedUser({ role: "admin", displayName: "Admin Hai" });
		const athlete = await seedUser({ role: "member", displayName: "VĐV Thử" });
		const admin1Cookie = await loginCookie(app, admin1.id);
		const admin2Cookie = await loginCookie(app, admin2.id);

		interface ActionSpec {
			setup: () => Promise<{
				method: "POST" | "PUT" | "DELETE";
				path: string;
				cookie: string;
				shortBody: Record<string, unknown>;
				validBody: (reason: string) => Record<string, unknown>;
				/** Ghi đè env cho request (vd `ADMIN_ATHLETE_IDS` để có Chủ hệ thống). */
				envOverrides?: Partial<Env>;
			}>;
		}

		const specs: Record<ReasonRequiredAction, ActionSpec> = {
			override_activity: {
				setup: async () => {
					const ev = await seedEvent({ status: "running" });
					await env.DB.prepare(
						"INSERT INTO event_participants (event_id, user_id, joined_at) VALUES (?1, ?2, ?3)",
					)
						.bind(ev.id, athlete.id, START_AT)
						.run();
					const actId = await seedActivity({ userId: athlete.id });
					await evaluateUser(env.DB, ev.id, athlete.id, BASE_NOW);
					return {
						method: "POST",
						path: `/api/admin/events/${ev.id}/activities/${actId}/override`,
						cookie: admin1Cookie,
						shortBody: { status: "valid", reason: "   ngắn   " },
						validBody: (reason) => ({ status: "valid", reason }),
					};
				},
			},
			clear_suspect: {
				setup: async () => {
					const ev = await seedEvent({ status: "running" });
					await env.DB.prepare(
						`INSERT INTO user_suspicion (
						   event_id, user_id, score, level, reasons_json, review_status, updated_at
						 ) VALUES (?1, ?2, 85, 'suspect', '[{"code":"COPIED_ROUTE","points":50}]', 'open', ?3)`,
					)
						.bind(ev.id, athlete.id, BASE_NOW - 60)
						.run();
					return {
						method: "POST",
						path: `/api/admin/users/${athlete.id}/suspicion/review`,
						cookie: admin1Cookie,
						shortBody: {
							event_id: ev.id,
							status: "cleared",
							clear_patterns: ["COPIED_ROUTE"],
							note: "quá ngắn",
						},
						validBody: (reason) => ({
							event_id: ev.id,
							status: "cleared",
							clear_patterns: ["COPIED_ROUTE"],
							note: reason,
						}),
					};
				},
			},
			block_user: {
				setup: async () => {
					const ev = await seedEvent({ status: "running" });
					return {
						method: "POST",
						path: `/api/admin/users/${athlete.id}/block`,
						cookie: admin1Cookie,
						shortBody: {
							event_id: ev.id,
							reason_code: "COPIED_DATA",
							reason_internal: "   12345  ",
						},
						validBody: (reason) => ({
							event_id: ev.id,
							reason_code: "COPIED_DATA",
							reason_internal: reason,
						}),
					};
				},
			},
			unblock_user: {
				setup: async () => {
					const ev = await seedEvent({ status: "running" });
					const blk = await env.DB.prepare(
						`INSERT INTO user_blocks (
						   user_id, event_id, status, reason_code, reason_public, reason_internal, blocked_by, blocked_at
						 ) VALUES (?1, ?2, 'active', 'RULE_VIOLATION', 'Vi phạm thể lệ', 'Ghi chú nội bộ đủ dài', ?3, ?4)
						 RETURNING id`,
					)
						.bind(athlete.id, ev.id, admin1.id, BASE_NOW - 120)
						.first<{ id: number }>();
					return {
						method: "POST",
						path: `/api/admin/blocks/${blk?.id ?? 0}/unblock`,
						cookie: admin1Cookie,
						shortBody: { note: "ngắn" },
						validBody: (reason) => ({ note: reason }),
					};
				},
			},
			resolve_appeal: {
				setup: async () => {
					const ev = await seedEvent({ status: "running" });
					const blk = await env.DB.prepare(
						`INSERT INTO user_blocks (
						   user_id, event_id, status, reason_code, reason_public, reason_internal, blocked_by, blocked_at
						 ) VALUES (?1, ?2, 'active', 'RULE_VIOLATION', 'Vi phạm thể lệ', 'Ghi chú nội bộ đủ dài', ?3, ?4)
						 RETURNING id`,
					)
						.bind(athlete.id, ev.id, admin1.id, BASE_NOW - 300)
						.first<{ id: number }>();
					const appRow = await env.DB.prepare(
						`INSERT INTO block_appeals (block_id, user_id, message, status, created_at)
						 VALUES (?1, ?2, 'Đề nghị BTC xem xét lại bài chạy của tôi', 'open', ?3)
						 RETURNING id`,
					)
						.bind(blk?.id ?? 0, athlete.id, BASE_NOW - 100)
						.first<{ id: number }>();
					return {
						method: "POST",
						path: `/api/admin/appeals/${appRow?.id ?? 0}/resolve`,
						cookie: admin2Cookie, // BR-20: admin thứ 2 xử lý kháng nghị
						shortBody: { decision: "accepted", note: "ngắn quá" },
						validBody: (reason) => ({ decision: "accepted", note: reason }),
					};
				},
			},
			finalize_event: {
				setup: async () => {
					const ev = await seedEvent({ status: "awaiting_finalize" });
					return {
						method: "POST",
						path: `/api/admin/events/${ev.id}/finalize`,
						cookie: admin1Cookie,
						shortBody: { reason: "chốt" },
						validBody: (reason) => ({ reason }),
					};
				},
			},
			unfinalize_event: {
				setup: async () => {
					const ev = await seedEvent({ status: "finalized" });
					return {
						method: "POST",
						path: `/api/admin/events/${ev.id}/unfinalize`,
						cookie: admin1Cookie,
						shortBody: { reason: "mở khoá" },
						validBody: (reason) => ({ reason }),
					};
				},
			},
			reevaluate_event: {
				setup: async () => {
					const ev = await seedEvent({ status: "running" });
					return {
						method: "POST",
						path: `/api/admin/events/${ev.id}/reevaluate`,
						cookie: admin1Cookie,
						shortBody: { reason: "chấm lại" },
						validBody: (reason) => ({ reason }),
					};
				},
			},
			block_event: {
				setup: async () => {
					const ev = await seedEvent({ status: "running" });
					return {
						method: "POST",
						path: `/api/admin/events/${ev.id}/block`,
						cookie: admin1Cookie,
						shortBody: { reason: "khoá" },
						validBody: (reason) => ({ reason }),
					};
				},
			},
			unblock_event: {
				setup: async () => {
					const ev = await seedEvent({
						status: "running",
						blockedAt: BASE_NOW - 600,
					});
					return {
						method: "POST",
						path: `/api/admin/events/${ev.id}/unblock`,
						cookie: admin1Cookie,
						shortBody: { reason: "mở" },
						validBody: (reason) => ({ reason }),
					};
				},
			},
			end_event_early: {
				setup: async () => {
					const ev = await seedEvent({ status: "running" });
					return {
						method: "POST",
						path: `/api/admin/events/${ev.id}/end-now`,
						cookie: admin1Cookie,
						shortBody: { reason: "dừng" },
						validBody: (reason) => ({ reason }),
					};
				},
			},
			admin_change_team: {
				setup: async () => {
					const ev = await seedEvent({ status: "running", hasTeams: 1 });
					const t1 = await env.DB.prepare(
						"INSERT INTO teams (event_id, name, created_at) VALUES (?1, 'Đội Đỏ', ?2) RETURNING id",
					)
						.bind(ev.id, START_AT)
						.first<{ id: number }>();
					const t2 = await env.DB.prepare(
						"INSERT INTO teams (event_id, name, created_at) VALUES (?1, 'Đội Xanh', ?2) RETURNING id",
					)
						.bind(ev.id, START_AT)
						.first<{ id: number }>();
					await env.DB.prepare(
						"INSERT INTO event_participants (event_id, user_id, team_id, joined_at) VALUES (?1, ?2, ?3, ?4)",
					)
						.bind(ev.id, athlete.id, t1?.id ?? 0, START_AT)
						.run();
					return {
						method: "PUT",
						path: `/api/admin/events/${ev.id}/participants/${athlete.id}`,
						cookie: admin1Cookie,
						shortBody: { team_id: t2?.id ?? 0, reason: "đổi đội" },
						validBody: (reason) => ({ team_id: t2?.id ?? 0, reason }),
					};
				},
			},
			remove_participant: {
				setup: async () => {
					const ev = await seedEvent({ status: "running" });
					await env.DB.prepare(
						"INSERT INTO event_participants (event_id, user_id, joined_at) VALUES (?1, ?2, ?3)",
					)
						.bind(ev.id, athlete.id, START_AT)
						.run();
					return {
						method: "PUT",
						path: `/api/admin/events/${ev.id}/participants/${athlete.id}`,
						cookie: admin1Cookie,
						shortBody: { remove: true, reason: "xoá" },
						validBody: (reason) => ({ remove: true, reason }),
					};
				},
			},
			grant_admin: {
				setup: async () => {
					const target = await seedUser({
						role: "member",
						displayName: "VĐV Đổi Quyền",
					});
					return {
						method: "POST",
						path: `/api/admin/users/${target.id}/role`,
						cookie: admin1Cookie,
						shortBody: { role: "admin", reason: "ngắn" },
						validBody: (reason) => ({ role: "admin", reason }),
						envOverrides: { ADMIN_ATHLETE_IDS: String(admin1.athleteId) },
					};
				},
			},
			revoke_admin: {
				setup: async () => {
					const target = await seedUser({
						role: "admin",
						displayName: "VĐV Đổi Quyền",
					});
					return {
						method: "POST",
						path: `/api/admin/users/${target.id}/role`,
						cookie: admin1Cookie,
						shortBody: { role: "member", reason: "ngắn" },
						validBody: (reason) => ({ role: "member", reason }),
						envOverrides: { ADMIN_ATHLETE_IDS: String(admin1.athleteId) },
					};
				},
			},
			delete_account: {
				setup: async () => {
					const disposable = await seedUser({
						role: "member",
						displayName: "VĐV Cần Xoá",
					});
					return {
						method: "DELETE",
						path: `/api/admin/users/${disposable.id}`,
						cookie: admin1Cookie,
						shortBody: { reason: "xoá" },
						validBody: (reason) => ({ reason }),
					};
				},
			},
		};

		// Bắt buộc đủ 100% danh sách REASON_REQUIRED_ACTIONS
		expect(Object.keys(specs).sort()).toEqual(
			[...REASON_REQUIRED_ACTIONS].sort(),
		);

		for (const action of REASON_REQUIRED_ACTIONS) {
			const tc = await specs[action].setup();

			const beforeAudit = await env.DB.prepare(
				"SELECT COUNT(*) AS cnt, COALESCE(MAX(id), 0) AS max_id FROM audit_logs",
			).first<{ cnt: number; max_id: number }>();

			// 1) Lý do ngắn (< 10 ký tự sau trim) -> 400 REASON_REQUIRED & 0 audit ghi ra
			const badRes = await execFetch(
				app,
				tc.path,
				{
					method: tc.method,
					headers: {
						Origin: ORIGIN,
						Cookie: tc.cookie,
						"Content-Type": "application/json",
					},
					body: JSON.stringify(tc.shortBody),
				},
				{ ...env, ...tc.envOverrides },
			);
			expect(badRes.status, `Expected 400 for ${action}`).toBe(400);
			expect(
				errorResponseSchema.parse(await badRes.json()).error.code,
				`Expected REASON_REQUIRED for ${action}`,
			).toBe("REASON_REQUIRED");

			const midAuditCount = await env.DB.prepare(
				"SELECT COUNT(*) AS cnt FROM audit_logs",
			).first<{ cnt: number }>();
			expect(midAuditCount?.cnt).toBe(beforeAudit?.cnt);

			// 2) Lý do hợp lệ (>= 10 ký tự) -> thành công & ghi audit_logs trong CÙNG 1 db.batch
			const reasonText = `Lý do xác nhận hợp lệ cho ${action}`;
			const spy = wrapBatchAuditSpyDb(env.DB);
			const spyEnv: Env = { ...env, ...tc.envOverrides, DB: spy.db };

			const okRes = await execFetch(
				app,
				tc.path,
				{
					method: tc.method,
					headers: {
						Origin: ORIGIN,
						Cookie: tc.cookie,
						"Content-Type": "application/json",
					},
					body: JSON.stringify(tc.validBody(reasonText)),
				},
				spyEnv,
			);
			expect([200, 201, 204], `Expected 200/201/204 for ${action}`).toContain(
				okRes.status,
			);

			// Xác minh batch chứa INSERT INTO audit_logs cùng với câu lệnh ghi nghiệp vụ (>= 2 câu SQL trong batch, trừ reevaluate_event khi sự kiện 0 VĐV vẫn ghi audit qua batch/run)
			const auditBatches = spy.batches.filter((sqls) =>
				sqls.some((s) => /INSERT\s+INTO\s+audit_logs/i.test(s)),
			);
			expect(
				auditBatches.length,
				`Expected atomic db.batch containing INSERT INTO audit_logs for ${action}`,
			).toBeGreaterThanOrEqual(1);
			if (action !== "reevaluate_event") {
				expect(
					auditBatches[0]?.length ?? 0,
					`Expected state mutation + audit_logs in same db.batch for ${action}`,
				).toBeGreaterThanOrEqual(2);
			}

			const matchingAudit = await env.DB.prepare(
				"SELECT action, reason, actor_role FROM audit_logs WHERE id > ?1 AND action = ?2 LIMIT 1",
			)
				.bind(beforeAudit?.max_id ?? 0, action)
				.first<{ action: string; reason: string | null; actor_role: string }>();
			expect(matchingAudit).toEqual({
				action,
				reason: reasonText,
				actor_role: "admin",
			});
		}
	});

	describe("14 Supervision & Blocking Test Cases (docs/10 §10, Rule 13 §4)", () => {
		it("Case 1 [BR-17]: 1 review activity -> user suspicion score < 30 and level = 'ok' (no flag)", async () => {
			const user = await seedUser();
			const ev = await seedEvent({ status: "running" });
			await env.DB.prepare(
				"INSERT INTO event_participants (event_id, user_id, joined_at) VALUES (?1, ?2, ?3)",
			)
				.bind(ev.id, user.id, START_AT)
				.run();

			// 1 km nhanh bất thường (SPLIT_TOO_FAST = 15đ -> review), 1 bài duy nhất < 3 bài REPEATED_REVIEW
			await seedActivity({
				userId: user.id,
				distanceM: 5000,
				movingTimeS: 1850,
				splitsJson: JSON.stringify([
					{ d: 1000, t: 410 },
					{ d: 1000, t: 410 },
					{ d: 1000, t: 150 },
					{ d: 1000, t: 440 },
					{ d: 1000, t: 440 },
				]),
			});
			await evaluateUser(env.DB, ev.id, user.id, BASE_NOW);

			const susp = await env.DB.prepare(
				"SELECT score, level FROM user_suspicion WHERE event_id = ?1 AND user_id = ?2",
			)
				.bind(ev.id, user.id)
				.first<{ score: number; level: string }>();
			expect(susp?.score ?? 0).toBeLessThan(30);
			expect(susp?.level ?? "ok").toBe("ok");
		});

		it("Case 2 [BR-17]: COPIED_ROUTE -> score >= 50 ('watch'); plus second signal (RETYPED) -> 'suspect' without auto-blocking", async () => {
			const originRunner = await seedUser({ displayName: "Người Chạy Gốc" });
			const suspectRunner = await seedUser({ displayName: "Người Sao Chép" });
			const ev = await seedEvent({ status: "running" });

			for (const uid of [originRunner.id, suspectRunner.id]) {
				await env.DB.prepare(
					"INSERT INTO event_participants (event_id, user_id, joined_at) VALUES (?1, ?2, ?3)",
				)
					.bind(ev.id, uid, START_AT)
					.run();
			}

			const sharedPoly = `poly-copy-${nextSeq()}`;
			await seedActivity({
				userId: originRunner.id,
				startAt: START_AT + 10_000,
				polylineHash: sharedPoly,
			});
			await evaluateUser(env.DB, ev.id, originRunner.id, BASE_NOW);

			// Tín hiệu 1: COPIED_ROUTE (+50) -> watch
			await seedActivity({
				userId: suspectRunner.id,
				startAt: START_AT + 20_000,
				polylineHash: sharedPoly,
			});
			await evaluateUser(env.DB, ev.id, suspectRunner.id, START_AT + 21_000);

			const watchRow = await env.DB.prepare(
				"SELECT score, level FROM user_suspicion WHERE event_id = ?1 AND user_id = ?2",
			)
				.bind(ev.id, suspectRunner.id)
				.first<{ score: number; level: string }>();
			expect(watchRow?.score).toBeGreaterThanOrEqual(50);
			expect(watchRow?.level).toBe("watch");

			// Tín hiệu 2: RETYPED (+40) -> tổng >= 80 -> suspect
			await seedActivity({
				userId: suspectRunner.id,
				startAt: START_AT + 30_000,
				retypedFrom: "Ride",
			});
			await evaluateUser(env.DB, ev.id, suspectRunner.id, START_AT + 31_000);

			const suspectRow = await env.DB.prepare(
				"SELECT score, level FROM user_suspicion WHERE event_id = ?1 AND user_id = ?2",
			)
				.bind(ev.id, suspectRunner.id)
				.first<{ score: number; level: string }>();
			expect(suspectRow?.score).toBeGreaterThanOrEqual(80);
			expect(suspectRow?.level).toBe("suspect");

			// Invariant 6: Máy KHÔNG BAO GIỜ tự tạo bản ghi chặn
			const blocks = await env.DB.prepare(
				"SELECT COUNT(*) AS cnt FROM user_blocks WHERE user_id = ?1",
			)
				.bind(suspectRunner.id)
				.first<{ cnt: number }>();
			expect(blocks?.cnt).toBe(0);
		});

		it("Case 3 [BR-17]: suspect with action_on_suspect = 'hold_new' holds ONLY new activities as 'review' (HELD_SUSPECT) and preserves older valid activities", async () => {
			const rulesHoldNew: Rules = {
				...DEFAULT_RULES,
				suspicion: {
					...DEFAULT_RULES.suspicion,
					action_on_suspect: "hold_new",
				},
			};
			const user = await seedUser();
			const other = await seedUser();
			const ev = await seedEvent({ status: "running", rules: rulesHoldNew });

			for (const uid of [user.id, other.id]) {
				await env.DB.prepare(
					"INSERT INTO event_participants (event_id, user_id, joined_at) VALUES (?1, ?2, ?3)",
				)
					.bind(ev.id, uid, START_AT)
					.run();
			}

			// Hoạt động cũ hợp lệ trước khi bị gắn cờ suspect
			const oldValidActId = await seedActivity({
				userId: user.id,
				startAt: START_AT + 3600,
				firstSeenAt: START_AT + 3700,
			});

			// Tạo 2 tín hiệu để lên mức suspect tại tFlag = START_AT + 50_000
			const sharedPoly = `poly-hold-${nextSeq()}`;
			await seedActivity({
				userId: other.id,
				startAt: START_AT + 10_000,
				polylineHash: sharedPoly,
			});
			await seedActivity({
				userId: user.id,
				startAt: START_AT + 20_000,
				firstSeenAt: START_AT + 20_100,
				polylineHash: sharedPoly,
			});
			await seedActivity({
				userId: user.id,
				startAt: START_AT + 30_000,
				firstSeenAt: START_AT + 30_100,
				retypedFrom: "Ride",
			});

			const tFlag = START_AT + 50_000;
			await evaluateUser(env.DB, ev.id, user.id, tFlag);

			// Hoạt động mới đồng bộ SAU first_flagged_at -> bị giữ làm review (HELD_SUSPECT)
			const newCleanActId = await seedActivity({
				userId: user.id,
				startAt: tFlag + 3600,
				firstSeenAt: tFlag + 3700,
			});
			await evaluateUser(env.DB, ev.id, user.id, tFlag + 4000);

			const oldRes = await env.DB.prepare(
				"SELECT final_status FROM activity_results WHERE event_id = ?1 AND activity_id = ?2",
			)
				.bind(ev.id, oldValidActId)
				.first<{ final_status: string }>();
			const newRes = await env.DB.prepare(
				"SELECT final_status, reasons_json FROM activity_results WHERE event_id = ?1 AND activity_id = ?2",
			)
				.bind(ev.id, newCleanActId)
				.first<{ final_status: string; reasons_json: string }>();

			expect(oldRes?.final_status).toBe("valid");
			expect(newRes?.final_status).toBe("review");
			expect(newRes?.reasons_json).toContain("HELD_SUSPECT");
		});

		it("Case 4 [BR-17]: suspicion score decays over time — after 14 days without new anomalies, score <= 25% of initial points", async () => {
			const suspect = await seedUser();
			const ev = await seedEvent({ status: "running" });
			await env.DB.prepare(
				"INSERT INTO event_participants (event_id, user_id, joined_at) VALUES (?1, ?2, ?3)",
			)
				.bind(ev.id, suspect.id, START_AT)
				.run();

			const t0 = START_AT + 10_000;
			// STRAVA_FLAGGED (30) + AUTO_PAUSE_ABUSE (15) = 45 điểm rủi ro tại t0
			await seedActivity({
				userId: suspect.id,
				startAt: t0,
				distanceM: 5000,
				movingTimeS: 1500,
				elapsedTimeS: 3000,
				flagged: 1,
			});

			await evaluateUser(env.DB, ev.id, suspect.id, t0);
			const initial = await env.DB.prepare(
				"SELECT score FROM user_suspicion WHERE event_id = ?1 AND user_id = ?2",
			)
				.bind(ev.id, suspect.id)
				.first<{ score: number }>();
			expect(initial?.score).toBe(45);

			await evaluateUser(env.DB, ev.id, suspect.id, t0 + 14 * 86_400);
			const decayed = await env.DB.prepare(
				"SELECT score FROM user_suspicion WHERE event_id = ?1 AND user_id = ?2",
			)
				.bind(ev.id, suspect.id)
				.first<{ score: number }>();
			expect(decayed?.score ?? 0).toBeLessThanOrEqual(
				(initial?.score ?? 45) * 0.25,
			);
		});

		it("Cases 5 & 6 [BR-18][BR-19][BR-12]: admin block sets blocked=1, rank=null, reduces team km, broadcasts WS snapshot; unblock restores exact rank & team km", async () => {
			const app = buildMatrixApp();
			const admin = await seedUser({ role: "admin" });
			const runnerA = await seedUser({ displayName: "Runner A (20km)" });
			const runnerB = await seedUser({ displayName: "Runner B (10km)" });
			const adminCookie = await loginCookie(app, admin.id);
			const viewerCookie = await loginCookie(app, runnerB.id);

			const ev = await seedEvent({ status: "running", hasTeams: 1 });
			activeRoomEventIds.add(ev.id);

			const teamRow = await env.DB.prepare(
				"INSERT INTO teams (event_id, name, created_at) VALUES (?1, 'Đội Tốc Độ', ?2) RETURNING id",
			)
				.bind(ev.id, START_AT)
				.first<{ id: number }>();
			const teamId = teamRow?.id ?? 0;

			for (const u of [runnerA, runnerB]) {
				await env.DB.prepare(
					"INSERT INTO event_participants (event_id, user_id, team_id, joined_at) VALUES (?1, ?2, ?3, ?4)",
				)
					.bind(ev.id, u.id, teamId, START_AT)
					.run();
			}

			await seedActivity({
				userId: runnerA.id,
				startAt: START_AT + 10_000,
				distanceM: 10_000,
				movingTimeS: 3000,
			});
			await seedActivity({
				userId: runnerA.id,
				startAt: START_AT + 96_400,
				distanceM: 10_000,
				movingTimeS: 3000,
			});
			await seedActivity({
				userId: runnerB.id,
				startAt: START_AT + 20_000,
				distanceM: 10_000,
				movingTimeS: 3000,
			});
			await evaluateUser(env.DB, ev.id, runnerA.id, BASE_NOW);
			await evaluateUser(env.DB, ev.id, runnerB.id, BASE_NOW);

			const wsConn = await openLiveWebSocket({
				app,
				slug: ev.slug,
				cookie: viewerCookie,
				appOrigin: ORIGIN,
				testEnv: env,
				activeClientSockets,
			});
			await wsConn.waitForCount(3); // hello + leaderboard + team_leaderboard

			// Case 5: Admin chặn runnerA
			const blockRes = await execFetch(
				app,
				`/api/admin/users/${runnerA.id}/block`,
				{
					method: "POST",
					headers: {
						Origin: ORIGIN,
						Cookie: adminCookie,
						"Content-Type": "application/json",
					},
					body: JSON.stringify({
						event_id: ev.id,
						reason_code: "COPIED_DATA",
						reason_internal: "Trùng hoàn toàn dữ liệu bài chạy",
					}),
				},
			);
			expect(blockRes.status).toBe(201);
			const createdBlock = (await blockRes.json()) as { id: number };

			// WS nhận ngay bản cập nhật mới không cần reload
			await wsConn.waitForCount(5);

			const statsBlocked = await env.DB.prepare(
				"SELECT blocked FROM user_event_stats WHERE event_id = ?1 AND user_id = ?2",
			)
				.bind(ev.id, runnerA.id)
				.first<{ blocked: number }>();
			expect(statsBlocked?.blocked).toBe(1);

			const indBlocked = individualLeaderboardResponseSchema.parse(
				await (
					await execFetch(
						app,
						`/api/events/${ev.slug}/leaderboard?type=individual`,
						{
							headers: { Cookie: viewerCookie },
						},
					)
				).json(),
			);
			const rowA = indBlocked.rows.find((r) => r.user_id === runnerA.id);
			const rowB = indBlocked.rows.find((r) => r.user_id === runnerB.id);
			expect(rowB?.rank).toBe(1);
			expect(rowA?.status).toBe("blocked");
			expect(rowA?.rank).toBeNull();

			const teamBlocked = teamLeaderboardResponseSchema.parse(
				await (
					await execFetch(app, `/api/events/${ev.slug}/leaderboard?type=team`, {
						headers: { Cookie: viewerCookie },
					})
				).json(),
			);
			expect(teamBlocked.rows[0]?.points_km).toBe(10); // giảm từ 30 xuống 10 km!

			// Case 6: Gỡ chặn -> chấm lại, runnerA về lại hạng 1 & km đội khôi phục 30 km
			const unblockRes = await execFetch(
				app,
				`/api/admin/blocks/${createdBlock.id}/unblock`,
				{
					method: "POST",
					headers: {
						Origin: ORIGIN,
						Cookie: adminCookie,
						"Content-Type": "application/json",
					},
					body: JSON.stringify({
						note: "Đã xác minh thiết bị GPS hợp lệ của VĐV",
					}),
				},
			);
			expect(unblockRes.status).toBe(200);
			await wsConn.waitForCount(7);

			const indRestored = individualLeaderboardResponseSchema.parse(
				await (
					await execFetch(
						app,
						`/api/events/${ev.slug}/leaderboard?type=individual`,
						{
							headers: { Cookie: viewerCookie },
						},
					)
				).json(),
			);
			expect(indRestored.rows[0]?.user_id).toBe(runnerA.id);
			expect(indRestored.rows[0]?.rank).toBe(1);
			expect(indRestored.rows[0]?.status).toBe("ok");

			const teamRestored = teamLeaderboardResponseSchema.parse(
				await (
					await execFetch(app, `/api/events/${ev.slug}/leaderboard?type=team`, {
						headers: { Cookie: viewerCookie },
					})
				).json(),
			);
			expect(teamRestored.rows[0]?.points_km).toBe(30);
		});

		it("Case 7 [BR-18]: expired block (expires_at <= now) is automatically lifted and rescored by */5 cron", async () => {
			const admin = await seedUser({ role: "admin" });
			const runner = await seedUser();
			const ev = await seedEvent({ status: "running" });

			await env.DB.prepare(
				"INSERT INTO event_participants (event_id, user_id, joined_at) VALUES (?1, ?2, ?3)",
			)
				.bind(ev.id, runner.id, START_AT)
				.run();
			await seedActivity({
				userId: runner.id,
				distanceM: 8000,
				movingTimeS: 2400,
			});
			await evaluateUser(env.DB, ev.id, runner.id, BASE_NOW - 600);

			const blk = await env.DB.prepare(
				`INSERT INTO user_blocks (
				   user_id, event_id, status, reason_code, reason_public, reason_internal, blocked_by, blocked_at, expires_at
				 ) VALUES (?1, ?2, 'active', 'RULE_VIOLATION', 'Tạm chặn 1h', 'Tạm chặn kiểm tra', ?3, ?4, ?5)
				 RETURNING id`,
			)
				.bind(runner.id, ev.id, admin.id, BASE_NOW - 3600, BASE_NOW - 10)
				.first<{ id: number }>();
			await env.DB.prepare(
				"UPDATE user_event_stats SET blocked = 1 WHERE event_id = ?1 AND user_id = ?2",
			)
				.bind(ev.id, runner.id)
				.run();

			const handler = createScheduledHandler({ now: () => BASE_NOW });
			const ctx = createExecutionContext();
			await handler(
				createScheduledController({
					cron: CRON_EVERY_5_MIN,
					scheduledTime: BASE_NOW * 1000,
				}),
				env,
				ctx,
			);
			await waitOnExecutionContext(ctx);

			const afterBlock = await env.DB.prepare(
				"SELECT status FROM user_blocks WHERE id = ?1",
			)
				.bind(blk?.id ?? 0)
				.first<{ status: string }>();
			expect(afterBlock?.status).toBe("expired");

			const afterStats = await env.DB.prepare(
				"SELECT blocked, total_km FROM user_event_stats WHERE event_id = ?1 AND user_id = ?2",
			)
				.bind(ev.id, runner.id)
				.first<{ blocked: number; total_km: number }>();
			expect(afterStats?.blocked).toBe(0);
			expect(afterStats?.total_km).toBe(8);
		});

		it("Cases 8, 9, 10, 11 & 12 [BR-18][BR-20][BR-25]: blocked POST /join -> 403 BLOCKED; member block API -> 403; global block spans existing + new events; same-admin appeal -> 403 APPEAL_SAME_ADMIN; second admin accept lifts block & clears banner", async () => {
			const app = buildMatrixApp();
			const admin1 = await seedUser({
				role: "admin",
				displayName: "Admin Chặn",
			});
			const admin2 = await seedUser({
				role: "admin",
				displayName: "Admin Duyệt",
			});
			const target = await seedUser({ displayName: "VĐV Bị Chặn" });
			const normalMember = await seedUser({ displayName: "VĐV Thường" });

			const admin1Cookie = await loginCookie(app, admin1.id);
			const admin2Cookie = await loginCookie(app, admin2.id);
			const targetCookie = await loginCookie(app, target.id);
			const memberCookie = await loginCookie(app, normalMember.id);

			const evRunning = await seedEvent({ status: "running" });
			await env.DB.prepare(
				"INSERT INTO event_participants (event_id, user_id, joined_at) VALUES (?1, ?2, ?3)",
			)
				.bind(evRunning.id, target.id, START_AT)
				.run();
			await seedActivity({
				userId: target.id,
				distanceM: 6000,
				movingTimeS: 1800,
			});
			await evaluateUser(env.DB, evRunning.id, target.id, BASE_NOW);

			// Case 9: Member thường gọi API admin chặn -> 403 FORBIDDEN
			const memberTryBlock = await execFetch(
				app,
				`/api/admin/users/${target.id}/block`,
				{
					method: "POST",
					headers: {
						Origin: ORIGIN,
						Cookie: memberCookie,
						"Content-Type": "application/json",
					},
					body: JSON.stringify({
						event_id: evRunning.id,
						reason_code: "OTHER",
						reason_internal: "Thành viên thử gọi API chặn",
					}),
				},
			);
			expect(memberTryBlock.status).toBe(403);

			// Case 12: Admin 1 chặn global (event_id: null)
			const globalBlockRes = await execFetch(
				app,
				`/api/admin/users/${target.id}/block`,
				{
					method: "POST",
					headers: {
						Origin: ORIGIN,
						Cookie: admin1Cookie,
						"Content-Type": "application/json",
					},
					body: JSON.stringify({
						event_id: null,
						reason_code: "SHARED_ACCOUNT",
						reason_internal: "Dùng chung tài khoản trên nhiều giải CLB",
					}),
				},
			);
			expect(globalBlockRes.status).toBe(201);
			const blockRow = (await globalBlockRes.json()) as { id: number };

			// Sự kiện đang chạy loại user
			const runningStats = await env.DB.prepare(
				"SELECT blocked FROM user_event_stats WHERE event_id = ?1 AND user_id = ?2",
			)
				.bind(evRunning.id, target.id)
				.first<{ blocked: number }>();
			expect(runningStats?.blocked).toBe(1);

			// Case 8 & 12: Tạo sự kiện mới -> user bị chặn global gọi POST /join -> 403 BLOCKED
			const evNew = await seedEvent({ status: "running" });
			const joinRes = await execFetch(app, `/api/events/${evNew.slug}/join`, {
				method: "POST",
				headers: { Origin: ORIGIN, Cookie: targetCookie },
			});
			expect(joinRes.status).toBe(403);
			expect(errorResponseSchema.parse(await joinRes.json()).error.code).toBe(
				"BLOCKED",
			);

			// VĐV gửi kháng nghị
			const appealRes = await execFetch(app, "/api/me/appeals", {
				method: "POST",
				headers: {
					Origin: ORIGIN,
					Cookie: targetCookie,
					"Content-Type": "application/json",
				},
				body: JSON.stringify({
					block_id: blockRow.id,
					message: "Đây là hai đồng hồ cá nhân của tôi, mong BTC kiểm tra lại.",
				}),
			});
			expect(appealRes.status).toBe(201);
			const appealCreated = (await appealRes.json()) as { id: number };

			// Case 11: Admin 1 tự duyệt kháng nghị của chính mình -> 403 APPEAL_SAME_ADMIN
			const selfResolve = await execFetch(
				app,
				`/api/admin/appeals/${appealCreated.id}/resolve`,
				{
					method: "POST",
					headers: {
						Origin: ORIGIN,
						Cookie: admin1Cookie,
						"Content-Type": "application/json",
					},
					body: JSON.stringify({
						decision: "accepted",
						note: "Tự duyệt kháng nghị của chính mình",
					}),
				},
			);
			expect(selfResolve.status).toBe(403);
			expect(
				errorResponseSchema.parse(await selfResolve.json()).error.code,
			).toBe("APPEAL_SAME_ADMIN");

			// Case 10: Admin 2 chấp nhận kháng nghị -> block lifted, audit đầy đủ, banner biến mất
			const okResolve = await execFetch(
				app,
				`/api/admin/appeals/${appealCreated.id}/resolve`,
				{
					method: "POST",
					headers: {
						Origin: ORIGIN,
						Cookie: admin2Cookie,
						"Content-Type": "application/json",
					},
					body: JSON.stringify({
						decision: "accepted",
						note: "Đã đối chiếu 2 thiết bị cá nhân hợp lệ, chấp nhận gỡ chặn",
					}),
				},
			);
			expect(okResolve.status).toBe(200);

			const meAfter = meResponseSchema.parse(
				await (
					await execFetch(app, "/api/me", {
						headers: { Cookie: targetCookie },
					})
				).json(),
			);
			expect(meAfter.blocks).toEqual([]);

			const progressAfter = myProgressSchema.parse(
				await (
					await execFetch(app, `/api/events/${evRunning.slug}/me`, {
						headers: { Cookie: targetCookie },
					})
				).json(),
			);
			expect(progressAfter.blocked).toBeNull();
		});

		it("Case 13 [BR-19][BR-27]: public_display = 'hidden' omits blocked athlete from leaderboard while athlete's own /me progress still shows blocked banner", async () => {
			const hiddenRules: Rules = {
				...DEFAULT_RULES,
				suspicion: {
					...DEFAULT_RULES.suspicion,
					public_display: "hidden",
				},
			};
			const app = buildMatrixApp();
			const admin = await seedUser({ role: "admin" });
			const blockedRunner = await seedUser({ displayName: "VĐV Ẩn Khi Chặn" });
			const cleanRunner = await seedUser({ displayName: "VĐV Bình Thường" });

			const adminCookie = await loginCookie(app, admin.id);
			const blockedCookie = await loginCookie(app, blockedRunner.id);
			const cleanCookie = await loginCookie(app, cleanRunner.id);

			const ev = await seedEvent({ status: "running", rules: hiddenRules });
			for (const u of [blockedRunner, cleanRunner]) {
				await env.DB.prepare(
					"INSERT INTO event_participants (event_id, user_id, joined_at) VALUES (?1, ?2, ?3)",
				)
					.bind(ev.id, u.id, START_AT)
					.run();
				await seedActivity({
					userId: u.id,
					distanceM: 5000,
					movingTimeS: 1500,
				});
				await evaluateUser(env.DB, ev.id, u.id, BASE_NOW);
			}

			const blkRes = await execFetch(
				app,
				`/api/admin/users/${blockedRunner.id}/block`,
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
						reason_internal: "Kiểm thử chế độ ẩn dòng bị chặn trên BXH",
					}),
				},
			);
			expect(blkRes.status).toBe(201);

			// BXH công khai KHÔNG trả dòng của người bị chặn
			const lb = individualLeaderboardResponseSchema.parse(
				await (
					await execFetch(app, `/api/events/${ev.slug}/leaderboard`, {
						headers: { Cookie: cleanCookie },
					})
				).json(),
			);
			expect(lb.rows.map((r) => r.user_id)).toEqual([cleanRunner.id]);

			// Nhưng trang cá nhân của chính họ VẪN hiện banner bị chặn
			const ownProgress = myProgressSchema.parse(
				await (
					await execFetch(app, `/api/events/${ev.slug}/me`, {
						headers: { Cookie: blockedCookie },
					})
				).json(),
			);
			expect(ownProgress.blocked).not.toBeNull();
		});

		it("Case 14 [BR-17]: cleared pattern does not add points for 14 days, then resumes after expiry", async () => {
			const app = buildMatrixApp();
			const admin = await seedUser({ role: "admin" });
			const origin = await seedUser();
			const runner = await seedUser();
			const adminCookie = await loginCookie(app, admin.id);
			const ev = await seedEvent({ status: "running" });

			for (const uid of [origin.id, runner.id]) {
				await env.DB.prepare(
					"INSERT INTO event_participants (event_id, user_id, joined_at) VALUES (?1, ?2, ?3)",
				)
					.bind(ev.id, uid, START_AT)
					.run();
			}

			const poly = `poly-clear-${nextSeq()}`;
			await seedActivity({
				userId: origin.id,
				startAt: BASE_NOW - 7200,
				polylineHash: poly,
			});
			await seedActivity({
				userId: runner.id,
				startAt: BASE_NOW - 3600,
				polylineHash: poly,
			});
			await evaluateUser(env.DB, ev.id, runner.id, BASE_NOW);

			// Admin xoá cờ COPIED_ROUTE trong 14 ngày
			const clearRes = await execFetch(
				app,
				`/api/admin/users/${runner.id}/suspicion/review`,
				{
					method: "POST",
					headers: {
						Origin: ORIGIN,
						Cookie: adminCookie,
						"Content-Type": "application/json",
					},
					body: JSON.stringify({
						event_id: ev.id,
						status: "cleared",
						clear_patterns: ["COPIED_ROUTE"],
						note: "Hai VĐV chạy chung nhóm xuất phát cùng tuyến đường CLB",
					}),
				},
			);
			expect(clearRes.status).toBe(200);

			// Trong vòng 14 ngày: chấm lại không cộng điểm COPIED_ROUTE
			await evaluateUser(env.DB, ev.id, runner.id, BASE_NOW + 3600);
			const clearedRow = await env.DB.prepare(
				"SELECT score, level FROM user_suspicion WHERE event_id = ?1 AND user_id = ?2",
			)
				.bind(ev.id, runner.id)
				.first<{ score: number; level: string }>();
			expect(clearedRow?.score).toBe(0);
			expect(clearedRow?.level).toBe("ok");

			// Sau 14 ngày + 100s: có bài mới trùng tuyến khác -> COPIED_ROUTE cộng điểm trở lại
			const poly2 = `poly-clear2-${nextSeq()}`;
			const after14d = BASE_NOW + 14 * 86_400 + 100;
			await seedActivity({
				userId: origin.id,
				startAt: after14d - 1000,
				polylineHash: poly2,
			});
			await seedActivity({
				userId: runner.id,
				startAt: after14d - 100,
				polylineHash: poly2,
			});
			await evaluateUser(env.DB, ev.id, runner.id, after14d);

			const resumedRow = await env.DB.prepare(
				"SELECT score, level FROM user_suspicion WHERE event_id = ?1 AND user_id = ?2",
			)
				.bind(ev.id, runner.id)
				.first<{ score: number; level: string }>();
			expect(resumedRow?.score).toBeGreaterThanOrEqual(49);
			expect(resumedRow?.level).toBe("watch");
		});
	});
});
