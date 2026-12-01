import { env } from "cloudflare:test";
import { errorResponseSchema } from "@shared/errors";
import * as sharedBarrel from "@shared/index";
import {
	CONSENT_COPY_VI,
	CONSENT_VERSION,
	displayNameSchema,
	meResponseSchema,
	patchMeSchema,
} from "@shared/me";
import { describe, expect, it } from "vitest";
import { encrypt } from "../src/auth/crypto";
import {
	createSession,
	setSessionCookie,
	type UserRole,
	type UserStatus,
} from "../src/auth/session";
import { createApp } from "../src/index";

const ORIGIN = "https://race.tenclb.vn";

// ───────────── Helpers ─────────────

function buildApp() {
	const app = createApp();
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
	} = {},
): Promise<number> {
	athleteSeq += 1;
	const row = await env.DB.prepare(
		"INSERT INTO users (strava_athlete_id, display_name, avatar_url, sex, role, status, consent_at) VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING id",
	)
		.bind(
			athleteSeq,
			`Runner ${athleteSeq}`,
			"https://dgalywyr863hv.cloudfront.net/a.jpg",
			opts.sex === undefined ? "F" : opts.sex,
			opts.role ?? "member",
			opts.status ?? "active",
			opts.consentAt ?? null,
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
				await encrypt("secret-access-token", env.TOKEN_ENC_KEY),
				await encrypt("secret-refresh-token", env.TOKEN_ENC_KEY),
				2_000_000_000,
				scope,
			)
			.run();
	}
	return row.id;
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

	it("is exported from the shared barrel and has consent copy", () => {
		expect(sharedBarrel.meResponseSchema).toBe(meResponseSchema);
		expect(CONSENT_COPY_VI.visible.length).toBeGreaterThan(0);
		expect(CONSENT_COPY_VI.neverVisible.join(" ")).toContain("Bản đồ");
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

	it("returns exactly the contract fields for a member, never tokens", async () => {
		const app = buildApp();
		const userId = await seedUser();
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
		});
		expect(text).not.toMatch(/token|strava_athlete_id|status|secret/i);
	});

	it("reports role=admin for admins", async () => {
		const app = buildApp();
		const cookie = await signIn(app, await seedUser({ role: "admin" }));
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
		const cookie = await signIn(app, await seedUser({ scope }));
		const me = meResponseSchema.parse(
			await (await call(app, "GET", "/api/me", { cookie })).json(),
		);
		expect(me.scope_ok).toBe(false);
	});

	it("blocks banned users with 403 FORBIDDEN", async () => {
		const app = buildApp();
		const cookie = await signIn(app, await seedUser({ status: "banned" }));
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
		const userId = await seedUser();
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
		const userId = await seedUser({ consentAt: 1_700_000_000 });
		await env.DB.prepare("UPDATE users SET consent_version = 1 WHERE id = ?")
			.bind(userId)
			.run();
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

	it("requires authentication", async () => {
		await expectError(
			await call(buildApp(), "POST", "/api/me/consent"),
			401,
			"UNAUTHENTICATED",
		);
	});

	it("rejects cross-site requests (CSRF)", async () => {
		const app = buildApp();
		const cookie = await signIn(app, await seedUser());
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
		const userId = await seedUser();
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
			const userId = await seedUser();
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
		const noSexCookie = await signIn(app, await seedUser({ sex: null }));
		const ok = await call(app, "PATCH", "/api/me", {
			cookie: noSexCookie,
			body: { sex: "M" },
		});
		expect(ok.status).toBe(200);
		expect(meResponseSchema.parse(await ok.json()).sex).toBe("M");

		const hasSexCookie = await signIn(app, await seedUser({ sex: "F" }));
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
		const userId = await seedUser({ sex: "F" });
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

// ───────────── DELETE /api/me ─────────────

describe("DELETE /api/me", () => {
	it("is reserved for Sprint 4 and returns 501 NOT_IMPLEMENTED", async () => {
		const app = buildApp();
		const cookie = await signIn(app, await seedUser());
		await expectError(
			await call(app, "DELETE", "/api/me", { cookie }),
			501,
			"NOT_IMPLEMENTED",
		);
	});
});
