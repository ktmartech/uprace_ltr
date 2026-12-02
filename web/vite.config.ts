import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const r = (p: string) => fileURLToPath(new URL(p, import.meta.url));

// SPA build ra `public/` (Worker serve tĩnh, docs/03). Dev: proxy /api, /auth sang `pnpm dev` (8787);
// cookie không phân biệt cổng nên phiên đăng nhập dùng chung giữa 5173 và 8787.
export default defineConfig({
	root: r("."),
	plugins: [react(), tailwindcss()],
	resolve: {
		alias: { "@shared": r("../shared"), "@": r("./src") },
	},
	build: {
		outDir: r("../public"),
		emptyOutDir: true,
		sourcemap: false,
		// Giữ nguyên file logo Strava chính thức (không nhúng data: URI).
		assetsInlineLimit: 0,
		rollupOptions: {
			output: {
				manualChunks(id) {
					if (
						id.includes("/node_modules/react/") ||
						id.includes("/node_modules/react-dom/") ||
						id.includes("/node_modules/scheduler/") ||
						id.includes("\\node_modules\\react\\") ||
						id.includes("\\node_modules\\react-dom\\") ||
						id.includes("\\node_modules\\scheduler\\")
					) {
						return "vendor-react";
					}
					if (
						id.includes("/node_modules/react-router") ||
						id.includes("/node_modules/@tanstack/react-query") ||
						id.includes("\\node_modules\\react-router") ||
						id.includes("\\node_modules\\@tanstack\\react-query")
					) {
						return "vendor-router";
					}
					return undefined;
				},
			},
		},
	},
	server: {
		port: 5173,
		proxy: {
			"/api": "http://localhost:8787",
			"/auth": "http://localhost:8787",
		},
	},
});
