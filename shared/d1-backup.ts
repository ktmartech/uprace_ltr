import { z } from "zod";
import {
	normalizeSqliteDdl,
	type SqliteNamedDdlObject,
} from "./schema-check.ts";

export const D1_BACKUP_DATABASE_NAME = "clb-race";
export const D1_BACKUP_CRON_UTC = "0 19 * * *";
export const D1_BACKUP_RETENTION_DAYS = 14;
export const D1_BACKUP_PBKDF2_ITERATIONS = 200_000;
export const D1_BACKUP_CIPHER = "-aes-256-cbc";
export const D1_BACKUP_PASSPHRASE_ENV_VAR = "BACKUP_PASSPHRASE";
export const BACKUP_PASSPHRASE_MIN_LENGTH = 24;
export const BACKUP_PASSPHRASE_MAX_LENGTH = 512;
export const OPENSSL_SALTED_MAGIC = "Salted__";

const OPENSSL_HEADER_BYTES = 16; // "Salted__" (8B) + salt (8B)
const MIN_OPENSSL_CIPHERTEXT_BYTES = OPENSSL_HEADER_BYTES + 16; // + >=1 AES block
const FORBIDDEN_SECRET_CHAR_RE = /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u;
const magicBytes = new TextEncoder().encode(OPENSSL_SALTED_MAGIC);

export const CORE_BACKUP_TABLES = [
	"users",
	"events",
	"event_boards",
	"teams",
	"event_participants",
	"activities",
	"activity_results",
	"user_event_stats",
	"webhook_events",
	"audit_logs",
	"app_state",
] as const;

export type CoreBackupTableName = (typeof CORE_BACKUP_TABLES)[number];

export const REQUIRED_AUDIT_TRIGGERS = [
	"trg_audit_logs_no_delete",
	"trg_audit_logs_no_update",
] as const;

export const PINNED_BACKUP_WORKFLOW_ACTIONS = {
	checkout: "actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1",
	pnpmSetup: "pnpm/action-setup@73e46992e05b19abd31f2f3c20e0e7370d762115",
	setupNode: "actions/setup-node@949feb2413d6458794dcd2491c4babbbce0c15c1",
	uploadArtifact:
		"actions/upload-artifact@ea165f8d65b6e75b540449e92b4886f43607fa02",
} as const;

/**
 * Kiểm tra token/ID CI (`CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`) trên giá trị thô chưa trim
 * để chặn khoảng trắng hoặc newline thừa làm hỏng HTTP header của Wrangler.
 */
export function isValidCiCredentialToken(value: string): boolean {
	return (
		value.length > 0 &&
		value.length <= BACKUP_PASSPHRASE_MAX_LENGTH &&
		!/\s/.test(value) &&
		!FORBIDDEN_SECRET_CHAR_RE.test(value)
	);
}

/**
 * Kiểm tra `BACKUP_PASSPHRASE` hợp lệ: 24..512 ký tự, ≥ 24 ký tự sau trim,
 * từ chối ký tự điều khiển / định dạng ẩn / surrogate / newline (OpenSSL `-pass env:` cắt ở `\r`/`\n`).
 */
export function isValidBackupPassphrase(value: string): boolean {
	return (
		value.length >= BACKUP_PASSPHRASE_MIN_LENGTH &&
		value.length <= BACKUP_PASSPHRASE_MAX_LENGTH &&
		value.trim().length >= BACKUP_PASSPHRASE_MIN_LENGTH &&
		!FORBIDDEN_SECRET_CHAR_RE.test(value)
	);
}

export const backupPassphraseSchema = z
	.string({ error: "BACKUP_PASSPHRASE must be a string" })
	.min(BACKUP_PASSPHRASE_MIN_LENGTH, {
		error: `BACKUP_PASSPHRASE must be at least ${BACKUP_PASSPHRASE_MIN_LENGTH} characters`,
	})
	.max(BACKUP_PASSPHRASE_MAX_LENGTH, {
		error: `BACKUP_PASSPHRASE must be at most ${BACKUP_PASSPHRASE_MAX_LENGTH} characters`,
	})
	.refine(isValidBackupPassphrase, {
		error:
			"BACKUP_PASSPHRASE must not contain control/format characters or trim below minimum length",
	});

function assertSafeFilePath(label: string, filePath: string): void {
	if (filePath.trim().length === 0 || FORBIDDEN_SECRET_CHAR_RE.test(filePath)) {
		throw new Error(`Invalid ${label} file path`);
	}
}

/**
 * Sinh danh sách tham số CLI cho `openssl enc` theo chuẩn T5.3 (`docs/21 §5 T5.3`).
 * Tuyệt đối truyền khoá qua `-pass env:BACKUP_PASSPHRASE`, KHÔNG đặt passphrase trên command line.
 */
export function buildOpenSslEncryptArgs(
	inputPath: string,
	outputPath: string,
): string[] {
	assertSafeFilePath("input", inputPath);
	assertSafeFilePath("output", outputPath);
	return [
		"enc",
		D1_BACKUP_CIPHER,
		"-pbkdf2",
		"-iter",
		String(D1_BACKUP_PBKDF2_ITERATIONS),
		"-salt",
		"-in",
		inputPath,
		"-out",
		outputPath,
		"-pass",
		`env:${D1_BACKUP_PASSPHRASE_ENV_VAR}`,
	];
}

export function buildOpenSslDecryptArgs(
	inputPath: string,
	outputPath: string,
): string[] {
	assertSafeFilePath("input", inputPath);
	assertSafeFilePath("output", outputPath);
	return [
		"enc",
		"-d",
		D1_BACKUP_CIPHER,
		"-pbkdf2",
		"-iter",
		String(D1_BACKUP_PBKDF2_ITERATIONS),
		"-in",
		inputPath,
		"-out",
		outputPath,
		"-pass",
		`env:${D1_BACKUP_PASSPHRASE_ENV_VAR}`,
	];
}

export function hasOpenSslSaltedHeader(bytes: Uint8Array): boolean {
	if (
		bytes.byteLength < MIN_OPENSSL_CIPHERTEXT_BYTES ||
		(bytes.byteLength - OPENSSL_HEADER_BYTES) % 16 !== 0
	) {
		return false;
	}
	for (let i = 0; i < magicBytes.byteLength; i++) {
		if (bytes[i] !== magicBytes[i]) {
			return false;
		}
	}
	return true;
}

/**
 * Xác nhận bản dump SQL xuất từ `wrangler d1 export` chứa đủ DDL bảng cốt lõi và 2 trigger `audit_logs`
 * trước khi mã hoá — chặn xuất rỗng hoặc đứt giữa chừng mà không bao giờ in nội dung SQL.
 */
export function isPlausibleD1SqlExport(sql: string): boolean {
	return (
		sql.length > 0 &&
		/CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?["`]?users["`]?\b/i.test(sql) &&
		/CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?["`]?events["`]?\b/i.test(sql) &&
		/CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?["`]?audit_logs["`]?\b/i.test(
			sql,
		) &&
		REQUIRED_AUDIT_TRIGGERS.every((trg) => sql.includes(trg))
	);
}

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
	const exactBuffer = bytes.buffer.slice(
		bytes.byteOffset,
		bytes.byteOffset + bytes.byteLength,
	) as ArrayBuffer;
	const digest = new Uint8Array(
		await crypto.subtle.digest("SHA-256", exactBuffer),
	);
	return Array.from(digest, (b) => b.toString(16).padStart(2, "0")).join("");
}

export function formatSha256ChecksumLine(
	hashHex: string,
	fileName: string,
): string {
	if (!/^[0-9a-f]{64}$/i.test(hashHex)) {
		throw new Error("Invalid SHA-256 hex digest");
	}
	if (
		fileName.trim().length === 0 ||
		fileName.includes("/") ||
		fileName.includes("\\") ||
		!fileName.endsWith(".sql.enc") ||
		FORBIDDEN_SECRET_CHAR_RE.test(fileName)
	) {
		throw new Error(
			"Checksum target must be an encrypted .sql.enc basename only",
		);
	}
	return `${hashHex.toLowerCase()}  ${fileName}\n`;
}

export function verifySha256ChecksumLine(
	checksumContent: string,
	actualHashHex: string,
	expectedFileName: string,
): boolean {
	const match = /^([0-9a-fA-F]{64})\s+\*?([^\r\n]+)$/.exec(
		checksumContent.trim(),
	);
	if (!match) {
		return false;
	}
	const [, recordedHash = "", recordedName = ""] = match;
	return (
		recordedName === expectedFileName &&
		recordedHash.toLowerCase() === actualHashHex.toLowerCase()
	);
}

/**
 * Bảng nội bộ của SQLite / Cloudflare D1 (`d1_migrations`, `_cf_*`, `sqlite_*`) xuất hiện trong
 * bản dump của `wrangler d1 export` nhưng không thuộc DDL miền nghiệp vụ `docs/schema.sql`.
 */
export function isInternalD1TableName(name: string): boolean {
	return (
		name.startsWith("sqlite_") ||
		name.startsWith("_cf_") ||
		name === "d1_migrations"
	);
}

export function buildCoreRowCountSql(): string {
	const projections = CORE_BACKUP_TABLES.map(
		(table) => `(SELECT COUNT(*) FROM "${table}") AS "${table}"`,
	).join(", ");
	return `SELECT ${projections};`;
}

const nonNegativeInt = z.number().int().nonnegative();
const positiveInt = z.number().int().positive();

function createTableCountsSchema<T extends z.ZodType<number>>(countSchema: T) {
	return z
		.object({
			users: countSchema,
			events: countSchema,
			event_boards: countSchema,
			teams: countSchema,
			event_participants: countSchema,
			activities: countSchema,
			activity_results: countSchema,
			user_event_stats: countSchema,
			webhook_events: countSchema,
			audit_logs: countSchema,
			app_state: countSchema,
		})
		.strict();
}

export const backupTableCountsSchema = createTableCountsSchema(nonNegativeInt);
export const populatedBackupTableCountsSchema =
	createTableCountsSchema(positiveInt);

export type BackupTableCounts = z.infer<typeof backupTableCountsSchema>;

export const backupRehearsalTimingsSchema = z
	.object({
		migrateAndSeedMs: nonNegativeInt,
		exportMs: nonNegativeInt,
		encryptMs: nonNegativeInt,
		decryptMs: nonNegativeInt,
		importMs: nonNegativeInt,
		verifyMs: nonNegativeInt,
		totalRestoreMs: nonNegativeInt,
	})
	.strict();

export type BackupRehearsalTimings = z.infer<
	typeof backupRehearsalTimingsSchema
>;

export const backupRehearsalReportSchema = z
	.object({
		database: z.literal(D1_BACKUP_DATABASE_NAME),
		migrationsApplied: positiveInt,
		encryptedBytes: positiveInt,
		sha256Verified: z.literal(true),
		wrongPassphraseRejected: z.literal(true),
		plaintextDeletedBeforeRestore: z.literal(true),
		schemaMatch: z.literal(true),
		rowCountMatch: z.literal(true),
		foreignKeyCheckClean: z.literal(true),
		allDomainTablesRestored: z.number().int().min(CORE_BACKUP_TABLES.length),
		triggersPresent: z.tuple([
			z.literal("trg_audit_logs_no_delete"),
			z.literal("trg_audit_logs_no_update"),
		]),
		auditAppendOnlyEnforced: z.literal(true),
		tableCounts: populatedBackupTableCountsSchema,
		timingsMs: backupRehearsalTimingsSchema,
	})
	.strict();

export type BackupRehearsalReport = z.infer<typeof backupRehearsalReportSchema>;

export type RowCountParityResult =
	| { readonly ok: true }
	| { readonly ok: false; readonly mismatches: readonly string[] };

export function verifyCoreRowCountParity(
	source: BackupTableCounts,
	restored: BackupTableCounts,
): RowCountParityResult {
	const mismatches: string[] = [];
	for (const table of CORE_BACKUP_TABLES) {
		if (source[table] !== restored[table]) {
			mismatches.push(
				`${table}: source=${source[table]}, restored=${restored[table]}`,
			);
		}
	}
	return mismatches.length === 0 ? { ok: true } : { ok: false, mismatches };
}

export type TriggerVerificationResult =
	| {
			readonly ok: true;
			readonly triggersPresent: readonly [
				"trg_audit_logs_no_delete",
				"trg_audit_logs_no_update",
			];
	  }
	| { readonly ok: false; readonly errors: readonly string[] };

/**
 * Kiểm tra cả 2 trigger bất biến `audit_logs` (`trg_audit_logs_no_update`, `trg_audit_logs_no_delete`, rule 03 / BR-18)
 * có mặt trong `sqlite_master` sau khi nạp lại bản sao lưu D1.
 */
export function verifyAuditLogTriggers(
	triggers: readonly SqliteNamedDdlObject[],
): TriggerVerificationResult {
	const errors: string[] = [];
	const byName = new Map(triggers.map((t) => [t.name, t]));

	for (const requiredName of REQUIRED_AUDIT_TRIGGERS) {
		const found = byName.get(requiredName);
		if (!found) {
			errors.push(`Missing required trigger '${requiredName}' on audit_logs`);
			continue;
		}
		if (found.tbl_name !== "audit_logs") {
			errors.push(
				`Trigger '${requiredName}' attached to '${found.tbl_name}' instead of 'audit_logs'`,
			);
		}
		if (
			!normalizeSqliteDdl(found.normalizedSql)
				.toUpperCase()
				.includes("RAISE(ABORT")
		) {
			errors.push(`Trigger '${requiredName}' does not contain RAISE(ABORT)`);
		}
	}

	return errors.length > 0
		? { ok: false, errors }
		: {
				ok: true,
				triggersPresent: [
					"trg_audit_logs_no_delete",
					"trg_audit_logs_no_update",
				],
			};
}

export type WorkflowVerificationResult =
	| { readonly ok: true }
	| { readonly ok: false; readonly violations: readonly string[] };

function escapeRegex(literal: string): string {
	return literal.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const STATIC_WORKFLOW_RULES: ReadonlyArray<{
	readonly test: (yaml: string) => boolean;
	readonly message: string;
}> = [
	{
		test: (y) =>
			new RegExp(`cron:\\s*["']${escapeRegex(D1_BACKUP_CRON_UTC)}["']`).test(y),
		message: `Missing daily 02:00 VN schedule (\`cron: "${D1_BACKUP_CRON_UTC}"\` UTC)`,
	},
	{
		test: (y) => /\bworkflow_dispatch\s*:/.test(y),
		message: "Missing `workflow_dispatch:` trigger",
	},
	{
		test: (y) => /permissions:\s*\r?\n\s+contents:\s*read\b/.test(y),
		message: "Missing least-privilege `permissions: { contents: read }`",
	},
	{
		test: (y) =>
			/concurrency:\s*\r?\n\s+group:\s*d1-backup-production\s*\r?\n\s+cancel-in-progress:\s*false\b/.test(
				y,
			),
		message:
			"Missing `concurrency: { group: d1-backup-production, cancel-in-progress: false }`",
	},
	{
		test: (y) => /persist-credentials:\s*false\b/.test(y),
		message: "actions/checkout must set `persist-credentials: false`",
	},
	{
		test: (y) => /node-version-file:\s*\.nvmrc\b/.test(y),
		message: "actions/setup-node must use `node-version-file: .nvmrc`",
	},
	{
		test: (y) => /\bpnpm\s+install\s+--frozen-lockfile\b/.test(y),
		message: "Missing `pnpm install --frozen-lockfile` before running wrangler",
	},
	{
		test: (y) =>
			new RegExp(
				`wrangler\\s+d1\\s+export\\s+${escapeRegex(D1_BACKUP_DATABASE_NAME)}\\s+--remote\\s+--output\\b`,
			).test(y),
		message: `Missing \`wrangler d1 export ${D1_BACKUP_DATABASE_NAME} --remote --output ...\` command`,
	},
	{
		test: (y) =>
			new RegExp(
				`openssl\\s+enc\\s+${escapeRegex(D1_BACKUP_CIPHER)}\\s+-pbkdf2\\s+-iter\\s+${D1_BACKUP_PBKDF2_ITERATIONS}\\s+-salt\\b`,
			).test(y) &&
			new RegExp(
				`-pass\\s+env:${escapeRegex(D1_BACKUP_PASSPHRASE_ENV_VAR)}\\b`,
			).test(y),
		message: `Missing exact OpenSSL encryption flags (\`${D1_BACKUP_CIPHER} -pbkdf2 -iter ${D1_BACKUP_PBKDF2_ITERATIONS} -salt ... -pass env:${D1_BACKUP_PASSPHRASE_ENV_VAR}\`)`,
	},
	{
		test: (y) =>
			new RegExp(`retention-days:\\s*${D1_BACKUP_RETENTION_DAYS}\\b`).test(y),
		message: `Artifact upload must set \`retention-days: ${D1_BACKUP_RETENTION_DAYS}\``,
	},
	{
		test: (y) => /if-no-files-found:\s*error\b/.test(y),
		message: "Artifact upload must set `if-no-files-found: error`",
	},
];

function collectActionPinViolations(
	workflowYaml: string,
	deployWorkflowYaml?: string,
): string[] {
	const violations: string[] = [];
	for (const [key, pinnedRef] of Object.entries(
		PINNED_BACKUP_WORKFLOW_ACTIONS,
	)) {
		if (!workflowYaml.includes(`uses: ${pinnedRef}`)) {
			violations.push(`Missing SHA-pinned action for ${key}: ${pinnedRef}`);
		}
		if (
			deployWorkflowYaml !== undefined &&
			key !== "uploadArtifact" &&
			!deployWorkflowYaml.includes(`uses: ${pinnedRef}`)
		) {
			violations.push(
				`Pinned action ${pinnedRef} drifted from .github/workflows/deploy.yml`,
			);
		}
	}
	for (const m of workflowYaml.matchAll(/^\s*-?\s*uses:\s*([^\s#]+)/gm)) {
		const ref = m[1] ?? "";
		if (!ref.startsWith("./") && !/@[0-9a-f]{40}$/.test(ref)) {
			violations.push(`Unpinned GitHub Action reference: ${ref}`);
		}
	}
	return violations;
}

function collectStepOrderAndUploadViolations(workflowYaml: string): string[] {
	const violations: string[] = [];
	const uploadIdx = workflowYaml.indexOf(
		PINNED_BACKUP_WORKFLOW_ACTIONS.uploadArtifact,
	);
	const preUploadSlice = uploadIdx >= 0 ? workflowYaml.slice(0, uploadIdx) : "";

	if (
		uploadIdx < 0 ||
		!/-\s+name:[^\n]*cleanup[^\n]*\r?\n\s+if:\s*always\(\)/i.test(
			preUploadSlice,
		)
	) {
		violations.push(
			"Missing dedicated `if: always()` cleanup step BEFORE `actions/upload-artifact`",
		);
	}

	const uploadStepHeader =
		uploadIdx >= 0
			? workflowYaml.slice(Math.max(0, uploadIdx - 180), uploadIdx)
			: "";
	if (
		!/-\s+name:[^\n]*\r?\n\s+if:\s*success\(\)\s*\r?\n\s+uses:\s*$/i.test(
			uploadStepHeader,
		)
	) {
		violations.push(
			"`actions/upload-artifact` step must explicitly set `if: success()` so failed exports never trigger upload",
		);
	}

	const postUploadSlice =
		uploadIdx >= 0 ? workflowYaml.slice(uploadIdx) : workflowYaml;
	if (/\.sql(?:\s|$)/m.test(postUploadSlice)) {
		violations.push(
			"Artifact upload section must never reference plaintext `.sql` paths",
		);
	}
	return violations;
}

function collectSecretAndLeakViolations(workflowYaml: string): string[] {
	const violations: string[] = [];
	if (/openssl\s+enc[^\n]*(?:-k\b|-K\b|-pass\s+pass:)/.test(workflowYaml)) {
		violations.push("Passphrase must never be passed via -k or -pass pass:");
	}
	if (/\bset\s+-[a-z]*x[a-z]*\b/.test(workflowYaml)) {
		violations.push("Shell `set -x` is prohibited in backup workflow");
	}
	if (
		/\b(?:cat|head|tail|tee|less)\b[^\n]*\.sql\b/.test(workflowYaml) ||
		/\b(?:echo|printf)\b[^\n]*\$+(?:\{\{\s*secrets\.|\{?(?:BACKUP_PASSPHRASE|CLOUDFLARE_API_TOKEN|CLOUDFLARE_ACCOUNT_ID)\b)/.test(
			workflowYaml,
		)
	) {
		violations.push(
			"Workflow must never echo secrets or print SQL dump contents",
		);
	}
	if (/sha256sum[^\n]*backup\.sql(?!\.enc)\b/.test(workflowYaml)) {
		violations.push(
			"SHA-256 checksum must be computed on `.sql.enc` ciphertext only, never on plaintext `.sql`",
		);
	}
	return violations;
}

/**
 * Kiểm tra tĩnh các bất biến bảo mật & vận hành của `.github/workflows/d1-backup.yml` (T5.3, docs/21 §5 T5.3 & §8 ý 6).
 */
export function verifyD1BackupWorkflowInvariants(
	workflowYaml: string,
	deployWorkflowYaml?: string,
): WorkflowVerificationResult {
	const violations = [
		...STATIC_WORKFLOW_RULES.filter((rule) => !rule.test(workflowYaml)).map(
			(rule) => rule.message,
		),
		...collectActionPinViolations(workflowYaml, deployWorkflowYaml),
		...collectStepOrderAndUploadViolations(workflowYaml),
		...collectSecretAndLeakViolations(workflowYaml),
	];
	return violations.length === 0 ? { ok: true } : { ok: false, violations };
}
