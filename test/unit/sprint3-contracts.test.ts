import { AppError, ERROR_CODES, errorResponseSchema } from "@shared/errors";
import {
	buildRulesSummary,
	changeTeamSchema,
	type EventDetail,
	type EventSummary,
	eventDetailSchema,
	eventSummarySchema,
	eventsListResponseSchema,
	eventTeamSummarySchema,
	formatPaceMmSs,
	joinEventSchema,
	rulesReadable,
} from "@shared/events";
import * as sharedBarrel from "@shared/index";
import {
	dailyRowSchema,
	type IndividualRow,
	individualRowSchema,
	type LeaderboardResponse,
	leaderboardQuerySchema,
	leaderboardResponseSchema,
	teamDetailResponseSchema,
	teamDetailSummarySchema,
	teamMemberRowSchema,
	teamRowSchema,
	type WsServerMessage,
	wsClientMessageSchema,
	wsPongMessageSchema,
	wsServerMessageSchema,
} from "@shared/leaderboard";
import {
	CONSENT_COPY_VI,
	CONSENT_VERSION,
	type MyActivityRow,
	type MyProgress,
	meResponseSchema,
	myActivitiesQuerySchema,
	myActivitiesResponseSchema,
	myActivityReasonSchema,
	myActivityRowSchema,
	myEventBlockBannerSchema,
	myProgressJoinedSchema,
	myProgressSchema,
	patchMeSchema,
} from "@shared/me";
import { DEFAULT_RULES, type Rules } from "@shared/rules";
import { describe, expect, expectTypeOf, it } from "vitest";

const BASE_EVENT_SUMMARY: EventSummary = {
	slug: "pilot-dec-2026",
	name: "Giải Chạy Tháng 12/2026",
	category: "challenge",
	status: "running",
	start_at: 1_796_058_000,
	end_at: 1_798_736_399,
	registration_open_at: 1_795_971_600,
	grace_hours: 72,
	timezone: "Asia/Ho_Chi_Minh",
	has_teams: true,
	team_lock_at: 1_796_662_800,
	participant_count: 48,
	joined: true,
	my_team_id: 2,
};

const VALID_INDIVIDUAL_ROW: IndividualRow = {
	rank: 1,
	user_id: 12,
	display_name: "Nguyễn A",
	avatar_url: "https://dgalywyr863hv.cloudfront.net/a.jpg",
	team_id: 1,
	team: "Đội Sáng",
	points_km: 182.4,
	total_km: 151.2,
	valid_days: 18,
	finished: true,
	status: "ok",
};

const BLOCKED_INDIVIDUAL_ROW: IndividualRow = {
	rank: null,
	user_id: 40,
	display_name: "Trần B",
	avatar_url: null,
	team_id: 2,
	team: "Đội Tối",
	points_km: null,
	total_km: null,
	valid_days: null,
	finished: false,
	status: "blocked",
	block_public_reason: "Vi phạm thể lệ giải",
};

const VALID_TEAM_ROW = {
	rank: 1,
	team_id: 1,
	name: "Đội Sáng",
	member_count: 10,
	active_member_count: 9,
	points_km: 920.5,
	total_km: 810.0,
	avg_points_km: 92.05,
};

const VALID_DAILY_ROW = {
	rank: 1,
	user_id: 12,
	display_name: "Nguyễn A",
	avatar_url: null,
	team_id: 1,
	team: "Đội Sáng",
	points_km: 28.4,
	total_km: 14.2,
	activities_count: 1,
};

const VALID_OWNER_ACTIVITY: MyActivityRow = {
	id: 1_360_884_120,
	sport_type: "Run",
	start_time: 1_796_574_600,
	local_date: "2026-12-06",
	distance_km: 14.2,
	moving_time_s: 4518,
	pace_s_per_km: 318,
	device_name: "Garmin Forerunner 265",
	is_private: false,
	auto_status: "valid",
	final_status: "valid",
	reasons: [
		{
			code: "MULTIPLIER",
			kind: "info",
			label: "Chủ nhật ×2",
		},
	],
	override_reason: null,
	points_km: 28.4,
	multiplier: 2,
	strava_url: "https://www.strava.com/activities/1360884120",
};

describe("Sprint 3 shared contracts (T3.1)", () => {
	describe("shared/errors Sprint 3 error codes", () => {
		it.each([
			["CONSENT_REQUIRED", 403],
			["BLOCKED", 403],
			["TEAM_LOCKED", 409],
			["EVENT_NOT_JOINABLE", 409],
			["ALREADY_JOINED", 409],
			["LEAVE_NOT_ALLOWED", 409],
		] as const)(
			"[BR-01] [BR-19] [BR-25] includes %s (%i) in ERROR_CODES and serializes via AppError",
			(code, status) => {
				expect(ERROR_CODES).toContain(code);
				const err = new AppError(code, status, `Failed with ${code}`);
				expect(err.status).toBe(status);
				expect(errorResponseSchema.parse(err.toJSON())).toEqual({
					error: { code, message: `Failed with ${code}` },
				});
			},
		);
	});

	describe("shared/events schemas & rulesReadable", () => {
		it("[BR-01] [BR-27] parses valid eventSummarySchema, eventsListResponseSchema, eventTeamSummarySchema, joinEventSchema, and changeTeamSchema", () => {
			const parsedList = eventsListResponseSchema.parse({
				events: [
					BASE_EVENT_SUMMARY,
					{
						...BASE_EVENT_SUMMARY,
						featured: true,
						sports: ["Run", "TrailRun"],
					},
				],
			});
			expect(parsedList.events).toHaveLength(2);
			expect(
				eventsListResponseSchema.safeParse({
					events: [BASE_EVENT_SUMMARY],
					rules_json: "{}",
				}).success,
			).toBe(false);
			expect(
				eventTeamSummarySchema.safeParse({
					id: 1,
					name: "Đội Sáng",
					captain_user_id: 12,
					member_count: 10,
					blocked_by: 1,
				}).success,
			).toBe(false);
			expect(eventSummarySchema.parse(BASE_EVENT_SUMMARY)).toEqual(
				BASE_EVENT_SUMMARY,
			);

			expect(joinEventSchema.parse({})).toEqual({});
			expect(joinEventSchema.parse({ team_id: 3 })).toEqual({ team_id: 3 });
			expect(
				joinEventSchema.safeParse({ team_id: 3, role: "admin" }).success,
			).toBe(false);
			expect(joinEventSchema.safeParse({ team_id: 0 }).success).toBe(false);

			expect(changeTeamSchema.parse({ team_id: 2 })).toEqual({ team_id: 2 });
			expect(changeTeamSchema.safeParse({}).success).toBe(false);
			expect(
				changeTeamSchema.safeParse({ team_id: 2, force: true }).success,
			).toBe(false);
		});

		it("[BR-27] eventDetailSchema accepts public detail fields and strictly rejects raw rules_json, blocked_at, blocked_by, blocked_reason, ended_early_by", () => {
			const detail: EventDetail = {
				...BASE_EVENT_SUMMARY,
				description: "Giải chạy tích luỹ cuối năm nội bộ CLB.",
				teams: [
					{
						id: 1,
						name: "Đội Sáng",
						captain_user_id: 12,
						member_count: 24,
					},
				],
				rules_readable: rulesReadable(DEFAULT_RULES),
				rules_summary: buildRulesSummary(DEFAULT_RULES),
				total_km_event: 3420.5,
				valid_activities_count: 312,
				leaderboard_visibility: "members",
			};

			const parsed = eventDetailSchema.parse(detail);
			expect(parsed).toEqual(detail);
			expectTypeOf(parsed).toEqualTypeOf<EventDetail>();

			for (const forbiddenField of [
				"rules_json",
				"blocked_at",
				"blocked_by",
				"blocked_reason",
				"ended_early_by",
				"ended_early_at",
				"published",
			]) {
				expect(
					eventDetailSchema.safeParse({
						...detail,
						[forbiddenField]: "leaked",
					}).success,
				).toBe(false);
				expect(
					eventSummarySchema.safeParse({
						...BASE_EVENT_SUMMARY,
						[forbiddenField]: "leaked",
					}).success,
				).toBe(false);
			}
		});

		it("[BR-11] rulesReadable(DEFAULT_RULES) formats default rules accurately in Vietnamese", () => {
			expect(rulesReadable(DEFAULT_RULES)).toBe(
				"Pace 3:30–15:00/km · Tối thiểu 1 km · Chủ nhật ×2 · Hoàn thành: 60 km trong 12 ngày",
			);
		});

		it("[BR-11] rulesReadable formats distinct M/F targets, date multipliers, daily_cap_km, min_days = 0, and multi-sport rules", () => {
			const customSexAndCap: Rules = {
				...structuredClone(DEFAULT_RULES),
				sports: {
					run: {
						sport_types: ["Run", "TrailRun"],
						enabled: true,
						pace_min_s: 240,
						pace_max_s: 720,
						min_distance_km: 2,
					},
				},
				multipliers: {
					weekday: { "0": 2 },
					dates: { "2026-12-24": 1.5 },
				},
				daily_cap_km: 42.195,
				finish: {
					min_days: 12,
					min_km: { M: 72, F: 60, default: 60 },
					km_basis: "total_km",
				},
			};

			expect(rulesReadable(customSexAndCap)).toBe(
				"Pace 4:00–12:00/km · Tối thiểu 2 km · Chủ nhật ×2 · Ngày 24/12 ×1.5 · Giới hạn 42.195 km/ngày · Hoàn thành: 60 km nữ / 72 km nam trong 12 ngày",
			);

			const summary = buildRulesSummary(customSexAndCap);
			expect(summary.map((item) => item.key)).toEqual([
				"pace",
				"min_distance",
				"finish",
				"multipliers_sync",
				"daily_cap",
			]);

			const zeroMinDays: Rules = {
				...structuredClone(DEFAULT_RULES),
				multipliers: { weekday: {}, dates: {} },
				finish: {
					min_days: 0,
					min_km: { default: 50 },
					km_basis: "points_km",
				},
			};
			expect(rulesReadable(zeroMinDays)).toBe(
				"Pace 3:30–15:00/km · Tối thiểu 1 km · Hoàn thành: 50 km",
			);

			const multiSport: Rules = {
				...structuredClone(DEFAULT_RULES),
				sports: {
					run: {
						sport_types: ["Run"],
						enabled: true,
						pace_min_s: 210,
						pace_max_s: 900,
						min_distance_km: 2,
					},
					walk: {
						sport_types: ["Walk"],
						enabled: true,
						pace_min_s: 360,
						pace_max_s: 1200,
						min_distance_km: 1,
					},
				},
			};
			expect(rulesReadable(multiSport)).toContain(
				"Pace Chạy 3:30–15:00/km, Đi bộ 6:00–20:00/km · Tối thiểu Chạy 2 km, Đi bộ 1 km",
			);

			// Edge cases: formatPaceMmSs minute rounding & <= 0, neutral ×1 multipliers, unordered dates/weekdays,
			// days-only finish, 0-finish omission, shared pace/dist multi-sport, custom sport key, elapsed_time basis, no enabled sports.
			expect(formatPaceMmSs(239.6)).toBe("4:00");
			expect(formatPaceMmSs(-5)).toBe("0:00");

			const edgeRules: Rules = {
				...structuredClone(DEFAULT_RULES),
				pace_basis: "elapsed_time",
				sports: {
					run: {
						sport_types: ["Run"],
						enabled: true,
						pace_min_s: 240,
						pace_max_s: 720,
						min_distance_km: 3,
					},
					custom_swim: {
						sport_types: ["Swim"],
						enabled: true,
						pace_min_s: 240,
						pace_max_s: 720,
						min_distance_km: 3,
					},
				},
				multipliers: {
					weekday: { "6": 1.5, "0": 2, "3": 1 },
					dates: { "2026-12-31": 2, "2026-12-01": 1.25, "2026-12-15": 1 },
				},
				finish: {
					min_days: 10,
					min_km: { M: 0, default: 0 },
					km_basis: "total_km",
				},
			};
			expect(rulesReadable(edgeRules)).toBe(
				"Pace 4:00–12:00/km · Tối thiểu 3 km · Chủ nhật ×2 · Thứ bảy ×1.5 · Ngày 01/12 ×1.25 · Ngày 31/12 ×2 · Hoàn thành: 10 ngày hợp lệ",
			);
			const edgeSummary = buildRulesSummary(edgeRules);
			expect(edgeSummary[0]?.label).toContain("Elapsed time");

			const noFinishNoEnabled: Rules = {
				...structuredClone(DEFAULT_RULES),
				sports: {
					run: {
						sport_types: ["Run"],
						enabled: false,
						pace_min_s: 210,
						pace_max_s: 900,
						min_distance_km: 1,
					},
				},
				multipliers: { weekday: {}, dates: {} },
				finish: { min_days: 0, min_km: { default: 0 }, km_basis: "total_km" },
			};
			expect(rulesReadable(noFinishNoEnabled)).toBe("");
			expect(buildRulesSummary(noFinishNoEnabled)).toEqual([
				{
					key: "multipliers_sync",
					label: "Nhân hệ số & Hạn đồng bộ",
					value: "Sync 72h",
				},
			]);
		});
	});

	describe("shared/leaderboard schemas, strict projection & WebSocket contracts", () => {
		it("[BR-12] [BR-13] validates leaderboardQuerySchema defaults, empty query params, coercion, NFD/emoji 40-codepoint q, and rejects control/invisible chars", () => {
			expect(leaderboardQuerySchema.parse({})).toEqual({
				type: "individual",
				sort: "total",
			});

			// Empty query params (?sex=&team=&q=&date=) normalize cleanly to undefined
			expect(
				leaderboardQuerySchema.parse({
					type: "daily",
					sex: "",
					team: "",
					q: "   ",
					sort: "total",
					date: "",
				}),
			).toEqual({
				type: "daily",
				sex: undefined,
				team: undefined,
				q: undefined,
				sort: "total",
				date: undefined,
			});

			expect(
				leaderboardQuerySchema.parse({
					type: "team",
					sex: "M",
					team: "3",
					q: "  Nguyễn Văn A  ",
					sort: "avg",
					date: "2026-12-06",
				}),
			).toEqual({
				type: "team",
				sex: "M",
				team: 3,
				q: "Nguyễn Văn A",
				sort: "avg",
				date: "2026-12-06",
			});

			// NFD decomposed Vietnamese & whitespace trimmed before 40-codepoint check + astral emoji pairs
			expect(
				leaderboardQuerySchema.safeParse({
					q: `  ${"e\u0323\u0302".repeat(40)}  `,
				}).success,
			).toBe(true);
			expect(
				leaderboardQuerySchema.safeParse({ q: "🏃".repeat(40) }).success,
			).toBe(true);
			expect(
				leaderboardQuerySchema.safeParse({ q: "🏃".repeat(41) }).success,
			).toBe(false);
			expect(
				leaderboardQuerySchema.safeParse({ q: "ệ".repeat(41) }).success,
			).toBe(false);

			for (const badQ of ["abc\u0000def", "abc\u200Bdef", "abc\u202Edef"]) {
				expect(leaderboardQuerySchema.safeParse({ q: badQ }).success).toBe(
					false,
				);
			}

			for (const badQuery of [
				{ type: "board" },
				{ sort: "median" },
				{ team: "0" },
				{ team: "-2" },
				{ team: "1.5" },
				{ team: "9007199254740992" },
				{ team: "   " },
				{ team: "abc" },
				{ sex: "X" },
				{ date: "2026-02-30" },
				{ unknown_param: "1" },
			]) {
				expect(leaderboardQuerySchema.safeParse(badQuery).success).toBe(false);
			}
		});

		it.each([
			["sex", "F"],
			["reasons", ["SPLIT_TOO_FAST"]],
			["risk_score", 35],
			["strava_athlete_id", 100341838],
			["start_time", 1_796_574_600],
			["reason_internal", "Nghi vấn đạp xe"],
			["rules_json", "{}"],
			["blocked_reason", "Khoá nội bộ"],
			["blocked_by", 1],
		] as const)(
			"[BR-12] [BR-13] [BR-25] [BR-26] [BR-27] strictly rejects sensitive field '%s' on public leaderboard & team rows and envelopes",
			(sensitiveField, value) => {
				expect(
					individualRowSchema.safeParse({
						...VALID_INDIVIDUAL_ROW,
						[sensitiveField]: value,
					}).success,
				).toBe(false);

				expect(
					dailyRowSchema.safeParse({
						...VALID_DAILY_ROW,
						[sensitiveField]: value,
					}).success,
				).toBe(false);

				expect(
					teamRowSchema.safeParse({
						...VALID_TEAM_ROW,
						[sensitiveField]: value,
					}).success,
				).toBe(false);

				expect(
					teamMemberRowSchema.safeParse({
						user_id: 12,
						display_name: "Nguyễn A",
						avatar_url: null,
						is_captain: true,
						points_km: 182.4,
						total_km: 151.2,
						valid_days: 18,
						finished: true,
						status: "ok",
						[sensitiveField]: value,
					}).success,
				).toBe(false);

				expect(
					leaderboardResponseSchema.safeParse({
						event: "pilot-dec-2026",
						type: "individual",
						version: 1,
						updated_at: 1_796_025_600,
						rows: [VALID_INDIVIDUAL_ROW],
						[sensitiveField]: value,
					}).success,
				).toBe(false);

				expect(
					teamDetailSummarySchema.safeParse({
						id: 1,
						name: "Đội Sáng",
						captain_user_id: 12,
						captain_display_name: "Nguyễn A",
						member_count: 2,
						active_member_count: 1,
						points_km: 182.4,
						total_km: 151.2,
						avg_points_km: 91.2,
						[sensitiveField]: value,
					}).success,
				).toBe(false);

				expect(
					teamDetailResponseSchema.safeParse({
						event: "pilot-dec-2026",
						team: {
							id: 1,
							name: "Đội Sáng",
							captain_user_id: 12,
							captain_display_name: "Nguyễn A",
							member_count: 2,
							active_member_count: 1,
							points_km: 182.4,
							total_km: 151.2,
							avg_points_km: 91.2,
						},
						members: [],
						[sensitiveField]: value,
					}).success,
				).toBe(false);
			},
		);

		it("[BR-12] [BR-13] [BR-19] parses individual, team, daily leaderboardResponseSchema and teamDetailResponseSchema including blocked rows", () => {
			const ind = leaderboardResponseSchema.parse({
				event: "pilot-dec-2026",
				type: "individual",
				version: 1842,
				updated_at: 1_796_025_600,
				visibility: "members",
				total_km_event: 3420.5,
				rows: [VALID_INDIVIDUAL_ROW, BLOCKED_INDIVIDUAL_ROW],
			});
			expectTypeOf(ind).toEqualTypeOf<LeaderboardResponse>();
			expect(ind.type).toBe("individual");

			const team = leaderboardResponseSchema.parse({
				event: "pilot-dec-2026",
				type: "team",
				version: 1842,
				updated_at: 1_796_025_600,
				sort: "total",
				rows: [VALID_TEAM_ROW],
			});
			expect(team.type).toBe("team");

			const daily = leaderboardResponseSchema.parse({
				event: "pilot-dec-2026",
				type: "daily",
				version: 1842,
				updated_at: 1_796_025_600,
				date: "2026-12-06",
				rows: [VALID_DAILY_ROW],
			});
			expect(daily.type).toBe("daily");

			const teamDetail = teamDetailResponseSchema.parse({
				event: "pilot-dec-2026",
				team: {
					id: 1,
					name: "Đội Sáng",
					captain_user_id: 12,
					captain_display_name: "Nguyễn A",
					member_count: 2,
					active_member_count: 1,
					points_km: 182.4,
					total_km: 151.2,
					avg_points_km: 91.2,
				},
				members: [
					{
						user_id: 12,
						display_name: "Nguyễn A",
						avatar_url: null,
						is_captain: true,
						points_km: 182.4,
						total_km: 151.2,
						valid_days: 18,
						finished: true,
						status: "ok",
					},
					{
						user_id: 40,
						display_name: "Trần B",
						avatar_url: null,
						is_captain: false,
						points_km: null,
						total_km: null,
						valid_days: null,
						finished: false,
						status: "blocked",
						block_public_reason: "Vi phạm thể lệ giải",
					},
				],
			});
			expect(teamDetail.members).toHaveLength(2);
		});

		it("[BR-19] [BR-25] [BR-26] [BR-27] validates wsServerMessageSchema (hello | leaderboard | team_leaderboard), rejects ticker/pong/invalid boundaries, and rejects nested sensitive fields", () => {
			const hello = wsServerMessageSchema.parse({
				type: "hello",
				version: 0,
			});
			expectTypeOf(hello).toEqualTypeOf<WsServerMessage>();

			expect(
				wsServerMessageSchema.parse({
					type: "leaderboard",
					board: "individual",
					version: 1843,
					updated_at: 1_796_025_700,
					rows: [VALID_INDIVIDUAL_ROW, BLOCKED_INDIVIDUAL_ROW],
				}).type,
			).toBe("leaderboard");

			expect(
				wsServerMessageSchema.parse({
					type: "team_leaderboard",
					version: 1843,
					updated_at: 1_796_025_700,
					rows: [VALID_TEAM_ROW],
				}).type,
			).toBe("team_leaderboard");

			for (const invalidWsMsg of [
				{
					type: "ticker",
					text: "Nguyễn A vừa hoàn thành 10,2 km",
					at: 1_796_025_700,
				},
				{ type: "pong" },
				{ type: "hello", version: 1, extra: true },
				{ type: "hello", version: -1 },
				{ type: "hello", version: 1.5 },
				{
					type: "leaderboard",
					board: "team",
					version: 1,
					updated_at: 1,
					rows: [],
				},
				{
					type: "leaderboard",
					board: "individual",
					version: 1,
					updated_at: -1,
					rows: [],
				},
				{
					type: "leaderboard",
					board: "individual",
					version: 1,
					updated_at: 1,
					rows: [],
					extra: true,
				},
				{
					type: "leaderboard",
					board: "individual",
					version: 1,
					updated_at: 1,
					rows: [{ ...VALID_INDIVIDUAL_ROW, sex: "F" }],
				},
				{
					type: "team_leaderboard",
					version: 1,
					updated_at: 1,
					rows: [],
					extra: true,
				},
			]) {
				expect(wsServerMessageSchema.safeParse(invalidWsMsg).success).toBe(
					false,
				);
			}

			expect(wsClientMessageSchema.parse({ type: "ping" })).toEqual({
				type: "ping",
			});
			expect(
				wsClientMessageSchema.safeParse({ type: "ping", token: "abc" }).success,
			).toBe(false);
			expect(wsPongMessageSchema.parse({ type: "pong" })).toEqual({
				type: "pong",
			});
			expect(
				wsPongMessageSchema.safeParse({ type: "pong", extra: 1 }).success,
			).toBe(false);
		});
	});

	describe("shared/me Sprint 3 progress & owner activities contracts", () => {
		it("preserves Sprint 1/2 meResponseSchema, patchMeSchema, CONSENT_VERSION, and CONSENT_COPY_VI", () => {
			expect(CONSENT_VERSION).toBe(3);
			expect(CONSENT_COPY_VI.title).toContain("CLB");
			expect(
				meResponseSchema.parse({
					id: 1,
					display_name: "Runner 1",
					avatar_url: null,
					sex: "M",
					role: "member",
					scope_ok: true,
					consent_at: 1_796_000_000,
				}).id,
			).toBe(1);
			expect(patchMeSchema.parse({ sex: "F" })).toEqual({ sex: "F" });
		});

		it("[BR-11] [BR-19] [BR-26] [BR-27] validates myProgressSchema discriminated union and strictly rejects internal/admin fields on owner progress & block banner", () => {
			const notJoined = myProgressSchema.parse({
				joined: false,
				blocked: {
					reason_public: "Vi phạm thể lệ giải",
					expires_at: null,
				},
			});
			expectTypeOf(notJoined).toEqualTypeOf<MyProgress>();
			expect(notJoined.joined).toBe(false);

			const baseJoinedPayload = {
				joined: true as const,
				team_id: 1,
				team_name: "Đội Sáng",
				points_km: 84.5,
				total_km: 72.0,
				strava_km: 75.5,
				valid_days: 12,
				valid_activities: 14,
				review_activities: 1,
				target_km: 72,
				target_days: 12,
				km_basis: "total_km" as const,
				rank: 4,
				finished: true,
				blocked: null,
				backfill_status: "done" as const,
				daily: [
					{ date: "2026-12-05", points_km: 5.2 },
					{ date: "2026-12-06", points_km: 20.0 },
				],
			};
			const joined = myProgressSchema.parse(baseJoinedPayload);
			expect(joined.joined).toBe(true);

			expect(
				myProgressSchema.safeParse({
					joined: false,
					blocked: null,
					reason_internal: "secret",
				}).success,
			).toBe(false);

			for (const forbidden of [
				"reason_internal",
				"blocked_by",
				"blocked_reason",
				"risk_score",
				"polyline_hash",
				"stream_hash",
				"metrics_json",
				"gear_id",
			]) {
				expect(
					myEventBlockBannerSchema.safeParse({
						reason_public: "Vi phạm",
						expires_at: null,
						[forbidden]: "leak",
					}).success,
				).toBe(false);
				expect(
					myProgressJoinedSchema.safeParse({
						...baseJoinedPayload,
						[forbidden]: "leak",
					}).success,
				).toBe(false);
			}
		});

		it.each([
			["risk_score", 45],
			["polyline_hash", "poly_abc123"],
			["stream_hash", "stream_abc123"],
			["metrics_json", '{"peak_speed_60s":7.9}'],
			["gear_id", "b999999"],
		] as const)(
			"[BR-26] [BR-27] myActivityRowSchema accepts owner tier fields and strictly rejects admin-only field '%s'",
			(adminOnlyField, value) => {
				expect(myActivityRowSchema.parse(VALID_OWNER_ACTIVITY)).toEqual(
					VALID_OWNER_ACTIVITY,
				);

				expect(
					myActivityRowSchema.safeParse({
						...VALID_OWNER_ACTIVITY,
						[adminOnlyField]: value,
					}).success,
				).toBe(false);
			},
		);

		it("[BR-26] [BR-27] enforces strict https://www.strava.com/activities/{id} on myActivityRowSchema.strava_url and rejects javascript:/data:/http:/phishing URLs", () => {
			for (const unsafeUrl of [
				"javascript:alert(1)",
				"data:text/html,<script>alert(1)</script>",
				"http://www.strava.com/activities/1360884120",
				"https://evil.example/activities/1360884120",
				"https://www.strava.com/athletes/123",
				"https://www.strava.com/activities/0",
				"https://www.strava.com/activities/abc",
			]) {
				expect(
					myActivityRowSchema.safeParse({
						...VALID_OWNER_ACTIVITY,
						strava_url: unsafeUrl,
					}).success,
				).toBe(false);
			}

			expect(
				myActivityReasonSchema.safeParse({
					code: "MANUAL",
					kind: "reject",
					label: "Nhập tay",
					points: 20,
				}).success,
			).toBe(false);
		});

		it("[BR-27] validates myActivitiesQuerySchema (including empty query params) and strict myActivitiesResponseSchema", () => {
			expect(myActivitiesQuerySchema.parse({})).toEqual({ limit: 20 });
			expect(myActivitiesQuerySchema.parse({ cursor: "", limit: "" })).toEqual({
				cursor: undefined,
				limit: 20,
			});
			expect(
				myActivitiesQuerySchema.parse({
					cursor: "1796574600:1360884120",
					limit: "10",
				}),
			).toEqual({
				cursor: "1796574600:1360884120",
				limit: 10,
			});
			expect(myActivitiesQuerySchema.safeParse({ limit: 0 }).success).toBe(
				false,
			);
			expect(myActivitiesQuerySchema.safeParse({ limit: "   " }).success).toBe(
				false,
			);
			expect(myActivitiesQuerySchema.safeParse({ limit: 51 }).success).toBe(
				false,
			);
			expect(
				myActivitiesQuerySchema.safeParse({ cursor: "x".repeat(65) }).success,
			).toBe(false);
			expect(myActivitiesQuerySchema.safeParse({ extra: "nope" }).success).toBe(
				false,
			);

			const resp = myActivitiesResponseSchema.parse({
				items: [
					{
						...VALID_OWNER_ACTIVITY,
						override_reason: "Đã đối chiếu dữ liệu gốc trên Strava",
					},
				],
				next_cursor: null,
			});
			expect(resp.items).toHaveLength(1);
			expect(
				myActivitiesResponseSchema.safeParse({
					items: [VALID_OWNER_ACTIVITY],
					next_cursor: null,
					risk_score: 10,
				}).success,
			).toBe(false);
		});
	});

	it("re-exports Sprint 3 contracts cleanly from @shared/index", () => {
		expect(sharedBarrel.eventSummarySchema).toBe(eventSummarySchema);
		expect(sharedBarrel.eventDetailSchema).toBe(eventDetailSchema);
		expect(sharedBarrel.rulesReadable).toBe(rulesReadable);
		expect(sharedBarrel.buildRulesSummary).toBe(buildRulesSummary);
		expect(sharedBarrel.leaderboardResponseSchema).toBe(
			leaderboardResponseSchema,
		);
		expect(sharedBarrel.wsServerMessageSchema).toBe(wsServerMessageSchema);
		expect(sharedBarrel.wsClientMessageSchema).toBe(wsClientMessageSchema);
		expect(sharedBarrel.myProgressSchema).toBe(myProgressSchema);
		expect(sharedBarrel.myActivityRowSchema).toBe(myActivityRowSchema);
		expect(sharedBarrel.myActivitiesResponseSchema).toBe(
			myActivitiesResponseSchema,
		);
	});
});
