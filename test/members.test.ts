import {
	createExecutionContext,
	env,
	waitOnExecutionContext,
} from "cloudflare:test";
import { errorResponseSchema } from "@shared/errors";
import { CONSENT_VERSION } from "@shared/me";
import {
	adminParticipantsResponseSchema,
	adminUsersResponseSchema,
	eventPreviewSchema,
} from "@shared/members";
import { sanitizeNextPath } from "@shared/redirect";
import { DEFAULT_RULES } from "@shared/rules";
import { describe, expect, it } from "vitest";
import { OAUTH_NEXT_COOKIE } from "../src/auth/oauth";
import {
	createSession,
	setSessionCookie,
	type UserRole,
} from "../src/auth/session";
import type { Env } from "../src/env";
import { createApp } from "../src/index";

const ORIGIN = "https://race.tenclb.vn";
const NOW = 1_796_700_000;
const START_AT = 1_796_058_000;
const END_AT = 1_798_736_399;
const REASON = "Lý do kiểm thử đủ dài";

let seq = 61_000_000 + Math.floor(Math.random() * 100_000);
const nextSeq = () => ++seq;

const app = createApp({ now: () => NOW, requestLogSink: () => {} });
app.post("/auth/test-login/:userId", async (c) => {
	const session = await createSession(
		c.env.DB,
		Number(c.req.param("userId")),
		Math.max(NOW, Math.floor(Date.now() / 1000)),
	);
	await setSessionCookie(c, session.id);
	return c.body(null, 204);
});

async function call(
	path: string,
	opts: { cookie?: string; method?: string; body?: unknown; env?: Env } = {},
) {
	const ctx = createExecutionContext();
	const res = await app.fetch(
		new Request(`${ORIGIN}${path}`, {
			method: opts.method ?? "GET",
			headers: {
				Origin: ORIGIN,
				...(opts.cookie ? { Cookie: opts.cookie } : {}),
				...(opts.body ? { "Content-Type": "application/json" } : {}),
			},
			body: opts.body ? JSON.stringify(opts.body) : undefined,
		}),
		opts.env ?? env,
		ctx,
	);
	await waitOnExecutionContext(ctx);
	return res;
}

async function errorCode(res: Response) {
	return errorResponseSchema.parse(await res.json()).error.code;
}

async function seedUser(role: UserRole = "member", name?: string) {
	const athleteId = nextSeq();
	const row = await env.DB.prepare(
		`INSERT INTO users (strava_athlete_id, display_name, role, status, consent_version, consent_at, created_at, updated_at)
		 VALUES (?1, ?2, ?3, 'active', ?4, ?5, ?5, ?5) RETURNING id`,
	)
		.bind(athleteId, name ?? `VĐV ${athleteId}`, role, CONSENT_VERSION, NOW)
		.first<{ id: number }>();
	if (!row) throw new Error("seed user failed");
	const login = await call(`/auth/test-login/${row.id}`, { method: "POST" });
	const cookie = (login.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
	return { id: row.id, athleteId, cookie };
}

async function seedEvent(published = 1, startAt = START_AT) {
	const slug = `mem-ev-${nextSeq()}`;
	const row = await env.DB.prepare(
		`INSERT INTO events (slug, name, timezone, registration_open_at, start_at, end_at, status, has_teams, rules_json, published, created_at)
		 VALUES (?1, 'Giải thành viên', 'Asia/Ho_Chi_Minh', ?2, ?3, ?4, 'running', 0, ?5, ?6, ?2) RETURNING id`,
	)
		.bind(
			slug,
			START_AT - 86_400,
			startAt,
			END_AT,
			JSON.stringify(DEFAULT_RULES),
			published,
		)
		.first<{ id: number }>();
	if (!row) throw new Error("seed event failed");
	return { id: row.id, slug };
}

const join = (eventId: number, userId: number, joinedAt = NOW) =>
	env.DB.prepare(
		"INSERT INTO event_participants (event_id, user_id, joined_at) VALUES (?1, ?2, ?3)",
	)
		.bind(eventId, userId, joinedAt)
		.run();

async function seedOverride(eventId: number, userId: number, adminId: number) {
	const activityId = nextSeq();
	await env.DB.batch([
		env.DB.prepare(
			`INSERT INTO activities (id, user_id, sport_type, distance_m, moving_time_s, elapsed_time_s, start_at, first_seen_at, fetched_at)
			 VALUES (?1, ?2, 'Run', 5000, 1800, 1800, ?3, ?3, ?3)`,
		).bind(activityId, userId, START_AT + 400_000),
		env.DB.prepare(
			`INSERT INTO activity_results (event_id, activity_id, user_id, auto_status, override_status, override_reason, override_by, override_at, final_status, local_date, distance_km, evaluated_at)
			 VALUES (?1, ?2, ?3, 'rejected', 'valid', ?4, ?5, ?6, 'valid', '2026-12-05', 5, ?6)`,
		).bind(eventId, activityId, userId, REASON, adminId, NOW),
	]);
}

describe("sanitizeNextPath (chống open-redirect)", () => {
	it("accepts only relative event paths", () => {
		expect(sanitizeNextPath("/events/giai-abc")).toBe("/events/giai-abc");
		expect(sanitizeNextPath("/events/giai-abc/join")).toBe(
			"/events/giai-abc/join",
		);
		for (const bad of [
			"https://evil.test/events/a",
			"//evil.test",
			"/\\evil.test",
			"/events/../admin",
			"/events/a?x=1",
			"/events/a\n",
			"/admin/events",
			"",
			undefined,
		]) {
			expect(sanitizeNextPath(bad), String(bad)).toBeNull();
		}
	});

	it("GET /auth/strava stores a valid next in a cookie and ignores an invalid one", async () => {
		const ok = await call("/auth/strava?next=/events/giai-abc/join");
		const okCookies = ok.headers.getSetCookie().join("\n");
		expect(okCookies).toMatch(
			new RegExp(`${OAUTH_NEXT_COOKIE}=[^;\\s]*giai-abc`),
		);

		const bad = await call("/auth/strava?next=https://evil.test");
		expect(bad.headers.getSetCookie().join("\n")).not.toContain("evil");
	});
});

describe("GET /api/public/events/:slug/preview (BR-37)", () => {
	it("returns aggregate event metadata to guests without any athlete data", async () => {
		const ev = await seedEvent();
		const athlete = await seedUser("member", "Tên Bí Mật");
		await join(ev.id, athlete.id);
		const res = await call(`/api/public/events/${ev.slug}/preview`);
		expect(res.status).toBe(200);
		const text = await res.text();
		expect(text).not.toContain("Tên Bí Mật");
		expect(eventPreviewSchema.parse(JSON.parse(text)).participant_count).toBe(
			1,
		);
	});

	it("returns 404 for unpublished events", async () => {
		const ev = await seedEvent(0);
		const res = await call(`/api/public/events/${ev.slug}/preview`);
		expect(res.status).toBe(404);
	});
});

describe("tab Thành viên", () => {
	it("lists participants with search, cursor paging and override counts", async () => {
		const admin = await seedUser("admin");
		const ev = await seedEvent();
		const a = await seedUser("member", "Đặng An");
		const b = await seedUser("member", "Bình");
		await join(ev.id, a.id, NOW - 20);
		await join(ev.id, b.id, NOW - 10);
		await seedOverride(ev.id, a.id, admin.id);
		const base = `/api/admin/events/${ev.id}/participants`;

		const first = adminParticipantsResponseSchema.parse(
			await (await call(`${base}?limit=1`, { cookie: admin.cookie })).json(),
		);
		expect(first.total).toBe(2);
		expect(first.items.map((i) => i.user_id)).toEqual([b.id]);
		const second = adminParticipantsResponseSchema.parse(
			await (
				await call(`${base}?limit=1&cursor=${first.next_cursor}`, {
					cookie: admin.cookie,
				})
			).json(),
		);
		expect(second.items[0]?.override_count).toBe(1);
		expect(second.next_cursor).toBeNull();

		const found = adminParticipantsResponseSchema.parse(
			await (
				await call(`${base}?q=${encodeURIComponent("đặng")}`, {
					cookie: admin.cookie,
				})
			).json(),
		);
		expect(found.items.map((i) => i.user_id)).toEqual([a.id]);

		const blocked = await call(`/api/admin/users/${b.id}/block`, {
			method: "POST",
			cookie: admin.cookie,
			body: {
				event_id: null,
				reason_code: "RULE_VIOLATION",
				reason_internal: "Ghi chú nội bộ tuyệt mật",
			},
		});
		expect(blocked.status).toBe(201);
		const after = await (
			await call(`${base}?status=blocked`, { cookie: admin.cookie })
		).text();
		expect(after).not.toContain("tuyệt mật");
		expect(
			adminParticipantsResponseSchema.parse(JSON.parse(after)).items[0]?.blocks,
		).toMatchObject([{ event_id: null, liftable: true }]);

		const member = await call(base, { cookie: a.cookie });
		expect(member.status).toBe(403);
	});

	it("refuses to remove a participant with overrides once the event started (BR-39)", async () => {
		const admin = await seedUser("admin");
		const ev = await seedEvent();
		const athlete = await seedUser();
		await join(ev.id, athlete.id);
		await seedOverride(ev.id, athlete.id, admin.id);
		const res = await call(
			`/api/admin/events/${ev.id}/participants/${athlete.id}`,
			{
				method: "PUT",
				cookie: admin.cookie,
				body: { remove: true, reason: REASON },
			},
		);
		expect(res.status).toBe(409);
		expect(await errorCode(res)).toBe("HAS_OVERRIDES");
		const kept = await env.DB.prepare(
			"SELECT COUNT(*) AS n FROM activity_results WHERE event_id = ?1",
		)
			.bind(ev.id)
			.first<{ n: number }>();
		expect(kept?.n).toBe(1);
	});
});

describe("danh sách người dùng", () => {
	it("[BR-19] lists everyone and reflects a global block without leaking internal notes", async () => {
		const admin = await seedUser("admin");
		const target = await seedUser("member", "Người Sắp Bị Chặn");
		const blocked = await call(`/api/admin/users/${target.id}/block`, {
			method: "POST",
			cookie: admin.cookie,
			body: {
				event_id: null,
				reason_code: "RULE_VIOLATION",
				reason_internal: "Ghi chú nội bộ tuyệt mật",
			},
		});
		expect(blocked.status).toBe(201);

		const res = await call(
			`/api/admin/users?status=blocked&q=${encodeURIComponent("sắp bị")}`,
			{ cookie: admin.cookie },
		);
		const text = await res.text();
		expect(text).not.toContain("tuyệt mật");
		expect(text).not.toContain("strava_athlete_id");
		const body = adminUsersResponseSchema.parse(JSON.parse(text));
		expect(body.items.map((u) => u.user_id)).toEqual([target.id]);
		expect(body.items[0]?.blocks[0]?.event_id).toBeNull();

		const denied = await call("/api/admin/users", { cookie: target.cookie });
		expect(denied.status).toBe(403);
	});
});

describe("giới hạn chặn", () => {
	it("[BR-41] refuses blocking yourself, a system owner, or an admin until revoked", async () => {
		const admin = await seedUser("admin");
		const other = await seedUser("admin");
		const owner = await seedUser("member");
		const ownerEnv = { ...env, ADMIN_ATHLETE_IDS: String(owner.athleteId) };
		const block = (userId: number) =>
			call(`/api/admin/users/${userId}/block`, {
				method: "POST",
				cookie: admin.cookie,
				env: ownerEnv,
				body: {
					event_id: null,
					reason_code: "RULE_VIOLATION",
					reason_internal: "Lý do nội bộ đủ dài",
				},
			});

		expect(await errorCode(await block(admin.id))).toBe("SELF_BLOCK");
		expect(await errorCode(await block(owner.id))).toBe("OWNER_PROTECTED");
		expect(await errorCode(await block(other.id))).toBe("ADMIN_PROTECTED");
		const count = await env.DB.prepare(
			"SELECT COUNT(*) AS n FROM user_blocks WHERE user_id IN (?1, ?2, ?3)",
		)
			.bind(admin.id, owner.id, other.id)
			.first<{ n: number }>();
		expect(count?.n).toBe(0);

		await env.DB.prepare("UPDATE users SET role = 'member' WHERE id = ?1")
			.bind(other.id)
			.run();
		expect((await block(other.id)).status).toBe(201);
	});
});

describe("bổ nhiệm quản trị viên", () => {
	it("[BR-42] requires lifting active blocks before granting, ignoring finalized events", async () => {
		const owner = await seedUser("admin");
		await seedUser("admin");
		const target = await seedUser("member");
		const ownerEnv = { ...env, ADMIN_ATHLETE_IDS: String(owner.athleteId) };
		const grant = () =>
			call(`/api/admin/users/${target.id}/role`, {
				method: "POST",
				cookie: owner.cookie,
				env: ownerEnv,
				body: { role: "admin", reason: "Bổ nhiệm người trực giải" },
			});
		const created = await call(`/api/admin/users/${target.id}/block`, {
			method: "POST",
			cookie: owner.cookie,
			env: ownerEnv,
			body: {
				event_id: null,
				reason_code: "RULE_VIOLATION",
				reason_internal: "Lý do nội bộ đủ dài",
			},
		});
		const { id: blockId } = (await created.json()) as { id: number };

		expect(await errorCode(await grant())).toBe("TARGET_BLOCKED");

		await call(`/api/admin/blocks/${blockId}/unblock`, {
			method: "POST",
			cookie: owner.cookie,
			env: ownerEnv,
			body: { note: "Đã xác minh lại, gỡ chặn" },
		});
		const eventId = (await seedEvent()).id;
		await env.DB.batch([
			env.DB.prepare(
				"UPDATE events SET status = 'finalized' WHERE id = ?1",
			).bind(eventId),
			env.DB.prepare(
				`INSERT INTO user_blocks (user_id, event_id, status, reason_code, reason_public, reason_internal, blocked_by, blocked_at)
				 VALUES (?1, ?2, 'active', 'RULE_VIOLATION', 'Vi phạm', 'Lý do nội bộ đủ dài', ?3, ?4)`,
			).bind(target.id, eventId, owner.id, NOW),
		]);
		expect((await grant()).status).toBe(200);
	});

	it("only system owners can grant or revoke; owners are protected", async () => {
		const owner = await seedUser("admin");
		const otherOwner = await seedUser("admin");
		const admin = await seedUser("admin");
		const member = await seedUser("member", "Ứng Viên Độc Nhất");
		const ownerEnv: Env = {
			...env,
			ADMIN_ATHLETE_IDS: `${owner.athleteId},${otherOwner.athleteId}`,
		};
		const setRole = (userId: number, role: string, cookie: string) =>
			call(`/api/admin/users/${userId}/role`, {
				method: "POST",
				cookie,
				body: { role, reason: REASON },
				env: ownerEnv,
			});

		const denied = await setRole(member.id, "admin", admin.cookie);
		expect(denied.status).toBe(403);

		const list = adminUsersResponseSchema.parse(
			await (
				await call(`/api/admin/users?q=${encodeURIComponent("độc nhất")}`, {
					cookie: admin.cookie,
					env: ownerEnv,
				})
			).json(),
		);
		expect(list.viewer_is_owner).toBe(false);
		expect(list.items.map((u) => u.user_id)).toContain(member.id);

		expect((await setRole(member.id, "admin", owner.cookie)).status).toBe(200);
		expect(
			(await call("/api/admin/users", { cookie: member.cookie })).status,
		).toBe(200);
		expect((await setRole(member.id, "member", owner.cookie)).status).toBe(200);
		expect(
			(await call("/api/admin/users", { cookie: member.cookie })).status,
		).toBe(403);

		const protectedRes = await setRole(otherOwner.id, "member", owner.cookie);
		expect(await errorCode(protectedRes)).toBe("OWNER_PROTECTED");
	});

	it("keeps at least two active admins", async () => {
		await env.DB.prepare(
			"UPDATE users SET role = 'member' WHERE role = 'admin'",
		).run();
		const owner = await seedUser("admin");
		const admin = await seedUser("admin");
		const res = await call(`/api/admin/users/${admin.id}/role`, {
			method: "POST",
			cookie: owner.cookie,
			body: { role: "member", reason: REASON },
			env: { ...env, ADMIN_ATHLETE_IDS: String(owner.athleteId) },
		});
		expect(await errorCode(res)).toBe("LAST_ADMIN");
	});
});
