import type { EventDetail } from "@shared/events";
import type {
	DailyLeaderboardResponse,
	IndividualLeaderboardResponse,
	IndividualRow,
	TeamDetailResponse,
	TeamLeaderboardResponse,
} from "@shared/leaderboard";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Layout } from "@/components/Layout";
import {
	BoardTab,
	buildTimelineSteps,
} from "@/components/leaderboard/BoardTab";
import { Podium } from "@/components/leaderboard/Podium";
import { Loading } from "@/components/Status";
import { copy } from "@/copy";
import { leaderboardCopy } from "@/copy/leaderboard";
import { EventLeaderboardPage } from "@/pages/EventLeaderboardPage";
import { EventTeamPage } from "@/pages/EventTeamPage";
import { api, member, server } from "@/test/server";

class MockLiveWebSocket {
	static readonly CONNECTING = 0;
	static readonly OPEN = 1;
	static readonly CLOSING = 2;
	static readonly CLOSED = 3;
	static instances: MockLiveWebSocket[] = [];

	readonly url: string;
	readyState: number = MockLiveWebSocket.CONNECTING;
	onopen: ((ev: Event) => unknown) | null = null;
	onmessage: ((ev: MessageEvent) => unknown) | null = null;
	onerror: ((ev: Event) => unknown) | null = null;
	onclose: ((ev: CloseEvent) => unknown) | null = null;

	constructor(url: string | URL) {
		this.url = String(url);
		MockLiveWebSocket.instances.push(this);
	}

	send(_data: string): void {}

	close(code = 1000, reason = ""): void {
		if (this.readyState === MockLiveWebSocket.CLOSED) return;
		this.readyState = MockLiveWebSocket.CLOSED;
		this.onclose?.(new CloseEvent("close", { code, reason }));
	}

	simulateOpen(): void {
		this.readyState = MockLiveWebSocket.OPEN;
		this.onopen?.(new Event("open"));
	}

	simulateMessage(payload: unknown): void {
		this.onmessage?.(
			new MessageEvent("message", { data: JSON.stringify(payload) }),
		);
	}
}

function makeSampleEventDetail(
	overrides: Partial<EventDetail> = {},
): EventDetail {
	return {
		slug: "uprace-clb",
		name: "Giải Chạy Bộ Trực Tuyến CLB Tháng 12",
		category: "team_battle",
		status: "running",
		start_at: 1_795_000_000,
		end_at: 1_797_000_000,
		registration_open_at: 1_794_500_000,
		grace_hours: 72,
		timezone: "Asia/Ho_Chi_Minh",
		has_teams: true,
		team_lock_at: 1_795_500_000,
		participant_count: 18,
		joined: true,
		my_team_id: 1,
		sports: ["run", "trail"],
		description: "Giải chạy nội bộ rèn luyện sức khoẻ cuối năm.",
		teams: [
			{
				id: 1,
				name: "Đội Tia Chớp",
				captain_user_id: 10,
				captain_display_name: "Lê Minh Hoàng",
				member_count: 4,
			},
			{
				id: 2,
				name: "Đội Bền Bỉ",
				captain_user_id: 20,
				captain_display_name: "Trần Minh Đức",
				member_count: 3,
			},
		],
		rules_readable:
			"Pace 3:30–15:00/km · Tối thiểu 1 km · Chủ nhật ×2 · Hoàn thành: 60 km nữ / 72 km nam trong 12 ngày",
		rules_summary: [
			{
				key: "min_distance",
				label: "Quãng đường tối thiểu / bài",
				value: "≥ 1 km",
			},
			{
				key: "pace",
				label: "Pace TB hợp lệ (Moving time)",
				value: "3:30–15:00/km",
			},
			{
				key: "finish",
				label: "Điều kiện hoàn thành giải",
				value: "60 km nữ / 72 km nam trong 12 ngày",
			},
			{
				key: "multipliers_sync",
				label: "Nhân hệ số & Hạn đồng bộ",
				value: "Chủ nhật ×2 · Sync 72h",
			},
		],
		total_km_event: 312.5,
		valid_activities_count: 48,
		leaderboard_visibility: "members",
		...overrides,
	};
}

const sampleIndividualRows: IndividualRow[] = [
	{
		rank: 1,
		user_id: 10,
		display_name: "Lê Minh Hoàng",
		avatar_url: null,
		team_id: 1,
		team: "Đội Tia Chớp",
		points_km: 88.5,
		total_km: 76.0,
		valid_days: 13,
		finished: true,
		status: "ok",
	},
	{
		rank: 2,
		user_id: 1, // Viewer (`member.id === 1`)
		display_name: "Lan Nguyễn",
		avatar_url: member.avatar_url,
		team_id: 1,
		team: "Đội Tia Chớp",
		points_km: 72.0,
		total_km: 64.5,
		valid_days: 12,
		finished: true,
		status: "ok",
	},
	{
		rank: 3,
		user_id: 20,
		display_name: "Trần Minh Đức",
		avatar_url: null,
		team_id: 2,
		team: "Đội Bền Bỉ",
		points_km: 54.2,
		total_km: 50.0,
		valid_days: 9,
		finished: false,
		status: "ok",
	},
	{
		rank: null,
		user_id: 99,
		display_name: "Hoàng Gia Huy",
		avatar_url: null,
		team_id: 1,
		team: "Đội Tia Chớp",
		points_km: null,
		total_km: null,
		valid_days: null,
		finished: false,
		status: "blocked",
		block_public_reason: "Ghi nhận phương tiện cơ giới sai thể lệ giải.",
	},
];

function renderLeaderboardRoutes(
	initialEntry = "/events/uprace-clb/leaderboard",
	eventDetailOverride?: EventDetail,
) {
	const queryClient = new QueryClient({
		defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
	});
	const detailForTab = eventDetailOverride ?? makeSampleEventDetail();

	const router = createMemoryRouter(
		[
			{
				element: <Layout />,
				HydrateFallback: Loading,
				children: [
					{
						path: "/events",
						element: <h1>Danh sách sự kiện</h1>,
					},
					{
						path: "/events/:slug",
						element: <BoardTab detail={detailForTab} />,
					},
					{
						path: "/events/:slug/leaderboard",
						element: <EventLeaderboardPage />,
					},
					{
						path: "/events/:slug/teams/:id",
						element: <EventTeamPage />,
					},
					{
						path: "/events/:slug/join",
						element: <h1>Trang đăng ký giải</h1>,
					},
				],
			},
		],
		{ initialEntries: [initialEntry] },
	);

	const utils = render(
		<QueryClientProvider client={queryClient}>
			<RouterProvider router={router} />
		</QueryClientProvider>,
	);

	return { ...utils, router, queryClient };
}

describe("Leaderboard & Team Detail UI (T3.12b)", () => {
	const originalWebSocket = globalThis.WebSocket;
	const originalMatchMedia = window.matchMedia;

	beforeEach(() => {
		MockLiveWebSocket.instances = [];
		Object.defineProperty(globalThis, "WebSocket", {
			configurable: true,
			value: MockLiveWebSocket,
		});
	});

	it("[BR-01] sorts sidebar timeline steps chronologically when team_lock_at is after start_at", () => {
		const detail = makeSampleEventDetail({
			registration_open_at: 1_795_971_600, // 30/11/2026 00:00 +07
			start_at: 1_796_058_000, // 01/12/2026 00:00 +07
			team_lock_at: 1_796_662_800, // 08/12/2026 00:00 +07
			end_at: 1_798_736_399, // 31/12/2026 23:59 +07
		});
		const steps = buildTimelineSteps(detail, true, 1_796_211_429); // 02/12/2026 +07
		expect(steps.map((s) => ({ key: s.key, state: s.state }))).toEqual([
			{ key: "registration", state: "done" },
			{ key: "start", state: "done" },
			{ key: "team_lock", state: "current" },
			{ key: "end", state: "upcoming" },
			{ key: "grace", state: "upcoming" },
			{ key: "finalize", state: "upcoming" },
		]);
	});

	afterEach(() => {
		Object.defineProperty(globalThis, "WebSocket", {
			configurable: true,
			value: originalWebSocket,
		});
		Object.defineProperty(window, "matchMedia", {
			configurable: true,
			value: originalMatchMedia,
		});
		vi.restoreAllMocks();
	});

	it("[BR-12] [BR-19] [BR-27] renders Podium top 3, 'Bạn' & 'Hoàn thành' badges, BlockedRow at bottom with '—' rank/km + icon/text badge + tooltip, and toggles showBlocked", async () => {
		const user = userEvent.setup();
		api.me = { ...member, consent_at: 1_796_000_000 };

		let leaderboardHits = 0;
		const detail = makeSampleEventDetail();

		server.use(
			http.get("*/api/events/:slug", () => HttpResponse.json(detail)),
			http.get("*/api/events/:slug/leaderboard", () => {
				leaderboardHits += 1;
				const payload: IndividualLeaderboardResponse = {
					event: "uprace-clb",
					type: "individual",
					version: 5,
					updated_at: 1_796_001_000,
					visibility: "members",
					total_km_event: 312.5,
					rows: sampleIndividualRows,
				};
				return HttpResponse.json(payload);
			}),
		);

		renderLeaderboardRoutes("/events/uprace-clb/leaderboard");

		expect(
			await screen.findByRole("heading", { name: detail.name }),
		).toBeInTheDocument();

		// Podium renders Top 3 active athletes (excluding blocked athlete)
		const podium = await screen.findByRole("region", {
			name: leaderboardCopy.podium.ariaLabel,
		});
		expect(within(podium).getByText("Lê Minh Hoàng")).toBeInTheDocument();
		expect(within(podium).getByText("Lan Nguyễn")).toBeInTheDocument();
		expect(within(podium).getByText("Trần Minh Đức")).toBeInTheDocument();
		expect(within(podium).queryByText("Hoàng Gia Huy")).not.toBeInTheDocument();

		// Viewer's own row highlights with "Bạn" badge & bg-tint, plus "Hoàn thành" badge
		const myRow = screen.getByTestId("athlete-row-1");
		expect(myRow.className).toContain("bg-tint");
		expect(
			within(myRow).getByText(leaderboardCopy.table.youBadge),
		).toBeInTheDocument();
		expect(
			within(myRow).getByText(leaderboardCopy.table.finishedBadge),
		).toBeInTheDocument();

		// BlockedRow is rendered at the bottom after active rows with "—", icon+text badge & public reason tooltip
		const lastActiveRow = screen.getByTestId("athlete-row-20");
		const blockedRow = screen.getByTestId("blocked-row-99");
		expect(
			Boolean(
				lastActiveRow.compareDocumentPosition(blockedRow) &
					Node.DOCUMENT_POSITION_FOLLOWING,
			),
		).toBe(true);

		expect(within(blockedRow).getAllByText("—").length).toBeGreaterThanOrEqual(
			2,
		);
		const blockedBadgeText = within(blockedRow).getByText(
			leaderboardCopy.table.blockedBadge,
		);
		expect(blockedBadgeText.parentElement?.querySelector("svg")).not.toBeNull();
		expect(within(blockedRow).getByRole("tooltip")).toHaveTextContent(
			"Ghi nhận phương tiện cơ giới sai thể lệ giải.",
		);

		// Keyboard focusable trigger on blocked badge wrapper + WCAG 1.4.13 Escape dismissible without losing focus
		const focusableTrigger =
			blockedBadgeText.closest<HTMLElement>("[tabindex='0']");
		expect(focusableTrigger).not.toBeNull();
		act(() => {
			focusableTrigger?.focus();
		});
		expect(focusableTrigger).toHaveFocus();
		expect(within(blockedRow).getByRole("tooltip")).toHaveAttribute(
			"data-state",
			"open",
		);
		await user.keyboard("{Escape}");
		expect(within(blockedRow).getByRole("tooltip")).toHaveAttribute(
			"data-state",
			"closed",
		);
		expect(focusableTrigger).toHaveFocus();

		// Toggling "Hiện tài khoản bị chặn" hides/shows blocked rows with 0 extra HTTP requests
		expect(leaderboardHits).toBe(1);
		const showBlockedCheckbox = screen.getByRole("checkbox", {
			name: leaderboardCopy.filters.showBlocked,
		});
		expect(showBlockedCheckbox).toBeChecked();

		await user.click(showBlockedCheckbox);
		expect(showBlockedCheckbox).not.toBeChecked();
		expect(screen.queryByTestId("blocked-row-99")).not.toBeInTheDocument();
		expect(leaderboardHits).toBe(1);

		await user.click(showBlockedCheckbox);
		expect(screen.getByTestId("blocked-row-99")).toBeInTheDocument();
		expect(leaderboardHits).toBe(1);
	});

	it("[BR-12] [BR-27] filters client-side by team & Vietnamese NFC search (Đ/đ) and resets empty filter state with 0 extra /leaderboard HTTP requests", async () => {
		const user = userEvent.setup();
		api.me = { ...member, consent_at: 1_796_000_000 };

		const requestedUrls: string[] = [];
		const detail = makeSampleEventDetail();

		server.use(
			http.get("*/api/events/:slug", () => HttpResponse.json(detail)),
			http.get("*/api/events/:slug/leaderboard", ({ request }) => {
				requestedUrls.push(new URL(request.url).search);
				const sex = new URL(request.url).searchParams.get("sex");
				const rows =
					sex === "F"
						? sampleIndividualRows.filter((r) => r.user_id === 1)
						: sampleIndividualRows;
				const payload: IndividualLeaderboardResponse = {
					event: "uprace-clb",
					type: "individual",
					version: 5,
					updated_at: 1_796_001_000,
					rows,
				};
				return HttpResponse.json(payload);
			}),
		);

		renderLeaderboardRoutes("/events/uprace-clb/leaderboard");
		await screen.findByTestId("athlete-row-20");
		expect(requestedUrls).toEqual(["?type=individual"]);

		// 1. Filter by Team 2 ("Đội Bền Bỉ") -> preserves true server rank = 3 (BR-12), 0 extra HTTP calls!
		const teamSelect = screen.getByRole("combobox", {
			name: leaderboardCopy.filters.teamAriaLabel,
		});
		await user.selectOptions(teamSelect, "2");

		expect(screen.queryByTestId("athlete-row-10")).not.toBeInTheDocument();
		const ducRow = screen.getByTestId("athlete-row-20");
		expect(within(ducRow).getByText("3")).toBeInTheDocument();
		expect(requestedUrls).toHaveLength(1);

		// Reset team back to "all", then type Vietnamese search "đức" (NFD decomposed input normalized to NFC!)
		await user.selectOptions(teamSelect, "all");
		const searchInput = screen.getByRole("searchbox", {
			name: leaderboardCopy.filters.searchAriaLabel,
		});
		await user.type(searchInput, "đu\u031B\u0301c");

		expect(screen.getByTestId("athlete-row-20")).toBeInTheDocument();
		expect(screen.queryByTestId("athlete-row-10")).not.toBeInTheDocument();
		expect(requestedUrls).toHaveLength(1);

		// 2. Type non-matching search -> empty filter state + "Đặt lại bộ lọc BXH" button, still 0 extra HTTP calls!
		await user.clear(searchInput);
		await user.type(searchInput, "vđv không tồn tại");

		expect(
			screen.getByRole("heading", {
				name: leaderboardCopy.table.emptyFilterHeading,
			}),
		).toBeInTheDocument();
		expect(requestedUrls).toHaveLength(1);

		await user.click(
			screen.getByRole("button", {
				name: leaderboardCopy.table.resetFilters,
			}),
		);
		expect(screen.getByTestId("athlete-row-10")).toBeInTheDocument();
		expect(screen.getByTestId("athlete-row-20")).toBeInTheDocument();
		expect(requestedUrls).toHaveLength(1);

		// 3. Sex filter ("F") queries server snapshot (?type=individual&sex=F) because sex is omitted from public rows (BR-27)
		const sexSelect = screen.getByRole("combobox", {
			name: leaderboardCopy.filters.sexAriaLabel,
		});
		await user.selectOptions(sexSelect, "F");

		await waitFor(() => {
			expect(requestedUrls).toEqual([
				"?type=individual",
				"?type=individual&sex=F",
			]);
		});
		expect(screen.getByTestId("athlete-row-1")).toBeInTheDocument();
		expect(screen.queryByTestId("athlete-row-10")).not.toBeInTheDocument();
	});

	it("[BR-12] shows live WebSocket rank-up delta (+N) and suppresses highlight flash under prefers-reduced-motion", async () => {
		api.me = { ...member, id: 77, consent_at: 1_796_000_000 };

		server.use(
			http.get("*/api/events/:slug/leaderboard", () => {
				const payload: IndividualLeaderboardResponse = {
					event: "uprace-clb",
					type: "individual",
					version: 10,
					updated_at: 1_796_001_000,
					rows: sampleIndividualRows,
				};
				return HttpResponse.json(payload);
			}),
		);

		const { unmount } = renderLeaderboardRoutes("/events/uprace-clb");
		await screen.findByTestId("athlete-row-20");

		await waitFor(() => {
			expect(MockLiveWebSocket.instances.length).toBeGreaterThanOrEqual(1);
		});
		const ws =
			MockLiveWebSocket.instances[MockLiveWebSocket.instances.length - 1];

		act(() => {
			ws?.simulateOpen();
			ws?.simulateMessage({ type: "hello", version: 10 });
			ws?.simulateMessage({
				type: "leaderboard",
				board: "individual",
				version: 11,
				updated_at: 1_796_002_000,
				rows: [
					{
						...sampleIndividualRows[2],
						rank: 1,
						user_id: 20,
						display_name: "Trần Minh Đức",
						avatar_url: null,
						team_id: 2,
						team: "Đội Bền Bỉ",
						points_km: 95.0,
						total_km: 85.0,
						valid_days: 10,
						finished: true,
						status: "ok",
					},
					{
						...sampleIndividualRows[0],
						rank: 2,
						user_id: 10,
						display_name: "Lê Minh Hoàng",
						avatar_url: null,
						team_id: 1,
						team: "Đội Tia Chớp",
						points_km: 88.5,
						total_km: 76.0,
						valid_days: 13,
						finished: true,
						status: "ok",
					},
				],
			});
		});

		const promotedRow = await screen.findByTestId("athlete-row-20");
		expect(
			within(promotedRow).getByLabelText(
				leaderboardCopy.table.rankUpAriaLabel(2),
			),
		).toHaveTextContent("+2");
		expect(promotedRow.className).toContain("bg-tint");
		unmount();

		// Now enable prefers-reduced-motion: reduce -> highlight flash bg-tint is suppressed!
		Object.defineProperty(window, "matchMedia", {
			configurable: true,
			value: vi.fn().mockImplementation((query: string) => ({
				matches: query === "(prefers-reduced-motion: reduce)",
				media: query,
				addEventListener: vi.fn(),
				removeEventListener: vi.fn(),
			})),
		});

		renderLeaderboardRoutes("/events/uprace-clb");
		await screen.findByTestId("athlete-row-20");
		const wsReduced =
			MockLiveWebSocket.instances[MockLiveWebSocket.instances.length - 1];

		act(() => {
			wsReduced?.simulateOpen();
			wsReduced?.simulateMessage({ type: "hello", version: 10 });
			wsReduced?.simulateMessage({
				type: "leaderboard",
				board: "individual",
				version: 12,
				updated_at: 1_796_003_000,
				rows: [
					{
						rank: 1,
						user_id: 20,
						display_name: "Trần Minh Đức",
						avatar_url: null,
						team_id: 2,
						team: "Đội Bền Bỉ",
						points_km: 95.0,
						total_km: 85.0,
						valid_days: 10,
						finished: true,
						status: "ok",
					},
				],
			});
		});

		const reducedRow = await screen.findByTestId("athlete-row-20");
		expect(
			within(reducedRow).getByLabelText(
				leaderboardCopy.table.rankUpAriaLabel(2),
			),
		).toHaveTextContent("+2");
		expect(reducedRow.className).not.toContain("bg-tint");
	});

	it("[BR-13] [BR-19] switches to Đồng đội mode, sorts Tổng km vs TB km / thành viên with 0 extra HTTP calls, and navigates on Enter to /events/:slug/teams/:id", async () => {
		const user = userEvent.setup();
		api.me = { ...member, consent_at: 1_796_000_000 };

		let teamLeaderboardHits = 0;
		const detail = makeSampleEventDetail();

		const teamLeaderboardPayload: TeamLeaderboardResponse = {
			event: "uprace-clb",
			type: "team",
			sort: "total",
			version: 5,
			updated_at: 1_796_001_000,
			rows: [
				{
					rank: 1,
					team_id: 1,
					name: "Đội Tia Chớp",
					member_count: 4,
					active_member_count: 3,
					finished_member_count: 2,
					captain_display_name: "Lê Minh Hoàng",
					points_km: 160.5,
					total_km: 140.5,
					avg_points_km: 53.5,
				},
				{
					rank: 2,
					team_id: 2,
					name: "Đội Bền Bỉ",
					member_count: 2,
					active_member_count: 2,
					finished_member_count: 2,
					captain_display_name: "Trần Minh Đức",
					points_km: 130.0,
					total_km: 120.0,
					avg_points_km: 65.0,
				},
			],
		};

		const teamDetailPayload: TeamDetailResponse = {
			event: "uprace-clb",
			team: {
				id: 1,
				name: "Đội Tia Chớp",
				captain_user_id: 10,
				captain_display_name: "Lê Minh Hoàng",
				member_count: 3,
				active_member_count: 2,
				points_km: 160.5,
				total_km: 140.5,
				avg_points_km: 80.25,
			},
			members: [
				{
					user_id: 10,
					display_name: "Lê Minh Hoàng",
					avatar_url: null,
					is_captain: true,
					points_km: 88.5,
					total_km: 76.0,
					valid_days: 13,
					finished: true,
					status: "ok",
				},
				{
					user_id: 1,
					display_name: "Lan Nguyễn",
					avatar_url: member.avatar_url,
					is_captain: false,
					points_km: 72.0,
					total_km: 64.5,
					valid_days: 12,
					finished: true,
					status: "ok",
				},
				{
					user_id: 99,
					display_name: "Hoàng Gia Huy",
					avatar_url: null,
					is_captain: false,
					points_km: null,
					total_km: null,
					valid_days: null,
					finished: false,
					status: "blocked",
					block_public_reason: "Vi phạm thể lệ đồng đội.",
				},
			],
		};

		server.use(
			http.get("*/api/events/:slug", () => HttpResponse.json(detail)),
			http.get("*/api/events/:slug/leaderboard", ({ request }) => {
				const type = new URL(request.url).searchParams.get("type");
				if (type === "team") {
					teamLeaderboardHits += 1;
					return HttpResponse.json(teamLeaderboardPayload);
				}
				const indPayload: IndividualLeaderboardResponse = {
					event: "uprace-clb",
					type: "individual",
					version: 5,
					updated_at: 1_796_001_000,
					rows: sampleIndividualRows,
				};
				return HttpResponse.json(indPayload);
			}),
			http.get("*/api/events/:slug/teams/:id", ({ params }) => {
				if (params.id === "1") {
					return HttpResponse.json(teamDetailPayload);
				}
				return HttpResponse.json(
					{ error: { code: "NOT_FOUND", message: "Team not found" } },
					{ status: 404 },
				);
			}),
		);

		const { router } = renderLeaderboardRoutes(
			"/events/uprace-clb/leaderboard",
		);
		await screen.findByTestId("athlete-row-10");

		// Switch to Đồng đội mode
		await user.click(
			screen.getByRole("radio", { name: leaderboardCopy.board.modes.team }),
		);

		const team1Row = await screen.findByTestId("team-row-1");
		const team2Row = screen.getByTestId("team-row-2");
		expect(router.state.location.search).toContain("mode=team");
		expect(teamLeaderboardHits).toBe(1);

		// Verify "Đội của tôi" & "1 không tính" badges and initial order (Team 1 before Team 2)
		expect(
			within(team1Row).getByText(leaderboardCopy.teamBoard.myTeamBadge),
		).toBeInTheDocument();
		expect(
			within(team1Row).getByText(
				leaderboardCopy.teamBoard.excludedCountBadge(1),
			),
		).toBeInTheDocument();
		expect(
			Boolean(
				team1Row.compareDocumentPosition(team2Row) &
					Node.DOCUMENT_POSITION_FOLLOWING,
			),
		).toBe(true);

		// Toggle sort to "TB km / thành viên" -> Team 2 (avg 65) moves above Team 1 (avg 53.5) with 0 extra HTTP calls!
		await user.click(
			screen.getByRole("radio", {
				name: leaderboardCopy.teamBoard.sortAvg,
			}),
		);
		const team1AfterAvg = screen.getByTestId("team-row-1");
		const team2AfterAvg = screen.getByTestId("team-row-2");
		expect(
			Boolean(
				team2AfterAvg.compareDocumentPosition(team1AfterAvg) &
					Node.DOCUMENT_POSITION_FOLLOWING,
			),
		).toBe(true);
		expect(teamLeaderboardHits).toBe(1);

		// Focus Team 1 row (role="link", tabIndex=0) and press Enter -> navigates to /events/uprace-clb/teams/1
		team1AfterAvg.focus();
		expect(team1AfterAvg).toHaveFocus();
		await user.keyboard("{Enter}");

		await waitFor(() => {
			expect(router.state.location.pathname).toBe("/events/uprace-clb/teams/1");
		});

		// Verify TeamMembers renders Captain badge, Bạn badge, Hoàn thành badge, and blocked member at bottom
		expect(
			await screen.findByRole("heading", { name: "Đội Tia Chớp" }),
		).toBeInTheDocument();

		const captainMemberRow = screen.getByTestId("team-member-10");
		expect(
			within(captainMemberRow).getByText(leaderboardCopy.teamPage.captainBadge),
		).toBeInTheDocument();

		const viewerMemberRow = screen.getByTestId("team-member-1");
		expect(
			within(viewerMemberRow).getByText(leaderboardCopy.table.youBadge),
		).toBeInTheDocument();
		expect(
			within(viewerMemberRow).getByText(leaderboardCopy.table.finishedBadge),
		).toBeInTheDocument();

		const blockedMemberRow = screen.getByTestId("team-blocked-member-99");
		expect(
			Boolean(
				viewerMemberRow.compareDocumentPosition(blockedMemberRow) &
					Node.DOCUMENT_POSITION_FOLLOWING,
			),
		).toBe(true);
		expect(
			within(blockedMemberRow).getByText(leaderboardCopy.table.blockedBadge),
		).toBeInTheDocument();
		expect(within(blockedMemberRow).getByRole("tooltip")).toHaveTextContent(
			"Vi phạm thể lệ đồng đội.",
		);
		expect(
			within(blockedMemberRow).getAllByText("—").length,
		).toBeGreaterThanOrEqual(2);
	});

	it("[BR-25] handles Daily mode date input + client-side search, finalized badge, self_only banner, timeline toggle, 404 team, and hides Đồng đội when has_teams is false", async () => {
		const user = userEvent.setup();
		api.me = { ...member, consent_at: 1_796_000_000 };

		let dailyHits = 0;
		const finalizedSoloDetail = makeSampleEventDetail({
			has_teams: false,
			teams: [],
			team_lock_at: null,
			status: "finalized",
			leaderboard_visibility: "self_only",
		});

		server.use(
			http.get("*/api/events/:slug/leaderboard", ({ request }) => {
				const url = new URL(request.url);
				if (url.searchParams.get("type") === "daily") {
					dailyHits += 1;
					const dailyPayload: DailyLeaderboardResponse = {
						event: "uprace-clb",
						type: "daily",
						date: url.searchParams.get("date") ?? "2026-12-02",
						version: 5,
						updated_at: 1_796_001_000,
						visibility: "self_only",
						rows: [
							{
								rank: 1,
								user_id: 1,
								display_name: "Lan Nguyễn",
								avatar_url: null,
								team_id: null,
								team: null,
								points_km: 12.4,
								total_km: 6.2,
								activities_count: 1,
							},
						],
					};
					return HttpResponse.json(dailyPayload);
				}

				const indPayload: IndividualLeaderboardResponse = {
					event: "uprace-clb",
					type: "individual",
					version: 5,
					updated_at: 1_796_001_000,
					visibility: "self_only",
					rows: sampleIndividualRows.filter((r) => r.user_id === 1),
				};
				return HttpResponse.json(indPayload);
			}),
			http.get("*/api/events/:slug/teams/:id", () =>
				HttpResponse.json(
					{ error: { code: "NOT_FOUND", message: "Team not found" } },
					{ status: 404 },
				),
			),
		);

		// Render with ?mode=team when has_teams === false -> falls back to individual and hides Đồng đội option
		const { unmount } = renderLeaderboardRoutes(
			"/events/uprace-clb?tab=board&mode=team",
			finalizedSoloDetail,
		);

		expect(
			await screen.findByText(leaderboardCopy.board.finalizedBadge),
		).toBeInTheDocument();
		expect(
			screen.getByText(leaderboardCopy.board.selfOnlyTitle),
		).toBeInTheDocument();
		// Non-admin self_only suppresses Podium even when viewer row is present
		expect(
			screen.queryByRole("region", { name: leaderboardCopy.podium.ariaLabel }),
		).not.toBeInTheDocument();
		expect(
			screen.queryByRole("radio", { name: leaderboardCopy.board.modes.team }),
		).not.toBeInTheDocument();

		// Expand & collapse sidebar timeline (+72h grace deadline)
		expect(
			screen.queryByText(
				leaderboardCopy.board.sidebar.steps.graceDeadline(
					finalizedSoloDetail.grace_hours,
				),
			),
		).not.toBeInTheDocument();
		await user.click(
			screen.getByRole("button", {
				name: leaderboardCopy.board.sidebar.expandMore,
			}),
		);
		expect(
			screen.getByText(
				leaderboardCopy.board.sidebar.steps.graceDeadline(
					finalizedSoloDetail.grace_hours,
				),
			),
		).toBeInTheDocument();

		// Switch to Theo ngày mode -> renders date input and filters client-side with 0 extra HTTP requests
		await user.click(
			screen.getByRole("radio", { name: leaderboardCopy.board.modes.daily }),
		);
		expect(
			await screen.findByLabelText(leaderboardCopy.filters.dateAriaLabel),
		).toBeInTheDocument();
		expect(await screen.findByTestId("athlete-row-1")).toBeInTheDocument();
		expect(dailyHits).toBe(1);

		const searchInput = screen.getByRole("searchbox", {
			name: leaderboardCopy.filters.searchAriaLabel,
		});
		await user.type(searchInput, "lan");
		expect(screen.getByTestId("athlete-row-1")).toBeInTheDocument();
		expect(dailyHits).toBe(1);
		unmount();

		// Verify 404 Team Not Found clean state
		renderLeaderboardRoutes("/events/uprace-clb/teams/999");
		expect(
			await screen.findByRole("heading", {
				name: leaderboardCopy.teamPage.notFoundHeading,
			}),
		).toBeInTheDocument();
	});

	it("[BR-25] renders Strava login gate on guest 401 for /events/:slug/leaderboard and /events/:slug/teams/:id", async () => {
		api.me = null;

		const lbView = renderLeaderboardRoutes("/events/uprace-clb/leaderboard");
		expect(
			await screen.findByRole("heading", {
				name: leaderboardCopy.authGate.heading,
			}),
		).toBeInTheDocument();
		expect(
			within(screen.getByRole("main")).getByRole("link", {
				name: /Kết nối với Strava/i,
			}),
		).toHaveAttribute("href", "/auth/strava");
		lbView.unmount();

		renderLeaderboardRoutes("/events/uprace-clb/teams/1");
		expect(
			await screen.findByRole("heading", {
				level: 1,
				name: leaderboardCopy.authGate.heading,
			}),
		).toBeInTheDocument();
	});

	it("[BR-25] [BR-19] opens ConsentDialog on 403 CONSENT_REQUIRED, refetches leaderboard on accept without reload, filters blocked rows out of Podium, and hides Podium only for non-admin in self_only", async () => {
		const user = userEvent.setup();

		// 1. Podium directly omits status: "blocked" rows
		const podiumDirect = render(
			<Podium
				rows={[
					{
						user_id: 99,
						display_name: "Hoàng Gia Huy",
						avatar_url: null,
						points_km: 120,
						status: "blocked",
					},
					{
						user_id: 10,
						display_name: "Lê Minh Hoàng",
						avatar_url: null,
						points_km: 88.5,
						status: "ok",
					},
				]}
			/>,
		);
		const directRegion = screen.getByRole("region", {
			name: leaderboardCopy.podium.ariaLabel,
		});
		expect(within(directRegion).getByText("Lê Minh Hoàng")).toBeInTheDocument();
		expect(
			within(directRegion).queryByText("Hoàng Gia Huy"),
		).not.toBeInTheDocument();
		podiumDirect.unmount();

		// 2. 403 CONSENT_REQUIRED opens ConsentDialog -> clicking accept refetches and renders leaderboard without page reload
		api.me = { ...member, consent_at: 1_795_000_000 };
		let serverConsented = false;
		const detail = makeSampleEventDetail();

		server.use(
			http.get("*/api/events/:slug", () => {
				if (!serverConsented) {
					return HttpResponse.json(
						{
							error: {
								code: "CONSENT_REQUIRED",
								message: "Consent required",
							},
						},
						{ status: 403 },
					);
				}
				return HttpResponse.json(detail);
			}),
			http.get("*/api/events/:slug/leaderboard", () => {
				if (!serverConsented) {
					return HttpResponse.json(
						{
							error: {
								code: "CONSENT_REQUIRED",
								message: "Consent required",
							},
						},
						{ status: 403 },
					);
				}
				const payload: IndividualLeaderboardResponse = {
					event: "uprace-clb",
					type: "individual",
					version: 6,
					updated_at: 1_796_001_500,
					visibility: "members",
					rows: sampleIndividualRows,
				};
				return HttpResponse.json(payload);
			}),
			http.post("*/api/me/consent", () => {
				serverConsented = true;
				if (api.me) {
					api.me = { ...api.me, consent_at: 1_796_002_000 };
				}
				return HttpResponse.json(api.me);
			}),
		);

		const consentView = renderLeaderboardRoutes(
			"/events/uprace-clb/leaderboard",
		);
		expect(
			await screen.findByRole("heading", {
				level: 1,
				name: leaderboardCopy.consentGate.heading,
			}),
		).toBeInTheDocument();

		const dialog = await screen.findByRole("dialog");
		await user.click(
			within(dialog).getByRole("button", { name: copy.consent.accept }),
		);

		expect(
			await screen.findByRole("heading", { name: detail.name }),
		).toBeInTheDocument();
		expect(await screen.findByTestId("athlete-row-10")).toBeInTheDocument();
		expect(
			screen.getByRole("region", { name: leaderboardCopy.podium.ariaLabel }),
		).toBeInTheDocument();
		consentView.unmount();

		// 3. Admin in self_only mode still sees Podium, while EventTeamPage under self_only shows privacy banner instead of emptyMembers
		api.me = { ...member, role: "admin", consent_at: 1_796_002_000 };
		const selfOnlyDetail = makeSampleEventDetail({
			leaderboard_visibility: "self_only",
		});
		server.use(
			http.get("*/api/events/:slug", () => HttpResponse.json(selfOnlyDetail)),
			http.get("*/api/events/:slug/leaderboard", () => {
				const payload: IndividualLeaderboardResponse = {
					event: "uprace-clb",
					type: "individual",
					version: 7,
					updated_at: 1_796_002_000,
					visibility: "self_only",
					rows: sampleIndividualRows,
				};
				return HttpResponse.json(payload);
			}),
			http.get("*/api/events/:slug/teams/:id", () => {
				const teamPayload: TeamDetailResponse = {
					event: "uprace-clb",
					team: {
						id: 2,
						name: "Đội Bền Bỉ",
						captain_user_id: 20,
						captain_display_name: "Trần Minh Đức",
						member_count: 3,
						active_member_count: 3,
						points_km: 130,
						total_km: 120,
						avg_points_km: 43.33,
					},
					members: [],
				};
				return HttpResponse.json(teamPayload);
			}),
		);

		const adminView = renderLeaderboardRoutes(
			"/events/uprace-clb",
			selfOnlyDetail,
		);
		expect(
			await screen.findByRole("region", {
				name: leaderboardCopy.podium.ariaLabel,
			}),
		).toBeInTheDocument();
		adminView.unmount();

		renderLeaderboardRoutes("/events/uprace-clb/teams/2");
		expect(
			await screen.findByText(leaderboardCopy.board.selfOnlyTitle),
		).toBeInTheDocument();
		expect(
			screen.queryByText(leaderboardCopy.teamPage.emptyMembers),
		).not.toBeInTheDocument();
	});
});
