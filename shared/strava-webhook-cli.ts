import { z } from "zod";
import { AppError, formatZodErrorMessage } from "./errors.ts";
import { WEBHOOK_PATH_SECRET_RE } from "./webhooks.ts";

export const STRAVA_PUSH_SUBSCRIPTIONS_URL =
	"https://www.strava.com/api/v3/push_subscriptions";
export const PROD_STRAVA_APP_ID = "302438";
export const PROD_WEBHOOK_CALLBACK_URL =
	"https://ltr.uprace.workers.dev/webhooks/strava";

/** Bỏ đoạn secret `/webhooks/strava/<secret>` để so sánh URL gốc (prod hay dev). */
export function stripWebhookPathSecret(url: string): string {
	return url.replace(/(\/webhooks\/strava)\/[^/?#]+$/, "$1");
}

/** Trích `origin` HTTPS của `vars.APP_URL` từ `wrangler.jsonc` (hỗ trợ cả `workers.dev` lẫn tên miền riêng T5.12). */
export function extractWranglerAppUrl(wranglerJsonc: string): string | null {
	const match = /"APP_URL"\s*:\s*"([^"]+)"/.exec(wranglerJsonc);
	const raw = match?.[1]?.trim();
	if (!raw) {
		return null;
	}
	try {
		const parsed = new URL(raw);
		return parsed.protocol === "https:" ? parsed.origin : null;
	} catch {
		return null;
	}
}

export function resolveProdWebhookCallbackUrl(wranglerJsonc?: string): string {
	const appOrigin = wranglerJsonc ? extractWranglerAppUrl(wranglerJsonc) : null;
	return appOrigin ? `${appOrigin}/webhooks/strava` : PROD_WEBHOOK_CALLBACK_URL;
}

export interface ParseStravaWebhookCliOptions {
	readonly prodCallbackBaseUrl?: string;
}

export type StravaWebhookAction = "list" | "create" | "delete";

export interface StravaPushSubscription {
	readonly id: number;
	readonly callback_url: string;
	readonly created_at?: string;
	readonly updated_at?: string;
}

export type ParsedStravaWebhookCommand =
	| {
			readonly action: "list";
			readonly clientId: string;
			readonly clientSecret: string;
	  }
	| {
			readonly action: "create";
			readonly clientId: string;
			readonly clientSecret: string;
			readonly verifyToken: string;
			readonly callbackUrl: string;
			readonly writeWrangler: boolean;
	  }
	| {
			readonly action: "delete";
			readonly clientId: string;
			readonly clientSecret: string;
			readonly subscriptionId: number;
	  };

const subscriptionItemSchema = z.object({
	id: z.number().int().positive().safe(),
	callback_url: z.string().min(1),
	created_at: z.string().optional(),
	updated_at: z.string().optional(),
});

const subscriptionListSchema = z.array(subscriptionItemSchema);
const createSubscriptionResponseSchema = z.object({
	id: z.number().int().positive().safe(),
});

function requireNonEmptyEnv(
	envVars: Record<string, string | undefined>,
	name: string,
): string {
	const val = envVars[name]?.trim();
	if (!val) {
		throw new AppError(
			"CONFIG_ERROR",
			500,
			`Missing required environment variable ${name} (pass in shell env; never store in code)`,
		);
	}
	return val;
}

function validateWebhookCallbackUrl(rawUrl: string): string {
	let parsed: URL;
	try {
		parsed = new URL(rawUrl.trim());
	} catch {
		throw new AppError(
			"VALIDATION_ERROR",
			400,
			"callback-url must be a valid HTTPS URL",
		);
	}

	if (parsed.protocol !== "https:") {
		throw new AppError(
			"VALIDATION_ERROR",
			400,
			"callback-url must use https:// (Strava rejects plain http)",
		);
	}

	const host = parsed.hostname.toLowerCase();
	if (
		host === "localhost" ||
		host === "127.0.0.1" ||
		host === "::1" ||
		host.endsWith(".localhost")
	) {
		throw new AppError(
			"VALIDATION_ERROR",
			400,
			"callback-url must not point to localhost",
		);
	}

	const secretMatch = /\/webhooks\/strava(?:\/([^/]+))?$/.exec(parsed.pathname);
	if (!secretMatch) {
		throw new AppError(
			"VALIDATION_ERROR",
			400,
			"callback-url path must end with /webhooks/strava or /webhooks/strava/<secret>",
		);
	}
	const segment = secretMatch[1];
	if (segment !== undefined && !WEBHOOK_PATH_SECRET_RE.test(segment)) {
		throw new AppError(
			"VALIDATION_ERROR",
			400,
			"callback-url secret segment must be 24-128 chars of [A-Za-z0-9_-]",
		);
	}

	return parsed.toString();
}

function buildEffectiveCallbackUrl(
	callbackUrl: string | undefined,
	effectiveProdBaseUrl: string,
	pathSecret: string | undefined,
): string {
	if (callbackUrl === undefined) {
		return validateWebhookCallbackUrl(
			pathSecret
				? `${effectiveProdBaseUrl}/${pathSecret}`
				: effectiveProdBaseUrl,
		);
	}
	const validatedExplicit = validateWebhookCallbackUrl(callbackUrl);
	// Nếu người vận hành truyền `--callback-url https://<domain>/webhooks/strava` không kèm secret trên argv
	// nhưng đã nạp `STRAVA_WEBHOOK_PATH_SECRET` trong env → tự nối secret từ env để không lộ trên `ps aux`.
	if (
		pathSecret !== undefined &&
		stripWebhookPathSecret(validatedExplicit) === validatedExplicit
	) {
		return validateWebhookCallbackUrl(`${validatedExplicit}/${pathSecret}`);
	}
	return validatedExplicit;
}

/**
 * Phân tích tham số CLI `pnpm strava:webhook -- list|create|delete` và biến môi trường của người vận hành (T2.13).
 * Chặn nhầm lẫn giữa app prod (302438) và môi trường dev.
 */
export function parseStravaWebhookCli(
	rawArgs: readonly string[],
	envVars: Record<string, string | undefined>,
	options: ParseStravaWebhookCliOptions = {},
): ParsedStravaWebhookCommand {
	const args = rawArgs[0] === "--" ? rawArgs.slice(1) : [...rawArgs];
	const actionRaw = args[0];

	if (
		actionRaw !== "list" &&
		actionRaw !== "create" &&
		actionRaw !== "delete"
	) {
		throw new AppError(
			"VALIDATION_ERROR",
			400,
			"Usage: pnpm strava:webhook -- <list|create|delete> [--callback-url <https-url>] [--no-write-wrangler] [--allow-custom-target] [--id <subscription_id>]",
		);
	}

	let callbackUrl: string | undefined;
	let writeWrangler = true;
	let allowCustomTarget = false;
	let idRaw: string | undefined;

	for (let i = 1; i < args.length; i++) {
		const token = args[i];
		if (!token?.startsWith("--")) {
			throw new AppError(
				"VALIDATION_ERROR",
				400,
				`Unexpected argument '${token ?? ""}'`,
			);
		}
		const eqIdx = token.indexOf("=");
		const flag = eqIdx >= 0 ? token.slice(2, eqIdx) : token.slice(2);
		const inline = eqIdx >= 0 ? token.slice(eqIdx + 1) : undefined;

		if (flag === "no-write-wrangler") {
			writeWrangler = false;
			continue;
		}
		if (flag === "allow-custom-target") {
			allowCustomTarget = true;
			continue;
		}
		if (flag === "callback-url") {
			const val = inline ?? args[++i];
			if (!val || (inline === undefined && val.startsWith("--"))) {
				throw new AppError(
					"VALIDATION_ERROR",
					400,
					"Missing value for --callback-url",
				);
			}
			callbackUrl = val;
			continue;
		}
		if (flag === "id") {
			const val = inline ?? args[++i];
			if (!val || (inline === undefined && val.startsWith("--"))) {
				throw new AppError("VALIDATION_ERROR", 400, "Missing value for --id");
			}
			idRaw = val;
			continue;
		}
		throw new AppError("VALIDATION_ERROR", 400, `Unknown flag --${flag}`);
	}

	const clientId = requireNonEmptyEnv(envVars, "STRAVA_CLIENT_ID");
	const clientSecret = requireNonEmptyEnv(envVars, "STRAVA_CLIENT_SECRET");
	if (!/^[1-9]\d*$/.test(clientId)) {
		throw new AppError(
			"VALIDATION_ERROR",
			400,
			"STRAVA_CLIENT_ID must be a positive integer",
		);
	}

	if (actionRaw === "list") {
		return { action: "list", clientId, clientSecret };
	}

	if (actionRaw === "delete") {
		if (!idRaw || !/^[1-9]\d*$/.test(idRaw.trim())) {
			throw new AppError(
				"VALIDATION_ERROR",
				400,
				"delete requires --id <positive_integer>",
			);
		}
		const subscriptionId = Number(idRaw.trim());
		if (!Number.isSafeInteger(subscriptionId) || subscriptionId <= 0) {
			throw new AppError(
				"VALIDATION_ERROR",
				400,
				"Invalid --id subscription_id",
			);
		}
		return { action: "delete", clientId, clientSecret, subscriptionId };
	}

	const verifyToken = requireNonEmptyEnv(envVars, "STRAVA_VERIFY_TOKEN");
	const pathSecret = envVars.STRAVA_WEBHOOK_PATH_SECRET?.trim() || undefined;
	if (pathSecret !== undefined && !WEBHOOK_PATH_SECRET_RE.test(pathSecret)) {
		throw new AppError(
			"VALIDATION_ERROR",
			400,
			"STRAVA_WEBHOOK_PATH_SECRET must be 24-128 chars of [A-Za-z0-9_-]",
		);
	}
	const effectiveProdBaseUrl = stripWebhookPathSecret(
		validateWebhookCallbackUrl(
			options.prodCallbackBaseUrl ?? PROD_WEBHOOK_CALLBACK_URL,
		),
	);
	const validatedUrl = buildEffectiveCallbackUrl(
		callbackUrl,
		effectiveProdBaseUrl,
		pathSecret,
	);
	const baseUrl = stripWebhookPathSecret(validatedUrl);

	// Bảo vệ an toàn theo docs/18 §8.5 & T2.13: không gắn nhầm app dev vào prod URL hoặc gắn app prod 302438 vào tunnel dev
	if (!allowCustomTarget) {
		if (baseUrl === effectiveProdBaseUrl && clientId !== PROD_STRAVA_APP_ID) {
			throw new AppError(
				"VALIDATION_ERROR",
				400,
				`Production callback ${effectiveProdBaseUrl} only accepts prod Strava app ${PROD_STRAVA_APP_ID} (got ${clientId})`,
			);
		}
		if (clientId === PROD_STRAVA_APP_ID && baseUrl !== effectiveProdBaseUrl) {
			throw new AppError(
				"VALIDATION_ERROR",
				400,
				`Prod Strava app ${PROD_STRAVA_APP_ID} must register ${effectiveProdBaseUrl} (use separate dev app for tunnels)`,
			);
		}
	}

	// Callback prod BẮT BUỘC có secret trong path (review S1): payload Strava không ký,
	// thiếu secret thì ai biết subscription_id + athlete id cũng đốt được quota Strava (kể cả khi đổi tên miền riêng T5.12).
	if (
		(baseUrl === effectiveProdBaseUrl || clientId === PROD_STRAVA_APP_ID) &&
		baseUrl === validatedUrl
	) {
		throw new AppError(
			"VALIDATION_ERROR",
			400,
			"Production callback requires STRAVA_WEBHOOK_PATH_SECRET (same value as the Worker secret)",
		);
	}

	return {
		action: "create",
		clientId,
		clientSecret,
		verifyToken,
		callbackUrl: validatedUrl,
		writeWrangler,
	};
}

export type StravaWebhookCommandResult =
	| {
			readonly action: "list";
			readonly subscriptions: StravaPushSubscription[];
	  }
	| {
			readonly action: "create";
			readonly subscriptionId: number;
			readonly callbackUrl: string;
	  }
	| {
			readonly action: "delete";
			readonly deletedId: number;
	  };

/**
 * Gọi API `push_subscriptions` của Strava v3; mọi thông báo lỗi đã được làm sạch tuyệt đối (không lộ secret/verify_token).
 */
export async function executeStravaWebhookCommand(
	cmd: ParsedStravaWebhookCommand,
	fetchImpl: typeof fetch = fetch,
): Promise<StravaWebhookCommandResult> {
	if (cmd.action === "list") {
		const url = new URL(STRAVA_PUSH_SUBSCRIPTIONS_URL);
		url.searchParams.set("client_id", cmd.clientId);
		url.searchParams.set("client_secret", cmd.clientSecret);

		let res: Response;
		try {
			res = await fetchImpl(url.toString(), {
				method: "GET",
				headers: { Accept: "application/json" },
			});
		} catch {
			throw new AppError(
				"UPSTREAM_ERROR",
				502,
				"Failed to reach Strava push_subscriptions endpoint",
			);
		}

		if (!res.ok) {
			await res.body?.cancel().catch(() => {});
			throw new AppError(
				"UPSTREAM_ERROR",
				502,
				`Strava push_subscriptions list failed with status ${res.status}`,
			);
		}

		const parsed = subscriptionListSchema.safeParse(await res.json());
		if (!parsed.success) {
			throw new AppError(
				"UPSTREAM_ERROR",
				502,
				`Malformed Strava subscription list: ${formatZodErrorMessage(parsed.error)}`,
			);
		}
		return { action: "list", subscriptions: parsed.data };
	}

	if (cmd.action === "create") {
		const form = new URLSearchParams({
			client_id: cmd.clientId,
			client_secret: cmd.clientSecret,
			callback_url: cmd.callbackUrl,
			verify_token: cmd.verifyToken,
		});

		let res: Response;
		try {
			res = await fetchImpl(STRAVA_PUSH_SUBSCRIPTIONS_URL, {
				method: "POST",
				headers: {
					"Content-Type": "application/x-www-form-urlencoded",
					Accept: "application/json",
				},
				body: form.toString(),
			});
		} catch {
			throw new AppError(
				"UPSTREAM_ERROR",
				502,
				"Failed to reach Strava push_subscriptions endpoint",
			);
		}

		if (!res.ok) {
			await res.body?.cancel().catch(() => {});
			throw new AppError(
				"UPSTREAM_ERROR",
				502,
				`Strava push_subscriptions create failed with status ${res.status}`,
			);
		}

		const parsed = createSubscriptionResponseSchema.safeParse(await res.json());
		if (!parsed.success) {
			throw new AppError(
				"UPSTREAM_ERROR",
				502,
				"Strava push_subscriptions create returned an invalid id",
			);
		}

		return {
			action: "create",
			subscriptionId: parsed.data.id,
			callbackUrl: cmd.callbackUrl,
		};
	}

	const url = new URL(`${STRAVA_PUSH_SUBSCRIPTIONS_URL}/${cmd.subscriptionId}`);
	url.searchParams.set("client_id", cmd.clientId);
	url.searchParams.set("client_secret", cmd.clientSecret);

	let res: Response;
	try {
		res = await fetchImpl(url.toString(), { method: "DELETE" });
	} catch {
		throw new AppError(
			"UPSTREAM_ERROR",
			502,
			"Failed to reach Strava push_subscriptions endpoint",
		);
	}

	await res.body?.cancel().catch(() => {});
	if (!res.ok) {
		throw new AppError(
			"UPSTREAM_ERROR",
			502,
			`Strava push_subscriptions delete failed with status ${res.status}`,
		);
	}

	return {
		action: "delete",
		deletedId: cmd.subscriptionId,
	};
}

/**
 * Cập nhật hoặc chèn `STRAVA_SUBSCRIPTION_ID` (biến công khai không nhạy cảm, docs/18 §8.6) vào khối `"vars"` của `wrangler.jsonc`,
 * giữ nguyên toàn bộ comment JSONC và thứ tự các trường khác.
 */
export function upsertWranglerSubscriptionId(
	wranglerJsonc: string,
	subscriptionId: number,
): string {
	if (!Number.isSafeInteger(subscriptionId) || subscriptionId <= 0) {
		throw new RangeError("subscriptionId must be a positive safe integer");
	}

	const existingPattern = /("STRAVA_SUBSCRIPTION_ID"\s*:\s*)(?:"\d+"|\d+)/;
	if (existingPattern.test(wranglerJsonc)) {
		return wranglerJsonc.replace(existingPattern, `$1"${subscriptionId}"`);
	}

	const varsBlockPattern = /("vars"\s*:\s*\{)([\s\S]*?)(\n\t\})/;
	const match = varsBlockPattern.exec(wranglerJsonc);
	if (!match) {
		throw new Error('Could not locate "vars" block in wrangler.jsonc');
	}

	const [, header, inner, closing] = match;
	const trimmedInner = (inner ?? "").trimEnd();
	const separator =
		trimmedInner.endsWith("{") || trimmedInner.length === 0 ? "" : ",";
	const updatedBlock = `${header}${trimmedInner}${separator}\n\t\t"STRAVA_SUBSCRIPTION_ID": "${subscriptionId}"${closing}`;
	return (
		wranglerJsonc.slice(0, match.index) +
		updatedBlock +
		wranglerJsonc.slice(match.index + match[0].length)
	);
}
