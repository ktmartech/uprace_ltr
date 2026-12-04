import { AppError } from "@shared/errors";
import { z } from "zod";
import { decrypt, encrypt } from "../auth/crypto";
import { recordStravaRateLimitState } from "../services/app-state";

export const STRAVA_API_BASE = "https://www.strava.com/api/v3";
export const STRAVA_TOKEN_URL = "https://www.strava.com/oauth/token";

/** Refresh khi `expires_at < now + 300` (rule 04). */
export const REFRESH_LEEWAY_SECONDS = 300;
/** Số lần retry tối đa cho 5xx / lỗi mạng (tổng số lần gọi = 1 + MAX_RETRIES). */
export const MAX_RETRIES = 3;
export const BASE_BACKOFF_MS = 250;
/** Ngưỡng "sát quota" mặc định (rule 04: usage > 80% → hoãn đối soát). */
export const NEAR_LIMIT_RATIO = 0.8;

// ───────────── Rate limit ─────────────

export interface RateLimitInfo {
	limit15min: number;
	limitDaily: number;
	usage15min: number;
	usageDaily: number;
}

function parsePair(raw: string | null): [number, number] | null {
	if (raw === null) return null;
	const parts = raw.split(",").map((p) => p.trim());
	if (parts.length !== 2 || !parts.every((p) => /^\d+$/.test(p))) return null;
	return [Number(parts[0]), Number(parts[1])];
}

/** Đọc `X-RateLimit-Limit` / `X-RateLimit-Usage` ("15 phút,ngày"). Thiếu/sai định dạng → `null`. */
export function parseRateLimit(headers: Headers): RateLimitInfo | null {
	const limit = parsePair(headers.get("X-RateLimit-Limit"));
	const usage = parsePair(headers.get("X-RateLimit-Usage"));
	if (limit === null || usage === null) return null;
	return {
		limit15min: limit[0],
		limitDaily: limit[1],
		usage15min: usage[0],
		usageDaily: usage[1],
	};
}

/** `true` khi một trong hai cửa sổ đã dùng ≥ `ratio` quota. */
export function isNearLimit(
	info: RateLimitInfo | null,
	ratio: number = NEAR_LIMIT_RATIO,
): boolean {
	if (info === null) return false;
	const over = (usage: number, limit: number) =>
		limit > 0 && usage >= limit * ratio;
	return (
		over(info.usage15min, info.limit15min) ||
		over(info.usageDaily, info.limitDaily)
	);
}

/** Backoff luỹ thừa + jitter: `base * 2^attempt + random * base`. */
export function backoffDelayMs(
	attempt: number,
	random: number,
	baseMs: number = BASE_BACKOFF_MS,
): number {
	return Math.floor(baseMs * 2 ** attempt + random * baseMs);
}

// ───────────── Lỗi ─────────────
// Thông điệp lỗi KHÔNG bao giờ chứa token, secret hay body phản hồi của Strava.

/** 429 từ Strava: không retry ngay — nơi gọi đánh dấu pending và để cron xử lý sau. */
export class RateLimitedError extends AppError {
	readonly rateLimit: RateLimitInfo | null;

	constructor(rateLimit: RateLimitInfo | null) {
		super("RATE_LIMITED", 429, "Strava rate limit reached, try again later");
		this.name = "RateLimitedError";
		this.rateLimit = rateLimit;
	}
}

/** Token không còn dùng được (refresh bị từ chối / 401 sau refresh) → user phải kết nối Strava lại. */
export class StravaReauthRequiredError extends AppError {
	constructor() {
		super(
			"STRAVA_REAUTH_REQUIRED",
			401,
			"Strava connection expired, please reconnect with Strava",
		);
		this.name = "StravaReauthRequiredError";
	}
}

/** Lỗi phía Strava (5xx hết lượt retry, lỗi mạng, 4xx khác, phản hồi sai định dạng). */
export class StravaApiError extends AppError {
	/** HTTP status Strava trả về; `0` = lỗi mạng hoặc phản hồi không hợp lệ. */
	readonly upstreamStatus: number;
	readonly rateLimit: RateLimitInfo | null;
	/** Tên các trường không đúng định dạng (chỉ tên, không bao giờ kèm giá trị). */
	readonly invalidFields: readonly string[];

	constructor(
		upstreamStatus: number,
		message: string,
		rateLimit: RateLimitInfo | null = null,
		invalidFields: readonly string[] = [],
	) {
		super("UPSTREAM_ERROR", 502, message);
		this.name = "StravaApiError";
		this.upstreamStatus = upstreamStatus;
		this.rateLimit = rateLimit;
		this.invalidFields = invalidFields;
	}
}

// ───────────── Kiểu dữ liệu ─────────────

const tokenResponseSchema = z.object({
	access_token: z.string().min(1),
	refresh_token: z.string().min(1),
	expires_at: z.number().int().positive(),
	athlete: z.record(z.string(), z.unknown()).optional(),
});

export type StravaTokenResponse = z.infer<typeof tokenResponseSchema>;

export interface StoredTokens {
	access_token: string;
	refresh_token: string;
	expires_at: number;
	scope: string;
}

interface TokenRow {
	access_token_enc: string;
	refresh_token_enc: string;
	expires_at: number;
	updated_at: number;
}

export interface StravaResponse<T = unknown> {
	status: number;
	data: T;
	rateLimit: RateLimitInfo | null;
}

export interface StravaRequestOptions {
	method?: "GET" | "POST" | "PUT" | "DELETE";
	query?: Record<string, string | number | boolean>;
	body?: unknown;
}

export interface StravaClientOptions {
	db: D1Database;
	clientId: string;
	clientSecret: string;
	tokenEncKey: string;
	/** Inject để test (không gọi Strava thật). */
	fetch?: typeof fetch;
	/** Thời gian hiện tại, giây. */
	now?: () => number;
	sleep?: (ms: number) => Promise<void>;
	random?: () => number;
	logSink?: (line: string) => void;
}

function emitStravaRateLimitedLog(
	logSink: (line: string) => void,
	rateLimit: RateLimitInfo | null,
): void {
	try {
		logSink(
			JSON.stringify({
				level: "warn",
				event: "strava_rate_limited",
				status: 429,
				...(rateLimit !== null
					? {
							usage15min: rateLimit.usage15min,
							limit15min: rateLimit.limit15min,
							usageDaily: rateLimit.usageDaily,
							limitDaily: rateLimit.limitDaily,
						}
					: {}),
			}),
		);
	} catch {
		// Không để lỗi ở logSink làm gãy luồng ném RateLimitedError
	}
}

// Single-flight trong isolate: các lời gọi đồng thời cho cùng user dùng chung 1 lần refresh.
// Giữa các isolate khác nhau, CAS trên `strava_tokens.updated_at` đảm bảo không ghi đè token mới hơn.
const inflightRefresh = new Map<number, Promise<string>>();

// ───────────── Client ─────────────

export class StravaClient {
	private readonly db: D1Database;
	private readonly clientId: string;
	private readonly clientSecret: string;
	private readonly key: string;
	private readonly fetchImpl: typeof fetch;
	private readonly now: () => number;
	private readonly sleep: (ms: number) => Promise<void>;
	private readonly random: () => number;
	private readonly logSink: (line: string) => void;

	constructor(opts: StravaClientOptions) {
		this.db = opts.db;
		this.clientId = opts.clientId;
		this.clientSecret = opts.clientSecret;
		this.key = opts.tokenEncKey;
		this.fetchImpl = opts.fetch ?? ((input, init) => fetch(input, init));
		this.now = opts.now ?? (() => Math.floor(Date.now() / 1000));
		this.sleep =
			opts.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
		this.random = opts.random ?? Math.random;
		this.logSink = opts.logSink ?? ((line) => console.warn(line));
	}

	/**
	 * Trả access token còn hạn của user; tự refresh khi `expires_at < now + 300`
	 * và luôn lưu refresh_token mới (mã hoá).
	 */
	async getAccessToken(userId: number): Promise<string> {
		const row = await this.readRow(userId);
		if (row.expires_at >= this.now() + REFRESH_LEEWAY_SECONDS) {
			return decrypt(row.access_token_enc, this.key);
		}
		return this.refreshSingleFlight(userId, null);
	}

	/**
	 * Gọi Strava API thay mặt user. 401 → refresh đúng 1 lần rồi thử lại;
	 * vẫn 401 → xoá token và ném `StravaReauthRequiredError`.
	 */
	async request<T = unknown>(
		userId: number,
		path: string,
		opts: StravaRequestOptions = {},
	): Promise<StravaResponse<T>> {
		const url = this.buildUrl(path, opts.query);
		let token = await this.getAccessToken(userId);
		let res = await this.sendApi(url, token, opts);

		if (res.status === 401) {
			await discard(res);
			token = await this.refreshSingleFlight(userId, token);
			res = await this.sendApi(url, token, opts);
			if (res.status === 401) {
				await discard(res);
				await this.markReauthRequired(userId);
				throw new StravaReauthRequiredError();
			}
		}

		const rateLimit = parseRateLimit(res.headers);
		if (!res.ok) {
			await discard(res);
			throw new StravaApiError(
				res.status,
				`Strava API request failed with status ${res.status}`,
				rateLimit,
			);
		}
		const data = (await readJson(res)) as T;
		return { status: res.status, data, rateLimit };
	}

	/** Đổi `code` OAuth lấy token (dùng ở T1.8). */
	async exchangeAuthorizationCode(code: string): Promise<StravaTokenResponse> {
		const res = await this.postToken({
			grant_type: "authorization_code",
			code,
		});
		if (!res.ok) {
			await discard(res);
			throw new StravaApiError(
				res.status,
				`Strava token exchange failed with status ${res.status}`,
			);
		}
		return parseTokenResponse(res);
	}

	/** Upsert token đã mã hoá cho user (sau khi đăng nhập OAuth). */
	async storeTokens(userId: number, tokens: StoredTokens): Promise<void> {
		await (await this.prepareStoreTokens({ userId }, tokens)).run();
	}

	/**
	 * Mã hoá token và trả câu upsert (chưa chạy) để gom vào `db.batch` cùng các write khác (rule 03).
	 * `{ stravaAthleteId }`: lấy `user_id` bằng subquery — dùng khi user được upsert trong cùng batch.
	 */
	async prepareStoreTokens(
		owner: { userId: number } | { stravaAthleteId: number },
		tokens: StoredTokens,
	): Promise<D1PreparedStatement> {
		const [accessEnc, refreshEnc] = await Promise.all([
			encrypt(tokens.access_token, this.key),
			encrypt(tokens.refresh_token, this.key),
		]);
		const userIdSql =
			"userId" in owner
				? "?1"
				: "(SELECT id FROM users WHERE strava_athlete_id = ?1)";
		return this.db
			.prepare(
				`INSERT INTO strava_tokens (user_id, access_token_enc, refresh_token_enc, expires_at, scope, updated_at)
				 VALUES (${userIdSql}, ?2, ?3, ?4, ?5, ?6)
				 ON CONFLICT(user_id) DO UPDATE SET
				   access_token_enc  = excluded.access_token_enc,
				   refresh_token_enc = excluded.refresh_token_enc,
				   expires_at        = excluded.expires_at,
				   scope             = excluded.scope,
				   updated_at        = max(excluded.updated_at, strava_tokens.updated_at + 1)`,
			)
			.bind(
				"userId" in owner ? owner.userId : owner.stravaAthleteId,
				accessEnc,
				refreshEnc,
				tokens.expires_at,
				tokens.scope,
				this.now(),
			);
	}

	// ───────────── Refresh ─────────────

	/**
	 * @param staleToken access token vừa bị 401 (refresh cưỡng bức) hoặc `null` (hết hạn).
	 */
	private refreshSingleFlight(
		userId: number,
		staleToken: string | null,
	): Promise<string> {
		const existing = inflightRefresh.get(userId);
		if (existing) return existing;

		const job = this.refresh(userId, staleToken).finally(() => {
			inflightRefresh.delete(userId);
		});
		inflightRefresh.set(userId, job);
		return job;
	}

	private async refresh(
		userId: number,
		staleToken: string | null,
	): Promise<string> {
		const row = await this.readRow(userId);
		const current = await decrypt(row.access_token_enc, this.key);

		// Một tiến trình khác đã refresh xong trong lúc chờ → dùng luôn.
		const stillValid = row.expires_at >= this.now() + REFRESH_LEEWAY_SECONDS;
		if (staleToken === null ? stillValid : current !== staleToken) {
			return current;
		}

		const refreshToken = await decrypt(row.refresh_token_enc, this.key);
		const res = await this.postToken({
			grant_type: "refresh_token",
			refresh_token: refreshToken,
		});
		if (res.status === 400 || res.status === 401) {
			await discard(res);
			await this.markReauthRequired(userId, row.updated_at);
			throw new StravaReauthRequiredError();
		}
		if (!res.ok) {
			await discard(res);
			throw new StravaApiError(
				res.status,
				`Strava token refresh failed with status ${res.status}`,
			);
		}
		const tokens = await parseTokenResponse(res);

		const [accessEnc, refreshEnc] = await Promise.all([
			encrypt(tokens.access_token, this.key),
			encrypt(tokens.refresh_token, this.key),
		]);
		// CAS: chỉ ghi nếu chưa ai cập nhật kể từ lúc đọc. `updated_at` luôn tăng
		// (kể cả khi 2 lần ghi rơi vào cùng một giây).
		const result = await this.db
			.prepare(
				`UPDATE strava_tokens
				 SET access_token_enc = ?1, refresh_token_enc = ?2, expires_at = ?3, updated_at = ?4
				 WHERE user_id = ?5 AND updated_at = ?6`,
			)
			.bind(
				accessEnc,
				refreshEnc,
				tokens.expires_at,
				Math.max(this.now(), row.updated_at + 1),
				userId,
				row.updated_at,
			)
			.run();

		if (result.meta.changes === 1) {
			return tokens.access_token;
		}
		// Thua CAS: tiến trình khác đã ghi token mới hơn → đọc lại.
		const latest = await this.readRow(userId);
		return decrypt(latest.access_token_enc, this.key);
	}

	/**
	 * Đánh dấu "cần kết nối lại" = xoá dòng `strava_tokens` (không thêm cột mới; xem docs/17 §8).
	 * `expectedUpdatedAt` (nếu có) giữ CAS để không xoá token vừa được tiến trình khác làm mới.
	 */
	private async markReauthRequired(
		userId: number,
		expectedUpdatedAt?: number,
	): Promise<void> {
		if (expectedUpdatedAt === undefined) {
			await this.db
				.prepare("DELETE FROM strava_tokens WHERE user_id = ?")
				.bind(userId)
				.run();
			return;
		}
		await this.db
			.prepare("DELETE FROM strava_tokens WHERE user_id = ? AND updated_at = ?")
			.bind(userId, expectedUpdatedAt)
			.run();
	}

	private async readRow(userId: number): Promise<TokenRow> {
		const row = await this.db
			.prepare(
				"SELECT access_token_enc, refresh_token_enc, expires_at, updated_at FROM strava_tokens WHERE user_id = ?",
			)
			.bind(userId)
			.first<TokenRow>();
		if (row === null) throw new StravaReauthRequiredError();
		return row;
	}

	// ───────────── HTTP ─────────────

	private buildUrl(
		path: string,
		query?: StravaRequestOptions["query"],
	): string {
		const url = new URL(
			`${STRAVA_API_BASE}${path.startsWith("/") ? path : `/${path}`}`,
		);
		for (const [k, v] of Object.entries(query ?? {})) {
			url.searchParams.set(k, String(v));
		}
		return url.toString();
	}

	private sendApi(
		url: string,
		token: string,
		opts: StravaRequestOptions,
	): Promise<Response> {
		const headers: Record<string, string> = {
			Authorization: `Bearer ${token}`,
			Accept: "application/json",
		};
		let body: string | undefined;
		if (opts.body !== undefined) {
			headers["Content-Type"] = "application/json";
			body = JSON.stringify(opts.body);
		}
		return this.fetchWithRetry(url, {
			method: opts.method ?? "GET",
			headers,
			body,
		});
	}

	private postToken(params: Record<string, string>): Promise<Response> {
		const form = new URLSearchParams({
			client_id: this.clientId,
			client_secret: this.clientSecret,
			...params,
		});
		return this.fetchWithRetry(STRAVA_TOKEN_URL, {
			method: "POST",
			headers: {
				"Content-Type": "application/x-www-form-urlencoded",
				Accept: "application/json",
			},
			body: form.toString(),
		});
	}

	/**
	 * Retry 5xx và lỗi mạng tối đa `MAX_RETRIES` lần (backoff luỹ thừa + jitter).
	 * 429 → `RateLimitedError` ngay, không retry. Các status khác trả nguyên cho nơi gọi.
	 */
	private async fetchWithRetry(
		url: string,
		init: RequestInit,
	): Promise<Response> {
		for (let attempt = 0; ; attempt++) {
			let res: Response;
			try {
				res = await this.fetchImpl(url, init);
			} catch {
				if (attempt >= MAX_RETRIES) {
					throw new StravaApiError(0, "Strava is unreachable (network error)");
				}
				await this.sleep(backoffDelayMs(attempt, this.random()));
				continue;
			}

			const rateLimit = parseRateLimit(res.headers);
			if (rateLimit !== null) {
				await Promise.resolve()
					.then(() =>
						recordStravaRateLimitState(this.db, rateLimit, this.now()),
					)
					.catch(() => {});
			}

			if (res.status === 429) {
				emitStravaRateLimitedLog(this.logSink, rateLimit);
				await discard(res);
				throw new RateLimitedError(rateLimit);
			}
			if (res.status >= 500) {
				await discard(res);
				if (attempt >= MAX_RETRIES) {
					throw new StravaApiError(
						res.status,
						`Strava returned ${res.status} after ${MAX_RETRIES} retries`,
						rateLimit,
					);
				}
				await this.sleep(backoffDelayMs(attempt, this.random()));
				continue;
			}
			return res;
		}
	}
}

async function discard(res: Response): Promise<void> {
	try {
		await res.body?.cancel();
	} catch {
		// bỏ qua
	}
}

async function readJson(res: Response): Promise<unknown> {
	try {
		return await res.json();
	} catch {
		throw new StravaApiError(res.status, "Strava returned invalid JSON");
	}
}

async function parseTokenResponse(res: Response): Promise<StravaTokenResponse> {
	const parsed = tokenResponseSchema.safeParse(await readJson(res));
	if (!parsed.success) {
		throw new StravaApiError(
			res.status,
			"Strava returned a malformed token response",
		);
	}
	return parsed.data;
}
