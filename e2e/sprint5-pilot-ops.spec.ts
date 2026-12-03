import { readFileSync } from "node:fs";
import { type BrowserContext, expect, test } from "@playwright/test";
import { CONSENT_VERSION } from "@shared/me";
import { DEFAULT_RULES } from "@shared/rules";
import {
	addSignedSessionCookie,
	formatIsoDateInHcm,
	pickNonSundayEpoch,
	startLocalWorkerWithSeed,
	TEST_OPS_TOKEN,
	TEST_STRAVA_SUBSCRIPTION_ID,
	TEST_WEBHOOK_PATH_SECRET,
} from "./helpers/wrangler-harness";

const SID_ADMIN = "sess_e2e_s5_ops_admin_00000001";
const SID_MEMBER = "sess_e2e_s5_ops_member_0000002";
const ADMIN_STRAVA_ATHLETE_ID = 405_001;
const MEMBER_STRAVA_ATHLETE_ID = 405_002;
const BACKLOG_PROBE_ATHLETE_ID = 405_003;
const BACKLOG_ALERT_TRIGGER_COUNT = 21;

function buildSprint5OpsSeedSql(nowSec: number): string {
	const registrationOpenAt = nowSec - 10 * 86_400;
	const eventStartAt = nowSec - 6 * 86_400;
	const eventEndAt = nowSec + 2 * 86_400;
	const sessionExpiresAt = nowSec + 86_400;

	const actValidStart = pickNonSundayEpoch(nowSec - 3 * 86_400);
	const actManualStart = pickNonSundayEpoch(nowSec - 2 * 86_400);
	const actLateStart = pickNonSundayEpoch(nowSec - 5 * 86_400);

	const dateValid = formatIsoDateInHcm(actValidStart);
	const dateManual = formatIsoDateInHcm(actManualStart);
	const dateLate = formatIsoDateInHcm(actLateStart);

	const pilotRules = {
		...structuredClone(DEFAULT_RULES),
		leaderboard: { visibility: "members" as const },
		activity_log: {
			visibility: "off" as const,
			map_hr_cadence: "owner_and_admin" as const,
		},
	};
	const rulesLiteral = JSON.stringify(pilotRules).replace(/'/g, "''");

	return `
PRAGMA foreign_keys = ON;

INSERT INTO users (id, strava_athlete_id, display_name, sex, role, status, consent_at, consent_version, created_at, updated_at)
VALUES
  (1, ${ADMIN_STRAVA_ATHLETE_ID}, 'BTC Điều Hành S5', 'M', 'admin', 'active', ${nowSec}, ${CONSENT_VERSION}, ${nowSec}, ${nowSec}),
  (2, ${MEMBER_STRAVA_ATHLETE_ID}, 'VĐV Pilot P01', 'F', 'member', 'active', ${nowSec}, ${CONSENT_VERSION}, ${nowSec}, ${nowSec}),
  (3, ${BACKLOG_PROBE_ATHLETE_ID}, 'VĐV Thử Cảnh Báo P02', 'M', 'member', 'active', ${nowSec}, ${CONSENT_VERSION}, ${nowSec}, ${nowSec});

-- Bản mã giả định cục bộ cho user #3 để khi bắn >20 webhook ở bước cuối, trình giải mã từ chối tức thì tại chỗ
-- (0 kết nối mạng ra ngoài, ghi status='failed' attempts=1 < 5) nhằm kích hoạt thực tế cảnh báo 503 webhook_backlog.
INSERT INTO strava_tokens (user_id, access_token_enc, refresh_token_enc, expires_at, scope, updated_at)
VALUES (3, 'e2e-synthetic-corrupt-cipher', 'e2e-synthetic-corrupt-cipher', ${sessionExpiresAt}, 'read,activity:read_all', ${nowSec});

INSERT INTO sessions (id, user_id, expires_at, created_at)
VALUES
  ('${SID_ADMIN}', 1, ${sessionExpiresAt}, ${nowSec}),
  ('${SID_MEMBER}', 2, ${sessionExpiresAt}, ${nowSec});

INSERT INTO events (
  id, slug, name, description, category, timezone,
  registration_open_at, start_at, end_at, grace_hours, has_teams,
  status, rules_json, published, featured, created_at
) VALUES (
  1,
  'pilot-s5-ops',
  'Giải Pilot CLB Sprint 5',
  'Sự kiện kiểm thử E2E đối soát km, hướng dẫn VĐV và giám sát vận hành Sprint 5.',
  'challenge',
  'Asia/Ho_Chi_Minh',
  ${registrationOpenAt},
  ${eventStartAt},
  ${eventEndAt},
  72,
  1,
  'running',
  '${rulesLiteral}',
  1,
  1,
  ${nowSec}
);

INSERT INTO event_boards (event_id, slug, name, format, sex_filter, sort_order)
VALUES (1, 'bang-chung', 'Bảng chung toàn CLB', 'open', 'all', 0);

INSERT INTO teams (id, event_id, name, captain_user_id, created_at)
VALUES
  (1, 1, 'Đội Bình Minh', 2, ${nowSec}),
  (2, 1, 'Đội Tia Chớp', NULL, ${nowSec});

INSERT INTO event_participants (event_id, user_id, team_id, joined_at)
VALUES
  (1, 2, 1, ${eventStartAt}),
  (1, 3, 2, ${eventStartAt});

-- VĐV Pilot P01 có:
-- 1) 12.0 km hợp lệ (Garmin)
-- 2) 5.0 km nhập tay (MANUAL -> rejected)
-- 3) 3.5 km đồng bộ trễ > 72h (LATE_SYNC -> rejected)
-- => strava_km = 20.5 km, valid_km = 12.0 km, chênh lệch 8.5 km giải thích 100% (unexplained = 0)
INSERT INTO activities (
  id, user_id, sport_type, name, distance_m, moving_time_s, elapsed_time_s,
  start_at, manual, trainer, has_gps, device_name, visibility, first_seen_at, fetched_at
) VALUES
  (9500001, 2, 'Run', 'Long Run 12K Hợp Lệ', 12000, 3840, 3900, ${actValidStart}, 0, 0, 1, 'Garmin Forerunner 265', 'everyone', ${actValidStart + 120}, ${actValidStart + 120}),
  (9500002, 2, 'Run', 'Nhập Tay Buổi Tối', 5000, 1600, 1600, ${actManualStart}, 1, 0, 0, NULL, 'only_me', ${actManualStart + 60}, ${actManualStart + 60}),
  (9500003, 2, 'Run', 'Bài Đồng Bộ Trễ 80h', 3500, 1190, 1220, ${actLateStart}, 0, 0, 1, 'COROS Pace 3', 'everyone', ${actLateStart + 80 * 3600}, ${actLateStart + 80 * 3600});

INSERT INTO activity_results (
  event_id, activity_id, user_id, auto_status, reasons_json, risk_score,
  final_status, local_date, distance_km, counted_km, multiplier, points_km, evaluated_at
) VALUES
  (1, 9500001, 2, 'valid', '[]', 0, 'valid', '${dateValid}', 12.0, 12.0, 1.0, 12.0, ${nowSec}),
  (1, 9500002, 2, 'rejected', '["MANUAL"]', 0, 'rejected', '${dateManual}', 5.0, 0.0, 1.0, 0.0, ${nowSec}),
  (1, 9500003, 2, 'rejected', '["LATE_SYNC"]', 0, 'rejected', '${dateLate}', 3.5, 0.0, 1.0, 0.0, ${nowSec});

INSERT INTO user_event_stats (
  event_id, user_id, team_id, total_km, points_km, valid_days, valid_activities, finished, blocked, reached_at, updated_at
) VALUES
  (1, 2, 1, 12.0, 12.0, 1, 1, 0, 0, ${actValidStart}, ${nowSec}),
  (1, 3, 2, 0.0, 0.0, 0, 0, 0, 0, NULL, ${nowSec});

INSERT INTO app_state (key, value_json, updated_at)
VALUES
  ('cron:last:*/5 * * * *', '{"kind":"five_minute_queue"}', ${nowSec - 60}),
  ('cron:last:0 */3 * * *', '{"kind":"three_hour_reconcile"}', ${nowSec - 600}),
  ('cron:last:0 17 * * *', '{"kind":"nightly_rescore"}', ${nowSec - 3600}),
  ('strava:rate_limit', '{"limit_15m":200,"usage_15m":12,"limit_daily":2000,"usage_daily":140}', ${nowSec - 30});
`;
}

async function verifyOpsHealthAuthAndHealthy(
	ctxGuest: BrowserContext,
	baseUrl: string,
): Promise<void> {
	const opsNoAuth = await ctxGuest.request.get(`${baseUrl}/api/ops/health`);
	expect(opsNoAuth.status()).toBe(401);
	expect(opsNoAuth.headers()["cache-control"]).toContain("no-store");
	const opsNoAuthBody = await opsNoAuth.text();
	expect(opsNoAuthBody).not.toContain('"ok"');
	expect(opsNoAuthBody).not.toContain("checks");

	const opsWrongToken = await ctxGuest.request.get(
		`${baseUrl}/api/ops/health`,
		{
			headers: { Authorization: "Bearer test-wrong-ops-token-99999999" },
		},
	);
	expect(opsWrongToken.status()).toBe(401);

	const opsHealthy = await ctxGuest.request.get(`${baseUrl}/api/ops/health`, {
		headers: { Authorization: `Bearer ${TEST_OPS_TOKEN}` },
	});
	expect(opsHealthy.status()).toBe(200);
	expect(opsHealthy.headers()["cache-control"]).toContain("no-store");
	expect(await opsHealthy.json()).toEqual({ ok: true });
}

async function verifyGuestPrivacyAndHelpLookup(
	ctxGuest: BrowserContext,
	baseUrl: string,
): Promise<void> {
	const pageGuest = await ctxGuest.newPage();
	await pageGuest.goto(`${baseUrl}/privacy`, { waitUntil: "load" });
	await expect(
		pageGuest.getByRole("heading", {
			name: "Chính sách quyền riêng tư & dữ liệu Strava",
		}),
	).toBeVisible();
	await expect(
		pageGuest.getByText("Tuân thủ Strava API Policy §7.4"),
	).toBeVisible();
	await expect(
		pageGuest.getByText(
			/tự động xoá vĩnh viễn các bản sao lưu cũ sau đúng 14 ngày/,
		),
	).toBeVisible();
	await expect(pageGuest.getByRole("dialog")).toHaveCount(0);

	await pageGuest.goto(`${baseUrl}/help`, { waitUntil: "load" });
	await expect(
		pageGuest.getByRole("heading", {
			name: "Hướng dẫn vận động viên & Câu hỏi thường gặp",
		}),
	).toBeVisible();
	await expect(pageGuest.getByRole("dialog")).toHaveCount(0);

	const searchBox = pageGuest.getByRole("searchbox", {
		name: /Tìm mã lý do/,
	});
	await searchBox.fill("MANUAL");
	await expect(
		pageGuest.locator("code", { hasText: /^MANUAL$/ }),
	).toBeVisible();
	await expect(
		pageGuest.getByText("Hoạt động nhập tay không được tính"),
	).toBeVisible();
}

async function verifyMemberStravaKmSelfCheck(
	ctxMember: BrowserContext,
	baseUrl: string,
): Promise<void> {
	const pageMember = await ctxMember.newPage();
	await pageMember.goto(`${baseUrl}/events/pilot-s5-ops?tab=me`, {
		waitUntil: "load",
	});
	await expect(
		pageMember.getByText("Tiến độ hoàn thành của bạn"),
	).toBeVisible();
	await expect(pageMember.getByText("Km được tính")).toBeVisible();
	await expect(
		pageMember.getByText(/Km trên Strava cùng môn trong thời gian giải/),
	).toBeVisible();
	await expect(pageMember.getByText("20.5")).toBeVisible();
	await expect(
		pageMember.getByText("Xem lý do trong Nhật ký của tôi"),
	).toBeVisible();
}

async function verifyAdminReconciliationAndCsvDownload(
	ctxAdmin: BrowserContext,
	baseUrl: string,
): Promise<void> {
	const pageAdmin = await ctxAdmin.newPage();
	await pageAdmin.goto(`${baseUrl}/admin/events/1?tab=reconciliation`, {
		waitUntil: "load",
	});
	await expect(
		pageAdmin.getByRole("heading", {
			name: "Đối soát quãng đường theo vận động viên",
		}),
	).toBeVisible();
	await expect(pageAdmin.getByText("VĐV Pilot P01")).toBeVisible();
	await expect(pageAdmin.getByText("MANUAL: 5.0 km")).toBeVisible();
	await expect(pageAdmin.getByText("LATE_SYNC: 3.5 km")).toBeVisible();
	await expect(
		pageAdmin.getByText("Khớp", { exact: true }).first(),
	).toBeVisible();

	const downloadPromise = pageAdmin.waitForEvent("download");
	await pageAdmin.getByRole("link", { name: "Xuất CSV đối soát" }).click();
	const download = await downloadPromise;
	expect(await download.failure()).toBeNull();
	expect(download.suggestedFilename()).toBe("reconciliation-pilot-s5-ops.csv");

	const csvPath = await download.path();
	expect(csvPath).toBeTruthy();

	const rawBytes = readFileSync(csvPath ?? "");
	expect(rawBytes[0]).toBe(0xef);
	expect(rawBytes[1]).toBe(0xbb);
	expect(rawBytes[2]).toBe(0xbf);

	const csvText = rawBytes.toString("utf8");
	expect(csvText).toContain("VĐV Pilot P01");
	expect(csvText).toContain("20.5");
	expect(csvText).toContain("12");
	expect(csvText).toContain("MANUAL");
	expect(csvText).toContain("LATE_SYNC");
	expect(csvText).not.toContain(String(MEMBER_STRAVA_ATHLETE_ID));
	expect(csvText).not.toContain(String(ADMIN_STRAVA_ATHLETE_ID));
	expect(csvText).not.toContain(String(BACKLOG_PROBE_ATHLETE_ID));
}

async function verifyOpsHealthWebhookBacklog503(
	ctxGuest: BrowserContext,
	baseUrl: string,
	nowSec: number,
): Promise<void> {
	const webhookUrl = `${baseUrl}/webhooks/strava/${TEST_WEBHOOK_PATH_SECRET}`;
	for (let i = 1; i <= BACKLOG_ALERT_TRIGGER_COUNT; i++) {
		const whRes = await ctxGuest.request.post(webhookUrl, {
			data: {
				object_type: "activity",
				object_id: 9_600_000 + i,
				aspect_type: "create",
				owner_id: BACKLOG_PROBE_ATHLETE_ID,
				subscription_id: TEST_STRAVA_SUBSCRIPTION_ID,
				event_time: nowSec + i,
			},
		});
		expect(whRes.status()).toBe(200);
	}

	await expect
		.poll(
			async () => {
				const res = await ctxGuest.request.get(`${baseUrl}/api/ops/health`, {
					headers: { Authorization: `Bearer ${TEST_OPS_TOKEN}` },
				});
				return {
					status: res.status(),
					cacheControl: res.headers()["cache-control"] ?? "",
					body: await res.json(),
				};
			},
			{ timeout: 10_000 },
		)
		.toEqual({
			status: 503,
			cacheControl: expect.stringContaining("no-store"),
			body: {
				ok: false,
				checks: ["webhook_backlog"],
			},
		});
}

test("[BR-06][BR-07][BR-25][BR-27] Sprint 5 Pilot Ops E2E: /privacy & /help tra cứu mã MANUAL không bị modal chặn, VĐV tự đối chiếu strava_km, Admin Đối soát + tải reconciliation.csv & /api/ops/health 200 -> 503", async ({
	browser,
}) => {
	test.setTimeout(180_000);
	const nowSec = Math.floor(Date.now() / 1000);
	const worker = await startLocalWorkerWithSeed(
		buildSprint5OpsSeedSql(nowSec),
		"clb-s5-ops-",
	);

	let ctxGuest: BrowserContext | undefined;
	let ctxMember: BrowserContext | undefined;
	let ctxAdmin: BrowserContext | undefined;

	try {
		const { baseUrl } = worker;
		[ctxGuest, ctxMember, ctxAdmin] = await Promise.all([
			browser.newContext(),
			browser.newContext(),
			browser.newContext({ acceptDownloads: true }),
		]);

		await Promise.all([
			addSignedSessionCookie(ctxMember, baseUrl, SID_MEMBER),
			addSignedSessionCookie(ctxAdmin, baseUrl, SID_ADMIN),
		]);

		await verifyOpsHealthAuthAndHealthy(ctxGuest, baseUrl);
		await verifyGuestPrivacyAndHelpLookup(ctxGuest, baseUrl);
		await verifyMemberStravaKmSelfCheck(ctxMember, baseUrl);
		await verifyAdminReconciliationAndCsvDownload(ctxAdmin, baseUrl);
		await verifyOpsHealthWebhookBacklog503(ctxGuest, baseUrl, nowSec);
	} finally {
		await Promise.allSettled([
			ctxGuest?.close(),
			ctxMember?.close(),
			ctxAdmin?.close(),
		]);
		await worker.stop();
	}
});
