import { AppError } from "@shared/errors";
import { type EventPreview, eventPreviewSchema } from "@shared/members";
import { rulesSchema } from "@shared/rules";
import { Hono } from "hono";
import type { AppEnvConfig } from "../middleware/common";
import { MAX_EVENT_SLUG_LENGTH } from "../services/event-access";
import { COVER_VERSION_COLUMN, coverResponse } from "../services/event-cover";

interface PreviewRow {
	id: number;
	slug: string;
	name: string;
	description: string | null;
	category: EventPreview["category"];
	status: EventPreview["status"];
	start_at: number;
	end_at: number;
	timezone: string;
	has_teams: number;
	rules_json: string;
	participant_count: number;
	cover_version: number | null;
}

function enabledSports(rulesJson: string): string[] {
	try {
		const parsed = rulesSchema.safeParse(JSON.parse(rulesJson));
		if (!parsed.success) return [];
		return Object.values(parsed.data.sports)
			.filter((group) => group.enabled)
			.flatMap((group) => group.sport_types);
	} catch {
		return [];
	}
}

/** `/api/public/*`: không cần đăng nhập, chỉ siêu dữ liệu sự kiện đang công khai (BR-37, docs/24 §5.1). */
export function createPublicRoutes() {
	const routes = new Hono<AppEnvConfig>();

	routes.get("/events/:slug/preview", async (c) => {
		c.header("Cache-Control", "private, no-store");
		const slug = c.req.param("slug");
		if (slug.length > MAX_EVENT_SLUG_LENGTH) {
			throw new AppError("NOT_FOUND", 404, "Event not found");
		}
		const row = await c.env.DB.prepare(
			`SELECT e.id, e.slug, e.name, e.description, e.category, e.status,
				e.start_at, e.end_at, e.timezone, e.has_teams, e.rules_json,
				${COVER_VERSION_COLUMN},
				(SELECT COUNT(*) FROM event_participants ep
				 JOIN users u ON u.id = ep.user_id
				 WHERE ep.event_id = e.id
				   AND (e.status = 'finalized' OR (u.status != 'revoked' AND u.strava_athlete_hash IS NULL))
				) AS participant_count
			 FROM events e
			 WHERE e.slug = ?1 AND e.published = 1 AND e.blocked_at IS NULL AND e.status != 'draft'`,
		)
			.bind(slug)
			.first<PreviewRow>();
		if (!row) {
			throw new AppError("NOT_FOUND", 404, "Event not found");
		}

		const teams =
			row.has_teams === 1
				? (
						await c.env.DB.prepare(
							"SELECT name FROM teams WHERE event_id = ?1 ORDER BY id",
						)
							.bind(row.id)
							.all<{ name: string }>()
					).results.map((t) => t.name)
				: [];

		return c.json(
			eventPreviewSchema.parse({
				slug: row.slug,
				name: row.name,
				description: row.description,
				category: row.category,
				status: row.status,
				start_at: row.start_at,
				end_at: row.end_at,
				timezone: row.timezone,
				has_teams: row.has_teams === 1,
				team_names: teams,
				sports: enabledSports(row.rules_json),
				participant_count: Number(row.participant_count ?? 0),
				cover_version: row.cover_version,
			}),
		);
	});

	routes.get("/events/:slug/cover", async (c) => {
		const slug = c.req.param("slug");
		const row =
			slug.length > MAX_EVENT_SLUG_LENGTH
				? null
				: await c.env.DB.prepare(
						"SELECT id FROM events WHERE slug = ?1 AND published = 1 AND blocked_at IS NULL AND status != 'draft'",
					)
						.bind(slug)
						.first<{ id: number }>();
		if (!row) {
			throw new AppError("NOT_FOUND", 404, "Event not found");
		}
		return coverResponse(c.env.DB, row.id, "public, max-age=300");
	});

	return routes;
}
