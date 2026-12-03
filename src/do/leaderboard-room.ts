/**
 * Durable Object `LeaderboardRoom` — 1 instance / sự kiện (`idFromName(String(eventId))`).
 *
 * Nhiệm vụ (`T3.7`, `docs/03 §3`, `docs/07 §4, §6`, `docs/19 §5, §8`):
 * - Giữ kết nối WebSocket bằng **WebSocket Hibernation API** (`ctx.acceptWebSocket` +
 *   `ctx.setWebSocketAutoResponse` cho `ping`/`pong` để không đánh thức DO khi nhàn rỗi).
 * - Lưu trữ bền vững `eventId`, `version`, `snapshot` trong `ctx.storage` (SQLite-backed DO)
 *   — không giữ state độc quyền trên thuộc tính instance để chịu được eviction bất kỳ lúc nào.
 * - Nhận `POST /changed` → debounce 2 giây bằng `ctx.storage.setAlarm` (chỉ đặt khi chưa có alarm).
 * - `alarm()` đọc lại BXH từ D1 (`buildLeaderboardSnapshot`), tăng `version` đơn điệu,
 *   lưu `ctx.storage`, rồi broadcast `leaderboard` + `team_leaderboard` (chiếu theo vai trò
 *   khi `visibility = "self_only"` — BR-25, BR-27).
 * - Đóng băng snapshot & không broadcast khi sự kiện đang khoá (`blocked_at !== null`, BR-22)
 *   hoặc đã chốt (`status === "finalized"`, BR-15).
 */

import { DurableObject } from "cloudflare:workers";
import { createErrorBody } from "@shared/errors";
import {
	wsHelloMessageSchema,
	wsServerMessageSchema,
} from "@shared/leaderboard";
import type { Env } from "../env";
import {
	buildLeaderboardSnapshot,
	type LeaderboardEventContext,
	type LeaderboardSnapshot,
	type LeaderboardViewer,
	projectIndividualLeaderboard,
	projectTeamLeaderboard,
} from "../services/leaderboard";

export const MAX_WS_CONNECTIONS_PER_USER = 5;
export const LEADERBOARD_DEBOUNCE_MS = 2_000;

const LOAD_ROOM_EVENT_SQL = `
SELECT id, slug, status, published, rules_json, blocked_at
FROM events
WHERE id = ?1
`;

export interface RoomEventRecord extends LeaderboardEventContext {
	readonly published: number;
	readonly blocked_at: number | null;
}

export interface SnapshotEndpointResponse {
	readonly version: number;
	readonly snapshot: LeaderboardSnapshot;
}

export interface ChangedEndpointResponse {
	readonly ok: true;
	readonly alarm_scheduled: boolean;
}

export interface RevokeUserEndpointResponse {
	readonly ok: true;
	readonly evicted_sockets: number;
	readonly snapshot_invalidated: boolean;
}

interface ChangedRequestBody {
	readonly event_id?: number;
	readonly user_ids?: readonly number[];
}

interface RevokeUserRequestBody {
	readonly user_id: number;
	readonly invalidate_snapshot: boolean;
}

interface StoredRoomState {
	readonly eventId: number | undefined;
	readonly version: number | undefined;
	readonly snapshot: LeaderboardSnapshot | undefined;
}

/**
 * Định tuyến tới đúng instance `LeaderboardRoom` của sự kiện (`1 instance / eventId`, `rule 02`).
 */
export function getLeaderboardRoomStub<
	T extends Rpc.DurableObjectBranded | undefined = undefined,
>(namespace: DurableObjectNamespace<T>, eventId: number): DurableObjectStub<T> {
	if (!Number.isSafeInteger(eventId) || eventId <= 0) {
		throw new TypeError("eventId must be a positive safe integer");
	}
	const id = namespace.idFromName(String(eventId));
	return namespace.get(id);
}

function parsePositiveSafeInt(raw: unknown): number | null {
	if (typeof raw === "number") {
		return Number.isSafeInteger(raw) && raw > 0 ? raw : null;
	}
	if (typeof raw === "string") {
		const trimmed = raw.trim();
		if (!/^[1-9]\d*$/.test(trimmed)) {
			return null;
		}
		const parsed = Number(trimmed);
		return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
	}
	return null;
}

function extractRequestEventId(
	url: URL,
	headers: Headers,
	bodyEventId?: unknown,
): { ok: true; eventId: number | undefined } | { ok: false; message: string } {
	const candidates: number[] = [];

	const queryVal = url.searchParams.get("event_id");
	if (queryVal !== null) {
		const parsed = parsePositiveSafeInt(queryVal);
		if (parsed === null) {
			return {
				ok: false,
				message: "Query parameter event_id must be a positive safe integer",
			};
		}
		candidates.push(parsed);
	}

	const headerVal = headers.get("x-event-id");
	if (headerVal !== null) {
		const parsed = parsePositiveSafeInt(headerVal);
		if (parsed === null) {
			return {
				ok: false,
				message: "Header x-event-id must be a positive safe integer",
			};
		}
		candidates.push(parsed);
	}

	if (bodyEventId !== undefined) {
		const parsed = parsePositiveSafeInt(bodyEventId);
		if (parsed === null) {
			return {
				ok: false,
				message: "Body field event_id must be a positive safe integer",
			};
		}
		candidates.push(parsed);
	}

	if (candidates.length === 0) {
		return { ok: true, eventId: undefined };
	}

	const first = candidates[0];
	for (let i = 1; i < candidates.length; i++) {
		if (candidates[i] !== first) {
			return {
				ok: false,
				message: "Conflicting event_id values across query, header, or body",
			};
		}
	}

	return { ok: true, eventId: first };
}

function parseChangedBody(
	rawText: string,
): { ok: true; body: ChangedRequestBody } | { ok: false; message: string } {
	const trimmed = rawText.trim();
	if (trimmed.length === 0) {
		return { ok: true, body: {} };
	}

	let parsed: unknown;
	try {
		parsed = JSON.parse(trimmed);
	} catch {
		return { ok: false, message: "Invalid JSON payload" };
	}

	if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
		return { ok: false, message: "Request body must be a JSON object" };
	}

	const record = parsed as Record<string, unknown>;
	for (const key of Object.keys(record)) {
		if (key !== "event_id" && key !== "user_ids") {
			return { ok: false, message: `Unexpected field '${key}' in /changed` };
		}
	}

	let eventId: number | undefined;
	if (record.event_id !== undefined) {
		const validId = parsePositiveSafeInt(record.event_id);
		if (validId === null || typeof record.event_id !== "number") {
			return {
				ok: false,
				message: "event_id must be a positive safe integer",
			};
		}
		eventId = validId;
	}

	let userIds: number[] | undefined;
	if (record.user_ids !== undefined) {
		if (!Array.isArray(record.user_ids)) {
			return {
				ok: false,
				message: "user_ids must be an array of positive safe integers",
			};
		}
		userIds = [];
		for (const item of record.user_ids) {
			const validUser = parsePositiveSafeInt(item);
			if (validUser === null || typeof item !== "number") {
				return {
					ok: false,
					message: "Each entry in user_ids must be a positive safe integer",
				};
			}
			userIds.push(validUser);
		}
	}

	return {
		ok: true,
		body: {
			...(eventId !== undefined ? { event_id: eventId } : {}),
			...(userIds !== undefined ? { user_ids: userIds } : {}),
		},
	};
}

function parseRevokeUserBody(
	rawText: string,
): { ok: true; body: RevokeUserRequestBody } | { ok: false; message: string } {
	const trimmed = rawText.trim();
	if (trimmed.length === 0) {
		return { ok: false, message: "Request body must be a JSON object" };
	}

	let parsed: unknown;
	try {
		parsed = JSON.parse(trimmed);
	} catch {
		return { ok: false, message: "Invalid JSON payload" };
	}

	if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
		return { ok: false, message: "Request body must be a JSON object" };
	}

	const record = parsed as Record<string, unknown>;
	for (const key of Object.keys(record)) {
		if (key !== "user_id" && key !== "invalidate_snapshot") {
			return {
				ok: false,
				message: `Unexpected field '${key}' in /revoke-user`,
			};
		}
	}

	const validUserId = parsePositiveSafeInt(record.user_id);
	if (validUserId === null || typeof record.user_id !== "number") {
		return {
			ok: false,
			message: "user_id must be a positive safe integer",
		};
	}

	if (
		record.invalidate_snapshot !== undefined &&
		typeof record.invalidate_snapshot !== "boolean"
	) {
		return {
			ok: false,
			message: "invalidate_snapshot must be a boolean",
		};
	}

	return {
		ok: true,
		body: {
			user_id: validUserId,
			invalidate_snapshot: record.invalidate_snapshot === true,
		},
	};
}

function parseWsIdentityHeaders(headers: Headers):
	| {
			ok: true;
			userId: number;
			role: "member" | "admin";
	  }
	| { ok: false; message: string } {
	const rawUserId = headers.get("x-user-id");
	const parsedUserId =
		rawUserId !== null ? parsePositiveSafeInt(rawUserId) : null;
	if (parsedUserId === null) {
		return {
			ok: false,
			message: "Header x-user-id must be a positive safe integer",
		};
	}

	const rawRole = headers.get("x-user-role")?.trim();
	if (rawRole !== "member" && rawRole !== "admin") {
		return {
			ok: false,
			message: "Header x-user-role must be 'member' or 'admin'",
		};
	}

	return { ok: true, userId: parsedUserId, role: rawRole };
}

function parseViewerFromTags(tags: readonly string[]): LeaderboardViewer {
	let userId = -1;
	let role: "member" | "admin" = "member";

	for (const tag of tags) {
		if (tag === "role:admin") {
			role = "admin";
		} else if (tag === "role:member") {
			role = "member";
		} else if (tag.startsWith("user:")) {
			const parsed = parsePositiveSafeInt(tag.slice("user:".length));
			if (parsed !== null) {
				userId = parsed;
			}
		}
	}

	return { id: userId, role };
}

function buildWsSnapshotPayloads(
	snapshot: LeaderboardSnapshot,
	version: number,
	viewer: LeaderboardViewer,
): readonly [string, string] {
	const ind = projectIndividualLeaderboard(snapshot, {
		viewer,
		version,
	});
	const team = projectTeamLeaderboard(snapshot, {
		sort: "total",
		viewer,
		version,
	});

	const indMessage = wsServerMessageSchema.parse({
		type: "leaderboard",
		board: "individual",
		version: ind.version,
		updated_at: ind.updated_at,
		rows: ind.rows,
	});
	const teamMessage = wsServerMessageSchema.parse({
		type: "team_leaderboard",
		version: team.version,
		updated_at: team.updated_at,
		rows: team.rows,
	});

	return [JSON.stringify(indMessage), JSON.stringify(teamMessage)];
}

function normalizeCloseCode(code: number): number {
	if (!Number.isInteger(code)) {
		return 1000;
	}
	if (code >= 3000 && code <= 4999) {
		return code;
	}
	if (
		code >= 1000 &&
		code <= 1014 &&
		code !== 1004 &&
		code !== 1005 &&
		code !== 1006
	) {
		return code;
	}
	return 1000;
}

export class LeaderboardRoom extends DurableObject<Env> {
	private coldStartPromise: Promise<{
		version: number;
		snapshot: LeaderboardSnapshot;
	} | null> | null = null;
	private invalidationEpoch = 0;

	constructor(ctx: DurableObjectState, env: Env) {
		super(ctx, env);
		this.ctx.storage.sql.exec(`
			CREATE TABLE IF NOT EXISTS room_state (
				id INTEGER PRIMARY KEY CHECK (id = 1),
				event_id INTEGER NOT NULL,
				version INTEGER NOT NULL DEFAULT 0,
				snapshot_json TEXT
			)
		`);
		// Tự động trả `pong` cho `ping` ở tầng runtime C++ mà KHÔNG đánh thức DO đang ngủ đông.
		this.ctx.setWebSocketAutoResponse(
			new WebSocketRequestResponsePair('{"type":"ping"}', '{"type":"pong"}'),
		);
	}

	async loadEventForRoom(eventId: number): Promise<RoomEventRecord | null> {
		const row = await this.env.DB.prepare(LOAD_ROOM_EVENT_SQL)
			.bind(eventId)
			.first<RoomEventRecord>();
		return row ?? null;
	}

	override async fetch(request: Request): Promise<Response> {
		const url = new URL(request.url);

		switch (url.pathname) {
			case "/changed": {
				if (request.method !== "POST") {
					return Response.json(
						createErrorBody("VALIDATION_ERROR", "Method not allowed"),
						{ status: 405, headers: { Allow: "POST" } },
					);
				}
				return this.handleChanged(request, url);
			}
			case "/snapshot": {
				if (request.method !== "GET") {
					return Response.json(
						createErrorBody("VALIDATION_ERROR", "Method not allowed"),
						{ status: 405, headers: { Allow: "GET" } },
					);
				}
				return this.handleSnapshot(request, url);
			}
			case "/invalidate": {
				if (request.method !== "POST") {
					return Response.json(
						createErrorBody("VALIDATION_ERROR", "Method not allowed"),
						{ status: 405, headers: { Allow: "POST" } },
					);
				}
				this.invalidateSnapshotAndCloseViewers();
				return Response.json({ ok: true }, { status: 200 });
			}
			case "/disconnect-user": {
				if (request.method !== "POST") {
					return Response.json(
						createErrorBody("VALIDATION_ERROR", "Method not allowed"),
						{ status: 405, headers: { Allow: "POST" } },
					);
				}
				return this.handleDisconnectUser(request);
			}
			case "/revoke-user": {
				if (request.method !== "POST") {
					return Response.json(
						createErrorBody("VALIDATION_ERROR", "Method not allowed"),
						{ status: 405, headers: { Allow: "POST" } },
					);
				}
				return this.handleRevokeUser(request);
			}
			case "/ws": {
				if (request.method !== "GET") {
					return Response.json(
						createErrorBody("VALIDATION_ERROR", "Method not allowed"),
						{ status: 405, headers: { Allow: "GET" } },
					);
				}
				return this.handleWebSocketUpgrade(request, url);
			}
			default:
				return Response.json(createErrorBody("NOT_FOUND", "Route not found"), {
					status: 404,
				});
		}
	}

	override async alarm(): Promise<void> {
		const stored = this.readStoredState();
		if (stored.eventId === undefined) {
			return;
		}

		const event = await this.loadEventForRoom(stored.eventId);
		if (!event) {
			return;
		}

		// BR-22 (sự kiện đang khoá/ẩn/nháp) & BR-15 (sự kiện đã chốt):
		// đóng băng snapshot trong storage và không phát bất kỳ WebSocket message nào.
		if (
			event.blocked_at !== null ||
			event.status === "finalized" ||
			event.published === 0 ||
			event.status === "draft"
		) {
			return;
		}

		const snapshot = await buildLeaderboardSnapshot(this.env.DB, event);
		const latest = this.readStoredState();
		const nextVersion = (latest.version ?? 0) + 1;

		this.writeStoredSnapshot(stored.eventId, nextVersion, snapshot);

		const sockets = this.ctx.getWebSockets();
		if (sockets.length === 0) {
			return;
		}

		if (snapshot.visibility === "members") {
			const sharedFrames = buildWsSnapshotPayloads(snapshot, nextVersion, {
				id: -1,
				role: "member",
			});
			for (const ws of sockets) {
				this.sendFramesToSocket(ws, sharedFrames);
			}
			return;
		}

		// Privacy path (`visibility === "self_only"` — BR-25, BR-27):
		// chiếu riêng theo vai trò và `user:<id>` của từng kết nối.
		const perViewerCache = new Map<string, readonly [string, string]>();
		for (const ws of sockets) {
			const viewer = parseViewerFromTags(this.ctx.getTags(ws));
			const cacheKey =
				viewer.role === "admin" ? "admin" : `member:${viewer.id}`;
			let frames = perViewerCache.get(cacheKey);
			if (!frames) {
				frames = buildWsSnapshotPayloads(snapshot, nextVersion, viewer);
				perViewerCache.set(cacheKey, frames);
			}
			this.sendFramesToSocket(ws, frames);
		}
	}

	override webSocketMessage(
		_ws: WebSocket,
		_message: string | ArrayBuffer,
	): void {
		// Khung `{"type":"ping"}` đã được `setWebSocketAutoResponse` xử lý tự động mà không gọi hàm này;
		// các khung không mong đợi khác từ client bị bỏ qua an toàn.
	}

	override webSocketClose(
		ws: WebSocket,
		code: number,
		reason: string,
		_wasClean: boolean,
	): void {
		const safeCode = normalizeCloseCode(code);
		try {
			ws.close(safeCode, reason);
		} catch {
			try {
				ws.close(1000);
			} catch {
				// Socket đã đóng hoàn toàn
			}
		}
	}

	override webSocketError(ws: WebSocket, _error: unknown): void {
		try {
			ws.close(1011, "WebSocket error");
		} catch {
			// Socket đã đóng hoàn toàn
		}
	}

	private readStoredState(): StoredRoomState {
		const rows = this.ctx.storage.sql
			.exec<{
				event_id: number;
				version: number;
				snapshot_json: string | null;
			}>("SELECT event_id, version, snapshot_json FROM room_state WHERE id = 1")
			.toArray();
		const row = rows[0];
		if (!row) {
			return {
				eventId: undefined,
				version: undefined,
				snapshot: undefined,
			};
		}
		return {
			eventId: row.event_id,
			version: row.version > 0 ? row.version : undefined,
			snapshot:
				row.snapshot_json !== null
					? (JSON.parse(row.snapshot_json) as LeaderboardSnapshot)
					: undefined,
		};
	}

	private pinEventId(eventId: number): void {
		this.ctx.storage.sql.exec(
			`INSERT INTO room_state (id, event_id, version, snapshot_json)
			 VALUES (1, ?1, 0, NULL)
			 ON CONFLICT(id) DO NOTHING`,
			eventId,
		);
	}

	private writeStoredSnapshot(
		eventId: number,
		version: number,
		snapshot: LeaderboardSnapshot,
	): void {
		this.ctx.storage.sql.exec(
			`INSERT INTO room_state (id, event_id, version, snapshot_json)
			 VALUES (1, ?1, ?2, ?3)
			 ON CONFLICT(id) DO UPDATE SET
				event_id = excluded.event_id,
				version = excluded.version,
				snapshot_json = excluded.snapshot_json`,
			eventId,
			version,
			JSON.stringify(snapshot),
		);
	}

	private resolveRoomEventId(
		stored: StoredRoomState,
		requestEventId: number | undefined,
	): { ok: true; eventId: number } | { ok: false; message: string } {
		if (
			stored.eventId !== undefined &&
			requestEventId !== undefined &&
			stored.eventId !== requestEventId
		) {
			return {
				ok: false,
				message: "Event ID does not match this LeaderboardRoom instance",
			};
		}
		const resolved = requestEventId ?? stored.eventId;
		if (resolved === undefined) {
			return { ok: false, message: "Missing event_id" };
		}
		if (stored.eventId === undefined) {
			this.pinEventId(resolved);
		}
		return { ok: true, eventId: resolved };
	}

	private invalidateSnapshotAndCloseViewers(
		skipSockets?: ReadonlySet<WebSocket>,
	): void {
		this.invalidationEpoch += 1;
		this.ctx.storage.sql.exec(
			"UPDATE room_state SET snapshot_json = NULL WHERE id = 1",
		);
		for (const ws of this.ctx.getWebSockets()) {
			if (skipSockets?.has(ws)) {
				continue;
			}
			try {
				ws.close(1012, "Snapshot invalidated");
			} catch {
				// Bỏ qua nếu socket đã đóng
			}
		}
	}

	/** Đóng socket của một user để họ kết nối lại với vai trò mới (đổi quyền admin). */
	private async handleDisconnectUser(request: Request): Promise<Response> {
		const parsedBody = parseRevokeUserBody(await request.text());
		if (!parsedBody.ok) {
			return Response.json(
				createErrorBody("VALIDATION_ERROR", parsedBody.message),
				{ status: 400 },
			);
		}
		const sockets = this.ctx.getWebSockets(`user:${parsedBody.body.user_id}`);
		for (const ws of sockets) {
			try {
				ws.close(1012, "Role changed");
			} catch {
				// Bỏ qua nếu socket đã đóng
			}
		}
		return Response.json({ ok: true }, { status: 200 });
	}

	private async handleRevokeUser(request: Request): Promise<Response> {
		const rawBody = await request.text();
		const parsedBody = parseRevokeUserBody(rawBody);
		if (!parsedBody.ok) {
			return Response.json(
				createErrorBody("VALIDATION_ERROR", parsedBody.message),
				{ status: 400 },
			);
		}

		const { user_id: userId, invalidate_snapshot: invalidateSnapshot } =
			parsedBody.body;
		const userSockets = this.ctx.getWebSockets(`user:${userId}`);
		for (const ws of userSockets) {
			try {
				ws.close(4001, "Strava connection revoked");
			} catch {
				// Bỏ qua nếu socket đã đóng
			}
		}

		if (invalidateSnapshot) {
			this.invalidateSnapshotAndCloseViewers(new Set(userSockets));
		}

		const response: RevokeUserEndpointResponse = {
			ok: true,
			evicted_sockets: userSockets.length,
			snapshot_invalidated: invalidateSnapshot,
		};
		return Response.json(response, { status: 200 });
	}

	private ensureInitialSnapshot(
		eventId: number,
	): Promise<{ version: number; snapshot: LeaderboardSnapshot } | null> {
		if (this.coldStartPromise !== null) {
			return this.coldStartPromise;
		}
		const run = (async () => {
			const existing = this.readStoredState();
			if (existing.snapshot !== undefined && existing.version !== undefined) {
				return { version: existing.version, snapshot: existing.snapshot };
			}
			const epochBeforeBuild = this.invalidationEpoch;
			const event = await this.loadEventForRoom(eventId);
			if (!event) {
				return null;
			}
			let snapshot = await buildLeaderboardSnapshot(this.env.DB, event);
			if (this.invalidationEpoch !== epochBeforeBuild) {
				snapshot = await buildLeaderboardSnapshot(this.env.DB, event);
			}
			const latest = this.readStoredState();
			if (latest.snapshot !== undefined && latest.version !== undefined) {
				return { version: latest.version, snapshot: latest.snapshot };
			}
			const nextVersion = (latest.version ?? 0) + 1;
			this.writeStoredSnapshot(eventId, nextVersion, snapshot);
			return { version: nextVersion, snapshot };
		})();
		this.coldStartPromise = run.finally(() => {
			this.coldStartPromise = null;
		});
		return this.coldStartPromise;
	}

	private async handleChanged(request: Request, url: URL): Promise<Response> {
		const rawBody = await request.text();
		const parsedBody = parseChangedBody(rawBody);
		if (!parsedBody.ok) {
			return Response.json(
				createErrorBody("VALIDATION_ERROR", parsedBody.message),
				{ status: 400 },
			);
		}

		const eventIdCheck = extractRequestEventId(
			url,
			request.headers,
			parsedBody.body.event_id,
		);
		if (!eventIdCheck.ok) {
			return Response.json(
				createErrorBody("VALIDATION_ERROR", eventIdCheck.message),
				{ status: 400 },
			);
		}

		const stored = this.readStoredState();
		const roomEvent = this.resolveRoomEventId(stored, eventIdCheck.eventId);
		if (!roomEvent.ok) {
			return Response.json(
				createErrorBody("VALIDATION_ERROR", roomEvent.message),
				{ status: 400 },
			);
		}

		const currentAlarm = await this.ctx.storage.getAlarm();
		const alarmScheduled = currentAlarm === null;
		if (alarmScheduled) {
			await this.ctx.storage.setAlarm(Date.now() + LEADERBOARD_DEBOUNCE_MS);
		}

		const response: ChangedEndpointResponse = {
			ok: true,
			alarm_scheduled: alarmScheduled,
		};
		return Response.json(response, { status: 202 });
	}

	private async handleSnapshot(request: Request, url: URL): Promise<Response> {
		const eventIdCheck = extractRequestEventId(url, request.headers);
		if (!eventIdCheck.ok) {
			return Response.json(
				createErrorBody("VALIDATION_ERROR", eventIdCheck.message),
				{ status: 400 },
			);
		}

		const stored = this.readStoredState();
		const roomEvent = this.resolveRoomEventId(stored, eventIdCheck.eventId);
		if (!roomEvent.ok) {
			return Response.json(
				createErrorBody("VALIDATION_ERROR", roomEvent.message),
				{ status: 400 },
			);
		}

		if (stored.snapshot !== undefined && stored.version !== undefined) {
			const body: SnapshotEndpointResponse = {
				version: stored.version,
				snapshot: stored.snapshot,
			};
			return Response.json(body, { status: 200 });
		}

		const built = await this.ensureInitialSnapshot(roomEvent.eventId);
		if (!built) {
			return Response.json(createErrorBody("NOT_FOUND", "Event not found"), {
				status: 404,
			});
		}

		const body: SnapshotEndpointResponse = {
			version: built.version,
			snapshot: built.snapshot,
		};
		return Response.json(body, { status: 200 });
	}

	private async handleWebSocketUpgrade(
		request: Request,
		url: URL,
	): Promise<Response> {
		if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
			return Response.json(
				createErrorBody("VALIDATION_ERROR", "Expected Upgrade: websocket"),
				{ status: 426, headers: { Upgrade: "websocket" } },
			);
		}

		const eventIdCheck = extractRequestEventId(url, request.headers);
		if (!eventIdCheck.ok) {
			return Response.json(
				createErrorBody("VALIDATION_ERROR", eventIdCheck.message),
				{ status: 400 },
			);
		}

		const identityCheck = parseWsIdentityHeaders(request.headers);
		if (!identityCheck.ok) {
			return Response.json(
				createErrorBody("VALIDATION_ERROR", identityCheck.message),
				{ status: 400 },
			);
		}

		const { userId, role } = identityCheck;
		if (
			this.ctx.getWebSockets(`user:${userId}`).length >=
			MAX_WS_CONNECTIONS_PER_USER
		) {
			return Response.json(
				createErrorBody(
					"RATE_LIMITED",
					"Too many active WebSocket connections",
				),
				{ status: 429 },
			);
		}

		const stored = this.readStoredState();
		const roomEvent = this.resolveRoomEventId(stored, eventIdCheck.eventId);
		if (!roomEvent.ok) {
			return Response.json(
				createErrorBody("VALIDATION_ERROR", roomEvent.message),
				{ status: 400 },
			);
		}

		let currentSnapshot = stored.snapshot;
		let currentVersion = stored.version;

		if (currentSnapshot === undefined || currentVersion === undefined) {
			const built = await this.ensureInitialSnapshot(roomEvent.eventId);
			if (!built) {
				return Response.json(createErrorBody("NOT_FOUND", "Event not found"), {
					status: 404,
				});
			}
			currentSnapshot = built.snapshot;
			currentVersion = built.version;
		}

		// Kiểm tra lại giới hạn 5 kết nối/user phòng trường hợp nhiều yêu cầu nâng cấp chạy song song khi chờ D1.
		if (
			this.ctx.getWebSockets(`user:${userId}`).length >=
			MAX_WS_CONNECTIONS_PER_USER
		) {
			return Response.json(
				createErrorBody(
					"RATE_LIMITED",
					"Too many active WebSocket connections",
				),
				{ status: 429 },
			);
		}

		const pair = new WebSocketPair();
		const [client, server] = Object.values(pair) as [WebSocket, WebSocket];
		const tags = [`role:${role}`, `user:${userId}`];

		this.ctx.acceptWebSocket(server, tags);

		const helloFrame = JSON.stringify(
			wsHelloMessageSchema.parse({
				type: "hello",
				version: currentVersion,
			}),
		);
		const [indFrame, teamFrame] = buildWsSnapshotPayloads(
			currentSnapshot,
			currentVersion,
			{
				id: userId,
				role,
			},
		);
		this.sendFramesToSocket(server, [helloFrame, indFrame, teamFrame]);

		return new Response(null, { status: 101, webSocket: client });
	}

	private sendFramesToSocket(ws: WebSocket, frames: readonly string[]): void {
		try {
			for (const frame of frames) {
				ws.send(frame);
			}
		} catch {
			try {
				ws.close(1011, "Send failed");
			} catch {
				// Bỏ qua nếu socket đã hỏng hoàn toàn
			}
		}
	}
}
