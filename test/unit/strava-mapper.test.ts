import { DEFAULT_RULES } from "@shared/rules";
import { describe, expect, it } from "vitest";
import {
	ACTIVITY_NAME_MAX_LENGTH,
	diffActivity,
	mapActivity,
	mapSummaryActivity,
	sha256Hex,
	shouldFetchActivityDetail,
} from "../../src/strava/mapper";
import {
	ATHLETE_ACTIVITIES_SUMMARY_PAGE,
	MANUAL_RUN_DETAIL,
	NO_POLYLINE_FALLBACK_TYPE_DETAIL,
	PHONE_RUN_DETAIL,
	RIDE_DETAIL,
	VIRTUAL_RUN_DETAIL,
	WATCH_RUN_DETAIL,
	WATCH_RUN_FULL_POLYLINE,
	WATCH_RUN_POLYLINE,
} from "../fixtures/strava-activities";

const FIRST_SEEN = 1796252000;
const NOW = 1796252100;

describe("src/strava/mapper.ts — mapActivity, mapSummaryActivity & diffActivity (T2.4)", () => {
	it("1) maps Garmin watch Run detail accurately to every activities column, hashes polyline, and strips raw polyline/extra fields", async () => {
		const row = await mapActivity(WATCH_RUN_DETAIL, {
			userId: 7,
			firstSeenAt: FIRST_SEEN,
			now: NOW,
		});
		const expectedHash = await sha256Hex(WATCH_RUN_POLYLINE);

		expect(expectedHash).toMatch(/^[0-9a-f]{64}$/);
		expect(row).toEqual({
			id: 1360100001,
			user_id: 7,
			sport_type: "Run",
			name: "Chạy sáng Sala",
			distance_m: 5240.6,
			moving_time_s: 1682,
			elapsed_time_s: 1715,
			start_at: 1796250615, // 2026-12-02T22:30:15Z
			start_date_local: "2026-12-03T05:30:15Z",
			manual: 0,
			trainer: 0,
			has_gps: 1,
			device_name: "Garmin Forerunner 265",
			average_speed: 3.116,
			max_speed: 4.45,
			splits_json: JSON.stringify([
				{ d: 1001.2, t: 322, et: 326, elev: 2.1, hr: 149.2, zone: 2 },
				{ d: 999.4, t: 320, et: 320, elev: 3, hr: 156.8, zone: 2 },
				{ d: 1000.5, t: 321, et: 332, elev: -1.4, hr: 160.1, zone: 2 },
				{ d: 999.8, t: 319, et: 319, elev: 1.8, hr: 162.4, zone: 2 },
				{ d: 1000.1, t: 324, et: 340, elev: 0.9, hr: 163, zone: 2 },
				{ d: 239.6, t: 76, et: 78, elev: 0.2, hr: 165.2, zone: 2 },
			]),
			visibility: "everyone",
			gear_id: "g1582910",
			external_id: "garmin_ping_39918271.fit",
			upload_id: 1450998811,
			flagged: 0,
			elev_gain_m: 18.4,
			elev_high_m: 12.6,
			elev_low_m: 4.2,
			avg_cadence: 87.2,
			avg_watts: null,
			max_watts: null,
			weighted_avg_watts: null,
			device_watts: null,
			kilojoules: null,
			calories: 382,
			laps_json: null,
			best_efforts_json: null,
			has_heartrate: 1,
			avg_hr: 158.4,
			max_hr: 176.0,
			hr_coverage: null,
			hr_speed_corr: null,
			hr_warmup_rise: null,
			hr_efficiency: 50.83, // round(158.4 / 3.116, 2)
			utc_offset: 25200,
			start_lat: 10.78, // làm tròn ~1 km từ 10.77689
			start_lng: 106.7, // làm tròn ~1 km từ 106.70098
			polyline_hash: expectedHash,
			stream_hash: null,
			metrics_json: null,
			streams_checked_at: null,
			first_seen_at: FIRST_SEEN,
			fetched_at: NOW,
			deleted_at: null,
		});

		// Bảo đảm tuyệt đối không lưu polyline hay description/segment_efforts/photos
		const serialized = JSON.stringify(row);
		expect(serialized).not.toContain(WATCH_RUN_POLYLINE);
		expect(serialized).not.toContain(WATCH_RUN_FULL_POLYLINE);
		expect(serialized).not.toContain("Cầu Ba Son");
		expect(serialized).not.toContain("Ghi chú cá nhân");
	});

	it("2) maps phone Run without heart rate (rounds start_lat/lng ~1 km, sets HR columns null)", async () => {
		const row = await mapActivity(PHONE_RUN_DETAIL, {
			firstSeenAt: FIRST_SEEN,
			now: NOW,
		});

		expect("user_id" in row).toBe(false);
		expect(row.device_name).toBe("Strava iPhone App");
		expect(row.has_gps).toBe(1);
		expect(row.has_heartrate).toBe(0);
		expect(row.avg_hr).toBeNull();
		expect(row.max_hr).toBeNull();
		expect(row.hr_efficiency).toBeNull();
		expect(row.start_lat).toBe(10.8);
		expect(row.start_lng).toBe(106.66);
		expect(row.visibility).toBe("followers_only");
	});

	it("3) maps manual Run (empty start_latlng [], null summary_polyline, private=true → visibility='only_me')", async () => {
		const row = await mapActivity(MANUAL_RUN_DETAIL, {
			userId: 7,
			firstSeenAt: FIRST_SEEN,
			now: NOW,
		});

		expect(row.manual).toBe(1);
		expect(row.has_gps).toBe(0);
		expect(row.polyline_hash).toBeNull();
		expect(row.start_lat).toBeNull();
		expect(row.start_lng).toBeNull();
		expect(row.splits_json).toBeNull();
		expect(row.visibility).toBe("only_me");
	});

	it("BR-06: has_gps = 1 khi summary_polyline rỗng nhưng còn map.polyline hoặc start_latlng", async () => {
		const opts = { userId: 7, firstSeenAt: FIRST_SEEN, now: NOW };
		const fromPolyline = await mapActivity(
			{
				...WATCH_RUN_DETAIL,
				map: { summary_polyline: "", polyline: WATCH_RUN_FULL_POLYLINE },
				start_latlng: [],
			},
			opts,
		);
		const fromStart = await mapActivity(
			{ ...WATCH_RUN_DETAIL, map: { summary_polyline: null } },
			opts,
		);

		for (const row of [fromPolyline, fromStart]) {
			expect(row.has_gps).toBe(1);
			expect(row.polyline_hash).toBeNull();
			expect(JSON.stringify(row)).not.toContain(WATCH_RUN_FULL_POLYLINE);
		}
	});

	it("4) maps Ride with bike gear_id ('b...') and device_watts = 1", async () => {
		const row = await mapActivity(RIDE_DETAIL, {
			userId: 7,
			firstSeenAt: FIRST_SEEN,
			now: NOW,
		});

		expect(row.sport_type).toBe("Ride");
		expect(row.gear_id).toBe("b901234");
		expect(row.device_watts).toBe(1);
		expect(row.avg_watts).toBe(218.5);
	});

	it("5) maps VirtualRun prioritizing sport_type over legacy type='Run' and device_watts = 0", async () => {
		const row = await mapActivity(VIRTUAL_RUN_DETAIL, {
			userId: 7,
			firstSeenAt: FIRST_SEEN,
			now: NOW,
		});

		expect(row.sport_type).toBe("VirtualRun");
		expect(row.trainer).toBe(1);
		expect(row.device_watts).toBe(0);
		expect(row.start_lat).toBe(-11.64);
		expect(row.start_lng).toBe(166.95);
	});

	it("6) falls back to legacy type when sport_type is absent, treats whitespace polyline as has_gps=0, and caps/sanitizes name", async () => {
		const row = await mapActivity(NO_POLYLINE_FALLBACK_TYPE_DETAIL, {
			userId: 7,
			firstSeenAt: FIRST_SEEN,
			now: NOW,
		});

		expect(row.sport_type).toBe("Run");
		expect(row.has_gps).toBe(0);
		expect(row.polyline_hash).toBeNull();
		expect(row.flagged).toBe(1);
		expect(row.visibility).toBe("everyone");
		expect(row.name).not.toBeNull();
		expect([...(row.name ?? "")].length).toBe(ACTIVITY_NAME_MAX_LENGTH);
		expect(row.name).not.toMatch(/[\p{Cc}\p{Cf}]/u);
	});

	it("maps /athlete/activities summary without splits, marks needsDetailFetch=true, and evaluates shouldFetchActivityDetail", async () => {
		const mapped = await mapSummaryActivity(
			ATHLETE_ACTIVITIES_SUMMARY_PAGE[0],
			{
				userId: 7,
				firstSeenAt: FIRST_SEEN,
				now: NOW,
			},
		);

		expect(mapped.athleteId).toBe(100341838);
		expect(mapped.needsDetailFetch).toBe(true);
		expect(mapped.row.splits_json).toBeNull();
		expect(mapped.row.has_gps).toBe(1);

		// DEFAULT_RULES có split_check.enabled = true → Run cần fetch chi tiết, Ride không cần
		expect(shouldFetchActivityDetail(mapped.row, DEFAULT_RULES)).toBe(true);
		expect(
			shouldFetchActivityDetail(
				{ sport_type: "Ride", device_name: null },
				DEFAULT_RULES,
			),
		).toBe(false);

		const rulesNoSplit = structuredClone(DEFAULT_RULES);
		rulesNoSplit.split_check.enabled = false;
		// Đã có device_name và không bật split_check → không tốn thêm call chi tiết
		expect(shouldFetchActivityDetail(mapped.row, rulesNoSplit)).toBe(false);
		// Chưa có device_name → cần fetch chi tiết để dedupe thiết bị
		expect(
			shouldFetchActivityDetail(
				{ sport_type: "Run", device_name: null },
				rulesNoSplit,
			),
		).toBe(true);
	});

	it("diffActivity generates activity_changes when Ride is retyped to Run, cropped, or visibility/manual edited", async () => {
		const originalRide = await mapActivity(RIDE_DETAIL, {
			userId: 7,
			firstSeenAt: FIRST_SEEN,
			now: NOW,
		});
		const editedToRun = await mapActivity(
			{
				...RIDE_DETAIL,
				sport_type: "Run",
				type: "Run",
				distance: 10000,
				visibility: "only_me",
			},
			{
				userId: 7,
				firstSeenAt: FIRST_SEEN,
				now: NOW + 300,
			},
		);

		const changes = diffActivity(originalRide, editedToRun, NOW + 300);
		expect(changes).toEqual([
			{
				activity_id: 1360100004,
				field: "sport_type",
				old_value: "Ride",
				new_value: "Run",
				changed_at: NOW + 300,
			},
			{
				activity_id: 1360100004,
				field: "distance_m",
				old_value: "25400",
				new_value: "10000",
				changed_at: NOW + 300,
			},
			{
				activity_id: 1360100004,
				field: "visibility",
				old_value: "everyone",
				new_value: "only_me",
				changed_at: NOW + 300,
			},
		]);

		// Không thay đổi → mảng rỗng; hoạt động mới chưa có bản cũ → mảng rỗng
		expect(diffActivity(originalRide, originalRide, NOW + 600)).toEqual([]);
		expect(diffActivity(null, originalRide, NOW)).toEqual([]);
	});

	it("rejects malformed Strava payloads (missing sport_type/type or invalid start_date)", async () => {
		await expect(
			mapActivity(
				{ ...WATCH_RUN_DETAIL, sport_type: undefined, type: "" },
				{ firstSeenAt: FIRST_SEEN, now: NOW },
			),
		).rejects.toThrow(/sport_type/);

		await expect(
			mapActivity(
				{ ...WATCH_RUN_DETAIL, start_date: "not-an-iso-date" },
				{ firstSeenAt: FIRST_SEEN, now: NOW },
			),
		).rejects.toThrow(/start_date/);
	});

	it("7) maps rich Gói B telemetry: laps[], best_efforts[], GAP splits, weighted_average_watts, max_watts, kilojoules, and normalizes Run lap cadence ×2 to spm", async () => {
		const row = await mapActivity(
			{
				...WATCH_RUN_DETAIL,
				average_watts: 242.4,
				max_watts: 388,
				weighted_average_watts: 256,
				device_watts: true,
				kilojoules: 408.2,
				splits_metric: [
					{
						distance: 1000,
						moving_time: 280,
						elapsed_time: 282,
						elevation_difference: 12.4,
						average_heartrate: 168.3,
						average_grade_adjusted_speed: 3.846,
						pace_zone: 4,
					},
				],
				laps: [
					{
						lap_index: 1,
						name: "Interval 1km #1",
						distance: 1000,
						moving_time: 245,
						elapsed_time: 245,
						average_speed: 4.08,
						max_speed: 4.65,
						total_elevation_gain: 6.2,
						average_heartrate: 174.2,
						max_heartrate: 183,
						average_cadence: 91.5, // Run half-cadence -> 183 spm
						average_watts: 295.4,
					},
				],
				best_efforts: [
					{
						name: "1k",
						distance: 1000,
						moving_time: 245,
						elapsed_time: 245,
						pr_rank: 1,
					},
					{
						name: "5k",
						distance: 5000,
						moving_time: 1490,
						elapsed_time: 1502,
						pr_rank: 2,
					},
				],
			},
			{ userId: 9, firstSeenAt: FIRST_SEEN, now: NOW },
		);

		expect(row.avg_watts).toBe(242.4);
		expect(row.max_watts).toBe(388);
		expect(row.weighted_avg_watts).toBe(256);
		expect(row.device_watts).toBe(1);
		expect(row.kilojoules).toBe(408.2);
		expect(JSON.parse(row.splits_json ?? "[]")).toEqual([
			{
				d: 1000,
				t: 280,
				et: 282,
				elev: 12.4,
				hr: 168.3,
				gap_s_per_km: 260,
				zone: 4,
			},
		]);
		expect(JSON.parse(row.laps_json ?? "[]")).toEqual([
			{
				lap: 1,
				name: "Interval 1km #1",
				d: 1000,
				t: 245,
				et: 245,
				avg_pace_s_per_km: 245,
				max_pace_s_per_km: 215,
				elev_gain_m: 6.2,
				avg_hr: 174.2,
				max_hr: 183,
				avg_cadence: 183,
				avg_watts: 295.4,
			},
		]);
		expect(JSON.parse(row.best_efforts_json ?? "[]")).toEqual([
			{
				name: "1k",
				d: 1000,
				t: 245,
				et: 245,
				avg_pace_s_per_km: 245,
				pr_rank: 1,
			},
			{
				name: "5k",
				d: 5000,
				t: 1490,
				et: 1502,
				avg_pace_s_per_km: 298,
				pr_rank: 2,
			},
		]);
	});
});
