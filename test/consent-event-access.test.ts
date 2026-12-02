import { env } from "cloudflare:test";
import { AppError, errorResponseSchema } from "@shared/errors";
import type { EventStatus } from "@shared/events";
import { CONSENT_VERSION } from "@shared/me";
import { DEFAULT_RULES } from "@shared/rules";
import { Hono } from "hono";
import { describe, expect, it } from "vitest";
import {
	type AuthUser,
	createSession,
	getSession,
	requireAuth,
	setSessionCookie,
	type UserRole,
} from "../src/auth/session";
import type { Env } from "../src/env";
import { createApp } from "../src/index";
import { type AppEnvConfig, handleAppError } from "../src/middleware/common";
import { requireConsent } from "../src/middleware/consent";
import {
	findActiveUserBlock,
	loadVisibleEvent,
	MAX_EVENT_SLUG_LENGTH,
} from "../src/services/event-access";

const ORIGIN = "https://race.tenclb.vn";
const BASE_NOW = 1_796_500_000;

let seq = 72_000_000;

function wrapCountingDb(db: D1Database) {
	const queries: string[] = [];
	const proxy = new Proxy(db, {
		get(target, prop, receiver) {
			if (prop === "prepare") {
				return (sql: string) => {
					queries.push(sql);
					return target.prepare(sql);
				};
			}
			const value = Reflect.get(target, prop, receiver);
			return typeof value === "function" ? value.bind(target) : value;
		},
	});
	return { db: proxy, queries };
}

async function seedUser(
	opts: {
		role?: UserRole;
		consentAt?: number | null;
		consentVersion?: number | null;
	} = {},
): Promise<number> {
	seq += 1;
	const row = await env.DB.prepare(
		`INSERT INTO users (
		   strava_athlete_id, display_name, sex, role, status, consent_at, consent_version
		 ) VALUES (?1, ?2, 'M', ?3, 'active', ?4, ?5)
		 RETURNING id`,
	)
		.bind(
			seq,
			`Runner T3.2 #${seq}`,
			opts.role ?? "member",
			opts.consentAt ?? null,
			opts.consentVersion ?? null,
		)
		.first<{ id: number }>();

	if (!row) {
		throw new Error("Failed to seed user");
	}
	return row.id;
}

async function seedEvent(opts: {
	slug?: string;
	status?: EventStatus;
	published?: 0 | 1;
	blockedAt?: number | null;
	blockedBy?: number | null;
	blockedReason?: string | null;
}) {
	seq += 1;
	const slug = opts.slug ?? `ev-t32-${seq}`;
	const status = opts.status ?? "running";
	const published = opts.published ?? 1;
	const blockedAt = opts.blockedAt ?? null;
	const row = await env.DB.prepare(
		`INSERT INTO events (
		   slug, name, description, category, timezone,
		   registration_open_at, start_at, end_at, team_lock_at, grace_hours, has_teams,
		   status, rules_json, published, featured,
		   blocked_at, blocked_reason, blocked_by, finalized_at
		 ) VALUES (
		   ?1, ?2, 'Mô tả giải T3.2', 'challenge', 'Asia/Ho_Chi_Minh',
		   ?3, ?4, ?5, ?6, 72, 1,
		   ?7, ?8, ?9, 0,
		   ?10, ?11, ?12, ?13
		 )
		 RETURNING id`,
	)
		.bind(
			slug,
			`Sự kiện ${slug}`,
			BASE_NOW - 86_400,
			BASE_NOW - 3_600,
			BASE_NOW + 86_400,
			BASE_NOW + 43_200,
			status,
			JSON.stringify(DEFAULT_RULES),
			published,
			blockedAt,
			blockedAt !== null
				? (opts.blockedReason ?? "Tạm khoá sự kiện để kiểm tra kỹ thuật")
				: null,
			blockedAt !== null ? (opts.blockedBy ?? null) : null,
			status === "finalized" ? BASE_NOW - 60 : null,
		)
		.first<{ id: number }>();

	if (!row) {
		throw new Error("Failed to seed event");
	}
	return { id: row.id, slug };
}

function buildProtectedTestApp() {
	const app = createApp({ requestLogSink: () => {} });

	app.post("/auth/test-login/:userId", async (c) => {
		const session = await createSession(
			c.env.DB,
			Number(c.req.param("userId")),
			BASE_NOW,
		);
		await setSessionCookie(c, session.id);
		return c.body(null, 204);
	});

	app.get("/api/test-protected", requireAuth, requireConsent, (c) => {
		const user = c.get("user");
		return c.json({
			ok: true,
			userId: user?.id ?? null,
			consentVersion: user?.consent_version ?? null,
		});
	});

	app.get("/api/test-events/:slug", requireAuth, requireConsent, async (c) => {
		const user = c.get("user");
		if (!user) {
			throw new AppError("UNAUTHENTICATED", 401, "Authentication required");
		}
		const event = await loadVisibleEvent(c.env.DB, c.req.param("slug"), user);
		return c.json({ id: event.id, slug: event.slug, status: event.status });
	});

	app.get("/api/test-consent-without-auth", requireConsent, (c) =>
		c.json({ ok: true }),
	);

	return app;
}

async function signIn(
	app: ReturnType<typeof buildProtectedTestApp>,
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

describe("T3.2 — requireConsent middleware & zero-extra-query session consent_version", () => {
	it("1) [BR-25] blocks guest (401 UNAUTHENTICATED), unconsented user (403 CONSENT_REQUIRED), and legacy consent_version=1 user even when consent_at is set (403 CONSENT_REQUIRED)", async () => {
		const app = buildProtectedTestApp();

		// 1a. Khách chưa đăng nhập -> 401 UNAUTHENTICATED
		const guestRes = await app.request(
			`${ORIGIN}/api/test-protected`,
			{ method: "GET" },
			env,
		);
		expect(guestRes.status).toBe(401);
		expect(errorResponseSchema.parse(await guestRes.json()).error.code).toBe(
			"UNAUTHENTICATED",
		);

		// 1b. requireConsent gọi độc lập khi thiếu c.get("user") -> 401 UNAUTHENTICATED
		const missingUserRes = await app.request(
			`${ORIGIN}/api/test-consent-without-auth`,
			{ method: "GET" },
			env,
		);
		expect(missingUserRes.status).toBe(401);
		expect(
			errorResponseSchema.parse(await missingUserRes.json()).error.code,
		).toBe("UNAUTHENTICATED");

		// 1c. Đã đăng nhập nhưng chưa đồng ý (consent_at = NULL, consent_version = NULL) -> 403 CONSENT_REQUIRED
		const noConsentId = await seedUser({
			consentAt: null,
			consentVersion: null,
		});
		const noConsentCookie = await signIn(app, noConsentId);
		const noConsentRes = await app.request(
			`${ORIGIN}/api/test-protected`,
			{ method: "GET", headers: { Cookie: noConsentCookie } },
			env,
		);
		expect(noConsentRes.status).toBe(403);
		expect(
			errorResponseSchema.parse(await noConsentRes.json()).error.code,
		).toBe("CONSENT_REQUIRED");

		// 1d. Đã đồng ý bản cũ consent_version = 1 (có consent_at khác NULL) -> vẫn bị chặn 403 CONSENT_REQUIRED
		const legacyConsentId = await seedUser({
			consentAt: BASE_NOW - 10_000,
			consentVersion: 1,
		});
		const legacyCookie = await signIn(app, legacyConsentId);
		const legacyRes = await app.request(
			`${ORIGIN}/api/test-protected`,
			{ method: "GET", headers: { Cookie: legacyCookie } },
			env,
		);
		expect(legacyRes.status).toBe(403);
		expect(errorResponseSchema.parse(await legacyRes.json()).error.code).toBe(
			"CONSENT_REQUIRED",
		);
	});

	it("2) [BR-25] allows signed-in user with consent_version = CONSENT_VERSION (2) with 0 extra D1 queries beyond getSession()", async () => {
		const app = buildProtectedTestApp();
		const userId = await seedUser({
			consentAt: BASE_NOW - 60,
			consentVersion: CONSENT_VERSION,
		});
		const cookie = await signIn(app, userId);

		// Kiểm tra getSession() nạp sẵn consent_version trong cùng câu JOIN
		const rawSession = await createSession(env.DB, userId, BASE_NOW);
		const loaded = await getSession(env.DB, rawSession.id, BASE_NOW + 1);
		expect(loaded?.user.consent_version).toBe(CONSENT_VERSION);

		// Đếm số câu SQL chuẩn bị trên D1 trong suốt request được bảo vệ bởi [requireAuth, requireConsent]
		const counted = wrapCountingDb(env.DB);
		const countingEnv: Env = { ...env, DB: counted.db };

		const okRes = await app.request(
			`${ORIGIN}/api/test-protected`,
			{ method: "GET", headers: { Cookie: cookie } },
			countingEnv,
		);
		expect(okRes.status).toBe(200);
		expect(await okRes.json()).toEqual({
			ok: true,
			userId,
			consentVersion: CONSENT_VERSION,
		});

		// Chỉ có đúng 1 truy vấn D1 (JOIN sessions + users của getSession), 0 truy vấn phụ trong requireConsent!
		expect(counted.queries).toHaveLength(1);
		expect(counted.queries[0]).toContain("FROM sessions s");
		expect(counted.queries[0]).toContain("u.consent_version");
	});

	it("3) [BR-25] falls back to D1 lookup when AuthUser literal omits optional consent_version in unit tests", async () => {
		const consentedUserId = await seedUser({
			consentAt: BASE_NOW,
			consentVersion: CONSENT_VERSION,
		});
		const legacyUserId = await seedUser({
			consentAt: BASE_NOW,
			consentVersion: 1,
		});

		const miniApp = new Hono<AppEnvConfig>();
		miniApp.onError(handleAppError);
		miniApp.use("/api/manual/:uid", async (c, next) => {
			// Literal AuthUser không truyền `consent_version` -> kiểm tra tương thích ngược kiểu dữ liệu & fallback D1
			const literalUser: AuthUser = {
				id: Number(c.req.param("uid")),
				strava_athlete_id: 999_001,
				display_name: "Literal User",
				avatar_url: null,
				sex: "M",
				role: "member",
				status: "active",
				consent_at: BASE_NOW,
			};
			c.set("user", literalUser);
			await next();
		});
		miniApp.get("/api/manual/:uid", requireConsent, (c) =>
			c.json({ ok: true }),
		);

		const counted = wrapCountingDb(env.DB);
		const countingEnv: Env = { ...env, DB: counted.db };

		const okRes = await miniApp.request(
			`${ORIGIN}/api/manual/${consentedUserId}`,
			{ method: "GET" },
			countingEnv,
		);
		expect(okRes.status).toBe(200);
		expect(counted.queries).toHaveLength(1);
		expect(counted.queries[0]).toContain(
			"SELECT consent_version FROM users WHERE id = ?1",
		);

		const blockedRes = await miniApp.request(
			`${ORIGIN}/api/manual/${legacyUserId}`,
			{ method: "GET" },
			countingEnv,
		);
		expect(blockedRes.status).toBe(403);
		expect(errorResponseSchema.parse(await blockedRes.json()).error.code).toBe(
			"CONSENT_REQUIRED",
		);
	});
});

describe("T3.2 — loadVisibleEvent & findActiveUserBlock (src/services/event-access.ts)", () => {
	it("4) [BR-22] hides draft, unpublished (published = 0), and locked (blocked_at IS NOT NULL) events from members with 404 NOT_FOUND while allowing admin to view all", async () => {
		const app = buildProtectedTestApp();
		const adminId = await seedUser({
			role: "admin",
			consentAt: BASE_NOW,
			consentVersion: CONSENT_VERSION,
		});
		const memberId = await seedUser({
			role: "member",
			consentAt: BASE_NOW,
			consentVersion: CONSENT_VERSION,
		});

		const draftEv = await seedEvent({ status: "draft", published: 1 });
		const unpublishedEv = await seedEvent({ status: "running", published: 0 });
		const lockedEv = await seedEvent({
			status: "running",
			published: 1,
			blockedAt: BASE_NOW - 120,
			blockedBy: adminId,
			blockedReason: "Khoá sự kiện để kiểm tra dữ liệu",
		});
		const publicEv = await seedEvent({ status: "running", published: 1 });

		const memberCookie = await signIn(app, memberId);
		const adminCookie = await signIn(app, adminId);

		// Member -> 404 NOT_FOUND cho cả 3 loại sự kiện ẩn (không lộ sự tồn tại bằng 403)
		for (const hidden of [draftEv, unpublishedEv, lockedEv]) {
			const res = await app.request(
				`${ORIGIN}/api/test-events/${hidden.slug}`,
				{ method: "GET", headers: { Cookie: memberCookie } },
				env,
			);
			expect(res.status).toBe(404);
			expect(errorResponseSchema.parse(await res.json()).error.code).toBe(
				"NOT_FOUND",
			);
		}

		// Member xem sự kiện công khai bình thường -> 200
		const memberPublicRes = await app.request(
			`${ORIGIN}/api/test-events/${publicEv.slug}`,
			{ method: "GET", headers: { Cookie: memberCookie } },
			env,
		);
		expect(memberPublicRes.status).toBe(200);

		// Admin -> 200 và nhận đủ EventAccessRow cho cả draft, unpublished, locked, public
		for (const target of [draftEv, unpublishedEv, lockedEv, publicEv]) {
			const res = await app.request(
				`${ORIGIN}/api/test-events/${target.slug}`,
				{ method: "GET", headers: { Cookie: adminCookie } },
				env,
			);
			expect(res.status).toBe(200);

			const row = await loadVisibleEvent(env.DB, target.slug, {
				id: adminId,
				role: "admin",
			});
			expect(row.id).toBe(target.id);
			expect(row.slug).toBe(target.slug);
			// Đảm bảo không nạp cột nội bộ blocked_reason / blocked_by vào EventAccessRow
			expect("blocked_reason" in row).toBe(false);
			expect("blocked_by" in row).toBe(false);
		}
	});

	it("5) [BR-22, BR-27] rejects missing, empty, or overlong (> 120 chars) event slugs with 404 NOT_FOUND and 0 D1 reads on invalid slug bounds", async () => {
		const counted = wrapCountingDb(env.DB);
		const viewer = { id: 1, role: "admin" as const };

		for (const badSlug of ["", "a".repeat(MAX_EVENT_SLUG_LENGTH + 1)]) {
			await expect(
				loadVisibleEvent(counted.db, badSlug, viewer),
			).rejects.toMatchObject({
				code: "NOT_FOUND",
				status: 404,
			});
		}
		// Không chạm D1 khi slug rỗng hoặc vượt 120 ký tự
		expect(counted.queries).toHaveLength(0);

		// Slug hợp lệ nhưng không có trong DB -> 404 NOT_FOUND
		await expect(
			loadVisibleEvent(counted.db, "khong-ton-tai-2026", viewer),
		).rejects.toMatchObject({
			code: "NOT_FOUND",
			status: 404,
		});
		expect(counted.queries).toHaveLength(1);
	});

	it("6) [BR-19] allows users with active event-specific or global user_blocks through requireConsent + loadVisibleEvent, while findActiveUserBlock resolves active blocks accurately", async () => {
		const app = buildProtectedTestApp();
		const adminId = await seedUser({
			role: "admin",
			consentAt: BASE_NOW,
			consentVersion: CONSENT_VERSION,
		});
		const blockedMemberId = await seedUser({
			role: "member",
			consentAt: BASE_NOW,
			consentVersion: CONSENT_VERSION,
		});
		const eventA = await seedEvent({ status: "running", published: 1 });
		const eventB = await seedEvent({ status: "running", published: 1 });
		const eventC = await seedEvent({ status: "running", published: 1 });

		// Chèn các bản ghi chặn khác nhau:
		// 1. Chặn global đang active (áp dụng cho cả eventA, eventB, eventC)
		const globalBlock = await env.DB.prepare(
			`INSERT INTO user_blocks (
			   user_id, event_id, status, reason_code, reason_public, reason_internal, blocked_by, blocked_at, expires_at
			 ) VALUES (?1, NULL, 'active', 'RULE_VIOLATION', 'Tạm ngưng toàn CLB', 'Ghi chú nội bộ mật admin', ?2, ?3, ?4)
			 RETURNING id`,
		)
			.bind(blockedMemberId, adminId, BASE_NOW - 500, BASE_NOW + 86_400)
			.first<{ id: number }>();

		// 2. Chặn riêng eventA đang active -> phải được ưu tiên hơn chặn global khi tra cứu trên eventA
		const eventABlock = await env.DB.prepare(
			`INSERT INTO user_blocks (
			   user_id, event_id, status, reason_code, reason_public, reason_internal, blocked_by, blocked_at, expires_at
			 ) VALUES (?1, ?2, 'active', 'TAMPERED_DATA', 'Chặn riêng tại giải A', 'Nghi vấn chỉnh file GPX', ?3, ?4, NULL)
			 RETURNING id`,
		)
			.bind(blockedMemberId, eventA.id, adminId, BASE_NOW - 300)
			.first<{ id: number }>();

		// 3. Bản ghi đã gỡ (status = 'lifted') và bản ghi hết hạn (expires_at <= BASE_NOW) trên eventB -> PHẢI BỎ QUA
		await env.DB.batch([
			env.DB.prepare(
				`INSERT INTO user_blocks (
				   user_id, event_id, status, reason_code, reason_public, reason_internal, blocked_by, blocked_at, lifted_by, lifted_at
				 ) VALUES (?1, ?2, 'lifted', 'OTHER', 'Đã gỡ chặn ở giải B', 'Nội bộ', ?3, ?4, ?3, ?5)`,
			).bind(
				blockedMemberId,
				eventB.id,
				adminId,
				BASE_NOW - 400,
				BASE_NOW - 100,
			),
			env.DB.prepare(
				`INSERT INTO user_blocks (
				   user_id, event_id, status, reason_code, reason_public, reason_internal, blocked_by, blocked_at, expires_at
				 ) VALUES (?1, ?2, 'active', 'OTHER', 'Đã quá hạn ở giải B', 'Nội bộ', ?3, ?4, ?5)`,
			).bind(blockedMemberId, eventB.id, adminId, BASE_NOW - 400, BASE_NOW),
			env.DB.prepare(
				`INSERT INTO user_blocks (
				   user_id, event_id, status, reason_code, reason_public, reason_internal, blocked_by, blocked_at
				 ) VALUES (?1, ?2, 'expired', 'OTHER', 'Trạng thái expired ở giải C', 'Nội bộ', ?3, ?4)`,
			).bind(blockedMemberId, eventC.id, adminId, BASE_NOW - 400),
		]);

		// [BR-19] VĐV đang bị chặn (cả eventA lẫn global) VẪN đi qua [requireAuth, requireConsent] + loadVisibleEvent (200 OK)
		const cookie = await signIn(app, blockedMemberId);
		for (const ev of [eventA, eventB]) {
			const res = await app.request(
				`${ORIGIN}/api/test-events/${ev.slug}`,
				{ method: "GET", headers: { Cookie: cookie } },
				env,
			);
			expect(res.status).toBe(200);
		}

		// Tại eventA: ưu tiên trả bản ghi chặn riêng của eventA hơn global, không lộ reason_internal
		const activeOnA = await findActiveUserBlock(
			env.DB,
			blockedMemberId,
			eventA.id,
			BASE_NOW,
		);
		expect(activeOnA).toEqual({
			id: eventABlock?.id,
			event_id: eventA.id,
			reason_public: "Chặn riêng tại giải A",
			expires_at: null,
		});
		expect(activeOnA && "reason_internal" in activeOnA).toBe(false);

		// Tại eventB: các chặn riêng của eventB đã lifted / expires_at <= now -> rơi về chặn global đang active
		const activeOnB = await findActiveUserBlock(
			env.DB,
			blockedMemberId,
			eventB.id,
			BASE_NOW,
		);
		expect(activeOnB).toEqual({
			id: globalBlock?.id,
			event_id: null,
			reason_public: "Tạm ngưng toàn CLB",
			expires_at: BASE_NOW + 86_400,
		});

		// Sau khi chặn global hết hạn (now = BASE_NOW + 86_400) -> eventB không còn chặn active nào (trả null), eventA (expires_at = NULL) vẫn còn
		expect(
			await findActiveUserBlock(
				env.DB,
				blockedMemberId,
				eventB.id,
				BASE_NOW + 86_400,
			),
		).toBeNull();
		expect(
			(
				await findActiveUserBlock(
					env.DB,
					blockedMemberId,
					eventA.id,
					BASE_NOW + 86_400,
				)
			)?.id,
		).toBe(eventABlock?.id);
	});
});
