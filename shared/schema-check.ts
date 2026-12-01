export type SchemaComparisonResult =
	| { ok: true }
	| { ok: false; line: number; expected: string; actual: string };

/**
 * So sánh văn bản hai chuỗi SQL (chuẩn hoá CRLF -> LF).
 */
export function compareSchemaContents(
	schemaSql: string,
	migrationSql: string,
): SchemaComparisonResult {
	const normSchema = schemaSql.replace(/\r\n/g, "\n");
	const normMigration = migrationSql.replace(/\r\n/g, "\n");

	if (normSchema === normMigration) {
		return { ok: true };
	}

	const expectedLines = normSchema.split("\n");
	const actualLines = normMigration.split("\n");
	const maxLen = Math.max(expectedLines.length, actualLines.length);

	for (let i = 0; i < maxLen; i++) {
		const exp = expectedLines[i] ?? "<EOF>";
		const act = actualLines[i] ?? "<EOF>";
		if (exp !== act) {
			return {
				ok: false,
				line: i + 1,
				expected: exp,
				actual: act,
			};
		}
	}

	return { ok: false, line: 1, expected: "", actual: "" };
}

// ───────────── So sánh cấu trúc SQLite (`sqlite_master` + PRAGMA) sau mọi migration (T2.7, docs/18 §8.3) ─────────────

export interface SqliteColumnSpec {
	readonly name: string;
	readonly type: string;
	readonly notnull: number;
	readonly dflt_value: string | null;
	/** Thứ tự trong PRIMARY KEY (`0` nếu không thuộc PK). */
	readonly pk: number;
}

export interface SqliteForeignKeySpec {
	readonly from: string;
	readonly table: string;
	readonly to: string;
	readonly on_update: string;
	readonly on_delete: string;
}

export interface SqliteTableSpec {
	readonly name: string;
	readonly columns: readonly SqliteColumnSpec[];
	readonly foreignKeys: readonly SqliteForeignKeySpec[];
}

export interface SqliteNamedDdlObject {
	readonly name: string;
	readonly tbl_name: string;
	readonly normalizedSql: string;
}

export interface SqliteCatalogSnapshot {
	readonly tables: readonly SqliteTableSpec[];
	readonly indexes: readonly SqliteNamedDdlObject[];
	readonly triggers: readonly SqliteNamedDdlObject[];
}

export type CatalogComparisonResult =
	| { readonly ok: true }
	| { readonly ok: false; readonly differences: readonly string[] };

/** Chuẩn hoá chú thích và khoảng trắng trong DDL của index / trigger từ `sqlite_master`. */
export function normalizeSqliteDdl(sql: string): string {
	return sql
		.replace(/--[^\n]*/g, "")
		.replace(/\s+/g, " ")
		.replace(/\s*\(\s*/g, "(")
		.replace(/\s+\)/g, ")")
		.replace(/\s*,\s*/g, ", ")
		.replace(/;\s*$/, "")
		.trim();
}

function canonicalizeTable(t: SqliteTableSpec): string {
	const cols = [...t.columns]
		.sort((a, b) => a.name.localeCompare(b.name))
		.map(
			(c) =>
				`${c.name}:${c.type.toUpperCase()}:nn=${c.notnull}:def=${c.dflt_value ?? "NULL"}:pk=${c.pk}`,
		)
		.join("|");
	const fks = [...t.foreignKeys]
		.sort((a, b) =>
			`${a.from}->${a.table}.${a.to}`.localeCompare(
				`${b.from}->${b.table}.${b.to}`,
			),
		)
		.map(
			(fk) =>
				`${fk.from}->${fk.table}(${fk.to})[del=${fk.on_delete.toUpperCase()},upd=${fk.on_update.toUpperCase()}]`,
		)
		.join("|");
	return `cols=[${cols}] fks=[${fks}]`;
}

/**
 * So sánh cấu trúc hai catalog SQLite (`docs/schema.sql` vs kết quả chạy tuần tự `migrations/*.sql`).
 * Không phụ thuộc thứ tự cột do `ALTER TABLE ... ADD COLUMN` sinh ra ở cuối bảng.
 */
export function compareSqliteCatalogs(
	expected: SqliteCatalogSnapshot,
	actual: SqliteCatalogSnapshot,
): CatalogComparisonResult {
	const diffs: string[] = [];

	const expTables = new Map(expected.tables.map((t) => [t.name, t]));
	const actTables = new Map(actual.tables.map((t) => [t.name, t]));
	const allTableNames = [
		...new Set([...expTables.keys(), ...actTables.keys()]),
	].sort();

	for (const name of allTableNames) {
		const exp = expTables.get(name);
		const act = actTables.get(name);
		if (!exp) {
			diffs.push(`Unexpected table in migrations: '${name}'`);
			continue;
		}
		if (!act) {
			diffs.push(`Missing table in migrations: '${name}'`);
			continue;
		}
		const expCanon = canonicalizeTable(exp);
		const actCanon = canonicalizeTable(act);
		if (expCanon !== actCanon) {
			diffs.push(
				`Table '${name}' differs:\n  docs/schema.sql : ${expCanon}\n  migrations/*.sql: ${actCanon}`,
			);
		}
	}

	const compareObjects = (
		kind: "index" | "trigger",
		expList: readonly SqliteNamedDdlObject[],
		actList: readonly SqliteNamedDdlObject[],
	) => {
		const expMap = new Map(expList.map((o) => [o.name, o]));
		const actMap = new Map(actList.map((o) => [o.name, o]));
		const names = [...new Set([...expMap.keys(), ...actMap.keys()])].sort();

		for (const name of names) {
			const exp = expMap.get(name);
			const act = actMap.get(name);
			if (!exp) {
				diffs.push(`Unexpected ${kind} in migrations: '${name}'`);
				continue;
			}
			if (!act) {
				diffs.push(`Missing ${kind} in migrations: '${name}'`);
				continue;
			}
			const expStr = `${exp.tbl_name} :: ${normalizeSqliteDdl(exp.normalizedSql)}`;
			const actStr = `${act.tbl_name} :: ${normalizeSqliteDdl(act.normalizedSql)}`;
			if (expStr !== actStr) {
				diffs.push(
					`${kind} '${name}' differs:\n  docs/schema.sql : ${expStr}\n  migrations/*.sql: ${actStr}`,
				);
			}
		}
	};

	compareObjects("index", expected.indexes, actual.indexes);
	compareObjects("trigger", expected.triggers, actual.triggers);

	return diffs.length === 0 ? { ok: true } : { ok: false, differences: diffs };
}
