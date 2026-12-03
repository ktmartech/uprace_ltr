import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
	cloudflareTest,
	readD1Migrations,
} from "@cloudflare/vitest-pool-workers";
import { defineConfig } from "vitest/config";
import {
	buildOpenSslDecryptArgs,
	buildOpenSslEncryptArgs,
	D1_BACKUP_PASSPHRASE_ENV_VAR,
} from "./shared/d1-backup.ts";

function resolveOpenSslBin(): string | null {
	const candidates = [
		...(process.env.OPENSSL_BIN ? [process.env.OPENSSL_BIN] : []),
		"openssl",
		...(process.platform === "win32"
			? [
					"C:\\Program Files\\Git\\usr\\bin\\openssl.exe",
					"C:\\Program Files (x86)\\Git\\usr\\bin\\openssl.exe",
				]
			: []),
	];
	for (const candidate of candidates) {
		try {
			execFileSync(candidate, ["version"], {
				stdio: ["ignore", "pipe", "pipe"],
			});
			return candidate;
		} catch {
			// Thử ứng viên tiếp theo
		}
	}
	return null;
}

function buildOpenSslCliProbe(): {
	available: boolean;
	samplePlaintext: string;
	samplePassphrase: string;
	specialCharsPassphrase: string;
	ciphertextB64: string;
	cliRoundtripMatched: boolean;
	cliSaltsRandomized: boolean;
	specialCharsRoundtripMatched: boolean;
	cliWrongPassphraseRejected: boolean;
} {
	const samplePlaintext =
		"PRAGMA defer_foreign_keys=TRUE;\nINSERT INTO events (slug) VALUES ('pilot-rehearsal');\n";
	const samplePassphrase = "vitest-backup-passphrase-minimum-24-chars!";
	const specialCharsPassphrase =
		"test-P@ss phrase $HOME \\ 'single' \"double\" `tick` #!%&;|~ 2026";
	const wrongPassphrase = "vitest-wrong-passphrase-minimum-24-chars!!";
	const openSslBin = resolveOpenSslBin();

	if (!openSslBin) {
		return {
			available: false,
			samplePlaintext,
			samplePassphrase,
			specialCharsPassphrase,
			ciphertextB64: "",
			cliRoundtripMatched: false,
			cliSaltsRandomized: false,
			specialCharsRoundtripMatched: false,
			cliWrongPassphraseRejected: false,
		};
	}

	const probeDir = mkdtempSync(join(tmpdir(), "vitest-openssl-probe-"));
	try {
		const inPath = join(probeDir, "in.sql");
		const enc1Path = join(probeDir, "out1.sql.enc");
		const enc2Path = join(probeDir, "out2.sql.enc");
		const decPath = join(probeDir, "dec.sql");
		const specEncPath = join(probeDir, "spec.sql.enc");
		const specDecPath = join(probeDir, "spec-dec.sql");
		const wrongDecPath = join(probeDir, "wrong.sql");

		writeFileSync(inPath, samplePlaintext, { mode: 0o600 });

		const runWithPass = (args: string[], pass: string) =>
			execFileSync(openSslBin, args, {
				env: { ...process.env, [D1_BACKUP_PASSPHRASE_ENV_VAR]: pass },
				stdio: ["ignore", "pipe", "pipe"],
			});

		runWithPass(buildOpenSslEncryptArgs(inPath, enc1Path), samplePassphrase);
		runWithPass(buildOpenSslEncryptArgs(inPath, enc2Path), samplePassphrase);
		runWithPass(buildOpenSslDecryptArgs(enc1Path, decPath), samplePassphrase);

		runWithPass(
			buildOpenSslEncryptArgs(inPath, specEncPath),
			specialCharsPassphrase,
		);
		runWithPass(
			buildOpenSslDecryptArgs(specEncPath, specDecPath),
			specialCharsPassphrase,
		);

		let cliWrongPassphraseRejected = false;
		try {
			runWithPass(
				buildOpenSslDecryptArgs(enc1Path, wrongDecPath),
				wrongPassphrase,
			);
		} catch {
			cliWrongPassphraseRejected = true;
		}

		const enc1Buf = readFileSync(enc1Path);
		const enc2Buf = readFileSync(enc2Path);
		return {
			available: true,
			samplePlaintext,
			samplePassphrase,
			specialCharsPassphrase,
			ciphertextB64: enc1Buf.toString("base64"),
			cliRoundtripMatched: readFileSync(decPath, "utf8") === samplePlaintext,
			cliSaltsRandomized: !enc1Buf.equals(enc2Buf),
			specialCharsRoundtripMatched:
				readFileSync(specDecPath, "utf8") === samplePlaintext,
			cliWrongPassphraseRejected,
		};
	} finally {
		rmSync(probeDir, { recursive: true, force: true });
	}
}

export default defineConfig(async () => {
	const migrationsPath = fileURLToPath(
		new URL("./migrations", import.meta.url),
	);
	const migrations = await readD1Migrations(migrationsPath);
	const schemaSql = readFileSync(
		fileURLToPath(new URL("./docs/schema.sql", import.meta.url)),
		"utf8",
	);
	const migrationSql = readFileSync(
		fileURLToPath(new URL("./migrations/0001_init.sql", import.meta.url)),
		"utf8",
	);
	const staticHeaders = readFileSync(
		fileURLToPath(new URL("./web/public/_headers", import.meta.url)),
		"utf8",
	);
	const devSeedSql = readFileSync(
		fileURLToPath(new URL("./seed/dev.sql", import.meta.url)),
		"utf8",
	);
	const pilotEventJson = readFileSync(
		fileURLToPath(new URL("./events/pilot.json", import.meta.url)),
		"utf8",
	);
	const d1BackupWorkflowYml = readFileSync(
		fileURLToPath(
			new URL("./.github/workflows/d1-backup.yml", import.meta.url),
		),
		"utf8",
	);
	const deployWorkflowYml = readFileSync(
		fileURLToPath(new URL("./.github/workflows/deploy.yml", import.meta.url)),
		"utf8",
	);
	const openSslCliProbe = buildOpenSslCliProbe();

	return {
		plugins: [
			cloudflareTest({
				wrangler: {
					configPath: "./wrangler.jsonc",
				},
				// @cloudflare/vitest-pool-workers@0.23.0 đóng gói workerd hỗ trợ tối đa 2026-08-22.
				// Khai báo bindings giả lập cố định + D1 migrations để test chạy độc lập trên CI.
				miniflare: {
					compatibilityDate: "2026-08-22",
					bindings: {
						// Origin cố định cho test, tách khỏi APP_URL prod trong wrangler.jsonc.
						APP_URL: "https://race.tenclb.vn",
						STRAVA_CLIENT_ID: "test-strava-client-id",
						STRAVA_CLIENT_SECRET: "test-strava-client-secret",
						STRAVA_VERIFY_TOKEN: "test-strava-verify-token",
						SESSION_SECRET: "test-session-secret-for-vitest",
						// 32 byte 0x00 ở dạng base64 chuẩn
						TOKEN_ENC_KEY: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=",
						// 32 byte 0xFF — khác TOKEN_ENC_KEY để test bắt nhầm khoá
						ATHLETE_HASH_KEY: "//////////////////////////////////////////8=",
						TEST_MIGRATIONS: migrations,
						SCHEMA_SQL: schemaSql,
						MIGRATION_SQL: migrationSql,
						DEV_SEED_SQL: devSeedSql,
						PILOT_EVENT_JSON: pilotEventJson,
						STATIC_HEADERS: staticHeaders,
						D1_BACKUP_WORKFLOW_YML: d1BackupWorkflowYml,
						DEPLOY_WORKFLOW_YML: deployWorkflowYml,
						OPENSSL_CLI_PROBE: openSslCliProbe,
					},
				},
			}),
		],
		resolve: {
			alias: {
				"@shared": fileURLToPath(new URL("./shared", import.meta.url)),
			},
		},
		test: {
			include: ["test/**/*.test.ts"],
			setupFiles: ["./test/apply-migrations.ts"],
			testTimeout: 15_000,
		},
	};
});
