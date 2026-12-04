// Ảnh bìa sự kiện: chỉ admin tải/gỡ, kiểm định dạng + dung lượng, ghi audit cùng batch, người xem theo quyền.
import { env } from "cloudflare:test";
import { EVENT_COVER_MAX_BYTES } from "@shared/event-cover";
import { eventDetailSchema } from "@shared/events";
import { CONSENT_VERSION } from "@shared/me";
import { DEFAULT_RULES } from "@shared/rules";
import { beforeEach, describe, expect, it } from "vitest";
import { createSession, setSessionCookie } from "../src/auth/session";
import { resetEnvValidationCacheForTests } from "../src/env";
import { createApp } from "../src/index";

const BASE = "https://race.tenclb.vn";
const NOW = 1_796_500_000;
let seq = 4_400_000;

async function seedUser(role: "admin" | "member") {
	seq += 1;
	const user = await env.DB.prepare(
		"INSERT INTO users (strava_athlete_id, display_name, role, status, consent_at, consent_version) VALUES (?1, 'U', ?2, 'active', ?3, ?4) RETURNING id",
	)
		.bind(seq, role, NOW, CONSENT_VERSION)
		.first<{ id: number }>();
	const app = createApp({ requestLogSink: () => {} });
	app.post("/auth/test-login", async (c) => {
		const session = await createSession(c.env.DB, user?.id ?? 0);
		await setSessionCookie(c, session.id);
		return c.body(null, 204);
	});
	const res = await app.request(
		`${BASE}/auth/test-login`,
		{ method: "POST", headers: { origin: BASE } },
		env,
	);
	return res.headers.getSetCookie()[0]?.split(";")[0] ?? "";
}

async function seedEvent(published: 0 | 1 = 1) {
	seq += 1;
	const slug = `ev-cover-${seq}`;
	const row = await env.DB.prepare(
		`INSERT INTO events (slug, name, registration_open_at, start_at, end_at, status, rules_json, published)
		 VALUES (?1, 'Giải ảnh bìa', ?2, ?2, ?3, ?4, ?5, ?6) RETURNING id`,
	)
		.bind(
			slug,
			NOW,
			NOW + 86_400,
			published ? "running" : "draft",
			JSON.stringify(DEFAULT_RULES),
			published,
		)
		.first<{ id: number }>();
	return { id: row?.id ?? 0, slug };
}

function jpeg(size: number): Uint8Array {
	const bytes = new Uint8Array(size);
	for (let i = 0; i < size; i++) bytes[i] = i % 251;
	bytes.set([0xff, 0xd8, 0xff, 0xe0]);
	return bytes;
}

function call(
	path: string,
	init: {
		method?: string;
		cookie?: string;
		body?: Uint8Array;
		type?: string;
	} = {},
) {
	const headers: Record<string, string> = { origin: BASE };
	if (init.cookie) headers.cookie = init.cookie;
	if (init.type) headers["content-type"] = init.type;
	return createApp({ requestLogSink: () => {} }).fetch(
		new Request(`${BASE}${path}`, {
			method: init.method ?? "GET",
			headers,
			body: init.body,
		}),
		env,
	);
}

function auditCount(eventId: number) {
	return env.DB.prepare(
		"SELECT COUNT(*) AS n FROM audit_logs WHERE event_id = ?1 AND action = 'update_event'",
	)
		.bind(eventId)
		.first<{ n: number }>();
}

describe("Ảnh bìa sự kiện", () => {
	beforeEach(() => resetEnvValidationCacheForTests());

	it("admin tải ảnh → lưu nhiều mảnh, đọc lại nguyên vẹn, có cover_version và audit", async () => {
		const admin = await seedUser("admin");
		const member = await seedUser("member");
		const ev = await seedEvent();
		const image = jpeg(100_000);

		const put = await call(`/api/admin/events/${ev.id}/cover`, {
			method: "PUT",
			cookie: admin,
			body: image,
			type: "image/jpeg",
		});
		expect(put.status).toBe(200);
		const { cover_version } = await put.json<{ cover_version: number }>();

		const chunks = await env.DB.prepare(
			"SELECT COUNT(*) AS n, MAX(LENGTH(data)) AS longest FROM event_cover_chunks WHERE event_id = ?1",
		)
			.bind(ev.id)
			.first<{ n: number; longest: number }>();
		expect(chunks?.n).toBeGreaterThan(1);
		// d1 export giới hạn độ dài một câu lệnh SQL ~100 KB
		expect(chunks?.longest).toBeLessThanOrEqual(40_000);

		for (const path of [
			`/api/events/${ev.slug}/cover`,
			`/api/public/events/${ev.slug}/cover`,
			`/api/admin/events/${ev.id}/cover`,
		]) {
			const res = await call(path, {
				cookie: path.includes("/admin/") ? admin : member,
			});
			expect(res.status, path).toBe(200);
			expect(res.headers.get("content-type")).toBe("image/jpeg");
			expect(new Uint8Array(await res.arrayBuffer())).toEqual(image);
		}

		const detail = await call(`/api/events/${ev.slug}`, { cookie: member });
		expect(eventDetailSchema.parse(await detail.json()).cover_version).toBe(
			cover_version,
		);
		expect((await auditCount(ev.id))?.n).toBe(1);
	});

	it("từ chối member, sai định dạng, quá dung lượng; không ghi gì", async () => {
		const admin = await seedUser("admin");
		const member = await seedUser("member");
		const ev = await seedEvent();
		const path = `/api/admin/events/${ev.id}/cover`;
		const attempt = (cookie: string, body: Uint8Array, type: string) =>
			call(path, { method: "PUT", cookie, body, type });

		expect((await attempt(member, jpeg(10), "image/jpeg")).status).toBe(403);
		expect((await attempt(admin, jpeg(10), "image/png")).status).toBe(400);
		expect((await attempt(admin, jpeg(10), "image/webp")).status).toBe(400);
		expect(
			(await attempt(admin, new TextEncoder().encode("<svg/>"), "image/jpeg"))
				.status,
		).toBe(400);
		expect(
			(await attempt(admin, jpeg(EVENT_COVER_MAX_BYTES + 1), "image/jpeg"))
				.status,
		).toBe(400);
		expect((await auditCount(ev.id))?.n).toBe(0);
		expect((await call(path, { cookie: admin })).status).toBe(404);
	});

	it("sự kiện nháp: khách và member không đọc được ảnh; admin gỡ được ảnh", async () => {
		const admin = await seedUser("admin");
		const member = await seedUser("member");
		const ev = await seedEvent(0);
		const path = `/api/admin/events/${ev.id}/cover`;
		await call(path, {
			method: "PUT",
			cookie: admin,
			body: jpeg(500),
			type: "image/jpeg",
		});

		expect(
			(await call(`/api/events/${ev.slug}/cover`, { cookie: member })).status,
		).toBe(404);
		expect((await call(`/api/public/events/${ev.slug}/cover`)).status).toBe(
			404,
		);
		expect(
			(await call(`/api/events/${ev.slug}/cover`, { cookie: admin })).status,
		).toBe(200);

		const del = await call(`${path}/remove`, { method: "POST", cookie: admin });
		expect(del.status).toBe(200);
		expect(await del.json()).toEqual({ cover_version: null });
		expect((await call(path, { cookie: admin })).status).toBe(404);
		expect((await auditCount(ev.id))?.n).toBe(2);
	});
});
