import { env } from "cloudflare:test";
import { errorResponseSchema } from "@shared/errors";
import {
	OPS_HEALTH_CHECK_CODES,
	opsHealthResponseSchema,
} from "@shared/health";
import { CONSENT_VERSION } from "@shared/me";
import { DEFAULT_RULES } from "@shared/rules";
import { Hono } from "hono";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createSession, setSessionCookie } from "../src/auth/session";
import {
	CRON_EVERY_3_HOURS,
	CRON_EVERY_5_MIN,
	CRON_NIGHTLY_VN,
	MAX_WEBHOOK_RETRY_ATTEMPTS,
	transitionEventStatuses,
} from "../src/cron";
import { type Env, resetEnvValidationCacheForTests } from "../src/env";
import { createApp } from "../src/index";
import type { AppEnvConfig } from "../src/middleware/common";
import {
	MAX_OPS_AUTH_HEADER_LENGTH,
	OPS_APP_STATE_SQL,
	OPS_FINALIZE_OVERDUE_SEC,
	OPS_FINALIZE_OVERDUE_SQL,
	OPS_STRAVA_15M_WINDOW_SEC,
	OPS_STRAVA_DAILY_WINDOW_SEC,
	OPS_WEBHOOK_BACKLOG_MAX_AGE_SEC,
	OPS_WEBHOOK_BACKLOG_MAX_COUNT,
	OPS_WEBHOOK_BACKLOG_SQL,
} from "../src/routes/ops";
import {
	APP_STATE_STRAVA_RATE_LIMIT_KEY,
	cronRunAppStateKey,
	recordCronRunState,
	setAppStateValue,
} from "../src/services/app-state";
import { StravaClient } from "../src/strava/client";

const URL_OPS_HEALTH = "https://race.tenclb.vn/api/ops/health";
const ORIGIN = "https://race.tenclb.vn";
const TEST_OPS_TOKEN = "test-ops-token-vitest-valid-32chars";
const WRONG_OPS_TOKEN = "test-ops-token-vitest-wrong-guess99";

// Chọn mốc thời gian nằm giữa cửa sổ 15 phút & giữa ngày UTC để kiểm tra tách bạch bucket:
// 1_796_641_200 = 2026-12-07T11:00:00Z → +300s = 11:05:00Z (phút thứ 5 của cửa sổ 11:00..11:15 UTC).
const NOW = 1_796_641_500; // 2026-12-07T11:05:00Z

let seq = 95_000_000 + Math.floor(Math.random() * 400_000);

function envWithOpsToken(token: string = TEST_OPS_TOKEN): Env {
	return {
		...env,
		OPS_TOKEN: token,
	};
}

function envWithoutOpsToken(): Env {
	const copy = { ...env } as Record<string, unknown>;
	delete copy.OPS_TOKEN;
	return copy as unknown as Env;
}

async function seedAdminSession(nowSec: number): Promise<string> {
	seq += 1;
	const adminRow = await env.DB.prepare(
		`INSERT INTO users (strava_athlete_id, display_name, role, status, consent_at, consent_version)
		 VALUES (?1, 'Admin Ops', 'admin', 'active', ?2, ?3)
		 RETURNING id`,
	)
		.bind(seq, nowSec - 1000, CONSENT_VERSION)
		.first<{ id: number }>();
	if (!adminRow) {
		throw new Error("Failed to seed admin");
	}
	const session = await createSession(env.DB, adminRow.id, nowSec);
	const cookieSigner = new Hono<AppEnvConfig>();
	cookieSigner.get("/sign", async (c) => {
		await setSessionCookie(c, session.id);
		return c.body(null, 204);
	});
	const signedRes = await cookieSigner.request(`${ORIGIN}/sign`, {}, env);
	const rawSetCookie = signedRes.headers.get("set-cookie") ?? "";
	const cookiePair = rawSetCookie.split(";")[0]?.trim() ?? "";
	if (!cookiePair.startsWith("sid=")) {
		throw new Error("Failed to sign admin session cookie");
	}
	return cookiePair;
}

async function seedMemberWithStravaToken(nowSec: number): Promise<number> {
	seq += 1;
	const userRow = await env.DB.prepare(
		`INSERT INTO users (strava_athlete_id, display_name, role, status, consent_at)
		 VALUES (?1, 'Runner Ops', 'member', 'active', ?2)
		 RETURNING id`,
	)
		.bind(seq, nowSec - 1000)
		.first<{ id: number }>();
	if (!userRow) {
		throw new Error("Failed to seed user");
	}
	const client = new StravaClient({
		db: env.DB,
		clientId: env.STRAVA_CLIENT_ID,
		clientSecret: env.STRAVA_CLIENT_SECRET,
		tokenEncKey: env.TOKEN_ENC_KEY,
		now: () => nowSec,
	});
	await client.storeTokens(userRow.id, {
		access_token: "test-access-token-ops-quota",
		refresh_token: "test-refresh-token-ops-quota",
		expires_at: nowSec + 7_200,
		scope: "read,activity:read_all",
	});
	return userRow.id;
}

async function seedWebhookRow(opts: {
	status?: "pending" | "failed" | "done" | "ignored";
	attempts?: number;
	receivedAt?: number;
}): Promise<void> {
	seq += 1;
	await env.DB.prepare(
		`INSERT INTO webhook_events (
		   object_type, object_id, aspect_type, owner_id, event_time, status, attempts, received_at
		 ) VALUES ('activity', ?1, 'create', 1001, ?2, ?3, ?4, ?5)`,
	)
		.bind(
			seq,
			opts.receivedAt ?? NOW - 30,
			opts.status ?? "pending",
			opts.attempts ?? 0,
			opts.receivedAt ?? NOW - 30,
		)
		.run();
}

async function seedEvent(opts: {
	status:
		| "draft"
		| "upcoming"
		| "running"
		| "grace"
		| "awaiting_finalize"
		| "finalized";
	endAt: number;
	graceHours?: number;
	blockedAt?: number | null;
	finalizedAt?: number | null;
}): Promise<number> {
	seq += 1;
	const graceHours = opts.graceHours ?? 72;
	const blockedAt = opts.blockedAt ?? null;
	const startAt = opts.endAt - 7 * 86_400;
	const finalizedAt =
		opts.finalizedAt !== undefined
			? opts.finalizedAt
			: opts.status === "finalized"
				? NOW - 60
				: null;

	const row = await env.DB.prepare(
		`INSERT INTO events (
		   slug, name, timezone, registration_open_at, start_at, end_at, grace_hours,
		   status, rules_json, published, blocked_at, blocked_reason, finalized_at
		 ) VALUES (?1, ?2, 'Asia/Ho_Chi_Minh', ?3, ?4, ?5, ?6, ?7, ?8, 1, ?9, ?10, ?11)
		 RETURNING id`,
	)
		.bind(
			`ev-ops-health-${seq}`,
			`Giải Ops ${seq}`,
			startAt - 86_400,
			startAt,
			opts.endAt,
			graceHours,
			opts.status,
			JSON.stringify(DEFAULT_RULES),
			blockedAt,
			blockedAt !== null ? "Tạm khoá sự kiện để kiểm tra" : null,
			finalizedAt,
		)
		.first<{ id: number }>();
	if (!row) {
		throw new Error("Failed to seed event");
	}
	return row.id;
}

describe("T5.2 — Automated Operational Alerting: GET /api/ops/health", () => {
	beforeEach(async () => {
		resetEnvValidationCacheForTests();
		// Không bao giờ DELETE FROM events (rule 01 bất biến #4, BR-21).
		await env.DB.batch([
			env.DB.prepare("DELETE FROM webhook_events"),
			env.DB.prepare("DELETE FROM app_state"),
			env.DB.prepare("DELETE FROM sessions"),
			env.DB.prepare(
				"UPDATE events SET status = 'finalized', blocked_at = NULL, blocked_reason = NULL, finalized_at = ?1 WHERE status != 'finalized'",
			).bind(NOW - 60),
		]);
	});

	afterEach(() => {
		vi.restoreAllMocks();
	});

	it("T5.2 auth: returns 401 UNAUTHENTICATED when OPS_TOKEN is missing in env, calls constantTimeEqual unconditionally, and executes 0 D1 statements", async () => {
		// Gieo sẵn lỗi trong D1 để chứng minh 401 không đọc DB và không lộ trạng thái 503
		await recordCronRunState(
			env.DB,
			CRON_EVERY_5_MIN,
			{ ok: true },
			NOW - 9999,
		);
		const prepareSpy = vi.spyOn(env.DB, "prepare");
		const batchSpy = vi.spyOn(env.DB, "batch");
		const digestSpy = vi.spyOn(crypto.subtle, "digest");
		const logs: string[] = [];
		const app = createApp({
			now: () => NOW,
			requestLogSink: (line) => logs.push(line),
		});

		const res = await app.request(
			URL_OPS_HEALTH,
			{
				headers: { Authorization: `Bearer ${TEST_OPS_TOKEN}` },
			},
			envWithoutOpsToken(),
		);

		expect(res.status).toBe(401);
		expect(res.headers.get("cache-control")).toBe("private, no-store");
		expect(res.headers.get("etag")).toBeNull();
		expect(prepareSpy).not.toHaveBeenCalled();
		expect(batchSpy).not.toHaveBeenCalled();
		// constantTimeEqual băm SHA-256 cả 2 vế ngay cả khi OPS_TOKEN chưa cấu hình (chống timing oracle)
		expect(digestSpy).toHaveBeenCalledTimes(2);

		const body = errorResponseSchema.parse(await res.json());
		expect(body.error.code).toBe("UNAUTHENTICATED");
		expect(JSON.stringify(body)).not.toContain(TEST_OPS_TOKEN);
		expect(JSON.stringify(body)).not.toContain("cron_stale");
		expect(logs.join("\n")).not.toContain(TEST_OPS_TOKEN);
	});

	it.each([
		["missing Authorization header", undefined],
		["empty Authorization header", ""],
		["Basic scheme instead of Bearer", `Basic ${TEST_OPS_TOKEN}`],
		["Bearer without token", "Bearer"],
		["Bearer with trailing space only", "Bearer   "],
		[
			"Bearer with extra space-separated segment",
			`Bearer ${TEST_OPS_TOKEN} extra`,
		],
		["short 1-char wrong Bearer token", "Bearer x"],
		["wrong Bearer token", `Bearer ${WRONG_OPS_TOKEN}`],
		[
			"oversized Authorization header (> 512 chars)",
			`Bearer test-ops-${"a".repeat(MAX_OPS_AUTH_HEADER_LENGTH)}`,
		],
	])(
		"T5.2 auth: rejects %s with 401, calls constantTimeEqual, and executes 0 D1 statements",
		async (_label, authHeader) => {
			// Đặt cả 4 điều kiện lỗi trong DB — 401 tuyệt đối không được lộ bất kỳ thông tin nào
			await recordCronRunState(
				env.DB,
				CRON_EVERY_5_MIN,
				{ kind: "five_minute_queue" },
				NOW - 3_600,
			);
			await seedWebhookRow({ status: "pending", receivedAt: NOW - 7_200 });
			await setAppStateValue(
				env.DB,
				APP_STATE_STRAVA_RATE_LIMIT_KEY,
				{
					limit_15m: 200,
					usage_15m: 195,
					limit_daily: 2000,
					usage_daily: 1900,
				},
				NOW - 10,
			);
			await seedEvent({
				status: "awaiting_finalize",
				endAt: NOW - 15 * 86_400,
				graceHours: 72,
			});

			const prepareSpy = vi.spyOn(env.DB, "prepare");
			const batchSpy = vi.spyOn(env.DB, "batch");
			const digestSpy = vi.spyOn(crypto.subtle, "digest");
			const logs: string[] = [];
			const app = createApp({
				now: () => NOW,
				requestLogSink: (line) => logs.push(line),
			});

			const headers = new Headers();
			if (authHeader !== undefined) {
				headers.set("Authorization", authHeader);
			}

			const res = await app.request(
				URL_OPS_HEALTH,
				{ headers },
				envWithOpsToken(TEST_OPS_TOKEN),
			);

			expect(res.status).toBe(401);
			expect(res.headers.get("cache-control")).toBe("private, no-store");
			expect(res.headers.get("etag")).toBeNull();
			expect(prepareSpy).not.toHaveBeenCalled();
			expect(batchSpy).not.toHaveBeenCalled();
			expect(digestSpy).toHaveBeenCalledTimes(2);

			const rawText = await res.text();
			expect(errorResponseSchema.parse(JSON.parse(rawText)).error.code).toBe(
				"UNAUTHENTICATED",
			);
			expect(rawText).not.toContain(TEST_OPS_TOKEN);
			expect(rawText).not.toContain(WRONG_OPS_TOKEN);
			for (const code of OPS_HEALTH_CHECK_CODES) {
				expect(rawText).not.toContain(code);
			}
			expect(logs.join("\n")).not.toContain(TEST_OPS_TOKEN);
			expect(logs.join("\n")).not.toContain(WRONG_OPS_TOKEN);
		},
	);

	it("T5.2 auth: rejects valid admin session cookie when Bearer OPS_TOKEN is absent (outside /api/admin)", async () => {
		const cookie = await seedAdminSession(NOW);
		const prepareSpy = vi.spyOn(env.DB, "prepare");
		const batchSpy = vi.spyOn(env.DB, "batch");

		const app = createApp({ now: () => NOW });
		const res = await app.request(
			URL_OPS_HEALTH,
			{
				headers: { Cookie: cookie },
			},
			envWithOpsToken(TEST_OPS_TOKEN),
		);

		expect(res.status).toBe(401);
		expect(res.headers.get("cache-control")).toBe("private, no-store");
		expect(prepareSpy).not.toHaveBeenCalled();
		expect(batchSpy).not.toHaveBeenCalled();
	});

	it("T5.2 healthy: returns 200 { ok: true } with Cache-Control: private, no-store and bypasses ETag/304 (incl. quotes/backslashes in OPS_TOKEN)", async () => {
		const specialOpsToken = 'test-ops-token-"quoted"\\backslash_32chars';
		const app = createApp({ now: () => NOW });

		// 1. Fresh DB (chưa có dòng app_state nào) + OPS_TOKEN có dấu nháy kép & backslash → 200 { ok: true }
		const freshRes = await app.request(
			URL_OPS_HEALTH,
			{
				headers: {
					Authorization: `Bearer ${specialOpsToken}`,
					"If-None-Match": "*",
				},
			},
			envWithOpsToken(specialOpsToken),
		);

		expect(freshRes.status).toBe(200);
		expect(freshRes.headers.get("cache-control")).toBe("private, no-store");
		expect(freshRes.headers.get("etag")).toBeNull();
		expect(opsHealthResponseSchema.parse(await freshRes.json())).toEqual({
			ok: true,
		});

		// 2. Tất cả chỉ số nằm đúng biên an toàn + scheme "bearer" chữ thường (RFC 9110) → 200 { ok: true }
		await recordCronRunState(env.DB, CRON_EVERY_5_MIN, {}, NOW - 900);
		await recordCronRunState(env.DB, CRON_EVERY_3_HOURS, {}, NOW - 14_400);
		await recordCronRunState(env.DB, CRON_NIGHTLY_VN, {}, NOW - 93_600);
		await setAppStateValue(
			env.DB,
			APP_STATE_STRAVA_RATE_LIMIT_KEY,
			{ limit_15m: 200, usage_15m: 160, limit_daily: 2000, usage_daily: 1400 },
			NOW - 30,
		);
		for (let i = 0; i < OPS_WEBHOOK_BACKLOG_MAX_COUNT; i += 1) {
			await seedWebhookRow({
				status: i % 2 === 0 ? "pending" : "failed",
				attempts: 2,
				receivedAt: NOW - OPS_WEBHOOK_BACKLOG_MAX_AGE_SEC,
			});
		}
		await seedEvent({
			status: "awaiting_finalize",
			endAt: NOW - 72 * 3_600 - OPS_FINALIZE_OVERDUE_SEC,
			graceHours: 72,
		});

		const batchSpy = vi.spyOn(env.DB, "batch");
		const edgeRes = await app.request(
			URL_OPS_HEALTH,
			{
				headers: { authorization: `bearer ${TEST_OPS_TOKEN}` },
			},
			envWithOpsToken(TEST_OPS_TOKEN),
		);

		expect(edgeRes.status).toBe(200);
		expect(batchSpy).toHaveBeenCalledTimes(1);
		expect(opsHealthResponseSchema.parse(await edgeRes.json())).toEqual({
			ok: true,
		});
	});

	it("T5.2 webhook_backlog: triggers on > 20 active rows, 1 pending > 30m, OR 1 retryable failed > 30m, and ignores exhausted failed/done/ignored", async () => {
		const app = createApp({ now: () => NOW });
		const authHeaders = { Authorization: `Bearer ${TEST_OPS_TOKEN}` };

		// Gieo 25 bản ghi failed đã hết lượt retry (attempts >= 5) + 25 done/ignored cũ 3 giờ → phải bỏ qua
		for (let i = 0; i < 25; i += 1) {
			await seedWebhookRow({
				status: "failed",
				attempts: MAX_WEBHOOK_RETRY_ATTEMPTS,
				receivedAt: NOW - 10_800,
			});
			await seedWebhookRow({
				status: i % 2 === 0 ? "done" : "ignored",
				attempts: 1,
				receivedAt: NOW - 10_800,
			});
		}

		const resIgnored = await app.request(
			URL_OPS_HEALTH,
			{ headers: authHeaders },
			envWithOpsToken(),
		);
		expect(resIgnored.status).toBe(200);
		expect(await resIgnored.json()).toEqual({ ok: true });

		// Ca A: 1 bản ghi pending cũ hơn 30 phút (1801s) → 503 ["webhook_backlog"]
		await seedWebhookRow({
			status: "pending",
			attempts: 0,
			receivedAt: NOW - OPS_WEBHOOK_BACKLOG_MAX_AGE_SEC - 1,
		});

		const resOldPending = await app.request(
			URL_OPS_HEALTH,
			{ headers: authHeaders },
			envWithOpsToken(),
		);
		expect(resOldPending.status).toBe(503);
		expect(resOldPending.headers.get("cache-control")).toBe(
			"private, no-store",
		);
		expect(opsHealthResponseSchema.parse(await resOldPending.json())).toEqual({
			ok: false,
			checks: ["webhook_backlog"],
		});

		// Ca B (regression): 1 bản ghi failed còn lượt retry (status='failed', attempts=2) cũ hơn 30 phút (1801s) → 503 ["webhook_backlog"]
		await env.DB.prepare("DELETE FROM webhook_events").run();
		await seedWebhookRow({
			status: "failed",
			attempts: 2,
			receivedAt: NOW - OPS_WEBHOOK_BACKLOG_MAX_AGE_SEC - 1,
		});

		const resOldRetryableFailed = await app.request(
			URL_OPS_HEALTH,
			{ headers: authHeaders },
			envWithOpsToken(),
		);
		expect(resOldRetryableFailed.status).toBe(503);
		expect(
			opsHealthResponseSchema.parse(await resOldRetryableFailed.json()),
		).toEqual({
			ok: false,
			checks: ["webhook_backlog"],
		});

		// Ca C: > 20 bản ghi mới (pending + failed attempts < 5) → 503 ["webhook_backlog"]
		await env.DB.prepare("DELETE FROM webhook_events").run();
		for (let i = 0; i < OPS_WEBHOOK_BACKLOG_MAX_COUNT + 1; i += 1) {
			await seedWebhookRow({
				status: i % 3 === 0 ? "failed" : "pending",
				attempts: i % 3 === 0 ? 3 : 0,
				receivedAt: NOW - 60,
			});
		}

		const resCountBacklog = await app.request(
			URL_OPS_HEALTH,
			{ headers: authHeaders },
			envWithOpsToken(),
		);
		expect(resCountBacklog.status).toBe(503);
		expect(opsHealthResponseSchema.parse(await resCountBacklog.json())).toEqual(
			{
				ok: false,
				checks: ["webhook_backlog"],
			},
		);
	});

	it.each([
		["*/5 > 15m (901s)", CRON_EVERY_5_MIN, 15 * 60 + 1],
		["0 */3 > 4h (14401s)", CRON_EVERY_3_HOURS, 4 * 3_600 + 1],
		["0 17 > 26h (93601s)", CRON_NIGHTLY_VN, 26 * 3_600 + 1],
	])(
		"T5.2 cron_stale: triggers 503 ['cron_stale'] independently when %s",
		async (_label, cronExpr, ageSec) => {
			// Đặt cả 3 cron ở trạng thái mới chạy gần đây, rồi làm trễ đúng 1 cron đang kiểm tra
			await recordCronRunState(env.DB, CRON_EVERY_5_MIN, {}, NOW - 60);
			await recordCronRunState(env.DB, CRON_EVERY_3_HOURS, {}, NOW - 60);
			await recordCronRunState(env.DB, CRON_NIGHTLY_VN, {}, NOW - 60);
			await recordCronRunState(env.DB, cronExpr, {}, NOW - ageSec);

			const app = createApp({ now: () => NOW });
			const res = await app.request(
				URL_OPS_HEALTH,
				{ headers: { Authorization: `Bearer ${TEST_OPS_TOKEN}` } },
				envWithOpsToken(),
			);

			expect(res.status).toBe(503);
			expect(opsHealthResponseSchema.parse(await res.json())).toEqual({
				ok: false,
				checks: ["cron_stale"],
			});
		},
	);

	it("T5.2 strava_quota_high: triggers on active 15m > 80% or active daily > 70%, ignores stale windows, and captures in-minute quota spikes from StravaClient", async () => {
		let currentNow = NOW;
		const app = createApp({ now: () => currentNow });
		const authHeaders = { Authorization: `Bearer ${TEST_OPS_TOKEN}` };

		// 1. 15 phút > 80% (161/200) trong cùng cửa sổ 15 phút (11:00..11:15 UTC) → 503
		await setAppStateValue(
			env.DB,
			APP_STATE_STRAVA_RATE_LIMIT_KEY,
			{ limit_15m: 200, usage_15m: 161, limit_daily: 2000, usage_daily: 200 },
			NOW - 60,
		);
		const res15m = await app.request(
			URL_OPS_HEALTH,
			{ headers: authHeaders },
			envWithOpsToken(),
		);
		expect(res15m.status).toBe(503);
		expect(opsHealthResponseSchema.parse(await res15m.json())).toEqual({
			ok: false,
			checks: ["strava_quota_high"],
		});

		// 2. Cùng mẫu 195/200 ở cửa sổ 15 phút TRƯỚC ĐÓ (10:59:50Z, đã qua mốc reset 11:00 UTC), ngày vẫn 200/2000 → 200 (không báo động giả!)
		const prev15mBucketTs =
			Math.floor(NOW / OPS_STRAVA_15M_WINDOW_SEC) * OPS_STRAVA_15M_WINDOW_SEC -
			10;
		await setAppStateValue(
			env.DB,
			APP_STATE_STRAVA_RATE_LIMIT_KEY,
			{ limit_15m: 200, usage_15m: 195, limit_daily: 2000, usage_daily: 200 },
			prev15mBucketTs,
		);
		const resStale15m = await app.request(
			URL_OPS_HEALTH,
			{ headers: authHeaders },
			envWithOpsToken(),
		);
		expect(resStale15m.status).toBe(200);
		expect(await resStale15m.json()).toEqual({ ok: true });

		// 3. Regression: ngay sau mốc reset cửa sổ 15 phút 25s (11:00:15Z, cách lần ghi 10:59:50Z chưa đầy 60s),
		//    StravaClient vọt lên 165/200 rồi dừng gọi → app_state PHẢI ghi chuyển trạng thái sang bucket mới để ops/health bắt được!
		const userId = await seedMemberWithStravaToken(NOW);
		let stravaUsage15m = 165;
		let stravaUsageDaily = 365;
		let clientNow = prev15mBucketTs + 25; // 11:00:15Z (mới cách prev15mBucketTs 25 giây!)
		const client = new StravaClient({
			db: env.DB,
			clientId: env.STRAVA_CLIENT_ID,
			clientSecret: env.STRAVA_CLIENT_SECRET,
			tokenEncKey: env.TOKEN_ENC_KEY,
			now: () => clientNow,
			fetch: async () =>
				new Response(JSON.stringify({ id: userId }), {
					status: 200,
					headers: {
						"Content-Type": "application/json",
						"X-RateLimit-Limit": "200,2000",
						"X-RateLimit-Usage": `${stravaUsage15m},${stravaUsageDaily}`,
					},
				}),
		});
		await client.request(userId, "/athlete");
		const resCrossBucketSpike = await app.request(
			URL_OPS_HEALTH,
			{ headers: authHeaders },
			envWithOpsToken(),
		);
		expect(resCrossBucketSpike.status).toBe(503);
		expect(
			opsHealthResponseSchema.parse(await resCrossBucketSpike.json()),
		).toEqual({
			ok: false,
			checks: ["strava_quota_high"],
		});

		// 4. Regression: trong cùng 1 phút (chưa hết throttle 60s), từ mức thấp 25/200 vọt lên > 80% (162/200) → ghi đúng 1 lần chuyển trạng thái,
		//    còn lời gọi kế tiếp 163/200 sau 5s vẫn bị tiết lưu (updated_at giữ nguyên)!
		await env.DB.prepare("DELETE FROM app_state WHERE key = ?1")
			.bind(APP_STATE_STRAVA_RATE_LIMIT_KEY)
			.run();
		clientNow = NOW - 40;
		stravaUsage15m = 25;
		stravaUsageDaily = 400;
		await client.request(userId, "/athlete");

		clientNow = NOW - 30; // Chỉ 10 giây sau lần ghi 25/200!
		stravaUsage15m = 162;
		stravaUsageDaily = 537;
		await client.request(userId, "/athlete");

		clientNow = NOW - 25; // 5 giây tiếp theo khi đã ở mức > 80%: phải giữ nguyên updated_at = NOW - 30 (0 dòng ghi mới)!
		stravaUsage15m = 163;
		stravaUsageDaily = 538;
		await client.request(userId, "/athlete");

		const storedAfterBurst = await env.DB.prepare(
			"SELECT updated_at, value_json FROM app_state WHERE key = ?1",
		)
			.bind(APP_STATE_STRAVA_RATE_LIMIT_KEY)
			.first<{ updated_at: number; value_json: string }>();
		expect(storedAfterBurst?.updated_at).toBe(NOW - 30);
		expect(JSON.parse(storedAfterBurst?.value_json ?? "{}").usage_15m).toBe(
			162,
		);

		const resBurst = await app.request(
			URL_OPS_HEALTH,
			{ headers: authHeaders },
			envWithOpsToken(),
		);
		expect(resBurst.status).toBe(503);
		expect(opsHealthResponseSchema.parse(await resBurst.json())).toEqual({
			ok: false,
			checks: ["strava_quota_high"],
		});

		// 5. Ngày > 70% (1401/2000) trong cùng ngày UTC (dù ở cửa sổ 15 phút trước đó của hôm nay) → 503
		await setAppStateValue(
			env.DB,
			APP_STATE_STRAVA_RATE_LIMIT_KEY,
			{ limit_15m: 200, usage_15m: 20, limit_daily: 2000, usage_daily: 1401 },
			prev15mBucketTs,
		);
		const resDaily = await app.request(
			URL_OPS_HEALTH,
			{ headers: authHeaders },
			envWithOpsToken(),
		);
		expect(resDaily.status).toBe(503);
		expect(opsHealthResponseSchema.parse(await resDaily.json())).toEqual({
			ok: false,
			checks: ["strava_quota_high"],
		});

		// 6. Mẫu 1950/2000 từ ngày hôm qua (trước 00:00 UTC hôm nay) → 200 (đã reset ngày mới!)
		currentNow = NOW;
		const yesterdayUtcTs =
			Math.floor(NOW / OPS_STRAVA_DAILY_WINDOW_SEC) *
				OPS_STRAVA_DAILY_WINDOW_SEC -
			30;
		await setAppStateValue(
			env.DB,
			APP_STATE_STRAVA_RATE_LIMIT_KEY,
			{ limit_15m: 200, usage_15m: 199, limit_daily: 2000, usage_daily: 1950 },
			yesterdayUtcTs,
		);
		const resYesterday = await app.request(
			URL_OPS_HEALTH,
			{ headers: authHeaders },
			envWithOpsToken(),
		);
		expect(resYesterday.status).toBe(200);
		expect(await resYesterday.json()).toEqual({ ok: true });
	});

	it("T5.2 finalize_overdue (BR-15, BR-22): handles normal, end-now (grace=0 & grace>0), locked, and unfinalize lifecycles accurately", async () => {
		let currentNow = NOW;
		const app = createApp({ now: () => currentNow });
		const authHeaders = { Authorization: `Bearer ${TEST_OPS_TOKEN}` };
		const adminCookie = await seedAdminSession(NOW - 10 * 86_400);

		// 1. Sự kiện đang khoá (blocked_at IS NOT NULL, BR-22) dù quá 10 ngày → không cảnh báo
		await seedEvent({
			status: "awaiting_finalize",
			endAt: NOW - 72 * 3_600 - 10 * 86_400,
			graceHours: 72,
			blockedAt: NOW - 86_400,
		});
		// 2. Sự kiện awaiting_finalize mới đúng 7 ngày chẵn → không cảnh báo
		await seedEvent({
			status: "awaiting_finalize",
			endAt: NOW - 72 * 3_600 - OPS_FINALIZE_OVERDUE_SEC,
			graceHours: 72,
		});

		const resOk = await app.request(
			URL_OPS_HEALTH,
			{ headers: authHeaders },
			envWithOpsToken(),
		);
		expect(resOk.status).toBe(200);
		expect(await resOk.json()).toEqual({ ok: true });

		// 3. Kết thúc sớm (POST /api/admin/events/:id/end-now) với grace_hours = 72 rồi qua cron transitionEventStatuses:
		//    chỉ cảnh báo sau đúng 72h ân hạn + > 7 ngày
		const earlyEvId = await seedEvent({
			status: "running",
			endAt: NOW + 10 * 86_400,
			graceHours: 72,
		});
		const endedEarlyAt = NOW - 72 * 3_600 - OPS_FINALIZE_OVERDUE_SEC;
		currentNow = endedEarlyAt;
		const endNowRes = await app.request(
			`${ORIGIN}/api/admin/events/${earlyEvId}/end-now`,
			{
				method: "POST",
				headers: {
					Cookie: adminCookie,
					Origin: ORIGIN,
					"Content-Type": "application/json",
				},
				body: JSON.stringify({ reason: "Kết thúc sớm giải thử nghiệm" }),
			},
			envWithOpsToken(),
		);
		expect(endNowRes.status).toBe(200);
		await transitionEventStatuses(env.DB, endedEarlyAt + 72 * 3_600);

		// Tại NOW (= endedEarlyAt + 72h + đúng 7 ngày chẵn) → vẫn 200
		currentNow = NOW;
		const resEarlyExact7d = await app.request(
			URL_OPS_HEALTH,
			{ headers: authHeaders },
			envWithOpsToken(),
		);
		expect(resEarlyExact7d.status).toBe(200);

		// Tại NOW + 1s (> 7 ngày sau ân hạn của sự kiện kết thúc sớm) → 503 ["finalize_overdue"]
		currentNow = NOW + 1;
		const resEarlyOverdue = await app.request(
			URL_OPS_HEALTH,
			{ headers: authHeaders },
			envWithOpsToken(),
		);
		expect(resEarlyOverdue.status).toBe(503);
		expect(opsHealthResponseSchema.parse(await resEarlyOverdue.json())).toEqual(
			{
				ok: false,
				checks: ["finalize_overdue"],
			},
		);

		// 3b. Kết thúc sớm với grace_hours = 0 → vào thẳng awaiting_finalize ngay lập tức, quá 7d + 1s → 503
		await env.DB.prepare(
			"UPDATE events SET status = 'finalized', finalized_at = ?1 WHERE status = 'awaiting_finalize'",
		)
			.bind(NOW)
			.run();
		const zeroGraceEvId = await seedEvent({
			status: "running",
			endAt: NOW + 5 * 86_400,
			graceHours: 0,
		});
		currentNow = NOW - OPS_FINALIZE_OVERDUE_SEC;
		const zeroGraceEndRes = await app.request(
			`${ORIGIN}/api/admin/events/${zeroGraceEvId}/end-now`,
			{
				method: "POST",
				headers: {
					Cookie: adminCookie,
					Origin: ORIGIN,
					"Content-Type": "application/json",
				},
				body: JSON.stringify({
					reason: "Kết thúc sớm giải không ân hạn để kiểm tra",
				}),
			},
			envWithOpsToken(),
		);
		expect(zeroGraceEndRes.status).toBe(200);
		currentNow = NOW;
		expect(
			(
				await app.request(
					URL_OPS_HEALTH,
					{ headers: authHeaders },
					envWithOpsToken(),
				)
			).status,
		).toBe(200);
		currentNow = NOW + 1;
		expect(
			(
				await app.request(
					URL_OPS_HEALTH,
					{ headers: authHeaders },
					envWithOpsToken(),
				)
			).status,
		).toBe(503);

		// 4. Regression (unfinalize): giải đã chốt cách đây 15 ngày, nay admin bấm "Mở khoá giải" (POST /:id/unfinalize)
		//    → KHÔNG được báo động giả 503 ngay lập tức; chỉ cảnh báo nếu bỏ quên > 7 ngày kể từ lúc mở khoá!
		await env.DB.prepare(
			"UPDATE events SET status = 'finalized', finalized_at = ?1 WHERE status = 'awaiting_finalize'",
		)
			.bind(NOW)
			.run();
		const oldFinalizedId = await seedEvent({
			status: "finalized",
			endAt: NOW - 20 * 86_400,
			graceHours: 72,
			finalizedAt: NOW - 15 * 86_400,
		});

		currentNow = NOW;
		const unfinalizeRes = await app.request(
			`${ORIGIN}/api/admin/events/${oldFinalizedId}/unfinalize`,
			{
				method: "POST",
				headers: {
					Cookie: adminCookie,
					Origin: ORIGIN,
					"Content-Type": "application/json",
				},
				body: JSON.stringify({
					reason: "Mở khoá giải để điều chỉnh khiếu nại muộn",
				}),
			},
			envWithOpsToken(),
		);
		expect(unfinalizeRes.status).toBe(200);

		// Ngay sau khi unfinalize & đúng 7 ngày sau khi unfinalize → 200 { ok: true }
		for (const checkTs of [NOW + 60, NOW + OPS_FINALIZE_OVERDUE_SEC]) {
			currentNow = checkTs;
			const resAfterUnfinalize = await app.request(
				URL_OPS_HEALTH,
				{ headers: authHeaders },
				envWithOpsToken(),
			);
			expect(resAfterUnfinalize.status).toBe(200);
			expect(await resAfterUnfinalize.json()).toEqual({ ok: true });
		}

		// Quá 7 ngày + 1 giây kể từ lúc unfinalize mà chưa chốt lại → 503 ["finalize_overdue"]
		currentNow = NOW + OPS_FINALIZE_OVERDUE_SEC + 1;
		const resUnfinalizeOverdue = await app.request(
			URL_OPS_HEALTH,
			{ headers: authHeaders },
			envWithOpsToken(),
		);
		expect(resUnfinalizeOverdue.status).toBe(503);
		expect(
			opsHealthResponseSchema.parse(await resUnfinalizeOverdue.json()),
		).toEqual({
			ok: false,
			checks: ["finalize_overdue"],
		});
	});

	it("T5.2 performance: EXPLAIN QUERY PLAN proves index lookups and zero full-table scans on webhook_events, app_state, and audit_logs", async () => {
		const [webhookPlan, appStatePlan, finalizePlan] = await Promise.all([
			env.DB.prepare(`EXPLAIN QUERY PLAN ${OPS_WEBHOOK_BACKLOG_SQL}`)
				.bind(MAX_WEBHOOK_RETRY_ATTEMPTS)
				.all<{ detail: string }>(),
			env.DB.prepare(`EXPLAIN QUERY PLAN ${OPS_APP_STATE_SQL}`)
				.bind(
					APP_STATE_STRAVA_RATE_LIMIT_KEY,
					cronRunAppStateKey(CRON_EVERY_5_MIN),
					cronRunAppStateKey(CRON_EVERY_3_HOURS),
					cronRunAppStateKey(CRON_NIGHTLY_VN),
				)
				.all<{ detail: string }>(),
			env.DB.prepare(`EXPLAIN QUERY PLAN ${OPS_FINALIZE_OVERDUE_SQL}`)
				.bind(NOW - OPS_FINALIZE_OVERDUE_SEC)
				.all<{ detail: string }>(),
		]);

		const webhookPlanText = webhookPlan.results
			.map((r) => r.detail)
			.join(" | ");
		expect(webhookPlanText).toContain("idx_webhook_status");
		expect(webhookPlanText).not.toContain("SCAN webhook_events");

		const appStatePlanText = appStatePlan.results
			.map((r) => r.detail)
			.join(" | ");
		expect(appStatePlanText).toContain("SEARCH app_state");
		expect(appStatePlanText).not.toContain("SCAN app_state");

		const finalizePlanText = finalizePlan.results
			.map((r) => r.detail)
			.join(" | ");
		expect(finalizePlanText).toContain("idx_audit_event_created");
		expect(finalizePlanText).not.toContain("SCAN audit_logs");
	});

	it("T5.2 multi-check projection: returns all failing codes in deterministic order with zero user counts or timestamps", async () => {
		await seedWebhookRow({
			status: "pending",
			receivedAt: NOW - OPS_WEBHOOK_BACKLOG_MAX_AGE_SEC - 10,
		});
		await recordCronRunState(env.DB, CRON_EVERY_5_MIN, {}, NOW - 2_000);
		await recordCronRunState(env.DB, CRON_EVERY_3_HOURS, {}, NOW - 30_000);
		await setAppStateValue(
			env.DB,
			APP_STATE_STRAVA_RATE_LIMIT_KEY,
			{ limit_15m: 200, usage_15m: 180, limit_daily: 2000, usage_daily: 1600 },
			NOW - 10,
		);
		await seedEvent({
			status: "awaiting_finalize",
			endAt: NOW - 72 * 3_600 - OPS_FINALIZE_OVERDUE_SEC - 500,
			graceHours: 72,
		});

		const batchSpy = vi.spyOn(env.DB, "batch");
		const app = createApp({ now: () => NOW });
		const res = await app.request(
			URL_OPS_HEALTH,
			{ headers: { Authorization: `Bearer ${TEST_OPS_TOKEN}` } },
			envWithOpsToken(),
		);

		expect(res.status).toBe(503);
		expect(res.headers.get("cache-control")).toBe("private, no-store");
		expect(res.headers.get("etag")).toBeNull();
		expect(batchSpy).toHaveBeenCalledTimes(1);

		const raw = (await res.json()) as Record<string, unknown>;
		expect(Object.keys(raw).sort()).toEqual(["checks", "ok"]);
		expect(opsHealthResponseSchema.parse(raw)).toEqual({
			ok: false,
			checks: [
				"webhook_backlog",
				"cron_stale",
				"strava_quota_high",
				"finalize_overdue",
			],
		});
	});
});
