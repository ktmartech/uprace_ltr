import {
	env,
	evictDurableObject,
	runDurableObjectAlarm,
	runInDurableObject,
} from "cloudflare:test";
import { errorResponseSchema } from "@shared/errors";
import {
	wsHelloMessageSchema,
	wsLeaderboardMessageSchema,
	wsPongMessageSchema,
	wsServerMessageSchema,
	wsTeamLeaderboardMessageSchema,
} from "@shared/leaderboard";
import { DEFAULT_RULES, type Rules } from "@shared/rules";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
	type ChangedEndpointResponse,
	getLeaderboardRoomStub,
	LEADERBOARD_DEBOUNCE_MS,
	LeaderboardRoom,
	MAX_WS_CONNECTIONS_PER_USER,
	type SnapshotEndpointResponse,
} from "../src/do/leaderboard-room";
import type { LeaderboardEventContext } from "../src/services/leaderboard";

const START_AT = 1_796_058_000;
const END_AT = 1_798_736_399;
const NOW = 1_796_200_000;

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

let seqCounter = 1;
function nextSeq(): number {
	const current = seqCounter;
	seqCounter += 1;
	return current;
}

function getLeaderboardNamespace(): DurableObjectNamespace<LeaderboardRoom> {
	if (!env.LEADERBOARD) {
		throw new Error("Expected LEADERBOARD DurableObjectNamespace binding");
	}
	return env.LEADERBOARD as DurableObjectNamespace<LeaderboardRoom>;
}

const activeClientSockets: WebSocket[] = [];
const activeRoomStubs = new Set<DurableObjectStub<LeaderboardRoom>>();

function getTrackedStub(eventId: number): DurableObjectStub<LeaderboardRoom> {
	const stub = getLeaderboardRoomStub(getLeaderboardNamespace(), eventId);
	activeRoomStubs.add(stub);
	return stub;
}

afterEach(async () => {
	vi.restoreAllMocks();

	for (const ws of activeClientSockets.splice(0, activeClientSockets.length)) {
		try {
			ws.close(1000, "test cleanup");
		} catch {
			// Socket already closed
		}
	}

	for (const stub of activeRoomStubs) {
		try {
			await runInDurableObject(stub, async (_instance, state) => {
				await state.storage.deleteAlarm();
				for (const serverWs of state.getWebSockets()) {
					try {
						serverWs.close(1000, "cleanup");
					} catch {
						// Ignore already closed socket
					}
				}
			});
		} catch {
			// Ignore if stub was never instantiated
		}
	}
	activeRoomStubs.clear();
});

function makeRulesJson(overrides?: Partial<Rules>): string {
	return JSON.stringify({
		...structuredClone(DEFAULT_RULES),
		...overrides,
	});
}

async function seedEvent(params?: {
	slug?: string;
	status?: "upcoming" | "running" | "grace" | "awaiting_finalize" | "finalized";
	blockedAt?: number | null;
	blockedReason?: string | null;
	rules?: Partial<Rules>;
}): Promise<LeaderboardEventContext> {
	const seq = nextSeq();
	const slug = params?.slug ?? `do-room-event-${seq}`;
	const status = params?.status ?? "running";
	const blockedAt = params?.blockedAt ?? null;
	const blockedReason =
		blockedAt !== null
			? (params?.blockedReason ?? "Tạm khoá sự kiện để kiểm tra kỹ thuật")
			: null;
	const rulesJson = makeRulesJson(params?.rules);

	const row = await env.DB.prepare(
		`INSERT INTO events (
			slug, name, registration_open_at, start_at, end_at, status, published, blocked_at, blocked_reason, rules_json
		) VALUES (?1, ?2, ?3, ?4, ?5, ?6, 1, ?7, ?8, ?9)
		RETURNING id, slug, status, rules_json`,
	)
		.bind(
			slug,
			`Giải DO ${slug}`,
			START_AT - 86_400,
			START_AT,
			END_AT,
			status,
			blockedAt,
			blockedReason,
			rulesJson,
		)
		.first<LeaderboardEventContext>();

	if (!row) {
		throw new Error("Failed to seed event");
	}
	return row;
}

async function seedTeam(eventId: number, name: string): Promise<number> {
	const row = await env.DB.prepare(
		`INSERT INTO teams (event_id, name) VALUES (?1, ?2) RETURNING id`,
	)
		.bind(eventId, name)
		.first<{ id: number }>();
	if (!row) {
		throw new Error("Failed to seed team");
	}
	return row.id;
}

async function seedAthlete(params: {
	displayName: string;
	sex?: "M" | "F" | null;
	role?: "member" | "admin";
}): Promise<number> {
	const seq = nextSeq();
	const row = await env.DB.prepare(
		`INSERT INTO users (
			strava_athlete_id, display_name, avatar_url, sex, role, status, consent_at, consent_version
		) VALUES (?1, ?2, ?3, ?4, ?5, 'active', ?6, 2)
		RETURNING id`,
	)
		.bind(
			90_000 + seq,
			params.displayName,
			`https://avatar.example/${seq}.png`,
			params.sex ?? null,
			params.role ?? "member",
			NOW,
		)
		.first<{ id: number }>();
	if (!row) {
		throw new Error("Failed to seed user");
	}
	return row.id;
}

async function upsertParticipantStats(params: {
	eventId: number;
	userId: number;
	teamId?: number | null;
	pointsKm: number;
	totalKm?: number;
	validDays: number;
	validActivities?: number;
	finished?: boolean;
	blocked?: boolean;
	reachedAt?: number | null;
}): Promise<void> {
	const teamId = params.teamId ?? null;
	const totalKm = params.totalKm ?? params.pointsKm;
	const validActivities = params.validActivities ?? params.validDays;
	const finished = params.finished ? 1 : 0;
	const blocked = params.blocked ? 1 : 0;
	const reachedAt =
		params.reachedAt === undefined ? START_AT + 3_600 : params.reachedAt;

	await env.DB.batch([
		env.DB.prepare(
			`INSERT INTO event_participants (event_id, user_id, team_id, joined_at)
			 VALUES (?1, ?2, ?3, ?4)
			 ON CONFLICT(event_id, user_id) DO UPDATE SET team_id = excluded.team_id`,
		).bind(params.eventId, params.userId, teamId, START_AT),
		env.DB.prepare(
			`INSERT INTO user_event_stats (
				event_id, user_id, team_id, total_km, points_km, valid_days, valid_activities, finished, blocked, reached_at, updated_at
			) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)
			ON CONFLICT(event_id, user_id) DO UPDATE SET
				team_id = excluded.team_id,
				total_km = excluded.total_km,
				points_km = excluded.points_km,
				valid_days = excluded.valid_days,
				valid_activities = excluded.valid_activities,
				finished = excluded.finished,
				blocked = excluded.blocked,
				reached_at = excluded.reached_at,
				updated_at = excluded.updated_at`,
		).bind(
			params.eventId,
			params.userId,
			teamId,
			totalKm,
			params.pointsKm,
			params.validDays,
			validActivities,
			finished,
			blocked,
			reachedAt,
			NOW,
		),
	]);
}

function assertNoForbiddenKeys(value: unknown): void {
	if (typeof value !== "object" || value === null) {
		return;
	}
	if (Array.isArray(value)) {
		for (const item of value) {
			assertNoForbiddenKeys(item);
		}
		return;
	}
	for (const [key, nested] of Object.entries(value)) {
		expect(FORBIDDEN_WS_KEYS).not.toContain(key);
		assertNoForbiddenKeys(nested);
	}
}

function atOrThrow<T>(items: readonly T[], index: number): T {
	const value = items[index];
	if (value === undefined) {
		throw new Error(`Expected element at index ${index} (len=${items.length})`);
	}
	return value;
}

function requireWs(ws: WebSocket | null): WebSocket {
	if (ws === null) {
		throw new Error("Expected upgraded WebSocket");
	}
	return ws;
}

async function connectWsClient(
	stub: DurableObjectStub<LeaderboardRoom>,
	options: {
		eventId?: number;
		userId?: number;
		role?: "member" | "admin";
	} = {},
) {
	const headers = new Headers({ Upgrade: "websocket" });
	if (options.eventId !== undefined) {
		headers.set("x-event-id", String(options.eventId));
	}
	if (options.userId !== undefined) {
		headers.set("x-user-id", String(options.userId));
	}
	if (options.role !== undefined) {
		headers.set("x-user-role", options.role);
	}

	const res = await stub.fetch("https://do.internal/ws", { headers });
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

describe("LeaderboardRoom Durable Object (T3.7)", () => {
	it("[BR-12, BR-13, BR-19] debounces 5 rapid POST /changed calls into 1 alarm, 1 D1 snapshot build, 1 broadcast, and increments version monotonically (1 -> 2 -> 3)", async () => {
		const event = await seedEvent();
		const teamAlpha = await seedTeam(event.id, "Đội Alpha");
		const teamBeta = await seedTeam(event.id, "Đội Beta");

		const u1 = await seedAthlete({ displayName: "Nguyễn A", sex: "M" });
		const u2 = await seedAthlete({ displayName: "Trần B", sex: "F" });
		const u3Blocked = await seedAthlete({ displayName: "Lê Chặn", sex: "M" });

		// u1 & u2 tie on points_km=50, valid_days=5; u2 reached earlier -> u2 rank 1, u1 rank 2 (BR-12)
		await upsertParticipantStats({
			eventId: event.id,
			userId: u1,
			teamId: teamAlpha,
			pointsKm: 50,
			validDays: 5,
			reachedAt: START_AT + 7_200,
		});
		await upsertParticipantStats({
			eventId: event.id,
			userId: u2,
			teamId: teamBeta,
			pointsKm: 50,
			validDays: 5,
			reachedAt: START_AT + 3_600,
		});
		// Blocked user excluded from team Beta points (BR-13) and placed last with null metrics
		await upsertParticipantStats({
			eventId: event.id,
			userId: u3Blocked,
			teamId: teamBeta,
			pointsKm: 999,
			validDays: 20,
			blocked: true,
		});

		const stub = getTrackedStub(event.id);

		// Connect 2 WebSocket clients -> triggers initial snapshot build (version = 1)
		const client1 = await connectWsClient(stub, {
			eventId: event.id,
			userId: u1,
			role: "member",
		});
		const client2 = await connectWsClient(stub, {
			eventId: event.id,
			userId: u2,
			role: "member",
		});

		expect(client1.res.status).toBe(101);
		expect(client2.res.status).toBe(101);
		await client1.waitForCount(3);
		await client2.waitForCount(3);

		expect(
			wsHelloMessageSchema.parse(JSON.parse(atOrThrow(client1.messages, 0))),
		).toEqual({
			type: "hello",
			version: 1,
		});
		const initInd = wsLeaderboardMessageSchema.parse(
			JSON.parse(atOrThrow(client1.messages, 1)),
		);
		expect(initInd.version).toBe(1);
		expect(initInd.rows.map((r) => [r.user_id, r.rank])).toEqual([
			[u2, 1],
			[u1, 2],
			[u3Blocked, null],
		]);

		const initTeam = wsTeamLeaderboardMessageSchema.parse(
			JSON.parse(atOrThrow(client1.messages, 2)),
		);
		expect(initTeam.version).toBe(1);
		expect(initTeam.rows.find((r) => r.team_id === teamBeta)?.points_km).toBe(
			50,
		);

		// Update u1 to 80 km before firing 5 rapid POST /changed calls
		await upsertParticipantStats({
			eventId: event.id,
			userId: u1,
			teamId: teamAlpha,
			pointsKm: 80,
			validDays: 6,
			reachedAt: START_AT + 10_000,
		});

		const beforeChangedMs = Date.now();
		const changedResponses: ChangedEndpointResponse[] = [];
		for (let i = 0; i < 5; i++) {
			const res = await stub.fetch("https://do.internal/changed", {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ event_id: event.id, user_ids: [u1] }),
			});
			expect(res.status).toBe(202);
			changedResponses.push((await res.json()) as ChangedEndpointResponse);
		}

		// Only the 1st call schedules the 2s debounce alarm; calls 2..5 reuse the pending alarm
		expect(changedResponses.map((r) => r.alarm_scheduled)).toEqual([
			true,
			false,
			false,
			false,
			false,
		]);

		const scheduledAlarm = await runInDurableObject(
			stub,
			async (_instance, state) => state.storage.getAlarm(),
		);
		if (scheduledAlarm === null) {
			throw new Error("Expected alarm to be scheduled");
		}
		expect(scheduledAlarm).toBeGreaterThanOrEqual(
			beforeChangedMs + LEADERBOARD_DEBOUNCE_MS - 50,
		);

		// Count D1 batch calls while running the single debounced alarm -> exactly 1 snapshot build
		let d1BatchCalls = 0;
		await runInDurableObject(stub, async (instance) => {
			const db = (instance as unknown as { env: { DB: D1Database } }).env.DB;
			const origBatch = db.batch.bind(db);
			vi.spyOn(db, "batch").mockImplementation(async (stmts) => {
				d1BatchCalls += 1;
				return origBatch(stmts);
			});
			await instance.alarm();
			await (
				instance as unknown as { ctx: DurableObjectState }
			).ctx.storage.deleteAlarm();
		});
		expect(d1BatchCalls).toBe(1);

		await client1.waitForCount(5);
		await client2.waitForCount(5);

		const v2Ind = wsLeaderboardMessageSchema.parse(
			JSON.parse(atOrThrow(client1.messages, 3)),
		);
		const v2Team = wsTeamLeaderboardMessageSchema.parse(
			JSON.parse(atOrThrow(client1.messages, 4)),
		);
		expect(v2Ind.version).toBe(2);
		expect(v2Ind.rows.map((r) => [r.user_id, r.rank, r.points_km])).toEqual([
			[u1, 1, 80],
			[u2, 2, 50],
			[u3Blocked, null, null],
		]);
		expect(v2Team.version).toBe(2);
		expect(v2Team.rows.map((r) => [r.team_id, r.rank, r.points_km])).toEqual([
			[teamAlpha, 1, 80],
			[teamBeta, 2, 50],
		]);

		// Second client received identical version 2 broadcast
		expect(
			wsLeaderboardMessageSchema.parse(
				JSON.parse(atOrThrow(client2.messages, 3)),
			).version,
		).toBe(2);

		// Trigger another /changed + runDurableObjectAlarm(stub) -> version increments 2 -> 3
		const resChanged2 = await stub.fetch("https://do.internal/changed", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ user_ids: [u2] }),
		});
		expect(resChanged2.status).toBe(202);
		expect(
			((await resChanged2.json()) as ChangedEndpointResponse).alarm_scheduled,
		).toBe(true);

		const alarmRan = await runDurableObjectAlarm(stub);
		expect(alarmRan).toBe(true);
		expect(await runDurableObjectAlarm(stub)).toBe(false);

		await client1.waitForCount(7);
		const v3Ind = wsLeaderboardMessageSchema.parse(
			JSON.parse(atOrThrow(client1.messages, 5)),
		);
		const v3Team = wsTeamLeaderboardMessageSchema.parse(
			JSON.parse(atOrThrow(client1.messages, 6)),
		);
		expect(v3Ind.version).toBe(3);
		expect(v3Team.version).toBe(3);
	});

	it("[BR-12] survives Durable Object eviction: GET /snapshot returns persisted { version, snapshot } with 0 D1 queries", async () => {
		const event = await seedEvent();
		const athlete = await seedAthlete({ displayName: "Phạm Bền Bỉ", sex: "F" });
		await upsertParticipantStats({
			eventId: event.id,
			userId: athlete,
			pointsKm: 42.195,
			validDays: 4,
		});

		const stub = getTrackedStub(event.id);

		// Cold miss -> builds snapshot from D1 and persists version=1
		const missRes = await stub.fetch(
			`https://do.internal/snapshot?event_id=${event.id}`,
		);
		expect(missRes.status).toBe(200);
		const firstBody = (await missRes.json()) as SnapshotEndpointResponse;
		expect(firstBody.version).toBe(1);
		expect(firstBody.snapshot.event_slug).toBe(event.slug);
		expect(firstBody.snapshot.total_km_event).toBe(42.195);
		expect(firstBody.snapshot.rows_read).toBeGreaterThan(0);

		// Evict the running Durable Object instance completely from memory
		await evictDurableObject(stub);

		// Re-lookup stub from namespace (fresh DO instance) and verify 0 D1 prepare/batch calls on GET /snapshot
		const freshStub = getTrackedStub(event.id);
		const hitBody = await runInDurableObject(freshStub, async (instance) => {
			const db = (instance as unknown as { env: { DB: D1Database } }).env.DB;
			const prepareSpy = vi.spyOn(db, "prepare");
			const batchSpy = vi.spyOn(db, "batch");

			const res = await instance.fetch(
				new Request(`https://do.internal/snapshot?event_id=${event.id}`),
			);
			expect(res.status).toBe(200);
			expect(prepareSpy).not.toHaveBeenCalled();
			expect(batchSpy).not.toHaveBeenCalled();

			return (await res.json()) as SnapshotEndpointResponse;
		});

		expect(hitBody).toEqual(firstBody);
	});

	it("[BR-15, BR-22] freezes snapshot and broadcasts 0 WebSocket frames when event is locked (blocked_at) or finalized", async () => {
		const event = await seedEvent();
		const u1 = await seedAthlete({ displayName: "Vũ Tốc Độ", sex: "M" });
		await upsertParticipantStats({
			eventId: event.id,
			userId: u1,
			pointsKm: 25,
			validDays: 3,
		});

		const stub = getTrackedStub(event.id);
		const client = await connectWsClient(stub, {
			eventId: event.id,
			userId: u1,
			role: "member",
		});
		await client.waitForCount(3);
		expect(client.messages).toHaveLength(3);

		// 1) Lock the event (BR-22) and mutate D1 stats underneath
		await env.DB.prepare(
			`UPDATE events SET blocked_at = ?1, blocked_reason = ?2 WHERE id = ?3`,
		)
			.bind(NOW, "Tạm khoá sự kiện để đối soát dữ liệu", event.id)
			.run();
		await upsertParticipantStats({
			eventId: event.id,
			userId: u1,
			pointsKm: 99,
			validDays: 9,
		});

		await stub.fetch("https://do.internal/changed", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ event_id: event.id, user_ids: [u1] }),
		});
		expect(await runDurableObjectAlarm(stub)).toBe(true);

		// 0 new WS frames sent; persisted snapshot remains frozen at 25 km & version 1
		expect(client.messages).toHaveLength(3);
		const frozenSnapRes = await stub.fetch("https://do.internal/snapshot");
		const frozenSnap = (await frozenSnapRes.json()) as SnapshotEndpointResponse;
		expect(frozenSnap.version).toBe(1);
		expect(frozenSnap.snapshot.total_km_event).toBe(25);

		// Unlock event -> /changed + alarm now refreshes snapshot to 99 km (version 2) and broadcasts
		await env.DB.prepare(
			`UPDATE events SET blocked_at = NULL, blocked_reason = NULL WHERE id = ?1`,
		)
			.bind(event.id)
			.run();
		await stub.fetch("https://do.internal/changed", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ user_ids: [u1] }),
		});
		expect(await runDurableObjectAlarm(stub)).toBe(true);
		await client.waitForCount(5);
		expect(
			wsLeaderboardMessageSchema.parse(
				JSON.parse(atOrThrow(client.messages, 3)),
			).version,
		).toBe(2);

		// 1b) Unpublish event -> alarm freezes snapshot & broadcasts 0 frames
		await env.DB.prepare(`UPDATE events SET published = 0 WHERE id = ?1`)
			.bind(event.id)
			.run();
		await stub.fetch("https://do.internal/changed", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ user_ids: [u1] }),
		});
		expect(await runDurableObjectAlarm(stub)).toBe(true);
		expect(client.messages).toHaveLength(5);
		await env.DB.prepare(`UPDATE events SET published = 1 WHERE id = ?1`)
			.bind(event.id)
			.run();

		// 2) Finalize the event (BR-15) and mutate stats again -> alarm must NOT broadcast or overwrite
		await env.DB.prepare(
			`UPDATE events SET status = 'finalized', finalized_at = ?1 WHERE id = ?2`,
		)
			.bind(NOW + 100, event.id)
			.run();
		await upsertParticipantStats({
			eventId: event.id,
			userId: u1,
			pointsKm: 150,
			validDays: 12,
		});

		await stub.fetch("https://do.internal/changed", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ user_ids: [u1] }),
		});
		expect(await runDurableObjectAlarm(stub)).toBe(true);

		expect(client.messages).toHaveLength(5);
		const finalizedSnapRes = await stub.fetch("https://do.internal/snapshot");
		const finalizedSnap =
			(await finalizedSnapRes.json()) as SnapshotEndpointResponse;
		expect(finalizedSnap.version).toBe(2);
		expect(finalizedSnap.snapshot.total_km_event).toBe(99);
	});

	it('[BR-12] auto-responds {"type":"pong"} to {"type":"ping"} via Hibernation API without invoking webSocketMessage, including across eviction', async () => {
		const event = await seedEvent();
		const u1 = await seedAthlete({ displayName: "Hoàng Ping", sex: "M" });
		await upsertParticipantStats({
			eventId: event.id,
			userId: u1,
			pointsKm: 10,
			validDays: 1,
		});

		const stub = getTrackedStub(event.id);
		const protoSpy = vi.spyOn(LeaderboardRoom.prototype, "webSocketMessage");

		const client = await connectWsClient(stub, {
			eventId: event.id,
			userId: u1,
			role: "member",
		});
		await client.waitForCount(3);
		const clientSocket = requireWs(client.ws);

		// Send {"type":"ping"} -> runtime auto-responds {"type":"pong"} without calling webSocketMessage
		clientSocket.send('{"type":"ping"}');
		await client.waitForCount(4);

		expect(
			wsPongMessageSchema.parse(JSON.parse(atOrThrow(client.messages, 3))),
		).toEqual({
			type: "pong",
		});
		expect(protoSpy).not.toHaveBeenCalled();

		// Evict DO with hibernated WebSockets intact -> ping STILL auto-responds pong without waking handler,
		// and subsequent alarm STILL broadcasts to the hibernated client!
		await evictDurableObject(stub, { webSockets: "hibernate" });

		clientSocket.send('{"type":"ping"}');
		await client.waitForCount(5);
		expect(
			wsPongMessageSchema.parse(JSON.parse(atOrThrow(client.messages, 4))),
		).toEqual({
			type: "pong",
		});
		expect(protoSpy).not.toHaveBeenCalled();

		// Non-ping frame wakes DO and invokes webSocketMessage safely without throwing
		clientSocket.send('{"type":"unexpected_custom_frame"}');
		await new Promise((r) => setTimeout(r, 30));
		expect(protoSpy).toHaveBeenCalledTimes(1);

		await stub.fetch("https://do.internal/changed", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ event_id: event.id, user_ids: [u1] }),
		});
		expect(await runDurableObjectAlarm(stub)).toBe(true);
		await client.waitForCount(7);
		expect(
			wsLeaderboardMessageSchema.parse(
				JSON.parse(atOrThrow(client.messages, 5)),
			).version,
		).toBe(2);
	});

	it("[BR-25, BR-27] enforces 5-socket per-user cap, survives broken sockets during broadcast, and projects self_only privacy per socket with zero sensitive field leaks", async () => {
		const event = await seedEvent({
			rules: {
				leaderboard: { visibility: "self_only" },
			},
		});
		const teamId = await seedTeam(event.id, "Đội Bí Mật");
		const memberA = await seedAthlete({
			displayName: "Đặng Thành Viên A",
			sex: "F",
			role: "member",
		});
		const memberB = await seedAthlete({
			displayName: "Bùi Thành Viên B",
			sex: "M",
			role: "member",
		});
		const adminUser = await seedAthlete({
			displayName: "Quản Trị Viên",
			sex: "M",
			role: "admin",
		});

		await upsertParticipantStats({
			eventId: event.id,
			userId: memberA,
			teamId,
			pointsKm: 30,
			validDays: 3,
			reachedAt: START_AT + 1_000,
		});
		await upsertParticipantStats({
			eventId: event.id,
			userId: memberB,
			teamId,
			pointsKm: 60,
			validDays: 6,
			reachedAt: START_AT + 2_000,
		});

		const stub = getTrackedStub(event.id);
		expect(MAX_WS_CONNECTIONS_PER_USER).toBe(5);

		// Open 5 WebSocket connections for memberA -> all 5 succeed (101)
		const memberASockets: Awaited<ReturnType<typeof connectWsClient>>[] = [];
		for (let i = 0; i < MAX_WS_CONNECTIONS_PER_USER; i++) {
			const conn = await connectWsClient(stub, {
				eventId: event.id,
				userId: memberA,
				role: "member",
			});
			expect(conn.res.status).toBe(101);
			await conn.waitForCount(3);
			memberASockets.push(conn);
		}

		// 6th connection for memberA is rejected with 429 RATE_LIMITED BEFORE accepting
		const sixthConn = await connectWsClient(stub, {
			eventId: event.id,
			userId: memberA,
			role: "member",
		});
		expect(sixthConn.res.status).toBe(429);
		expect(errorResponseSchema.parse(await sixthConn.res.json())).toEqual({
			error: {
				code: "RATE_LIMITED",
				message: "Too many active WebSocket connections",
			},
		});

		// Admin user and memberB can still connect independently
		const adminConn = await connectWsClient(stub, {
			eventId: event.id,
			userId: adminUser,
			role: "admin",
		});
		const memberBConn = await connectWsClient(stub, {
			eventId: event.id,
			userId: memberB,
			role: "member",
		});
		expect(adminConn.res.status).toBe(101);
		expect(memberBConn.res.status).toBe(101);
		await adminConn.waitForCount(3);
		await memberBConn.waitForCount(3);

		// Verify initial self_only projection on connect (BR-25, BR-27):
		// memberA only sees memberA (with true rank 2 preserved) and empty team rows;
		// admin sees both memberB & memberA and full team leaderboard!
		const firstMemberASocket = atOrThrow(memberASockets, 0);
		const memberAInitInd = wsLeaderboardMessageSchema.parse(
			JSON.parse(atOrThrow(firstMemberASocket.messages, 1)),
		);
		const memberAInitTeam = wsTeamLeaderboardMessageSchema.parse(
			JSON.parse(atOrThrow(firstMemberASocket.messages, 2)),
		);
		expect(memberAInitInd.rows.map((r) => [r.user_id, r.rank])).toEqual([
			[memberA, 2],
		]);
		expect(memberAInitTeam.rows).toEqual([]);

		const adminInitInd = wsLeaderboardMessageSchema.parse(
			JSON.parse(atOrThrow(adminConn.messages, 1)),
		);
		const adminInitTeam = wsTeamLeaderboardMessageSchema.parse(
			JSON.parse(atOrThrow(adminConn.messages, 2)),
		);
		expect(adminInitInd.rows.map((r) => [r.user_id, r.rank])).toEqual([
			[memberB, 1],
			[memberA, 2],
		]);
		expect(adminInitTeam.rows).toHaveLength(1);
		expect(adminInitTeam.rows[0]?.points_km).toBe(90);

		// Simulate a broken server socket (1st socket of memberA throws on send) during alarm broadcast
		await upsertParticipantStats({
			eventId: event.id,
			userId: memberA,
			teamId,
			pointsKm: 75,
			validDays: 7,
			reachedAt: START_AT + 5_000,
		});

		await runInDurableObject(stub, async (instance, state) => {
			const memberServerSockets = state.getWebSockets(`user:${memberA}`);
			expect(memberServerSockets).toHaveLength(5);
			const brokenSocket = atOrThrow(memberServerSockets, 0);
			vi.spyOn(brokenSocket, "send").mockImplementation(() => {
				throw new Error("Simulated broken pipe");
			});

			await instance.alarm();
		});

		// Healthy sockets (memberASockets[1..4], memberBConn, adminConn) still receive v2 frames!
		const secondMemberASocket = atOrThrow(memberASockets, 1);
		await secondMemberASocket.waitForCount(5);
		await memberBConn.waitForCount(5);
		await adminConn.waitForCount(5);

		const memberAV2Ind = wsLeaderboardMessageSchema.parse(
			JSON.parse(atOrThrow(secondMemberASocket.messages, 3)),
		);
		const memberAV2Team = wsTeamLeaderboardMessageSchema.parse(
			JSON.parse(atOrThrow(secondMemberASocket.messages, 4)),
		);
		expect(memberAV2Ind.version).toBe(2);
		expect(
			memberAV2Ind.rows.map((r) => [r.user_id, r.rank, r.points_km]),
		).toEqual([[memberA, 1, 75]]);
		expect(memberAV2Team.rows).toEqual([]);

		const memberBV2Ind = wsLeaderboardMessageSchema.parse(
			JSON.parse(atOrThrow(memberBConn.messages, 3)),
		);
		expect(
			memberBV2Ind.rows.map((r) => [r.user_id, r.rank, r.points_km]),
		).toEqual([[memberB, 2, 60]]);

		const adminV2Ind = wsLeaderboardMessageSchema.parse(
			JSON.parse(atOrThrow(adminConn.messages, 3)),
		);
		const adminV2Team = wsTeamLeaderboardMessageSchema.parse(
			JSON.parse(atOrThrow(adminConn.messages, 4)),
		);
		expect(adminV2Ind.rows.map((r) => [r.user_id, r.rank])).toEqual([
			[memberA, 1],
			[memberB, 2],
		]);
		expect(adminV2Team.rows[0]?.points_km).toBe(135);

		// Strict schema + zero-leak verification across every WS message received by every client
		for (const conn of [...memberASockets, memberBConn, adminConn]) {
			for (const rawFrame of conn.messages) {
				const parsedJson: unknown = JSON.parse(rawFrame);
				wsServerMessageSchema.parse(parsedJson);
				assertNoForbiddenKeys(parsedJson);
			}
		}

		// Because brokenSocket was closed with 1011 during broadcast, memberA now has 4 active sockets and can open a new one!
		const replacementConn = await connectWsClient(stub, {
			eventId: event.id,
			userId: memberA,
			role: "member",
		});
		expect(replacementConn.res.status).toBe(101);
		await replacementConn.waitForCount(3);
	});

	it("[BR-12, BR-13, BR-27] validates HTTP inputs, fail-closed WS identity headers, event_id pinning, lifecycle handlers, and 100-athlete D1 rows_read budget", async () => {
		// 1) Stub helper validates positive safe integer eventId
		const ns = getLeaderboardNamespace();
		expect(() => getLeaderboardRoomStub(ns, 0)).toThrow(TypeError);
		expect(() => getLeaderboardRoomStub(ns, -7)).toThrow(TypeError);
		expect(() => getLeaderboardRoomStub(ns, 1.5)).toThrow(TypeError);

		const unseededEventId = 888_888;
		const missingStub = getTrackedStub(unseededEventId);

		// Missing event_id on cold /snapshot, /changed, and /ws -> 400
		const noIdRes = await missingStub.fetch("https://do.internal/snapshot");
		expect(noIdRes.status).toBe(400);

		const coldChangedNoIdRes = await missingStub.fetch(
			"https://do.internal/changed",
			{ method: "POST", body: JSON.stringify({ user_ids: [1] }) },
		);
		expect(coldChangedNoIdRes.status).toBe(400);

		const missingWsIdentity = await connectWsClient(missingStub, {
			eventId: unseededEventId,
		});
		expect(missingWsIdentity.res.status).toBe(400);

		const missingWsRole = await connectWsClient(missingStub, {
			eventId: unseededEventId,
			userId: 1,
		});
		expect(missingWsRole.res.status).toBe(400);

		const coldWsNoEventId = await connectWsClient(
			getTrackedStub(unseededEventId + 1),
			{
				userId: 1,
				role: "member",
			},
		);
		expect(coldWsNoEventId.res.status).toBe(400);

		// Non-existent event in D1 -> 404 on both /snapshot and /ws
		const notFoundRes = await missingStub.fetch(
			`https://do.internal/snapshot?event_id=${unseededEventId}`,
		);
		expect(notFoundRes.status).toBe(404);
		expect(errorResponseSchema.parse(await notFoundRes.json()).error.code).toBe(
			"NOT_FOUND",
		);

		const wsNotFound = await connectWsClient(missingStub, {
			eventId: unseededEventId,
			userId: 1,
			role: "member",
		});
		expect(wsNotFound.res.status).toBe(404);

		// Pinned event_id mismatch -> 400 VALIDATION_ERROR
		const mismatchRes = await missingStub.fetch(
			`https://do.internal/snapshot?event_id=${unseededEventId + 99}`,
		);
		expect(mismatchRes.status).toBe(400);

		// Missing Upgrade header on /ws -> 426
		const noUpgradeRes = await missingStub.fetch("https://do.internal/ws");
		expect(noUpgradeRes.status).toBe(426);

		// Wrong method & unknown route -> 405 / 404
		const wrongMethodRes = await missingStub.fetch(
			"https://do.internal/changed",
			{ method: "GET" },
		);
		expect(wrongMethodRes.status).toBe(405);

		const unknownRouteRes = await missingStub.fetch(
			"https://do.internal/unknown",
		);
		expect(unknownRouteRes.status).toBe(404);

		// Conflicting event_id across query and header -> 400
		const conflictRes = await missingStub.fetch(
			"https://do.internal/changed?event_id=1",
			{
				method: "POST",
				headers: {
					"Content-Type": "application/json",
					"x-event-id": "2",
				},
				body: JSON.stringify({ user_ids: [1] }),
			},
		);
		expect(conflictRes.status).toBe(400);

		// Malformed /changed JSON -> 400
		const badJsonRes = await missingStub.fetch("https://do.internal/changed", {
			method: "POST",
			body: "{bad-json",
		});
		expect(badJsonRes.status).toBe(400);

		// 2) Seed 100 athletes and verify snapshot rows_read stays well within D1 quota budget
		const bigEvent = await seedEvent();
		const team1 = await seedTeam(bigEvent.id, "Đội 1");
		const team2 = await seedTeam(bigEvent.id, "Đội 2");

		for (let i = 0; i < 100; i++) {
			const uid = await seedAthlete({
				displayName: `VĐV Số ${i + 1}`,
				sex: i % 2 === 0 ? "M" : "F",
			});
			await upsertParticipantStats({
				eventId: bigEvent.id,
				userId: uid,
				teamId: i % 2 === 0 ? team1 : team2,
				pointsKm: 10 + i * 0.5,
				validDays: (i % 15) + 1,
				reachedAt: START_AT + i * 60,
			});
		}

		const bigStub = getTrackedStub(bigEvent.id);
		const snapRes = await bigStub.fetch(
			`https://do.internal/snapshot?event_id=${bigEvent.id}`,
		);
		expect(snapRes.status).toBe(200);
		const snapBody = (await snapRes.json()) as SnapshotEndpointResponse;
		expect(snapBody.version).toBe(1);
		expect(snapBody.snapshot.individuals).toHaveLength(100);
		expect(snapBody.snapshot.teams).toHaveLength(2);
		expect(snapBody.snapshot.rows_read).toBeGreaterThan(0);
		expect(snapBody.snapshot.rows_read).toBeLessThanOrEqual(1_250);

		// 3) Verify webSocketClose (1005/1006 fallback to 1000) & webSocketError (1011) never throw
		await runInDurableObject(bigStub, async (instance) => {
			const closeCalls: Array<[number | undefined, string | undefined]> = [];
			const fakeWs = {
				close(code?: number, reason?: string) {
					closeCalls.push([code, reason]);
				},
			} as unknown as WebSocket;

			instance.webSocketClose(fakeWs, 1005, "No status received", false);
			instance.webSocketClose(fakeWs, 1006, "Abnormal closure", false);
			instance.webSocketClose(fakeWs, 1000, "Normal closure", true);
			instance.webSocketError(fakeWs, new Error("boom"));

			expect(closeCalls).toEqual([
				[1000, "No status received"],
				[1000, "Abnormal closure"],
				[1000, "Normal closure"],
				[1011, "WebSocket error"],
			]);
		});
	});
});
