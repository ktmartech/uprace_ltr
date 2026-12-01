import { env } from "cloudflare:test";
import { DEFAULT_RULES } from "@shared/rules";
import { describe, expect, it } from "vitest";
import {
	buildPeerPolylineHashQuerySql,
	buildPeerStreamHashQuerySql,
	getActivitySnapshotForDiff,
	listPeerRouteHashesForEvent,
	listUserActivitiesForEvent,
	prepareHardDeleteUserActivities,
	prepareRecordChanges,
	prepareSoftDelete,
	prepareUpsertActivity,
	SELECT_ALL_EVENT_PEER_HASHES_SQL,
	SELECT_USER_SCORING_ACTIVITIES_SQL,
} from "../src/activities/repo";
import {
	diffActivity,
	mapActivity,
	mapSummaryActivity,
} from "../src/strava/mapper";
import {
	ATHLETE_ACTIVITIES_SUMMARY_PAGE,
	RIDE_DETAIL,
	WATCH_RUN_DETAIL,
} from "./fixtures/strava-activities";

let seedSeq = 9_100_000;

async function seedUserAndEvent() {
	seedSeq += 10;
	const [u1, u2] = await env.DB.batch<{ id: number }>([
		env.DB.prepare(
			"INSERT INTO users (strava_athlete_id, display_name) VALUES (?, 'Runner A') RETURNING id",
		).bind(seedSeq + 1),
		env.DB.prepare(
			"INSERT INTO users (strava_athlete_id, display_name) VALUES (?, 'Runner B') RETURNING id",
		).bind(seedSeq + 2),
	]);
	const userA = u1?.results[0]?.id ?? 0;
	const userB = u2?.results[0]?.id ?? 0;

	const ev = await env.DB.prepare(
		`INSERT INTO events (slug, name, timezone, registration_open_at, start_at, end_at, status, rules_json, published)
		 VALUES (?, 'Test Event', 'Asia/Ho_Chi_Minh', 1795971600, 1796058000, 1798736399, 'running', ?, 1)
		 RETURNING id`,
	)
		.bind(`ev-${seedSeq}`, JSON.stringify(DEFAULT_RULES))
		.first<{ id: number }>();
	const eventId = ev?.id ?? 0;

	await env.DB.batch([
		env.DB.prepare(
			"INSERT INTO event_participants (event_id, user_id, joined_at) VALUES (?, ?, 1796058000)",
		).bind(eventId, userA),
		env.DB.prepare(
			"INSERT INTO event_participants (event_id, user_id, joined_at) VALUES (?, ?, 1796058000)",
		).bind(eventId, userB),
	]);

	return { userA, userB, eventId };
}

describe("src/activities/repo.ts — D1 upsert, soft delete, changes & index plans (T2.6)", () => {
	it("upserts twice without duplicating row, preserves smallest first_seen_at, updates fetched_at, and preserves splits_json on summary re-sync", async () => {
		const { userA } = await seedUserAndEvent();
		const activityId = 7700101;

		const initialDetail = await mapActivity(
			{ ...WATCH_RUN_DETAIL, id: activityId },
			{ userId: userA, firstSeenAt: 1796252000, now: 1796252100 },
		);
		await env.DB.batch([prepareUpsertActivity(env.DB, initialDetail)]);

		// Upsert lần 2 với first_seen_at lớn hơn (1796260000) và bản tóm tắt thiếu splits_json:
		// phải giữ first_seen_at = 1796252000, cập nhật fetched_at = 1796260500, giữ nguyên splits_json đã có.
		const laterSummary = await mapSummaryActivity(
			{ ...ATHLETE_ACTIVITIES_SUMMARY_PAGE[0], id: activityId },
			{ userId: userA, firstSeenAt: 1796260000, now: 1796260500 },
		);
		await env.DB.batch([prepareUpsertActivity(env.DB, laterSummary.row)]);

		// Upsert lần 3 với first_seen_at nhỏ hơn (vd từ backfill 1796251000) → hạ xuống 1796251000
		const earlierBackfill = await mapSummaryActivity(
			{ ...ATHLETE_ACTIVITIES_SUMMARY_PAGE[0], id: activityId },
			{ userId: userA, firstSeenAt: 1796251000, now: 1796261000 },
		);
		await env.DB.batch([prepareUpsertActivity(env.DB, earlierBackfill.row)]);

		const countRow = await env.DB.prepare(
			"SELECT COUNT(*) AS cnt FROM activities WHERE id = ?",
		)
			.bind(activityId)
			.first<{ cnt: number }>();
		expect(countRow?.cnt).toBe(1);

		const saved = await env.DB.prepare(
			"SELECT first_seen_at, fetched_at, splits_json, device_name FROM activities WHERE id = ?",
		)
			.bind(activityId)
			.first<{
				first_seen_at: number;
				fetched_at: number;
				splits_json: string | null;
				device_name: string | null;
			}>();

		expect(saved).toEqual({
			first_seen_at: 1796251000,
			fetched_at: 1796261000,
			splits_json: initialDetail.splits_json,
			device_name: "Garmin Forerunner 265",
		});
	});

	it("soft-deletes activity keeping row in D1, excludes it from scoring reads, and preserves first deleted_at", async () => {
		const { userA } = await seedUserAndEvent();
		const activityId = 7700102;

		const detail = await mapActivity(
			{ ...WATCH_RUN_DETAIL, id: activityId },
			{ userId: userA, firstSeenAt: 1796252000, now: 1796252100 },
		);
		await env.DB.batch([prepareUpsertActivity(env.DB, detail)]);

		await env.DB.batch([
			prepareSoftDelete(env.DB, activityId, 1796270000),
			prepareSoftDelete(env.DB, activityId, 1796280000),
		]);

		const rawRow = await env.DB.prepare(
			"SELECT id, deleted_at, fetched_at FROM activities WHERE id = ?",
		)
			.bind(activityId)
			.first<{ id: number; deleted_at: number | null; fetched_at: number }>();
		expect(rawRow).toEqual({
			id: activityId,
			deleted_at: 1796270000, // giữ thời điểm xoá đầu tiên
			fetched_at: 1796280000,
		});

		const liveForScoring = await listUserActivitiesForEvent(env.DB, {
			userId: userA,
			startAt: 1796058000,
			endAt: 1798736399,
		});
		expect(liveForScoring).toHaveLength(0);
	});

	it("records activity_changes in same db.batch and surfaces previous_sport_types + peer route hashes for scoring", async () => {
		const { userA, userB, eventId } = await seedUserAndEvent();
		const rideId = 7700103;
		const peerActId = 7700104;

		const initialRide = await mapActivity(
			{ ...RIDE_DETAIL, id: rideId },
			{ userId: userA, firstSeenAt: 1796500000, now: 1796500100 },
		);
		const peerRun = await mapActivity(
			{
				...WATCH_RUN_DETAIL,
				id: peerActId,
				start_date: "2026-12-05T20:00:00Z",
			},
			{ userId: userB, firstSeenAt: 1796500000, now: 1796500100 },
		);
		await env.DB.batch([
			prepareUpsertActivity(env.DB, initialRide),
			prepareUpsertActivity(env.DB, {
				...peerRun,
				stream_hash: "shared_stream_hash_xyz",
			}),
		]);

		const oldSnap = await getActivitySnapshotForDiff(env.DB, rideId);
		const editedToRun = await mapActivity(
			{ ...RIDE_DETAIL, id: rideId, sport_type: "Run", type: "Run" },
			{ userId: userA, firstSeenAt: 1796500000, now: 1796500500 },
		);
		const changes = diffActivity(oldSnap, editedToRun, 1796500500);

		await env.DB.batch([
			prepareUpsertActivity(env.DB, {
				...editedToRun,
				stream_hash: "shared_stream_hash_xyz",
				streams_checked_at: 1796500500,
			}),
			...prepareRecordChanges(env.DB, changes),
		]);

		const userActs = await listUserActivitiesForEvent(env.DB, {
			userId: userA,
			startAt: 1796058000,
			endAt: 1798736399,
		});
		expect(userActs).toHaveLength(1);
		expect(userActs[0]?.sport_type).toBe("Run");
		expect(userActs[0]?.previous_sport_types).toEqual(["Ride"]);

		const peerHashes = await listPeerRouteHashesForEvent(env.DB, {
			eventId,
			excludeUserId: userA,
			startAt: 1796058000,
			endAt: 1798736399,
			candidateStreamHashes: ["shared_stream_hash_xyz"],
			candidatePolylineHashes: [editedToRun.polyline_hash ?? ""],
		});
		expect(peerHashes).toEqual([
			{
				user_id: userB,
				activity_id: peerActId,
				start_at: peerRun.start_at,
				stream_hash: "shared_stream_hash_xyz",
				polyline_hash: peerRun.polyline_hash,
			},
		]);

		// Xoá cứng khi revoke xoá sạch hoạt động của userB
		await env.DB.batch([prepareHardDeleteUserActivities(env.DB, userB)]);
		const afterRevoke = await listPeerRouteHashesForEvent(env.DB, {
			eventId,
			excludeUserId: userA,
			startAt: 1796058000,
			endAt: 1798736399,
			candidateStreamHashes: ["shared_stream_hash_xyz"],
		});
		expect(afterRevoke).toEqual([]);
	});

	it("verifies EXPLAIN QUERY PLAN uses indexes (no table SCAN) for user window and peer hash queries", async () => {
		const explainDetails = async (sql: string, binds: unknown[]) => {
			const { results } = await env.DB.prepare(`EXPLAIN QUERY PLAN ${sql}`)
				.bind(...binds)
				.all<{ detail: string }>();
			return results.map((r) => r.detail).join(" | ");
		};

		const userPlan = await explainDetails(
			SELECT_USER_SCORING_ACTIVITIES_SQL,
			[1, 1796058000, 1798736399],
		);
		expect(userPlan).toContain("idx_activities_user_start");
		expect(userPlan).not.toMatch(/\bSCAN\b/);

		const streamPlan = await explainDetails(buildPeerStreamHashQuerySql(2), [
			1,
			1,
			1796058000,
			1798736399,
			"hash_1",
			"hash_2",
		]);
		expect(streamPlan).toContain("idx_activities_stream_hash");
		expect(streamPlan).not.toMatch(/\bSCAN\b/);

		const polyPlan = await explainDetails(buildPeerPolylineHashQuerySql(2), [
			1,
			1,
			1796058000,
			1798736399,
			"poly_1",
			"poly_2",
		]);
		expect(polyPlan).toContain("idx_activities_polyline_hash");
		expect(polyPlan).not.toMatch(/\bSCAN\b/);

		const allEventPeerPlan = await explainDetails(
			SELECT_ALL_EVENT_PEER_HASHES_SQL,
			[1, 1, 1796058000, 1798736399],
		);
		expect(allEventPeerPlan).toContain("idx_activities_user_start");
		expect(allEventPeerPlan).not.toMatch(/\bSCAN\b/);
	});
});
