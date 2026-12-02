import { type BrowserContext, expect, test } from "@playwright/test";
import { CONSENT_VERSION } from "@shared/me";
import { DEFAULT_RULES } from "@shared/rules";
import {
	addSignedSessionCookie,
	formatIsoDateInHcm,
	pickNonSundayEpoch,
	startLocalWorkerWithSeed,
} from "./helpers/wrangler-harness";

const SID_ADMIN_1 = "sess_e2e_s4_admin_1_000000000001";
const SID_ADMIN_2 = "sess_e2e_s4_admin_2_000000000002";
const SID_ATHLETE_A = "sess_e2e_s4_athlete_a_0000000003";
const SID_VIEWER_B = "sess_e2e_s4_viewer_b_00000000004";

declare global {
	interface Window {
		__s4LiveNoReload?: string;
	}
}

function buildBlockE2eSeedSql(nowSec: number): string {
	const registrationOpenAt = nowSec - 10 * 86_400;
	const eventStartAt = nowSec - 7 * 86_400;
	const eventEndAt = nowSec + 7 * 86_400;
	const sessionExpiresAt = nowSec + 86_400;

	const actStartA1 = pickNonSundayEpoch(nowSec - 3 * 86_400);
	const actStartA2 = pickNonSundayEpoch(nowSec - 1 * 86_400);
	const actStartB = pickNonSundayEpoch(nowSec - 2 * 86_400);

	const dateA1 = formatIsoDateInHcm(actStartA1);
	const dateA2 = formatIsoDateInHcm(actStartA2);
	const dateB = formatIsoDateInHcm(actStartB);

	const rulesLiteral = JSON.stringify(DEFAULT_RULES).replace(/'/g, "''");

	return `
PRAGMA foreign_keys = ON;

INSERT INTO users (id, strava_athlete_id, display_name, sex, role, status, consent_at, consent_version, created_at, updated_at)
VALUES
  (1, 200001, 'Admin Minh', 'M', 'admin', 'active', ${nowSec}, ${CONSENT_VERSION}, ${nowSec}, ${nowSec}),
  (2, 200002, 'Admin Lan', 'F', 'admin', 'active', ${nowSec}, ${CONSENT_VERSION}, ${nowSec}, ${nowSec}),
  (3, 200003, 'Nguyễn Văn A', 'M', 'member', 'active', ${nowSec}, ${CONSENT_VERSION}, ${nowSec}, ${nowSec}),
  (4, 200004, 'Trần Thị B', 'F', 'member', 'active', ${nowSec}, ${CONSENT_VERSION}, ${nowSec}, ${nowSec});

INSERT INTO sessions (id, user_id, expires_at, created_at)
VALUES
  ('${SID_ADMIN_1}', 1, ${sessionExpiresAt}, ${nowSec}),
  ('${SID_ADMIN_2}', 2, ${sessionExpiresAt}, ${nowSec}),
  ('${SID_ATHLETE_A}', 3, ${sessionExpiresAt}, ${nowSec}),
  ('${SID_VIEWER_B}', 4, ${sessionExpiresAt}, ${nowSec});

INSERT INTO events (
  id, slug, name, description, category, timezone,
  registration_open_at, start_at, end_at, grace_hours, has_teams,
  status, rules_json, published, featured, created_at
) VALUES (
  1,
  'pilot-block-live',
  'Giải Chạy CLB Đối Soát Trực Tiếp',
  'Sự kiện kiểm thử E2E chặn VĐV, kháng nghị và quy tắc 2 admin.',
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
  (1, 1, 'Đội Tia Chớp', 3, ${nowSec}),
  (2, 1, 'Đội Bình Minh', 4, ${nowSec});

INSERT INTO event_participants (event_id, user_id, team_id, joined_at)
VALUES
  (1, 3, 1, ${nowSec - 5 * 86_400}),
  (1, 4, 2, ${nowSec - 5 * 86_400});

INSERT INTO activities (
  id, user_id, sport_type, name, distance_m, moving_time_s, elapsed_time_s,
  start_at, manual, trainer, has_gps, visibility, first_seen_at, fetched_at
) VALUES
  (9100001, 3, 'Run', 'Run Day 1', 8000, 2400, 2450, ${actStartA1}, 0, 0, 1, 'everyone', ${actStartA1 + 60}, ${actStartA1 + 60}),
  (9100002, 3, 'Run', 'Run Day 2', 7000, 2100, 2150, ${actStartA2}, 0, 0, 1, 'everyone', ${actStartA2 + 60}, ${actStartA2 + 60}),
  (9100003, 4, 'Run', 'Run Member B', 8000, 2600, 2650, ${actStartB}, 0, 0, 1, 'everyone', ${actStartB + 60}, ${actStartB + 60});

INSERT INTO activity_results (
  event_id, activity_id, user_id, auto_status, reasons_json, risk_score,
  final_status, local_date, distance_km, counted_km, multiplier, points_km, evaluated_at
) VALUES
  (1, 9100001, 3, 'valid', '[]', 0, 'valid', '${dateA1}', 8.0, 8.0, 1.0, 8.0, ${nowSec}),
  (1, 9100002, 3, 'valid', '[]', 0, 'valid', '${dateA2}', 7.0, 7.0, 1.0, 7.0, ${nowSec}),
  (1, 9100003, 4, 'valid', '[]', 0, 'valid', '${dateB}', 8.0, 8.0, 1.0, 8.0, ${nowSec});

INSERT INTO user_event_stats (
  event_id, user_id, team_id, total_km, points_km, valid_days, valid_activities, finished, blocked, reached_at, updated_at
) VALUES
  (1, 3, 1, 15.0, 15.0, 2, 2, 0, 0, ${actStartA2}, ${nowSec}),
  (1, 4, 2, 8.0, 8.0, 1, 1, 0, 0, ${actStartB}, ${nowSec});

INSERT INTO user_suspicion (
  event_id, user_id, score, level, reasons_json, review_status, first_flagged_at, last_level_change_at, updated_at
) VALUES (
  1, 3, 85, 'suspect', '[{"code":"COPIED_ROUTE","points":50},{"code":"SPEED_IMPOSSIBLE","points":30}]', 'open', ${nowSec - 600}, ${nowSec - 600}, ${nowSec - 600}
);
`;
}

test("[BR-18][BR-19][BR-20][BR-12] Admin 1 chặn VĐV -> BXH live đẩy xuống cuối 'Đã bị chặn' không reload -> VĐV kháng nghị -> Admin 1 bị khoá tự duyệt, Admin 2 chấp nhận -> VĐV trở lại hạng #1 live", async ({
	browser,
}) => {
	test.setTimeout(180_000);
	const worker = await startLocalWorkerWithSeed(
		buildBlockE2eSeedSql(Math.floor(Date.now() / 1000)),
		"clb-blk-",
	);

	let ctxAdmin1: BrowserContext | undefined;
	let ctxAdmin2: BrowserContext | undefined;
	let ctxAthleteA: BrowserContext | undefined;
	let ctxViewerB: BrowserContext | undefined;

	try {
		const { baseUrl } = worker;
		[ctxAdmin1, ctxAdmin2, ctxAthleteA, ctxViewerB] = await Promise.all([
			browser.newContext(),
			browser.newContext(),
			browser.newContext(),
			browser.newContext(),
		]);

		await Promise.all([
			addSignedSessionCookie(ctxAdmin1, baseUrl, SID_ADMIN_1),
			addSignedSessionCookie(ctxAdmin2, baseUrl, SID_ADMIN_2),
			addSignedSessionCookie(ctxAthleteA, baseUrl, SID_ATHLETE_A),
			addSignedSessionCookie(ctxViewerB, baseUrl, SID_VIEWER_B),
		]);

		const [pageAdmin1, pageAdmin2, pageAthleteA, pageViewerB] =
			await Promise.all([
				ctxAdmin1.newPage(),
				ctxAdmin2.newPage(),
				ctxAthleteA.newPage(),
				ctxViewerB.newPage(),
			]);

		// 1. Thành viên B mở BXH live: thấy "Trực tiếp", Nguyễn Văn A (#1 · 15,0 km) đứng trên Trần Thị B (#2 · 8,0 km)
		await pageViewerB.goto(`${baseUrl}/events/pilot-block-live?tab=board`, {
			waitUntil: "load",
		});
		await expect(
			pageViewerB.getByText("Trực tiếp", { exact: true }),
		).toBeVisible({
			timeout: 15_000,
		});

		const rowsOnViewer = pageViewerB.locator('[data-testid^="athlete-row-"]');
		await expect(rowsOnViewer).toHaveCount(2);
		await expect(rowsOnViewer.nth(0)).toHaveAttribute(
			"data-testid",
			"athlete-row-3",
		);
		await expect(rowsOnViewer.nth(0)).toContainText("15,0 km");
		await expect(rowsOnViewer.nth(1)).toHaveAttribute(
			"data-testid",
			"athlete-row-4",
		);

		let viewerNavigations = 0;
		pageViewerB.on("framenavigated", (frame) => {
			if (frame === pageViewerB.mainFrame()) {
				viewerNavigations += 1;
			}
		});
		await pageViewerB.evaluate(() => {
			window.__s4LiveNoReload = "intact";
		});

		// 2. Admin 1 mở tab Giám sát nghi vấn -> bấm "Chặn VĐV" trên dòng Nguyễn Văn A
		await pageAdmin1.goto(`${baseUrl}/admin/events/1?tab=suspects`, {
			waitUntil: "load",
		});
		await expect(pageAdmin1.getByText("Nguyễn Văn A")).toBeVisible();
		await pageAdmin1.getByRole("button", { name: "Chặn VĐV" }).click();

		const blockDialog = pageAdmin1.getByRole("dialog");
		await expect(blockDialog).toBeVisible();
		await blockDialog
			.getByLabel(/Ghi chú bằng chứng nội bộ/)
			.fill("Đối chiếu trùng lặp tuyến đường chạy bất thường trên giải pilot.");
		await blockDialog
			.getByRole("button", { name: "Xác nhận chặn VĐV" })
			.click();
		await expect(blockDialog).toBeHidden({ timeout: 15_000 });

		// 3. BXH bên trình duyệt Thành viên B TỰ ĐỘNG cập nhật qua WebSocket không cần reload:
		// Trần Thị B lên đầu (#1), Nguyễn Văn A rơi xuống cuối bảng (blocked-row-3) kèm huy hiệu "Đã bị chặn"
		await expect(rowsOnViewer).toHaveCount(1, { timeout: 15_000 });
		await expect(rowsOnViewer.nth(0)).toHaveAttribute(
			"data-testid",
			"athlete-row-4",
		);
		const blockedRowA = pageViewerB.getByTestId("blocked-row-3");
		await expect(blockedRowA).toBeVisible();
		await expect(blockedRowA).toContainText("Nguyễn Văn A");
		await expect(blockedRowA).toContainText("Đã bị chặn");
		expect(viewerNavigations).toBe(0);
		expect(await pageViewerB.evaluate(() => window.__s4LiveNoReload)).toBe(
			"intact",
		);

		// 4. VĐV A mở trang sự kiện -> thấy banner bị chặn -> gửi kháng nghị
		await pageAthleteA.goto(`${baseUrl}/events/pilot-block-live`, {
			waitUntil: "load",
		});
		await expect(
			pageAthleteA.getByRole("button", { name: "Gửi kháng nghị" }),
		).toBeVisible();
		await pageAthleteA.getByRole("button", { name: "Gửi kháng nghị" }).click();

		const appealDialog = pageAthleteA.getByRole("dialog");
		await expect(appealDialog).toBeVisible();
		await appealDialog
			.getByRole("textbox")
			.fill(
				"Em chạy cùng nhóm xuất phát công viên, xin BTC kiểm tra lại thiết bị Garmin.",
			);
		await appealDialog.getByRole("button", { name: /Gửi kháng nghị/ }).click();
		await expect(appealDialog).toBeHidden({ timeout: 15_000 });
		await expect(
			pageAthleteA.getByText("Kháng nghị đang chờ xử lý"),
		).toBeVisible();

		// 5. BR-20: Admin 1 mở tab Chặn & kháng nghị -> nút "Chấp nhận & Gỡ chặn" bị vô hiệu hoá vì chính Admin 1 đã chặn
		await pageAdmin1.goto(`${baseUrl}/admin/events/1?tab=blocks`, {
			waitUntil: "load",
		});
		await expect(
			pageAdmin1.getByRole("button", { name: "Chấp nhận & Gỡ chặn" }),
		).toBeDisabled();

		// 6. Admin 2 (độc lập) mở tab Chặn & kháng nghị -> chấp nhận qua DecisionDialog -> BXH bên Thành viên B tự khôi phục hạng #1 không reload!
		await pageAdmin2.goto(`${baseUrl}/admin/events/1?tab=blocks`, {
			waitUntil: "load",
		});
		const acceptBtn = pageAdmin2.getByRole("button", {
			name: "Chấp nhận & Gỡ chặn",
		});
		await expect(acceptBtn).toBeEnabled();
		await acceptBtn.click();

		const decisionDialog = pageAdmin2.getByRole("dialog");
		await expect(decisionDialog).toBeVisible();
		await decisionDialog
			.getByLabel(/Lý do quyết định/)
			.fill(
				"Đã đối chiếu dữ liệu đồng hồ Garmin gốc hợp lệ, chấp nhận gỡ chặn.",
			);
		await decisionDialog
			.getByRole("button", { name: "Chấp nhận & Gỡ chặn", exact: true })
			.click();
		await expect(decisionDialog).toBeHidden({ timeout: 15_000 });

		// 7. Thành viên B thấy Nguyễn Văn A trở lại hạng #1 (15,0 km) ngay lập tức không cần reload!
		await expect(rowsOnViewer).toHaveCount(2, { timeout: 15_000 });
		await expect(pageViewerB.getByTestId("blocked-row-3")).toHaveCount(0);
		await expect(rowsOnViewer.nth(0)).toHaveAttribute(
			"data-testid",
			"athlete-row-3",
		);
		await expect(rowsOnViewer.nth(0)).toContainText("15,0 km");
		expect(viewerNavigations).toBe(0);
		expect(await pageViewerB.evaluate(() => window.__s4LiveNoReload)).toBe(
			"intact",
		);
	} finally {
		await Promise.allSettled([
			ctxAdmin1?.close(),
			ctxAdmin2?.close(),
			ctxAthleteA?.close(),
			ctxViewerB?.close(),
		]);
		await worker.stop();
	}
});
