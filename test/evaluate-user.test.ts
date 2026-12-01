import { env } from "cloudflare:test";
import { DEFAULT_RULES } from "@shared/rules";
import { describe, expect, it } from "vitest";
import {
	prepareSoftDelete,
	prepareUpsertActivity,
} from "../src/activities/repo";
import {
	evaluateUser,
	evaluateUserAllEvents,
} from "../src/scoring/evaluate-user";
import { mapActivity } from "../src/strava/mapper";
import {
	MANUAL_RUN_DETAIL,
	PHONE_RUN_DETAIL,
	WATCH_RUN_DETAIL,
} from "./fixtures/strava-activities";

let seq = 6_200_000;
const START_AT = 1_796_058_000; // 2026-12-01 00:00 +07:00
const END_AT = 1_798_736_399; // 2026-12-31 23:59:59 +07:00
const NOW = 1_796_500_000;

async function setupUserAndEvent(opts?: {
	status?: string;
	blockedAt?: number | null;
}) {
	seq += 10;
	const user = await env.DB.prepare(
		"INSERT INTO users (strava_athlete_id, display_name, sex) VALUES (?, 'VĐV Chấm Điểm', 'M') RETURNING id",
	)
		.bind(seq + 1)
		.first<{ id: number }>();
	const admin = await env.DB.prepare(
		"INSERT INTO users (strava_athlete_id, display_name, role) VALUES (?, 'Admin Duyệt', 'admin') RETURNING id",
	)
		.bind(seq + 2)
		.first<{ id: number }>();
	const userId = user?.id ?? 0;
	const adminId = admin?.id ?? 0;

	const event = await env.DB.prepare(
		`INSERT INTO events (
		   slug, name, timezone, registration_open_at, start_at, end_at,
		   status, rules_json, published, blocked_at, blocked_reason
		 ) VALUES (?, 'Sự Kiện Test T2.7', 'Asia/Ho_Chi_Minh', ?, ?, ?, ?, ?, 1, ?, ?)
		 RETURNING id`,
	)
		.bind(
			`ev-t27-${seq}`,
			START_AT - 86400,
			START_AT,
			END_AT,
			opts?.status ?? "running",
			JSON.stringify(DEFAULT_RULES),
			opts?.blockedAt ?? null,
			opts?.blockedAt ? "Khoá tạm để kiểm tra kỹ thuật" : null,
		)
		.first<{ id: number }>();
	const eventId = event?.id ?? 0;

	const team = await env.DB.prepare(
		"INSERT INTO teams (event_id, name) VALUES (?, 'Đội Tia Chớp') RETURNING id",
	)
		.bind(eventId)
		.first<{ id: number }>();
	const teamId = team?.id ?? 0;

	await env.DB.prepare(
		"INSERT INTO event_participants (event_id, user_id, team_id, joined_at) VALUES (?, ?, ?, ?)",
	)
		.bind(eventId, userId, teamId, START_AT)
		.run();

	return { userId, adminId, eventId, teamId };
}

describe("src/scoring/evaluate-user.ts — atomic db.batch scoring (T2.7)", () => {
	it("scores user activities in a single batch, is idempotent on re-run, and records statement count for D1 write quota", async () => {
		const { userId, eventId, teamId } = await setupUserAndEvent();

		const run1 = await mapActivity(
			{ ...WATCH_RUN_DETAIL, id: seq + 101 },
			{ userId, firstSeenAt: 1796252000, now: NOW },
		);
		const run2 = await mapActivity(
			{ ...PHONE_RUN_DETAIL, id: seq + 102 },
			{ userId, firstSeenAt: 1796300000, now: NOW },
		);
		await env.DB.batch([
			prepareUpsertActivity(env.DB, run1),
			prepareUpsertActivity(env.DB, run2),
		]);

		// Lần chạy 1: 2 kết quả gộp trong 1 câu INSERT đa dòng + 1 câu DELETE dọn rác + 1 câu UPSERT stats = đúng 3 câu lệnh!
		const first = await evaluateUser(env.DB, eventId, userId, NOW);
		expect(first.skipped).toBeNull();
		expect(first.batchStatements).toBe(3);

		// Lần chạy 2 cùng thời điểm: hoàn toàn không đổi dữ liệu (idempotent)
		const second = await evaluateUser(env.DB, eventId, userId, NOW);
		expect(second.batchStatements).toBe(3);

		// Review P1: chấm lại không đổi gì → không ghi lại activity_results (D1 tính quota theo dòng ghi)
		expect(first.rowsWritten).toBeGreaterThan(second.rowsWritten);
		const third = await evaluateUser(env.DB, eventId, userId, NOW + 100);
		const { results: evaluatedAts } = await env.DB.prepare(
			"SELECT evaluated_at FROM activity_results WHERE event_id = ? AND user_id = ?",
		)
			.bind(eventId, userId)
			.all<{ evaluated_at: number }>();
		expect(evaluatedAts.map((r) => r.evaluated_at)).toEqual([NOW, NOW]);
		expect(third.rowsWritten).toBe(second.rowsWritten);

		const { results: savedResults } = await env.DB.prepare(
			`SELECT activity_id, auto_status, final_status, risk_score, counted_km, points_km
			 FROM activity_results
			 WHERE event_id = ? AND user_id = ?
			 ORDER BY activity_id ASC`,
		)
			.bind(eventId, userId)
			.all<{
				activity_id: number;
				auto_status: string;
				final_status: string;
				risk_score: number;
				counted_km: number;
				points_km: number;
			}>();

		expect(savedResults).toEqual([
			{
				activity_id: seq + 101,
				auto_status: "valid",
				final_status: "valid",
				risk_score: 0,
				counted_km: expect.closeTo(5.2406, 6),
				points_km: expect.closeTo(5.2406, 6),
			},
			{
				activity_id: seq + 102,
				auto_status: "valid",
				final_status: "valid",
				risk_score: 0,
				counted_km: expect.closeTo(6.012, 6),
				points_km: expect.closeTo(6.012, 6),
			},
		]);

		const stats = await env.DB.prepare(
			"SELECT team_id, total_km, points_km, valid_days, valid_activities, finished, blocked FROM user_event_stats WHERE event_id = ? AND user_id = ?",
		)
			.bind(eventId, userId)
			.first<{
				team_id: number;
				total_km: number;
				points_km: number;
				valid_days: number;
				valid_activities: number;
				finished: number;
				blocked: number;
			}>();

		expect(stats).toEqual({
			team_id: teamId,
			total_km: expect.closeTo(5.2406 + 6.012, 6),
			points_km: expect.closeTo(5.2406 + 6.012, 6),
			valid_days: 1, // cả 2 hoạt động đều rơi vào ngày 2026-12-03 theo giờ VN
			valid_activities: 2,
			finished: 0,
			blocked: 0,
		});
	});

	it("BR-14: preserves admin override columns (override_status/reason/by/at) across re-evaluations and cleans up soft-deleted activities", async () => {
		const { userId, adminId, eventId } = await setupUserAndEvent();
		const manualActId = seq + 201;
		const watchActId = seq + 202;

		const manualAct = await mapActivity(
			{ ...MANUAL_RUN_DETAIL, id: manualActId },
			{ userId, firstSeenAt: 1796400000, now: NOW },
		);
		const watchAct = await mapActivity(
			{ ...WATCH_RUN_DETAIL, id: watchActId },
			{ userId, firstSeenAt: 1796252000, now: NOW },
		);
		await env.DB.batch([
			prepareUpsertActivity(env.DB, manualAct),
			prepareUpsertActivity(env.DB, watchAct),
		]);

		// Ban đầu manualAct bị rejected, chỉ watchAct được tính (5.2406 km)
		await evaluateUser(env.DB, eventId, userId, NOW);

		// Admin ghi đè manualAct → valid trong D1
		await env.DB.prepare(
			`UPDATE activity_results
			 SET override_status = 'valid',
			     override_reason = 'Chứng minh bằng tệp gốc Garmin bị lỗi đồng bộ',
			     override_by = ?,
			     override_at = ?
			 WHERE event_id = ? AND activity_id = ?`,
		)
			.bind(adminId, NOW + 10, eventId, manualActId)
			.run();

		// Xoá mềm watchAct rồi chấm lại: manualAct phải giữ nguyên override_* và được tính 5 km, watchAct bị xoá khỏi activity_results!
		await env.DB.batch([prepareSoftDelete(env.DB, watchActId, NOW + 20)]);
		await evaluateUser(env.DB, eventId, userId, NOW + 30);

		const { results: rows } = await env.DB.prepare(
			`SELECT activity_id, auto_status, final_status, override_status, override_reason, override_by, override_at, counted_km, reasons_json
			 FROM activity_results
			 WHERE event_id = ? AND user_id = ?`,
		)
			.bind(eventId, userId)
			.all<{
				activity_id: number;
				auto_status: string;
				final_status: string;
				override_status: string | null;
				override_reason: string | null;
				override_by: number | null;
				override_at: number | null;
				counted_km: number;
				reasons_json: string;
			}>();

		expect(rows).toEqual([
			{
				activity_id: manualActId,
				auto_status: "rejected",
				final_status: "valid",
				override_status: "valid",
				override_reason: "Chứng minh bằng tệp gốc Garmin bị lỗi đồng bộ",
				override_by: adminId,
				override_at: NOW + 10,
				counted_km: 5,
				reasons_json: JSON.stringify(["MANUAL", "NO_GPS", "OVERRIDE"]),
			},
		]);

		const stats = await env.DB.prepare(
			"SELECT total_km, valid_activities FROM user_event_stats WHERE event_id = ? AND user_id = ?",
		)
			.bind(eventId, userId)
			.first<{ total_km: number; valid_activities: number }>();
		expect(stats).toEqual({ total_km: 5, valid_activities: 1 });
	});

	it("Case 15: deletes activity_results and user_event_stats when user is no longer an event participant", async () => {
		const { userId, eventId } = await setupUserAndEvent();
		const run = await mapActivity(
			{ ...WATCH_RUN_DETAIL, id: seq + 301 },
			{ userId, firstSeenAt: 1796252000, now: NOW },
		);
		await env.DB.batch([prepareUpsertActivity(env.DB, run)]);
		await evaluateUser(env.DB, eventId, userId, NOW);

		// Rời sự kiện
		await env.DB.prepare(
			"DELETE FROM event_participants WHERE event_id = ? AND user_id = ?",
		)
			.bind(eventId, userId)
			.run();

		const out = await evaluateUser(env.DB, eventId, userId, NOW + 60);
		expect(out.batchStatements).toBe(2);
		expect(out.output).toEqual({ results: [], stats: null });

		const remResults = await env.DB.prepare(
			"SELECT COUNT(*) AS cnt FROM activity_results WHERE event_id = ? AND user_id = ?",
		)
			.bind(eventId, userId)
			.first<{ cnt: number }>();
		const remStats = await env.DB.prepare(
			"SELECT COUNT(*) AS cnt FROM user_event_stats WHERE event_id = ? AND user_id = ?",
		)
			.bind(eventId, userId)
			.first<{ cnt: number }>();

		expect(remResults?.cnt).toBe(0);
		expect(remStats?.cnt).toBe(0);
	});

	it("rolls back the entire db.batch atomically when the final statement fails (no half-written activity_results)", async () => {
		const { userId, eventId } = await setupUserAndEvent();
		const actId = seq + 401;
		const run = await mapActivity(
			{ ...WATCH_RUN_DETAIL, id: actId },
			{ userId, firstSeenAt: 1796252000, now: NOW },
		);
		await env.DB.batch([prepareUpsertActivity(env.DB, run)]);

		// Gài trigger lỗi trên câu lệnh cuối cùng của batch (INSERT INTO user_event_stats cho eventId này)
		await env.DB.prepare(
			`CREATE TRIGGER trg_test_fail_stats_once
			 BEFORE INSERT ON user_event_stats
			 WHEN NEW.event_id = ${eventId}
			 BEGIN
			   SELECT RAISE(ABORT, 'simulated mid-batch failure on user_event_stats');
			 END`,
		).run();

		try {
			await expect(evaluateUser(env.DB, eventId, userId, NOW)).rejects.toThrow(
				/simulated mid-batch failure/,
			);

			// Câu lệnh đầu tiên trong batch (INSERT INTO activity_results) PHẢI được rollback hoàn toàn
			const leakedResults = await env.DB.prepare(
				"SELECT COUNT(*) AS cnt FROM activity_results WHERE event_id = ? AND user_id = ?",
			)
				.bind(eventId, userId)
				.first<{ cnt: number }>();
			expect(leakedResults?.cnt).toBe(0);
		} finally {
			await env.DB.prepare(
				"DROP TRIGGER IF EXISTS trg_test_fail_stats_once",
			).run();
		}
	});

	it("BR-15 & BR-22: skips finalized and blocked events in both evaluateUser and evaluateUserAllEvents while evaluating running/upcoming/grace", async () => {
		const { userId, eventId: runningEventId } = await setupUserAndEvent({
			status: "running",
		});

		// Tạo thêm 1 sự kiện upcoming, 1 sự kiện finalized (đã có sẵn stats chốt), và 1 sự kiện đang khoá (blocked_at != null)
		const [upcomingEv, finalizedEv, blockedEv] = await env.DB.batch<{
			id: number;
		}>([
			env.DB.prepare(
				`INSERT INTO events (slug, name, timezone, registration_open_at, start_at, end_at, status, rules_json, published)
				 VALUES (?, 'Upcoming Ev', 'Asia/Ho_Chi_Minh', ?, ?, ?, 'upcoming', ?, 1) RETURNING id`,
			).bind(
				`ev-up-${seq}`,
				START_AT - 86400,
				START_AT,
				END_AT,
				JSON.stringify(DEFAULT_RULES),
			),
			env.DB.prepare(
				`INSERT INTO events (slug, name, timezone, registration_open_at, start_at, end_at, status, rules_json, published, finalized_at)
				 VALUES (?, 'Finalized Ev', 'Asia/Ho_Chi_Minh', ?, ?, ?, 'finalized', ?, 1, ?) RETURNING id`,
			).bind(
				`ev-fin-${seq}`,
				START_AT - 86400,
				START_AT,
				END_AT,
				JSON.stringify(DEFAULT_RULES),
				NOW - 100,
			),
			env.DB.prepare(
				`INSERT INTO events (slug, name, timezone, registration_open_at, start_at, end_at, status, rules_json, published, blocked_at, blocked_reason)
				 VALUES (?, 'Blocked Ev', 'Asia/Ho_Chi_Minh', ?, ?, ?, 'running', ?, 1, ?, 'Tạm khoá đối soát') RETURNING id`,
			).bind(
				`ev-blk-${seq}`,
				START_AT - 86400,
				START_AT,
				END_AT,
				JSON.stringify(DEFAULT_RULES),
				NOW - 50,
			),
		]);
		const upcomingId = upcomingEv?.results[0]?.id ?? 0;
		const finalizedId = finalizedEv?.results[0]?.id ?? 0;
		const blockedId = blockedEv?.results[0]?.id ?? 0;

		await env.DB.batch([
			env.DB.prepare(
				"INSERT INTO event_participants (event_id, user_id, joined_at) VALUES (?, ?, ?)",
			).bind(upcomingId, userId, START_AT),
			env.DB.prepare(
				"INSERT INTO event_participants (event_id, user_id, joined_at) VALUES (?, ?, ?)",
			).bind(finalizedId, userId, START_AT),
			env.DB.prepare(
				"INSERT INTO event_participants (event_id, user_id, joined_at) VALUES (?, ?, ?)",
			).bind(blockedId, userId, START_AT),
			// Ghi sẵn kết quả đóng băng (frozen) = 42 km trong sự kiện đã chốt
			env.DB.prepare(
				`INSERT INTO user_event_stats (event_id, user_id, total_km, points_km, valid_days, valid_activities, finished, blocked, updated_at)
				 VALUES (?, ?, 42, 42, 5, 5, 0, 0, ?)`,
			).bind(finalizedId, userId, NOW - 100),
		]);

		// Thêm hoạt động mới 5.24 km
		const newRun = await mapActivity(
			{ ...WATCH_RUN_DETAIL, id: seq + 501 },
			{ userId, firstSeenAt: 1796252000, now: NOW },
		);
		await env.DB.batch([prepareUpsertActivity(env.DB, newRun)]);

		// Gọi trực tiếp evaluateUser lên sự kiện đã chốt → skipped = "finalized", không ghi câu SQL nào
		const directFinalized = await evaluateUser(
			env.DB,
			finalizedId,
			userId,
			NOW,
		);
		expect(directFinalized.skipped).toBe("finalized");
		expect(directFinalized.batchStatements).toBe(0);

		// Gọi evaluateUserAllEvents → chỉ chấm running + upcoming, bỏ qua finalized và blocked
		const allRes = await evaluateUserAllEvents(env.DB, userId, NOW);
		expect(allRes.evaluatedEventIds).toEqual(
			[runningEventId, upcomingId].sort((a, b) => a - b),
		);

		// Sự kiện đã chốt vẫn giữ nguyên 42 km đóng băng
		const frozenStats = await env.DB.prepare(
			"SELECT total_km, updated_at FROM user_event_stats WHERE event_id = ? AND user_id = ?",
		)
			.bind(finalizedId, userId)
			.first<{ total_km: number; updated_at: number }>();
		expect(frozenStats).toEqual({
			total_km: 42,
			updated_at: NOW - 100,
		});
	});
});
