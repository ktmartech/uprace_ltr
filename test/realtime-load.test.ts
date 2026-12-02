import { env, runDurableObjectAlarm } from "cloudflare:test";
import {
	wsHelloMessageSchema,
	wsLeaderboardMessageSchema,
	wsTeamLeaderboardMessageSchema,
} from "@shared/leaderboard";
import { CONSENT_VERSION } from "@shared/me";
import { DEFAULT_RULES } from "@shared/rules";
import { generateSignedCookie } from "hono/cookie";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { randomId } from "../src/auth/crypto";
import {
	SESSION_COOKIE_NAME,
	SESSION_ID_BYTES,
	SESSION_TTL_SECONDS,
} from "../src/auth/session";
import { type Env, resetEnvValidationCacheForTests } from "../src/env";
import { createApp } from "../src/index";
import { notifyLeaderboard } from "../src/services/notify-leaderboard";
import {
	atOrThrow,
	attachLiveSocket,
	cleanupRealtimeRoomsAndSockets,
	getRoomStub,
} from "./helpers/realtime-ws";

const APP_ORIGIN = "https://race.tenclb.vn";
const CLIENT_COUNT = 100;
const START_AT = 1_796_058_000;
const END_AT = 1_798_736_399;
const NOW = 1_796_500_000;

let seq = 98_000_000;
function nextSeq(): number {
	seq += 1;
	return seq;
}

const activeClientSockets: WebSocket[] = [];
const activeRoomEventIds = new Set<number>();

function buildTestEnv(): Env {
	return {
		...env,
		APP_URL: APP_ORIGIN,
	};
}

interface ConnectedLoadClient {
	readonly userId: number;
	readonly status: number;
	readonly ws: WebSocket;
	readonly messages: string[];
	readonly errorCount: () => number;
	readonly waitForCount: (
		targetCount: number,
		timeoutMs?: number,
	) => Promise<void>;
}

beforeEach(() => {
	resetEnvValidationCacheForTests();
});

afterEach(async () => {
	vi.restoreAllMocks();
	await cleanupRealtimeRoomsAndSockets(activeClientSockets, activeRoomEventIds);
});

describe("T3.13 — 100 concurrent WebSocket connections light load test", () => {
	it("[BR-12] upgrades 100 concurrent WebSockets to the same LeaderboardRoom DO and delivers 100/100 broadcast messages from 1 notifyLeaderboard call with 0 errors", async () => {
		const testEnv = buildTestEnv();
		const app = createApp({
			now: () => NOW,
			requestLogSink: () => {},
			webhookLogSink: () => {},
		});

		const slug = `rt-load-100-${nextSeq()}`;
		const eventRow = await env.DB.prepare(
			`INSERT INTO events (
				slug, name, timezone, registration_open_at, start_at, end_at,
				has_teams, status, published, rules_json
			) VALUES (?1, ?2, 'Asia/Ho_Chi_Minh', ?3, ?4, ?5, 0, 'running', 1, ?6)
			RETURNING id`,
		)
			.bind(
				slug,
				`Giải Tải 100 WS ${slug}`,
				START_AT - 86_400,
				START_AT,
				END_AT,
				JSON.stringify(DEFAULT_RULES),
			)
			.first<{ id: number }>();

		if (!eventRow) {
			throw new Error("Failed to seed load test event");
		}
		const eventId = eventRow.id;
		const stub = getRoomStub(eventId, activeRoomEventIds);

		// Batch-insert 100 người dùng đã đồng ý consent qua env.DB.batch
		const baseAthleteId = nextSeq() * 1_000;
		const userInsertStmts: D1PreparedStatement[] = [];
		for (let i = 0; i < CLIENT_COUNT; i++) {
			userInsertStmts.push(
				env.DB.prepare(
					`INSERT INTO users (
						strava_athlete_id, display_name, avatar_url, sex, role, status, consent_at, consent_version
					) VALUES (?1, ?2, ?3, ?4, 'member', 'active', ?5, ?6)
					RETURNING id`,
				).bind(
					baseAthleteId + i,
					`VĐV Load #${i + 1}`,
					`https://dgalywyr863hv.cloudfront.net/load-${i + 1}.jpg`,
					i % 2 === 0 ? "M" : "F",
					START_AT,
					CONSENT_VERSION,
				),
			);
		}
		const userBatchResults = await env.DB.batch<{ id: number }>(
			userInsertStmts,
		);
		const userIds = userBatchResults.map((res, idx) => {
			const row = res.results[0];
			if (!row) {
				throw new Error(`Missing inserted user row at index ${idx}`);
			}
			return row.id;
		});
		expect(userIds).toHaveLength(CLIENT_COUNT);

		// Batch-insert 100 sessions (dùng max(NOW, host clock) để không bao giờ hết hạn ở các năm sau) + participants + stats
		const sessionIds = userIds.map(() => randomId(SESSION_ID_BYTES));
		const sessionNow = Math.max(NOW, Math.floor(Date.now() / 1000));
		const sessionExpiresAt = sessionNow + SESSION_TTL_SECONDS;
		const setupStmts: D1PreparedStatement[] = [];

		for (let i = 0; i < CLIENT_COUNT; i++) {
			const uid = atOrThrow(userIds, i);
			const sid = atOrThrow(sessionIds, i);
			const km = 5 + i * 0.5;
			setupStmts.push(
				env.DB.prepare(
					"INSERT INTO sessions (id, user_id, expires_at, created_at) VALUES (?1, ?2, ?3, ?4)",
				).bind(sid, uid, sessionExpiresAt, sessionNow),
				env.DB.prepare(
					"INSERT INTO event_participants (event_id, user_id, joined_at) VALUES (?1, ?2, ?3)",
				).bind(eventId, uid, START_AT),
				env.DB.prepare(
					`INSERT INTO user_event_stats (
						event_id, user_id, total_km, points_km, valid_days, valid_activities, finished, blocked, reached_at, updated_at
					) VALUES (?1, ?2, ?3, ?3, ?4, ?4, 0, 0, ?5, ?6)`,
				).bind(eventId, uid, km, (i % 10) + 1, START_AT + i * 30, NOW - 60),
			);
		}
		await env.DB.batch(setupStmts);

		const signedCookies = await Promise.all(
			sessionIds.map(async (sid) => {
				const raw = await generateSignedCookie(
					SESSION_COOKIE_NAME,
					sid,
					testEnv.SESSION_SECRET,
				);
				const pair = raw.split(";")[0];
				if (!pair) {
					throw new Error("Failed to build signed cookie pair");
				}
				return pair;
			}),
		);

		// Chờ toàn bộ 100 app.fetch hoàn tất trước, ghi nhận toàn bộ socket/huỷ body trước khi assert status === 101
		const rawResponses = await Promise.all(
			userIds.map(async (_userId, idx) => {
				const cookie = atOrThrow(signedCookies, idx);
				return app.fetch(
					new Request(`${APP_ORIGIN}/api/events/${slug}/live`, {
						method: "GET",
						headers: {
							Origin: APP_ORIGIN,
							Upgrade: "websocket",
							Cookie: cookie,
						},
					}),
					testEnv,
				);
			}),
		);

		for (const res of rawResponses) {
			if (res.webSocket) {
				activeClientSockets.push(res.webSocket);
			} else {
				await res.body?.cancel();
			}
		}

		const clients: ConnectedLoadClient[] = rawResponses.map((res, idx) => {
			expect(res.status).toBe(101);
			const ws = res.webSocket;
			if (!ws) {
				throw new Error(
					`Expected WebSocket upgrade for client ${idx} (status=${res.status})`,
				);
			}
			const attached = attachLiveSocket(ws, {
				label: `Client ${idx}`,
				parseJson: false,
				defaultTimeoutMs: 15_000,
			});
			return {
				userId: atOrThrow(userIds, idx),
				status: res.status,
				ws,
				messages: attached.rawMessages,
				errorCount: attached.errorCount,
				waitForCount: attached.waitForCount,
			};
		});

		expect(clients).toHaveLength(CLIENT_COUNT);
		expect(clients.every((c) => c.status === 101)).toBe(true);

		// Chờ toàn bộ 100 client nhận đủ 3 khung khởi tạo (hello + leaderboard + team_leaderboard)
		await Promise.all(clients.map((c) => c.waitForCount(3)));

		const initialHello = wsHelloMessageSchema.parse(
			JSON.parse(atOrThrow(atOrThrow(clients, 0).messages, 0)),
		);
		expect(initialHello.version).toBeGreaterThanOrEqual(1);

		// Cập nhật điểm 1 VĐV rồi phát ĐÚNG 1 lệnh notifyLeaderboard (POST /changed) + chạy DO alarm
		const topRunnerId = atOrThrow(userIds, 0);
		await env.DB.prepare(
			"UPDATE user_event_stats SET points_km = 200, total_km = 200, updated_at = ?1 WHERE event_id = ?2 AND user_id = ?3",
		)
			.bind(NOW, eventId, topRunnerId)
			.run();

		const notifyResult = await notifyLeaderboard(testEnv, [eventId]);
		expect(notifyResult).toEqual({
			notifiedEventIds: [eventId],
			failedEventIds: [],
		});

		const alarmRan = await runDurableObjectAlarm(stub);
		expect(alarmRan).toBe(true);

		// Chờ toàn bộ 100 WebSocket nhận bản tin broadcast mới (khung thứ 4: leaderboard, khung thứ 5: team_leaderboard)
		await Promise.all(clients.map((c) => c.waitForCount(5)));

		let receivedLeaderboardBroadcasts = 0;
		let totalSocketErrors = 0;
		const broadcastVersions = new Set<number>();

		for (const client of clients) {
			totalSocketErrors += client.errorCount();

			const liveInd = wsLeaderboardMessageSchema.parse(
				JSON.parse(atOrThrow(client.messages, 3)),
			);
			const liveTeam = wsTeamLeaderboardMessageSchema.parse(
				JSON.parse(atOrThrow(client.messages, 4)),
			);

			expect(liveInd.board).toBe("individual");
			expect(liveInd.version).toBeGreaterThanOrEqual(1);
			expect(liveInd.version).toBeGreaterThan(initialHello.version);
			expect(liveTeam.version).toBe(liveInd.version);
			expect(liveInd.rows).toHaveLength(CLIENT_COUNT);
			expect(atOrThrow(liveInd.rows, 0)).toMatchObject({
				rank: 1,
				user_id: topRunnerId,
				points_km: 200,
			});

			broadcastVersions.add(liveInd.version);
			receivedLeaderboardBroadcasts += 1;
		}

		expect(receivedLeaderboardBroadcasts).toBe(CLIENT_COUNT);
		expect(totalSocketErrors).toBe(0);
		expect(broadcastVersions.size).toBe(1);

		// Đóng sạch toàn bộ 100 kết nối client
		for (const client of clients) {
			client.ws.close(1000, "load test finished");
		}
		activeClientSockets.length = 0;
	}, 30_000);
});
