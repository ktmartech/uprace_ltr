import { type EnvConfig, envSchema } from "@shared/env";
import type { MiddlewareHandler } from "hono";

export interface Env extends Omit<EnvConfig, "STRAVA_SUBSCRIPTION_ID"> {
	DB: D1Database;
	ASSETS?: Fetcher;
	LEADERBOARD?: DurableObjectNamespace;
	/** Trong `wrangler.jsonc` / `.dev.vars` có thể truyền số hoặc chuỗi số nguyên dương; đọc qua `validateEnvOnce` để nhận `number | undefined`. */
	STRAVA_SUBSCRIPTION_ID?: number | string;
}

interface EnvSnapshot {
	readonly ref: Partial<Env>;
	readonly STRAVA_CLIENT_ID: unknown;
	readonly STRAVA_CLIENT_SECRET: unknown;
	readonly STRAVA_VERIFY_TOKEN: unknown;
	readonly SESSION_SECRET: unknown;
	readonly TOKEN_ENC_KEY: unknown;
	readonly ATHLETE_HASH_KEY: unknown;
	readonly APP_URL: unknown;
	readonly DEFAULT_TZ: unknown;
	readonly COOKIE_SECURE: unknown;
	readonly ADMIN_ATHLETE_IDS: unknown;
	readonly STRAVA_SUBSCRIPTION_ID: unknown;
	readonly STRAVA_WEBHOOK_PATH_SECRET: unknown;
	readonly OPS_TOKEN: unknown;
	readonly DB: unknown;
	readonly config: EnvConfig;
}

let isolateCache: EnvSnapshot | null = null;

function isSameEnvSnapshot(
	snapshot: EnvSnapshot,
	raw: Record<string, unknown>,
): boolean {
	return (
		snapshot.STRAVA_CLIENT_ID === raw.STRAVA_CLIENT_ID &&
		snapshot.STRAVA_CLIENT_SECRET === raw.STRAVA_CLIENT_SECRET &&
		snapshot.STRAVA_VERIFY_TOKEN === raw.STRAVA_VERIFY_TOKEN &&
		snapshot.SESSION_SECRET === raw.SESSION_SECRET &&
		snapshot.TOKEN_ENC_KEY === raw.TOKEN_ENC_KEY &&
		snapshot.ATHLETE_HASH_KEY === raw.ATHLETE_HASH_KEY &&
		snapshot.APP_URL === raw.APP_URL &&
		snapshot.DEFAULT_TZ === raw.DEFAULT_TZ &&
		snapshot.COOKIE_SECURE === raw.COOKIE_SECURE &&
		snapshot.ADMIN_ATHLETE_IDS === raw.ADMIN_ATHLETE_IDS &&
		snapshot.STRAVA_SUBSCRIPTION_ID === raw.STRAVA_SUBSCRIPTION_ID &&
		snapshot.STRAVA_WEBHOOK_PATH_SECRET === raw.STRAVA_WEBHOOK_PATH_SECRET &&
		snapshot.OPS_TOKEN === raw.OPS_TOKEN &&
		snapshot.DB === raw.DB
	);
}

function isD1Binding(value: unknown): value is D1Database {
	return (
		typeof value === "object" &&
		value !== null &&
		"prepare" in value &&
		typeof (value as D1Database).prepare === "function"
	);
}

export interface EnvValidationFailure {
	ok: false;
	invalidKeys: string[];
}

export interface EnvValidationSuccess {
	ok: true;
	config: EnvConfig;
}

export type EnvValidationResult = EnvValidationSuccess | EnvValidationFailure;

/**
 * Kiểm tra `env` một lần mỗi isolate (cache theo snapshot tham chiếu).
 * Chỉ trả danh sách tên khoá lỗi — tuyệt đối không bao giờ lộ giá trị secret.
 */
export function validateEnvOnce(rawEnv: unknown): EnvValidationResult {
	if (typeof rawEnv !== "object" || rawEnv === null) {
		return { ok: false, invalidKeys: ["env"] };
	}

	const record = rawEnv as Record<string, unknown>;
	if (isolateCache !== null && isSameEnvSnapshot(isolateCache, record)) {
		return { ok: true, config: isolateCache.config };
	}

	const invalidKeys = new Set<string>();
	if (!isD1Binding(record.DB)) {
		invalidKeys.add("DB");
	}

	const parsed = envSchema.safeParse(record);
	if (!parsed.success) {
		for (const issue of parsed.error.issues) {
			const key = issue.path[0];
			invalidKeys.add(typeof key === "string" ? key : "env");
		}
	}

	if (invalidKeys.size > 0 || !parsed.success) {
		return {
			ok: false,
			invalidKeys: Array.from(invalidKeys).sort(),
		};
	}

	isolateCache = {
		ref: record as Partial<Env>,
		STRAVA_CLIENT_ID: record.STRAVA_CLIENT_ID,
		STRAVA_CLIENT_SECRET: record.STRAVA_CLIENT_SECRET,
		STRAVA_VERIFY_TOKEN: record.STRAVA_VERIFY_TOKEN,
		SESSION_SECRET: record.SESSION_SECRET,
		TOKEN_ENC_KEY: record.TOKEN_ENC_KEY,
		ATHLETE_HASH_KEY: record.ATHLETE_HASH_KEY,
		APP_URL: record.APP_URL,
		DEFAULT_TZ: record.DEFAULT_TZ,
		COOKIE_SECURE: record.COOKIE_SECURE,
		ADMIN_ATHLETE_IDS: record.ADMIN_ATHLETE_IDS,
		STRAVA_SUBSCRIPTION_ID: record.STRAVA_SUBSCRIPTION_ID,
		STRAVA_WEBHOOK_PATH_SECRET: record.STRAVA_WEBHOOK_PATH_SECRET,
		OPS_TOKEN: record.OPS_TOKEN,
		DB: record.DB,
		config: parsed.data,
	};

	return { ok: true, config: parsed.data };
}

/** Chỉ dùng trong unit test để reset bộ nhớ đệm isolate. */
export function resetEnvValidationCacheForTests(): void {
	isolateCache = null;
}

export const envConfigMiddleware: MiddlewareHandler<{
	Bindings: Env;
}> = async (c, next) => {
	const check = validateEnvOnce(c.env);
	if (!check.ok) {
		const keysLabel = check.invalidKeys.join(", ");
		console.error(`[CONFIG_ERROR] Invalid or missing bindings: ${keysLabel}`);
		return c.json(
			{
				error: {
					code: "CONFIG_ERROR",
					message: `Invalid or missing server configuration: ${keysLabel}`,
				},
			},
			500,
		);
	}

	await next();
};
