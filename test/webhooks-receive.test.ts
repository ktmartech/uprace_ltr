import {
	createExecutionContext,
	env,
	waitOnExecutionContext,
} from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import { type Env, resetEnvValidationCacheForTests } from "../src/env";
import { createApp } from "../src/index";
import { MAX_WEBHOOK_BODY_BYTES } from "../src/routes/webhooks";

const BASE_URL = "https://race.tenclb.vn";
const SUBSCRIPTION_ID = 120_475;
const VERIFY_TOKEN = "test-strava-verify-token-secret";
const FIXED_NOW = 1_796_100_000;

interface WebhookEventRow {
	id: number;
	object_type: string;
	object_id: number;
	aspect_type: string;
	owner_id: number;
	event_time: number;
	updates_json: string | null;
	status: string;
	attempts: number;
	last_error: string | null;
	received_at: number;
}

function buildTestEnv(overrides: Partial<Env> = {}): Env {
	return {
		...env,
		STRAVA_VERIFY_TOKEN: VERIFY_TOKEN,
		STRAVA_SUBSCRIPTION_ID: SUBSCRIPTION_ID,
		...overrides,
	};
}

function makeWebhookPayload(
	overrides: Record<string, unknown> = {},
): Record<string, unknown> {
	return {
		object_type: "activity",
		object_id: 1_360_128_428,
		aspect_type: "create",
		owner_id: 900_001,
		subscription_id: SUBSCRIPTION_ID,
		event_time: 1_796_099_950,
		...overrides,
	};
}

function createDeferred<T = void>() {
	let resolve!: (value: T | PromiseLike<T>) => void;
	let reject!: (reason?: unknown) => void;
	const promise = new Promise<T>((res, rej) => {
		resolve = res;
		reject = rej;
	});
	return { promise, resolve, reject };
}

describe("T2.8 — Strava Webhook receive endpoints (/webhooks/strava)", () => {
	beforeEach(async () => {
		resetEnvValidationCacheForTests();
		await env.DB.prepare("DELETE FROM webhook_events").run();
	});

	describe("GET /webhooks/strava (subscription verification)", () => {
		it('returns 200 {"hub.challenge": ...} on matching verify_token and redacts token in logs', async () => {
			const requestLogs: string[] = [];
			const app = createApp({
				requestLogSink: (line) => requestLogs.push(line),
			});
			const testEnv = buildTestEnv();

			const url = new URL(`${BASE_URL}/webhooks/strava`);
			url.searchParams.set("hub.mode", "subscribe");
			url.searchParams.set("hub.verify_token", VERIFY_TOKEN);
			url.searchParams.set("hub.challenge", "15f7d1a91c1f40f8a748fd134752feb3");

			const res = await app.fetch(new Request(url.toString()), testEnv);
			expect(res.status).toBe(200);
			expect(await res.json()).toEqual({
				"hub.challenge": "15f7d1a91c1f40f8a748fd134752feb3",
			});

			expect(requestLogs).toHaveLength(1);
			expect(requestLogs[0]).not.toContain(VERIFY_TOKEN);
			expect(requestLogs[0]).toContain("hub.verify_token=%5BREDACTED%5D");
		});

		it.each([
			[
				"wrong verify_token",
				{
					"hub.mode": "subscribe",
					"hub.verify_token": "wrong-token",
					"hub.challenge": "abc",
				},
			],
			[
				"missing verify_token",
				{
					"hub.mode": "subscribe",
					"hub.challenge": "abc",
				},
			],
			[
				"wrong hub.mode",
				{
					"hub.mode": "unsubscribe",
					"hub.verify_token": VERIFY_TOKEN,
					"hub.challenge": "abc",
				},
			],
			[
				"missing hub.mode",
				{
					"hub.verify_token": VERIFY_TOKEN,
					"hub.challenge": "abc",
				},
			],
		])("returns 403 with empty body when %s", async (_label, query) => {
			const app = createApp();
			const testEnv = buildTestEnv();
			const url = new URL(`${BASE_URL}/webhooks/strava`);
			for (const [k, v] of Object.entries(query)) {
				url.searchParams.set(k, v);
			}

			const res = await app.fetch(new Request(url.toString()), testEnv);
			expect(res.status).toBe(403);
			expect(await res.text()).toBe("");
		});

		it.each([
			["missing hub.challenge", undefined],
			["blank hub.challenge", "   "],
			["oversized hub.challenge", "x".repeat(513)],
		])(
			"returns 400 with empty body when %s",
			async (_label, challengeValue) => {
				const app = createApp();
				const testEnv = buildTestEnv();
				const url = new URL(`${BASE_URL}/webhooks/strava`);
				url.searchParams.set("hub.mode", "subscribe");
				url.searchParams.set("hub.verify_token", VERIFY_TOKEN);
				if (challengeValue !== undefined) {
					url.searchParams.set("hub.challenge", challengeValue);
				}

				const res = await app.fetch(new Request(url.toString()), testEnv);
				expect(res.status).toBe(400);
				expect(await res.text()).toBe("");
			},
		);
	});

	describe("POST /webhooks/strava (validation, security, queueing, waitUntil)", () => {
		it("bypasses CSRF and session middleware for cross-origin Strava server POST", async () => {
			const processedIds: number[] = [];
			const app = createApp({
				nowSeconds: () => FIXED_NOW,
				processWebhookEvent: async (id) => {
					processedIds.push(id);
				},
			});
			const ctx = createExecutionContext();
			const res = await app.fetch(
				new Request(`${BASE_URL}/webhooks/strava`, {
					method: "POST",
					headers: {
						"content-type": "application/json",
						origin: "https://www.strava.com",
						"sec-fetch-site": "cross-site",
					},
					body: JSON.stringify(makeWebhookPayload()),
				}),
				buildTestEnv(),
				ctx,
			);
			await waitOnExecutionContext(ctx);

			expect(res.status).toBe(200);
			expect(processedIds).toHaveLength(1);
		});

		it.each([
			["invalid JSON syntax", "{not-json"],
			["empty body", ""],
			["JSON array instead of object", "[]"],
			[
				"invalid object_type",
				JSON.stringify(makeWebhookPayload({ object_type: "club" })),
			],
			[
				"invalid aspect_type",
				JSON.stringify(makeWebhookPayload({ aspect_type: "archive" })),
			],
			[
				"negative object_id",
				JSON.stringify(makeWebhookPayload({ object_id: -5 })),
			],
			[
				"missing subscription_id field",
				JSON.stringify({
					object_type: "activity",
					object_id: 100,
					aspect_type: "create",
					owner_id: 200,
					event_time: 1_796_000_000,
				}),
			],
			[
				"nested object inside updates",
				JSON.stringify(
					makeWebhookPayload({ updates: { nested: { bad: true } } }),
				),
			],
		])(
			"returns 400 with empty body and writes 0 rows on %s",
			async (_label, rawBody) => {
				const app = createApp();
				const res = await app.fetch(
					new Request(`${BASE_URL}/webhooks/strava`, {
						method: "POST",
						headers: { "content-type": "application/json" },
						body: rawBody,
					}),
					buildTestEnv(),
				);

				expect(res.status).toBe(400);
				expect(await res.text()).toBe("");

				const countRow = await env.DB.prepare(
					"SELECT COUNT(*) AS cnt FROM webhook_events",
				).first<{ cnt: number }>();
				expect(countRow?.cnt).toBe(0);
			},
		);

		it("enforces body size limit (413 empty body) for both Content-Length and streaming body", async () => {
			const app = createApp();
			const oversizedJson = JSON.stringify(
				makeWebhookPayload({
					updates: { title: "A".repeat(MAX_WEBHOOK_BODY_BYTES + 256) },
				}),
			);

			// 1) Có Content-Length lớn hơn ngưỡng
			const resWithLength = await app.fetch(
				new Request(`${BASE_URL}/webhooks/strava`, {
					method: "POST",
					headers: {
						"content-type": "application/json",
						"content-length": String(oversizedJson.length),
					},
					body: oversizedJson,
				}),
				buildTestEnv(),
			);
			expect(resWithLength.status).toBe(413);
			expect(await resWithLength.text()).toBe("");

			// 2) Stream nhiều chunk không khai báo Content-Length
			const encoder = new TextEncoder();
			const halfChunk = encoder.encode(
				"x".repeat(Math.floor(MAX_WEBHOOK_BODY_BYTES / 2) + 512),
			);
			const stream = new ReadableStream<Uint8Array>({
				start(controller) {
					controller.enqueue(halfChunk);
					controller.enqueue(halfChunk);
					controller.close();
				},
			});
			const resStream = await app.fetch(
				new Request(`${BASE_URL}/webhooks/strava`, {
					method: "POST",
					body: stream,
					duplex: "half",
				} as RequestInit),
				buildTestEnv(),
			);
			expect(resStream.status).toBe(413);
			expect(await resStream.text()).toBe("");

			const countRow = await env.DB.prepare(
				"SELECT COUNT(*) AS cnt FROM webhook_events",
			).first<{ cnt: number }>();
			expect(countRow?.cnt).toBe(0);
		});

		it("returns ignored without writing D1, logs warning, and skips processor when STRAVA_SUBSCRIPTION_ID is missing", async () => {
			let processorCalled = false;
			const webhookLogs: string[] = [];
			const app = createApp({
				nowSeconds: () => FIXED_NOW,
				webhookLogSink: (line) => webhookLogs.push(line),
				processWebhookEvent: async () => {
					processorCalled = true;
				},
			});

			const testEnv = buildTestEnv({ STRAVA_SUBSCRIPTION_ID: undefined });
			const ctx = createExecutionContext();
			const res = await app.fetch(
				new Request(`${BASE_URL}/webhooks/strava`, {
					method: "POST",
					headers: { "content-type": "application/json" },
					body: JSON.stringify(makeWebhookPayload({ object_id: 777_001 })),
				}),
				testEnv,
				ctx,
			);
			await waitOnExecutionContext(ctx);

			expect(res.status).toBe(200);
			expect(await res.json()).toEqual({ status: "ignored" });
			expect(processorCalled).toBe(false);

			// Review S2: payload không ký → không ghi D1 khi chưa cấu hình subscription
			const row = await env.DB.prepare(
				"SELECT * FROM webhook_events WHERE object_id = ?1",
			)
				.bind(777_001)
				.first<WebhookEventRow>();
			expect(row).toBeNull();

			expect(webhookLogs).toHaveLength(1);
			expect(JSON.parse(webhookLogs[0] ?? "{}")).toEqual({
				level: "warn",
				event: "strava_webhook",
				object_type: "activity",
				aspect: "create",
				object_id: 777_001,
				outcome: "ignored_missing_subscription_id",
			});
		});

		it("returns ignored without writing D1 and skips processor when payload subscription_id mismatches STRAVA_SUBSCRIPTION_ID", async () => {
			let processorCalled = false;
			const webhookLogs: string[] = [];
			const app = createApp({
				nowSeconds: () => FIXED_NOW,
				webhookLogSink: (line) => webhookLogs.push(line),
				processWebhookEvent: async () => {
					processorCalled = true;
				},
			});

			const ctx = createExecutionContext();
			const res = await app.fetch(
				new Request(`${BASE_URL}/webhooks/strava`, {
					method: "POST",
					headers: { "content-type": "application/json" },
					body: JSON.stringify(
						makeWebhookPayload({
							object_id: 777_002,
							subscription_id: 999_999,
						}),
					),
				}),
				buildTestEnv({ STRAVA_SUBSCRIPTION_ID: String(SUBSCRIPTION_ID) }),
				ctx,
			);
			await waitOnExecutionContext(ctx);

			expect(res.status).toBe(200);
			expect(await res.json()).toEqual({ status: "ignored" });
			expect(processorCalled).toBe(false);

			// Review S2: sai subscription_id → không ghi D1 (chặn spam tốn quota ghi)
			const row = await env.DB.prepare(
				"SELECT * FROM webhook_events WHERE object_id = ?1",
			)
				.bind(777_002)
				.first<WebhookEventRow>();
			expect(row).toBeNull();

			expect(webhookLogs).toHaveLength(1);
			expect(JSON.parse(webhookLogs[0] ?? "{}")).toEqual({
				level: "warn",
				event: "strava_webhook",
				object_type: "activity",
				aspect: "create",
				object_id: 777_002,
				outcome: "ignored_subscription_mismatch",
			});
		});

		it("deduplicates identical webhook deliveries (1 DB row, processor invoked once)", async () => {
			const processedIds: number[] = [];
			const webhookLogs: string[] = [];
			const app = createApp({
				nowSeconds: () => FIXED_NOW,
				webhookLogSink: (line) => webhookLogs.push(line),
				processWebhookEvent: async (id) => {
					processedIds.push(id);
				},
			});

			const body = JSON.stringify(
				makeWebhookPayload({
					object_type: "activity",
					object_id: 888_111,
					aspect_type: "update",
					event_time: 1_796_050_000,
					updates: {
						title: "Chạy tối Hồ Gươm — không được lưu",
						type: "Run",
						private: "true",
					},
				}),
			);

			const ctx1 = createExecutionContext();
			const res1 = await app.fetch(
				new Request(`${BASE_URL}/webhooks/strava`, {
					method: "POST",
					headers: { "content-type": "application/json" },
					body,
				}),
				buildTestEnv(),
				ctx1,
			);
			await waitOnExecutionContext(ctx1);
			expect(res1.status).toBe(200);
			expect(await res1.json()).toEqual({ status: "queued" });

			const ctx2 = createExecutionContext();
			const res2 = await app.fetch(
				new Request(`${BASE_URL}/webhooks/strava`, {
					method: "POST",
					headers: { "content-type": "application/json" },
					body,
				}),
				buildTestEnv(),
				ctx2,
			);
			await waitOnExecutionContext(ctx2);
			expect(res2.status).toBe(200);
			expect(await res2.json()).toEqual({ status: "duplicate" });

			const rows = await env.DB.prepare(
				"SELECT * FROM webhook_events WHERE object_id = ?1",
			)
				.bind(888_111)
				.all<WebhookEventRow>();
			expect(rows.results).toHaveLength(1);
			const saved = rows.results[0];
			expect(saved?.status).toBe("pending");
			expect(JSON.parse(saved?.updates_json ?? "{}")).toEqual({
				type: "Run",
				private: "true",
			});
			expect(saved?.updates_json).not.toContain("Chạy tối Hồ Gươm");

			expect(processedIds).toEqual([saved?.id]);

			// Log chỉ chứa object_type, aspect, object_id (kèm level/event/outcome), tuyệt đối không chứa title hay owner_id
			expect(webhookLogs).toHaveLength(2);
			for (const line of webhookLogs) {
				expect(line).not.toContain("Chạy tối Hồ Gươm");
				expect(line).not.toContain("900001");
				expect(Object.keys(JSON.parse(line)).sort()).toEqual([
					"aspect",
					"event",
					"level",
					"object_id",
					"object_type",
					"outcome",
				]);
			}
		});

		it("returns 200 immediately BEFORE slow background processWebhookEvent finishes in waitUntil", async () => {
			const gate = createDeferred<void>();
			let processorStarted = false;
			let processorFinished = false;
			let capturedId: number | null = null;

			const app = createApp({
				nowSeconds: () => FIXED_NOW,
				processWebhookEvent: async (id) => {
					processorStarted = true;
					capturedId = id;
					await gate.promise;
					processorFinished = true;
				},
			});

			const ctx = createExecutionContext();
			const res = await app.fetch(
				new Request(`${BASE_URL}/webhooks/strava`, {
					method: "POST",
					headers: { "content-type": "application/json" },
					body: JSON.stringify(makeWebhookPayload({ object_id: 999_333 })),
				}),
				buildTestEnv(),
				ctx,
			);

			// Handler PHẢI trả 200 trong khi tác vụ nền vẫn đang treo ở gate.promise
			expect(res.status).toBe(200);
			expect(await res.json()).toEqual({ status: "queued" });
			expect(processorStarted).toBe(true);
			expect(processorFinished).toBe(false);

			const row = await env.DB.prepare(
				"SELECT id, status FROM webhook_events WHERE object_id = ?1",
			)
				.bind(999_333)
				.first<{ id: number; status: string }>();
			expect(row?.status).toBe("pending");

			// Giải phóng cổng và chờ waitUntil hoàn tất
			gate.resolve();
			await waitOnExecutionContext(ctx);

			expect(processorFinished).toBe(true);
			expect(capturedId).toBe(row?.id);
		});

		it("still returns 200 cleanly even if background processWebhookEvent rejects", async () => {
			const webhookLogs: string[] = [];
			const app = createApp({
				nowSeconds: () => FIXED_NOW,
				webhookLogSink: (line) => webhookLogs.push(line),
				processWebhookEvent: async () => {
					throw new Error("SimulatedBackgroundFailure");
				},
			});

			const ctx = createExecutionContext();
			const res = await app.fetch(
				new Request(`${BASE_URL}/webhooks/strava`, {
					method: "POST",
					headers: { "content-type": "application/json" },
					body: JSON.stringify(makeWebhookPayload({ object_id: 999_444 })),
				}),
				buildTestEnv(),
				ctx,
			);
			expect(res.status).toBe(200);
			await waitOnExecutionContext(ctx);

			expect(webhookLogs).toHaveLength(2);
			expect(JSON.parse(webhookLogs[1] ?? "{}")).toEqual({
				level: "error",
				event: "strava_webhook_processor_error",
				errorName: "Error",
			});
			expect(webhookLogs[1]).not.toContain("SimulatedBackgroundFailure");
		});
	});

	describe("Secret callback path (/webhooks/strava/<secret>, review S1)", () => {
		const PATH_SECRET = "s3cr3t-path-AbCdEfGhIjKlMnOp_123";

		it("with STRAVA_WEBHOOK_PATH_SECRET: bare and wrong-secret paths return 404 and write nothing; correct path queues", async () => {
			const processed: number[] = [];
			const requestLogs: string[] = [];
			const app = createApp({
				nowSeconds: () => FIXED_NOW,
				webhookLogSink: () => {},
				requestLogSink: (line) => requestLogs.push(line),
				processWebhookEvent: async (id) => {
					processed.push(id);
				},
			});
			const testEnv = buildTestEnv({ STRAVA_WEBHOOK_PATH_SECRET: PATH_SECRET });

			const post = async (path: string, objectId: number) => {
				const ctx = createExecutionContext();
				const res = await app.fetch(
					new Request(`${BASE_URL}${path}`, {
						method: "POST",
						headers: { "content-type": "application/json" },
						body: JSON.stringify(makeWebhookPayload({ object_id: objectId })),
					}),
					testEnv,
					ctx,
				);
				await waitOnExecutionContext(ctx);
				return res;
			};

			const bare = await post("/webhooks/strava", 880_001);
			expect(bare.status).toBe(404);
			const wrong = await post(
				"/webhooks/strava/wrong-secret-AbCdEfGhIjKlMnOp_12",
				880_002,
			);
			expect(wrong.status).toBe(404);

			const countAfterRejects = await env.DB.prepare(
				"SELECT COUNT(*) AS cnt FROM webhook_events",
			).first<{ cnt: number }>();
			expect(countAfterRejects?.cnt).toBe(0);

			const ok = await post(`/webhooks/strava/${PATH_SECRET}`, 880_003);
			expect(ok.status).toBe(200);
			expect(await ok.json()).toEqual({ status: "queued" });
			expect(processed).toHaveLength(1);

			// Secret trong path không bao giờ xuất hiện trong request log
			expect(requestLogs.join(" ")).not.toContain(PATH_SECRET);
			expect(requestLogs.join(" ")).toContain("/webhooks/strava/[REDACTED]");
		});

		it("with STRAVA_WEBHOOK_PATH_SECRET: GET verification only answers on the secret path", async () => {
			const app = createApp();
			const testEnv = buildTestEnv({ STRAVA_WEBHOOK_PATH_SECRET: PATH_SECRET });
			const verify = async (path: string) => {
				const url = new URL(`${BASE_URL}${path}`);
				url.searchParams.set("hub.mode", "subscribe");
				url.searchParams.set("hub.verify_token", VERIFY_TOKEN);
				url.searchParams.set("hub.challenge", "abc123");
				return app.fetch(new Request(url), testEnv, createExecutionContext());
			};

			expect((await verify("/webhooks/strava")).status).toBe(404);
			const ok = await verify(`/webhooks/strava/${PATH_SECRET}`);
			expect(ok.status).toBe(200);
			expect(await ok.json()).toEqual({ "hub.challenge": "abc123" });
		});

		it("without STRAVA_WEBHOOK_PATH_SECRET: any /webhooks/strava/<x> path returns 404", async () => {
			const app = createApp({ processWebhookEvent: async () => {} });
			const ctx = createExecutionContext();
			const res = await app.fetch(
				new Request(`${BASE_URL}/webhooks/strava/${PATH_SECRET}`, {
					method: "POST",
					headers: { "content-type": "application/json" },
					body: JSON.stringify(makeWebhookPayload({ object_id: 880_010 })),
				}),
				buildTestEnv(),
				ctx,
			);
			await waitOnExecutionContext(ctx);
			expect(res.status).toBe(404);
		});
	});
});
