import { env } from "cloudflare:test";
import { errorResponseSchema } from "@shared/errors";
import * as sharedBarrel from "@shared/index";
import { individualLeaderboardResponseSchema } from "@shared/leaderboard";
import {
	appealCreatedResponseSchema,
	CONSENT_COPY_VI,
	CONSENT_VERSION,
	displayNameSchema,
	meResponseSchema,
	patchMeSchema,
	resyncResponseSchema,
} from "@shared/me";
import { DEFAULT_RULES } from "@shared/rules";
import { afterEach, describe, expect, it, vi } from "vitest";
import { encrypt } from "../src/auth/crypto";
import { OAUTH_STATE_COOKIE } from "../src/auth/oauth";
import {
	createSession,
	SESSION_COOKIE_NAME,
	setSessionCookie,
	type UserRole,
	type UserStatus,
} from "../src/auth/session";
import { type AppOptions, createApp } from "../src/index";
import { STRAVA_DEAUTHORIZE_URL } from "../src/routes/admin/moderation";

const ORIGIN = "https://race.tenclb.vn";

afterEach(() => {
	vi.restoreAllMocks();
});

// ───────────── Helpers ─────────────

function buildApp(options: AppOptions = {}) {
	const app = createApp(options);
	// Chỉ dùng trong test: cấp cookie `sid` đã ký cho user có sẵn.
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

let athleteSeq = 50_000_000 + Math.floor(Math.random() * 1_000_000);

async function seedUser(
	opts: {
		role?: UserRole;
		status?: UserStatus;
		sex?: "M" | "F" | null;
		scope?: string | null;
		consentAt?: number | null;
		consentVersion?: number | null;
		accessToken?: string;
	} = {},
): Promise<{ id: number; athleteId: number }> {
	athleteSeq += 1;
	const athleteId = athleteSeq;
	const consentAt = opts.consentAt ?? null;
	const consentVersion =
		opts.consentVersion !== undefined
			? opts.consentVersion
			: consentAt !== null
				? CONSENT_VERSION
				: null;

	const row = await env.DB.prepare(
		`INSERT INTO users (
		   strava_athlete_id, firstname, lastname, display_name, avatar_url,
		   sex, role, status, consent_at, consent_version
		 ) VALUES (?1, 'Lan', 'Nguyễn', ?2, ?3, ?4, ?5, ?6, ?7, ?8)
		 RETURNING id`,
	)
		.bind(
			athleteId,
			`Runner ${athleteId}`,
			"https://dgalywyr863hv.cloudfront.net/a.jpg",
			opts.sex === undefined ? "F" : opts.sex,
			opts.role ?? "member",
			opts.status ?? "active",
			consentAt,
			consentVersion,
		)
		.first<{ id: number }>();
	if (!row) throw new Error("seed failed");

	const scope =
		opts.scope === undefined ? "read,activity:read_all" : opts.scope;
	if (scope !== null) {
		await env.DB.prepare(
			"INSERT INTO strava_tokens (user_id, access_token_enc, refresh_token_enc, expires_at, scope) VALUES (?, ?, ?, ?, ?)",
		)
			.bind(
				row.id,
				await encrypt(
					opts.accessToken ?? "secret-access-token",
					env.TOKEN_ENC_KEY,
				),
				await encrypt("secret-refresh-token", env.TOKEN_ENC_KEY),
				2_000_000_000,
				scope,
			)
			.run();
	}
	return { id: row.id, athleteId };
}

async function seedEvent(opts: {
	status?: "running" | "finalized";
	nowSec: number;
}): Promise<{ id: number; slug: string; name: string }> {
	athleteSeq += 1;
	const slug = `me-ev-${athleteSeq}`;
	const name = `Giải CLB ${athleteSeq}`;
	const status = opts.status ?? "running";
	const row = await env.DB.prepare(
		`INSERT INTO events (
		   slug, name, category, timezone, registration_open_at, start_at, end_at,
		   grace_hours, has_teams, status, rules_json, published, finalized_at
		 ) VALUES (?1, ?2, 'challenge', 'Asia/Ho_Chi_Minh', ?3, ?4, ?5, 72, 0, ?6, ?7, 1, ?8)
		 RETURNING id`,
	)
		.bind(
			slug,
			name,
			opts.nowSec - 86_400,
			opts.nowSec - 7 * 86_400,
			opts.nowSec + 7 * 86_400,
			status,
			JSON.stringify(DEFAULT_RULES),
			status === "finalized" ? opts.nowSec - 60 : null,
		)
		.first<{ id: number }>();
	if (!row) throw new Error("seed event failed");
	return { id: row.id, slug, name };
}

async function signIn(app: ReturnType<typeof buildApp>, userId: number) {
	const res = await app.request(
		`${ORIGIN}/auth/test-login/${userId}`,
		{ method: "POST", headers: { Origin: ORIGIN } },
		env,
	);
	const cookie = res.headers.getSetCookie()[0]?.split(";")[0] ?? "";
	expect(cookie).toMatch(/^sid=/);
	return cookie;
}

function call(
	app: ReturnType<typeof buildApp>,
	method: string,
	path: string,
	opts: { cookie?: string; body?: unknown; origin?: string } = {},
) {
	const headers: Record<string, string> = { Origin: opts.origin ?? ORIGIN };
	if (opts.cookie) headers.Cookie = opts.cookie;
	if (opts.body !== undefined) headers["Content-Type"] = "application/json";
	return app.request(
		`${ORIGIN}${path}`,
		{
			method,
			headers,
			body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
		},
		env,
	);
}

async function expectError(res: Response, status: number, code: string) {
	expect(res.status).toBe(status);
	const body = errorResponseSchema.parse(await res.json());
	expect(body.error.code).toBe(code);
}

// ───────────── Schemas (shared) ─────────────

describe("shared/me schemas", () => {
	it("normalizes display names (trim, collapse spaces, NFC)", () => {
		expect(displayNameSchema.parse("  Lan   Nguyễn ")).toBe("Lan Nguyễn");
		// "e" + dấu kết hợp → dạng dựng sẵn
		expect(displayNameSchema.parse("Lê")).toBe("Lê");
		expect(displayNameSchema.parse("Ăn")).toBe("Ăn");
	});

	it.each([
		["empty", ""],
		["blank", "    "],
		["too short", " a "],
		["too long", "x".repeat(41)],
		["control char", "Bad\u0007Name"],
		["newline", "Line\nBreak"],
		["bidi override", "abc‮def"],
		["zero-width", "Ad​min"],
	])("rejects %s", (_label, value) => {
		expect(displayNameSchema.safeParse(value).success).toBe(false);
	});

	it("accepts exactly 40 characters, counted by code point", () => {
		expect(displayNameSchema.safeParse("ệ".repeat(40)).success).toBe(true);
		expect(displayNameSchema.safeParse("ệ".repeat(41)).success).toBe(false);
	});

	it("patchMeSchema rejects unknown fields and empty bodies", () => {
		expect(patchMeSchema.safeParse({}).success).toBe(false);
		expect(
			patchMeSchema.safeParse({ display_name: "Ok Name", role: "admin" })
				.success,
		).toBe(false);
		expect(patchMeSchema.safeParse({ sex: "X" }).success).toBe(false);
		expect(patchMeSchema.safeParse({ sex: "M" }).success).toBe(true);
	});

	it("is exported from the shared barrel and has v3 consent copy with zero internal code/table leaks [BR-25]", () => {
		expect(sharedBarrel.meResponseSchema).toBe(meResponseSchema);
		expect(CONSENT_VERSION).toBe(3);
		expect(CONSENT_COPY_VI.visible.length).toBeGreaterThan(0);
		expect(CONSENT_COPY_VI.neverVisible.join(" ")).toContain("Bản đồ");
		expect(CONSENT_COPY_VI.note).toContain("nhật ký kiểm tra bất biến");
		expect(CONSENT_COPY_VI.note).toContain("14 ngày");
		expect(CONSENT_COPY_VI.note).toContain("30 ngày");
		expect(CONSENT_COPY_VI.note).toContain("VĐV đã rời");
		expect(JSON.stringify(CONSENT_COPY_VI)).not.toMatch(
			/view_private_activity|audit_logs|Cloudflare|\bD1\b|BR-\d+/i,
		);
	});
});

// ───────────── GET /api/me ─────────────

describe("GET /api/me", () => {
	it("returns 401 UNAUTHENTICATED for guests", async () => {
		await expectError(
			await call(buildApp(), "GET", "/api/me"),
			401,
			"UNAUTHENTICATED",
		);
	});

	it("returns exactly the contract fields (with blocks: []) for a member, never tokens", async () => {
		const app = buildApp();
		const { id: userId } = await seedUser();
		const cookie = await signIn(app, userId);

		const res = await call(app, "GET", "/api/me", { cookie });
		expect(res.status).toBe(200);
		expect(res.headers.get("Cache-Control")).toBe("private, no-store");

		const text = await res.text();
		const me = meResponseSchema.parse(JSON.parse(text));
		expect(me).toEqual({
			id: userId,
			display_name: expect.stringMatching(/^Runner /),
			avatar_url: "https://dgalywyr863hv.cloudfront.net/a.jpg",
			sex: "F",
			role: "member",
			scope_ok: true,
			consent_at: null,
			blocks: [],
		});
		expect(text).not.toMatch(/token|strava_athlete_id|status|secret/i);
	});

	it("[BR-19] [BR-27] returns active non-expired blocks with latest appeal_status, omitting reason_internal and blocked_by", async () => {
		const nowSec = Math.floor(Date.now() / 1000);
		const app = buildApp();
		const { id: adminId } = await seedUser({ role: "admin" });
		const { id: memberId } = await seedUser({ consentAt: nowSec - 100 });
		const ev = await seedEvent({ nowSec });

		const globalBlock = await env.DB.prepare(
			`INSERT INTO user_blocks (
			   user_id, event_id, status, reason_code, reason_public, reason_internal, blocked_by, blocked_at, expires_at
			 ) VALUES (?1, NULL, 'active', 'RULE_VIOLATION', 'Tạm dừng toàn hệ thống', 'Ghi chú mật nội bộ 123', ?2, ?3, ?4)
			 RETURNING id`,
		)
			.bind(memberId, adminId, nowSec - 50, nowSec + 3600)
			.first<{ id: number }>();

		const eventBlock = await env.DB.prepare(
			`INSERT INTO user_blocks (
			   user_id, event_id, status, reason_code, reason_public, reason_internal, blocked_by, blocked_at, expires_at
			 ) VALUES (?1, ?2, 'active', 'COPIED_DATA', 'Vi phạm thể lệ tại giải', 'Trùng stream_hash với #99', ?3, ?4, NULL)
			 RETURNING id`,
		)
			.bind(memberId, ev.id, adminId, nowSec - 40)
			.first<{ id: number }>();

		// Bản ghi đã quá hạn & bản ghi lifted -> không được trả về trong blocks[]
		await env.DB.batch([
			env.DB.prepare(
				`INSERT INTO user_blocks (
				   user_id, event_id, status, reason_code, reason_public, reason_internal, blocked_by, blocked_at, expires_at
				 ) VALUES (?1, ?2, 'active', 'OTHER', 'Đã hết hạn', 'Nội bộ hết hạn', ?3, ?4, ?5)`,
			).bind(memberId, ev.id, adminId, nowSec - 200, nowSec - 1),
			env.DB.prepare(
				`INSERT INTO user_blocks (
				   user_id, event_id, status, reason_code, reason_public, reason_internal, blocked_by, blocked_at
				 ) VALUES (?1, ?2, 'lifted', 'OTHER', 'Đã gỡ chặn', 'Nội bộ đã gỡ', ?3, ?4)`,
			).bind(memberId, ev.id, adminId, nowSec - 300),
			env.DB.prepare(
				`INSERT INTO block_appeals (block_id, user_id, message, status, created_at)
				 VALUES (?1, ?2, 'Kháng nghị cũ bị từ chối', 'rejected', ?3)`,
			).bind(eventBlock?.id, memberId, nowSec - 30),
			env.DB.prepare(
				`INSERT INTO block_appeals (block_id, user_id, message, status, created_at)
				 VALUES (?1, ?2, 'Kháng nghị mới kèm giải trình đầy đủ', 'open', ?3)`,
			).bind(eventBlock?.id, memberId, nowSec - 10),
		]);

		const cookie = await signIn(app, memberId);
		const res = await call(app, "GET", "/api/me", { cookie });
		expect(res.status).toBe(200);

		const rawText = await res.text();
		expect(rawText).not.toMatch(
			/reason_internal|blocked_by|Ghi chú mật|stream_hash/i,
		);

		const me = meResponseSchema.parse(JSON.parse(rawText));
		expect(me.blocks).toEqual([
			{
				id: globalBlock?.id,
				scope: "global",
				event_slug: null,
				event_name: null,
				reason_public: "Tạm dừng toàn hệ thống",
				expires_at: nowSec + 3600,
				appeal_status: null,
			},
			{
				id: eventBlock?.id,
				scope: "event",
				event_slug: ev.slug,
				event_name: ev.name,
				reason_public: "Vi phạm thể lệ tại giải",
				expires_at: null,
				appeal_status: "open",
			},
		]);
	});

	it("reports role=admin for admins", async () => {
		const app = buildApp();
		const { id: adminId } = await seedUser({ role: "admin" });
		const cookie = await signIn(app, adminId);
		const me = meResponseSchema.parse(
			await (await call(app, "GET", "/api/me", { cookie })).json(),
		);
		expect(me.role).toBe("admin");
	});

	it.each([
		["no Strava token", null],
		["scope without activity:read", "read"],
	])("scope_ok=false with %s", async (_label, scope) => {
		const app = buildApp();
		const { id: userId } = await seedUser({ scope });
		const cookie = await signIn(app, userId);
		const me = meResponseSchema.parse(
			await (await call(app, "GET", "/api/me", { cookie })).json(),
		);
		expect(me.scope_ok).toBe(false);
	});

	it("blocks banned users with 403 FORBIDDEN", async () => {
		const app = buildApp();
		const { id: userId } = await seedUser({ status: "banned" });
		const cookie = await signIn(app, userId);
		await expectError(
			await call(app, "GET", "/api/me", { cookie }),
			403,
			"FORBIDDEN",
		);
	});
});

// ───────────── POST /api/me/consent ─────────────

describe("POST /api/me/consent", () => {
	it("records consent_at once and is idempotent on repeat", async () => {
		const app = buildApp();
		const { id: userId } = await seedUser();
		const cookie = await signIn(app, userId);

		const first = await call(app, "POST", "/api/me/consent", { cookie });
		expect(first.status).toBe(200);
		const me1 = meResponseSchema.parse(await first.json());
		expect(me1.consent_at).toEqual(expect.any(Number));

		const second = await call(app, "POST", "/api/me/consent", { cookie });
		expect(second.status).toBe(200);
		const me2 = meResponseSchema.parse(await second.json());
		expect(me2.consent_at).toBe(me1.consent_at);

		const row = await env.DB.prepare(
			"SELECT consent_at FROM users WHERE id = ?",
		)
			.bind(userId)
			.first<{ consent_at: number }>();
		expect(row?.consent_at).toBe(me1.consent_at);
	});

	it("re-asks users who consented to an older CONSENT_VERSION and records the new version as proof [docs/18 §8 ý 14]", async () => {
		const app = buildApp();
		const { id: userId } = await seedUser({
			consentAt: 1_700_000_000,
			consentVersion: 1,
		});
		const cookie = await signIn(app, userId);

		const before = meResponseSchema.parse(
			await (await call(app, "GET", "/api/me", { cookie })).json(),
		);
		expect(before.consent_at).toBeNull();

		const after = meResponseSchema.parse(
			await (await call(app, "POST", "/api/me/consent", { cookie })).json(),
		);
		expect(after.consent_at).toEqual(expect.any(Number));
		expect(after.consent_at).not.toBe(1_700_000_000);

		const row = await env.DB.prepare(
			"SELECT consent_version FROM users WHERE id = ?",
		)
			.bind(userId)
			.first<{ consent_version: number }>();
		expect(row?.consent_version).toBe(CONSENT_VERSION);
	});

	it("[BR-25] re-prompts a user on consent_version = 2 (consent_at: null on GET /api/me and 403 CONSENT_REQUIRED on protected routes) until POST /api/me/consent upgrades users.consent_version = 3 [docs/21 T5.4]", async () => {
		const nowSec = 1_796_200_000;
		const app = buildApp({ now: () => nowSec });
		const { id: userId } = await seedUser({
			consentAt: 1_790_000_000,
			consentVersion: 2,
		});
		await seedEvent({ nowSec });
		const cookie = await signIn(app, userId);

		// 1. GET /api/me returns consent_at: null when user is still on v2
		const meBefore = meResponseSchema.parse(
			await (await call(app, "GET", "/api/me", { cookie })).json(),
		);
		expect(meBefore.consent_at).toBeNull();

		// 2. Protected routes enforce CONSENT_VERSION = 3 and return 403 CONSENT_REQUIRED
		await expectError(
			await call(app, "GET", "/api/events", { cookie }),
			403,
			"CONSENT_REQUIRED",
		);
		await expectError(
			await call(app, "POST", "/api/me/resync", { cookie }),
			403,
			"CONSENT_REQUIRED",
		);

		// 3. POST /api/me/consent upgrades users.consent_version = 3 and unlocks protected routes
		const consentRes = await call(app, "POST", "/api/me/consent", { cookie });
		expect(consentRes.status).toBe(200);
		const meAfter = meResponseSchema.parse(await consentRes.json());
		expect(meAfter.consent_at).toBe(nowSec);

		const dbUser = await env.DB.prepare(
			"SELECT consent_at, consent_version FROM users WHERE id = ?1",
		)
			.bind(userId)
			.first<{ consent_at: number; consent_version: number }>();
		expect(dbUser).toEqual({
			consent_at: nowSec,
			consent_version: 3,
		});

		const eventsRes = await call(app, "GET", "/api/events", { cookie });
		expect(eventsRes.status).toBe(200);
	});

	it("requires authentication", async () => {
		await expectError(
			await call(buildApp(), "POST", "/api/me/consent"),
			401,
			"UNAUTHENTICATED",
		);
	});

	it("rejects cross-site requests (CSRF)", async () => {
		const app = buildApp();
		const { id: userId } = await seedUser();
		const cookie = await signIn(app, userId);
		await expectError(
			await call(app, "POST", "/api/me/consent", {
				cookie,
				origin: "https://evil.example",
			}),
			403,
			"FORBIDDEN",
		);
	});
});

// ───────────── PATCH /api/me ─────────────

describe("PATCH /api/me", () => {
	it("updates display_name (normalized) and returns the new profile", async () => {
		const app = buildApp();
		const { id: userId } = await seedUser();
		const cookie = await signIn(app, userId);

		const res = await call(app, "PATCH", "/api/me", {
			cookie,
			body: { display_name: "  Chạy   Bộ  " },
		});
		expect(res.status).toBe(200);
		const me = meResponseSchema.parse(await res.json());
		expect(me.display_name).toBe("Chạy Bộ");
	});

	it.each([
		["empty name", { display_name: "" }],
		["too long name", { display_name: "y".repeat(41) }],
		["control char", { display_name: "Bad\u0000Name" }],
		["role escalation", { display_name: "Valid Name", role: "admin" }],
		["empty body", {}],
	])(
		"rejects %s with 400 VALIDATION_ERROR and changes nothing",
		async (_l, body) => {
			const app = buildApp();
			const { id: userId } = await seedUser();
			const cookie = await signIn(app, userId);

			await expectError(
				await call(app, "PATCH", "/api/me", { cookie, body }),
				400,
				"VALIDATION_ERROR",
			);
			const row = await env.DB.prepare(
				"SELECT display_name, role FROM users WHERE id = ?",
			)
				.bind(userId)
				.first<{ display_name: string; role: string }>();
			expect(row?.display_name).toMatch(/^Runner /);
			expect(row?.role).toBe("member");
		},
	);

	it("lets users set sex only when Strava did not provide it", async () => {
		const app = buildApp();
		const { id: noSexId } = await seedUser({ sex: null });
		const noSexCookie = await signIn(app, noSexId);
		const ok = await call(app, "PATCH", "/api/me", {
			cookie: noSexCookie,
			body: { sex: "M" },
		});
		expect(ok.status).toBe(200);
		expect(meResponseSchema.parse(await ok.json()).sex).toBe("M");

		const { id: hasSexId } = await seedUser({ sex: "F" });
		const hasSexCookie = await signIn(app, hasSexId);
		await expectError(
			await call(app, "PATCH", "/api/me", {
				cookie: hasSexCookie,
				body: { sex: "M" },
			}),
			400,
			"VALIDATION_ERROR",
		);
	});

	it("is atomic: a rejected sex change leaves display_name untouched", async () => {
		const app = buildApp();
		const { id: userId } = await seedUser({ sex: "F" });
		const cookie = await signIn(app, userId);

		await expectError(
			await call(app, "PATCH", "/api/me", {
				cookie,
				body: { display_name: "Should Not Apply", sex: "M" },
			}),
			400,
			"VALIDATION_ERROR",
		);
		const row = await env.DB.prepare(
			"SELECT display_name, sex FROM users WHERE id = ?",
		)
			.bind(userId)
			.first<{ display_name: string; sex: string }>();
		expect(row?.display_name).toMatch(/^Runner /);
		expect(row?.sex).toBe("F");
	});

	it("requires authentication", async () => {
		await expectError(
			await call(buildApp(), "PATCH", "/api/me", {
				body: { display_name: "Guest Name" },
			}),
			401,
			"UNAUTHENTICATED",
		);
	});
});

// ───────────── POST /api/me/appeals (T4.8) ─────────────

describe("POST /api/me/appeals", () => {
	it("[BR-19] lets a blocked consented user appeal their own active block (201), rejects duplicate open appeal (409 APPEAL_EXISTS), and rejects foreign/inactive/expired blocks (404)", async () => {
		const nowSec = Math.floor(Date.now() / 1000);
		const app = buildApp();
		const { id: adminId } = await seedUser({ role: "admin" });
		const { id: blockedUserId } = await seedUser({ consentAt: nowSec - 60 });
		const { id: otherUserId } = await seedUser({ consentAt: nowSec - 60 });
		const { id: unconsentedId } = await seedUser({ consentAt: null });

		const ownActiveBlock = await env.DB.prepare(
			`INSERT INTO user_blocks (
			   user_id, event_id, status, reason_code, reason_public, reason_internal, blocked_by, blocked_at
			 ) VALUES (?1, NULL, 'active', 'RULE_VIOLATION', 'Vi phạm thể lệ', 'Lý do nội bộ chi tiết', ?2, ?3)
			 RETURNING id`,
		)
			.bind(blockedUserId, adminId, nowSec - 30)
			.first<{ id: number }>();

		const otherBlock = await env.DB.prepare(
			`INSERT INTO user_blocks (
			   user_id, event_id, status, reason_code, reason_public, reason_internal, blocked_by, blocked_at
			 ) VALUES (?1, NULL, 'active', 'OTHER', 'Vi phạm', 'Nội bộ người khác', ?2, ?3)
			 RETURNING id`,
		)
			.bind(otherUserId, adminId, nowSec - 30)
			.first<{ id: number }>();

		const expiredBlock = await env.DB.prepare(
			`INSERT INTO user_blocks (
			   user_id, event_id, status, reason_code, reason_public, reason_internal, blocked_by, blocked_at, expires_at
			 ) VALUES (?1, NULL, 'active', 'OTHER', 'Đã hết hạn', 'Nội bộ hết hạn', ?2, ?3, ?4)
			 RETURNING id`,
		)
			.bind(blockedUserId, adminId, nowSec - 300, nowSec - 5)
			.first<{ id: number }>();

		const blockedCookie = await signIn(app, blockedUserId);
		const unconsentedCookie = await signIn(app, unconsentedId);

		// Chưa đăng nhập -> 401
		await expectError(
			await call(app, "POST", "/api/me/appeals", {
				body: {
					block_id: ownActiveBlock?.id,
					message: "Giải trình hợp lệ tối thiểu 10 ký tự",
				},
			}),
			401,
			"UNAUTHENTICATED",
		);

		// Chưa đồng ý điều khoản -> 403 CONSENT_REQUIRED
		await expectError(
			await call(app, "POST", "/api/me/appeals", {
				cookie: unconsentedCookie,
				body: {
					block_id: ownActiveBlock?.id,
					message: "Giải trình hợp lệ tối thiểu 10 ký tự",
				},
			}),
			403,
			"CONSENT_REQUIRED",
		);

		// Nội dung quá ngắn -> 400 VALIDATION_ERROR
		await expectError(
			await call(app, "POST", "/api/me/appeals", {
				cookie: blockedCookie,
				body: { block_id: ownActiveBlock?.id, message: "Ngắn" },
			}),
			400,
			"VALIDATION_ERROR",
		);

		// Kháng nghị chặn của người khác hoặc đã hết hạn -> 404 NOT_FOUND
		for (const invalidBlockId of [otherBlock?.id, expiredBlock?.id, 999_999]) {
			await expectError(
				await call(app, "POST", "/api/me/appeals", {
					cookie: blockedCookie,
					body: {
						block_id: invalidBlockId,
						message: "Tôi xin gửi giải trình chi tiết cho BTC",
					},
				}),
				404,
				"NOT_FOUND",
			);
		}

		// Thành công -> 201 appealCreatedResponseSchema
		const createdRes = await call(app, "POST", "/api/me/appeals", {
			cookie: blockedCookie,
			body: {
				block_id: ownActiveBlock?.id,
				message: "  Tôi chạy thật ngoài công viên, xin BTC kiểm tra lại!  ",
			},
		});
		expect(createdRes.status).toBe(201);
		const created = appealCreatedResponseSchema.parse(await createdRes.json());
		expect(created.block_id).toBe(ownActiveBlock?.id);
		expect(created.status).toBe("open");

		// Gửi lần 2 khi kháng nghị đang mở -> 409 APPEAL_EXISTS
		await expectError(
			await call(app, "POST", "/api/me/appeals", {
				cookie: blockedCookie,
				body: {
					block_id: ownActiveBlock?.id,
					message: "Gửi trùng lần hai khi kháng nghị trước chưa xử lý",
				},
			}),
			409,
			"APPEAL_EXISTS",
		);
	});
});

// ───────────── POST /api/me/resync (T4.13) ─────────────

describe("POST /api/me/resync", () => {
	it("enforces consent, queues 7-day backfill, rate-limits 1 call per 10 minutes with 429 RESYNC_TOO_SOON + Retry-After, and resets in the next 10m window", async () => {
		let fakeNowMs = 1_796_500_120 * 1000;
		vi.spyOn(Date, "now").mockImplementation(() => fakeNowMs);
		vi.spyOn(globalThis, "fetch").mockResolvedValue(Response.json([]));

		const app = buildApp();
		const nowSec = Math.floor(fakeNowMs / 1000);
		const { id: unconsentedId } = await seedUser({ consentAt: null });
		const { id: userId } = await seedUser({ consentAt: nowSec - 60 });

		const unconsentedCookie = await signIn(app, unconsentedId);
		const cookie = await signIn(app, userId);

		await expectError(
			await call(app, "POST", "/api/me/resync", { cookie: unconsentedCookie }),
			403,
			"CONSENT_REQUIRED",
		);

		const firstRes = await call(app, "POST", "/api/me/resync", { cookie });
		expect(firstRes.status).toBe(200);
		expect(resyncResponseSchema.parse(await firstRes.json())).toEqual({
			queued: true,
			window_days: 7,
		});

		const job = await env.DB.prepare(
			"SELECT after_ts, before_ts, next_page, pending_detail_ids_json, status FROM backfill_jobs WHERE user_id = ?1",
		)
			.bind(userId)
			.first<{
				after_ts: number | null;
				before_ts: number | null;
				next_page: number;
				pending_detail_ids_json: string;
				status: string;
			}>();
		// Lưu ý: waitUntil không gắn trong app.request trần nên dòng pending vừa xếp vẫn còn nguyên để kiểm tra cửa sổ 7 ngày
		expect(job).toEqual({
			after_ts: nowSec - 7 * 86_400,
			before_ts: nowSec,
			next_page: 1,
			pending_detail_ids_json: "[]",
			status: "pending",
		});

		// Lần 2 sau 30 giây trong cùng cửa sổ 10 phút -> 429 RESYNC_TOO_SOON kèm Retry-After
		fakeNowMs += 30_000;
		const secondRes = await call(app, "POST", "/api/me/resync", { cookie });
		await expectError(secondRes, 429, "RESYNC_TOO_SOON");
		const retryAfter = Number(secondRes.headers.get("Retry-After"));
		expect(retryAfter).toBeGreaterThan(0);
		expect(retryAfter).toBeLessThanOrEqual(600);

		// Sang cửa sổ 10 phút kế tiếp (+600 giây) -> cho phép gọi lại 200 OK
		fakeNowMs += 600_000;
		const thirdRes = await call(app, "POST", "/api/me/resync", { cookie });
		expect(thirdRes.status).toBe(200);
		expect(resyncResponseSchema.parse(await thirdRes.json())).toEqual({
			queued: true,
			window_days: 7,
		});
	});
});

// ───────────── DELETE /api/admin/users/:id (T4.13, Strava Policy §7.4) ─────────────

describe("DELETE /api/admin/users/:id (Admin-only account deletion & anonymization)", () => {
	it("closes self-service DELETE /api/me, forbids deleting admins, requires reason >= 10 chars, deauthorizes Strava, wipes user data, keeps finalized rank as 'VĐV đã rời #id', and preserves blocks & audit_logs", async () => {
		const nowSec = Math.floor(Date.now() / 1000);
		const deauthCalls: Array<{ url: string; body: string }> = [];
		vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
			const req = new Request(input, init);
			const rawBody = new TextDecoder().decode(await req.arrayBuffer());
			deauthCalls.push({ url: req.url, body: rawBody });
			return Response.json({ access_token: "revoked" });
		});

		const app = buildApp();
		const { id: adminId } = await seedUser({ role: "admin" });
		const { id: admin2Id } = await seedUser({ role: "admin" });
		const { id: userId, athleteId } = await seedUser({
			consentAt: nowSec - 300,
			accessToken: "live-strava-access-token-xyz",
		});
		const { id: peerId } = await seedUser({ consentAt: nowSec - 300 });

		const runningEv = await seedEvent({ status: "running", nowSec });
		const finalizedEv = await seedEvent({ status: "finalized", nowSec });

		const actId = athleteSeq + 5000;
		await env.DB.batch([
			env.DB.prepare(
				"INSERT INTO event_participants (event_id, user_id, joined_at) VALUES (?1, ?2, ?3), (?4, ?2, ?3), (?4, ?5, ?3)",
			).bind(runningEv.id, userId, nowSec - 1000, finalizedEv.id, peerId),
			env.DB.prepare(
				`INSERT INTO activities (
				   id, user_id, sport_type, name, distance_m, moving_time_s, elapsed_time_s,
				   start_at, manual, trainer, has_gps, first_seen_at, fetched_at
				 ) VALUES (?1, ?2, 'Run', 'Secret Strava Morning Run', 10000, 3000, 3050, ?3, 0, 0, 1, ?3, ?3)`,
			).bind(actId, userId, nowSec - 500),
			env.DB.prepare(
				"INSERT INTO activity_changes (activity_id, field, old_value, new_value, changed_at) VALUES (?1, 'sport_type', 'Ride', 'Run', ?2)",
			).bind(actId, nowSec - 400),
			env.DB.prepare(
				`INSERT INTO activity_results (
				   event_id, activity_id, user_id, auto_status, reasons_json, risk_score,
				   final_status, local_date, distance_km, counted_km, multiplier, points_km, evaluated_at
				 ) VALUES (?1, ?2, ?3, 'valid', '[]', 0, 'valid', '2026-12-01', 10, 10, 1, 10, ?4)`,
			).bind(runningEv.id, actId, userId, nowSec - 300),
			env.DB.prepare(
				`INSERT INTO user_event_stats (
				   event_id, user_id, total_km, points_km, valid_days, valid_activities, finished, blocked, reached_at, updated_at
				 ) VALUES
				   (?1, ?3, 10, 10, 1, 1, 0, 0, ?5, ?5),
				   (?2, ?3, 85, 85, 14, 14, 1, 0, ?5, ?5),
				   (?2, ?4, 70, 70, 12, 12, 1, 0, ?5, ?5)`,
			).bind(runningEv.id, finalizedEv.id, userId, peerId, nowSec - 200),
			env.DB.prepare(
				`INSERT INTO backfill_jobs (user_id, next_page, pending_detail_ids_json, status, updated_at)
				 VALUES (?1, 2, '[]', 'pending', ?2)`,
			).bind(userId, nowSec - 100),
			env.DB.prepare(
				`INSERT INTO user_blocks (
				   user_id, event_id, status, reason_code, reason_public, reason_internal, blocked_by, blocked_at
				 ) VALUES (?1, ?2, 'active', 'RULE_VIOLATION', 'Vi phạm thể lệ', 'Ghi chú chặn cần giữ lại', ?3, ?4)`,
			).bind(userId, runningEv.id, adminId, nowSec - 90),
		]);

		const userCookie = await signIn(app, userId);
		const adminCookie = await signIn(app, adminId);

		// 0a. Self-service DELETE /api/me đã đóng hoàn toàn
		const selfDelRes = await call(app, "DELETE", "/api/me", {
			cookie: userCookie,
		});
		expect([404, 405]).toContain(selfDelRes.status);

		// 0b. Member không thể gọi DELETE /api/admin/users/:id -> 403 FORBIDDEN
		await expectError(
			await call(app, "DELETE", `/api/admin/users/${userId}`, {
				cookie: userCookie,
				body: { reason: "Tự xoá trái phép" },
			}),
			403,
			"FORBIDDEN",
		);

		// 0c. Admin không được xoá tài khoản admin (chính mình hoặc admin khác) -> 403 FORBIDDEN
		await expectError(
			await call(app, "DELETE", `/api/admin/users/${admin2Id}`, {
				cookie: adminCookie,
				body: { reason: "Thử xoá quản trị viên khác" },
			}),
			403,
			"FORBIDDEN",
		);

		// 0d. Lý do < 10 ký tự -> 400 REASON_REQUIRED
		await expectError(
			await call(app, "DELETE", `/api/admin/users/${userId}`, {
				cookie: adminCookie,
				body: { reason: "quá ngắn" },
			}),
			400,
			"REASON_REQUIRED",
		);

		const delReason = "Xoá tài khoản theo yêu cầu trực tiếp từ vận động viên";
		const delRes = await call(app, "DELETE", `/api/admin/users/${userId}`, {
			cookie: adminCookie,
			body: { reason: delReason, event_id: runningEv.id },
		});
		expect(delRes.status).toBe(204);
		expect(await delRes.text()).toBe("");
		// Không xoá cookie phiên của chính Admin thực hiện thao tác!
		expect(delRes.headers.getSetCookie().join(";")).not.toMatch(/sid=;/);

		// 1. Đã gọi POST Strava deauthorize đúng access_token
		expect(deauthCalls).toEqual([
			{
				url: STRAVA_DEAUTHORIZE_URL,
				body: "access_token=live-strava-access-token-xyz",
			},
		]);

		// 2. Xoá sạch strava_tokens, backfill_jobs, activities, activity_changes, activity_results, sessions của target user
		for (const table of [
			"strava_tokens",
			"backfill_jobs",
			"activities",
			"activity_results",
			"sessions",
		]) {
			const cRow = await env.DB.prepare(
				`SELECT COUNT(*) AS cnt FROM ${table} WHERE user_id = ?1`,
			)
				.bind(userId)
				.first<{ cnt: number }>();
			expect(cRow?.cnt, `expected 0 rows in ${table}`).toBe(0);
		}
		const chgRow = await env.DB.prepare(
			"SELECT COUNT(*) AS cnt FROM activity_changes WHERE activity_id = ?1",
		)
			.bind(actId)
			.first<{ cnt: number }>();
		expect(chgRow?.cnt).toBe(0);

		// 3. Ẩn danh users, giữ users.id, không còn athleteId gốc hay tên/ảnh/giới tính
		const userRow = await env.DB.prepare(
			"SELECT id, status, strava_athlete_id, strava_athlete_hash, firstname, lastname, avatar_url, sex, display_name FROM users WHERE id = ?1",
		)
			.bind(userId)
			.first<Record<string, unknown>>();
		expect(userRow).toEqual({
			id: userId,
			status: "revoked",
			strava_athlete_id: -userId,
			strava_athlete_hash: expect.stringMatching(/^[0-9a-f]{64}$/),
			firstname: null,
			lastname: null,
			avatar_url: null,
			sex: null,
			display_name: `VĐV đã rời #${userId}`,
		});
		expect(JSON.stringify(userRow)).not.toContain(String(athleteId));

		// Gọi xoá lần 2 trên tài khoản đã ẩn danh -> 404 NOT_FOUND và giữ nguyên strava_athlete_hash gốc
		const originalHash = userRow?.strava_athlete_hash;
		await expectError(
			await call(app, "DELETE", `/api/admin/users/${userId}`, {
				cookie: adminCookie,
				body: { reason: delReason },
			}),
			404,
			"NOT_FOUND",
		);
		const hashAfterRetry = await env.DB.prepare(
			"SELECT strava_athlete_hash FROM users WHERE id = ?1",
		)
			.bind(userId)
			.first<{ strava_athlete_hash: string }>();
		expect(hashAfterRetry?.strava_athlete_hash).toBe(originalHash);

		// 4. user_blocks và audit_logs (gồm delete_account kèm actor admin + reason) còn nguyên, không chứa dữ liệu Strava
		const blockCnt = await env.DB.prepare(
			"SELECT COUNT(*) AS cnt FROM user_blocks WHERE user_id = ?1",
		)
			.bind(userId)
			.first<{ cnt: number }>();
		expect(blockCnt?.cnt).toBe(1);

		const auditRow = await env.DB.prepare(
			"SELECT event_id, actor_user_id, actor_role, action, target_type, target_id, reason, result, payload_json FROM audit_logs WHERE action = 'delete_account' AND target_id = ?1",
		)
			.bind(String(userId))
			.first<Record<string, unknown>>();
		expect(auditRow).toEqual({
			event_id: runningEv.id,
			actor_user_id: adminId,
			actor_role: "admin",
			action: "delete_account",
			target_type: "user",
			target_id: String(userId),
			reason: delReason,
			result: "deleted",
			payload_json: null,
		});

		// 5. Giải đang chạy về 0 km; giải đã chốt giữ nguyên hạng #1 dưới tên ẩn danh "VĐV đã rời #id" [BR-15]
		const runningStats = await env.DB.prepare(
			"SELECT points_km, total_km FROM user_event_stats WHERE event_id = ?1 AND user_id = ?2",
		)
			.bind(runningEv.id, userId)
			.first<{ points_km: number; total_km: number }>();
		expect(runningStats).toEqual({ points_km: 0, total_km: 0 });

		const peerCookie = await signIn(app, peerId);
		const lbRes = await call(
			app,
			"GET",
			`/api/events/${finalizedEv.slug}/leaderboard?type=individual`,
			{ cookie: peerCookie },
		);
		expect(lbRes.status).toBe(200);
		const lb = individualLeaderboardResponseSchema.parse(await lbRes.json());
		expect(lb.rows[0]).toMatchObject({
			rank: 1,
			user_id: userId,
			display_name: `VĐV đã rời #${userId}`,
			avatar_url: null,
			points_km: 85,
		});

		// Cookie cũ của VĐV bị xoá không còn dùng được -> 401; cookie của Admin vẫn sống bình thường -> 200
		await expectError(
			await call(app, "GET", "/api/me", { cookie: userCookie }),
			401,
			"UNAUTHENTICATED",
		);
		expect(
			(await call(app, "GET", "/api/me", { cookie: adminCookie })).status,
		).toBe(200);
	});

	it("still deletes and anonymizes locally when Strava deauthorize returns 500, and relinks to the SAME users.id on re-login (cannot evade active user_blocks)", async () => {
		const nowSec = Math.floor(Date.now() / 1000);
		vi.spyOn(globalThis, "fetch").mockResolvedValue(
			new Response("Strava Upstream Error", { status: 500 }),
		);

		const app = buildApp({
			stravaFetch: async (input) => {
				const url = new URL(
					typeof input === "string"
						? input
						: input instanceof URL
							? input.toString()
							: input.url,
				);
				if (url.pathname === "/oauth/token") {
					return Response.json({
						access_token: "test-reconnected-access-token",
						refresh_token: "test-reconnected-refresh-token",
						expires_at: nowSec + 21_600,
						athlete: {
							id: athleteId,
							firstname: "Quay",
							lastname: "Lại",
							sex: "M",
						},
					});
				}
				return Response.json([]);
			},
		});

		const { id: adminId } = await seedUser({ role: "admin" });
		const { id: userId, athleteId } = await seedUser({
			consentAt: nowSec - 100,
			accessToken: "will-500-on-strava",
		});
		const ev = await seedEvent({ status: "running", nowSec });

		// Cấp một lệnh chặn global đang hiệu lực trước khi Admin xoá tài khoản theo yêu cầu
		const blockRow = await env.DB.prepare(
			`INSERT INTO user_blocks (
			   user_id, event_id, status, reason_code, reason_public, reason_internal, blocked_by, blocked_at
			 ) VALUES (?1, NULL, 'active', 'TAMPERED_DATA', 'Tài khoản bị chặn toàn CLB', ' Cố tình can thiệp file GPX ', ?2, ?3)
			 RETURNING id`,
		)
			.bind(userId, adminId, nowSec - 50)
			.first<{ id: number }>();

		const adminCookie = await signIn(app, adminId);
		const delRes = await call(app, "DELETE", `/api/admin/users/${userId}`, {
			cookie: adminCookie,
			body: { reason: "Xoá tài khoản theo yêu cầu của thành viên" },
		});
		expect(delRes.status).toBe(204);

		const afterDelete = await env.DB.prepare(
			"SELECT status, strava_athlete_id FROM users WHERE id = ?1",
		)
			.bind(userId)
			.first<{ status: string; strava_athlete_id: number }>();
		expect(afterDelete).toEqual({
			status: "revoked",
			strava_athlete_id: -userId,
		});

		// Đăng nhập lại qua OAuth Strava với cùng athleteId -> phải nối lại đúng users.id cũ, giữ nguyên lệnh chặn!
		const startRes = await app.request(`${ORIGIN}/auth/strava`, {}, env);
		const stateCookieRaw =
			startRes.headers
				.getSetCookie()
				.find((c) => c.startsWith(`${OAUTH_STATE_COOKIE}=`)) ?? "";
		const stateVal =
			stateCookieRaw.split(";")[0]?.slice(`${OAUTH_STATE_COOKIE}=`.length) ??
			"";

		const cbRes = await app.request(
			`${ORIGIN}/auth/strava/callback?code=oauth-code-1&state=${stateVal}&scope=read,activity:read_all`,
			{ headers: { Cookie: `${OAUTH_STATE_COOKIE}=${stateVal}` } },
			env,
		);
		expect(cbRes.status).toBe(302);

		const newSessionCookie =
			cbRes.headers
				.getSetCookie()
				.find((c) => c.startsWith(`${SESSION_COOKIE_NAME}=`))
				?.split(";")[0] ?? "";
		expect(newSessionCookie).toMatch(/^sid=/);

		const meAfterRelogin = meResponseSchema.parse(
			await (
				await call(app, "GET", "/api/me", { cookie: newSessionCookie })
			).json(),
		);
		expect(meAfterRelogin.id).toBe(userId);
		expect(meAfterRelogin.blocks).toEqual([
			expect.objectContaining({
				id: blockRow?.id,
				scope: "global",
				reason_public: "Tài khoản bị chặn toàn CLB",
			}),
		]);

		// Cố gắng tham gia sự kiện sau khi đăng nhập lại vẫn bị chặn 403 BLOCKED [BR-19]
		await expectError(
			await call(app, "POST", `/api/events/${ev.slug}/join`, {
				cookie: newSessionCookie,
				body: {},
			}),
			403,
			"BLOCKED",
		);
	});
});
