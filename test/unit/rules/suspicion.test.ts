import { describe, expect, it, vi } from "vitest";
import {
	type EvaluatedActivityResult,
	evaluate,
	type OverrideStatus,
} from "../../../src/rules/evaluate";
import { REASON_DEFINITIONS, resolveReason } from "../../../src/rules/reasons";
import { computeSuspicion } from "../../../src/rules/suspicion";
import {
	DEFAULT_NOW,
	makeActivity,
	makeEvent,
	makeParticipant,
	makePeerHash,
	makeRules,
	WED_MORNING_START,
} from "./fixtures";

const DAY_S = 86_400;

function makeSuspicionRules(
	overrides: Partial<ReturnType<typeof makeRules>["suspicion"]> = {},
) {
	const base = makeRules();
	return {
		...base,
		suspicion: {
			...base.suspicion,
			...overrides,
		},
	};
}

describe("T4.7 — computeSuspicion() hàm thuần & hold_new trong evaluate() (docs/10 §2, §10)", () => {
	it("Ca 01 [docs/10 §10 #1]: Một hoạt động review đơn lẻ có điểm nghi vấn < 30, mức 'ok' (không gắn cờ)", () => {
		const act = makeActivity({
			id: 101,
			start_at: DEFAULT_NOW - 3600,
			first_seen_at: DEFAULT_NOW - 1800,
			splits: [
				{ d: 1000, t: 410 },
				{ d: 1000, t: 410 },
				{ d: 1000, t: 150 }, // SPLIT_TOO_FAST = 15 điểm -> review
				{ d: 1000, t: 415 },
				{ d: 1000, t: 415 },
			],
		});

		const evalOut = evaluate({
			event: makeEvent(),
			rules: makeSuspicionRules(),
			participant: makeParticipant(),
			activities: [act],
			now: DEFAULT_NOW,
		});

		expect(evalOut.results[0]?.final_status).toBe("review");
		expect(evalOut.results[0]?.risk_score).toBe(15);

		const sus = computeSuspicion({
			results: evalOut.results,
			activities: [act],
			rules: makeSuspicionRules(),
			now: DEFAULT_NOW,
		});

		expect(sus.score).toBeGreaterThan(0);
		expect(sus.score).toBeLessThan(30);
		expect(sus.level).toBe("ok");
		// age = 3600s = 1/168 chu kỳ bán rã 7 ngày: 15 * 0.5^(1/168) ≈ 14.94
		expect(sus.reasons).toEqual([
			{
				code: "SPLIT_TOO_FAST",
				points: expect.closeTo(14.94, 2),
				activity_id: 101,
			},
		]);
	});

	it("Ca 02 [docs/10 §10 #2, BR-17]: COPIED_ROUTE cộng 50 điểm (tối đa 1 lần/sự kiện) → mức 'watch'; thêm tín hiệu nữa → 'suspect' và trần 100", () => {
		const peer1 = makePeerHash({
			user_id: 999,
			activity_id: 8001,
			start_at: WED_MORNING_START - 7200,
			stream_hash: "copied_stream_1",
			polyline_hash: "copied_poly_1",
		});
		const peer2 = makePeerHash({
			user_id: 998,
			activity_id: 8002,
			start_at: WED_MORNING_START - 7200,
			stream_hash: "copied_stream_2",
			polyline_hash: "copied_poly_2",
		});

		const copiedAct1 = makeActivity({
			id: 201,
			start_at: WED_MORNING_START,
			stream_hash: "copied_stream_1",
			polyline_hash: "copied_poly_1",
		});
		const copiedAct2 = makeActivity({
			id: 202,
			start_at: WED_MORNING_START + 7200,
			stream_hash: "copied_stream_2",
			polyline_hash: "copied_poly_2",
		});

		const rules = makeSuspicionRules();
		const evalWatch = evaluate({
			event: makeEvent(),
			rules,
			participant: makeParticipant(),
			activities: [copiedAct1, copiedAct2],
			otherAthleteHashes: [peer1, peer2],
			now: WED_MORNING_START + 10_000,
		});

		// Dù có 2 hoạt động COPIED_ROUTE, pattern COPIED_ROUTE chỉ cộng 1 lần (+50) -> watch
		const watchSus = computeSuspicion({
			results: evalWatch.results,
			activities: [copiedAct1, copiedAct2],
			rules,
			now: WED_MORNING_START + 10_000,
		});

		expect(watchSus.score).toBe(50);
		expect(watchSus.level).toBe("watch");
		expect(watchSus.reasons).toEqual([
			{ code: "COPIED_ROUTE", points: 50, activity_id: 201 },
		]);

		// Thêm 1 hoạt động có tín hiệu mềm AUTO_PAUSE_ABUSE (15 điểm) -> 50 + 15 = 65 >= 60 -> suspect
		const extraSignalAct = makeActivity({
			id: 203,
			start_at: WED_MORNING_START + 10_000,
			first_seen_at: WED_MORNING_START + 12_000,
			moving_time_s: 1500,
			elapsed_time_s: 3000, // 0.5 < 0.6 -> AUTO_PAUSE_ABUSE (15)
		});
		const evalSuspect = evaluate({
			event: makeEvent(),
			rules,
			participant: makeParticipant(),
			activities: [copiedAct1, extraSignalAct],
			otherAthleteHashes: [peer1],
			now: WED_MORNING_START + 12_000,
		});

		const suspectOut = computeSuspicion({
			results: evalSuspect.results,
			activities: [copiedAct1, extraSignalAct],
			rules,
			now: WED_MORNING_START + 12_000,
		});

		// 50 (COPIED_ROUTE) + 15 * 0.5^(2000 / (7 * 86400)) ≈ 64.97 >= 60 -> suspect
		expect(suspectOut.score).toBeCloseTo(64.97, 2);
		expect(suspectOut.score).toBeGreaterThanOrEqual(60);
		expect(suspectOut.level).toBe("suspect");

		// BR-17: Kể cả chồng nhiều pattern vượt 100 điểm (COPIED_ROUTE 50 + RETYPED 40 + SPEED_IMPOSSIBLE 30 = 120),
		// hàm chỉ trả gợi ý tối đa score = 100, level = "suspect" (không tồn tại mức "blocked").
		const retypedSpeedAct = makeActivity({
			id: 204,
			start_at: WED_MORNING_START + 14_000,
			previous_sport_types: ["Ride"],
			metrics: { peak_speed_60s: 9 }, // > 8 m/s -> SPEED_IMPOSSIBLE
			flagged: true, // +30 risk
		});
		const evalMax = evaluate({
			event: makeEvent(),
			rules,
			participant: makeParticipant(),
			activities: [copiedAct1, retypedSpeedAct],
			otherAthleteHashes: [peer1],
			now: WED_MORNING_START + 14_000,
		});
		const maxSus = computeSuspicion({
			results: evalMax.results,
			activities: [copiedAct1, retypedSpeedAct],
			rules,
			now: WED_MORNING_START + 14_000,
		});

		expect(maxSus.score).toBe(100);
		expect(maxSus.level).toBe("suspect");
	});

	it("Ca 04 [docs/10 §10 #4]: Điểm rủi ro hoạt động giảm theo hàm mũ nửa đời 7 ngày; sau 14 ngày còn đúng ≤ 25%", () => {
		const t0 = WED_MORNING_START;
		const flaggedAct = makeActivity({
			id: 401,
			start_at: t0,
			first_seen_at: t0 + 1900,
			flagged: true, // STRAVA_FLAGGED = 30 điểm
			moving_time_s: 1500,
			elapsed_time_s: 3000, // AUTO_PAUSE_ABUSE = 15 điểm -> tổng risk = 45
		});

		const rules = makeSuspicionRules({ decay_half_life_days: 7 });
		const evalOut = evaluate({
			event: makeEvent(),
			rules,
			participant: makeParticipant(),
			activities: [flaggedAct],
			now: t0,
		});
		expect(evalOut.results[0]?.risk_score).toBe(45);

		const atDay0 = computeSuspicion({
			results: evalOut.results,
			activities: [flaggedAct],
			rules,
			now: t0,
		});
		const atDay7 = computeSuspicion({
			results: evalOut.results,
			activities: [flaggedAct],
			rules,
			now: t0 + 7 * DAY_S,
		});
		const atDay14 = computeSuspicion({
			results: evalOut.results,
			activities: [flaggedAct],
			rules,
			now: t0 + 14 * DAY_S,
		});

		expect(atDay0.score).toBe(45);
		expect(atDay0.level).toBe("watch");

		// Sau 7 ngày (1 chu kỳ bán rã): 45 * 0.5 = 22.5 (< 30 -> hạ về 'ok')
		expect(atDay7.score).toBe(22.5);
		expect(atDay7.level).toBe("ok");

		// Sau 14 ngày (2 chu kỳ bán rã): 45 * 0.25 = 11.25 (đúng 25% điểm ban đầu)
		expect(atDay14.score).toBe(11.25);
		expect(atDay14.score).toBeLessThanOrEqual(atDay0.score * 0.25);
		expect(atDay14.level).toBe("ok");
	});

	it("Ca 14 [docs/10 §10 #14]: Clear pattern miễn cộng điểm trong 14 ngày (pattern mới vẫn tính); hết 14 ngày tính lại bình thường", () => {
		const t0 = WED_MORNING_START;
		const peer = makePeerHash({
			user_id: 777,
			activity_id: 9100,
			start_at: t0 - 7200,
			stream_hash: "stream_dup_peer",
			polyline_hash: "poly_dup_peer",
		});
		const copiedAct = makeActivity({
			id: 1401,
			start_at: t0,
			stream_hash: "stream_dup_peer",
			polyline_hash: "poly_dup_peer",
		});
		const gpsJumpAct = makeActivity({
			id: 1402,
			start_at: t0 + 3600,
			metrics: { gps_jump_count: 5 }, // GPS_JUMPS = 20 điểm
		});

		const rules = makeSuspicionRules();
		const evalOut = evaluate({
			event: makeEvent(),
			rules,
			participant: makeParticipant(),
			activities: [copiedAct, gpsJumpAct],
			otherAthleteHashes: [peer],
			now: t0 + 3600,
		});

		const clearUntil = t0 + 14 * DAY_S;

		// Trong thời hạn 14 ngày (now < clearUntil): miễn COPIED_ROUTE và GPS_JUMPS -> 0 điểm
		const duringClear = computeSuspicion({
			results: evalOut.results,
			activities: [copiedAct, gpsJumpAct],
			clearedPatterns: {
				COPIED_ROUTE: clearUntil,
				GPS_JUMPS: clearUntil,
			},
			rules,
			now: t0 + 2 * DAY_S,
		});
		expect(duringClear).toEqual({
			score: 0,
			level: "ok",
			reasons: [],
		});

		// Nếu xuất hiện pattern KHÁC (RETYPED +40) trong khi COPIED_ROUTE đang được miễn -> vẫn cộng 40 điểm
		const retypedAct = makeActivity({
			id: 1403,
			start_at: t0 + 2 * DAY_S,
			previous_sport_types: ["Ride"],
		});
		const evalWithNewPattern = evaluate({
			event: makeEvent(),
			rules,
			participant: makeParticipant(),
			activities: [copiedAct, retypedAct],
			otherAthleteHashes: [peer],
			now: t0 + 2 * DAY_S,
		});
		const withNewPattern = computeSuspicion({
			results: evalWithNewPattern.results,
			activities: [copiedAct, retypedAct],
			clearedPatterns: { COPIED_ROUTE: clearUntil },
			rules,
			now: t0 + 2 * DAY_S,
		});
		expect(withNewPattern.score).toBe(40);
		expect(withNewPattern.level).toBe("watch");
		expect(withNewPattern.reasons).toEqual([
			{ code: "RETYPED", points: 40, activity_id: 1403 },
		]);

		// Đúng mốc hết 14 ngày (cleared_until <= now): COPIED_ROUTE được tính lại bình thường (+50)
		const afterExpiry = computeSuspicion({
			results: evalOut.results,
			activities: [copiedAct, gpsJumpAct],
			clearedPatterns: {
				COPIED_ROUTE: clearUntil,
				GPS_JUMPS: clearUntil,
			},
			rules,
			now: clearUntil,
		});
		expect(afterExpiry.score).toBeGreaterThanOrEqual(50);
		expect(afterExpiry.level).toBe("watch");
		expect(afterExpiry.reasons.some((r) => r.code === "COPIED_ROUTE")).toBe(
			true,
		);
	});

	it("BR-14 & Pattern Sprint 4 (docs/20 §8.9): Admin override 'valid' = 0 điểm; REPEATED_REVIEW (≥3 review/7 ngày) & DUPLICATE_SELF (trùng stream_hash chưa xoá)", () => {
		const t0 = WED_MORNING_START + 10 * DAY_S;
		const peer = makePeerHash({
			user_id: 888,
			activity_id: 9200,
			start_at: t0 - 7200,
			stream_hash: "peer_route_x",
			polyline_hash: "peer_poly_x",
		});

		// Hoạt động bị COPIED_ROUTE + STRAVA_FLAGGED nhưng đã được admin override 'valid' -> 0 điểm rủi ro & không cộng pattern!
		const overriddenAct = makeActivity({
			id: 501,
			start_at: t0 - 3600,
			stream_hash: "peer_route_x",
			polyline_hash: "peer_poly_x",
			flagged: true,
		});
		const overrides = new Map<number, OverrideStatus>([[501, "valid"]]);
		const rules = makeSuspicionRules({
			watch_at: 25,
			suspect_at: 55,
		});

		const evalOverridden = evaluate({
			event: makeEvent(),
			rules,
			participant: makeParticipant(),
			activities: [overriddenAct],
			overrides,
			otherAthleteHashes: [peer],
			now: t0,
		});

		const susOverridden = computeSuspicion({
			results: evalOverridden.results,
			activities: [overriddenAct],
			overrides,
			rules,
			now: t0,
		});
		expect(susOverridden).toEqual({ score: 0, level: "ok", reasons: [] });

		// REPEATED_REVIEW: 3 hoạt động review trong cửa sổ 7 ngày [now - 7d, now] (1 bài cũ > 7 ngày không tính) + DUPLICATE_SELF
		const oldReview = makeActivity({
			id: 510,
			start_at: t0 - 9 * DAY_S,
			max_speed: 9.5, // 34.2 km/h > 32 km/h -> MAX_SPEED (directReview, 0 soft points)
		});
		const rev1 = makeActivity({
			id: 511,
			start_at: t0 - 5 * DAY_S,
			max_speed: 9.5,
		});
		const rev2 = makeActivity({
			id: 512,
			start_at: t0 - 3 * DAY_S,
			max_speed: 9.5,
			stream_hash: "self_dup_hash",
		});
		const rev3 = makeActivity({
			id: 513,
			start_at: t0 - 1 * DAY_S,
			max_speed: 9.5,
		});
		const selfDup2 = makeActivity({
			id: 514,
			start_at: t0 - 12 * 3600,
			stream_hash: "self_dup_hash", // trùng với 512 -> DUPLICATE_SELF (+20)
		});
		const deletedDup = makeActivity({
			id: 515,
			start_at: t0 - 6 * 3600,
			stream_hash: "deleted_only_hash",
			deleted_at: t0 - 3600,
		});
		const liveSingle = makeActivity({
			id: 516,
			start_at: t0 - 4 * 3600,
			stream_hash: "deleted_only_hash", // cặp còn lại đã xoá mềm nên KHÔNG tính DUPLICATE_SELF cho hash này
		});

		const evalPatterns = evaluate({
			event: makeEvent(),
			rules,
			participant: makeParticipant(),
			activities: [
				oldReview,
				rev1,
				rev2,
				rev3,
				selfDup2,
				deletedDup,
				liveSingle,
			],
			now: t0,
		});

		const susPatterns = computeSuspicion({
			results: evalPatterns.results,
			activities: [
				oldReview,
				rev1,
				rev2,
				rev3,
				selfDup2,
				deletedDup,
				liveSingle,
			],
			rules,
			now: t0,
		});

		// REPEATED_REVIEW (+20) + DUPLICATE_SELF (+20) = 40; với watch_at=25, suspect_at=55 -> 'watch'
		expect(susPatterns.score).toBe(40);
		expect(susPatterns.level).toBe("watch");
		expect(susPatterns.reasons).toEqual([
			{ code: "DUPLICATE_SELF", points: 20 },
			{ code: "REPEATED_REVIEW", points: 20 },
		]);

		// Khi suspicion.enabled = false -> luôn trả 0 / 'ok' / []
		const disabledSus = computeSuspicion({
			results: evalPatterns.results,
			activities: [rev1, rev2, rev3, selfDup2],
			rules: makeSuspicionRules({ enabled: false }),
			now: t0,
		});
		expect(disabledSus).toEqual({ score: 0, level: "ok", reasons: [] });
	});

	it("Ca 03 [docs/10 §10 #3]: action_on_suspect = 'hold_new' giữ hoạt động mới (first_seen_at > suspicionHoldAfter) sang review kèm HELD_SUSPECT; hoạt động cũ giữ nguyên", () => {
		// Kiểm tra mã lý do HELD_SUSPECT trung tính, không lộ chữ 'nghi vấn'
		expect(REASON_DEFINITIONS.HELD_SUSPECT).toEqual({
			code: "HELD_SUSPECT",
			kind: "info",
			points: 0,
			directReview: false,
			labelVi: "Hoạt động mới đang chờ BTC kiểm tra thủ công",
		});
		expect(resolveReason("HELD_SUSPECT")?.kind).toBe("info");

		const flaggedAt = WED_MORNING_START + 2 * DAY_S;

		const oldValidAct = makeActivity({
			id: 301,
			start_at: WED_MORNING_START,
			first_seen_at: WED_MORNING_START + 2000, // <= flaggedAt -> giữ nguyên valid
			distance_m: 6000,
			moving_time_s: 2160,
			elapsed_time_s: 2160,
		});
		const boundaryAct = makeActivity({
			id: 302,
			start_at: WED_MORNING_START + DAY_S,
			first_seen_at: flaggedAt, // == flaggedAt -> giữ nguyên valid
			distance_m: 4000,
			moving_time_s: 1440,
			elapsed_time_s: 1440,
		});
		const newValidAct = makeActivity({
			id: 303,
			start_at: WED_MORNING_START + 3 * DAY_S,
			first_seen_at: flaggedAt + 3600, // > flaggedAt -> chuyển review + HELD_SUSPECT
			distance_m: 8000,
			moving_time_s: 2880,
			elapsed_time_s: 2880,
		});
		const newApprovedByAdminAct = makeActivity({
			id: 304,
			start_at: WED_MORNING_START + 4 * DAY_S,
			first_seen_at: flaggedAt + 2 * DAY_S, // > flaggedAt nhưng admin đã override 'valid' (BR-14)
			distance_m: 5000,
			moving_time_s: 1800,
			elapsed_time_s: 1800,
		});

		const holdRules = makeSuspicionRules({ action_on_suspect: "hold_new" });
		const outHold = evaluate({
			event: makeEvent(),
			rules: holdRules,
			participant: makeParticipant(),
			activities: [
				oldValidAct,
				boundaryAct,
				newValidAct,
				newApprovedByAdminAct,
			],
			overrides: new Map<number, OverrideStatus>([[304, "valid"]]),
			suspicionHoldAfter: flaggedAt,
			now: flaggedAt + 3 * DAY_S,
		});

		expect(outHold.results[0]).toMatchObject({
			activity_id: 301,
			auto_status: "valid",
			final_status: "valid",
			counted_km: 6,
		});
		expect(outHold.results[0]?.reasons).not.toContain("HELD_SUSPECT");

		expect(outHold.results[1]).toMatchObject({
			activity_id: 302,
			auto_status: "valid",
			final_status: "valid",
			counted_km: 4,
		});

		expect(outHold.results[2]).toMatchObject({
			activity_id: 303,
			auto_status: "review",
			final_status: "review",
			risk_score: 0,
			counted_km: 0,
		});
		expect(outHold.results[2]?.reasons).toContain("HELD_SUSPECT");

		expect(outHold.results[3]).toMatchObject({
			activity_id: 304,
			auto_status: "review",
			final_status: "valid",
			counted_km: 5,
		});
		expect(outHold.results[3]?.reasons).toEqual(
			expect.arrayContaining(["HELD_SUSPECT", "OVERRIDE"]),
		);

		// Tổng km chỉ tính bài 301 (6) + 302 (4) + 304 đã duyệt (5) = 15 km; bài 303 bị giữ tạm chưa cộng
		expect(outHold.stats?.total_km).toBe(15);

		// Với action_on_suspect = 'flag_only', dù truyền suspicionHoldAfter thì bài 303 vẫn 'valid'
		const outFlagOnly = evaluate({
			event: makeEvent(),
			rules: makeSuspicionRules({ action_on_suspect: "flag_only" }),
			participant: makeParticipant(),
			activities: [oldValidAct, newValidAct],
			suspicionHoldAfter: flaggedAt,
			now: flaggedAt + 3 * DAY_S,
		});
		expect(outFlagOnly.results[1]?.final_status).toBe("valid");
		expect(outFlagOnly.stats?.total_km).toBe(14);

		// Khi không truyền suspicionHoldAfter nhưng các bài trước đó trong cùng lượt chấm đã vượt suspect_at (60),
		// bài mới hơn tự động bị giữ sang review kèm HELD_SUSPECT, bài cũ hơn giữ nguyên valid
		const triggerSuspectAct = makeActivity({
			id: 305,
			start_at: WED_MORNING_START + DAY_S,
			first_seen_at: flaggedAt,
			previous_sport_types: ["Ride"], // RETYPED +40
			metrics: { peak_speed_60s: 9 }, // SPEED_IMPOSSIBLE +30 => tổng 70 >= 60 tại flaggedAt
		});
		const outAutoInferred = evaluate({
			event: makeEvent(),
			rules: holdRules,
			participant: makeParticipant(),
			activities: [oldValidAct, triggerSuspectAct, newValidAct],
			now: flaggedAt + 3 * DAY_S,
		});
		expect(outAutoInferred.results[0]?.final_status).toBe("valid");
		expect(outAutoInferred.results[1]?.final_status).toBe("rejected");
		expect(outAutoInferred.results[2]?.final_status).toBe("review");
		expect(outAutoInferred.results[2]?.reasons).toContain("HELD_SUSPECT");
		expect(outAutoInferred.stats?.total_km).toBe(6);
	});

	it("Tính thuần & tất định: computeSuspicion() không gọi Date.now(), không mutate input và cho cùng kết quả khi chạy lại", () => {
		const dateNowSpy = vi.spyOn(Date, "now");
		try {
			const act = makeActivity({ id: 901, start_at: WED_MORNING_START });
			const results: EvaluatedActivityResult[] = [
				{
					activity_id: 901,
					auto_status: "review",
					final_status: "review",
					reasons: ["GPS_JUMPS"],
					risk_score: 20,
					local_date: "2026-12-02",
					distance_km: 5,
					counted_km: 0,
					multiplier: 1,
					points_km: 0,
				},
			];
			const rules = makeSuspicionRules();
			const snapshot = structuredClone({ act, results, rules });

			const out1 = computeSuspicion({
				results,
				activities: [act],
				rules,
				now: WED_MORNING_START + DAY_S,
			});
			const out2 = computeSuspicion({
				results,
				activities: [act],
				rules,
				now: WED_MORNING_START + DAY_S,
			});

			expect(out2).toEqual(out1);
			expect({ act, results, rules }).toEqual(snapshot);
			expect(dateNowSpy).not.toHaveBeenCalled();
		} finally {
			dateNowSpy.mockRestore();
		}
	});
});
