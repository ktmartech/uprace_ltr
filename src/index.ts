import { type HealthResponse, healthResponseSchema } from "@shared/health";
import { Hono } from "hono";
import { type AuthRouteOptions, createAuthRoutes } from "./auth/oauth";
import { scheduled as defaultScheduled } from "./cron";
import { type Env, envConfigMiddleware } from "./env";
import {
	type AppEnvConfig,
	appCsrf,
	appEtag,
	appRequestId,
	appSecureHeaders,
	createSafeLogger,
	handleAppError,
	handleNotFound,
} from "./middleware/common";
import { createEventsRoutes, type EventsRouteOptions } from "./routes/events";
import {
	createLeaderboardRoutes,
	type LeaderboardRouteOptions,
} from "./routes/leaderboard";
import { createLiveRoutes, type LiveRouteOptions } from "./routes/live";
import { createMeRoutes } from "./routes/me";
import {
	createMeActivitiesRoutes,
	type MeActivitiesRouteOptions,
} from "./routes/me-activities";
import {
	createWebhookRoutes,
	type WebhookRouteOptions,
} from "./routes/webhooks";
import { notifyLeaderboard } from "./services/notify-leaderboard";

export interface AppOptions
	extends AuthRouteOptions,
		WebhookRouteOptions,
		EventsRouteOptions,
		LeaderboardRouteOptions,
		LiveRouteOptions,
		MeActivitiesRouteOptions {
	readonly requestLogSink?: (line: string) => void;
}

export function createApp(options: AppOptions = {}) {
	const instance = new Hono<AppEnvConfig>();

	// 1. Header bảo mật (CSP, X-Content-Type-Options...), Request ID & Safe Logger bọc ngoài cùng
	instance.use("*", appSecureHeaders);
	instance.use("*", appRequestId);
	instance.use("*", createSafeLogger(options.requestLogSink));

	// 2. Kiểm tra cấu hình/secrets một lần mỗi isolate trước khi chạy logic nghiệp vụ (T1.2)
	instance.use("*", envConfigMiddleware);

	// 3. Chống CSRF cho phương thức ghi trên các route trình duyệt (loại trừ /webhooks/*)
	instance.use("/api/*", appCsrf);
	instance.use("/auth/*", appCsrf);

	// 4. ETag cho phản hồi GET trên /api/*
	instance.use("/api/*", appEtag);

	instance.notFound(handleNotFound);
	instance.onError(handleAppError);

	instance.get("/api/health", (c) => {
		const payload: HealthResponse = healthResponseSchema.parse({ ok: true });
		return c.json(payload);
	});

	// 5. Đăng nhập Strava OAuth + đăng xuất (T1.8)
	instance.route("/auth", createAuthRoutes(options));

	// 6. Hồ sơ người dùng & consent (T1.9)
	instance.route("/api/me", createMeRoutes());

	// 7. Sự kiện, BXH, đội, tiến độ, hoạt động cá nhân & WebSocket live (T3.3–T3.10)
	instance.route("/api/events", createMeActivitiesRoutes(options));
	instance.route("/api/events", createLeaderboardRoutes(options));
	instance.route(
		"/api/events",
		createLiveRoutes({
			logSink: options.logSink ?? options.requestLogSink,
		}),
	);
	instance.route(
		"/api/events",
		createEventsRoutes({
			...options,
			onLeaderboardChanged:
				options.onLeaderboardChanged ??
				(async (env, eventIds, userId) => {
					await notifyLeaderboard(env, eventIds, [userId], {
						logSink: options.logSink ?? options.requestLogSink,
					});
				}),
		}),
	);

	// 8. Strava Webhook — ngoài CSRF/session (T2.8)
	instance.route("/webhooks", createWebhookRoutes(options));

	return instance;
}

export const app = createApp();
export const scheduled: ExportedHandlerScheduledHandler<Env> = async (
	controller,
	env,
	ctx,
) => {
	await defaultScheduled(controller, env, ctx);
};

export { LeaderboardRoom } from "./do/leaderboard-room";

export default {
	fetch: app.fetch,
	scheduled,
} satisfies ExportedHandler<Env>;
