import { z } from "zod";

export const EVENT_SLUG_NAME_MAX_LEN = 40;
export const EVENT_SLUG_SUFFIX_LEN = 9;
export const EVENT_SLUG_MAX_LEN = 50;
export const DEFAULT_EMPTY_EVENT_SLUG_BASE = "su-kien";

const SLUG_ALPHABET = "abcdefghijklmnopqrstuvwxyz0123456789";
// 252 = 36 * 7 -> loại bỏ modulo bias khi lấy byte ngẫu nhiên từ [0..255].
const SLUG_UNBIASED_MAX_BYTE = 252;

const EVENT_SLUG_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;

export const eventSlugSchema = z
	.string({ error: "Event slug must be a string" })
	.min(1, { error: "Event slug must not be empty" })
	.max(EVENT_SLUG_MAX_LEN, {
		error: `Event slug must be at most ${EVENT_SLUG_MAX_LEN} characters`,
	})
	.regex(EVENT_SLUG_RE, {
		error: "Event slug must match ^[a-z0-9]+(-[a-z0-9]+)*$",
	});

/**
 * Chuẩn hoá tên sự kiện sang phần gốc slug (docs/20 §8.6):
 * NFD bỏ dấu, `đ/Đ -> d`, chữ thường, ký tự ngoài `[a-z0-9]` thành `-`,
 * gộp & cắt `-` thừa, tối đa 40 ký tự; rỗng -> `"su-kien"`.
 */
export function slugifyEventName(name: string): string {
	const cleaned = name
		.replace(/[đĐ]/g, "d")
		.normalize("NFD")
		.replace(/[\u0300-\u036f]/g, "")
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-+|-+$/g, "");

	const truncated = cleaned
		.slice(0, EVENT_SLUG_NAME_MAX_LEN)
		.replace(/-+$/g, "");

	return truncated.length > 0 ? truncated : DEFAULT_EMPTY_EVENT_SLUG_BASE;
}

export type RandomBytesSource = (buffer: Uint8Array<ArrayBuffer>) => unknown;

function defaultRandomBytes(buffer: Uint8Array<ArrayBuffer>): void {
	crypto.getRandomValues(buffer);
}

function generateRandomSlugCode(
	length: number,
	randomBytes: RandomBytesSource,
): string {
	const chars: string[] = [];
	const buf = new Uint8Array(Math.max(length * 2, 18));

	while (chars.length < length) {
		randomBytes(buf);
		for (let i = 0; i < buf.length && chars.length < length; i++) {
			const byte = buf[i];
			if (byte !== undefined && byte < SLUG_UNBIASED_MAX_BYTE) {
				const ch = SLUG_ALPHABET[byte % SLUG_ALPHABET.length];
				if (ch) {
					chars.push(ch);
				}
			}
		}
	}

	return chars.join("");
}

/**
 * Sinh slug sự kiện duy nhất = `<slugifyEventName(name)>-<9 ký tự [a-z0-9]>` (docs/20 §8.6).
 * Tổng độ dài tối đa: 40 + 1 + 9 = 50 ký tự.
 */
export function generateEventSlug(
	name: string,
	randomBytes: RandomBytesSource = defaultRandomBytes,
): string {
	const base = slugifyEventName(name);
	const suffix = generateRandomSlugCode(EVENT_SLUG_SUFFIX_LEN, randomBytes);
	return `${base}-${suffix}`;
}
