import {
	type IndividualLeaderboardResponse,
	type IndividualRow,
	type TeamLeaderboardResponse,
	type TeamRow,
	wsPongMessageSchema,
	wsServerMessageSchema,
} from "@shared/leaderboard";
import { type QueryClient, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import { useLiveStatus } from "@/components/LiveStatusContext";
import { eventKeys } from "@/lib/api";

export const DEFAULT_PING_INTERVAL_MS = 25_000;
export const DEFAULT_POLL_INTERVAL_MS = 30_000;
export const DEFAULT_HIDDEN_DISCONNECT_DELAY_MS = 60_000;
export const BASE_RECONNECT_DELAY_MS = 1_000;
export const MAX_RECONNECT_DELAY_MS = 30_000;
export const POLLING_FAILURE_THRESHOLD = 3;

const WS_OPEN = 1;

export interface UseLeaderboardLiveOptions {
	enabled?: boolean;
	pingIntervalMs?: number;
	pollIntervalMs?: number;
	hiddenDisconnectDelayMs?: number;
	createWebSocket?: (url: string) => WebSocket;
}

/**
 * Tạo URL WebSocket từ `window.location` (`https:` → `wss:`, còn lại → `ws:`).
 */
export function buildLeaderboardLiveUrl(
	slug: string,
	locationObj: Pick<Location, "protocol" | "host"> = window.location,
): string {
	const wsProtocol = locationObj.protocol === "https:" ? "wss:" : "ws:";
	return `${wsProtocol}//${locationObj.host}/api/events/${encodeURIComponent(slug)}/live`;
}

/**
 * Exponential backoff `1000 * 2^attempt` trần `30_000` ms + jitter `0–25%` (`docs/19 T3.11c`).
 */
export function computeReconnectDelayMs(
	attempt: number,
	randomFn: () => number = Math.random,
): number {
	const safeAttempt = Math.max(0, Math.min(attempt, 10));
	const base = Math.min(
		MAX_RECONNECT_DELAY_MS,
		BASE_RECONNECT_DELAY_MS * 2 ** safeAttempt,
	);
	const jitterRatio = Math.max(0, Math.min(1, randomFn())) * 0.25;
	return Math.round(base * (1 + jitterRatio));
}

function roundKm3(value: number): number {
	const rounded = Math.round((value + Number.EPSILON) * 1000) / 1000;
	return rounded === 0 ? 0 : rounded;
}

function sumActivePointsKm(rows: readonly IndividualRow[]): number {
	let total = 0;
	for (const row of rows) {
		if (row.status === "ok" && typeof row.points_km === "number") {
			total += roundKm3(row.points_km);
		}
	}
	return roundKm3(total);
}

/**
 * Sắp xếp lại các đội theo `avg_points_km DESC, points_km DESC, total_km DESC, team_id ASC` và tính lại `rank` (`RANK()`, BR-13).
 */
export function sortTeamRowsByAvg(rows: readonly TeamRow[]): TeamRow[] {
	const sorted = [...rows].sort((a, b) => {
		if (b.avg_points_km !== a.avg_points_km) {
			return b.avg_points_km - a.avg_points_km;
		}
		if (b.points_km !== a.points_km) {
			return b.points_km - a.points_km;
		}
		if (b.total_km !== a.total_km) {
			return b.total_km - a.total_km;
		}
		return a.team_id - b.team_id;
	});

	const ranked: TeamRow[] = [];
	for (let i = 0; i < sorted.length; i++) {
		const curr = sorted[i];
		if (!curr) continue;
		const prev = i > 0 ? sorted[i - 1] : undefined;
		const prevRanked = i > 0 ? ranked[i - 1] : undefined;
		const isTie =
			prev !== undefined &&
			prev.avg_points_km === curr.avg_points_km &&
			prev.points_km === curr.points_km &&
			prev.total_km === curr.total_km;
		const rank = isTie && prevRanked !== undefined ? prevRanked.rank : i + 1;
		ranked.push({ ...curr, rank });
	}
	return ranked;
}

function isFilteredOrDailyLeaderboardKey(
	queryKey: readonly unknown[],
	slug: string,
): boolean {
	if (
		queryKey.length < 4 ||
		queryKey[0] !== "events" ||
		queryKey[1] !== "leaderboard" ||
		queryKey[2] !== slug
	) {
		return false;
	}
	const params = queryKey[3];
	if (typeof params !== "object" || params === null) {
		return false;
	}
	const record = params as Record<string, unknown>;
	if (record.type === "daily") {
		return true;
	}
	if (record.type === "individual") {
		return (
			record.sex !== undefined ||
			record.team !== undefined ||
			record.q !== undefined
		);
	}
	return false;
}

function invalidateFilteredAndDailyIfStale(
	queryClient: QueryClient,
	slug: string,
	incomingVersion: number,
	socketHelloVersion: number | null,
	versionBeforeConnect: number,
): void {
	const isLivePush =
		socketHelloVersion === null ||
		incomingVersion > socketHelloVersion ||
		(versionBeforeConnect >= 0 && incomingVersion > versionBeforeConnect);

	void queryClient.invalidateQueries({
		refetchType: "active",
		predicate: (query) => {
			if (!isFilteredOrDailyLeaderboardKey(query.queryKey, slug)) {
				return false;
			}
			const data = query.state.data as { version?: number } | undefined;
			if (data?.version !== undefined && data.version > 0) {
				return data.version < incomingVersion;
			}
			return isLivePush;
		},
	});
}

/**
 * Kết nối WebSocket thời gian thực cho BXH sự kiện (`/api/events/:slug/live`), tự động
 * cập nhật cache TanStack Query, gửi heartbeat `ping` 25s, reconnect backoff + jitter,
 * hạ cấp sang HTTP polling 30s khi lỗi liên tiếp `> 3` lần và tạm ngắt khi tab ẩn lâu (`T3.11c`).
 */
export function useLeaderboardLive(
	slug: string | undefined,
	options?: UseLeaderboardLiveOptions,
): void {
	const queryClient = useQueryClient();
	const { setStatus } = useLiveStatus();

	const enabled = options?.enabled ?? true;
	const pingIntervalMs = options?.pingIntervalMs ?? DEFAULT_PING_INTERVAL_MS;
	const pollIntervalMs = options?.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;
	const hiddenDisconnectDelayMs =
		options?.hiddenDisconnectDelayMs ?? DEFAULT_HIDDEN_DISCONNECT_DELAY_MS;

	const createWebSocketRef = useRef(options?.createWebSocket);
	createWebSocketRef.current = options?.createWebSocket;

	const setStatusRef = useRef(setStatus);
	setStatusRef.current = setStatus;

	const lastVersionRef = useRef<number>(-1);
	const prevSlugRef = useRef<string | undefined>(slug);
	if (prevSlugRef.current !== slug) {
		prevSlugRef.current = slug;
		lastVersionRef.current = -1;
	}

	useEffect(() => {
		if (!slug || !enabled) {
			setStatusRef.current("idle");
			return;
		}

		let disposed = false;
		let currentSocket: WebSocket | null = null;
		let closeActiveSocketCleanly: (() => void) | null = null;
		let pingTimer: ReturnType<typeof setInterval> | null = null;
		let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
		let pollTimer: ReturnType<typeof setInterval> | null = null;
		let hiddenTimer: ReturnType<typeof setTimeout> | null = null;
		let consecutiveFailures = 0;
		let isPolling = false;
		let suspendedByVisibility = false;

		const clearPingTimer = () => {
			if (pingTimer !== null) {
				clearInterval(pingTimer);
				pingTimer = null;
			}
		};

		const clearReconnectTimer = () => {
			if (reconnectTimer !== null) {
				clearTimeout(reconnectTimer);
				reconnectTimer = null;
			}
		};

		const clearHiddenTimer = () => {
			if (hiddenTimer !== null) {
				clearTimeout(hiddenTimer);
				hiddenTimer = null;
			}
		};

		const runPollTick = () => {
			if (disposed || suspendedByVisibility) return;
			void queryClient.invalidateQueries({
				queryKey: eventKeys.leaderboards(slug),
				refetchType: "active",
			});
		};

		const startPolling = () => {
			if (disposed || suspendedByVisibility) return;
			setStatusRef.current("polling");
			if (!isPolling) {
				isPolling = true;
				pollTimer = setInterval(runPollTick, pollIntervalMs);
			}
		};

		const stopPolling = () => {
			isPolling = false;
			if (pollTimer !== null) {
				clearInterval(pollTimer);
				pollTimer = null;
			}
		};

		const closeCurrentSocket = () => {
			clearPingTimer();
			if (closeActiveSocketCleanly !== null) {
				const closeFn = closeActiveSocketCleanly;
				closeActiveSocketCleanly = null;
				currentSocket = null;
				closeFn();
			}
		};

		const isWebSocketSupported = (): boolean => {
			if (createWebSocketRef.current !== undefined) {
				return true;
			}
			return typeof globalThis.WebSocket === "function";
		};

		const scheduleReconnect = () => {
			if (disposed || suspendedByVisibility) return;
			clearReconnectTimer();
			const attempt = Math.max(0, consecutiveFailures - 1);
			const delayMs = computeReconnectDelayMs(attempt);
			reconnectTimer = setTimeout(() => {
				reconnectTimer = null;
				connect();
			}, delayMs);
		};

		const connect = () => {
			if (disposed || suspendedByVisibility) return;
			clearReconnectTimer();
			closeCurrentSocket();

			if (!isWebSocketSupported()) {
				startPolling();
				return;
			}

			const url = buildLeaderboardLiveUrl(slug);
			let ws: WebSocket;
			try {
				const factory =
					createWebSocketRef.current ?? ((u: string) => new WebSocket(u));
				ws = factory(url);
			} catch {
				consecutiveFailures += 1;
				if (consecutiveFailures > POLLING_FAILURE_THRESHOLD) {
					startPolling();
				}
				scheduleReconnect();
				return;
			}

			currentSocket = ws;
			let intentionalClose = false;
			let handledFailure = false;
			const versionBeforeConnect = lastVersionRef.current;
			let socketHelloVersion: number | null = null;

			closeActiveSocketCleanly = () => {
				intentionalClose = true;
				ws.onopen = null;
				ws.onmessage = null;
				ws.onerror = null;
				ws.onclose = null;
				try {
					ws.close(1000, "Client closed");
				} catch {
					// Bỏ qua nếu socket đã đóng.
				}
			};

			const handleSocketFailure = () => {
				if (disposed || intentionalClose || handledFailure) return;
				handledFailure = true;
				clearPingTimer();
				if (currentSocket === ws) {
					currentSocket = null;
					closeActiveSocketCleanly = null;
				}
				ws.onopen = null;
				ws.onmessage = null;
				ws.onerror = null;
				ws.onclose = null;

				consecutiveFailures += 1;
				if (consecutiveFailures > POLLING_FAILURE_THRESHOLD) {
					startPolling();
				}
				scheduleReconnect();
			};

			const markSocketHealthy = () => {
				consecutiveFailures = 0;
				if (isPolling) {
					stopPolling();
				}
				setStatusRef.current("ws");
			};

			ws.onopen = () => {
				if (disposed || intentionalClose || currentSocket !== ws) return;
				clearPingTimer();
				pingTimer = setInterval(() => {
					if (ws.readyState === WS_OPEN) {
						try {
							ws.send('{"type":"ping"}');
						} catch {
							// Sẽ được xử lý qua sự kiện error/close tiếp theo.
						}
					}
				}, pingIntervalMs);
				if (!isPolling) {
					setStatusRef.current("ws");
				}
			};

			ws.onmessage = (event: MessageEvent) => {
				if (disposed || intentionalClose || currentSocket !== ws) return;
				if (typeof event.data !== "string") return;

				let raw: unknown;
				try {
					raw = JSON.parse(event.data);
				} catch {
					return;
				}

				if (wsPongMessageSchema.safeParse(raw).success) {
					markSocketHealthy();
					return;
				}

				const parsed = wsServerMessageSchema.safeParse(raw);
				if (!parsed.success) return;

				markSocketHealthy();
				const msg = parsed.data;

				if (msg.type === "hello") {
					socketHelloVersion = msg.version;
					if (msg.version > lastVersionRef.current) {
						lastVersionRef.current = msg.version;
					}
					return;
				}

				if (msg.type === "leaderboard") {
					if (msg.version < lastVersionRef.current) return;
					lastVersionRef.current = msg.version;

					const individualKey = eventKeys.leaderboard(slug, {
						type: "individual",
					});
					queryClient.setQueryData<IndividualLeaderboardResponse>(
						individualKey,
						(prev) => {
							if (prev && prev.version >= msg.version) {
								return prev;
							}
							const nextTotalKmEvent =
								prev?.total_km_event !== undefined
									? prev.visibility === "self_only"
										? prev.total_km_event
										: sumActivePointsKm(msg.rows)
									: undefined;
							return {
								...(prev?.visibility !== undefined
									? { visibility: prev.visibility }
									: {}),
								...(nextTotalKmEvent !== undefined
									? { total_km_event: nextTotalKmEvent }
									: {}),
								event: slug,
								type: "individual",
								version: msg.version,
								updated_at: msg.updated_at,
								rows: msg.rows,
							};
						},
					);

					invalidateFilteredAndDailyIfStale(
						queryClient,
						slug,
						msg.version,
						socketHelloVersion,
						versionBeforeConnect,
					);
					return;
				}

				if (msg.type === "team_leaderboard") {
					if (msg.version < lastVersionRef.current) return;
					lastVersionRef.current = msg.version;

					const totalKey = eventKeys.leaderboard(slug, {
						type: "team",
						sort: "total",
					});
					queryClient.setQueryData<TeamLeaderboardResponse>(
						totalKey,
						(prev) => {
							if (prev && prev.version >= msg.version) {
								return prev;
							}
							return {
								...(prev?.visibility !== undefined
									? { visibility: prev.visibility }
									: {}),
								...(prev?.total_km_event !== undefined
									? { total_km_event: prev.total_km_event }
									: {}),
								event: slug,
								type: "team",
								sort: "total",
								version: msg.version,
								updated_at: msg.updated_at,
								rows: msg.rows,
							};
						},
					);

					const avgKey = eventKeys.leaderboard(slug, {
						type: "team",
						sort: "avg",
					});
					const cachedAvg =
						queryClient.getQueryData<TeamLeaderboardResponse>(avgKey);
					if (cachedAvg !== undefined && cachedAvg.version < msg.version) {
						queryClient.setQueryData<TeamLeaderboardResponse>(avgKey, {
							...(cachedAvg.visibility !== undefined
								? { visibility: cachedAvg.visibility }
								: {}),
							...(cachedAvg.total_km_event !== undefined
								? { total_km_event: cachedAvg.total_km_event }
								: {}),
							event: slug,
							type: "team",
							sort: "avg",
							version: msg.version,
							updated_at: msg.updated_at,
							rows: sortTeamRowsByAvg(msg.rows),
						});
					}
				}
			};

			ws.onerror = () => {
				handleSocketFailure();
				try {
					ws.close();
				} catch {
					// Bỏ qua nếu socket đã đóng.
				}
			};

			ws.onclose = () => {
				handleSocketFailure();
			};
		};

		const scheduleHiddenDisconnect = () => {
			if (hiddenTimer !== null || suspendedByVisibility) return;
			hiddenTimer = setTimeout(() => {
				hiddenTimer = null;
				if (disposed || document.visibilityState !== "hidden") return;
				suspendedByVisibility = true;
				clearReconnectTimer();
				stopPolling();
				closeCurrentSocket();
				setStatusRef.current("idle");
			}, hiddenDisconnectDelayMs);
		};

		const onVisibilityChange = () => {
			if (disposed) return;
			if (document.visibilityState === "hidden") {
				scheduleHiddenDisconnect();
				return;
			}

			clearHiddenTimer();
			if (suspendedByVisibility) {
				suspendedByVisibility = false;
				if (consecutiveFailures > POLLING_FAILURE_THRESHOLD) {
					startPolling();
					runPollTick();
				}
				connect();
				return;
			}

			if (currentSocket === null && isWebSocketSupported()) {
				connect();
			}
		};

		document.addEventListener("visibilitychange", onVisibilityChange);
		connect();
		if (document.visibilityState === "hidden") {
			scheduleHiddenDisconnect();
		}

		return () => {
			disposed = true;
			document.removeEventListener("visibilitychange", onVisibilityChange);
			clearHiddenTimer();
			clearReconnectTimer();
			stopPolling();
			closeCurrentSocket();
			setStatusRef.current("idle");
		};
	}, [
		slug,
		enabled,
		pingIntervalMs,
		pollIntervalMs,
		hiddenDisconnectDelayMs,
		queryClient,
	]);
}
