/**
 * Endpoint nhận Strava Webhook (T2.8 — docs/05 §3, docs/07 §2, docs/18 §8.6 & §8.11, rule 04/06/07).
 * Ngoại lệ của khung lỗi JSON chung:
 * - `GET /webhooks/strava`: verify_token hằng thời gian → `200 {"hub.challenge": "..."}`, sai → `403` rỗng.
 * - Có `STRAVA_WEBHOOK_PATH_SECRET` → chỉ nhận ở `/webhooks/strava/<secret>`; sai path → `404` rỗng.
 * - `POST /webhooks/strava`: giới hạn kích thước body, validate zod (sai → `400` rỗng),
 *   kiểm `STRAVA_SUBSCRIPTION_ID` (thiếu/sai → `200` + `ignored`, KHÔNG ghi D1), `INSERT OR IGNORE` vào `webhook_events`,
 *   trả `200` ngay và đẩy xử lý sang `ctx.waitUntil(processWebhookEvent(id))`.
 * - Log tối giản chỉ gồm `object_type`, `aspect`, `object_id` (không log payload/token/tên hoạt động).
 */

import {
	sanitizeWebhookUpdatesJson,
	stravaWebhookEventSchema,
} from "@shared/webhooks";
import { type Context, Hono } from "hono";
import { constantTimeEqual } from "../auth/crypto";
import { type Env, validateEnvOnce } from "../env";
import type { AppEnvConfig } from "../middleware/common";
import { processWebhookEvent } from "../webhooks/process";

export const MAX_WEBHOOK_BODY_BYTES = 16 * 1024;
const MAX_CHALLENGE_LENGTH = 512;

export type WebhookEventProcessor = (
	webhookEventId: number,
	env: Env,
) => Promise<unknown>;

export interface WebhookRouteOptions {
	readonly processWebhookEvent?: WebhookEventProcessor;
	readonly webhookLogSink?: (line: string) => void;
	readonly nowSeconds?: () => number;
	now?: () => number;
	stravaFetch?: typeof fetch;
}

type BodyReadResult =
	| { readonly ok: true; readonly text: string }
	| { readonly ok: false; readonly reason: "too_large" | "read_error" };

async function readBoundedBodyText(
	request: Request,
	maxBytes: number,
): Promise<BodyReadResult> {
	const contentLength = request.headers.get("content-length");
	if (contentLength !== null) {
		const declared = Number(contentLength);
		if (!Number.isFinite(declared) || declared < 0 || declared > maxBytes) {
			return {
				ok: false,
				reason: declared > maxBytes ? "too_large" : "read_error",
			};
		}
	}

	if (!request.body) {
		return { ok: true, text: "" };
	}

	const reader = request.body.getReader();
	const chunks: Uint8Array[] = [];
	let totalBytes = 0;

	try {
		while (true) {
			const { done, value } = await reader.read();
			if (done) break;
			if (value) {
				totalBytes += value.byteLength;
				if (totalBytes > maxBytes) {
					await reader.cancel().catch(() => {});
					return { ok: false, reason: "too_large" };
				}
				chunks.push(value);
			}
		}
	} catch {
		return { ok: false, reason: "read_error" };
	}

	const merged = new Uint8Array(totalBytes);
	let offset = 0;
	for (const chunk of chunks) {
		merged.set(chunk, offset);
		offset += chunk.byteLength;
	}
	return { ok: true, text: new TextDecoder().decode(merged) };
}

function scheduleWaitUntil(
	c: Context<AppEnvConfig>,
	runTask: () => Promise<unknown>,
	logSink: (line: string) => void,
): void {
	let executionCtx: { waitUntil(promise: Promise<unknown>): void } | undefined;
	try {
		executionCtx = c.executionCtx;
	} catch {
		executionCtx = undefined;
	}

	const guarded = (async () => {
		await runTask();
	})().catch((err: unknown) => {
		logSink(
			JSON.stringify({
				level: "error",
				event: "strava_webhook_processor_error",
				errorName: err instanceof Error ? err.name : "UnknownError",
			}),
		);
	});

	if (executionCtx) {
		executionCtx.waitUntil(guarded);
	}
}

export function createWebhookRoutes(options: WebhookRouteOptions = {}) {
	const router = new Hono<AppEnvConfig>();
	const logSink = options.webhookLogSink ?? ((line) => console.info(line));
	const nowFn =
		options.nowSeconds ?? options.now ?? (() => Math.floor(Date.now() / 1000));
	const processor: WebhookEventProcessor =
		options.processWebhookEvent ??
		((id, env) =>
			processWebhookEvent(id, env, {
				stravaFetch: options.stravaFetch,
				now: nowFn,
			}));

	/**
	 * Chặn path: có `STRAVA_WEBHOOK_PATH_SECRET` → chỉ nhận `/webhooks/strava/<secret>` (so hằng thời gian);
	 * không có → chỉ nhận `/webhooks/strava` (dev). Sai → `404` rỗng, không phân biệt với route không tồn tại.
	 */
	const isAuthorizedWebhookPath = async (
		c: Context<AppEnvConfig>,
	): Promise<boolean> => {
		const envCheck = validateEnvOnce(c.env);
		const expected = envCheck.ok
			? envCheck.config.STRAVA_WEBHOOK_PATH_SECRET
			: undefined;
		const provided = c.req.param("secret");
		if (expected === undefined) {
			return provided === undefined;
		}
		if (provided === undefined) {
			return false;
		}
		return constantTimeEqual(provided, expected);
	};

	const handleVerify = async (c: Context<AppEnvConfig>) => {
		if (!(await isAuthorizedWebhookPath(c))) {
			return new Response(null, { status: 404 });
		}

		const mode = c.req.query("hub.mode");
		const verifyToken = c.req.query("hub.verify_token");
		const challenge = c.req.query("hub.challenge");

		if (mode !== "subscribe" || !verifyToken) {
			return new Response(null, { status: 403 });
		}

		const tokenMatches = await constantTimeEqual(
			verifyToken,
			c.env.STRAVA_VERIFY_TOKEN,
		);
		if (!tokenMatches) {
			return new Response(null, { status: 403 });
		}

		if (
			!challenge ||
			challenge.trim().length === 0 ||
			challenge.length > MAX_CHALLENGE_LENGTH
		) {
			return new Response(null, { status: 400 });
		}

		return c.json({ "hub.challenge": challenge }, 200);
	};

	const handleEvent = async (c: Context<AppEnvConfig>) => {
		if (!(await isAuthorizedWebhookPath(c))) {
			return new Response(null, { status: 404 });
		}

		const bodyResult = await readBoundedBodyText(
			c.req.raw,
			MAX_WEBHOOK_BODY_BYTES,
		);
		if (!bodyResult.ok) {
			const status = bodyResult.reason === "too_large" ? 413 : 400;
			return new Response(null, { status });
		}

		let rawPayload: unknown;
		try {
			rawPayload = JSON.parse(bodyResult.text);
		} catch {
			return new Response(null, { status: 400 });
		}

		const parsed = stravaWebhookEventSchema.safeParse(rawPayload);
		if (!parsed.success) {
			return new Response(null, { status: 400 });
		}

		const payload = parsed.data;
		const envCheck = validateEnvOnce(c.env);
		const expectedSubscriptionId = envCheck.ok
			? envCheck.config.STRAVA_SUBSCRIPTION_ID
			: undefined;

		const updatesJson = sanitizeWebhookUpdatesJson(payload.updates);
		const nowSec = nowFn();

		// Thiếu STRAVA_SUBSCRIPTION_ID hoặc không khớp subscription_id → trả 200 + `ignored` (docs/18 §8.6, §8.11)
		// nhưng KHÔNG ghi D1: payload không ký, ghi lại sẽ thành đường spam tốn quota ghi (review S2).
		if (
			expectedSubscriptionId === undefined ||
			payload.subscription_id !== expectedSubscriptionId
		) {
			logSink(
				JSON.stringify({
					level: "warn",
					event: "strava_webhook",
					object_type: payload.object_type,
					aspect: payload.aspect_type,
					object_id: payload.object_id,
					outcome:
						expectedSubscriptionId === undefined
							? "ignored_missing_subscription_id"
							: "ignored_subscription_mismatch",
				}),
			);

			return c.json({ status: "ignored" }, 200);
		}

		const inserted = await c.env.DB.prepare(
			`INSERT INTO webhook_events (
			   object_type, object_id, aspect_type, owner_id, event_time, updates_json, status, received_at
			 ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, 'pending', ?7)
			 ON CONFLICT (object_type, object_id, aspect_type, event_time) DO NOTHING
			 RETURNING id`,
		)
			.bind(
				payload.object_type,
				payload.object_id,
				payload.aspect_type,
				payload.owner_id,
				payload.event_time,
				updatesJson,
				nowSec,
			)
			.first<{ id: number }>();

		if (!inserted) {
			logSink(
				JSON.stringify({
					level: "info",
					event: "strava_webhook",
					object_type: payload.object_type,
					aspect: payload.aspect_type,
					object_id: payload.object_id,
					outcome: "duplicate",
				}),
			);
			return c.json({ status: "duplicate" }, 200);
		}

		logSink(
			JSON.stringify({
				level: "info",
				event: "strava_webhook",
				object_type: payload.object_type,
				aspect: payload.aspect_type,
				object_id: payload.object_id,
				outcome: "queued",
			}),
		);

		scheduleWaitUntil(c, () => processor(inserted.id, c.env), logSink);

		return c.json({ status: "queued" }, 200);
	};

	router.get("/strava", handleVerify);
	router.get("/strava/:secret", handleVerify);
	router.post("/strava", handleEvent);
	router.post("/strava/:secret", handleEvent);

	return router;
}
