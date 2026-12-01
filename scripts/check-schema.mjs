// So sánh cấu trúc SQLite giữa `docs/schema.sql` và kết quả áp toàn bộ `migrations/*.sql` (T2.7, docs/18 §8.3).
import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import {
	compareSqliteCatalogs,
	normalizeSqliteDdl,
} from "../shared/schema-check.ts";

const rootDir = resolve(fileURLToPath(new URL("..", import.meta.url)));

function quoteIdent(name) {
	return `"${name.replaceAll('"', '""')}"`;
}

function inspectDatabase(sqlScripts) {
	const db = new DatabaseSync(":memory:");
	try {
		db.exec("PRAGMA foreign_keys = ON;");
		for (const script of sqlScripts) {
			db.exec(script);
		}

		const tableRows = db
			.prepare(
				`SELECT name FROM sqlite_master
				 WHERE type = 'table'
				   AND name NOT LIKE 'sqlite_%'
				 ORDER BY name ASC`,
			)
			.all();

		const tables = tableRows.map(({ name }) => {
			const cols = db.prepare(`PRAGMA table_xinfo(${quoteIdent(name)})`).all();
			const fks = db
				.prepare(`PRAGMA foreign_key_list(${quoteIdent(name)})`)
				.all();

			return {
				name: String(name),
				columns: cols
					.filter((c) => Number(c.hidden) === 0)
					.map((c) => ({
						name: String(c.name),
						type: String(c.type),
						notnull: Number(c.notnull),
						dflt_value: c.dflt_value === null ? null : String(c.dflt_value),
						pk: Number(c.pk),
					})),
				foreignKeys: fks.map((fk) => ({
					from: String(fk.from),
					table: String(fk.table),
					to: String(fk.to),
					on_update: String(fk.on_update),
					on_delete: String(fk.on_delete),
				})),
			};
		});

		const indexes = db
			.prepare(
				`SELECT name, tbl_name, sql FROM sqlite_master
				 WHERE type = 'index'
				   AND sql IS NOT NULL
				   AND name NOT LIKE 'sqlite_%'
				 ORDER BY name ASC`,
			)
			.all()
			.map((r) => ({
				name: String(r.name),
				tbl_name: String(r.tbl_name),
				normalizedSql: normalizeSqliteDdl(String(r.sql)),
			}));

		const triggers = db
			.prepare(
				`SELECT name, tbl_name, sql FROM sqlite_master
				 WHERE type = 'trigger'
				   AND sql IS NOT NULL
				 ORDER BY name ASC`,
			)
			.all()
			.map((r) => ({
				name: String(r.name),
				tbl_name: String(r.tbl_name),
				normalizedSql: normalizeSqliteDdl(String(r.sql)),
			}));

		return { tables, indexes, triggers };
	} finally {
		db.close();
	}
}

const schemaSql = readFileSync(resolve(rootDir, "docs/schema.sql"), "utf8");
const migrationsDir = resolve(rootDir, "migrations");
const migrationFiles = readdirSync(migrationsDir)
	.filter((f) => /^\d{4}_.*\.sql$/.test(f))
	.sort();

if (migrationFiles.length === 0) {
	console.error("[SCHEMA_ERROR] No migration files found in migrations/");
	process.exit(1);
}

const migrationScripts = migrationFiles.map((f) =>
	readFileSync(resolve(migrationsDir, f), "utf8"),
);

const expectedCatalog = inspectDatabase([schemaSql]);
const actualCatalog = inspectDatabase(migrationScripts);
const comparison = compareSqliteCatalogs(expectedCatalog, actualCatalog);

if (!comparison.ok) {
	for (const diff of comparison.differences) {
		console.error(`[SCHEMA_MISMATCH] ${diff}`);
	}
	process.exit(1);
}

console.log(
	`OK: docs/schema.sql matches SQLite structure after ${migrationFiles.length} migration(s) (${migrationFiles.join(", ")})`,
);
