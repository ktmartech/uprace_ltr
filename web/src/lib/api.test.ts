import { HttpResponse, http } from "msw";
import { describe, expect, it } from "vitest";
import { ApiError, fetchMe, giveConsent, logout } from "@/lib/api";
import { api, member, server } from "@/test/server";

describe("lib/api", () => {
	it("fetchMe returns null for guests (401) instead of throwing", async () => {
		await expect(fetchMe()).resolves.toBeNull();
	});

	it("fetchMe validates the response against the shared schema", async () => {
		api.me = { ...member };
		await expect(fetchMe()).resolves.toEqual(member);
	});

	it("fetchMe rejects responses that leak extra fields (strict schema)", async () => {
		server.use(
			http.get("*/api/me", () =>
				HttpResponse.json({ ...member, access_token: "leak" }),
			),
		);
		await expect(fetchMe()).rejects.toThrow();
	});

	it("maps the standard error envelope to ApiError with code and status", async () => {
		server.use(
			http.get("*/api/me", () =>
				HttpResponse.json(
					{
						error: { code: "FORBIDDEN", message: "User account is suspended" },
					},
					{ status: 403 },
				),
			),
		);
		const err = await fetchMe().catch((e: unknown) => e);
		expect(err).toBeInstanceOf(ApiError);
		expect(err).toMatchObject({
			status: 403,
			code: "FORBIDDEN",
			message: "User account is suspended",
		});
	});

	it("falls back to INTERNAL when the error body is not JSON", async () => {
		server.use(
			http.post(
				"*/api/me/consent",
				() => new HttpResponse("oops", { status: 502 }),
			),
		);
		const err = await giveConsent().catch((e: unknown) => e);
		expect(err).toMatchObject({ status: 502, code: "INTERNAL" });
	});

	it("logout resolves on 204", async () => {
		await expect(logout()).resolves.toBeUndefined();
	});
});
