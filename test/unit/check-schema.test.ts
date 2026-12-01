import { env } from "cloudflare:test";
import * as sharedBarrel from "@shared/index";
import { compareSchemaContents } from "@shared/schema-check";
import { describe, expect, it } from "vitest";

describe("compareSchemaContents & repo schema sync (unit)", () => {
	it("confirms docs/schema.sql and migrations/0001_init.sql in repository are identical", () => {
		expect(compareSchemaContents(env.SCHEMA_SQL, env.MIGRATION_SQL)).toEqual({
			ok: true,
		});
	});

	it("normalizes CRLF vs LF line endings across Windows and Linux", () => {
		const lf = "CREATE TABLE a (\n  id INTEGER PRIMARY KEY\n);\n";
		const crlf = "CREATE TABLE a (\r\n  id INTEGER PRIMARY KEY\r\n);\r\n";

		expect(compareSchemaContents(lf, crlf)).toEqual({ ok: true });
	});

	it("reports exact 1-based line number and differing content when drifted", () => {
		const schema = "line 1\nCREATE TABLE users (id INT);\nline 3";
		const migration = "line 1\nCREATE TABLE users (id TEXT);\nline 3";

		expect(compareSchemaContents(schema, migration)).toEqual({
			ok: false,
			line: 2,
			expected: "CREATE TABLE users (id INT);",
			actual: "CREATE TABLE users (id TEXT);",
		});
	});

	it("reports <EOF> when one file has extra trailing lines", () => {
		expect(compareSchemaContents("line 1", "line 1\nextra")).toEqual({
			ok: false,
			line: 2,
			expected: "<EOF>",
			actual: "extra",
		});

		expect(compareSchemaContents("line 1\nextra", "line 1")).toEqual({
			ok: false,
			line: 2,
			expected: "extra",
			actual: "<EOF>",
		});
	});

	it("re-exports compareSchemaContents from @shared/index", () => {
		expect(sharedBarrel.compareSchemaContents).toBe(compareSchemaContents);
	});
});
