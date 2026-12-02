/**
 * Route nâng cấp WebSocket trực tiếp cho BXH real-time (`GET /api/events/:slug/live` — `T3.9`,
 * `docs/03 §3`, `docs/07 §3–4, §6`, `docs/19 §5, §7`, rule 06, rule 07).
 *
 * Thứ tự bảo vệ bắt buộc trước khi chuyển tiếp sang Durable Object `LeaderboardRoom`:
 * 1) `requireAuth` (`401 UNAUTHENTICATED` nếu thiếu/hết hạn phiên `sid`).
 * 2) `requireConsent` (`403 CONSENT_REQUIRED` nếu chưa đồng ý `CONSENT_VERSION`).
 * 3) Chống CSWSH: `Origin` bắt buộc tồn tại và khớp tuyệt đối `new URL(env.APP_URL).origin` (`403 FORBIDDEN`).
 * 4) Kiểm tra `Upgrade: websocket` (`426` kèm `Upgrade: websocket` nếu thiếu/sai).
 * 5) `loadVisibleEvent` (`404 NOT_FOUND` nếu sự kiện không tồn tại hoặc đang ẩn/nháp/khoá với member) + kiểm tra binding `LEADERBOARD`.
 * 6) Dựng `Headers` sạch hoàn toàn từ allowlist handshake — tuyệt đối KHÔNG chuyển tiếp `Cookie` hay `x-user-*` từ client sang DO.
 */

import { AppError, createErrorBody } from "@shared/errors";
import { Hono } from "hono";
import { requireAuth } from "../auth/session";
import { getLeaderboardRoomStub } from "../do/leaderboard-room";
import type { AppEnvConfig } from "../middleware/common";
import { requireConsent } from "../middleware/consent";
import { loadVisibleEvent } from "../services/event-access";

export interface LiveRouteOptions {
	readonly logSink?: (line: string) => void;
}

const ALLOWED_WS_HANDSHAKE_HEADERS = [
	"Upgrade",
	"Connection",
	"Sec-WebSocket-Key",
	"Sec-WebSocket-Version",
	"Sec-WebSocket-Extensions",
	"Sec-WebSocket-Protocol",
] as const;

function isMatchingAppOrigin(
	originHeader: string | undefined,
	appUrl: string,
): boolean {
	if (typeof originHeader !== "string") {
		return false;
	}
	const trimmed = originHeader.trim();
	if (trimmed.length === 0 || trimmed === "null") {
		return false;
	}
	try {
		const reqOriginUrl = new URL(trimmed);
		const appOriginUrl = new URL(appUrl);
		if (trimmed !== reqOriginUrl.origin) {
			return false;
		}
		return reqOriginUrl.origin === appOriginUrl.origin;
	} catch {
		return false;
	}
}

export function createLiveRoutes(options: LiveRouteOptions = {}) {
	const routes = new Hono<AppEnvConfig>();
	const logSink = options.logSink ?? ((line: string) => console.error(line));

	// Chỉ gắn middleware theo từng route — tuyệt đối không dùng `routes.use("*", ...)` để tránh ảnh hưởng các router cùng mount `/api/events`
	routes.get("/:slug/live", requireAuth, requireConsent, async (c) => {
		const user = c.get("user");
		if (!user) {
			throw new AppError("UNAUTHENTICATED", 401, "Authentication required");
		}

		// Chống Cross-Site WebSocket Hijacking (CSWSH): cookie `SameSite=Lax` vẫn gửi theo kết nối WS khác site nếu không kiểm `Origin`
		const origin = c.req.header("Origin");
		if (!isMatchingAppOrigin(origin, c.env.APP_URL)) {
			throw new AppError(
				"FORBIDDEN",
				403,
				"Cross-origin WebSocket upgrade forbidden",
			);
		}

		if (c.req.header("Upgrade")?.toLowerCase() !== "websocket") {
			return Response.json(
				createErrorBody("VALIDATION_ERROR", "Expected Upgrade: websocket"),
				{
					status: 426,
					headers: {
						Upgrade: "websocket",
						"Cache-Control": "private, no-store",
					},
				},
			);
		}

		const event = await loadVisibleEvent(c.env.DB, c.req.param("slug"), user);
		if (
			event.published !== 1 ||
			event.status === "draft" ||
			event.blocked_at !== null
		) {
			throw new AppError("NOT_FOUND", 404, "Event not found");
		}

		if (!c.env.LEADERBOARD) {
			throw new AppError(
				"CONFIG_ERROR",
				500,
				"LEADERBOARD Durable Object binding is not configured",
			);
		}

		// Sanitized headers: chỉ giữ header bắt tay WebSocket chuẩn + danh tính đã xác thực ở tầng Worker
		const forwardHeaders = new Headers();
		for (const headerName of ALLOWED_WS_HANDSHAKE_HEADERS) {
			const value = c.req.header(headerName);
			if (value !== undefined) {
				forwardHeaders.set(headerName, value);
			}
		}
		forwardHeaders.set("x-event-id", String(event.id));
		forwardHeaders.set("x-user-id", String(user.id));
		forwardHeaders.set("x-user-role", user.role);

		const stub = getLeaderboardRoomStub(c.env.LEADERBOARD, event.id);
		let doRes: Response;
		try {
			doRes = await stub.fetch(
				new Request("https://do.internal/ws", {
					method: "GET",
					headers: forwardHeaders,
				}),
			);
		} catch (err) {
			try {
				logSink(
					JSON.stringify({
						level: "error",
						event: "leaderboard_live_upgrade_error",
						eventId: event.id,
						errorCode: err instanceof AppError ? err.code : "DO_UPGRADE_FAILED",
					}),
				);
			} catch {
				// Bỏ qua lỗi ghi log
			}
			throw new AppError(
				"INTERNAL",
				500,
				"Live leaderboard service unavailable",
			);
		}

		// Bọc lại `Headers` khả biến để middleware ngoài cùng (`appSecureHeaders`) có thể gắn header bảo mật mà không đụng lỗi immutable headers của workerd
		if (doRes.status === 101 && doRes.webSocket) {
			return new Response(null, {
				status: 101,
				webSocket: doRes.webSocket,
				headers: new Headers(doRes.headers),
			});
		}

		return new Response(doRes.body, {
			status: doRes.status,
			statusText: doRes.statusText,
			headers: new Headers(doRes.headers),
		});
	});

	return routes;
}
