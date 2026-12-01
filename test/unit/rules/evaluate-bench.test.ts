import { describe, expect, it } from "vitest";
import { evaluate } from "../../../src/rules/evaluate";
import {
	DEFAULT_NOW,
	EVENT_START_AT,
	makeActivity,
	makeEvent,
	makeParticipant,
	makePeerHash,
	makeRules,
} from "./fixtures";

describe("Rule engine evaluate() — benchmark 100 hoạt động/VĐV (T2.3)", () => {
	it("chấm 100 hoạt động trong runtime Workers (cảnh báo nếu > 2 ms, không làm đỏ CI do nhiễu máy)", () => {
		const event = makeEvent({
			start_at: EVENT_START_AT,
			end_at: EVENT_START_AT + 60 * 86400,
		});
		const rules = makeRules({ daily_cap_km: 30 });
		const participant = makeParticipant();
		const peers = [
			makePeerHash({ user_id: 301, activity_id: 9901 }),
			makePeerHash({ user_id: 302, activity_id: 9902 }),
		];

		// 100 hoạt động rải qua 50 ngày (2 buổi/ngày, trộn đồng hồ/điện thoại/split nhanh)
		const activities = Array.from({ length: 100 }, (_, i) => {
			const dayOffset = Math.floor(i / 2);
			const isMorning = i % 2 === 0;
			const startAt =
				EVENT_START_AT + dayOffset * 86400 + (isMorning ? 6 : 18) * 3600;
			return makeActivity({
				id: 5000 + i,
				start_at: startAt,
				distance_m: isMorning ? 6000 : 4000,
				moving_time_s: isMorning ? 2100 : 1440,
				elapsed_time_s: isMorning ? 2120 : 1460,
				first_seen_at: startAt + 2400,
				device_name:
					i % 5 === 0 ? "Strava iPhone App" : "Garmin Forerunner 265",
				polyline_hash: `poly_bench_${i}`,
			});
		});

		// Warm-up V8 JIT + Intl.DateTimeFormat cache
		const warmup = evaluate({
			event,
			rules,
			participant,
			activities,
			otherAthleteHashes: peers,
			now: DEFAULT_NOW,
		});
		expect(warmup.results).toHaveLength(100);
		expect(warmup.stats?.valid_days).toBe(50);

		const iterations = 10;
		const t0 = performance.now();
		for (let k = 0; k < iterations; k++) {
			evaluate({
				event,
				rules,
				participant,
				activities,
				otherAthleteHashes: peers,
				now: DEFAULT_NOW,
			});
		}
		const avgMs = (performance.now() - t0) / iterations;

		if (avgMs > 2) {
			console.warn(
				`[PERF WARNING] evaluate(100 activities) averaged ${avgMs.toFixed(2)} ms (> 2 ms target)`,
			);
		}
		expect(warmup.stats?.finished).toBe(true);
	});
});
