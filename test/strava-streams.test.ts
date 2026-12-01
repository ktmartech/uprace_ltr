import { env } from "cloudflare:test";
import { parseEventSeedJson } from "@shared/event-cli";
import { DEFAULT_RULES, type Rules } from "@shared/rules";
import { beforeEach, describe, expect, it } from "vitest";
import { type Env, resetEnvValidationCacheForTests } from "../src/env";
import { STRAVA_API_BASE, StravaClient } from "../src/strava/client";
import {
	computeStreamHash,
	computeStreamMetrics,
	STRAVA_STREAM_KEYS,
	shouldFetchActivityStreams,
} from "../src/strava/streams";
import { processWebhookEvent } from "../src/webhooks/process";
import {
	MANUAL_RUN_DETAIL,
	WATCH_RUN_DETAIL,
} from "./fixtures/strava-activities";
import {
	GENUINE_RUNNER_STREAM,
	MOTORBIKE_CHEAT_STREAM,
	RAW_LATLNG_CANARY,
	UNIFORM_CRUISE_STREAM,
} from "./fixtures/strava-streams";

const SUBSCRIPTION_ID = 120_475;
const START_AT = 1_796_058_000; // 2026-12-01 00:00 +07:00
const END_AT = 1_798_736_399; // 2026-12-31 23:59:59 +07:00
const NOW = 1_796_500_000;

let seq = 9_700_000;

function buildTestEnv(overrides: Partial<Env> = {}): Env {
	return {
		...env,
		STRAVA_SUBSCRIPTION_ID: SUBSCRIPTION_ID,
		...overrides,
	};
}

function rateLimitHeaders(usage15: number, usageDaily = 400): HeadersInit {
	return {
		"content-type": "application/json",
		"X-RateLimit-Limit": "200,2000",
		"X-RateLimit-Usage": `${usage15},${usageDaily}`,
	};
}

async function seedStreamsScenario(rules: Rules) {
	seq += 50;
	const athleteId = seq + 1;

	const user = await env.DB.prepare(
		"INSERT INTO users (strava_athlete_id, display_name, sex, status, consent_at) VALUES (?1, 'VĐV Streams', 'M', 'active', ?2) RETURNING id",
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
		access_token: `tok-stream-${athleteId}`,
		refresh_token: `ref-stream-${athleteId}`,
		expires_at: NOW + 7200,
		scope: "read,activity:read_all",
	});

	const event = await env.DB.prepare(
		`INSERT INTO events (
		   slug, name, timezone, registration_open_at, start_at, end_at,
		   status, rules_json, published
		 ) VALUES (?1, 'Giải Streams T2.11', 'Asia/Ho_Chi_Minh', ?2, ?3, ?4, 'running', ?5, 1)
		 RETURNING id`,
	)
		.bind(
			`ev-stream-${seq}`,
			START_AT - 86_400,
			START_AT,
			END_AT,
			JSON.stringify(rules),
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

async function insertPendingActivityWebhook(
	athleteId: number,
	activityId: number,
): Promise<number> {
	const row = await env.DB.prepare(
		`INSERT INTO webhook_events (
		   object_type, object_id, aspect_type, owner_id, event_time, status, received_at
		 ) VALUES ('activity', ?1, 'create', ?2, ?3, 'pending', ?4)
		 RETURNING id`,
	)
		.bind(activityId, athleteId, NOW - 20, NOW)
		.first<{ id: number }>();
	return row?.id ?? 0;
}

describe("T2.11 — Strava Streams derived metrics, stream_hash, privacy & quota gating", () => {
	beforeEach(() => {
		resetEnvValidationCacheForTests();
	});

	it("1) keeps fetch_streams='off' by default in DEFAULT_RULES and events/pilot.json (docs/18 §8.8)", () => {
		expect(DEFAULT_RULES.anti_cheat.fetch_streams).toBe("off");
		const pilot = parseEventSeedJson(env.PILOT_EVENT_JSON);
		expect(pilot.rules.anti_cheat.fetch_streams).toBe("off");
	});

	it("2) computes accurate derived metrics for genuine runner, scooter cheat, and uniform cruise fixtures", async () => {
		const genuine = await computeStreamMetrics(GENUINE_RUNNER_STREAM);
		expect(genuine.streamHash).toMatch(/^[0-9a-f]{64}$/);
		expect(genuine.metrics?.peak_speed_60s).toBeGreaterThan(3.2);
		expect(genuine.metrics?.peak_speed_60s).toBeLessThan(4.0);
		expect(genuine.metrics?.pct_time_over_x).toBe(0);
		expect(genuine.metrics?.speed_cv).toBeGreaterThan(0.05);
		expect(genuine.metrics?.cadence_zero_pct).toBe(0);
		expect(genuine.metrics?.gps_jump_count).toBe(0);
		expect(genuine.metrics?.stationary_pct).toBe(0);
		expect(genuine.hrCoverage).toBe(1);
		expect(genuine.hrWarmupRise).toBeGreaterThanOrEqual(35);
		expect(genuine.hrSpeedCorr).toBeGreaterThan(0.6);

		const cheat = await computeStreamMetrics(MOTORBIKE_CHEAT_STREAM);
		expect(cheat.metrics?.peak_speed_60s).toBeCloseTo(10.0, 2);
		expect(cheat.metrics?.pct_time_over_x).toBeGreaterThan(0.3);
		expect(cheat.metrics?.cadence_zero_pct).toBe(1);
		expect(cheat.metrics?.gps_jump_count).toBe(3);
		expect(cheat.hrCoverage).toBe(1);
		expect(cheat.hrWarmupRise).toBe(0);
		expect(cheat.hrSpeedCorr).toBe(0);

		const cruise = await computeStreamMetrics(UNIFORM_CRUISE_STREAM);
		expect(cruise.streamHash).toBeNull(); // Không có latlng
		expect(cruise.metrics?.speed_cv).toBe(0);
		expect(cruise.metrics?.stationary_pct).toBeCloseTo(0.2, 4);
		expect(cruise.metrics?.cadence_zero_pct).toBeNull(); // Không có cadence stream -> null, không phạt
		expect(cruise.hrCoverage).toBeNull();
	});

	it("3) produces identical stream_hash for identical streams (and stationary point duplicates) [COPIED_ROUTE]", async () => {
		const ptsA = GENUINE_RUNNER_STREAM.latlng.data;
		const ptsClone = ptsA.map(([lat, lng]) => [lat, lng] as [number, number]);
		// Lặp lại điểm xuất phát đứng yên 3 lần trên cùng ô ~10 m vẫn ra cùng hash tuyến đường
		const ptsWithStationaryStart: [number, number][] = [
			ptsA[0] as [number, number],
			ptsA[0] as [number, number],
			...ptsClone,
		];
		const ptsDifferentRoute: [number, number][] = ptsA.map(([lat, lng]) => [
			lat + 0.02,
			lng + 0.02,
		]);

		const hash1 = await computeStreamHash(ptsA);
		const hash2 = await computeStreamHash(ptsClone);
		const hash3 = await computeStreamHash(ptsWithStationaryStart);
		const hashOther = await computeStreamHash(ptsDifferentRoute);

		expect(hash1).toMatch(/^[0-9a-f]{64}$/);
		expect(hash2).toBe(hash1);
		expect(hash3).toBe(hash1);
		expect(hashOther).not.toBe(hash1);
	});

	it("4) fetches streams only for activities passing hard rules, re-scores with SPEED_IMPOSSIBLE, and stores ZERO raw latlng/HR arrays in D1 [SPEED_IMPOSSIBLE]", async () => {
		const rulesAlways = structuredClone(DEFAULT_RULES);
		rulesAlways.anti_cheat.fetch_streams = "always";
		const { userId, athleteId, eventId } =
			await seedStreamsScenario(rulesAlways);

		const cheatActId = seq + 901;
		const manualActId = seq + 902;
		const streamCalls: string[] = [];

		const stravaFetch: typeof fetch = async (input) => {
			const url = new URL(new Request(input).url);
			if (url.pathname === `/api/v3/activities/${cheatActId}`) {
				return new Response(
					JSON.stringify({
						...WATCH_RUN_DETAIL,
						id: cheatActId,
						athlete: { id: athleteId, resource_state: 1 },
						// Detail trông hợp lệ (max_speed = 4.45 m/s) nhưng streams lộ đoạn đi xe 10 m/s suốt 90s
						max_speed: 4.45,
					}),
					{ status: 200, headers: rateLimitHeaders(20) },
				);
			}
			if (url.pathname === `/api/v3/activities/${cheatActId}/streams`) {
				streamCalls.push(url.toString());
				expect(url.searchParams.get("keys")).toBe(STRAVA_STREAM_KEYS);
				expect(url.searchParams.get("key_by_type")).toBe("true");
				return new Response(JSON.stringify(MOTORBIKE_CHEAT_STREAM), {
					status: 200,
					headers: rateLimitHeaders(21),
				});
			}
			if (url.pathname === `/api/v3/activities/${manualActId}`) {
				return new Response(
					JSON.stringify({
						...MANUAL_RUN_DETAIL,
						id: manualActId,
						athlete: { id: athleteId, resource_state: 1 },
					}),
					{ status: 200, headers: rateLimitHeaders(22) },
				);
			}
			if (url.pathname === `/api/v3/activities/${manualActId}/streams`) {
				streamCalls.push(url.toString());
				throw new Error("Hard-rejected MANUAL activity must NOT fetch streams");
			}
			return new Response("Not Found", { status: 404 });
		};

		// 4a. Hoạt động qua luật cứng ở detail -> gọi streams -> phát hiện SPEED_IMPOSSIBLE -> chấm lại thành rejected
		const whCheat = await insertPendingActivityWebhook(athleteId, cheatActId);
		const resCheat = await processWebhookEvent(whCheat, buildTestEnv(), {
			stravaFetch,
			now: () => NOW,
		});
		expect(resCheat.outcome).toBe("synced");
		expect(streamCalls).toEqual([
			`${STRAVA_API_BASE}/activities/${cheatActId}/streams?keys=${encodeURIComponent(STRAVA_STREAM_KEYS)}&key_by_type=true`,
		]);

		// 4b. Hoạt động bị loại bởi luật cứng (MANUAL) -> KHÔNG gọi /streams
		const whManual = await insertPendingActivityWebhook(athleteId, manualActId);
		const resManual = await processWebhookEvent(whManual, buildTestEnv(), {
			stravaFetch,
			now: () => NOW,
		});
		expect(resManual.outcome).toBe("synced");
		expect(streamCalls).toHaveLength(1);

		// Kiểm tra D1: chỉ có con số dẫn xuất, TUYỆT ĐỐI không có mảng toạ độ latlng hay mảng HR
		const storedAct = await env.DB.prepare(
			"SELECT * FROM activities WHERE id = ?1",
		)
			.bind(cheatActId)
			.first<Record<string, unknown>>();
		expect(storedAct?.streams_checked_at).toBe(NOW);
		expect(storedAct?.stream_hash).toMatch(/^[0-9a-f]{64}$/);
		expect(storedAct?.hr_coverage).toBe(1);
		expect(storedAct?.hr_speed_corr).toBe(0);
		expect(storedAct?.hr_warmup_rise).toBe(0);

		const serializedAct = JSON.stringify(storedAct);
		expect(serializedAct).not.toContain(String(RAW_LATLNG_CANARY[0]));
		expect(serializedAct).not.toContain(String(RAW_LATLNG_CANARY[1]));
		expect(serializedAct).not.toContain("[76,76");

		// Kết quả đã được chấm lại: bị loại bởi SPEED_IMPOSSIBLE, không còn PENDING_CHECKS, stats = 0 km
		const actResult = await env.DB.prepare(
			"SELECT auto_status, final_status, reasons_json, points_km FROM activity_results WHERE event_id = ?1 AND activity_id = ?2",
		)
			.bind(eventId, cheatActId)
			.first<{
				auto_status: string;
				final_status: string;
				reasons_json: string;
				points_km: number;
			}>();
		expect(actResult?.auto_status).toBe("rejected");
		const reasons = JSON.parse(actResult?.reasons_json ?? "[]") as string[];
		expect(reasons).toContain("SPEED_IMPOSSIBLE");
		expect(reasons).not.toContain("PENDING_CHECKS");
		expect(actResult?.points_km).toBe(0);

		const stats = await env.DB.prepare(
			"SELECT points_km, valid_activities FROM user_event_stats WHERE event_id = ?1 AND user_id = ?2",
		)
			.bind(eventId, userId)
			.first<{ points_km: number; valid_activities: number }>();
		expect(stats).toEqual({ points_km: 0, valid_activities: 0 });
	});

	it("5) skips streams when near Strava quota (>= 80%) unless risk >= 15, top 20, or distance > 15 km [PENDING_CHECKS]", async () => {
		const rulesAlways = structuredClone(DEFAULT_RULES);
		rulesAlways.anti_cheat.fetch_streams = "always";

		const nearQuotaInfo = {
			limit15min: 200,
			limitDaily: 2000,
			usage15min: 165, // 82.5% >= 80%
			usageDaily: 500,
		};

		// Kiểm tra hàm chính sách thuần cho cả 4 trường hợp khi sát quota
		expect(
			shouldFetchActivityStreams({
				rules: rulesAlways,
				autoStatus: "valid",
				riskScore: 0,
				distanceKm: 5,
				streamsCheckedAt: null,
				rateLimit: nearQuotaInfo,
				isInTop20: false,
			}),
		).toBe(false);

		expect(
			shouldFetchActivityStreams({
				rules: rulesAlways,
				autoStatus: "valid",
				riskScore: 15,
				distanceKm: 5,
				streamsCheckedAt: null,
				rateLimit: nearQuotaInfo,
				isInTop20: false,
			}),
		).toBe(true);

		expect(
			shouldFetchActivityStreams({
				rules: rulesAlways,
				autoStatus: "valid",
				riskScore: 0,
				distanceKm: 16,
				streamsCheckedAt: null,
				rateLimit: nearQuotaInfo,
				isInTop20: false,
			}),
		).toBe(true);

		expect(
			shouldFetchActivityStreams({
				rules: rulesAlways,
				autoStatus: "valid",
				riskScore: 0,
				distanceKm: 5,
				streamsCheckedAt: null,
				rateLimit: nearQuotaInfo,
				isInTop20: true,
			}),
		).toBe(true);

		// Kiểm tra tích hợp: VĐV ngoài top 20 (tạo 20 VĐV khác xếp trên), chạy 5.2 km bình thường khi usage=165/200 -> bỏ qua gọi streams, giữ PENDING_CHECKS
		const { athleteId, eventId } = await seedStreamsScenario(rulesAlways);
		for (let i = 1; i <= 20; i++) {
			const topU = await env.DB.prepare(
				"INSERT INTO users (strava_athlete_id, display_name) VALUES (?1, ?2) RETURNING id",
			)
				.bind(seq + 2000 + i, `Top ${i}`)
				.first<{ id: number }>();
			await env.DB.prepare(
				`INSERT INTO user_event_stats (
				   event_id, user_id, total_km, points_km, valid_days, valid_activities, finished, blocked, reached_at, updated_at
				 ) VALUES (?1, ?2, ?3, ?3, 5, 5, 0, 0, ?4, ?4)`,
			)
				.bind(eventId, topU?.id ?? 0, 50 + i, START_AT + 1000)
				.run();
		}

		const actId = seq + 950;
		let streamsCalled = false;

		const whId = await insertPendingActivityWebhook(athleteId, actId);
		const res = await processWebhookEvent(whId, buildTestEnv(), {
			stravaFetch: async (input) => {
				const url = new URL(new Request(input).url);
				if (url.pathname === `/api/v3/activities/${actId}`) {
					return new Response(
						JSON.stringify({
							...WATCH_RUN_DETAIL,
							id: actId,
							athlete: { id: athleteId, resource_state: 1 },
						}),
						{ status: 200, headers: rateLimitHeaders(165) }, // 82.5% quota
					);
				}
				if (url.pathname === `/api/v3/activities/${actId}/streams`) {
					streamsCalled = true;
					return new Response(JSON.stringify(GENUINE_RUNNER_STREAM), {
						status: 200,
						headers: rateLimitHeaders(166),
					});
				}
				return new Response("Not Found", { status: 404 });
			},
			now: () => NOW,
		});

		expect(res.outcome).toBe("synced");
		expect(streamsCalled).toBe(false);

		const actRow = await env.DB.prepare(
			"SELECT streams_checked_at FROM activities WHERE id = ?1",
		)
			.bind(actId)
			.first<{ streams_checked_at: number | null }>();
		expect(actRow?.streams_checked_at).toBeNull();

		const resRow = await env.DB.prepare(
			"SELECT auto_status, reasons_json FROM activity_results WHERE event_id = ?1 AND activity_id = ?2",
		)
			.bind(eventId, actId)
			.first<{ auto_status: string; reasons_json: string }>();
		expect(resRow?.auto_status).toBe("valid");
		expect(JSON.parse(resRow?.reasons_json ?? "[]")).toContain(
			"PENDING_CHECKS",
		);
	});
});
