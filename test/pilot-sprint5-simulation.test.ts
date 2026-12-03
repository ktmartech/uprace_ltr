import {
	createExecutionContext,
	createScheduledController,
	env,
	runDurableObjectAlarm,
	waitOnExecutionContext,
} from "cloudflare:test";
import { activityLogResponseSchema } from "@shared/activities";
import {
	adminAppealsListResponseSchema,
	adminBlockRowSchema,
	adminEventDetailSchema,
	adminEventsListResponseSchema,
	adminReconciliationResponseSchema,
	adminStravaCheckResponseSchema,
	userRiskResponseSchema,
} from "@shared/admin";
import { errorResponseSchema } from "@shared/errors";
import { eventDetailSchema } from "@shared/events";
import {
	individualLeaderboardResponseSchema,
	teamDetailResponseSchema,
	teamLeaderboardResponseSchema,
	wsHelloMessageSchema,
	wsLeaderboardMessageSchema,
	wsTeamLeaderboardMessageSchema,
} from "@shared/leaderboard";
import {
	appealCreatedResponseSchema,
	CONSENT_VERSION,
	meResponseSchema,
	myActivitiesResponseSchema,
	myProgressSchema,
	resyncResponseSchema,
} from "@shared/me";
import { DEFAULT_RULES, type Rules } from "@shared/rules";
import {
	epochToZonedIsoDate,
	zonedDayEndToEpoch,
	zonedDayStartToEpoch,
} from "@shared/time";
import { afterEach, describe, expect, it } from "vitest";
import { OAUTH_STATE_COOKIE } from "../src/auth/oauth";
import {
	createSession,
	SESSION_COOKIE_NAME,
	setSessionCookie,
	type UserRole,
} from "../src/auth/session";
import {
	CRON_EVERY_3_HOURS,
	CRON_EVERY_5_MIN,
	createScheduledHandler,
} from "../src/cron";
import type { LeaderboardRoom } from "../src/do/leaderboard-room";
import { type Env, resetEnvValidationCacheForTests } from "../src/env";
import { type AppOptions, createApp } from "../src/index";
import { STRAVA_DEAUTHORIZE_URL } from "../src/routes/admin/moderation";
import { StravaClient } from "../src/strava/client";
import {
	atOrThrow,
	cleanupRealtimeRoomsAndSockets,
	getRoomStub,
	openLiveWebSocket,
} from "./helpers/realtime-ws";

const ORIGIN = "https://race.tenclb.vn";
const TZ = "Asia/Ho_Chi_Minh";
const SUBSCRIPTION_ID = 550_777;
const WEBHOOK_PATH_SECRET = "test-pilot-s5-webhook-secret";

// Cửa sổ Pilot 7 ngày + 72h ân hạn theo docs/21 §5 T5.6 & §8 ý 1:
// - Ngày 1: 2026-12-01 (Thứ Ba)
// - Ngày 2: 2026-12-02 (Thứ Tư) — team_lock_at = cuối Ngày 2 (23:59:59 ICT)
// - Ngày 6: 2026-12-06 (Chủ Nhật) — hệ số ×2 (BR-10)
// - Ngày 7: 2026-12-07 (Thứ Hai) — end_at = cuối Ngày 7 (23:59:59 ICT)
// - Ân hạn 72h kết thúc: 2026-12-10 23:59:59 ICT
const START_DATE = "2026-12-01";
const TEAM_LOCK_DATE = "2026-12-02";
const END_DATE = "2026-12-07";
const START_AT = zonedDayStartToEpoch(START_DATE, TZ);
const TEAM_LOCK_AT = zonedDayEndToEpoch(TEAM_LOCK_DATE, TZ);
const END_AT = zonedDayEndToEpoch(END_DATE, TZ);
const GRACE_HOURS = 72;
const GRACE_END_AT = END_AT + GRACE_HOURS * 3600;
const COMPETITION_DAYS = 7;
const TARGET_CLUB_ATHLETES = 100;

const FORBIDDEN_MEMBER_RESPONSE_KEYS = [
	"strava_athlete_id",
	"strava_athlete_hash",
	"risk_score",
	"reason_internal",
	"blocked_by",
	"polyline",
	"polyline_hash",
	"stream_hash",
	"metrics_json",
	"gear_id",
] as const;

interface UpstreamSplit {
	readonly distance: number;
	readonly moving_time: number;
	readonly elapsed_time: number;
}

interface UpstreamActivity {
	id: number;
	athleteId: number;
	name: string;
	sportType: string;
	distanceM: number;
	movingTimeS: number;
	elapsedTimeS: number;
	startAt: number;
	manual: boolean;
	trainer: boolean;
	hasGps: boolean;
	visibility: "everyone" | "followers_only" | "only_me";
	deviceName: string | null;
	hasHeartrate: boolean;
	avgHr: number | null;
	maxHr: number | null;
	avgCadence: number | null;
	maxSpeedMs: number;
	splits: readonly UpstreamSplit[];
	deleted: boolean;
}

interface PilotAthleteSeed {
	readonly code: string;
	readonly userId: number;
	readonly athleteId: number;
	readonly sex: "M" | "F";
	readonly displayName: string;
	cookie: string;
	accessToken: string;
}

interface DailyQuotaBucket {
	stravaCalls: number;
	d1RowsRead: number;
	d1RowsWritten: number;
	workerRequests: number;
}

interface PilotTelemetryTracker {
	readonly byDate: Map<string, DailyQuotaBucket>;
	readonly webhookCreateLatenciesS: number[];
	totalStravaCalls: number;
	totalD1RowsRead: number;
	totalD1RowsWritten: number;
	totalWorkerRequests: number;
	recordStravaCall: (nowSec: number) => void;
	recordD1Meta: (nowSec: number, rowsRead: number, rowsWritten: number) => void;
	recordWorkerRequest: (nowSec: number) => void;
}

function createPilotTelemetryTracker(): PilotTelemetryTracker {
	const byDate = new Map<string, DailyQuotaBucket>();
	const ensureDay = (nowSec: number): DailyQuotaBucket => {
		const iso = epochToZonedIsoDate(nowSec, TZ);
		let bucket = byDate.get(iso);
		if (!bucket) {
			bucket = {
				stravaCalls: 0,
				d1RowsRead: 0,
				d1RowsWritten: 0,
				workerRequests: 0,
			};
			byDate.set(iso, bucket);
		}
		return bucket;
	};

	const tracker: PilotTelemetryTracker = {
		byDate,
		webhookCreateLatenciesS: [],
		totalStravaCalls: 0,
		totalD1RowsRead: 0,
		totalD1RowsWritten: 0,
		totalWorkerRequests: 0,
		recordStravaCall(nowSec) {
			tracker.totalStravaCalls += 1;
			ensureDay(nowSec).stravaCalls += 1;
		},
		recordD1Meta(nowSec, rowsRead, rowsWritten) {
			tracker.totalD1RowsRead += rowsRead;
			tracker.totalD1RowsWritten += rowsWritten;
			const day = ensureDay(nowSec);
			day.d1RowsRead += rowsRead;
			day.d1RowsWritten += rowsWritten;
		},
		recordWorkerRequest(nowSec) {
			tracker.totalWorkerRequests += 1;
			ensureDay(nowSec).workerRequests += 1;
		},
	};
	return tracker;
}

function extractD1MetaCounts(meta: unknown): {
	rowsRead: number;
	rowsWritten: number;
} {
	if (!meta || typeof meta !== "object") {
		return { rowsRead: 0, rowsWritten: 0 };
	}
	const rec = meta as { rows_read?: unknown; rows_written?: unknown };
	return {
		rowsRead: typeof rec.rows_read === "number" ? rec.rows_read : 0,
		rowsWritten: typeof rec.rows_written === "number" ? rec.rows_written : 0,
	};
}

/**
 * Bọc `D1Database` trong bộ đếm `meta.rows_read` & `meta.rows_written` thực tế từ workerd SQLite,
 * luôn giải bọc về `D1PreparedStatement` gốc trước khi gọi `rawDb.batch(...)`.
 */
function createInstrumentedD1(
	rawDb: D1Database,
	nowFn: () => number,
	telemetry: PilotTelemetryTracker,
): D1Database {
	const rawStmtByWrapper = new WeakMap<
		D1PreparedStatement,
		D1PreparedStatement
	>();

	const wrapStatement = (rawStmt: D1PreparedStatement): D1PreparedStatement => {
		const wrapper = {
			bind(...values: unknown[]): D1PreparedStatement {
				return wrapStatement(rawStmt.bind(...values));
			},
			async first<T = unknown>(colName?: string): Promise<T | null> {
				const res = await rawStmt.all<Record<string, unknown>>();
				const counts = extractD1MetaCounts(res.meta);
				telemetry.recordD1Meta(nowFn(), counts.rowsRead, counts.rowsWritten);
				const firstRow = res.results[0];
				if (!firstRow) {
					return null;
				}
				if (colName !== undefined) {
					return ((firstRow[colName] as T | undefined) ?? null) as T | null;
				}
				return firstRow as unknown as T;
			},
			async run<T = Record<string, unknown>>(): Promise<D1Result<T>> {
				const res = await rawStmt.run<T>();
				const counts = extractD1MetaCounts(res.meta);
				telemetry.recordD1Meta(nowFn(), counts.rowsRead, counts.rowsWritten);
				return res;
			},
			async all<T = Record<string, unknown>>(): Promise<D1Result<T>> {
				const res = await rawStmt.all<T>();
				const counts = extractD1MetaCounts(res.meta);
				telemetry.recordD1Meta(nowFn(), counts.rowsRead, counts.rowsWritten);
				return res;
			},
			raw: ((...args: unknown[]) =>
				(rawStmt.raw as (...a: unknown[]) => unknown)(
					...args,
				)) as D1PreparedStatement["raw"],
		} as unknown as D1PreparedStatement;

		rawStmtByWrapper.set(wrapper, rawStmt);
		return wrapper;
	};

	return {
		prepare(query: string): D1PreparedStatement {
			return wrapStatement(rawDb.prepare(query));
		},
		async batch<T = unknown>(
			statements: D1PreparedStatement[],
		): Promise<D1Result<T>[]> {
			const unwrapped = statements.map((s) => rawStmtByWrapper.get(s) ?? s);
			const results = await rawDb.batch<T>(unwrapped);
			let readSum = 0;
			let writeSum = 0;
			for (const res of results) {
				const counts = extractD1MetaCounts(res.meta);
				readSum += counts.rowsRead;
				writeSum += counts.rowsWritten;
			}
			telemetry.recordD1Meta(nowFn(), readSum, writeSum);
			return results;
		},
		exec(query: string): Promise<D1ExecResult> {
			return rawDb.exec(query);
		},
		withSession(constraintOrBookmark?: string): D1DatabaseSession {
			return rawDb.withSession(constraintOrBookmark);
		},
		dump(): Promise<ArrayBuffer> {
			return rawDb.dump();
		},
	} as D1Database;
}

function buildCleanSplits(
	distanceM: number,
	movingTimeS: number,
): UpstreamSplit[] {
	const fullKm = Math.floor(distanceM / 1000);
	const remM = Math.round((distanceM - fullKm * 1000) * 10) / 10;
	if (fullKm <= 0) {
		return [
			{
				distance: distanceM,
				moving_time: movingTimeS,
				elapsed_time: movingTimeS,
			},
		];
	}
	const basePace = movingTimeS / (distanceM / 1000);
	// Dao động tự nhiên ±5s quanh pace trung bình để không kích hoạt SPEED_TOO_UNIFORM hay SPLIT_TOO_FAST
	const offsets = [-4, 5, -3, 4, -5, 3, -2, 2, 4, -4];
	const splits: UpstreamSplit[] = [];
	let usedTime = 0;

	for (let i = 0; i < fullKm; i++) {
		const isLastSegment = i === fullKm - 1 && remM <= 0;
		const delta = offsets[i % offsets.length] ?? 0;
		const segTime = isLastSegment
			? Math.max(185, movingTimeS - usedTime)
			: Math.max(185, Math.round(basePace + delta));
		splits.push({
			distance: 1000,
			moving_time: segTime,
			elapsed_time: segTime + 2,
		});
		usedTime += segTime;
	}

	if (remM > 0) {
		const remTime = Math.max(20, movingTimeS - usedTime);
		splits.push({
			distance: remM,
			moving_time: remTime,
			elapsed_time: remTime + 1,
		});
	}
	return splits;
}

function toStravaJson(act: UpstreamActivity) {
	const startIso = new Date(act.startAt * 1000).toISOString();
	const localIso = new Date((act.startAt + 7 * 3600) * 1000).toISOString();
	const avgSpeed = act.movingTimeS > 0 ? act.distanceM / act.movingTimeS : 0;

	return {
		resource_state: 3,
		id: act.id,
		athlete: { id: act.athleteId, resource_state: 1 },
		name: act.name,
		type: act.sportType === "TrailRun" ? "Run" : act.sportType,
		sport_type: act.sportType,
		distance: act.distanceM,
		moving_time: act.movingTimeS,
		elapsed_time: act.elapsedTimeS,
		total_elevation_gain: act.trainer ? 0 : 18,
		start_date: startIso,
		start_date_local: localIso,
		timezone: "(GMT+07:00) Asia/Ho_Chi_Minh",
		utc_offset: 25_200,
		trainer: act.trainer,
		commute: false,
		manual: act.manual,
		private: act.visibility === "only_me",
		visibility: act.visibility,
		flagged: false,
		gear_id: act.sportType === "Ride" ? null : "g88001",
		start_latlng: act.hasGps ? [10.7769, 106.7009] : [],
		end_latlng: act.hasGps ? [10.7785, 106.7025] : [],
		map: {
			id: `a${act.id}`,
			polyline: act.hasGps ? `poly_full_${act.id}_do_not_expose` : null,
			summary_polyline: act.hasGps ? `poly_unique_${act.id}` : null,
			resource_state: 3,
		},
		average_speed: Number(avgSpeed.toFixed(3)),
		max_speed: act.maxSpeedMs,
		average_cadence: act.avgCadence,
		device_watts: false,
		has_heartrate: act.hasHeartrate,
		average_heartrate: act.avgHr,
		max_heartrate: act.maxHr,
		device_name: act.deviceName,
		upload_id: act.manual ? null : act.id + 10_000_000,
		external_id: act.manual ? null : `fit_${act.id}.fit`,
		splits_metric: act.splits,
	};
}

class PilotStravaCloud {
	readonly activities = new Map<number, UpstreamActivity>();
	readonly tokenToAthlete = new Map<string, number>();
	readonly oauthProfiles = new Map<
		string,
		{
			athleteId: number;
			firstname: string;
			lastname: string;
			sex: "M" | "F";
			accessToken: string;
			refreshToken: string;
		}
	>();
	readonly deauthorizedTokens: string[] = [];
	usage15m = 0;
	usageDaily = 0;
	private readonly nowFn: () => number;
	private readonly telemetry: PilotTelemetryTracker;

	constructor(nowFn: () => number, telemetry: PilotTelemetryTracker) {
		this.nowFn = nowFn;
		this.telemetry = telemetry;
	}

	registerAthleteToken(athleteId: number, accessToken: string): void {
		this.tokenToAthlete.set(accessToken, athleteId);
	}

	putActivity(
		input: Omit<
			UpstreamActivity,
			| "elapsedTimeS"
			| "manual"
			| "trainer"
			| "hasGps"
			| "visibility"
			| "deviceName"
			| "hasHeartrate"
			| "avgHr"
			| "maxHr"
			| "avgCadence"
			| "maxSpeedMs"
			| "splits"
			| "deleted"
		> &
			Partial<UpstreamActivity>,
	): UpstreamActivity {
		const elapsedTimeS = input.elapsedTimeS ?? input.movingTimeS + 30;
		const hasHeartrate = input.hasHeartrate ?? true;
		const act: UpstreamActivity = {
			id: input.id,
			athleteId: input.athleteId,
			name: input.name,
			sportType: input.sportType,
			distanceM: input.distanceM,
			movingTimeS: input.movingTimeS,
			elapsedTimeS,
			startAt: input.startAt,
			manual: input.manual ?? false,
			trainer: input.trainer ?? false,
			hasGps: input.hasGps ?? !input.manual,
			visibility: input.visibility ?? "everyone",
			deviceName:
				input.deviceName !== undefined
					? input.deviceName
					: "Garmin Forerunner 265",
			hasHeartrate,
			avgHr:
				input.avgHr !== undefined ? input.avgHr : hasHeartrate ? 156 : null,
			maxHr:
				input.maxHr !== undefined ? input.maxHr : hasHeartrate ? 174 : null,
			avgCadence: input.avgCadence !== undefined ? input.avgCadence : 88,
			maxSpeedMs: input.maxSpeedMs ?? 4.3,
			splits:
				input.splits ?? buildCleanSplits(input.distanceM, input.movingTimeS),
			deleted: input.deleted ?? false,
		};
		this.activities.set(act.id, act);
		return act;
	}

	private rateHeaders(): Record<string, string> {
		this.usage15m += 1;
		this.usageDaily += 1;
		this.telemetry.recordStravaCall(this.nowFn());
		return {
			"content-type": "application/json",
			"x-ratelimit-limit": "200,2000",
			"x-ratelimit-usage": `${this.usage15m},${this.usageDaily}`,
		};
	}

	readonly fetch: typeof fetch = async (input, init) => {
		const req = new Request(input, init);
		const url = new URL(req.url);

		if (req.url === STRAVA_DEAUTHORIZE_URL && req.method === "POST") {
			const bodyText = new TextDecoder().decode(await req.arrayBuffer());
			const params = new URLSearchParams(bodyText);
			const tok = params.get("access_token") ?? "";
			this.deauthorizedTokens.push(tok);
			return Response.json({ access_token: "revoked" });
		}

		if (url.pathname === "/oauth/token" && req.method === "POST") {
			this.telemetry.recordStravaCall(this.nowFn());
			const bodyText = new TextDecoder().decode(await req.arrayBuffer());
			const form = new URLSearchParams(bodyText);
			const code = form.get("code") ?? "";
			const profile = this.oauthProfiles.get(code);
			if (!profile) {
				return new Response("Invalid OAuth code", { status: 400 });
			}
			this.registerAthleteToken(profile.athleteId, profile.accessToken);
			return Response.json({
				token_type: "Bearer",
				access_token: profile.accessToken,
				refresh_token: profile.refreshToken,
				expires_at: END_AT + 30 * 86_400,
				athlete: {
					id: profile.athleteId,
					firstname: profile.firstname,
					lastname: profile.lastname,
					sex: profile.sex,
					profile: null,
				},
			});
		}

		const authHeader = req.headers.get("authorization") ?? "";
		const bearerToken = authHeader.replace(/^Bearer\s+/i, "").trim();
		const authedAthleteId = this.tokenToAthlete.get(bearerToken);

		if (url.pathname === "/api/v3/athlete/activities" && req.method === "GET") {
			if (!authedAthleteId) {
				return new Response("Unauthorized", {
					status: 401,
					headers: this.rateHeaders(),
				});
			}
			const after = Number(url.searchParams.get("after") ?? "0");
			const beforeParam = url.searchParams.get("before");
			const before =
				beforeParam !== null ? Number(beforeParam) : Number.POSITIVE_INFINITY;
			const page = Number(url.searchParams.get("page") ?? "1");
			const perPage = Number(url.searchParams.get("per_page") ?? "100");

			const matched = [...this.activities.values()]
				.filter(
					(a) =>
						!a.deleted &&
						a.athleteId === authedAthleteId &&
						a.startAt >= after &&
						a.startAt <= before,
				)
				.sort((a, b) => b.startAt - a.startAt || b.id - a.id);

			const offset = (page - 1) * perPage;
			const pageSlice = matched
				.slice(offset, offset + perPage)
				.map(toStravaJson);
			return new Response(JSON.stringify(pageSlice), {
				status: 200,
				headers: this.rateHeaders(),
			});
		}

		const actMatch = /^\/api\/v3\/activities\/(\d+)$/.exec(url.pathname);
		if (actMatch && req.method === "GET") {
			const actId = Number(actMatch[1]);
			const act = this.activities.get(actId);
			if (!act || act.deleted) {
				return new Response("Not Found", {
					status: 404,
					headers: this.rateHeaders(),
				});
			}
			return new Response(JSON.stringify(toStravaJson(act)), {
				status: 200,
				headers: this.rateHeaders(),
			});
		}

		return new Response(`Unhandled Strava URL: ${req.method} ${req.url}`, {
			status: 404,
		});
	};
}

function round3(value: number): number {
	const rounded = Math.round((value + Number.EPSILON) * 1000) / 1000;
	return rounded === 0 ? 0 : rounded;
}

function collectObjectKeysDeep(
	value: unknown,
	out = new Set<string>(),
): Set<string> {
	if (Array.isArray(value)) {
		for (const entry of value) {
			collectObjectKeysDeep(entry, out);
		}
		return out;
	}
	if (typeof value === "object" && value !== null) {
		for (const [k, v] of Object.entries(value)) {
			out.add(k);
			collectObjectKeysDeep(v, out);
		}
	}
	return out;
}

function assertNoPrivateFieldLeak(payload: unknown, label: string): void {
	const keys = collectObjectKeysDeep(payload);
	for (const forbidden of FORBIDDEN_MEMBER_RESPONSE_KEYS) {
		expect(
			keys.has(forbidden),
			`${label} leaked forbidden field '${forbidden}'`,
		).toBe(false);
	}
}

interface PilotRoster {
	readonly ADM1: PilotAthleteSeed;
	readonly ADM2: PilotAthleteSeed;
	readonly P01: PilotAthleteSeed;
	readonly P02: PilotAthleteSeed;
	readonly P03: PilotAthleteSeed;
	readonly P04: PilotAthleteSeed;
	readonly P05: PilotAthleteSeed;
	readonly P06: PilotAthleteSeed;
	readonly P07: PilotAthleteSeed;
	readonly P08: PilotAthleteSeed;
	readonly allPilotAthletes: readonly PilotAthleteSeed[];
}

interface PilotEventContext {
	readonly eventId: number;
	readonly slug: string;
	readonly team1Id: number;
	readonly team2Id: number;
	readonly pilotRules: Rules;
	readonly roomStub: DurableObjectStub<LeaderboardRoom>;
}

interface PilotSimHarness {
	simNow: number;
	readonly db: D1Database;
	readonly testEnv: Env;
	readonly app: ReturnType<typeof createApp>;
	readonly strava: PilotStravaCloud;
	readonly telemetry: PilotTelemetryTracker;
	nextActId: () => number;
	execFetch: (path: string, init?: RequestInit) => Promise<Response>;
	runCron: (
		cronExpr: string,
	) => Promise<Awaited<ReturnType<ReturnType<typeof createScheduledHandler>>>>;
	postJson: (
		path: string,
		cookie: string,
		body?: unknown,
		method?: "POST" | "PUT" | "PATCH" | "DELETE",
	) => Promise<Response>;
	getWithCookie: (path: string, cookie: string) => Promise<Response>;
	postWebhook: (payload: {
		object_type: "activity" | "athlete";
		object_id: number;
		aspect_type: "create" | "update" | "delete";
		owner_id: number;
		event_time?: number;
		updates?: Record<string, unknown>;
	}) => Promise<void>;
	loginUser: (userId: number) => Promise<string>;
	fetchIndividualLb: (
		evCtx: PilotEventContext,
		cookie: string,
	) => Promise<ReturnType<typeof individualLeaderboardResponseSchema.parse>>;
	fetchTeamLb: (
		evCtx: PilotEventContext,
		cookie: string,
	) => Promise<ReturnType<typeof teamLeaderboardResponseSchema.parse>>;
}

function createPilotSimHarness(): PilotSimHarness {
	let idSeq = 95_000_000;
	let currentSimNow = START_AT - 2 * 86_400;
	const telemetry = createPilotTelemetryTracker();
	const nowFn = () => currentSimNow;

	const strava = new PilotStravaCloud(nowFn, telemetry);
	const instrumentedDb = createInstrumentedD1(env.DB, nowFn, telemetry);
	const testEnv: Env = {
		...env,
		DB: instrumentedDb,
		APP_URL: ORIGIN,
		STRAVA_SUBSCRIPTION_ID: SUBSCRIPTION_ID,
		STRAVA_WEBHOOK_PATH_SECRET: WEBHOOK_PATH_SECRET,
	};

	const appOptions: AppOptions = {
		now: nowFn,
		stravaFetch: strava.fetch,
		requestLogSink: () => {},
		webhookLogSink: () => {},
	};
	const app = createApp(appOptions);
	app.post("/auth/test-login/:userId", async (c) => {
		const sessionNow = Math.max(currentSimNow, Math.floor(Date.now() / 1000));
		const session = await createSession(
			c.env.DB,
			Number(c.req.param("userId")),
			sessionNow,
		);
		await setSessionCookie(c, session.id);
		return c.body(null, 204);
	});

	const scheduledHandler = createScheduledHandler({
		now: nowFn,
		stravaFetch: strava.fetch,
		cronLogSink: () => {},
	});

	const execFetch = async (
		path: string,
		init: RequestInit = {},
	): Promise<Response> => {
		telemetry.recordWorkerRequest(currentSimNow);
		const ctx = createExecutionContext();
		const res = await app.fetch(
			new Request(`${ORIGIN}${path}`, init),
			testEnv,
			ctx,
		);
		await waitOnExecutionContext(ctx);
		return res;
	};

	const getWithCookie = (path: string, cookie: string) =>
		execFetch(path, {
			method: "GET",
			headers: { Cookie: cookie },
		});

	return {
		get simNow() {
			return currentSimNow;
		},
		set simNow(next: number) {
			currentSimNow = next;
		},
		db: instrumentedDb,
		testEnv,
		app,
		strava,
		telemetry,
		nextActId() {
			idSeq += 1;
			return idSeq;
		},
		execFetch,
		async runCron(cronExpr: string) {
			const ctrl = createScheduledController({
				cron: cronExpr,
				scheduledTime: currentSimNow * 1000,
			});
			const ctx = createExecutionContext();
			const summary = await scheduledHandler(ctrl, testEnv, ctx);
			await waitOnExecutionContext(ctx);
			return summary;
		},
		postJson(
			path: string,
			cookie: string,
			body?: unknown,
			method: "POST" | "PUT" | "PATCH" | "DELETE" = "POST",
		) {
			return execFetch(path, {
				method,
				headers: {
					Origin: ORIGIN,
					Cookie: cookie,
					...(body !== undefined ? { "Content-Type": "application/json" } : {}),
				},
				body: body !== undefined ? JSON.stringify(body) : undefined,
			});
		},
		getWithCookie,
		async postWebhook(payload: {
			object_type: "activity" | "athlete";
			object_id: number;
			aspect_type: "create" | "update" | "delete";
			owner_id: number;
			event_time?: number;
			updates?: Record<string, unknown>;
		}) {
			const res = await execFetch(`/webhooks/strava/${WEBHOOK_PATH_SECRET}`, {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({
					subscription_id: SUBSCRIPTION_ID,
					event_time: payload.event_time ?? currentSimNow,
					...payload,
				}),
			});
			expect(res.status).toBe(200);
			if (
				payload.object_type === "activity" &&
				payload.aspect_type === "create"
			) {
				const lagRow = await env.DB.prepare(
					`SELECT (ar.evaluated_at - we.received_at) AS lag_s
					 FROM webhook_events we
					 JOIN activity_results ar ON ar.activity_id = we.object_id
					 WHERE we.object_type = 'activity'
					   AND we.aspect_type = 'create'
					   AND we.object_id = ?1
					   AND we.status = 'done'
					 ORDER BY we.id DESC
					 LIMIT 1`,
				)
					.bind(payload.object_id)
					.first<{ lag_s: number }>();
				if (lagRow !== null && Number.isFinite(lagRow.lag_s)) {
					telemetry.webhookCreateLatenciesS.push(Math.max(0, lagRow.lag_s));
				}
			}
		},
		async loginUser(userId: number): Promise<string> {
			const res = await execFetch(`/auth/test-login/${userId}`, {
				method: "POST",
				headers: { Origin: ORIGIN },
			});
			expect(res.status).toBe(204);
			const raw = res.headers.get("set-cookie") ?? "";
			return raw.split(";")[0]?.trim() ?? "";
		},
		async fetchIndividualLb(evCtx: PilotEventContext, cookie: string) {
			await runDurableObjectAlarm(evCtx.roomStub);
			const res = await getWithCookie(
				`/api/events/${evCtx.slug}/leaderboard?type=individual`,
				cookie,
			);
			expect(res.status).toBe(200);
			expect(res.headers.get("cache-control")).toContain("no-store");
			const json: unknown = await res.json();
			assertNoPrivateFieldLeak(json, "individualLeaderboard");
			return individualLeaderboardResponseSchema.parse(json);
		},
		async fetchTeamLb(evCtx: PilotEventContext, cookie: string) {
			await runDurableObjectAlarm(evCtx.roomStub);
			const res = await getWithCookie(
				`/api/events/${evCtx.slug}/leaderboard?type=team`,
				cookie,
			);
			expect(res.status).toBe(200);
			expect(res.headers.get("cache-control")).toContain("no-store");
			const json: unknown = await res.json();
			assertNoPrivateFieldLeak(json, "teamLeaderboard");
			return teamLeaderboardResponseSchema.parse(json);
		},
	};
}

async function seedPilotAccount(
	h: PilotSimHarness,
	params: {
		code: string;
		athleteId: number;
		displayName: string;
		sex: "M" | "F";
		role?: UserRole;
		consentVersion?: number | null;
	},
): Promise<PilotAthleteSeed> {
	const cVer =
		params.consentVersion !== undefined
			? params.consentVersion
			: CONSENT_VERSION;
	const row = await env.DB.prepare(
		`INSERT INTO users (
			strava_athlete_id, firstname, lastname, display_name, sex, role, status,
			consent_version, consent_at, created_at, updated_at
		) VALUES (?1, ?2, 'CLB', ?3, ?4, ?5, 'active', ?6, ?7, ?8, ?8)
		RETURNING id`,
	)
		.bind(
			params.athleteId,
			params.code,
			params.displayName,
			params.sex,
			params.role ?? "member",
			cVer,
			cVer !== null ? h.simNow : null,
			h.simNow,
		)
		.first<{ id: number }>();
	if (!row) throw new Error(`Failed to seed ${params.code}`);

	const accessToken = `test-access-tok-${params.code.toLowerCase()}-${params.athleteId}`;
	const tokenClient = new StravaClient({
		db: env.DB,
		clientId: h.testEnv.STRAVA_CLIENT_ID,
		clientSecret: h.testEnv.STRAVA_CLIENT_SECRET,
		tokenEncKey: h.testEnv.TOKEN_ENC_KEY,
		now: () => h.simNow,
	});
	await tokenClient.storeTokens(row.id, {
		access_token: accessToken,
		refresh_token: `test-refresh-tok-${params.code.toLowerCase()}-${params.athleteId}`,
		expires_at: END_AT + 30 * 86_400,
		scope: "read,activity:read_all",
	});
	h.strava.registerAthleteToken(params.athleteId, accessToken);
	const cookie = await h.loginUser(row.id);

	return {
		code: params.code,
		userId: row.id,
		athleteId: params.athleteId,
		sex: params.sex,
		displayName: params.displayName,
		cookie,
		accessToken,
	};
}

async function seedPilotRosterAndVerifyConsentV3(
	h: PilotSimHarness,
): Promise<PilotRoster> {
	const ADM1 = await seedPilotAccount(h, {
		code: "ADM1",
		athleteId: 880_901,
		displayName: "BTC Quản Trị ADM1",
		sex: "M",
		role: "admin",
	});
	const ADM2 = await seedPilotAccount(h, {
		code: "ADM2",
		athleteId: 880_902,
		displayName: "BTC Quản Trị ADM2",
		sex: "F",
		role: "admin",
	});

	const P01 = await seedPilotAccount(h, {
		code: "P01",
		athleteId: 880_001,
		displayName: "VĐV Pilot P01",
		sex: "M",
	});
	const P02 = await seedPilotAccount(h, {
		code: "P02",
		athleteId: 880_002,
		displayName: "VĐV Pilot P02",
		sex: "F",
	});
	const P03 = await seedPilotAccount(h, {
		code: "P03",
		athleteId: 880_003,
		displayName: "VĐV Pilot P03",
		sex: "M",
	});
	const P04 = await seedPilotAccount(h, {
		code: "P04",
		athleteId: 880_004,
		displayName: "VĐV Pilot P04",
		sex: "F",
	});
	const P05 = await seedPilotAccount(h, {
		code: "P05",
		athleteId: 880_005,
		displayName: "VĐV Pilot P05",
		sex: "M",
	});
	const P06 = await seedPilotAccount(h, {
		code: "P06",
		athleteId: 880_006,
		displayName: "VĐV Pilot P06",
		sex: "F",
	});
	const P07 = await seedPilotAccount(h, {
		code: "P07",
		athleteId: 880_007,
		displayName: "VĐV Thử Nghiệm P07",
		sex: "M",
		consentVersion: 2,
	});
	const P08 = await seedPilotAccount(h, {
		code: "P08",
		athleteId: 880_008,
		displayName: "VĐV Thử Nghiệm P08",
		sex: "F",
	});

	// T5.4 / §8 ý 15: P07 đang ở consent v2 bị chặn bởi requireConsent cho tới khi đồng ý bản 3
	const p07PreConsentEvents = await h.getWithCookie("/api/events", P07.cookie);
	expect(p07PreConsentEvents.status).toBe(403);
	expect(
		errorResponseSchema.parse(await p07PreConsentEvents.json()).error.code,
	).toBe("CONSENT_REQUIRED");

	const p07ConsentRes = await h.postJson("/api/me/consent", P07.cookie);
	expect(p07ConsentRes.status).toBe(200);
	const p07MeConsented = meResponseSchema.parse(await p07ConsentRes.json());
	expect(p07MeConsented.consent_at).toBe(h.simNow);

	return {
		ADM1,
		ADM2,
		P01,
		P02,
		P03,
		P04,
		P05,
		P06,
		P07,
		P08,
		allPilotAthletes: [P01, P02, P03, P04, P05, P06, P07, P08],
	};
}

async function createAndPublishPilotEvent(
	h: PilotSimHarness,
	roster: PilotRoster,
	activeRoomEventIds: Set<number>,
): Promise<PilotEventContext> {
	const pilotRules: Rules = {
		...structuredClone(DEFAULT_RULES),
		leaderboard: { visibility: "members" },
		activity_log: {
			visibility: "off",
			map_hr_cadence: "owner_and_admin",
		},
	};

	const createEvRes = await h.postJson(
		"/api/admin/events",
		roster.ADM1.cookie,
		{
			name: "Giải Pilot CLB Sprint 5",
			description: "Sự kiện pilot 7 ngày + 72h ân hạn kiểm chứng toàn diện.",
			category: "team_battle",
			start_date: START_DATE,
			end_date: END_DATE,
			registration_open_date: "2026-11-24",
			team_lock_date: TEAM_LOCK_DATE,
			grace_hours: GRACE_HOURS,
			timezone: TZ,
			has_teams: true,
			featured: true,
			publish_now: false,
			rules: pilotRules,
			teams: [{ name: "Đội Bình Minh" }, { name: "Đội Tia Chớp" }],
		},
	);
	expect(createEvRes.status).toBe(201);
	const draftDetail = adminEventDetailSchema.parse(await createEvRes.json());
	expect(draftDetail.status).toBe("draft");
	expect(draftDetail.published).toBe(false);
	expect(draftDetail.grace_hours).toBe(72);
	expect(draftDetail.team_lock_at).toBe(TEAM_LOCK_AT);
	expect(draftDetail.teams).toHaveLength(2);

	const eventId = draftDetail.id;
	const slug = draftDetail.slug;
	const team1Id = draftDetail.teams[0]?.id ?? 0;
	const team2Id = draftDetail.teams[1]?.id ?? 0;
	expect(team1Id).toBeGreaterThan(0);
	expect(team2Id).toBeGreaterThan(0);
	const roomStub = getRoomStub(eventId, activeRoomEventIds);

	// BR-21: Không tồn tại endpoint DELETE /api/admin/events/:id
	const delEvRes = await h.postJson(
		`/api/admin/events/${eventId}`,
		roster.ADM1.cookie,
		undefined,
		"DELETE",
	);
	expect([404, 405]).toContain(delEvRes.status);

	const publishRes = await h.postJson(
		`/api/admin/events/${eventId}/publish`,
		roster.ADM1.cookie,
	);
	expect(publishRes.status).toBe(200);
	const publishedDetail = adminEventDetailSchema.parse(await publishRes.json());
	expect(publishedDetail.published).toBe(true);
	expect(publishedDetail.status).toBe("upcoming");

	// Khách chưa đăng nhập bị chặn 401 trên cả danh sách sự kiện, BXH và dashboard tổng quan (BR-25)
	for (const guestPath of [
		"/api/events",
		`/api/events/${slug}/leaderboard?type=individual`,
		"/api/stats/overview",
	]) {
		const guestRes = await h.execFetch(guestPath);
		expect(guestRes.status).toBe(401);
		expect(guestRes.headers.get("cache-control")).toContain("no-store");
	}

	// P02..P08 tham gia giải trước ngày khai mạc (P01 tham gia chiều Ngày 1 để kiểm thử count_before_join)
	h.simNow = START_AT - 12 * 3600;
	const preStartAssignments: ReadonlyArray<[PilotAthleteSeed, number]> = [
		[roster.P02, team1Id],
		[roster.P03, team1Id],
		[roster.P04, team2Id],
		[roster.P05, team2Id],
		[roster.P06, team2Id],
		[roster.P07, team1Id],
		[roster.P08, team2Id],
	];
	for (const [athlete, assignedTeamId] of preStartAssignments) {
		const joinRes = await h.postJson(
			`/api/events/${slug}/join`,
			athlete.cookie,
			{ team_id: assignedTeamId },
		);
		expect(joinRes.status).toBe(200);
	}

	return { eventId, slug, team1Id, team2Id, pilotRules, roomStub };
}

async function runDay1OpeningLiveWsAndDedupe(
	h: PilotSimHarness,
	roster: PilotRoster,
	evCtx: PilotEventContext,
	activeClientSockets: WebSocket[],
): Promise<void> {
	h.simNow = START_AT + 300;
	const day1Cron = await h.runCron(CRON_EVERY_5_MIN);
	expect(day1Cron).toMatchObject({
		kind: "five_minute_queue",
		eventsTransitioned: 1,
	});
	const evDay1 = adminEventDetailSchema.parse(
		await (
			await h.getWithCookie(
				`/api/admin/events/${evCtx.eventId}`,
				roster.ADM1.cookie,
			)
		).json(),
	);
	expect(evDay1.status).toBe("running");

	// P01 chạy 6.0 km sáng Ngày 1 trước khi bấm tham gia lúc 14:00 ICT (count_before_join)
	h.strava.putActivity({
		id: h.nextActId(),
		athleteId: roster.P01.athleteId,
		name: "Chạy sáng Ngày 1 trước khi bấm tham gia",
		sportType: "Run",
		distanceM: 6_000,
		movingTimeS: 1_920,
		startAt: START_AT + 6 * 3600,
		deviceName: "Garmin Forerunner 265",
	});

	h.simNow = START_AT + 14 * 3600;
	const p01JoinRes = await h.postJson(
		`/api/events/${evCtx.slug}/join`,
		roster.P01.cookie,
		{ team_id: evCtx.team1Id },
	);
	expect(p01JoinRes.status).toBe(200);

	const p01MeAfterJoin = myProgressSchema.parse(
		await (
			await h.getWithCookie(`/api/events/${evCtx.slug}/me`, roster.P01.cookie)
		).json(),
	);
	expect(p01MeAfterJoin.joined).toBe(true);
	if (p01MeAfterJoin.joined) {
		expect(p01MeAfterJoin.total_km).toBeCloseTo(6.0, 3);
		expect(p01MeAfterJoin.strava_km).toBeCloseTo(6.0, 3);
	}

	// Kịch bản 1: Chạy ngoài trời Garmin -> valid + 2 trình duyệt WebSocket tự cập nhật live
	await runDurableObjectAlarm(evCtx.roomStub);
	const wsClient1 = await openLiveWebSocket({
		app: h.app,
		testEnv: h.testEnv,
		appOrigin: ORIGIN,
		slug: evCtx.slug,
		cookie: roster.P01.cookie,
		activeClientSockets,
	});
	const wsClient2 = await openLiveWebSocket({
		app: h.app,
		testEnv: h.testEnv,
		appOrigin: ORIGIN,
		slug: evCtx.slug,
		cookie: roster.P02.cookie,
		activeClientSockets,
	});
	await wsClient1.waitForCount(3);
	await wsClient2.waitForCount(3);

	const hello1 = wsHelloMessageSchema.parse(
		atOrThrow(wsClient1.parsedMessages, 0),
	);
	const hello2 = wsHelloMessageSchema.parse(
		atOrThrow(wsClient2.parsedMessages, 0),
	);
	expect(hello1.version).toBe(hello2.version);

	h.simNow = START_AT + 17 * 3600 + 1800;
	const sc1WatchAct = h.strava.putActivity({
		id: h.nextActId(),
		athleteId: roster.P01.athleteId,
		name: "Chạy chiều Garmin Ngày 1",
		sportType: "Run",
		distanceM: 5_200,
		movingTimeS: 1_664,
		startAt: h.simNow - 1_800,
		deviceName: "Garmin Forerunner 265",
	});
	await h.postWebhook({
		object_type: "activity",
		object_id: sc1WatchAct.id,
		aspect_type: "create",
		owner_id: roster.P01.athleteId,
	});

	expect(await runDurableObjectAlarm(evCtx.roomStub)).toBe(true);
	await wsClient1.waitForCount(5);
	await wsClient2.waitForCount(5);

	const liveInd1 = wsLeaderboardMessageSchema.parse(
		atOrThrow(wsClient1.parsedMessages, 3),
	);
	const liveTeam1 = wsTeamLeaderboardMessageSchema.parse(
		atOrThrow(wsClient1.parsedMessages, 4),
	);
	const liveInd2 = wsLeaderboardMessageSchema.parse(
		atOrThrow(wsClient2.parsedMessages, 3),
	);
	const liveTeam2 = wsTeamLeaderboardMessageSchema.parse(
		atOrThrow(wsClient2.parsedMessages, 4),
	);
	assertNoPrivateFieldLeak(liveInd1, "wsLeaderboardMessage");
	assertNoPrivateFieldLeak(liveTeam1, "wsTeamLeaderboardMessage");
	expect(liveInd1.version).toBe(hello1.version + 1);
	expect(liveTeam1.version).toBe(hello1.version + 1);
	expect(liveInd2).toEqual(liveInd1);
	expect(liveTeam2).toEqual(liveTeam1);

	const lbAfterSc1 = await h.fetchIndividualLb(evCtx, roster.P02.cookie);
	expect(lbAfterSc1.version).toBe(liveInd1.version);
	expect(
		lbAfterSc1.rows.find((r) => r.user_id === roster.P01.userId)?.total_km,
	).toBeCloseTo(11.2, 3);

	wsClient1.ws.close(1000, "done sc1");
	wsClient2.ws.close(1000, "done sc1");

	// Kịch bản 2 [BR-08]: Cùng buổi ghi cả đồng hồ COROS + App điện thoại -> chỉ tính đồng hồ
	h.simNow = START_AT + 19 * 3600;
	const sc2Start = h.simNow - 2_400;
	const sc2WatchAct = h.strava.putActivity({
		id: h.nextActId(),
		athleteId: roster.P02.athleteId,
		name: "COROS Pace 3 Evening Run",
		sportType: "Run",
		distanceM: 6_200,
		movingTimeS: 2_046,
		elapsedTimeS: 2_100,
		startAt: sc2Start,
		deviceName: "COROS Pace 3",
	});
	const sc2PhoneAct = h.strava.putActivity({
		id: h.nextActId(),
		athleteId: roster.P02.athleteId,
		name: "Strava iPhone Duplicate Recording",
		sportType: "Run",
		distanceM: 6_150,
		movingTimeS: 2_030,
		elapsedTimeS: 2_090,
		startAt: sc2Start + 30,
		deviceName: "Strava iPhone App",
		hasHeartrate: false,
	});
	await h.postWebhook({
		object_type: "activity",
		object_id: sc2PhoneAct.id,
		aspect_type: "create",
		owner_id: roster.P02.athleteId,
	});
	await h.postWebhook({
		object_type: "activity",
		object_id: sc2WatchAct.id,
		aspect_type: "create",
		owner_id: roster.P02.athleteId,
	});

	const sc2Rows = await env.DB.prepare(
		`SELECT activity_id, final_status, counted_km, reasons_json
		 FROM activity_results
		 WHERE event_id = ?1 AND user_id = ?2
		 ORDER BY activity_id ASC`,
	)
		.bind(evCtx.eventId, roster.P02.userId)
		.all<{
			activity_id: number;
			final_status: string;
			counted_km: number;
			reasons_json: string;
		}>();
	expect(sc2Rows.results).toEqual([
		{
			activity_id: sc2WatchAct.id,
			final_status: "valid",
			counted_km: 6.2,
			reasons_json: "[]",
		},
		{
			activity_id: sc2PhoneAct.id,
			final_status: "duplicate",
			counted_km: 0,
			reasons_json: JSON.stringify([`DUPLICATE_OF:${sc2WatchAct.id}`]),
		},
	]);
}

async function runDay2FastRunnerManualRetypedAndTeamSwitch(
	h: PilotSimHarness,
	roster: PilotRoster,
	evCtx: PilotEventContext,
): Promise<void> {
	h.simNow = START_AT + 86_400 + 7 * 3600;

	// VĐV chạy nhanh thật (< 4:00/km trên Apple Watch Ultra 2) -> valid, risk_score = 0
	const fastSplits: UpstreamSplit[] = [
		222, 228, 220, 230, 224, 226, 219, 231, 223, 227,
	].map((t) => ({ distance: 1000, moving_time: t, elapsed_time: t + 1 }));
	const p03FastAct = h.strava.putActivity({
		id: h.nextActId(),
		athleteId: roster.P03.athleteId,
		name: "Tempo 10K Pace 3:45",
		sportType: "Run",
		distanceM: 10_000,
		movingTimeS: 2_250,
		elapsedTimeS: 2_260,
		startAt: h.simNow - 2_400,
		deviceName: "Apple Watch Ultra 2",
		hasHeartrate: true,
		avgHr: 168,
		maxHr: 182,
		avgCadence: 92,
		maxSpeedMs: 5.1,
		splits: fastSplits,
	});
	await h.postWebhook({
		object_type: "activity",
		object_id: p03FastAct.id,
		aspect_type: "create",
		owner_id: roster.P03.athleteId,
	});

	const fastResult = await env.DB.prepare(
		"SELECT auto_status, final_status, risk_score, reasons_json, counted_km FROM activity_results WHERE event_id = ?1 AND activity_id = ?2",
	)
		.bind(evCtx.eventId, p03FastAct.id)
		.first<{
			auto_status: string;
			final_status: string;
			risk_score: number;
			reasons_json: string;
			counted_km: number;
		}>();
	expect(fastResult).toEqual({
		auto_status: "valid",
		final_status: "valid",
		risk_score: 0,
		reasons_json: "[]",
		counted_km: 10,
	});

	// Kịch bản 3 [BR-06]: Nhập tay (manual: true) -> rejected MANUAL
	h.simNow = START_AT + 86_400 + 12 * 3600;
	const sc3ManualAct = h.strava.putActivity({
		id: h.nextActId(),
		athleteId: roster.P03.athleteId,
		name: "Nhập tay buổi trưa",
		sportType: "Run",
		distanceM: 5_000,
		movingTimeS: 1_500,
		startAt: h.simNow - 1_800,
		manual: true,
		hasGps: false,
		deviceName: null,
		hasHeartrate: false,
		splits: [],
	});
	await h.postWebhook({
		object_type: "activity",
		object_id: sc3ManualAct.id,
		aspect_type: "create",
		owner_id: roster.P03.athleteId,
	});

	const sc3Res = await env.DB.prepare(
		"SELECT final_status, counted_km, reasons_json FROM activity_results WHERE event_id = ?1 AND activity_id = ?2",
	)
		.bind(evCtx.eventId, sc3ManualAct.id)
		.first<{
			final_status: string;
			counted_km: number;
			reasons_json: string;
		}>();
	expect(sc3Res?.final_status).toBe("rejected");
	expect(sc3Res?.counted_km).toBe(0);
	expect(JSON.parse(sc3Res?.reasons_json ?? "[]")).toContain("MANUAL");

	// Kịch bản 4 [BR-17]: Đổi môn Run -> Ride -> Run qua webhook activity/update thật ->
	// diffActivity ghi activity_changes, RETYPED -> rejected, điểm nghi vấn tăng, KHÔNG tự chặn!
	h.simNow = START_AT + 86_400 + 17 * 3600;
	const sc4RetypedAct = h.strava.putActivity({
		id: h.nextActId(),
		athleteId: roster.P06.athleteId,
		name: "Bài đổi môn trên Strava",
		sportType: "Run",
		distanceM: 6_000,
		movingTimeS: 1_980,
		startAt: h.simNow - 2_100,
		deviceName: "COROS Pace 3",
	});
	await h.postWebhook({
		object_type: "activity",
		object_id: sc4RetypedAct.id,
		aspect_type: "create",
		owner_id: roster.P06.athleteId,
	});

	h.simNow += 60;
	sc4RetypedAct.sportType = "Ride";
	await h.postWebhook({
		object_type: "activity",
		object_id: sc4RetypedAct.id,
		aspect_type: "update",
		owner_id: roster.P06.athleteId,
		updates: { type: "Ride" },
	});

	h.simNow += 60;
	sc4RetypedAct.sportType = "Run";
	await h.postWebhook({
		object_type: "activity",
		object_id: sc4RetypedAct.id,
		aspect_type: "update",
		owner_id: roster.P06.athleteId,
		updates: { type: "Run" },
	});

	// Xác minh bảng activity_changes lưu đúng 2 bước chuyển môn thực tế từ diffActivity
	const sc4Changes = await env.DB.prepare(
		"SELECT field, old_value, new_value FROM activity_changes WHERE activity_id = ?1 ORDER BY id ASC",
	)
		.bind(sc4RetypedAct.id)
		.all<{ field: string; old_value: string; new_value: string }>();
	expect(sc4Changes.results).toEqual([
		{ field: "sport_type", old_value: "Run", new_value: "Ride" },
		{ field: "sport_type", old_value: "Ride", new_value: "Run" },
	]);

	const sc4Res = await env.DB.prepare(
		"SELECT final_status, risk_score, reasons_json FROM activity_results WHERE event_id = ?1 AND activity_id = ?2",
	)
		.bind(evCtx.eventId, sc4RetypedAct.id)
		.first<{
			final_status: string;
			risk_score: number;
			reasons_json: string;
		}>();
	expect(sc4Res?.final_status).toBe("rejected");
	expect(JSON.parse(sc4Res?.reasons_json ?? "[]")).toContain("RETYPED");

	// Xác minh Admin xem Hồ sơ rủi ro thấy đầy đủ điểm nghi vấn & lịch sử đổi môn
	const riskRes = await h.getWithCookie(
		`/api/admin/users/${roster.P06.userId}/risk?event_id=${evCtx.eventId}`,
		roster.ADM1.cookie,
	);
	expect(riskRes.status).toBe(200);
	const riskProfile = userRiskResponseSchema.parse(await riskRes.json());
	expect(riskProfile.suspicion.score).toBeGreaterThanOrEqual(30);
	expect(["watch", "suspect"]).toContain(riskProfile.suspicion.level);
	expect(riskProfile.suspicion.reasons.some((r) => r.code === "RETYPED")).toBe(
		true,
	);
	expect(riskProfile.changes).toHaveLength(2);

	const p06AutoBlocks = await env.DB.prepare(
		"SELECT COUNT(*) AS cnt FROM user_blocks WHERE user_id = ?1",
	)
		.bind(roster.P06.userId)
		.first<{ cnt: number }>();
	expect(p06AutoBlocks?.cnt).toBe(0);

	// Kịch bản 10 Phần 1 [BR-01]: Đổi đội trước team_lock_at -> thành công
	h.simNow = TEAM_LOCK_AT - 3_600;
	const changeBeforeLockRes = await h.postJson(
		`/api/events/${evCtx.slug}/team`,
		roster.P02.cookie,
		{ team_id: evCtx.team2Id },
		"PUT",
	);
	expect(changeBeforeLockRes.status).toBe(200);
	expect(await changeBeforeLockRes.json()).toEqual({
		joined: true,
		event: evCtx.slug,
		team_id: evCtx.team2Id,
	});
}

async function runEmergencySelfOnlyVisibilityDrill(
	h: PilotSimHarness,
	roster: PilotRoster,
	evCtx: PilotEventContext,
	activeClientSockets: WebSocket[],
): Promise<void> {
	// docs/21 §8 ý 2: "Strava trả lời 'không' giữa pilot → đổi self_only ngay"
	const selfOnlyRules: Rules = {
		...structuredClone(evCtx.pilotRules),
		leaderboard: { visibility: "self_only" },
	};
	const toSelfOnlyRes = await h.postJson(
		`/api/admin/events/${evCtx.eventId}`,
		roster.ADM1.cookie,
		{ rules: selfOnlyRules },
		"PATCH",
	);
	expect(toSelfOnlyRes.status).toBe(200);

	// 1) Ngay lập tức trên WebSocket `/live` (TRƯỚC cả khi DO alarm 2s kịp chạy), thành viên chỉ nhận dòng của chính mình!
	const p01SelfWs = await openLiveWebSocket({
		app: h.app,
		testEnv: h.testEnv,
		appOrigin: ORIGIN,
		slug: evCtx.slug,
		cookie: roster.P01.cookie,
		activeClientSockets,
	});
	await p01SelfWs.waitForCount(3);
	const wsSelfInd = wsLeaderboardMessageSchema.parse(
		atOrThrow(p01SelfWs.parsedMessages, 1),
	);
	const wsSelfTeam = wsTeamLeaderboardMessageSchema.parse(
		atOrThrow(p01SelfWs.parsedMessages, 2),
	);
	expect(wsSelfInd.rows.map((r) => r.user_id)).toEqual([roster.P01.userId]);
	expect(wsSelfTeam.rows).toEqual([]);
	p01SelfWs.ws.close(1000, "done self_only ws");

	// 2) Trên HTTP GET /api/events/:slug/leaderboard: thành viên chỉ thấy dòng của chính mình + total_km_event;
	//    Admin vẫn thấy toàn bộ VĐV và toàn bộ đội!
	const memberSelfLb = await h.fetchIndividualLb(evCtx, roster.P01.cookie);
	expect(memberSelfLb.visibility).toBe("self_only");
	expect(memberSelfLb.rows.map((r) => r.user_id)).toEqual([roster.P01.userId]);
	expect(memberSelfLb.total_km_event).toBeGreaterThan(
		memberSelfLb.rows[0]?.points_km ?? 0,
	);
	for (const peer of [roster.P02, roster.P03, roster.P04]) {
		expect(JSON.stringify(memberSelfLb)).not.toContain(peer.displayName);
	}

	const memberSelfTeamLb = await h.fetchTeamLb(evCtx, roster.P01.cookie);
	expect(memberSelfTeamLb.visibility).toBe("self_only");
	expect(memberSelfTeamLb.rows).toEqual([]);
	expect(memberSelfTeamLb.total_km_event ?? 0).toBeCloseTo(
		memberSelfLb.total_km_event ?? 0,
		3,
	);

	// Chi tiết đội dưới chế độ self_only cũng che danh sách thành viên khác và tổng điểm đội với member
	const memberTeamDetailRes = await h.getWithCookie(
		`/api/events/${evCtx.slug}/teams/${evCtx.team1Id}`,
		roster.P01.cookie,
	);
	expect(memberTeamDetailRes.status).toBe(200);
	const memberTeamDetail = teamDetailResponseSchema.parse(
		await memberTeamDetailRes.json(),
	);
	assertNoPrivateFieldLeak(memberTeamDetail, "teamDetail");
	expect(memberTeamDetail.members.map((m) => m.user_id)).toEqual([
		roster.P01.userId,
	]);
	expect(memberTeamDetail.team.points_km).toBe(0);

	const adminFullLbUnderSelfOnly = await h.fetchIndividualLb(
		evCtx,
		roster.ADM1.cookie,
	);
	expect(adminFullLbUnderSelfOnly.visibility).toBe("self_only");
	expect(adminFullLbUnderSelfOnly.rows.length).toBeGreaterThanOrEqual(4);
	const adminTeamLbUnderSelfOnly = await h.fetchTeamLb(
		evCtx,
		roster.ADM1.cookie,
	);
	expect(adminTeamLbUnderSelfOnly.rows).toHaveLength(2);

	// 3) Khôi phục `leaderboard.visibility = "members"` -> thành viên lập tức thấy lại toàn bộ BXH!
	const restoreMembersRes = await h.postJson(
		`/api/admin/events/${evCtx.eventId}`,
		roster.ADM1.cookie,
		{ rules: evCtx.pilotRules },
		"PATCH",
	);
	expect(restoreMembersRes.status).toBe(200);

	const restoredMemberLb = await h.fetchIndividualLb(evCtx, roster.P01.cookie);
	expect(restoredMemberLb.visibility).toBe("members");
	expect(restoredMemberLb.rows.length).toBeGreaterThanOrEqual(4);
	const restoredTeamLb = await h.fetchTeamLb(evCtx, roster.P01.cookie);
	expect(restoredTeamLb.rows).toHaveLength(2);
}

async function runDay3TeamLockOnlyMeMidnightAndSelfOnlyDrill(
	h: PilotSimHarness,
	roster: PilotRoster,
	evCtx: PilotEventContext,
	activeClientSockets: WebSocket[],
): Promise<void> {
	// Kịch bản 10 Phần 2: Sau team_lock_at -> 409 TEAM_LOCKED
	h.simNow = TEAM_LOCK_AT + 10 * 3600;
	const changeAfterLockRes = await h.postJson(
		`/api/events/${evCtx.slug}/team`,
		roster.P02.cookie,
		{ team_id: evCtx.team1Id },
		"PUT",
	);
	expect(changeAfterLockRes.status).toBe(409);
	expect(
		errorResponseSchema.parse(await changeAfterLockRes.json()).error.code,
	).toBe("TEAM_LOCKED");

	// Kịch bản 5 [BR-16][BR-27]: Hoạt động "only_me" vẫn tính km, người khác không thấy chi tiết
	const sc5PrivateAct = h.strava.putActivity({
		id: h.nextActId(),
		athleteId: roster.P04.athleteId,
		name: "Chạy riêng tư quanh nhà P04",
		sportType: "Run",
		distanceM: 8_000,
		movingTimeS: 2_640,
		startAt: h.simNow - 3_000,
		visibility: "only_me",
		deviceName: "Garmin Forerunner 965",
	});
	await h.postWebhook({
		object_type: "activity",
		object_id: sc5PrivateAct.id,
		aspect_type: "create",
		owner_id: roster.P04.athleteId,
	});

	const p04Progress = myProgressSchema.parse(
		await (
			await h.getWithCookie(`/api/events/${evCtx.slug}/me`, roster.P04.cookie)
		).json(),
	);
	expect(p04Progress.joined).toBe(true);
	if (p04Progress.joined) {
		expect(p04Progress.total_km).toBeCloseTo(8.0, 3);
		expect(p04Progress.points_km).toBeCloseTo(8.0, 3);
	}

	const peerDetailPrivate = await h.getWithCookie(
		`/api/activities/${sc5PrivateAct.id}?event=${evCtx.slug}`,
		roster.P01.cookie,
	);
	expect(peerDetailPrivate.status).toBe(404);

	const peerClubLogOff = await h.getWithCookie(
		`/api/events/${evCtx.slug}/activities`,
		roster.P01.cookie,
	);
	expect(peerClubLogOff.status).toBe(403);
	expect(
		errorResponseSchema.parse(await peerClubLogOff.json()).error.code,
	).toBe("ACTIVITY_LOG_OFF");

	// Mở tạm nhật ký "summary" để kiểm chứng che server-side (BR-27), rồi trả về "off"
	const enableSummaryRules: Rules = {
		...structuredClone(evCtx.pilotRules),
		activity_log: {
			visibility: "summary",
			map_hr_cadence: "owner_and_admin",
		},
	};
	expect(
		(
			await h.postJson(
				`/api/admin/events/${evCtx.eventId}`,
				roster.ADM1.cookie,
				{ rules: enableSummaryRules },
				"PATCH",
			)
		).status,
	).toBe(200);

	const peerClubLogSummaryRes = await h.getWithCookie(
		`/api/events/${evCtx.slug}/activities`,
		roster.P01.cookie,
	);
	expect(peerClubLogSummaryRes.status).toBe(200);
	const peerClubLogJson: unknown = await peerClubLogSummaryRes.json();
	assertNoPrivateFieldLeak(peerClubLogJson, "memberActivityLog");
	const peerClubLogSummary = activityLogResponseSchema.parse(peerClubLogJson);
	const maskedRow = peerClubLogSummary.items.find(
		(it) => it.id === sc5PrivateAct.id,
	);
	expect(maskedRow).toMatchObject({
		id: sc5PrivateAct.id,
		user_id: roster.P04.userId,
		is_private: true,
		distance_km: null,
		moving_time_s: null,
		pace_s_per_km: null,
		counted_km: null,
		points_km: null,
	});
	const memberLogKeys = collectObjectKeysDeep(maskedRow);
	expect(memberLogKeys.has("name")).toBe(false);
	expect(memberLogKeys.has("device_name")).toBe(false);

	expect(
		(
			await h.postJson(
				`/api/admin/events/${evCtx.eventId}`,
				roster.ADM1.cookie,
				{ rules: evCtx.pilotRules },
				"PATCH",
			)
		).status,
	).toBe(200);

	// Diễn tập phương án khẩn cấp docs/21 §8 ý 2: chuyển nóng `members` -> `self_only` -> `members`
	await runEmergencySelfOnlyVisibilityDrill(
		h,
		roster,
		evCtx,
		activeClientSockets,
	);

	// Kịch bản 7: Chạy qua nửa đêm (23:40 ngày 2026-12-03 -> 00:25 ngày 2026-12-04) -> local_date = "2026-12-03"
	const day3StartEpoch = zonedDayStartToEpoch("2026-12-03", TZ);
	const crossMidnightStart = day3StartEpoch + 23 * 3600 + 40 * 60;
	h.simNow = crossMidnightStart + 2_800;
	const sc7CrossMidnightAct = h.strava.putActivity({
		id: h.nextActId(),
		athleteId: roster.P01.athleteId,
		name: "Chạy xuyên nửa đêm 23:40",
		sportType: "Run",
		distanceM: 7_500,
		movingTimeS: 2_700,
		elapsedTimeS: 2_730,
		startAt: crossMidnightStart,
		deviceName: "Garmin Forerunner 265",
	});
	await h.postWebhook({
		object_type: "activity",
		object_id: sc7CrossMidnightAct.id,
		aspect_type: "create",
		owner_id: roster.P01.athleteId,
	});

	const sc7Row = await env.DB.prepare(
		"SELECT final_status, local_date, counted_km FROM activity_results WHERE event_id = ?1 AND activity_id = ?2",
	)
		.bind(evCtx.eventId, sc7CrossMidnightAct.id)
		.first<{
			final_status: string;
			local_date: string;
			counted_km: number;
		}>();
	expect(sc7Row).toEqual({
		final_status: "valid",
		local_date: "2026-12-03",
		counted_km: 7.5,
	});
}

async function runDay4DeleteAndTreadmillRuleToggle(
	h: PilotSimHarness,
	roster: PilotRoster,
	evCtx: PilotEventContext,
): Promise<void> {
	h.simNow = zonedDayStartToEpoch("2026-12-04", TZ) + 9 * 3600;

	// Kịch bản 6: Xoá hoạt động trên Strava (activity/delete) -> biến khỏi stats và BXH
	const sc6TempAct = h.strava.putActivity({
		id: h.nextActId(),
		athleteId: roster.P03.athleteId,
		name: "Bài chạy sẽ xoá trên Strava",
		sportType: "Run",
		distanceM: 4_000,
		movingTimeS: 1_280,
		startAt: h.simNow - 1_500,
		deviceName: "Apple Watch Ultra 2",
	});
	await h.postWebhook({
		object_type: "activity",
		object_id: sc6TempAct.id,
		aspect_type: "create",
		owner_id: roster.P03.athleteId,
	});

	const p03BeforeDel = myProgressSchema.parse(
		await (
			await h.getWithCookie(`/api/events/${evCtx.slug}/me`, roster.P03.cookie)
		).json(),
	);
	expect(p03BeforeDel.joined && p03BeforeDel.total_km).toBeCloseTo(14.0, 3);

	h.simNow += 120;
	sc6TempAct.deleted = true;
	await h.postWebhook({
		object_type: "activity",
		object_id: sc6TempAct.id,
		aspect_type: "delete",
		owner_id: roster.P03.athleteId,
	});

	const p03AfterDel = myProgressSchema.parse(
		await (
			await h.getWithCookie(`/api/events/${evCtx.slug}/me`, roster.P03.cookie)
		).json(),
	);
	expect(p03AfterDel.joined && p03AfterDel.total_km).toBeCloseTo(10.0, 3);
	const lbAfterSc6 = await h.fetchIndividualLb(evCtx, roster.P01.cookie);
	expect(
		lbAfterSc6.rows.find((r) => r.user_id === roster.P03.userId)?.total_km,
	).toBeCloseTo(10.0, 3);

	// Kịch bản 9: Máy chạy bộ theo allow_trainer (false -> rejected TREADMILL; true -> valid; false -> rejected)
	h.simNow = zonedDayStartToEpoch("2026-12-04", TZ) + 17 * 3600;
	const p05OutdoorPhoneAct = h.strava.putActivity({
		id: h.nextActId(),
		athleteId: roster.P05.athleteId,
		name: "Chạy điện thoại ngoài trời P05",
		sportType: "Run",
		distanceM: 5_500,
		movingTimeS: 1_870,
		startAt: h.simNow - 5_000,
		deviceName: "Strava Android App",
		hasHeartrate: false,
	});
	const sc9TreadmillAct = h.strava.putActivity({
		id: h.nextActId(),
		athleteId: roster.P05.athleteId,
		name: "Chạy máy chạy bộ trong nhà",
		sportType: "Run",
		distanceM: 5_000,
		movingTimeS: 1_650,
		startAt: h.simNow - 1_800,
		trainer: true,
		hasGps: true,
		deviceName: "Garmin Forerunner 165",
	});
	await h.postWebhook({
		object_type: "activity",
		object_id: p05OutdoorPhoneAct.id,
		aspect_type: "create",
		owner_id: roster.P05.athleteId,
	});
	await h.postWebhook({
		object_type: "activity",
		object_id: sc9TreadmillAct.id,
		aspect_type: "create",
		owner_id: roster.P05.athleteId,
	});

	const sc9Rejected = await env.DB.prepare(
		"SELECT final_status, counted_km, reasons_json FROM activity_results WHERE event_id = ?1 AND activity_id = ?2",
	)
		.bind(evCtx.eventId, sc9TreadmillAct.id)
		.first<{
			final_status: string;
			counted_km: number;
			reasons_json: string;
		}>();
	expect(sc9Rejected).toEqual({
		final_status: "rejected",
		counted_km: 0,
		reasons_json: JSON.stringify(["TREADMILL"]),
	});

	const trainerAllowedRules: Rules = {
		...structuredClone(evCtx.pilotRules),
		allow_trainer: true,
	};
	expect(
		(
			await h.postJson(
				`/api/admin/events/${evCtx.eventId}`,
				roster.ADM1.cookie,
				{ rules: trainerAllowedRules },
				"PATCH",
			)
		).status,
	).toBe(200);

	const sc9ValidWhenAllowed = await env.DB.prepare(
		"SELECT final_status, counted_km FROM activity_results WHERE event_id = ?1 AND activity_id = ?2",
	)
		.bind(evCtx.eventId, sc9TreadmillAct.id)
		.first<{ final_status: string; counted_km: number }>();
	expect(sc9ValidWhenAllowed).toEqual({
		final_status: "valid",
		counted_km: 5,
	});

	expect(
		(
			await h.postJson(
				`/api/admin/events/${evCtx.eventId}`,
				roster.ADM1.cookie,
				{ rules: evCtx.pilotRules },
				"PATCH",
			)
		).status,
	).toBe(200);
}

async function runDay5ModerationResyncAndMissedWebhookCron(
	h: PilotSimHarness,
	roster: PilotRoster,
	evCtx: PilotEventContext,
): Promise<void> {
	h.simNow = zonedDayStartToEpoch("2026-12-05", TZ) + 8 * 3600;

	const p07RunAct = h.strava.putActivity({
		id: h.nextActId(),
		athleteId: roster.P07.athleteId,
		name: "Chạy sáng P07 Ngày 5",
		sportType: "Run",
		distanceM: 7_000,
		movingTimeS: 2_240,
		startAt: h.simNow - 3_600,
		deviceName: "Garmin Forerunner 265",
	});
	const p08RunAct = h.strava.putActivity({
		id: h.nextActId(),
		athleteId: roster.P08.athleteId,
		name: "Chạy sáng P08 Ngày 5",
		sportType: "Run",
		distanceM: 5_000,
		movingTimeS: 1_750,
		startAt: h.simNow - 3_000,
		deviceName: "Apple Watch Series 9",
	});
	await h.postWebhook({
		object_type: "activity",
		object_id: p07RunAct.id,
		aspect_type: "create",
		owner_id: roster.P07.athleteId,
	});
	await h.postWebhook({
		object_type: "activity",
		object_id: p08RunAct.id,
		aspect_type: "create",
		owner_id: roster.P08.athleteId,
	});

	const teamLbBeforeBlock = await h.fetchTeamLb(evCtx, roster.P01.cookie);
	const team1KmBeforeBlock =
		teamLbBeforeBlock.rows.find((t) => t.team_id === evCtx.team1Id)
			?.points_km ?? 0;
	const indLbBeforeBlock = await h.fetchIndividualLb(evCtx, roster.P01.cookie);
	const p07RankBeforeBlock =
		indLbBeforeBlock.rows.find((r) => r.user_id === roster.P07.userId)?.rank ??
		null;
	expect(p07RankBeforeBlock).not.toBeNull();

	// Diễn tập Runbook B1: ADM1 chặn nhầm rồi gỡ chặn ngay
	const blockB1Res = await h.postJson(
		`/api/admin/users/${roster.P07.userId}/block`,
		roster.ADM1.cookie,
		{
			event_id: evCtx.eventId,
			reason_code: "RULE_VIOLATION",
			reason_public: "Tạm khoá đối soát dữ liệu hoạt động",
			reason_internal:
				"Diễn tập B1: thao tác chọn nhầm dòng vận động viên khi rà soát.",
		},
	);
	expect(blockB1Res.status).toBe(201);
	const blockB1 = adminBlockRowSchema.parse(await blockB1Res.json());

	const unblockB1Res = await h.postJson(
		`/api/admin/blocks/${blockB1.id}/unblock`,
		roster.ADM1.cookie,
		{
			note: "Diễn tập B1: phát hiện chặn nhầm dòng VĐV, gỡ chặn khôi phục ngay thứ hạng.",
		},
	);
	expect(unblockB1Res.status).toBe(200);

	// Kịch bản 11 & Diễn tập B2 [BR-18][BR-19][BR-20]: Chặn -> kháng nghị -> ADM1 bị từ chối 403 -> ADM2 chấp nhận
	h.simNow += 120;
	const blockSc11Res = await h.postJson(
		`/api/admin/users/${roster.P07.userId}/block`,
		roster.ADM1.cookie,
		{
			event_id: evCtx.eventId,
			reason_code: "COPIED_DATA",
			reason_public: "Đang kiểm tra đối chiếu thiết bị",
			reason_internal:
				"Kịch bản 11: tài khoản thử bị ADM1 chặn để kiểm tra quy trình kháng nghị.",
		},
	);
	expect(blockSc11Res.status).toBe(201);
	const blockSc11 = adminBlockRowSchema.parse(await blockSc11Res.json());

	// GET /api/me của chính VĐV bị chặn tuyệt đối không lộ reason_internal hay blocked_by
	const p07MeWhileBlockedRes = await h.getWithCookie(
		"/api/me",
		roster.P07.cookie,
	);
	const p07MeWhileBlockedJson: unknown = await p07MeWhileBlockedRes.json();
	assertNoPrivateFieldLeak(p07MeWhileBlockedJson, "meWhileBlocked");
	expect(JSON.stringify(p07MeWhileBlockedJson)).not.toContain("Kịch bản 11:");

	const indLbDuringBlock = await h.fetchIndividualLb(evCtx, roster.P01.cookie);
	const lastRowDuringBlock =
		indLbDuringBlock.rows[indLbDuringBlock.rows.length - 1];
	expect(lastRowDuringBlock?.user_id).toBe(roster.P07.userId);
	expect(lastRowDuringBlock?.rank).toBeNull();
	expect(lastRowDuringBlock?.status).toBe("blocked");

	const teamLbDuringBlock = await h.fetchTeamLb(evCtx, roster.P01.cookie);
	const team1KmDuringBlock =
		teamLbDuringBlock.rows.find((t) => t.team_id === evCtx.team1Id)
			?.points_km ?? 0;
	expect(team1KmDuringBlock).toBeCloseTo(team1KmBeforeBlock - 7.0, 3);

	const appealCreateRes = await h.postJson(
		"/api/me/appeals",
		roster.P07.cookie,
		{
			block_id: blockSc11.id,
			message:
				"Em chạy bằng đồng hồ Garmin cá nhân, xin Ban Tổ Chức đối chiếu lại dữ liệu gốc.",
		},
	);
	expect(appealCreateRes.status).toBe(201);
	const createdAppeal = appealCreatedResponseSchema.parse(
		await appealCreateRes.json(),
	);

	const openAppeals = adminAppealsListResponseSchema.parse(
		await (
			await h.getWithCookie(
				`/api/admin/appeals?status=open&event_id=${evCtx.eventId}`,
				roster.ADM2.cookie,
			)
		).json(),
	);
	expect(openAppeals.items.some((a) => a.id === createdAppeal.id)).toBe(true);

	const sameAdminResolveRes = await h.postJson(
		`/api/admin/appeals/${createdAppeal.id}/resolve`,
		roster.ADM1.cookie,
		{
			decision: "accepted",
			note: "ADM1 tự ý duyệt đơn kháng nghị của chính lệnh chặn mình tạo.",
		},
	);
	expect(sameAdminResolveRes.status).toBe(403);
	expect(
		errorResponseSchema.parse(await sameAdminResolveRes.json()).error.code,
	).toBe("APPEAL_SAME_ADMIN");

	const adm2ResolveRes = await h.postJson(
		`/api/admin/appeals/${createdAppeal.id}/resolve`,
		roster.ADM2.cookie,
		{
			decision: "accepted",
			note: "ADM2 đã kiểm tra file hoạt động đồng hồ Garmin hợp lệ, chấp nhận kháng nghị.",
		},
	);
	expect(adm2ResolveRes.status).toBe(200);

	const indLbAfterAppeal = await h.fetchIndividualLb(evCtx, roster.P01.cookie);
	const p07AfterAppeal = indLbAfterAppeal.rows.find(
		(r) => r.user_id === roster.P07.userId,
	);
	expect(p07AfterAppeal?.rank).toBe(p07RankBeforeBlock);
	expect(p07AfterAppeal?.status).toBe("ok");

	const teamLbAfterAppeal = await h.fetchTeamLb(evCtx, roster.P01.cookie);
	expect(
		teamLbAfterAppeal.rows.find((t) => t.team_id === evCtx.team1Id)?.points_km,
	).toBeCloseTo(team1KmBeforeBlock, 3);

	// Kịch bản 13: Đồng bộ lại 7 ngày 2 lần liên tiếp -> lần 2 trả 429 RESYNC_TOO_SOON
	const resync1 = await h.postJson("/api/me/resync", roster.P02.cookie);
	expect(resync1.status).toBe(200);
	expect(resyncResponseSchema.parse(await resync1.json())).toEqual({
		queued: true,
		window_days: 7,
	});

	const resync2 = await h.postJson("/api/me/resync", roster.P02.cookie);
	expect(resync2.status).toBe(429);
	expect(resync2.headers.get("Retry-After")).toBeTruthy();
	expect(errorResponseSchema.parse(await resync2.json()).error.code).toBe(
		"RESYNC_TOO_SOON",
	);

	// Kịch bản 15: Lỡ webhook -> cron đối soát 3h (`0 */3 * * *`) tự phát hiện & chấm điểm
	h.simNow = zonedDayStartToEpoch("2026-12-05", TZ) + 18 * 3600;
	const sc15MissedWebhookAct = h.strava.putActivity({
		id: h.nextActId(),
		athleteId: roster.P06.athleteId,
		name: "Chạy chiều lỡ webhook P06",
		sportType: "Run",
		distanceM: 7_500,
		movingTimeS: 2_475,
		startAt: h.simNow - 3_600,
		deviceName: "COROS Pace 3",
	});
	const reconcileCronSummary = await h.runCron(CRON_EVERY_3_HOURS);
	expect(reconcileCronSummary.kind).toBe("three_hour_reconcile");
	if (reconcileCronSummary.kind === "three_hour_reconcile") {
		expect(reconcileCronSummary.activitiesUpserted).toBeGreaterThanOrEqual(1);
	}

	const sc15Result = await env.DB.prepare(
		"SELECT final_status, counted_km FROM activity_results WHERE event_id = ?1 AND activity_id = ?2",
	)
		.bind(evCtx.eventId, sc15MissedWebhookAct.id)
		.first<{ final_status: string; counted_km: number }>();
	expect(sc15Result).toEqual({
		final_status: "valid",
		counted_km: 7.5,
	});
}

async function runDay6SundayMultiplierRelinkDeleteAndDrillA(
	h: PilotSimHarness,
	roster: PilotRoster,
	evCtx: PilotEventContext,
): Promise<void> {
	const sundayStart = zonedDayStartToEpoch("2026-12-06", TZ);
	h.simNow = sundayStart + 7 * 3600;

	// Kịch bản 8 [BR-10]: Chủ nhật (hệ số ×2) -> MULTIPLIER, points_km = 2 * counted_km
	const sc8SundayAct = h.strava.putActivity({
		id: h.nextActId(),
		athleteId: roster.P01.athleteId,
		name: "Long Run Chủ Nhật ×2",
		sportType: "Run",
		distanceM: 10_000,
		movingTimeS: 3_200,
		startAt: h.simNow - 3_600,
		deviceName: "Garmin Forerunner 265",
	});
	await h.postWebhook({
		object_type: "activity",
		object_id: sc8SundayAct.id,
		aspect_type: "create",
		owner_id: roster.P01.athleteId,
	});

	const sc8Row = await env.DB.prepare(
		"SELECT final_status, local_date, counted_km, multiplier, points_km, reasons_json FROM activity_results WHERE event_id = ?1 AND activity_id = ?2",
	)
		.bind(evCtx.eventId, sc8SundayAct.id)
		.first<{
			final_status: string;
			local_date: string;
			counted_km: number;
			multiplier: number;
			points_km: number;
			reasons_json: string;
		}>();
	expect(sc8Row?.final_status).toBe("valid");
	expect(sc8Row?.local_date).toBe("2026-12-06");
	expect(sc8Row?.counted_km).toBeCloseTo(10.0, 3);
	expect(sc8Row?.multiplier).toBe(2);
	expect(sc8Row?.points_km).toBeCloseTo(20.0, 3);
	expect(JSON.parse(sc8Row?.reasons_json ?? "[]")).toContain("MULTIPLIER");

	// Kịch bản 12: Ngắt kết nối từ Strava -> ẩn danh -> OAuth /auth/strava/callback thật ->
	// ATHLETE_HASH_KEY nối đúng users.id cũ (0 dòng user mới) -> backfill khôi phục hoạt động!
	const userCountBeforeRevoke =
		(
			await env.DB.prepare("SELECT COUNT(*) AS cnt FROM users").first<{
				cnt: number;
			}>()
		)?.cnt ?? 0;

	h.simNow = sundayStart + 10 * 3600;
	await h.postWebhook({
		object_type: "athlete",
		object_id: roster.P07.athleteId,
		aspect_type: "update",
		owner_id: roster.P07.athleteId,
		updates: { authorized: "false" },
	});

	const p07AfterRevoke = await env.DB.prepare(
		`SELECT status, strava_athlete_id, strava_athlete_hash, display_name,
		        (SELECT COUNT(*) FROM strava_tokens WHERE user_id = ?1) AS tok_cnt,
		        (SELECT COUNT(*) FROM activities WHERE user_id = ?1) AS act_cnt
		 FROM users WHERE id = ?1`,
	)
		.bind(roster.P07.userId)
		.first<{
			status: string;
			strava_athlete_id: number;
			strava_athlete_hash: string | null;
			display_name: string;
			tok_cnt: number;
			act_cnt: number;
		}>();
	expect(p07AfterRevoke).toMatchObject({
		status: "revoked",
		strava_athlete_id: -roster.P07.userId,
		display_name: `VĐV đã rời #${roster.P07.userId}`,
		tok_cnt: 0,
		act_cnt: 0,
	});
	expect(p07AfterRevoke?.strava_athlete_hash).toMatch(/^[0-9a-f]{64}$/);

	const reconnectedAccessToken = `test-access-tok-p07-reconnected-${roster.P07.athleteId}`;
	h.strava.oauthProfiles.set("pilot-p07-relogin-code", {
		athleteId: roster.P07.athleteId,
		firstname: "VĐV Thử Nghiệm",
		lastname: "P07",
		sex: "M",
		accessToken: reconnectedAccessToken,
		refreshToken: `test-refresh-tok-p07-reconnected-${roster.P07.athleteId}`,
	});

	const oauthStartRes = await h.execFetch("/auth/strava");
	expect(oauthStartRes.status).toBe(302);
	const stateCookiePair =
		oauthStartRes.headers
			.getSetCookie()
			.find((c) => c.startsWith(`${OAUTH_STATE_COOKIE}=`)) ?? "";
	const oauthState =
		stateCookiePair.split(";")[0]?.slice(`${OAUTH_STATE_COOKIE}=`.length) ?? "";
	expect(oauthState.length).toBeGreaterThan(10);

	const oauthCbRes = await h.execFetch(
		`/auth/strava/callback?code=pilot-p07-relogin-code&state=${oauthState}&scope=read,activity:read_all`,
		{
			headers: { Cookie: `${OAUTH_STATE_COOKIE}=${oauthState}` },
		},
	);
	expect(oauthCbRes.status).toBe(302);
	const newSidPair =
		oauthCbRes.headers
			.getSetCookie()
			.find((c) => c.startsWith(`${SESSION_COOKIE_NAME}=`))
			?.split(";")[0] ?? "";
	expect(newSidPair).toMatch(/^sid=/);
	roster.P07.cookie = newSidPair;
	roster.P07.accessToken = reconnectedAccessToken;

	const userCountAfterRelink =
		(
			await env.DB.prepare("SELECT COUNT(*) AS cnt FROM users").first<{
				cnt: number;
			}>()
		)?.cnt ?? 0;
	expect(userCountAfterRelink).toBe(userCountBeforeRevoke);

	const relinkedDbRow = await env.DB.prepare(
		"SELECT id, status, strava_athlete_id, strava_athlete_hash FROM users WHERE id = ?1",
	)
		.bind(roster.P07.userId)
		.first<{
			id: number;
			status: string;
			strava_athlete_id: number;
			strava_athlete_hash: string | null;
		}>();
	expect(relinkedDbRow).toEqual({
		id: roster.P07.userId,
		status: "active",
		strava_athlete_id: roster.P07.athleteId,
		strava_athlete_hash: null,
	});

	const p07ReConsentRes = await h.postJson(
		"/api/me/consent",
		roster.P07.cookie,
	);
	expect(p07ReConsentRes.status).toBe(200);
	const p07MeRelinked = meResponseSchema.parse(await p07ReConsentRes.json());
	expect(p07MeRelinked.id).toBe(roster.P07.userId);
	expect(p07MeRelinked.consent_at).not.toBeNull();

	const p07ProgressRestored = myProgressSchema.parse(
		await (
			await h.getWithCookie(`/api/events/${evCtx.slug}/me`, roster.P07.cookie)
		).json(),
	);
	expect(
		p07ProgressRestored.joined && p07ProgressRestored.total_km,
	).toBeCloseTo(7.0, 3);

	// Kịch bản 14: Admin thực hiện "Xoá tài khoản" cho tài khoản thử P08 theo yêu cầu (DELETE /api/admin/users/:id)
	h.simNow = sundayStart + 14 * 3600;
	const p08DeleteRes = await h.postJson(
		`/api/admin/users/${roster.P08.userId}`,
		roster.ADM1.cookie,
		{
			reason: "Xoá tài khoản thử nghiệm theo yêu cầu cuối đợt pilot",
			event_id: evCtx.eventId,
		},
		"DELETE",
	);
	expect(p08DeleteRes.status).toBe(204);
	expect(h.strava.deauthorizedTokens).toContain(roster.P08.accessToken);

	const p08Counts = await env.DB.prepare(
		`SELECT
		   (SELECT COUNT(*) FROM strava_tokens WHERE user_id = ?1) AS tok_cnt,
		   (SELECT COUNT(*) FROM activities WHERE user_id = ?1) AS act_cnt,
		   (SELECT COUNT(*) FROM sessions WHERE user_id = ?1) AS sess_cnt,
		   (SELECT COUNT(*) FROM audit_logs WHERE action = 'delete_account' AND target_id = ?2) AS audit_cnt`,
	)
		.bind(roster.P08.userId, String(roster.P08.userId))
		.first<{
			tok_cnt: number;
			act_cnt: number;
			sess_cnt: number;
			audit_cnt: number;
		}>();
	expect(p08Counts).toEqual({
		tok_cnt: 0,
		act_cnt: 0,
		sess_cnt: 0,
		audit_cnt: 1,
	});

	const lbAfterP08Delete = await h.fetchIndividualLb(evCtx, roster.P01.cookie);
	expect(
		lbAfterP08Delete.rows.some((r) => r.user_id === roster.P08.userId),
	).toBe(false);
	expect(JSON.stringify(lbAfterP08Delete)).not.toContain(
		roster.P08.displayName,
	);

	// Diễn tập Runbook A (T5.5 §3.1): P06 báo thiếu km -> strava-check phát hiện -> admin resync kéo bù
	h.simNow = sundayStart + 18 * 3600;
	const drillAMissingAct = h.strava.putActivity({
		id: h.nextActId(),
		athleteId: roster.P06.athleteId,
		name: "Chạy Chủ Nhật báo thiếu km P06",
		sportType: "Run",
		distanceM: 6_500,
		movingTimeS: 2_145,
		startAt: h.simNow - 2_400,
		deviceName: "COROS Pace 3",
	});

	const stravaCheck1Res = await h.postJson(
		`/api/admin/events/${evCtx.eventId}/reconciliation/${roster.P06.userId}/strava-check`,
		roster.ADM1.cookie,
	);
	expect(stravaCheck1Res.status).toBe(200);
	const stravaCheck1 = adminStravaCheckResponseSchema.parse(
		await stravaCheck1Res.json(),
	);
	expect(stravaCheck1.missing_activities).toHaveLength(1);
	expect(stravaCheck1.missing_activities[0]?.id).toBe(drillAMissingAct.id);

	const adminResyncRes = await h.postJson(
		`/api/admin/users/${roster.P06.userId}/resync`,
		roster.ADM1.cookie,
		{ event_id: evCtx.eventId },
	);
	expect(adminResyncRes.status).toBe(200);

	const stravaCheck2Res = await h.postJson(
		`/api/admin/events/${evCtx.eventId}/reconciliation/${roster.P06.userId}/strava-check`,
		roster.ADM1.cookie,
	);
	expect(stravaCheck2Res.status).toBe(200);
	const stravaCheck2 = adminStravaCheckResponseSchema.parse(
		await stravaCheck2Res.json(),
	);
	expect(stravaCheck2.missing_activities).toHaveLength(0);
}

async function transitionThroughGraceAndVerifyReconciliation(
	h: PilotSimHarness,
	roster: PilotRoster,
	evCtx: PilotEventContext,
): Promise<void> {
	// T5.7: Cron */5 tự chuyển running -> grace -> awaiting_finalize
	h.simNow = END_AT + 1;
	const toGraceCron = await h.runCron(CRON_EVERY_5_MIN);
	expect(toGraceCron).toMatchObject({
		kind: "five_minute_queue",
		eventsTransitioned: 1,
	});
	const evInGrace = adminEventDetailSchema.parse(
		await (
			await h.getWithCookie(
				`/api/admin/events/${evCtx.eventId}`,
				roster.ADM1.cookie,
			)
		).json(),
	);
	expect(evInGrace.status).toBe("grace");

	const prematureFinalize = await h.postJson(
		`/api/admin/events/${evCtx.eventId}/finalize`,
		roster.ADM1.cookie,
		{ reason: "Thử chốt giải sớm khi chưa hết 72 giờ ân hạn." },
	);
	expect(prematureFinalize.status).toBe(409);

	h.simNow = GRACE_END_AT + 1;
	const toAwaitingCron = await h.runCron(CRON_EVERY_5_MIN);
	expect(toAwaitingCron).toMatchObject({
		kind: "five_minute_queue",
		eventsTransitioned: 1,
	});
	const evAwaiting = adminEventDetailSchema.parse(
		await (
			await h.getWithCookie(
				`/api/admin/events/${evCtx.eventId}`,
				roster.ADM1.cookie,
			)
		).json(),
	);
	expect(evAwaiting.status).toBe("awaiting_finalize");

	// T5.8: Báo cáo đối soát toàn giải — member gọi bị chặn 403, admin nhận 100% giải thích khớp
	const memberForbiddenRec = await h.getWithCookie(
		`/api/admin/events/${evCtx.eventId}/reconciliation`,
		roster.P01.cookie,
	);
	expect(memberForbiddenRec.status).toBe(403);

	const recRes = await h.getWithCookie(
		`/api/admin/events/${evCtx.eventId}/reconciliation`,
		roster.ADM1.cookie,
	);
	expect(recRes.status).toBe(200);
	const reconciliation = adminReconciliationResponseSchema.parse(
		await recRes.json(),
	);

	const activePilotAthletes = [
		roster.P01,
		roster.P02,
		roster.P03,
		roster.P04,
		roster.P05,
		roster.P06,
		roster.P07,
	];
	expect(reconciliation.summary.participants_count).toBe(
		activePilotAthletes.length,
	);
	expect(reconciliation.summary.unexplained_count).toBe(0);

	// Kiểm tra chi tiết sự kiện & Nhật ký của tôi cho từng VĐV không lộ trường nhạy cảm
	const publicEvRes = await h.getWithCookie(
		`/api/events/${evCtx.slug}`,
		roster.P01.cookie,
	);
	const publicEvJson: unknown = await publicEvRes.json();
	assertNoPrivateFieldLeak(publicEvJson, "eventDetail");
	eventDetailSchema.parse(publicEvJson);

	for (const athlete of activePilotAthletes) {
		const adminItem = reconciliation.items.find(
			(it) => it.user_id === athlete.userId,
		);
		expect(
			adminItem,
			`Missing reconciliation row for ${athlete.code}`,
		).toBeDefined();
		if (!adminItem) continue;

		expect(adminItem.unexplained).toBe(false);
		expect(adminItem.unexplained_km).toBe(0);

		const sumBreakdownKm = adminItem.breakdown.reduce(
			(acc, b) => acc + b.km,
			0,
		);
		expect(round3(adminItem.valid_km + sumBreakdownKm)).toBeCloseTo(
			round3(adminItem.strava_km),
			3,
		);

		const ownerMeRaw = await (
			await h.getWithCookie(`/api/events/${evCtx.slug}/me`, athlete.cookie)
		).text();
		const ownerMeParsed: unknown = JSON.parse(ownerMeRaw);
		assertNoPrivateFieldLeak(ownerMeParsed, `myProgress:${athlete.code}`);
		const ownerMe = myProgressSchema.parse(ownerMeParsed);
		expect(ownerMe.joined).toBe(true);
		if (ownerMe.joined) {
			expect(ownerMe.strava_km).toBeCloseTo(adminItem.strava_km, 3);
			expect(ownerMe.total_km).toBeCloseTo(adminItem.valid_km, 3);
			expect(ownerMe.points_km).toBeCloseTo(adminItem.points_km, 3);
		}

		const myActRes = await h.getWithCookie(
			`/api/events/${evCtx.slug}/me/activities`,
			athlete.cookie,
		);
		expect(myActRes.status).toBe(200);
		const myActJson: unknown = await myActRes.json();
		assertNoPrivateFieldLeak(myActJson, `myActivities:${athlete.code}`);
		myActivitiesResponseSchema.parse(myActJson);
	}

	const byUser = new Map(reconciliation.items.map((it) => [it.user_id, it]));
	expect(byUser.get(roster.P02.userId)?.breakdown).toEqual([
		{ code: "DUPLICATE_OF", km: 6.15, count: 1 },
	]);
	expect(byUser.get(roster.P03.userId)?.breakdown).toEqual([
		{ code: "MANUAL", km: 5, count: 1 },
	]);
	expect(byUser.get(roster.P05.userId)?.breakdown).toEqual([
		{ code: "TREADMILL", km: 5, count: 1 },
	]);
	expect(byUser.get(roster.P06.userId)?.breakdown).toEqual([
		{ code: "RETYPED", km: 6, count: 1 },
	]);

	// Chỉ tiêu thành công Pilot (docs/21 §8 ý 4 (b), (e), (g)):
	// - review <= 10% tổng hoạt động
	// - độ trễ đồng bộ webhook -> evaluated_at p95 < 120s
	const totalEvaluatedActs = reconciliation.items.reduce(
		(acc, it) => acc + it.counts.total,
		0,
	);
	const totalReviewActs = reconciliation.items.reduce(
		(acc, it) => acc + it.counts.review,
		0,
	);
	expect(totalReviewActs / Math.max(1, totalEvaluatedActs)).toBeLessThanOrEqual(
		0.1,
	);

	expect(h.telemetry.webhookCreateLatenciesS.length).toBeGreaterThanOrEqual(10);
	const sortedLags = [...h.telemetry.webhookCreateLatenciesS].sort(
		(a, b) => a - b,
	);
	const p95Index = Math.min(
		sortedLags.length - 1,
		Math.floor(sortedLags.length * 0.95),
	);
	expect(sortedLags[p95Index] ?? 0).toBeLessThan(120);
}

async function runDrillCFinalizeCsvAndPostFinalizeFreeze(
	h: PilotSimHarness,
	roster: PilotRoster,
	evCtx: PilotEventContext,
): Promise<void> {
	const finalize1Res = await h.postJson(
		`/api/admin/events/${evCtx.eventId}/finalize`,
		roster.ADM1.cookie,
		{
			reason:
				"Đã hết 72 giờ ân hạn, hàng chờ duyệt rỗng và 100% đối soát khớp.",
		},
	);
	expect(finalize1Res.status).toBe(200);
	expect(adminEventDetailSchema.parse(await finalize1Res.json()).status).toBe(
		"finalized",
	);

	h.simNow += 60;
	const unfinalizeRes = await h.postJson(
		`/api/admin/events/${evCtx.eventId}/unfinalize`,
		roster.ADM2.cookie,
		{
			reason:
				"Diễn tập C: mở khoá giải để rà soát lần cuối trước khi công bố kết quả.",
		},
	);
	expect(unfinalizeRes.status).toBe(200);
	expect(adminEventDetailSchema.parse(await unfinalizeRes.json()).status).toBe(
		"awaiting_finalize",
	);

	h.simNow += 60;
	const finalize2Res = await h.postJson(
		`/api/admin/events/${evCtx.eventId}/finalize`,
		roster.ADM1.cookie,
		{
			reason:
				"Hoàn tất diễn tập mở khoá, xác nhận chốt kết quả chính thức giải Pilot.",
		},
	);
	expect(finalize2Res.status).toBe(200);
	expect(adminEventDetailSchema.parse(await finalize2Res.json()).status).toBe(
		"finalized",
	);

	// Thành viên thường không được xuất CSV (rule 07)
	expect(
		(
			await h.getWithCookie(
				`/api/admin/events/${evCtx.eventId}/export.csv`,
				roster.P01.cookie,
			)
		).status,
	).toBe(403);
	expect(
		(
			await h.getWithCookie(
				`/api/admin/events/${evCtx.eventId}/reconciliation.csv`,
				roster.P01.cookie,
			)
		).status,
	).toBe(403);

	const exportCsvRes = await h.getWithCookie(
		`/api/admin/events/${evCtx.eventId}/export.csv`,
		roster.ADM1.cookie,
	);
	expect(exportCsvRes.status).toBe(200);
	const exportCsvBytes = new Uint8Array(await exportCsvRes.arrayBuffer());
	expect([...exportCsvBytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
	const exportCsvText = new TextDecoder().decode(exportCsvBytes);
	expect(exportCsvText).toContain("VĐV Pilot P01");
	expect(exportCsvText).toContain("VĐV Pilot P03");
	expect(exportCsvText).not.toContain(roster.P08.displayName);

	const recCsvRes = await h.getWithCookie(
		`/api/admin/events/${evCtx.eventId}/reconciliation.csv`,
		roster.ADM1.cookie,
	);
	expect(recCsvRes.status).toBe(200);
	const recCsvBytes = new Uint8Array(await recCsvRes.arrayBuffer());
	expect([...recCsvBytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
	const recCsvText = new TextDecoder().decode(recCsvBytes);
	expect(recCsvText).toContain("DUPLICATE_OF");
	expect(recCsvText).toContain("MANUAL");
	expect(recCsvText).toContain("TREADMILL");
	expect(recCsvText).toContain("RETYPED");
	expect(recCsvText).not.toContain(roster.P08.displayName);

	for (const athlete of roster.allPilotAthletes) {
		expect(exportCsvText).not.toContain(String(athlete.athleteId));
		expect(recCsvText).not.toContain(String(athlete.athleteId));
	}

	// BR-15: Webhook muộn sau khi đã chốt KHÔNG thay đổi BXH cá nhân hay đồng đội
	const frozenIndBefore = await h.fetchIndividualLb(evCtx, roster.P01.cookie);
	const frozenTeamBefore = await h.fetchTeamLb(evCtx, roster.P01.cookie);
	expect(JSON.stringify(frozenIndBefore)).not.toContain(roster.P08.displayName);

	h.simNow += 300;
	const postFinalizeLateAct = h.strava.putActivity({
		id: h.nextActId(),
		athleteId: roster.P01.athleteId,
		name: "Hoạt động đồng bộ sau khi giải đã chốt",
		sportType: "Run",
		distanceM: 9_000,
		movingTimeS: 2_880,
		startAt: END_AT - 7_200,
		deviceName: "Garmin Forerunner 265",
	});
	await h.postWebhook({
		object_type: "activity",
		object_id: postFinalizeLateAct.id,
		aspect_type: "create",
		owner_id: roster.P01.athleteId,
	});

	const frozenIndAfter = await h.fetchIndividualLb(evCtx, roster.P01.cookie);
	const frozenTeamAfter = await h.fetchTeamLb(evCtx, roster.P01.cookie);
	expect(frozenIndAfter.rows).toEqual(frozenIndBefore.rows);
	expect(frozenTeamAfter.rows).toEqual(frozenTeamBefore.rows);

	const adminEventsAfter = adminEventsListResponseSchema.parse(
		await (
			await h.getWithCookie("/api/admin/events", roster.ADM1.cookie)
		).json(),
	);
	expect(adminEventsAfter.events.some((e) => e.id === evCtx.eventId)).toBe(
		true,
	);

	const auditActions = await env.DB.prepare(
		"SELECT DISTINCT action FROM audit_logs WHERE event_id = ?1 OR target_id = ?2",
	)
		.bind(evCtx.eventId, String(roster.P08.userId))
		.all<{ action: string }>();
	const actionSet = new Set(auditActions.results.map((r) => r.action));
	for (const expectedAction of [
		"create_event",
		"publish_event",
		"update_event",
		"block_user",
		"unblock_user",
		"resolve_appeal",
		"reconcile_user",
		"resync_user",
		"finalize_event",
		"unfinalize_event",
		"export_event_csv",
		"delete_account",
	]) {
		expect(
			actionSet.has(expectedAction),
			`Expected audit action ${expectedAction}`,
		).toBe(true);
	}
}

function verifyQuotaExtrapolationFor100Athletes(
	h: PilotSimHarness,
	pilotAthleteCount: number,
): void {
	const scaleFactor = TARGET_CLUB_ATHLETES / pilotAthleteCount;
	const competitionDates = [
		"2026-12-01",
		"2026-12-02",
		"2026-12-03",
		"2026-12-04",
		"2026-12-05",
		"2026-12-06",
		"2026-12-07",
	];

	let compStravaCalls = 0;
	let compD1Reads = 0;
	let compD1Writes = 0;
	let peakPilotDayStravaCalls = 0;
	let peakPilotDayD1Writes = 0;
	let peakPilotDayD1Reads = 0;

	for (const iso of competitionDates) {
		const bucket = h.telemetry.byDate.get(iso);
		if (!bucket) continue;
		compStravaCalls += bucket.stravaCalls;
		compD1Reads += bucket.d1RowsRead;
		compD1Writes += bucket.d1RowsWritten;
		peakPilotDayStravaCalls = Math.max(
			peakPilotDayStravaCalls,
			bucket.stravaCalls,
		);
		peakPilotDayD1Writes = Math.max(peakPilotDayD1Writes, bucket.d1RowsWritten);
		peakPilotDayD1Reads = Math.max(peakPilotDayD1Reads, bucket.d1RowsRead);
	}

	const extrapolatedAvgDailyStravaCalls = Math.ceil(
		(compStravaCalls / COMPETITION_DAYS) * scaleFactor,
	);
	const extrapolatedPeakDailyStravaCalls = Math.ceil(
		peakPilotDayStravaCalls * scaleFactor,
	);
	const extrapolatedAvgDailyD1Writes = Math.ceil(
		(compD1Writes / COMPETITION_DAYS) * scaleFactor,
	);
	const extrapolatedPeakDailyD1Writes = Math.ceil(
		peakPilotDayD1Writes * scaleFactor,
	);
	const extrapolatedAvgDailyD1Reads = Math.ceil(
		(compD1Reads / COMPETITION_DAYS) * scaleFactor,
	);
	const extrapolatedPeakDailyD1Reads = Math.ceil(
		peakPilotDayD1Reads * scaleFactor,
	);

	// 1. docs/21 §8 ý 4 (g): Đỉnh ngày của Pilot <= 50% hạn mức 2.000 call/ngày (<= 1.000 call)
	expect(h.strava.usageDaily).toBeLessThanOrEqual(1_000);
	expect(peakPilotDayStravaCalls).toBeLessThanOrEqual(1_000);

	// 2. docs/03 §5: Quy đổi tuyến tính sang 100 VĐV nằm gọn trong ngân sách thiết kế:
	//    - Strava API <= 1.000 call/ngày (giới hạn cứng 2.000/ngày)
	//    - D1 rows written < 5.000 dòng/ngày (giới hạn Free 100.000/ngày)
	//    - D1 rows read < 1.000.000 dòng/ngày (giới hạn Free 5.000.000/ngày)
	expect(extrapolatedAvgDailyStravaCalls).toBeGreaterThan(0);
	expect(extrapolatedAvgDailyStravaCalls).toBeLessThanOrEqual(1_000);
	expect(extrapolatedPeakDailyStravaCalls).toBeLessThanOrEqual(1_000);

	expect(extrapolatedAvgDailyD1Writes).toBeGreaterThan(0);
	expect(extrapolatedAvgDailyD1Writes).toBeLessThan(5_000);
	expect(extrapolatedPeakDailyD1Writes).toBeLessThan(5_000);

	expect(extrapolatedAvgDailyD1Reads).toBeGreaterThan(0);
	expect(extrapolatedAvgDailyD1Reads).toBeLessThan(1_000_000);
	expect(extrapolatedPeakDailyD1Reads).toBeLessThan(1_000_000);
}

const activeClientSockets: WebSocket[] = [];
const activeRoomEventIds = new Set<number>();

afterEach(async () => {
	resetEnvValidationCacheForTests();
	await cleanupRealtimeRoomsAndSockets(activeClientSockets, activeRoomEventIds);
});

describe("T5.5–T5.10 — Full 7-Day + 72h Pilot Simulation, 15 Scenarios, 3 Runbook Drills & Finalize", () => {
	it("[BR-01][BR-06][BR-08][BR-10][BR-14][BR-15][BR-16][BR-17][BR-18][BR-19][BR-20][BR-21][BR-25][BR-27][BR-30] executes all 15 T5.6 pilot scenarios, emergency self_only switch, Runbook Drills A/B/C, cron lifecycle transitions, 100% explained reconciliation, post-finalize freeze, and 100-athlete quota extrapolation", async () => {
		await env.DB.batch([
			env.DB.prepare("DELETE FROM webhook_events"),
			env.DB.prepare("DELETE FROM backfill_jobs"),
		]);

		const h = createPilotSimHarness();
		const roster = await seedPilotRosterAndVerifyConsentV3(h);
		const evCtx = await createAndPublishPilotEvent(
			h,
			roster,
			activeRoomEventIds,
		);

		await runDay1OpeningLiveWsAndDedupe(h, roster, evCtx, activeClientSockets);
		await runDay2FastRunnerManualRetypedAndTeamSwitch(h, roster, evCtx);
		await runDay3TeamLockOnlyMeMidnightAndSelfOnlyDrill(
			h,
			roster,
			evCtx,
			activeClientSockets,
		);
		await runDay4DeleteAndTreadmillRuleToggle(h, roster, evCtx);
		await runDay5ModerationResyncAndMissedWebhookCron(h, roster, evCtx);
		await runDay6SundayMultiplierRelinkDeleteAndDrillA(h, roster, evCtx);
		await transitionThroughGraceAndVerifyReconciliation(h, roster, evCtx);
		await runDrillCFinalizeCsvAndPostFinalizeFreeze(h, roster, evCtx);
		verifyQuotaExtrapolationFor100Athletes(h, roster.allPilotAthletes.length);
	}, 60_000);

	it("[BR-14][BR-21][BR-24][BR-29][BR-30] T5.6 & T5.10: unpublishes legacy upcoming pilot-dec-2026 without deletion and preserves manual admin override across full-event reevaluate", async () => {
		const nowSec = START_AT + 86_400;
		const testEnv: Env = {
			...env,
			APP_URL: ORIGIN,
			STRAVA_SUBSCRIPTION_ID: SUBSCRIPTION_ID,
			STRAVA_WEBHOOK_PATH_SECRET: WEBHOOK_PATH_SECRET,
		};
		const app = createApp({
			now: () => nowSec,
			requestLogSink: () => {},
			webhookLogSink: () => {},
		});
		app.post("/auth/test-login/:userId", async (c) => {
			const sessionNow = Math.max(nowSec, Math.floor(Date.now() / 1000));
			const session = await createSession(
				c.env.DB,
				Number(c.req.param("userId")),
				sessionNow,
			);
			await setSessionCookie(c, session.id);
			return c.body(null, 204);
		});

		const execFetch = async (path: string, init: RequestInit = {}) => {
			const ctx = createExecutionContext();
			const res = await app.fetch(
				new Request(`${ORIGIN}${path}`, init),
				testEnv,
				ctx,
			);
			await waitOnExecutionContext(ctx);
			return res;
		};

		const adminRow = await env.DB.prepare(
			`INSERT INTO users (
				strava_athlete_id, display_name, sex, role, status, consent_version, consent_at, created_at, updated_at
			) VALUES (?1, 'BTC Admin T510', 'M', 'admin', 'active', ?2, ?3, ?3, ?3)
			RETURNING id`,
		)
			.bind(881_901, CONSENT_VERSION, nowSec)
			.first<{ id: number }>();
		const runnerRow = await env.DB.prepare(
			`INSERT INTO users (
				strava_athlete_id, display_name, sex, role, status, consent_version, consent_at, created_at, updated_at
			) VALUES (?1, 'VĐV Pilot P09', 'F', 'member', 'active', ?2, ?3, ?3, ?3)
			RETURNING id`,
		)
			.bind(881_009, CONSENT_VERSION, nowSec)
			.first<{ id: number }>();
		if (!adminRow || !runnerRow) throw new Error("Failed to seed T5.10 users");

		const loginRes = await execFetch(`/auth/test-login/${adminRow.id}`, {
			method: "POST",
			headers: { Origin: ORIGIN },
		});
		const adminCookie =
			(loginRes.headers.get("set-cookie") ?? "").split(";")[0]?.trim() ?? "";

		const runnerLoginRes = await execFetch(`/auth/test-login/${runnerRow.id}`, {
			method: "POST",
			headers: { Origin: ORIGIN },
		});
		const runnerCookie =
			(runnerLoginRes.headers.get("set-cookie") ?? "").split(";")[0]?.trim() ??
			"";

		// 1. Sự kiện cũ chưa diễn ra (`pilot-dec-2026` theo docs/21 §8 ý 1) -> gỡ xuất bản thành draft, KHÔNG xoá
		const legacyEvRow = await env.DB.prepare(
			`INSERT INTO events (
				slug, name, timezone, registration_open_at, start_at, end_at, grace_hours,
				status, has_teams, rules_json, published, created_at
			) VALUES ('pilot-dec-2026-legacy', 'Pilot Tháng 12 Cũ', ?1, ?2, ?3, ?4, 72, 'upcoming', 0, ?5, 1, ?2)
			RETURNING id`,
		)
			.bind(
				TZ,
				nowSec + 7 * 86_400,
				nowSec + 14 * 86_400,
				nowSec + 21 * 86_400,
				JSON.stringify(DEFAULT_RULES),
			)
			.first<{ id: number }>();
		if (!legacyEvRow) throw new Error("Failed to seed legacy event");
		activeRoomEventIds.add(legacyEvRow.id);

		const unpubRes = await execFetch(
			`/api/admin/events/${legacyEvRow.id}/unpublish`,
			{
				method: "POST",
				headers: { Origin: ORIGIN, Cookie: adminCookie },
			},
		);
		expect(unpubRes.status).toBe(200);
		const unpubDetail = adminEventDetailSchema.parse(await unpubRes.json());
		expect(unpubDetail.published).toBe(false);
		expect(unpubDetail.status).toBe("draft");

		const memberEventsRes = await execFetch("/api/events", {
			headers: { Cookie: runnerCookie },
		});
		expect(memberEventsRes.status).toBe(200);
		expect(await memberEventsRes.text()).not.toContain("pilot-dec-2026-legacy");
		const stillExists = await env.DB.prepare(
			"SELECT COUNT(*) AS cnt FROM events WHERE id = ?1",
		)
			.bind(legacyEvRow.id)
			.first<{ cnt: number }>();
		expect(stillExists?.cnt).toBe(1);

		// 2. T5.10 + BR-14: Duyệt thủ công 1 bài review, sau đó "Chấm lại toàn giải" có lý do -> override luôn được bảo toàn!
		const activeEvRow = await env.DB.prepare(
			`INSERT INTO events (
				slug, name, timezone, registration_open_at, start_at, end_at, grace_hours,
				status, has_teams, rules_json, published, created_at
			) VALUES ('pilot-t510-override', 'Giải Kiểm Thử Chấm Lại T5.10', ?1, ?2, ?3, ?4, 72, 'running', 0, ?5, 1, ?2)
			RETURNING id`,
		)
			.bind(
				TZ,
				START_AT - 86_400,
				START_AT,
				END_AT,
				JSON.stringify(DEFAULT_RULES),
			)
			.first<{ id: number }>();
		if (!activeEvRow) throw new Error("Failed to seed T5.10 active event");
		const activeStub = getRoomStub(activeEvRow.id, activeRoomEventIds);

		await env.DB.batch([
			env.DB.prepare(
				"INSERT INTO event_participants (event_id, user_id, team_id, joined_at) VALUES (?1, ?2, NULL, ?3)",
			).bind(activeEvRow.id, runnerRow.id, START_AT),
			env.DB.prepare(
				`INSERT INTO activities (
					id, user_id, sport_type, name, distance_m, moving_time_s, elapsed_time_s,
					start_at, manual, trainer, has_gps, device_name, splits_json, visibility, first_seen_at, fetched_at
				) VALUES (
					95999001, ?1, 'Run', 'Bài nhảy GPS gầm cầu', 8000, 2600, 2650,
					?2, 0, 0, 1, 'Garmin Forerunner 265', ?3, 'everyone', ?4, ?4
				)`,
			).bind(
				runnerRow.id,
				START_AT + 6 * 3600,
				JSON.stringify([
					{ d: 3000, t: 980 },
					{ d: 1000, t: 150 },
					{ d: 4000, t: 1470 },
				]),
				START_AT + 8_700,
			),
		]);

		const reeval1Res = await execFetch(
			`/api/admin/events/${activeEvRow.id}/reevaluate`,
			{
				method: "POST",
				headers: {
					Origin: ORIGIN,
					Cookie: adminCookie,
					"Content-Type": "application/json",
				},
				body: JSON.stringify({
					reason: "Chấm khởi tạo dữ liệu kiểm thử trước khi BTC duyệt tay.",
				}),
			},
		);
		expect(reeval1Res.status).toBe(200);

		const overrideRes = await execFetch(
			`/api/admin/events/${activeEvRow.id}/activities/95999001/override`,
			{
				method: "POST",
				headers: {
					Origin: ORIGIN,
					Cookie: adminCookie,
					"Content-Type": "application/json",
				},
				body: JSON.stringify({
					status: "valid",
					reason:
						"Nhiễu GPS cục bộ dưới cầu vượt, xác nhận nhịp tim và pace tổng hợp hợp lệ.",
				}),
			},
		);
		expect(overrideRes.status).toBe(200);

		const shortReasonRes = await execFetch(
			`/api/admin/events/${activeEvRow.id}/reevaluate`,
			{
				method: "POST",
				headers: {
					Origin: ORIGIN,
					Cookie: adminCookie,
					"Content-Type": "application/json",
				},
				body: JSON.stringify({ reason: "ngắn" }),
			},
		);
		expect(shortReasonRes.status).toBe(400);
		expect(
			errorResponseSchema.parse(await shortReasonRes.json()).error.code,
		).toBe("REASON_REQUIRED");

		const reeval2Res = await execFetch(
			`/api/admin/events/${activeEvRow.id}/reevaluate`,
			{
				method: "POST",
				headers: {
					Origin: ORIGIN,
					Cookie: adminCookie,
					"Content-Type": "application/json",
				},
				body: JSON.stringify({
					reason:
						"Chấm lại toàn giải sau bản vá T5.10, kiểm tra bảo toàn quyết định duyệt tay.",
				}),
			},
		);
		expect(reeval2Res.status).toBe(200);
		await runDurableObjectAlarm(activeStub);

		const preservedRow = await env.DB.prepare(
			"SELECT auto_status, override_status, final_status, counted_km FROM activity_results WHERE event_id = ?1 AND activity_id = 95999001",
		)
			.bind(activeEvRow.id)
			.first<{
				auto_status: string;
				override_status: string | null;
				final_status: string;
				counted_km: number;
			}>();
		expect(preservedRow).toEqual({
			auto_status: "review",
			override_status: "valid",
			final_status: "valid",
			counted_km: 8,
		});
	});
});
