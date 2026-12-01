import { z } from "zod";

/**
 * Đoạn path bí mật của callback webhook (`/webhooks/strava/<secret>`): Strava không ký payload nên
 * secret trong path là lớp chặn chính trước kẻ gửi POST giả để đốt quota Strava/D1 (docs/18 §10 review S1).
 */
export const WEBHOOK_PATH_SECRET_RE = /^[A-Za-z0-9_-]{24,128}$/;

/** Che đoạn secret sau `/webhooks/strava/` khi in URL/path ra log hoặc console. */
export function redactWebhookPathSecret(pathOrUrl: string): string {
	return pathOrUrl.replace(/(\/webhooks\/strava\/)[^/?#]+/, "$1[REDACTED]");
}

export const WEBHOOK_OBJECT_TYPES = ["activity", "athlete"] as const;
export const WEBHOOK_ASPECT_TYPES = ["create", "update", "delete"] as const;

const webhookUpdatePrimitiveSchema = z.union([
	z.string(),
	z.boolean(),
	z.number().finite(),
	z.null(),
]);

/**
 * Schema sự kiện Strava Webhook (`POST /webhooks/strava`, docs/05 §3, T2.8).
 * Cho phép trường phụ từ Strava ở cấp gốc không gây lỗi nếu Strava mở rộng đặc tả,
 * nhưng kiểm chặt kiểu của toàn bộ trường bắt buộc.
 */
export const stravaWebhookEventSchema = z.object({
	object_type: z.enum(WEBHOOK_OBJECT_TYPES),
	object_id: z.number().int().positive().safe(),
	aspect_type: z.enum(WEBHOOK_ASPECT_TYPES),
	owner_id: z.number().int().positive().safe(),
	subscription_id: z.number().int().positive().safe(),
	event_time: z.number().int().positive().safe(),
	updates: z.record(z.string(), webhookUpdatePrimitiveSchema).nullish(),
});

export type StravaWebhookEventPayload = z.infer<
	typeof stravaWebhookEventSchema
>;

// Chỉ lưu các khoá `updates` cần cho nghiệp vụ (`type` → RETYPED, `authorized` → revoke, `private` → visibility),
// bỏ `title` để không lưu dư tên hoạt động trong hàng đợi `webhook_events` (rule 07).
const ALLOWED_UPDATE_KEYS = new Set(["type", "authorized", "private"]);

export function sanitizeWebhookUpdatesJson(
	updates: StravaWebhookEventPayload["updates"],
): string | null {
	if (!updates) return null;
	const filtered: Record<string, string | boolean | number | null> = {};
	let count = 0;
	for (const [k, v] of Object.entries(updates)) {
		if (ALLOWED_UPDATE_KEYS.has(k)) {
			filtered[k] = v;
			count += 1;
		}
	}
	return count > 0 ? JSON.stringify(filtered) : null;
}
