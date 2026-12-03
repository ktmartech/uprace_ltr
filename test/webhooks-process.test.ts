import {
	createExecutionContext,
	env,
	waitOnExecutionContext,
} from "cloudflare:test";
import { DEFAULT_RULES } from "@shared/rules";
import { beforeEach, describe, expect, it } from "vitest";
import { type Env, resetEnvValidationCacheForTests } from "../src/env";
import { createApp } from "../src/index";
import {
	STRAVA_API_BASE,
	STRAVA_TOKEN_URL,
	StravaClient,
} from "../src/strava/client";
import { processWebhookEvent } from "../src/webhooks/process";
import {
	PHONE_RUN_DETAIL,
	WATCH_RUN_DETAIL,
} from "./fixtures/strava-activities";

const BASE_URL = "https://race.tenclb.vn";
const SUBSCRIPTION_ID = 120_475;
const START_AT = 1_796_058_000; // 2026-12-01 00:00 +07:00
const END_AT = 1_798_736_399; // 2026-12-31 23:59:59 +07:00
const NOW = 1_796_500_000;

let seq = 8_400_000;

function buildTestEnv(overrides: Partial<Env> = {}): Env {
	return {
		...env,
		STRAVA_SUBSCRIPTION_ID: SUBSCRIPTION_ID,
		...overrides,
	};
}

interface SeededAthlete {
	readonly userId: number;
	readonly athleteId: number;
	readonly eventId: number;
	readonly teamId: number;
}

async function seedConnectedParticipant(opts?: {
	accessToken?: string;
	refreshToken?: string;
	expiresAt?: number;
}): Promise<SeededAthlete> {
	seq += 20;
	const athleteId = seq + 1;

	const user = await env.DB.prepare(
		"INSERT INTO users (strava_athlete_id, display_name, sex, status, consent_at) VALUES (?1, 'VĐV Webhook', 'M', 'active', ?2) RETURNING id",
	)
		.bind(athleteId, START_AT)
		.first<{ id: number }>();
	const userId = user?.id ?? 0;

	const tokenSeeder = new StravaClient({
		db: env.DB,
		clientId: env.STRAVA_CLIENT_ID,
		clientSecret: env.STRAVA_CLIENT_SECRET,
		tokenEncKey: env.TOKEN_ENC_KEY,
		now: () => NOW,
	});
	await tokenSeeder.storeTokens(userId, {
		access_token: opts?.accessToken ?? `access-tok-${athleteId}`,
		refresh_token: opts?.refreshToken ?? `refresh-tok-${athleteId}`,
		expires_at: opts?.expiresAt ?? NOW + 7200,
		scope: "read,activity:read_all",
	});

	const event = await env.DB.prepare(
		`INSERT INTO events (
		   slug, name, timezone, registration_open_at, start_at, end_at,
		   status, rules_json, published
		 ) VALUES (?1, 'Giải Tháng 12 T2.9', 'Asia/Ho_Chi_Minh', ?2, ?3, ?4, 'running', ?5, 1)
		 RETURNING id`,
	)
		.bind(
			`ev-t29-${seq}`,
			START_AT - 86_400,
			START_AT,
			END_AT,
			JSON.stringify(DEFAULT_RULES),
		)
		.first<{ id: number }>();
	const eventId = event?.id ?? 0;

	const team = await env.DB.prepare(
		"INSERT INTO teams (event_id, name) VALUES (?1, 'Đội Bứt Phá') RETURNING id",
	)
		.bind(eventId)
		.first<{ id: number }>();
	const teamId = team?.id ?? 0;

	await env.DB.prepare(
		"INSERT INTO event_participants (event_id, user_id, team_id, joined_at) VALUES (?1, ?2, ?3, ?4)",
	)
		.bind(eventId, userId, teamId, START_AT)
		.run();

	return { userId, athleteId, eventId, teamId };
}

async function insertWebhookRow(params: {
	objectType: "activity" | "athlete";
	objectId: number;
	aspectType: "create" | "update" | "delete";
	ownerId: number;
	eventTime?: number;
	updates?: Record<string, unknown> | null;
}): Promise<number> {
	const row = await env.DB.prepare(
		`INSERT INTO webhook_events (
		   object_type, object_id, aspect_type, owner_id, event_time, updates_json, status, received_at
		 ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, 'pending', ?7)
		 RETURNING id`,
	)
		.bind(
			params.objectType,
			params.objectId,
			params.aspectType,
			params.ownerId,
			params.eventTime ?? NOW - 30,
			params.updates ? JSON.stringify(params.updates) : null,
			NOW,
		)
		.first<{ id: number }>();
	return row?.id ?? 0;
}

describe("T2.9 — Strava Webhook background processing (src/webhooks/process.ts)", () => {
	beforeEach(() => {
		resetEnvValidationCacheForTests();
	});

	it("1) activity/create via POST /webhooks/strava -> waitUntil -> saves activity, scores valid result, and updates user_event_stats", async () => {
		const { userId, athleteId, eventId } = await seedConnectedParticipant();
		const activityId = seq + 501;
		const eventTime = 1_796_252_100;

		const stravaCalls: string[] = [];
		const stravaFetch: typeof fetch = async (input) => {
			const url = new Request(input).url;
			stravaCalls.push(url);
			if (url === `${STRAVA_API_BASE}/activities/${activityId}`) {
				return Response.json({
					...WATCH_RUN_DETAIL,
					id: activityId,
					athlete: { id: athleteId, resource_state: 1 },
				});
			}
			return new Response("Not Found", { status: 404 });
		};

		const app = createApp({
			stravaFetch,
			now: () => NOW,
			webhookLogSink: () => {},
			requestLogSink: () => {},
		});

		const ctx = createExecutionContext();
		const res = await app.fetch(
			new Request(`${BASE_URL}/webhooks/strava`, {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({
					object_type: "activity",
					object_id: activityId,
					aspect_type: "create",
					owner_id: athleteId,
					subscription_id: SUBSCRIPTION_ID,
					event_time: eventTime,
				}),
			}),
			buildTestEnv(),
			ctx,
		);
		expect(res.status).toBe(200);
		await waitOnExecutionContext(ctx);

		expect(stravaCalls).toEqual([
			`${STRAVA_API_BASE}/activities/${activityId}`,
		]);

		const wh = await env.DB.prepare(
			"SELECT status, last_error FROM webhook_events WHERE object_id = ?1",
		)
			.bind(activityId)
			.first<{ status: string; last_error: string | null }>();
		expect(wh).toEqual({ status: "done", last_error: null });

		const act = await env.DB.prepare(
			"SELECT id, user_id, sport_type, distance_m, first_seen_at, deleted_at FROM activities WHERE id = ?1",
		)
			.bind(activityId)
			.first<{
				id: number;
				user_id: number;
				sport_type: string;
				distance_m: number;
				first_seen_at: number;
				deleted_at: number | null;
			}>();
		expect(act).toEqual({
			id: activityId,
			user_id: userId,
			sport_type: "Run",
			distance_m: 5240.6,
			first_seen_at: eventTime,
			deleted_at: null,
		});

		const resultRow = await env.DB.prepare(
			"SELECT auto_status, final_status, reasons_json, points_km FROM activity_results WHERE event_id = ?1 AND activity_id = ?2",
		)
			.bind(eventId, activityId)
			.first<{
				auto_status: string;
				final_status: string;
				reasons_json: string;
				points_km: number;
			}>();
		expect(resultRow?.auto_status).toBe("valid");
		expect(resultRow?.final_status).toBe("valid");
		expect(JSON.parse(resultRow?.reasons_json ?? "[]")).toEqual([]);
		expect(resultRow?.points_km).toBeCloseTo(5.2406, 5);

		const stats = await env.DB.prepare(
			"SELECT total_km, points_km, valid_days, valid_activities FROM user_event_stats WHERE event_id = ?1 AND user_id = ?2",
		)
			.bind(eventId, userId)
			.first<{
				total_km: number;
				points_km: number;
				valid_days: number;
				valid_activities: number;
			}>();
		expect(stats?.total_km).toBeCloseTo(5.2406, 5);
		expect(stats?.points_km).toBeCloseTo(5.2406, 5);
		expect(stats?.valid_days).toBe(1);
		expect(stats?.valid_activities).toBe(1);
	});

	it("2) activity/update changing Ride -> Run records activity_changes and rejects with RETYPED", async () => {
		const { userId, athleteId, eventId } = await seedConnectedParticipant();
		const activityId = seq + 502;
		let currentSport = "Ride";

		const stravaFetch: typeof fetch = async (input) => {
			const url = new Request(input).url;
			if (url === `${STRAVA_API_BASE}/activities/${activityId}`) {
				return Response.json({
					...WATCH_RUN_DETAIL,
					id: activityId,
					athlete: { id: athleteId, resource_state: 1 },
					type: currentSport,
					sport_type: currentSport,
					gear_id: null,
					device_watts: false,
				});
			}
			return new Response("Not Found", { status: 404 });
		};

		// Bước 1: Tạo hoạt động ban đầu là Ride -> bị loại vì SPORT_NOT_ALLOWED
		const createWhId = await insertWebhookRow({
			objectType: "activity",
			objectId: activityId,
			aspectType: "create",
			ownerId: athleteId,
			eventTime: NOW - 120,
		});
		const createRes = await processWebhookEvent(createWhId, buildTestEnv(), {
			stravaFetch,
			now: () => NOW - 100,
		});
		expect(createRes.outcome).toBe("synced");

		// Bước 2: VĐV sửa hoạt động từ Ride sang Run trên Strava
		currentSport = "Run";
		const updateWhId = await insertWebhookRow({
			objectType: "activity",
			objectId: activityId,
			aspectType: "update",
			ownerId: athleteId,
			eventTime: NOW - 20,
			updates: { type: "Run" },
		});
		const updateRes = await processWebhookEvent(updateWhId, buildTestEnv(), {
			stravaFetch,
			now: () => NOW,
		});
		expect(updateRes.outcome).toBe("synced");

		const changeRows = await env.DB.prepare(
			"SELECT field, old_value, new_value FROM activity_changes WHERE activity_id = ?1",
		)
			.bind(activityId)
			.all<{ field: string; old_value: string; new_value: string }>();
		expect(changeRows.results).toEqual([
			{ field: "sport_type", old_value: "Ride", new_value: "Run" },
		]);

		const actResult = await env.DB.prepare(
			"SELECT auto_status, final_status, reasons_json, points_km FROM activity_results WHERE event_id = ?1 AND activity_id = ?2",
		)
			.bind(eventId, activityId)
			.first<{
				auto_status: string;
				final_status: string;
				reasons_json: string;
				points_km: number;
			}>();
		expect(actResult?.auto_status).toBe("rejected");
		expect(actResult?.final_status).toBe("rejected");
		expect(JSON.parse(actResult?.reasons_json ?? "[]")).toContain("RETYPED");
		expect(actResult?.points_km).toBe(0);

		const stats = await env.DB.prepare(
			"SELECT points_km, valid_activities FROM user_event_stats WHERE event_id = ?1 AND user_id = ?2",
		)
			.bind(eventId, userId)
			.first<{ points_km: number; valid_activities: number }>();
		expect(stats).toEqual({ points_km: 0, valid_activities: 0 });
	});

	it("3) activity/delete (without calling Strava) and 404/403 on update soft-delete activities and remove them from stats", async () => {
		const { userId, athleteId, eventId } = await seedConnectedParticipant();
		const actDeleteId = seq + 503;
		const act404Id = seq + 504;
		let return404ForSecond = false;
		let stravaApiCallCount = 0;

		const stravaFetch: typeof fetch = async (input) => {
			stravaApiCallCount += 1;
			const url = new Request(input).url;
			if (url === `${STRAVA_API_BASE}/activities/${actDeleteId}`) {
				return Response.json({
					...WATCH_RUN_DETAIL,
					id: actDeleteId,
					athlete: { id: athleteId, resource_state: 1 },
				});
			}
			if (url === `${STRAVA_API_BASE}/activities/${act404Id}`) {
				if (return404ForSecond) {
					return new Response('{"message":"Record Not Found"}', {
						status: 404,
					});
				}
				return Response.json({
					...PHONE_RUN_DETAIL,
					id: act404Id,
					athlete: { id: athleteId, resource_state: 1 },
					distance: 6000,
					moving_time: 2100,
					elapsed_time: 2150,
				});
			}
			return new Response("Not Found", { status: 404 });
		};

		// Đồng bộ 2 hoạt động hợp lệ
		for (const id of [actDeleteId, act404Id]) {
			const whId = await insertWebhookRow({
				objectType: "activity",
				objectId: id,
				aspectType: "create",
				ownerId: athleteId,
			});
			await processWebhookEvent(whId, buildTestEnv(), {
				stravaFetch,
				now: () => NOW,
			});
		}
		expect(stravaApiCallCount).toBe(2);

		const statsBefore = await env.DB.prepare(
			"SELECT valid_activities, points_km FROM user_event_stats WHERE event_id = ?1 AND user_id = ?2",
		)
			.bind(eventId, userId)
			.first<{ valid_activities: number; points_km: number }>();
		expect(statsBefore?.valid_activities).toBe(2);
		expect(statsBefore?.points_km).toBeCloseTo(11.2406, 4);

		// Xoá hoạt động 1 qua activity/delete -> KHÔNG gọi Strava API
		const deleteWhId = await insertWebhookRow({
			objectType: "activity",
			objectId: actDeleteId,
			aspectType: "delete",
			ownerId: athleteId,
		});
		const delRes = await processWebhookEvent(deleteWhId, buildTestEnv(), {
			stravaFetch,
			now: () => NOW + 10,
		});
		expect(delRes.outcome).toBe("deleted");
		expect(stravaApiCallCount).toBe(2); // Không tăng

		const statsAfterDel = await env.DB.prepare(
			"SELECT valid_activities, points_km FROM user_event_stats WHERE event_id = ?1 AND user_id = ?2",
		)
			.bind(eventId, userId)
			.first<{ valid_activities: number; points_km: number }>();
		expect(statsAfterDel?.valid_activities).toBe(1);
		expect(statsAfterDel?.points_km).toBeCloseTo(6.0, 5);

		// Cập nhật hoạt động 2 nhưng Strava trả 404 -> xoá mềm + trừ khỏi stats
		return404ForSecond = true;
		const update404WhId = await insertWebhookRow({
			objectType: "activity",
			objectId: act404Id,
			aspectType: "update",
			ownerId: athleteId,
		});
		const res404 = await processWebhookEvent(update404WhId, buildTestEnv(), {
			stravaFetch,
			now: () => NOW + 20,
		});
		expect(res404.outcome).toBe("deleted_missing_upstream");

		const deletedRows = await env.DB.prepare(
			"SELECT id, deleted_at FROM activities WHERE user_id = ?1 ORDER BY id ASC",
		)
			.bind(userId)
			.all<{ id: number; deleted_at: number | null }>();
		expect(deletedRows.results).toEqual([
			{ id: actDeleteId, deleted_at: NOW + 10 },
			{ id: act404Id, deleted_at: NOW + 20 },
		]);

		const statsFinal = await env.DB.prepare(
			"SELECT valid_activities, points_km, valid_days FROM user_event_stats WHERE event_id = ?1 AND user_id = ?2",
		)
			.bind(eventId, userId)
			.first<{
				valid_activities: number;
				points_km: number;
				valid_days: number;
			}>();
		expect(statsFinal).toEqual({
			valid_activities: 0,
			points_km: 0,
			valid_days: 0,
		});
	});

	it("4) athlete/update + authorized='false' wipes tokens and activities, sets users.status='revoked', and resets stats", async () => {
		const { userId, athleteId, eventId } = await seedConnectedParticipant();
		const activityId = seq + 505;

		const stravaFetch: typeof fetch = async () =>
			Response.json({
				...WATCH_RUN_DETAIL,
				id: activityId,
				athlete: { id: athleteId, resource_state: 1 },
			});

		const createWhId = await insertWebhookRow({
			objectType: "activity",
			objectId: activityId,
			aspectType: "create",
			ownerId: athleteId,
		});
		await processWebhookEvent(createWhId, buildTestEnv(), {
			stravaFetch,
			now: () => NOW,
		});

		const deauthWhId = await insertWebhookRow({
			objectType: "athlete",
			objectId: athleteId,
			aspectType: "update",
			ownerId: athleteId,
			updates: { authorized: "false" },
		});
		const deauthRes = await processWebhookEvent(deauthWhId, buildTestEnv(), {
			stravaFetch,
			now: () => NOW + 60,
		});
		expect(deauthRes.outcome).toBe("deauthorized");

		const tokenCount = await env.DB.prepare(
			"SELECT COUNT(*) AS cnt FROM strava_tokens WHERE user_id = ?1",
		)
			.bind(userId)
			.first<{ cnt: number }>();
		expect(tokenCount?.cnt).toBe(0);

		const actCount = await env.DB.prepare(
			"SELECT COUNT(*) AS cnt FROM activities WHERE user_id = ?1",
		)
			.bind(userId)
			.first<{ cnt: number }>();
		expect(actCount?.cnt).toBe(0);

		const resCount = await env.DB.prepare(
			"SELECT COUNT(*) AS cnt FROM activity_results WHERE user_id = ?1",
		)
			.bind(userId)
			.first<{ cnt: number }>();
		expect(resCount?.cnt).toBe(0);

		// Strava API Policy §7.4 (docs/18 §8 ý 14): ẩn danh users — không còn tên/ảnh/giới tính/athlete id gốc,
		// chỉ còn HMAC để nối lại khi đăng nhập lại; users.id giữ nguyên.
		const userRow = await env.DB.prepare(
			"SELECT status, strava_athlete_id, strava_athlete_hash, firstname, lastname, avatar_url, sex, display_name FROM users WHERE id = ?1",
		)
			.bind(userId)
			.first<Record<string, unknown>>();
		expect(userRow).toEqual({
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

		const stats = await env.DB.prepare(
			"SELECT total_km, points_km, valid_days, valid_activities FROM user_event_stats WHERE event_id = ?1 AND user_id = ?2",
		)
			.bind(eventId, userId)
			.first<{
				total_km: number;
				points_km: number;
				valid_days: number;
				valid_activities: number;
			}>();
		expect(stats).toEqual({
			total_km: 0,
			points_km: 0,
			valid_days: 0,
			valid_activities: 0,
		});

		// Webhook hoạt động đến sau khi user đã revoke -> athlete id gốc đã bị xoá nên không còn khớp user nào
		// -> ignored, không gọi Strava
		let calledAfterRevoke = false;
		const postRevokeWhId = await insertWebhookRow({
			objectType: "activity",
			objectId: activityId + 1,
			aspectType: "create",
			ownerId: athleteId,
		});
		const postRevokeRes = await processWebhookEvent(
			postRevokeWhId,
			buildTestEnv(),
			{
				stravaFetch: async () => {
					calledAfterRevoke = true;
					return new Response("Unexpected", { status: 500 });
				},
				now: () => NOW + 120,
			},
		);
		expect(postRevokeRes.outcome).toBe("ignored_unknown_user");
		expect(calledAfterRevoke).toBe(false);
	});

	it("5) ignores unknown owner_id, mismatched Strava athlete.id != owner_id, and activities outside all event windows", async () => {
		const { userId, athleteId } = await seedConnectedParticipant();

		// 5a. owner_id không tồn tại trong hệ thống
		const unknownWhId = await insertWebhookRow({
			objectType: "activity",
			objectId: seq + 601,
			aspectType: "create",
			ownerId: 999_888_777,
		});
		const unknownRes = await processWebhookEvent(unknownWhId, buildTestEnv(), {
			now: () => NOW,
		});
		expect(unknownRes.outcome).toBe("ignored_unknown_user");

		// 5b. Strava trả về athlete.id khác với owner_id trong webhook
		const mismatchActId = seq + 602;
		const mismatchWhId = await insertWebhookRow({
			objectType: "activity",
			objectId: mismatchActId,
			aspectType: "create",
			ownerId: athleteId,
		});
		const mismatchRes = await processWebhookEvent(
			mismatchWhId,
			buildTestEnv(),
			{
				stravaFetch: async () =>
					Response.json({
						...WATCH_RUN_DETAIL,
						id: mismatchActId,
						athlete: { id: athleteId + 999, resource_state: 1 },
					}),
				now: () => NOW,
			},
		);
		expect(mismatchRes.outcome).toBe("ignored_owner_mismatch");

		// 5c. Hoạt động hợp lệ nhưng start_date nằm ngoài mọi sự kiện chưa finalized user tham gia
		const outOfWindowActId = seq + 603;
		const outOfWindowWhId = await insertWebhookRow({
			objectType: "activity",
			objectId: outOfWindowActId,
			aspectType: "create",
			ownerId: athleteId,
		});
		const outRes = await processWebhookEvent(outOfWindowWhId, buildTestEnv(), {
			stravaFetch: async () =>
				Response.json({
					...WATCH_RUN_DETAIL,
					id: outOfWindowActId,
					athlete: { id: athleteId, resource_state: 1 },
					start_date: "2025-05-01T00:00:00Z",
				}),
			now: () => NOW,
		});
		expect(outRes.outcome).toBe("ignored_outside_event_window");

		const storedCount = await env.DB.prepare(
			"SELECT COUNT(*) AS cnt FROM activities WHERE user_id = ?1",
		)
			.bind(userId)
			.first<{ cnt: number }>();
		expect(storedCount?.cnt).toBe(0);

		const whStatuses = await env.DB.prepare(
			"SELECT status FROM webhook_events WHERE id IN (?1, ?2, ?3)",
		)
			.bind(unknownWhId, mismatchWhId, outOfWindowWhId)
			.all<{ status: string }>();
		expect(whStatuses.results).toEqual([
			{ status: "ignored" },
			{ status: "ignored" },
			{ status: "ignored" },
		]);
	});

	it("6) handles 429 (-> pending), STRAVA_REAUTH_REQUIRED (-> ignored + wipe tokens), and other errors (-> failed, attempts+1, safe code)", async () => {
		const { userId, athleteId } = await seedConnectedParticipant({
			accessToken: "SUPER_SECRET_ACCESS_TOKEN_CANARY",
		});

		// 6a. 429 RateLimitedError -> giữ nguyên pending, attempts = 0, sau đó chạy lại thành công
		const act429Id = seq + 701;
		const wh429Id = await insertWebhookRow({
			objectType: "activity",
			objectId: act429Id,
			aspectType: "create",
			ownerId: athleteId,
		});
		const res429 = await processWebhookEvent(wh429Id, buildTestEnv(), {
			stravaFetch: async () =>
				new Response('{"message":"Rate Limit Exceeded"}', {
					status: 429,
					headers: {
						"X-RateLimit-Limit": "200,2000",
						"X-RateLimit-Usage": "201,500",
					},
				}),
			now: () => NOW,
		});
		expect(res429.outcome).toBe("rate_limited_pending");

		const rowAfter429 = await env.DB.prepare(
			"SELECT status, attempts, last_error FROM webhook_events WHERE id = ?1",
		)
			.bind(wh429Id)
			.first<{ status: string; attempts: number; last_error: string | null }>();
		expect(rowAfter429).toEqual({
			status: "pending",
			attempts: 0,
			last_error: "RATE_LIMITED",
		});

		// Lỗi khác (payload Strava hỏng chứa chuỗi nhạy cảm) -> failed, attempts + 1, last_error sạch không chứa token/payload
		const actFailId = seq + 702;
		const whFailId = await insertWebhookRow({
			objectType: "activity",
			objectId: actFailId,
			aspectType: "create",
			ownerId: athleteId,
		});
		const resFail = await processWebhookEvent(whFailId, buildTestEnv(), {
			stravaFetch: async () =>
				Response.json({
					broken_payload_canary: "RAW_STRAVA_SECRET_PAYLOAD_DO_NOT_LOG",
				}),
			now: () => NOW,
		});
		expect(resFail.outcome).toBe("failed");

		const rowAfterFail = await env.DB.prepare(
			"SELECT status, attempts, last_error FROM webhook_events WHERE id = ?1",
		)
			.bind(whFailId)
			.first<{ status: string; attempts: number; last_error: string | null }>();
		expect(rowAfterFail).toEqual({
			status: "failed",
			attempts: 1,
			last_error: "STRAVA_MALFORMED_RESPONSE",
		});
		expect(rowAfterFail?.last_error).not.toContain(
			"SUPER_SECRET_ACCESS_TOKEN_CANARY",
		);
		expect(rowAfterFail?.last_error).not.toContain(
			"RAW_STRAVA_SECRET_PAYLOAD_DO_NOT_LOG",
		);

		// 6c. 401 + refresh thất bại -> STRAVA_REAUTH_REQUIRED -> ignored + xoá strava_tokens
		const actReauthId = seq + 703;
		const whReauthId = await insertWebhookRow({
			objectType: "activity",
			objectId: actReauthId,
			aspectType: "create",
			ownerId: athleteId,
		});
		const resReauth = await processWebhookEvent(whReauthId, buildTestEnv(), {
			stravaFetch: async (input) => {
				const url = new Request(input).url;
				if (url === STRAVA_TOKEN_URL) {
					return new Response('{"message":"Bad Request"}', { status: 400 });
				}
				return new Response('{"message":"Authorization Error"}', {
					status: 401,
				});
			},
			now: () => NOW,
		});
		expect(resReauth.outcome).toBe("ignored_reauth_required");

		const rowAfterReauth = await env.DB.prepare(
			"SELECT status, last_error FROM webhook_events WHERE id = ?1",
		)
			.bind(whReauthId)
			.first<{ status: string; last_error: string | null }>();
		expect(rowAfterReauth).toEqual({
			status: "ignored",
			last_error: "STRAVA_REAUTH_REQUIRED",
		});

		const remainingTokens = await env.DB.prepare(
			"SELECT COUNT(*) AS cnt FROM strava_tokens WHERE user_id = ?1",
		)
			.bind(userId)
			.first<{ cnt: number }>();
		expect(remainingTokens?.cnt).toBe(0);
	});

	it("7) re-processing the same webhook event (already done or retried from failed) is strictly idempotent and never duplicates data", async () => {
		const { userId, athleteId, eventId } = await seedConnectedParticipant();
		const activityId = seq + 801;
		let fetchCount = 0;

		const stravaFetch: typeof fetch = async () => {
			fetchCount += 1;
			return Response.json({
				...WATCH_RUN_DETAIL,
				id: activityId,
				athlete: { id: athleteId, resource_state: 1 },
			});
		};

		const whId = await insertWebhookRow({
			objectType: "activity",
			objectId: activityId,
			aspectType: "create",
			ownerId: athleteId,
		});

		const firstRun = await processWebhookEvent(whId, buildTestEnv(), {
			stravaFetch,
			now: () => NOW,
		});
		expect(firstRun.outcome).toBe("synced");
		expect(fetchCount).toBe(1);

		// Gọi lại trên bản ghi đã 'done' -> bỏ qua ngay, không gọi Strava thêm
		const secondRun = await processWebhookEvent(whId, buildTestEnv(), {
			stravaFetch,
			now: () => NOW + 30,
		});
		expect(secondRun.outcome).toBe("already_processed");
		expect(fetchCount).toBe(1);

		// Giả lập cron retry lại khi status='failed' (dữ liệu đã ghi ở lần trước) -> kết quả & số dòng giữ nguyên 100%
		await env.DB.prepare(
			"UPDATE webhook_events SET status = 'failed' WHERE id = ?1",
		)
			.bind(whId)
			.run();
		const retryRun = await processWebhookEvent(whId, buildTestEnv(), {
			stravaFetch,
			now: () => NOW + 60,
		});
		expect(retryRun.outcome).toBe("synced");
		expect(fetchCount).toBe(2);

		const actRows = await env.DB.prepare(
			"SELECT COUNT(*) AS cnt FROM activities WHERE user_id = ?1",
		)
			.bind(userId)
			.first<{ cnt: number }>();
		expect(actRows?.cnt).toBe(1);

		const changeRows = await env.DB.prepare(
			"SELECT COUNT(*) AS cnt FROM activity_changes WHERE activity_id = ?1",
		)
			.bind(activityId)
			.first<{ cnt: number }>();
		expect(changeRows?.cnt).toBe(0);

		const stats = await env.DB.prepare(
			"SELECT total_km, points_km, valid_days, valid_activities FROM user_event_stats WHERE event_id = ?1 AND user_id = ?2",
		)
			.bind(eventId, userId)
			.first<{
				total_km: number;
				points_km: number;
				valid_days: number;
				valid_activities: number;
			}>();
		expect(stats?.total_km).toBeCloseTo(5.2406, 5);
		expect(stats?.points_km).toBeCloseTo(5.2406, 5);
		expect(stats?.valid_days).toBe(1);
		expect(stats?.valid_activities).toBe(1);
	});

	it("8) lease (review B1): a webhook held by another worker returns 'locked' without calling Strava; an expired lease is reclaimed and released on completion", async () => {
		const { athleteId } = await seedConnectedParticipant();
		const activityId = seq + 901;
		let fetchCount = 0;
		const stravaFetch: typeof fetch = async () => {
			fetchCount += 1;
			return Response.json({
				...WATCH_RUN_DETAIL,
				id: activityId,
				athlete: { id: athleteId, resource_state: 1 },
			});
		};

		const whId = await insertWebhookRow({
			objectType: "activity",
			objectId: activityId,
			aspectType: "create",
			ownerId: athleteId,
		});
		// Mô phỏng waitUntil khác đang giữ lease tới NOW + 60
		await env.DB.prepare(
			"UPDATE webhook_events SET locked_until = ?1 WHERE id = ?2",
		)
			.bind(NOW + 60, whId)
			.run();

		const blocked = await processWebhookEvent(whId, buildTestEnv(), {
			stravaFetch,
			now: () => NOW,
		});
		expect(blocked.outcome).toBe("locked");
		expect(fetchCount).toBe(0);

		// Lease hết hạn (isolate cũ chết giữa chừng) → tiến trình mới nhận lại được
		const reclaimed = await processWebhookEvent(whId, buildTestEnv(), {
			stravaFetch,
			now: () => NOW + 61,
		});
		expect(reclaimed.outcome).toBe("synced");
		expect(fetchCount).toBe(1);

		const row = await env.DB.prepare(
			"SELECT status, locked_until FROM webhook_events WHERE id = ?1",
		)
			.bind(whId)
			.first<{ status: string; locked_until: number | null }>();
		expect(row).toEqual({ status: "done", locked_until: null });
	});

	it("9) deauthorize keeps finalized-event results under the anonymized user (BR-15), keeps a ban, and drops sessions [docs/18 §8 ý 14]", async () => {
		const { userId, athleteId } = await seedConnectedParticipant();

		const finalized = await env.DB.prepare(
			`INSERT INTO events (
			   slug, name, timezone, registration_open_at, start_at, end_at,
			   status, rules_json, published, finalized_at
			 ) VALUES (?1, 'Giải đã chốt', 'Asia/Ho_Chi_Minh', ?2, ?3, ?4, 'finalized', ?5, 1, ?6)
			 RETURNING id`,
		)
			.bind(
				`ev-final-${seq}`,
				START_AT - 200_000,
				START_AT - 100_000,
				START_AT - 10,
				JSON.stringify(DEFAULT_RULES),
				START_AT,
			)
			.first<{ id: number }>();
		const finalizedId = finalized?.id ?? 0;

		await env.DB.batch([
			env.DB.prepare(
				"INSERT INTO event_participants (event_id, user_id, joined_at) VALUES (?1, ?2, ?3)",
			).bind(finalizedId, userId, START_AT - 150_000),
			env.DB.prepare(
				`INSERT INTO user_event_stats (
				   event_id, user_id, total_km, points_km, valid_days, valid_activities, finished, blocked, reached_at, updated_at
				 ) VALUES (?1, ?2, 42.5, 42.5, 6, 7, 1, 0, ?3, ?3)`,
			).bind(finalizedId, userId, START_AT - 20),
			env.DB.prepare(
				"INSERT INTO sessions (id, user_id, expires_at, created_at) VALUES (?1, ?2, ?3, ?4)",
			).bind(`sess-revoke-${seq}`, userId, NOW + 86_400, NOW),
			env.DB.prepare("UPDATE users SET status = 'banned' WHERE id = ?1").bind(
				userId,
			),
		]);

		const deauthWhId = await insertWebhookRow({
			objectType: "athlete",
			objectId: athleteId,
			aspectType: "update",
			ownerId: athleteId,
			updates: { authorized: "false" },
		});
		const res = await processWebhookEvent(deauthWhId, buildTestEnv(), {
			now: () => NOW,
		});
		expect(res.outcome).toBe("deauthorized");

		const finalStats = await env.DB.prepare(
			"SELECT points_km, valid_days, finished FROM user_event_stats WHERE event_id = ?1 AND user_id = ?2",
		)
			.bind(finalizedId, userId)
			.first<{ points_km: number; valid_days: number; finished: number }>();
		expect(finalStats).toEqual({ points_km: 42.5, valid_days: 6, finished: 1 });

		const userRow = await env.DB.prepare(
			"SELECT status, display_name FROM users WHERE id = ?1",
		)
			.bind(userId)
			.first<{ status: string; display_name: string }>();
		expect(userRow).toEqual({
			status: "banned",
			display_name: `VĐV đã rời #${userId}`,
		});

		const sessions = await env.DB.prepare(
			"SELECT COUNT(*) AS cnt FROM sessions WHERE user_id = ?1",
		)
			.bind(userId)
			.first<{ cnt: number }>();
		expect(sessions?.cnt).toBe(0);
	});

	it("10) [BR-07] update on a never-stored activity is not LATE_SYNC by its edit time, unless a create webhook proves a late upload", async () => {
		const { userId, athleteId } = await seedConnectedParticipant();
		const editedAt = NOW - 30; // nhiều ngày sau giờ chạy
		const run = async (activityId: number, createdAt: number | null) => {
			if (createdAt !== null) {
				const createId = await insertWebhookRow({
					objectType: "activity",
					objectId: activityId,
					aspectType: "create",
					ownerId: athleteId,
					eventTime: createdAt,
				});
				await env.DB.prepare(
					"UPDATE webhook_events SET status = 'failed' WHERE id = ?1",
				)
					.bind(createId)
					.run();
			}
			const id = await insertWebhookRow({
				objectType: "activity",
				objectId: activityId,
				aspectType: "update",
				ownerId: athleteId,
				eventTime: editedAt,
				updates: { title: "Đổi tên" },
			});
			await processWebhookEvent(id, buildTestEnv(), {
				now: () => NOW,
				logSink: () => {},
				stravaFetch: async () =>
					Response.json({
						...WATCH_RUN_DETAIL,
						id: activityId,
						athlete: { id: athleteId, resource_state: 1 },
						start_date: new Date((START_AT + 3600) * 1000).toISOString(),
					}),
			});
			return env.DB.prepare(
				`SELECT a.first_seen_at, r.reasons_json FROM activities a
				 JOIN activity_results r ON r.activity_id = a.id
				 WHERE a.id = ?1 AND a.user_id = ?2`,
			)
				.bind(activityId, userId)
				.first<{ first_seen_at: number; reasons_json: string }>();
		};

		const missedCreate = await run(seq + 910, null);
		expect(missedCreate?.first_seen_at).toBe(
			START_AT + 3600 + Math.round(WATCH_RUN_DETAIL.elapsed_time),
		);
		expect(missedCreate?.reasons_json).not.toContain("LATE_SYNC");

		const lateUpload = START_AT + 3600 + 100 * 3600;
		const proven = await run(seq + 911, lateUpload);
		expect(proven?.first_seen_at).toBe(lateUpload);
		expect(proven?.reasons_json).toContain("LATE_SYNC");
	});
});
