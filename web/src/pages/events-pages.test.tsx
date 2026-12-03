import type { EventDetail, EventSummary } from "@shared/events";
import type { MyProgress } from "@shared/me";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { createMemoryRouter, RouterProvider } from "react-router";
import { describe, expect, it } from "vitest";
import { Layout } from "@/components/Layout";
import { copy } from "@/copy";
import { eventsCopy } from "@/copy/events";
import { leaderboardCopy } from "@/copy/leaderboard";
import { meEventCopy } from "@/copy/me-event";
import {
	EventDetailPage,
	type EventDetailPageProps,
} from "@/pages/EventDetailPage";
import { EventJoinPage } from "@/pages/EventJoinPage";
import { EventsPage } from "@/pages/EventsPage";
import { api, member, server } from "@/test/server";

const NOW_SEC = Math.floor(Date.now() / 1000);

function makeEventSummary(overrides: Partial<EventSummary> = {}): EventSummary {
	return {
		slug: "dlpc-50-nam",
		name: "50 năm ĐLPC vững bước và phát triển",
		category: "challenge",
		status: "running",
		start_at: NOW_SEC - 86_400 * 3,
		end_at: NOW_SEC + 86_400 * 7,
		registration_open_at: NOW_SEC - 86_400 * 5,
		grace_hours: 72,
		timezone: "Asia/Ho_Chi_Minh",
		has_teams: true,
		team_lock_at: NOW_SEC + 86_400 * 2,
		participant_count: 104,
		joined: false,
		my_team_id: null,
		featured: true,
		sports: ["Run", "TrailRun"],
		...overrides,
	};
}

function makeEventDetail(overrides: Partial<EventDetail> = {}): EventDetail {
	const base = makeEventSummary(overrides);
	return {
		...base,
		description:
			"Giải chạy bộ trực tuyến kỷ niệm 50 năm thành lập đơn vị nội bộ CLB.",
		teams: [
			{
				id: 1,
				name: "Đội Bình Minh",
				captain_user_id: 10,
				captain_display_name: "Nguyễn Ngọc Uý",
				member_count: 26,
			},
			{
				id: 2,
				name: "Đội Tia Chớp",
				captain_user_id: 11,
				captain_display_name: "Lê Hồng Phong",
				member_count: 24,
			},
		],
		rules_readable:
			"Pace 3:30–15:00/km · Tối thiểu 1 km · Chủ nhật ×2 · Hoàn thành: 60 km nữ / 72 km nam trong 12 ngày",
		rules_summary: [
			{
				key: "pace",
				label: "Pace TB hợp lệ (Moving time)",
				value: "3:30–15:00/km",
			},
			{
				key: "min_distance",
				label: "Quãng đường tối thiểu / bài",
				value: "≥ 1 km",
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
		total_km_event: 7975.4,
		valid_activities_count: 1482,
		leaderboard_visibility: "members",
		...overrides,
	};
}

function renderEventsRoutes(
	initialPath: string,
	detailProps?: EventDetailPageProps,
) {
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
					{ path: "/events", element: <EventsPage /> },
					{
						path: "/events/:slug",
						element: <EventDetailPage {...detailProps} />,
					},
					{ path: "/events/:slug/join", element: <EventJoinPage /> },
					{
						path: "/events/:slug/teams/:id",
						element: <div>team-detail-stub</div>,
					},
				],
			},
		],
		{ initialEntries: [initialPath] },
	);
	const utils = render(
		<QueryClientProvider client={queryClient}>
			<RouterProvider router={router} />
		</QueryClientProvider>,
	);
	return { ...utils, router, queryClient };
}

describe("Events Explore Page (/events) — T3.12a", () => {
	const sampleEvents: EventSummary[] = [
		makeEventSummary({
			slug: "dlpc-50-nam",
			name: "50 năm ĐLPC vững bước và phát triển",
			status: "running",
			featured: true,
			joined: true,
			participant_count: 104,
		}),
		makeEventSummary({
			slug: "clb-ekiden-2026",
			name: "CLB Ekiden Đồng Đội Bứt Phá",
			category: "team_battle",
			status: "grace",
			featured: true,
			participant_count: 88,
		}),
		makeEventSummary({
			slug: "chao-thang-12",
			name: "Chào Tháng 12 Giữ Lửa Đường Dài",
			category: "distance",
			status: "upcoming",
			featured: true,
			participant_count: 64,
		}),
		makeEventSummary({
			slug: "sportsfest-thu-2026",
			name: "SportsFest Mùa Thu",
			status: "finalized",
			featured: false,
			participant_count: 72,
		}),
		makeEventSummary({
			slug: "chang-nuoc-rut",
			name: "Chặng Nước Rút Chờ Chốt",
			status: "awaiting_finalize",
			featured: false,
			participant_count: 51,
		}),
	];

	it("[BR-25] renders FeaturedCarousel + 4-col grid, filters by search & status with 0 extra API calls, and resets empty filter", async () => {
		const user = userEvent.setup();
		api.me = { ...member, consent_at: NOW_SEC - 100 };

		let fetchEventsCount = 0;
		server.use(
			http.get("*/api/events", () => {
				fetchEventsCount += 1;
				return HttpResponse.json({ events: sampleEvents });
			}),
		);

		renderEventsRoutes("/events");

		expect(
			await screen.findByRole("heading", { name: eventsCopy.featured.title }),
		).toBeInTheDocument();
		expect(
			screen.getByRole("heading", { name: eventsCopy.filters.allEventsTitle }),
		).toBeInTheDocument();

		// Ẩn dashboard tổng hợp CLB tới Sprint 4 (docs/19 §8.14).
		expect(
			screen.queryByText(/Tổng quan toàn bộ sự kiện/i),
		).not.toBeInTheDocument();

		const allEventsSection = screen
			.getByRole("heading", { name: eventsCopy.filters.allEventsTitle })
			.closest("section");
		expect(allEventsSection).not.toBeNull();
		if (!allEventsSection) return;

		expect(within(allEventsSection).getAllByRole("article")).toHaveLength(5);
		expect(
			within(allEventsSection).getByText(eventsCopy.card.joinedBadge),
		).toBeInTheDocument();
		expect(fetchEventsCount).toBe(1);

		// Kiểm tra điều hướng prev/next trên FeaturedCarousel (3 sự kiện featured).
		const featuredSection = screen
			.getByRole("heading", { name: eventsCopy.featured.title })
			.closest("section");
		expect(featuredSection).not.toBeNull();
		if (featuredSection) {
			const firstBefore = within(featuredSection).getAllByRole("heading", {
				level: 3,
			})[0]?.textContent;
			await user.click(
				within(featuredSection).getByRole("button", {
					name: eventsCopy.featured.nextAria,
				}),
			);
			const firstAfterNext = within(featuredSection).getAllByRole("heading", {
				level: 3,
			})[0]?.textContent;
			expect(firstAfterNext).not.toBe(firstBefore);

			await user.click(
				within(featuredSection).getByRole("button", {
					name: eventsCopy.featured.prevAria,
				}),
			);
			const firstAfterPrev = within(featuredSection).getAllByRole("heading", {
				level: 3,
			})[0]?.textContent;
			expect(firstAfterPrev).toBe(firstBefore);
		}

		// Lọc trạng thái `ended` khớp cả `finalized` và `awaiting_finalize`.
		const statusSelect = screen.getByRole("combobox", {
			name: eventsCopy.filters.statusAriaLabel,
		});
		await user.selectOptions(statusSelect, "ended");
		expect(within(allEventsSection).getAllByRole("article")).toHaveLength(2);
		expect(
			within(allEventsSection).getByText("SportsFest Mùa Thu"),
		).toBeInTheDocument();
		expect(
			within(allEventsSection).getByText("Chặng Nước Rút Chờ Chốt"),
		).toBeInTheDocument();

		// Lọc thêm theo ô tìm kiếm -> rỗng -> bấm "Xoá bộ lọc" khôi phục đủ 5 thẻ, không gọi thêm API.
		const searchInput = screen.getByRole("searchbox", {
			name: eventsCopy.filters.searchAriaLabel,
		});
		await user.type(searchInput, "khong-ton-tai-xyz");
		expect(
			within(allEventsSection).getByText(eventsCopy.filters.emptyTitle),
		).toBeInTheDocument();

		await user.click(
			within(allEventsSection).getByRole("button", {
				name: eventsCopy.filters.resetCta,
			}),
		);
		expect(within(allEventsSection).getAllByRole("article")).toHaveLength(5);
		expect(fetchEventsCount).toBe(1);
	});

	it("[BR-25] renders AuthGate on 401 and opens event detail via keyboard Enter and Space", async () => {
		const user = userEvent.setup();
		api.me = null;

		server.use(
			http.get("*/api/events", () =>
				HttpResponse.json(
					{ error: { code: "UNAUTHENTICATED", message: "Auth required" } },
					{ status: 401 },
				),
			),
		);

		const guestView = renderEventsRoutes("/events");
		expect(
			await screen.findByRole("heading", {
				name: eventsCopy.authGate.defaultTitle,
			}),
		).toBeInTheDocument();
		guestView.unmount();

		// Đăng nhập thành viên -> kiểm tra điều hướng bàn phím Enter & Space trên EventCard.
		api.me = { ...member, consent_at: NOW_SEC - 100 };
		const detail = makeEventDetail();
		const notJoinedProgress: MyProgress = { joined: false, blocked: null };

		server.use(
			http.get("*/api/events", () =>
				HttpResponse.json({
					events: [makeEventSummary({ featured: false })],
				}),
			),
			http.get("*/api/events/:slug", () => HttpResponse.json(detail)),
			http.get("*/api/events/:slug/me", () =>
				HttpResponse.json(notJoinedProgress),
			),
		);

		const enterView = renderEventsRoutes("/events");
		const allSection1 = (
			await screen.findByRole("heading", {
				name: eventsCopy.filters.allEventsTitle,
			})
		).closest("section");
		expect(allSection1).not.toBeNull();
		if (!allSection1) return;

		const cardLink1 = within(allSection1).getByRole("link", {
			name: eventsCopy.card.openAriaLabel(detail.name),
		});
		cardLink1.focus();
		await user.keyboard("{Enter}");
		await waitFor(() => {
			expect(enterView.router.state.location.pathname).toBe(
				`/events/${detail.slug}`,
			);
		});
		enterView.unmount();

		const spaceView = renderEventsRoutes("/events");
		const allSection2 = (
			await screen.findByRole("heading", {
				name: eventsCopy.filters.allEventsTitle,
			})
		).closest("section");
		expect(allSection2).not.toBeNull();
		if (!allSection2) return;

		const cardLink2 = within(allSection2).getByRole("link", {
			name: eventsCopy.card.openAriaLabel(detail.name),
		});
		cardLink2.focus();
		await user.keyboard(" ");
		await waitFor(() => {
			expect(spaceView.router.state.location.pathname).toBe(
				`/events/${detail.slug}`,
			);
		});
	});
});

describe("Event Detail & Overview (/events/:slug) — T3.12a", () => {
	it("[BR-19] renders hero, OverviewTab stats + RuleMiniCards, syncs ?tab=, and shows BlockedBanner without appeal button", async () => {
		const user = userEvent.setup();
		api.me = { ...member, consent_at: NOW_SEC - 100 };

		const detail = makeEventDetail({
			total_km_event: 7975.4,
			participant_count: 104,
			valid_activities_count: 1482,
		});
		const blockedProgress: MyProgress = {
			joined: true,
			team_id: 2,
			team_name: "Đội Tia Chớp",
			points_km: 0,
			total_km: 12,
			strava_km: 12,
			valid_days: 2,
			valid_activities: 2,
			review_activities: 0,
			target_km: 60,
			target_days: 12,
			km_basis: "total_km",
			rank: null,
			finished: false,
			blocked: {
				reason_public: "Sử dụng phương tiện cơ giới",
				expires_at: NOW_SEC + 86_400 * 5,
			},
			backfill_status: "done",
			daily: [],
		};

		server.use(
			http.get("*/api/events/:slug", () => HttpResponse.json(detail)),
			http.get("*/api/events/:slug/me", () =>
				HttpResponse.json(blockedProgress),
			),
		);

		const { router } = renderEventsRoutes(`/events/${detail.slug}`, {
			renderBoardTab: (d) => <div>custom-board-{d.slug}</div>,
			renderMeTab: (d) => <div>custom-me-{d.slug}</div>,
			renderMyLogTab: (d) => <div>custom-log-{d.slug}</div>,
		});

		expect(
			await screen.findByRole("heading", { name: detail.name }),
		).toBeInTheDocument();

		// Banner bị chặn hiện lý do công khai và tuyệt đối KHÔNG có nút Gửi kháng nghị (docs/19 §8.14).
		const alert = await screen.findByRole("alert");
		expect(alert).toHaveTextContent("Sử dụng phương tiện cơ giới");
		expect(
			screen.queryByRole("button", { name: /kháng nghị/i }),
		).not.toBeInTheDocument();

		// Nút "Chia sẻ" là chức năng thật (link + QR, docs/24 §5.3); không có nút giả "Liên hệ BTC" (docs/19 §8.14).
		expect(
			screen.getByRole("button", { name: /Chia sẻ/i }),
		).toBeInTheDocument();
		expect(
			screen.queryByRole("button", { name: /Liên hệ BTC/i }),
		).not.toBeInTheDocument();

		// Kiểm tra thẻ số liệu và RuleMiniCard trong OverviewTab.
		expect(screen.getByText("1.482")).toBeInTheDocument();
		expect(screen.getByText("3:30–15:00/km")).toBeInTheDocument();
		expect(
			screen.getByText("60 km nữ / 72 km nam trong 12 ngày"),
		).toBeInTheDocument();
		expect(screen.getByText("Đội Tia Chớp")).toBeInTheDocument();

		// Chuyển tab đồng bộ URL ?tab=board|me|my-log
		await user.click(
			screen.getByRole("tab", { name: eventsCopy.detail.tabs.board }),
		);
		expect(router.state.location.search).toBe("?tab=board");
		expect(screen.getByText(`custom-board-${detail.slug}`)).toBeInTheDocument();

		await user.click(
			screen.getByRole("tab", { name: eventsCopy.detail.tabs.me }),
		);
		expect(router.state.location.search).toBe("?tab=me");
		expect(screen.getByText(`custom-me-${detail.slug}`)).toBeInTheDocument();

		await user.click(
			screen.getByRole("tab", { name: eventsCopy.detail.tabs.myLog }),
		);
		expect(router.state.location.search).toBe("?tab=my-log");
		expect(screen.getByText(`custom-log-${detail.slug}`)).toBeInTheDocument();
	});

	it("renders 404 state on NOT_FOUND and hides join button when event is finalized", async () => {
		api.me = { ...member, consent_at: NOW_SEC - 100 };

		server.use(
			http.get("*/api/events/khong-ton-tai", () =>
				HttpResponse.json(
					{ error: { code: "NOT_FOUND", message: "Event not found" } },
					{ status: 404 },
				),
			),
			http.get("*/api/events/khong-ton-tai/me", () =>
				HttpResponse.json(
					{ error: { code: "NOT_FOUND", message: "Event not found" } },
					{ status: 404 },
				),
			),
		);

		const notFoundView = renderEventsRoutes("/events/khong-ton-tai");
		expect(
			await screen.findByRole("heading", {
				name: eventsCopy.detail.notFoundTitle,
			}),
		).toBeInTheDocument();
		notFoundView.unmount();

		const finalizedDetail = makeEventDetail({
			slug: "giai-da-chot",
			status: "finalized",
			joined: false,
		});
		server.use(
			http.get("*/api/events/giai-da-chot", () =>
				HttpResponse.json(finalizedDetail),
			),
			http.get("*/api/events/giai-da-chot/me", () =>
				HttpResponse.json({
					joined: false,
					blocked: null,
				} satisfies MyProgress),
			),
		);

		renderEventsRoutes("/events/giai-da-chot");
		expect(
			await screen.findByRole("heading", { name: finalizedDetail.name }),
		).toBeInTheDocument();
		expect(
			screen.queryByRole("link", { name: eventsCopy.detail.joinCta }),
		).not.toBeInTheDocument();
	});

	it("mounts real lazy tabs (?tab=board, ?tab=me, ?tab=my-log) without custom render*Tab props", async () => {
		const user = userEvent.setup();
		api.me = { ...member, consent_at: NOW_SEC - 100 };

		const detail = makeEventDetail({
			joined: true,
			my_team_id: 1,
		});
		const joinedProgress: MyProgress = {
			joined: true,
			team_id: 1,
			team_name: "Đội Bình Minh",
			points_km: 18.5,
			total_km: 18.5,
			strava_km: 18.5,
			valid_days: 4,
			valid_activities: 4,
			review_activities: 0,
			target_km: 60,
			target_days: 12,
			km_basis: "total_km",
			rank: 3,
			finished: false,
			blocked: null,
			backfill_status: "done",
			daily: [],
		};

		server.use(
			http.get("*/api/events/:slug", () => HttpResponse.json(detail)),
			http.get("*/api/events/:slug/me", () =>
				HttpResponse.json(joinedProgress),
			),
		);

		const { router } = renderEventsRoutes(`/events/${detail.slug}?tab=board`);

		expect(
			await screen.findByRole("searchbox", {
				name: leaderboardCopy.filters.searchAriaLabel,
			}),
		).toBeInTheDocument();
		expect(router.state.location.search).toBe("?tab=board");

		await user.click(
			screen.getByRole("tab", { name: eventsCopy.detail.tabs.me }),
		);
		expect(router.state.location.search).toBe("?tab=me");
		expect(
			await screen.findByText(meEventCopy.progress.cardTitle),
		).toBeInTheDocument();

		await user.click(
			screen.getByRole("tab", { name: eventsCopy.detail.tabs.myLog }),
		);
		expect(router.state.location.search).toBe("?tab=my-log");
		expect(
			await screen.findByText(meEventCopy.log.panelTitle),
		).toBeInTheDocument();
	});
});

describe("Join Event Page (/events/:slug/join) — T3.12a", () => {
	it("[BR-01][BR-02][BR-25] completes full join flow (patchMe + giveConsent + joinEvent -> receipt + BackfillStatus) and pre-start leaveEvent", async () => {
		const user = userEvent.setup();
		api.me = {
			...member,
			display_name: "Lan Cũ",
			sex: null,
			consent_at: null,
		};

		let currentDetail = makeEventDetail({
			status: "upcoming",
			start_at: NOW_SEC + 86_400 * 2,
			end_at: NOW_SEC + 86_400 * 16,
			joined: false,
			my_team_id: null,
		});
		let currentProgress: MyProgress = { joined: false, blocked: null };

		const callOrder: string[] = [];
		let patchedBody: unknown = null;
		let joinedBody: unknown = null;

		server.use(
			http.get("*/api/events/:slug", () => HttpResponse.json(currentDetail)),
			http.get("*/api/events/:slug/me", () =>
				HttpResponse.json(currentProgress),
			),
			http.patch("*/api/me", async ({ request }) => {
				callOrder.push("PATCH /api/me");
				const body = (await request.json()) as {
					display_name?: string;
					sex?: "M" | "F";
				};
				patchedBody = body;
				if (api.me) {
					api.me = {
						...api.me,
						display_name: body.display_name ?? api.me.display_name,
						sex: body.sex ?? api.me.sex,
					};
				}
				return HttpResponse.json(api.me);
			}),
			http.post("*/api/me/consent", () => {
				callOrder.push("POST /api/me/consent");
				if (api.me) {
					api.me = { ...api.me, consent_at: NOW_SEC };
				}
				return HttpResponse.json(api.me);
			}),
			http.post("*/api/events/:slug/join", async ({ request }) => {
				callOrder.push("POST /api/events/:slug/join");
				const body = (await request.json()) as { team_id?: number };
				joinedBody = body;
				currentDetail = {
					...currentDetail,
					joined: true,
					my_team_id: body.team_id ?? null,
				};
				currentProgress = {
					joined: true,
					team_id: body.team_id ?? null,
					team_name: "Đội Tia Chớp",
					points_km: 0,
					total_km: 0,
					strava_km: 0,
					valid_days: 0,
					valid_activities: 0,
					review_activities: 0,
					target_km: 72,
					target_days: 12,
					km_basis: "total_km",
					rank: null,
					finished: false,
					blocked: null,
					backfill_status: "running",
					daily: [],
				};
				return HttpResponse.json({
					joined: true,
					event: currentDetail.slug,
					team_id: body.team_id ?? null,
					joined_at: NOW_SEC,
				});
			}),
			http.post("*/api/events/:slug/leave", () => {
				callOrder.push("POST /api/events/:slug/leave");
				currentDetail = { ...currentDetail, joined: false, my_team_id: null };
				currentProgress = { joined: false, blocked: null };
				return HttpResponse.json({ joined: false, event: currentDetail.slug });
			}),
		);

		renderEventsRoutes(`/events/${currentDetail.slug}/join`);

		// Đóng hộp thoại ConsentDialog tự mở của Layout bằng nút "Để sau" để kiểm thử trọn luồng consent trên form Join.
		const initialDialog = await screen.findByRole("dialog");
		await user.click(
			within(initialDialog).getByRole("button", { name: copy.consent.later }),
		);

		const nameInput = await screen.findByLabelText(
			eventsCopy.join.displayNameLabel,
		);
		await user.clear(nameInput);
		await user.type(nameInput, "Nguyễn Tất Thủy");

		await user.click(
			screen.getByRole("button", {
				name: new RegExp(eventsCopy.join.sexMaleCard, "i"),
			}),
		);
		await user.click(screen.getByRole("button", { name: /Đội Tia Chớp/i }));

		const checkboxes = screen.getAllByRole("checkbox");
		expect(checkboxes).toHaveLength(2);
		for (const chk of checkboxes) {
			await user.click(chk);
		}

		await user.click(
			screen.getByRole("button", { name: eventsCopy.join.submitCta }),
		);

		expect(
			await screen.findByRole("heading", {
				name: eventsCopy.join.joinedHeading,
			}),
		).toBeInTheDocument();

		expect(callOrder).toEqual([
			"PATCH /api/me",
			"POST /api/me/consent",
			"POST /api/events/:slug/join",
		]);
		expect(patchedBody).toEqual({
			display_name: "Nguyễn Tất Thủy",
			sex: "M",
		});
		expect(joinedBody).toEqual({ team_id: 2 });

		// Kiểm tra biên nhận: tên đội + BackfillStatus đang chạy + link vào BXH.
		expect(screen.getByText("Đội Tia Chớp")).toBeInTheDocument();
		expect(
			screen.getByText(eventsCopy.join.backfillStatus.running),
		).toBeInTheDocument();
		expect(
			screen.getByRole("link", { name: eventsCopy.join.goBoardCta }),
		).toHaveAttribute("href", `/events/${currentDetail.slug}?tab=board`);

		// Rời sự kiện trước giờ bắt đầu (status = upcoming).
		await user.click(
			screen.getByRole("button", { name: eventsCopy.join.leaveEventCta }),
		);
		expect(
			await screen.findByRole("heading", { name: eventsCopy.join.sec1Title }),
		).toBeInTheDocument();
		expect(callOrder).toContain("POST /api/events/:slug/leave");
	});

	it("[BR-01] handles TEAM_LOCKED both from team_lock_at and 409 TEAM_LOCKED API response", async () => {
		const user = userEvent.setup();
		api.me = { ...member, sex: "F", consent_at: NOW_SEC - 100 };

		const detail = makeEventDetail({
			team_lock_at: NOW_SEC + 3600,
			joined: false,
		});

		server.use(
			http.get("*/api/events/:slug", () => HttpResponse.json(detail)),
			http.get("*/api/events/:slug/me", () =>
				HttpResponse.json({
					joined: false,
					blocked: null,
				} satisfies MyProgress),
			),
			http.post("*/api/events/:slug/join", () =>
				HttpResponse.json(
					{
						error: {
							code: "TEAM_LOCKED",
							message: "Team selection is locked",
						},
					},
					{ status: 409 },
				),
			),
		);

		renderEventsRoutes(`/events/${detail.slug}/join`);

		const teamBtn = await screen.findByRole("button", {
			name: /Đội Bình Minh/i,
		});
		expect(teamBtn).not.toBeDisabled();
		await user.click(teamBtn);

		await user.click(
			screen.getByRole("button", { name: eventsCopy.join.submitCta }),
		);

		expect(
			await screen.findByText(eventsCopy.join.teamLockedBannerTitle),
		).toBeInTheDocument();
		expect(screen.getByText(eventsCopy.join.errTeamLocked)).toBeInTheDocument();
		expect(
			screen.getByRole("button", { name: /Đội Bình Minh/i }),
		).toBeDisabled();
	});

	it("[BR-19] renders HTTP 403 BLOCKED screen without appeal button when user is blocked", async () => {
		const user = userEvent.setup();
		api.me = { ...member, sex: "F", consent_at: NOW_SEC - 100 };

		const detail = makeEventDetail({ joined: false });
		let progress: MyProgress = { joined: false, blocked: null };

		server.use(
			http.get("*/api/events/:slug", () => HttpResponse.json(detail)),
			http.get("*/api/events/:slug/me", () => HttpResponse.json(progress)),
			http.post("*/api/events/:slug/join", () => {
				progress = {
					joined: false,
					blocked: {
						reason_public: "Gian lận thiết bị GPS",
						expires_at: null,
					},
				};
				return HttpResponse.json(
					{
						error: {
							code: "BLOCKED",
							message: "You are blocked from joining this event",
						},
					},
					{ status: 403 },
				);
			}),
		);

		renderEventsRoutes(`/events/${detail.slug}/join`);

		await user.click(
			await screen.findByRole("button", { name: eventsCopy.join.submitCta }),
		);

		const alert = await screen.findByRole("alert");
		expect(alert).toHaveTextContent(eventsCopy.join.blockedBadge);
		expect(alert).toHaveTextContent("Gian lận thiết bị GPS");
		expect(
			screen.queryByRole("button", { name: /kháng nghị/i }),
		).not.toBeInTheDocument();
	});

	it("[BR-25] handles 403 CONSENT_REQUIRED via ConsentDialog and refetches join form", async () => {
		const user = userEvent.setup();
		api.me = { ...member, sex: "F", consent_at: NOW_SEC - 100 };

		const detail = makeEventDetail({ joined: false });
		let serverConsented = false;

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
			http.get("*/api/events/:slug/me", () => {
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
				return HttpResponse.json({
					joined: false,
					blocked: null,
				} satisfies MyProgress);
			}),
			http.post("*/api/me/consent", () => {
				serverConsented = true;
				if (api.me) {
					api.me = { ...api.me, consent_at: NOW_SEC };
				}
				return HttpResponse.json(api.me);
			}),
		);

		renderEventsRoutes(`/events/${detail.slug}/join`);

		// API trả 403 CONSENT_REQUIRED -> ConsentDialog mở, đồng thời trang hiện AuthGate consent.
		const dialog = await screen.findByRole("dialog");
		await user.click(
			within(dialog).getByRole("button", { name: copy.consent.accept }),
		);

		expect(
			await screen.findByRole("heading", { name: eventsCopy.join.sec1Title }),
		).toBeInTheDocument();
	});

	it("renders Step 1 guest connect card when unauthenticated and EVENT_NOT_JOINABLE when event is in grace period", async () => {
		api.me = null;
		const guestView = renderEventsRoutes("/events/dlpc-50-nam/join");
		expect(
			await screen.findByText(eventsCopy.join.guestBadge),
		).toBeInTheDocument();
		expect(
			within(screen.getByRole("main")).getByRole("link", {
				name: copy.home.connectLabel,
			}),
		).toHaveAttribute(
			"href",
			"/auth/strava?next=%2Fevents%2Fdlpc-50-nam%2Fjoin",
		);
		guestView.unmount();

		api.me = { ...member, sex: "M", consent_at: NOW_SEC - 100 };
		const graceDetail = makeEventDetail({
			slug: "giai-an-han",
			status: "grace",
			joined: false,
		});
		server.use(
			http.get("*/api/events/giai-an-han", () =>
				HttpResponse.json(graceDetail),
			),
			http.get("*/api/events/giai-an-han/me", () =>
				HttpResponse.json({
					joined: false,
					blocked: null,
				} satisfies MyProgress),
			),
		);

		renderEventsRoutes("/events/giai-an-han/join");
		expect(
			await screen.findByText(eventsCopy.join.notJoinableBadge),
		).toBeInTheDocument();
	});

	it("[BR-01][BR-02] hides leaveEvent button, shows leaveLockedNote, and opens ChangeTeamDialog before team_lock_at when status is running and joined", async () => {
		const user = userEvent.setup();
		api.me = { ...member, sex: "F", consent_at: NOW_SEC - 100 };

		let currentDetail = makeEventDetail({
			status: "running",
			joined: true,
			my_team_id: 1,
			team_lock_at: NOW_SEC + 86_400 * 2,
		});
		let currentProgress: MyProgress = {
			joined: true,
			team_id: 1,
			team_name: "Đội Bình Minh",
			points_km: 24,
			total_km: 24,
			strava_km: 24,
			valid_days: 4,
			valid_activities: 4,
			review_activities: 0,
			target_km: 60,
			target_days: 12,
			km_basis: "total_km",
			rank: 5,
			finished: false,
			blocked: null,
			backfill_status: "done",
			daily: [],
		};

		server.use(
			http.get("*/api/events/:slug", () => HttpResponse.json(currentDetail)),
			http.get("*/api/events/:slug/me", () =>
				HttpResponse.json(currentProgress),
			),
			http.put("*/api/events/:slug/team", async ({ request }) => {
				const body = (await request.json()) as { team_id: number };
				currentDetail = { ...currentDetail, my_team_id: body.team_id };
				if (currentProgress.joined) {
					currentProgress = {
						...currentProgress,
						team_id: body.team_id,
						team_name:
							body.team_id === 2 ? "Đội Tia Chớp" : currentProgress.team_name,
					};
				}
				return HttpResponse.json({
					joined: true,
					event: currentDetail.slug,
					team_id: body.team_id,
				});
			}),
		);

		renderEventsRoutes(`/events/${currentDetail.slug}/join`);

		expect(
			await screen.findByRole("heading", {
				name: eventsCopy.join.joinedHeading,
			}),
		).toBeInTheDocument();
		expect(
			screen.queryByRole("button", { name: eventsCopy.join.leaveEventCta }),
		).not.toBeInTheDocument();
		expect(
			screen.getByText(eventsCopy.join.leaveLockedNote),
		).toBeInTheDocument();

		const changeTeamBtn = screen.getByRole("button", {
			name: eventsCopy.join.changeTeamCta,
		});
		await user.click(changeTeamBtn);

		const dialog = await screen.findByRole("dialog");
		expect(
			within(dialog).getByRole("heading", {
				name: meEventCopy.changeTeam.title,
			}),
		).toBeInTheDocument();

		const teamSelect = within(dialog).getByLabelText(
			meEventCopy.changeTeam.teamFieldLabel,
		);
		await user.selectOptions(teamSelect, "2");
		await user.click(
			within(dialog).getByRole("button", {
				name: meEventCopy.changeTeam.submit,
			}),
		);

		expect(await screen.findByText("Đội Tia Chớp")).toBeInTheDocument();
	});

	it("disables non-matching sex button and omits sex from PATCH /api/me when Strava gender is already set (api.me.sex = 'M')", async () => {
		const user = userEvent.setup();
		api.me = {
			...member,
			display_name: "Minh Cũ",
			sex: "M",
			consent_at: NOW_SEC - 100,
		};

		let currentDetail = makeEventDetail({
			status: "upcoming",
			start_at: NOW_SEC + 86_400 * 2,
			end_at: NOW_SEC + 86_400 * 16,
			joined: false,
		});
		const patchedBodies: Record<string, unknown>[] = [];

		server.use(
			http.get("*/api/events/:slug", () => HttpResponse.json(currentDetail)),
			http.get("*/api/events/:slug/me", () =>
				HttpResponse.json({
					joined: false,
					blocked: null,
				} satisfies MyProgress),
			),
			http.patch("*/api/me", async ({ request }) => {
				const body = (await request.json()) as Record<string, unknown>;
				patchedBodies.push(body);
				if (api.me && typeof body.display_name === "string") {
					api.me = { ...api.me, display_name: body.display_name };
				}
				return HttpResponse.json(api.me);
			}),
			http.post("*/api/events/:slug/join", () => {
				currentDetail = { ...currentDetail, joined: true };
				return HttpResponse.json({
					joined: true,
					event: currentDetail.slug,
					team_id: null,
					joined_at: NOW_SEC,
				});
			}),
		);

		renderEventsRoutes(`/events/${currentDetail.slug}/join`);

		const femaleBtn = await screen.findByRole("button", {
			name: new RegExp(eventsCopy.join.sexFemaleCard, "i"),
		});
		const maleBtn = screen.getByRole("button", {
			name: new RegExp(eventsCopy.join.sexMaleCard, "i"),
		});
		expect(femaleBtn).toBeDisabled();
		expect(maleBtn).not.toBeDisabled();
		expect(maleBtn).toHaveAttribute("aria-pressed", "true");
		expect(screen.getByText(eventsCopy.join.sexSyncedNote)).toBeInTheDocument();

		// Cập nhật tên hiển thị để kích hoạt PATCH /api/me -> xác nhận payload tuyệt đối không gửi `sex`.
		const nameInput = screen.getByLabelText(eventsCopy.join.displayNameLabel);
		await user.clear(nameInput);
		await user.type(nameInput, "Minh Mới");

		await user.click(
			screen.getByRole("button", { name: eventsCopy.join.submitCta }),
		);

		expect(
			await screen.findByRole("heading", {
				name: eventsCopy.join.joinedHeading,
			}),
		).toBeInTheDocument();
		expect(patchedBodies).toEqual([{ display_name: "Minh Mới" }]);
		expect("sex" in (patchedBodies[0] ?? {})).toBe(false);
	});
});
