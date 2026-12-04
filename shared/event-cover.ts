import { z } from "zod";

/** Ảnh bìa sự kiện: cắt sẵn ở trình duyệt theo khung 16:9 của thẻ sự kiện. */
export const EVENT_COVER_WIDTH = 1280;
export const EVENT_COVER_HEIGHT = 720;
export const EVENT_COVER_MAX_BYTES = 200 * 1024;
export const EVENT_COVER_TYPES = ["image/webp", "image/jpeg"] as const;
export type EventCoverType = (typeof EVENT_COVER_TYPES)[number];

export const eventCoverResponseSchema = z
	.object({ cover_version: z.number().int().positive().nullable() })
	.strict();
export type EventCoverResponse = z.infer<typeof eventCoverResponseSchema>;

export type EventCoverScope = "member" | "public";

export function eventCoverUrl(
	slug: string,
	version: number,
	scope: EventCoverScope = "member",
): string {
	const base = scope === "public" ? "/api/public/events" : "/api/events";
	return `${base}/${encodeURIComponent(slug)}/cover?v=${version}`;
}

export function adminEventCoverUrl(eventId: number, version: number): string {
	return `/api/admin/events/${eventId}/cover?v=${version}`;
}
