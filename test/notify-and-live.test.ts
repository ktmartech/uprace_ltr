import {
	env,
	runDurableObjectAlarm,
	runInDurableObject,
} from "cloudflare:test";
import { errorResponseSchema } from "@shared/errors";
import type { EventStatus } from "@shared/events";
import {
	wsHelloMessageSchema,
	wsLeaderboardMessageSchema,
	wsTeamLeaderboardMessageSchema,
} from "@shared/leaderboard";
import { CONSENT_VERSION } from "@shared/me";
import { DEFAULT_RULES, type Rules } from "@shared/rules";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
	createSession,
	setSessionCookie,
	type UserRole,
	type UserStatus,
} from "../src/auth/session";
import { CRON_NIGHTLY_VN, runCronSchedule } from "../src/cron";
import {
	getLeaderboardRoomStub,
	type LeaderboardRoom,
	MAX_WS_CONNECTIONS_PER_USER,
} from "../src/do/leaderboard-room";
import { type Env, resetEnvValidationCacheForTests } from "../src/env";
import { createApp } from "../src/index";
import type { LiveRouteOptions } from "../src/routes/live";
import { evaluateUserAllEvents } from "../src/scoring/evaluate-user";
import {
	changedEventIdsFromEvaluation,
	notifyLeaderboard,
} from "../src/services/notify-leaderboard";
import { enqueueUserBackfill, runUserBackfill } from "../src/strava/backfill";
import { STRAVA_API_BASE, StravaClient } from "../src/strava/client";
import { processWebhookEvent } from "../src/webhooks/process";
import {
	WATCH_RUN_DETAIL,
	WATCH_RUN_POLYLINE,
} from "./fixtures/strava-activities";

const APP_ORIGIN = "https://race.tenclb.vn";
const SUBSCRIPTION_ID = 120_475;
const START_AT = 1_796_058_000;
const END_AT = 1_798_736_399;
const NOW = 1_796_500_000;

const FORBIDDEN_WS_KEYS = [
	"sex",
	"reached_at",
	"risk_score",
	"reasons",
	"reasons_json",
	"strava_athlete_id",
	"strava_athlete_hash",
	"start_time",
	"start_at",
	"reason_internal",
	"rules_json",
	"blocked_reason",
	"blocked_by",
] as const;

let seq = 94_000_000;
function nextSeq(): number {
	seq += 1;
	return seq;
}

const activeClientSockets: WebSocket[] = [];
const activeRoomEventIds = new Set<number>();

function getRealNamespace(): DurableObjectNamespace<LeaderboardRoom> {
	if (!env.LEADERBOARD) {
		throw new Error("Expected LEADERBOARD binding in test environment");
	}
	return env.LEADERBOARD as DurableObjectNamespace<LeaderboardRoom>;
}

function trackRoom(eventId: number): DurableObjectStub<LeaderboardRoom> {
	activeRoomEventIds.add(eventId);
	return getLeaderboardRoomStub(getRealNamespace(), eventId);
}

interface RecordedDoCall {
	readonly roomName: string;
	readonly method: string;
	readonly url: string;
	readonly headers: Record<string, string>;
	readonly bodyText: string;
}

function createSpyLeaderboardNamespace(options?: {
	readonly delegateToReal?: boolean;
	readonly customFetch?: (
		roomName: string,
		request: Request,
	) => Promise<Response> | Response;
}): {
	namespace: DurableObjectNamespace;
	calls: RecordedDoCall[];
} {
	const calls: RecordedDoCall[] = [];
	const realNs = getRealNamespace();

	const namespace = {
		idFromName(name: string): DurableObjectId {
			const numericId = Number(name);
			if (Number.isSafeInteger(numericId) && numericId > 0) {
				activeRoomEventIds.add(numericId);
			}
			return realNs.idFromName(name);
		},
		idFromString(hexId: string): DurableObjectId {
			return realNs.idFromString(hexId);
		},
		newUniqueId(
			opts?: DurableObjectNamespaceNewUniqueIdOptions,
		): DurableObjectId {
			return realNs.newUniqueId(opts);
		},
		jurisdiction(jd: DurableObjectJurisdiction): DurableObjectNamespace {
			void jd;
			return namespace;
		},
		get(id: DurableObjectId): DurableObjectStub {
			const roomName = id.name ?? id.toString();
			const realStub = realNs.get(id);
			return {
				id,
				name: id.name,
				fetch: async (
					input: RequestInfo | URL,
					init?: RequestInit,
				): Promise<Response> => {
					const req = new Request(input, init);
					const cloned = req.clone();
					const bodyText =
						req.method === "GET" || req.method === "HEAD"
							? ""
							: await cloned.text();
					const headersRecord: Record<string, string> = {};
					req.headers.forEach((value, key) => {
						headersRecord[key.toLowerCase()] = value;
					});
					calls.push({
						roomName,
						method: req.method,
						url: req.url,
						headers: headersRecord,
						bodyText,
					});

					if (options?.customFetch) {
						return options.customFetch(roomName, req);
					}
					if (options?.delegateToReal !== false) {
						return realStub.fetch(req);
					}
					return Response.json(
						{ ok: true, alarm_scheduled: true },
						{ status: 202 },
					);
				},
			} as unknown as DurableObjectStub;
		},
	} as unknown as DurableObjectNamespace;

	return { namespace, calls };
}

function buildTestEnv(overrides: Partial<Env> = {}): Env {
	return {
		...env,
		APP_URL: APP_ORIGIN,
		STRAVA_SUBSCRIPTION_ID: SUBSCRIPTION_ID,
		...overrides,
	};
}

function buildLiveTestApp(
	liveOptions: LiveRouteOptions = {},
	stravaFetch?: typeof fetch,
) {
	const app = createApp({
		now: () => NOW,
		stravaFetch,
		requestLogSink: () => {},
		webhookLogSink: () => {},
		...liveOptions,
	});
	app.post("/auth/test-login/:userId", async (c) => {
		const sessionNow = Math.max(NOW, Math.floor(Date.now() / 1000));
		const session = await createSession(
			c.env.DB,
			Number(c.req.param("userId")),
			sessionNow,
		);
		await setSessionCookie(c, session.id);
		return c.body(null, 204);
	});
	return app;
}

async function signInCookie(
	app: ReturnType<typeof buildLiveTestApp>,
	userId: number,
	customEnv?: Env,
): Promise<string> {
	const res = await app.fetch(
		new Request(`${APP_ORIGIN}/auth/test-login/${userId}`, {
			method: "POST",
			headers: { Origin: APP_ORIGIN },
		}),
		customEnv ?? buildTestEnv(),
	);
	expect(res.status).toBe(204);
	const setCookie = res.headers.get("set-cookie");
	if (!setCookie) {
		throw new Error("Expected Set-Cookie header from test login");
	}
	const cookiePair = setCookie.split(";")[0];
	if (!cookiePair) {
		throw new Error("Expected non-empty cookie pair");
	}
	return cookiePair;
}

function atOrThrow<T>(items: readonly T[], index: number): T {
	const value = items[index];
	if (value === undefined) {
		throw new Error(
			`Expected element at index ${index} (length=${items.length})`,
		);
	}
	return value;
}

function assertNoForbiddenKeys(value: unknown): void {
	if (typeof value !== "object" || value === null) {
		return;
	}
	if (Array.isArray(value)) {
		for (const entry of value) {
			assertNoForbiddenKeys(entry);
		}
		return;
	}
	for (const [key, nested] of Object.entries(value)) {
		expect(FORBIDDEN_WS_KEYS).not.toContain(key);
		assertNoForbiddenKeys(nested);
	}
}

async function seedUser(opts?: {
	displayName?: string;
	sex?: "M" | "F" | null;
	role?: UserRole;
	status?: UserStatus;
	consentVersion?: number | null;
	withTokens?: boolean;
	accessToken?: string;
	refreshToken?: string;
}): Promise<{ userId: number; athleteId: number }> {
	const athleteId = nextSeq();
	const consentVersion =
		opts?.consentVersion === undefined ? CONSENT_VERSION : opts.consentVersion;
	const consentAt = consentVersion !== null ? START_AT : null;

	const row = await env.DB.prepare(
		`INSERT INTO users (
			strava_athlete_id, display_name, avatar_url, sex, role, status, consent_at, consent_version
		) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
		RETURNING id`,
	)
		.bind(
			athleteId,
			opts?.displayName ?? `Runner #${athleteId}`,
			`https://dgalywyr863hv.cloudfront.net/${athleteId}.jpg`,
			opts?.sex === undefined ? "M" : opts.sex,
			opts?.role ?? "member",
			opts?.status ?? "active",
			consentAt,
			consentVersion,
		)
		.first<{ id: number }>();

	if (!row) {
		throw new Error("Failed to seed user");
	}

	if (opts?.withTokens) {
		const tokenClient = new StravaClient({
			db: env.DB,
			clientId: env.STRAVA_CLIENT_ID,
			clientSecret: env.STRAVA_CLIENT_SECRET,
			tokenEncKey: env.TOKEN_ENC_KEY,
			now: () => NOW,
		});
		await tokenClient.storeTokens(row.id, {
			access_token: opts.accessToken ?? `secret-access-token-${athleteId}`,
			refresh_token: opts.refreshToken ?? `secret-refresh-token-${athleteId}`,
			expires_at: NOW + 7_200,
			scope: "read,activity:read_all",
		});
	}

	return { userId: row.id, athleteId };
}

async function seedEvent(opts?: {
	slug?: string;
	status?: EventStatus;
	published?: 0 | 1;
	blockedAt?: number | null;
	rules?: Partial<Rules>;
	startAt?: number;
	endAt?: number;
}): Promise<{ id: number; slug: string }> {
	const idSuffix = nextSeq();
	const slug = opts?.slug ?? `live-ev-${idSuffix}`;
	const status = opts?.status ?? "running";
	const published = opts?.published ?? 1;
	const blockedAt = opts?.blockedAt ?? null;
	const blockedReason =
		blockedAt !== null ? "Tạm khoá sự kiện để kiểm tra kỹ thuật" : null;
	const finalizedAt = status === "finalized" ? NOW - 100 : null;
	const mergedRules: Rules = {
		...structuredClone(DEFAULT_RULES),
		...opts?.rules,
	};

	const row = await env.DB.prepare(
		`INSERT INTO events (
			slug, name, timezone, registration_open_at, start_at, end_at,
			status, published, blocked_at, blocked_reason, finalized_at, rules_json
		) VALUES (?1, ?2, 'Asia/Ho_Chi_Minh', ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)
		RETURNING id`,
	)
		.bind(
			slug,
			`Sự kiện ${slug}`,
			(opts?.startAt ?? START_AT) - 86_400,
			opts?.startAt ?? START_AT,
			opts?.endAt ?? END_AT,
			status,
			published,
			blockedAt,
			blockedReason,
			finalizedAt,
			JSON.stringify(mergedRules),
		)
		.first<{ id: number }>();

	if (!row) {
		throw new Error("Failed to seed event");
	}
	return { id: row.id, slug };
}

async function seedTeam(eventId: number, name: string): Promise<number> {
	const row = await env.DB.prepare(
		"INSERT INTO teams (event_id, name) VALUES (?1, ?2) RETURNING id",
	)
		.bind(eventId, name)
		.first<{ id: number }>();
	if (!row) {
		throw new Error("Failed to seed team");
	}
	return row.id;
}

async function joinParticipant(
	eventId: number,
	userId: number,
	teamId: number | null = null,
): Promise<void> {
	await env.DB.prepare(
		"INSERT INTO event_participants (event_id, user_id, team_id, joined_at) VALUES (?1, ?2, ?3, ?4)",
	)
		.bind(eventId, userId, teamId, START_AT)
		.run();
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
	if (!row) {
		throw new Error("Failed to insert webhook_events row");
	}
	return row.id;
}

async function openLiveWs(
	app: ReturnType<typeof buildLiveTestApp>,
	slug: string,
	options: {
		cookie?: string;
		origin?: string | null;
		upgrade?: string | null;
		extraHeaders?: Record<string, string>;
		customEnv?: Env;
	} = {},
) {
	const headers = new Headers();
	if (options.upgrade !== null) {
		headers.set("Upgrade", options.upgrade ?? "websocket");
	}
	if (options.origin !== null) {
		headers.set("Origin", options.origin ?? APP_ORIGIN);
	}
	if (options.cookie !== undefined) {
		headers.set("Cookie", options.cookie);
	}
	if (options.extraHeaders) {
		for (const [k, v] of Object.entries(options.extraHeaders)) {
			headers.set(k, v);
		}
	}

	const res = await app.fetch(
		new Request(`${APP_ORIGIN}/api/events/${slug}/live`, {
			method: "GET",
			headers,
		}),
		options.customEnv ?? buildTestEnv(),
	);

	if (res.status !== 101 || !res.webSocket) {
		return {
			res,
			ws: null,
			messages: [] as string[],
			waitForCount: async (_count: number) => {},
		};
	}

	const ws = res.webSocket;
	activeClientSockets.push(ws);
	const messages: string[] = [];
	const waiters: Array<() => void> = [];

	ws.addEventListener("message", (event) => {
		const text =
			typeof event.data === "string"
				? event.data
				: new TextDecoder().decode(event.data as ArrayBuffer);
		messages.push(text);
		for (const wake of waiters.splice(0, waiters.length)) {
			wake();
		}
	});

	ws.accept();

	const waitForCount = async (targetCount: number, timeoutMs = 2_000) => {
		const deadline = Date.now() + timeoutMs;
		while (messages.length < targetCount) {
			const remaining = deadline - Date.now();
			if (remaining <= 0) {
				throw new Error(
					`Timed out waiting for ${targetCount} WS frames (received ${messages.length})`,
				);
			}
			await new Promise<void>((resolve) => {
				const timer = setTimeout(resolve, Math.min(remaining, 25));
				waiters.push(() => {
					clearTimeout(timer);
					resolve();
				});
			});
		}
	};

	return { res, ws, messages, waitForCount };
}

beforeEach(() => {
	resetEnvValidationCacheForTests();
});

afterEach(async () => {
	for (const ws of activeClientSockets.splice(0, activeClientSockets.length)) {
		try {
			ws.close(1000, "test cleanup");
		} catch {
			// Already closed
		}
	}

	const realNs = env.LEADERBOARD as
		| DurableObjectNamespace<LeaderboardRoom>
		| undefined;
	if (realNs) {
		for (const eventId of activeRoomEventIds) {
			try {
				const stub = getLeaderboardRoomStub(realNs, eventId);
				await runInDurableObject(stub, async (_instance, state) => {
					await state.storage.deleteAlarm();
					for (const serverWs of state.getWebSockets()) {
						try {
							serverWs.close(1000, "cleanup");
						} catch {
							// Ignore closed socket
						}
					}
				});
			} catch {
				// Room might not have been instantiated
			}
		}
	}
	activeRoomEventIds.clear();
});

describe("T3.8 — notifyLeaderboard & scoring pipeline integration", () => {
	it("1) [BR-02, BR-12] webhook activity/create with score changes sends exactly 1 POST /changed to DO, and subsequent re-evaluation with 0 changes sends 0 DO calls", async () => {
		const { namespace, calls } = createSpyLeaderboardNamespace({
			delegateToReal: false,
		});
		const testEnv = buildTestEnv({ LEADERBOARD: namespace });

		const runner = await seedUser({
			displayName: "Nguyễn Chạy",
			withTokens: true,
		});
		const runningEv = await seedEvent({ status: "running" });
		const untouchedEv = await seedEvent({
			status: "running",
			startAt: START_AT - 500_000,
			endAt: START_AT - 400_000,
		});
		await joinParticipant(runningEv.id, runner.userId);
		await joinParticipant(untouchedEv.id, runner.userId);

		// Seed initial 0-km stats row for untouchedEv (như lúc vừa POST /join) để xác nhận không đánh thức sự kiện không đổi điểm
		await evaluateUserAllEvents(env.DB, runner.userId, NOW - 100);

		const actId = nextSeq();
		const stravaFetch: typeof fetch = async (input) => {
			const url = new Request(input).url;
			if (url === `${STRAVA_API_BASE}/activities/${actId}`) {
				return Response.json({
					...WATCH_RUN_DETAIL,
					id: actId,
					athlete: { id: runner.athleteId, resource_state: 1 },
				});
			}
			return new Response("Not Found", { status: 404 });
		};

		// 1a. Webhook activity/create -> chỉ `runningEv` đổi điểm -> đúng 1 lệnh POST /changed
		const createWhId = await insertWebhookRow({
			objectType: "activity",
			objectId: actId,
			aspectType: "create",
			ownerId: runner.athleteId,
		});
		const createRes = await processWebhookEvent(createWhId, testEnv, {
			stravaFetch,
			now: () => NOW,
		});
		expect(createRes.outcome).toBe("synced");
		expect(calls).toHaveLength(1);
		expect(atOrThrow(calls, 0)).toMatchObject({
			roomName: String(runningEv.id),
			method: "POST",
			url: "https://do.internal/changed",
		});
		expect(JSON.parse(atOrThrow(calls, 0).bodyText)).toEqual({
			event_id: runningEv.id,
			user_ids: [runner.userId],
		});

		// 1b. Webhook activity/update khi không đổi bất kỳ trường tính điểm nào -> rowsWritten = 0 -> 0 DO calls
		calls.length = 0;
		const noopUpdateWhId = await insertWebhookRow({
			objectType: "activity",
			objectId: actId,
			aspectType: "update",
			ownerId: runner.athleteId,
			eventTime: NOW + 10,
		});
		const updateRes = await processWebhookEvent(noopUpdateWhId, testEnv, {
			stravaFetch,
			now: () => NOW + 10,
		});
		expect(updateRes.outcome).toBe("synced");
		expect(calls).toHaveLength(0);

		// 1c. Chấm lại trực tiếp evaluateUserAllEvents khi không đổi gì -> changedEventIdsFromEvaluation rỗng -> 0 DO calls
		const reeval = await evaluateUserAllEvents(
			env.DB,
			runner.userId,
			NOW + 120,
		);
		expect(changedEventIdsFromEvaluation(reeval)).toEqual([]);
		const noopNotify = await notifyLeaderboard(
			testEnv,
			changedEventIdsFromEvaluation(reeval),
			[runner.userId],
		);
		expect(noopNotify).toEqual({ notifiedEventIds: [], failedEventIds: [] });
		expect(calls).toHaveLength(0);

		// 1d. Webhook activity/delete xoá mềm hoạt động hợp lệ -> rowsWritten > 0 -> đúng 1 DO call
		const deleteWhId = await insertWebhookRow({
			objectType: "activity",
			objectId: actId,
			aspectType: "delete",
			ownerId: runner.athleteId,
			eventTime: NOW + 200,
		});
		const deleteRes = await processWebhookEvent(deleteWhId, testEnv, {
			now: () => NOW + 200,
		});
		expect(deleteRes.outcome).toBe("deleted");
		expect(calls).toHaveLength(1);
		expect(JSON.parse(atOrThrow(calls, 0).bodyText)).toEqual({
			event_id: runningEv.id,
			user_ids: [runner.userId],
		});
	});

	it("2) [BR-27] DO throwing network/runtime error or returning HTTP 500 NEVER breaks webhook processing (still status='done') and logs structured leaderboard_notify_error with zero PII/tokens/stack", async () => {
		const secretAccess = "ultra-secret-strava-access-token-xyz";
		const runner = await seedUser({
			displayName: "Phạm Bí Mật PII",
			withTokens: true,
			accessToken: secretAccess,
		});
		const evThrow = await seedEvent({ status: "running" });
		const evHttp500 = await seedEvent({ status: "running" });
		await joinParticipant(evThrow.id, runner.userId);
		await joinParticipant(evHttp500.id, runner.userId);

		const { namespace, calls } = createSpyLeaderboardNamespace({
			customFetch: async (roomName) => {
				if (roomName === String(evThrow.id)) {
					throw new Error(
						`Simulated DO crash for ${runner.athleteId} token=${secretAccess} name=Phạm Bí Mật PII`,
					);
				}
				return new Response("Internal DO Failure", { status: 500 });
			},
		});
		const testEnv = buildTestEnv({ LEADERBOARD: namespace });

		const actId = nextSeq();
		const whId = await insertWebhookRow({
			objectType: "activity",
			objectId: actId,
			aspectType: "create",
			ownerId: runner.athleteId,
		});

		const logs: string[] = [];
		const result = await processWebhookEvent(whId, testEnv, {
			now: () => NOW,
			logSink: (line) => logs.push(line),
			stravaFetch: async () =>
				Response.json({
					...WATCH_RUN_DETAIL,
					id: actId,
					athlete: { id: runner.athleteId, resource_state: 1 },
				}),
		});

		expect(result).toEqual({
			webhookEventId: whId,
			outcome: "synced",
			userId: runner.userId,
		});
		expect(calls).toHaveLength(2);

		const whStatus = await env.DB.prepare(
			"SELECT status, last_error FROM webhook_events WHERE id = ?1",
		)
			.bind(whId)
			.first<{ status: string; last_error: string | null }>();
		expect(whStatus).toEqual({ status: "done", last_error: null });

		expect(logs).toHaveLength(2);
		for (const rawLine of logs) {
			expect(rawLine).not.toContain("Phạm Bí Mật PII");
			expect(rawLine).not.toContain(secretAccess);
			expect(rawLine).not.toContain(String(runner.athleteId));
			expect(rawLine).not.toContain(String(runner.userId));
			expect(rawLine).not.toContain("Simulated DO crash");
			expect(rawLine).not.toContain("stack");
		}

		const parsedLogs = logs.map(
			(line) => JSON.parse(line) as Record<string, unknown>,
		);
		expect(parsedLogs).toEqual([
			{
				level: "warn",
				event: "leaderboard_notify_error",
				eventId: evThrow.id,
				errorCode: "DO_NOTIFY_FAILED",
			},
			{
				level: "warn",
				event: "leaderboard_notify_error",
				eventId: evHttp500.id,
				errorCode: "DO_HTTP_500",
			},
		]);
	});

	it("3) [BR-12, BR-15, BR-22] nightly cron evaluating 100 athletes in 1 running event emits EXACTLY 1 POST /changed DO call for that event", async () => {
		// Đóng băng các sự kiện running/grace từ ca trước để cô lập phép đếm 100 VĐV của riêng ca này
		await env.DB.prepare(
			"UPDATE events SET status = 'finalized', finalized_at = ?1 WHERE status IN ('running', 'grace')",
		)
			.bind(NOW - 1)
			.run();

		const { namespace, calls } = createSpyLeaderboardNamespace({
			delegateToReal: false,
		});
		const testEnv = buildTestEnv({ LEADERBOARD: namespace });

		const targetEvent = await seedEvent({ status: "running" });

		const userInsertStmts: D1PreparedStatement[] = [];
		const baseAthId = nextSeq() * 100;
		for (let i = 0; i < 100; i++) {
			userInsertStmts.push(
				env.DB.prepare(
					`INSERT INTO users (strava_athlete_id, display_name, sex, status, consent_at, consent_version)
					 VALUES (?1, ?2, 'M', 'active', ?3, ?4)
					 RETURNING id`,
				).bind(baseAthId + i, `Cron Athlete ${i}`, START_AT, CONSENT_VERSION),
			);
		}
		const insertedUsers = await env.DB.batch<{ id: number }>(userInsertStmts);
		const userIds = insertedUsers.map((res) => {
			const first = res.results[0];
			if (!first) {
				throw new Error("Expected inserted user id");
			}
			return first.id;
		});

		await env.DB.batch(
			userIds.map((uid) =>
				env.DB.prepare(
					"INSERT INTO event_participants (event_id, user_id, joined_at) VALUES (?1, ?2, ?3)",
				).bind(targetEvent.id, uid, START_AT),
			),
		);

		const summary = await runCronSchedule(CRON_NIGHTLY_VN, testEnv, {
			now: () => NOW,
			cronLogSink: () => {},
		});

		expect(summary).toMatchObject({
			kind: "nightly_rescore",
			participantsSelected: 100,
			participantsEvaluated: 100,
			stoppedByBudget: false,
		});
		// 100 VĐV cùng sự kiện đều được khởi tạo `user_event_stats` mới -> gộp thành ĐÚNG 1 lời gọi DO `/changed`
		expect(calls).toHaveLength(1);
		expect(atOrThrow(calls, 0)).toMatchObject({
			roomName: String(targetEvent.id),
			method: "POST",
			url: "https://do.internal/changed",
		});
		expect(JSON.parse(atOrThrow(calls, 0).bodyText)).toEqual({
			event_id: targetEvent.id,
		});

		// Lượt chạy đêm kế tiếp ngay sau đó khi không có thay đổi nào -> 0 DO calls
		calls.length = 0;
		const secondRun = await runCronSchedule(CRON_NIGHTLY_VN, testEnv, {
			now: () => NOW + 3_600,
			cronLogSink: () => {},
		});
		expect(secondRun).toMatchObject({
			kind: "nightly_rescore",
			participantsEvaluated: 100,
			totalRowsWritten: 0,
		});
		expect(calls).toHaveLength(0);
	});

	it("4) [BR-02] runUserBackfill with multiple activities emits exactly 1 POST /changed DO call at the end of the run", async () => {
		const { namespace, calls } = createSpyLeaderboardNamespace({
			delegateToReal: false,
		});
		const testEnv = buildTestEnv({ LEADERBOARD: namespace });

		const runner = await seedUser({
			displayName: "VĐV Backfill",
			withTokens: true,
		});
		const lightRules = structuredClone(DEFAULT_RULES);
		lightRules.split_check.enabled = false;
		lightRules.dedupe.enabled = false;
		lightRules.anti_cheat.enabled = false;

		const ev = await seedEvent({
			status: "running",
			rules: lightRules,
		});
		await joinParticipant(ev.id, runner.userId);
		await enqueueUserBackfill(env.DB, runner.userId, NOW);

		const act1Id = nextSeq();
		const act2Id = nextSeq();
		const iso1 = new Date((START_AT + 3_600) * 1000).toISOString();
		const iso2 = new Date((START_AT + 90_000) * 1000).toISOString();

		const stravaFetch: typeof fetch = async (input) => {
			const reqUrl = new URL(new Request(input).url);
			if (reqUrl.pathname === "/api/v3/athlete/activities") {
				const page = Number(reqUrl.searchParams.get("page") ?? "1");
				const body =
					page === 1
						? [
								{
									id: act1Id,
									athlete: { id: runner.athleteId, resource_state: 1 },
									name: "Run 1",
									type: "Run",
									sport_type: "Run",
									distance: 6_000,
									moving_time: 1_800,
									elapsed_time: 1_850,
									total_elevation_gain: 15,
									start_date: iso1,
									start_date_local: iso1,
									utc_offset: 25_200,
									start_latlng: [10.78, 106.7],
									end_latlng: [10.78, 106.7],
									map: { summary_polyline: WATCH_RUN_POLYLINE },
									trainer: false,
									manual: false,
									private: false,
									visibility: "everyone",
									flagged: false,
									gear_id: "g111",
									device_name: "Garmin Forerunner 265",
									average_speed: 3.33,
									max_speed: 4.1,
									has_heartrate: true,
									average_heartrate: 150,
									max_heartrate: 168,
								},
								{
									id: act2Id,
									athlete: { id: runner.athleteId, resource_state: 1 },
									name: "Run 2",
									type: "Run",
									sport_type: "Run",
									distance: 8_000,
									moving_time: 2_400,
									elapsed_time: 2_450,
									total_elevation_gain: 20,
									start_date: iso2,
									start_date_local: iso2,
									utc_offset: 25_200,
									start_latlng: [10.78, 106.7],
									end_latlng: [10.78, 106.7],
									map: { summary_polyline: WATCH_RUN_POLYLINE },
									trainer: false,
									manual: false,
									private: false,
									visibility: "everyone",
									flagged: false,
									gear_id: "g111",
									device_name: "Garmin Forerunner 265",
									average_speed: 3.33,
									max_speed: 4.2,
									has_heartrate: true,
									average_heartrate: 152,
									max_heartrate: 170,
								},
							]
						: [];
				return new Response(JSON.stringify(body), {
					status: 200,
					headers: {
						"content-type": "application/json",
						"X-RateLimit-Limit": "200,2000",
						"X-RateLimit-Usage": "5,50",
					},
				});
			}
			return new Response("Not Found", { status: 404 });
		};

		const backfillRes = await runUserBackfill(runner.userId, testEnv, {
			stravaFetch,
			now: () => NOW,
		});
		expect(backfillRes.outcome).toBe("completed");
		expect(backfillRes.summariesUpserted).toBe(2);
		expect(calls).toHaveLength(1);
		expect(JSON.parse(atOrThrow(calls, 0).bodyText)).toEqual({
			event_id: ev.id,
			user_ids: [runner.userId],
		});
	});

	it("5) [BR-15, BR-16, BR-22] deauthorize webhook evicts revoked user sockets across non-draft rooms via POST /revoke-user, invalidates non-active touched rooms (including unpublished), and sends POST /changed only to active touched events", async () => {
		const { namespace, calls } = createSpyLeaderboardNamespace({
			delegateToReal: false,
		});
		const testEnv = buildTestEnv({ LEADERBOARD: namespace });

		const revokingRunner = await seedUser({
			displayName: "VĐV Sắp Rời Giải",
			withTokens: true,
		});

		const runningEv = await seedEvent({ status: "running" });
		const untouchedEv = await seedEvent({ status: "running" });
		const lockedEv = await seedEvent({
			status: "running",
			blockedAt: NOW - 50,
		});
		const finalizedEv = await seedEvent({ status: "finalized" });
		const draftEv = await seedEvent({ status: "draft", published: 0 });
		const unpubEv = await seedEvent({ status: "running", published: 0 });

		for (const ev of [runningEv, lockedEv, finalizedEv, draftEv, unpubEv]) {
			await joinParticipant(ev.id, revokingRunner.userId);
		}
		// Khởi tạo stats 0 km trước khi huỷ kết nối để chứng minh ngay cả VĐV 0 km cũng kích hoạt báo DO ẩn khỏi BXH
		await evaluateUserAllEvents(env.DB, revokingRunner.userId, NOW - 60);

		const deauthWhId = await insertWebhookRow({
			objectType: "athlete",
			objectId: revokingRunner.athleteId,
			aspectType: "update",
			ownerId: revokingRunner.athleteId,
			updates: { authorized: "false" },
		});

		const deauthRes = await processWebhookEvent(deauthWhId, testEnv, {
			now: () => NOW,
		});
		expect(deauthRes.outcome).toBe("deauthorized");

		// Chỉ duy nhất `runningEv` công khai chưa khoá chưa chốt mà user có tham gia được gọi DO `/changed`;
		// mọi phòng non-draft nhận `/revoke-user` (trong đó `finalizedEv`, `lockedEv`, `unpubEv` có `invalidate_snapshot: true`), còn `draftEv` = 0 DO calls!
		const changedCalls = calls.filter((c) => c.url.endsWith("/changed"));
		const revokeCalls = calls.filter((c) => c.url.endsWith("/revoke-user"));
		expect(changedCalls).toHaveLength(1);
		expect(atOrThrow(changedCalls, 0).roomName).toBe(String(runningEv.id));
		expect(JSON.parse(atOrThrow(changedCalls, 0).bodyText)).toEqual({
			event_id: runningEv.id,
			user_ids: [revokingRunner.userId],
		});

		expect(revokeCalls.some((c) => c.roomName === String(draftEv.id))).toBe(
			false,
		);
		const invalidatedRooms = revokeCalls
			.filter(
				(c) =>
					(
						JSON.parse(c.bodyText) as {
							user_id: number;
							invalidate_snapshot: boolean;
						}
					).invalidate_snapshot === true,
			)
			.map((c) => c.roomName)
			.sort();
		expect(invalidatedRooms).toEqual(
			[String(finalizedEv.id), String(lockedEv.id), String(unpubEv.id)].sort(),
		);

		const runningRevokeCall = revokeCalls.find(
			(c) => c.roomName === String(runningEv.id),
		);
		const untouchedRevokeCall = revokeCalls.find(
			(c) => c.roomName === String(untouchedEv.id),
		);
		expect(
			runningRevokeCall ? JSON.parse(runningRevokeCall.bodyText) : null,
		).toEqual({
			user_id: revokingRunner.userId,
			invalidate_snapshot: false,
		});
		expect(
			untouchedRevokeCall ? JSON.parse(untouchedRevokeCall.bodyText) : null,
		).toEqual({
			user_id: revokingRunner.userId,
			invalidate_snapshot: false,
		});

		// Gọi trực tiếp notifyLeaderboard với locked / finalized / draft / unpublished cũng tuyệt đối 0 DO calls
		calls.length = 0;
		const filtered = await notifyLeaderboard(testEnv, [
			lockedEv.id,
			finalizedEv.id,
			draftEv.id,
			unpubEv.id,
		]);
		expect(filtered).toEqual({ notifiedEventIds: [], failedEventIds: [] });
		expect(calls).toHaveLength(0);

		// Empty eventIds hoặc thiếu LEADERBOARD binding -> 0 D1 queries & 0 DO calls
		let d1PreparedCount = 0;
		const countingDb = new Proxy(env.DB, {
			get(target, prop, receiver) {
				if (prop === "prepare") {
					d1PreparedCount += 1;
				}
				const val = Reflect.get(target, prop, receiver);
				return typeof val === "function" ? val.bind(target) : val;
			},
		});
		await notifyLeaderboard(
			buildTestEnv({ DB: countingDb, LEADERBOARD: namespace }),
			[],
		);
		await notifyLeaderboard(
			buildTestEnv({ DB: countingDb, LEADERBOARD: undefined }),
			[runningEv.id],
		);
		expect(d1PreparedCount).toBe(0);
		expect(calls).toHaveLength(0);
	});
});

describe("T3.9 — GET /api/events/:slug/live WebSocket route & security boundaries", () => {
	it("6) [BR-25] rejects unauthenticated requests (401 UNAUTHENTICATED), unconsented users (403 CONSENT_REQUIRED), and missing/cross-origin Origin headers (403 FORBIDDEN CSWSH)", async () => {
		const { namespace, calls } = createSpyLeaderboardNamespace({
			delegateToReal: false,
		});
		const testEnv = buildTestEnv({ LEADERBOARD: namespace });
		const app = buildLiveTestApp();

		const ev = await seedEvent({ status: "running" });
		const unconsented = await seedUser({ consentVersion: null });
		const oldConsent = await seedUser({ consentVersion: CONSENT_VERSION - 1 });
		const consented = await seedUser({ consentVersion: CONSENT_VERSION });

		// 6a. Không có cookie -> 401 UNAUTHENTICATED
		const noCookieRes = await openLiveWs(app, ev.slug, {
			customEnv: testEnv,
		});
		expect(noCookieRes.res.status).toBe(401);
		expect(errorResponseSchema.parse(await noCookieRes.res.json())).toEqual({
			error: {
				code: "UNAUTHENTICATED",
				message: "Authentication required",
			},
		});

		// 6b. Chưa đồng ý hoặc đồng ý bản cũ -> 403 CONSENT_REQUIRED
		for (const u of [unconsented, oldConsent]) {
			const cookie = await signInCookie(app, u.userId, testEnv);
			const unconsentedRes = await openLiveWs(app, ev.slug, {
				cookie,
				customEnv: testEnv,
			});
			expect(unconsentedRes.res.status).toBe(403);
			expect(
				errorResponseSchema.parse(await unconsentedRes.res.json()),
			).toEqual({
				error: {
					code: "CONSENT_REQUIRED",
					message: "Consent to current terms is required",
				},
			});
		}

		// 6c. Đã đăng nhập + consent nhưng thiếu Origin, Origin='null', hoặc Origin khác site -> 403 FORBIDDEN (chống CSWSH)
		const validCookie = await signInCookie(app, consented.userId, testEnv);
		for (const badOrigin of [
			null,
			"",
			"null",
			"https://evil.example.com",
			"http://race.tenclb.vn",
			"https://race.tenclb.vn.attacker.net",
			"https://race.tenclb.vn/extra-path",
		]) {
			const cswshRes = await openLiveWs(app, ev.slug, {
				cookie: validCookie,
				origin: badOrigin,
				customEnv: testEnv,
			});
			expect(cswshRes.res.status).toBe(403);
			expect(errorResponseSchema.parse(await cswshRes.res.json())).toEqual({
				error: {
					code: "FORBIDDEN",
					message: "Cross-origin WebSocket upgrade forbidden",
				},
			});
		}

		// 6d. Thiếu Upgrade: websocket -> 426 kèm header Upgrade: websocket
		const noUpgradeRes = await openLiveWs(app, ev.slug, {
			cookie: validCookie,
			upgrade: null,
			customEnv: testEnv,
		});
		expect(noUpgradeRes.res.status).toBe(426);
		expect(noUpgradeRes.res.headers.get("Upgrade")).toBe("websocket");
		expect(errorResponseSchema.parse(await noUpgradeRes.res.json())).toEqual({
			error: {
				code: "VALIDATION_ERROR",
				message: "Expected Upgrade: websocket",
			},
		});

		// 6e. Sự kiện khoá / ẩn / nháp -> 404 NOT_FOUND cho member, không bao giờ gọi vào DO
		const lockedEv = await seedEvent({
			status: "running",
			blockedAt: NOW - 10,
		});
		const lockedRes = await openLiveWs(app, lockedEv.slug, {
			cookie: validCookie,
			customEnv: testEnv,
		});
		expect(lockedRes.res.status).toBe(404);
		expect(calls).toHaveLength(0);

		// 6f. Thiếu binding LEADERBOARD -> 500 CONFIG_ERROR
		const missingDoRes = await openLiveWs(app, ev.slug, {
			cookie: validCookie,
			customEnv: buildTestEnv({ LEADERBOARD: undefined }),
		});
		expect(missingDoRes.res.status).toBe(500);
		expect(errorResponseSchema.parse(await missingDoRes.res.json())).toEqual({
			error: {
				code: "CONFIG_ERROR",
				message: "LEADERBOARD Durable Object binding is not configured",
			},
		});
	});

	it("7) [BR-25, BR-27] strips forged client x-user-role/x-user-id/x-event-id/Cookie headers so a member forging x-user-role: admin still receives self_only masked rows", async () => {
		const { namespace, calls } = createSpyLeaderboardNamespace({
			delegateToReal: true,
		});
		const testEnv = buildTestEnv({ LEADERBOARD: namespace });
		const app = buildLiveTestApp();

		const selfOnlyRules: Rules = {
			...structuredClone(DEFAULT_RULES),
			leaderboard: { visibility: "self_only" },
		};
		const ev = await seedEvent({ status: "running", rules: selfOnlyRules });
		const otherEv = await seedEvent({ status: "running" });

		const memberViewer = await seedUser({
			displayName: "Member Thử Giả Mạo",
			role: "member",
		});
		const otherAthlete = await seedUser({
			displayName: "VĐV Khác Phải Ẩn",
			role: "member",
		});
		const realAdmin = await seedUser({
			displayName: "Admin Thật",
			role: "admin",
		});

		await env.DB.batch([
			env.DB.prepare(
				"INSERT INTO event_participants (event_id, user_id, joined_at) VALUES (?1, ?2, ?3)",
			).bind(ev.id, memberViewer.userId, START_AT),
			env.DB.prepare(
				"INSERT INTO event_participants (event_id, user_id, joined_at) VALUES (?1, ?2, ?3)",
			).bind(ev.id, otherAthlete.userId, START_AT),
			env.DB.prepare(
				`INSERT INTO user_event_stats (
					event_id, user_id, total_km, points_km, valid_days, valid_activities, finished, blocked, reached_at, updated_at
				) VALUES (?1, ?2, 12, 12, 2, 2, 0, 0, ?3, ?3)`,
			).bind(ev.id, memberViewer.userId, START_AT + 1_000),
			env.DB.prepare(
				`INSERT INTO user_event_stats (
					event_id, user_id, total_km, points_km, valid_days, valid_activities, finished, blocked, reached_at, updated_at
				) VALUES (?1, ?2, 95, 95, 10, 10, 1, 0, ?3, ?3)`,
			).bind(ev.id, otherAthlete.userId, START_AT + 500),
		]);

		const memberCookie = await signInCookie(app, memberViewer.userId, testEnv);
		const forgedConn = await openLiveWs(app, ev.slug, {
			cookie: memberCookie,
			customEnv: testEnv,
			extraHeaders: {
				"x-user-role": "admin",
				"x-user-id": String(realAdmin.userId),
				"x-event-id": String(otherEv.id),
				Authorization: "Bearer forged-token",
			},
		});

		expect(forgedConn.res.status).toBe(101);
		await forgedConn.waitForCount(3);

		// Kiểm tra header thực tế chuyển vào DO: sạch hoàn toàn Cookie/Authorization và mang đúng danh tính từ session
		expect(calls).toHaveLength(1);
		const forwarded = atOrThrow(calls, 0).headers;
		expect(forwarded["x-user-role"]).toBe("member");
		expect(forwarded["x-user-id"]).toBe(String(memberViewer.userId));
		expect(forwarded["x-event-id"]).toBe(String(ev.id));
		expect(forwarded.cookie).toBeUndefined();
		expect(forwarded.authorization).toBeUndefined();

		// Dữ liệu WS trả về cho member dưới chế độ `self_only` CHỈ chứa dòng của chính `memberViewer`, tuyệt đối không lộ `otherAthlete`
		const indMsg = wsLeaderboardMessageSchema.parse(
			JSON.parse(atOrThrow(forgedConn.messages, 1)),
		);
		expect(indMsg.rows).toHaveLength(1);
		expect(atOrThrow(indMsg.rows, 0).user_id).toBe(memberViewer.userId);
		expect(atOrThrow(indMsg.rows, 0).rank).toBe(2);
		assertNoForbiddenKeys(indMsg);
	});

	it("8) [BR-12, BR-13, BR-19, BR-27] upgrades valid client (101 + hello + leaderboard + team_leaderboard), enforces 5-socket-per-user cap (6th -> 429 RATE_LIMITED), and broadcasts live updates across 2 clients without F5", async () => {
		const app = buildLiveTestApp();
		const ev = await seedEvent({ status: "running" });
		trackRoom(ev.id);
		const teamId = await seedTeam(ev.id, "Đội Tốc Độ");

		const runnerA = await seedUser({
			displayName: "VĐV A Live",
			sex: "M",
			withTokens: true,
		});
		const viewerB = await seedUser({
			displayName: "VĐV B Xem Live",
			sex: "F",
		});

		await joinParticipant(ev.id, runnerA.userId, teamId);
		await joinParticipant(ev.id, viewerB.userId, teamId);
		await evaluateUserAllEvents(env.DB, runnerA.userId, NOW - 60);
		await evaluateUserAllEvents(env.DB, viewerB.userId, NOW - 60);

		const cookieA = await signInCookie(app, runnerA.userId);
		const cookieB = await signInCookie(app, viewerB.userId);

		// Mở 5 kết nối hợp lệ cho runnerA (tối đa MAX_WS_CONNECTIONS_PER_USER = 5)
		const socketsA = [];
		for (let i = 0; i < MAX_WS_CONNECTIONS_PER_USER; i++) {
			const conn = await openLiveWs(app, ev.slug, { cookie: cookieA });
			expect(conn.res.status).toBe(101);
			await conn.waitForCount(3);
			socketsA.push(conn);
		}

		const firstConnA = atOrThrow(socketsA, 0);
		expect(
			wsHelloMessageSchema.parse(JSON.parse(atOrThrow(firstConnA.messages, 0))),
		).toEqual({
			type: "hello",
			version: 1,
		});
		const initInd = wsLeaderboardMessageSchema.parse(
			JSON.parse(atOrThrow(firstConnA.messages, 1)),
		);
		const initTeam = wsTeamLeaderboardMessageSchema.parse(
			JSON.parse(atOrThrow(firstConnA.messages, 2)),
		);
		expect(initInd.version).toBe(1);
		expect(initTeam.version).toBe(1);
		assertNoForbiddenKeys(initInd);
		assertNoForbiddenKeys(initTeam);

		// Kết nối thứ 6 của cùng `runnerA` bị từ chối với 429 RATE_LIMITED
		const sixthConnA = await openLiveWs(app, ev.slug, { cookie: cookieA });
		expect(sixthConnA.res.status).toBe(429);
		expect(errorResponseSchema.parse(await sixthConnA.res.json())).toEqual({
			error: {
				code: "RATE_LIMITED",
				message: "Too many active WebSocket connections",
			},
		});

		// Người dùng khác (`viewerB`) vẫn mở kết nối bình thường song song
		const connB = await openLiveWs(app, ev.slug, { cookie: cookieB });
		expect(connB.res.status).toBe(101);
		await connB.waitForCount(3);

		// Đồng bộ hoạt động thật của `runnerA` qua `processWebhookEvent` -> chạy DO alarm -> CẢ `runnerA` lẫn `viewerB` tự nhận version 2
		const actId = nextSeq();
		const whId = await insertWebhookRow({
			objectType: "activity",
			objectId: actId,
			aspectType: "create",
			ownerId: runnerA.athleteId,
		});
		const whRes = await processWebhookEvent(whId, buildTestEnv(), {
			now: () => NOW,
			stravaFetch: async () =>
				Response.json({
					...WATCH_RUN_DETAIL,
					id: actId,
					athlete: { id: runnerA.athleteId, resource_state: 1 },
				}),
		});
		expect(whRes.outcome).toBe("synced");

		const stub = trackRoom(ev.id);
		const alarmRan = await runDurableObjectAlarm(stub);
		expect(alarmRan).toBe(true);

		await firstConnA.waitForCount(5);
		await connB.waitForCount(5);

		const liveIndA = wsLeaderboardMessageSchema.parse(
			JSON.parse(atOrThrow(firstConnA.messages, 3)),
		);
		const liveIndB = wsLeaderboardMessageSchema.parse(
			JSON.parse(atOrThrow(connB.messages, 3)),
		);
		const liveTeamB = wsTeamLeaderboardMessageSchema.parse(
			JSON.parse(atOrThrow(connB.messages, 4)),
		);

		expect(liveIndA.version).toBe(2);
		expect(liveIndB).toEqual(liveIndA);
		expect(atOrThrow(liveIndB.rows, 0)).toMatchObject({
			rank: 1,
			user_id: runnerA.userId,
			points_km: 5.241,
			valid_days: 1,
		});
		expect(liveTeamB.version).toBe(2);
		expect(atOrThrow(liveTeamB.rows, 0)).toMatchObject({
			team_id: teamId,
			points_km: 5.241,
		});
		assertNoForbiddenKeys(liveIndB);
		assertNoForbiddenKeys(liveTeamB);

		// BR-19: VĐV đang có bản ghi `user_blocks` active VẪN xem được BXH live qua WebSocket
		const admin = await seedUser({ role: "admin" });
		const blockedViewer = await seedUser({
			displayName: "VĐV Bị Chặn Vẫn Xem",
		});
		await env.DB.prepare(
			`INSERT INTO user_blocks (user_id, event_id, status, reason_code, reason_public, reason_internal, blocked_by, blocked_at)
			 VALUES (?1, ?2, 'active', 'RULE_VIOLATION', 'Vi phạm tốc độ', 'Ghi chú nội bộ chỉ admin', ?3, ?4)`,
		)
			.bind(blockedViewer.userId, ev.id, admin.userId, NOW)
			.run();
		const blockedCookie = await signInCookie(app, blockedViewer.userId);
		const blockedConn = await openLiveWs(app, ev.slug, {
			cookie: blockedCookie,
		});
		expect(blockedConn.res.status).toBe(101);
		await blockedConn.waitForCount(3);

		// Huỷ kết nối Strava của `runnerA` -> `processWebhookEvent` báo DO -> `viewerB` lập tức thấy `runnerA` biến mất ở version 3 (docs/19 §8.11)
		const deauthWhId = await insertWebhookRow({
			objectType: "athlete",
			objectId: runnerA.athleteId,
			aspectType: "update",
			ownerId: runnerA.athleteId,
			eventTime: NOW + 60,
			updates: { authorized: "false" },
		});
		const deauthRes = await processWebhookEvent(deauthWhId, buildTestEnv(), {
			now: () => NOW + 60,
		});
		expect(deauthRes.outcome).toBe("deauthorized");

		const deauthAlarmRan = await runDurableObjectAlarm(stub);
		expect(deauthAlarmRan).toBe(true);

		await connB.waitForCount(7);
		const postRevokeIndB = wsLeaderboardMessageSchema.parse(
			JSON.parse(atOrThrow(connB.messages, 5)),
		);
		expect(postRevokeIndB.version).toBe(3);
		expect(postRevokeIndB.rows.map((r) => r.user_id)).toEqual([viewerB.userId]);
	});

	it("9) [BR-01, BR-15, BR-27] wires createApp() join/team/leave -> notifyLeaderboard by default and purges cached finalized DO snapshots on Strava deauthorize", async () => {
		const app = buildLiveTestApp();
		const spy = createSpyLeaderboardNamespace();
		const spiedEnv = buildTestEnv({ LEADERBOARD: spy.namespace });

		// 1) Upcoming event: join -> 0 DO calls when user has 0 activities (`rowsWritten === 0`? Wait: join inserts stats row `rowsWritten === 1` -> 1 DO call!), PUT /team (new) -> 1 DO call, PUT /team (same) -> 0 DO calls, POST /leave -> 1 DO call
		const upcomingEv = await seedEvent({
			status: "upcoming",
			startAt: NOW + 10_000,
			endAt: NOW + 90_000,
		});
		await env.DB.prepare(
			"UPDATE events SET has_teams = 1, team_lock_at = ?1 WHERE id = ?2",
		)
			.bind(NOW + 50_000, upcomingEv.id)
			.run();
		const team1 = await seedTeam(upcomingEv.id, "Đội 1");
		const team2 = await seedTeam(upcomingEv.id, "Đội 2");
		const joiner = await seedUser({ displayName: "VĐV Join Live" });
		const joinCookie = await signInCookie(app, joiner.userId, spiedEnv);

		const joinRes = await app.fetch(
			new Request(`${APP_ORIGIN}/api/events/${upcomingEv.slug}/join`, {
				method: "POST",
				headers: {
					Origin: APP_ORIGIN,
					Cookie: joinCookie,
					"Content-Type": "application/json",
				},
				body: JSON.stringify({ team_id: team1 }),
			}),
			spiedEnv,
		);
		expect(joinRes.status).toBe(200);
		expect(spy.calls).toHaveLength(1);
		expect(atOrThrow(spy.calls, 0).roomName).toBe(String(upcomingEv.id));

		// Same team PUT -> idempotent, 0 extra DO calls
		spy.calls.length = 0;
		const sameTeamRes = await app.fetch(
			new Request(`${APP_ORIGIN}/api/events/${upcomingEv.slug}/team`, {
				method: "PUT",
				headers: {
					Origin: APP_ORIGIN,
					Cookie: joinCookie,
					"Content-Type": "application/json",
				},
				body: JSON.stringify({ team_id: team1 }),
			}),
			spiedEnv,
		);
		expect(sameTeamRes.status).toBe(200);
		expect(spy.calls).toHaveLength(0);

		// Different team PUT -> 1 DO call
		const newTeamRes = await app.fetch(
			new Request(`${APP_ORIGIN}/api/events/${upcomingEv.slug}/team`, {
				method: "PUT",
				headers: {
					Origin: APP_ORIGIN,
					Cookie: joinCookie,
					"Content-Type": "application/json",
				},
				body: JSON.stringify({ team_id: team2 }),
			}),
			spiedEnv,
		);
		expect(newTeamRes.status).toBe(200);
		expect(spy.calls).toHaveLength(1);

		// Leave before start_at -> 1 DO call
		spy.calls.length = 0;
		const leaveRes = await app.fetch(
			new Request(`${APP_ORIGIN}/api/events/${upcomingEv.slug}/leave`, {
				method: "POST",
				headers: { Origin: APP_ORIGIN, Cookie: joinCookie },
			}),
			spiedEnv,
		);
		expect(leaveRes.status).toBe(200);
		expect(spy.calls).toHaveLength(1);

		// 2) Strava Policy §7.4 & [BR-16]: Warm DO snapshots on finalized + unpublished events and open WS viewers,
		//    then deauthorize athlete -> revoked WS closes (4001), viewer WS on finalized room closes (1012), and both snapshots purge PII!
		const finalizedEv = await seedEvent({ status: "finalized" });
		const toggledUnpubEv = await seedEvent({ status: "running", published: 1 });
		trackRoom(finalizedEv.id);
		trackRoom(toggledUnpubEv.id);

		const realNameRunner = await seedUser({
			displayName: "Tên Thật Trước Revoke",
			withTokens: true,
		});
		const observer = await seedUser({ displayName: "Người Xem" });
		await env.DB.batch([
			env.DB.prepare(
				"INSERT INTO event_participants (event_id, user_id, joined_at) VALUES (?1, ?2, ?3)",
			).bind(finalizedEv.id, realNameRunner.userId, START_AT),
			env.DB.prepare(
				`INSERT INTO user_event_stats (
					event_id, user_id, total_km, points_km, valid_days, valid_activities, finished, blocked, reached_at, updated_at
				) VALUES (?1, ?2, 50, 50, 5, 5, 1, 0, ?3, ?3)`,
			).bind(finalizedEv.id, realNameRunner.userId, START_AT + 100),
			env.DB.prepare(
				"INSERT INTO event_participants (event_id, user_id, joined_at) VALUES (?1, ?2, ?3)",
			).bind(toggledUnpubEv.id, realNameRunner.userId, START_AT),
			env.DB.prepare(
				`INSERT INTO user_event_stats (
					event_id, user_id, total_km, points_km, valid_days, valid_activities, finished, blocked, reached_at, updated_at
				) VALUES (?1, ?2, 30, 30, 3, 3, 0, 0, ?3, ?3)`,
			).bind(toggledUnpubEv.id, realNameRunner.userId, START_AT + 200),
		]);

		const obsCookie = await signInCookie(app, observer.userId);
		const revokingCookie = await signInCookie(app, realNameRunner.userId);

		const warmRes = await app.fetch(
			new Request(`${APP_ORIGIN}/api/events/${finalizedEv.slug}/leaderboard`, {
				headers: { Cookie: obsCookie },
			}),
			buildTestEnv(),
		);
		expect(warmRes.status).toBe(200);
		expect(await warmRes.text()).toContain("Tên Thật Trước Revoke");

		// Warm `toggledUnpubEv` DO snapshot, then unpublish (`published = 0`) BEFORE deauthorize
		const warmUnpubRes = await app.fetch(
			new Request(
				`${APP_ORIGIN}/api/events/${toggledUnpubEv.slug}/leaderboard`,
				{ headers: { Cookie: obsCookie } },
			),
			buildTestEnv(),
		);
		expect(warmUnpubRes.status).toBe(200);
		expect(await warmUnpubRes.text()).toContain("Tên Thật Trước Revoke");
		await env.DB.prepare("UPDATE events SET published = 0 WHERE id = ?1")
			.bind(toggledUnpubEv.id)
			.run();

		// Open WS on finalized room for both the revoking user and the observer
		const revokingFinalWs = await openLiveWs(app, finalizedEv.slug, {
			cookie: revokingCookie,
		});
		const obsFinalWs = await openLiveWs(app, finalizedEv.slug, {
			cookie: obsCookie,
		});
		expect(revokingFinalWs.res.status).toBe(101);
		expect(obsFinalWs.res.status).toBe(101);
		await revokingFinalWs.waitForCount(3);
		await obsFinalWs.waitForCount(3);

		const waitCloseCode = (socket: WebSocket | null) =>
			new Promise<{ code: number; reason: string }>((resolve, reject) => {
				if (!socket) {
					reject(new Error("Expected upgraded WebSocket"));
					return;
				}
				const timer = setTimeout(
					() => reject(new Error("Timed out waiting for WS close")),
					3_000,
				);
				socket.addEventListener("close", (ev) => {
					clearTimeout(timer);
					resolve({ code: ev.code, reason: ev.reason });
				});
			});
		const revokingClosePromise = waitCloseCode(revokingFinalWs.ws);
		const obsClosePromise = waitCloseCode(obsFinalWs.ws);

		const deauthWh = await insertWebhookRow({
			objectType: "athlete",
			objectId: realNameRunner.athleteId,
			aspectType: "update",
			ownerId: realNameRunner.athleteId,
			eventTime: NOW + 120,
			updates: { authorized: "false" },
		});
		const deauthOut = await processWebhookEvent(deauthWh, buildTestEnv(), {
			now: () => NOW + 120,
		});
		expect(deauthOut.outcome).toBe("deauthorized");

		expect(await revokingClosePromise).toEqual({
			code: 4001,
			reason: "Strava connection revoked",
		});
		expect(await obsClosePromise).toEqual({
			code: 1012,
			reason: "Snapshot invalidated",
		});

		const postRevokeFinalRes = await app.fetch(
			new Request(`${APP_ORIGIN}/api/events/${finalizedEv.slug}/leaderboard`, {
				headers: { Cookie: obsCookie },
			}),
			buildTestEnv(),
		);
		expect(postRevokeFinalRes.status).toBe(200);
		const postRevokeText = await postRevokeFinalRes.text();
		expect(postRevokeText).not.toContain("Tên Thật Trước Revoke");
		expect(postRevokeText).toContain(`VĐV đã rời #${realNameRunner.userId}`);

		// Re-publish `toggledUnpubEv` -> its cached pre-revoke DO snapshot was purged while unpublished, so PII never resurfaces!
		await env.DB.prepare("UPDATE events SET published = 1 WHERE id = ?1")
			.bind(toggledUnpubEv.id)
			.run();
		const rePublishedRes = await app.fetch(
			new Request(
				`${APP_ORIGIN}/api/events/${toggledUnpubEv.slug}/leaderboard`,
				{ headers: { Cookie: obsCookie } },
			),
			buildTestEnv(),
		);
		expect(rePublishedRes.status).toBe(200);
		expect(await rePublishedRes.text()).not.toContain("Tên Thật Trước Revoke");
	});
});
