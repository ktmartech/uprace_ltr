import { z } from "zod";
import { AppError, formatZodErrorMessage } from "./errors.ts";
import { rulesSchema } from "./rules.ts";

const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const ISO_OFFSET_DATETIME_RE =
	/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/;
const FORBIDDEN_TEXT_CHARS = /[\p{Cc}\p{Cf}]/u;

function isValidIanaTimeZone(tz: string): boolean {
	try {
		Intl.DateTimeFormat(undefined, { timeZone: tz });
		return true;
	} catch {
		return false;
	}
}

/**
 * Chấp nhận epoch giây nguyên dương hoặc chuỗi ISO-8601 có offset rõ ràng (`Z` / `+07:00`).
 * Không nhận chuỗi thiếu offset để tránh lệch theo múi giờ máy chạy script.
 */
export const epochSecondsInputSchema = z
	.union([z.number(), z.string()], {
		error:
			"Timestamp must be Unix epoch seconds or ISO-8601 string with offset",
	})
	.transform((val, ctx) => {
		if (typeof val === "number") {
			if (!Number.isInteger(val) || val <= 0) {
				ctx.addIssue({
					code: "custom",
					message: "Timestamp must be a positive integer (Unix epoch seconds)",
				});
				return z.NEVER;
			}
			return val;
		}
		const trimmed = val.trim();
		if (!ISO_OFFSET_DATETIME_RE.test(trimmed)) {
			ctx.addIssue({
				code: "custom",
				message:
					"ISO datetime must include explicit timezone offset (e.g. 2026-12-01T00:00:00+07:00)",
			});
			return z.NEVER;
		}
		const ms = Date.parse(trimmed);
		if (!Number.isFinite(ms) || ms <= 0) {
			ctx.addIssue({
				code: "custom",
				message: "Invalid calendar datetime",
			});
			return z.NEVER;
		}
		return Math.floor(ms / 1000);
	});

export const eventSlugSchema = z
	.string({ error: "slug must be a string" })
	.trim()
	.min(3, { error: "slug must be at least 3 characters" })
	.max(64, { error: "slug must be at most 64 characters" })
	.regex(SLUG_RE, {
		error: "slug must contain only lowercase a-z, 0-9, and single hyphens",
	});

const safeSingleLineText = (field: string, min: number, max: number) =>
	z
		.string({ error: `${field} must be a string` })
		.refine((v) => !FORBIDDEN_TEXT_CHARS.test(v), {
			error: `${field} must not contain control or invisible characters`,
		})
		.transform((v) => v.normalize("NFC").replace(/\s+/g, " ").trim())
		.refine((v) => [...v].length >= min, {
			error: `${field} must be at least ${min} characters`,
		})
		.refine((v) => [...v].length <= max, {
			error: `${field} must be at most ${max} characters`,
		});

export const teamNameSchema = safeSingleLineText("team", 1, 60);

export const eventCategorySchema = z.enum([
	"challenge",
	"team_battle",
	"distance",
]);

export const eventStatusSchema = z.enum([
	"draft",
	"upcoming",
	"running",
	"grace",
	"awaiting_finalize",
	"finalized",
]);

export const eventSeedSchema = z
	.object({
		slug: eventSlugSchema,
		name: safeSingleLineText("name", 5, 120),
		description: z
			.string()
			.refine((v) => !/[^\P{Cc}\t\n\r]|\p{Cf}/u.test(v), {
				error: "description must not contain control characters",
			})
			.transform((v) => v.normalize("NFC").trim())
			.nullable()
			.optional()
			.default(null),
		category: eventCategorySchema.default("challenge"),
		timezone: z
			.string()
			.trim()
			.min(1)
			.refine(isValidIanaTimeZone, { error: "Invalid IANA timezone" })
			.default("Asia/Ho_Chi_Minh"),
		registration_open_at: epochSecondsInputSchema,
		start_at: epochSecondsInputSchema,
		end_at: epochSecondsInputSchema,
		team_lock_at: epochSecondsInputSchema.nullable().optional().default(null),
		grace_hours: z.number().int().nonnegative().default(72),
		has_teams: z.boolean().default(true),
		status: eventStatusSchema.default("draft"),
		published: z.boolean().default(false),
		featured: z.boolean().default(false),
		teams: z.array(teamNameSchema).default([]),
		rules: rulesSchema,
	})
	.strict()
	.superRefine((ev, ctx) => {
		if (ev.end_at < ev.start_at) {
			ctx.addIssue({
				code: "custom",
				path: ["end_at"],
				message: "end_at must be >= start_at",
			});
		}
		if (ev.registration_open_at > ev.end_at) {
			ctx.addIssue({
				code: "custom",
				path: ["registration_open_at"],
				message: "registration_open_at must be <= end_at",
			});
		}
		if (ev.team_lock_at !== null) {
			if (
				ev.team_lock_at < ev.registration_open_at ||
				ev.team_lock_at > ev.end_at
			) {
				ctx.addIssue({
					code: "custom",
					path: ["team_lock_at"],
					message: "team_lock_at must be within [registration_open_at, end_at]",
				});
			}
		}
		if (ev.featured && !ev.published) {
			ctx.addIssue({
				code: "custom",
				path: ["featured"],
				message: "featured cannot be true when published is false",
			});
		}
		if (!ev.has_teams && ev.teams.length > 0) {
			ctx.addIssue({
				code: "custom",
				path: ["teams"],
				message: "teams must be empty when has_teams is false",
			});
		}
		const seenTeams = new Set<string>();
		for (let i = 0; i < ev.teams.length; i++) {
			const key = (ev.teams[i] ?? "").toLocaleLowerCase("vi");
			if (seenTeams.has(key)) {
				ctx.addIssue({
					code: "custom",
					path: ["teams", i],
					message: `Duplicate team name: ${ev.teams[i]}`,
				});
			}
			seenTeams.add(key);
		}
	});

export type EventSeed = z.infer<typeof eventSeedSchema>;

export const joinCliOptionsSchema = z
	.object({
		event: eventSlugSchema,
		athlete: z.coerce
			.number({ error: "athlete must be a positive integer Strava athlete ID" })
			.int({ error: "athlete must be an integer" })
			.positive({ error: "athlete must be > 0" })
			.safe(),
		team: teamNameSchema.optional(),
		remote: z.boolean().default(false),
	})
	.strict();

export type JoinCliOptions = z.infer<typeof joinCliOptionsSchema>;

export function parseEventSeedJson(jsonContent: string): EventSeed {
	let raw: unknown;
	try {
		raw = JSON.parse(jsonContent.replace(/^\uFEFF/, ""));
	} catch {
		throw new AppError("VALIDATION_ERROR", 400, "Event file is not valid JSON");
	}
	const parsed = eventSeedSchema.safeParse(raw);
	if (!parsed.success) {
		throw new AppError(
			"VALIDATION_ERROR",
			400,
			formatZodErrorMessage(parsed.error),
		);
	}
	return parsed.data;
}

/**
 * Encode giá trị đã qua kiểm tra thành SQLite literal an toàn (chống SQL injection khi chạy qua CLI `wrangler d1 execute`).
 * Từ chối NUL byte, NaN, Infinity.
 */
export function toSqlLiteral(value: string | number | boolean | null): string {
	if (value === null) return "NULL";
	if (typeof value === "boolean") return value ? "1" : "0";
	if (typeof value === "number") {
		if (!Number.isFinite(value)) {
			throw new TypeError("SQL numeric literal must be finite");
		}
		return String(value);
	}
	if (value.includes("\0")) {
		throw new TypeError("SQL string literal must not contain NUL byte");
	}
	return `'${value.replaceAll("'", "''")}'`;
}

/**
 * Sinh các câu lệnh SQL idempotent để tạo/cập nhật sự kiện và danh sách đội (Rule 09: không bao giờ xoá sự kiện).
 */
export function buildEventCreateStatements(seed: EventSeed): string[] {
	const rulesJson = JSON.stringify(seed.rules);
	const statements: string[] = [
		`INSERT INTO events (
  slug, name, description, category, timezone,
  registration_open_at, start_at, end_at, team_lock_at,
  grace_hours, has_teams, status, rules_json, published, featured
) VALUES (
  ${toSqlLiteral(seed.slug)},
  ${toSqlLiteral(seed.name)},
  ${toSqlLiteral(seed.description)},
  ${toSqlLiteral(seed.category)},
  ${toSqlLiteral(seed.timezone)},
  ${toSqlLiteral(seed.registration_open_at)},
  ${toSqlLiteral(seed.start_at)},
  ${toSqlLiteral(seed.end_at)},
  ${toSqlLiteral(seed.team_lock_at)},
  ${toSqlLiteral(seed.grace_hours)},
  ${toSqlLiteral(seed.has_teams)},
  ${toSqlLiteral(seed.status)},
  ${toSqlLiteral(rulesJson)},
  ${toSqlLiteral(seed.published)},
  ${toSqlLiteral(seed.featured)}
)
ON CONFLICT(slug) DO UPDATE SET
  name = excluded.name,
  description = excluded.description,
  category = excluded.category,
  timezone = excluded.timezone,
  registration_open_at = excluded.registration_open_at,
  start_at = excluded.start_at,
  end_at = excluded.end_at,
  team_lock_at = excluded.team_lock_at,
  grace_hours = excluded.grace_hours,
  has_teams = excluded.has_teams,
  status = excluded.status,
  rules_json = excluded.rules_json,
  published = excluded.published,
  featured = excluded.featured;`,
	];

	for (const teamName of seed.teams) {
		statements.push(
			`INSERT INTO teams (event_id, name)
VALUES ((SELECT id FROM events WHERE slug = ${toSqlLiteral(seed.slug)}), ${toSqlLiteral(teamName)})
ON CONFLICT(event_id, name) DO NOTHING;`,
		);
	}

	return statements;
}

export function buildEventJoinLookupStatements(opts: {
	eventSlug: string;
	athleteId: number;
	teamName?: string;
}): string[] {
	const statements = [
		`SELECT id, slug, status, has_teams FROM events WHERE slug = ${toSqlLiteral(opts.eventSlug)};`,
		`SELECT id, strava_athlete_id, display_name, status FROM users WHERE strava_athlete_id = ${toSqlLiteral(opts.athleteId)};`,
	];
	if (opts.teamName !== undefined) {
		statements.push(
			`SELECT t.id, t.name FROM teams t JOIN events e ON e.id = t.event_id WHERE e.slug = ${toSqlLiteral(opts.eventSlug)} AND t.name = ${toSqlLiteral(opts.teamName)};`,
		);
	}
	return statements;
}

export interface JoinLookupEventRow {
	id: number;
	slug: string;
	status: string;
	has_teams: number;
}

export interface JoinLookupUserRow {
	id: number;
	strava_athlete_id: number;
	display_name: string;
	status: string;
}

export interface JoinLookupTeamRow {
	id: number;
	name: string;
}

export function resolveEventJoinTarget(params: {
	opts: JoinCliOptions;
	event: JoinLookupEventRow | null;
	user: JoinLookupUserRow | null;
	team: JoinLookupTeamRow | null;
}): { eventId: number; userId: number; teamId: number | null } {
	const { opts, event, user, team } = params;
	if (!event) {
		throw new AppError(
			"NOT_FOUND",
			404,
			`Event '${opts.event}' does not exist`,
		);
	}
	if (event.status === "finalized") {
		throw new AppError(
			"VALIDATION_ERROR",
			400,
			`Event '${opts.event}' is already finalized`,
		);
	}
	if (!user) {
		throw new AppError(
			"NOT_FOUND",
			404,
			`User with strava_athlete_id=${opts.athlete} does not exist`,
		);
	}
	if (user.status !== "active") {
		throw new AppError(
			"FORBIDDEN",
			403,
			`User with strava_athlete_id=${opts.athlete} has status '${user.status}'`,
		);
	}
	if (opts.team !== undefined) {
		if (!event.has_teams) {
			throw new AppError(
				"VALIDATION_ERROR",
				400,
				`Event '${opts.event}' does not use teams`,
			);
		}
		if (!team) {
			throw new AppError(
				"NOT_FOUND",
				404,
				`Team '${opts.team}' does not exist in event '${opts.event}'`,
			);
		}
		return { eventId: event.id, userId: user.id, teamId: team.id };
	}
	return { eventId: event.id, userId: user.id, teamId: null };
}

export function buildEventJoinUpsertSql(target: {
	eventId: number;
	userId: number;
	teamId: number | null;
}): string {
	return `INSERT INTO event_participants (event_id, user_id, team_id, joined_at)
VALUES (${toSqlLiteral(target.eventId)}, ${toSqlLiteral(target.userId)}, ${toSqlLiteral(target.teamId)}, unixepoch())
ON CONFLICT(event_id, user_id) DO UPDATE SET
  team_id = excluded.team_id;`;
}

export function buildEventJoinBackfillEnqueueSql(userId: number): string {
	return `INSERT INTO backfill_jobs (user_id, after_ts, before_ts, next_page, pending_detail_ids_json, status, last_error, updated_at)
VALUES (${toSqlLiteral(userId)}, NULL, NULL, 1, '[]', 'pending', NULL, unixepoch())
ON CONFLICT(user_id) DO UPDATE SET
  after_ts = NULL,
  before_ts = NULL,
  next_page = 1,
  pending_detail_ids_json = '[]',
  status = 'pending',
  last_error = NULL,
  updated_at = unixepoch();`;
}

export function buildEventJoinStatements(target: {
	eventId: number;
	userId: number;
	teamId: number | null;
}): string[] {
	return [
		buildEventJoinUpsertSql(target),
		buildEventJoinBackfillEnqueueSql(target.userId),
	];
}

/**
 * Trích mảng kết quả JSON từ stdout của `wrangler d1 execute --json`.
 * Ở chế độ `--remote --file`, Wrangler có thể in các dòng tiến trình (`├ Checking...`) trước mảng `[...]`.
 */
export function parseWranglerJsonOutput(stdout: string): unknown[] {
	const trimmed = stdout.trim();
	if (trimmed.startsWith("[")) {
		const parsed: unknown = JSON.parse(trimmed);
		if (Array.isArray(parsed)) return parsed;
	}

	let searchFrom = 0;
	while (searchFrom < stdout.length) {
		const newlineBracket = stdout.indexOf("\n[", searchFrom);
		if (newlineBracket < 0) break;
		const candidate = stdout.slice(newlineBracket + 1).trim();
		try {
			const parsed: unknown = JSON.parse(candidate);
			if (Array.isArray(parsed)) return parsed;
		} catch {
			// Thử vị trí `\n[` tiếp theo nếu dòng log chứa ký tự `[`
		}
		searchFrom = newlineBracket + 2;
	}

	throw new SyntaxError(
		`Unable to parse Wrangler D1 JSON output: ${trimmed.slice(0, 120)}`,
	);
}

/**
 * Parse argv kiểu `--file a.json --remote` hoặc `--file=a.json` (tự bỏ `--` đầu do `pnpm <script> -- ...` truyền xuống).
 */
export function parseCliFlags(
	rawArgs: readonly string[],
	allowedValueFlags: readonly string[],
	allowedBooleanFlags: readonly string[],
): Record<string, string | boolean> {
	const valueSet = new Set(allowedValueFlags);
	const boolSet = new Set(allowedBooleanFlags);
	const args = rawArgs[0] === "--" ? rawArgs.slice(1) : rawArgs;
	const out: Record<string, string | boolean> = {};

	for (let i = 0; i < args.length; i++) {
		const token = args[i];
		if (!token?.startsWith("--")) {
			throw new AppError(
				"VALIDATION_ERROR",
				400,
				`Unexpected CLI argument '${token ?? ""}'`,
			);
		}
		const eqIdx = token.indexOf("=");
		const name = eqIdx >= 0 ? token.slice(2, eqIdx) : token.slice(2);
		const inlineVal = eqIdx >= 0 ? token.slice(eqIdx + 1) : undefined;

		if (boolSet.has(name)) {
			if (
				inlineVal !== undefined &&
				inlineVal !== "true" &&
				inlineVal !== "false"
			) {
				throw new AppError(
					"VALIDATION_ERROR",
					400,
					`Flag --${name} only accepts boolean`,
				);
			}
			out[name] = inlineVal === undefined ? true : inlineVal === "true";
			continue;
		}

		if (valueSet.has(name)) {
			const val = inlineVal ?? args[++i];
			if (
				val === undefined ||
				(inlineVal === undefined && val.startsWith("--"))
			) {
				throw new AppError(
					"VALIDATION_ERROR",
					400,
					`Missing value for --${name}`,
				);
			}
			out[name] = val;
			continue;
		}

		throw new AppError("VALIDATION_ERROR", 400, `Unknown flag --${name}`);
	}

	return out;
}
