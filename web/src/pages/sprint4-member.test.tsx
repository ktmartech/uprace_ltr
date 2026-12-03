import type {
	ActivityAdminDetail,
	ActivityLogResponse,
	ActivityMemberDetail,
	ActivityOwnerDetail,
	ActivityStreamsResponse,
} from "@shared/activities";
import type { EventDetail, EventSummary } from "@shared/events";
import type {
	EventBoardsResponse,
	IndividualLeaderboardResponse,
} from "@shared/leaderboard";
import type { MyBlockItem, MyProgress } from "@shared/me";
import type { OverviewResponse } from "@shared/stats";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { createMemoryRouter, RouterProvider } from "react-router";
import { describe, expect, it } from "vitest";
import { Layout } from "@/components/Layout";
import { BoardTab } from "@/components/leaderboard/BoardTab";
import { MyProgressTab } from "@/components/me/MyProgressTab";
import { Loading } from "@/components/Status";
import { copy } from "@/copy";
import { activitiesCopy } from "@/copy/activities";
import { eventsCopy } from "@/copy/events";
import { meEventCopy } from "@/copy/me-event";
import { ActivityDetailPage } from "@/pages/ActivityDetailPage";
import { ActivityLogPage } from "@/pages/ActivityLogPage";
import { EventDetailPage } from "@/pages/EventDetailPage";
import { EventsPage } from "@/pages/EventsPage";
import { HomePage } from "@/pages/HomePage";
import { MePage } from "@/pages/MePage";
import { api, member, server } from "@/test/server";

const NOW_SEC = Math.floor(Date.now() / 1000);

function makeEventSummary(overrides: Partial<EventSummary> = {}): EventSummary {
	return {
		slug: "dlpc-sprint4",
		name: "Giải Chạy CLB Mùa Đông",
		category: "challenge",
		status: "running",
		start_at: NOW_SEC - 86_400 * 5,
		end_at: NOW_SEC + 86_400 * 10,
		registration_open_at: NOW_SEC - 86_400 * 7,
		grace_hours: 72,
		timezone: "Asia/Ho_Chi_Minh",
		has_teams: true,
		team_lock_at: NOW_SEC + 86_400 * 2,
		participant_count: 48,
		joined: true,
		my_team_id: 1,
		featured: true,
		sports: ["Run", "TrailRun"],
		...overrides,
	};
}

function makeEventDetail(overrides: Partial<EventDetail> = {}): EventDetail {
	const base = makeEventSummary(overrides);
	return {
		...base,
		description: "Giải chạy nội bộ CLB kiểm thử Sprint 4.",
		teams: [
			{
				id: 1,
				name: "Đội Bình Minh",
				captain_user_id: 10,
				captain_display_name: "Nguyễn Minh Hoàng",
				member_count: 24,
			},
			{
				id: 2,
				name: "Đội Tia Chớp",
				captain_user_id: 11,
				captain_display_name: "Trần Thu Hà",
				member_count: 24,
			},
		],
		rules_readable:
			"Pace 3:30–15:00/km · Tối thiểu 1 km · Chủ nhật ×2 · Hoàn thành: 60 km trong 12 ngày",
		rules_summary: [
			{
				key: "finish",
				label: "Điều kiện hoàn thành",
				value: "60 km trong 12 ngày",
			},
		],
		total_km_event: 1850.5,
		valid_activities_count: 310,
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
		team_name: "Đội Bình Minh",
		points_km: 42.5,
		total_km: 36.0,
		strava_km: 36.0,
		valid_days: 7,
		valid_activities: 8,
		review_activities: 0,
		target_km: 60,
		target_days: 12,
		km_basis: "total_km",
		rank: 4,
		finished: false,
		blocked: null,
		backfill_status: "done",
		daily: [],
		...overrides,
	};
}

function renderMemberRouter(
	initialEntry: string,
	detailOverride?: EventDetail,
) {
	const queryClient = new QueryClient({
		defaultOptions: {
			queries: { retry: false },
			mutations: { retry: false },
		},
	});
	const boardDetail = detailOverride ?? makeEventDetail();

	const router = createMemoryRouter(
		[
			{
				element: <Layout />,
				HydrateFallback: Loading,
				children: [
					{ path: "/", element: <HomePage /> },
					{ path: "/events", element: <EventsPage /> },
					{ path: "/events/:slug", element: <EventDetailPage /> },
					{
						path: "/events/:slug/board-direct",
						element: (
							<BoardTab detail={boardDetail} liveOptions={{ enabled: false }} />
						),
					},
					{
						path: "/events/:slug/me-direct",
						element: <MyProgressTab detail={boardDetail} />,
					},
					{ path: "/me", element: <MePage /> },
					{ path: "/activities", element: <ActivityLogPage /> },
					{ path: "/activities/:id", element: <ActivityDetailPage /> },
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

describe("Sprint 4 Member UI — P1 & P2 (T4.15 + T4.4)", () => {
	it("[BR-19][BR-20] validates < 10 chars in AppealDialog, submits POST /api/me/appeals to switch banner to 'Kháng nghị đang chờ xử lý', and surfaces 409 APPEAL_EXISTS", async () => {
		const user = userEvent.setup();
		let currentBlock: MyBlockItem = {
			id: 501,
			scope: "event",
			event_slug: "dlpc-sprint4",
			event_name: "Giải Chạy CLB Mùa Đông",
			reason_public: "Nghi vấn tốc độ cơ giới bất thường",
			expires_at: NOW_SEC + 86_400 * 3,
			appeal_status: null,
		};

		api.me = {
			...member,
			consent_at: NOW_SEC - 500,
			blocks: [currentBlock],
		};

		const detail = makeEventDetail();
		const blockedProgress = makeJoinedProgress({
			rank: null,
			blocked: {
				reason_public: currentBlock.reason_public,
				expires_at: currentBlock.expires_at,
			},
		});

		const appealPayloads: unknown[] = [];
		let returnConflict409 = false;

		server.use(
			http.get("*/api/me", () =>
				HttpResponse.json({
					...member,
					consent_at: NOW_SEC - 500,
					blocks: [currentBlock],
				}),
			),
			http.get("*/api/events/:slug", () => HttpResponse.json(detail)),
			http.get("*/api/events/:slug/me", () =>
				HttpResponse.json(blockedProgress),
			),
			http.post("*/api/me/appeals", async ({ request }) => {
				const body = (await request.json()) as {
					block_id: number;
					message: string;
				};
				appealPayloads.push(body);
				if (returnConflict409) {
					return HttpResponse.json(
						{
							error: {
								code: "APPEAL_EXISTS",
								message: "Open appeal already exists",
							},
						},
						{ status: 409 },
					);
				}
				currentBlock = { ...currentBlock, appeal_status: "open" };
				return HttpResponse.json(
					{
						id: 901,
						block_id: body.block_id,
						status: "open",
						created_at: NOW_SEC,
					},
					{ status: 201 },
				);
			}),
		);

		const { unmount } = renderMemberRouter("/events/dlpc-sprint4");

		const appealBtn = await screen.findByRole("button", {
			name: eventsCopy.blockedBanner.appealCta,
		});
		await user.click(appealBtn);

		const dialog = await screen.findByRole("dialog");
		const textarea = within(dialog).getByLabelText(
			eventsCopy.appealDialog.messageLabel,
		);
		const submitBtn = within(dialog).getByRole("button", {
			name: eventsCopy.appealDialog.submit,
		});

		// 1. < 10 chars trimmed -> blocked with inline error & 0 API calls
		expect(submitBtn).toBeDisabled();
		await user.type(textarea, "   Ngắn   ");
		expect(submitBtn).toBeDisabled();
		expect(await within(dialog).findByRole("alert")).toHaveTextContent(
			eventsCopy.appealDialog.errors.tooShort,
		);
		expect(appealPayloads).toHaveLength(0);

		// 2. 409 APPEAL_EXISTS -> displays friendly Vietnamese conflict message
		returnConflict409 = true;
		await user.clear(textarea);
		await user.type(
			textarea,
			"Tôi chạy xe buýt dừng đồng hồ quên tắt, xin BTC kiểm tra lại hoạt động.",
		);
		expect(submitBtn).not.toBeDisabled();
		await user.click(submitBtn);

		expect(await within(dialog).findByRole("alert")).toHaveTextContent(
			eventsCopy.appealDialog.errors.APPEAL_EXISTS,
		);
		expect(appealPayloads).toHaveLength(1);

		// 3. Valid appeal -> 201, closes dialog, and banner updates to "Kháng nghị đang chờ xử lý"
		returnConflict409 = false;
		await user.type(textarea, " Bổ sung link đồng hồ Garmin.");
		await user.click(
			within(dialog).getByRole("button", {
				name: eventsCopy.appealDialog.submit,
			}),
		);

		await waitFor(() => {
			expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
		});
		expect(
			await screen.findByText(eventsCopy.blockedBanner.appealOpenBadge),
		).toBeInTheDocument();
		expect(
			screen.queryByRole("button", {
				name: eventsCopy.blockedBanner.appealCta,
			}),
		).not.toBeInTheDocument();

		unmount();
	});

	it("[BR-11] triggers POST /api/me/resync from MyProgressTab and surfaces friendly rate-limit notice on 429 RESYNC_TOO_SOON", async () => {
		const user = userEvent.setup();
		api.me = { ...member, consent_at: NOW_SEC - 500 };

		let rateLimited = false;
		let resyncCalls = 0;

		server.use(
			http.get("*/api/events/:slug/me", () =>
				HttpResponse.json(makeJoinedProgress()),
			),
			http.post("*/api/me/resync", () => {
				resyncCalls += 1;
				if (rateLimited) {
					return HttpResponse.json(
						{
							error: {
								code: "RESYNC_TOO_SOON",
								message: "Please wait 10 minutes before resyncing again",
							},
						},
						{ status: 429 },
					);
				}
				return HttpResponse.json(
					{ queued: true, window_days: 7 },
					{ status: 202 },
				);
			}),
		);

		renderMemberRouter("/events/dlpc-sprint4/me-direct");

		const resyncBtn = await screen.findByRole("button", {
			name: meEventCopy.resync.cta,
		});
		await user.click(resyncBtn);

		const successNotices = await screen.findAllByText(
			meEventCopy.resync.successMessage,
		);
		expect(successNotices.length).toBeGreaterThan(0);
		expect(resyncCalls).toBe(1);

		// Second click within 10 minutes -> 429 RESYNC_TOO_SOON
		rateLimited = true;
		await user.click(resyncBtn);

		expect(await screen.findByRole("alert")).toHaveTextContent(
			meEventCopy.resync.rateLimitMessage,
		);
		expect(resyncCalls).toBe(2);
	});

	it("completes 2-step DeleteAccountDialog on MePage, calls DELETE /api/me, and redirects to guest home /", async () => {
		const user = userEvent.setup();
		api.me = {
			...member,
			consent_at: NOW_SEC - 500,
			blocks: [
				{
					id: 77,
					scope: "global",
					reason_public: "Vi phạm quy chế CLB",
					expires_at: null,
					appeal_status: "open",
				},
			],
		};

		let deleteCalls = 0;
		server.use(
			http.delete("*/api/me", () => {
				deleteCalls += 1;
				api.me = null;
				return new HttpResponse(null, { status: 204 });
			}),
		);

		const { router } = renderMemberRouter("/me");

		// Active global block card rendered on /me with pending appeal status
		expect(
			await screen.findByText(meEventCopy.meBlocks.headingGlobal),
		).toBeInTheDocument();
		expect(
			screen.getByText(meEventCopy.blocked.appealOpenBadge),
		).toBeInTheDocument();

		// Open 2-step DeleteAccountDialog
		await user.click(
			screen.getByRole("button", {
				name: meEventCopy.deleteAccount.triggerCta,
			}),
		);

		const dialog = await screen.findByRole("dialog");
		expect(dialog).toHaveTextContent(meEventCopy.deleteAccount.deletedHeading);
		expect(dialog).toHaveTextContent(meEventCopy.deleteAccount.retainedHeading);
		expect(dialog).toHaveTextContent(/VĐV đã rời/);

		// Advance to Step 2
		await user.click(
			within(dialog).getByRole("button", {
				name: meEventCopy.deleteAccount.continueCta,
			}),
		);

		const confirmBtn = within(dialog).getByRole("button", {
			name: meEventCopy.deleteAccount.confirmSubmitCta,
		});
		expect(confirmBtn).toBeDisabled();
		expect(deleteCalls).toBe(0);

		const phraseInput = within(dialog).getByLabelText(
			meEventCopy.deleteAccount.confirmInputLabel,
		);
		await user.type(phraseInput, meEventCopy.deleteAccount.confirmPhrase);
		expect(confirmBtn).not.toBeDisabled();

		await user.click(confirmBtn);

		await waitFor(() => {
			expect(router.state.location.pathname).toBe("/");
		});
		expect(deleteCalls).toBe(1);
		expect(
			await screen.findByRole("heading", { name: copy.home.title }),
		).toBeInTheDocument();
	});

	it("[BR-16][BR-25][BR-26][BR-27][BR-28] handles 403 ACTIVITY_LOG_OFF, masks is_private rows in ActivityLogPage, enforces member vs owner privacy in ActivityDetailPage, and supports admin override", async () => {
		const user = userEvent.setup();
		api.me = { ...member, consent_at: NOW_SEC - 500 };

		const sampleEvent = makeEventSummary();
		const sampleDetail = makeEventDetail();

		// 1. 403 ACTIVITY_LOG_OFF -> friendly locked notice
		server.use(
			http.get("*/api/events", () =>
				HttpResponse.json({ events: [sampleEvent] }),
			),
			http.get("*/api/events/:slug", () => HttpResponse.json(sampleDetail)),
			http.get("*/api/events/:slug/activities", () =>
				HttpResponse.json(
					{
						error: {
							code: "ACTIVITY_LOG_OFF",
							message: "Activity log is turned off",
						},
					},
					{ status: 403 },
				),
			),
		);

		const logOffView = renderMemberRouter("/activities?event=dlpc-sprint4");
		expect(
			await screen.findByRole("heading", {
				name: /Ban Tổ Chức chưa mở nhật ký/i,
			}),
		).toBeInTheDocument();
		logOffView.unmount();

		// 2. ActivityLogPage with public + is_private rows -> masks distance/pace on private row
		const logPayload: ActivityLogResponse = {
			event: "dlpc-sprint4",
			visibility: "summary",
			tier: "member",
			items: [
				{
					id: 2001,
					user_id: 10,
					display_name: "Nguyễn Minh Hoàng",
					avatar_url: null,
					team_id: 1,
					team_name: "Đội Bình Minh",
					local_date: "2026-11-30",
					sport_type: "Run",
					is_private: false,
					distance_km: 12.5,
					moving_time_s: 3750,
					pace_s_per_km: 300,
					counted_km: 12.5,
					multiplier: 2,
					points_km: 25.0,
					status: "valid",
				},
				{
					id: 2002,
					user_id: 11,
					display_name: "Trần Thu Hà",
					avatar_url: null,
					team_id: 2,
					team_name: "Đội Tia Chớp",
					local_date: "2026-11-29",
					sport_type: "Run",
					is_private: true,
					distance_km: null,
					moving_time_s: null,
					pace_s_per_km: null,
					counted_km: null,
					multiplier: null,
					points_km: null,
					status: "processing",
				},
			],
			next_cursor: null,
		};

		let streamCalls = 0;
		const memberDetailPayload: ActivityMemberDetail = {
			tier: "member",
			id: 2001,
			event_id: 1,
			event_slug: "dlpc-sprint4",
			athlete: {
				id: 10,
				name: "Nguyễn Minh Hoàng",
				avatar_url: null,
				team: "Đội Bình Minh",
			},
			date: "2026-11-30",
			sport: "Run",
			distance_km: 12.5,
			moving_time_s: 3750,
			avg_pace_s_per_km: 300,
			result: {
				status: "valid",
				counted_km: 12.5,
				multiplier: 2,
				points_km: 25.0,
			},
		};

		server.use(
			http.get("*/api/events/:slug/activities", () =>
				HttpResponse.json(logPayload),
			),
			http.get("*/api/activities/2001", () =>
				HttpResponse.json(memberDetailPayload),
			),
			http.get("*/api/activities/:id/streams", () => {
				streamCalls += 1;
				return HttpResponse.json({
					activity_id: 2001,
					points: [],
					km_series: [],
					cached: false,
				} satisfies ActivityStreamsResponse);
			}),
		);

		const memberFlow = renderMemberRouter("/activities?event=dlpc-sprint4");
		expect(await screen.findByText("Nguyễn Minh Hoàng")).toBeInTheDocument();

		const rows = screen.getAllByRole("row").slice(1);
		expect(rows).toHaveLength(2);
		const publicRow = rows[0];
		const privateRow = rows[1];
		expect(publicRow).toBeDefined();
		expect(privateRow).toBeDefined();

		if (publicRow && privateRow) {
			expect(within(publicRow).getByText("12.5 km")).toBeInTheDocument();
			expect(within(publicRow).getByText("5:00/km")).toBeInTheDocument();
			expect(within(publicRow).getByText("×2")).toBeInTheDocument();

			expect(
				within(privateRow).getByText(activitiesCopy.common.privateBadge),
			).toBeInTheDocument();
			expect(
				within(privateRow).getByText(activitiesCopy.status.processing),
			).toBeInTheDocument();
			expect(within(privateRow).queryByText(/km/i)).not.toBeInTheDocument();
			expect(
				within(privateRow).getAllByText(activitiesCopy.common.dash).length,
			).toBeGreaterThanOrEqual(3);

			// Navigate via keyboard Enter on public row -> /activities/2001?event=dlpc-sprint4
			publicRow.focus();
			await user.keyboard("{Enter}");
		}

		await waitFor(() => {
			expect(memberFlow.router.state.location.pathname).toBe(
				"/activities/2001",
			);
		});

		// 3. tier === "member" on ActivityDetailPage:
		// - renders locked Strava card
		// - renders "—" for hidden KPIs (elev, HR, cadence)
		// - 0 requests to /streams
		// - NO strava_url external link
		expect(
			await screen.findByRole("heading", {
				name: activitiesCopy.detail.lockedMap.title,
			}),
		).toBeInTheDocument();
		expect(screen.getAllByText(activitiesCopy.common.dash)).toHaveLength(3);
		expect(streamCalls).toBe(0);
		expect(
			screen.queryByRole("link", {
				name: new RegExp(activitiesCopy.detail.viewOnStrava, "i"),
			}),
		).not.toBeInTheDocument();
		expect(
			document.querySelector('a[href*="strava.com/activities"]'),
		).toBeNull();
		memberFlow.unmount();

		// 4. tier === "owner" on ActivityDetailPage -> calls /streams, renders SVG polyline & "Xem trên Strava"
		const ownerDetailPayload: ActivityOwnerDetail = {
			tier: "owner",
			id: 3005,
			event_id: 1,
			event_slug: "dlpc-sprint4",
			athlete: {
				id: 1,
				name: "Lan Nguyễn",
				avatar_url: null,
				team: "Đội Bình Minh",
			},
			name: "Chạy dài Chủ nhật hồ Xuân Hương",
			date: "2026-11-29",
			start_time: 1_764_373_200,
			sport: "Run",
			is_private: false,
			device_name: "Garmin Forerunner 265",
			distance_km: 15.0,
			moving_time_s: 4500,
			elapsed_time_s: 4620,
			avg_pace_s_per_km: 300,
			elev_gain_m: 145,
			avg_hr: 156,
			max_hr: 178,
			avg_cadence: 176,
			splits: [
				{ d: 1000, t: 305 },
				{ d: 1000, t: 295 },
			],
			strava_url: "https://www.strava.com/activities/3005",
			result: {
				auto_status: "valid",
				final_status: "valid",
				counted_km: 15.0,
				multiplier: 2,
				points_km: 30.0,
				reasons: [
					{ code: "SUNDAY_X2", kind: "info", label: "Nhân đôi Chủ nhật" },
				],
				override_reason: "Đã xác minh đồng hồ gốc",
			},
			timeline: [
				{
					at: 1_764_378_000,
					kind: "synced",
					label: "Đồng bộ từ webhook Strava",
					reason: null,
				},
			],
		};

		const ownerStreamsPayload: ActivityStreamsResponse = {
			activity_id: 3005,
			points: [
				{ x: 10, y: 80 },
				{ x: 45, y: 25 },
				{ x: 90, y: 60 },
			],
			km_series: [
				{ km: 1, pace_s_per_km: 305, hr: 152, elev_m: 12 },
				{ km: 2, pace_s_per_km: 295, hr: 160, elev_m: 24 },
			],
			cached: false,
		};

		server.use(
			http.get("*/api/activities/3005", () =>
				HttpResponse.json(ownerDetailPayload),
			),
			http.get("*/api/activities/3005/streams", () => {
				streamCalls += 1;
				return HttpResponse.json(ownerStreamsPayload);
			}),
		);

		const ownerFlow = renderMemberRouter("/activities/3005?event=dlpc-sprint4");
		expect(
			await screen.findByRole("heading", {
				name: "Chạy dài Chủ nhật hồ Xuân Hương",
			}),
		).toBeInTheDocument();

		const polyline = await screen.findByTestId("activity-route-polyline");
		expect(polyline).toHaveAttribute("points", "10,80 45,25 90,60");
		expect(streamCalls).toBe(1);

		const stravaLink = screen.getByRole("link", {
			name: new RegExp(activitiesCopy.detail.viewOnStrava, "i"),
		});
		expect(stravaLink).toHaveAttribute(
			"href",
			"https://www.strava.com/activities/3005",
		);
		expect(screen.getByText("Đã xác minh đồng hồ gốc")).toBeInTheDocument();
		ownerFlow.unmount();

		// 5. tier === "admin" on ActivityDetailPage -> renders Anti-Cheat card & dynamically overrides activity
		api.me = { ...member, role: "admin", consent_at: NOW_SEC - 500 };
		let currentAdminDetail: ActivityAdminDetail = {
			...ownerDetailPayload,
			tier: "admin",
			id: 4009,
			gear_id: "g12345",
			stopped_time_s: 120,
			risk_score: 65,
			metrics: { peak_speed_kmh: 21.4 },
			hashes: {
				polyline_hash: "poly_hash_demo",
				stream_hash: "stream_hash_demo",
			},
			strava_url: "https://www.strava.com/activities/4009",
			result: {
				auto_status: "review",
				final_status: "review",
				override_status: null,
				counted_km: 0,
				multiplier: 1,
				points_km: 0,
				reasons: [
					{
						code: "SPLIT_TOO_FAST",
						kind: "review",
						label: "Km lẻ quá nhanh",
					},
				],
				override_reason: null,
			},
			timeline: [
				{
					at: 1_764_379_000,
					kind: "evaluated",
					label: "Chuyển hàng chờ duyệt",
					reason: null,
					actor_display_name: "Hệ thống",
					action: "evaluate",
				},
			],
		};

		const overrideCalls: unknown[] = [];
		server.use(
			http.get("*/api/activities/4009", () =>
				HttpResponse.json(currentAdminDetail),
			),
			http.get("*/api/activities/4009/streams", () =>
				HttpResponse.json({
					...ownerStreamsPayload,
					activity_id: 4009,
				}),
			),
			http.post(
				"*/api/admin/events/1/activities/4009/override",
				async ({ request }) => {
					const body = (await request.json()) as {
						status: "valid" | "rejected";
						reason: string;
					};
					overrideCalls.push(body);
					currentAdminDetail = {
						...currentAdminDetail,
						result: currentAdminDetail.result
							? {
									...currentAdminDetail.result,
									final_status: body.status,
									override_status: body.status,
									override_reason: body.reason,
									counted_km: 15,
									points_km: 15,
								}
							: null,
					};
					return HttpResponse.json({
						event_id: 1,
						activity_id: 4009,
						auto_status: "review",
						override_status: body.status,
						final_status: body.status,
						points_km: 15,
					});
				},
			),
		);

		const adminFlow = renderMemberRouter("/activities/4009?event=dlpc-sprint4");
		expect(
			await screen.findByText(activitiesCopy.detail.adminCard.title),
		).toBeInTheDocument();
		expect(screen.getByText("poly_hash_demo")).toBeInTheDocument();

		await user.click(
			screen.getByRole("button", {
				name: activitiesCopy.detail.adminCard.approveCta,
			}),
		);
		const overrideDialog = await screen.findByRole("dialog");
		const reasonBox = within(overrideDialog).getByLabelText(
			activitiesCopy.detail.adminCard.overrideDialog.reasonLabel,
		);
		await user.type(reasonBox, "Đã kiểm tra tracklog sân vận động hợp lệ");
		await user.click(
			within(overrideDialog).getByRole("button", {
				name: activitiesCopy.detail.adminCard.overrideDialog.confirmApprove,
			}),
		);

		await waitFor(() => {
			expect(overrideCalls).toEqual([
				{
					status: "valid",
					reason: "Đã kiểm tra tracklog sân vận động hợp lệ",
				},
			]);
		});
		adminFlow.unmount();
	});

	it("[BR-33][BR-35] renders ClubDashboard 14-day chart + KPIs on EventsPage, and multi-board BoardTab passes ?board=<slug> to /leaderboard", async () => {
		const user = userEvent.setup();
		api.me = { ...member, consent_at: NOW_SEC - 500 };

		const sampleEvent = makeEventSummary();
		const overviewPayload: OverviewResponse = {
			events: {
				total: 4,
				live: 2,
				upcoming: 1,
				grace: 1,
				ended: 1,
			},
			participations: 156,
			unique_athletes: 92,
			total_km: 4820,
			activities: 640,
			valid_activities: 608,
			valid_rate: 0.95,
			km_14d: Array.from({ length: 14 }, (_, idx) => ({
				date: `2026-11-${String(17 + idx).padStart(2, "0")}`,
				km: idx === 12 ? 320 : 140,
				sunday: idx === 5 || idx === 12,
			})),
			top_events: [
				{
					slug: "dlpc-sprint4",
					name: "Giải Chạy CLB Mùa Đông",
					status: "running",
					total_km: 2950,
				},
			],
		};

		server.use(
			http.get("*/api/events", () =>
				HttpResponse.json({ events: [sampleEvent] }),
			),
			http.get("*/api/stats/overview", () =>
				HttpResponse.json(overviewPayload),
			),
		);

		const eventsView = renderMemberRouter("/events");

		expect(
			await screen.findByRole("heading", {
				name: eventsCopy.dashboard.heading,
			}),
		).toBeInTheDocument();
		expect(screen.getByText("4.820")).toBeInTheDocument();
		expect(screen.getByText("95")).toBeInTheDocument();
		expect(screen.getByText("92 VĐV")).toBeInTheDocument();

		const chart14d = screen.getByRole("list", {
			name: eventsCopy.dashboard.chart14dAriaLabel,
		});
		const barItems = within(chart14d).getAllByRole("listitem");
		expect(barItems).toHaveLength(14);
		const sundayBarItem = within(chart14d).getByLabelText(
			/Ngày 29\/11: 320 km \(CN\)/,
		);
		expect(sundayBarItem).toHaveAttribute("data-sunday", "true");
		eventsView.unmount();

		// Multi-board BoardTab: renders boards strip and passes ?board=<slug> on selection
		const boardsPayload: EventBoardsResponse = {
			event: "dlpc-sprint4",
			sports: ["run"],
			boards: [
				{
					id: 1,
					slug: "bang-nam",
					name: "Bảng Cá Nhân Nam",
					format: "individual",
					sex_filter: "M",
					goal_km: 72,
					goal_days: 12,
					is_goal_overridden: true,
					sort_order: 0,
					participant_count: 28,
				},
				{
					id: 2,
					slug: "bang-nu",
					name: "Bảng Cá Nhân Nữ",
					format: "individual",
					sex_filter: "F",
					goal_km: 55,
					goal_days: 10,
					is_goal_overridden: true,
					sort_order: 1,
					participant_count: 20,
				},
			],
		};

		const leaderboardSearches: string[] = [];
		server.use(
			http.get("*/api/events/:slug/boards", () =>
				HttpResponse.json(boardsPayload),
			),
			http.get("*/api/events/:slug/leaderboard", ({ request }) => {
				leaderboardSearches.push(new URL(request.url).search);
				const payload: IndividualLeaderboardResponse = {
					event: "dlpc-sprint4",
					type: "individual",
					version: 1,
					updated_at: NOW_SEC,
					rows: [
						{
							rank: 1,
							user_id: 1,
							display_name: "Lan Nguyễn",
							avatar_url: null,
							team_id: 1,
							team: "Đội Bình Minh",
							points_km: 62.0,
							total_km: 58.0,
							valid_days: 11,
							finished: true,
							status: "ok",
						},
					],
				};
				return HttpResponse.json(payload);
			}),
		);

		const boardView = renderMemberRouter("/events/dlpc-sprint4/board-direct");

		const nuBoardBtn = await screen.findByRole("button", {
			name: /Bảng Cá Nhân Nữ/i,
		});
		expect(
			screen.getByRole("button", { name: /Bảng Cá Nhân Nam/i }),
		).toHaveAttribute("aria-pressed", "true");

		await user.click(nuBoardBtn);

		await waitFor(() => {
			expect(boardView.router.state.location.search).toContain("board=bang-nu");
			expect(leaderboardSearches).toContain("?type=individual&board=bang-nu");
		});
		expect(nuBoardBtn).toHaveAttribute("aria-pressed", "true");
		expect(
			screen.getAllByText("55 km · 10 ngày").length,
		).toBeGreaterThanOrEqual(1);
	});
});
