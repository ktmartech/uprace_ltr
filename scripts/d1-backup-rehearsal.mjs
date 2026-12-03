// Diễn tập sao lưu mã hoá & khôi phục D1 cục bộ cô lập 100% (T5.3, docs/21 §5 T5.3 & §8 ý 6).
// Chạy: `pnpm run backup:rehearsal`
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import {
	chmodSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	rmSync,
	unlinkSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { performance } from "node:perf_hooks";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import {
	backupRehearsalReportSchema,
	buildCoreRowCountSql,
	buildOpenSslDecryptArgs,
	buildOpenSslEncryptArgs,
	D1_BACKUP_DATABASE_NAME,
	D1_BACKUP_PASSPHRASE_ENV_VAR,
	formatSha256ChecksumLine,
	hasOpenSslSaltedHeader,
	isInternalD1TableName,
	isPlausibleD1SqlExport,
	isValidBackupPassphrase,
	populatedBackupTableCountsSchema,
	sha256Hex,
	verifyAuditLogTriggers,
	verifyCoreRowCountParity,
	verifySha256ChecksumLine,
} from "../shared/d1-backup.ts";
import { parseWranglerJsonOutput } from "../shared/event-cli.ts";
import {
	compareSqliteCatalogs,
	normalizeSqliteDdl,
} from "../shared/schema-check.ts";

const rootDir = resolve(fileURLToPath(new URL("..", import.meta.url)));
const wranglerBin = resolve(rootDir, "node_modules/wrangler/bin/wrangler.js");

// Dữ liệu giả lập phi cá nhân (mã P01/P02, rule 07 & docs/21 §3.5) phủ kín 19/19 bảng miền nghiệp vụ và mọi dây khoá ngoại.
const SYNTHETIC_REHEARSAL_FIXTURE_SQL = `
PRAGMA foreign_keys = ON;

INSERT INTO users (strava_athlete_id, firstname, lastname, display_name, sex, role, status, consent_at, consent_version)
VALUES (900002, 'Runner', 'P02', 'P02 (Synthetic)', 'F', 'member', 'active', 1796058000, 2);

INSERT INTO strava_tokens (user_id, access_token_enc, refresh_token_enc, expires_at, scope, updated_at)
VALUES (
	(SELECT id FROM users WHERE strava_athlete_id = 900002),
	'test-enc-access-p02',
	'test-enc-refresh-p02',
	1900000000,
	'read,activity:read_all',
	1796058000
);

INSERT INTO sessions (id, user_id, expires_at, created_at)
VALUES (
	'test-session-rehearsal-p02',
	(SELECT id FROM users WHERE strava_athlete_id = 900002),
	1900000000,
	1796058000
);

INSERT INTO events (
	slug, name, category, timezone, registration_open_at, start_at, end_at,
	grace_hours, has_teams, status, rules_json, published, blocked_at, blocked_reason, blocked_by
) VALUES (
	'rehearsal-locked-draft-2026',
	'Sự kiện nháp kiểm tra khoá ngoại (Synthetic)',
	'challenge',
	'Asia/Ho_Chi_Minh',
	1795971600,
	1796058000,
	1798736399,
	72,
	0,
	'draft',
	(SELECT rules_json FROM events WHERE slug = 'clb-winter-challenge-2026'),
	0,
	1796060000,
	'Synthetic lock reason for FK export rehearsal',
	(SELECT id FROM users WHERE strava_athlete_id = 900001)
);

INSERT INTO event_boards (event_id, slug, name, format, sex_filter, sort_order)
VALUES
	((SELECT id FROM events WHERE slug = 'clb-winter-challenge-2026'), 'individual', 'Cá nhân', 'individual', 'all', 0),
	((SELECT id FROM events WHERE slug = 'clb-winter-challenge-2026'), 'team', 'Đồng đội', 'team', 'all', 1);

INSERT INTO teams (event_id, name, captain_user_id, created_at)
VALUES (
	(SELECT id FROM events WHERE slug = 'clb-winter-challenge-2026'),
	'Team Alpha',
	(SELECT id FROM users WHERE strava_athlete_id = 900001),
	1796058000
);

INSERT INTO event_participants (event_id, user_id, team_id, joined_at)
VALUES
	(
		(SELECT id FROM events WHERE slug = 'clb-winter-challenge-2026'),
		(SELECT id FROM users WHERE strava_athlete_id = 900001),
		(SELECT id FROM teams WHERE name = 'Team Alpha'),
		1796058100
	),
	(
		(SELECT id FROM events WHERE slug = 'clb-winter-challenge-2026'),
		(SELECT id FROM users WHERE strava_athlete_id = 900002),
		(SELECT id FROM teams WHERE name = 'Team Alpha'),
		1796058200
	);

INSERT INTO activities (
	id, user_id, sport_type, name, distance_m, moving_time_s, elapsed_time_s,
	start_at, manual, trainer, has_gps, first_seen_at, fetched_at
) VALUES
	(100001, (SELECT id FROM users WHERE strava_athlete_id = 900002), 'Run', 'Synthetic Run 1', 10000, 3000, 3050, 1796100000, 0, 0, 1, 1796103100, 1796103105),
	(100002, (SELECT id FROM users WHERE strava_athlete_id = 900001), 'Run', 'Synthetic Run 2', 5000, 1500, 1520, 1796186400, 0, 0, 1, 1796188000, 1796188005);

INSERT INTO activity_changes (activity_id, field, old_value, new_value, changed_at)
VALUES (100001, 'visibility', 'everyone', 'only_me', 1796104000);

INSERT INTO activity_results (
	event_id, activity_id, user_id, auto_status, reasons_json, risk_score,
	override_status, override_reason, override_by, override_at,
	final_status, local_date, distance_km, counted_km, multiplier, points_km, evaluated_at
) VALUES
	(
		(SELECT id FROM events WHERE slug = 'clb-winter-challenge-2026'),
		100001,
		(SELECT id FROM users WHERE strava_athlete_id = 900002),
		'review',
		'["FAST_SPLIT"]',
		25,
		'valid',
		'Synthetic organizer approval for rehearsal',
		(SELECT id FROM users WHERE strava_athlete_id = 900001),
		1796105000,
		'valid',
		'2026-12-01',
		10,
		10,
		1,
		10,
		1796105000
	),
	(
		(SELECT id FROM events WHERE slug = 'clb-winter-challenge-2026'),
		100002,
		(SELECT id FROM users WHERE strava_athlete_id = 900001),
		'valid',
		'[]',
		0,
		NULL,
		NULL,
		NULL,
		NULL,
		'valid',
		'2026-12-02',
		5,
		5,
		1,
		5,
		1796188010
	);

INSERT INTO user_event_stats (
	event_id, user_id, team_id, total_km, points_km, valid_days, valid_activities, finished, blocked, reached_at, updated_at
) VALUES
	(
		(SELECT id FROM events WHERE slug = 'clb-winter-challenge-2026'),
		(SELECT id FROM users WHERE strava_athlete_id = 900002),
		(SELECT id FROM teams WHERE name = 'Team Alpha'),
		10,
		10,
		1,
		1,
		0,
		0,
		1796100000,
		1796105000
	),
	(
		(SELECT id FROM events WHERE slug = 'clb-winter-challenge-2026'),
		(SELECT id FROM users WHERE strava_athlete_id = 900001),
		(SELECT id FROM teams WHERE name = 'Team Alpha'),
		5,
		5,
		1,
		1,
		0,
		0,
		1796186400,
		1796188010
	);

INSERT INTO webhook_events (object_type, object_id, aspect_type, owner_id, event_time, status, attempts, received_at)
VALUES ('activity', 100001, 'create', 900002, 1796103100, 'done', 1, 1796103101);

INSERT INTO backfill_jobs (user_id, next_page, pending_detail_ids_json, status, updated_at)
VALUES ((SELECT id FROM users WHERE strava_athlete_id = 900002), 0, '[]', 'done', 1796058300);

INSERT INTO rate_limits (user_id, bucket, count)
VALUES ((SELECT id FROM users WHERE strava_athlete_id = 900002), 'activity_log:29935100', 1);

INSERT INTO app_state (key, value_json, updated_at)
VALUES
	('cron:webhook_retry:last_ok_at', '{"ts":1796188100}', 1796188100),
	('strava:ratelimit', '{"usage15m":4,"limit15m":200,"usageDay":18,"limitDay":2000}', 1796188100);

INSERT INTO user_suspicion (
	event_id, user_id, score, level, reasons_json, review_status, reviewed_by, reviewed_at, updated_at
) VALUES (
	(SELECT id FROM events WHERE slug = 'clb-winter-challenge-2026'),
	(SELECT id FROM users WHERE strava_athlete_id = 900002),
	15,
	'ok',
	'[]',
	'cleared',
	(SELECT id FROM users WHERE strava_athlete_id = 900001),
	1796105100,
	1796105100
);

INSERT INTO user_blocks (
	user_id, event_id, status, reason_code, reason_public, reason_internal,
	blocked_by, blocked_at, lifted_by, lifted_at, lift_note
) VALUES (
	(SELECT id FROM users WHERE strava_athlete_id = 900002),
	(SELECT id FROM events WHERE slug = 'clb-winter-challenge-2026'),
	'lifted',
	'OTHER',
	'Synthetic public block reason',
	'Synthetic internal block note',
	(SELECT id FROM users WHERE strava_athlete_id = 900001),
	1796090000,
	(SELECT id FROM users WHERE strava_athlete_id = 900001),
	1796095000,
	'Synthetic lift note after appeal'
);

INSERT INTO block_appeals (
	block_id, user_id, message, status, created_at, resolved_by, resolved_at, resolution_note
) VALUES (
	(SELECT id FROM user_blocks LIMIT 1),
	(SELECT id FROM users WHERE strava_athlete_id = 900002),
	'Synthetic appeal message for rehearsal',
	'accepted',
	1796091000,
	(SELECT id FROM users WHERE strava_athlete_id = 900001),
	1796095000,
	'Synthetic appeal accepted'
);

INSERT INTO audit_logs (
	event_id, actor_user_id, actor_role, action, target_type, target_id, reason, result, payload_json, created_at
) VALUES
	(
		(SELECT id FROM events WHERE slug = 'clb-winter-challenge-2026'),
		(SELECT id FROM users WHERE strava_athlete_id = 900001),
		'admin',
		'override_activity',
		'activity',
		'100001',
		'Synthetic organizer approval for rehearsal',
		'valid',
		'{"before":"review","after":"valid"}',
		1796105000
	),
	(
		(SELECT id FROM events WHERE slug = 'clb-winter-challenge-2026'),
		(SELECT id FROM users WHERE strava_athlete_id = 900001),
		'admin',
		'resolve_appeal',
		'appeal',
		'1',
		'Synthetic appeal accepted',
		'accepted',
		'{"status":"accepted"}',
		1796095000
	);
`;

function quoteIdent(name) {
	return `"${String(name).replaceAll('"', '""')}"`;
}

function unlinkIfExists(filePath) {
	if (existsSync(filePath)) {
		unlinkSync(filePath);
	}
}

function resolveOpenSslBinary() {
	const candidates = [
		...(process.env.OPENSSL_BIN?.trim()
			? [process.env.OPENSSL_BIN.trim()]
			: []),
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
	throw new Error(
		"OpenSSL binary not found. Install OpenSSL or set OPENSSL_BIN.",
	);
}

function runWrangler(args, cwd) {
	try {
		return execFileSync(process.execPath, [wranglerBin, ...args], {
			cwd,
			encoding: "utf8",
			env: { ...process.env, CI: "true", WRANGLER_SEND_METRICS: "false" },
			stdio: ["ignore", "pipe", "pipe"],
		});
	} catch (err) {
		const stderr =
			err && typeof err === "object" && "stderr" in err && err.stderr
				? String(err.stderr).trim()
				: "";
		const stdout =
			err && typeof err === "object" && "stdout" in err && err.stdout
				? String(err.stdout).trim()
				: "";
		const detail =
			stderr || stdout || (err instanceof Error ? err.message : String(err));
		throw new Error(
			`Wrangler command failed (${args.slice(0, 3).join(" ")}): ${detail}`,
		);
	}
}

function executeD1Json(target, sql) {
	const stdout = runWrangler(
		[
			"d1",
			"execute",
			D1_BACKUP_DATABASE_NAME,
			"--local",
			"--persist-to",
			target.persistDir,
			"-c",
			target.configPath,
			"--json",
			"--command",
			sql,
		],
		target.wsDir,
	);
	return parseWranglerJsonOutput(stdout);
}

function mapPragmaColumns(cols) {
	return cols
		.filter((c) => Number(c.hidden) === 0)
		.map((c) => ({
			name: String(c.name),
			type: String(c.type ?? ""),
			notnull: Number(c.notnull),
			dflt_value:
				c.dflt_value === null || c.dflt_value === undefined
					? null
					: String(c.dflt_value),
			pk: Number(c.pk),
		}));
}

function mapPragmaForeignKeys(fks) {
	return fks.map((fk) => ({
		from: String(fk.from),
		table: String(fk.table),
		to: String(fk.to),
		on_update: String(fk.on_update),
		on_delete: String(fk.on_delete),
	}));
}

function mapNamedDdlRows(rows, type) {
	return rows
		.filter(
			(r) =>
				r.type === type &&
				r.sql !== null &&
				!isInternalD1TableName(String(r.name ?? "")) &&
				!isInternalD1TableName(String(r.tbl_name ?? "")),
		)
		.map((r) => ({
			name: String(r.name),
			tbl_name: String(r.tbl_name),
			normalizedSql: normalizeSqliteDdl(String(r.sql)),
		}))
		.sort((a, b) => a.name.localeCompare(b.name));
}

function inspectMemorySchemaCatalog(schemaSql) {
	const db = new DatabaseSync(":memory:");
	try {
		db.exec("PRAGMA foreign_keys = ON;");
		db.exec(schemaSql);
		const masterRows = db
			.prepare(
				`SELECT type, name, tbl_name, sql FROM sqlite_master
				 WHERE (type = 'table' OR (type IN ('index', 'trigger') AND sql IS NOT NULL))
				 ORDER BY type ASC, name ASC`,
			)
			.all();
		const tableNames = masterRows
			.filter(
				(r) => r.type === "table" && !isInternalD1TableName(String(r.name)),
			)
			.map((r) => String(r.name))
			.sort((a, b) => a.localeCompare(b));
		const tables = tableNames.map((name) => ({
			name,
			columns: mapPragmaColumns(
				db.prepare(`PRAGMA table_xinfo(${quoteIdent(name)})`).all(),
			),
			foreignKeys: mapPragmaForeignKeys(
				db.prepare(`PRAGMA foreign_key_list(${quoteIdent(name)})`).all(),
			),
		}));
		return {
			tables,
			indexes: mapNamedDdlRows(masterRows, "index"),
			triggers: mapNamedDdlRows(masterRows, "trigger"),
		};
	} finally {
		db.close();
	}
}

function queryDomainTableCountMap(target, domainTableNames) {
	const projections = domainTableNames
		.map((t) => `(SELECT COUNT(*) FROM ${quoteIdent(t)}) AS ${quoteIdent(t)}`)
		.join(", ");
	const [batch] = executeD1Json(target, `SELECT ${projections};`);
	const row = Array.isArray(batch?.results) ? batch.results[0] : {};
	const out = {};
	for (const name of domainTableNames) {
		out[name] = Number(row?.[name] ?? 0);
	}
	return out;
}

function inspectD1CatalogAndCounts(target) {
	const [masterBatch, coreCountBatch] = executeD1Json(
		target,
		[
			`SELECT type, name, tbl_name, sql FROM sqlite_master
			 WHERE (type = 'table' OR (type IN ('index', 'trigger') AND sql IS NOT NULL))
			 ORDER BY type ASC, name ASC;`,
			buildCoreRowCountSql(),
		].join("\n"),
	);
	const masterRows = Array.isArray(masterBatch?.results)
		? masterBatch.results
		: [];
	const coreCounts = populatedBackupTableCountsSchema.parse(
		Array.isArray(coreCountBatch?.results)
			? coreCountBatch.results[0]
			: undefined,
	);
	const domainTableNames = masterRows
		.filter(
			(r) => r.type === "table" && !isInternalD1TableName(String(r.name ?? "")),
		)
		.map((r) => String(r.name))
		.sort((a, b) => a.localeCompare(b));

	const pragmaSql = domainTableNames
		.flatMap((name) => [
			`PRAGMA table_xinfo(${quoteIdent(name)});`,
			`PRAGMA foreign_key_list(${quoteIdent(name)});`,
		])
		.join("\n");
	const pragmaBatches = pragmaSql ? executeD1Json(target, pragmaSql) : [];
	const tables = domainTableNames.map((name, idx) => ({
		name,
		columns: mapPragmaColumns(
			Array.isArray(pragmaBatches[idx * 2]?.results)
				? pragmaBatches[idx * 2].results
				: [],
		),
		foreignKeys: mapPragmaForeignKeys(
			Array.isArray(pragmaBatches[idx * 2 + 1]?.results)
				? pragmaBatches[idx * 2 + 1].results
				: [],
		),
	}));

	return {
		catalog: {
			tables,
			indexes: mapNamedDdlRows(masterRows, "index"),
			triggers: mapNamedDdlRows(masterRows, "trigger"),
		},
		coreCounts,
		domainCounts: queryDomainTableCountMap(target, domainTableNames),
	};
}

function createIsolatedTargets(tmpRoot, migrationsDir) {
	// `wrangler d1 export --local` đọc `<configDir>/.wrangler/state` nên tách hẳn configDir cho nguồn và đích.
	const buildTarget = (name, customPersistDir) => {
		const wsDir = join(tmpRoot, name);
		const persistDir = customPersistDir ?? join(wsDir, ".wrangler/state");
		const configPath = join(wsDir, "wrangler.jsonc");
		mkdirSync(wsDir, { recursive: true });
		writeFileSync(
			configPath,
			JSON.stringify(
				{
					name: `ltr-${name}`,
					compatibility_date: "2026-11-01",
					d1_databases: [
						{
							binding: "DB",
							database_name: D1_BACKUP_DATABASE_NAME,
							database_id: "37548d52-1f7c-425a-8099-330726086992",
							migrations_dir: migrationsDir,
						},
					],
				},
				null,
				2,
			),
			{ mode: 0o600 },
		);
		return { wsDir, persistDir, configPath };
	};
	return {
		source: buildTarget("source-ws"),
		restored: buildTarget("restored-ws", join(tmpRoot, "restored-state")),
	};
}

function applyMigrationsAndSyntheticFixture(sourceTarget, tmpRoot) {
	const t0 = performance.now();
	runWrangler(
		[
			"d1",
			"migrations",
			"apply",
			D1_BACKUP_DATABASE_NAME,
			"--local",
			"--persist-to",
			sourceTarget.persistDir,
			"-c",
			sourceTarget.configPath,
		],
		sourceTarget.wsDir,
	);
	runWrangler(
		[
			"d1",
			"execute",
			D1_BACKUP_DATABASE_NAME,
			"--local",
			"--persist-to",
			sourceTarget.persistDir,
			"-c",
			sourceTarget.configPath,
			"--file",
			resolve(rootDir, "seed/dev.sql"),
		],
		sourceTarget.wsDir,
	);
	const fixturePath = join(tmpRoot, "synthetic-fixture.sql");
	writeFileSync(fixturePath, SYNTHETIC_REHEARSAL_FIXTURE_SQL, { mode: 0o600 });
	try {
		runWrangler(
			[
				"d1",
				"execute",
				D1_BACKUP_DATABASE_NAME,
				"--local",
				"--persist-to",
				sourceTarget.persistDir,
				"-c",
				sourceTarget.configPath,
				"--file",
				fixturePath,
			],
			sourceTarget.wsDir,
		);
	} finally {
		unlinkIfExists(fixturePath);
	}
	return Math.round(performance.now() - t0);
}

async function exportAndEncryptSourceDb({
	sourceTarget,
	tmpRoot,
	openSslBin,
	passphrase,
	wrongPassphrase,
}) {
	const plainBackupPath = join(tmpRoot, "backup.sql");
	const encBackupPath = join(tmpRoot, "clb-race-backup-rehearsal.sql.enc");
	const sha256Path = `${encBackupPath}.sha256`;

	let exportMs = 0;
	let encryptMs = 0;
	try {
		const tExport = performance.now();
		runWrangler(
			[
				"d1",
				"export",
				D1_BACKUP_DATABASE_NAME,
				"--local",
				"-c",
				sourceTarget.configPath,
				"--output",
				plainBackupPath,
			],
			sourceTarget.wsDir,
		);
		exportMs = Math.round(performance.now() - tExport);

		if (
			!existsSync(plainBackupPath) ||
			!isPlausibleD1SqlExport(readFileSync(plainBackupPath, "utf8"))
		) {
			throw new Error(
				"Exported D1 SQL failed completeness check (missing core tables or audit_logs triggers)",
			);
		}

		const tEncrypt = performance.now();
		execFileSync(
			openSslBin,
			buildOpenSslEncryptArgs(plainBackupPath, encBackupPath),
			{
				env: { ...process.env, [D1_BACKUP_PASSPHRASE_ENV_VAR]: passphrase },
				stdio: ["ignore", "pipe", "pipe"],
			},
		);
		encryptMs = Math.round(performance.now() - tEncrypt);
	} finally {
		unlinkIfExists(plainBackupPath);
	}

	if (existsSync(plainBackupPath)) {
		throw new Error("Failed to delete plaintext backup.sql after encryption");
	}

	const encBytes = new Uint8Array(readFileSync(encBackupPath));
	if (!hasOpenSslSaltedHeader(encBytes)) {
		throw new Error(
			"Encrypted backup file failed OpenSSL Salted__ header validation",
		);
	}
	const encHashHex = await sha256Hex(encBytes);
	writeFileSync(
		sha256Path,
		formatSha256ChecksumLine(encHashHex, basename(encBackupPath)),
		{ mode: 0o600 },
	);

	assertWrongPassphraseRejected({
		openSslBin,
		encBackupPath,
		tmpRoot,
		wrongPassphrase,
	});

	return {
		encBackupPath,
		sha256Path,
		encryptedBytes: encBytes.byteLength,
		exportMs,
		encryptMs,
	};
}

function assertWrongPassphraseRejected({
	openSslBin,
	encBackupPath,
	tmpRoot,
	wrongPassphrase,
}) {
	const wrongOutPath = join(tmpRoot, "wrong-passphrase.sql");
	let rejected = false;
	try {
		execFileSync(
			openSslBin,
			buildOpenSslDecryptArgs(encBackupPath, wrongOutPath),
			{
				env: {
					...process.env,
					[D1_BACKUP_PASSPHRASE_ENV_VAR]: wrongPassphrase,
				},
				stdio: ["ignore", "pipe", "pipe"],
			},
		);
	} catch {
		rejected = true;
	} finally {
		unlinkIfExists(wrongOutPath);
	}
	if (!rejected) {
		throw new Error(
			"OpenSSL decryption unexpectedly succeeded with wrong passphrase",
		);
	}
}

async function decryptAndRestoreDb({
	restoredTarget,
	tmpRoot,
	openSslBin,
	passphrase,
	encBackupPath,
	sha256Path,
}) {
	const recordedChecksum = readFileSync(sha256Path, "utf8");
	const actualEncHash = await sha256Hex(
		new Uint8Array(readFileSync(encBackupPath)),
	);
	if (
		!verifySha256ChecksumLine(
			recordedChecksum,
			actualEncHash,
			basename(encBackupPath),
		)
	) {
		throw new Error("SHA-256 checksum verification failed on .sql.enc");
	}

	const restoredSqlPath = join(tmpRoot, "restored.sql");
	const tRestoreStart = performance.now();
	let decryptMs = 0;
	let importMs = 0;
	try {
		const tDecrypt = performance.now();
		execFileSync(
			openSslBin,
			buildOpenSslDecryptArgs(encBackupPath, restoredSqlPath),
			{
				env: { ...process.env, [D1_BACKUP_PASSPHRASE_ENV_VAR]: passphrase },
				stdio: ["ignore", "pipe", "pipe"],
			},
		);
		decryptMs = Math.round(performance.now() - tDecrypt);

		const tImport = performance.now();
		runWrangler(
			[
				"d1",
				"execute",
				D1_BACKUP_DATABASE_NAME,
				"--local",
				"--persist-to",
				restoredTarget.persistDir,
				"-c",
				restoredTarget.configPath,
				"--file",
				restoredSqlPath,
			],
			restoredTarget.wsDir,
		);
		importMs = Math.round(performance.now() - tImport);
	} finally {
		unlinkIfExists(restoredSqlPath);
	}
	const totalRestoreMs = Math.round(performance.now() - tRestoreStart);
	return { decryptMs, importMs, totalRestoreMs };
}

function assertForeignKeysClean(restoredTarget) {
	const [fkBatch] = executeD1Json(restoredTarget, "PRAGMA foreign_key_check;");
	const fkViolations = Array.isArray(fkBatch?.results) ? fkBatch.results : [];
	if (fkViolations.length > 0) {
		throw new Error(
			`PRAGMA foreign_key_check reported ${fkViolations.length} violation(s) on restored D1`,
		);
	}
}

function assertAllDomainCountsMatch(sourceDomainCounts, restoredDomainCounts) {
	const names = Object.keys(sourceDomainCounts).sort();
	const errors = [];
	for (const name of names) {
		const src = sourceDomainCounts[name] ?? 0;
		const dst = restoredDomainCounts[name] ?? -1;
		if (src < 1) {
			errors.push(`${name}: expected >= 1 seeded fixture row, got ${src}`);
		} else if (src !== dst) {
			errors.push(`${name}: source=${src}, restored=${dst}`);
		}
	}
	if (errors.length > 0) {
		throw new Error(
			`Domain table row-count verification failed:\n${errors.join("\n")}`,
		);
	}
	return names.length;
}

function assertRestoredAuditLogsAppendOnly(restoredTarget, expectedAuditCount) {
	if (expectedAuditCount < 1) {
		throw new Error(
			"Expected populated audit_logs rows in restored backup before testing triggers",
		);
	}

	let updateBlocked = false;
	try {
		executeD1Json(restoredTarget, "UPDATE audit_logs SET result = 'tampered';");
	} catch (err) {
		updateBlocked = /append-only/i.test(String(err));
	}

	let deleteBlocked = false;
	try {
		executeD1Json(restoredTarget, "DELETE FROM audit_logs;");
	} catch (err) {
		deleteBlocked = /append-only/i.test(String(err));
	}

	const [verifyBatch] = executeD1Json(
		restoredTarget,
		"SELECT COUNT(*) AS total, COALESCE(SUM(CASE WHEN result = 'tampered' THEN 1 ELSE 0 END), 0) AS tampered FROM audit_logs;",
	);
	const row = Array.isArray(verifyBatch?.results)
		? verifyBatch.results[0]
		: undefined;
	const intact =
		Number(row?.total ?? -1) === expectedAuditCount &&
		Number(row?.tampered ?? -1) === 0;

	if (!updateBlocked || !deleteBlocked || !intact) {
		throw new Error(
			`audit_logs append-only triggers failed on restored rows (updateBlocked=${updateBlocked}, deleteBlocked=${deleteBlocked}, intact=${intact})`,
		);
	}
}

function resolveRehearsalPassphrase() {
	const configured = process.env[D1_BACKUP_PASSPHRASE_ENV_VAR];
	const passphrase =
		configured !== undefined && configured.length > 0
			? configured
			: randomBytes(32).toString("base64url");
	if (!isValidBackupPassphrase(passphrase)) {
		throw new Error(
			"Invalid BACKUP_PASSPHRASE: must be 24..512 characters without control/format characters",
		);
	}
	return passphrase;
}

async function main() {
	const openSslBin = resolveOpenSslBinary();
	const passphrase = resolveRehearsalPassphrase();
	const wrongPassphrase = `${randomBytes(24).toString("base64url")}_wrong`;

	const migrationsDir = resolve(rootDir, "migrations");
	const migrationFiles = readdirSync(migrationsDir)
		.filter((f) => /^\d{4}_.*\.sql$/.test(f))
		.sort();
	if (migrationFiles.length === 0) {
		throw new Error("No migration files found in migrations/");
	}
	const expectedCatalog = inspectMemorySchemaCatalog(
		readFileSync(resolve(rootDir, "docs/schema.sql"), "utf8"),
	);

	const tmpRoot = mkdtempSync(join(tmpdir(), "clb-race-d1-rehearsal-"));
	try {
		chmodSync(tmpRoot, 0o700);
		const { source, restored } = createIsolatedTargets(tmpRoot, migrationsDir);

		const migrateAndSeedMs = applyMigrationsAndSyntheticFixture(
			source,
			tmpRoot,
		);
		const sourceSnapshot = inspectD1CatalogAndCounts(source);

		const encryptedArtifact = await exportAndEncryptSourceDb({
			sourceTarget: source,
			tmpRoot,
			openSslBin,
			passphrase,
			wrongPassphrase,
		});

		const restoreTimings = await decryptAndRestoreDb({
			restoredTarget: restored,
			tmpRoot,
			openSslBin,
			passphrase,
			encBackupPath: encryptedArtifact.encBackupPath,
			sha256Path: encryptedArtifact.sha256Path,
		});

		const tVerify = performance.now();
		const restoredSnapshot = inspectD1CatalogAndCounts(restored);
		const schemaDiff = compareSqliteCatalogs(
			expectedCatalog,
			restoredSnapshot.catalog,
		);
		if (!schemaDiff.ok) {
			throw new Error(
				`Restored D1 schema mismatch against docs/schema.sql:\n${schemaDiff.differences.join("\n")}`,
			);
		}
		const parity = verifyCoreRowCountParity(
			sourceSnapshot.coreCounts,
			restoredSnapshot.coreCounts,
		);
		if (!parity.ok) {
			throw new Error(
				`Core row-count parity mismatch:\n${parity.mismatches.join("\n")}`,
			);
		}
		const allDomainTablesRestored = assertAllDomainCountsMatch(
			sourceSnapshot.domainCounts,
			restoredSnapshot.domainCounts,
		);
		assertForeignKeysClean(restored);

		const triggerCheck = verifyAuditLogTriggers(
			restoredSnapshot.catalog.triggers,
		);
		if (!triggerCheck.ok) {
			throw new Error(
				`Missing or invalid audit_logs triggers:\n${triggerCheck.errors.join("\n")}`,
			);
		}
		assertRestoredAuditLogsAppendOnly(
			restored,
			restoredSnapshot.coreCounts.audit_logs,
		);
		const verifyMs = Math.round(performance.now() - tVerify);

		const report = backupRehearsalReportSchema.parse({
			database: D1_BACKUP_DATABASE_NAME,
			migrationsApplied: migrationFiles.length,
			encryptedBytes: encryptedArtifact.encryptedBytes,
			sha256Verified: true,
			wrongPassphraseRejected: true,
			plaintextDeletedBeforeRestore: true,
			schemaMatch: true,
			rowCountMatch: true,
			foreignKeyCheckClean: true,
			allDomainTablesRestored,
			triggersPresent: [...triggerCheck.triggersPresent],
			auditAppendOnlyEnforced: true,
			tableCounts: restoredSnapshot.coreCounts,
			timingsMs: {
				migrateAndSeedMs,
				exportMs: encryptedArtifact.exportMs,
				encryptMs: encryptedArtifact.encryptMs,
				decryptMs: restoreTimings.decryptMs,
				importMs: restoreTimings.importMs,
				verifyMs,
				totalRestoreMs: restoreTimings.totalRestoreMs,
			},
		});

		console.log(JSON.stringify(report, null, 2));
	} finally {
		rmSync(tmpRoot, { recursive: true, force: true });
	}
}

main().catch((err) => {
	const msg = err instanceof Error ? err.message : String(err);
	console.error(`[BACKUP_REHEARSAL_ERROR] ${msg}`);
	process.exit(1);
});
