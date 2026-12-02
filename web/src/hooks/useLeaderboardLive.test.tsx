import type { IndividualRow, TeamRow } from "@shared/leaderboard";
import {
	QueryClient,
	QueryClientProvider,
	useQuery,
} from "@tanstack/react-query";
import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	LiveStatusProvider,
	useLiveStatus,
} from "@/components/LiveStatusContext";
import {
	buildLeaderboardLiveUrl,
	computeReconnectDelayMs,
	sortTeamRowsByAvg,
	type UseLeaderboardLiveOptions,
	useLeaderboardLive,
} from "@/hooks/useLeaderboardLive";
import { eventKeys } from "@/lib/api";

class MockWebSocket {
	static readonly CONNECTING = 0;
	static readonly OPEN = 1;
	static readonly CLOSING = 2;
	static readonly CLOSED = 3;

	readonly url: string;
	readyState: number = MockWebSocket.CONNECTING;
	sentFrames: string[] = [];
	closeCalls: { code?: number; reason?: string }[] = [];

	onopen: ((ev: Event) => unknown) | null = null;
	onmessage: ((ev: MessageEvent) => unknown) | null = null;
	onerror: ((ev: Event) => unknown) | null = null;
	onclose: ((ev: CloseEvent) => unknown) | null = null;

	constructor(url: string) {
		this.url = url;
	}

	send(data: string): void {
		if (this.readyState !== MockWebSocket.OPEN) {
			throw new Error("Socket is not open");
		}
		this.sentFrames.push(data);
	}

	close(code?: number, reason?: string): void {
		this.closeCalls.push({ code, reason });
		if (this.readyState === MockWebSocket.CLOSED) return;
		this.readyState = MockWebSocket.CLOSED;
		this.onclose?.(new CloseEvent("close", { code: code ?? 1000, reason }));
	}

	simulateOpen(): void {
		this.readyState = MockWebSocket.OPEN;
		this.onopen?.(new Event("open"));
	}

	simulateMessage(payload: unknown): void {
		const data =
			typeof payload === "string" ? payload : JSON.stringify(payload);
		this.onmessage?.(new MessageEvent("message", { data }));
	}

	simulateDrop(code = 1006): void {
		this.readyState = MockWebSocket.CLOSED;
		this.onerror?.(new Event("error"));
		this.onclose?.(new CloseEvent("close", { code }));
	}
}

const sampleIndividualRow = (
	overrides: Partial<IndividualRow> = {},
): IndividualRow => ({
	rank: 1,
	user_id: 10,
	display_name: "Nguyễn Văn A",
	avatar_url: null,
	team_id: 1,
	team: "Đội Sáng",
	points_km: 42.5,
	total_km: 40.0,
	valid_days: 6,
	finished: false,
	status: "ok",
	...overrides,
});

const sampleTeamRow = (overrides: Partial<TeamRow> = {}): TeamRow => ({
	rank: 1,
	team_id: 1,
	name: "Đội Sáng",
	member_count: 4,
	active_member_count: 4,
	points_km: 100,
	total_km: 95,
	avg_points_km: 25,
	...overrides,
});

function setDocumentVisibility(state: DocumentVisibilityState): void {
	Object.defineProperty(document, "visibilityState", {
		configurable: true,
		value: state,
	});
	document.dispatchEvent(new Event("visibilitychange"));
}

function LiveHarness({
	slug,
	options,
}: {
	slug: string | undefined;
	options?: UseLeaderboardLiveOptions;
}) {
	const { status } = useLiveStatus();
	useLeaderboardLive(slug, options);
	return <output data-testid="live-status">{status}</output>;
}

function ProviderStatusView() {
	const { status } = useLiveStatus();
	return <output data-testid="provider-status">{status}</output>;
}

function QueryObservers({
	slug,
	unfilteredIndFetcher,
	filteredIndFetcher,
	dailyFetcher,
}: {
	slug: string;
	unfilteredIndFetcher: () => Promise<unknown>;
	filteredIndFetcher: () => Promise<unknown>;
	dailyFetcher: () => Promise<unknown>;
}) {
	useQuery({
		queryKey: eventKeys.leaderboard(slug, { type: "individual" }),
		queryFn: unfilteredIndFetcher,
		enabled: false,
	});
	useQuery({
		queryKey: eventKeys.leaderboard(slug, { type: "individual", sex: "F" }),
		queryFn: filteredIndFetcher,
		staleTime: 60_000,
	});
	useQuery({
		queryKey: eventKeys.leaderboard(slug, {
			type: "daily",
			date: "2026-12-02",
		}),
		queryFn: dailyFetcher,
		staleTime: 60_000,
	});
	return null;
}

function ActiveBoardObserver({
	slug,
	pollFetchSpy,
}: {
	slug: string;
	pollFetchSpy: () => Promise<unknown>;
}) {
	useQuery({
		queryKey: eventKeys.leaderboard(slug, { type: "individual" }),
		queryFn: pollFetchSpy,
		staleTime: 60_000,
	});
	return null;
}

describe("useLeaderboardLive helpers", () => {
	it("builds wss:// for https: and ws:// for http: with encoded slug", () => {
		expect(
			buildLeaderboardLiveUrl("thang-12-2026", {
				protocol: "https:",
				host: "race.tenclb.vn",
			}),
		).toBe("wss://race.tenclb.vn/api/events/thang-12-2026/live");

		expect(
			buildLeaderboardLiveUrl("giai mua xuan", {
				protocol: "http:",
				host: "localhost:5173",
			}),
		).toBe("ws://localhost:5173/api/events/giai%20mua%20xuan/live");
	});

	it("computes exponential backoff capped at 30s with 0-25% jitter", () => {
		expect(computeReconnectDelayMs(0, () => 0)).toBe(1_000);
		expect(computeReconnectDelayMs(0, () => 1)).toBe(1_250);
		expect(computeReconnectDelayMs(2, () => 0)).toBe(4_000);
		expect(computeReconnectDelayMs(5, () => 0)).toBe(30_000);
		expect(computeReconnectDelayMs(8, () => 1)).toBe(37_500);
	});

	it("[BR-13] re-sorts team rows by avg_points_km DESC, points_km DESC, total_km DESC, team_id ASC with RANK() ties", () => {
		const rows: TeamRow[] = [
			sampleTeamRow({
				rank: 1,
				team_id: 3,
				name: "Đội C",
				points_km: 120,
				total_km: 120,
				avg_points_km: 20,
			}),
			sampleTeamRow({
				rank: 2,
				team_id: 5,
				name: "Đội E",
				points_km: 90,
				total_km: 85,
				avg_points_km: 30,
			}),
			sampleTeamRow({
				rank: 3,
				team_id: 2,
				name: "Đội B",
				points_km: 90,
				total_km: 85,
				avg_points_km: 30,
			}),
			sampleTeamRow({
				rank: 4,
				team_id: 1,
				name: "Đội A (total_km cao hơn)",
				points_km: 90,
				total_km: 89,
				avg_points_km: 30,
			}),
		];

		const sorted = sortTeamRowsByAvg(rows);
		expect(
			sorted.map((r) => ({
				id: r.team_id,
				rank: r.rank,
				avg: r.avg_points_km,
			})),
		).toEqual([
			{ id: 1, rank: 1, avg: 30 },
			{ id: 2, rank: 2, avg: 30 },
			{ id: 5, rank: 2, avg: 30 },
			{ id: 3, rank: 4, avg: 20 },
		]);
	});
});

describe("useLeaderboardLive hook", () => {
	const originalLocation = window.location;

	beforeEach(() => {
		vi.useFakeTimers();
		vi.spyOn(Math, "random").mockReturnValue(0);
		Object.defineProperty(window, "location", {
			configurable: true,
			value: {
				...originalLocation,
				protocol: "https:",
				host: "race.tenclb.vn",
				origin: "https://race.tenclb.vn",
			},
		});
		Object.defineProperty(document, "visibilityState", {
			configurable: true,
			value: "visible",
		});
	});

	afterEach(() => {
		Object.defineProperty(window, "location", {
			configurable: true,
			value: originalLocation,
		});
		Object.defineProperty(document, "visibilityState", {
			configurable: true,
			value: "visible",
		});
		vi.restoreAllMocks();
		vi.useRealTimers();
	});

	it("[BR-12] [BR-13] connects via wss://, sets status to 'ws', updates individual & team caches, ignores stale versions, and sends 25s ping", () => {
		const sockets: MockWebSocket[] = [];
		const createWebSocket = (url: string) => {
			const ws = new MockWebSocket(url);
			sockets.push(ws);
			return ws as unknown as WebSocket;
		};

		const queryClient = new QueryClient({
			defaultOptions: { queries: { retry: false } },
		});

		const unfilteredIndFetcher = vi.fn().mockResolvedValue({
			event: "thang-12-2026",
			type: "individual",
			version: 11,
			updated_at: 1_796_002_000,
			rows: [],
		});
		const filteredIndFetcher = vi.fn().mockResolvedValue({
			event: "thang-12-2026",
			type: "individual",
			version: 11,
			updated_at: 1_796_002_000,
			rows: [],
		});
		const dailyFetcher = vi.fn().mockResolvedValue({
			event: "thang-12-2026",
			type: "daily",
			date: "2026-12-02",
			version: 11,
			updated_at: 1_796_002_000,
			rows: [],
		});

		// Pre-populate cached queries to verify targeted cache updates vs selective invalidation
		queryClient.setQueryData(
			eventKeys.leaderboard("thang-12-2026", { type: "team", sort: "avg" }),
			{
				event: "thang-12-2026",
				type: "team",
				sort: "avg",
				version: 1,
				updated_at: 1_796_000_000,
				rows: [],
			},
		);
		queryClient.setQueryData(
			eventKeys.leaderboard("thang-12-2026", {
				type: "individual",
				sex: "F",
			}),
			{
				event: "thang-12-2026",
				type: "individual",
				version: 10,
				updated_at: 1_796_000_000,
				rows: [],
			},
		);
		queryClient.setQueryData(
			eventKeys.leaderboard("thang-12-2026", {
				type: "daily",
				date: "2026-12-02",
			}),
			{
				event: "thang-12-2026",
				type: "daily",
				date: "2026-12-02",
				version: 0,
				updated_at: 1_796_000_000,
				rows: [],
			},
		);

		render(
			<QueryClientProvider client={queryClient}>
				<LiveStatusProvider>
					<QueryObservers
						slug="thang-12-2026"
						unfilteredIndFetcher={unfilteredIndFetcher}
						filteredIndFetcher={filteredIndFetcher}
						dailyFetcher={dailyFetcher}
					/>
					<LiveHarness
						slug="thang-12-2026"
						options={{ createWebSocket: createWebSocket }}
					/>
				</LiveStatusProvider>
			</QueryClientProvider>,
		);

		expect(sockets).toHaveLength(1);
		const ws = sockets[0];
		expect(ws?.url).toBe("wss://race.tenclb.vn/api/events/thang-12-2026/live");
		expect(screen.getByTestId("live-status")).toHaveTextContent("idle");

		act(() => {
			ws?.simulateOpen();
		});
		expect(screen.getByTestId("live-status")).toHaveTextContent("ws");

		// Initial hello + snapshot frames at version 10
		act(() => {
			ws?.simulateMessage({ type: "hello", version: 10 });
			ws?.simulateMessage({
				type: "leaderboard",
				board: "individual",
				version: 10,
				updated_at: 1_796_001_000,
				rows: [sampleIndividualRow({ points_km: 50 })],
			});
			ws?.simulateMessage({
				type: "team_leaderboard",
				version: 10,
				updated_at: 1_796_001_000,
				rows: [
					sampleTeamRow({
						rank: 1,
						team_id: 1,
						name: "Đội Tổng Cao",
						points_km: 120,
						avg_points_km: 20,
					}),
					sampleTeamRow({
						rank: 2,
						team_id: 2,
						name: "Đội TB Cao",
						points_km: 90,
						avg_points_km: 30,
					}),
				],
			});
		});

		expect(
			queryClient.getQueryData(
				eventKeys.leaderboard("thang-12-2026", { type: "individual" }),
			),
		).toEqual({
			event: "thang-12-2026",
			type: "individual",
			version: 10,
			updated_at: 1_796_001_000,
			rows: [sampleIndividualRow({ points_km: 50 })],
		});

		// Cached sort: "avg" is re-sorted by avg_points_km DESC with recomputed rank
		const avgData = queryClient.getQueryData<{
			rows: TeamRow[];
			version: number;
		}>(eventKeys.leaderboard("thang-12-2026", { type: "team", sort: "avg" }));
		expect(avgData?.version).toBe(10);
		expect(avgData?.rows.map((r) => ({ id: r.team_id, rank: r.rank }))).toEqual(
			[
				{ id: 2, rank: 1 },
				{ id: 1, rank: 2 },
			],
		);

		// Initial frame at version 10 does not redundantly refetch filtered/daily queries already at version 10
		expect(filteredIndFetcher).not.toHaveBeenCalled();
		expect(dailyFetcher).not.toHaveBeenCalled();

		// Stale frame (version 9 < 10) must be ignored
		act(() => {
			ws?.simulateMessage({
				type: "leaderboard",
				board: "individual",
				version: 9,
				updated_at: 1_796_000_500,
				rows: [sampleIndividualRow({ points_km: 1 })],
			});
		});
		expect(
			queryClient.getQueryData<{ version: number }>(
				eventKeys.leaderboard("thang-12-2026", { type: "individual" }),
			)?.version,
		).toBe(10);

		// Live update at version 11 updates unfiltered snapshot directly & invalidates filtered/daily queries
		act(() => {
			ws?.simulateMessage({
				type: "leaderboard",
				board: "individual",
				version: 11,
				updated_at: 1_796_002_000,
				rows: [sampleIndividualRow({ points_km: 62.5 })],
			});
		});
		expect(
			queryClient.getQueryData<{ rows: IndividualRow[]; version: number }>(
				eventKeys.leaderboard("thang-12-2026", { type: "individual" }),
			),
		).toMatchObject({
			version: 11,
			rows: [sampleIndividualRow({ points_km: 62.5 })],
		});
		expect(unfilteredIndFetcher).not.toHaveBeenCalled();
		expect(filteredIndFetcher).toHaveBeenCalledTimes(1);
		expect(dailyFetcher).toHaveBeenCalledTimes(1);

		// Heartbeat ping every 25s + pong handling
		act(() => {
			vi.advanceTimersByTime(25_000);
		});
		expect(ws?.sentFrames).toEqual(['{"type":"ping"}']);

		act(() => {
			ws?.simulateMessage({ type: "pong" });
			vi.advanceTimersByTime(25_000);
		});
		expect(ws?.sentFrames).toEqual(['{"type":"ping"}', '{"type":"ping"}']);
	});

	it("switches to 30s HTTP polling after > 3 consecutive drops and restores 'ws' + stops polling on reconnect", async () => {
		const sockets: MockWebSocket[] = [];
		const createWebSocket = (url: string) => {
			const ws = new MockWebSocket(url);
			sockets.push(ws);
			return ws as unknown as WebSocket;
		};

		const queryClient = new QueryClient({
			defaultOptions: { queries: { retry: false } },
		});
		const pollFetchSpy = vi.fn().mockResolvedValue({
			event: "thang-12-2026",
			type: "individual",
			version: 12,
			updated_at: 1_796_003_000,
			rows: [],
		});

		render(
			<QueryClientProvider client={queryClient}>
				<LiveStatusProvider>
					<ActiveBoardObserver
						slug="thang-12-2026"
						pollFetchSpy={pollFetchSpy}
					/>
					<LiveHarness slug="thang-12-2026" options={{ createWebSocket }} />
				</LiveStatusProvider>
			</QueryClientProvider>,
		);

		// Initial query fetch on mount = 1; flush microtasks so query settles to idle
		await act(async () => {
			await Promise.resolve();
		});
		expect(pollFetchSpy).toHaveBeenCalledTimes(1);
		pollFetchSpy.mockClear();

		// Attempt 1 opens & receives hello -> healthy ("ws")
		act(() => {
			sockets[0]?.simulateOpen();
			sockets[0]?.simulateMessage({ type: "hello", version: 1 });
		});
		expect(screen.getByTestId("live-status")).toHaveTextContent("ws");

		// Drop #1 -> backoff 1_000ms (failures = 1 <= 3, NOT polling yet)
		act(() => {
			sockets[0]?.simulateDrop();
		});
		expect(screen.getByTestId("live-status")).toHaveTextContent("ws");

		act(() => {
			vi.advanceTimersByTime(1_000);
		});
		expect(sockets).toHaveLength(2);

		// Drop #2 -> backoff 2_000ms (failures = 2 <= 3)
		act(() => {
			sockets[1]?.simulateDrop();
			vi.advanceTimersByTime(2_000);
		});
		expect(sockets).toHaveLength(3);
		expect(screen.getByTestId("live-status")).toHaveTextContent("ws");

		// Drop #3 -> backoff 4_000ms (failures = 3 <= 3)
		act(() => {
			sockets[2]?.simulateDrop();
			vi.advanceTimersByTime(4_000);
		});
		expect(sockets).toHaveLength(4);
		expect(screen.getByTestId("live-status")).toHaveTextContent("ws");

		// Drop #4 -> failures = 4 (> 3): degrades to "polling" and polls every 30s!
		act(() => {
			sockets[3]?.simulateDrop();
		});
		expect(screen.getByTestId("live-status")).toHaveTextContent("polling");

		// Advance 30s while background reconnects also fail -> 1 HTTP poll tick fires
		await act(async () => {
			// At +8s -> sockets[4] created -> drop (#5, next at +16s = 24s)
			vi.advanceTimersByTime(8_000);
			sockets[4]?.simulateDrop();
			vi.advanceTimersByTime(16_000);
			sockets[5]?.simulateDrop();
			// Remaining 6s reaches 30_000ms poll interval
			vi.advanceTimersByTime(6_000);
			await Promise.resolve();
		});
		expect(pollFetchSpy).toHaveBeenCalledTimes(1);

		// Next background reconnect succeeds (open + hello) -> stops polling & restores "ws"
		act(() => {
			vi.advanceTimersByTime(24_000);
		});
		const recoveredWs = sockets[sockets.length - 1];
		act(() => {
			recoveredWs?.simulateOpen();
			recoveredWs?.simulateMessage({ type: "hello", version: 15 });
		});

		expect(screen.getByTestId("live-status")).toHaveTextContent("ws");
		pollFetchSpy.mockClear();

		// Advance 90s -> polling timer was stopped, 0 HTTP poll fetches
		act(() => {
			vi.advanceTimersByTime(90_000);
		});
		expect(pollFetchSpy).not.toHaveBeenCalled();
	});

	it("falls back immediately to 30s polling when WebSocket is unsupported", () => {
		const savedWs = globalThis.WebSocket;
		Object.defineProperty(globalThis, "WebSocket", {
			configurable: true,
			value: undefined,
		});

		try {
			const queryClient = new QueryClient({
				defaultOptions: { queries: { retry: false } },
			});
			const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries");

			render(
				<QueryClientProvider client={queryClient}>
					<LiveStatusProvider>
						<LiveHarness slug="thang-12-2026" />
					</LiveStatusProvider>
				</QueryClientProvider>,
			);

			expect(screen.getByTestId("live-status")).toHaveTextContent("polling");
			act(() => {
				vi.advanceTimersByTime(30_000);
			});
			expect(invalidateSpy).toHaveBeenCalledTimes(1);
		} finally {
			Object.defineProperty(globalThis, "WebSocket", {
				configurable: true,
				value: savedWs,
			});
		}
	});

	it("closes socket after tab stays hidden for 60s, reconnects when visible, and resets status to 'idle' on unmount", () => {
		const sockets: MockWebSocket[] = [];
		const createWebSocket = (url: string) => {
			const ws = new MockWebSocket(url);
			sockets.push(ws);
			return ws as unknown as WebSocket;
		};

		const queryClient = new QueryClient({
			defaultOptions: { queries: { retry: false } },
		});

		const { unmount, rerender } = render(
			<QueryClientProvider client={queryClient}>
				<LiveStatusProvider>
					<LiveHarness slug="thang-12-2026" options={{ createWebSocket }} />
				</LiveStatusProvider>
			</QueryClientProvider>,
		);

		act(() => {
			sockets[0]?.simulateOpen();
			sockets[0]?.simulateMessage({ type: "hello", version: 3 });
		});
		expect(screen.getByTestId("live-status")).toHaveTextContent("ws");

		// Brief hide (< 60s) then visible keeps current socket open
		act(() => {
			setDocumentVisibility("hidden");
			vi.advanceTimersByTime(20_000);
			setDocumentVisibility("visible");
		});
		expect(sockets).toHaveLength(1);
		expect(sockets[0]?.readyState).toBe(MockWebSocket.OPEN);

		// Hidden for full 60s -> cleanly closes socket & pauses activity
		act(() => {
			setDocumentVisibility("hidden");
			vi.advanceTimersByTime(60_000);
		});
		expect(sockets[0]?.readyState).toBe(MockWebSocket.CLOSED);
		expect(screen.getByTestId("live-status")).toHaveTextContent("idle");

		// Stays idle while hidden (no background reconnects)
		act(() => {
			vi.advanceTimersByTime(120_000);
		});
		expect(sockets).toHaveLength(1);

		// Tab becomes visible again -> immediately reconnects!
		act(() => {
			setDocumentVisibility("visible");
		});
		expect(sockets).toHaveLength(2);
		act(() => {
			sockets[1]?.simulateOpen();
			sockets[1]?.simulateMessage({ type: "hello", version: 4 });
		});
		expect(screen.getByTestId("live-status")).toHaveTextContent("ws");

		// Disabling hook resets status to "idle" and closes socket
		rerender(
			<QueryClientProvider client={queryClient}>
				<LiveStatusProvider>
					<LiveHarness
						slug="thang-12-2026"
						options={{ enabled: false, createWebSocket }}
					/>
				</LiveStatusProvider>
			</QueryClientProvider>,
		);
		expect(sockets[1]?.readyState).toBe(MockWebSocket.CLOSED);
		expect(screen.getByTestId("live-status")).toHaveTextContent("idle");

		// Re-enable while keeping LiveStatusProvider mounted, then unmount hook consumer -> resets status to "idle"
		rerender(
			<QueryClientProvider client={queryClient}>
				<LiveStatusProvider>
					<ProviderStatusView />
					<LiveHarness
						slug="thang-12-2026"
						options={{ enabled: true, createWebSocket }}
					/>
				</LiveStatusProvider>
			</QueryClientProvider>,
		);
		act(() => {
			sockets[2]?.simulateOpen();
		});
		expect(screen.getByTestId("provider-status")).toHaveTextContent("ws");

		rerender(
			<QueryClientProvider client={queryClient}>
				<LiveStatusProvider>
					<ProviderStatusView />
				</LiveStatusProvider>
			</QueryClientProvider>,
		);
		expect(sockets[2]?.readyState).toBe(MockWebSocket.CLOSED);
		expect(screen.getByTestId("provider-status")).toHaveTextContent("idle");

		unmount();
	});
});
