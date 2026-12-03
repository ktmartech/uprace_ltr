import { env } from "cloudflare:test";
import { DEFAULT_RULES, type Rules } from "@shared/rules";
import { describe, expect, it } from "vitest";
import {
	prepareRecordChanges,
	prepareUpdateActivityStreams,
	prepareUpsertActivity,
} from "../src/activities/repo";
import { evaluateUser } from "../src/scoring/evaluate-user";
import { mapActivity } from "../src/strava/mapper";
import {
	PHONE_RUN_DETAIL,
	WATCH_RUN_DETAIL,
} from "./fixtures/strava-activities";

let seq = 7_400_000;
const START_AT = 1_796_058_000; // 2026-12-01 00:00 +07:00
const END_AT = 1_798_736_399; // 2026-12-31 23:59:59 +07:00
const DAY_S = 86_400;
const NOW = 1_796_500_000;

async function setupSuspicionFixture(opts?: {
	actionOnSuspect?: Rules["suspicion"]["action_on_suspect"];
}) {
	seq += 20;
	const rules: Rules = {
		...structuredClone(DEFAULT_RULES),
		suspicion: {
			...DEFAULT_RULES.suspicion,
			action_on_suspect: opts?.actionOnSuspect ?? "flag_only",
		},
	};

	const [uMain, uPeer, uAdmin] = await env.DB.batch<{ id: number }>([
		env.DB.prepare(
			"INSERT INTO users (strava_athlete_id, display_name, sex) VALUES (?, 'VĐV Giám Sát', 'M') RETURNING id",
		).bind(seq + 1),
		env.DB.prepare(
			"INSERT INTO users (strava_athlete_id, display_name, sex) VALUES (?, 'VĐV Khác', 'F') RETURNING id",
		).bind(seq + 2),
		env.DB.prepare(
			"INSERT INTO users (strava_athlete_id, display_name, role) VALUES (?, 'BTC Admin', 'admin') RETURNING id",
		).bind(seq + 3),
	]);

	const userId = uMain?.results[0]?.id ?? 0;
	const peerId = uPeer?.results[0]?.id ?? 0;
	const adminId = uAdmin?.results[0]?.id ?? 0;

	const event = await env.DB.prepare(
		`INSERT INTO events (
		   slug, name, timezone, registration_open_at, start_at, end_at,
		   status, rules_json, published
		 ) VALUES (?, 'Giải Pilot T4.7', 'Asia/Ho_Chi_Minh', ?, ?, ?, 'running', ?, 1)
		 RETURNING id`,
	)
		.bind(
			`ev-t47-${seq}`,
			START_AT - DAY_S,
			START_AT,
			END_AT,
			JSON.stringify(rules),
		)
		.first<{ id: number }>();
	const eventId = event?.id ?? 0;

	await env.DB.batch([
		env.DB.prepare(
			"INSERT INTO event_participants (event_id, user_id, joined_at) VALUES (?, ?, ?)",
		).bind(eventId, userId, START_AT),
		env.DB.prepare(
			"INSERT INTO event_participants (event_id, user_id, joined_at) VALUES (?, ?, ?)",
		).bind(eventId, peerId, START_AT),
	]);

	return { userId, peerId, adminId, eventId };
}

describe("T4.7 — Tích hợp evaluateUser + user_suspicion + auto_flag trên D1 (docs/10, docs/20 T4.7)", () => {
	it("Ghi user_suspicion + audit_logs(auto_flag) nguyên tử trong cùng db.batch khi leo thang ok → watch → suspect, và 0 ghi khi chấm lại không đổi", async () => {
		const { userId, peerId, eventId } = await setupSuspicionFixture();

		// 1. Peer đã chạy trước với stream_hash 'copied_route_t47'
		const peerActId = seq + 101;
		const peerRow = await mapActivity(
			{
				...WATCH_RUN_DETAIL,
				id: peerActId,
				start_date: "2026-12-02T22:00:00Z",
			},
			{ userId: peerId, firstSeenAt: START_AT + DAY_S, now: NOW },
		);
		await env.DB.batch([
			prepareUpsertActivity(env.DB, peerRow),
			prepareUpdateActivityStreams(env.DB, {
				activityId: peerActId,
				userId: peerId,
				streamHash: "copied_route_t47",
				metricsJson: null,
				hrCoverage: 0.95,
				hrSpeedCorr: 0.7,
				hrWarmupRise: 20,
				streamsCheckedAt: NOW - 3600,
			}),
		]);

		// 2. VĐV chính sao chép tuyến đường (+50 điểm -> mức 'watch')
		const copiedActId = seq + 102;
		const copiedRow = await mapActivity(
			{ ...WATCH_RUN_DETAIL, id: copiedActId },
			{ userId, firstSeenAt: NOW - 1800, now: NOW },
		);
		await env.DB.batch([
			prepareUpsertActivity(env.DB, copiedRow),
			prepareUpdateActivityStreams(env.DB, {
				activityId: copiedActId,
				userId,
				streamHash: "copied_route_t47",
				metricsJson: null,
				hrCoverage: 0.95,
				hrSpeedCorr: 0.7,
				hrWarmupRise: 20,
				streamsCheckedAt: NOW - 1800,
			}),
		]);

		const watchRun = await evaluateUser(env.DB, eventId, userId, NOW);
		expect(watchRun.skipped).toBeNull();

		const watchRow = await env.DB.prepare(
			"SELECT score, level, review_status, first_flagged_at, last_level_change_at, updated_at FROM user_suspicion WHERE event_id = ? AND user_id = ?",
		)
			.bind(eventId, userId)
			.first<{
				score: number;
				level: string;
				review_status: string;
				first_flagged_at: number | null;
				last_level_change_at: number | null;
				updated_at: number;
			}>();

		expect(watchRow).toEqual({
			score: 50,
			level: "watch",
			review_status: "open",
			first_flagged_at: null,
			last_level_change_at: NOW,
			updated_at: NOW,
		});

		// Ở mức 'watch' chưa phát sinh auto_flag
		const auditAtWatch = await env.DB.prepare(
			"SELECT COUNT(*) AS cnt FROM audit_logs WHERE event_id = ? AND action = 'auto_flag'",
		)
			.bind(eventId)
			.first<{ cnt: number }>();
		expect(auditAtWatch?.cnt).toBe(0);

		// Chấm lại không đổi gì -> 0 dòng ghi user_suspicion (updated_at giữ nguyên NOW, không có statement user_suspicion thừa)
		const rerunUnchanged = await evaluateUser(
			env.DB,
			eventId,
			userId,
			NOW + 120,
		);
		expect(rerunUnchanged.batchStatements).toBe(3);
		expect(rerunUnchanged.rowsWritten).toBe(0);

		const watchRowAfterRerun = await env.DB.prepare(
			"SELECT updated_at FROM user_suspicion WHERE event_id = ? AND user_id = ?",
		)
			.bind(eventId, userId)
			.first<{ updated_at: number }>();
		expect(watchRowAfterRerun?.updated_at).toBe(NOW);

		// 3. Thêm hoạt động đổi môn Ride -> Run (RETYPED +40 => tổng 90 >= 60 -> leo từ 'watch' lên 'suspect')
		const retypedActId = seq + 103;
		const retypedRow = await mapActivity(
			{
				...PHONE_RUN_DETAIL,
				id: retypedActId,
				start_date: "2026-12-04T00:00:00Z",
			},
			{ userId, firstSeenAt: NOW + 500, now: NOW + 600 },
		);
		await env.DB.batch([
			prepareUpsertActivity(env.DB, retypedRow),
			...prepareRecordChanges(env.DB, [
				{
					activity_id: retypedActId,
					field: "sport_type",
					old_value: "Ride",
					new_value: "Run",
					changed_at: NOW + 550,
				},
			]),
		]);

		const suspectTime = NOW + 600;
		await evaluateUser(env.DB, eventId, userId, suspectTime);

		const suspectRow = await env.DB.prepare(
			"SELECT score, level, reasons_json, first_flagged_at, last_level_change_at FROM user_suspicion WHERE event_id = ? AND user_id = ?",
		)
			.bind(eventId, userId)
			.first<{
				score: number;
				level: string;
				reasons_json: string;
				first_flagged_at: number | null;
				last_level_change_at: number | null;
			}>();

		expect(suspectRow).toMatchObject({
			score: 90,
			level: "suspect",
			first_flagged_at: suspectTime,
			last_level_change_at: suspectTime,
		});
		expect(JSON.parse(suspectRow?.reasons_json ?? "[]")).toEqual([
			{ code: "COPIED_ROUTE", points: 50, activity_id: copiedActId },
			{ code: "RETYPED", points: 40, activity_id: retypedActId },
		]);

		// Có đúng 1 audit auto_flag (actor_role = 'system', reason = null, payload ghi prev_level = 'watch' & score = 90)
		const audits = await env.DB.prepare(
			`SELECT actor_user_id, actor_role, action, target_type, target_id, reason, result, payload_json, created_at
			 FROM audit_logs
			 WHERE event_id = ? AND action = 'auto_flag'`,
		)
			.bind(eventId)
			.all<{
				actor_user_id: number | null;
				actor_role: string;
				action: string;
				target_type: string;
				target_id: string;
				reason: string | null;
				result: string;
				payload_json: string;
				created_at: number;
			}>();

		expect(audits.results).toEqual([
			{
				actor_user_id: null,
				actor_role: "system",
				action: "auto_flag",
				target_type: "user",
				target_id: String(userId),
				reason: null,
				result: "suspect",
				payload_json: JSON.stringify({ prev_level: "watch", score: 90 }),
				created_at: suspectTime,
			},
		]);

		// Chấm lại khi đang ở 'suspect' -> KHÔNG ghi trùng auto_flag lần 2 và 0 dòng ghi D1
		const rerunSuspect = await evaluateUser(
			env.DB,
			eventId,
			userId,
			suspectTime + 300,
		);
		expect(rerunSuspect.rowsWritten).toBe(0);

		const auditCountAfterRerun = await env.DB.prepare(
			"SELECT COUNT(*) AS cnt FROM audit_logs WHERE event_id = ? AND action = 'auto_flag'",
		)
			.bind(eventId)
			.first<{ cnt: number }>();
		expect(auditCountAfterRerun?.cnt).toBe(1);
	});

	it("BR-17 (Bất biến 6) & hold_new + dọn dẹp rời giải: Điểm = 100 vẫn KHÔNG tạo user_blocks; hold_new chỉ giữ bài mới sau first_flagged_at", async () => {
		const { userId, peerId, adminId, eventId } = await setupSuspicionFixture({
			actionOnSuspect: "hold_new",
		});

		// Bài chạy hợp lệ cũ (tuyến đường riêng biệt, không trùng peer) trước khi bị gắn cờ suspect
		const oldCleanActId = seq + 201;
		const oldCleanRow = await mapActivity(
			{
				...WATCH_RUN_DETAIL,
				id: oldCleanActId,
				start_date: "2026-12-02T00:00:00Z",
				map: {
					...WATCH_RUN_DETAIL.map,
					summary_polyline: "unique_clean_route_for_old_act_201",
				},
			},
			{ userId, firstSeenAt: START_AT + DAY_S + 3600, now: NOW },
		);

		// Peer route để kích hoạt COPIED_ROUTE (+50)
		const peerActId = seq + 202;
		const peerRow = await mapActivity(
			{
				...WATCH_RUN_DETAIL,
				id: peerActId,
				start_date: "2026-12-02T05:00:00Z",
			},
			{ userId: peerId, firstSeenAt: START_AT + DAY_S + 7200, now: NOW },
		);

		// Bài vi phạm chồng COPIED_ROUTE (+50) + RETYPED (+40) + SPEED_IMPOSSIBLE (+30) => trần 100 điểm
		const extremeCheatActId = seq + 203;
		const extremeCheatRow = await mapActivity(
			{
				...PHONE_RUN_DETAIL,
				id: extremeCheatActId,
				start_date: "2026-12-03T01:00:00Z",
			},
			{ userId, firstSeenAt: NOW - 600, now: NOW },
		);

		await env.DB.batch([
			prepareUpsertActivity(env.DB, oldCleanRow),
			prepareUpsertActivity(env.DB, peerRow),
			prepareUpdateActivityStreams(env.DB, {
				activityId: peerActId,
				userId: peerId,
				streamHash: "peer_extreme_hash",
				metricsJson: null,
				hrCoverage: 0.9,
				hrSpeedCorr: 0.7,
				hrWarmupRise: 20,
				streamsCheckedAt: NOW - 1000,
			}),
			prepareUpsertActivity(env.DB, extremeCheatRow),
			prepareUpdateActivityStreams(env.DB, {
				activityId: extremeCheatActId,
				userId,
				streamHash: `speed_${extremeCheatActId}`,
				metricsJson: JSON.stringify({ peak_speed_60s: 9 }), // > 8 m/s -> SPEED_IMPOSSIBLE (+30)
				hrCoverage: 0.9,
				hrSpeedCorr: 0.7,
				hrWarmupRise: 20,
				streamsCheckedAt: NOW - 500,
			}),
			prepareUpdateActivityStreams(env.DB, {
				activityId: extremeCheatActId,
				userId,
				streamHash: "peer_extreme_hash",
				metricsJson: null,
				hrCoverage: 0.9,
				hrSpeedCorr: 0.7,
				hrWarmupRise: 20,
				streamsCheckedAt: NOW - 600,
			}),
			...prepareRecordChanges(env.DB, [
				{
					activity_id: extremeCheatActId,
					field: "sport_type",
					old_value: "EBikeRide",
					new_value: "Run",
					changed_at: NOW - 500,
				},
			]),
		]);

		// Lượt 1 tại thời điểm NOW: user đạt 100 điểm ('suspect'), first_flagged_at = NOW; bài cũ giữ nguyên 'valid'
		await evaluateUser(env.DB, eventId, userId, NOW);

		// BR-17: Tuyệt đối KHÔNG có bản ghi chặn tự động nào trong user_blocks và user_event_stats.blocked = 0
		const blocksCount = await env.DB.prepare(
			"SELECT COUNT(*) AS cnt FROM user_blocks WHERE user_id = ?",
		)
			.bind(userId)
			.first<{ cnt: number }>();
		expect(blocksCount?.cnt).toBe(0);

		const statsAfterFlag = await env.DB.prepare(
			"SELECT total_km, blocked FROM user_event_stats WHERE event_id = ? AND user_id = ?",
		)
			.bind(eventId, userId)
			.first<{ total_km: number; blocked: number }>();
		expect(statsAfterFlag).toEqual({
			total_km: expect.closeTo(5.2406, 4),
			blocked: 0,
		});

		// Lượt 2: Đồng bộ thêm 1 bài chạy hợp lệ MỚI (first_seen_at > first_flagged_at = NOW)
		const newCleanActId = seq + 204;
		const newCleanRow = await mapActivity(
			{
				...PHONE_RUN_DETAIL,
				id: newCleanActId,
				start_date: "2026-12-05T01:00:00Z",
			},
			{ userId, firstSeenAt: NOW + 1800, now: NOW + 2000 },
		);
		await env.DB.batch([prepareUpsertActivity(env.DB, newCleanRow)]);
		await evaluateUser(env.DB, eventId, userId, NOW + 2000);

		const heldRow = await env.DB.prepare(
			"SELECT auto_status, final_status, reasons_json, counted_km FROM activity_results WHERE event_id = ? AND activity_id = ?",
		)
			.bind(eventId, newCleanActId)
			.first<{
				auto_status: string;
				final_status: string;
				reasons_json: string;
				counted_km: number;
			}>();

		expect(heldRow).toEqual({
			auto_status: "review",
			final_status: "review",
			reasons_json: JSON.stringify(["HELD_SUSPECT"]),
			counted_km: 0,
		});

		// Bài cũ (oldCleanActId) vẫn giữ nguyên 'valid', không bị ảnh hưởng hồi tố
		const oldRow = await env.DB.prepare(
			"SELECT final_status, counted_km FROM activity_results WHERE event_id = ? AND activity_id = ?",
		)
			.bind(eventId, oldCleanActId)
			.first<{ final_status: string; counted_km: number }>();
		expect(oldRow).toEqual({
			final_status: "valid",
			counted_km: expect.closeTo(5.2406, 4),
		});

		// Admin duyệt 'valid' cho bài bị nghi ngờ (extremeCheatActId) -> điểm nghi vấn về 0 ('ok'), bài mới tự hết bị giữ!
		await env.DB.prepare(
			`UPDATE activity_results
			 SET override_status = 'valid',
			     override_reason = 'Xác minh dữ liệu gốc hợp lệ',
			     override_by = ?,
			     override_at = ?
			 WHERE event_id = ? AND activity_id = ?`,
		)
			.bind(adminId, NOW + 2500, eventId, extremeCheatActId)
			.run();

		await evaluateUser(env.DB, eventId, userId, NOW + 2600);

		const clearedByOverride = await env.DB.prepare(
			"SELECT score, level FROM user_suspicion WHERE event_id = ? AND user_id = ?",
		)
			.bind(eventId, userId)
			.first<{ score: number; level: string }>();
		expect(clearedByOverride).toEqual({ score: 0, level: "ok" });

		const releasedNewRow = await env.DB.prepare(
			"SELECT auto_status, final_status FROM activity_results WHERE event_id = ? AND activity_id = ?",
		)
			.bind(eventId, newCleanActId)
			.first<{ auto_status: string; final_status: string }>();
		expect(releasedNewRow).toEqual({
			auto_status: "valid",
			final_status: "valid",
		});

		// Khi VĐV rời khỏi event_participants -> xoá sạch luôn user_suspicion trong deleteBatch
		await env.DB.prepare(
			"DELETE FROM event_participants WHERE event_id = ? AND user_id = ?",
		)
			.bind(eventId, userId)
			.run();
		await evaluateUser(env.DB, eventId, userId, NOW + 3000);

		const remainingSuspicion = await env.DB.prepare(
			"SELECT COUNT(*) AS cnt FROM user_suspicion WHERE event_id = ? AND user_id = ?",
		)
			.bind(eventId, userId)
			.first<{ cnt: number }>();
		expect(remainingSuspicion?.cnt).toBe(0);
	});

	it("Ca 14 (D1): Giữ review_status = 'cleared' khi pattern đã clear còn hạn 14 ngày; tự mở lại 'open' khi có pattern mới đẩy lên 'suspect'", async () => {
		const { userId, peerId, adminId, eventId } = await setupSuspicionFixture();

		const peerActId = seq + 301;
		const copiedActId = seq + 302;
		const peerRow = await mapActivity(
			{
				...WATCH_RUN_DETAIL,
				id: peerActId,
				start_date: "2026-12-02T01:00:00Z",
			},
			{ userId: peerId, firstSeenAt: START_AT + DAY_S + 3600, now: NOW },
		);
		const copiedRow = await mapActivity(
			{
				...WATCH_RUN_DETAIL,
				id: copiedActId,
				flagged: true, // STRAVA_FLAGGED (+30) + COPIED_ROUTE (+50) = 80 -> suspect
				start_date: "2026-12-02T04:00:00Z",
			},
			{ userId, firstSeenAt: NOW, now: NOW },
		);

		await env.DB.batch([
			prepareUpsertActivity(env.DB, peerRow),
			prepareUpdateActivityStreams(env.DB, {
				activityId: peerActId,
				userId: peerId,
				streamHash: "clear_test_hash",
				metricsJson: null,
				hrCoverage: 0.9,
				hrSpeedCorr: 0.7,
				hrWarmupRise: 20,
				streamsCheckedAt: NOW,
			}),
			prepareUpsertActivity(env.DB, copiedRow),
			prepareUpdateActivityStreams(env.DB, {
				activityId: copiedActId,
				userId,
				streamHash: "clear_test_hash",
				metricsJson: null,
				hrCoverage: 0.9,
				hrSpeedCorr: 0.7,
				hrWarmupRise: 20,
				streamsCheckedAt: NOW,
			}),
		]);

		await evaluateUser(env.DB, eventId, userId, NOW);

		// Admin đánh dấu 'cleared' và miễn COPIED_ROUTE + STRAVA_FLAGGED trong 14 ngày
		const clearUntil = NOW + 14 * DAY_S;
		await env.DB.prepare(
			`UPDATE user_suspicion
			 SET review_status = 'cleared',
			     cleared_patterns_json = ?,
			     reviewed_by = ?,
			     reviewed_at = ?
			 WHERE event_id = ? AND user_id = ?`,
		)
			.bind(
				JSON.stringify({
					COPIED_ROUTE: clearUntil,
					STRAVA_FLAGGED: clearUntil,
				}),
				adminId,
				NOW + 100,
				eventId,
				userId,
			)
			.run();

		await evaluateUser(env.DB, eventId, userId, NOW + DAY_S);

		const afterClear = await env.DB.prepare(
			"SELECT score, level, review_status FROM user_suspicion WHERE event_id = ? AND user_id = ?",
		)
			.bind(eventId, userId)
			.first<{ score: number; level: string; review_status: string }>();
		expect(afterClear).toEqual({
			score: 0,
			level: "ok",
			review_status: "cleared",
		});

		// Xuất hiện pattern MỚI (RETYPED +40 & SPEED_IMPOSSIBLE +30 = 70 >= 60) khi COPIED_ROUTE vẫn đang miễn -> mở lại review_status = 'open'
		const newCheatActId = seq + 303;
		const newCheatRow = await mapActivity(
			{
				...PHONE_RUN_DETAIL,
				id: newCheatActId,
				start_date: "2026-12-05T02:00:00Z",
			},
			{ userId, firstSeenAt: NOW + 2 * DAY_S, now: NOW + 2 * DAY_S },
		);
		await env.DB.batch([
			prepareUpsertActivity(env.DB, newCheatRow),
			prepareUpdateActivityStreams(env.DB, {
				activityId: newCheatActId,
				userId,
				streamHash: `speed_${newCheatActId}`,
				metricsJson: JSON.stringify({ peak_speed_60s: 9 }), // > 8 m/s -> SPEED_IMPOSSIBLE (+30)
				hrCoverage: 0.9,
				hrSpeedCorr: 0.7,
				hrWarmupRise: 20,
				streamsCheckedAt: NOW - 500,
			}),
			...prepareRecordChanges(env.DB, [
				{
					activity_id: newCheatActId,
					field: "sport_type",
					old_value: "Ride",
					new_value: "Run",
					changed_at: NOW + 2 * DAY_S,
				},
			]),
		]);

		await evaluateUser(env.DB, eventId, userId, NOW + 2 * DAY_S);

		const reopened = await env.DB.prepare(
			"SELECT score, level, review_status FROM user_suspicion WHERE event_id = ? AND user_id = ?",
		)
			.bind(eventId, userId)
			.first<{ score: number; level: string; review_status: string }>();
		expect(reopened).toEqual({
			score: 70,
			level: "suspect",
			review_status: "open",
		});
	});
});
