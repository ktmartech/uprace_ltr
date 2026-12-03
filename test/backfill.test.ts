import {
	createExecutionContext,
	env,
	waitOnExecutionContext,
} from "cloudflare:test";
import { buildEventJoinStatements } from "@shared/event-cli";
import { DEFAULT_RULES, type Rules } from "@shared/rules";
import { beforeEach, describe, expect, it } from "vitest";
import { OAUTH_STATE_COOKIE } from "../src/auth/oauth";
import { resetEnvValidationCacheForTests } from "../src/env";
import { createApp } from "../src/index";
import {
	BACKFILL_FAILED_RETRY_SECONDS,
	enqueueUserBackfill,
	resumePendingBackfills,
	runUserBackfill,
} from "../src/strava/backfill";
import {
	STRAVA_TOKEN_URL,
	StravaApiError,
	StravaClient,
} from "../src/strava/client";
import {
	RIDE_DETAIL,
	WATCH_RUN_DETAIL,
	WATCH_RUN_POLYLINE,
} from "./fixtures/strava-activities";

const ORIGIN = "https://race.tenclb.vn";
const START_AT = 1_796_058_000; // 2026-12-01 00:00:00 +07:00
const END_AT = 1_798_736_399; // 2026-12-31 23:59:59 +07:00
// Mốc chạy backfill vào ngày 26/12/2026 (25 ngày sau khai mạc — đủ xa để kiểm tra không bị LATE_SYNC 72h oan)
const LATE_JOIN_NOW = START_AT + 25 * 86_400;

let seq = 9_100_000;

function makeSummaryItem(params: {
	id: number;
	athleteId: number;
	startAt: number;
	sportType?: string;
	distanceM?: number;
	movingTimeS?: number;
	elapsedTimeS?: number;
	deviceName?: string | null;
}) {
	const isoStart = new Date(params.startAt * 1000).toISOString();
	const sport = params.sportType ?? "Run";
	return {
		id: params.id,
		athlete: { id: params.athleteId, resource_state: 1 },
		name: `${sport} #${params.id}`,
		type: sport,
		sport_type: sport,
		distance: params.distanceM ?? 5000,
		moving_time: params.movingTimeS ?? 1650,
		elapsed_time: params.elapsedTimeS ?? 1700,
		total_elevation_gain: 12,
		start_date: isoStart,
		start_date_local: isoStart,
		utc_offset: 25_200,
		start_latlng: [10.78, 106.7],
		end_latlng: [10.78, 106.7],
		map: { summary_polyline: WATCH_RUN_POLYLINE },
		trainer: false,
		manual: false,
		private: false,
		visibility: "everyone" as const,
		flagged: false,
		gear_id: sport === "Ride" ? "b999999" : "g1582910",
		device_name: params.deviceName === undefined ? null : params.deviceName,
		average_speed: 3.03,
		max_speed: 4.2,
		has_heartrate: true,
		average_heartrate: 154,
		max_heartrate: 172,
	};
}

function makeDetailItem(params: {
	id: number;
	athleteId: number;
	startAt: number;
	sportType?: string;
	distanceM?: number;
	movingTimeS?: number;
	elapsedTimeS?: number;
}) {
	const isoStart = new Date(params.startAt * 1000).toISOString();
	const sport = params.sportType ?? "Run";
	return {
		...WATCH_RUN_DETAIL,
		id: params.id,
		athlete: { id: params.athleteId, resource_state: 1 },
		type: sport,
		sport_type: sport,
		distance: params.distanceM ?? 5000,
		moving_time: params.movingTimeS ?? 1650,
		elapsed_time: params.elapsedTimeS ?? 1700,
		start_date: isoStart,
		start_date_local: isoStart,
	};
}

function rateLimitHeaders(usage15: number, usageDaily = 500): HeadersInit {
	return {
		"content-type": "application/json",
		"X-RateLimit-Limit": "200,2000",
		"X-RateLimit-Usage": `${usage15},${usageDaily}`,
	};
}

async function seedParticipantAndEvent(opts?: {
	rules?: Rules;
	eventStatus?: "upcoming" | "running" | "grace";
	startAt?: number;
	endAt?: number;
}) {
	seq += 500;
	const athleteId = seq + 1;

	const user = await env.DB.prepare(
		"INSERT INTO users (strava_athlete_id, display_name, sex, status, consent_at) VALUES (?1, 'VĐV Backfill', 'M', 'active', ?2) RETURNING id",
	)
		.bind(athleteId, START_AT)
		.first<{ id: number }>();
	const userId = user?.id ?? 0;

	const client = new StravaClient({
		db: env.DB,
		clientId: env.STRAVA_CLIENT_ID,
		clientSecret: env.STRAVA_CLIENT_SECRET,
		tokenEncKey: env.TOKEN_ENC_KEY,
		now: () => LATE_JOIN_NOW,
	});
	await client.storeTokens(userId, {
		access_token: `tok-bf-${athleteId}`,
		refresh_token: `ref-bf-${athleteId}`,
		expires_at: LATE_JOIN_NOW + 7200,
		scope: "read,activity:read_all",
	});

	const evStart = opts?.startAt ?? START_AT;
	const evEnd = opts?.endAt ?? END_AT;
	const event = await env.DB.prepare(
		`INSERT INTO events (
		   slug, name, timezone, registration_open_at, start_at, end_at,
		   status, rules_json, published
		 ) VALUES (?1, 'Giải Backfill T2.10', 'Asia/Ho_Chi_Minh', ?2, ?3, ?4, ?5, ?6, 1)
		 RETURNING id`,
	)
		.bind(
			`ev-bf-${seq}`,
			evStart - 86_400,
			evStart,
			evEnd,
			opts?.eventStatus ?? "running",
			JSON.stringify(opts?.rules ?? DEFAULT_RULES),
		)
		.first<{ id: number }>();
	const eventId = event?.id ?? 0;

	await env.DB.prepare(
		"INSERT INTO event_participants (event_id, user_id, team_id, joined_at) VALUES (?1, ?2, NULL, ?3)",
	)
		.bind(eventId, userId, LATE_JOIN_NOW)
		.run();

	return { userId, athleteId, eventId };
}

describe("T2.10 — Strava Backfill pagination, quota pause/resume & LATE_SYNC protection", () => {
	beforeEach(async () => {
		resetEnvValidationCacheForTests();
		await env.DB.prepare("DELETE FROM backfill_jobs").run();
	});

	it("1) paginates 3 non-empty pages (100/page) and stops immediately on empty page 4 [BR-02, BR-08]", async () => {
		const rulesNoDetail = structuredClone(DEFAULT_RULES);
		rulesNoDetail.split_check.enabled = false;
		const { userId, athleteId, eventId } = await seedParticipantAndEvent({
			rules: rulesNoDetail,
		});

		const allItems = Array.from({ length: 240 }, (_, i) =>
			makeSummaryItem({
				id: seq + 1000 + i,
				athleteId,
				// Rải đều các buổi chạy cách nhau 2 giờ trong 20 ngày đầu giải (nằm trọn trong [START_AT, LATE_JOIN_NOW])
				startAt: START_AT + 3600 + i * 2 * 3600,
				distanceM: 3000,
				movingTimeS: 1050,
				elapsedTimeS: 1080,
				deviceName: "Garmin Forerunner 265",
			}),
		);
		// Thêm 1 hoạt động ngoài cửa sổ sự kiện (trước START_AT) để xác nhận không lưu nhầm
		const outOfWindowItem = makeSummaryItem({
			id: seq + 9999,
			athleteId,
			startAt: START_AT - 86_400,
			deviceName: "Garmin Forerunner 265",
		});

		const pages: Record<number, unknown[]> = {
			1: allItems.slice(0, 100),
			2: allItems.slice(100, 200),
			3: [...allItems.slice(200, 240), outOfWindowItem],
			4: [],
		};

		const requestedPages: number[] = [];
		const stravaFetch: typeof fetch = async (input) => {
			const url = new URL(new Request(input).url);
			if (url.pathname === "/api/v3/athlete/activities") {
				expect(url.searchParams.get("per_page")).toBe("100");
				expect(url.searchParams.get("after")).toBe(String(START_AT));
				expect(url.searchParams.get("before")).toBe(String(LATE_JOIN_NOW));
				const p = Number(url.searchParams.get("page"));
				requestedPages.push(p);
				return new Response(JSON.stringify(pages[p] ?? []), {
					status: 200,
					headers: rateLimitHeaders(20 + p),
				});
			}
			throw new Error(`Unexpected detail call: ${url.toString()}`);
		};

		const res = await runUserBackfill(userId, env, {
			stravaFetch,
			now: () => LATE_JOIN_NOW,
		});

		expect(res).toEqual({
			userId,
			outcome: "completed",
			pagesFetched: 4,
			summariesUpserted: 240,
			detailsFetched: 0,
			stravaCalls: 4,
			nextPage: null,
			pendingDetailCount: 0,
		});
		// Phải dừng đúng ở trang 4 rỗng, không bao giờ gọi trang 5
		expect(requestedPages).toEqual([1, 2, 3, 4]);

		const storedCount = await env.DB.prepare(
			"SELECT COUNT(*) AS cnt FROM activities WHERE user_id = ?1",
		)
			.bind(userId)
			.first<{ cnt: number }>();
		expect(storedCount?.cnt).toBe(240);

		const stats = await env.DB.prepare(
			"SELECT valid_activities, total_km FROM user_event_stats WHERE event_id = ?1 AND user_id = ?2",
		)
			.bind(eventId, userId)
			.first<{ valid_activities: number; total_km: number }>();
		expect(stats?.valid_activities).toBeGreaterThan(0);
		expect(stats?.total_km).toBeGreaterThan(0);
	});

	it("2) pauses on isNearLimit (>= 80% Strava quota), persists cursor in backfill_jobs, and resumes cleanly without repeating pages", async () => {
		const { userId, athleteId, eventId } = await seedParticipantAndEvent();

		const page1 = [
			makeSummaryItem({
				id: seq + 2001,
				athleteId,
				startAt: START_AT + 10_000,
				distanceM: 5000,
			}),
			makeSummaryItem({
				id: seq + 2002,
				athleteId,
				startAt: START_AT + 96_400,
				distanceM: 6000,
			}),
		];
		const page2 = [
			makeSummaryItem({
				id: seq + 2003,
				athleteId,
				startAt: START_AT + 182_800,
				distanceM: 7000,
			}),
		];

		let quotaHigh = true;
		const callLog: string[] = [];

		const stravaFetch: typeof fetch = async (input) => {
			const url = new URL(new Request(input).url);
			if (url.pathname === "/api/v3/athlete/activities") {
				const page = Number(url.searchParams.get("page"));
				callLog.push(`list:p${page}`);
				const body = page === 1 ? page1 : page === 2 ? page2 : [];
				// Ở lần chạy 1, ngay sau trang 1 header báo 165/200 (> 80%) -> tạm dừng!
				const usage15 = quotaHigh ? 165 : 15;
				return new Response(JSON.stringify(body), {
					status: 200,
					headers: rateLimitHeaders(usage15),
				});
			}

			const match = /^\/api\/v3\/activities\/(\d+)$/.exec(url.pathname);
			if (match) {
				const id = Number(match[1]);
				callLog.push(`detail:${id}`);
				const found = [...page1, ...page2].find((item) => item.id === id);
				return new Response(
					JSON.stringify(
						makeDetailItem({
							id,
							athleteId,
							startAt: found?.start_date
								? Math.floor(Date.parse(found.start_date) / 1000)
								: START_AT + 10_000,
							distanceM: found?.distance ?? 5000,
						}),
					),
					{
						status: 200,
						headers: rateLimitHeaders(quotaHigh ? 166 : 20),
					},
				);
			}
			return new Response("Not Found", { status: 404 });
		};

		// Lần chạy 1: chạm ngưỡng gần quota ngay sau trang 1 -> dừng & lưu tiến độ
		const firstAttempt = await runUserBackfill(userId, env, {
			stravaFetch,
			now: () => LATE_JOIN_NOW,
		});
		expect(firstAttempt.outcome).toBe("paused_near_limit");
		expect(firstAttempt.nextPage).toBe(2);
		expect(firstAttempt.pendingDetailCount).toBe(2);
		expect(callLog).toEqual(["list:p1"]);

		const savedJob = await env.DB.prepare(
			"SELECT status, next_page, pending_detail_ids_json FROM backfill_jobs WHERE user_id = ?1",
		)
			.bind(userId)
			.first<{
				status: string;
				next_page: number;
				pending_detail_ids_json: string;
			}>();
		expect(savedJob).toEqual({
			status: "pending",
			next_page: 2,
			pending_detail_ids_json: JSON.stringify([seq + 2001, seq + 2002]),
		});

		// Lần chạy 2 (mô phỏng cron T2.12 khi cửa sổ 15 phút đã reset): tiếp tục đúng từ trang 2, KHÔNG gọi lại trang 1
		quotaHigh = false;
		const resumed = await resumePendingBackfills(env, {
			stravaFetch,
			now: () => LATE_JOIN_NOW + 300,
		});
		expect(resumed.processedUsers).toBe(1);
		expect(resumed.results[0]?.outcome).toBe("completed");
		expect(callLog).toEqual([
			"list:p1",
			"list:p2",
			"list:p3",
			`detail:${seq + 2001}`,
			`detail:${seq + 2002}`,
			`detail:${seq + 2003}`,
		]);

		const finishedJob = await env.DB.prepare(
			"SELECT status, next_page, pending_detail_ids_json FROM backfill_jobs WHERE user_id = ?1",
		)
			.bind(userId)
			.first<{
				status: string;
				next_page: number;
				pending_detail_ids_json: string;
			}>();
		expect(finishedJob).toEqual({
			status: "done",
			next_page: 0,
			pending_detail_ids_json: "[]",
		});

		const stats = await env.DB.prepare(
			"SELECT valid_activities, total_km FROM user_event_stats WHERE event_id = ?1 AND user_id = ?2",
		)
			.bind(eventId, userId)
			.first<{ valid_activities: number; total_km: number }>();
		expect(stats?.valid_activities).toBe(3);
		expect(stats?.total_km).toBeCloseTo(18, 5);
	});

	it("3) assigns first_seen_at = start_at + elapsed_time_s so old valid activities are NOT falsely rejected as LATE_SYNC [BR-08, LATE_SYNC]", async () => {
		const { userId, athleteId, eventId } = await seedParticipantAndEvent();
		// Hoạt động diễn ra ngày 02/12 (18 ngày trước thời điểm backfill ngày 20/12 > hạn sync 72h)
		const oldRunStartAt = START_AT + 86_400;
		const elapsedSec = 1715;
		const oldRunId = seq + 3001;

		const stravaFetch: typeof fetch = async (input) => {
			const url = new URL(new Request(input).url);
			if (url.pathname === "/api/v3/athlete/activities") {
				const page = Number(url.searchParams.get("page"));
				if (page === 1) {
					return new Response(
						JSON.stringify([
							makeSummaryItem({
								id: oldRunId,
								athleteId,
								startAt: oldRunStartAt,
								distanceM: 5240.6,
								movingTimeS: 1682,
								elapsedTimeS: elapsedSec,
							}),
						]),
						{ status: 200, headers: rateLimitHeaders(10) },
					);
				}
				return new Response("[]", {
					status: 200,
					headers: rateLimitHeaders(11),
				});
			}
			if (url.pathname === `/api/v3/activities/${oldRunId}`) {
				return new Response(
					JSON.stringify(
						makeDetailItem({
							id: oldRunId,
							athleteId,
							startAt: oldRunStartAt,
							distanceM: 5240.6,
							movingTimeS: 1682,
							elapsedTimeS: elapsedSec,
						}),
					),
					{ status: 200, headers: rateLimitHeaders(12) },
				);
			}
			return new Response("Not Found", { status: 404 });
		};

		const res = await runUserBackfill(userId, env, {
			stravaFetch,
			now: () => LATE_JOIN_NOW,
		});
		expect(res.outcome).toBe("completed");
		expect(res.detailsFetched).toBe(1);

		const actRow = await env.DB.prepare(
			"SELECT start_at, elapsed_time_s, first_seen_at FROM activities WHERE id = ?1",
		)
			.bind(oldRunId)
			.first<{
				start_at: number;
				elapsed_time_s: number;
				first_seen_at: number;
			}>();
		expect(actRow).toEqual({
			start_at: oldRunStartAt,
			elapsed_time_s: elapsedSec,
			first_seen_at: oldRunStartAt + elapsedSec,
		});

		const evalRow = await env.DB.prepare(
			"SELECT auto_status, final_status, reasons_json, points_km FROM activity_results WHERE event_id = ?1 AND activity_id = ?2",
		)
			.bind(eventId, oldRunId)
			.first<{
				auto_status: string;
				final_status: string;
				reasons_json: string;
				points_km: number;
			}>();
		expect(evalRow?.auto_status).toBe("valid");
		expect(evalRow?.final_status).toBe("valid");
		expect(JSON.parse(evalRow?.reasons_json ?? "[]")).not.toContain(
			"LATE_SYNC",
		);
		expect(evalRow?.points_km).toBeCloseTo(5.2406, 5);
	});

	it("4) records exact Strava API call count for 30 activities (20 Run + 10 Ride): 22 calls with split_check=true vs 2 calls when detail not needed", async () => {
		// 4a. DEFAULT_RULES (split_check.enabled = true): chỉ gọi getActivity cho 20 Run hợp lệ, bỏ qua 10 Ride -> đúng 2 + 20 = 22 calls
		const caseA = await seedParticipantAndEvent({ rules: DEFAULT_RULES });
		const thirtyMixedA = [
			...Array.from({ length: 20 }, (_, i) =>
				makeSummaryItem({
					id: caseA.athleteId + 100 + i,
					athleteId: caseA.athleteId,
					startAt: START_AT + 3600 + i * 21_600,
					sportType: "Run",
					distanceM: 5000,
				}),
			),
			...Array.from({ length: 10 }, (_, i) => ({
				...RIDE_DETAIL,
				id: caseA.athleteId + 200 + i,
				athlete: { id: caseA.athleteId, resource_state: 1 },
				start_date: new Date(
					(START_AT + 7200 + i * 21_600) * 1000,
				).toISOString(),
			})),
		];

		let detailCallsForRide = 0;
		const resWithSplits = await runUserBackfill(caseA.userId, env, {
			stravaFetch: async (input) => {
				const url = new URL(new Request(input).url);
				if (url.pathname === "/api/v3/athlete/activities") {
					const p = Number(url.searchParams.get("page"));
					return new Response(JSON.stringify(p === 1 ? thirtyMixedA : []), {
						status: 200,
						headers: rateLimitHeaders(10 + p),
					});
				}
				const m = /^\/api\/v3\/activities\/(\d+)$/.exec(url.pathname);
				const actId = Number(m?.[1] ?? 0);
				if (actId >= caseA.athleteId + 200) {
					detailCallsForRide += 1;
				}
				return new Response(
					JSON.stringify(
						makeDetailItem({
							id: actId,
							athleteId: caseA.athleteId,
							startAt: START_AT + 3600,
						}),
					),
					{ status: 200, headers: rateLimitHeaders(30) },
				);
			},
			now: () => LATE_JOIN_NOW,
		});

		expect(detailCallsForRide).toBe(0);
		expect(resWithSplits.summariesUpserted).toBe(30);
		expect(resWithSplits.detailsFetched).toBe(20);
		expect(resWithSplits.stravaCalls).toBe(22); // 2 list pages (p1 + p2 empty) + 20 Run details

		// 4b. Luật tắt split_check + tắt dedupe/anti_cheat -> 0 detail calls, chỉ tốn đúng 2 list calls cho 30 hoạt động
		const lightRules = structuredClone(DEFAULT_RULES);
		lightRules.split_check.enabled = false;
		lightRules.dedupe.enabled = false;
		lightRules.anti_cheat.enabled = false;

		const caseB = await seedParticipantAndEvent({ rules: lightRules });
		const thirtyMixedB = Array.from({ length: 30 }, (_, i) =>
			makeSummaryItem({
				id: caseB.athleteId + 300 + i,
				athleteId: caseB.athleteId,
				startAt: START_AT + 3600 + i * 21_600,
				sportType: i < 20 ? "Run" : "Ride",
			}),
		);

		const resWithoutDetails = await runUserBackfill(caseB.userId, env, {
			stravaFetch: async (input) => {
				const url = new URL(new Request(input).url);
				if (url.pathname === "/api/v3/athlete/activities") {
					const p = Number(url.searchParams.get("page"));
					return new Response(JSON.stringify(p === 1 ? thirtyMixedB : []), {
						status: 200,
						headers: rateLimitHeaders(5 + p),
					});
				}
				throw new Error(`Unexpected detail call: ${url.toString()}`);
			},
			now: () => LATE_JOIN_NOW,
		});

		expect(resWithoutDetails.summariesUpserted).toBe(30);
		expect(resWithoutDetails.detailsFetched).toBe(0);
		expect(resWithoutDetails.stravaCalls).toBe(2);
	});

	it("5) triggers backfill on first OAuth login via waitUntil (not on subsequent active re-login) and via event:join queue", async () => {
		seq += 500;
		const newAthleteId = seq + 77;
		const triggeredUsers: number[] = [];

		const stravaFetch: typeof fetch = async (input) => {
			const url = new Request(input).url;
			if (url === STRAVA_TOKEN_URL) {
				return Response.json({
					token_type: "Bearer",
					access_token: "oauth-acc",
					refresh_token: "oauth-ref",
					expires_at: LATE_JOIN_NOW + 21_600,
					athlete: {
						id: newAthleteId,
						firstname: "Minh",
						lastname: "Trần",
						sex: "M",
					},
				});
			}
			throw new Error(`Unexpected fetch: ${url}`);
		};

		const app = createApp({
			stravaFetch,
			now: () => LATE_JOIN_NOW,
			requestLogSink: () => {},
			runBackfill: async (uid) => {
				triggeredUsers.push(uid);
			},
		});

		// Lần đăng nhập đầu tiên -> kích hoạt runBackfill trong waitUntil
		const start1 = await app.fetch(new Request(`${ORIGIN}/auth/strava`), env);
		const setCookie1 = start1.headers.getSetCookie()[0] ?? "";
		const state1 =
			setCookie1.split(";")[0]?.slice(`${OAUTH_STATE_COOKIE}=`.length) ?? "";

		const ctx1 = createExecutionContext();
		const cb1 = await app.fetch(
			new Request(
				`${ORIGIN}/auth/strava/callback?code=c1&state=${state1}&scope=read,activity:read_all`,
				{ headers: { Cookie: `${OAUTH_STATE_COOKIE}=${state1}` } },
			),
			env,
			ctx1,
		);
		expect(cb1.status).toBe(302);
		await waitOnExecutionContext(ctx1);
		expect(triggeredUsers).toHaveLength(1);

		// Lần đăng nhập thứ hai (user đã active) -> KHÔNG kích hoạt backfill lần đầu nữa
		const start2 = await app.fetch(new Request(`${ORIGIN}/auth/strava`), env);
		const setCookie2 = start2.headers.getSetCookie()[0] ?? "";
		const state2 =
			setCookie2.split(";")[0]?.slice(`${OAUTH_STATE_COOKIE}=`.length) ?? "";

		const ctx2 = createExecutionContext();
		const cb2 = await app.fetch(
			new Request(
				`${ORIGIN}/auth/strava/callback?code=c2&state=${state2}&scope=read,activity:read_all`,
				{ headers: { Cookie: `${OAUTH_STATE_COOKIE}=${state2}` } },
			),
			env,
			ctx2,
		);
		expect(cb2.status).toBe(302);
		await waitOnExecutionContext(ctx2);
		expect(triggeredUsers).toHaveLength(1);

		// Khi tham gia sự kiện qua event:join -> xếp hàng backfill_jobs từ min(start_at) của các sự kiện upcoming/running/grace
		const loggedInUserId = triggeredUsers[0] ?? 0;
		const evGrace = await env.DB.prepare(
			`INSERT INTO events (slug, name, timezone, registration_open_at, start_at, end_at, status, rules_json, published)
			 VALUES (?1, 'Giải Grace Sớm', 'Asia/Ho_Chi_Minh', ?2, ?3, ?4, 'grace', ?5, 1) RETURNING id`,
		)
			.bind(
				`ev-grace-${seq}`,
				START_AT - 200_000,
				START_AT - 86_400, // sớm hơn START_AT 1 ngày -> min(start_at) = START_AT - 86_400
				END_AT,
				JSON.stringify(DEFAULT_RULES),
			)
			.first<{ id: number }>();

		for (const sql of buildEventJoinStatements({
			eventId: evGrace?.id ?? 0,
			userId: loggedInUserId,
			teamId: null,
		})) {
			await env.DB.prepare(sql).run();
		}

		let observedAfterParam: string | null = null;
		const joinResume = await resumePendingBackfills(env, {
			stravaFetch: async (input) => {
				const url = new URL(new Request(input).url);
				observedAfterParam = url.searchParams.get("after");
				return new Response("[]", {
					status: 200,
					headers: rateLimitHeaders(5),
				});
			},
			now: () => LATE_JOIN_NOW,
		});
		expect(joinResume.processedUsers).toBe(1);
		expect(observedAfterParam).toBe(String(START_AT - 86_400));
	});

	it("6) keeps backfill_jobs in pending on transient Strava 5xx/network failure so cron resumes it later (T2.14 review fix)", async () => {
		const { userId, athleteId } = await seedParticipantAndEvent();
		let failWith503 = true;

		const transientSource = {
			name: "strava" as const,
			async listActivities() {
				if (failWith503) {
					throw new StravaApiError(503, "Strava returned 503 after 3 retries");
				}
				return { activities: [], rateLimit: null };
			},
			async getActivity() {
				return { activity: null, rateLimit: null };
			},
			async listAllActivities() {
				return {
					activities: [],
					nextPage: null,
					stoppedEarly: false,
					rateLimit: null,
				};
			},
		};

		const firstRes = await runUserBackfill(userId, env, {
			activitySource: transientSource,
			now: () => LATE_JOIN_NOW,
		});
		expect(firstRes.outcome).toBe("failed");
		expect(firstRes.errorCode).toBe("STRAVA_HTTP_503");

		const jobAfterOutage = await env.DB.prepare(
			"SELECT status, next_page, last_error FROM backfill_jobs WHERE user_id = ?1",
		)
			.bind(userId)
			.first<{
				status: string;
				next_page: number;
				last_error: string | null;
			}>();
		expect(jobAfterOutage).toEqual({
			status: "pending",
			next_page: 1,
			last_error: "STRAVA_HTTP_503",
		});

		failWith503 = false;
		const recovered = await resumePendingBackfills(env, {
			activitySource: transientSource,
			now: () => LATE_JOIN_NOW + 300,
		});
		expect(recovered.processedUsers).toBe(1);
		expect(recovered.results[0]?.outcome).toBe("completed");
		expect(athleteId).toBeGreaterThan(0);
	});

	it("retries failed jobs after the cooldown, but never ones that need a Strava reconnect", async () => {
		const { userId } = await seedParticipantAndEvent();
		const emptySource = {
			name: "strava" as const,
			async listActivities() {
				return { activities: [], rateLimit: null };
			},
			async getActivity() {
				return { activity: null, rateLimit: null };
			},
			async listAllActivities() {
				return {
					activities: [],
					nextPage: null,
					stoppedEarly: false,
					rateLimit: null,
				};
			},
		};
		await env.DB.prepare("DELETE FROM backfill_jobs").run();
		const fail = async (lastError: string) => {
			await enqueueUserBackfill(env.DB, userId, LATE_JOIN_NOW);
			await env.DB.prepare(
				"UPDATE backfill_jobs SET status = 'failed', last_error = ?1 WHERE user_id = ?2",
			)
				.bind(lastError, userId)
				.run();
		};
		const resumeAt = (now: number) =>
			resumePendingBackfills(env, {
				activitySource: emptySource,
				now: () => now,
			});
		const later = LATE_JOIN_NOW + BACKFILL_FAILED_RETRY_SECONDS;

		await fail("STRAVA_MALFORMED_RESPONSE");
		expect((await resumeAt(later - 1)).processedUsers).toBe(0);
		const retried = await resumeAt(later);
		expect(retried.results.map((r) => r.outcome)).toEqual(["completed"]);

		await fail("STRAVA_REAUTH_REQUIRED");
		expect((await resumeAt(later + 86_400)).processedUsers).toBe(0);
	});
});
