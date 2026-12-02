import { readFileSync } from "node:fs";
import { type BrowserContext, expect, test } from "@playwright/test";
import { CONSENT_VERSION } from "@shared/me";
import {
	addSignedSessionCookie,
	formatIsoDateInHcm,
	pickNonSundayEpoch,
	startLocalWorkerWithSeed,
} from "./helpers/wrangler-harness";

const SID_ADMIN = "sess_e2e_lifecycle_admin_000001";
const SID_ATHLETE = "sess_e2e_lifecycle_runner_00002";
const RUNNER_STRAVA_ATHLETE_ID = 303_999;

function buildLifecycleSeedSql(nowSec: number): string {
	const sessionExpiresAt = nowSec + 86_400;
	const actStart = pickNonSundayEpoch(nowSec - 3600);
	const splitsJson = JSON.stringify([
		{ d: 2000, t: 820 },
		{ d: 2000, t: 820 },
		{ d: 1000, t: 150 }, // SPLIT_TOO_FAST -> tự động vào hàng chờ review
		{ d: 2500, t: 1020 },
		{ d: 2500, t: 1040 },
	]);

	return `
PRAGMA foreign_keys = ON;

INSERT INTO users (id, strava_athlete_id, display_name, sex, role, status, consent_at, consent_version, created_at, updated_at)
VALUES
  (1, 303001, 'Admin Điều Hành', 'M', 'admin', 'active', ${nowSec}, ${CONSENT_VERSION}, ${nowSec}, ${nowSec}),
  (2, ${RUNNER_STRAVA_ATHLETE_ID}, 'Lê Minh Khoa', 'M', 'member', 'active', ${nowSec}, ${CONSENT_VERSION}, ${nowSec}, ${nowSec});

INSERT INTO sessions (id, user_id, expires_at, created_at)
VALUES
  ('${SID_ADMIN}', 1, ${sessionExpiresAt}, ${nowSec}),
  ('${SID_ATHLETE}', 2, ${sessionExpiresAt}, ${nowSec});

-- Bài chạy 10 km có 1 km bất thường (SPLIT_TOO_FAST) sẽ tự động vào hàng chờ duyệt khi VĐV tham gia giải
INSERT INTO activities (
  id, user_id, sport_type, name, distance_m, moving_time_s, elapsed_time_s,
  start_at, manual, trainer, has_gps, device_name, splits_json, visibility, first_seen_at, fetched_at
) VALUES (
  9200001, 2, 'Run', 'Chạy sáng 10K', 10000, 3850, 3900,
  ${actStart}, 0, 0, 1, 'Garmin Forerunner 965', '${splitsJson}', 'everyone',
  ${actStart + 120}, ${actStart + 120}
);
`;
}

test("[BR-14][BR-15][BR-21][BR-30] Vòng đời sự kiện trên UI Admin: Tạo nháp -> Công bố -> Duyệt override -> Kết thúc sớm (grace=0) -> Chốt giải -> Xuất CSV chuẩn BOM & không lộ athlete id", async ({
	browser,
}) => {
	test.setTimeout(180_000);
	const nowSec = Math.floor(Date.now() / 1000);
	const startDateIso = formatIsoDateInHcm(nowSec - 2 * 86_400);
	const endDateIso = formatIsoDateInHcm(nowSec + 5 * 86_400);

	const worker = await startLocalWorkerWithSeed(
		buildLifecycleSeedSql(nowSec),
		"clb-life-",
	);

	let ctxAdmin: BrowserContext | undefined;
	let ctxAthlete: BrowserContext | undefined;

	try {
		const { baseUrl } = worker;
		[ctxAdmin, ctxAthlete] = await Promise.all([
			browser.newContext({ acceptDownloads: true }),
			browser.newContext(),
		]);

		await Promise.all([
			addSignedSessionCookie(ctxAdmin, baseUrl, SID_ADMIN),
			addSignedSessionCookie(ctxAthlete, baseUrl, SID_ATHLETE),
		]);

		const pageAdmin = await ctxAdmin.newPage();

		// 1. Tạo sự kiện mới ở chế độ Bản nháp (grace_hours = 0 để khi Kết thúc sớm chuyển thẳng sang Chờ chốt giải)
		await pageAdmin.goto(`${baseUrl}/admin/events/new`, { waitUntil: "load" });
		await expect(
			pageAdmin.getByRole("heading", { name: "Tạo sự kiện mới" }),
		).toBeVisible();

		await pageAdmin.getByLabel("Tên sự kiện").fill("Giải Vòng Đời Sprint 4");
		await pageAdmin.getByLabel("Ngày bắt đầu (00:00)").fill(startDateIso);
		await pageAdmin.getByLabel("Ngày kết thúc (23:59)").fill(endDateIso);
		await pageAdmin.getByLabel("Thời gian ân hạn đồng bộ (giờ)").fill("0");

		await pageAdmin
			.getByRole("button", { name: "Tạo sự kiện", exact: true })
			.click();

		// Chuyển hướng sang /admin/events/:id ở trạng thái Bản nháp kèm slug tự sinh chỉ đọc
		await expect(pageAdmin).toHaveURL(/\/admin\/events\/\d+$/, {
			timeout: 15_000,
		});
		const slugLocator = pageAdmin.locator(
			"text=/^giai-vong-doi-sprint-4-[a-z0-9]{9}$/",
		);
		await expect(slugLocator.first()).toBeVisible();
		const generatedSlug =
			(await slugLocator.first().textContent())?.trim() ?? "";
		expect(generatedSlug).toMatch(/^giai-vong-doi-sprint-4-[a-z0-9]{9}$/);

		// 2. Xuất bản (Công bố sự kiện) trên giao diện
		await pageAdmin.getByRole("button", { name: "Công bố sự kiện" }).click();
		await expect(
			pageAdmin.getByRole("tab", { name: /Duyệt hoạt động/ }),
		).toBeVisible({ timeout: 15_000 });

		// 3. VĐV tham gia giải -> hoạt động 10 km có SPLIT_TOO_FAST tự động vào hàng chờ review
		const joinRes = await ctxAthlete.request.post(
			`${baseUrl}/api/events/${generatedSlug}/join`,
			{
				headers: { Origin: baseUrl },
			},
		);
		expect(joinRes.status()).toBe(200);

		// 4. Admin vào tab Duyệt hoạt động -> Duyệt hợp lệ qua DecisionDialog
		const eventIdMatch = /\/admin\/events\/(\d+)/.exec(pageAdmin.url());
		const eventId = eventIdMatch?.[1] ?? "1";
		await pageAdmin.goto(`${baseUrl}/admin/events/${eventId}?tab=review`, {
			waitUntil: "load",
		});
		await expect(pageAdmin.getByText("Lê Minh Khoa")).toBeVisible();
		await pageAdmin.getByRole("button", { name: "Duyệt hợp lệ" }).click();

		const overrideDialog = pageAdmin.getByRole("dialog");
		await expect(overrideDialog).toBeVisible();
		await overrideDialog
			.getByLabel(/Lý do quyết định/)
			.fill(
				"Đã đối chiếu tín hiệu GPS cục bộ, xác nhận bài chạy 10 km hợp lệ.",
			);
		await overrideDialog
			.getByRole("button", { name: "Duyệt hợp lệ", exact: true })
			.click();
		await expect(overrideDialog).toBeHidden({ timeout: 15_000 });
		await expect(
			pageAdmin.getByText("Hàng chờ duyệt đang trống"),
		).toBeVisible();

		// 5. Về danh sách Quản lý sự kiện: kiểm tra KHÔNG có nút xoá (BR-21), bấm "Kết thúc sớm"
		await pageAdmin.goto(`${baseUrl}/admin/events`, { waitUntil: "load" });
		await expect(pageAdmin.getByRole("button", { name: /xoá/i })).toHaveCount(
			0,
		);

		await pageAdmin
			.getByRole("button", {
				name: "Kết thúc sớm Giải Vòng Đời Sprint 4",
			})
			.click();

		const endNowDialog = pageAdmin.getByRole("dialog");
		await expect(endNowDialog).toBeVisible();
		await endNowDialog
			.getByLabel(/Lý do quyết định/)
			.fill("Kết thúc sớm giải chạy thử nghiệm để tiến hành chốt kết quả.");
		await endNowDialog
			.getByRole("button", { name: "Kết thúc sớm ngay", exact: true })
			.click();
		await expect(endNowDialog).toBeHidden({ timeout: 15_000 });

		// 6. Vào lại trang quản trị sự kiện (đã ở trạng thái awaiting_finalize vì grace_hours = 0) -> bấm "Chốt giải"
		await pageAdmin.goto(`${baseUrl}/admin/events/${eventId}?tab=info`, {
			waitUntil: "load",
		});
		const finalizeBtn = pageAdmin.getByRole("button", {
			name: "Chốt giải",
			exact: true,
		});
		await expect(finalizeBtn).toBeVisible();
		await finalizeBtn.click();

		const finalizeDialog = pageAdmin.getByRole("dialog");
		await expect(finalizeDialog).toBeVisible();
		await finalizeDialog
			.getByLabel(/Lý do quyết định/)
			.fill("Hàng chờ duyệt trống, đối soát xong toàn bộ kết quả giải.");
		await finalizeDialog
			.getByRole("button", { name: "Xác nhận chốt giải", exact: true })
			.click();
		await expect(finalizeDialog).toBeHidden({ timeout: 15_000 });
		await expect(
			pageAdmin.getByRole("button", { name: "Mở khoá giải" }),
		).toBeVisible();

		// 7. Xuất tệp CSV kết quả chính thức -> kiểm tra UTF-8 BOM, có tên VĐV & 10 km, KHÔNG lộ strava_athlete_id
		const downloadPromise = pageAdmin.waitForEvent("download");
		await pageAdmin.getByRole("link", { name: "Xuất CSV" }).click();
		const download = await downloadPromise;
		const csvFilePath = await download.path();
		expect(csvFilePath).toBeTruthy();

		const rawBytes = readFileSync(csvFilePath ?? "");
		expect(rawBytes[0]).toBe(0xef);
		expect(rawBytes[1]).toBe(0xbb);
		expect(rawBytes[2]).toBe(0xbf);

		const csvText = rawBytes.toString("utf8");
		expect(csvText).toContain("Lê Minh Khoa");
		expect(csvText).toContain("10");
		expect(csvText).not.toContain(String(RUNNER_STRAVA_ATHLETE_ID));
	} finally {
		await Promise.allSettled([ctxAdmin?.close(), ctxAthlete?.close()]);
		await worker.stop();
	}
});
