import { env } from "cloudflare:test";
import {
	type BackupTableCounts,
	backupPassphraseSchema,
	backupRehearsalReportSchema,
	buildCoreRowCountSql,
	buildOpenSslDecryptArgs,
	buildOpenSslEncryptArgs,
	CORE_BACKUP_TABLES,
	D1_BACKUP_CRON_UTC,
	D1_BACKUP_PBKDF2_ITERATIONS,
	D1_BACKUP_RETENTION_DAYS,
	formatSha256ChecksumLine,
	hasOpenSslSaltedHeader,
	isInternalD1TableName,
	isPlausibleD1SqlExport,
	isValidBackupPassphrase,
	isValidCiCredentialToken,
	PINNED_BACKUP_WORKFLOW_ACTIONS,
	populatedBackupTableCountsSchema,
	sha256Hex,
	verifyAuditLogTriggers,
	verifyCoreRowCountParity,
	verifyD1BackupWorkflowInvariants,
	verifySha256ChecksumLine,
} from "@shared/d1-backup";
import { decodeBase64Strict } from "@shared/env";
import * as sharedBarrel from "@shared/index";
import { describe, expect, it } from "vitest";

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

const SAMPLE_PASSPHRASE = "vitest-d1-backup-passphrase-2026-secure!";

const POPULATED_COUNTS: BackupTableCounts = {
	users: 2,
	events: 2,
	event_boards: 2,
	teams: 1,
	event_participants: 2,
	activities: 2,
	activity_results: 2,
	user_event_stats: 2,
	webhook_events: 1,
	audit_logs: 2,
	app_state: 2,
};

describe("T5.3 — D1 Encrypted Backup Workflow & Restore Rehearsal Helpers", () => {
	it("[BR-21, BR-27] validates .github/workflows/d1-backup.yml schedule, SHA-pinned actions, encryption flags, 14-day retention, pre-upload cleanup, explicit if: success(), and zero secret echo", () => {
		const workflow = env.D1_BACKUP_WORKFLOW_YML;
		const deployWorkflow = env.DEPLOY_WORKFLOW_YML;

		const check = verifyD1BackupWorkflowInvariants(workflow, deployWorkflow);
		expect(check).toEqual({ ok: true });

		expect(D1_BACKUP_CRON_UTC).toBe("0 19 * * *");
		expect(D1_BACKUP_RETENTION_DAYS).toBe(14);
		expect(D1_BACKUP_PBKDF2_ITERATIONS).toBe(200_000);

		expect(workflow).toContain('cron: "0 19 * * *"');
		expect(workflow).toContain("workflow_dispatch:");
		expect(workflow).toContain("pnpm install --frozen-lockfile");
		expect(workflow).toContain("retention-days: 14");
		expect(workflow).toContain("if-no-files-found: error");
		expect(workflow).toContain("isValidCiCredentialToken");
		expect(workflow).toContain("isValidBackupPassphrase");
		expect(workflow).toContain("isPlausibleD1SqlExport");
		expect(workflow).toContain("hasOpenSslSaltedHeader");
		expect(workflow).toContain(
			'openssl enc -aes-256-cbc -pbkdf2 -iter 200000 -salt -in "$WORK_DIR/backup.sql" -out "$OUT_DIR/clb-race-backup-$STAMP.sql.enc" -pass env:BACKUP_PASSPHRASE',
		);

		for (const pinnedAction of Object.values(PINNED_BACKUP_WORKFLOW_ACTIONS)) {
			expect(workflow).toContain(`uses: ${pinnedAction}`);
		}

		// Dọn bản rõ ngay sau mã hoá VÀ bước `if: always()` đứng TRƯỚC `actions/upload-artifact` (`if: success()`)
		const encryptIdx = workflow.indexOf("openssl enc -aes-256-cbc");
		const shredAfterEncryptIdx = workflow.indexOf(
			'shred -u "$WORK_DIR/backup.sql"',
			encryptIdx,
		);
		const alwaysCleanupIdx = workflow.indexOf(
			"- name: Cleanup plaintext workspace before artifact upload",
		);
		const uploadArtifactIdx = workflow.indexOf(
			PINNED_BACKUP_WORKFLOW_ACTIONS.uploadArtifact,
		);
		expect(encryptIdx).toBeGreaterThan(0);
		expect(shredAfterEncryptIdx).toBeGreaterThan(encryptIdx);
		expect(alwaysCleanupIdx).toBeGreaterThan(shredAfterEncryptIdx);
		expect(uploadArtifactIdx).toBeGreaterThan(alwaysCleanupIdx);

		// CLI/CI-only backup helpers không được lộ vào runtime barrel `shared/index.ts` của Web/Worker
		expect("verifyD1BackupWorkflowInvariants" in sharedBarrel).toBe(false);
	});

	it("[BR-27] verifyD1BackupWorkflowInvariants catches unpinned actions, wrong cron/retention, set -x, secret echoing, missing if: success(), and plaintext upload", () => {
		const valid = env.D1_BACKUP_WORKFLOW_YML;

		const mutations: Array<[string, string, RegExp]> = [
			[
				"midnight UTC spike cron",
				valid.replace('cron: "0 19 * * *"', 'cron: "0 0 * * *"'),
				/0 19 \* \* \*/,
			],
			[
				"wrong retention days (30 instead of 14)",
				valid.replace("retention-days: 14", "retention-days: 30"),
				/retention-days: 14/,
			],
			[
				"unpinned floating tag action",
				valid.replace(
					PINNED_BACKUP_WORKFLOW_ACTIONS.uploadArtifact,
					"actions/upload-artifact@v4",
				),
				/Unpinned|uploadArtifact/,
			],
			[
				"shell trace set -euxo pipefail",
				valid.replace("set -euo pipefail", "set -euxo pipefail"),
				/set -x/,
			],
			[
				"command-line passphrase leak (-pass pass:...)",
				valid.replace(
					"-pass env:BACKUP_PASSPHRASE",
					"-pass pass:leaked_secret",
				),
				/-pass env:BACKUP_PASSPHRASE|Passphrase must never/,
			],
			[
				"printing SQL dump via cat",
				`${valid}\n          cat "$WORK_DIR/backup.sql"\n`,
				/never echo secrets or print SQL/,
			],
			[
				"computing sha256sum on plaintext backup.sql",
				`${valid}\n          sha256sum "$WORK_DIR/backup.sql"\n`,
				/ciphertext only/,
			],
			[
				"missing pre-upload if: always() cleanup",
				valid.replace(
					"- name: Cleanup plaintext workspace before artifact upload\n        if: always()",
					"- name: Post check\n        if: success()",
				),
				/cleanup step BEFORE/,
			],
			[
				"upload-artifact running on failure (if: always())",
				valid.replace(
					"- name: Upload encrypted D1 backup artifact\n        if: success()",
					"- name: Upload encrypted D1 backup artifact\n        if: always()",
				),
				/if: success\(\)/,
			],
		];

		for (const [label, mutated, expectedPattern] of mutations) {
			const res = verifyD1BackupWorkflowInvariants(mutated);
			expect(res.ok, label).toBe(false);
			if (!res.ok) {
				expect(res.violations.join("\n"), label).toMatch(expectedPattern);
			}
		}
	});

	it("[BR-27] verifies real OpenSSL CLI (-aes-256-cbc -pbkdf2 -iter 200000 -salt) roundtrip including special-character passphrases and wrong-passphrase rejection", () => {
		expect(env.OPENSSL_CLI_PROBE.available).toBe(true);
		expect(env.OPENSSL_CLI_PROBE.cliRoundtripMatched).toBe(true);
		expect(env.OPENSSL_CLI_PROBE.cliSaltsRandomized).toBe(true);
		expect(env.OPENSSL_CLI_PROBE.specialCharsRoundtripMatched).toBe(true);
		expect(env.OPENSSL_CLI_PROBE.cliWrongPassphraseRejected).toBe(true);
		expect(
			isValidBackupPassphrase(env.OPENSSL_CLI_PROBE.specialCharsPassphrase),
		).toBe(true);

		const cliCipherBytes = decodeBase64Strict(
			env.OPENSSL_CLI_PROBE.ciphertextB64,
		);
		expect(cliCipherBytes).not.toBeNull();
		const validCipher = cliCipherBytes as Uint8Array;
		expect(hasOpenSslSaltedHeader(validCipher)).toBe(true);
		expect(textDecoder.decode(validCipher)).not.toContain("INSERT INTO");

		// Cắt cụt hoặc lệch bội số block 16 byte AES-CBC bắt buộc bị từ chối
		expect(hasOpenSslSaltedHeader(validCipher.subarray(0, 15))).toBe(false);
		expect(
			hasOpenSslSaltedHeader(validCipher.subarray(0, validCipher.length - 1)),
		).toBe(false);
	});

	it("[BR-27] enforces raw CI token validation (no .trim() bypass), BACKUP_PASSPHRASE control/format char rejection, OpenSSL argv, SQL completeness check, and ciphertext SHA-256", async () => {
		// Ngăn lỗi authority reconciliation: token có trailing newline / space bị chặn ngay trên giá trị thô
		expect(isValidCiCredentialToken("valid_cf_token_1234567890")).toBe(true);
		expect(isValidCiCredentialToken("")).toBe(false);
		expect(isValidCiCredentialToken("token_with_trailing_newline\n")).toBe(
			false,
		);
		expect(isValidCiCredentialToken(" token_with_leading_space")).toBe(false);
		expect(isValidCiCredentialToken("token_with_bom\uFEFF")).toBe(false);

		expect(isValidBackupPassphrase(SAMPLE_PASSPHRASE)).toBe(true);
		expect(
			isValidBackupPassphrase(
				"P@ss phrase $HOME \\ 'single' \"double\" `tick` #!%&; 2026",
			),
		).toBe(true);
		expect(backupPassphraseSchema.safeParse(SAMPLE_PASSPHRASE).success).toBe(
			true,
		);

		// Từ chối độ dài sai, padding trắng, ASCII control (\r, \n, \0, \x7f), Unicode format (\uFEFF BOM, \u200B), line separator (\u2028) và surrogate lẻ (\uD800)
		for (const bad of [
			"too-short-23-characters",
			" ".repeat(30),
			`   ${"a".repeat(20)}   `,
			"valid-length-with-newline-char\ninjected!",
			"valid-length-with-carriage-ret\rinjected!",
			"valid-length-with-nul-byte\0injected!",
			"valid-length-with-del-byte\x7finjected!",
			"\uFEFFvalid-length-with-utf8-bom-prefix!",
			"valid-length-with-zwsp\u200Binjected-here!",
			"valid-length-with-linesep\u2028injected!",
			"valid-length-with-surrogate\uD800injected!",
			"x".repeat(513),
		]) {
			expect(isValidBackupPassphrase(bad), JSON.stringify(bad)).toBe(false);
		}

		expect(
			isPlausibleD1SqlExport(
				[
					"PRAGMA defer_foreign_keys=TRUE;",
					"CREATE TABLE users (id INTEGER PRIMARY KEY);",
					"CREATE TABLE events (id INTEGER PRIMARY KEY);",
					"CREATE TABLE audit_logs (id INTEGER PRIMARY KEY);",
					"CREATE TRIGGER trg_audit_logs_no_update BEFORE UPDATE ON audit_logs BEGIN SELECT RAISE(ABORT, 'x'); END;",
					"CREATE TRIGGER trg_audit_logs_no_delete BEFORE DELETE ON audit_logs BEGIN SELECT RAISE(ABORT, 'x'); END;",
				].join("\n"),
			),
		).toBe(true);
		expect(isPlausibleD1SqlExport("PRAGMA defer_foreign_keys=TRUE;\n")).toBe(
			false,
		);
		expect(
			isPlausibleD1SqlExport(
				"CREATE TABLE users (id INT);\nCREATE TABLE events (id INT);\nCREATE TABLE audit_logs (id INT);\n",
			),
		).toBe(false);

		expect(
			buildOpenSslEncryptArgs(
				"/tmp/work/backup.sql",
				"/tmp/out/clb-race-backup-20261203T000000Z.sql.enc",
			),
		).toEqual([
			"enc",
			"-aes-256-cbc",
			"-pbkdf2",
			"-iter",
			"200000",
			"-salt",
			"-in",
			"/tmp/work/backup.sql",
			"-out",
			"/tmp/out/clb-race-backup-20261203T000000Z.sql.enc",
			"-pass",
			"env:BACKUP_PASSPHRASE",
		]);
		expect(
			buildOpenSslDecryptArgs(
				"/tmp/out/clb-race-backup-20261203T000000Z.sql.enc",
				"/tmp/work/restored.sql",
			),
		).toEqual([
			"enc",
			"-d",
			"-aes-256-cbc",
			"-pbkdf2",
			"-iter",
			"200000",
			"-in",
			"/tmp/out/clb-race-backup-20261203T000000Z.sql.enc",
			"-out",
			"/tmp/work/restored.sql",
			"-pass",
			"env:BACKUP_PASSPHRASE",
		]);
		expect(() => buildOpenSslEncryptArgs("", "/tmp/out.enc")).toThrow();
		expect(() =>
			buildOpenSslDecryptArgs("/tmp/bad\n.enc", "/tmp/out.sql"),
		).toThrow();

		const sampleBytes = textEncoder.encode("Salted__123456780123456789abcdef");
		const digest = await sha256Hex(sampleBytes);
		const fileName = "clb-race-backup-20261203T000000Z.sql.enc";
		const line = formatSha256ChecksumLine(digest, fileName);
		expect(verifySha256ChecksumLine(line, digest, fileName)).toBe(true);
		const flippedDigest =
			digest[0] === "0" ? `1${digest.slice(1)}` : `0${digest.slice(1)}`;
		expect(verifySha256ChecksumLine(line, flippedDigest, fileName)).toBe(false);
		expect(verifySha256ChecksumLine(line, digest, "other.sql.enc")).toBe(false);
		expect(() => formatSha256ChecksumLine(digest, "backup.sql")).toThrow(
			/\.sql\.enc/,
		);
		expect(() =>
			formatSha256ChecksumLine(digest, "../dir/clb-race-backup.sql.enc"),
		).toThrow(/basename/);
	});

	it("[BR-18, BR-21, BR-27, BR-30] requires populated core tables (>= 1 row in all 11 tables), FK cleanliness, audit_logs triggers, and .strict() rehearsal report", () => {
		expect(CORE_BACKUP_TABLES).toHaveLength(11);
		const countSql = buildCoreRowCountSql();
		for (const tbl of CORE_BACKUP_TABLES) {
			expect(countSql).toContain(`SELECT COUNT(*) FROM "${tbl}"`);
		}

		expect(isInternalD1TableName("d1_migrations")).toBe(true);
		expect(isInternalD1TableName("_cf_KV")).toBe(true);
		expect(isInternalD1TableName("sqlite_sequence")).toBe(true);
		expect(isInternalD1TableName("audit_logs")).toBe(false);
		expect(isInternalD1TableName("events")).toBe(false);

		expect(
			verifyCoreRowCountParity(POPULATED_COUNTS, { ...POPULATED_COUNTS }),
		).toEqual({ ok: true });
		expect(
			verifyCoreRowCountParity(POPULATED_COUNTS, {
				...POPULATED_COUNTS,
				events: 1,
				audit_logs: 0,
			}),
		).toEqual({
			ok: false,
			mismatches: [
				"events: source=2, restored=1",
				"audit_logs: source=2, restored=0",
			],
		});

		// Bắt buộc mọi bảng trong 11 bảng chính phải >= 1 dòng khi diễn tập (chặn bẫy 0 dòng không kích hoạt trigger)
		expect(
			populatedBackupTableCountsSchema.safeParse({
				...POPULATED_COUNTS,
				audit_logs: 0,
			}).success,
		).toBe(false);

		const validTriggers = [
			{
				name: "trg_audit_logs_no_delete",
				tbl_name: "audit_logs",
				normalizedSql:
					"CREATE TRIGGER trg_audit_logs_no_delete BEFORE DELETE ON audit_logs BEGIN SELECT RAISE(ABORT, 'audit_logs is append-only: DELETE is prohibited'); END",
			},
			{
				name: "trg_audit_logs_no_update",
				tbl_name: "audit_logs",
				normalizedSql:
					"CREATE TRIGGER trg_audit_logs_no_update BEFORE UPDATE ON audit_logs BEGIN SELECT RAISE(ABORT, 'audit_logs is append-only: UPDATE is prohibited'); END",
			},
		];
		expect(verifyAuditLogTriggers(validTriggers)).toEqual({
			ok: true,
			triggersPresent: ["trg_audit_logs_no_delete", "trg_audit_logs_no_update"],
		});
		expect(verifyAuditLogTriggers(validTriggers.slice(0, 1)).ok).toBe(false);

		const validReport = {
			database: "clb-race" as const,
			migrationsApplied: 7,
			encryptedBytes: 24576,
			sha256Verified: true as const,
			wrongPassphraseRejected: true as const,
			plaintextDeletedBeforeRestore: true as const,
			schemaMatch: true as const,
			rowCountMatch: true as const,
			foreignKeyCheckClean: true as const,
			allDomainTablesRestored: 19,
			triggersPresent: [
				"trg_audit_logs_no_delete",
				"trg_audit_logs_no_update",
			] as ["trg_audit_logs_no_delete", "trg_audit_logs_no_update"],
			auditAppendOnlyEnforced: true as const,
			tableCounts: POPULATED_COUNTS,
			timingsMs: {
				migrateAndSeedMs: 1200,
				exportMs: 800,
				encryptMs: 120,
				decryptMs: 110,
				importMs: 900,
				verifyMs: 700,
				totalRestoreMs: 1010,
			},
		};
		expect(backupRehearsalReportSchema.parse(validReport)).toEqual(validReport);

		// Từ chối báo cáo có bảng 0 dòng hoặc thêm trường dữ liệu cá nhân lạ (.strict())
		expect(
			backupRehearsalReportSchema.safeParse({
				...validReport,
				tableCounts: { ...POPULATED_COUNTS, activities: 0 },
			}).success,
		).toBe(false);
		expect(
			backupRehearsalReportSchema.safeParse({
				...validReport,
				leakedUserDisplayName: "Admin CLB",
			}).success,
		).toBe(false);
	});
});
