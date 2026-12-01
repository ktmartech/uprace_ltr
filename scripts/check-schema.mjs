import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const rootDir = resolve(fileURLToPath(new URL("..", import.meta.url)));
const schemaSql = readFileSync(
	resolve(rootDir, "docs/schema.sql"),
	"utf8",
).replace(/\r\n/g, "\n");
const migrationSql = readFileSync(
	resolve(rootDir, "migrations/0001_init.sql"),
	"utf8",
).replace(/\r\n/g, "\n");

if (schemaSql !== migrationSql) {
	const expLines = schemaSql.split("\n");
	const actLines = migrationSql.split("\n");
	const max = Math.max(expLines.length, actLines.length);
	for (let i = 0; i < max; i++) {
		const exp = expLines[i] ?? "<EOF>";
		const act = actLines[i] ?? "<EOF>";
		if (exp !== act) {
			console.error(
				`[SCHEMA_MISMATCH] Line ${i + 1} differs:\n  docs/schema.sql      : ${exp}\n  migrations/0001_init : ${act}`,
			);
			break;
		}
	}
	process.exit(1);
}

console.log("OK: migrations/0001_init.sql matches docs/schema.sql");
