import {
	type AdminBoardRow,
	type AdminTeamRow,
	adminBoardRowSchema,
	adminTeamRowSchema,
	boardsPutSchema,
} from "@shared/admin";
import { AppError } from "@shared/errors";
import { EVENT_SLUG_MAX_LEN, slugifyEventName } from "@shared/slug";
import { type Context, Hono, type MiddlewareHandler } from "hono";
import { z } from "zod";
import { type AuthUser, requireAdmin, requireAuth } from "../../auth/session";
import type { Env } from "../../env";
import type { AppEnvConfig } from "../../middleware/common";
import { validateRequest } from "../../middleware/validate";
import { loadAdminEvent, parsePositiveIntId } from "../../services/admin-event";
import { prepareAuditInsert } from "../../services/audit";
import { roundKm } from "../../services/leaderboard";
import { notifyLeaderboard } from "../../services/notify-leaderboard";
import { reevaluateEvent } from "../../services/reevaluate-event";
import type { AdminRouteOptions } from "./index";

export const boardsPutResponseSchema = z
	.object({
		has_teams: z.boolean(),
		boards: z.array(adminBoardRowSchema),
		teams: z.array(adminTeamRowSchema),
	})
	.strict();
export type BoardsPutResponse = z.infer<typeof boardsPutResponseSchema>;

interface RawAdminBoardDbRow {
	id: number;
	slug: string;
	name: string;
	format: "individual" | "team" | "open";
	sex_filter: "all" | "M" | "F";
	goal_km: number | null;
	goal_days: number | null;
	sort_order: number;
}

interface RawAdminTeamDbRow {
	id: number;
	name: string;
	captain_user_id: number | null;
	captain_display_name: string | null;
	member_count: number;
}

interface ParticipantBreakdownRow {
	total_count: number | null;
	male_count: number | null;
	female_count: number | null;
	team_count: number | null;
}

interface TeamMemberCountRow {
	team_id: number;
	cnt: number;
}

const SELECT_EVENT_BOARDS_SQL = `
SELECT
	id,
	slug,
	name,
	format,
	sex_filter,
	goal_km,
	goal_days,
	sort_order
FROM event_boards
WHERE event_id = ?1
ORDER BY sort_order ASC, id ASC
`;

const SELECT_ADMIN_TEAMS_SQL = `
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

const SELECT_PARTICIPANT_BREAKDOWN_SQL = `
SELECT
	COUNT(*) AS total_count,
	COALESCE(SUM(CASE WHEN u.sex = 'M' THEN 1 ELSE 0 END), 0) AS male_count,
	COALESCE(SUM(CASE WHEN u.sex = 'F' THEN 1 ELSE 0 END), 0) AS female_count,
	COALESCE(SUM(CASE WHEN ep.team_id IS NOT NULL THEN 1 ELSE 0 END), 0) AS team_count
FROM event_participants ep
JOIN users u ON u.id = ep.user_id
WHERE ep.event_id = ?1
	AND (?2 = 1 OR (u.status != 'revoked' AND u.strava_athlete_hash IS NULL))
`;

const adminNoStoreHeader: MiddlewareHandler<AppEnvConfig> = async (c, next) => {
	c.header("Cache-Control", "private, no-store");
	await next();
};

function currentAdmin(c: Context<AppEnvConfig>): AuthUser {
	const user = c.get("user");
	if (!user) {
		throw new AppError("UNAUTHENTICATED", 401, "Authentication required");
	}
	return user;
}

function inferBoardParticipants(
	board: Pick<RawAdminBoardDbRow, "format" | "sex_filter">,
	breakdown: ParticipantBreakdownRow | null,
): number {
	const total = Number(breakdown?.total_count ?? 0);
	const male = Number(breakdown?.male_count ?? 0);
	const female = Number(breakdown?.female_count ?? 0);
	const team = Number(breakdown?.team_count ?? 0);

	if (board.format === "team") {
		return team;
	}
	if (board.sex_filter === "M") {
		return male;
	}
	if (board.sex_filter === "F") {
		return female;
	}
	return total;
}

export async function loadAdminEventBoardsAndTeams(
	db: D1Database,
	eventId: number,
	isFinalized: 0 | 1,
): Promise<{
	boards: AdminBoardRow[];
	teams: AdminTeamRow[];
	participantCount: number;
}> {
	const [boardsRes, teamsRes, breakdownRes] = await db.batch([
		db.prepare(SELECT_EVENT_BOARDS_SQL).bind(eventId),
		db.prepare(SELECT_ADMIN_TEAMS_SQL).bind(eventId, isFinalized),
		db.prepare(SELECT_PARTICIPANT_BREAKDOWN_SQL).bind(eventId, isFinalized),
	]);

	const rawBoards = (boardsRes?.results ?? []) as RawAdminBoardDbRow[];
	const rawTeams = (teamsRes?.results ?? []) as RawAdminTeamDbRow[];
	const breakdown = (breakdownRes?.results[0] ??
		null) as ParticipantBreakdownRow | null;

	const boards: AdminBoardRow[] = rawBoards.map((row) =>
		adminBoardRowSchema.parse({
			id: Number(row.id),
			slug: row.slug,
			name: row.name,
			format: row.format,
			sex_filter: row.sex_filter,
			goal_km: row.goal_km === null ? null : roundKm(Number(row.goal_km)),
			goal_days: row.goal_days === null ? null : Number(row.goal_days),
			sort_order: Number(row.sort_order ?? 0),
			participant_count: inferBoardParticipants(row, breakdown),
		}),
	);

	const teams: AdminTeamRow[] = rawTeams.map((row) =>
		adminTeamRowSchema.parse({
			id: Number(row.id),
			name: row.name,
			captain_user_id: row.captain_user_id ?? null,
			captain_display_name: row.captain_display_name ?? null,
			member_count: Number(row.member_count ?? 0),
		}),
	);

	return {
		boards,
		teams,
		participantCount: Number(breakdown?.total_count ?? 0),
	};
}

export async function verifyCaptainUserIdsExist(
	db: D1Database,
	captainIds: readonly number[],
): Promise<void> {
	const uniqueIds = [...new Set(captainIds)];
	if (uniqueIds.length === 0) {
		return;
	}
	const chunkSize = 80;
	let foundCount = 0;
	for (let offset = 0; offset < uniqueIds.length; offset += chunkSize) {
		const chunk = uniqueIds.slice(offset, offset + chunkSize);
		const placeholders = chunk.map((_, idx) => `?${idx + 1}`).join(", ");
		const { results } = await db
			.prepare(`SELECT id FROM users WHERE id IN (${placeholders})`)
			.bind(...chunk)
			.all<{ id: number }>();
		foundCount += results.length;
	}

	if (foundCount !== uniqueIds.length) {
		throw new AppError(
			"VALIDATION_ERROR",
			400,
			"One or more captain_user_id values do not exist",
		);
	}
}

function allocateUniqueBoardSlug(
	rawName: string,
	usedSlugs: Set<string>,
): string {
	const base = slugifyEventName(rawName);
	if (!usedSlugs.has(base)) {
		usedSlugs.add(base);
		return base;
	}

	let suffix = 2;
	while (true) {
		const suffixPart = `-${suffix}`;
		const maxPrefixLen = EVENT_SLUG_MAX_LEN - suffixPart.length;
		const trimmedBase = base.slice(0, maxPrefixLen).replace(/-+$/g, "");
		const candidate = `${trimmedBase.length > 0 ? trimmedBase : "bang"}${suffixPart}`;
		if (!usedSlugs.has(candidate)) {
			usedSlugs.add(candidate);
			return candidate;
		}
		suffix += 1;
	}
}

async function notifyBoardsLeaderboard(
	env: Env,
	options: AdminRouteOptions,
	eventId: number,
): Promise<void> {
	if (options.onLeaderboardChanged) {
		await options.onLeaderboardChanged(env, [eventId]);
		return;
	}
	await notifyLeaderboard(env, [eventId], undefined, {
		logSink: options.logSink,
	});
}

/**
 * Router con xử lý `PUT /:id/boards` (mount trên `/api/admin/events`, T4.4, docs/16, BR-33..36).
 */
export function createAdminBoardsRoutes(
	options: AdminRouteOptions = {},
): Hono<AppEnvConfig> {
	const routes = new Hono<AppEnvConfig>();
	const nowFn = options.now ?? (() => Math.floor(Date.now() / 1000));

	routes.use("*", adminNoStoreHeader);
	routes.use("*", requireAuth);
	routes.use("*", requireAdmin);

	routes.put(
		"/:id/boards",
		validateRequest("json", boardsPutSchema),
		async (c) => {
			const user = currentAdmin(c);
			const db = c.env.DB;
			const now = nowFn();
			const eventId = parsePositiveIntId(c.req.param("id"), "id");
			const body = c.req.valid("json");

			const ev = await loadAdminEvent(db, eventId);
			if (ev.status === "finalized") {
				throw new AppError(
					"EVENT_FINALIZED",
					409,
					"Cannot modify boards of a finalized event",
				);
			}

			const captainIds = body.teams
				.map((t) => t.captain_user_id)
				.filter((id): id is number => typeof id === "number");
			await verifyCaptainUserIdsExist(db, captainIds);

			const usedSlugs = new Set<string>();
			for (const b of body.boards) {
				if (b.slug !== undefined) {
					usedSlugs.add(b.slug);
				}
			}

			const resolvedBoards = body.boards.map((b, idx) => ({
				slug:
					b.slug !== undefined
						? b.slug
						: allocateUniqueBoardSlug(b.name, usedSlugs),
				name: b.name,
				format: b.format,
				sex_filter: b.sex_filter,
				goal_km:
					b.goal_km === undefined || b.goal_km === null
						? null
						: roundKm(b.goal_km),
				goal_days:
					b.goal_days === undefined || b.goal_days === null
						? null
						: b.goal_days,
				sort_order: idx,
			}));

			const [oldBoardsRes, oldTeamsRes, breakdownRes, teamCountsRes] =
				await db.batch([
					db.prepare(SELECT_EVENT_BOARDS_SQL).bind(ev.id),
					db
						.prepare(
							"SELECT id, name, captain_user_id FROM teams WHERE event_id = ?1 ORDER BY id ASC",
						)
						.bind(ev.id),
					db.prepare(SELECT_PARTICIPANT_BREAKDOWN_SQL).bind(ev.id, 0),
					db
						.prepare(
							`SELECT team_id, COUNT(*) AS cnt
							 FROM event_participants
							 WHERE event_id = ?1 AND team_id IS NOT NULL
							 GROUP BY team_id`,
						)
						.bind(ev.id),
				]);

			const oldBoards = (oldBoardsRes?.results ?? []) as RawAdminBoardDbRow[];
			const oldTeams = (oldTeamsRes?.results ?? []) as Array<{
				id: number;
				name: string;
				captain_user_id: number | null;
			}>;
			const breakdown = (breakdownRes?.results[0] ??
				null) as ParticipantBreakdownRow | null;
			const teamCountRows = (teamCountsRes?.results ??
				[]) as TeamMemberCountRow[];

			const teamMemberCounts = new Map<number, number>();
			for (const row of teamCountRows) {
				teamMemberCounts.set(Number(row.team_id), Number(row.cnt));
			}

			const oldTeamsById = new Map(oldTeams.map((t) => [Number(t.id), t]));
			const claimedOldTeamIds = new Set<number>();
			const resolvedTeams: Array<{
				existingId: number | null;
				name: string;
				captain_user_id: number | null;
			}> = [];

			// Bước 1: giữ các đội khớp theo `id` tường minh
			const pendingTeamsByIndex = new Map<
				number,
				{
					existingId: number | null;
					name: string;
					captain_user_id: number | null;
				}
			>();
			for (let i = 0; i < body.teams.length; i++) {
				const t = body.teams[i];
				if (!t || t.id === undefined) continue;
				if (!oldTeamsById.has(t.id)) {
					throw new AppError(
						"VALIDATION_ERROR",
						400,
						`Team id ${t.id} does not belong to this event`,
					);
				}
				if (claimedOldTeamIds.has(t.id)) {
					throw new AppError(
						"VALIDATION_ERROR",
						400,
						`Duplicate team id ${t.id}`,
					);
				}
				claimedOldTeamIds.add(t.id);
				pendingTeamsByIndex.set(i, {
					existingId: t.id,
					name: t.name,
					captain_user_id: t.captain_user_id ?? null,
				});
			}

			// Bước 2: khớp theo `name` chuẩn hoá cho các đội không truyền `id`
			for (let i = 0; i < body.teams.length; i++) {
				const already = pendingTeamsByIndex.get(i);
				if (already) {
					resolvedTeams.push(already);
					continue;
				}
				const t = body.teams[i];
				if (!t) continue;
				const norm = t.name.normalize("NFC").toLocaleLowerCase("vi");
				const matchedOld = oldTeams.find(
					(old) =>
						!claimedOldTeamIds.has(Number(old.id)) &&
						old.name.normalize("NFC").toLocaleLowerCase("vi") === norm,
				);
				if (matchedOld) {
					const matchedId = Number(matchedOld.id);
					claimedOldTeamIds.add(matchedId);
					resolvedTeams.push({
						existingId: matchedId,
						name: t.name,
						captain_user_id: t.captain_user_id ?? null,
					});
				} else {
					resolvedTeams.push({
						existingId: null,
						name: t.name,
						captain_user_id: t.captain_user_id ?? null,
					});
				}
			}

			// BR-36: khi sự kiện đã bắt đầu, chặn xoá bảng/đội đang có VĐV hoặc đổi format/sex_filter của bảng đang có VĐV
			const eventHasStarted =
				(ev.published === 1 && now >= ev.start_at) ||
				(ev.status !== "draft" && ev.status !== "upcoming");

			const nextBoardsBySlug = new Map(
				resolvedBoards.map((b) => [b.slug, b] as const),
			);

			if (eventHasStarted) {
				for (const oldBoard of oldBoards) {
					const nextBoard = nextBoardsBySlug.get(oldBoard.slug);
					const hasParticipants =
						inferBoardParticipants(oldBoard, breakdown) > 0;
					if (!hasParticipants) {
						continue;
					}
					if (!nextBoard) {
						throw new AppError(
							"BOARD_HAS_PARTICIPANTS",
							409,
							`Cannot delete board '${oldBoard.name}' because it already has participants`,
						);
					}
					if (
						nextBoard.format !== oldBoard.format ||
						nextBoard.sex_filter !== oldBoard.sex_filter
					) {
						throw new AppError(
							"BOARD_HAS_PARTICIPANTS",
							409,
							`Cannot change format or sex_filter of board '${oldBoard.name}' after event has started`,
						);
					}
				}

				for (const oldTeam of oldTeams) {
					const oldId = Number(oldTeam.id);
					if (
						!claimedOldTeamIds.has(oldId) &&
						(teamMemberCounts.get(oldId) ?? 0) > 0
					) {
						throw new AppError(
							"BOARD_HAS_PARTICIPANTS",
							409,
							`Cannot delete team '${oldTeam.name}' because it already has members`,
						);
					}
				}
			}

			const nextHasTeams = resolvedTeams.length > 0 ? 1 : 0;
			const keptSlugs = resolvedBoards.map((b) => b.slug);
			const slugPlaceholders = keptSlugs
				.map((_, idx) => `?${idx + 2}`)
				.join(", ");

			const batchStmts: D1PreparedStatement[] = [
				db
					.prepare(
						`DELETE FROM event_boards
						 WHERE event_id = ?1 AND slug NOT IN (${slugPlaceholders})`,
					)
					.bind(ev.id, ...keptSlugs),
				db
					.prepare(
						"UPDATE event_boards SET name = '__tmp_bd_' || id WHERE event_id = ?1",
					)
					.bind(ev.id),
			];

			for (const b of resolvedBoards) {
				batchStmts.push(
					db
						.prepare(
							`INSERT INTO event_boards (
								event_id, slug, name, format, sex_filter, goal_km, goal_days, sort_order
							 ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
							 ON CONFLICT (event_id, slug) DO UPDATE SET
								name = excluded.name,
								format = excluded.format,
								sex_filter = excluded.sex_filter,
								goal_km = excluded.goal_km,
								goal_days = excluded.goal_days,
								sort_order = excluded.sort_order`,
						)
						.bind(
							ev.id,
							b.slug,
							b.name,
							b.format,
							b.sex_filter,
							b.goal_km,
							b.goal_days,
							b.sort_order,
						),
				);
			}

			const keptTeamIds = [...claimedOldTeamIds];
			if (keptTeamIds.length === 0) {
				batchStmts.push(
					db.prepare("DELETE FROM teams WHERE event_id = ?1").bind(ev.id),
				);
			} else {
				const teamIdPlaceholders = keptTeamIds
					.map((_, idx) => `?${idx + 2}`)
					.join(", ");
				batchStmts.push(
					db
						.prepare(
							`DELETE FROM teams
							 WHERE event_id = ?1 AND id NOT IN (${teamIdPlaceholders})`,
						)
						.bind(ev.id, ...keptTeamIds),
					db
						.prepare(
							"UPDATE teams SET name = '__tmp_tm_' || id WHERE event_id = ?1",
						)
						.bind(ev.id),
				);
			}

			for (const t of resolvedTeams) {
				if (t.existingId !== null) {
					batchStmts.push(
						db
							.prepare(
								"UPDATE teams SET name = ?1, captain_user_id = ?2 WHERE id = ?3 AND event_id = ?4",
							)
							.bind(t.name, t.captain_user_id, t.existingId, ev.id),
					);
				} else {
					batchStmts.push(
						db
							.prepare(
								"INSERT INTO teams (event_id, name, captain_user_id, created_at) VALUES (?1, ?2, ?3, ?4)",
							)
							.bind(ev.id, t.name, t.captain_user_id, now),
					);
				}
			}

			if (nextHasTeams !== ev.has_teams) {
				batchStmts.push(
					db
						.prepare("UPDATE events SET has_teams = ?1 WHERE id = ?2")
						.bind(nextHasTeams, ev.id),
				);
			}

			const oldBoardsBySlug = new Map(
				oldBoards.map((b) => [b.slug, b] as const),
			);
			const goalsChanged =
				oldBoards.length !== resolvedBoards.length ||
				resolvedBoards.some((b) => {
					const prev = oldBoardsBySlug.get(b.slug);
					if (!prev) return true;
					const prevGoalKm =
						prev.goal_km === null ? null : roundKm(Number(prev.goal_km));
					const prevGoalDays =
						prev.goal_days === null ? null : Number(prev.goal_days);
					return prevGoalKm !== b.goal_km || prevGoalDays !== b.goal_days;
				});
			const deletedTeamIds = oldTeams
				.map((t) => Number(t.id))
				.filter((id) => !claimedOldTeamIds.has(id));

			batchStmts.push(
				prepareAuditInsert(db, {
					eventId: ev.id,
					actor: { id: user.id, role: "admin" },
					action: "update_boards",
					targetType: "event",
					targetId: ev.id,
					reason: null,
					result: "updated",
					payload: {
						boards_before: oldBoards.map((b) => ({
							slug: b.slug,
							name: b.name,
							format: b.format,
							sex_filter: b.sex_filter,
							goal_km: b.goal_km === null ? null : roundKm(Number(b.goal_km)),
							goal_days: b.goal_days === null ? null : Number(b.goal_days),
						})),
						boards_after: resolvedBoards,
						teams_before: oldTeams.map((t) => t.name),
						teams_after: resolvedTeams.map((t) => t.name),
						has_teams: Boolean(nextHasTeams),
					},
					nowSec: now,
				}),
			);

			await db.batch(batchStmts);

			const hasParticipants = Number(breakdown?.total_count ?? 0) > 0;
			const shouldReevaluate =
				hasParticipants &&
				ev.blocked_at === null &&
				(goalsChanged ||
					nextHasTeams !== ev.has_teams ||
					deletedTeamIds.length > 0);

			if (shouldReevaluate) {
				await reevaluateEvent(c.env, ev.id, {
					nowSec: now,
					forceNotify: true,
					logSink: options.logSink,
				});
				if (options.onLeaderboardChanged) {
					await options.onLeaderboardChanged(c.env, [ev.id]);
				}
			} else {
				await notifyBoardsLeaderboard(c.env, options, ev.id);
			}

			const refreshed = await loadAdminEventBoardsAndTeams(db, ev.id, 0);
			const response = boardsPutResponseSchema.parse({
				has_teams: Boolean(nextHasTeams),
				boards: refreshed.boards,
				teams: refreshed.teams,
			});

			return c.json(response);
		},
	);

	return routes;
}
