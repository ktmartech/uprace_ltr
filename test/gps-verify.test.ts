// Xác minh GPS qua streams khi Strava trả bản tóm tắt không có tuyến đường (BR-06, docs/09 §4).
import { env } from "cloudflare:test";
import { DEFAULT_RULES, type Rules } from "@shared/rules";
import { beforeEach, describe, expect, it } from "vitest";
import { prepareUpsertActivity } from "../src/activities/repo";
import { CRON_EVERY_5_MIN, runCronSchedule } from "../src/cron";
import { type Env, resetEnvValidationCacheForTests } from "../src/env";
import { evaluateUserAllEvents } from "../src/scoring/evaluate-user";
import { STRAVA_API_BASE, StravaClient } from "../src/strava/client";
import { mapActivity } from "../src/strava/mapper";
import { processWebhookEvent } from "../src/webhooks/process";
import { WATCH_RUN_DETAIL } from "./fixtures/strava-activities";
import {
	GENUINE_RUNNER_STREAM,
	RAW_LATLNG_CANARY,
} from "./fixtures/strava-streams";

const START_AT = 1_796_058_000;
const END_AT = 1_798_736_399;
const NOW = 1_796_500_000;
const FIRST_SEEN = 1_796_252_100;

let seq = 6_100_000;

function buildTestEnv(): Env {
	return { ...env, STRAVA_SUBSCRIPTION_ID: 120_475 };
}

const OFF_RULES: Rules = {
	...DEFAULT_RULES,
	anti_cheat: { ...DEFAULT_RULES.anti_cheat, fetch_streams: "off" },
};

async function seedScenario(rules: Rules = OFF_RULES) {
	seq += 50;
	const athleteId = seq + 1;
	const activityId = seq + 2;

	const user = await env.DB.prepare(
		"INSERT INTO users (strava_athlete_id, display_name, sex, status, consent_at) VALUES (?1, 'VĐV GPS', 'M', 'active', ?2) RETURNING id",
	)
		.bind(athleteId, START_AT)
		.first<{ id: number }>();
	const userId = user?.id ?? 0;

	await new StravaClient({
		db: env.DB,
		clientId: env.STRAVA_CLIENT_ID,
		clientSecret: env.STRAVA_CLIENT_SECRET,
		tokenEncKey: env.TOKEN_ENC_KEY,
		now: () => NOW,
	}).storeTokens(userId, {
		access_token: `tok-gps-${athleteId}`,
		refresh_token: `ref-gps-${athleteId}`,
		expires_at: NOW + 7200,
		scope: "read,activity:read_all",
	});

	const event = await env.DB.prepare(
		`INSERT INTO events (
		   slug, name, timezone, registration_open_at, start_at, end_at,
		   status, rules_json, published
		 ) VALUES (?1, 'Giải GPS', 'Asia/Ho_Chi_Minh', ?2, ?3, ?4, 'running', ?5, 1)
		 RETURNING id`,
	)
		.bind(
			`ev-gps-${seq}`,
			START_AT - 86_400,
			START_AT,
			END_AT,
			JSON.stringify(rules),
		)
		.first<{ id: number }>();
	const eventId = event?.id ?? 0;

	await env.DB.prepare(
		"INSERT INTO event_participants (event_id, user_id, joined_at) VALUES (?1, ?2, ?3)",
	)
		.bind(eventId, userId, START_AT)
		.run();

	const detail = {
		...WATCH_RUN_DETAIL,
		id: activityId,
		athlete: { id: athleteId, resource_state: 1 },
		map: { id: "a", summary_polyline: "", polyline: "" },
		start_latlng: [],
		end_latlng: [],
	};

	return { userId, athleteId, activityId, eventId, detail };
}

function stravaMock(
	activityId: number,
	detail: unknown,
	streams: unknown,
	calls: string[],
): typeof fetch {
	return async (input) => {
		const url = new URL(new Request(input).url);
		calls.push(url.pathname);
		const base = new URL(STRAVA_API_BASE).pathname;
		if (url.pathname === `${base}/activities/${activityId}`) {
			return Response.json(detail);
		}
		if (url.pathname === `${base}/activities/${activityId}/streams`) {
			return Response.json(streams);
		}
		return new Response("Not Found", { status: 404 });
	};
}

async function runCreateWebhook(
	athleteId: number,
	activityId: number,
	stravaFetch: typeof fetch,
) {
	const row = await env.DB.prepare(
		`INSERT INTO webhook_events (
		   object_type, object_id, aspect_type, owner_id, event_time, status, received_at
		 ) VALUES ('activity', ?1, 'create', ?2, ?3, 'pending', ?4) RETURNING id`,
	)
		.bind(activityId, athleteId, FIRST_SEEN, NOW)
		.first<{ id: number }>();
	return processWebhookEvent(row?.id ?? 0, buildTestEnv(), {
		stravaFetch,
		now: () => NOW,
		logSink: () => {},
	});
}

function readActivity(activityId: number) {
	return env.DB.prepare(
		"SELECT has_gps, stream_hash, metrics_json, streams_checked_at FROM activities WHERE id = ?1",
	)
		.bind(activityId)
		.first<{
			has_gps: number;
			stream_hash: string | null;
			metrics_json: string | null;
			streams_checked_at: number | null;
		}>();
}

function readResult(eventId: number, activityId: number) {
	return env.DB.prepare(
		"SELECT auto_status, final_status, reasons_json FROM activity_results WHERE event_id = ?1 AND activity_id = ?2",
	)
		.bind(eventId, activityId)
		.first<{
			auto_status: string;
			final_status: string;
			reasons_json: string;
		}>();
}

/** Hoạt động đã lưu từ trước (backfill / dữ liệu cũ) đang bị NO_GPS. */
async function storeRejected(s: Awaited<ReturnType<typeof seedScenario>>) {
	const row = await mapActivity(s.detail, {
		userId: s.userId,
		firstSeenAt: FIRST_SEEN,
		now: NOW,
	});
	await prepareUpsertActivity(env.DB, row).run();
	await evaluateUserAllEvents(env.DB, s.userId, NOW);
	return row;
}

describe("BR-06 — xác minh GPS qua streams", () => {
	beforeEach(() => {
		resetEnvValidationCacheForTests();
	});

	it("webhook: tuyến đường rỗng nhưng streams có latlng → has_gps = 1, không còn NO_GPS", async () => {
		const s = await seedScenario();
		const calls: string[] = [];
		await runCreateWebhook(
			s.athleteId,
			s.activityId,
			stravaMock(s.activityId, s.detail, GENUINE_RUNNER_STREAM, calls),
		);

		expect(calls.filter((p) => p.endsWith("/streams"))).toHaveLength(1);
		const act = await readActivity(s.activityId);
		expect(act?.has_gps).toBe(1);
		expect(act?.stream_hash).toMatch(/^[0-9a-f]{64}$/);
		expect(act?.streams_checked_at).toBe(NOW);
		// fetch_streams = off → không lưu chỉ số dẫn xuất
		expect(act?.metrics_json).toBeNull();
		expect(JSON.stringify(act)).not.toContain(RAW_LATLNG_CANARY);
		const res = await readResult(s.eventId, s.activityId);
		expect(res?.reasons_json).not.toContain("NO_GPS");
		expect(res?.final_status).not.toBe("rejected");
	});

	it("webhook: streams không có latlng → giữ NO_GPS và không hỏi lại ở cron", async () => {
		const s = await seedScenario();
		const calls: string[] = [];
		const mock = stravaMock(
			s.activityId,
			s.detail,
			{ time: { data: [0, 1, 2] } },
			calls,
		);
		await runCreateWebhook(s.athleteId, s.activityId, mock);
		await runCronSchedule(CRON_EVERY_5_MIN, buildTestEnv(), {
			stravaFetch: mock,
			now: () => NOW,
			cronLogSink: () => {},
		});

		expect(calls.filter((p) => p.endsWith("/streams"))).toHaveLength(1);
		const act = await readActivity(s.activityId);
		expect(act?.has_gps).toBe(0);
		expect(act?.streams_checked_at).toBe(NOW);
		const res = await readResult(s.eventId, s.activityId);
		expect(res?.reasons_json).toContain("NO_GPS");
	});

	it("cron: hoạt động cũ đang bị NO_GPS được xác minh lại và chấm lại", async () => {
		const s = await seedScenario();
		await storeRejected(s);
		expect((await readResult(s.eventId, s.activityId))?.final_status).toBe(
			"rejected",
		);

		const calls: string[] = [];
		await runCronSchedule(CRON_EVERY_5_MIN, buildTestEnv(), {
			stravaFetch: stravaMock(
				s.activityId,
				s.detail,
				GENUINE_RUNNER_STREAM,
				calls,
			),
			now: () => NOW,
			cronLogSink: () => {},
		});

		expect((await readActivity(s.activityId))?.has_gps).toBe(1);
		expect(
			(await readResult(s.eventId, s.activityId))?.reasons_json,
		).not.toContain("NO_GPS");
	});

	it("đồng bộ lại cùng tuyến không ghi has_gps về 0", async () => {
		const s = await seedScenario();
		const row = await storeRejected(s);
		await runCronSchedule(CRON_EVERY_5_MIN, buildTestEnv(), {
			stravaFetch: stravaMock(
				s.activityId,
				s.detail,
				GENUINE_RUNNER_STREAM,
				[],
			),
			now: () => NOW,
			cronLogSink: () => {},
		});

		await prepareUpsertActivity(env.DB, row).run();
		expect((await readActivity(s.activityId))?.has_gps).toBe(1);

		// Cự ly đổi → tuyến phải xác minh lại
		await prepareUpsertActivity(env.DB, {
			...row,
			distance_m: row.distance_m + 500,
		}).run();
		const act = await readActivity(s.activityId);
		expect(act?.has_gps).toBe(0);
		expect(act?.streams_checked_at).toBeNull();
	});

	it("BR-14: xác minh GPS không ghi đè quyết định override của admin", async () => {
		const s = await seedScenario();
		await storeRejected(s);
		await env.DB.prepare(
			"UPDATE activity_results SET override_status = 'rejected', final_status = 'rejected' WHERE event_id = ?1 AND activity_id = ?2",
		)
			.bind(s.eventId, s.activityId)
			.run();

		await runCronSchedule(CRON_EVERY_5_MIN, buildTestEnv(), {
			stravaFetch: stravaMock(
				s.activityId,
				s.detail,
				GENUINE_RUNNER_STREAM,
				[],
			),
			now: () => NOW,
			cronLogSink: () => {},
		});

		expect((await readResult(s.eventId, s.activityId))?.final_status).toBe(
			"rejected",
		);
	});
});
