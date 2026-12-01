import { fileURLToPath } from "node:url";
import { cloudflareTest } from "@cloudflare/vitest-pool-workers";
import { defineConfig } from "vitest/config";

export default defineConfig({
	plugins: [
		cloudflareTest({
			wrangler: {
				configPath: "./wrangler.jsonc",
			},
			// @cloudflare/vitest-pool-workers@0.23.0 đóng gói workerd hỗ trợ tối đa 2026-08-22
			miniflare: {
				compatibilityDate: "2026-08-22",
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
