import {
	type AdminAppealRow,
	type AdminAppealsListResponse,
	type AdminAppealsQuery,
	type AdminBlockRow,
	type AdminBlocksListResponse,
	type AdminBlocksQuery,
	type AdminBoardRow,
	type AdminDeleteUserRequest,
	type AdminEventDetail,
	type AdminEventDisplayStatus,
	type AdminEventListItem,
	type AdminEventsListResponse,
	type AdminEventsQuery,
	type AdminEventsTab,
	type AdminEventsTabCounts,
	type AdminHealthResponse,
	type AdminParticipantUpdateRequest,
	type AdminReconciliationResponse,
	type AdminStravaCheckResponse,
	type AdminTeamRow,
	adminAppealRowSchema,
	adminAppealsListResponseSchema,
	adminBlockRowSchema,
	adminBlocksListResponseSchema,
	adminBoardRowSchema,
	adminDeleteUserSchema,
	adminEventDetailSchema,
	adminEventsListResponseSchema,
	adminHealthResponseSchema,
	adminParticipantUpdateSchema,
	adminReconciliationResponseSchema,
	adminResyncUserSchema,
	adminStravaCheckResponseSchema,
	adminTeamRowSchema,
	type BlockReasonCode,
	type BlockUserRequest,
	type BoardFormat,
	type BoardInput,
	type BoardSexFilter,
	type BoardsPutRequest,
	blockUserSchema,
	boardsPutSchema,
	type CreateEventRequest,
	createEventSchema,
	DEFAULT_PUBLIC_BLOCK_REASONS,
	type OverrideRequest,
	type OverrideResponse,
	overrideResponseSchema,
	overrideSchema,
	type ReconciliationBreakdownItem,
	type ReconciliationCounts,
	type ReconciliationRow,
	type ReconciliationSummary,
	type ReevaluateEventResponse,
	type ResolveAppealRequest,
	type ReviewQueueItem,
	type ReviewQueueQuery,
	type ReviewQueueResponse,
	reasonBodySchema,
	reevaluateEventResponseSchema,
	resolveAppealSchema,
	reviewQueueResponseSchema,
	type StravaCheckMissingActivity,
	type SuspectRow,
	type SuspectsListResponse,
	type SuspectsQuery,
	type SuspicionLevel,
	type SuspicionReviewRequest,
	type SuspicionReviewStatus,
	suspectsListResponseSchema,
	suspicionReviewSchema,
	type TeamInput,
	type UnblockRequest,
	type UpdateEventRequest,
	type UserRiskResponse,
	unblockSchema,
	updateEventSchema,
	userRiskResponseSchema,
} from "@shared/admin";
import {
	type AuditAction,
	type AuditLogListResponse,
	type AuditLogRow,
	auditLogListResponseSchema,
	type EventAuditLogQuery,
	REASON_MIN_LENGTH,
	reasonSchema,
	type SystemAuditLogQuery,
} from "@shared/audit";
import { errorResponseSchema } from "@shared/errors";
import {
	type EventCoverResponse,
	eventCoverResponseSchema,
} from "@shared/event-cover";
import {
	type AdminParticipantStatus,
	type AdminParticipantsResponse,
	type AdminUsersResponse,
	adminParticipantsResponseSchema,
	adminUsersResponseSchema,
	type SetUserRoleRequest,
	setUserRoleSchema,
} from "@shared/members";
import { z } from "zod";
import { ApiError } from "@/lib/api";

export type {
	AdminAppealRow,
	AdminAppealsListResponse,
	AdminAppealsQuery,
	AdminBlockRow,
	AdminBlocksListResponse,
	AdminBlocksQuery,
	AdminBoardRow,
	AdminEventDetail,
	AdminEventDisplayStatus,
	AdminEventListItem,
	AdminEventsListResponse,
	AdminEventsQuery,
	AdminEventsTab,
	AdminEventsTabCounts,
	AdminHealthResponse,
	AdminParticipantUpdateRequest,
	AdminReconciliationResponse,
	AdminStravaCheckResponse,
	AdminTeamRow,
	AuditAction,
	AuditLogListResponse,
	AuditLogRow,
	BlockReasonCode,
	BlockUserRequest,
	BoardFormat,
	BoardInput,
	BoardSexFilter,
	BoardsPutRequest,
	CreateEventRequest,
	EventAuditLogQuery,
	OverrideRequest,
	OverrideResponse,
	ReconciliationBreakdownItem,
	ReconciliationCounts,
	ReconciliationRow,
	ReconciliationSummary,
	ReevaluateEventResponse,
	ResolveAppealRequest,
	ReviewQueueItem,
	ReviewQueueQuery,
	ReviewQueueResponse,
	StravaCheckMissingActivity,
	SuspectRow,
	SuspectsListResponse,
	SuspectsQuery,
	SuspicionLevel,
	SuspicionReviewRequest,
	SuspicionReviewStatus,
	SystemAuditLogQuery,
	TeamInput,
	UnblockRequest,
	UpdateEventRequest,
	UserRiskResponse,
};
export { DEFAULT_PUBLIC_BLOCK_REASONS, REASON_MIN_LENGTH, reasonSchema };

const boardsPutResponseSchema = z
	.object({
		has_teams: z.boolean(),
		boards: z.array(adminBoardRowSchema),
		teams: z.array(adminTeamRowSchema),
	})
	.strict();
export type BoardsPutResponse = z.infer<typeof boardsPutResponseSchema>;

export const adminKeys = {
	all: ["admin"] as const,
	participants: (eventId: number, params?: ParticipantFilters) =>
		["admin", "participants", eventId, params ?? {}] as const,
	users: (params?: UserFilters) => ["admin", "users", params ?? {}] as const,
	health: () => ["admin", "health"] as const,
	events: (params?: Partial<AdminEventsQuery>) =>
		["admin", "events", params ?? {}] as const,
	eventDetail: (id: number) => ["admin", "eventDetail", id] as const,
	reviewQueue: (eventId: number, params?: Partial<ReviewQueueQuery>) =>
		["admin", "reviewQueue", eventId, params ?? {}] as const,
	reconciliation: (eventId: number) =>
		["admin", "reconciliation", eventId] as const,
	suspects: (eventId: number, params?: Partial<SuspectsQuery>) =>
		["admin", "suspects", eventId, params ?? {}] as const,
	userRisk: (userId: number, eventId: number) =>
		["admin", "userRisk", userId, eventId] as const,
	blocks: (params?: Partial<AdminBlocksQuery>) =>
		["admin", "blocks", params ?? {}] as const,
	appeals: (params?: Partial<AdminAppealsQuery>) =>
		["admin", "appeals", params ?? {}] as const,
	eventAudit: (eventId: number, params?: Partial<EventAuditLogQuery>) =>
		["admin", "eventAudit", eventId, params ?? {}] as const,
	systemAudit: (params?: Partial<SystemAuditLogQuery>) =>
		["admin", "systemAudit", params ?? {}] as const,
} as const;

async function throwAdminError(res: Response): Promise<never> {
	let code = "INTERNAL";
	let message = `Request failed with status ${res.status}`;
	try {
		const body: unknown = await res.json();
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
		// body không phải JSON
	}
	throw new ApiError(res.status, code, message);
}

async function adminRequest(
	path: string,
	init: RequestInit = {},
): Promise<Response> {
	const res = await fetch(new URL(path, window.location.origin), {
		credentials: "same-origin",
		...init,
		headers: { Accept: "application/json", ...init.headers },
	});
	if (res.ok) return res;
	return throwAdminError(res);
}

export async function fetchAdminHealth(): Promise<AdminHealthResponse> {
	const res = await adminRequest("/api/admin/health");
	return adminHealthResponseSchema.parse(await res.json());
}

export async function fetchAdminEvents(
	params?: Partial<AdminEventsQuery>,
): Promise<AdminEventsListResponse> {
	const sp = new URLSearchParams();
	if (params?.q && params.q.trim().length > 0) {
		sp.set("q", params.q.trim());
	}
	if (params?.tab) {
		sp.set("tab", params.tab);
	}
	const q = sp.toString();
	const res = await adminRequest(`/api/admin/events${q ? `?${q}` : ""}`);
	return adminEventsListResponseSchema.parse(await res.json());
}

export async function fetchAdminEventDetail(
	id: number,
): Promise<AdminEventDetail> {
	const res = await adminRequest(`/api/admin/events/${id}`);
	return adminEventDetailSchema.parse(await res.json());
}

export async function createAdminEvent(
	body: CreateEventRequest,
): Promise<AdminEventDetail> {
	const payload = createEventSchema.parse(body);
	const res = await adminRequest("/api/admin/events", {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify(payload),
	});
	return adminEventDetailSchema.parse(await res.json());
}

export async function updateAdminEvent(
	id: number,
	body: UpdateEventRequest,
): Promise<AdminEventDetail> {
	const payload = updateEventSchema.parse(body);
	const res = await adminRequest(`/api/admin/events/${id}`, {
		method: "PATCH",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify(payload),
	});
	return adminEventDetailSchema.parse(await res.json());
}

export async function uploadAdminEventCover(
	id: number,
	image: Blob,
): Promise<EventCoverResponse> {
	const res = await adminRequest(`/api/admin/events/${id}/cover`, {
		method: "PUT",
		headers: { "Content-Type": image.type },
		body: image,
	});
	return eventCoverResponseSchema.parse(await res.json());
}

export async function removeAdminEventCover(
	id: number,
): Promise<EventCoverResponse> {
	const res = await adminRequest(`/api/admin/events/${id}/cover/remove`, {
		method: "POST",
	});
	return eventCoverResponseSchema.parse(await res.json());
}

export async function putAdminEventBoards(
	id: number,
	body: BoardsPutRequest,
): Promise<BoardsPutResponse> {
	const payload = boardsPutSchema.parse(body);
	const res = await adminRequest(`/api/admin/events/${id}/boards`, {
		method: "PUT",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify(payload),
	});
	return boardsPutResponseSchema.parse(await res.json());
}

export async function publishAdminEvent(id: number): Promise<AdminEventDetail> {
	const res = await adminRequest(`/api/admin/events/${id}/publish`, {
		method: "POST",
	});
	return adminEventDetailSchema.parse(await res.json());
}

export async function unpublishAdminEvent(
	id: number,
): Promise<AdminEventDetail> {
	const res = await adminRequest(`/api/admin/events/${id}/unpublish`, {
		method: "POST",
	});
	return adminEventDetailSchema.parse(await res.json());
}

export async function duplicateAdminEvent(
	id: number,
): Promise<AdminEventDetail> {
	const res = await adminRequest(`/api/admin/events/${id}/duplicate`, {
		method: "POST",
	});
	return adminEventDetailSchema.parse(await res.json());
}

export async function blockAdminEvent(
	id: number,
	reason: string,
): Promise<AdminEventDetail> {
	const payload = reasonBodySchema.parse({ reason });
	const res = await adminRequest(`/api/admin/events/${id}/block`, {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify(payload),
	});
	return adminEventDetailSchema.parse(await res.json());
}

export async function unblockAdminEvent(
	id: number,
	reason: string,
): Promise<AdminEventDetail> {
	const payload = reasonBodySchema.parse({ reason });
	const res = await adminRequest(`/api/admin/events/${id}/unblock`, {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify(payload),
	});
	return adminEventDetailSchema.parse(await res.json());
}

export async function endNowAdminEvent(
	id: number,
	reason: string,
): Promise<AdminEventDetail> {
	const payload = reasonBodySchema.parse({ reason });
	const res = await adminRequest(`/api/admin/events/${id}/end-now`, {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify(payload),
	});
	return adminEventDetailSchema.parse(await res.json());
}

export async function reevaluateAdminEvent(
	id: number,
	reason: string,
): Promise<ReevaluateEventResponse> {
	const payload = reasonBodySchema.parse({ reason });
	const res = await adminRequest(`/api/admin/events/${id}/reevaluate`, {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify(payload),
	});
	return reevaluateEventResponseSchema.parse(await res.json());
}

export async function finalizeAdminEvent(
	id: number,
	reason: string,
): Promise<AdminEventDetail> {
	const payload = reasonBodySchema.parse({ reason });
	const res = await adminRequest(`/api/admin/events/${id}/finalize`, {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify(payload),
	});
	return adminEventDetailSchema.parse(await res.json());
}

export async function unfinalizeAdminEvent(
	id: number,
	reason: string,
): Promise<AdminEventDetail> {
	const payload = reasonBodySchema.parse({ reason });
	const res = await adminRequest(`/api/admin/events/${id}/unfinalize`, {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify(payload),
	});
	return adminEventDetailSchema.parse(await res.json());
}

export async function updateAdminParticipant(
	eventId: number,
	userId: number,
	body: AdminParticipantUpdateRequest,
): Promise<{
	event_id: number;
	user_id: number;
	removed: boolean;
	team_id: number | null;
}> {
	const payload = adminParticipantUpdateSchema.parse(body);
	const res = await adminRequest(
		`/api/admin/events/${eventId}/participants/${userId}`,
		{
			method: "PUT",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify(payload),
		},
	);
	return (await res.json()) as {
		event_id: number;
		user_id: number;
		removed: boolean;
		team_id: number | null;
	};
}

export type CsvDailyMetric = "actual" | "points";

export function getAdminEventExportCsvUrl(
	eventId: number,
	metric: CsvDailyMetric = "actual",
): string {
	return metric === "points"
		? `/api/admin/events/${eventId}/export.csv?metric=points`
		: `/api/admin/events/${eventId}/export.csv`;
}

export function getAdminEventReconciliationCsvUrl(eventId: number): string {
	return `/api/admin/events/${eventId}/reconciliation.csv`;
}

export async function fetchEventReconciliation(
	eventId: number,
): Promise<AdminReconciliationResponse> {
	const res = await adminRequest(`/api/admin/events/${eventId}/reconciliation`);
	return adminReconciliationResponseSchema.parse(await res.json());
}

export async function checkAdminUserStrava(
	eventId: number,
	userId: number,
): Promise<AdminStravaCheckResponse> {
	const res = await adminRequest(
		`/api/admin/events/${eventId}/reconciliation/${userId}/strava-check`,
		{
			method: "POST",
		},
	);
	return adminStravaCheckResponseSchema.parse(await res.json());
}

export async function fetchReviewQueue(
	eventId: number,
	params?: Partial<ReviewQueueQuery>,
): Promise<ReviewQueueResponse> {
	const sp = new URLSearchParams();
	if (params?.cursor) sp.set("cursor", params.cursor);
	if (params?.limit !== undefined) sp.set("limit", String(params.limit));
	const q = sp.toString();
	const res = await adminRequest(
		`/api/admin/events/${eventId}/review-queue${q ? `?${q}` : ""}`,
	);
	return reviewQueueResponseSchema.parse(await res.json());
}

export async function overrideAdminActivity(
	eventId: number,
	activityId: number,
	body: OverrideRequest,
): Promise<OverrideResponse> {
	const payload = overrideSchema.parse(body);
	const res = await adminRequest(
		`/api/admin/events/${eventId}/activities/${activityId}/override`,
		{
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify(payload),
		},
	);
	return overrideResponseSchema.parse(await res.json());
}

export async function fetchEventSuspects(
	eventId: number,
	params?: Partial<SuspectsQuery>,
): Promise<SuspectsListResponse> {
	const sp = new URLSearchParams();
	if (params?.level) sp.set("level", params.level);
	if (params?.review_status) sp.set("review_status", params.review_status);
	const q = sp.toString();
	const res = await adminRequest(
		`/api/admin/events/${eventId}/suspects${q ? `?${q}` : ""}`,
	);
	return suspectsListResponseSchema.parse(await res.json());
}

export async function fetchUserRisk(
	userId: number,
	eventId: number,
): Promise<UserRiskResponse> {
	const res = await adminRequest(
		`/api/admin/users/${userId}/risk?event_id=${encodeURIComponent(String(eventId))}`,
	);
	return userRiskResponseSchema.parse(await res.json());
}

export async function reviewUserSuspicion(
	userId: number,
	body: SuspicionReviewRequest,
): Promise<unknown> {
	const payload = suspicionReviewSchema.parse(body);
	const res = await adminRequest(
		`/api/admin/users/${userId}/suspicion/review`,
		{
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify(payload),
		},
	);
	return res.json();
}

export async function blockAdminUser(
	userId: number,
	body: BlockUserRequest,
): Promise<AdminBlockRow> {
	const payload = blockUserSchema.parse(body);
	const res = await adminRequest(`/api/admin/users/${userId}/block`, {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify(payload),
	});
	return adminBlockRowSchema.parse(await res.json());
}

export async function unblockAdminBlock(
	blockId: number,
	body: UnblockRequest,
): Promise<AdminBlockRow> {
	const payload = unblockSchema.parse(body);
	const res = await adminRequest(`/api/admin/blocks/${blockId}/unblock`, {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify(payload),
	});
	return adminBlockRowSchema.parse(await res.json());
}

export async function fetchAdminBlocks(
	params?: Partial<AdminBlocksQuery>,
): Promise<AdminBlocksListResponse> {
	const sp = new URLSearchParams();
	if (params?.status) sp.set("status", params.status);
	if (params?.event_id !== undefined) {
		sp.set("event_id", String(params.event_id));
	}
	const q = sp.toString();
	const res = await adminRequest(`/api/admin/blocks${q ? `?${q}` : ""}`);
	return adminBlocksListResponseSchema.parse(await res.json());
}

export async function fetchAdminAppeals(
	params?: Partial<AdminAppealsQuery>,
): Promise<AdminAppealsListResponse> {
	const sp = new URLSearchParams();
	if (params?.status) sp.set("status", params.status);
	if (params?.event_id !== undefined) {
		sp.set("event_id", String(params.event_id));
	}
	const q = sp.toString();
	const res = await adminRequest(`/api/admin/appeals${q ? `?${q}` : ""}`);
	return adminAppealsListResponseSchema.parse(await res.json());
}

export async function resolveAdminAppeal(
	appealId: number,
	body: ResolveAppealRequest,
): Promise<AdminAppealRow> {
	const payload = resolveAppealSchema.parse(body);
	const res = await adminRequest(`/api/admin/appeals/${appealId}/resolve`, {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify(payload),
	});
	return adminAppealRowSchema.parse(await res.json());
}

export async function resyncAdminUser(
	userId: number,
	eventId: number,
): Promise<{ queued: true }> {
	const payload = adminResyncUserSchema.parse({ event_id: eventId });
	const res = await adminRequest(`/api/admin/users/${userId}/resync`, {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify(payload),
	});
	return (await res.json()) as { queued: true };
}

export async function deleteAdminUser(
	userId: number,
	body: AdminDeleteUserRequest,
): Promise<void> {
	const payload = adminDeleteUserSchema.parse(body);
	await adminRequest(`/api/admin/users/${userId}`, {
		method: "DELETE",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify(payload),
	});
}

export async function fetchEventAuditLog(
	eventId: number,
	params?: Partial<EventAuditLogQuery>,
): Promise<AuditLogListResponse> {
	const sp = new URLSearchParams();
	if (params?.action) sp.set("action", params.action);
	if (params?.actor !== undefined) sp.set("actor", String(params.actor));
	if (params?.target) sp.set("target", params.target);
	if (params?.cursor) sp.set("cursor", params.cursor);
	if (params?.limit !== undefined) sp.set("limit", String(params.limit));
	const q = sp.toString();
	const res = await adminRequest(
		`/api/admin/events/${eventId}/audit-log${q ? `?${q}` : ""}`,
	);
	return auditLogListResponseSchema.parse(await res.json());
}

export async function fetchSystemAuditLog(
	params?: Partial<SystemAuditLogQuery>,
): Promise<AuditLogListResponse> {
	const sp = new URLSearchParams();
	if (params?.action) sp.set("action", params.action);
	if (params?.cursor) sp.set("cursor", params.cursor);
	if (params?.limit !== undefined) sp.set("limit", String(params.limit));
	const q = sp.toString();
	const res = await adminRequest(`/api/admin/audit${q ? `?${q}` : ""}`);
	return auditLogListResponseSchema.parse(await res.json());
}

export interface ParticipantFilters {
	readonly q?: string;
	readonly team?: string;
	readonly status?: AdminParticipantStatus | "";
}

export async function fetchEventParticipants(
	eventId: number,
	filters: ParticipantFilters,
	cursor: string | null,
): Promise<AdminParticipantsResponse> {
	const params = new URLSearchParams();
	for (const [key, value] of Object.entries({ ...filters, cursor })) {
		if (value) params.set(key, value);
	}
	const res = await adminRequest(
		`/api/admin/events/${eventId}/participants?${params.toString()}`,
	);
	return adminParticipantsResponseSchema.parse(await res.json());
}

export interface UserFilters {
	readonly q?: string;
	readonly role?: "admin" | "member" | "";
	readonly status?: AdminParticipantStatus | "";
}

export async function fetchAdminUsers(
	filters: UserFilters,
	offset: number,
): Promise<AdminUsersResponse> {
	const params = new URLSearchParams({ offset: String(offset) });
	for (const [key, value] of Object.entries(filters)) {
		if (value) params.set(key, value);
	}
	const res = await adminRequest(`/api/admin/users?${params.toString()}`);
	return adminUsersResponseSchema.parse(await res.json());
}

export async function setAdminUserRole(
	userId: number,
	body: SetUserRoleRequest,
): Promise<void> {
	const payload = setUserRoleSchema.parse(body);
	await adminRequest(`/api/admin/users/${userId}/role`, {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify(payload),
	});
}
