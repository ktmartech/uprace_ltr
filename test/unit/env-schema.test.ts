import {
	decodeBase64Strict,
	type EnvConfig,
	envSchema,
	OPS_TOKEN_MAX_LENGTH,
	OPS_TOKEN_MIN_LENGTH,
	TOKEN_ENC_KEY_BYTES,
	tokenEncKeySchema,
} from "@shared/env";
import * as sharedBarrel from "@shared/index";
import { describe, expect, expectTypeOf, it } from "vitest";

function encodeBytes(bytes: Uint8Array): string {
	let binary = "";
	for (const b of bytes) {
		binary += String.fromCharCode(b);
	}
	return btoa(binary);
}

const VALID_32B_KEY = encodeBytes(new Uint8Array(32).fill(7));
const HIGH_BIT_32B_KEY = encodeBytes(
	Uint8Array.from({ length: 32 }, (_, i) => (255 - i * 7) & 0xff),
);
const KEY_16B = encodeBytes(new Uint8Array(16).fill(1));
const KEY_31B = encodeBytes(new Uint8Array(31).fill(2));
const KEY_33B = encodeBytes(new Uint8Array(33).fill(3));

function createValidEnvInput(
	overrides: Record<string, unknown> = {},
): Record<string, unknown> {
	return {
		STRAVA_CLIENT_ID: "12345",
		STRAVA_CLIENT_SECRET: "strava-secret-xyz",
		STRAVA_VERIFY_TOKEN: "verify-token-xyz",
		SESSION_SECRET: "session-secret-xyz",
		TOKEN_ENC_KEY: VALID_32B_KEY,
		ATHLETE_HASH_KEY: VALID_32B_KEY,
		APP_URL: "https://race.tenclb.vn",
		DEFAULT_TZ: "Asia/Ho_Chi_Minh",
		...overrides,
	};
}

describe("decodeBase64Strict (unit)", () => {
	it("decodes canonical 32-byte base64 (including + and / chars) into exact Uint8Array", () => {
		const decoded = decodeBase64Strict(HIGH_BIT_32B_KEY);
		expect(decoded).toBeInstanceOf(Uint8Array);
		expect(decoded?.byteLength).toBe(TOKEN_ENC_KEY_BYTES);
		expect(decoded?.[0]).toBe(255);
		expect(decoded?.[1]).toBe(248);
	});

	it("trims surrounding whitespace before decoding", () => {
		const decoded = decodeBase64Strict(`  ${VALID_32B_KEY}\n`);
		expect(decoded?.byteLength).toBe(TOKEN_ENC_KEY_BYTES);
	});

	it.each([
		["empty string", ""],
		["whitespace only", "   "],
		["length not divisible by 4", "abc"],
		["excessive '=' padding", "AAAA==="],
		["padding in middle", "AA==AAAA"],
		[
			"invalid characters (base64url '-' and '_')",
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

describe("tokenEncKeySchema (unit)", () => {
	it("accepts all-zero, all-0xff, and high-entropy 32-byte base64 keys", () => {
		const allZero = encodeBytes(new Uint8Array(32).fill(0));
		const allOnes = encodeBytes(new Uint8Array(32).fill(0xff));

		expect(tokenEncKeySchema.parse(allZero)).toBe(allZero);
		expect(tokenEncKeySchema.parse(allOnes)).toBe(allOnes);
		expect(tokenEncKeySchema.parse(` ${HIGH_BIT_32B_KEY} `)).toBe(
			HIGH_BIT_32B_KEY,
		);
	});

	it.each([
		["undefined", undefined],
		["null", null],
		["number", 12345],
		["object", {}],
		["empty string", ""],
		["16-byte key", KEY_16B],
		["31-byte key", KEY_31B],
		["33-byte key", KEY_33B],
	])("rejects invalid tokenEncKey input (%s)", (_label, input) => {
		expect(tokenEncKeySchema.safeParse(input).success).toBe(false);
	});
});

describe("envSchema (unit)", () => {
	it("accepts complete valid configuration, trims strings, strips unknown bindings, and infers EnvConfig", () => {
		const parsed = envSchema.parse(
			createValidEnvInput({
				STRAVA_CLIENT_ID: "  12345  ",
				APP_URL: "  http://localhost:8787  ",
				DEFAULT_TZ: "  Asia/Ho_Chi_Minh  ",
				ADMIN_ATHLETE_IDS: "1001,1002",
				EXTRA_RUNTIME_BINDING: { internal: true },
			}),
		);

		expect(parsed).toEqual({
			STRAVA_CLIENT_ID: "12345",
			STRAVA_CLIENT_SECRET: "strava-secret-xyz",
			STRAVA_VERIFY_TOKEN: "verify-token-xyz",
			SESSION_SECRET: "session-secret-xyz",
			TOKEN_ENC_KEY: VALID_32B_KEY,
			ATHLETE_HASH_KEY: VALID_32B_KEY,
			APP_URL: "http://localhost:8787",
			DEFAULT_TZ: "Asia/Ho_Chi_Minh",
			ADMIN_ATHLETE_IDS: "1001,1002",
		});
		expect("EXTRA_RUNTIME_BINDING" in parsed).toBe(false);
		expectTypeOf(parsed).toEqualTypeOf<EnvConfig>();
	});

	it("allows omitting optional ADMIN_ATHLETE_IDS but rejects non-string value", () => {
		const withoutAdmins = envSchema.parse(createValidEnvInput());
		expect(withoutAdmins.ADMIN_ATHLETE_IDS).toBeUndefined();

		const invalidAdmins = envSchema.safeParse(
			createValidEnvInput({ ADMIN_ATHLETE_IDS: 99999 }),
		);
		expect(invalidAdmins.success).toBe(false);
	});

	it("accepts optional positive integer STRAVA_SUBSCRIPTION_ID (number or canonical numeric string)", () => {
		const omitted = envSchema.parse(createValidEnvInput());
		expect(omitted.STRAVA_SUBSCRIPTION_ID).toBeUndefined();

		const fromNumber = envSchema.parse(
			createValidEnvInput({ STRAVA_SUBSCRIPTION_ID: 120475 }),
		);
		expect(fromNumber.STRAVA_SUBSCRIPTION_ID).toBe(120475);

		const fromString = envSchema.parse(
			createValidEnvInput({ STRAVA_SUBSCRIPTION_ID: "  120475  " }),
		);
		expect(fromString.STRAVA_SUBSCRIPTION_ID).toBe(120475);
	});

	it.each([
		["zero number", 0],
		["negative number", -12],
		["float number", 12.5],
		["unsafe integer", Number.MAX_SAFE_INTEGER + 1],
		["empty string", ""],
		["zero string", "0"],
		["leading zero string", "0120475"],
		["alphanumeric string", "120475abc"],
	])("rejects invalid STRAVA_SUBSCRIPTION_ID (%s)", (_label, badValue) => {
		const result = envSchema.safeParse(
			createValidEnvInput({ STRAVA_SUBSCRIPTION_ID: badValue }),
		);
		expect(result.success).toBe(false);
		if (!result.success) {
			expect(result.error.issues.map((i) => i.path[0])).toContain(
				"STRAVA_SUBSCRIPTION_ID",
			);
		}
	});

	it.each([
		"STRAVA_CLIENT_ID",
		"STRAVA_CLIENT_SECRET",
		"STRAVA_VERIFY_TOKEN",
		"SESSION_SECRET",
		"TOKEN_ENC_KEY",
		"ATHLETE_HASH_KEY",
		"APP_URL",
		"DEFAULT_TZ",
	])("rejects missing required field %s", (key) => {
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
		"ATHLETE_HASH_KEY",
		"APP_URL",
		"DEFAULT_TZ",
	])("rejects whitespace-only value for %s", (key) => {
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
		"rejects TOKEN_ENC_KEY (%s) without leaking secret value in ZodError",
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

	it.each([
		["plain text", "not-a-url"],
		["ftp scheme", "ftp://race.tenclb.vn"],
		["javascript scheme", "javascript:alert(1)"],
	])("rejects unsafe or invalid APP_URL (%s)", (_label, badUrl) => {
		const result = envSchema.safeParse(
			createValidEnvInput({ APP_URL: badUrl }),
		);
		expect(result.success).toBe(false);
	});

	it.each(["UTC", "Asia/Ho_Chi_Minh", "Asia/Bangkok"])(
		"accepts valid IANA DEFAULT_TZ (%s)",
		(tz) => {
			const result = envSchema.safeParse(
				createValidEnvInput({ DEFAULT_TZ: tz }),
			);
			expect(result.success).toBe(true);
		},
	);

	it.each(["Mars/Olympus_Mons", "UTC+25", "Invalid_Zone"])(
		"rejects invalid IANA DEFAULT_TZ (%s)",
		(badTz) => {
			const result = envSchema.safeParse(
				createValidEnvInput({ DEFAULT_TZ: badTz }),
			);
			expect(result.success).toBe(false);
		},
	);

	it("accepts optional OPS_TOKEN (16..256 trimmed chars) and allows omitting it (T5.2)", () => {
		const omitted = envSchema.parse(createValidEnvInput());
		expect(omitted.OPS_TOKEN).toBeUndefined();

		const minToken = "test-ops-token16";
		expect(minToken).toHaveLength(OPS_TOKEN_MIN_LENGTH);
		const parsedMin = envSchema.parse(
			createValidEnvInput({ OPS_TOKEN: `  ${minToken}  ` }),
		);
		expect(parsedMin.OPS_TOKEN).toBe(minToken);

		const maxToken = `test-ops-${"x".repeat(OPS_TOKEN_MAX_LENGTH - 9)}`;
		expect(maxToken).toHaveLength(OPS_TOKEN_MAX_LENGTH);
		const parsedMax = envSchema.parse(
			createValidEnvInput({ OPS_TOKEN: maxToken }),
		);
		expect(parsedMax.OPS_TOKEN).toBe(maxToken);
	});

	it.each([
		["empty string", ""],
		["whitespace only", "     "],
		["15 chars (too short)", "test-ops-short1"],
		["257 chars (too long)", `test-ops-${"x".repeat(249)}`],
		["internal space", "test-ops token-with-space"],
		["internal newline", "test-ops\ntoken-with-lf"],
		["control char NUL", "test-ops\0token-with-nul"],
		["number", 1234567890123456],
	])(
		"rejects invalid OPS_TOKEN (%s) without leaking value in ZodError (T5.2)",
		(_label, badToken) => {
			const result = envSchema.safeParse(
				createValidEnvInput({ OPS_TOKEN: badToken }),
			);
			expect(result.success).toBe(false);
			if (!result.success) {
				expect(result.error.issues.map((i) => i.path[0])).toContain(
					"OPS_TOKEN",
				);
				if (typeof badToken === "string" && badToken.trim().length > 0) {
					expect(JSON.stringify(result.error.issues)).not.toContain(badToken);
				}
			}
		},
	);

	it("re-exports env utilities from @shared/index barrel", () => {
		expect(sharedBarrel.envSchema).toBe(envSchema);
		expect(sharedBarrel.tokenEncKeySchema).toBe(tokenEncKeySchema);
		expect(sharedBarrel.decodeBase64Strict).toBe(decodeBase64Strict);
		expect(sharedBarrel.TOKEN_ENC_KEY_BYTES).toBe(32);
		expect(sharedBarrel.OPS_TOKEN_MIN_LENGTH).toBe(16);
		expect(sharedBarrel.OPS_TOKEN_MAX_LENGTH).toBe(256);
	});
});
