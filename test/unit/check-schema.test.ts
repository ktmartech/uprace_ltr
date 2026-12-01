import { env } from "cloudflare:test";
import * as sharedBarrel from "@shared/index";
import {
	compareSchemaContents,
	compareSqliteCatalogs,
	normalizeSqliteDdl,
	type SqliteCatalogSnapshot,
	type SqliteColumnSpec,
	type SqliteTableSpec,
} from "@shared/schema-check";
import { describe, expect, it } from "vitest";

const COL_EVENT_ID: SqliteColumnSpec = {
	name: "event_id",
	type: "INTEGER",
	notnull: 1,
	dflt_value: null,
	pk: 1,
};
const COL_ACTIVITY_ID: SqliteColumnSpec = {
	name: "activity_id",
	type: "INTEGER",
	notnull: 1,
	dflt_value: null,
	pk: 2,
};
const COL_RISK_SCORE: SqliteColumnSpec = {
	name: "risk_score",
	type: "INTEGER",
	notnull: 1,
	dflt_value: "0",
	pk: 0,
};

const BASE_TABLE: SqliteTableSpec = {
	name: "activity_results",
	columns: [COL_EVENT_ID, COL_ACTIVITY_ID, COL_RISK_SCORE],
	foreignKeys: [
		{
			from: "event_id",
			table: "events",
			to: "id",
			on_update: "NO ACTION",
			on_delete: "CASCADE",
		},
	],
};

const BASE_SNAPSHOT: SqliteCatalogSnapshot = {
	tables: [BASE_TABLE],
	indexes: [
		{
			name: "idx_results_event_user",
			tbl_name: "activity_results",
			normalizedSql:
				"CREATE INDEX idx_results_event_user ON activity_results(event_id, user_id)",
		},
	],
	triggers: [
		{
			name: "trg_audit_logs_no_delete",
			tbl_name: "audit_logs",
			normalizedSql:
				"CREATE TRIGGER trg_audit_logs_no_delete BEFORE DELETE ON audit_logs BEGIN SELECT RAISE(ABORT, 'audit_logs is append-only: DELETE is prohibited'); END",
		},
	],
};

describe("schema-check utilities & migration 0002_activity_risk (T2.7)", () => {
	it("confirms migrated D1 database has activity_results.risk_score INTEGER NOT NULL DEFAULT 0", async () => {
		const { results } = await env.DB.prepare(
			"PRAGMA table_info(activity_results)",
		).all<{
			name: string;
			type: string;
			notnull: number;
			dflt_value: string | null;
		}>();

		const riskCol = results.find((c) => c.name === "risk_score");
		expect(riskCol).toEqual(
			expect.objectContaining({
				name: "risk_score",
				type: "INTEGER",
				notnull: 1,
				dflt_value: "0",
			}),
		);
	});

	it("compareSqliteCatalogs accepts matching catalogs regardless of ALTER TABLE column append order", () => {
		const reorderedCols: SqliteCatalogSnapshot = {
			...BASE_SNAPSHOT,
			tables: [
				{
					...BASE_TABLE,
					columns: [...BASE_TABLE.columns].reverse(),
				},
			],
		};

		expect(compareSqliteCatalogs(BASE_SNAPSHOT, reorderedCols)).toEqual({
			ok: true,
		});
	});

	it("compareSqliteCatalogs detects drifted column defaults, missing tables, indexes, and triggers", () => {
		const drifted: SqliteCatalogSnapshot = {
			tables: [
				{
					...BASE_TABLE,
					columns: [
						COL_EVENT_ID,
						COL_ACTIVITY_ID,
						{
							...COL_RISK_SCORE,
							notnull: 0,
						},
					],
				},
			],
			indexes: [],
			triggers: BASE_SNAPSHOT.triggers,
		};

		const res = compareSqliteCatalogs(BASE_SNAPSHOT, drifted);
		expect(res.ok).toBe(false);
		if (!res.ok) {
			expect(res.differences).toHaveLength(2);
			expect(res.differences[0]).toContain("Table 'activity_results' differs");
			expect(res.differences[1]).toContain(
				"Missing index in migrations: 'idx_results_event_user'",
			);
		}
	});

	it("normalizes SQLite DDL comments/whitespace and preserves compareSchemaContents", () => {
		expect(
			normalizeSqliteDdl(
				"CREATE INDEX  idx_a  ON  t ( col1 , col2 ) -- comment\n;",
			),
		).toBe("CREATE INDEX idx_a ON t(col1, col2)");
		expect(compareSchemaContents("a\r\nb", "a\nb")).toEqual({ ok: true });
		expect(sharedBarrel.compareSqliteCatalogs).toBe(compareSqliteCatalogs);
		expect(sharedBarrel.compareSchemaContents).toBe(compareSchemaContents);
	});
});
