import { z } from "zod";

const BASE64_REGEX = /^[A-Za-z0-9+/]+={0,2}$/;
export const TOKEN_ENC_KEY_BYTES = 32;

/**
 * Giải mã base64 chuẩn (canonical) sang Uint8Array bằng Web API thuần.
 * Trả `null` nếu sai định dạng, sai padding hoặc có bit dư không chuẩn.
 */
export function decodeBase64Strict(input: string): Uint8Array | null {
	const trimmed = input.trim();
	if (
		trimmed.length === 0 ||
		trimmed.length % 4 !== 0 ||
		!BASE64_REGEX.test(trimmed)
	) {
		return null;
	}

	try {
		const binary = atob(trimmed);
		if (btoa(binary) !== trimmed) {
			return null;
		}
		const bytes = new Uint8Array(binary.length);
		for (let i = 0; i < binary.length; i++) {
			bytes[i] = binary.charCodeAt(i);
		}
		return bytes;
	} catch {
		return null;
	}
}

function isValidIanaTimeZone(tz: string): boolean {
	try {
		Intl.DateTimeFormat(undefined, { timeZone: tz });
		return true;
	} catch {
		return false;
	}
}

function isValidHttpUrl(raw: string): boolean {
	try {
		const { protocol } = new URL(raw);
		return protocol === "http:" || protocol === "https:";
	} catch {
		return false;
	}
}

const nonEmptySecret = z
	.string({ error: "Required string" })
	.trim()
	.min(1, { error: "Must not be empty" });

export const tokenEncKeySchema = z
	.string({ error: "Required string" })
	.trim()
	.min(1, { error: "Must not be empty" })
	.refine(
		(val) => {
			const decoded = decodeBase64Strict(val);
			return decoded !== null && decoded.byteLength === TOKEN_ENC_KEY_BYTES;
		},
		{
			error: "Must be valid base64 encoding exactly 32 bytes",
		},
	);

export const envSchema = z.object({
	// Secrets bắt buộc (docs/03 §Secrets, rule 02)
	STRAVA_CLIENT_ID: nonEmptySecret,
	STRAVA_CLIENT_SECRET: nonEmptySecret,
	STRAVA_VERIFY_TOKEN: nonEmptySecret,
	SESSION_SECRET: nonEmptySecret,
	TOKEN_ENC_KEY: tokenEncKeySchema,

	// Vars cấu hình (wrangler.jsonc)
	APP_URL: z
		.string({ error: "Required URL" })
		.trim()
		.min(1, { error: "Must not be empty" })
		.refine(isValidHttpUrl, { error: "Must be a valid http or https URL" }),
	DEFAULT_TZ: z
		.string({ error: "Required timezone" })
		.trim()
		.min(1, { error: "Must not be empty" })
		.refine(isValidIanaTimeZone, { error: "Must be a valid IANA timezone" }),

	// Tuỳ chọn (T1.6 cờ Secure cookie cho localhost HTTP; T1.8 khởi tạo admin theo athlete id)
	COOKIE_SECURE: z.enum(["true", "false"]).optional(),
	ADMIN_ATHLETE_IDS: z.string().optional(),
});

export type EnvConfig = z.infer<typeof envSchema>;
