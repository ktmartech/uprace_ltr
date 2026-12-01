// Quét secret trong các file git theo dõi + file mới chưa bị ignore (sẽ được commit) (T1.0, docs/17 §6). Chạy: `pnpm check:secrets`.
// Cần Node có --experimental-strip-types (≥ 22.6) để import trực tiếp shared/secret-scan.ts.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { findSecretLeaks } from "../shared/secret-scan.ts";

const rootDir = resolve(fileURLToPath(new URL("..", import.meta.url)));
const SKIP =
	/(^|\/)(pnpm-lock\.yaml|node_modules\/)|\.(png|jpe?g|gif|webp|ico|woff2?|ttf|zip|pdf)$/i;

const tracked = execFileSync(
	"git",
	["ls-files", "-z", "--cached", "--others", "--exclude-standard"],
	{ cwd: rootDir },
)
	.toString("utf8")
	.split("\0")
	.filter((p) => p && !SKIP.test(p));

const files = [];
for (const path of tracked) {
	try {
		files.push({ path, content: readFileSync(resolve(rootDir, path), "utf8") });
	} catch {
		// file đã xoá trong working tree nhưng chưa stage — bỏ qua
	}
}

const findings = findSecretLeaks(files);
if (findings.length > 0) {
	for (const f of findings) {
		console.error(`[SECRET] ${f.path}:${f.line} ${f.rule} ${f.masked}`);
	}
	console.error(
		`${findings.length} possible secret(s) found in tracked files.`,
	);
	process.exit(1);
}
console.log(`OK: no secrets found in ${files.length} tracked files`);
