import { applyD1Migrations, env } from "cloudflare:test";
import { describe, expect, it } from "vitest";

const EXPECTED_TABLES = [
	"activities",
	"activity_changes",
	"activity_results",
	"app_state",
	"audit_logs",
	"backfill_jobs",
	"block_appeals",
	"event_boards",
	"event_cover_chunks",
	"event_covers",
	"event_participants",
	"events",
	"rate_limits",
	"sessions",
	"strava_tokens",
	"teams",
	"user_blocks",
	"user_event_stats",
	"user_suspicion",
	"users",
	"webhook_events",
];

describe("D1 migration 0001_init, constraints, triggers, and dev seed", () => {
	it("creates all 20 domain tables, partial unique index, and audit_logs triggers", async () => {
		const { results: tableRows } = await env.DB.prepare(
			"SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' AND name != 'd1_migrations' ORDER BY name",
		).all<{ name: string }>();

		expect(tableRows.map((r) => r.name)).toEqual(EXPECTED_TABLES);

		const { results: triggerRows } = await env.DB.prepare(
			"SELECT name FROM sqlite_master WHERE type = 'trigger' ORDER BY name",
		).all<{ name: string }>();

		expect(triggerRows.map((r) => r.name)).toEqual([
			"trg_audit_logs_no_delete",
			"trg_audit_logs_no_update",
		]);
	});

	it("is idempotent when applyD1Migrations runs a second time and preserves data", async () => {
		await env.DB.prepare(
			"INSERT INTO users (strava_athlete_id, display_name) VALUES (?, ?)",
		)
			.bind(10001, "Runner One")
			.run();

		await expect(
			applyD1Migrations(env.DB, env.TEST_MIGRATIONS),
		).resolves.toBeUndefined();

		const user = await env.DB.prepare(
			"SELECT display_name, role, status FROM users WHERE strava_athlete_id = ?",
		)
			.bind(10001)
			.first<{ display_name: string; role: string; status: string }>();

		expect(user).toEqual({
			display_name: "Runner One",
			role: "member",
			status: "active",
		});
	});

	it("inserts/selects users and enforces role, status, sex, and unique strava_athlete_id constraints", async () => {
		const inserted = await env.DB.prepare(
			"INSERT INTO users (strava_athlete_id, display_name, sex, role) VALUES (?, ?, ?, ?) RETURNING id, role, status, sex",
		)
			.bind(20001, "Admin Runner", "F", "admin")
			.first<{ id: number; role: string; status: string; sex: string }>();

		expect(inserted).toMatchObject({
			role: "admin",
			status: "active",
			sex: "F",
		});

		// Duplicate strava_athlete_id
		await expect(
			env.DB.prepare(
				"INSERT INTO users (strava_athlete_id, display_name) VALUES (?, ?)",
			)
				.bind(20001, "Duplicate")
				.run(),
		).rejects.toThrow();

		// Invalid role CHECK
		await expect(
			env.DB.prepare(
				"INSERT INTO users (strava_athlete_id, display_name, role) VALUES (?, ?, ?)",
			)
				.bind(20002, "Bad Role", "superadmin")
				.run(),
		).rejects.toThrow();

		// Invalid status CHECK
		await expect(
			env.DB.prepare(
				"INSERT INTO users (strava_athlete_id, display_name, status) VALUES (?, ?, ?)",
			)
				.bind(20003, "Bad Status", "deleted")
				.run(),
		).rejects.toThrow();

		// Invalid sex CHECK
		await expect(
			env.DB.prepare(
				"INSERT INTO users (strava_athlete_id, display_name, sex) VALUES (?, ?, ?)",
			)
				.bind(20004, "Bad Sex", "X")
				.run(),
		).rejects.toThrow();
	});

	it("enforces sessions & strava_tokens foreign keys and ON DELETE CASCADE", async () => {
		// Orphan session must fail FK check
		await expect(
			env.DB.prepare(
				"INSERT INTO sessions (id, user_id, expires_at) VALUES (?, ?, ?)",
			)
				.bind("orphan-session-id", 999999, 1800000000)
				.run(),
		).rejects.toThrow(/FOREIGN KEY/i);

		const user = await env.DB.prepare(
			"INSERT INTO users (strava_athlete_id, display_name) VALUES (?, ?) RETURNING id",
		)
			.bind(30001, "Session User")
			.first<{ id: number }>();
		expect(user).not.toBeNull();
		const userId = user?.id ?? 0;

		await env.DB.batch([
			env.DB.prepare(
				"INSERT INTO sessions (id, user_id, expires_at) VALUES (?, ?, ?)",
			).bind("sid-valid-1", userId, 1800000000),
			env.DB.prepare(
				"INSERT INTO strava_tokens (user_id, access_token_enc, refresh_token_enc, expires_at, scope) VALUES (?, ?, ?, ?, ?)",
			).bind(
				userId,
				"enc-access",
				"enc-refresh",
				1800000000,
				"read,activity:read_all",
			),
		]);

		// Deleting user cascades to sessions & strava_tokens
		await env.DB.prepare("DELETE FROM users WHERE id = ?").bind(userId).run();

		const remainingSession = await env.DB.prepare(
			"SELECT id FROM sessions WHERE id = ?",
		)
			.bind("sid-valid-1")
			.first();
		const remainingToken = await env.DB.prepare(
			"SELECT user_id FROM strava_tokens WHERE user_id = ?",
		)
			.bind(userId)
			.first();

		expect(remainingSession).toBeNull();
		expect(remainingToken).toBeNull();
	});

	it("[BR-12, BR-25] enforces rate_limits composite PK, foreign key ON DELETE CASCADE, and idx_results_event_date index (migration 0006)", async () => {
		const indexRow = await env.DB.prepare(
			"SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'idx_results_event_date'",
		).first<{ name: string }>();
		expect(indexRow).toEqual({ name: "idx_results_event_date" });

		await expect(
			env.DB.prepare(
				"INSERT INTO rate_limits (user_id, bucket, count) VALUES (?, ?, ?)",
			)
				.bind(999998, "2026-12-02T05:00", 1)
				.run(),
		).rejects.toThrow(/FOREIGN KEY/i);

		const user = await env.DB.prepare(
			"INSERT INTO users (strava_athlete_id, display_name) VALUES (?, ?) RETURNING id",
		)
			.bind(30099, "Rate Limit User")
			.first<{ id: number }>();
		const userId = user?.id ?? 0;

		await env.DB.prepare(
			"INSERT INTO rate_limits (user_id, bucket, count) VALUES (?, ?, 1) ON CONFLICT (user_id, bucket) DO UPDATE SET count = count + 1",
		)
			.bind(userId, "29933760")
			.run();
		await env.DB.prepare(
			"INSERT INTO rate_limits (user_id, bucket, count) VALUES (?, ?, 1) ON CONFLICT (user_id, bucket) DO UPDATE SET count = count + 1",
		)
			.bind(userId, "29933760")
			.run();

		const rl = await env.DB.prepare(
			"SELECT count FROM rate_limits WHERE user_id = ? AND bucket = ?",
		)
			.bind(userId, "29933760")
			.first<{ count: number }>();
		expect(rl?.count).toBe(2);

		await env.DB.prepare("DELETE FROM users WHERE id = ?").bind(userId).run();
		const afterDelete = await env.DB.prepare(
			"SELECT count FROM rate_limits WHERE user_id = ?",
		)
			.bind(userId)
			.first();
		expect(afterDelete).toBeNull();
	});

	it("enforces append-only immutability on audit_logs (INSERT allowed, UPDATE & DELETE blocked)", async () => {
		const log = await env.DB.prepare(
			"INSERT INTO audit_logs (actor_role, action, target_type, target_id, reason, result) VALUES (?, ?, ?, ?, ?, ?) RETURNING id",
		)
			.bind(
				"admin",
				"override_activity",
				"activity",
				"12345",
				"Dữ liệu GPS hợp lệ từ đồng hồ Garmin",
				"valid",
			)
			.first<{ id: number }>();

		expect(log?.id).toBeGreaterThan(0);

		await expect(
			env.DB.prepare("UPDATE audit_logs SET reason = ? WHERE id = ?")
				.bind("Sửa trái phép", log?.id)
				.run(),
		).rejects.toThrow(/append-only/i);

		await expect(
			env.DB.prepare("DELETE FROM audit_logs WHERE id = ?").bind(log?.id).run(),
		).rejects.toThrow(/append-only/i);

		const intact = await env.DB.prepare(
			"SELECT action, reason, result FROM audit_logs WHERE id = ?",
		)
			.bind(log?.id)
			.first<{ action: string; reason: string; result: string }>();

		expect(intact).toEqual({
			action: "override_activity",
			reason: "Dữ liệu GPS hợp lệ từ đồng hồ Garmin",
			result: "valid",
		});
	});

	it("enforces partial unique index uq_appeal_open on block_appeals and atomic db.batch rollback", async () => {
		const [admin, member] = await env.DB.batch<{ id: number }>([
			env.DB.prepare(
				"INSERT INTO users (strava_athlete_id, display_name, role) VALUES (40001, 'Admin', 'admin') RETURNING id",
			),
			env.DB.prepare(
				"INSERT INTO users (strava_athlete_id, display_name, role) VALUES (40002, 'Member', 'member') RETURNING id",
			),
		]);
		const adminId = admin?.results[0]?.id ?? 0;
		const memberId = member?.results[0]?.id ?? 0;

		const block = await env.DB.prepare(
			"INSERT INTO user_blocks (user_id, reason_code, reason_public, reason_internal, blocked_by) VALUES (?, 'FALSE_SPORT', 'Sai môn', 'Đi xe máy', ?) RETURNING id",
		)
			.bind(memberId, adminId)
			.first<{ id: number }>();
		const blockId = block?.id ?? 0;

		await env.DB.prepare(
			"INSERT INTO block_appeals (block_id, user_id, message, status) VALUES (?, ?, 'Kháng nghị lần 1', 'open')",
		)
			.bind(blockId, memberId)
			.run();

		// Second open appeal on same block_id must fail uq_appeal_open
		await expect(
			env.DB.prepare(
				"INSERT INTO block_appeals (block_id, user_id, message, status) VALUES (?, ?, 'Kháng nghị trùng', 'open')",
			)
				.bind(blockId, memberId)
				.run(),
		).rejects.toThrow(/UNIQUE/i);

		// Atomic batch rollback: valid insert + invalid role insert must roll back first insert
		await expect(
			env.DB.batch([
				env.DB.prepare(
					"INSERT INTO users (strava_athlete_id, display_name) VALUES (40099, 'Should Rollback')",
				),
				env.DB.prepare(
					"INSERT INTO users (strava_athlete_id, display_name, role) VALUES (40100, 'Bad', 'invalid_role')",
				),
			]),
		).rejects.toThrow();

		const rolledBack = await env.DB.prepare(
			"SELECT id FROM users WHERE strava_athlete_id = 40099",
		).first();
		expect(rolledBack).toBeNull();
	});

	it("applies seed/dev.sql idempotently (1 dev admin + 1 sample running event)", async () => {
		const statements = env.DEV_SEED_SQL.split(";\n")
			.map((s) => s.trim())
			.filter((s) => s.length > 0 && !s.toUpperCase().startsWith("PRAGMA"));

		for (const sql of statements) {
			await env.DB.prepare(sql).run();
		}
		// Run a second time to verify ON CONFLICT idempotency
		for (const sql of statements) {
			await env.DB.prepare(sql).run();
		}

		const seededAdmin = await env.DB.prepare(
			"SELECT display_name, role, status FROM users WHERE strava_athlete_id = 900001",
		).first<{ display_name: string; role: string; status: string }>();
		expect(seededAdmin).toEqual({
			display_name: "Admin CLB (Dev)",
			role: "admin",
			status: "active",
		});

		const seededEvent = await env.DB.prepare(
			"SELECT slug, status, published, rules_json FROM events WHERE slug = 'clb-winter-challenge-2026'",
		).first<{
			slug: string;
			status: string;
			published: number;
			rules_json: string;
		}>();
		expect(seededEvent?.status).toBe("running");
		expect(seededEvent?.published).toBe(1);
		expect(() => JSON.parse(seededEvent?.rules_json ?? "")).not.toThrow();
	});
});
