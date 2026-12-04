/**
 * Lấy `/activities/{id}/streams` từ Strava v3, tính chỉ số chống gian lận dẫn xuất và bỏ luồng thô ngay lập tức
 * (T2.11 — docs/09 §3–4 & §6b, docs/18 §8.8–8.9, rule 07, rule 08).
 * - Chỉ gọi cho hoạt động đã qua luật cứng (`auto_status !== 'rejected'`), theo `anti_cheat.fetch_streams` và quota.
 * - Khi sát quota (`>= 80%`): chỉ gọi nếu `risk_score >= 15`, VĐV trong top 20 BXH, hoặc cự ly `> 15 km`.
 * - Mảng `latlng`, `heartrate`, `velocity_smooth`, `cadence`, `altitude`, `time`, `distance`, `moving` chỉ sống trong RAM
 *   của hàm `computeStreamMetrics` rồi được giải phóng ngay, tuyệt đối không ghi D1 hay log.
 */

import { parseRules, type Rules } from "@shared/rules";
import { z } from "zod";
import { prepareUpdateActivityStreams } from "../activities/repo";
import type { Env } from "../env";
import type { ActivityStatus, StreamDerivedMetrics } from "../rules/evaluate";
import {
	type EvaluateUserAllEventsResult,
	evaluateUserAllEvents,
} from "../scoring/evaluate-user";
import {
	isNearLimit,
	NEAR_LIMIT_RATIO,
	RateLimitedError,
	type RateLimitInfo,
	StravaApiError,
	StravaClient,
} from "./client";
import { sha256Hex } from "./mapper";

export const STRAVA_STREAM_KEYS =
	"time,distance,velocity_smooth,heartrate,cadence,altitude,latlng,moving";

// Ngưỡng ưu tiên gọi streams khi sát quota (> 80%) theo docs/09 §4 & rule 08
export const NEAR_LIMIT_MIN_RISK_SCORE = 15;
export const NEAR_LIMIT_TOP_RANK = 20;
export const NEAR_LIMIT_MIN_DISTANCE_KM = 15;

const EARTH_RADIUS_METERS = 6_371_000;
const PEAK_WINDOW_SECONDS = 60;
const MIN_WARMUP_ACTIVITY_SECONDS = 180;
const MIN_CORR_ACTIVITY_SECONDS = 120;
const POST_WARMUP_OFFSET_SECONDS = 120;
const HR_CORRELATION_LAGS_SECONDS = [0, 10, 15, 20, 30] as const;

export const stravaStreamsResponseSchema = z.object({
	time: z.object({ data: z.array(z.number().finite()) }).optional(),
	distance: z.object({ data: z.array(z.number().finite()) }).optional(),
	velocity_smooth: z.object({ data: z.array(z.number().finite()) }).optional(),
	heartrate: z
		.object({ data: z.array(z.number().finite().nullable()) })
		.optional(),
	cadence: z
		.object({ data: z.array(z.number().finite().nullable()) })
		.optional(),
	watts: z.object({ data: z.array(z.number().finite().nullable()) }).optional(),
	altitude: z.object({ data: z.array(z.number().finite()) }).optional(),
	grade_smooth: z
		.object({ data: z.array(z.number().finite().nullable()) })
		.optional(),
	temp: z.object({ data: z.array(z.number().finite().nullable()) }).optional(),
	latlng: z
		.object({
			data: z.array(z.tuple([z.number().finite(), z.number().finite()])),
		})
		.optional(),
	moving: z.object({ data: z.array(z.boolean()) }).optional(),
});

export type StravaStreamsPayload = z.infer<typeof stravaStreamsResponseSchema>;

export interface ComputeStreamMetricsOptions {
	/** Ngưỡng tốc độ m/s để tính `pct_time_over_x` (mặc định `6` m/s theo `DEFAULT_ANTI_CHEAT`). */
	readonly speedShareThresholdMs?: number;
	/** Ngưỡng tốc độ nhảy điểm GPS m/s để đếm `gps_jump_count` (mặc định `12` m/s). */
	readonly gpsJumpSpeedMs?: number;
}

export interface ComputedStreamSummary {
	readonly streamHash: string | null;
	readonly metrics: StreamDerivedMetrics | null;
	readonly hrCoverage: number | null;
	readonly hrSpeedCorr: number | null;
	readonly hrWarmupRise: number | null;
}

export interface ShouldFetchStreamsParams {
	readonly rules: Rules;
	readonly autoStatus: ActivityStatus;
	readonly riskScore: number;
	readonly distanceKm: number;
	readonly streamsCheckedAt: number | null;
	readonly rateLimit: RateLimitInfo | null;
	readonly isInTop20: boolean;
	readonly nearLimitRatio?: number;
}

function round4(val: number): number {
	const r = Math.round(val * 10_000) / 10_000;
	return Object.is(r, -0) ? 0 : r;
}

function round2(val: number): number {
	const r = Math.round(val * 100) / 100;
	return Object.is(r, -0) ? 0 : r;
}

function haversineMeters(
	lat1: number,
	lng1: number,
	lat2: number,
	lng2: number,
): number {
	const toRad = Math.PI / 180;
	const dLat = (lat2 - lat1) * toRad;
	const dLng = (lng2 - lng1) * toRad;
	const sinLat = Math.sin(dLat / 2);
	const sinLng = Math.sin(dLng / 2);
	const a =
		sinLat * sinLat +
		Math.cos(lat1 * toRad) * Math.cos(lat2 * toRad) * sinLng * sinLng;
	return 2 * EARTH_RADIUS_METERS * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function quantizeCoord10m(coord: number): string {
	const rounded = Math.round(coord * 10_000) / 10_000;
	return (Object.is(rounded, -0) ? 0 : rounded).toFixed(4);
}

/**
 * Băm SHA-256 luồng `latlng` đã lượng tử hoá lưới ~10 m (`0.0001°`), gộp các điểm đứng yên liên tiếp.
 * Không giữ lại toạ độ gốc.
 */
export async function computeStreamHash(
	latlng: readonly (readonly [number, number])[] | undefined,
): Promise<string | null> {
	if (!latlng || latlng.length < 2) return null;

	const cells: string[] = [];
	let prevCell = "";
	for (const pair of latlng) {
		const [lat, lng] = pair;
		if (lat < -90 || lat > 90 || lng < -180 || lng > 180) continue;
		const cell = `${quantizeCoord10m(lat)},${quantizeCoord10m(lng)}`;
		if (cell !== prevCell) {
			cells.push(cell);
			prevCell = cell;
		}
	}

	if (cells.length < 2) return null;
	return sha256Hex(cells.join(";"));
}

function computePeakSpeed60s(
	time: readonly number[],
	cumDist: readonly number[],
): number | null {
	const n = time.length;
	if (n < 2 || cumDist.length !== n) return null;
	const t0 = time[0] ?? 0;
	const tEnd = time[n - 1] ?? 0;
	if (tEnd - t0 < PEAK_WINDOW_SECONDS) return null;

	let left = 0;
	let peak: number | null = null;

	for (let right = 1; right < n; right++) {
		const tRight = time[right] ?? 0;
		const tTarget = tRight - PEAK_WINDOW_SECONDS;
		if (tTarget < t0) continue;

		while (left + 1 < right && (time[left + 1] ?? 0) <= tTarget) {
			left += 1;
		}

		const tLeft = time[left] ?? 0;
		const tNext = time[left + 1] ?? tRight;
		const dLeft = cumDist[left] ?? 0;
		const dNext = cumDist[left + 1] ?? dLeft;
		const span = tNext - tLeft;
		const frac =
			span > 0 ? Math.min(1, Math.max(0, (tTarget - tLeft) / span)) : 0;
		const dStart = dLeft + frac * (dNext - dLeft);
		const dRight = cumDist[right] ?? dStart;
		const avgSpeed = Math.max(0, (dRight - dStart) / PEAK_WINDOW_SECONDS);

		if (peak === null || avgSpeed > peak) {
			peak = avgSpeed;
		}
	}

	return peak !== null ? round4(peak) : null;
}

function computeLaggedHrSpeedCorrelation(
	time: readonly number[],
	speeds: readonly (number | null)[],
	heartrate: readonly (number | null)[],
): number | null {
	const n = time.length;
	if (n < 10) return null;
	const t0 = time[0] ?? 0;
	const duration = (time[n - 1] ?? 0) - t0;
	if (duration < MIN_CORR_ACTIVITY_SECONDS) return null;

	// Xét cả toàn buổi và giai đoạn sau khởi động (>= 120s) để nhịp tim đang leo dốc đầu buổi không làm méo hệ số tương quan của người chạy thật
	const startOffsets =
		duration >= POST_WARMUP_OFFSET_SECONDS + 90
			? [0, POST_WARMUP_OFFSET_SECONDS]
			: [0];

	let bestCorr: number | null = null;

	for (const minElapsed of startOffsets) {
		for (const lag of HR_CORRELATION_LAGS_SECONDS) {
			const xs: number[] = [];
			const ys: number[] = [];
			let j = 0;

			for (let i = 0; i < n; i++) {
				const tCurrent = time[i] ?? 0;
				if (tCurrent - t0 < minElapsed) continue;

				const v = speeds[i];
				if (v === null || v === undefined || v < 0.3) continue;
				const targetT = tCurrent + lag;
				while (j < n && (time[j] ?? 0) < targetT) {
					j += 1;
				}
				if (j >= n) break;

				const hr = heartrate[j];
				if (hr === null || hr === undefined || hr <= 0) continue;
				xs.push(v);
				ys.push(hr);
			}

			if (xs.length < 10) continue;

			const count = xs.length;
			let sumX = 0;
			let sumY = 0;
			for (let k = 0; k < count; k++) {
				sumX += xs[k] ?? 0;
				sumY += ys[k] ?? 0;
			}
			const meanX = sumX / count;
			const meanY = sumY / count;

			let cov = 0;
			let varX = 0;
			let varY = 0;
			for (let k = 0; k < count; k++) {
				const dx = (xs[k] ?? 0) - meanX;
				const dy = (ys[k] ?? 0) - meanY;
				cov += dx * dy;
				varX += dx * dx;
				varY += dy * dy;
			}

			const stdX = Math.sqrt(varX / count);
			const stdY = Math.sqrt(varY / count);

			let r: number | null = null;
			if (stdY < 1e-4) {
				// HR phẳng tuyệt đối trong khi đang di chuyển -> tương quan = 0 (docs/09 §6b)
				if (meanX >= 1.5) {
					r = 0;
				}
			} else if (stdX >= 1e-4) {
				r = Math.max(-1, Math.min(1, cov / Math.sqrt(varX * varY)));
			}

			if (r !== null && (bestCorr === null || r > bestCorr)) {
				bestCorr = r;
			}
		}
	}

	return bestCorr !== null ? round4(bestCorr) : null;
}

function computeHrWarmupRise(
	time: readonly number[],
	heartrate: readonly (number | null)[],
): number | null {
	const n = time.length;
	if (n < 4 || heartrate.length !== n) return null;
	const t0 = time[0] ?? 0;
	const tEnd = time[n - 1] ?? 0;
	if (tEnd - t0 < MIN_WARMUP_ACTIVITY_SECONDS) return null;

	let initSum = 0;
	let initCount = 0;
	let firstValidHr: number | null = null;
	let warmupMax: number | null = null;

	for (let i = 0; i < n; i++) {
		const hr = heartrate[i];
		if (hr === null || hr === undefined || hr <= 0) continue;
		if (firstValidHr === null) {
			firstValidHr = hr;
		}
		const elapsed = (time[i] ?? 0) - t0;
		if (elapsed <= 30) {
			initSum += hr;
			initCount += 1;
		}
		if (elapsed >= 120 && elapsed <= 300) {
			if (warmupMax === null || hr > warmupMax) {
				warmupMax = hr;
			}
		}
	}

	const baselineStart = initCount > 0 ? initSum / initCount : firstValidHr;
	if (baselineStart === null || warmupMax === null) return null;
	return round2(warmupMax - baselineStart);
}

export function parseStravaStreamsResponse(raw: unknown): StravaStreamsPayload {
	// Strava đôi khi trả `[]` khi hoạt động không có bất kỳ luồng nào
	if (Array.isArray(raw) && raw.length === 0) {
		return {};
	}
	return stravaStreamsResponseSchema.parse(raw);
}

/**
 * Hàm thuần (async vì Web Crypto SHA-256) tính toàn bộ chỉ số dẫn xuất từ phản hồi `/streams`.
 * Mọi mảng đầu vào không bao giờ được lưu tham chiếu ra ngoài kết quả trả về.
 */
export async function computeStreamMetrics(
	rawStreams: unknown,
	options: ComputeStreamMetricsOptions = {},
): Promise<ComputedStreamSummary> {
	const parsed = parseStravaStreamsResponse(rawStreams);
	const speedShareThresholdMs = options.speedShareThresholdMs ?? 6;
	const gpsJumpSpeedMs = options.gpsJumpSpeedMs ?? 12;

	const streamHash = await computeStreamHash(parsed.latlng?.data);

	const time = parsed.time?.data;
	if (!time || time.length < 2) {
		return {
			streamHash,
			metrics: null,
			hrCoverage: null,
			hrSpeedCorr: null,
			hrWarmupRise: null,
		};
	}

	const n = time.length;
	const distData =
		parsed.distance?.data.length === n ? parsed.distance.data : undefined;
	const velData =
		parsed.velocity_smooth?.data.length === n
			? parsed.velocity_smooth.data
			: undefined;
	const hrData =
		parsed.heartrate?.data.length === n ? parsed.heartrate.data : undefined;
	const cadData =
		parsed.cadence?.data.length === n ? parsed.cadence.data : undefined;
	const altData =
		parsed.altitude?.data.length === n ? parsed.altitude.data : undefined;
	const latlngData =
		parsed.latlng?.data.length === n ? parsed.latlng.data : undefined;
	const movingData =
		parsed.moving?.data.length === n ? parsed.moving.data : undefined;

	// Mảng vận tốc tức thời và quãng đường tích luỹ phục vụ các phép đo tốc độ
	const pointSpeeds: (number | null)[] = new Array(n).fill(null);
	const cumDist: number[] = new Array(n).fill(0);
	let canBuildCumDist = distData !== undefined || velData !== undefined;

	if (distData) {
		cumDist[0] = distData[0] ?? 0;
	}
	if (velData) {
		pointSpeeds[0] = velData[0] ?? 0;
	}

	let totalDt = 0;
	let stationaryDt = 0;
	const hasStationarySource =
		movingData !== undefined || velData !== undefined || distData !== undefined;

	let movingSpeedDt = 0;
	let overSpeedThresholdDt = 0;
	let sumWeightedV = 0;
	let sumWeightedV2 = 0;
	let movingIntervals = 0;

	let cadenceMovingDt = 0;
	let cadenceZeroDt = 0;

	let gpsJumpCount = 0;
	let validHrDt = 0;
	let climbM = 0;
	let descentM = 0;

	for (let i = 1; i < n; i++) {
		const dt = (time[i] ?? 0) - (time[i - 1] ?? 0);
		if (dt <= 0) {
			cumDist[i] = cumDist[i - 1] ?? 0;
			continue;
		}
		totalDt += dt;

		let v: number | null = null;
		if (velData !== undefined) {
			v = Math.max(0, velData[i] ?? 0);
		} else if (distData !== undefined) {
			v = Math.max(0, ((distData[i] ?? 0) - (distData[i - 1] ?? 0)) / dt);
		}
		pointSpeeds[i] = v;

		if (distData !== undefined) {
			cumDist[i] = distData[i] ?? cumDist[i - 1] ?? 0;
		} else if (v !== null) {
			cumDist[i] = (cumDist[i - 1] ?? 0) + v * dt;
		} else {
			canBuildCumDist = false;
		}

		const isMoving =
			movingData !== undefined
				? movingData[i] === true
				: v !== null
					? v >= 0.5
					: true;

		if (!isMoving) {
			stationaryDt += dt;
		}

		if (isMoving && v !== null) {
			movingSpeedDt += dt;
			if (v > speedShareThresholdMs) {
				overSpeedThresholdDt += dt;
			}
			if (v >= 0.5) {
				sumWeightedV += v * dt;
				sumWeightedV2 += v * v * dt;
				movingIntervals += 1;
			}
		}

		if (cadData !== undefined && isMoving) {
			cadenceMovingDt += dt;
			const cad = cadData[i];
			if (cad !== null && cad !== undefined && cad <= 0) {
				cadenceZeroDt += dt;
			}
		}

		if (latlngData !== undefined) {
			const prevPt = latlngData[i - 1];
			const currPt = latlngData[i];
			if (prevPt && currPt) {
				const segMeters = haversineMeters(
					prevPt[0],
					prevPt[1],
					currPt[0],
					currPt[1],
				);
				if (segMeters / dt > gpsJumpSpeedMs) {
					gpsJumpCount += 1;
				}
			}
		}

		if (hrData !== undefined) {
			const hr = hrData[i];
			if (hr !== null && hr !== undefined && hr > 0) {
				validHrDt += dt;
			}
		}

		if (altData !== undefined) {
			const diffAlt = (altData[i] ?? 0) - (altData[i - 1] ?? 0);
			if (diffAlt > 0) climbM += diffAlt;
			else if (diffAlt < 0) descentM += -diffAlt;
		}
	}

	if (totalDt <= 0) {
		return {
			streamHash,
			metrics: null,
			hrCoverage: null,
			hrSpeedCorr: null,
			hrWarmupRise: null,
		};
	}

	const peakSpeed60s = canBuildCumDist
		? computePeakSpeed60s(time, cumDist)
		: null;

	const pctTimeOverX =
		movingSpeedDt > 0 ? round4(overSpeedThresholdDt / movingSpeedDt) : null;

	let speedCv: number | null = null;
	if (movingIntervals >= 2 && movingSpeedDt > 0) {
		const meanV = sumWeightedV / movingSpeedDt;
		if (meanV > 0.1) {
			const variance = Math.max(
				0,
				sumWeightedV2 / movingSpeedDt - meanV * meanV,
			);
			speedCv = round4(Math.sqrt(variance) / meanV);
		}
	}

	const cadenceZeroPct =
		cadData !== undefined && cadenceMovingDt > 0
			? round4(cadenceZeroDt / cadenceMovingDt)
			: null;

	const stationaryPct = hasStationarySource
		? round4(stationaryDt / totalDt)
		: null;

	const totalDistM = (cumDist[n - 1] ?? 0) - (cumDist[0] ?? 0);
	const climbDescentRatio =
		altData !== undefined && totalDistM >= 100
			? round2((climbM + descentM) / (totalDistM / 1000))
			: null;

	const metrics: StreamDerivedMetrics = {
		peak_speed_60s: peakSpeed60s,
		pct_time_over_x: pctTimeOverX,
		speed_cv: speedCv,
		cadence_zero_pct: cadenceZeroPct,
		gps_jump_count: latlngData !== undefined ? gpsJumpCount : null,
		stationary_pct: stationaryPct,
		...(climbDescentRatio !== null
			? { climb_descent_ratio: climbDescentRatio }
			: {}),
	};

	const hrCoverage = hrData !== undefined ? round4(validHrDt / totalDt) : null;
	const hrSpeedCorr =
		hrData !== undefined && (velData !== undefined || distData !== undefined)
			? computeLaggedHrSpeedCorrelation(time, pointSpeeds, hrData)
			: null;
	const hrWarmupRise =
		hrData !== undefined ? computeHrWarmupRise(time, hrData) : null;

	return {
		streamHash,
		metrics,
		hrCoverage,
		hrSpeedCorr,
		hrWarmupRise,
	};
}

/**
 * Quyết định có gọi `/activities/{id}/streams` hay không theo `anti_cheat.fetch_streams` và quota (docs/09 §4, rule 08).
 */
export function shouldFetchActivityStreams(
	params: ShouldFetchStreamsParams,
): boolean {
	const ac = params.rules.anti_cheat;
	if (!ac.enabled || ac.fetch_streams === "off") return false;
	if (params.streamsCheckedAt !== null) return false;
	if (params.autoStatus === "rejected") return false;

	const modeEligible =
		ac.fetch_streams === "always" ||
		(ac.fetch_streams === "on_risk" &&
			(params.riskScore > 0 ||
				params.distanceKm > ac.hr_policy.threshold_km_per_day));
	if (!modeEligible) return false;

	if (
		isNearLimit(params.rateLimit, params.nearLimitRatio ?? NEAR_LIMIT_RATIO)
	) {
		return (
			params.riskScore >= NEAR_LIMIT_MIN_RISK_SCORE ||
			params.isInTop20 ||
			params.distanceKm > NEAR_LIMIT_MIN_DISTANCE_KM
		);
	}

	return true;
}

export async function isUserInEventTopN(
	db: D1Database,
	eventId: number,
	userId: number,
	topN = NEAR_LIMIT_TOP_RANK,
): Promise<boolean> {
	const { results } = await db
		.prepare(
			`SELECT user_id
			 FROM user_event_stats
			 WHERE event_id = ?1
			   AND blocked = 0
			   AND points_km > 0
			 ORDER BY points_km DESC, valid_days DESC, reached_at ASC
			 LIMIT ?2`,
		)
		.bind(eventId, topN)
		.all<{ user_id: number }>();
	return results.some((r) => r.user_id === userId);
}

export interface EnrichActivityStreamsParams {
	readonly env: Env;
	readonly userId: number;
	readonly activityId: number;
	readonly evalSummary: EvaluateUserAllEventsResult;
	readonly lastRateLimit: RateLimitInfo | null;
	readonly stravaFetch?: typeof fetch;
	readonly now?: () => number;
	readonly nearLimitRatio?: number;
}

export interface EnrichActivityStreamsResult {
	readonly fetched: boolean;
	readonly rescored: boolean;
	readonly rateLimit: RateLimitInfo | null;
	readonly evalSummary?: EvaluateUserAllEventsResult;
	readonly skippedReason?:
		| "not_needed"
		| "already_checked"
		| "near_limit"
		| "rate_limited";
}

/**
 * Kiểm tra kết quả chấm ban đầu của hoạt động vừa đồng bộ; nếu ≥ 1 sự kiện yêu cầu kiểm tra streams
 * và thoả chính sách quota, gọi `GET /activities/{id}/streams`, ghi chỉ số dẫn xuất vào `activities`
 * rồi chạy lại `evaluateUserAllEvents` ngay lập tức (T2.11).
 */
export async function maybeEnrichActivityWithStreams(
	params: EnrichActivityStreamsParams,
): Promise<EnrichActivityStreamsResult> {
	const db = params.env.DB;
	const nowFn = params.now ?? (() => Math.floor(Date.now() / 1000));
	const now = nowFn();

	// Thu thập các sự kiện mà hoạt động này vừa qua luật cứng (`auto_status !== 'rejected'`)
	const candidateEvents: {
		eventId: number;
		autoStatus: ActivityStatus;
		riskScore: number;
		distanceKm: number;
	}[] = [];

	for (const evRes of params.evalSummary.perEvent) {
		if (evRes.skipped !== null || !evRes.output) continue;
		const actRes = evRes.output.results.find(
			(r) => r.activity_id === params.activityId,
		);
		if (actRes && actRes.auto_status !== "rejected") {
			candidateEvents.push({
				eventId: evRes.eventId,
				autoStatus: actRes.auto_status,
				riskScore: actRes.risk_score,
				distanceKm: actRes.distance_km,
			});
		}
	}

	if (candidateEvents.length === 0) {
		return {
			fetched: false,
			rescored: false,
			rateLimit: params.lastRateLimit,
			skippedReason: "not_needed",
		};
	}

	const actCheck = await db
		.prepare(
			"SELECT streams_checked_at FROM activities WHERE id = ?1 AND user_id = ?2",
		)
		.bind(params.activityId, params.userId)
		.first<{ streams_checked_at: number | null }>();

	if (!actCheck || actCheck.streams_checked_at !== null) {
		return {
			fetched: false,
			rescored: false,
			rateLimit: params.lastRateLimit,
			skippedReason: "already_checked",
		};
	}

	const placeholders = candidateEvents
		.map((_, idx) => `?${idx + 1}`)
		.join(", ");
	const { results: eventRuleRows } = await db
		.prepare(`SELECT id, rules_json FROM events WHERE id IN (${placeholders})`)
		.bind(...candidateEvents.map((c) => c.eventId))
		.all<{ id: number; rules_json: string }>();

	const rulesByEventId = new Map<number, Rules>();
	for (const row of eventRuleRows) {
		rulesByEventId.set(row.id, parseRules(row.rules_json));
	}

	const nearQuota = isNearLimit(
		params.lastRateLimit,
		params.nearLimitRatio ?? NEAR_LIMIT_RATIO,
	);

	let selectedRules: Rules | null = null;
	let blockedOnlyByNearQuota = false;

	for (const cand of candidateEvents) {
		const rules = rulesByEventId.get(cand.eventId);
		if (!rules) continue;

		// Kiểm tra điều kiện chưa tính quota trước để tránh truy vấn top 20 không cần thiết
		const wouldFetchWithoutQuota = shouldFetchActivityStreams({
			rules,
			autoStatus: cand.autoStatus,
			riskScore: cand.riskScore,
			distanceKm: cand.distanceKm,
			streamsCheckedAt: null,
			rateLimit: null,
			isInTop20: false,
		});
		if (!wouldFetchWithoutQuota) continue;

		let inTop20 = false;
		if (
			nearQuota &&
			cand.riskScore < NEAR_LIMIT_MIN_RISK_SCORE &&
			cand.distanceKm <= NEAR_LIMIT_MIN_DISTANCE_KM
		) {
			inTop20 = await isUserInEventTopN(db, cand.eventId, params.userId);
		}

		const allowed = shouldFetchActivityStreams({
			rules,
			autoStatus: cand.autoStatus,
			riskScore: cand.riskScore,
			distanceKm: cand.distanceKm,
			streamsCheckedAt: null,
			rateLimit: params.lastRateLimit,
			isInTop20: inTop20,
			nearLimitRatio: params.nearLimitRatio,
		});

		if (allowed) {
			selectedRules = rules;
			break;
		}
		blockedOnlyByNearQuota = true;
	}

	if (!selectedRules) {
		return {
			fetched: false,
			rescored: false,
			rateLimit: params.lastRateLimit,
			skippedReason: blockedOnlyByNearQuota ? "near_limit" : "not_needed",
		};
	}

	const client = new StravaClient({
		db,
		clientId: params.env.STRAVA_CLIENT_ID,
		clientSecret: params.env.STRAVA_CLIENT_SECRET,
		tokenEncKey: params.env.TOKEN_ENC_KEY,
		fetch: params.stravaFetch,
		now: nowFn,
	});

	let streamRateLimit = params.lastRateLimit;
	let computed: ComputedStreamSummary;

	try {
		const res = await client.request(
			params.userId,
			`/activities/${params.activityId}/streams`,
			{
				query: {
					keys: STRAVA_STREAM_KEYS,
					key_by_type: true,
				},
			},
		);
		streamRateLimit = res.rateLimit;
		computed = await computeStreamMetrics(res.data, {
			speedShareThresholdMs:
				selectedRules.anti_cheat.soft.speed_share_threshold_ms,
			gpsJumpSpeedMs: selectedRules.anti_cheat.soft.gps_jump_speed_ms,
		});
	} catch (err) {
		if (err instanceof RateLimitedError) {
			// Giữ `streams_checked_at = NULL` (hoạt động vẫn mang PENDING_CHECKS để kiểm tra sau)
			return {
				fetched: false,
				rescored: false,
				rateLimit: err.rateLimit,
				skippedReason: "rate_limited",
			};
		}
		if (
			err instanceof StravaApiError &&
			(err.upstreamStatus === 404 || err.upstreamStatus === 403)
		) {
			// Hoạt động không có dữ liệu streams trên Strava -> đánh dấu đã kiểm tra để tắt PENDING_CHECKS
			streamRateLimit = err.rateLimit;
			computed = {
				streamHash: null,
				metrics: null,
				hrCoverage: null,
				hrSpeedCorr: null,
				hrWarmupRise: null,
			};
		} else {
			throw err;
		}
	}

	await prepareUpdateActivityStreams(db, {
		activityId: params.activityId,
		userId: params.userId,
		streamHash: computed.streamHash,
		metricsJson:
			computed.metrics !== null ? JSON.stringify(computed.metrics) : null,
		hrCoverage: computed.hrCoverage,
		hrSpeedCorr: computed.hrSpeedCorr,
		hrWarmupRise: computed.hrWarmupRise,
		streamsCheckedAt: now,
	}).run();

	const rescoredSummary = await evaluateUserAllEvents(db, params.userId, now);

	return {
		fetched: true,
		rescored: true,
		rateLimit: streamRateLimit,
		evalSummary: rescoredSummary,
	};
}

// ───────────── Xác minh GPS khi Strava không trả tuyến đường (BR-06, docs/09 §4) ─────────────

/** Điều kiện phải khớp `WHERE` của `idx_activities_gps_pending` để truy vấn dùng chỉ mục. */
const GPS_PENDING_SQL = `SELECT a.id, a.user_id
FROM activities a
WHERE a.has_gps = 0 AND a.manual = 0 AND a.trainer = 0
  AND a.distance_m > 0 AND a.streams_checked_at IS NULL AND a.deleted_at IS NULL
  AND (?1 IS NULL OR a.id = ?1)
  AND EXISTS (SELECT 1 FROM strava_tokens t WHERE t.user_id = a.user_id)
  AND EXISTS (
    SELECT 1 FROM events e
    JOIN activity_results ar ON ar.event_id = e.id AND ar.activity_id = a.id
    WHERE e.status IN ('upcoming', 'running', 'grace', 'awaiting_finalize')
      AND e.blocked_at IS NULL
      AND ar.reasons_json LIKE '%"NO_GPS"%'
  )
ORDER BY a.start_at DESC
LIMIT ?2`;

export interface GpsPendingActivity {
	readonly id: number;
	readonly user_id: number;
}

/** Hoạt động đang bị `NO_GPS` ở giải chưa chốt mà chưa từng hỏi streams (mới nhất trước). */
export async function listGpsPendingActivities(
	db: D1Database,
	limit: number,
	activityId: number | null = null,
): Promise<GpsPendingActivity[]> {
	const { results } = await db
		.prepare(GPS_PENDING_SQL)
		.bind(activityId, limit)
		.all<GpsPendingActivity>();
	return results;
}

export interface VerifyActivityGpsParams {
	readonly env: Env;
	readonly userId: number;
	readonly activityId: number;
	readonly stravaFetch?: typeof fetch;
	readonly now?: () => number;
}

export interface VerifyActivityGpsResult {
	readonly fetched: boolean;
	readonly rateLimit: RateLimitInfo | null;
	readonly evalSummary?: EvaluateUserAllEventsResult;
	readonly skippedReason?: "not_needed" | "rate_limited";
}

/** Chỉ lưu chỉ số dẫn xuất khi một sự kiện của VĐV đã bật streams; nếu không thì chỉ giữ cờ GPS + hash. */
async function findStreamMetricRules(
	db: D1Database,
	activityId: number,
): Promise<Rules | null> {
	const { results } = await db
		.prepare(
			`SELECT e.rules_json
			 FROM activity_results ar
			 JOIN events e ON e.id = ar.event_id
			 WHERE ar.activity_id = ?1`,
		)
		.bind(activityId)
		.all<{ rules_json: string }>();
	for (const row of results) {
		const rules = parseRules(row.rules_json);
		if (rules.anti_cheat.enabled && rules.anti_cheat.fetch_streams !== "off") {
			return rules;
		}
	}
	return null;
}

/**
 * Gọi `/streams` cho hoạt động đang bị `NO_GPS`: có luồng `latlng` thì đặt `has_gps = 1`,
 * không có thì đánh dấu đã kiểm tra (không hỏi lại), rồi chấm lại VĐV. Toạ độ thô không được lưu.
 */
export async function verifyActivityGps(
	params: VerifyActivityGpsParams,
): Promise<VerifyActivityGpsResult> {
	const db = params.env.DB;
	const nowFn = params.now ?? (() => Math.floor(Date.now() / 1000));
	const pending = await listGpsPendingActivities(db, 1, params.activityId);
	if (pending[0]?.user_id !== params.userId) {
		return { fetched: false, rateLimit: null, skippedReason: "not_needed" };
	}

	const client = new StravaClient({
		db,
		clientId: params.env.STRAVA_CLIENT_ID,
		clientSecret: params.env.STRAVA_CLIENT_SECRET,
		tokenEncKey: params.env.TOKEN_ENC_KEY,
		fetch: params.stravaFetch,
		now: nowFn,
	});
	const metricRules = await findStreamMetricRules(db, params.activityId);

	let rateLimit: RateLimitInfo | null = null;
	let computed: ComputedStreamSummary = {
		streamHash: null,
		metrics: null,
		hrCoverage: null,
		hrSpeedCorr: null,
		hrWarmupRise: null,
	};
	try {
		const res = await client.request(
			params.userId,
			`/activities/${params.activityId}/streams`,
			{ query: { keys: STRAVA_STREAM_KEYS, key_by_type: true } },
		);
		rateLimit = res.rateLimit;
		computed = await computeStreamMetrics(res.data, {
			speedShareThresholdMs:
				metricRules?.anti_cheat.soft.speed_share_threshold_ms,
			gpsJumpSpeedMs: metricRules?.anti_cheat.soft.gps_jump_speed_ms,
		});
	} catch (err) {
		if (err instanceof RateLimitedError) {
			return {
				fetched: false,
				rateLimit: err.rateLimit,
				skippedReason: "rate_limited",
			};
		}
		if (
			!(err instanceof StravaApiError) ||
			(err.upstreamStatus !== 404 && err.upstreamStatus !== 403)
		) {
			throw err;
		}
		rateLimit = err.rateLimit;
	}

	const keep = metricRules !== null;
	const now = nowFn();
	await prepareUpdateActivityStreams(db, {
		activityId: params.activityId,
		userId: params.userId,
		streamHash: computed.streamHash,
		metricsJson:
			keep && computed.metrics !== null
				? JSON.stringify(computed.metrics)
				: null,
		hrCoverage: keep ? computed.hrCoverage : null,
		hrSpeedCorr: keep ? computed.hrSpeedCorr : null,
		hrWarmupRise: keep ? computed.hrWarmupRise : null,
		streamsCheckedAt: now,
	}).run();

	return {
		fetched: true,
		rateLimit,
		evalSummary: await evaluateUserAllEvents(db, params.userId, now),
	};
}
