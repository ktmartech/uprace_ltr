import { env } from "cloudflare:test";
import { describe, expect, it, vi } from "vitest";
import { encrypt } from "../src/auth/crypto";
import type { ActivitySource } from "../src/sources/activity-source";
import { StravaActivitySource } from "../src/strava/activity-source";
import {
	isNearLimit,
	RateLimitedError,
	StravaApiError,
	StravaClient,
} from "../src/strava/client";
import {
	ATHLETE_ACTIVITIES_SUMMARY_PAGE,
	PHONE_RUN_DETAIL,
	WATCH_RUN_DETAIL,
} from "./fixtures/strava-activities";

const KEY = env.TOKEN_ENC_KEY;
const NOW = 1_796_300_000;

interface RecordedRequest {
	url: string;
	method: string;
	authorization: string | null;
}

function scriptedFetch(
	responders: Array<(req: RecordedRequest) => Response | Promise<Response>>,
) {
	const calls: RecordedRequest[] = [];
	const impl = async (
		input: RequestInfo | URL,
		init?: RequestInit,
	): Promise<Response> => {
		const request = new Request(input, init);
		const recorded: RecordedRequest = {
			url: request.url,
			method: request.method,
			authorization: request.headers.get("Authorization"),
		};
		calls.push(recorded);
		const fn = responders[calls.length - 1];
		if (!fn) {
			throw new Error(`Unexpected fetch #${calls.length}: ${recorded.url}`);
		}
		return fn(recorded);
	};
	return { fetch: impl as typeof fetch, calls };
}

function jsonResp(
	body: unknown,
	status = 200,
	rateUsage = "15,120",
	rateLimit = "200,2000",
) {
	return () =>
		new Response(JSON.stringify(body), {
			status,
			headers: {
				"Content-Type": "application/json",
				"X-RateLimit-Limit": rateLimit,
				"X-RateLimit-Usage": rateUsage,
			},
		});
}

let athleteSeq = 8_500_000;

async function seedAuthenticatedUser(): Promise<number> {
	athleteSeq += 1;
	const user = await env.DB.prepare(
		"INSERT INTO users (strava_athlete_id, display_name) VALUES (?, ?) RETURNING id",
	)
		.bind(athleteSeq, `Runner ${athleteSeq}`)
		.first<{ id: number }>();
	if (!user) throw new Error("Failed to seed user");

	await env.DB.prepare(
		"INSERT INTO strava_tokens (user_id, access_token_enc, refresh_token_enc, expires_at, scope, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
	)
		.bind(
			user.id,
			await encrypt("valid-access-token", KEY),
			await encrypt("valid-refresh-token", KEY),
			NOW + 7200,
			"read,activity:read_all",
			NOW - 600,
		)
		.run();
	return user.id;
}

function createSource(fetchImpl: typeof fetch): {
	source: ActivitySource;
	concrete: StravaActivitySource;
} {
	const client = new StravaClient({
		db: env.DB,
		clientId: env.STRAVA_CLIENT_ID,
		clientSecret: env.STRAVA_CLIENT_SECRET,
		tokenEncKey: KEY,
		fetch: fetchImpl,
		now: () => NOW,
		sleep: vi.fn(async () => {}),
		random: () => 0.5,
	});
	const concrete = new StravaActivitySource({
		client,
		now: () => NOW,
	});
	return { source: concrete, concrete };
}

describe("StravaActivitySource (T2.5 — docs/05 §4–6, rule 04)", () => {
	it("getActivity maps Strava detail accurately and returns rateLimit", async () => {
		const userId = await seedAuthenticatedUser();
		const { fetch, calls } = scriptedFetch([
			jsonResp(WATCH_RUN_DETAIL, 200, "42,310"),
		]);
		const { source } = createSource(fetch);

		const res = await source.getActivity(userId, "1360100001", {
			firstSeenAt: NOW - 30,
			now: NOW,
		});

		expect(calls).toHaveLength(1);
		expect(calls[0]?.url).toBe(
			"https://www.strava.com/api/v3/activities/1360100001",
		);
		expect(calls[0]?.authorization).toBe("Bearer valid-access-token");

		expect(res.rateLimit).toEqual({
			limit15min: 200,
			limitDaily: 2000,
			usage15min: 42,
			usageDaily: 310,
		});
		expect(isNearLimit(res.rateLimit)).toBe(false);
		expect(res.activity).not.toBeNull();
		expect(res.activity?.source).toBe("strava");
		expect(res.activity?.externalId).toBe("1360100001");
		expect(res.activity?.ownerExternalId).toBe("100341838");
		expect(res.activity?.row.user_id).toBe(userId);
		expect(res.activity?.row.sport_type).toBe("Run");
		expect(res.activity?.row.first_seen_at).toBe(NOW - 30);
		expect(res.activity?.row.splits_json).not.toBeNull();
	});

	it("getActivity returns { activity: null, rateLimit } on 404 and 403", async () => {
		const userId = await seedAuthenticatedUser();
		const { fetch, calls } = scriptedFetch([
			jsonResp({ message: "Record Not Found" }, 404, "50,400"),
			jsonResp({ message: "Forbidden" }, 403, "51,401"),
		]);
		const { source } = createSource(fetch);

		const notFound = await source.getActivity(userId, "999999991");
		expect(notFound).toEqual({
			activity: null,
			rateLimit: {
				limit15min: 200,
				limitDaily: 2000,
				usage15min: 50,
				usageDaily: 400,
			},
		});

		const forbidden = await source.getActivity(userId, "999999992");
		expect(forbidden).toEqual({
			activity: null,
			rateLimit: {
				limit15min: 200,
				limitDaily: 2000,
				usage15min: 51,
				usageDaily: 401,
			},
		});
		expect(calls).toHaveLength(2);
	});

	it("propagates RateLimitedError on 429 without retrying, and StravaApiError on other failures", async () => {
		const userId = await seedAuthenticatedUser();
		const { fetch, calls } = scriptedFetch([
			jsonResp({ message: "Rate Limit Exceeded" }, 429, "200,1500"),
			jsonResp({ message: "Bad Request" }, 400, "20,100"),
		]);
		const { source } = createSource(fetch);

		await expect(
			source.getActivity(userId, "1360100001"),
		).rejects.toBeInstanceOf(RateLimitedError);
		expect(calls).toHaveLength(1);

		await expect(
			source.getActivity(userId, "1360100001"),
		).rejects.toBeInstanceOf(StravaApiError);
		expect(calls).toHaveLength(2);
	});

	it("listActivities passes after/before/page/per_page, sets backfill first_seen_at = start_at + elapsed_time_s, and returns rateLimit", async () => {
		const userId = await seedAuthenticatedUser();
		const { fetch, calls } = scriptedFetch([
			jsonResp(ATHLETE_ACTIVITIES_SUMMARY_PAGE, 200, "165,900"),
		]);
		const { source } = createSource(fetch);

		const res = await source.listActivities(userId, {
			after: 1796058000,
			before: 1796300000,
			page: 2,
			perPage: 50,
			now: NOW,
		});

		const calledUrl = new URL(calls[0]?.url ?? "");
		expect(calledUrl.pathname).toBe("/api/v3/athlete/activities");
		expect(calledUrl.searchParams.get("after")).toBe("1796058000");
		expect(calledUrl.searchParams.get("before")).toBe("1796300000");
		expect(calledUrl.searchParams.get("page")).toBe("2");
		expect(calledUrl.searchParams.get("per_page")).toBe("50");

		expect(res.activities).toHaveLength(1);
		expect(res.activities[0]?.needsDetailFetch).toBe(true);
		expect(res.activities[0]?.row.splits_json).toBeNull();
		// 2026-12-02T22:30:15Z = 1796250615, elapsed_time = 1715 → 1796252330
		expect(res.activities[0]?.row.first_seen_at).toBe(1796250615 + 1715);
		expect(isNearLimit(res.rateLimit)).toBe(true);
	});

	it("listAllActivities paginates until an empty page [] is returned and never requests past the empty page", async () => {
		const userId = await seedAuthenticatedUser();
		const summary1 = ATHLETE_ACTIVITIES_SUMMARY_PAGE[0];
		const summary2 = { ...PHONE_RUN_DETAIL, splits_metric: undefined };
		const summary3 = {
			...PHONE_RUN_DETAIL,
			id: 1360100099,
			splits_metric: undefined,
		};

		const { fetch, calls } = scriptedFetch([
			jsonResp([summary1, summary2], 200, "10,100"),
			// Trang 2 chỉ có 1 phần tử (< perPage=2) — vẫn tiếp tục tới khi gặp trang rỗng theo chuẩn Strava
			jsonResp([summary3], 200, "11,101"),
			jsonResp([], 200, "12,102"),
		]);
		const { source } = createSource(fetch);

		const res = await source.listAllActivities(userId, {
			after: 1796058000,
			perPage: 2,
			now: NOW,
		});

		expect(calls).toHaveLength(3);
		expect(new URL(calls[0]?.url ?? "").searchParams.get("page")).toBe("1");
		expect(new URL(calls[1]?.url ?? "").searchParams.get("page")).toBe("2");
		expect(new URL(calls[2]?.url ?? "").searchParams.get("page")).toBe("3");

		expect(res.activities.map((a) => a.row.id)).toEqual([
			1360100001, 1360100002, 1360100099,
		]);
		expect(res.nextPage).toBeNull();
		expect(res.stoppedEarly).toBe(false);
		expect(res.rateLimit?.usage15min).toBe(12);
	});

	it("listAllActivities pauses early with resumable nextPage when shouldStopAfterPage (isNearLimit) triggers", async () => {
		const userId = await seedAuthenticatedUser();
		const summary1 = ATHLETE_ACTIVITIES_SUMMARY_PAGE[0];
		const summary2 = { ...PHONE_RUN_DETAIL, splits_metric: undefined };

		const { fetch, calls } = scriptedFetch([
			jsonResp([summary1], 200, "159,500"), // < 80% (160)
			jsonResp([summary2], 200, "160,501"), // == 80% → dừng sau trang 2
		]);
		const { source } = createSource(fetch);

		const res = await source.listAllActivities(userId, {
			after: 1796058000,
			perPage: 1,
			now: NOW,
			shouldStopAfterPage: ({ rateLimit }) => isNearLimit(rateLimit),
		});

		expect(calls).toHaveLength(2);
		expect(res.activities).toHaveLength(2);
		expect(res.stoppedEarly).toBe(true);
		expect(res.nextPage).toBe(3);
	});

	it("validates invalid externalId and list options before making network calls", async () => {
		const userId = await seedAuthenticatedUser();
		const { fetch, calls } = scriptedFetch([]);
		const { source } = createSource(fetch);

		await expect(source.getActivity(userId, "0")).rejects.toThrow(/Invalid/);
		await expect(source.getActivity(userId, "abc")).rejects.toThrow(/Invalid/);
		await expect(
			source.listActivities(userId, { after: 100, before: 50 }),
		).rejects.toThrow(/before/);
		await expect(
			source.listActivities(userId, { after: 100, perPage: 201 }),
		).rejects.toThrow(/perPage/);

		expect(calls).toHaveLength(0);
	});
});
