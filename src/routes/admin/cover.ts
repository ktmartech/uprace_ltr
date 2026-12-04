import { AppError } from "@shared/errors";
import {
	EVENT_COVER_MAX_BYTES,
	eventCoverResponseSchema,
} from "@shared/event-cover";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import type { AppEnvConfig } from "../../middleware/common";
import { loadAdminEvent, parsePositiveIntId } from "../../services/admin-event";
import { prepareAuditInsert } from "../../services/audit";
import {
	coverResponse,
	parseCoverUpload,
	prepareDeleteCover,
	prepareReplaceCover,
} from "../../services/event-cover";
import type { AdminRouteOptions } from "./index";

async function loadEditableEvent(db: D1Database, rawId: string | undefined) {
	const event = await loadAdminEvent(db, parsePositiveIntId(rawId));
	if (event.status === "finalized") {
		throw new AppError(
			"EVENT_FINALIZED",
			409,
			"Finalized events cannot be edited",
		);
	}
	return event;
}

/** `/api/admin/events/:id/cover` — router gốc đã gắn `requireAuth` + `requireAdmin`. */
export function createAdminCoverRoutes(options: AdminRouteOptions = {}) {
	const routes = new Hono<AppEnvConfig>();
	const nowFn = options.now ?? (() => Math.floor(Date.now() / 1000));

	routes.get("/:id/cover", async (c) => {
		const id = parsePositiveIntId(c.req.param("id"));
		return coverResponse(c.env.DB, id, "private, no-store");
	});

	routes.put(
		"/:id/cover",
		bodyLimit({
			maxSize: EVENT_COVER_MAX_BYTES,
			onError: () => {
				throw new AppError(
					"VALIDATION_ERROR",
					400,
					`Cover image exceeds ${EVENT_COVER_MAX_BYTES} bytes`,
				);
			},
		}),
		async (c) => {
			const db = c.env.DB;
			const adminId = c.get("user")?.id ?? 0;
			const event = await loadEditableEvent(db, c.req.param("id"));
			const bytes = new Uint8Array(await c.req.arrayBuffer());
			const type = parseCoverUpload(c.req.header("content-type"), bytes);
			const version = Date.now();

			await db.batch([
				...prepareReplaceCover(db, {
					eventId: event.id,
					type,
					bytes,
					version,
					adminId,
				}),
				prepareAuditInsert(db, {
					eventId: event.id,
					actor: { id: adminId, role: "admin" },
					action: "update_event",
					targetType: "event",
					targetId: event.id,
					result: "cover_updated",
					payload: { content_type: type, byte_size: bytes.byteLength },
					nowSec: nowFn(),
				}),
			]);

			return c.json(eventCoverResponseSchema.parse({ cover_version: version }));
		},
	);

	// Dự án không có route DELETE dưới /api/admin (BR-21) nên gỡ ảnh dùng POST
	routes.post("/:id/cover/remove", async (c) => {
		const db = c.env.DB;
		const adminId = c.get("user")?.id ?? 0;
		const event = await loadEditableEvent(db, c.req.param("id"));
		await db.batch([
			...prepareDeleteCover(db, event.id),
			prepareAuditInsert(db, {
				eventId: event.id,
				actor: { id: adminId, role: "admin" },
				action: "update_event",
				targetType: "event",
				targetId: event.id,
				result: "cover_removed",
				nowSec: nowFn(),
			}),
		]);
		return c.json(eventCoverResponseSchema.parse({ cover_version: null }));
	});

	return routes;
}
