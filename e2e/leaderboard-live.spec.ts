import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { type BrowserContext, expect, type Page, test } from "@playwright/test";
import { CONSENT_VERSION } from "@shared/me";
import { DEFAULT_RULES } from "@shared/rules";
import { serializeSigned } from "hono/utils/cookie";

const rootDir = resolve(fileURLToPath(new URL("..", import.meta.url)));
const wranglerBin = resolve(rootDir, "node_modules/wrangler/bin/wrangler.js");
const publicDir = resolve(rootDir, "public");
const indexHtmlPath = resolve(publicDir, "index.html");

const TEST_SESSION_SECRET = "test-session-secret-playwright-e2e";
const TEST_STRAVA_SUBSCRIPTION_ID = 999_001;
const TEST_WEBHOOK_PATH_SECRET = "e2e_webhook_secret_token_12345";

const SESSION_ID_USER_1 = "sess_e2e_user_1_0000000000000001";
const SESSION_ID_USER_2 = "sess_e2e_user_2_0000000000000002";

const USER_1_STRAVA_ATHLETE_ID = 100_001;
const USER_2_STRAVA_ATHLETE_ID = 100_002;
const USER_1_SEEDED_ACTIVITY_ID = 9_001_001;
const USER_2_SEEDED_ACTIVITY_ID = 9_002_001;

const RETRYABLE_RM_CODES = new Set(["EBUSY", "EPERM", "EACCES", "ENOTEMPTY"]);

declare global {
	interface Window {
		__liveBoardNoReload?: string;
	}
}

function ensureWebBuild(): void {
	const hasBuiltAssets =
		existsSync(indexHtmlPath) &&
		existsSync(resolve(publicDir, "assets")) &&
		readFileSync(indexHtmlPath, "utf8").includes("/assets/");

	if (process.env.SKIP_WEB_BUILD === "1" && hasBuiltAssets) {
		return;
	}

	const npmExecPath = process.env.npm_execpath;
	if (npmExecPath && existsSync(npmExecPath)) {
		if (/\.(?:c|m)?js$/i.test(npmExecPath)) {
			execFileSync(process.execPath, [npmExecPath, "run", "build:web"], {
				cwd: rootDir,
				stdio: "inherit",
			});
			return;
		}
		if (/\.exe$/i.test(npmExecPath)) {
			execFileSync(npmExecPath, ["run", "build:web"], {
				cwd: rootDir,
				stdio: "inherit",
			});
			return;
		}
	}

	execFileSync(
		process.execPath,
		[
			resolve(rootDir, "node_modules/vite/bin/vite.js"),
			"build",
			"--config",
			"web/vite.config.ts",
		],
		{ cwd: rootDir, stdio: "inherit" },
	);
	execFileSync(
		process.execPath,
		[resolve(rootDir, "scripts/check-bundle.mjs")],
		{ cwd: rootDir, stdio: "inherit" },
	);
}

function findFreePort(): Promise<number> {
	return new Promise((resolvePort, rejectPort) => {
		const srv = createServer();
		srv.unref();
		srv.once("error", rejectPort);
		srv.listen(0, "127.0.0.1", () => {
			const addr = srv.address();
			if (!addr || typeof addr === "string") {
				srv.close(() =>
					rejectPort(new Error("Could not allocate free TCP port")),
				);
				return;
			}
			const port = addr.port;
			srv.close((err) => {
				if (err) {
					rejectPort(err);
					return;
				}
				resolvePort(port);
			});
		});
	});
}

function formatIsoDateInHcm(epochSec: number): string {
	return new Intl.DateTimeFormat("en-CA", {
		timeZone: "Asia/Ho_Chi_Minh",
		year: "numeric",
		month: "2-digit",
		day: "2-digit",
	}).format(new Date(epochSec * 1000));
}

function pickNonSundayEpoch(candidateEpoch: number): number {
	const isoDate = formatIsoDateInHcm(candidateEpoch);
	const weekday = new Date(`${isoDate}T00:00:00Z`).getUTCDay();
	return weekday === 0 ? candidateEpoch - 86_400 : candidateEpoch;
}

async function createSignedSidValue(sessionId: string): Promise<string> {
	const headerPair = await serializeSigned(
		"sid",
		sessionId,
		TEST_SESSION_SECRET,
	);
	const eqIdx = headerPair.indexOf("=");
	if (eqIdx < 0) {
		throw new Error("Failed to sign sid cookie");
	}
	const semiIdx = headerPair.indexOf(";", eqIdx);
	return semiIdx < 0
		? headerPair.slice(eqIdx + 1)
		: headerPair.slice(eqIdx + 1, semiIdx);
}

function buildSeedSql(nowSec: number): string {
	const registrationOpenAt = nowSec - 10 * 86_400;
	const eventStartAt = nowSec - 7 * 86_400;
	const eventEndAt = nowSec + 7 * 86_400;
	const teamLockAt = nowSec + 5 * 86_400;
	const sessionExpiresAt = nowSec + 86_400;

	// Chọn ngày không phải Chủ nhật (múi giờ sự kiện) để 12.5 km giữ nguyên hệ số ×1 = 12.5 km điểm.
	const user1ActStart = pickNonSundayEpoch(nowSec - 7_200);
	const user2ActStart = pickNonSundayEpoch(nowSec - 14_400);
	const user2LocalDate = formatIsoDateInHcm(user2ActStart);

	const rulesSqlLiteral = JSON.stringify(DEFAULT_RULES).replace(/'/g, "''");

	return `
PRAGMA foreign_keys = ON;

INSERT INTO users (id, strava_athlete_id, firstname, lastname, display_name, avatar_url, sex, role, status, consent_at, consent_version, created_at, updated_at)
VALUES
  (1, ${USER_1_STRAVA_ATHLETE_ID}, 'Văn A', 'Nguyễn', 'Nguyễn Văn A', NULL, 'M', 'member', 'active', ${nowSec}, ${CONSENT_VERSION}, ${nowSec}, ${nowSec}),
  (2, ${USER_2_STRAVA_ATHLETE_ID}, 'Thị B', 'Trần', 'Trần Thị B', NULL, 'F', 'member', 'active', ${nowSec}, ${CONSENT_VERSION}, ${nowSec}, ${nowSec});

INSERT INTO sessions (id, user_id, expires_at, created_at)
VALUES
  ('${SESSION_ID_USER_1}', 1, ${sessionExpiresAt}, ${nowSec}),
  ('${SESSION_ID_USER_2}', 2, ${sessionExpiresAt}, ${nowSec});

INSERT INTO events (
  id, slug, name, description, category, timezone,
  registration_open_at, start_at, end_at, team_lock_at,
  grace_hours, has_teams, status, rules_json, published, featured, created_at
) VALUES (
  1,
  'pilot-live',
  'Giải Chạy CLB Pilot Live',
  'Sự kiện kiểm thử BXH thời gian thực qua WebSocket và Durable Object.',
  'challenge',
  'Asia/Ho_Chi_Minh',
  ${registrationOpenAt},
  ${eventStartAt},
  ${eventEndAt},
  ${teamLockAt},
  72,
  1,
  'running',
  '${rulesSqlLiteral}',
  1,
  1,
  ${nowSec}
);

INSERT INTO teams (id, event_id, name, captain_user_id, created_at)
VALUES
  (1, 1, 'Đội Tia Chớp', NULL, ${nowSec}),
  (2, 1, 'Đội Bình Minh', 2, ${nowSec});

-- User 2 đã tham gia giải với 5.0 km hợp lệ
INSERT INTO event_participants (event_id, user_id, team_id, joined_at)
VALUES (1, 2, 2, ${nowSec - 86_400});

INSERT INTO activities (
  id, user_id, sport_type, name, distance_m, moving_time_s, elapsed_time_s,
  start_at, manual, trainer, has_gps, device_name, average_speed, max_speed,
  has_heartrate, avg_hr, max_hr, hr_coverage, hr_speed_corr, hr_warmup_rise, hr_efficiency,
  first_seen_at, fetched_at
) VALUES (
  ${USER_2_SEEDED_ACTIVITY_ID}, 2, 'Run', 'Morning Run', 5000, 1800, 1850,
  ${user2ActStart}, 0, 0, 1, 'COROS Pace 3', 2.78, 3.8,
  1, 148, 166, 0.98, 0.8, 22, 53.2,
  ${user2ActStart + 1900}, ${user2ActStart + 1900}
);

INSERT INTO activity_results (
  event_id, activity_id, user_id, auto_status, reasons_json, risk_score,
  final_status, local_date, distance_km, counted_km, multiplier, points_km, evaluated_at
) VALUES (
  1, ${USER_2_SEEDED_ACTIVITY_ID}, 2, 'valid', '[]', 0,
  'valid', '${user2LocalDate}', 5.0, 5.0, 1.0, 5.0, ${nowSec}
);

INSERT INTO user_event_stats (
  event_id, user_id, team_id, total_km, points_km, valid_days, valid_activities, finished, blocked, reached_at, updated_at
) VALUES (
  1, 2, 2, 5.0, 5.0, 1, 1, 0, 0, ${user2ActStart}, ${nowSec}
);

-- User 1 có sẵn bài chạy hợp lệ 12.5 km trong cửa sổ sự kiện nhưng CHƯA tham gia giải
INSERT INTO activities (
  id, user_id, sport_type, name, distance_m, moving_time_s, elapsed_time_s,
  start_at, manual, trainer, has_gps, device_name, average_speed, max_speed,
  has_heartrate, avg_hr, max_hr, hr_coverage, hr_speed_corr, hr_warmup_rise, hr_efficiency,
  first_seen_at, fetched_at
) VALUES (
  ${USER_1_SEEDED_ACTIVITY_ID}, 1, 'Run', 'Tempo 12.5K', 12500, 4125, 4200,
  ${user1ActStart}, 0, 0, 1, 'Garmin Forerunner 265', 3.03, 4.2,
  1, 152, 171, 0.98, 0.82, 24, 50.1,
  ${user1ActStart + 4260}, ${user1ActStart + 4260}
);
`;
}

async function waitForWranglerReady(
	baseUrl: string,
	proc: ChildProcess,
	logs: readonly string[],
	timeoutMs = 35_000,
): Promise<void> {
	const deadline = Date.now() + timeoutMs;
	while (Date.now() < deadline) {
		if (proc.exitCode !== null) {
			throw new Error(
				`wrangler dev exited prematurely with code ${proc.exitCode}:\n${logs.join("")}`,
			);
		}
		try {
			const res = await fetch(`${baseUrl}/api/health`);
			if (res.ok) {
				return;
			}
		} catch {
			// Server chưa lắng nghe xong — thử lại sau 250ms.
		}
		await new Promise((r) => setTimeout(r, 250));
	}
	throw new Error(
		`Timed out waiting for wrangler dev at ${baseUrl}:\n${logs.join("")}`,
	);
}

async function waitForProcessExit(
	proc: ChildProcess,
	timeoutMs: number,
): Promise<void> {
	if (proc.exitCode !== null) {
		return;
	}
	let timer: ReturnType<typeof setTimeout> | undefined;
	try {
		await Promise.race([
			once(proc, "exit"),
			new Promise<void>((resolveTimer) => {
				timer = setTimeout(resolveTimer, timeoutMs);
			}),
		]);
	} finally {
		if (timer !== undefined) {
			clearTimeout(timer);
		}
	}
}

async function stopWranglerProcess(proc: ChildProcess | null): Promise<void> {
	if (!proc || proc.exitCode !== null) {
		return;
	}
	const pid = proc.pid;
	if (process.platform === "win32" && pid !== undefined) {
		try {
			execFileSync("taskkill", ["/PID", String(pid), "/T", "/F"], {
				stdio: "ignore",
			});
		} catch {
			// Tiến trình có thể đã tự thoát.
		}
	} else {
		proc.kill("SIGTERM");
	}

	await waitForProcessExit(proc, 5_000);

	if (proc.exitCode === null && process.platform !== "win32") {
		try {
			proc.kill("SIGKILL");
		} catch {
			// Tiến trình có thể vừa thoát.
		}
		await waitForProcessExit(proc, 2_000);
	}
}

function spawnWranglerDev(
	port: number,
	baseUrl: string,
	persistDir: string,
	logs: string[],
): ChildProcess {
	const proc = spawn(
		process.execPath,
		[
			wranglerBin,
			"dev",
			"--local",
			"--ip",
			"127.0.0.1",
			"--port",
			String(port),
			"--persist-to",
			persistDir,
			"--show-interactive-dev-session=false",
			"--var",
			`APP_URL:${baseUrl}`,
			"--var",
			"DEFAULT_TZ:Asia/Ho_Chi_Minh",
			"--var",
			"STRAVA_CLIENT_ID:test-playwright-client-id",
			"--var",
			"STRAVA_CLIENT_SECRET:test-playwright-client-secret",
			"--var",
			"STRAVA_VERIFY_TOKEN:test-playwright-verify-token",
			"--var",
			`STRAVA_SUBSCRIPTION_ID:${TEST_STRAVA_SUBSCRIPTION_ID}`,
			"--var",
			`STRAVA_WEBHOOK_PATH_SECRET:${TEST_WEBHOOK_PATH_SECRET}`,
			"--var",
			`SESSION_SECRET:${TEST_SESSION_SECRET}`,
			"--var",
			"TOKEN_ENC_KEY:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=",
			"--var",
			"ATHLETE_HASH_KEY://////////////////////////////////////////8=",
		],
		{
			cwd: rootDir,
			stdio: ["ignore", "pipe", "pipe"],
			env: {
				...process.env,
				CI: "true",
				WRANGLER_SEND_METRICS: "false",
			},
		},
	);

	proc.stdout?.on("data", (chunk: Buffer) => {
		logs.push(chunk.toString("utf8"));
	});
	proc.stderr?.on("data", (chunk: Buffer) => {
		logs.push(chunk.toString("utf8"));
	});
	proc.on("error", (err) => {
		logs.push(`[spawn error] ${err.message}\n`);
	});

	return proc;
}

interface StartedWranglerServer {
	readonly proc: ChildProcess;
	readonly port: number;
	readonly baseUrl: string;
}

async function startWranglerWithRetry(
	persistDir: string,
	maxAttempts = 3,
): Promise<StartedWranglerServer> {
	let lastError: unknown;

	for (let attempt = 1; attempt <= maxAttempts; attempt++) {
		const port = await findFreePort();
		const baseUrl = `http://127.0.0.1:${port}`;
		const wranglerLogs: string[] = [];
		const proc = spawnWranglerDev(port, baseUrl, persistDir, wranglerLogs);

		try {
			await waitForWranglerReady(baseUrl, proc, wranglerLogs);
			return { proc, port, baseUrl };
		} catch (err) {
			lastError = err;
			const exitedPrematurely = proc.exitCode !== null;
			await stopWranglerProcess(proc);
			if (!exitedPrematurely || attempt === maxAttempts) {
				throw err;
			}
		}
	}

	throw lastError instanceof Error
		? lastError
		: new Error("Failed to start wrangler dev");
}

async function removeTempDirWithRetry(dirPath: string): Promise<void> {
	const maxAttempts = 10;
	for (let attempt = 1; attempt <= maxAttempts; attempt++) {
		try {
			await rm(dirPath, { recursive: true, force: true });
			return;
		} catch (err) {
			const code =
				err && typeof err === "object" && "code" in err
					? String((err as NodeJS.ErrnoException).code)
					: "";
			if (!RETRYABLE_RM_CODES.has(code) || attempt === maxAttempts) {
				console.warn(
					`[e2e] Warning: could not remove temp dir ${dirPath} after ${attempt} attempt(s) (${code || "UNKNOWN"})`,
				);
				return;
			}
			await new Promise((r) => setTimeout(r, 250));
		}
	}
}

async function assertInitialBoardState(page: Page): Promise<void> {
	await expect(page.getByText("Trực tiếp")).toBeVisible({ timeout: 15_000 });
	const user2Row = page.getByTestId("athlete-row-2");
	await expect(user2Row).toBeVisible();
	await expect(user2Row).toContainText("Trần Thị B");
	await expect(user2Row).toContainText("5,0 km");
	await expect(page.getByTestId("athlete-row-1")).toHaveCount(0);
}

async function assertLiveUpdatedBoardState(page: Page): Promise<void> {
	const user1Row = page.getByTestId("athlete-row-1");
	await expect(user1Row).toBeVisible({ timeout: 15_000 });
	await expect(user1Row).toContainText("Nguyễn Văn A");
	await expect(user1Row).toContainText("12,5 km");

	const podium = page.getByRole("region", {
		name: "Top 3 vận động viên dẫn đầu",
	});
	await expect(podium).toContainText("Nguyễn Văn A");
	await expect(podium).toContainText("12,5 km");

	// Kiểm tra thứ tự xếp hạng BR-12: dòng đầu tiên (#1) là Nguyễn Văn A (12,5 km), dòng thứ 2 (#2) là Trần Thị B (5,0 km)
	const rows = page.locator('[data-testid^="athlete-row-"]');
	await expect(rows).toHaveCount(2);
	await expect(rows.nth(0)).toHaveAttribute("data-testid", "athlete-row-1");
	await expect(rows.nth(1)).toHaveAttribute("data-testid", "athlete-row-2");
}

async function assertWebhookDeletedBoardState(page: Page): Promise<void> {
	const user2Row = page.getByTestId("athlete-row-2");
	const user1Row = page.getByTestId("athlete-row-1");

	await expect(user1Row).toContainText("0,0 km", { timeout: 15_000 });
	await expect(user1Row).toContainText("Nguyễn Văn A");
	await expect(user2Row).toContainText("Trần Thị B");
	await expect(user2Row).toContainText("5,0 km");

	const podium = page.getByRole("region", {
		name: "Top 3 vận động viên dẫn đầu",
	});
	await expect(podium).toContainText("Trần Thị B");
	await expect(podium).toContainText("5,0 km");

	// Sau webhook xoá bài 12.5 km: Trần Thị B trở lại #1 (5,0 km), Nguyễn Văn A rơi xuống #2 (0,0 km)
	const rows = page.locator('[data-testid^="athlete-row-"]');
	await expect(rows).toHaveCount(2);
	await expect(rows.nth(0)).toHaveAttribute("data-testid", "athlete-row-2");
	await expect(rows.nth(1)).toHaveAttribute("data-testid", "athlete-row-1");
}

async function assertZeroReloads(
	pageA: Page,
	pageB: Page,
	navigationsA: number,
	navigationsB: number,
): Promise<void> {
	expect(navigationsA).toBe(0);
	expect(navigationsB).toBe(0);

	const [sentinelA, sentinelB] = await Promise.all([
		pageA.evaluate(() => window.__liveBoardNoReload),
		pageB.evaluate(() => window.__liveBoardNoReload),
	]);
	expect(sentinelA).toBe("intact");
	expect(sentinelB).toBe("intact");
}

test("[BR-12] 2 trình duyệt đang mở BXH tự động cập nhật live qua WebSocket + Durable Object không cần reload", async ({
	browser,
}) => {
	test.setTimeout(180_000);
	ensureWebBuild();

	// Dùng đường dẫn ngắn trong `os.tmpdir()` để tránh giới hạn Windows MAX_PATH (260 ký tự) của SQLite trong workerd.
	const persistDir = mkdtempSync(join(tmpdir(), "clb-e2e-"));

	let wranglerProc: ChildProcess | null = null;
	let ctxA: BrowserContext | undefined;
	let ctxB: BrowserContext | undefined;

	try {
		const wranglerEnv = {
			...process.env,
			CI: "true",
			WRANGLER_SEND_METRICS: "false",
		};

		execFileSync(
			process.execPath,
			[
				wranglerBin,
				"d1",
				"migrations",
				"apply",
				"clb-race",
				"--local",
				"--persist-to",
				persistDir,
				"-y",
			],
			{ cwd: rootDir, stdio: "pipe", env: wranglerEnv },
		);

		const seedSqlPath = resolve(persistDir, "seed.sql");
		writeFileSync(
			seedSqlPath,
			buildSeedSql(Math.floor(Date.now() / 1000)),
			"utf8",
		);

		execFileSync(
			process.execPath,
			[
				wranglerBin,
				"d1",
				"execute",
				"clb-race",
				"--local",
				"--persist-to",
				persistDir,
				`--file=${seedSqlPath}`,
			],
			{ cwd: rootDir, stdio: "pipe", env: wranglerEnv },
		);

		const started = await startWranglerWithRetry(persistDir);
		wranglerProc = started.proc;
		const { port, baseUrl } = started;

		const [sidUser1, sidUser2] = await Promise.all([
			createSignedSidValue(SESSION_ID_USER_1),
			createSignedSidValue(SESSION_ID_USER_2),
		]);

		ctxA = await browser.newContext();
		ctxB = await browser.newContext();

		await Promise.all([
			ctxA.addCookies([
				{
					name: "sid",
					value: sidUser1,
					url: baseUrl,
					httpOnly: true,
					sameSite: "Lax",
				},
			]),
			ctxB.addCookies([
				{
					name: "sid",
					value: sidUser2,
					url: baseUrl,
					httpOnly: true,
					sameSite: "Lax",
				},
			]),
		]);

		const [pageA, pageB] = await Promise.all([ctxA.newPage(), ctxB.newPage()]);

		const boardUrl = `${baseUrl}/events/pilot-live?tab=board`;
		await Promise.all([
			pageA.goto(boardUrl, { waitUntil: "load" }),
			pageB.goto(boardUrl, { waitUntil: "load" }),
		]);

		await Promise.all([
			assertInitialBoardState(pageA),
			assertInitialBoardState(pageB),
		]);

		let navigationsA = 0;
		let navigationsB = 0;
		pageA.on("framenavigated", (frame) => {
			if (frame === pageA.mainFrame()) {
				navigationsA += 1;
			}
		});
		pageB.on("framenavigated", (frame) => {
			if (frame === pageB.mainFrame()) {
				navigationsB += 1;
			}
		});

		await Promise.all([
			pageA.evaluate(() => {
				window.__liveBoardNoReload = "intact";
			}),
			pageB.evaluate(() => {
				window.__liveBoardNoReload = "intact";
			}),
		]);

		// Pha 1: User 1 tham gia giải -> evaluateUser chấm bài 12.5 km có sẵn -> notifyLeaderboard -> DO alarm 2s -> broadcast WS
		const joinRes = await ctxA.request.post(
			`${baseUrl}/api/events/pilot-live/join`,
			{
				headers: {
					Origin: baseUrl,
					"Content-Type": "application/json",
				},
				data: { team_id: 1 },
			},
		);
		expect(joinRes.status()).toBe(200);

		await Promise.all([
			assertLiveUpdatedBoardState(pageA),
			assertLiveUpdatedBoardState(pageB),
		]);
		await assertZeroReloads(pageA, pageB, navigationsA, navigationsB);

		// Pha 2: Gửi Strava webhook giả `activity/delete` -> processWebhookEvent xoá mềm & chấm lại -> notifyLeaderboard -> DO alarm 2s -> broadcast WS
		const webhookRes = await fetch(
			`http://127.0.0.1:${port}/webhooks/strava/${TEST_WEBHOOK_PATH_SECRET}`,
			{
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({
					subscription_id: TEST_STRAVA_SUBSCRIPTION_ID,
					owner_id: USER_1_STRAVA_ATHLETE_ID,
					object_type: "activity",
					object_id: USER_1_SEEDED_ACTIVITY_ID,
					aspect_type: "delete",
					updates: {},
					event_time: Math.floor(Date.now() / 1000),
				}),
			},
		);
		expect(webhookRes.status).toBe(200);
		await expect(webhookRes.json()).resolves.toEqual({ status: "queued" });

		await Promise.all([
			assertWebhookDeletedBoardState(pageA),
			assertWebhookDeletedBoardState(pageB),
		]);
		await assertZeroReloads(pageA, pageB, navigationsA, navigationsB);
	} finally {
		await Promise.allSettled([ctxA?.close(), ctxB?.close()]);
		await stopWranglerProcess(wranglerProc);
		await removeTempDirWithRetry(persistDir);
	}
});
