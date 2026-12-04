// Phản hồi Strava lệch định dạng: trường phụ không được làm rớt cả hoạt động; lỗi cốt lõi phải nêu tên trường.
import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { StravaActivitySource } from "../src/strava/activity-source";
import { StravaApiError, StravaClient } from "../src/strava/client";
import { WATCH_RUN_DETAIL } from "./fixtures/strava-activities";

const NOW = 1_796_500_000;
let seq = 5_900_000;

async function fetchDetail(payload: unknown) {
	seq += 1;
	const user = await env.DB.prepare(
		"INSERT INTO users (strava_athlete_id, display_name, sex, status, consent_at) VALUES (?1, 'VĐV Lệch', 'M', 'active', ?2) RETURNING id",
	)
		.bind(seq, NOW)
		.first<{ id: number }>();
	const client = new StravaClient({
		db: env.DB,
		clientId: env.STRAVA_CLIENT_ID,
		clientSecret: env.STRAVA_CLIENT_SECRET,
		tokenEncKey: env.TOKEN_ENC_KEY,
		now: () => NOW,
		fetch: async () => Response.json(payload),
	});
	await client.storeTokens(user?.id ?? 0, {
		access_token: `tok-${seq}`,
		refresh_token: `ref-${seq}`,
		expires_at: NOW + 7200,
		scope: "read,activity:read_all",
	});
	return new StravaActivitySource({ client, now: () => NOW }).getActivity(
		user?.id ?? 0,
		String(WATCH_RUN_DETAIL.id),
	);
}

describe("Phản hồi chi tiết Strava lệch định dạng", () => {
	it("trường phụ sai định dạng chỉ bị bỏ, hoạt động vẫn được nhận", async () => {
		const res = await fetchDetail({
			...WATCH_RUN_DETAIL,
			average_heartrate: 0,
			calories: -1,
			upload_id: "abc",
			laps: [{ lap_index: 0, distance: 1000, moving_time: 300 }],
			best_efforts: [
				{ name: "1k", distance: 1000, moving_time: 290, pr_rank: 7 },
				{ distance: "x" },
			],
			splits_metric: [
				{ distance: -3, moving_time: 2 },
				{ distance: 1000, moving_time: 300, pace_zone: -1 },
			],
		});

		const row = res.activity?.row;
		expect(row?.distance_m).toBe(WATCH_RUN_DETAIL.distance);
		expect(row?.avg_hr).toBeNull();
		expect(row?.calories).toBeNull();
		expect(row?.upload_id).toBeNull();
		expect(JSON.parse(row?.splits_json ?? "[]")).toEqual([{ d: 1000, t: 300 }]);
		expect(JSON.parse(row?.laps_json ?? "[]")).toHaveLength(1);
		expect(JSON.parse(row?.best_efforts_json ?? "[]")).toHaveLength(1);
	});

	it("trường cốt lõi sai → lỗi nêu tên trường, không chứa giá trị", async () => {
		const err = await fetchDetail({
			...WATCH_RUN_DETAIL,
			distance: "bi-mat-123",
			visibility: "bi-mat-456",
		}).catch((e: unknown) => e);

		expect(err).toBeInstanceOf(StravaApiError);
		const fields = (err as StravaApiError).invalidFields;
		expect(fields).toEqual(["distance", "visibility"]);
		expect(JSON.stringify(fields)).not.toContain("bi-mat");
	});
});
