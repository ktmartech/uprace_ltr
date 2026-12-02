import { AppError } from "@shared/errors";
import { CONSENT_VERSION } from "@shared/me";
import type { MiddlewareHandler } from "hono";
import type { AppEnvConfig } from "./common";

/**
 * Yêu cầu người dùng đã đăng nhập VÀ đã đồng ý điều khoản bản hiện hành (`CONSENT_VERSION`).
 * - Khi đi sau `requireAuth`, `user.consent_version` đã có sẵn từ JOIN `getSession()` (0 truy vấn D1 phụ).
 * - Nếu `user` được khởi tạo thủ công mà thiếu `consent_version`, tự đọc `users.consent_version` từ D1.
 * - Người bị chặn (`user_blocks`) vẫn qua được middleware này để xem sự kiện/BXH/tiến độ (BR-19).
 */
export const requireConsent: MiddlewareHandler<AppEnvConfig> = async (
	c,
	next,
) => {
	const user = c.get("user");
	if (!user) {
		throw new AppError("UNAUTHENTICATED", 401, "Authentication required");
	}

	let consentVersion: number | null;
	if (user.consent_version !== undefined) {
		consentVersion = user.consent_version;
	} else {
		const row = await c.env.DB.prepare(
			"SELECT consent_version FROM users WHERE id = ?1",
		)
			.bind(user.id)
			.first<{ consent_version: number | null }>();
		consentVersion = row?.consent_version ?? null;
	}

	if (consentVersion !== CONSENT_VERSION) {
		throw new AppError(
			"CONSENT_REQUIRED",
			403,
			"Consent to current terms is required",
		);
	}

	await next();
};
