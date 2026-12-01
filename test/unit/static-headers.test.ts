import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { createApp } from "../../src/index";

/** Đọc header của khối `/*` trong web/public/_headers (Workers Static Assets). */
function staticHeader(name: string): string | undefined {
	const block = env.STATIC_HEADERS.split(/\r?\n\s*\r?\n/).find((b) =>
		b.split(/\r?\n/).some((l) => l.trim() === "/*"),
	);
	const line = block
		?.split(/\r?\n/)
		.find((l) => l.trim().toLowerCase().startsWith(`${name.toLowerCase()}:`));
	return line?.slice(line.indexOf(":") + 1).trim();
}

// Trang HTML/JS tĩnh không đi qua middleware Hono → header bảo mật đặt trong _headers;
// test này giữ hai nơi khớp nhau (T1.10, kiểm lại ở T1.12 cloudflare-security-audit).
describe("web/public/_headers ↔ appSecureHeaders", () => {
	it("uses the same CSP and framing/nosniff/referrer policy as the API", async () => {
		const res = await createApp().request(
			"https://race.tenclb.vn/api/health",
			{},
			env,
		);
		for (const name of [
			"Content-Security-Policy",
			"X-Frame-Options",
			"X-Content-Type-Options",
			"Referrer-Policy",
		]) {
			expect(staticHeader(name), name).toBe(res.headers.get(name));
		}
	});

	it("caches hashed build assets immutably", () => {
		expect(env.STATIC_HEADERS).toMatch(
			/\/assets\/\*\s*\r?\n\s*Cache-Control: public, max-age=31536000, immutable/,
		);
	});
});
