import {
	type AuditAction,
	type AuditLogListResponse,
	type AuditLogRow,
	auditLogListResponseSchema,
	eventAuditLogQuerySchema,
	systemAuditLogQuerySchema,
} from "@shared/audit";
import { AppError } from "@shared/errors";
import { Hono, type MiddlewareHandler } from "hono";
import { requireAdmin } from "../../auth/session";
import type { AppEnvConfig } from "../../middleware/common";
import { validateRequest } from "../../middleware/validate";
import { loadAdminEvent, parsePositiveIntId } from "../../services/admin-event";
import type { AdminRouteOptions } from "./index";

interface ParsedAuditCursor {
	readonly createdAt: number;
	readonly id: number;
}

interface EventAuditDbRow {
	id: number;
	event_id: number | null;
	actor_user_id: number | null;
	actor_display_name: string | null;
	actor_role: string | null;
	action: AuditAction;
	target_type: string | null;
	target_id: string | null;
	reason: string | null;
	result: string | null;
	payload_json: string | null;
	created_at: number;
}

interface SystemAuditDbRow extends EventAuditDbRow {
	event_slug: string | null;
	event_name: string | null;
}

const CURSOR_RE = /^(-?\d+):([1-9]\d*)$/;

const FORBIDDEN_STRAVA_PAYLOAD_KEYS: ReadonlySet<string> = new Set([
	"access_token",
	"refresh_token",
	"access_token_enc",
	"refresh_token_enc",
	"strava_athlete_id",
	"polyline",
	"summary_polyline",
	"latlng",
	"heartrate",
	"splits_metric",
]);

const adminNoStoreHeader: MiddlewareHandler<AppEnvConfig> = async (c, next) => {
	c.header("Cache-Control", "private, no-store");
	await next();
};

export function parseAuditCursor(raw: string): ParsedAuditCursor {
	const match = CURSOR_RE.exec(raw);
	if (!match || match[1] === undefined || match[2] === undefined) {
		throw new AppError(
			"VALIDATION_ERROR",
			400,
			"cursor: Invalid pagination cursor",
		);
	}

	const createdAt = Number(match[1]);
	const id = Number(match[2]);
	if (
		!Number.isSafeInteger(createdAt) ||
		String(createdAt) !== match[1] ||
		!Number.isSafeInteger(id) ||
		id <= 0
	) {
		throw new AppError(
			"VALIDATION_ERROR",
			400,
			"cursor: Invalid pagination cursor",
		);
	}

	return { createdAt, id };
}

function sanitizeAuditPayloadValue(value: unknown): unknown {
	if (Array.isArray(value)) {
		return value.map((item) => sanitizeAuditPayloadValue(item));
	}
	if (value !== null && typeof value === "object") {
		const cleaned: Record<string, unknown> = {};
		for (const [k, v] of Object.entries(value)) {
			if (!FORBIDDEN_STRAVA_PAYLOAD_KEYS.has(k)) {
				cleaned[k] = sanitizeAuditPayloadValue(v);
			}
		}
		return cleaned;
	}
	return value;
}

export function parseSafeAuditPayload(
	payloadJson: string | null,
): Record<string, unknown> | null {
	if (payloadJson === null || payloadJson.length === 0) {
		return null;
	}
	try {
		const parsed: unknown = JSON.parse(payloadJson);
		if (
			parsed === null ||
			typeof parsed !== "object" ||
			Array.isArray(parsed)
		) {
			return null;
		}
		return sanitizeAuditPayloadValue(parsed) as Record<string, unknown>;
	} catch {
		return null;
	}
}

function mapEventAuditRow(row: EventAuditDbRow): AuditLogRow {
	return {
		id: row.id,
		event_id: row.event_id,
		actor_user_id: row.actor_user_id,
		actor_display_name: row.actor_display_name,
		actor_role: row.actor_role,
		action: row.action,
		target_type: row.target_type,
		target_id: row.target_id,
		reason: row.reason,
		result: row.result,
		payload: parseSafeAuditPayload(row.payload_json),
		created_at: row.created_at,
	};
}

function mapSystemAuditRow(row: SystemAuditDbRow): AuditLogRow {
	return {
		...mapEventAuditRow(row),
		event_slug: row.event_slug,
		event_name: row.event_name,
	};
}

/**
 * Router nhật ký quyết định theo sự kiện (`T4.9`, mount tại `/api/admin/events`):
 * - `GET /:id/audit-log` (mới nhất trước, dùng `idx_audit_event_created`)
 * - Bất biến: tuyệt đối KHÔNG có `PATCH`/`PUT`/`DELETE`.
 */
export function createAdminEventAuditRoutes(
	_options: AdminRouteOptions = {},
): Hono<AppEnvConfig> {
	const routes = new Hono<AppEnvConfig>();

	routes.use("*", adminNoStoreHeader);
	routes.use("*", requireAdmin);

	routes.get(
		"/:id/audit-log",
		validateRequest("query", eventAuditLogQuerySchema),
		async (c) => {
			const eventId = parsePositiveIntId(c.req.param("id"), "id");
			const query = c.req.valid("query");
			const cursor =
				query.cursor !== undefined ? parseAuditCursor(query.cursor) : null;

			await loadAdminEvent(c.env.DB, eventId);

			const conditions: string[] = ["al.event_id = ?1"];
			const bindArgs: (string | number)[] = [eventId];

			if (query.action !== undefined) {
				bindArgs.push(query.action);
				conditions.push(`al.action = ?${bindArgs.length}`);
			}

			if (query.actor !== undefined) {
				bindArgs.push(query.actor);
				conditions.push(`al.actor_user_id = ?${bindArgs.length}`);
			}

			if (query.target !== undefined) {
				bindArgs.push(query.target);
				const targetIdx = bindArgs.length;
				conditions.push(
					`(al.target_id = ?${targetIdx} OR (al.target_type || ':' || al.target_id) = ?${targetIdx})`,
				);
			}

			if (cursor !== null) {
				bindArgs.push(cursor.createdAt, cursor.id);
				const createdIdx = bindArgs.length - 1;
				const idIdx = bindArgs.length;
				conditions.push(
					`al.created_at <= ?${createdIdx} AND (al.created_at < ?${createdIdx} OR (al.created_at = ?${createdIdx} AND al.id < ?${idIdx}))`,
				);
			}

			const fetchLimit = query.limit + 1;
			bindArgs.push(fetchLimit);
			const limitIdx = bindArgs.length;

			const sql = `SELECT
				al.id,
				al.event_id,
				al.actor_user_id,
				u.display_name AS actor_display_name,
				al.actor_role,
				al.action,
				al.target_type,
				al.target_id,
				al.reason,
				al.result,
				al.payload_json,
				al.created_at
			FROM audit_logs al
			LEFT JOIN users u ON u.id = al.actor_user_id
			WHERE ${conditions.join(" AND ")}
			ORDER BY al.created_at DESC, al.id DESC
			LIMIT ?${limitIdx}`;

			const { results: rows } = await c.env.DB.prepare(sql)
				.bind(...bindArgs)
				.all<EventAuditDbRow>();

			const hasMore = rows.length > query.limit;
			const pageRows = hasMore ? rows.slice(0, query.limit) : rows;
			const lastRow = hasMore ? pageRows[pageRows.length - 1] : undefined;
			const nextCursor = lastRow ? `${lastRow.created_at}:${lastRow.id}` : null;

			const payload: AuditLogListResponse = {
				items: pageRows.map(mapEventAuditRow),
				next_cursor: nextCursor,
			};

			const validated = auditLogListResponseSchema.safeParse(payload);
			if (!validated.success) {
				throw new AppError(
					"INTERNAL",
					500,
					"Event audit log data is inconsistent",
				);
			}

			return c.json(validated.data);
		},
	);

	return routes;
}

/**
 * Router nhật ký quyết định toàn hệ thống (`T4.9`, mount tại `/api/admin/audit`):
 * - `GET /` (gồm cả `event_id IS NULL` như `grant_admin`, `delete_account`, `block_user` global; dùng `idx_audit_created`)
 * - Bất biến: tuyệt đối KHÔNG có `PATCH`/`PUT`/`DELETE`.
 */
export function createAdminSystemAuditRoutes(
	_options: AdminRouteOptions = {},
): Hono<AppEnvConfig> {
	const routes = new Hono<AppEnvConfig>();

	routes.use("*", adminNoStoreHeader);
	routes.use("*", requireAdmin);

	routes.get(
		"/",
		validateRequest("query", systemAuditLogQuerySchema),
		async (c) => {
			const query = c.req.valid("query");
			const cursor =
				query.cursor !== undefined ? parseAuditCursor(query.cursor) : null;

			const conditions: string[] = [];
			const bindArgs: (string | number)[] = [];

			if (query.action !== undefined) {
				bindArgs.push(query.action);
				conditions.push(`al.action = ?${bindArgs.length}`);
			}

			if (cursor !== null) {
				bindArgs.push(cursor.createdAt, cursor.id);
				const createdIdx = bindArgs.length - 1;
				const idIdx = bindArgs.length;
				conditions.push(
					`al.created_at <= ?${createdIdx} AND (al.created_at < ?${createdIdx} OR (al.created_at = ?${createdIdx} AND al.id < ?${idIdx}))`,
				);
			}

			const fetchLimit = query.limit + 1;
			bindArgs.push(fetchLimit);
			const limitIdx = bindArgs.length;

			const whereClause =
				conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";

			const sql = `SELECT
				al.id,
				al.event_id,
				e.slug AS event_slug,
				e.name AS event_name,
				al.actor_user_id,
				u.display_name AS actor_display_name,
				al.actor_role,
				al.action,
				al.target_type,
				al.target_id,
				al.reason,
				al.result,
				al.payload_json,
				al.created_at
			FROM audit_logs al
			LEFT JOIN users u ON u.id = al.actor_user_id
			LEFT JOIN events e ON e.id = al.event_id
			${whereClause}
			ORDER BY al.created_at DESC, al.id DESC
			LIMIT ?${limitIdx}`;

			const { results: rows } = await c.env.DB.prepare(sql)
				.bind(...bindArgs)
				.all<SystemAuditDbRow>();

			const hasMore = rows.length > query.limit;
			const pageRows = hasMore ? rows.slice(0, query.limit) : rows;
			const lastRow = hasMore ? pageRows[pageRows.length - 1] : undefined;
			const nextCursor = lastRow ? `${lastRow.created_at}:${lastRow.id}` : null;

			const payload: AuditLogListResponse = {
				items: pageRows.map(mapSystemAuditRow),
				next_cursor: nextCursor,
			};

			const validated = auditLogListResponseSchema.safeParse(payload);
			if (!validated.success) {
				throw new AppError(
					"INTERNAL",
					500,
					"System audit log data is inconsistent",
				);
			}

			return c.json(validated.data);
		},
	);

	return routes;
}
