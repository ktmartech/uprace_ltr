import { AppError } from "@shared/errors";
import type { MiddlewareHandler } from "hono";
import type { AppEnvConfig } from "../middleware/common";
import { parseAdminAthleteIds } from "./oauth";

/** Chỉ "Chủ hệ thống" (athlete trong `ADMIN_ATHLETE_IDS`) được bổ nhiệm/thu hồi admin. Đặt sau `requireAdmin`. */
export const requireOwner: MiddlewareHandler<AppEnvConfig> = async (
	c,
	next,
) => {
	const user = c.get("user");
	if (
		!user ||
		!parseAdminAthleteIds(c.env.ADMIN_ATHLETE_IDS).has(user.strava_athlete_id)
	) {
		throw new AppError("FORBIDDEN", 403, "System owner access required");
	}
	await next();
};
