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
import {
	type ActivitiesRouteOptions,
	createActivitiesRoutes,
} from "./routes/activities";
import {
	type AdminRouteOptions,
	createAdminRoutes,
} from "./routes/admin/index";
import { createBoardsPublicRoutes } from "./routes/boards-public";
import { createEventActivitiesRoutes } from "./routes/event-activities";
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
import { createOpsRoutes, type OpsRouteOptions } from "./routes/ops";
import { createPublicRoutes } from "./routes/public";
import { createStatsRoutes, type StatsRouteOptions } from "./routes/stats";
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
		MeActivitiesRouteOptions,
		ActivitiesRouteOptions,
		OpsRouteOptions,
		StatsRouteOptions {
	readonly requestLogSink?: (line: string) => void;
	readonly clubActivitiesMaxPerMinute?: number;
	readonly randomBytes?: AdminRouteOptions["randomBytes"];
	readonly activitySource?: AdminRouteOptions["activitySource"];
	readonly onAdminLeaderboardChanged?: AdminRouteOptions["onLeaderboardChanged"];
}

export function createApp(options: AppOptions = {}) {
	const instance = new Hono<AppEnvConfig>();
	const resolvedLogSink = options.logSink ?? options.requestLogSink;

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

	// 6. Hồ sơ người dùng, consent, kháng nghị, đồng bộ lại & xoá tài khoản (T1.9, T4.8, T4.13)
	instance.route(
		"/api/me",
		createMeRoutes({
			now: options.now,
			stravaFetch: options.stravaFetch,
			logSink: resolvedLogSink,
			runBackfill: options.runBackfill,
		}),
	);

	// Xem trước sự kiện cho khách chưa đăng nhập (docs/24 §5.1)
	instance.route("/api/public", createPublicRoutes());

	// 7. Dashboard tổng quan CLB & chi tiết hoạt động theo tier + streams (T4.10, T4.11)
	instance.route("/api/stats", createStatsRoutes(options));
	instance.route("/api/activities", createActivitiesRoutes(options));

	// 8. Sự kiện, bảng thi đấu, BXH, đội, tiến độ, nhật ký & WebSocket live (T3.3–T3.10, T4.4, T4.10)
	instance.route("/api/events", createMeActivitiesRoutes(options));
	instance.route(
		"/api/events",
		createEventActivitiesRoutes({
			now: options.now,
			maxPerMinute: options.clubActivitiesMaxPerMinute,
		}),
	);
	instance.route("/api/events", createBoardsPublicRoutes(options));
	instance.route("/api/events", createLeaderboardRoutes(options));
	instance.route(
		"/api/events",
		createLiveRoutes({
			logSink: resolvedLogSink,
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
						logSink: resolvedLogSink,
					});
				}),
		}),
	);

	// 9. Quản trị & vận hành `/api/admin/*` (T4.2–T4.9, T4.12, T4.13, T5.1)
	instance.route(
		"/api/admin",
		createAdminRoutes({
			now: options.now,
			stravaFetch: options.stravaFetch,
			activitySource: options.activitySource,
			logSink: resolvedLogSink,
			randomBytes: options.randomBytes,
			onLeaderboardChanged:
				options.onAdminLeaderboardChanged ??
				(options.onLeaderboardChanged
					? async (env, eventIds, userIds) => {
							await options.onLeaderboardChanged?.(
								env,
								eventIds,
								userIds?.[0] ?? 0,
							);
						}
					: undefined),
		}),
	);

	// 10. Giám sát vận hành tự động ngoài `/api/admin` (`Bearer OPS_TOKEN` — T5.2, docs/07 §5.1)
	instance.route("/api/ops", createOpsRoutes({ now: options.now }));

	// 11. Strava Webhook — ngoài CSRF/session (T2.8)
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
