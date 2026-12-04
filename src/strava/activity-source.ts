/**
 * Cài đặt `ActivitySource` cho Strava v3 thông qua `StravaClient` + `mapper` (T2.5 — docs/05 §4–6, rule 04).
 * - `getActivity`: 404/403 → `{ activity: null, rateLimit }` (để nơi gọi đánh dấu xoá mềm); 429 → `RateLimitedError` lan ra.
 * - `listActivities`: phân trang `/athlete/activities`, gán `first_seen_at = start_at + elapsed_time_s` (docs/18 §8.2).
 * - `listAllActivities`: lặp phân trang tới khi gặp trang rỗng `[]` hoặc `shouldStopAfterPage` báo dừng (vd `isNearLimit`).
 */

import { AppError } from "@shared/errors";
import type { z } from "zod";
import type {
	ActivitySource,
	GetActivityOptions,
	GetActivityResult,
	ListActivitiesOptions,
	ListActivitiesResult,
	PaginateActivitiesOptions,
	PaginateActivitiesResult,
	SummarySourceActivity,
} from "../sources/activity-source";
import {
	type RateLimitInfo,
	StravaApiError,
	type StravaClient,
} from "./client";
import {
	mapActivity,
	mapSummaryActivity,
	parseStravaActivityDetail,
	parseStravaActivitySummary,
	stravaActivityDetailSchema,
	stravaActivitySummarySchema,
} from "./mapper";

export const DEFAULT_PER_PAGE = 100;
export const MAX_STRAVA_PER_PAGE = 200;

const POSITIVE_ID_RE = /^[1-9]\d*$/;

export interface StravaActivitySourceOptions {
	readonly client: StravaClient;
	readonly now?: () => number;
}

const MAX_REPORTED_FIELDS = 5;

function invalidFieldPaths(schema: z.ZodType, raw: unknown): string[] {
	const issues = schema.safeParse(raw).error?.issues ?? [];
	const paths = issues.map((i) => i.path.map(String).join(".") || "(root)");
	return [...new Set(paths)].sort().slice(0, MAX_REPORTED_FIELDS);
}

function parsePositiveActivityId(externalId: string): number {
	const trimmed = externalId.trim();
	if (!POSITIVE_ID_RE.test(trimmed)) {
		throw new AppError(
			"VALIDATION_ERROR",
			400,
			`Invalid Strava activity id: '${externalId}'`,
		);
	}
	const num = Number(trimmed);
	if (!Number.isSafeInteger(num) || num <= 0) {
		throw new AppError(
			"VALIDATION_ERROR",
			400,
			`Strava activity id exceeds safe integer range: '${externalId}'`,
		);
	}
	return num;
}

export class StravaActivitySource implements ActivitySource {
	readonly name = "strava" as const;
	private readonly client: StravaClient;
	private readonly now: () => number;

	constructor(opts: StravaActivitySourceOptions) {
		this.client = opts.client;
		this.now = opts.now ?? (() => Math.floor(Date.now() / 1000));
	}

	async getActivity(
		userId: number,
		externalId: string,
		opts: GetActivityOptions = {},
	): Promise<GetActivityResult> {
		const activityId = parsePositiveActivityId(externalId);
		const nowSec = opts.now ?? this.now();
		const firstSeenAt = opts.firstSeenAt ?? nowSec;

		let res: { status: number; data: unknown; rateLimit: RateLimitInfo | null };
		try {
			res = await this.client.request(userId, `/activities/${activityId}`);
		} catch (err) {
			if (
				err instanceof StravaApiError &&
				(err.upstreamStatus === 404 || err.upstreamStatus === 403)
			) {
				return {
					activity: null,
					rateLimit: err.rateLimit,
				};
			}
			throw err;
		}

		let detail: ReturnType<typeof parseStravaActivityDetail>;
		try {
			detail = parseStravaActivityDetail(res.data);
		} catch {
			throw new StravaApiError(
				res.status,
				"Strava returned a malformed activity detail payload",
				res.rateLimit,
				invalidFieldPaths(stravaActivityDetailSchema, res.data),
			);
		}

		const row = await mapActivity(detail, {
			userId,
			firstSeenAt,
			now: nowSec,
		});

		return {
			activity: {
				source: "strava",
				externalId: String(row.id),
				ownerExternalId: String(detail.athlete.id),
				row,
			},
			rateLimit: res.rateLimit,
		};
	}

	async listActivities(
		userId: number,
		opts: ListActivitiesOptions,
	): Promise<ListActivitiesResult> {
		const page = opts.page ?? 1;
		const perPage = opts.perPage ?? DEFAULT_PER_PAGE;

		if (!Number.isInteger(opts.after) || opts.after < 0) {
			throw new AppError(
				"VALIDATION_ERROR",
				400,
				"after must be a non-negative integer timestamp",
			);
		}
		if (
			opts.before !== undefined &&
			(!Number.isInteger(opts.before) || opts.before < opts.after)
		) {
			throw new AppError(
				"VALIDATION_ERROR",
				400,
				"before must be an integer timestamp >= after",
			);
		}
		if (!Number.isInteger(page) || page < 1) {
			throw new AppError(
				"VALIDATION_ERROR",
				400,
				"page must be an integer >= 1",
			);
		}
		if (
			!Number.isInteger(perPage) ||
			perPage < 1 ||
			perPage > MAX_STRAVA_PER_PAGE
		) {
			throw new AppError(
				"VALIDATION_ERROR",
				400,
				`perPage must be between 1 and ${MAX_STRAVA_PER_PAGE}`,
			);
		}

		const query: Record<string, number> = {
			after: opts.after,
			page,
			per_page: perPage,
		};
		if (opts.before !== undefined) {
			query.before = opts.before;
		}

		const nowSec = opts.now ?? this.now();
		const res = await this.client.request(userId, "/athlete/activities", {
			query,
		});

		if (!Array.isArray(res.data)) {
			throw new StravaApiError(
				res.status,
				"Strava returned a non-array activities list",
				res.rateLimit,
			);
		}

		const activities: SummarySourceActivity[] = [];
		for (const rawItem of res.data) {
			let summary: ReturnType<typeof parseStravaActivitySummary>;
			try {
				summary = parseStravaActivitySummary(rawItem);
			} catch {
				throw new StravaApiError(
					res.status,
					"Strava returned a malformed summary activity item",
					res.rateLimit,
					invalidFieldPaths(stravaActivitySummarySchema, rawItem),
				);
			}

			// Hoạt động phát hiện qua backfill dùng first_seen_at = start_at + elapsed_time_s (docs/18 §8.2)
			const startAt = Math.floor(Date.parse(summary.start_date) / 1000);
			const firstSeenAt = startAt + Math.round(summary.elapsed_time);
			const mapped = await mapSummaryActivity(summary, {
				userId,
				firstSeenAt,
				now: nowSec,
			});

			activities.push({
				source: "strava",
				externalId: String(mapped.row.id),
				ownerExternalId: String(mapped.athleteId),
				row: mapped.row,
				needsDetailFetch: mapped.needsDetailFetch,
			});
		}

		return {
			activities,
			rateLimit: res.rateLimit,
		};
	}

	async listAllActivities(
		userId: number,
		opts: PaginateActivitiesOptions,
	): Promise<PaginateActivitiesResult> {
		const startPage = opts.startPage ?? 1;
		const perPage = opts.perPage ?? DEFAULT_PER_PAGE;
		const nowSec = opts.now ?? this.now();

		const collected: SummarySourceActivity[] = [];
		let lastRateLimit: RateLimitInfo | null = null;

		for (let page = startPage; ; page++) {
			const pageRes = await this.listActivities(userId, {
				after: opts.after,
				before: opts.before,
				page,
				perPage,
				now: nowSec,
			});
			lastRateLimit = pageRes.rateLimit;

			// Dừng ngay khi gặp trang rỗng (chuẩn phân trang Strava /athlete/activities)
			if (pageRes.activities.length === 0) {
				return {
					activities: collected,
					nextPage: null,
					stoppedEarly: false,
					rateLimit: lastRateLimit,
				};
			}

			collected.push(...pageRes.activities);

			if (
				opts.shouldStopAfterPage?.({
					page,
					rateLimit: lastRateLimit,
					totalFetched: collected.length,
				}) === true
			) {
				return {
					activities: collected,
					nextPage: page + 1,
					stoppedEarly: true,
					rateLimit: lastRateLimit,
				};
			}
		}
	}
}
