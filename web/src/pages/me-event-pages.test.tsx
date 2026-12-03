import type { EventDetail } from "@shared/events";
import type {
	DailyProgressPoint,
	MyActivitiesResponse,
	MyActivityRow,
	MyProgress,
} from "@shared/me";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { createMemoryRouter, RouterProvider } from "react-router";
import { describe, expect, it } from "vitest";
import { Layout } from "@/components/Layout";
import { MyActivitiesTab } from "@/components/me/MyActivitiesTab";
import { MyProgressTab } from "@/components/me/MyProgressTab";
import { meEventCopy } from "@/copy/me-event";
import { EventMyProgressPage } from "@/pages/EventMyProgressPage";
import { api, member, server } from "@/test/server";

const SAMPLE_14_DAYS: DailyProgressPoint[] = [
	{ date: "2026-11-17", points_km: 5.2 },
	{ date: "2026-11-18", points_km: 0 },
	{ date: "2026-11-19", points_km: 7.4 },
	{ date: "2026-11-20", points_km: 6.1 },
	{ date: "2026-11-21", points_km: 8.0 },
	{ date: "2026-11-22", points_km: 13.5 }, // Sunday
	{ date: "2026-11-23", points_km: 5.0 },
	{ date: "2026-11-24", points_km: 0 },
	{ date: "2026-11-25", points_km: 9.2 },
	{ date: "2026-11-26", points_km: 12.0 },
	{ date: "2026-11-27", points_km: 0 },
	{ date: "2026-11-28", points_km: 8.6 }, // Saturday
	{ date: "2026-11-29", points_km: 14.2 }, // Sunday
	{ date: "2026-11-30", points_km: 0 }, // Monday (empty)
];

function makeEventDetail(overrides: Partial<EventDetail> = {}): EventDetail {
	const nowSec = Math.floor(Date.now() / 1000);
	return {
		slug: "uprace-clb",
		name: "UpRace Nội Bộ 2026",
		category: "team_battle",
		status: "running",
		start_at: 1_794_762_000,
		end_at: nowSec + 86_400 * 10,
		registration_open_at: 1_794_000_000,
		grace_hours: 48,
		timezone: "Asia/Ho_Chi_Minh",
		has_teams: true,
		team_lock_at: nowSec + 86_400,
		participant_count: 84,
		joined: true,
		my_team_id: 1,
		description: "Giải chạy tích luỹ mùa thu toàn CLB.",
		teams: [
			{
				id: 1,
				name: "Đội Tia Chớp",
				captain_user_id: 10,
				captain_display_name: "Trần Minh Quân",
				member_count: 21,
			},
			{
				id: 2,
				name: "Đội Bứt Phá",
				captain_user_id: 11,
				captain_display_name: "Lê Thu Hà",
				member_count: 19,
			},
		],
		rules_readable:
			"Pace 3:30–12:00/km · Tối thiểu 1 km · Chủ nhật ×2 · Hoàn thành: 60 km trong 12 ngày",
		rules_summary: [],
		total_km_event: 4120.5,
		valid_activities_count: 512,
		leaderboard_visibility: "members",
		...overrides,
	};
}

function makeJoinedProgress(
	overrides: Partial<Extract<MyProgress, { joined: true }>> = {},
): MyProgress {
	return {
		joined: true,
		team_id: 1,
		team_name: "Đội Tia Chớp",
		points_km: 64.8,
		total_km: 45.0,
		strava_km: 45.0,
		valid_days: 9,
		valid_activities: 11,
		review_activities: 1,
		target_km: 60,
		target_days: 12,
		km_basis: "total_km",
		rank: 6,
		finished: false,
		blocked: null,
		backfill_status: null,
		daily: SAMPLE_14_DAYS,
		...overrides,
	};
}

function makeActivityRow(
	overrides: Partial<MyActivityRow> = {},
): MyActivityRow {
	const id = overrides.id ?? 1_360_884_120;
	return {
		id,
		sport_type: "Run",
		start_time: 1_764_373_200, // 2025-11-29 in UTC+7
		local_date: "2026-11-29", // Sunday
		distance_km: 14.2,
		counted_km: 14.2,
		moving_time_s: 4516,
		pace_s_per_km: 318, // 5:18/km
		device_name: "Garmin Forerunner 265",
		is_private: false,
		auto_status: "valid",
		final_status: "valid",
		reasons: [
			{
				code: "MULTIPLIER",
				kind: "info",
				label: "Chủ nhật nhân ×2",
			},
		],
		override_reason: null,
		points_km: 28.4,
		multiplier: 2,
		strava_url: `https://www.strava.com/activities/${id}`,
		...overrides,
	};
}

function renderMeRoute(initialEntry = "/events/uprace-clb/me") {
	const queryClient = new QueryClient({
		defaultOptions: {
			queries: { retry: false },
			mutations: { retry: false },
		},
	});
	const router = createMemoryRouter(
		[
			{
				element: <Layout />,
				children: [
					{ path: "/events", element: <div>events-list-page</div> },
					{
						path: "/events/:slug",
						element: <div>event-detail-destination</div>,
					},
					{
						path: "/events/:slug/join",
						element: <div>event-join-destination</div>,
					},
					{ path: "/events/:slug/me", element: <EventMyProgressPage /> },
					{
						path: "/activities/:id",
						element: <div>activity-detail-destination</div>,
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

function renderIsolatedNode(
	node: React.ReactElement,
	initialPath = "/events/uprace-clb",
) {
	const queryClient = new QueryClient({
		defaultOptions: {
			queries: { retry: false },
			mutations: { retry: false },
		},
	});
	const router = createMemoryRouter(
		[
			{ path: "/events/:slug", element: node },
			{ path: "/events/:slug/join", element: <div>join-screen</div> },
		],
		{ initialEntries: [initialPath] },
	);
	return {
		...render(
			<QueryClientProvider client={queryClient}>
				<RouterProvider router={router} />
			</QueryClientProvider>,
		),
		router,
		queryClient,
	};
}

describe("MyProgressTab & DailyKmChart (T3.12c)", () => {
	it("[BR-11] renders KPI strip, km & valid_days progress bars vs target, rank, 14-day DailyKmChart with distinct Sunday bars, and omits Sprint 4 buttons", async () => {
		api.me = { ...member, consent_at: 1_796_000_000 };
		const detail = makeEventDetail();
		const progress = makeJoinedProgress({
			total_km: 45,
			points_km: 64.8,
			target_km: 60,
			valid_days: 9,
			target_days: 12,
			rank: 6,
			review_activities: 2,
			backfill_status: "running",
		});

		server.use(
			http.get("*/api/events/:slug/me", () => HttpResponse.json(progress)),
		);

		renderIsolatedNode(<MyProgressTab detail={detail} />);

		expect(
			await screen.findByRole("heading", {
				name: meEventCopy.progress.cardTitle,
			}),
		).toBeInTheDocument();

		// 45 / 60 = 75%, 9 / 12 = 75%
		const kmBar = screen.getByRole("progressbar", {
			name: meEventCopy.progress.kmAriaLabel,
		});
		expect(kmBar).toHaveAttribute("aria-valuenow", "75");

		const daysBar = screen.getByRole("progressbar", {
			name: meEventCopy.progress.daysAriaLabel,
		});
		expect(daysBar).toHaveAttribute("aria-valuenow", "75");

		// Rank + team + backfill status
		expect(
			screen.getAllByText(meEventCopy.kpi.rankFormat(6)).length,
		).toBeGreaterThanOrEqual(1);
		expect(screen.getByText("Đội Tia Chớp")).toBeInTheDocument();
		expect(
			screen.getByText(meEventCopy.progress.backfillRunning),
		).toBeInTheDocument();

		// 14-day CSS chart: Sunday 29/11 vs Weekday 28/11 vs Empty 30/11
		const chart = screen.getByRole("list", {
			name: meEventCopy.chart.ariaLabel,
		});
		const items = within(chart).getAllByRole("listitem");
		expect(items).toHaveLength(14);

		const sundayItem = within(chart).getByLabelText(/Ngày 29\/11: 14\.2 km/);
		const weekdayItem = within(chart).getByLabelText(/Ngày 28\/11: 8\.6 km/);
		const emptyItem = within(chart).getByLabelText(/Ngày 30\/11: 0 km/);

		expect(sundayItem).toHaveAttribute("data-sunday", "true");
		expect(weekdayItem).toHaveAttribute("data-sunday", "false");

		const sundayBar = sundayItem.querySelector("div");
		const weekdayBar = weekdayItem.querySelector("div");
		const emptyBar = emptyItem.querySelector("div");

		expect(sundayBar?.className).toContain("bg-brand-600");
		expect(weekdayBar?.className).toContain("bg-brand-500/75");
		expect(emptyBar?.className).toContain("bg-muted");
		expect(emptyBar?.getAttribute("style")).toContain("height: 4px");

		// Powered by Strava present in sidebar
		expect(
			screen.getByRole("img", { name: "Powered by Strava" }),
		).toBeInTheDocument();

		// Sprint 4 exclusions: no resync / appeal buttons
		expect(screen.queryByText(/Đồng bộ lại 7 ngày/)).not.toBeInTheDocument();
		expect(screen.queryByText(/Gửi kháng nghị/)).not.toBeInTheDocument();
	});

	it("[BR-11] [BR-19] renders joined: false join CTA, public blocked notice without appeal button, and 401 guest gate", async () => {
		const user = userEvent.setup();
		api.me = { ...member, consent_at: 1_796_000_000 };
		const detail = makeEventDetail();

		// 1. Not joined -> invites athlete to join
		server.use(
			http.get("*/api/events/:slug/me", () =>
				HttpResponse.json({
					joined: false,
					blocked: null,
				} satisfies MyProgress),
			),
		);

		const notJoinedView = renderIsolatedNode(<MyProgressTab detail={detail} />);
		const joinLink = await screen.findByRole("link", {
			name: meEventCopy.notJoined.cta,
		});
		expect(joinLink).toHaveAttribute("href", "/events/uprace-clb/join");
		await user.click(joinLink);
		expect(await screen.findByText("join-screen")).toBeInTheDocument();
		notJoinedView.unmount();

		// 2. Joined + blocked -> shows public block reason, hides Change Team & omits Sprint 4 appeal button
		server.use(
			http.get("*/api/events/:slug/me", () =>
				HttpResponse.json(
					makeJoinedProgress({
						rank: null,
						blocked: {
							reason_public: "Nghi vấn thiết bị không hợp lệ",
							expires_at: null,
						},
					}),
				),
			),
		);

		const blockedView = renderIsolatedNode(<MyProgressTab detail={detail} />);
		const alert = await screen.findByRole("alert");
		expect(alert).toHaveTextContent("Nghi vấn thiết bị không hợp lệ");
		expect(
			screen.queryByRole("button", {
				name: meEventCopy.progress.changeTeamButton,
			}),
		).not.toBeInTheDocument();
		expect(screen.queryByText(/Gửi kháng nghị/)).not.toBeInTheDocument();
		blockedView.unmount();

		// 3. Guest 401 -> renders ConnectWithStravaButton
		api.me = null;
		server.use(
			http.get("*/api/events/:slug/me", () =>
				HttpResponse.json(
					{
						error: {
							code: "UNAUTHENTICATED",
							message: "Authentication required",
						},
					},
					{ status: 401 },
				),
			),
		);

		renderIsolatedNode(<MyProgressTab detail={detail} />);
		expect(
			await screen.findByRole("heading", {
				name: meEventCopy.guestGate.heading,
			}),
		).toBeInTheDocument();
		expect(
			screen.getByRole("link", { name: /Kết nối với Strava/ }),
		).toHaveAttribute("href", "/auth/strava?next=%2Fevents%2Fuprace-clb");
	});

	it("[BR-11][BR-26] T5.1 displays owner strava_km alongside counted total_km and links directly to Nhật ký của tôi", async () => {
		const user = userEvent.setup();
		api.me = { ...member, consent_at: 1_796_000_000 };
		const detail = makeEventDetail();
		const progress = makeJoinedProgress({
			total_km: 45,
			strava_km: 58.2,
			points_km: 64.8,
		});

		server.use(
			http.get("*/api/events/:slug/me", () => HttpResponse.json(progress)),
		);

		let openedLogCount = 0;
		const withCallbackView = renderIsolatedNode(
			<MyProgressTab
				detail={detail}
				onOpenLogTab={() => {
					openedLogCount += 1;
				}}
			/>,
		);

		expect(
			await screen.findByText(
				meEventCopy.progress.reconciliation.countedKmLabel,
			),
		).toBeInTheDocument();
		expect(
			screen.getByText(meEventCopy.progress.reconciliation.stravaKmLabel),
		).toBeInTheDocument();
		expect(screen.getByText("58.2")).toBeInTheDocument();
		expect(
			screen.getByText(meEventCopy.progress.reconciliation.diffHint("13.2")),
		).toBeInTheDocument();

		const openLogBtn = screen.getByRole("button", {
			name: meEventCopy.progress.reconciliation.openMyLogCta,
		});
		await user.click(openLogBtn);
		expect(openedLogCount).toBe(1);
		withCallbackView.unmount();

		renderIsolatedNode(<MyProgressTab detail={detail} />);
		const openLogLink = await screen.findByRole("link", {
			name: meEventCopy.progress.reconciliation.openMyLogCta,
		});
		expect(openLogLink).toHaveAttribute(
			"href",
			"/events/uprace-clb?tab=my-log",
		);
	});
});

describe("ChangeTeamDialog (T3.12c)", () => {
	it("[BR-01] submits PUT /api/events/:slug/team, invalidates progress, surfaces 409 TEAM_LOCKED inline error, and hides 'Đổi đội' when team_lock_at is in the past", async () => {
		const user = userEvent.setup();
		api.me = { ...member, consent_at: 1_796_000_000 };
		const detail = makeEventDetail();
		let currentTeam = { id: 1, name: "Đội Tia Chớp" };
		const putPayloads: unknown[] = [];
		let lockMode = false;

		server.use(
			http.get("*/api/events/:slug/me", () =>
				HttpResponse.json(
					makeJoinedProgress({
						team_id: currentTeam.id,
						team_name: currentTeam.name,
					}),
				),
			),
			http.put("*/api/events/:slug/team", async ({ request }) => {
				const body = (await request.json()) as { team_id: number };
				putPayloads.push(body);
				if (lockMode) {
					return HttpResponse.json(
						{
							error: {
								code: "TEAM_LOCKED",
								message: "Team switching is locked",
							},
						},
						{ status: 409 },
					);
				}
				const matched = detail.teams.find((t) => t.id === body.team_id);
				currentTeam = {
					id: body.team_id,
					name: matched?.name ?? "Đội mới",
				};
				return HttpResponse.json({
					joined: true,
					event: detail.slug,
					team_id: body.team_id,
				});
			}),
		);

		const activeView = renderIsolatedNode(<MyProgressTab detail={detail} />);

		const changeBtn = await screen.findByRole("button", {
			name: meEventCopy.progress.changeTeamButton,
		});
		await user.click(changeBtn);

		const dialog = await screen.findByRole("dialog");
		const select = within(dialog).getByLabelText(
			meEventCopy.changeTeam.teamFieldLabel,
		);
		await user.selectOptions(select, "2");
		await user.click(
			within(dialog).getByRole("button", {
				name: meEventCopy.changeTeam.submit,
			}),
		);

		await waitFor(() => {
			expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
		});
		expect(putPayloads).toEqual([{ team_id: 2 }]);
		expect(await screen.findByText("Đội Bứt Phá")).toBeInTheDocument();

		// Now simulate 409 TEAM_LOCKED on subsequent attempt
		lockMode = true;
		await user.click(
			screen.getByRole("button", {
				name: meEventCopy.progress.changeTeamButton,
			}),
		);
		const lockedDialog = await screen.findByRole("dialog");
		await user.selectOptions(
			within(lockedDialog).getByLabelText(
				meEventCopy.changeTeam.teamFieldLabel,
			),
			"1",
		);
		await user.click(
			within(lockedDialog).getByRole("button", {
				name: meEventCopy.changeTeam.submit,
			}),
		);

		const errorAlert = await within(lockedDialog).findByRole("alert");
		expect(errorAlert).toHaveTextContent(
			meEventCopy.changeTeam.errors.TEAM_LOCKED,
		);
		expect(screen.getByRole("dialog")).toBeInTheDocument();
		activeView.unmount();

		// [BR-01] When team_lock_at is in the past, "Đổi đội" is hidden immediately
		const pastLockedDetail = makeEventDetail({
			team_lock_at: Math.floor(Date.now() / 1000) - 3_600,
		});
		renderIsolatedNode(<MyProgressTab detail={pastLockedDetail} />);
		expect(
			await screen.findByRole("heading", {
				name: meEventCopy.progress.cardTitle,
			}),
		).toBeInTheDocument();
		expect(
			screen.queryByRole("button", {
				name: meEventCopy.progress.changeTeamButton,
			}),
		).not.toBeInTheDocument();
	});
});

describe("MyActivitiesTab & MyActivitiesTable (T3.12c)", () => {
	it("[BR-10] [BR-26] [BR-32] renders Vietnamese reasons, BTC override_reason, ×2 Sunday multiplier, daily cap counted_km, official 'View on Strava' link, filters, search, sort, and cursor pagination", async () => {
		const user = userEvent.setup();
		api.me = { ...member, consent_at: 1_796_000_000 };
		const detail = makeEventDetail();

		const sundayCappedRun = makeActivityRow({
			id: 1_360_884_120,
			start_time: 1_764_373_200,
			local_date: "2026-11-29", // Sunday
			distance_km: 25.0,
			counted_km: 20.0, // Daily cap 20 km before ×2 multiplier -> 40.0 points_km
			pace_s_per_km: 318, // 5:18/km
			multiplier: 2,
			points_km: 40.0,
			is_private: true,
			device_name: "Garmin Forerunner 265",
			auto_status: "valid",
			final_status: "valid",
			reasons: [
				{
					code: "DAILY_CAP",
					kind: "info",
					label: "Áp trần 20 km/ngày trước khi nhân hệ số",
				},
				{
					code: "MULTIPLIER",
					kind: "info",
					label: "Chủ nhật nhân ×2",
				},
			],
			override_reason: null,
		});

		const overriddenReviewRun = makeActivityRow({
			id: 1_360_702_310,
			start_time: 1_764_200_400,
			local_date: "2026-11-27", // Friday
			distance_km: 10.4,
			counted_km: 10.4,
			pace_s_per_km: 292, // 4:52/km
			multiplier: 1,
			points_km: 0,
			device_name: "COROS Pace 3",
			auto_status: "valid",
			final_status: "review",
			reasons: [
				{
					code: "SPLIT_TOO_FAST",
					kind: "review",
					label: "Có km lẻ nhanh bất thường cần BTC kiểm tra",
				},
			],
			override_reason: "Đã đối chiếu tracklog đồng hồ gốc tại sân vận động",
		});

		const rejectedManualRun = makeActivityRow({
			id: 1_360_500_111,
			start_time: 1_764_100_000,
			local_date: "2026-11-26",
			distance_km: 30.0,
			counted_km: 0,
			pace_s_per_km: 360,
			multiplier: 1,
			points_km: 0,
			device_name: "Strava Mobile App",
			auto_status: "rejected",
			final_status: "rejected",
			reasons: [
				{
					code: "MANUAL",
					kind: "reject",
					label: "Hoạt động nhập thủ công không được tính",
				},
			],
			override_reason: null,
		});

		const secondPageRun = makeActivityRow({
			id: 1_360_211_045,
			start_time: 1_763_900_000,
			local_date: "2026-11-24",
			distance_km: 6.5,
			counted_km: 6.5,
			pace_s_per_km: 345,
			multiplier: 1,
			points_km: 6.5,
			device_name: "Apple Watch Ultra 2",
			auto_status: "valid",
			final_status: "valid",
			reasons: [],
			override_reason: null,
		});

		const requestedCursors: (string | null)[] = [];

		server.use(
			http.get("*/api/events/:slug/me/activities", ({ request }) => {
				const url = new URL(request.url);
				const cursor = url.searchParams.get("cursor");
				requestedCursors.push(cursor);

				if (cursor === "1764100000:1360500111") {
					return HttpResponse.json({
						items: [secondPageRun],
						next_cursor: null,
					} satisfies MyActivitiesResponse);
				}

				return HttpResponse.json({
					items: [sundayCappedRun, overriddenReviewRun, rejectedManualRun],
					next_cursor: "1764100000:1360500111",
				} satisfies MyActivitiesResponse);
			}),
		);

		renderIsolatedNode(<MyActivitiesTab detail={detail} />);

		expect(
			await screen.findByRole("heading", {
				name: meEventCopy.log.panelTitle,
			}),
		).toBeInTheDocument();

		// Vietnamese reason labels + code pills
		expect(
			screen.getByText("Áp trần 20 km/ngày trước khi nhân hệ số"),
		).toBeInTheDocument();
		expect(
			screen.getByText("Có km lẻ nhanh bất thường cần BTC kiểm tra"),
		).toBeInTheDocument();
		expect(
			screen.getByText("Hoạt động nhập thủ công không được tính"),
		).toBeInTheDocument();

		// BR-32: override_reason displayed cleanly
		expect(
			screen.getByText(meEventCopy.log.overridePrefix),
		).toBeInTheDocument();
		expect(
			screen.getByText("Đã đối chiếu tracklog đồng hồ gốc tại sân vận động"),
		).toBeInTheDocument();

		// BR-10: Sunday CN badge + ×2 multiplier badge + daily cap counted_km sublabel
		expect(screen.getByText(meEventCopy.log.sundayBadge)).toBeInTheDocument();
		expect(screen.getByText("×2")).toBeInTheDocument();
		expect(
			screen.getAllByText(meEventCopy.log.countedSublabel("20.0")).length,
		).toBeGreaterThanOrEqual(1);
		expect(screen.getByText(meEventCopy.log.privateBadge)).toBeInTheDocument();

		// Rule 04: Official "View on Strava" external links
		const stravaLinks = screen.getAllByRole("link", {
			name: meEventCopy.log.viewOnStrava,
		});
		expect(stravaLinks).toHaveLength(3);
		expect(stravaLinks[0]).toHaveAttribute(
			"href",
			"https://www.strava.com/activities/1360884120",
		);
		expect(stravaLinks[0]).toHaveAttribute("target", "_blank");
		expect(stravaLinks[0]).toHaveAttribute("rel", "noopener noreferrer");

		// Sprint 4 exclusions: no "Giải trình" button and no link to /activities/:id
		expect(screen.queryByText(/Giải trình/)).not.toBeInTheDocument();
		expect(document.querySelector('a[href^="/activities/"]')).toBeNull();

		// Cursor pagination: load next page
		const loadMoreBtn = screen.getByRole("button", {
			name: meEventCopy.log.loadMore,
		});
		await user.click(loadMoreBtn);

		expect(await screen.findByText("Apple Watch Ultra 2")).toBeInTheDocument();
		expect(requestedCursors).toEqual([null, "1764100000:1360500111"]);
		expect(
			screen.queryByRole("button", { name: meEventCopy.log.loadMore }),
		).not.toBeInTheDocument();

		// Filter by status: "Chờ duyệt"
		await user.click(screen.getByRole("radio", { name: /Chờ duyệt/ }));
		expect(screen.getByText("COROS Pace 3")).toBeInTheDocument();
		expect(screen.queryByText("Garmin Forerunner 265")).not.toBeInTheDocument();

		// Search with no match -> shows empty filtered state & reset button
		const searchInput = screen.getByRole("searchbox", {
			name: meEventCopy.log.searchAriaLabel,
		});
		await user.type(searchInput, "Suunto Khong Co");
		expect(
			screen.getByText(meEventCopy.log.emptyFilteredTitle),
		).toBeInTheDocument();

		await user.click(
			screen.getByRole("button", { name: meEventCopy.log.resetFilters }),
		);
		expect(screen.getByText("Garmin Forerunner 265")).toBeInTheDocument();
		expect(screen.getByText("Apple Watch Ultra 2")).toBeInTheDocument();

		// Sort by "Cự ly thực dài nhất" -> rejectedManualRun (30.0 km) moves to row 1
		const sortSelect = screen.getByLabelText(meEventCopy.log.sortLabel);
		await user.selectOptions(sortSelect, "dist_desc");

		const bodyRows = screen.getAllByRole("row").slice(1);
		expect(bodyRows[0]).toHaveTextContent("Strava Mobile App");
	});
});

describe("EventMyProgressPage standalone route (/events/:slug/me)", () => {
	it("syncs ?view=progress|log, navigates via openLogButton and back link, and gates guests on 401", async () => {
		const user = userEvent.setup();
		api.me = { ...member, consent_at: 1_796_000_000 };
		const detail = makeEventDetail();

		server.use(
			http.get("*/api/events/:slug", () => HttpResponse.json(detail)),
			http.get("*/api/events/:slug/me", () =>
				HttpResponse.json(makeJoinedProgress()),
			),
			http.get("*/api/events/:slug/me/activities", () =>
				HttpResponse.json({
					items: [makeActivityRow()],
					next_cursor: null,
				} satisfies MyActivitiesResponse),
			),
		);

		const { router, unmount } = renderMeRoute("/events/uprace-clb/me");

		expect(
			await screen.findByRole("heading", { name: detail.name }),
		).toBeInTheDocument();
		expect(
			await screen.findByRole("heading", {
				name: meEventCopy.progress.cardTitle,
			}),
		).toBeInTheDocument();

		// Switch to log view via CTA button -> syncs ?view=log
		await user.click(
			screen.getByRole("button", {
				name: meEventCopy.progress.openLogButton,
			}),
		);
		expect(router.state.location.search).toBe("?view=log");
		expect(
			await screen.findByRole("heading", {
				name: meEventCopy.log.panelTitle,
			}),
		).toBeInTheDocument();

		// Clicking an activity row opens /activities/:id?event=uprace-clb&from=me-log
		const activityRow = await screen.findByText("Garmin Forerunner 265");
		await user.click(activityRow);
		expect(
			await screen.findByText("activity-detail-destination"),
		).toBeInTheDocument();
		expect(router.state.location.pathname).toBe("/activities/1360884120");
		expect(router.state.location.search).toBe("?event=uprace-clb&from=me-log");
		await user.click(
			screen.getAllByRole("link", {
				name: "Tiến độ của tôi",
			})[0] as HTMLElement,
		);

		// Back link returns to /events/uprace-clb
		await user.click(
			await screen.findByRole("link", { name: meEventCopy.page.backToEvent }),
		);
		expect(
			await screen.findByText("event-detail-destination"),
		).toBeInTheDocument();
		unmount();

		// Guest 401 on /events/:slug/me
		api.me = null;
		server.use(
			http.get("*/api/events/:slug", () =>
				HttpResponse.json(
					{
						error: {
							code: "UNAUTHENTICATED",
							message: "Authentication required",
						},
					},
					{ status: 401 },
				),
			),
		);

		renderMeRoute("/events/uprace-clb/me");
		expect(
			await screen.findByRole("heading", {
				level: 1,
				name: meEventCopy.guestGate.heading,
			}),
		).toBeInTheDocument();
	});

	it("[BR-19] [BR-02] direct load of /events/:slug/me?view=log for a blocked user renders BlockedAthleteBanner, masks activity status to 'Không tính', and shows '0.0 km' instead of '+km'", async () => {
		api.me = { ...member, consent_at: 1_796_000_000 };
		const detail = makeEventDetail();

		server.use(
			http.get("*/api/events/:slug", () => HttpResponse.json(detail)),
			http.get("*/api/events/:slug/me", () =>
				HttpResponse.json(
					makeJoinedProgress({
						rank: null,
						points_km: 0,
						blocked: {
							reason_public: "Sử dụng phương tiện cơ giới",
							expires_at: null,
						},
					}),
				),
			),
			http.get("*/api/events/:slug/me/activities", () =>
				HttpResponse.json({
					items: [
						makeActivityRow({
							id: 9_876_543,
							points_km: 28.4,
							multiplier: 2,
							final_status: "valid",
							device_name: "Garmin Forerunner 965",
						}),
					],
					next_cursor: null,
				} satisfies MyActivitiesResponse),
			),
		);

		const { unmount } = renderMeRoute("/events/uprace-clb/me?view=log");

		const banner = await screen.findByRole("alert");
		expect(banner).toHaveTextContent("Sử dụng phương tiện cơ giới");

		expect(
			await screen.findByText("Garmin Forerunner 965"),
		).toBeInTheDocument();

		const bodyRow = screen.getAllByRole("row")[1];
		expect(bodyRow).toBeDefined();
		if (bodyRow) {
			expect(
				within(bodyRow).getByText(meEventCopy.log.status.blocked),
			).toBeInTheDocument();
			expect(
				within(bodyRow).queryByText(meEventCopy.log.status.valid),
			).not.toBeInTheDocument();
			expect(
				within(bodyRow).getAllByText(meEventCopy.log.pointsZero).length,
			).toBeGreaterThanOrEqual(1);
			expect(within(bodyRow).queryByText("+28.4 km")).not.toBeInTheDocument();
			expect(within(bodyRow).queryByText("×2")).not.toBeInTheDocument();
		}
		unmount();

		// [BR-02] Unjoined empty log renders notJoined CTA instead of emptyNoActivitiesHint
		const unjoinedDetail = makeEventDetail({ joined: false });
		server.use(
			http.get("*/api/events/:slug/me", () =>
				HttpResponse.json({
					joined: false,
					blocked: null,
				} satisfies MyProgress),
			),
			http.get("*/api/events/:slug/me/activities", () =>
				HttpResponse.json({
					items: [],
					next_cursor: null,
				} satisfies MyActivitiesResponse),
			),
		);

		renderIsolatedNode(<MyActivitiesTab detail={unjoinedDetail} />);
		expect(
			await screen.findByText(meEventCopy.notJoined.heading),
		).toBeInTheDocument();
		expect(
			screen.getByRole("link", { name: meEventCopy.notJoined.cta }),
		).toHaveAttribute("href", "/events/uprace-clb/join");
	});
});
