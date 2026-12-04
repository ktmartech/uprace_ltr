import { AppError, formatZodErrorMessage } from "@shared/errors";
import {
	buildRulesSummary,
	type ChangeTeamRequest,
	changeTeamSchema,
	type EventCategory,
	type EventDetail,
	type EventStatus,
	type EventSummary,
	type EventsListResponse,
	eventDetailSchema,
	eventsListResponseSchema,
	type JoinEventRequest,
	joinEventSchema,
	rulesReadable,
} from "@shared/events";
import { parseRules, type Rules } from "@shared/rules";
import { type Context, Hono, type MiddlewareHandler } from "hono";
import { z } from "zod";
import { type AuthUser, requireAuth } from "../auth/session";
import type { Env } from "../env";
import type { AppEnvConfig } from "../middleware/common";
import { requireConsent } from "../middleware/consent";
import { evaluateUser } from "../scoring/evaluate-user";
import {
	findActiveUserBlock,
	loadVisibleEvent,
} from "../services/event-access";
import {
	COVER_VERSION_COLUMN,
	coverResponse,
	loadCoverVersion,
} from "../services/event-cover";
import { prepareEnqueueBackfill, runUserBackfill } from "../strava/backfill";
import { computeEventStatsFromD1 } from "./stats";

export interface EventsRouteOptions {
	stravaFetch?: typeof fetch;
	now?: () => number;
	onLeaderboardChanged?: (
		env: Env,
		eventIds: readonly number[],
		userId: number,
	) => Promise<void> | void;
}

const joinEventResponseSchema = z
	.object({
		joined: z.literal(true),
		event: z.string().min(1),
		team_id: z.number().int().positive().nullable(),
		joined_at: z.number().int(),
	})
	.strict();

const leaveEventResponseSchema = z
	.object({
		joined: z.literal(false),
		event: z.string().min(1),
	})
	.strict();

const changeTeamResponseSchema = z
	.object({
		joined: z.literal(true),
		event: z.string().min(1),
		team_id: z.number().int().positive(),
	})
	.strict();

interface EventListDbRow {
	cover_version: number | null;
	id: number;
	slug: string;
	name: string;
	category: EventCategory;
	status: EventStatus;
	start_at: number;
	end_at: number;
	registration_open_at: number | null;
	grace_hours: number;
	timezone: string;
	has_teams: number;
	team_lock_at: number | null;
	featured: number;
	rules_json: string;
	joined: number;
	my_team_id: number | null;
	participant_count: number;
}

interface ViewerParticipationDbRow {
	joined: number;
	my_team_id: number | null;
	participant_count: number;
}

interface EventTeamDbRow {
	id: number;
	name: string;
	captain_user_id: number | null;
	captain_display_name: string | null;
	member_count: number;
}

interface EventSummaryStatsDbRow {
	total_km_event: number | null;
	valid_activities_count: number | null;
}

const MAX_EVENT_BODY_BYTES = 4_096;

const LIST_EVENTS_SQL = `
SELECT
	e.id,
	e.slug,
	e.name,
	e.category,
	e.status,
	e.start_at,
	e.end_at,
	e.registration_open_at,
	e.grace_hours,
	e.timezone,
	e.has_teams,
	e.team_lock_at,
	e.featured,
	e.rules_json,
	${COVER_VERSION_COLUMN},
	CASE WHEN me_ep.user_id IS NOT NULL THEN 1 ELSE 0 END AS joined,
	me_ep.team_id AS my_team_id,
	(
		SELECT COUNT(*)
		FROM event_participants ep
		JOIN users u ON u.id = ep.user_id
		WHERE ep.event_id = e.id
			AND (e.status = 'finalized' OR (u.status != 'revoked' AND u.strava_athlete_hash IS NULL))
	) AS participant_count
FROM events e
LEFT JOIN event_participants me_ep
	ON me_ep.event_id = e.id AND me_ep.user_id = ?1
WHERE (?2 = 1 OR (e.published = 1 AND e.blocked_at IS NULL AND e.status != 'draft'))
ORDER BY
	CASE e.status
		WHEN 'running' THEN 1
		WHEN 'upcoming' THEN 2
		WHEN 'grace' THEN 3
		WHEN 'awaiting_finalize' THEN 4
		WHEN 'finalized' THEN 5
		WHEN 'draft' THEN 6
		ELSE 7
	END ASC,
	e.start_at ASC,
	e.id ASC
`;

const DETAIL_PARTICIPATION_SQL = `
SELECT
	EXISTS (
		SELECT 1
		FROM event_participants ep_me
		WHERE ep_me.event_id = ?1 AND ep_me.user_id = ?2
	) AS joined,
	(
		SELECT ep_me.team_id
		FROM event_participants ep_me
		WHERE ep_me.event_id = ?1 AND ep_me.user_id = ?2
	) AS my_team_id,
	(
		SELECT COUNT(*)
		FROM event_participants ep
		JOIN users u ON u.id = ep.user_id
		WHERE ep.event_id = ?1
			AND (?3 = 1 OR (u.status != 'revoked' AND u.strava_athlete_hash IS NULL))
	) AS participant_count
`;

const DETAIL_TEAMS_SQL = `
SELECT
	t.id,
	t.name,
	CASE
		WHEN cap.id IS NOT NULL AND (?2 = 1 OR (cap.status != 'revoked' AND cap.strava_athlete_hash IS NULL))
		THEN t.captain_user_id
		ELSE NULL
	END AS captain_user_id,
	CASE
		WHEN cap.id IS NOT NULL AND (?2 = 1 OR (cap.status != 'revoked' AND cap.strava_athlete_hash IS NULL))
		THEN cap.display_name
		ELSE NULL
	END AS captain_display_name,
	COUNT(
		CASE
			WHEN u.id IS NOT NULL AND (?2 = 1 OR (u.status != 'revoked' AND u.strava_athlete_hash IS NULL))
			THEN 1
			ELSE NULL
		END
	) AS member_count
FROM teams t
LEFT JOIN users cap ON cap.id = t.captain_user_id
LEFT JOIN event_participants ep ON ep.event_id = t.event_id AND ep.team_id = t.id
LEFT JOIN users u ON u.id = ep.user_id
WHERE t.event_id = ?1
GROUP BY t.id
ORDER BY t.id ASC
`;

const DETAIL_SUMMARY_STATS_SQL = `
SELECT
	ROUND(COALESCE(SUM(ROUND(ues.points_km, 3)), 0), 3) AS total_km_event,
	COALESCE(SUM(ues.valid_activities), 0) AS valid_activities_count
FROM user_event_stats ues
JOIN users u ON u.id = ues.user_id
WHERE ues.event_id = ?1
	AND ues.blocked = 0
	AND (?2 = 1 OR NOT EXISTS (
		SELECT 1
		FROM user_blocks ub
		WHERE ub.user_id = ues.user_id
			AND ub.status = 'active'
			AND (ub.event_id = ues.event_id OR ub.event_id IS NULL)
			AND (ub.expires_at IS NULL OR ub.expires_at > ?3)
	))
	AND (?2 = 1 OR (u.status != 'revoked' AND u.strava_athlete_hash IS NULL))
`;

function currentUser(c: Context<AppEnvConfig>): AuthUser {
	const user = c.get("user");
	if (!user) {
		throw new AppError("UNAUTHENTICATED", 401, "Authentication required");
	}
	return user;
}

function parseStoredRules(rawRulesJson: string): Rules {
	try {
		return parseRules(rawRulesJson);
	} catch {
		throw new AppError("INTERNAL", 500, "Event response projection failed");
	}
}

function extractEnabledSports(rules: Rules): string[] {
	const sports: string[] = [];
	for (const group of Object.values(rules.sports)) {
		if (group.enabled) {
			sports.push(...group.sport_types);
		}
	}
	return sports;
}

function normalizeTotalKm(value: number): number {
	const rounded = Math.round((value + Number.EPSILON) * 1000) / 1000;
	return Math.max(0, rounded);
}

function respondProjectedJson<T>(
	c: Context<AppEnvConfig>,
	schema: z.ZodType<T>,
	payload: unknown,
) {
	const parsed = schema.safeParse(payload);
	if (!parsed.success) {
		throw new AppError("INTERNAL", 500, "Event response projection failed");
	}
	c.header("Cache-Control", "private, no-store");
	return c.json(parsed.data);
}

async function readBoundedText(
	c: Context<AppEnvConfig>,
	maxBytes: number,
): Promise<string> {
	const rawContentLength = c.req.header("content-length");
	if (rawContentLength !== undefined) {
		const contentLength = Number(rawContentLength);
		if (Number.isFinite(contentLength) && contentLength > maxBytes) {
			throw new AppError(
				"VALIDATION_ERROR",
				400,
				`Request body exceeds ${maxBytes} bytes`,
			);
		}
		if (contentLength === 0) {
			return "";
		}
	}

	const stream = c.req.raw.body;
	if (!stream) {
		return "";
	}

	const reader = stream.getReader();
	const chunks: Uint8Array[] = [];
	let totalBytes = 0;

	try {
		while (true) {
			const { done, value } = await reader.read();
			if (done) {
				break;
			}
			totalBytes += value.byteLength;
			if (totalBytes > maxBytes) {
				await reader.cancel();
				throw new AppError(
					"VALIDATION_ERROR",
					400,
					`Request body exceeds ${maxBytes} bytes`,
				);
			}
			chunks.push(value);
		}
	} finally {
		reader.releaseLock();
	}

	if (totalBytes === 0) {
		return "";
	}
	const merged = new Uint8Array(totalBytes);
	let offset = 0;
	for (const chunk of chunks) {
		merged.set(chunk, offset);
		offset += chunk.byteLength;
	}
	return new TextDecoder().decode(merged);
}

async function parseJoinRequestBody(
	c: Context<AppEnvConfig>,
): Promise<JoinEventRequest> {
	const rawText = await readBoundedText(c, MAX_EVENT_BODY_BYTES);
	if (rawText.trim().length === 0) {
		return {};
	}

	let rawJson: unknown;
	try {
		rawJson = JSON.parse(rawText);
	} catch {
		throw new AppError("VALIDATION_ERROR", 400, "Malformed JSON request body");
	}

	const parsed = joinEventSchema.safeParse(rawJson);
	if (!parsed.success) {
		throw new AppError(
			"VALIDATION_ERROR",
			400,
			formatZodErrorMessage(parsed.error),
		);
	}
	return parsed.data;
}

async function parseChangeTeamRequestBody(
	c: Context<AppEnvConfig>,
): Promise<ChangeTeamRequest> {
	const rawText = await readBoundedText(c, MAX_EVENT_BODY_BYTES);
	if (rawText.trim().length === 0) {
		throw new AppError("VALIDATION_ERROR", 400, "JSON request body required");
	}

	let rawJson: unknown;
	try {
		rawJson = JSON.parse(rawText);
	} catch {
		throw new AppError("VALIDATION_ERROR", 400, "Malformed JSON request body");
	}

	const parsed = changeTeamSchema.safeParse(rawJson);
	if (!parsed.success) {
		throw new AppError(
			"VALIDATION_ERROR",
			400,
			formatZodErrorMessage(parsed.error),
		);
	}
	return parsed.data;
}

const noStoreHeader: MiddlewareHandler<AppEnvConfig> = async (c, next) => {
	c.header("Cache-Control", "private, no-store");
	await next();
};

const eventGuard = [noStoreHeader, requireAuth, requireConsent] as const;

function isUniqueConstraintError(err: unknown): boolean {
	return err instanceof Error && /UNIQUE constraint failed/i.test(err.message);
}

export function createEventsRoutes(options: EventsRouteOptions = {}) {
	const routes = new Hono<AppEnvConfig>();
	const nowFn = options.now ?? (() => Math.floor(Date.now() / 1000));

	routes.get("/", ...eventGuard, async (c) => {
		const user = currentUser(c);
		const isAdmin = user.role === "admin" ? 1 : 0;

		const { results } = await c.env.DB.prepare(LIST_EVENTS_SQL)
			.bind(user.id, isAdmin)
			.all<EventListDbRow>();

		const events: EventSummary[] = results.map((row) => {
			const rules = parseStoredRules(row.rules_json);
			return {
				slug: row.slug,
				name: row.name,
				category: row.category,
				status: row.status,
				start_at: row.start_at,
				end_at: row.end_at,
				registration_open_at: row.registration_open_at,
				grace_hours: row.grace_hours,
				timezone: row.timezone,
				has_teams: Boolean(row.has_teams),
				team_lock_at: row.team_lock_at,
				participant_count: Number(row.participant_count ?? 0),
				joined: Boolean(row.joined),
				my_team_id: row.my_team_id ?? null,
				featured: Boolean(row.featured),
				sports: extractEnabledSports(rules),
				cover_version: row.cover_version,
			};
		});

		const body: EventsListResponse = { events };
		return respondProjectedJson(c, eventsListResponseSchema, body);
	});

	routes.get("/:slug", ...eventGuard, async (c) => {
		const user = currentUser(c);
		const db = c.env.DB;
		const now = nowFn();
		const event = await loadVisibleEvent(db, c.req.param("slug"), user);
		const rules = parseStoredRules(event.rules_json);
		const isFinalized = event.status === "finalized" ? 1 : 0;

		const [partRes, teamsRes, summaryRes] = await db.batch([
			db.prepare(DETAIL_PARTICIPATION_SQL).bind(event.id, user.id, isFinalized),
			db.prepare(DETAIL_TEAMS_SQL).bind(event.id, isFinalized),
			db.prepare(DETAIL_SUMMARY_STATS_SQL).bind(event.id, isFinalized, now),
		]);

		const partRow = (partRes?.results[0] ??
			null) as ViewerParticipationDbRow | null;
		const rawTeams = (teamsRes?.results ?? []) as EventTeamDbRow[];
		const summaryRow = (summaryRes?.results[0] ??
			null) as EventSummaryStatsDbRow | null;

		const teams =
			event.has_teams === 1
				? rawTeams.map((t) => ({
						id: t.id,
						name: t.name,
						captain_user_id: t.captain_user_id ?? null,
						captain_display_name: t.captain_display_name ?? null,
						member_count: Number(t.member_count ?? 0),
					}))
				: [];

		const detail: EventDetail = {
			slug: event.slug,
			name: event.name,
			description: event.description ?? null,
			category: event.category,
			status: event.status,
			start_at: event.start_at,
			end_at: event.end_at,
			registration_open_at: event.registration_open_at,
			grace_hours: event.grace_hours,
			timezone: event.timezone,
			has_teams: Boolean(event.has_teams),
			team_lock_at: event.team_lock_at,
			participant_count: Number(partRow?.participant_count ?? 0),
			joined: Boolean(partRow?.joined),
			my_team_id: partRow?.my_team_id ?? null,
			featured: Boolean(event.featured),
			sports: extractEnabledSports(rules),
			cover_version: await loadCoverVersion(db, event.id),
			teams,
			rules_readable: rulesReadable(rules),
			rules_summary: buildRulesSummary(rules),
			total_km_event: normalizeTotalKm(Number(summaryRow?.total_km_event ?? 0)),
			valid_activities_count: Number(summaryRow?.valid_activities_count ?? 0),
			leaderboard_visibility: rules.leaderboard.visibility,
		};

		return respondProjectedJson(c, eventDetailSchema, detail);
	});

	routes.get("/:slug/cover", requireAuth, requireConsent, async (c) => {
		const event = await loadVisibleEvent(
			c.env.DB,
			c.req.param("slug"),
			currentUser(c),
		);
		// URL kèm `?v=` đổi theo từng lần tải ảnh nên trình duyệt được giữ lâu
		return coverResponse(c.env.DB, event.id, "private, max-age=86400");
	});

	routes.get("/:slug/stats", ...eventGuard, async (c) => {
		const db = c.env.DB;
		const event = await loadVisibleEvent(
			db,
			c.req.param("slug"),
			currentUser(c),
		);
		return c.json(await computeEventStatsFromD1(db, event, nowFn()));
	});

	routes.post("/:slug/join", ...eventGuard, async (c) => {
		const user = currentUser(c);
		const db = c.env.DB;
		const now = nowFn();
		const body = await parseJoinRequestBody(c);
		const teamId = body.team_id;

		const event = await loadVisibleEvent(db, c.req.param("slug"), user);

		const activeBlock = await findActiveUserBlock(db, user.id, event.id, now);
		if (activeBlock !== null) {
			throw new AppError(
				"BLOCKED",
				403,
				"You are blocked from joining this event",
			);
		}

		if (
			event.published !== 1 ||
			event.blocked_at !== null ||
			(event.status !== "upcoming" && event.status !== "running") ||
			(event.registration_open_at !== null &&
				now < event.registration_open_at) ||
			now > event.end_at
		) {
			throw new AppError(
				"EVENT_NOT_JOINABLE",
				409,
				"Event is not open for registration",
			);
		}

		const existingParticipant = await db
			.prepare(
				"SELECT user_id FROM event_participants WHERE event_id = ?1 AND user_id = ?2",
			)
			.bind(event.id, user.id)
			.first<{ user_id: number }>();
		if (existingParticipant !== null) {
			throw new AppError("ALREADY_JOINED", 409, "Already joined this event");
		}

		if (teamId !== undefined) {
			if (event.has_teams === 0) {
				throw new AppError("VALIDATION_ERROR", 400, "Event does not use teams");
			}
			if (event.team_lock_at !== null && now >= event.team_lock_at) {
				throw new AppError("TEAM_LOCKED", 409, "Team selection is locked");
			}
			const teamRow = await db
				.prepare("SELECT id FROM teams WHERE id = ?1 AND event_id = ?2")
				.bind(teamId, event.id)
				.first<{ id: number }>();
			if (teamRow === null) {
				throw new AppError(
					"VALIDATION_ERROR",
					400,
					"team_id does not belong to this event",
				);
			}
		}

		try {
			await db.batch([
				db
					.prepare(
						"INSERT INTO event_participants (event_id, user_id, team_id, joined_at) VALUES (?1, ?2, ?3, ?4)",
					)
					.bind(event.id, user.id, teamId ?? null, now),
				prepareEnqueueBackfill(db, user.id, now),
			]);
		} catch (err) {
			if (isUniqueConstraintError(err)) {
				throw new AppError("ALREADY_JOINED", 409, "Already joined this event");
			}
			throw err;
		}

		const evalRes = await evaluateUser(db, event.id, user.id, now);

		let execCtx: { waitUntil(promise: Promise<unknown>): void } | undefined;
		try {
			execCtx = c.executionCtx;
		} catch {
			execCtx = undefined;
		}
		if (execCtx) {
			execCtx.waitUntil(
				runUserBackfill(user.id, c.env, {
					stravaFetch: options.stravaFetch,
					now: () => now,
				}).catch(() => {}),
			);
		}

		if (evalRes.rowsWritten > 0) {
			await options.onLeaderboardChanged?.(c.env, [event.id], user.id);
		}

		return respondProjectedJson(c, joinEventResponseSchema, {
			joined: true,
			event: event.slug,
			team_id: teamId ?? null,
			joined_at: now,
		});
	});

	routes.post("/:slug/leave", ...eventGuard, async (c) => {
		const user = currentUser(c);
		const db = c.env.DB;
		const now = nowFn();
		const event = await loadVisibleEvent(db, c.req.param("slug"), user);

		const activeBlock = await findActiveUserBlock(db, user.id, event.id, now);
		if (activeBlock !== null) {
			throw new AppError(
				"BLOCKED",
				403,
				"You are blocked from leaving this event",
			);
		}

		if (
			event.published !== 1 ||
			event.blocked_at !== null ||
			event.status !== "upcoming" ||
			now >= event.start_at
		) {
			throw new AppError(
				"LEAVE_NOT_ALLOWED",
				409,
				"Cannot leave event after it has started",
			);
		}

		const deleteRes = await db
			.prepare(
				"DELETE FROM event_participants WHERE event_id = ?1 AND user_id = ?2",
			)
			.bind(event.id, user.id)
			.run();
		if ((deleteRes.meta.changes ?? 0) === 0) {
			throw new AppError("NOT_FOUND", 404, "Not participating in this event");
		}

		const evalRes = await evaluateUser(db, event.id, user.id, now);
		if (evalRes.skipped === null) {
			await options.onLeaderboardChanged?.(c.env, [event.id], user.id);
		}

		return respondProjectedJson(c, leaveEventResponseSchema, {
			joined: false,
			event: event.slug,
		});
	});

	routes.put("/:slug/team", ...eventGuard, async (c) => {
		const user = currentUser(c);
		const db = c.env.DB;
		const now = nowFn();
		const body = await parseChangeTeamRequestBody(c);
		const event = await loadVisibleEvent(db, c.req.param("slug"), user);

		const activeBlock = await findActiveUserBlock(db, user.id, event.id, now);
		if (activeBlock !== null) {
			throw new AppError(
				"BLOCKED",
				403,
				"You are blocked from changing teams in this event",
			);
		}

		if (event.has_teams !== 1) {
			throw new AppError("VALIDATION_ERROR", 400, "Event does not use teams");
		}

		if (
			event.published !== 1 ||
			event.blocked_at !== null ||
			(event.status !== "upcoming" && event.status !== "running") ||
			(event.team_lock_at !== null && now >= event.team_lock_at)
		) {
			throw new AppError("TEAM_LOCKED", 409, "Team selection is locked");
		}

		const [participantRes, teamRes] = await db.batch([
			db
				.prepare(
					"SELECT team_id FROM event_participants WHERE event_id = ?1 AND user_id = ?2",
				)
				.bind(event.id, user.id),
			db
				.prepare("SELECT id FROM teams WHERE id = ?1 AND event_id = ?2")
				.bind(body.team_id, event.id),
		]);

		const currentParticipant = (participantRes?.results[0] ?? null) as {
			team_id: number | null;
		} | null;
		if (currentParticipant === null) {
			throw new AppError("NOT_FOUND", 404, "Not participating in this event");
		}
		if ((teamRes?.results.length ?? 0) === 0) {
			throw new AppError(
				"VALIDATION_ERROR",
				400,
				"team_id does not belong to this event",
			);
		}

		if (currentParticipant.team_id !== body.team_id) {
			const updateRes = await db
				.prepare(
					"UPDATE event_participants SET team_id = ?1 WHERE event_id = ?2 AND user_id = ?3",
				)
				.bind(body.team_id, event.id, user.id)
				.run();
			if ((updateRes.meta.changes ?? 0) === 0) {
				throw new AppError("NOT_FOUND", 404, "Not participating in this event");
			}

			const evalRes = await evaluateUser(db, event.id, user.id, now);
			if (evalRes.skipped === null) {
				await options.onLeaderboardChanged?.(c.env, [event.id], user.id);
			}
		}

		return respondProjectedJson(c, changeTeamResponseSchema, {
			joined: true,
			event: event.slug,
			team_id: body.team_id,
		});
	});

	return routes;
}
