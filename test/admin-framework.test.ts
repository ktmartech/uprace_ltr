import { env } from "cloudflare:test";
import { reasonBodySchema } from "@shared/admin";
import { errorResponseSchema } from "@shared/errors";
import { DEFAULT_RULES } from "@shared/rules";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
	createSession,
	setSessionCookie,
	type UserRole,
} from "../src/auth/session";
import { createApp } from "../src/index";
import { validateWithReason } from "../src/middleware/reason";
import { createAdminRoutes } from "../src/routes/admin";
import {
	deriveAdminEventDisplayStatus,
	loadAdminEvent,
} from "../src/services/admin-event";
import { prepareAuditInsert } from "../src/services/audit";

const ORIGIN = "https://race.tenclb.vn";

let seq = 80_000_000 + Math.floor(Math.random() * 500_000);

async function seedUser(role: UserRole): Promise<number> {
	seq += 1;
	const row = await env.DB.prepare(
		"INSERT INTO users (strava_athlete_id, display_name, role, status, consent_at) VALUES (?1, ?2, ?3, 'active', unixepoch()) RETURNING id",
	)
		.bind(seq, `User ${seq}`, role)
		.first<{ id: number }>();
	if (!row) throw new Error("Failed to seed user");
	return row.id;
}

function buildTestApp() {
	const app = createApp();
	const admin = createAdminRoutes();

	admin.get("/ping", (c) => c.json({ ok: true }));
	admin.post(
		"/approve-sample",
		validateWithReason("json", reasonBodySchema),
		(c) => {
			const body = c.req.valid("json");
			return c.json({ accepted_reason: body.reason });
		},
	);
	admin.post(
		"/mixed-sample",
		validateWithReason(
			"json",
			z
				.object({
					status: z.enum(["valid", "rejected"]),
					reason: reasonBodySchema.shape.reason,
				})
				.strict(),
		),
		(c) => c.json(c.req.valid("json")),
	);

	app.route("/api/admin", admin);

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

async function signIn(app: ReturnType<typeof buildTestApp>, userId: number) {
	const res = await app.request(
		`${ORIGIN}/auth/test-login/${userId}`,
		{ method: "POST", headers: { Origin: ORIGIN } },
		env,
	);
	return res.headers.getSetCookie()[0]?.split(";")[0] ?? "";
}

describe("T4.2 Admin router framework, REASON_REQUIRED, and atomic audit batch", () => {
	it("enforces guest -> 401, member -> 403, admin -> 200 with Cache-Control: private, no-store", async () => {
		const app = buildTestApp();
		const memberId = await seedUser("member");
		const adminId = await seedUser("admin");
		const memberCookie = await signIn(app, memberId);
		const adminCookie = await signIn(app, adminId);

		const guestRes = await app.request(`${ORIGIN}/api/admin/ping`, {}, env);
		expect(guestRes.status).toBe(401);
		expect(errorResponseSchema.parse(await guestRes.json()).error.code).toBe(
			"UNAUTHENTICATED",
		);

		const memberRes = await app.request(
			`${ORIGIN}/api/admin/ping`,
			{ headers: { Cookie: memberCookie } },
			env,
		);
		expect(memberRes.status).toBe(403);
		expect(errorResponseSchema.parse(await memberRes.json()).error.code).toBe(
			"FORBIDDEN",
		);

		const adminRes = await app.request(
			`${ORIGIN}/api/admin/ping`,
			{ headers: { Cookie: adminCookie } },
			env,
		);
		expect(adminRes.status).toBe(200);
		expect(adminRes.headers.get("Cache-Control")).toBe("private, no-store");
		expect(await adminRes.json()).toEqual({ ok: true });
	});

	it("[BR-29] returns 400 REASON_REQUIRED when reason is missing/blank/short, and 400 VALIDATION_ERROR on non-reason errors", async () => {
		const app = buildTestApp();
		const adminCookie = await signIn(app, await seedUser("admin"));

		for (const badBody of [{}, { reason: "" }, { reason: "   ngắn   " }]) {
			const res = await app.request(
				`${ORIGIN}/api/admin/approve-sample`,
				{
					method: "POST",
					headers: {
						Origin: ORIGIN,
						Cookie: adminCookie,
						"Content-Type": "application/json",
					},
					body: JSON.stringify(badBody),
				},
				env,
			);
			expect(res.status).toBe(400);
			const parsed = errorResponseSchema.parse(await res.json());
			expect(parsed.error.code).toBe("REASON_REQUIRED");
		}

		// Non-reason invalid enum -> VALIDATION_ERROR
		const badEnumRes = await app.request(
			`${ORIGIN}/api/admin/mixed-sample`,
			{
				method: "POST",
				headers: {
					Origin: ORIGIN,
					Cookie: adminCookie,
					"Content-Type": "application/json",
				},
				body: JSON.stringify({ status: "wrong", reason: "short" }),
			},
			env,
		);
		expect(badEnumRes.status).toBe(400);
		expect(errorResponseSchema.parse(await badEnumRes.json()).error.code).toBe(
			"VALIDATION_ERROR",
		);
	});

	it("[BR-30] rolls back both state mutation and audit_logs when a subsequent statement in db.batch fails, and DB triggers block UPDATE/DELETE on audit_logs", async () => {
		const adminId = await seedUser("admin");
		const slug = `tx-test-${Date.now()}`;
		const eventRow = await env.DB.prepare(
			`INSERT INTO events (
			   slug, name, category, timezone, registration_open_at, start_at, end_at,
			   grace_hours, has_teams, status, rules_json, published
			 ) VALUES (?1, 'Tx Event', 'challenge', 'Asia/Ho_Chi_Minh', 1000, 2000, 3000, 72, 0, 'running', ?2, 1)
			 RETURNING id`,
		)
			.bind(slug, JSON.stringify(DEFAULT_RULES))
			.first<{ id: number }>();
		expect(eventRow).toBeTruthy();
		const eventId = eventRow?.id ?? 0;

		const auditStmt = prepareAuditInsert(env.DB, {
			eventId,
			actor: { id: adminId, role: "admin" },
			action: "block_event",
			targetType: "event",
			targetId: eventId,
			reason: "Khoá sự kiện để kiểm tra nguyên tử batch",
			result: "blocked",
			nowSec: 2500,
		});

		// Cố tình chèn một câu lệnh vi phạm CHECK constraint sau audit trong cùng batch -> cả state lẫn audit đều rollback
		await expect(
			env.DB.batch([
				env.DB.prepare(
					"UPDATE events SET blocked_at = 2500, blocked_reason = 'Khoá sự kiện để kiểm tra nguyên tử batch', blocked_by = ?1 WHERE id = ?2",
				).bind(adminId, eventId),
				auditStmt,
				env.DB.prepare(
					"UPDATE events SET status = 'INVALID_STATUS_FORCE_ROLLBACK' WHERE id = ?1",
				).bind(eventId),
			]),
		).rejects.toThrow();

		const reloadedEvent = await loadAdminEvent(env.DB, eventId);
		expect(reloadedEvent.blocked_at).toBeNull();

		const auditCountAfterRollback = await env.DB.prepare(
			"SELECT COUNT(*) AS cnt FROM audit_logs WHERE event_id = ?1",
		)
			.bind(eventId)
			.first<{ cnt: number }>();
		expect(auditCountAfterRollback?.cnt).toBe(0);

		// Ghi thành công -> đúng 1 dòng audit, và UPDATE/DELETE bị trigger DB chặn
		await env.DB.batch([
			env.DB.prepare(
				"UPDATE events SET blocked_at = 2500, blocked_reason = 'Khoá sự kiện hợp lệ', blocked_by = ?1 WHERE id = ?2",
			).bind(adminId, eventId),
			prepareAuditInsert(env.DB, {
				eventId,
				actor: { id: adminId, role: "admin" },
				action: "block_event",
				targetType: "event",
				targetId: eventId,
				reason: "Khoá sự kiện hợp lệ",
				result: "blocked",
				nowSec: 2500,
			}),
		]);

		const auditRow = await env.DB.prepare(
			"SELECT id, reason FROM audit_logs WHERE event_id = ?1",
		)
			.bind(eventId)
			.first<{ id: number; reason: string }>();
		expect(auditRow?.reason).toBe("Khoá sự kiện hợp lệ");

		await expect(
			env.DB.prepare("UPDATE audit_logs SET reason = 'tampered' WHERE id = ?1")
				.bind(auditRow?.id ?? 0)
				.run(),
		).rejects.toThrow(/append-only/i);

		await expect(
			env.DB.prepare("DELETE FROM audit_logs WHERE id = ?1")
				.bind(auditRow?.id ?? 0)
				.run(),
		).rejects.toThrow(/append-only/i);

		expect(
			deriveAdminEventDisplayStatus(
				await loadAdminEvent(env.DB, eventId),
				2500,
			),
		).toBe("blocked");
	});
});
