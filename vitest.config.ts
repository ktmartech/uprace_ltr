import { fileURLToPath } from "node:url";
import { cloudflareTest } from "@cloudflare/vitest-pool-workers";
import { defineConfig } from "vitest/config";

export default defineConfig({
	plugins: [
		cloudflareTest({
			wrangler: {
				configPath: "./wrangler.jsonc",
			},
			// @cloudflare/vitest-pool-workers@0.23.0 đóng gói workerd hỗ trợ tối đa 2026-08-22.
			// Khai báo bindings giả lập cố định để test chạy độc lập trên CI (không phụ thuộc .dev.vars).
			miniflare: {
				compatibilityDate: "2026-08-22",
				bindings: {
					STRAVA_CLIENT_ID: "test-strava-client-id",
					STRAVA_CLIENT_SECRET: "test-strava-client-secret",
					STRAVA_VERIFY_TOKEN: "test-strava-verify-token",
					SESSION_SECRET: "test-session-secret-for-vitest",
					// 32 byte 0x00 ở dạng base64 chuẩn
					TOKEN_ENC_KEY: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=",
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
	},
});
