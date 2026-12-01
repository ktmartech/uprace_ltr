import {
	decodeBase64Strict,
	type EnvConfig,
	envSchema,
	TOKEN_ENC_KEY_BYTES,
} from "@shared/env";
import { describe, expect, expectTypeOf, it } from "vitest";

const VALID_32B_KEY = btoa(String.fromCharCode(...new Uint8Array(32).fill(7)));
const KEY_16B = btoa(String.fromCharCode(...new Uint8Array(16).fill(1)));
const KEY_31B = btoa(String.fromCharCode(...new Uint8Array(31).fill(2)));
const KEY_33B = btoa(String.fromCharCode(...new Uint8Array(33).fill(3)));

function createValidEnvInput(
	overrides: Record<string, unknown> = {},
): Record<string, unknown> {
	return {
		STRAVA_CLIENT_ID: "12345",
		STRAVA_CLIENT_SECRET: "strava-secret-xyz",
		STRAVA_VERIFY_TOKEN: "verify-token-xyz",
		SESSION_SECRET: "session-secret-xyz",
		TOKEN_ENC_KEY: VALID_32B_KEY,
		APP_URL: "https://race.tenclb.vn",
		DEFAULT_TZ: "Asia/Ho_Chi_Minh",
		...overrides,
	};
}

describe("decodeBase64Strict (unit)", () => {
	it("decodes canonical 32-byte base64 into 32-byte Uint8Array", () => {
		const decoded = decodeBase64Strict(VALID_32B_KEY);
		expect(decoded).toBeInstanceOf(Uint8Array);
		expect(decoded?.byteLength).toBe(TOKEN_ENC_KEY_BYTES);
		expect(decoded?.[0]).toBe(7);
	});

	it.each([
		["empty string", ""],
		["whitespace only", "   "],
		["unpadded length not divisible by 4", "AAAA==="],
		[
			"invalid characters (base64url)",
			"AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA-_",
		],
		[
			"non-canonical dirty trailing bits",
			"AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAB=",
		],
	])("returns null for %s", (_label, raw) => {
		expect(decodeBase64Strict(raw)).toBeNull();
	});
});

describe("envSchema (unit)", () => {
	it("accepts complete valid configuration and infers EnvConfig", () => {
		const parsed = envSchema.parse(
			createValidEnvInput({
				APP_URL: "http://localhost:8787",
				ADMIN_ATHLETE_IDS: "1001,1002",
			}),
		);

		expect(parsed.APP_URL).toBe("http://localhost:8787");
		expect(parsed.ADMIN_ATHLETE_IDS).toBe("1001,1002");
		expectTypeOf(parsed).toEqualTypeOf<EnvConfig>();
	});

	it.each([
		"STRAVA_CLIENT_ID",
		"STRAVA_CLIENT_SECRET",
		"STRAVA_VERIFY_TOKEN",
		"SESSION_SECRET",
		"TOKEN_ENC_KEY",
	])("rejects missing secret %s", (key) => {
		const input = createValidEnvInput();
		delete input[key];

		const result = envSchema.safeParse(input);
		expect(result.success).toBe(false);
		if (!result.success) {
			expect(result.error.issues.map((i) => i.path[0])).toContain(key);
		}
	});

	it.each([
		"STRAVA_CLIENT_ID",
		"STRAVA_CLIENT_SECRET",
		"STRAVA_VERIFY_TOKEN",
		"SESSION_SECRET",
		"TOKEN_ENC_KEY",
	])("rejects whitespace-only secret %s", (key) => {
		const result = envSchema.safeParse(createValidEnvInput({ [key]: "   " }));
		expect(result.success).toBe(false);
	});

	it.each([
		["16 bytes", KEY_16B],
		["31 bytes", KEY_31B],
		["33 bytes", KEY_33B],
		["64-char hex instead of base64", "0".repeat(64)],
		["malformed base64", "not-valid-base64!!!"],
	])(
		"rejects TOKEN_ENC_KEY with invalid key (%s) without leaking value",
		(_label, badKey) => {
			const result = envSchema.safeParse(
				createValidEnvInput({ TOKEN_ENC_KEY: badKey }),
			);

			expect(result.success).toBe(false);
			if (!result.success) {
				const serialized = JSON.stringify(result.error.issues);
				expect(serialized).not.toContain(badKey);
			}
		},
	);

	it("rejects invalid APP_URL and invalid IANA DEFAULT_TZ", () => {
		const badUrl = envSchema.safeParse(
			createValidEnvInput({ APP_URL: "not-a-url" }),
		);
		expect(badUrl.success).toBe(false);

		const badTz = envSchema.safeParse(
			createValidEnvInput({ DEFAULT_TZ: "Mars/Olympus_Mons" }),
		);
		expect(badTz.success).toBe(false);
	});
});
