import { decodeBase64Strict } from "@shared/env";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
	AES_GCM_IV_BYTES,
	bytesToBase64,
	constantTimeEqual,
	decrypt,
	encrypt,
	hmacAthleteId,
	randomId,
} from "../../src/auth/crypto";

function makeKeyB64(byteLen: number, seed = 1): string {
	const buf = Uint8Array.from(
		{ length: byteLen },
		(_, idx) => (seed * 31 + idx * 17) & 0xff,
	);
	return bytesToBase64(buf);
}

const KEY_A = makeKeyB64(32, 10);
const KEY_B = makeKeyB64(32, 99);

describe("src/auth/crypto — AES-256-GCM encrypt/decrypt (unit)", () => {
	afterEach(() => {
		vi.restoreAllMocks();
	});

	it("1) round-trips plaintext token and produces base64(12B iv || ciphertext || 16B tag)", async () => {
		const plain = "strava_access_token_9f8e7d6c5b4a3210";
		const encrypted = await encrypt(plain, KEY_A);

		expect(encrypted).not.toContain(plain);
		const rawBytes = decodeBase64Strict(encrypted);
		expect(rawBytes).not.toBeNull();
		expect(rawBytes?.byteLength).toBe(AES_GCM_IV_BYTES + plain.length + 16);

		const decrypted = await decrypt(encrypted, KEY_A);
		expect(decrypted).toBe(plain);
	});

	it("2) produces distinct ciphertexts (fresh random 12-byte IV) when encrypting the same plaintext twice", async () => {
		const plain = "same-refresh-token-value";
		const cipher1 = await encrypt(plain, KEY_A);
		const cipher2 = await encrypt(plain, KEY_A);

		expect(cipher1).not.toBe(cipher2);
		const iv1 = decodeBase64Strict(cipher1)?.subarray(0, AES_GCM_IV_BYTES);
		const iv2 = decodeBase64Strict(cipher2)?.subarray(0, AES_GCM_IV_BYTES);
		expect(iv1).not.toEqual(iv2);

		expect(await decrypt(cipher1, KEY_A)).toBe(plain);
		expect(await decrypt(cipher2, KEY_A)).toBe(plain);
	});

	it("3) rejects decryption with a different 32-byte key without leaking key or token", async () => {
		const plain = "SENSITIVE_TOKEN_DO_NOT_LEAK";
		const cipher = await encrypt(plain, KEY_A);

		let caughtError: Error | null = null;
		try {
			await decrypt(cipher, KEY_B);
		} catch (err) {
			caughtError = err as Error;
		}

		expect(caughtError).toBeInstanceOf(Error);
		expect(caughtError?.message).not.toContain(plain);
		expect(caughtError?.message).not.toContain(KEY_A);
		expect(caughtError?.message).not.toContain(KEY_B);
	});

	it.each([
		["IV first byte", 0],
		["ciphertext body byte", AES_GCM_IV_BYTES + 2],
		["GCM auth tag last byte", -1],
	])(
		"4) fails GCM authentication when 1 byte is flipped in %s",
		async (_part, targetOffset) => {
			const cipher = await encrypt("authenticated-strava-token", KEY_A);
			const bytes = decodeBase64Strict(cipher);
			expect(bytes).not.toBeNull();
			const mutated = new Uint8Array(bytes as Uint8Array);
			const index =
				targetOffset < 0 ? mutated.byteLength + targetOffset : targetOffset;
			mutated[index] = (mutated[index] ?? 0) ^ 0xff;

			const tamperedB64 = bytesToBase64(mutated);
			await expect(decrypt(tamperedB64, KEY_A)).rejects.toThrow(
				/decryption|authentication/i,
			);
		},
	);

	it.each([
		["empty string", ""],
		[
			"Vietnamese Unicode & emoji",
			"Nguyễn Văn Ánh — CLB Chạy Bộ Mùa Đông 🏃‍♂️🔥",
		],
		["large 40KB payload", "tok_".repeat(10_000)],
	])("5) round-trips %s losslessly", async (_label, plain) => {
		const cipher = await encrypt(plain, KEY_A);
		expect(await decrypt(cipher, KEY_A)).toBe(plain);
	});

	it.each([
		["empty key", ""],
		["16-byte AES-128 key", makeKeyB64(16)],
		["24-byte AES-192 key", makeKeyB64(24)],
		["31-byte short key", makeKeyB64(31)],
		["33-byte oversized key", makeKeyB64(33)],
		["malformed base64 key", "INVALID_KEY_SECRET_CANARY!!!"],
	])(
		"6) rejects invalid key (%s) in both encrypt and decrypt without leaking key",
		async (_label, badKey) => {
			const validCipher = await encrypt("hello", KEY_A);

			await expect(encrypt("hello", badKey)).rejects.toThrow(/32-byte base64/);
			await expect(decrypt(validCipher, badKey)).rejects.toThrow(
				/32-byte base64/,
			);

			try {
				await encrypt("hello", badKey);
			} catch (err) {
				if (badKey.length > 0) {
					expect((err as Error).message).not.toContain(badKey);
				}
			}
		},
	);

	it.each([
		["empty ciphertext", ""],
		["not valid base64", "not-base64-payload$$$"],
		["truncated 12-byte IV only (< 28 bytes)", makeKeyB64(12)],
		["truncated 27-byte payload (< 28 bytes)", makeKeyB64(27)],
	])(
		"rejects malformed or truncated ciphertext (%s)",
		async (_label, badPayload) => {
			await expect(decrypt(badPayload, KEY_A)).rejects.toThrow(
				/truncated|Invalid/i,
			);
		},
	);

	it("imports CryptoKey as non-extractable (extractable = false)", async () => {
		const importSpy = vi.spyOn(crypto.subtle, "importKey");
		const freshKey = makeKeyB64(32, 77);

		await encrypt("check-extractable", freshKey);

		expect(importSpy).toHaveBeenCalledOnce();
		expect(importSpy.mock.calls[0]?.[3]).toBe(false);
	});
});

describe("src/auth/crypto — randomId (unit)", () => {
	it("generates 32-byte unpadded base64url string (43 chars) by default", () => {
		const id = randomId();
		expect(id).toMatch(/^[A-Za-z0-9_-]{43}$/);
	});

	it("supports custom byte lengths and produces collision-free unique values", () => {
		expect(randomId(16)).toMatch(/^[A-Za-z0-9_-]{22}$/);
		expect(randomId(24)).toMatch(/^[A-Za-z0-9_-]{32}$/);

		const generated = new Set(Array.from({ length: 100 }, () => randomId(32)));
		expect(generated.size).toBe(100);
	});

	it.each([0, -8, 1.5, Number.NaN, 2048])(
		"rejects invalid byte count (%s)",
		(badBytes) => {
			expect(() => randomId(badBytes)).toThrow(RangeError);
		},
	);
});

describe("src/auth/crypto — constantTimeEqual (unit)", () => {
	it("returns true for identical ASCII, Unicode, and empty strings", async () => {
		expect(await constantTimeEqual("", "")).toBe(true);
		expect(
			await constantTimeEqual(
				"strava-verify-token-2026",
				"strava-verify-token-2026",
			),
		).toBe(true);
		expect(await constantTimeEqual("Đội Tia Chớp ⚡", "Đội Tia Chớp ⚡")).toBe(
			true,
		);
	});

	it.each([
		["same length, 1 char diff", "verify-token-aaa", "verify-token-aab"],
		["case difference", "VerifyToken", "verifytoken"],
		["prefix subset", "verify-token", "verify-token-extra"],
		["empty vs non-empty", "", "a"],
		["Unicode mismatch", "Chạy sáng", "Chạy tối"],
	])("returns false for %s", async (_label, a, b) => {
		expect(await constantTimeEqual(a, b)).toBe(false);
	});
});

describe("src/auth/crypto — hmacAthleteId (unit, docs/18 §8 ý 14)", () => {
	const KEY_A = "//////////////////////////////////////////8=";
	const KEY_B = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=";

	it("is deterministic per key, differs across keys and athletes, and never contains the raw id", async () => {
		const a1 = await hmacAthleteId(100341838, KEY_A);
		expect(a1).toMatch(/^[0-9a-f]{64}$/);
		expect(await hmacAthleteId(100341838, KEY_A)).toBe(a1);
		expect(await hmacAthleteId(100341838, KEY_B)).not.toBe(a1);
		expect(await hmacAthleteId(100341839, KEY_A)).not.toBe(a1);
		expect(a1).not.toContain("100341838");
	});

	it("rejects a key that is not 32-byte base64 with CONFIG_ERROR", async () => {
		await expect(hmacAthleteId(1, "short")).rejects.toMatchObject({
			code: "CONFIG_ERROR",
		});
	});
});
