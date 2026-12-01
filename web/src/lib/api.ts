import { errorResponseSchema } from "@shared/errors";
import { type MeResponse, meResponseSchema } from "@shared/me";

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

	let code = "INTERNAL";
	let message = `Request failed with status ${res.status}`;
	try {
		const parsed = errorResponseSchema.safeParse(await res.json());
		if (parsed.success) {
			code = parsed.data.error.code;
			message = parsed.data.error.message;
		}
	} catch {
		// body không phải JSON — giữ thông báo mặc định
	}
	throw new ApiError(res.status, code, message);
}

/** `GET /api/me`. Khách (401) → `null` thay vì lỗi. */
export async function fetchMe(): Promise<MeResponse | null> {
	try {
		const res = await request("/api/me");
		return meResponseSchema.parse(await res.json());
	} catch (err) {
		if (err instanceof ApiError && err.status === 401) return null;
		throw err;
	}
}

export async function giveConsent(): Promise<MeResponse> {
	const res = await request("/api/me/consent", { method: "POST" });
	return meResponseSchema.parse(await res.json());
}

export async function logout(): Promise<void> {
	await request("/auth/logout", { method: "POST" });
}

/** Đường dẫn bắt đầu OAuth (điều hướng toàn trang, không fetch). */
export const STRAVA_LOGIN_PATH = "/auth/strava";
