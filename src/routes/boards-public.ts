import { AppError } from "@shared/errors";
import {
	type EventBoardsResponse,
	eventBoardsResponseSchema,
	type PublicEventBoard,
} from "@shared/leaderboard";
import { parseRules, type Rules } from "@shared/rules";
import { type Context, Hono, type MiddlewareHandler } from "hono";
import { type AuthUser, requireAuth } from "../auth/session";
import type { AppEnvConfig } from "../middleware/common";
import { requireConsent } from "../middleware/consent";
import { loadVisibleEvent } from "../services/event-access";
import {
	resolveEffectiveBoards,
	roundKm,
	SNAPSHOT_BOARDS_SQL,
	type SnapshotBoardEntry,
} from "../services/leaderboard";

export interface BoardsPublicRouteOptions {
	readonly now?: () => number;
}

interface ParticipantBreakdownRow {
	total_count: number | null;
	male_count: number | null;
	female_count: number | null;
	team_count: number | null;
}

const PARTICIPANT_BREAKDOWN_SQL = `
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

const noStoreHeader: MiddlewareHandler<AppEnvConfig> = async (c, next) => {
	c.header("Cache-Control", "private, no-store");
	await next();
};

const boardsGuard = [noStoreHeader, requireAuth, requireConsent] as const;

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
		throw new AppError("INTERNAL", 500, "Event boards projection failed");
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

function resolveEffectiveGoalKm(
	board: SnapshotBoardEntry,
	rules: Rules,
): number {
	if (board.goal_km !== null) {
		return roundKm(board.goal_km);
	}
	const sexKm =
		board.sex_filter === "M"
			? rules.finish.min_km.M
			: board.sex_filter === "F"
				? rules.finish.min_km.F
				: undefined;
	return roundKm(sexKm ?? rules.finish.min_km.default);
}

function inferBoardParticipantCount(
	board: SnapshotBoardEntry,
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

/**
 * Router công khai cho bảng thi đấu sự kiện (`T4.4`, mount tại `/api/events`):
 * - `GET /:slug/boards`
 */
export function createBoardsPublicRoutes(
	_options: BoardsPublicRouteOptions = {},
): Hono<AppEnvConfig> {
	const routes = new Hono<AppEnvConfig>();

	routes.get("/:slug/boards", ...boardsGuard, async (c) => {
		const user = currentUser(c);
		const db = c.env.DB;
		const event = await loadVisibleEvent(db, c.req.param("slug"), user);
		const rules = parseStoredRules(event.rules_json);
		const isFinalized = event.status === "finalized" ? 1 : 0;

		const [boardsRes, breakdownRes] = await db.batch([
			db.prepare(SNAPSHOT_BOARDS_SQL).bind(event.id),
			db.prepare(PARTICIPANT_BREAKDOWN_SQL).bind(event.id, isFinalized),
		]);

		const rawBoards = (boardsRes?.results ?? []) as Array<{
			id: number;
			slug: string;
			name: string;
			format: "individual" | "team" | "open";
			sex_filter: "all" | "M" | "F";
			goal_km: number | null;
			goal_days: number | null;
			sort_order: number;
		}>;

		const normalizedBoards: SnapshotBoardEntry[] = rawBoards.map((row) => ({
			id: Number(row.id),
			slug: row.slug,
			name: row.name,
			format: row.format,
			sex_filter: row.sex_filter,
			goal_km: row.goal_km === null ? null : roundKm(Number(row.goal_km)),
			goal_days: row.goal_days === null ? null : Number(row.goal_days),
			sort_order: Number(row.sort_order ?? 0),
		}));

		const breakdown = (breakdownRes?.results[0] ??
			null) as ParticipantBreakdownRow | null;
		const effectiveBoards = resolveEffectiveBoards(normalizedBoards);

		const publicBoards: PublicEventBoard[] = effectiveBoards.map((board) => ({
			id: board.id,
			slug: board.slug,
			name: board.name,
			format: board.format,
			sex_filter: board.sex_filter,
			goal_km: resolveEffectiveGoalKm(board, rules),
			goal_days: board.goal_days ?? rules.finish.min_days,
			is_goal_overridden: board.goal_km !== null || board.goal_days !== null,
			sort_order: board.sort_order,
			participant_count: inferBoardParticipantCount(board, breakdown),
		}));

		const payload: EventBoardsResponse = eventBoardsResponseSchema.parse({
			event: event.slug,
			sports: extractEnabledSports(rules),
			boards: publicBoards,
		});

		c.header("Cache-Control", "private, no-store");
		return c.json(payload);
	});

	return routes;
}
