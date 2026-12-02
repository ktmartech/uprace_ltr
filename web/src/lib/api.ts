import type { MeResponse } from "@shared/me";

export type { MeResponse };

/** Lỗi API theo khung chuẩn `{ error: { code, message } }` (rule 06). */
export class ApiError extends Error {
	readonly status: number;
	readonly code: string;

	constructor(status: number, code: string, message: string) {
		super(message);
		this.name = "ApiError";
		this.status = status;
		this.code = code;
	}
}

async function parseMePayload(payload: unknown): Promise<MeResponse> {
	const { meResponseSchema } = await import("@shared/me");
	return meResponseSchema.parse(payload);
}

async function throwResponseError(res: Response): Promise<never> {
	let code = "INTERNAL";
	let message = `Request failed with status ${res.status}`;
	try {
		const body: unknown = await res.json();
		const { errorResponseSchema } = await import("@shared/errors");
		const parsed = errorResponseSchema.safeParse(body);
		if (parsed.success) {
			code = parsed.data.error.code;
			message = parsed.data.error.message;
		} else if (
			typeof body === "object" &&
			body !== null &&
			"error" in body &&
			typeof body.error === "object" &&
			body.error !== null &&
			"code" in body.error &&
			typeof body.error.code === "string" &&
			"message" in body.error &&
			typeof body.error.message === "string"
		) {
			code = body.error.code;
			message = body.error.message;
		}
	} catch {
		// body không phải JSON — giữ thông báo mặc định
	}
	throw new ApiError(res.status, code, message);
}

async function request(
	path: string,
	init: RequestInit = {},
): Promise<Response> {
	// URL tuyệt đối theo origin hiện tại (cùng origin với Worker; fetch của Node/jsdom không nhận path tương đối).
	const res = await fetch(new URL(path, window.location.origin), {
		credentials: "same-origin",
		...init,
		headers: { Accept: "application/json", ...init.headers },
	});
	if (res.ok) return res;
	return throwResponseError(res);
}

/**
 * `GET /api/me`. Khách (401) → `null` ngay lập tức (không nạp chunk zod trên trang khách `/`).
 */
export async function fetchMe(): Promise<MeResponse | null> {
	const res = await fetch(new URL("/api/me", window.location.origin), {
		credentials: "same-origin",
		headers: { Accept: "application/json" },
	});
	if (res.status === 401) return null;
	if (!res.ok) return throwResponseError(res);
	return parseMePayload(await res.json());
}

export async function giveConsent(): Promise<MeResponse> {
	const res = await request("/api/me/consent", { method: "POST" });
	return parseMePayload(await res.json());
}

export async function logout(): Promise<void> {
	await request("/auth/logout", { method: "POST" });
}

/** Đường dẫn bắt đầu OAuth (điều hướng toàn trang, không fetch). */
export const STRAVA_LOGIN_PATH = "/auth/strava";
