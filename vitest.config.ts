import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
	cloudflareTest,
	readD1Migrations,
} from "@cloudflare/vitest-pool-workers";
import { defineConfig } from "vitest/config";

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
