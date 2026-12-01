import type { MeResponse } from "@shared/me";
import { HttpResponse, http } from "msw";
import { setupServer } from "msw/node";

/** Trạng thái API giả lập (mỗi test tự đặt). `null` = khách (401). */
interface ApiState {
	me: MeResponse | null;
	consentStatus: number;
	calls: { method: string; path: string }[];
}

export const api: ApiState = { me: null, consentStatus: 200, calls: [] };

export function resetApi() {
	api.me = null;
	api.consentStatus = 200;
	api.calls = [];
}

export const member: MeResponse = {
	id: 1,
	display_name: "Lan Nguyễn",
	avatar_url: "https://dgalywyr863hv.cloudfront.net/pictures/a.jpg",
	sex: "F",
	role: "member",
	scope_ok: true,
	consent_at: null,
};

const unauthenticated = () =>
	HttpResponse.json(
		{ error: { code: "UNAUTHENTICATED", message: "Authentication required" } },
		{ status: 401 },
	);

const record = (request: Request) => {
	api.calls.push({
		method: request.method,
		path: new URL(request.url).pathname,
	});
};

export const server = setupServer(
	http.get("*/api/me", ({ request }) => {
		record(request);
		return api.me ? HttpResponse.json(api.me) : unauthenticated();
	}),
	http.post("*/api/me/consent", ({ request }) => {
		record(request);
		if (!api.me) return unauthenticated();
		if (api.consentStatus !== 200) {
			return HttpResponse.json(
				{ error: { code: "INTERNAL", message: "boom" } },
				{ status: api.consentStatus },
			);
		}
		api.me = { ...api.me, consent_at: api.me.consent_at ?? 1_796_000_000 };
		return HttpResponse.json(api.me);
	}),
	http.post("*/auth/logout", ({ request }) => {
		record(request);
		api.me = null;
		return new HttpResponse(null, { status: 204 });
	}),
);
