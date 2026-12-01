import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseWranglerJsonOutput } from "../shared/event-cli.ts";

export const rootDir = resolve(fileURLToPath(new URL("..", import.meta.url)));
const wranglerBin = resolve(rootDir, "node_modules/wrangler/bin/wrangler.js");

/**
 * Thực thi mảng câu lệnh SQL đã escape trên D1 qua `--command` với `execFileSync` (`shell: false`).
 * Dùng `--command` thay vì `--file` để D1 remote đi qua `/query` (batch nguyên tử + trả tập `results` cho SELECT).
 */
export function executeD1Statements(statements, { remote = false } = {}) {
	const prefix = remote ? "" : "PRAGMA foreign_keys = ON;\n";
	const sql = `${prefix}${statements.join("\n")}`;

	try {
		const stdout = execFileSync(
			process.execPath,
			[
				wranglerBin,
				"d1",
				"execute",
				"clb-race",
				remote ? "--remote" : "--local",
				"--json",
				"--command",
				sql,
			],
			{
				cwd: rootDir,
				encoding: "utf8",
				stdio: ["ignore", "pipe", "pipe"],
			},
		);
		return parseWranglerJsonOutput(stdout);
	} catch (err) {
		const stderr =
			err && typeof err === "object" && "stderr" in err && err.stderr
				? String(err.stderr).trim()
				: "";
		const stdout =
			err && typeof err === "object" && "stdout" in err && err.stdout
				? String(err.stdout).trim()
				: "";
		const detail =
			stderr || stdout || (err instanceof Error ? err.message : String(err));
		throw new Error(`D1 execution failed: ${detail}`);
	}
}
