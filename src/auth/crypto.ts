import { decodeBase64Strict, TOKEN_ENC_KEY_BYTES } from "@shared/env";
import { AppError } from "@shared/errors";

export const AES_GCM_IV_BYTES = 12;
export const AES_GCM_TAG_BITS = 128;
const AES_GCM_TAG_BYTES = AES_GCM_TAG_BITS / 8;
const MIN_ENCRYPTED_PAYLOAD_BYTES = AES_GCM_IV_BYTES + AES_GCM_TAG_BYTES;
const MAX_RANDOM_ID_BYTES = 1024;

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

let cachedKeyB64: string | null = null;
let cachedCryptoKey: CryptoKey | null = null;

export function bytesToBase64(bytes: Uint8Array): string {
	let binary = "";
	const chunkSize = 0x8000;
	for (let offset = 0; offset < bytes.length; offset += chunkSize) {
		const slice = bytes.subarray(offset, offset + chunkSize);
		for (const byte of slice) {
			binary += String.fromCharCode(byte);
		}
	}
	return btoa(binary);
}

export function bytesToBase64Url(bytes: Uint8Array): string {
	return bytesToBase64(bytes)
		.replace(/\+/g, "-")
		.replace(/\//g, "_")
		.replace(/=+$/g, "");
}

async function importAesGcmKey(keyB64: string): Promise<CryptoKey> {
	const trimmed = keyB64.trim();
	if (cachedKeyB64 === trimmed && cachedCryptoKey !== null) {
		return cachedCryptoKey;
	}

	const keyBytes = decodeBase64Strict(trimmed);
	if (keyBytes === null || keyBytes.byteLength !== TOKEN_ENC_KEY_BYTES) {
		throw new AppError(
			"CONFIG_ERROR",
			500,
			"Invalid encryption key: expected 32-byte base64 TOKEN_ENC_KEY",
		);
	}

	const keyBuffer = keyBytes.buffer.slice(
		keyBytes.byteOffset,
		keyBytes.byteOffset + keyBytes.byteLength,
	) as ArrayBuffer;

	const cryptoKey = await crypto.subtle.importKey(
		"raw",
		keyBuffer,
		{ name: "AES-GCM", length: 256 },
		false,
		["encrypt", "decrypt"],
	);

	cachedKeyB64 = trimmed;
	cachedCryptoKey = cryptoKey;
	return cryptoKey;
}

/**
 * Mã hoá chuỗi bằng AES-256-GCM (Web Crypto thuần).
 * Mỗi lần gọi sinh IV 12 byte ngẫu nhiên mới, trả `base64(iv || ciphertext_and_tag)`.
 */
export async function encrypt(plain: string, keyB64: string): Promise<string> {
	const key = await importAesGcmKey(keyB64);
	const iv = crypto.getRandomValues(new Uint8Array(AES_GCM_IV_BYTES));
	const plainBytes = textEncoder.encode(plain);

	const encryptedBuffer = await crypto.subtle.encrypt(
		{ name: "AES-GCM", iv, tagLength: AES_GCM_TAG_BITS },
		key,
		plainBytes,
	);

	const cipherBytes = new Uint8Array(encryptedBuffer);
	const combined = new Uint8Array(iv.byteLength + cipherBytes.byteLength);
	combined.set(iv, 0);
	combined.set(cipherBytes, iv.byteLength);

	return bytesToBase64(combined);
}

/**
 * Giải mã chuỗi `base64(iv || ciphertext_and_tag)` đã mã hoá bởi `encrypt`.
 * Ném lỗi nếu khoá sai, dữ liệu ngắn hơn 28 byte, sai base64 hoặc thẻ xác thực GCM không khớp.
 */
export async function decrypt(
	payloadB64: string,
	keyB64: string,
): Promise<string> {
	const key = await importAesGcmKey(keyB64);
	const raw = decodeBase64Strict(payloadB64);
	if (raw === null || raw.byteLength < MIN_ENCRYPTED_PAYLOAD_BYTES) {
		throw new Error("Invalid or truncated encrypted token payload");
	}

	const iv = raw.subarray(0, AES_GCM_IV_BYTES);
	const ciphertextWithTag = raw.subarray(AES_GCM_IV_BYTES);

	try {
		const decryptedBuffer = await crypto.subtle.decrypt(
			{ name: "AES-GCM", iv, tagLength: AES_GCM_TAG_BITS },
			key,
			ciphertextWithTag,
		);
		return textDecoder.decode(decryptedBuffer);
	} catch {
		throw new Error("Token decryption or authentication failed");
	}
}

/**
 * Sinh chuỗi định danh ngẫu nhiên dạng `base64url` không padding (dùng cho session `sid` và OAuth `state`).
 */
export function randomId(bytes = 32): string {
	if (!Number.isInteger(bytes) || bytes <= 0 || bytes > MAX_RANDOM_ID_BYTES) {
		throw new RangeError(
			`randomId(bytes) expects an integer in 1..${MAX_RANDOM_ID_BYTES}`,
		);
	}

	const randomBytes = crypto.getRandomValues(new Uint8Array(bytes));
	return bytesToBase64Url(randomBytes);
}

/**
 * So sánh hai chuỗi theo thời gian hằng (constant-time) bằng Web Crypto SHA-256 + phép XOR 32 byte cố định.
 * Không rò rỉ độ dài chuỗi đích qua thời gian phản hồi.
 */
export async function constantTimeEqual(
	a: string,
	b: string,
): Promise<boolean> {
	const bytesA = textEncoder.encode(a);
	const bytesB = textEncoder.encode(b);
	const [digestA, digestB] = await Promise.all([
		crypto.subtle.digest("SHA-256", bytesA),
		crypto.subtle.digest("SHA-256", bytesB),
	]);
	const viewA = new Uint8Array(digestA);
	const viewB = new Uint8Array(digestB);

	let diff = bytesA.byteLength ^ bytesB.byteLength;
	for (let i = 0; i < viewA.byteLength; i++) {
		diff |= (viewA[i] ?? 0) ^ (viewB[i] ?? 0);
	}
	return diff === 0;
}

/**
 * HMAC-SHA256 của Strava athlete id bằng `ATHLETE_HASH_KEY` (32 byte base64), trả hex.
 * Dùng để nối lại đúng `users.id` khi VĐV đã huỷ kết nối (đã ẩn danh) đăng nhập lại,
 * mà không phải giữ athlete id gốc sau khi revoke (Strava API Policy §7.4, docs/18 §8 ý 14).
 */
export async function hmacAthleteId(
	athleteId: number,
	keyB64: string,
): Promise<string> {
	const keyBytes = decodeBase64Strict(keyB64.trim());
	if (keyBytes === null || keyBytes.byteLength !== TOKEN_ENC_KEY_BYTES) {
		throw new AppError(
			"CONFIG_ERROR",
			500,
			"Invalid ATHLETE_HASH_KEY: expected 32-byte base64",
		);
	}
	const keyBuffer = keyBytes.buffer.slice(
		keyBytes.byteOffset,
		keyBytes.byteOffset + keyBytes.byteLength,
	) as ArrayBuffer;
	const key = await crypto.subtle.importKey(
		"raw",
		keyBuffer,
		{ name: "HMAC", hash: "SHA-256" },
		false,
		["sign"],
	);
	const mac = new Uint8Array(
		await crypto.subtle.sign(
			"HMAC",
			key,
			textEncoder.encode(`strava-athlete:${athleteId}`),
		),
	);
	let hex = "";
	for (const byte of mac) hex += byte.toString(16).padStart(2, "0");
	return hex;
}
