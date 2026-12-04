import type { RandomBytesSource } from "@shared/slug";
import { Hono, type MiddlewareHandler } from "hono";
import { requireAdmin, requireAuth } from "../../auth/session";
import type { Env } from "../../env";
import type { AppEnvConfig } from "../../middleware/common";
import type { ActivitySource } from "../../sources/activity-source";
import {
	createAdminEventAuditRoutes,
	createAdminSystemAuditRoutes,
} from "./audit";
import { createAdminCoverRoutes } from "./cover";
import { createAdminEventsRoutes } from "./events";
import { createAdminHealthRoutes } from "./health";
import { createAdminMembersRoutes } from "./members";
import { createAdminModerationRoutes } from "./moderation";
import { createAdminReconciliationRoutes } from "./reconciliation";
import { createAdminReviewRoutes } from "./review";

export interface AdminRouteOptions {
	readonly now?: () => number;
	readonly stravaFetch?: typeof fetch;
	readonly activitySource?: ActivitySource;
	readonly logSink?: (line: string) => void;
	readonly randomBytes?: RandomBytesSource;
	readonly onLeaderboardChanged?: (
		env: Env,
		eventIds: readonly number[],
		userIds?: readonly number[],
	) => Promise<void> | void;
}

const adminNoStoreHeader: MiddlewareHandler<AppEnvConfig> = async (c, next) => {
	c.header("Cache-Control", "private, no-store");
	await next();
};

/**
 * Router gốc `/api/admin` (T4.2, rule 06 §Admin, docs/07 §5):
 * Gắn `Cache-Control: private, no-store`, `requireAuth` và `requireAdmin` MỘT LẦN ở đầu router;
 * các handler con không tự kiểm `role` bằng tay.
 */
export function createAdminRoutes(options: AdminRouteOptions = {}) {
	const admin = new Hono<AppEnvConfig>();

	admin.use("*", adminNoStoreHeader);
	admin.use("*", requireAuth);
	admin.use("*", requireAdmin);

	admin.route("/health", createAdminHealthRoutes(options));
	admin.route("/audit", createAdminSystemAuditRoutes(options));
	admin.route("/events", createAdminReconciliationRoutes(options));
	admin.route("/events", createAdminEventsRoutes(options));
	admin.route("/events", createAdminCoverRoutes(options));
	admin.route("/events", createAdminReviewRoutes(options));
	admin.route("/events", createAdminEventAuditRoutes(options));
	admin.route("/", createAdminMembersRoutes(options));
	admin.route("/", createAdminModerationRoutes(options));

	return admin;
}
