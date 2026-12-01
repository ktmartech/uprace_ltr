export type SchemaComparisonResult =
	| { ok: true }
	| { ok: false; line: number; expected: string; actual: string };

/**
 * So sánh nội dung `docs/schema.sql` và `migrations/0001_init.sql`
 * (chuẩn hoá CRLF -> LF để nhất quán giữa Windows và Linux CI).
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
