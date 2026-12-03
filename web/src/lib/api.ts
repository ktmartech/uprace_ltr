import type {
	ActivityAdminDetail,
	ActivityDetailResponse,
	ActivityLogAdminRow,
	ActivityLogMemberRow,
	ActivityLogQuery,
	ActivityLogResponse,
	ActivityLogRow,
	ActivityMemberDetail,
	ActivityOwnerDetail,
	ActivitySplitItem,
	ActivityStreamsResponse,
	StreamKmPoint,
	StreamSvgPoint,
} from "@shared/activities";
import type {
	ChangeTeamRequest,
	EventDetail,
	EventStatus,
	EventSummary,
	EventsListResponse,
	EventTeamSummary,
	JoinEventRequest,
	RuleSummaryItem,
} from "@shared/events";
import type {
	DailyLeaderboardResponse,
	DailyRow,
	EventBoardsResponse,
	IndividualLeaderboardResponse,
	IndividualRow,
	LeaderboardQuery,
	LeaderboardResponse,
	LeaderboardSort,
	LeaderboardType,
	PublicEventBoard,
	TeamDetailResponse,
	TeamDetailSummary,
	TeamLeaderboardResponse,
	TeamMemberRow,
	TeamRow,
} from "@shared/leaderboard";
import type {
	AppealCreatedResponse,
	AppealCreateRequest,
	MeResponse,
	MyActivitiesQuery,
	MyActivitiesResponse,
	MyActivityRow,
	MyBlockItem,
	MyProgress,
	PatchMeRequest,
	ResyncResponse,
} from "@shared/me";
import type { EventPreview } from "@shared/members";
import type { EventStatsResponse } from "@shared/stats";

export type {
	ActivityAdminDetail,
	ActivityDetailResponse,
	ActivityLogAdminRow,
	ActivityLogMemberRow,
	ActivityLogQuery,
	ActivityLogResponse,
	ActivityLogRow,
	ActivityMemberDetail,
	ActivityOwnerDetail,
	ActivitySplitItem,
	ActivityStreamsResponse,
	AppealCreatedResponse,
	AppealCreateRequest,
	ChangeTeamRequest,
	DailyLeaderboardResponse,
	DailyRow,
	EventBoardsResponse,
	EventDetail,
	EventStatsResponse,
	EventStatus,
	EventSummary,
	EventsListResponse,
	EventTeamSummary,
	IndividualLeaderboardResponse,
	IndividualRow,
	JoinEventRequest,
	LeaderboardQuery,
	LeaderboardResponse,
	LeaderboardSort,
	LeaderboardType,
	MeResponse,
	MyActivitiesQuery,
	MyActivitiesResponse,
	MyActivityRow,
	MyBlockItem,
	MyProgress,
	PatchMeRequest,
	PublicEventBoard,
	ResyncResponse,
	RuleSummaryItem,
	StreamKmPoint,
	StreamSvgPoint,
	TeamDetailResponse,
	TeamDetailSummary,
	TeamLeaderboardResponse,
	TeamMemberRow,
	TeamRow,
};

export interface JoinEventResponse {
	joined: true;
	event: string;
	team_id: number | null;
	joined_at: number;
}

export interface LeaveEventResponse {
	joined: false;
	event: string;
}

export interface ChangeTeamResponse {
	joined: true;
	event: string;
	team_id: number;
}

export type ConsentRequiredListener = () => void;

const consentRequiredListeners = new Set<ConsentRequiredListener>();

/**
 * Đăng ký listener khi bất kỳ API nào trả `403 CONSENT_REQUIRED` (T3.11c, docs/19).
 * Trả về hàm huỷ đăng ký để gọi trong cleanup của `useEffect`.
 */
export function onConsentRequired(
	listener: ConsentRequiredListener,
): () => void {
	consentRequiredListeners.add(listener);
	return () => {
		consentRequiredListeners.delete(listener);
	};
}

function notifyConsentRequired(): void {
	for (const listener of consentRequiredListeners) {
		try {
			listener();
		} catch {
			// Cô lập lỗi của listener để không nuốt ApiError trả về cho caller.
		}
	}
}

/** Lỗi API theo khung chuẩn `{ error: { code, message } }` (rule 06). */
export class ApiError extends Error {
	readonly status: number;
	readonly code: string;

	constructor(status: number, code: string, message: string) {
		super(message);
		this.name = "ApiError";
		this.status = status;
		this.code = code;
	}
}

async function parseMePayload(payload: unknown): Promise<MeResponse> {
	const { meResponseSchema } = await import("@shared/me");
	return meResponseSchema.parse(payload);
}

async function throwResponseError(res: Response): Promise<never> {
	let code = "INTERNAL";
	let message = `Request failed with status ${res.status}`;
	try {
		const body: unknown = await res.json();
		const { errorResponseSchema } = await import("@shared/errors");
		const parsed = errorResponseSchema.safeParse(body);
		if (parsed.success) {
			code = parsed.data.error.code;
			message = parsed.data.error.message;
		} else if (
			typeof body === "object" &&
			body !== null &&
			"error" in body &&
			typeof body.error === "object" &&
			body.error !== null &&
			"code" in body.error &&
			typeof body.error.code === "string" &&
			"message" in body.error &&
			typeof body.error.message === "string"
		) {
			code = body.error.code;
			message = body.error.message;
		}
	} catch {
		// body không phải JSON — giữ thông báo mặc định
	}
	if (res.status === 403 && code === "CONSENT_REQUIRED") {
		notifyConsentRequired();
	}
	throw new ApiError(res.status, code, message);
}

async function request(
	path: string,
	init: RequestInit = {},
): Promise<Response> {
	// URL tuyệt đối theo origin hiện tại (cùng origin với Worker; fetch của Node/jsdom không nhận path tương đối).
	const res = await fetch(new URL(path, window.location.origin), {
		credentials: "same-origin",
		...init,
		headers: { Accept: "application/json", ...init.headers },
	});
	if (res.ok) return res;
	return throwResponseError(res);
}

export interface NormalizedLeaderboardKeyParams {
	readonly type: LeaderboardType;
	readonly board?: string;
	readonly sex?: "M" | "F";
	readonly team?: number;
	readonly q?: string;
	readonly sort?: LeaderboardSort;
	readonly date?: string;
}

export type LeaderboardSnapshotExtra =
	| LeaderboardSort
	| string
	| {
			readonly board?: string;
			readonly sort?: LeaderboardSort;
			readonly date?: string;
			readonly sex?: "M" | "F";
			readonly team?: number;
			readonly q?: string;
	  };

function normalizeLeaderboardKeyParams(
	params?: Partial<LeaderboardQuery>,
): NormalizedLeaderboardKeyParams {
	const type: LeaderboardType = params?.type ?? "individual";
	const qTrimmed = params?.q?.normalize("NFC").trim();
	const q = qTrimmed && qTrimmed.length > 0 ? qTrimmed : undefined;
	const boardTrimmed = params?.board?.trim();
	const board =
		boardTrimmed && boardTrimmed.length > 0 ? boardTrimmed : undefined;

	if (type === "team") {
		const sort: LeaderboardSort = params?.sort ?? "total";
		return {
			type: "team",
			sort,
			...(board !== undefined ? { board } : {}),
		};
	}

	if (type === "daily") {
		return {
			type: "daily",
			...(board !== undefined ? { board } : {}),
			...(params?.date ? { date: params.date } : {}),
			...(params?.sex ? { sex: params.sex } : {}),
			...(params?.team !== undefined ? { team: params.team } : {}),
			...(q !== undefined ? { q } : {}),
		};
	}

	return {
		type: "individual",
		...(board !== undefined ? { board } : {}),
		...(params?.sex ? { sex: params.sex } : {}),
		...(params?.team !== undefined ? { team: params.team } : {}),
		...(q !== undefined ? { q } : {}),
	};
}

/**
 * Query key factory tất định cho TanStack Query (T3.11c, mở rộng T4.4/T4.10/T4.11).
 * Đặt ở tầng thuần dữ liệu (không import zod) để dùng chung giữa page chunks và `useLeaderboardLive`.
 */
export const eventKeys = {
	all: ["events"] as const,
	list: () => ["events", "list"] as const,
	detail: (slug: string) => ["events", "detail", slug] as const,
	stats: (slug: string) => ["events", "stats", slug] as const,
	boards: (slug: string) => ["events", "boards", slug] as const,
	leaderboards: (slug: string) => ["events", "leaderboard", slug] as const,
	leaderboard: (slug: string, params?: Partial<LeaderboardQuery>) =>
		[
			"events",
			"leaderboard",
			slug,
			normalizeLeaderboardKeyParams(params),
		] as const,
	leaderboardSnapshot: (
		slug: string,
		type: LeaderboardType = "individual",
		extra?: LeaderboardSnapshotExtra,
	) => {
		if (typeof extra === "string") {
			if (type === "team" && (extra === "total" || extra === "avg")) {
				return eventKeys.leaderboard(slug, { type: "team", sort: extra });
			}
			if (type === "daily") {
				return eventKeys.leaderboard(slug, { type: "daily", date: extra });
			}
			return eventKeys.leaderboard(slug, { type });
		}
		return eventKeys.leaderboard(slug, { type, ...extra });
	},
	teamDetail: (slug: string, teamId: number) =>
		["events", "teamDetail", slug, teamId] as const,
	myProgress: (slug: string) => ["events", "myProgress", slug] as const,
	myActivities: (
		slug: string,
		cursor?: string | null | { cursor?: string; limit?: number },
	) => {
		if (cursor && typeof cursor === "object") {
			const normalizedCursor =
				cursor.cursor && cursor.cursor.length > 0 ? cursor.cursor : null;
			if (cursor.limit !== undefined) {
				return [
					"events",
					"myActivities",
					slug,
					{ cursor: normalizedCursor, limit: cursor.limit },
				] as const;
			}
			return ["events", "myActivities", slug, normalizedCursor] as const;
		}
		const normalized =
			typeof cursor === "string" && cursor.length > 0 ? cursor : null;
		return ["events", "myActivities", slug, normalized] as const;
	},
	clubActivities: (slug: string, params?: Partial<ActivityLogQuery>) =>
		["events", "clubActivities", slug, params ?? {}] as const,
} as const;

export const activityKeys = {
	all: ["activities"] as const,
	detail: (id: number, event?: string | null) =>
		["activities", "detail", id, event ?? null] as const,
	streams: (id: number) => ["activities", "streams", id] as const,
} as const;

/**
 * `GET /api/me`. Khách (401) → `null` ngay lập tức (không nạp chunk zod trên trang khách `/`).
 */
export async function fetchMe(): Promise<MeResponse | null> {
	const res = await fetch(new URL("/api/me", window.location.origin), {
		credentials: "same-origin",
		headers: { Accept: "application/json" },
	});
	if (res.status === 401) return null;
	if (!res.ok) return throwResponseError(res);
	return parseMePayload(await res.json());
}

export async function giveConsent(): Promise<MeResponse> {
	const res = await request("/api/me/consent", { method: "POST" });
	return parseMePayload(await res.json());
}

export async function patchMe(body: PatchMeRequest): Promise<MeResponse> {
	const { meResponseSchema, patchMeSchema } = await import("@shared/me");
	const payload = patchMeSchema.parse(body);
	const res = await request("/api/me", {
		method: "PATCH",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify(payload),
	});
	return meResponseSchema.parse(await res.json());
}

export async function logout(): Promise<void> {
	await request("/auth/logout", { method: "POST" });
}

export async function fetchEvents(): Promise<EventsListResponse> {
	const res = await request("/api/events");
	const { eventsListResponseSchema } = await import("@shared/events");
	return eventsListResponseSchema.parse(await res.json());
}

export async function fetchEventDetail(slug: string): Promise<EventDetail> {
	const res = await request(`/api/events/${encodeURIComponent(slug)}`);
	const { eventDetailSchema } = await import("@shared/events");
	return eventDetailSchema.parse(await res.json());
}

export async function joinEvent(
	slug: string,
	body?: JoinEventRequest,
): Promise<JoinEventResponse> {
	let init: RequestInit = { method: "POST" };
	if (body !== undefined) {
		const { joinEventSchema } = await import("@shared/events");
		const payload = joinEventSchema.parse(body);
		init = {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify(payload),
		};
	}
	const res = await request(
		`/api/events/${encodeURIComponent(slug)}/join`,
		init,
	);
	const rawText = await res.text();
	if (rawText.trim().length === 0) {
		return {
			joined: true,
			event: slug,
			team_id: body?.team_id ?? null,
			joined_at: Math.floor(Date.now() / 1000),
		};
	}
	return JSON.parse(rawText) as JoinEventResponse;
}

export async function leaveEvent(slug: string): Promise<LeaveEventResponse> {
	const res = await request(`/api/events/${encodeURIComponent(slug)}/leave`, {
		method: "POST",
	});
	const rawText = await res.text();
	if (rawText.trim().length === 0) {
		return { joined: false, event: slug };
	}
	return JSON.parse(rawText) as LeaveEventResponse;
}

export async function changeEventTeam(
	slug: string,
	body: ChangeTeamRequest,
): Promise<ChangeTeamResponse> {
	const { changeTeamSchema } = await import("@shared/events");
	const payload = changeTeamSchema.parse(body);
	const res = await request(`/api/events/${encodeURIComponent(slug)}/team`, {
		method: "PUT",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify(payload),
	});
	const rawText = await res.text();
	if (rawText.trim().length === 0) {
		return { joined: true, event: slug, team_id: payload.team_id };
	}
	return JSON.parse(rawText) as ChangeTeamResponse;
}

export async function fetchLeaderboard(
	slug: string,
	params?: Partial<LeaderboardQuery>,
): Promise<LeaderboardResponse> {
	const { leaderboardQuerySchema, leaderboardResponseSchema } = await import(
		"@shared/leaderboard"
	);
	const validated = leaderboardQuerySchema.parse(params ?? {});
	const searchParams = new URLSearchParams();
	searchParams.set("type", validated.type);

	if (validated.board !== undefined) {
		searchParams.set("board", validated.board);
	}
	if (validated.sex !== undefined) {
		searchParams.set("sex", validated.sex);
	}
	if (validated.team !== undefined) {
		searchParams.set("team", String(validated.team));
	}
	if (validated.q !== undefined) {
		searchParams.set("q", validated.q);
	}
	if (validated.type === "team") {
		searchParams.set("sort", validated.sort);
	}
	if (validated.date !== undefined) {
		searchParams.set("date", validated.date);
	}

	const query = searchParams.toString();
	const path = `/api/events/${encodeURIComponent(slug)}/leaderboard${query ? `?${query}` : ""}`;
	const res = await request(path);
	return leaderboardResponseSchema.parse(await res.json());
}

export async function fetchTeamDetail(
	slug: string,
	teamId: number,
): Promise<TeamDetailResponse> {
	const res = await request(
		`/api/events/${encodeURIComponent(slug)}/teams/${encodeURIComponent(String(teamId))}`,
	);
	const { teamDetailResponseSchema } = await import("@shared/leaderboard");
	return teamDetailResponseSchema.parse(await res.json());
}

export async function fetchMyEventProgress(slug: string): Promise<MyProgress> {
	const res = await request(`/api/events/${encodeURIComponent(slug)}/me`);
	const { myProgressSchema } = await import("@shared/me");
	return myProgressSchema.parse(await res.json());
}

export async function fetchMyEventActivities(
	slug: string,
	params?: { cursor?: string; limit?: number },
): Promise<MyActivitiesResponse> {
	const { myActivitiesQuerySchema, myActivitiesResponseSchema } = await import(
		"@shared/me"
	);
	const searchParams = new URLSearchParams();
	if (params !== undefined) {
		const validated = myActivitiesQuerySchema.parse(params);
		if (validated.cursor !== undefined) {
			searchParams.set("cursor", validated.cursor);
		}
		if (params.limit !== undefined) {
			searchParams.set("limit", String(validated.limit));
		}
	}
	const query = searchParams.toString();
	const path = `/api/events/${encodeURIComponent(slug)}/me/activities${query ? `?${query}` : ""}`;
	const res = await request(path);
	return myActivitiesResponseSchema.parse(await res.json());
}

// ───────────── Sprint 4: Kháng nghị, Đồng bộ lại, Xoá tài khoản, Bảng đấu, Dashboard, Nhật ký & Chi tiết ─────────────

export async function createAppeal(
	body: AppealCreateRequest,
): Promise<AppealCreatedResponse> {
	const { appealCreateSchema, appealCreatedResponseSchema } = await import(
		"@shared/me"
	);
	const payload = appealCreateSchema.parse(body);
	const res = await request("/api/me/appeals", {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify(payload),
	});
	return appealCreatedResponseSchema.parse(await res.json());
}

export async function resyncMyActivities(): Promise<ResyncResponse> {
	const { resyncResponseSchema } = await import("@shared/me");
	const res = await request("/api/me/resync", { method: "POST" });
	return resyncResponseSchema.parse(await res.json());
}

export async function fetchEventStats(
	slug: string,
): Promise<EventStatsResponse> {
	const res = await request(`/api/events/${encodeURIComponent(slug)}/stats`);
	const { eventStatsSchema } = await import("@shared/stats");
	return eventStatsSchema.parse(await res.json());
}

export async function fetchEventBoards(
	slug: string,
): Promise<EventBoardsResponse> {
	const res = await request(`/api/events/${encodeURIComponent(slug)}/boards`);
	const { eventBoardsResponseSchema } = await import("@shared/leaderboard");
	return eventBoardsResponseSchema.parse(await res.json());
}

export async function fetchClubActivities(
	slug: string,
	params?: Partial<ActivityLogQuery>,
): Promise<ActivityLogResponse> {
	const { activityLogQuerySchema, activityLogResponseSchema } = await import(
		"@shared/activities"
	);
	const searchParams = new URLSearchParams();
	if (params !== undefined) {
		const validated = activityLogQuerySchema.parse(params);
		if (validated.athlete !== undefined) {
			searchParams.set("athlete", String(validated.athlete));
		}
		if (validated.team !== undefined) {
			searchParams.set("team", String(validated.team));
		}
		if (validated.status !== undefined) {
			searchParams.set("status", validated.status);
		}
		if (validated.q !== undefined) {
			searchParams.set("q", validated.q);
		}
		if (validated.cursor !== undefined) {
			searchParams.set("cursor", validated.cursor);
		}
		if (params.limit !== undefined) {
			searchParams.set("limit", String(validated.limit));
		}
	}
	const query = searchParams.toString();
	const path = `/api/events/${encodeURIComponent(slug)}/activities${query ? `?${query}` : ""}`;
	const res = await request(path);
	return activityLogResponseSchema.parse(await res.json());
}

export async function fetchActivityDetail(
	id: number,
	eventSlug?: string | null,
): Promise<ActivityDetailResponse> {
	const searchParams = new URLSearchParams();
	if (eventSlug && eventSlug.trim().length > 0) {
		searchParams.set("event", eventSlug.trim());
	}
	const query = searchParams.toString();
	const path = `/api/activities/${encodeURIComponent(String(id))}${query ? `?${query}` : ""}`;
	const res = await request(path);
	const { activityDetailResponseSchema } = await import("@shared/activities");
	return activityDetailResponseSchema.parse(await res.json());
}

export async function fetchActivityStreams(
	id: number,
): Promise<ActivityStreamsResponse> {
	const res = await request(
		`/api/activities/${encodeURIComponent(String(id))}/streams`,
	);
	const { activityStreamsResponseSchema } = await import("@shared/activities");
	return activityStreamsResponseSchema.parse(await res.json());
}

/** Đường dẫn bắt đầu OAuth (điều hướng toàn trang, không fetch). */
export const STRAVA_LOGIN_PATH = "/auth/strava";

/** Xem trước sự kiện cho khách chưa đăng nhập (docs/24 §5.1). */
export async function fetchEventPreview(slug: string): Promise<EventPreview> {
	const res = await request(
		`/api/public/events/${encodeURIComponent(slug)}/preview`,
	);
	const { eventPreviewSchema } = await import("@shared/members");
	return eventPreviewSchema.parse(await res.json());
}
