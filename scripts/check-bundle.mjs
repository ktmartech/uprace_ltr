// Kiểm tra kích thước gzip của bundle JS khởi tạo sau `vite build` (T3.11c, docs/19 §6: ≤ 140 KB gzip).
import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";

const rootDir = resolve(fileURLToPath(new URL("..", import.meta.url)));
const indexHtmlPath = resolve(rootDir, "public/index.html");
const assetsDir = resolve(rootDir, "public/assets");
const MAX_INITIAL_GZIP_BYTES = 140 * 1024;

const html = readFileSync(indexHtmlPath, "utf8");
const referencedJs = [
	...html.matchAll(
		/<(?:script[^>]+src|link[^>]+rel="modulepreload"[^>]+href)="\/assets\/([^"]+\.js)"/g,
	),
].map((m) => m[1]);

const uniqueInitialJs = [...new Set(referencedJs)];
if (uniqueInitialJs.length === 0) {
	console.error(
		"[BUNDLE_ERROR] No initial JS script found in public/index.html",
	);
	process.exit(1);
}

let totalInitialGzip = 0;
for (const file of uniqueInitialJs) {
	const raw = readFileSync(resolve(assetsDir, file));
	const gz = gzipSync(raw).byteLength;
	totalInitialGzip += gz;
	const kb = (gz / 1024).toFixed(2);
	if (gz > MAX_INITIAL_GZIP_BYTES) {
		console.error(
			`[BUNDLE_LIMIT] Initial chunk ${file} is ${kb} KB gzip (limit: 140.00 KB)`,
		);
		process.exit(1);
	}
}

if (totalInitialGzip > MAX_INITIAL_GZIP_BYTES) {
	console.error(
		`[BUNDLE_LIMIT] Total initial JS (${uniqueInitialJs.join(", ")}) is ${(totalInitialGzip / 1024).toFixed(2)} KB gzip (limit: 140.00 KB)`,
	);
	process.exit(1);
}

const allJs = readdirSync(assetsDir)
	.filter((f) => f.endsWith(".js"))
	.sort();
const summary = allJs
	.map((f) => {
		const gz = gzipSync(readFileSync(resolve(assetsDir, f))).byteLength;
		return `${f}: ${(gz / 1024).toFixed(2)} KB`;
	})
	.join(" | ");

console.log(
	`OK: initial JS (${uniqueInitialJs.join(" + ")}) = ${(totalInitialGzip / 1024).toFixed(2)} KB gzip <= 140.00 KB [${summary}]`,
);
