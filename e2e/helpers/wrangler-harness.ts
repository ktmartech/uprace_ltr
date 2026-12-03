import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { BrowserContext } from "@playwright/test";
import { serializeSigned } from "hono/utils/cookie";

export const rootDir = resolve(
	fileURLToPath(new URL("../..", import.meta.url)),
);
const wranglerBin = resolve(rootDir, "node_modules/wrangler/bin/wrangler.js");
const publicDir = resolve(rootDir, "public");
const indexHtmlPath = resolve(publicDir, "index.html");

export const TEST_SESSION_SECRET = "test-session-secret-playwright-e2e";
export const TEST_STRAVA_SUBSCRIPTION_ID = 999_001;
export const TEST_WEBHOOK_PATH_SECRET = "e2e_webhook_secret_token_12345";
export const TEST_OPS_TOKEN = "test-ops-secret-token-playwright-e2e";

const RETRYABLE_RM_CODES = new Set(["EBUSY", "EPERM", "EACCES", "ENOTEMPTY"]);

export function ensureWebBuild(): void {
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

export function formatIsoDateInHcm(epochSec: number): string {
	return new Intl.DateTimeFormat("en-CA", {
		timeZone: "Asia/Ho_Chi_Minh",
		year: "numeric",
		month: "2-digit",
		day: "2-digit",
	}).format(new Date(epochSec * 1000));
}

export function pickNonSundayEpoch(candidateEpoch: number): number {
	const isoDate = formatIsoDateInHcm(candidateEpoch);
	const weekday = new Date(`${isoDate}T00:00:00Z`).getUTCDay();
	return weekday === 0 ? candidateEpoch - 86_400 : candidateEpoch;
}

export async function createSignedSidValue(sessionId: string): Promise<string> {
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

export async function addSignedSessionCookie(
	ctx: BrowserContext,
	baseUrl: string,
	sessionId: string,
): Promise<void> {
	const value = await createSignedSidValue(sessionId);
	await ctx.addCookies([
		{
			name: "sid",
			value,
			url: baseUrl,
			httpOnly: true,
			sameSite: "Lax",
		},
	]);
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
			// Wait for server startup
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

export async function stopWranglerProcess(
	proc: ChildProcess | null,
): Promise<void> {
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
			// Already exited
		}
	} else {
		proc.kill("SIGTERM");
	}
	await waitForProcessExit(proc, 5_000);
	if (proc.exitCode === null && process.platform !== "win32") {
		try {
			proc.kill("SIGKILL");
		} catch {
			// Already exited
		}
		await waitForProcessExit(proc, 2_000);
	}
}

export async function removeTempDirWithRetry(dirPath: string): Promise<void> {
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
				return;
			}
			await new Promise((r) => setTimeout(r, 250));
		}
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
			`OPS_TOKEN:${TEST_OPS_TOKEN}`,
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

export interface LocalWorkerHandle {
	readonly baseUrl: string;
	readonly port: number;
	readonly persistDir: string;
	stop: () => Promise<void>;
}

export async function startLocalWorkerWithSeed(
	seedSql: string,
	prefix = "clb-s4-",
): Promise<LocalWorkerHandle> {
	ensureWebBuild();
	const persistDir = mkdtempSync(join(tmpdir(), prefix));
	const wranglerEnv = {
		...process.env,
		CI: "true",
		WRANGLER_SEND_METRICS: "false",
	};

	let proc: ChildProcess | null = null;
	try {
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
		writeFileSync(seedSqlPath, seedSql, "utf8");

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

		let lastError: unknown;
		for (let attempt = 1; attempt <= 3; attempt++) {
			const port = await findFreePort();
			const baseUrl = `http://127.0.0.1:${port}`;
			const logs: string[] = [];
			proc = spawnWranglerDev(port, baseUrl, persistDir, logs);
			try {
				await waitForWranglerReady(baseUrl, proc, logs);
				const runningProc = proc;
				return {
					baseUrl,
					port,
					persistDir,
					stop: async () => {
						await stopWranglerProcess(runningProc);
						await removeTempDirWithRetry(persistDir);
					},
				};
			} catch (err) {
				lastError = err;
				await stopWranglerProcess(proc);
				proc = null;
				if (attempt === 3) throw err;
			}
		}

		throw lastError instanceof Error
			? lastError
			: new Error("Failed to start wrangler dev");
	} catch (err) {
		await stopWranglerProcess(proc);
		await removeTempDirWithRetry(persistDir);
		throw err;
	}
}
