import {
	AppError,
	createErrorBody,
	type ErrorCode,
	type ErrorHttpStatus,
	formatZodErrorMessage,
} from "@shared/errors";
import { redactWebhookPathSecret } from "@shared/webhooks";
import type { ErrorHandler, MiddlewareHandler, NotFoundHandler } from "hono";
import { csrf } from "hono/csrf";
import { etag, RETAINED_304_HEADERS } from "hono/etag";
import { HTTPException } from "hono/http-exception";
import { type RequestIdVariables, requestId } from "hono/request-id";
import {
	type SecureHeadersVariables,
	secureHeaders,
} from "hono/secure-headers";
import { z } from "zod";
import type { AuthUser } from "../auth/session";
import type { Env } from "../env";

export interface AppVariables
	extends RequestIdVariables,
		SecureHeadersVariables {
	user?: AuthUser;
	sessionId?: string;
}

export interface AppEnvConfig {
	Bindings: Env;
	Variables: AppVariables;
}

const SENSITIVE_QUERY_KEYS = new Set([
	"code",
	"state",
	"token",
	"access_token",
	"refresh_token",
	"hub.verify_token",
]);

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/**
 * Chỉ giữ pathname + query đã che các tham số nhạy cảm (OAuth code/state, verify_token...).
 * Tuyệt đối không đụng tới hay in ra header Cookie / Authorization / Set-Cookie.
 */
export function sanitizeRequestPathForLog(rawUrl: string): string {
	try {
		const parsed = new URL(rawUrl);
		// Che đoạn secret của callback webhook (`/webhooks/strava/<secret>`, review S1)
		const safePathname = redactWebhookPathSecret(parsed.pathname);
		if (parsed.searchParams.size === 0) {
			return safePathname;
		}
		const safeParams = new URLSearchParams();
		for (const [key, value] of parsed.searchParams.entries()) {
			safeParams.append(
				key,
				SENSITIVE_QUERY_KEYS.has(key.toLowerCase()) ? "[REDACTED]" : value,
			);
		}
		return `${safePathname}?${safeParams.toString()}`;
	} catch {
		return "[invalid-url]";
	}
}

export const appSecureHeaders: MiddlewareHandler<AppEnvConfig> = secureHeaders({
	contentSecurityPolicy: {
		defaultSrc: ["'self'"],
		scriptSrc: ["'self'"],
		styleSrc: ["'self'", "'unsafe-inline'"],
		imgSrc: [
			"'self'",
			"data:",
			"https://*.cloudfront.net",
			"https://*.strava.com",
			"https://*.googleusercontent.com",
			"https://*.fbcdn.net",
			"https://*.fbsbx.com",
			"https://graph.facebook.com",
			"https://*.tile.openstreetmap.org",
			"https://*.basemaps.cartocdn.com",
		],
		fontSrc: ["'self'"],
		connectSrc: ["'self'", "wss:", "ws:"],
		frameAncestors: ["'none'"],
		baseUri: ["'self'"],
		formAction: ["'self'"],
		objectSrc: ["'none'"],
	},
	xFrameOptions: "DENY",
	xContentTypeOptions: "nosniff",
	referrerPolicy: "strict-origin-when-cross-origin",
});

export const appRequestId: MiddlewareHandler<AppEnvConfig> = requestId();

/**
 * Logger an toàn: chỉ ghi method, path đã lọc tham số nhạy cảm, status, thời gian xử lý và requestId.
 * Không bao giờ ghi header `Cookie`, `Authorization` hay `Set-Cookie`.
 * Đồng thời chuẩn hoá lỗi phi-Error (vd `throw "string"`) thành `Error` để `app.onError` luôn bắt được.
 */
export function createSafeLogger(
	sink: (line: string) => void = (line) => console.info(line),
): MiddlewareHandler<AppEnvConfig> {
	return async (c, next) => {
		const startedAt = performance.now();
		try {
			await next();
		} catch (err) {
			if (err instanceof Error) {
				throw err;
			}
			throw new Error("Non-Error value thrown during request handling");
		} finally {
			const durationMs =
				Math.round((performance.now() - startedAt) * 100) / 100;
			const reqId = c.get("requestId") ?? "-";
			const safePath = sanitizeRequestPathForLog(c.req.url);
			const status = c.res ? c.res.status : 500;
			sink(
				JSON.stringify({
					level: "info",
					requestId: reqId,
					method: c.req.method,
					path: safePath,
					status,
					durationMs,
				}),
			);
		}
	};
}

function isTrustedOrigin(
	origin: string,
	requestUrl: string,
	appUrl: string | undefined,
): boolean {
	try {
		if (origin === new URL(requestUrl).origin) {
			return true;
		}
		if (appUrl && origin === new URL(appUrl).origin) {
			return true;
		}
		return false;
	} catch {
		return false;
	}
}

const honoFormCsrf = csrf({
	origin: (origin, c) =>
		isTrustedOrigin(
			origin,
			c.req.url,
			(c.env as Partial<Env> | undefined)?.APP_URL,
		),
});

/**
 * Chống CSRF cho các phương thức ghi (POST, PUT, PATCH, DELETE) trên `/api/*` và `/auth/*`:
 * 1. Chặn ngay nếu `Sec-Fetch-Site: cross-site` hoặc `Origin` khác origin ứng dụng (kể cả JSON).
 * 2. Uỷ quyền `hono/csrf` để chặn form/text/empty-body POST không có `Origin` hoặc `Sec-Fetch-Site: same-origin`.
 */
export const appCsrf: MiddlewareHandler<AppEnvConfig> = async (c, next) => {
	if (SAFE_METHODS.has(c.req.method.toUpperCase())) {
		await next();
		return;
	}

	const secFetchSite = c.req.header("sec-fetch-site");
	if (
		secFetchSite !== undefined &&
		secFetchSite !== "same-origin" &&
		secFetchSite !== "none"
	) {
		throw new AppError("FORBIDDEN", 403, "Cross-site request forbidden");
	}

	const origin = c.req.header("origin");
	if (
		origin !== undefined &&
		!isTrustedOrigin(origin, c.req.url, c.env?.APP_URL)
	) {
		throw new AppError("FORBIDDEN", 403, "Cross-origin request forbidden");
	}

	try {
		await honoFormCsrf(c, next);
	} catch (err) {
		if (err instanceof HTTPException && err.status === 403) {
			throw new AppError("FORBIDDEN", 403, "CSRF validation failed");
		}
		throw err;
	}
};

const honoEtag = etag({
	retainedHeaders: [...RETAINED_304_HEADERS, "x-request-id"],
});

export const appEtag: MiddlewareHandler<AppEnvConfig> = async (c, next) => {
	if (c.req.path === "/api/ops" || c.req.path.startsWith("/api/ops/")) {
		await next();
		return;
	}
	await honoEtag(c, next);
};

function mapHttpExceptionStatus(status: number): {
	code: ErrorCode;
	status: ErrorHttpStatus;
	defaultMessage: string;
} {
	switch (status) {
		case 400:
			return {
				code: "VALIDATION_ERROR",
				status: 400,
				defaultMessage: "Malformed or invalid request",
			};
		case 401:
			return {
				code: "UNAUTHENTICATED",
				status: 401,
				defaultMessage: "Authentication required",
			};
		case 403:
			return {
				code: "FORBIDDEN",
				status: 403,
				defaultMessage: "Access denied",
			};
		case 404:
			return {
				code: "NOT_FOUND",
				status: 404,
				defaultMessage: "Resource not found",
			};
		case 429:
			return {
				code: "RATE_LIMITED",
				status: 429,
				defaultMessage: "Too many requests",
			};
		default:
			if (status >= 400 && status < 500) {
				return {
					code: "VALIDATION_ERROR",
					status: 400,
					defaultMessage: "Invalid request",
				};
			}
			return {
				code: "INTERNAL",
				status: 500,
				defaultMessage: "Internal server error",
			};
	}
}

export const handleNotFound: NotFoundHandler<AppEnvConfig> = (c) => {
	return c.json(createErrorBody("NOT_FOUND", "Route not found"), 404);
};

export const handleAppError: ErrorHandler<AppEnvConfig> = (err, c) => {
	if (err instanceof AppError) {
		if (err.status >= 500) {
			console.error(
				JSON.stringify({
					level: "error",
					requestId: c.get("requestId") ?? "-",
					code: err.code,
					message: err.message,
				}),
			);
		}
		return c.json(err.toJSON(), err.status);
	}

	if (err instanceof z.ZodError) {
		return c.json(
			createErrorBody("VALIDATION_ERROR", formatZodErrorMessage(err)),
			400,
		);
	}

	if (err instanceof HTTPException) {
		const mapped = mapHttpExceptionStatus(err.status);
		const safeMessage =
			mapped.status < 500 && err.message.trim().length > 0
				? err.message
				: mapped.defaultMessage;
		return c.json(createErrorBody(mapped.code, safeMessage), mapped.status);
	}

	// Lỗi không lường trước: log tên lỗi nội bộ + requestId, KHÔNG lộ message/stack ra client
	console.error(
		JSON.stringify({
			level: "error",
			requestId: c.get("requestId") ?? "-",
			code: "INTERNAL",
			errorName: err.name,
		}),
	);
	return c.json(createErrorBody("INTERNAL", "Internal server error"), 500);
};
