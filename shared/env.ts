import { z } from "zod";

const BASE64_REGEX = /^[A-Za-z0-9+/]+={0,2}$/;
export const TOKEN_ENC_KEY_BYTES = 32;
export const OPS_TOKEN_MIN_LENGTH = 16;
export const OPS_TOKEN_MAX_LENGTH = 256;

/**
 * Kiểm tra `OPS_TOKEN` hợp lệ: 16..256 ký tự, không chứa khoảng trắng hay ký tự điều khiển ASCII/Unicode.
 */
export function isValidOpsToken(value: string): boolean {
	if (
		value.length < OPS_TOKEN_MIN_LENGTH ||
		value.length > OPS_TOKEN_MAX_LENGTH ||
		/\s/.test(value)
	) {
		return false;
	}
	for (let i = 0; i < value.length; i++) {
		const code = value.charCodeAt(i);
		if (code <= 0x20 || code === 0x7f) {
			return false;
		}
	}
	return true;
}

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

const positiveIntVarSchema = z
	.union([z.number(), z.string()])
	.transform((val, ctx) => {
		if (typeof val === "number") {
			if (!Number.isSafeInteger(val) || val <= 0) {
				ctx.addIssue({
					code: "custom",
					message: "Must be a positive integer",
				});
				return z.NEVER;
			}
			return val;
		}
		const trimmed = val.trim();
		if (!/^[1-9]\d*$/.test(trimmed)) {
			ctx.addIssue({
				code: "custom",
				message: "Must be a positive integer",
			});
			return z.NEVER;
		}
		const parsed = Number(trimmed);
		if (!Number.isSafeInteger(parsed) || parsed <= 0) {
			ctx.addIssue({
				code: "custom",
				message: "Must be a safe positive integer",
			});
			return z.NEVER;
		}
		return parsed;
	});

export const envSchema = z.object({
	// Secrets bắt buộc (docs/03 §Secrets, rule 02)
	STRAVA_CLIENT_ID: nonEmptySecret,
	STRAVA_CLIENT_SECRET: nonEmptySecret,
	STRAVA_VERIFY_TOKEN: nonEmptySecret,
	SESSION_SECRET: nonEmptySecret,
	TOKEN_ENC_KEY: tokenEncKeySchema,
	// Khoá HMAC athlete id để nối lại tài khoản đã ẩn danh sau revoke (docs/18 §8 ý 14)
	ATHLETE_HASH_KEY: tokenEncKeySchema,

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

	// Tuỳ chọn (T1.6 cờ Secure cookie; T1.8 admin ids; T2.8 Strava webhook subscription id)
	COOKIE_SECURE: z.enum(["true", "false"]).optional(),
	ADMIN_ATHLETE_IDS: z.string().optional(),
	STRAVA_SUBSCRIPTION_ID: positiveIntVarSchema.optional(),
	// Secret tuỳ chọn: khi có, webhook CHỈ nhận ở `/webhooks/strava/<secret>` (docs/18 §10 review S1).
	STRAVA_WEBHOOK_PATH_SECRET: z
		.string()
		.trim()
		.regex(/^[A-Za-z0-9_-]{24,128}$/, {
			error: "Must be 24-128 chars of [A-Za-z0-9_-]",
		})
		.optional(),
	// Secret vận hành bảo vệ `GET /api/ops/health` (T5.2, docs/03 §1, docs/07 §5.1).
	OPS_TOKEN: z
		.string()
		.trim()
		.min(OPS_TOKEN_MIN_LENGTH, {
			error: `Must be at least ${OPS_TOKEN_MIN_LENGTH} characters`,
		})
		.max(OPS_TOKEN_MAX_LENGTH, {
			error: `Must be at most ${OPS_TOKEN_MAX_LENGTH} characters`,
		})
		.refine(isValidOpsToken, {
			error: "Must not contain whitespace or control characters",
		})
		.optional(),
});

export type EnvConfig = z.infer<typeof envSchema>;
