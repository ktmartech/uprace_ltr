import {
	createExecutionContext,
	createScheduledController,
	env,
	waitOnExecutionContext,
} from "cloudflare:test";
import { DEFAULT_RULES } from "@shared/rules";
import { beforeEach, describe, expect, it } from "vitest";
import {
	CRON_EVERY_5_MIN,
	CRON_NIGHTLY_VN,
	createScheduledHandler,
	runCronSchedule,
	WEBHOOK_RETENTION_SECONDS,
} from "../src/cron";
import { resetEnvValidationCacheForTests } from "../src/env";
import worker, { scheduled as workerScheduled } from "../src/index";
import { enqueueUserBackfill } from "../src/strava/backfill";
import { StravaClient } from "../src/strava/client";
import { WATCH_RUN_DETAIL } from "./fixtures/strava-activities";

const START_AT = 1_796_058_000; // 2026-12-01 00:00 +07:00
const END_AT = 1_798_736_399; // 2026-12-31 23:59:59 +07:00
const NOW = 1_796_600_000;

let seq = 10_200_000;

async function seedRunnerAndEvent(
	eventStatus: "running" | "grace" | "finalized" = "running",
) {
	seq += 50;
	const athleteId = seq + 1;

	const user = await env.DB.prepare(
		"INSERT INTO users (strava_athlete_id, display_name, sex, status, consent_at) VALUES (?1, 'VĐV Cron', 'M', 'active', ?2) RETURNING id",
	)
		.bind(athleteId, START_AT)
		.first<{ id: number }>();
	const userId = user?.id ?? 0;

	const client = new StravaClient({
		db: env.DB,
		clientId: env.STRAVA_CLIENT_ID,
		clientSecret: env.STRAVA_CLIENT_SECRET,
		tokenEncKey: env.TOKEN_ENC_KEY,
		now: () => NOW,
	});
	await client.storeTokens(userId, {
		access_token: `tok-cron-${athleteId}`,
		refresh_token: `ref-cron-${athleteId}`,
		expires_at: NOW + 7200,
		scope: "read,activity:read_all",
	});

	const event = await env.DB.prepare(
		`INSERT INTO events (
		   slug, name, timezone, registration_open_at, start_at, end_at,
		   status, rules_json, published, finalized_at
		 ) VALUES (?1, 'Giải Cron T2.12', 'Asia/Ho_Chi_Minh', ?2, ?3, ?4, ?5, ?6, 1, ?7)
		 RETURNING id`,
	)
		.bind(
			`ev-cron-${seq}`,
			START_AT - 86_400,
			START_AT,
			END_AT,
			eventStatus,
			JSON.stringify(DEFAULT_RULES),
			eventStatus === "finalized" ? NOW - 100 : null,
		)
		.first<{ id: number }>();
	const eventId = event?.id ?? 0;

	await env.DB.prepare(
		"INSERT INTO event_participants (event_id, user_id, team_id, joined_at) VALUES (?1, ?2, NULL, ?3)",
	)
		.bind(eventId, userId, START_AT)
		.run();

	return { userId, athleteId, eventId };
}

describe("T2.12 — Cron Triggers: */5 retry/backfill & 0 17 * * * nightly rescore", () => {
	beforeEach(async () => {
		resetEnvValidationCacheForTests();
		await env.DB.batch([
			env.DB.prepare("DELETE FROM webhook_events"),
			env.DB.prepare("DELETE FROM backfill_jobs"),
		]);
	});

	it("1) */5 * * * *: retries failed/pending webhook_events oldest-first (batch <= 20), skips attempts >= 5, and resumes pending backfill", async () => {
		const { userId, athleteId, eventId } = await seedRunnerAndEvent("running");
		const actOlderFailedId = seq + 101;
		const actNewerPendingId = seq + 102;
		const actExhaustedId = seq + 103;
		const actAttempt4FailsId = seq + 104;

		await env.DB.batch([
			// Bản ghi failed cũ hơn (attempts = 2 < 5) -> phải xử lý TRƯỚC
			env.DB.prepare(
				`INSERT INTO webhook_events (
				   object_type, object_id, aspect_type, owner_id, event_time, status, attempts, last_error, received_at
				 ) VALUES ('activity', ?1, 'create', ?2, ?3, 'failed', 2, 'STRAVA_HTTP_503', ?4)`,
			).bind(actOlderFailedId, athleteId, NOW - 500, NOW - 500),
			// Bản ghi pending mới hơn (attempts = 0 < 5) -> xử lý SAU
			env.DB.prepare(
				`INSERT INTO webhook_events (
				   object_type, object_id, aspect_type, owner_id, event_time, status, attempts, received_at
				 ) VALUES ('activity', ?1, 'create', ?2, ?3, 'pending', 0, ?4)`,
			).bind(actNewerPendingId, athleteId, NOW - 100, NOW - 100),
			// Bản ghi đã quá 5 lần (attempts = 5) -> PHẢI BỎ QUA, không bao giờ gọi lại
			env.DB.prepare(
				`INSERT INTO webhook_events (
				   object_type, object_id, aspect_type, owner_id, event_time, status, attempts, last_error, received_at
				 ) VALUES ('activity', ?1, 'create', ?2, ?3, 'failed', 5, 'STRAVA_MALFORMED_RESPONSE', ?4)`,
			).bind(actExhaustedId, athleteId, NOW - 900, NOW - 900),
			// Bản ghi ở lần thử thứ 5 (attempts = 4 -> lỗi thành attempts = 5 -> chu kỳ sau dừng hẳn)
			env.DB.prepare(
				`INSERT INTO webhook_events (
				   object_type, object_id, aspect_type, owner_id, event_time, status, attempts, last_error, received_at
				 ) VALUES ('activity', ?1, 'create', ?2, ?3, 'failed', 4, 'STRAVA_MALFORMED_RESPONSE', ?4)`,
			).bind(actAttempt4FailsId, athleteId, NOW - 50, NOW - 50),
		]);

		// Xếp thêm 1 backfill đang dở cho cùng user
		await enqueueUserBackfill(env.DB, userId, NOW - 60);

		const callOrder: string[] = [];
		const scheduledHandler = createScheduledHandler({
			now: () => NOW,
			cronLogSink: () => {},
			stravaFetch: async (input) => {
				const url = new URL(new Request(input).url);
				callOrder.push(url.pathname);
				if (url.pathname === `/api/v3/activities/${actOlderFailedId}`) {
					return Response.json({
						...WATCH_RUN_DETAIL,
						id: actOlderFailedId,
						athlete: { id: athleteId, resource_state: 1 },
						start_date: "2026-12-05T05:30:15Z",
					});
				}
				if (url.pathname === `/api/v3/activities/${actNewerPendingId}`) {
					return Response.json({
						...WATCH_RUN_DETAIL,
						id: actNewerPendingId,
						athlete: { id: athleteId, resource_state: 1 },
						start_date: "2026-12-06T05:30:15Z",
						distance: 6000,
					});
				}
				if (url.pathname === `/api/v3/activities/${actAttempt4FailsId}`) {
					return Response.json({ malformed_upstream: true });
				}
				if (url.pathname === "/api/v3/athlete/activities") {
					return Response.json([]);
				}
				throw new Error(`Unexpected Strava call: ${url.pathname}`);
			},
		});

		const ctrl1 = createScheduledController({
			cron: CRON_EVERY_5_MIN,
			scheduledTime: NOW * 1000,
		});
		const ctx1 = createExecutionContext();
		const summary1 = await scheduledHandler(ctrl1, env, ctx1);
		await waitOnExecutionContext(ctx1);

		expect(summary1).toMatchObject({
			kind: "five_minute_queue",
			webhooksSelected: 3, // Không chọn bản ghi attempts = 5
			webhooksProcessed: 3,
			backfillUsersProcessed: 1,
			stravaCallsUsed: 4,
			stoppedByBudget: false,
		});

		// Thứ tự cũ nhất trước (actOlderFailedId -> actNewerPendingId -> actAttempt4FailsId), sau đó tiếp tục backfill
		expect(callOrder).toEqual([
			`/api/v3/activities/${actOlderFailedId}`,
			`/api/v3/activities/${actNewerPendingId}`,
			`/api/v3/activities/${actAttempt4FailsId}`,
			"/api/v3/athlete/activities",
		]);

		// Bản ghi actAttempt4FailsId giờ đã tăng lên attempts = 5 -> chu kỳ kế tiếp KHÔNG chọn lại nữa
		const rowAttempt5 = await env.DB.prepare(
			"SELECT status, attempts FROM webhook_events WHERE object_id = ?1",
		)
			.bind(actAttempt4FailsId)
			.first<{ status: string; attempts: number }>();
		expect(rowAttempt5).toEqual({ status: "failed", attempts: 5 });

		const ctrl2 = createScheduledController({
			cron: CRON_EVERY_5_MIN,
			scheduledTime: (NOW + 300) * 1000,
		});
		const summary2 = await scheduledHandler(ctrl2, env);
		expect(summary2).toMatchObject({
			kind: "five_minute_queue",
			webhooksSelected: 0,
			webhooksProcessed: 0,
			backfillUsersProcessed: 0,
			stravaCallsUsed: 0,
		});

		const stats = await env.DB.prepare(
			"SELECT valid_activities, valid_days, total_km FROM user_event_stats WHERE event_id = ?1 AND user_id = ?2",
		)
			.bind(eventId, userId)
			.first<{
				valid_activities: number;
				valid_days: number;
				total_km: number;
			}>();
		expect(stats?.valid_activities).toBe(2);
		expect(stats?.valid_days).toBe(2);
		expect(stats?.total_km).toBeCloseTo(11.2406, 4);
	});

	it("2) enforces per-invocation Strava call limit and wall-clock time budget on */5 * * * *", async () => {
		const { athleteId } = await seedRunnerAndEvent("running");

		for (let i = 0; i < 6; i++) {
			await env.DB.prepare(
				`INSERT INTO webhook_events (
				   object_type, object_id, aspect_type, owner_id, event_time, status, attempts, received_at
				 ) VALUES ('activity', ?1, 'create', ?2, ?3, 'pending', 0, ?4)`,
			)
				.bind(seq + 300 + i, athleteId, NOW - 200 + i, NOW - 200 + i)
				.run();
		}

		// 2a. Giới hạn maxStravaCalls = 2 -> dừng ngay sau 2 bản ghi, 4 bản ghi còn lại chờ chu kỳ sau
		const callCappedHandler = createScheduledHandler({
			now: () => NOW,
			maxStravaCalls: 2,
			cronLogSink: () => {},
			stravaFetch: async (input) => {
				const url = new URL(new Request(input).url);
				const id = Number(url.pathname.split("/").pop());
				return Response.json({
					...WATCH_RUN_DETAIL,
					id,
					athlete: { id: athleteId, resource_state: 1 },
				});
			},
		});

		const cappedRes = await callCappedHandler(
			createScheduledController({ cron: CRON_EVERY_5_MIN }),
			env,
		);
		expect(cappedRes).toMatchObject({
			kind: "five_minute_queue",
			webhooksSelected: 6,
			webhooksProcessed: 2,
			stravaCallsUsed: 2,
			stoppedByBudget: true,
		});

		// 2b. Giới hạn maxDurationMs = 500ms với đồng hồ nhảy +300ms mỗi bước -> dừng sau 2 mục
		let fakeClockMs = 1_000;
		const timeCappedHandler = createScheduledHandler({
			now: () => NOW + 10,
			clockMs: () => fakeClockMs,
			maxDurationMs: 500,
			cronLogSink: () => {},
			stravaFetch: async (input) => {
				fakeClockMs += 300;
				const url = new URL(new Request(input).url);
				const id = Number(url.pathname.split("/").pop());
				return Response.json({
					...WATCH_RUN_DETAIL,
					id,
					athlete: { id: athleteId, resource_state: 1 },
				});
			},
		});

		const timeRes = await timeCappedHandler(
			createScheduledController({ cron: CRON_EVERY_5_MIN }),
			env,
		);
		expect(timeRes).toMatchObject({
			kind: "five_minute_queue",
			webhooksSelected: 4,
			webhooksProcessed: 2,
			stoppedByBudget: true,
		});
	});

	it("3) 0 17 * * * (00:00 VN): calls exported Worker scheduled() directly, preserves exact valid/override results on running/grace events, and never touches finalized events [BR-14, BR-15]", async () => {
		const running = await seedRunnerAndEvent("running");
		const grace = await seedRunnerAndEvent("grace");
		const finalized = await seedRunnerAndEvent("finalized");

		const actRunningId = seq + 401;
		const actGraceId = seq + 402;

		// Đồng bộ trước 2 hoạt động cho sự kiện running & grace qua cron */5
		await env.DB.batch([
			env.DB.prepare(
				`INSERT INTO webhook_events (object_type, object_id, aspect_type, owner_id, event_time, status, received_at)
				 VALUES ('activity', ?1, 'create', ?2, ?3, 'pending', ?4)`,
			).bind(actRunningId, running.athleteId, NOW - 60, NOW - 60),
			env.DB.prepare(
				`INSERT INTO webhook_events (object_type, object_id, aspect_type, owner_id, event_time, status, received_at)
				 VALUES ('activity', ?1, 'create', ?2, ?3, 'pending', ?4)`,
			).bind(actGraceId, grace.athleteId, NOW - 50, NOW - 50),
			// Ghi sẵn 1 bản stats chốt cứng ở sự kiện finalized để chứng minh cron đêm không đụng vào (BR-15)
			env.DB.prepare(
				`INSERT INTO user_event_stats (
				   event_id, user_id, total_km, points_km, valid_days, valid_activities, finished, blocked, reached_at, updated_at
				 ) VALUES (?1, ?2, 88.5, 99.5, 15, 15, 1, 0, ?3, ?3)`,
			).bind(finalized.eventId, finalized.userId, NOW - 500),
		]);

		const seedHandler = createScheduledHandler({
			now: () => NOW,
			cronLogSink: () => {},
			stravaFetch: async (input) => {
				const url = new URL(new Request(input).url);
				const id = Number(url.pathname.split("/").pop());
				const owner = id === actRunningId ? running.athleteId : grace.athleteId;
				return Response.json({
					...WATCH_RUN_DETAIL,
					id,
					athlete: { id: owner, resource_state: 1 },
				});
			},
		});
		await seedHandler(
			createScheduledController({ cron: CRON_EVERY_5_MIN }),
			env,
		);

		// Ghi 1 quyết định override của admin trên actRunningId (BR-14) để xác nhận cron đêm giữ nguyên override
		await env.DB.prepare(
			`UPDATE activity_results
			 SET override_status = 'rejected', override_reason = 'BTC kiểm tra thủ công loại hoạt động', final_status = 'rejected', counted_km = 0, points_km = 0
			 WHERE event_id = ?1 AND activity_id = ?2`,
		)
			.bind(running.eventId, actRunningId)
			.run();
		await env.DB.prepare(
			`UPDATE user_event_stats
			 SET total_km = 0, points_km = 0, valid_days = 0, valid_activities = 0
			 WHERE event_id = ?1 AND user_id = ?2`,
		)
			.bind(running.eventId, running.userId)
			.run();

		const snapshotBefore = await env.DB.prepare(
			`SELECT event_id, user_id, total_km, points_km, valid_days, valid_activities, finished
			 FROM user_event_stats
			 WHERE event_id IN (?1, ?2, ?3)
			 ORDER BY event_id ASC`,
		)
			.bind(running.eventId, grace.eventId, finalized.eventId)
			.all();

		// Gọi trực tiếp cả named export `scheduled` lẫn `worker.scheduled` cho 0 17 * * * (00:00 VN)
		expect(worker.scheduled).toBe(workerScheduled);
		const nightlyCtrl = createScheduledController({
			cron: CRON_NIGHTLY_VN,
			scheduledTime: NOW * 1000,
		});
		const ctx = createExecutionContext();
		await worker.scheduled(nightlyCtrl, env, ctx);
		await waitOnExecutionContext(ctx);

		const snapshotAfter = await env.DB.prepare(
			`SELECT event_id, user_id, total_km, points_km, valid_days, valid_activities, finished
			 FROM user_event_stats
			 WHERE event_id IN (?1, ?2, ?3)
			 ORDER BY event_id ASC`,
		)
			.bind(running.eventId, grace.eventId, finalized.eventId)
			.all();

		expect(snapshotAfter.results).toEqual(snapshotBefore.results);

		const overrideRow = await env.DB.prepare(
			"SELECT override_status, final_status, override_reason FROM activity_results WHERE event_id = ?1 AND activity_id = ?2",
		)
			.bind(running.eventId, actRunningId)
			.first<{
				override_status: string | null;
				final_status: string;
				override_reason: string | null;
			}>();
		expect(overrideRow).toEqual({
			override_status: "rejected",
			final_status: "rejected",
			override_reason: "BTC kiểm tra thủ công loại hoạt động",
		});
	});

	it("4) */5 skips webhook_events currently leased by a waitUntil worker (review B1)", async () => {
		const { athleteId } = await seedRunnerAndEvent("running");
		await env.DB.prepare(
			`INSERT INTO webhook_events (
			   object_type, object_id, aspect_type, owner_id, event_time, status, received_at, locked_until
			 ) VALUES ('activity', ?1, 'create', ?2, ?3, 'pending', ?3, ?4)`,
		)
			.bind(seq + 501, athleteId, NOW - 10, NOW + 90)
			.run();

		let stravaCalls = 0;
		const summary = await runCronSchedule(CRON_EVERY_5_MIN, env, {
			now: () => NOW,
			cronLogSink: () => {},
			stravaFetch: async () => {
				stravaCalls += 1;
				return new Response(null, { status: 500 });
			},
		});
		expect(summary.kind).toBe("five_minute_queue");
		if (summary.kind !== "five_minute_queue") return;
		expect(summary.webhooksSelected).toBe(0);
		expect(stravaCalls).toBe(0);
	});

	it("5) 0 17 * * *: purges finished webhook_events older than 30 days (review P2) and rescores never-scored participants first (review B3)", async () => {
		// DB dùng chung trong file: chốt các sự kiện của ca trước để chỉ còn 2 VĐV của ca này trong lượt chấm đêm
		await env.DB.prepare(
			"UPDATE events SET status = 'finalized', finalized_at = ?1 WHERE status IN ('running', 'grace')",
		)
			.bind(NOW - 1)
			.run();
		const scored = await seedRunnerAndEvent("running");
		const neverScored = await seedRunnerAndEvent("running");
		const old = NOW - WEBHOOK_RETENTION_SECONDS - 10;
		const recent = NOW - 86_400;

		await env.DB.batch([
			env.DB.prepare(
				`INSERT INTO user_event_stats (
				   event_id, user_id, total_km, points_km, valid_days, valid_activities, finished, blocked, reached_at, updated_at
				 ) VALUES (?1, ?2, 0, 0, 0, 0, 0, 0, NULL, ?3)`,
			).bind(scored.eventId, scored.userId, NOW - 3600),
			...[
				[seq + 601, "done", 0, old],
				[seq + 602, "ignored", 0, old],
				[seq + 603, "failed", 5, old],
				[seq + 604, "failed", 2, old], // còn lượt thử → giữ
				[seq + 605, "done", 0, recent], // chưa đủ 30 ngày → giữ
			].map(([objectId, status, attempts, receivedAt]) =>
				env.DB.prepare(
					`INSERT INTO webhook_events (
					   object_type, object_id, aspect_type, owner_id, event_time, status, attempts, received_at
					 ) VALUES ('activity', ?1, 'create', 1, ?2, ?3, ?4, ?2)`,
				).bind(objectId, receivedAt, status, attempts),
			),
		]);

		// Ngân sách thời gian chỉ đủ cho 1 VĐV → VĐV chưa từng được chấm phải được ưu tiên
		let ticks = 0;
		const summary = await runCronSchedule(CRON_NIGHTLY_VN, env, {
			now: () => NOW,
			cronLogSink: () => {},
			maxDurationMs: 1,
			clockMs: () => {
				ticks += 1;
				return ticks <= 2 ? 0 : 10;
			},
		});
		expect(summary.kind).toBe("nightly_rescore");
		if (summary.kind !== "nightly_rescore") return;
		expect(summary.webhookEventsPurged).toBe(3);
		expect(summary.participantsEvaluated).toBe(1);
		expect(summary.stoppedByBudget).toBe(true);

		const neverScoredStats = await env.DB.prepare(
			"SELECT updated_at FROM user_event_stats WHERE event_id = ?1 AND user_id = ?2",
		)
			.bind(neverScored.eventId, neverScored.userId)
			.first<{ updated_at: number }>();
		expect(neverScoredStats?.updated_at).toBe(NOW);

		const { results: remaining } = await env.DB.prepare(
			"SELECT object_id FROM webhook_events ORDER BY object_id",
		).all<{ object_id: number }>();
		expect(remaining.map((r) => r.object_id)).toEqual([seq + 604, seq + 605]);
	});
});
