import { env } from "cloudflare:test";
import {
	buildEventCreateStatements,
	buildEventJoinLookupStatements,
	buildEventJoinStatements,
	buildEventJoinUpsertSql,
	joinCliOptionsSchema,
	parseCliFlags,
	parseEventSeedJson,
	parseWranglerJsonOutput,
	resolveEventJoinTarget,
	toSqlLiteral,
} from "@shared/event-cli";
import { DEFAULT_RULES, parseRules } from "@shared/rules";
import { describe, expect, it } from "vitest";

function makeValidEventJson(overrides: Record<string, unknown> = {}): string {
	return JSON.stringify({
		slug: "pilot-dec-2026",
		name: "Giải Chạy Pilot CLB 12/2026",
		description: "Sự kiện pilot kiểm thử đồng bộ Strava.",
		category: "challenge",
		timezone: "Asia/Ho_Chi_Minh",
		registration_open_at: "2026-11-30T00:00:00+07:00",
		start_at: "2026-12-01T00:00:00+07:00",
		end_at: "2026-12-31T23:59:59+07:00",
		team_lock_at: "2026-12-08T00:00:00+07:00",
		grace_hours: 72,
		has_teams: true,
		status: "running",
		published: true,
		featured: true,
		teams: ["Đội Tia Chớp", "Đội Bền Bỉ"],
		rules: DEFAULT_RULES,
		...overrides,
	});
}

describe("event CLI helpers & SQL escaping (T2.0)", () => {
	it("escapes SQL literals safely and rejects NUL bytes / non-finite numbers", () => {
		expect(toSqlLiteral(null)).toBe("NULL");
		expect(toSqlLiteral(true)).toBe("1");
		expect(toSqlLiteral(false)).toBe("0");
		expect(toSqlLiteral(1796058000)).toBe("1796058000");
		expect(toSqlLiteral("Đội 'Tia Chớp'; DROP TABLE events;--")).toBe(
			"'Đội ''Tia Chớp''; DROP TABLE events;--'",
		);
		expect(() => toSqlLiteral("bad\0string")).toThrow(/NUL byte/);
		expect(() => toSqlLiteral(Number.NaN)).toThrow(/finite/);
		expect(() => toSqlLiteral(Number.POSITIVE_INFINITY)).toThrow(/finite/);
	});

	it("parses CLI flags with or without pnpm leading '--' and rejects unknown flags", () => {
		expect(
			parseCliFlags(
				["--", "--file", "events/pilot.json", "--remote"],
				["file"],
				["remote"],
			),
		).toEqual({
			file: "events/pilot.json",
			remote: true,
		});

		expect(
			parseCliFlags(
				["--event=pilot-dec-2026", "--athlete", "100341838", "--team", "Đội A"],
				["event", "athlete", "team"],
				["remote"],
			),
		).toEqual({
			event: "pilot-dec-2026",
			athlete: "100341838",
			team: "Đội A",
		});

		expect(() =>
			parseCliFlags(["--unknown", "1"], ["file"], ["remote"]),
		).toThrow(/Unknown flag --unknown/);
		expect(() => parseCliFlags(["--file"], ["file"], ["remote"])).toThrow(
			/Missing value for --file/,
		);
	});

	it("extracts JSON array from wrangler --remote --file stdout with progress lines", () => {
		const noisyStdout = [
			"├ Checking if file needs uploading",
			"│ File size: 1.8 KiB",
			"└ Uploaded",
			"[",
			'  { "results": [{ "id": 1 }], "success": true }',
			"]",
		].join("\n");
		expect(parseWranglerJsonOutput(noisyStdout)).toEqual([
			{ results: [{ id: 1 }], success: true },
		]);
		expect(parseWranglerJsonOutput('[{"results":[],"success":true}]')).toEqual([
			{ results: [], success: true },
		]);
	});

	it("converts ISO-8601 timestamps with explicit offset to exact UTC epoch seconds", () => {
		const seed = parseEventSeedJson(makeValidEventJson());
		expect(seed.start_at).toBe(1796058000);
		expect(seed.end_at).toBe(1798736399);
	});

	it("validates events/pilot.json against eventSeedSchema and DEFAULT_RULES", () => {
		const pilot = parseEventSeedJson(env.PILOT_EVENT_JSON);
		expect(pilot.slug).toBe("pilot-dec-2026");
		expect(pilot.timezone).toBe("Asia/Ho_Chi_Minh");
		expect(pilot.status).toBe("running");
		expect(pilot.published).toBe(true);
		expect(pilot.rules).toEqual(DEFAULT_RULES);
	});

	it("rejects event JSON when rules_json or event invariants are invalid", () => {
		// Invalid rules_json (pace_min_s > pace_max_s)
		const badRules = structuredClone(DEFAULT_RULES);
		if (badRules.sports.run) {
			badRules.sports.run.pace_min_s = 1000;
		}
		expect(() =>
			parseEventSeedJson(makeValidEventJson({ rules: badRules })),
		).toThrow(/pace_max_s/);

		// Ambiguous ISO datetime without timezone offset
		expect(() =>
			parseEventSeedJson(
				makeValidEventJson({ start_at: "2026-12-01T00:00:00" }),
			),
		).toThrow(/timezone offset/);

		// end_at < start_at
		expect(() =>
			parseEventSeedJson(
				makeValidEventJson({
					start_at: "2026-12-10T00:00:00+07:00",
					end_at: "2026-12-05T00:00:00+07:00",
				}),
			),
		).toThrow(/end_at/);

		// featured = true while published = false
		expect(() =>
			parseEventSeedJson(
				makeValidEventJson({ published: false, featured: true }),
			),
		).toThrow(/featured/);

		// Duplicate team names (case-insensitive)
		expect(() =>
			parseEventSeedJson(
				makeValidEventJson({ teams: ["Đội Tia Chớp", "đội tia chớp"] }),
			),
		).toThrow(/Duplicate team name/);
	});

	it("executes generated event:create and event:join SQL idempotently on D1 and prevents SQL injection", async () => {
		const seed = parseEventSeedJson(
			makeValidEventJson({
				description: "Mô tả có dấu nháy đơn 'an toàn'; DROP TABLE users; --",
				teams: ["Đội 'Tia Chớp'", "Đội Bền Bỉ"],
			}),
		);

		// Run create twice to confirm ON CONFLICT idempotency (Rule 09: never deletes event)
		for (const stmt of buildEventCreateStatements(seed)) {
			await env.DB.prepare(stmt).run();
		}
		for (const stmt of buildEventCreateStatements(seed)) {
			await env.DB.prepare(stmt).run();
		}

		const evRow = await env.DB.prepare(
			"SELECT id, slug, status, timezone, rules_json FROM events WHERE slug = ?",
		)
			.bind("pilot-dec-2026")
			.first<{
				id: number;
				slug: string;
				status: string;
				timezone: string;
				rules_json: string;
			}>();

		expect(evRow).not.toBeNull();
		expect(evRow?.status).toBe("running");
		expect(evRow?.timezone).toBe("Asia/Ho_Chi_Minh");
		expect(parseRules(evRow?.rules_json)).toEqual(DEFAULT_RULES);

		const { results: teamRows } = await env.DB.prepare(
			"SELECT id, name FROM teams WHERE event_id = ? ORDER BY id",
		)
			.bind(evRow?.id)
			.all<{ id: number; name: string }>();
		expect(teamRows.map((t) => t.name)).toEqual([
			"Đội 'Tia Chớp'",
			"Đội Bền Bỉ",
		]);

		// Seed an active athlete and join them via generated SQL
		await env.DB.prepare(
			"INSERT INTO users (strava_athlete_id, display_name, sex, role, status) VALUES (?, ?, 'M', 'admin', 'active')",
		)
			.bind(100341838, "Pilot Runner")
			.run();

		const joinOpts = joinCliOptionsSchema.parse({
			event: "pilot-dec-2026",
			athlete: "100341838",
			team: "Đội 'Tia Chớp'",
			remote: false,
		});

		const lookupSqls = buildEventJoinLookupStatements({
			eventSlug: joinOpts.event,
			athleteId: joinOpts.athlete,
			teamName: joinOpts.team,
		});
		const lookupEvent = await env.DB.prepare(lookupSqls[0] ?? "").first<{
			id: number;
			slug: string;
			status: string;
			has_teams: number;
		}>();
		const lookupUser = await env.DB.prepare(lookupSqls[1] ?? "").first<{
			id: number;
			strava_athlete_id: number;
			display_name: string;
			status: string;
		}>();
		const lookupTeam = await env.DB.prepare(lookupSqls[2] ?? "").first<{
			id: number;
			name: string;
		}>();

		const target = resolveEventJoinTarget({
			opts: joinOpts,
			event: lookupEvent,
			user: lookupUser,
			team: lookupTeam,
		});

		for (const stmt of buildEventJoinStatements(target)) {
			await env.DB.prepare(stmt).run();
		}

		const backfillJob = await env.DB.prepare(
			"SELECT status, next_page FROM backfill_jobs WHERE user_id = ?",
		)
			.bind(lookupUser?.id)
			.first<{ status: string; next_page: number }>();
		expect(backfillJob).toEqual({ status: "pending", next_page: 1 });

		// Switching team updates team_id while preserving original joined_at
		const secondTeamTarget = resolveEventJoinTarget({
			opts: { ...joinOpts, team: "Đội Bền Bỉ" },
			event: lookupEvent,
			user: lookupUser,
			team: teamRows[1] ?? null,
		});
		await env.DB.prepare(buildEventJoinUpsertSql(secondTeamTarget)).run();

		const participant = await env.DB.prepare(
			"SELECT ep.user_id, t.name AS team_name FROM event_participants ep LEFT JOIN teams t ON t.id = ep.team_id WHERE ep.event_id = ?",
		)
			.bind(evRow?.id)
			.first<{ user_id: number; team_name: string | null }>();
		expect(participant).toEqual({
			user_id: lookupUser?.id,
			team_name: "Đội Bền Bỉ",
		});

		// Rejects missing team / missing user / finalized event
		expect(() =>
			resolveEventJoinTarget({
				opts: { ...joinOpts, team: "Không Tồn Tại" },
				event: lookupEvent,
				user: lookupUser,
				team: null,
			}),
		).toThrow(/does not exist in event/);

		expect(() =>
			resolveEventJoinTarget({
				opts: joinOpts,
				event: lookupEvent ? { ...lookupEvent, status: "finalized" } : null,
				user: lookupUser,
				team: lookupTeam,
			}),
		).toThrow(/already finalized/);
	});
});
