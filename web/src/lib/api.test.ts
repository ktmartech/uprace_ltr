import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { createElement } from "react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { describe, expect, it, vi } from "vitest";
import { Layout } from "@/components/Layout";
import { copy } from "@/copy";
import {
	ApiError,
	changeEventTeam,
	eventKeys,
	fetchEventDetail,
	fetchEvents,
	fetchLeaderboard,
	fetchMe,
	fetchMyEventActivities,
	fetchMyEventProgress,
	fetchTeamDetail,
	giveConsent,
	joinEvent,
	leaveEvent,
	logout,
	onConsentRequired,
	patchMe,
} from "@/lib/api";
import { api, member, server } from "@/test/server";

const sampleEventSummary = {
	slug: "thang-12-2026",
	name: "Thử thách Tháng 12",
	category: "challenge" as const,
	status: "running" as const,
	start_at: 1_796_000_000,
	end_at: 1_798_592_000,
	registration_open_at: 1_795_900_000,
	grace_hours: 48,
	timezone: "Asia/Ho_Chi_Minh",
	has_teams: true,
	team_lock_at: 1_796_500_000,
	participant_count: 24,
	joined: true,
	my_team_id: 2,
	featured: true,
	sports: ["Run", "TrailRun"],
};

const sampleEventDetail = {
	...sampleEventSummary,
	description: "Giải chạy nội bộ CLB tháng 12",
	teams: [
		{
			id: 1,
			name: "Đội Sáng",
			captain_user_id: 1,
			captain_display_name: "Lan Nguyễn",
			member_count: 12,
		},
		{
			id: 2,
			name: "Đội Tối",
			captain_user_id: null,
			captain_display_name: null,
			member_count: 12,
		},
	],
	rules_readable:
		"Pace 4:00–12:00/km · Tối thiểu 1 km · Chủ nhật ×2 · Hoàn thành: 60 km trong 12 ngày",
	rules_summary: [
		{
			key: "pace",
			label: "Pace TB hợp lệ (Moving time)",
			value: "4:00–12:00/km",
		},
	],
	total_km_event: 540.25,
	valid_activities_count: 86,
	leaderboard_visibility: "members" as const,
};

describe("lib/api", () => {
	it("fetchMe returns null for guests (401) instead of throwing", async () => {
		await expect(fetchMe()).resolves.toBeNull();
	});

	it("fetchMe validates the response against the shared schema", async () => {
		api.me = { ...member };
		await expect(fetchMe()).resolves.toEqual(member);
	});

	it("fetchMe rejects responses that leak extra fields (strict schema)", async () => {
		server.use(
			http.get("*/api/me", () =>
				HttpResponse.json({ ...member, access_token: "leak" }),
			),
		);
		await expect(fetchMe()).rejects.toThrow();
	});

	it("patchMe normalizes input and validates the updated profile", async () => {
		let receivedBody: unknown = null;
		server.use(
			http.patch("*/api/me", async ({ request }) => {
				receivedBody = await request.json();
				return HttpResponse.json({
					...member,
					display_name: "Lan Trần",
					sex: "F",
				});
			}),
		);

		const res = await patchMe({ display_name: "  Lan   Trần  " });
		expect(receivedBody).toEqual({ display_name: "Lan Trần" });
		expect(res.display_name).toBe("Lan Trần");
	});

	it("maps the standard error envelope to ApiError with code and status", async () => {
		server.use(
			http.get("*/api/me", () =>
				HttpResponse.json(
					{
						error: { code: "FORBIDDEN", message: "User account is suspended" },
					},
					{ status: 403 },
				),
			),
		);
		const err = await fetchMe().catch((e: unknown) => e);
		expect(err).toBeInstanceOf(ApiError);
		expect(err).toMatchObject({
			status: 403,
			code: "FORBIDDEN",
			message: "User account is suspended",
		});
	});

	it("falls back to INTERNAL when the error body is not JSON", async () => {
		server.use(
			http.post(
				"*/api/me/consent",
				() => new HttpResponse("oops", { status: 502 }),
			),
		);
		const err = await giveConsent().catch((e: unknown) => e);
		expect(err).toMatchObject({ status: 502, code: "INTERNAL" });
	});

	it("logout resolves on 204", async () => {
		await expect(logout()).resolves.toBeUndefined();
	});

	it("notifies onConsentRequired subscribers only on 403 CONSENT_REQUIRED and supports unsubscribe", async () => {
		const listener = vi.fn();
		const throwingListener = vi.fn(() => {
			throw new Error("listener boom");
		});
		const unsub = onConsentRequired(listener);
		const unsubThrow = onConsentRequired(throwingListener);

		server.use(
			http.get("*/api/events", () =>
				HttpResponse.json(
					{
						error: {
							code: "CONSENT_REQUIRED",
							message: "Data sharing consent required",
						},
					},
					{ status: 403 },
				),
			),
		);

		const err = await fetchEvents().catch((e: unknown) => e);
		expect(err).toMatchObject({ status: 403, code: "CONSENT_REQUIRED" });
		expect(listener).toHaveBeenCalledTimes(1);
		expect(throwingListener).toHaveBeenCalledTimes(1);

		// 403 FORBIDDEN must not trigger consent listeners
		server.use(
			http.get("*/api/events", () =>
				HttpResponse.json(
					{ error: { code: "FORBIDDEN", message: "Forbidden" } },
					{ status: 403 },
				),
			),
		);
		await expect(fetchEvents()).rejects.toMatchObject({
			status: 403,
			code: "FORBIDDEN",
		});
		expect(listener).toHaveBeenCalledTimes(1);

		unsub();
		unsubThrow();

		server.use(
			http.get("*/api/events", () =>
				HttpResponse.json(
					{
						error: {
							code: "CONSENT_REQUIRED",
							message: "Data sharing consent required",
						},
					},
					{ status: 403 },
				),
			),
		);
		await expect(fetchEvents()).rejects.toMatchObject({
			code: "CONSENT_REQUIRED",
		});
		expect(listener).toHaveBeenCalledTimes(1);
	});

	it("[BR-25] automatically re-opens ConsentDialog in Layout when any API call returns 403 CONSENT_REQUIRED", async () => {
		const user = userEvent.setup();
		api.me = { ...member, consent_at: null };
		server.use(
			http.get("*/api/events", () =>
				HttpResponse.json(
					{
						error: {
							code: "CONSENT_REQUIRED",
							message: "Consent required",
						},
					},
					{ status: 403 },
				),
			),
		);

		const qc = new QueryClient({
			defaultOptions: { queries: { retry: false } },
		});
		const router = createMemoryRouter(
			[
				{
					element: createElement(Layout),
					children: [
						{
							path: "/events",
							element: createElement("div", null, "events-view"),
						},
					],
				},
			],
			{ initialEntries: ["/events"] },
		);

		render(
			createElement(
				QueryClientProvider,
				{ client: qc },
				createElement(RouterProvider, { router }),
			),
		);

		// Auto-opened on initial load -> dismiss with "Để sau"
		expect(await screen.findByRole("dialog")).toBeInTheDocument();
		await user.click(screen.getByRole("button", { name: copy.consent.later }));
		await waitFor(() => {
			expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
		});

		// Any subsequent API returning 403 CONSENT_REQUIRED re-opens ConsentDialog automatically
		await expect(fetchEvents()).rejects.toMatchObject({
			status: 403,
			code: "CONSENT_REQUIRED",
		});
		expect(await screen.findByRole("dialog")).toBeInTheDocument();
	});

	it("[BR-27] fetches events list & detail and rejects leaked internal fields", async () => {
		server.use(
			http.get("*/api/events", () =>
				HttpResponse.json({ events: [sampleEventSummary] }),
			),
			http.get("*/api/events/thang-12-2026", () =>
				HttpResponse.json(sampleEventDetail),
			),
		);

		const list = await fetchEvents();
		expect(list.events).toHaveLength(1);
		expect(list.events[0]?.slug).toBe("thang-12-2026");

		const detail = await fetchEventDetail("thang-12-2026");
		expect(detail.total_km_event).toBe(540.25);

		// Leaked rules_json must be rejected by strict schema
		server.use(
			http.get("*/api/events/thang-12-2026", () =>
				HttpResponse.json({ ...sampleEventDetail, rules_json: "{}" }),
			),
		);
		await expect(fetchEventDetail("thang-12-2026")).rejects.toThrow();
	});

	it("[BR-01] [BR-19] sends joinEvent, leaveEvent, and changeEventTeam requests and maps conflict/blocked errors", async () => {
		const seenRequests: { method: string; path: string; body: unknown }[] = [];

		server.use(
			http.post("*/api/events/:slug/join", async ({ request, params }) => {
				const raw = await request.text();
				const parsed = raw ? (JSON.parse(raw) as { team_id?: number }) : {};
				seenRequests.push({
					method: request.method,
					path: new URL(request.url).pathname,
					body: parsed,
				});
				return HttpResponse.json({
					joined: true,
					event: String(params.slug),
					team_id: parsed.team_id ?? null,
					joined_at: 1_796_000_100,
				});
			}),
			http.post("*/api/events/:slug/leave", ({ params }) =>
				HttpResponse.json({ joined: false, event: String(params.slug) }),
			),
			http.put("*/api/events/:slug/team", async ({ request, params }) => {
				const parsed = (await request.json()) as { team_id: number };
				seenRequests.push({
					method: request.method,
					path: new URL(request.url).pathname,
					body: parsed,
				});
				return HttpResponse.json({
					joined: true,
					event: String(params.slug),
					team_id: parsed.team_id,
				});
			}),
		);

		const joinedWithTeam = await joinEvent("thang-12-2026", { team_id: 2 });
		expect(joinedWithTeam).toEqual({
			joined: true,
			event: "thang-12-2026",
			team_id: 2,
			joined_at: 1_796_000_100,
		});

		const joinedSolo = await joinEvent("thang-12-2026");
		expect(joinedSolo.team_id).toBeNull();

		const changed = await changeEventTeam("thang-12-2026", { team_id: 1 });
		expect(changed).toEqual({
			joined: true,
			event: "thang-12-2026",
			team_id: 1,
		});

		const left = await leaveEvent("thang-12-2026");
		expect(left).toEqual({ joined: false, event: "thang-12-2026" });

		expect(seenRequests).toEqual([
			{
				method: "POST",
				path: "/api/events/thang-12-2026/join",
				body: { team_id: 2 },
			},
			{
				method: "POST",
				path: "/api/events/thang-12-2026/join",
				body: {},
			},
			{
				method: "PUT",
				path: "/api/events/thang-12-2026/team",
				body: { team_id: 1 },
			},
		]);

		server.use(
			http.put("*/api/events/:slug/team", () =>
				HttpResponse.json(
					{ error: { code: "TEAM_LOCKED", message: "Team locked" } },
					{ status: 409 },
				),
			),
		);
		await expect(
			changeEventTeam("thang-12-2026", { team_id: 2 }),
		).rejects.toMatchObject({
			status: 409,
			code: "TEAM_LOCKED",
		});
	});

	it("[BR-12] [BR-13] [BR-27] fetches individual, team, daily leaderboards & teamDetail with strict projection validation", async () => {
		const requestedUrls: string[] = [];

		server.use(
			http.get("*/api/events/:slug/leaderboard", ({ request, params }) => {
				const url = new URL(request.url);
				requestedUrls.push(`${url.pathname}${url.search}`);
				const type = url.searchParams.get("type") ?? "individual";

				if (type === "team") {
					return HttpResponse.json({
						event: String(params.slug),
						type: "team",
						sort: url.searchParams.get("sort") ?? "total",
						version: 4,
						updated_at: 1_796_010_000,
						rows: [
							{
								rank: 1,
								team_id: 1,
								name: "Đội Sáng",
								member_count: 5,
								active_member_count: 4,
								points_km: 120.5,
								total_km: 110.5,
								avg_points_km: 24.1,
							},
						],
					});
				}

				if (type === "daily") {
					return HttpResponse.json({
						event: String(params.slug),
						type: "daily",
						date: url.searchParams.get("date") ?? "2026-12-02",
						version: 4,
						updated_at: 1_796_010_000,
						rows: [
							{
								rank: 1,
								user_id: 1,
								display_name: "Lan Nguyễn",
								avatar_url: null,
								team_id: 1,
								team: "Đội Sáng",
								points_km: 15.2,
								total_km: 15.2,
								activities_count: 1,
							},
						],
					});
				}

				return HttpResponse.json({
					event: String(params.slug),
					type: "individual",
					version: 4,
					updated_at: 1_796_010_000,
					rows: [
						{
							rank: 1,
							user_id: 1,
							display_name: "Lan Nguyễn",
							avatar_url: null,
							team_id: 1,
							team: "Đội Sáng",
							points_km: 88.4,
							total_km: 80.2,
							valid_days: 10,
							finished: true,
							status: "ok",
						},
					],
				});
			}),
			http.get("*/api/events/:slug/teams/:id", ({ params }) =>
				HttpResponse.json({
					event: String(params.slug),
					team: {
						id: Number(params.id),
						name: "Đội Sáng",
						captain_user_id: 1,
						captain_display_name: "Lan Nguyễn",
						member_count: 5,
						active_member_count: 4,
						points_km: 120.5,
						total_km: 110.5,
						avg_points_km: 24.1,
					},
					members: [
						{
							user_id: 1,
							display_name: "Lan Nguyễn",
							avatar_url: null,
							is_captain: true,
							points_km: 88.4,
							total_km: 80.2,
							valid_days: 10,
							finished: true,
							status: "ok",
						},
					],
				}),
			),
		);

		const ind = await fetchLeaderboard("thang-12-2026", {
			type: "individual",
			sex: "F",
			team: 1,
			q: "  Lan  ",
		});
		expect(ind.type).toBe("individual");

		const team = await fetchLeaderboard("thang-12-2026", {
			type: "team",
			sort: "avg",
		});
		expect(team.type).toBe("team");

		const daily = await fetchLeaderboard("thang-12-2026", {
			type: "daily",
			date: "2026-12-02",
		});
		expect(daily.type).toBe("daily");

		const teamDetail = await fetchTeamDetail("thang-12-2026", 1);
		expect(teamDetail.team.name).toBe("Đội Sáng");

		expect(requestedUrls).toEqual([
			"/api/events/thang-12-2026/leaderboard?type=individual&sex=F&team=1&q=Lan",
			"/api/events/thang-12-2026/leaderboard?type=team&sort=avg",
			"/api/events/thang-12-2026/leaderboard?type=daily&date=2026-12-02",
		]);

		// Rejects leaked sensitive field `sex` in public leaderboard row
		server.use(
			http.get("*/api/events/:slug/leaderboard", ({ params }) =>
				HttpResponse.json({
					event: String(params.slug),
					type: "individual",
					version: 5,
					updated_at: 1_796_010_000,
					rows: [
						{
							rank: 1,
							user_id: 1,
							display_name: "Lan Nguyễn",
							avatar_url: null,
							team_id: 1,
							team: "Đội Sáng",
							points_km: 88.4,
							total_km: 80.2,
							valid_days: 10,
							finished: true,
							status: "ok",
							sex: "F",
						},
					],
				}),
			),
		);
		await expect(fetchLeaderboard("thang-12-2026")).rejects.toThrow();
	});

	it("[BR-26] fetches my event progress & paginated activities and rejects admin-only risk_score", async () => {
		const activityUrls: string[] = [];

		server.use(
			http.get("*/api/events/:slug/me", () =>
				HttpResponse.json({
					joined: true,
					team_id: 1,
					team_name: "Đội Sáng",
					points_km: 64.5,
					total_km: 60.0,
					strava_km: 62.5,
					valid_days: 12,
					valid_activities: 12,
					review_activities: 0,
					target_km: 60,
					target_days: 12,
					km_basis: "points_km",
					rank: 2,
					finished: true,
					blocked: null,
					backfill_status: "done",
					daily: [{ date: "2026-12-02", points_km: 10.5 }],
				}),
			),
			http.get("*/api/events/:slug/me/activities", ({ request }) => {
				const url = new URL(request.url);
				activityUrls.push(`${url.pathname}${url.search}`);
				return HttpResponse.json({
					items: [
						{
							id: 101,
							sport_type: "Run",
							start_time: 1_796_005_000,
							local_date: "2026-12-02",
							distance_km: 10.5,
							counted_km: 10.5,
							moving_time_s: 3150,
							pace_s_per_km: 300,
							device_name: "Garmin Forerunner 265",
							is_private: false,
							auto_status: "valid",
							final_status: "valid",
							reasons: [],
							override_reason: null,
							points_km: 10.5,
							multiplier: 1,
							strava_url: "https://www.strava.com/activities/987654321",
						},
					],
					next_cursor: "cursor_next",
				});
			}),
		);

		const progress = await fetchMyEventProgress("thang-12-2026");
		expect(progress.joined).toBe(true);
		if (progress.joined) {
			expect(progress.daily).toHaveLength(1);
		}

		const page1 = await fetchMyEventActivities("thang-12-2026");
		expect(page1.items).toHaveLength(1);
		expect(page1.next_cursor).toBe("cursor_next");

		await fetchMyEventActivities("thang-12-2026", {
			cursor: "cursor_next",
			limit: 15,
		});
		expect(activityUrls).toEqual([
			"/api/events/thang-12-2026/me/activities",
			"/api/events/thang-12-2026/me/activities?cursor=cursor_next&limit=15",
		]);

		// Rejects leaked admin-only risk_score
		server.use(
			http.get("*/api/events/:slug/me/activities", () =>
				HttpResponse.json({
					items: [
						{
							id: 101,
							sport_type: "Run",
							start_time: 1_796_005_000,
							local_date: "2026-12-02",
							distance_km: 10.5,
							moving_time_s: 3150,
							pace_s_per_km: 300,
							device_name: null,
							is_private: false,
							auto_status: "valid",
							final_status: "valid",
							reasons: [],
							override_reason: null,
							points_km: 10.5,
							multiplier: 1,
							strava_url: "https://www.strava.com/activities/987654321",
							risk_score: 80,
						},
					],
					next_cursor: null,
				}),
			),
		);
		await expect(fetchMyEventActivities("thang-12-2026")).rejects.toThrow();
	});

	it("produces deterministic TanStack Query keys via eventKeys", () => {
		expect(eventKeys.all).toEqual(["events"]);
		expect(eventKeys.list()).toEqual(["events", "list"]);
		expect(eventKeys.detail("ev-1")).toEqual(["events", "detail", "ev-1"]);

		// Unfiltered individual keys normalize identically
		expect(eventKeys.leaderboard("ev-1")).toEqual([
			"events",
			"leaderboard",
			"ev-1",
			{ type: "individual" },
		]);
		expect(
			eventKeys.leaderboard("ev-1", { type: "individual", q: "  " }),
		).toEqual(eventKeys.leaderboardSnapshot("ev-1", "individual"));

		// Team keys normalize default sort = "total"
		expect(eventKeys.leaderboard("ev-1", { type: "team" })).toEqual(
			eventKeys.leaderboard("ev-1", { type: "team", sort: "total" }),
		);
		expect(eventKeys.leaderboardSnapshot("ev-1", "team", "avg")).toEqual(
			eventKeys.leaderboard("ev-1", { type: "team", sort: "avg" }),
		);

		// Daily snapshot key
		expect(
			eventKeys.leaderboardSnapshot("ev-1", "daily", "2026-12-02"),
		).toEqual(
			eventKeys.leaderboard("ev-1", { type: "daily", date: "2026-12-02" }),
		);

		expect(eventKeys.teamDetail("ev-1", 7)).toEqual([
			"events",
			"teamDetail",
			"ev-1",
			7,
		]);
		expect(eventKeys.myProgress("ev-1")).toEqual([
			"events",
			"myProgress",
			"ev-1",
		]);
		expect(eventKeys.myActivities("ev-1")).toEqual(
			eventKeys.myActivities("ev-1", undefined),
		);
		expect(eventKeys.myActivities("ev-1", "c1")).toEqual([
			"events",
			"myActivities",
			"ev-1",
			"c1",
		]);
	});
});
