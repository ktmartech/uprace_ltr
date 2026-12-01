import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

const r = (p: string) => fileURLToPath(new URL(p, import.meta.url));

// Test giao diện chạy riêng trên jsdom (rule 13: @testing-library/react + msw),
// tách khỏi vitest.config.ts gốc (pool-workers cho Worker).
export default defineConfig({
	root: r("."),
	plugins: [react()],
	resolve: {
		alias: { "@shared": r("../shared"), "@": r("./src") },
	},
	build: { assetsInlineLimit: 0 },
	test: {
		environment: "jsdom",
		include: ["src/**/*.test.{ts,tsx}"],
		setupFiles: ["./src/test/setup.ts"],
		css: false,
	},
});
