import { describe, expect, it, vi } from "vitest";
import {
	evaluate,
	localDate,
	type OverrideStatus,
} from "../../../src/rules/evaluate";
import {
	DEFAULT_NOW,
	EVENT_END_AT,
	EVENT_START_AT,
	makeActivity,
	makeEvent,
	makeParticipant,
	makePeerHash,
	makeRules,
	SUN_LATE_NIGHT_VN,
	WED_MORNING_START,
} from "./fixtures";

describe("Rule engine evaluate() — 15 ca bắt buộc (docs/06 §6, T2.2)", () => {
	it("Ca 01 [BR-02 BR-03 BR-04 BR-05 BR-06]: Run 5 km trong 30 phút có GPS hợp lệ 5 km", () => {
		const out = evaluate({
			event: makeEvent(),
			rules: makeRules(),
			participant: makeParticipant(),
			activities: [
				makeActivity({ id: 1, distance_m: 5000, moving_time_s: 1800 }),
			],
			now: DEFAULT_NOW,
		});

		expect(out.results).toHaveLength(1);
		expect(out.results[0]).toMatchObject({
			activity_id: 1,
			auto_status: "valid",
			final_status: "valid",
			reasons: [],
			risk_score: 0,
			local_date: "2026-12-02",
			distance_km: 5,
			counted_km: 5,
			multiplier: 1,
			points_km: 5,
		});
		expect(out.stats).toEqual({
			total_km: 5,
			points_km: 5,
			valid_days: 1,
			valid_activities: 1,
			finished: false,
			reached_at: WED_MORNING_START,
		});
	});

	it("Ca 02 [BR-05]: Run 0,8 km dưới ngưỡng tối thiểu bị loại TOO_SHORT", () => {
		const out = evaluate({
			event: makeEvent(),
			rules: makeRules(),
			participant: makeParticipant(),
			activities: [
				makeActivity({
					id: 2,
					distance_m: 800,
					moving_time_s: 288,
					elapsed_time_s: 288,
					splits: [{ d: 800, t: 288 }],
				}),
			],
			now: DEFAULT_NOW,
		});

		expect(out.results[0]).toMatchObject({
			activity_id: 2,
			auto_status: "rejected",
			final_status: "rejected",
			counted_km: 0,
			points_km: 0,
		});
		expect(out.results[0]?.reasons).toContain("TOO_SHORT");
		expect(out.stats?.total_km).toBe(0);
		expect(out.stats?.valid_days).toBe(0);
	});

	it("Ca 03 [BR-04]: Run 10 km trong 30 phút (3:00/km) bị loại PACE_TOO_FAST; pace quá chậm bị loại PACE_TOO_SLOW", () => {
		const tooFast = makeActivity({
			id: 31,
			distance_m: 10000,
			moving_time_s: 1800,
			elapsed_time_s: 1800,
			splits: Array.from({ length: 10 }, () => ({ d: 1000, t: 180 })),
		});
		const tooSlow = makeActivity({
			id: 32,
			start_at: WED_MORNING_START + 7200,
			distance_m: 5000,
			moving_time_s: 4800, // 16:00/km > 15:00/km (900s)
			elapsed_time_s: 4800,
			splits: Array.from({ length: 5 }, () => ({ d: 1000, t: 960 })),
		});

		const out = evaluate({
			event: makeEvent(),
			rules: makeRules(),
			participant: makeParticipant(),
			activities: [tooFast, tooSlow],
			now: DEFAULT_NOW,
		});

		expect(out.results[0]?.auto_status).toBe("rejected");
		expect(out.results[0]?.reasons).toContain("PACE_TOO_FAST");
		expect(out.results[1]?.auto_status).toBe("rejected");
		expect(out.results[1]?.reasons).toContain("PACE_TOO_SLOW");
		expect(out.stats?.total_km).toBe(0);
	});

	it("Ca 04 [BR-03]: Walk khi walk.enabled=false bị loại SPORT_NOT_ALLOWED", () => {
		const out = evaluate({
			event: makeEvent(),
			rules: makeRules(),
			participant: makeParticipant(),
			activities: [
				makeActivity({
					id: 4,
					sport_type: "Walk",
					distance_m: 3000,
					moving_time_s: 1800,
					elapsed_time_s: 1800,
				}),
			],
			now: DEFAULT_NOW,
		});

		expect(out.results[0]?.auto_status).toBe("rejected");
		expect(out.results[0]?.reasons).toEqual(["SPORT_NOT_ALLOWED"]);
	});

	it("Ca 05 [BR-06]: manual=true bị loại MANUAL (kèm kiểm tra NO_GPS và TREADMILL)", () => {
		const manualRun = makeActivity({ id: 51, manual: true });
		const noGpsRun = makeActivity({
			id: 52,
			start_at: WED_MORNING_START + 3600,
			has_gps: false,
		});
		const treadmillRun = makeActivity({
			id: 53,
			start_at: WED_MORNING_START + 7200,
			trainer: true,
		});

		const out = evaluate({
			event: makeEvent(),
			rules: makeRules(),
			participant: makeParticipant(),
			activities: [manualRun, noGpsRun, treadmillRun],
			now: DEFAULT_NOW,
		});

		expect(out.results[0]?.auto_status).toBe("rejected");
		expect(out.results[0]?.reasons).toContain("MANUAL");
		expect(out.results[1]?.auto_status).toBe("rejected");
		expect(out.results[1]?.reasons).toContain("NO_GPS");
		expect(out.results[2]?.auto_status).toBe("rejected");
		expect(out.results[2]?.reasons).toContain("TREADMILL");
	});

	it("Ca 06 [BR-09]: Pace TB 6:00/km nhưng có 1 split 2:30/km chuyển review SPLIT_TOO_FAST và không tính khi review_counts=false", () => {
		const out = evaluate({
			event: makeEvent(),
			rules: makeRules({ review_counts: false }),
			participant: makeParticipant(),
			activities: [
				makeActivity({
					id: 6,
					distance_m: 5000,
					moving_time_s: 1800,
					elapsed_time_s: 1800,
					splits: [
						{ d: 1000, t: 410 },
						{ d: 1000, t: 410 },
						{ d: 1000, t: 150 }, // 2:30/km < 180s
						{ d: 1000, t: 415 },
						{ d: 1000, t: 415 },
					],
				}),
			],
			now: DEFAULT_NOW,
		});

		expect(out.results[0]).toMatchObject({
			activity_id: 6,
			auto_status: "review",
			final_status: "review",
			risk_score: 15,
			counted_km: 0,
			points_km: 0,
		});
		expect(out.results[0]?.reasons).toContain("SPLIT_TOO_FAST");
		expect(out.stats?.total_km).toBe(0);
	});

	it("Ca 07 [BR-08]: Đồng hồ Garmin 10 km + app Strava 9,8 km cùng giờ → Garmin valid, app duplicate DUPLICATE_OF:701", () => {
		const appRun = makeActivity({
			id: 700, // id nhỏ hơn nhưng là điện thoại → vẫn thua đồng hồ Garmin
			start_at: WED_MORNING_START,
			distance_m: 9800,
			moving_time_s: 3500,
			elapsed_time_s: 3550,
			device_name: "Strava iPhone App",
			polyline_hash: "poly_700",
		});
		const garminRun = makeActivity({
			id: 701,
			start_at: WED_MORNING_START + 30,
			distance_m: 10000,
			moving_time_s: 3580,
			elapsed_time_s: 3600,
			device_name: "Garmin Forerunner 265",
			polyline_hash: "poly_701",
		});

		const out = evaluate({
			event: makeEvent(),
			rules: makeRules(),
			participant: makeParticipant(),
			activities: [appRun, garminRun],
			now: DEFAULT_NOW,
		});

		const byId = new Map(out.results.map((r) => [r.activity_id, r]));
		expect(byId.get(701)?.auto_status).toBe("valid");
		expect(byId.get(701)?.counted_km).toBe(10);
		expect(byId.get(700)?.auto_status).toBe("duplicate");
		expect(byId.get(700)?.reasons).toContain("DUPLICATE_OF:701");
		expect(byId.get(700)?.counted_km).toBe(0);
		expect(out.stats?.total_km).toBe(10);
	});

	it("Ca 08 [BR-08]: Xoá mềm hoạt động Garmin ở ca 7 → hoạt động app Strava trở thành valid (chấm lại toàn bộ)", () => {
		const appRun = makeActivity({
			id: 700,
			start_at: WED_MORNING_START,
			distance_m: 9800,
			moving_time_s: 3500,
			elapsed_time_s: 3550,
			device_name: "Strava iPhone App",
		});
		const deletedGarmin = makeActivity({
			id: 701,
			start_at: WED_MORNING_START + 30,
			distance_m: 10000,
			moving_time_s: 3580,
			elapsed_time_s: 3600,
			device_name: "Garmin Forerunner 265",
			deleted_at: WED_MORNING_START + 7200,
		});

		const out = evaluate({
			event: makeEvent(),
			rules: makeRules(),
			participant: makeParticipant(),
			activities: [appRun, deletedGarmin],
			now: DEFAULT_NOW,
		});

		expect(out.results).toHaveLength(1);
		expect(out.results[0]).toMatchObject({
			activity_id: 700,
			auto_status: "valid",
			final_status: "valid",
			counted_km: 9.8,
		});
		expect(out.stats?.total_km).toBeCloseTo(9.8, 5);
	});

	it("Ca 09 [BR-10]: Hoạt động 23:30 giờ VN Chủ nhật (16:30 UTC) thuộc local_date Chủ nhật, nhân ×2 và gắn mã MULTIPLIER", () => {
		// Kiểm tra thêm 00:30 giờ VN Chủ nhật (17:30 UTC Thứ Bảy) để bảo đảm chuyển múi giờ thật sự theo event.timezone
		const sunEarlyVn = 1796491800; // 2026-12-05T17:30:00Z = 2026-12-06T00:30:00+07:00
		expect(localDate(sunEarlyVn, "Asia/Ho_Chi_Minh")).toBe("2026-12-06");
		expect(localDate(SUN_LATE_NIGHT_VN, "Asia/Ho_Chi_Minh")).toBe("2026-12-06");

		const out = evaluate({
			event: makeEvent(),
			rules: makeRules(),
			participant: makeParticipant(),
			activities: [
				makeActivity({
					id: 9,
					start_at: SUN_LATE_NIGHT_VN,
					distance_m: 5000,
					moving_time_s: 1800,
					elapsed_time_s: 1800,
					first_seen_at: SUN_LATE_NIGHT_VN + 2000,
				}),
			],
			now: DEFAULT_NOW,
		});

		expect(out.results[0]).toMatchObject({
			activity_id: 9,
			local_date: "2026-12-06",
			counted_km: 5,
			multiplier: 2,
			points_km: 10,
		});
		expect(out.results[0]?.reasons).toContain("MULTIPLIER");
		expect(out.stats).toMatchObject({
			total_km: 5,
			points_km: 10,
			valid_days: 1,
		});
	});

	it("Ca 10 [BR-07]: first_seen_at = start_at + 80h (> 72h) hoặc sau end_at + grace bị loại LATE_SYNC", () => {
		const synced80hLate = makeActivity({
			id: 101,
			start_at: WED_MORNING_START,
			first_seen_at: WED_MORNING_START + 80 * 3600,
		});
		const syncedAfterGrace = makeActivity({
			id: 102,
			start_at: EVENT_END_AT - 3600,
			// 73h sau end_at (> grace 72h), dù chỉ 74h? đặt 50h sau start nhưng vượt end_at + 72h:
			// start = end_at - 1h, first_seen_at = end_at + 72h + 60s → mới ~73h? Đặt start = end_at - 10h, first_seen = end_at + 72h + 60 → chỉ 82h, để tách riêng <72h từ start nhưng > end+grace:
			// start = end_at - 60, first_seen_at = end_at + 72*3600 + 10 → 72h01m10s. Muốn <= 72h từ start mà > end_at + grace (grace=24h):
		});
		const eventShortGrace = makeEvent({ grace_hours: 24 });
		const afterGraceButWithin72h = makeActivity({
			id: 103,
			start_at: EVENT_END_AT - 600,
			first_seen_at: EVENT_END_AT + 25 * 3600, // chỉ ~25h10m sau start (<72h), nhưng vượt grace 24h
		});

		const out1 = evaluate({
			event: makeEvent(),
			rules: makeRules(),
			participant: makeParticipant(),
			activities: [synced80hLate, syncedAfterGrace],
			now: DEFAULT_NOW,
		});
		expect(out1.results[0]?.auto_status).toBe("rejected");
		expect(out1.results[0]?.reasons).toContain("LATE_SYNC");

		const out2 = evaluate({
			event: eventShortGrace,
			rules: makeRules(),
			participant: makeParticipant(),
			activities: [afterGraceButWithin72h],
			now: EVENT_END_AT + 26 * 3600,
		});
		expect(out2.results[0]?.auto_status).toBe("rejected");
		expect(out2.results[0]?.reasons).toContain("LATE_SYNC");
	});

	it("Ca 11 [BR-10]: daily_cap_km = 20 áp TRƯỚC hệ số — hai hoạt động 15 km + 10 km cùng Chủ nhật tính 15 + 5 km và gắn DAILY_CAP", () => {
		const sunMorning = 1796490000 + 6 * 3600; // 2026-12-06 06:00 +07:00 (Chủ nhật ×2)
		const sunEvening = 1796490000 + 18 * 3600; // 2026-12-06 18:00 +07:00

		const run15 = makeActivity({
			id: 111,
			start_at: sunMorning,
			distance_m: 15000,
			moving_time_s: 5400,
			elapsed_time_s: 5400,
			first_seen_at: sunMorning + 5500,
		});
		const run10 = makeActivity({
			id: 112,
			start_at: sunEvening,
			distance_m: 10000,
			moving_time_s: 3600,
			elapsed_time_s: 3600,
			first_seen_at: sunEvening + 3700,
		});

		const out = evaluate({
			event: makeEvent(),
			rules: makeRules({ daily_cap_km: 20 }),
			participant: makeParticipant(),
			activities: [run15, run10],
			now: DEFAULT_NOW,
		});

		expect(out.results[0]).toMatchObject({
			activity_id: 111,
			counted_km: 15,
			multiplier: 2,
			points_km: 30,
		});
		expect(out.results[0]?.reasons).not.toContain("DAILY_CAP");

		expect(out.results[1]).toMatchObject({
			activity_id: 112,
			counted_km: 5,
			multiplier: 2,
			points_km: 10,
		});
		expect(out.results[1]?.reasons).toContain("DAILY_CAP");
		expect(out.results[1]?.reasons).toContain("MULTIPLIER");

		expect(out.stats).toMatchObject({
			total_km: 20,
			points_km: 40,
			valid_days: 1,
			valid_activities: 2,
		});
	});

	it("Ca 12 [BR-14]: Admin override rejected → valid được tính km, gắn OVERRIDE và giữ nguyên khi chấm lại", () => {
		const rejectedByAuto = makeActivity({
			id: 120,
			distance_m: 5000,
			moving_time_s: 4800, // 16:00/km → PACE_TOO_SLOW
			elapsed_time_s: 4800,
		});
		const overrides = new Map<number, OverrideStatus>([[120, "valid"]]);

		const firstRun = evaluate({
			event: makeEvent(),
			rules: makeRules(),
			participant: makeParticipant(),
			activities: [rejectedByAuto],
			overrides,
			now: DEFAULT_NOW,
		});
		const secondRun = evaluate({
			event: makeEvent(),
			rules: makeRules(),
			participant: makeParticipant(),
			activities: [rejectedByAuto],
			overrides,
			now: DEFAULT_NOW + 3600,
		});

		expect(firstRun.results[0]).toMatchObject({
			activity_id: 120,
			auto_status: "rejected",
			final_status: "valid",
			counted_km: 5,
			points_km: 5,
		});
		expect(firstRun.results[0]?.reasons).toContain("PACE_TOO_SLOW");
		expect(firstRun.results[0]?.reasons).toContain("OVERRIDE");
		expect(firstRun.stats?.total_km).toBe(5);
		expect(secondRun).toEqual(firstRun);
	});

	it("Ca 13 [BR-11]: 12 ngày hợp lệ nhưng tổng 59,9 km (< 60 km) → finished=false theo total_km; đủ ≥ 60 km → finished=true", () => {
		// 11 ngày × 5 km + 1 ngày × 4.9 km = 59.9 km thực (có Chủ nhật nên points_km = 69.9 > 60)
		const acts599 = Array.from({ length: 12 }, (_, idx) => {
			const start = WED_MORNING_START + idx * 86400;
			const dist = idx === 11 ? 4900 : 5000;
			return makeActivity({
				id: 1300 + idx,
				start_at: start,
				distance_m: dist,
				moving_time_s: Math.round((dist / 1000) * 360),
				elapsed_time_s: Math.round((dist / 1000) * 360),
				first_seen_at: start + 2400,
			});
		});

		const notFinished = evaluate({
			event: makeEvent(),
			rules: makeRules(), // finish.km_basis = "total_km", min_days = 12, min_km.M = 60
			participant: makeParticipant({ sex: "M" }),
			activities: acts599,
			now: DEFAULT_NOW,
		});

		expect(notFinished.stats?.valid_days).toBe(12);
		expect(notFinished.stats?.total_km).toBeCloseTo(59.9, 5);
		expect(notFinished.stats?.points_km).toBeGreaterThan(60);
		expect(notFinished.stats?.finished).toBe(false);

		// Nếu km_basis = "points_km" hoặc tăng ngày cuối lên 5.1 km (tổng 60.1 km) → finished = true
		const byPointsBasis = evaluate({
			event: makeEvent(),
			rules: makeRules({ finish: { km_basis: "points_km" } }),
			participant: makeParticipant({ sex: "M" }),
			activities: acts599,
			now: DEFAULT_NOW,
		});
		expect(byPointsBasis.stats?.finished).toBe(true);
	});

	it("Ca 14 [BR-02]: Hoạt động bắt đầu đúng 23:59:59 ngày cuối (start_at === end_at) vẫn thuộc sự kiện", () => {
		const lastSecondRun = makeActivity({
			id: 140,
			start_at: EVENT_END_AT,
			distance_m: 5000,
			moving_time_s: 1800,
			elapsed_time_s: 1800,
			first_seen_at: EVENT_END_AT + 1900,
		});
		const oneSecondTooLate = makeActivity({
			id: 141,
			start_at: EVENT_END_AT + 1,
			distance_m: 5000,
			moving_time_s: 1800,
			elapsed_time_s: 1800,
			first_seen_at: EVENT_END_AT + 1901,
		});

		const out = evaluate({
			event: makeEvent(),
			rules: makeRules(),
			participant: makeParticipant(),
			activities: [lastSecondRun, oneSecondTooLate],
			now: EVENT_END_AT + 3600,
		});

		expect(out.results).toHaveLength(1);
		expect(out.results[0]).toMatchObject({
			activity_id: 140,
			auto_status: "valid",
			local_date: "2026-12-31",
			counted_km: 5,
		});
	});

	it("Ca 15 [BR-02]: VĐV rời sự kiện (participant = null) trả results rỗng và stats = null", () => {
		const out = evaluate({
			event: makeEvent(),
			rules: makeRules(),
			participant: null,
			activities: [makeActivity({ id: 150 })],
			now: DEFAULT_NOW,
		});

		expect(out).toEqual({
			results: [],
			stats: null,
		});
	});
});

describe("Rule engine evaluate() — 6 nhóm ca chống gian lận (rule 13 §3, docs/09 §5–6, T2.2)", () => {
	it("AC-01 [RETYPED]: Hoạt động đổi môn từ Ride sang Run bị loại cứng RETYPED", () => {
		const out = evaluate({
			event: makeEvent(),
			rules: makeRules(),
			participant: makeParticipant(),
			activities: [
				makeActivity({
					id: 201,
					sport_type: "Run",
					previous_sport_types: ["Ride"],
				}),
			],
			now: DEFAULT_NOW,
		});

		expect(out.results[0]?.auto_status).toBe("rejected");
		expect(out.results[0]?.reasons).toContain("RETYPED");
		expect(out.stats?.total_km).toBe(0);
	});

	it("AC-02 [GEAR_IS_BIKE & POWER_METER]: Hoạt động gắn xe đạp (gear_id 'b...') hoặc cảm biến công suất thực bị loại cứng", () => {
		const bikeGear = makeActivity({ id: 202, gear_id: "b998877" });
		const powerMeter = makeActivity({
			id: 203,
			start_at: WED_MORNING_START + 3600,
			sport_type: "Ride",
			device_watts: true,
			avg_watts: 240,
		});
		const base = makeRules();

		const out = evaluate({
			event: makeEvent(),
			rules: makeRules({
				sports: {
					...base.sports,
					ride: {
						sport_types: ["Ride"],
						enabled: true,
						pace_min_s: 60,
						pace_max_s: 900,
						min_distance_km: 1,
					},
				},
			}),
			participant: makeParticipant(),
			activities: [bikeGear, powerMeter],
			now: DEFAULT_NOW,
		});

		expect(out.results[0]?.auto_status).toBe("rejected");
		expect(out.results[0]?.reasons).toContain("GEAR_IS_BIKE");
		expect(out.results[1]?.auto_status).toBe("rejected");
		expect(out.results[1]?.reasons).toContain("POWER_METER");
	});

	it("AC-02b [POWER_METER]: đồng hồ đo công suất khi chạy/đi bộ không bị loại", () => {
		const out = evaluate({
			event: makeEvent(),
			rules: makeRules(),
			participant: makeParticipant(),
			activities: [
				makeActivity({ id: 213, device_watts: true, avg_watts: 288 }),
				makeActivity({
					id: 214,
					start_at: WED_MORNING_START + 7200,
					sport_type: "TrailRun",
					device_watts: true,
					avg_watts: 260,
				}),
			],
			now: DEFAULT_NOW,
		});

		for (const result of out.results) {
			expect(result.reasons).not.toContain("POWER_METER");
			expect(result.auto_status).toBe("valid");
		}
	});

	it("AC-03a [COPIED_ROUTE cứng]: stream_hash khớp tuyệt đối người khác và cách > 5 phút → rejected COPIED_ROUTE", () => {
		const peer = makePeerHash({
			user_id: 999,
			activity_id: 8888,
			start_at: WED_MORNING_START - 600, // cách 10 phút (> 300s)
			stream_hash: "exact_stream_dup_hash",
			polyline_hash: "poly_dup_hash",
		});

		const out = evaluate({
			event: makeEvent(),
			rules: makeRules(),
			participant: makeParticipant({ user_id: 101 }),
			otherAthleteHashes: [peer],
			activities: [
				makeActivity({
					id: 204,
					start_at: WED_MORNING_START,
					stream_hash: "exact_stream_dup_hash",
					polyline_hash: "poly_dup_hash",
				}),
			],
			now: DEFAULT_NOW,
		});

		expect(out.results[0]?.auto_status).toBe("rejected");
		expect(out.results[0]?.reasons).toContain("COPIED_ROUTE");
	});

	it("AC-03b [COPIED_ROUTE mềm & chạy nhóm]: chỉ trùng polyline_hash cách > 5 phút → review (không loại); chạy chung ≤ 5 phút → valid", () => {
		const peerOlder = makePeerHash({
			user_id: 999,
			activity_id: 8889,
			start_at: WED_MORNING_START - 900, // cách 15 phút
			stream_hash: null,
			polyline_hash: "same_summary_polyline",
		});
		const peerGroupRun = makePeerHash({
			user_id: 998,
			activity_id: 8890,
			start_at: WED_MORNING_START + 120, // cách 2 phút (≤ 5 phút chạy nhóm)
			stream_hash: "group_stream_hash",
			polyline_hash: "group_poly_hash",
		});

		const polyOnlyOut = evaluate({
			event: makeEvent(),
			rules: makeRules(),
			participant: makeParticipant({ user_id: 101 }),
			otherAthleteHashes: [peerOlder],
			activities: [
				makeActivity({
					id: 205,
					start_at: WED_MORNING_START,
					stream_hash: null,
					polyline_hash: "same_summary_polyline",
				}),
			],
			now: DEFAULT_NOW,
		});
		expect(polyOnlyOut.results[0]?.auto_status).toBe("review");
		expect(polyOnlyOut.results[0]?.reasons).toContain("COPIED_ROUTE");

		const groupOut = evaluate({
			event: makeEvent(),
			rules: makeRules(),
			participant: makeParticipant({ user_id: 101 }),
			otherAthleteHashes: [peerGroupRun],
			activities: [
				makeActivity({
					id: 206,
					start_at: WED_MORNING_START,
					stream_hash: "group_stream_hash",
					polyline_hash: "group_poly_hash",
				}),
			],
			now: DEFAULT_NOW,
		});
		expect(groupOut.results[0]?.auto_status).toBe("valid");
		expect(groupOut.results[0]?.reasons).not.toContain("COPIED_ROUTE");
	});

	it("AC-04 [SPEED_IMPOSSIBLE]: peak_speed_60s > 8 m/s bị loại cứng; chỉ một điểm max_speed > 12 m/s thì chờ duyệt", () => {
		const byStreamPeak = makeActivity({
			id: 207,
			max_speed: 6.5,
			metrics: { peak_speed_60s: 8.4 },
		});
		const byDetailMaxSpeed = makeActivity({
			id: 208,
			start_at: WED_MORNING_START + 3600,
			max_speed: 12.5, // > 12 m/s khi fetch_streams = "off"
			metrics: null,
		});

		const out = evaluate({
			event: makeEvent(),
			rules: makeRules(),
			participant: makeParticipant(),
			activities: [byStreamPeak, byDetailMaxSpeed],
			now: DEFAULT_NOW,
		});

		expect(out.results[0]?.auto_status).toBe("rejected");
		expect(out.results[0]?.reasons).toContain("SPEED_IMPOSSIBLE");
		expect(out.results[1]?.auto_status).toBe("review");
		expect(out.results[1]?.reasons).toContain("MAX_SPEED");
		expect(out.results[1]?.reasons).not.toContain("SPEED_IMPOSSIBLE");

		// Tắt split_check vẫn không để đỉnh tốc độ vượt ngưỡng cao lọt thành hợp lệ
		const noSplitCheck = evaluate({
			event: makeEvent(),
			rules: makeRules({ split_check: { enabled: false } }),
			participant: makeParticipant(),
			activities: [byDetailMaxSpeed],
			now: DEFAULT_NOW,
		});
		expect(noSplitCheck.results[0]?.auto_status).toBe("review");
	});

	it("AC-05 [AUTO_PAUSE_ABUSE]: moving_time / elapsed_time < 0,6 chỉ cộng 15 điểm rủi ro, KHÔNG bị loại", () => {
		const out = evaluate({
			event: makeEvent(),
			rules: makeRules(),
			participant: makeParticipant(),
			activities: [
				makeActivity({
					id: 209,
					distance_m: 5000,
					moving_time_s: 1500, // 5:00/km
					elapsed_time_s: 3000, // ratio = 0.5 < 0.6
				}),
			],
			now: DEFAULT_NOW,
		});

		expect(out.results[0]).toMatchObject({
			activity_id: 209,
			auto_status: "valid",
			final_status: "valid",
			risk_score: 15,
			counted_km: 5,
		});
		expect(out.results[0]?.reasons).toContain("AUTO_PAUSE_ABUSE");
	});

	it("AC-06 [Người chạy nhanh thật không bị loại]: Pace 3:40/km có HR hợp lý và đồng hồ Garmin → valid, risk_score = 0", () => {
		// 10 km trong 2200s = 220s/km (3:40/km > pace_min_s 210s/km)
		const fastHonestRunner = makeActivity({
			id: 210,
			distance_m: 10000,
			moving_time_s: 2200,
			elapsed_time_s: 2215,
			device_name: "Garmin Forerunner 965",
			max_speed: 5.3, // ~19.1 km/h < 25 km/h
			has_heartrate: true,
			avg_hr: 174,
			max_hr: 188,
			hr_coverage: 0.99,
			hr_speed_corr: 0.78,
			hr_warmup_rise: 32,
			splits: Array.from({ length: 10 }, () => ({ d: 1000, t: 220 })),
		});

		const out = evaluate({
			event: makeEvent(),
			rules: makeRules(),
			participant: makeParticipant(),
			activities: [fastHonestRunner],
			now: DEFAULT_NOW,
		});

		expect(out.results[0]).toMatchObject({
			activity_id: 210,
			auto_status: "valid",
			final_status: "valid",
			reasons: [],
			risk_score: 0,
			counted_km: 10,
		});
	});
});

describe("Rule engine evaluate() — Ca biên nghiệp vụ & tính thuần (T2.2)", () => {
	it("BR-16: Hoạt động riêng tư (visibility = 'only_me') vẫn được chấm valid và cộng đủ km", () => {
		const out = evaluate({
			event: makeEvent(),
			rules: makeRules(),
			participant: makeParticipant(),
			activities: [
				makeActivity({
					id: 301,
					visibility: "only_me",
					distance_m: 7500,
					moving_time_s: 2700,
					elapsed_time_s: 2700,
				}),
			],
			now: DEFAULT_NOW,
		});

		expect(out.results[0]?.auto_status).toBe("valid");
		expect(out.stats?.total_km).toBe(7.5);
	});

	it("Rule 08: Tín hiệu mềm đơn lẻ không bao giờ rejected; tổng điểm rủi ro ≥ ngưỡng (25) chuyển sang review; thiếu HR/stream không bị coi là gian lận", () => {
		// STRAVA_FLAGGED = 30 điểm đơn lẻ → review (KHÔNG rejected)
		const flaggedOnly = makeActivity({ id: 302, flagged: true });
		// AUTO_PAUSE_ABUSE (15) + FILE_UPLOAD (15) = 30 ≥ 25 → review
		const combinedSoft = makeActivity({
			id: 303,
			start_at: WED_MORNING_START + 7200,
			moving_time_s: 1500,
			elapsed_time_s: 3000,
			device_name: null,
			external_id: "manual_upload.gpx",
		});
		// Chạy bằng điện thoại không có HR và không có stream → valid, risk_score = 0
		const phoneNoHr = makeActivity({
			id: 304,
			start_at: WED_MORNING_START + 14400,
			device_name: "Strava Android App",
			has_heartrate: false,
			avg_hr: null,
			max_hr: null,
			hr_coverage: null,
			hr_speed_corr: null,
			hr_warmup_rise: null,
			metrics: null,
		});

		const out = evaluate({
			event: makeEvent(),
			rules: makeRules(),
			participant: makeParticipant(),
			activities: [flaggedOnly, combinedSoft, phoneNoHr],
			now: DEFAULT_NOW,
		});

		expect(out.results[0]).toMatchObject({
			activity_id: 302,
			auto_status: "review",
			risk_score: 30,
		});
		expect(out.results[1]).toMatchObject({
			activity_id: 303,
			auto_status: "review",
			risk_score: 30,
		});
		expect(out.results[1]?.reasons).toEqual(
			expect.arrayContaining(["AUTO_PAUSE_ABUSE", "FILE_UPLOAD"]),
		);
		expect(out.results[2]).toMatchObject({
			activity_id: 304,
			auto_status: "valid",
			risk_score: 0,
		});
	});

	it("BR-09: review_counts = true cho phép tính tạm km của hoạt động review; review_counts = false thì không tính", () => {
		const reviewAct = makeActivity({
			id: 305,
			flagged: true, // 30 điểm → review
			distance_m: 6000,
			moving_time_s: 2160,
			elapsed_time_s: 2160,
		});

		const notCounted = evaluate({
			event: makeEvent(),
			rules: makeRules({ review_counts: false }),
			participant: makeParticipant(),
			activities: [reviewAct],
			now: DEFAULT_NOW,
		});
		const counted = evaluate({
			event: makeEvent(),
			rules: makeRules({ review_counts: true }),
			participant: makeParticipant(),
			activities: [reviewAct],
			now: DEFAULT_NOW,
		});

		expect(notCounted.results[0]?.counted_km).toBe(0);
		expect(notCounted.stats?.total_km).toBe(0);
		expect(counted.results[0]?.counted_km).toBe(6);
		expect(counted.stats?.total_km).toBe(6);
	});

	it("BR-02: count_before_join = false loại hoạt động diễn ra trước joined_at (BEFORE_JOIN); count_before_join = true vẫn tính", () => {
		const joinedLate = EVENT_START_AT + 5 * 86400; // tham gia ngày 06/12
		const runBeforeJoin = makeActivity({
			id: 306,
			start_at: WED_MORNING_START, // ngày 02/12 < joined_at
			distance_m: 5000,
		});
		const runAfterJoin = makeActivity({
			id: 307,
			start_at: joinedLate + 3600,
			first_seen_at: joinedLate + 5600,
			distance_m: 8000,
			moving_time_s: 2880,
			elapsed_time_s: 2880,
		});

		const disallowed = evaluate({
			event: makeEvent(),
			rules: makeRules({ count_before_join: false }),
			participant: makeParticipant({ joined_at: joinedLate }),
			activities: [runBeforeJoin, runAfterJoin],
			now: DEFAULT_NOW,
		});
		expect(disallowed.results[0]?.auto_status).toBe("rejected");
		expect(disallowed.results[0]?.reasons).toContain("BEFORE_JOIN");
		expect(disallowed.results[1]?.auto_status).toBe("valid");
		expect(disallowed.stats?.total_km).toBe(8);

		const allowed = evaluate({
			event: makeEvent(),
			rules: makeRules({ count_before_join: true }),
			participant: makeParticipant({ joined_at: joinedLate }),
			activities: [runBeforeJoin, runAfterJoin],
			now: DEFAULT_NOW,
		});
		expect(allowed.stats?.total_km).toBe(13);
	});

	it("B6 [wearable_required_above_km]: Khi tổng km vượt ngưỡng, hoạt động điện thoại chuyển sang review NO_WEARABLE và tính lại stats", () => {
		const watchRun = makeActivity({
			id: 308,
			start_at: WED_MORNING_START,
			distance_m: 8000,
			moving_time_s: 2880,
			elapsed_time_s: 2880,
			device_name: "COROS PACE 3",
		});
		const phoneRun = makeActivity({
			id: 309,
			start_at: WED_MORNING_START + 86400,
			first_seen_at: WED_MORNING_START + 86400 + 2500,
			distance_m: 5000,
			moving_time_s: 1800,
			elapsed_time_s: 1800,
			device_name: "Strava iPhone App",
		});

		const out = evaluate({
			event: makeEvent(),
			rules: makeRules({
				wearable_required_above_km: 10,
				review_counts: false,
			}),
			participant: makeParticipant(),
			activities: [watchRun, phoneRun],
			now: DEFAULT_NOW,
		});

		expect(out.results[0]).toMatchObject({
			activity_id: 308,
			auto_status: "valid",
			counted_km: 8,
		});
		expect(out.results[1]).toMatchObject({
			activity_id: 309,
			auto_status: "review",
			counted_km: 0,
		});
		expect(out.results[1]?.reasons).toContain("NO_WEARABLE");
		expect(out.stats?.total_km).toBe(8);
	});

	it("Tính thuần & tất định: chạy evaluate() hai lần cùng input cho cùng output, không mutate input và không gọi Date.now()", () => {
		const dateNowSpy = vi.spyOn(Date, "now");
		try {
			const input = {
				event: makeEvent(),
				rules: makeRules({ daily_cap_km: 12 }),
				participant: makeParticipant(),
				activities: [
					makeActivity({ id: 311, start_at: WED_MORNING_START + 3600 }),
					makeActivity({ id: 310, start_at: WED_MORNING_START }),
				],
				overrides: new Map<number, OverrideStatus>([[311, "rejected"]]),
				now: DEFAULT_NOW,
			};
			const snapshotBefore = structuredClone({
				event: input.event,
				rules: input.rules,
				participant: input.participant,
				activities: input.activities,
			});

			const out1 = evaluate(input);
			const out2 = evaluate(input);

			expect(out2).toEqual(out1);
			expect({
				event: input.event,
				rules: input.rules,
				participant: input.participant,
				activities: input.activities,
			}).toEqual(snapshotBefore);
			expect(dateNowSpy).not.toHaveBeenCalled();
		} finally {
			dateNowSpy.mockRestore();
		}
	});
});
