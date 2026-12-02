import { env, runInDurableObject } from "cloudflare:test";
import { expect } from "vitest";
import type { LeaderboardRoom } from "../../src/do/leaderboard-room";
import type { Env } from "../../src/env";
import type { createApp } from "../../src/index";

export interface WebSocketCloseSnapshot {
	readonly closed: boolean;
	readonly code: number | null;
	readonly reason: string | null;
}

export interface AttachedLiveSocket {
	readonly ws: WebSocket;
	readonly rawMessages: string[];
	readonly parsedMessages: unknown[];
	readonly errorCount: () => number;
	readonly closeInfo: () => WebSocketCloseSnapshot;
	readonly waitForCount: (
		targetCount: number,
		timeoutMs?: number,
	) => Promise<void>;
	readonly waitForClose: (
		timeoutMs?: number,
	) => Promise<{ code: number; reason: string }>;
}

export interface AttachLiveSocketOptions {
	readonly label?: string;
	readonly parseJson?: boolean;
	readonly defaultTimeoutMs?: number;
}

export interface OpenLiveWebSocketOptions {
	readonly app: ReturnType<typeof createApp>;
	readonly testEnv: Env;
	readonly appOrigin: string;
	readonly slug: string;
	readonly cookie: string;
	readonly activeClientSockets: WebSocket[];
}

export interface LiveWebSocketConnection extends AttachedLiveSocket {
	readonly res: Response;
}

export function atOrThrow<T>(items: readonly T[], index: number): T {
	const item = items[index];
	if (item === undefined) {
		throw new Error(
			`Expected element at index ${index} (length=${items.length})`,
		);
	}
	return item;
}

export function getLeaderboardNamespace(): DurableObjectNamespace<LeaderboardRoom> {
	if (!env.LEADERBOARD) {
		throw new Error("Expected LEADERBOARD DurableObjectNamespace binding");
	}
	return env.LEADERBOARD as DurableObjectNamespace<LeaderboardRoom>;
}

export function getRoomStub(
	eventId: number,
	activeRoomEventIds: Set<number>,
): DurableObjectStub<LeaderboardRoom> {
	activeRoomEventIds.add(eventId);
	const ns = getLeaderboardNamespace();
	return ns.get(ns.idFromName(String(eventId)));
}

export async function cleanupRealtimeRoomsAndSockets(
	activeClientSockets: WebSocket[],
	activeRoomEventIds: Set<number>,
): Promise<void> {
	for (const ws of activeClientSockets.splice(0, activeClientSockets.length)) {
		try {
			ws.close(1000, "test cleanup");
		} catch {
			// Ignore already closed socket
		}
	}

	const ns = env.LEADERBOARD as
		| DurableObjectNamespace<LeaderboardRoom>
		| undefined;
	if (ns) {
		for (const eventId of activeRoomEventIds) {
			try {
				const stub = ns.get(ns.idFromName(String(eventId)));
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
				// Ignore uninstantiated room
			}
		}
	}
	activeRoomEventIds.clear();
}

export function attachLiveSocket(
	ws: WebSocket,
	options: AttachLiveSocketOptions = {},
): AttachedLiveSocket {
	const prefix = options.label ? `${options.label}: ` : "";
	const parseJson = options.parseJson ?? true;
	const defaultTimeoutMs = options.defaultTimeoutMs ?? 10_000;

	const rawMessages: string[] = [];
	const parsedMessages: unknown[] = [];
	const waiters: Array<() => void> = [];
	let errors = 0;
	let closed = false;
	let closeCode: number | null = null;
	let closeReason: string | null = null;

	const wakeWaiters = () => {
		for (const wake of waiters.splice(0, waiters.length)) {
			wake();
		}
	};

	ws.addEventListener("error", () => {
		errors += 1;
		wakeWaiters();
	});

	ws.addEventListener("close", (event) => {
		closed = true;
		closeCode = event.code;
		closeReason = event.reason;
		wakeWaiters();
	});

	ws.addEventListener("message", (event) => {
		const text =
			typeof event.data === "string"
				? event.data
				: new TextDecoder().decode(event.data as ArrayBuffer);
		rawMessages.push(text);
		if (parseJson) {
			parsedMessages.push(JSON.parse(text));
		}
		wakeWaiters();
	});

	ws.accept();

	const waitForCount = async (
		targetCount: number,
		timeoutMs = defaultTimeoutMs,
	): Promise<void> => {
		const deadline = Date.now() + timeoutMs;
		while (rawMessages.length < targetCount) {
			if (closed && rawMessages.length < targetCount) {
				throw new Error(
					`${prefix}WebSocket closed (code=${String(closeCode)}) before receiving ${targetCount} WS messages (got ${rawMessages.length})`,
				);
			}
			const remaining = deadline - Date.now();
			if (remaining <= 0) {
				throw new Error(
					`${prefix}Timed out waiting for ${targetCount} WS messages (got ${rawMessages.length})`,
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

	const waitForClose = async (
		timeoutMs = 5_000,
	): Promise<{ code: number; reason: string }> => {
		const deadline = Date.now() + timeoutMs;
		while (!closed) {
			const remaining = deadline - Date.now();
			if (remaining <= 0) {
				throw new Error(`${prefix}Timed out waiting for WebSocket close`);
			}
			await new Promise<void>((resolve) => {
				const timer = setTimeout(resolve, Math.min(remaining, 25));
				waiters.push(() => {
					clearTimeout(timer);
					resolve();
				});
			});
		}
		return { code: closeCode ?? 1005, reason: closeReason ?? "" };
	};

	return {
		ws,
		rawMessages,
		parsedMessages,
		errorCount: () => errors,
		closeInfo: () => ({ closed, code: closeCode, reason: closeReason }),
		waitForCount,
		waitForClose,
	};
}

export async function openLiveWebSocket(
	options: OpenLiveWebSocketOptions,
): Promise<LiveWebSocketConnection> {
	const res = await options.app.fetch(
		new Request(`${options.appOrigin}/api/events/${options.slug}/live`, {
			method: "GET",
			headers: {
				Origin: options.appOrigin,
				Upgrade: "websocket",
				Cookie: options.cookie,
			},
		}),
		options.testEnv,
	);

	const ws = res.webSocket;
	if (ws) {
		options.activeClientSockets.push(ws);
	} else {
		await res.body?.cancel();
	}

	expect(res.status).toBe(101);
	if (!ws) {
		throw new Error("Expected upgraded WebSocket on 101 response");
	}

	const attached = attachLiveSocket(ws, { parseJson: true });
	return { res, ...attached };
}
