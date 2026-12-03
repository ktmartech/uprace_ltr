import type { ActivityLogResponse } from "@shared/activities";
import type {
	AdminEventsListResponse,
	AdminHealthResponse,
} from "@shared/admin";
import type { EventDetail, EventsListResponse } from "@shared/events";
import type {
	EventBoardsResponse,
	IndividualLeaderboardResponse,
	TeamDetailResponse,
} from "@shared/leaderboard";
import type { MeResponse, MyActivitiesResponse, MyProgress } from "@shared/me";
import type { EventStatsResponse } from "@shared/stats";
import { HttpResponse, http } from "msw";
import { setupServer } from "msw/node";

/** Trạng thái API giả lập (mỗi test tự đặt). `null` = khách (401). */
interface ApiState {
	me: MeResponse | null;
	consentStatus: number;
	calls: { method: string; path: string }[];
}

export const api: ApiState = { me: null, consentStatus: 200, calls: [] };

export function resetApi() {
	api.me = null;
	api.consentStatus = 200;
	api.calls = [];
}

export const member: MeResponse = {
	id: 1,
	display_name: "Lan Nguyễn",
	avatar_url: "https://dgalywyr863hv.cloudfront.net/pictures/a.jpg",
	sex: "F",
	role: "member",
	scope_ok: true,
	consent_at: null,
};

const unauthenticated = () =>
	HttpResponse.json(
		{ error: { code: "UNAUTHENTICATED", message: "Authentication required" } },
		{ status: 401 },
	);

const consentRequired = () =>
	HttpResponse.json(
		{ error: { code: "CONSENT_REQUIRED", message: "Consent required" } },
		{ status: 403 },
	);

const record = (request: Request) => {
	api.calls.push({
		method: request.method,
		path: new URL(request.url).pathname,
	});
};

function makeDefaultEventDetail(slug: string): EventDetail {
	return {
		slug,
		name: "Giải Chạy Nội Bộ CLB",
		category: "challenge",
		status: "running",
		start_at: 1_795_000_000,
		end_at: 1_797_000_000,
		registration_open_at: 1_794_500_000,
		grace_hours: 72,
		timezone: "Asia/Ho_Chi_Minh",
		has_teams: true,
		team_lock_at: 1_795_500_000,
		participant_count: 12,
		joined: false,
		my_team_id: null,
		sports: ["run"],
		description: "Giải chạy bộ nội bộ CLB.",
		teams: [
			{
				id: 42,
				name: "Đội Tiên Phong",
				captain_user_id: 1,
				captain_display_name: "Lan Nguyễn",
				member_count: 4,
			},
		],
		rules_summary: [],
		rules_readable: "Tối thiểu 3 km/hoạt động.",
		leaderboard_visibility: "members",
		total_km_event: 120,
		valid_activities_count: 24,
	};
}

export const server = setupServer(
	// Mặc định không có bản xem trước → trang khách dùng hộp đăng nhập dự phòng (docs/24 §5.1).
	http.get("*/api/public/events/:slug/preview", () =>
		HttpResponse.json(
			{ error: { code: "NOT_FOUND", message: "Event not found" } },
			{ status: 404 },
		),
	),
	http.get("*/api/me", ({ request }) => {
		record(request);
		return api.me ? HttpResponse.json(api.me) : unauthenticated();
	}),
	http.post("*/api/me/consent", ({ request }) => {
		record(request);
		if (!api.me) return unauthenticated();
		if (api.consentStatus !== 200) {
			return HttpResponse.json(
				{ error: { code: "INTERNAL", message: "boom" } },
				{ status: api.consentStatus },
			);
		}
		api.me = { ...api.me, consent_at: api.me.consent_at ?? 1_796_000_000 };
		return HttpResponse.json(api.me);
	}),
	http.post("*/auth/logout", ({ request }) => {
		record(request);
		api.me = null;
		return new HttpResponse(null, { status: 204 });
	}),
	http.get("*/api/admin/health", ({ request }) => {
		record(request);
		if (!api.me) return unauthenticated();
		if (api.me.role !== "admin") {
			return HttpResponse.json(
				{ error: { code: "FORBIDDEN", message: "Admin access required" } },
				{ status: 403 },
			);
		}
		const body: AdminHealthResponse = {
			ok: true,
			checked_at: 1_796_000_000,
			webhooks: { pending: 0, failed: 0, oldest_pending_at: null },
			backfills: { incomplete: 0, failed: 0 },
			strava_rate_limit: null,
			reauth_required_users: 0,
			crons: [],
			ops: { events_awaiting_finalize: 0, open_suspects: 0, open_appeals: 0 },
		};
		return HttpResponse.json(body);
	}),
	http.get("*/api/admin/events", ({ request }) => {
		record(request);
		if (!api.me) return unauthenticated();
		if (api.me.role !== "admin") {
			return HttpResponse.json(
				{ error: { code: "FORBIDDEN", message: "Admin access required" } },
				{ status: 403 },
			);
		}
		const body: AdminEventsListResponse = {
			events: [],
			tab_counts: {
				all: 0,
				running: 0,
				upcoming: 0,
				grace: 0,
				ended: 0,
				draft: 0,
				blocked: 0,
			},
			pending_badge_total: 0,
		};
		return HttpResponse.json(body);
	}),
	http.get("*/api/events/:slug/stats", ({ request }) => {
		record(request);
		if (!api.me) return unauthenticated();
		if (api.me.consent_at === null) return consentRequired();
		const body: EventStatsResponse = {
			activities: 0,
			valid_activities: 0,
			valid_rate: 0,
			km_14d: [],
		};
		return HttpResponse.json(body);
	}),
	http.get("*/api/events", ({ request }) => {
		record(request);
		if (!api.me) return unauthenticated();
		if (api.me.consent_at === null) return consentRequired();
		const body: EventsListResponse = { events: [] };
		return HttpResponse.json(body);
	}),
	http.get("*/api/events/:slug/boards", ({ request, params }) => {
		record(request);
		if (!api.me) return unauthenticated();
		if (api.me.consent_at === null) return consentRequired();
		const body: EventBoardsResponse = {
			event: String(params.slug),
			sports: ["run"],
			boards: [
				{
					id: 1,
					slug: "bang-chung",
					name: "Bảng chung",
					format: "open",
					sex_filter: "all",
					goal_km: 60,
					goal_days: 12,
					is_goal_overridden: false,
					sort_order: 0,
					participant_count: 12,
				},
			],
		};
		return HttpResponse.json(body);
	}),
	http.get("*/api/events/:slug/activities", ({ request, params }) => {
		record(request);
		if (!api.me) return unauthenticated();
		if (api.me.consent_at === null) return consentRequired();
		const body: ActivityLogResponse = {
			event: String(params.slug),
			visibility: "summary",
			tier: api.me.role === "admin" ? "admin" : "member",
			items: [],
			next_cursor: null,
		};
		return HttpResponse.json(body);
	}),
	http.get("*/api/events/:slug/leaderboard", ({ request, params }) => {
		record(request);
		if (!api.me) return unauthenticated();
		if (api.me.consent_at === null) return consentRequired();
		const body: IndividualLeaderboardResponse = {
			event: String(params.slug),
			type: "individual",
			visibility: "members",
			version: 1,
			updated_at: 1_796_000_000,
			total_km_event: 120,
			rows: [],
		};
		return HttpResponse.json(body);
	}),
	http.get("*/api/events/:slug/teams/:id", ({ request, params }) => {
		record(request);
		if (!api.me) return unauthenticated();
		if (api.me.consent_at === null) return consentRequired();
		const teamId = Number(params.id) || 42;
		const body: TeamDetailResponse = {
			event: String(params.slug),
			team: {
				id: teamId,
				name: "Đội Tiên Phong",
				captain_user_id: 1,
				captain_display_name: "Lan Nguyễn",
				member_count: 1,
				active_member_count: 1,
				points_km: 12,
				total_km: 12,
				avg_points_km: 12,
			},
			members: [],
		};
		return HttpResponse.json(body);
	}),
	http.get("*/api/events/:slug/me/activities", ({ request }) => {
		record(request);
		if (!api.me) return unauthenticated();
		if (api.me.consent_at === null) return consentRequired();
		const body: MyActivitiesResponse = { items: [], next_cursor: null };
		return HttpResponse.json(body);
	}),
	http.get("*/api/events/:slug/me", ({ request }) => {
		record(request);
		if (!api.me) return unauthenticated();
		if (api.me.consent_at === null) return consentRequired();
		const body: MyProgress = { joined: false, blocked: null };
		return HttpResponse.json(body);
	}),
	http.get("*/api/events/:slug", ({ request, params }) => {
		record(request);
		if (!api.me) return unauthenticated();
		if (api.me.consent_at === null) return consentRequired();
		return HttpResponse.json(makeDefaultEventDetail(String(params.slug)));
	}),
);
