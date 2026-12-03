import {
	activityAdminSchema,
	activityMemberSchema,
	activityOwnerSchema,
} from "@shared/activities";
import {
	boardsPutSchema,
	createEventSchema,
	overrideSchema,
	updateEventSchema,
} from "@shared/admin";
import {
	AUDIT_ACTIONS,
	isReasonRequiredAction,
	REASON_MIN_LENGTH,
	REASON_REQUIRED_ACTIONS,
	reasonSchema,
} from "@shared/audit";
import { appealCreateSchema, meResponseSchema } from "@shared/me";
import {
	eventSlugSchema,
	generateEventSlug,
	slugifyEventName,
} from "@shared/slug";
import { overviewSchema } from "@shared/stats";
import {
	epochToZonedIsoDate,
	zonedDayEndToEpoch,
	zonedDayStartToEpoch,
} from "@shared/time";
import {
	buildUserRoleStatements,
	parseUserRoleCliArgs,
} from "@shared/user-role-cli";
import { describe, expect, it } from "vitest";
import { DEFAULT_RULES } from "../../shared/rules";

describe("T4.1 Sprint 4 shared contracts (unit)", () => {
	it("[BR-29] reasonSchema rejects empty, whitespace, and < 10 chars after trim, and accepts >= 10 chars", () => {
		expect(REASON_MIN_LENGTH).toBe(10);
		expect(reasonSchema.safeParse("").success).toBe(false);
		expect(reasonSchema.safeParse("          ").success).toBe(false);
		expect(reasonSchema.safeParse("   123456789   ").success).toBe(false);

		const ok = reasonSchema.safeParse("   1234567890   ");
		expect(ok.success).toBe(true);
		if (ok.success) {
			expect(ok.data).toBe("1234567890");
		}
	});

	it("defines REASON_REQUIRED_ACTIONS as a strict subset of AUDIT_ACTIONS", () => {
		for (const action of REASON_REQUIRED_ACTIONS) {
			expect(AUDIT_ACTIONS).toContain(action);
			expect(isReasonRequiredAction(action)).toBe(true);
		}
		expect(isReasonRequiredAction("publish_event")).toBe(false);
		expect(isReasonRequiredAction("export_event_csv")).toBe(false);
		expect(AUDIT_ACTIONS).toContain("reconcile_user");
		expect(isReasonRequiredAction("reconcile_user")).toBe(false);
	});

	it("slugifyEventName and generateEventSlug satisfy docs/20 §8.6", () => {
		expect(slugifyEventName("Thử thách Đà Lạt 12/2026")).toBe(
			"thu-thach-da-lat-12-2026",
		);
		expect(slugifyEventName("!!! @@@ ###")).toBe("su-kien");
		expect(slugifyEventName("Đường Đua Đỉnh Cao")).toBe("duong-dua-dinh-cao");

		let seq = 0;
		const deterministicRandom = (buf: Uint8Array) => {
			for (let i = 0; i < buf.length; i++) {
				buf[i] = (seq++ * 17 + 5) % 200;
			}
			return buf;
		};

		const generated = generateEventSlug(
			"Thử thách Đà Lạt 12/2026",
			deterministicRandom,
		);
		expect(generated).toMatch(/^thu-thach-da-lat-12-2026-[a-z0-9]{9}$/);
		expect(eventSlugSchema.safeParse(generated).success).toBe(true);
		expect(eventSlugSchema.safeParse("pilot-dec-2026").success).toBe(true);

		const veryLong = generateEventSlug("A".repeat(100), deterministicRandom);
		expect(veryLong.length).toBeLessThanOrEqual(50);
		expect(eventSlugSchema.safeParse(veryLong).success).toBe(true);
	});

	it("zonedDayStartToEpoch and zonedDayEndToEpoch compute exact UTC epochs via Intl", () => {
		// 2026-12-07 00:00:00 +07:00 = 2026-12-06T17:00:00Z
		const expectedStart = Math.floor(
			Date.parse("2026-12-07T00:00:00+07:00") / 1000,
		);
		const expectedEnd = Math.floor(
			Date.parse("2026-12-07T23:59:59+07:00") / 1000,
		);

		expect(zonedDayStartToEpoch("2026-12-07", "Asia/Ho_Chi_Minh")).toBe(
			expectedStart,
		);
		expect(zonedDayEndToEpoch("2026-12-07", "Asia/Ho_Chi_Minh")).toBe(
			expectedEnd,
		);
		expect(epochToZonedIsoDate(expectedStart, "Asia/Ho_Chi_Minh")).toBe(
			"2026-12-07",
		);
		expect(epochToZonedIsoDate(expectedEnd, "Asia/Ho_Chi_Minh")).toBe(
			"2026-12-07",
		);
	});

	it("strict admin & me schemas reject undeclared/sensitive fields (slug on createEvent, reason_internal on me)", () => {
		const validCreate = {
			name: "Giải Chạy Tháng 12",
			category: "challenge" as const,
			timezone: "Asia/Ho_Chi_Minh",
			start_date: "2026-12-01",
			end_date: "2026-12-31",
			rules: DEFAULT_RULES,
		};
		expect(createEventSchema.safeParse(validCreate).success).toBe(true);
		expect(
			createEventSchema.safeParse({ ...validCreate, slug: "manual-slug" })
				.success,
		).toBe(false);
		expect(
			updateEventSchema.safeParse({ name: "Tên mới", slug: "manual-slug" })
				.success,
		).toBe(false);

		expect(
			overrideSchema.safeParse({
				status: "valid",
				reason: "Đã đối chiếu Strava gốc hợp lệ",
				extra: true,
			}).success,
		).toBe(false);

		// meResponseSchema rejects reason_internal & blocked_by
		const baseMe = {
			id: 1,
			display_name: "Runner",
			avatar_url: null,
			sex: "M" as const,
			role: "member" as const,
			scope_ok: true,
			consent_at: 1_796_000_000,
		};
		expect(
			meResponseSchema.safeParse({
				...baseMe,
				blocks: [
					{
						id: 10,
						scope: "event",
						event_slug: "pilot-2026",
						reason_public: "Vi phạm thể lệ giải",
						expires_at: null,
						appeal_status: "open",
					},
				],
			}).success,
		).toBe(true);

		expect(
			meResponseSchema.safeParse({
				...baseMe,
				blocks: [
					{
						id: 10,
						scope: "event",
						reason_public: "Vi phạm thể lệ giải",
						reason_internal: "Leaked internal note",
						expires_at: null,
						appeal_status: null,
					},
				],
			}).success,
		).toBe(false);

		expect(
			meResponseSchema.safeParse({
				...baseMe,
				blocks: [
					{
						id: 10,
						scope: "event",
						reason_public: "Vi phạm thể lệ giải",
						blocked_by: 99,
						expires_at: null,
						appeal_status: null,
					},
				],
			}).success,
		).toBe(false);

		expect(
			appealCreateSchema.safeParse({ block_id: 1, message: "Ngắn" }).success,
		).toBe(false);
		expect(
			appealCreateSchema.safeParse({
				block_id: 1,
				message: "Giải trình chi tiết hợp lệ",
			}).success,
		).toBe(true);
	});

	it("[BR-33] [BR-34] boardsPutSchema enforces >= 1 board, unique names, and >= 2 teams + goal_km for team board", () => {
		expect(boardsPutSchema.safeParse({ boards: [], teams: [] }).success).toBe(
			false,
		);

		expect(
			boardsPutSchema.safeParse({
				boards: [
					{ name: "Bảng Nam", format: "individual", sex_filter: "M" },
					{ name: "bảng nam", format: "individual", sex_filter: "F" },
				],
				teams: [],
			}).success,
		).toBe(false);

		expect(
			boardsPutSchema.safeParse({
				boards: [
					{
						name: "Bảng Đồng Đội",
						format: "team",
						sex_filter: "all",
						goal_km: 800,
					},
				],
				teams: [{ name: "Chỉ 1 đội" }],
			}).success,
		).toBe(false);

		expect(
			boardsPutSchema.safeParse({
				boards: [
					{
						name: "Bảng Đồng Đội",
						format: "team",
						sex_filter: "all",
						goal_km: 800,
					},
				],
				teams: [{ name: "Đội A" }, { name: "Đội B" }],
			}).success,
		).toBe(true);
	});

	it("[BR-26] [BR-27] 3-tier activity schemas and overviewSchema strictly forbid sensitive fields", () => {
		const validMember = {
			tier: "member" as const,
			id: 101,
			event_id: 1,
			event_slug: "pilot",
			athlete: { id: 2, name: "VĐV B", avatar_url: null, team: "Đội A" },
			date: "2026-12-01",
			sport: "Run",
			distance_km: 10,
			moving_time_s: 3000,
			avg_pace_s_per_km: 300,
			result: {
				status: "valid" as const,
				counted_km: 10,
				multiplier: 1,
				points_km: 10,
			},
		};
		expect(activityMemberSchema.safeParse(validMember).success).toBe(true);
		expect(
			activityMemberSchema.safeParse({ ...validMember, start_time: 123 })
				.success,
		).toBe(false);
		expect(
			activityMemberSchema.safeParse({ ...validMember, risk_score: 25 })
				.success,
		).toBe(false);

		expect(
			activityOwnerSchema.safeParse({
				tier: "owner",
				id: 101,
				event_id: 1,
				event_slug: "pilot",
				athlete: { id: 2, name: "VĐV B", avatar_url: null, team: null },
				name: "Morning Run",
				date: "2026-12-01",
				start_time: 1_796_000_000,
				sport: "Run",
				is_private: false,
				device_name: "Garmin",
				distance_km: 10,
				moving_time_s: 3000,
				elapsed_time_s: 3100,
				avg_pace_s_per_km: 300,
				elev_gain_m: 40,
				avg_hr: 150,
				max_hr: 170,
				avg_cadence: 88,
				splits: [{ d: 1000, t: 300 }],
				strava_url: "https://www.strava.com/activities/101",
				result: {
					auto_status: "valid",
					final_status: "valid",
					counted_km: 10,
					multiplier: 1,
					points_km: 10,
					reasons: [],
					override_reason: null,
				},
				timeline: [],
				risk_score: 0,
			}).success,
		).toBe(false);

		expect(activityAdminSchema.shape.risk_score).toBeDefined();
		expect(
			overviewSchema.safeParse({
				events: { total: 2, live: 1, upcoming: 1, grace: 0, ended: 0 },
				participations: 50,
				unique_athletes: 40,
				total_km: 1200,
				activities: 200,
				valid_activities: 190,
				valid_rate: 0.95,
				km_14d: [{ date: "2026-12-01", km: 100, sunday: false }],
				top_events: [
					{ slug: "pilot", name: "Pilot", status: "running", total_km: 1200 },
				],
				user_id: 1,
			}).success,
		).toBe(false);
	});

	it("user:role CLI helper generates parameterized escaped UPDATE + audit_logs statements", () => {
		const parsed = parseUserRoleCliArgs({ athlete: "900001", role: "admin" });
		expect(parsed).toEqual({ athlete: 900001, role: "admin" });

		const stmts = buildUserRoleStatements(parsed);
		expect(stmts).toHaveLength(3);
		expect(stmts[1]).toContain("SET role = 'admin'");
		expect(stmts[2]).toContain("'grant_admin'");
		expect(stmts[2]).toContain("CAST(id AS TEXT)");
		expect(stmts[2]).toContain('\'{"role":"admin"}\'');

		const revokeStmts = buildUserRoleStatements({
			athlete: 900001,
			role: "member",
		});
		expect(revokeStmts[2]).toContain("'revoke_admin'");
	});
});
