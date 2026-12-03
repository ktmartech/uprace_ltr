import { AppError } from "@shared/errors";
import {
	type AdminParticipantRow,
	type AdminUserBlock,
	type AdminUserRow,
	adminParticipantsQuerySchema,
	adminParticipantsResponseSchema,
	adminUsersQuerySchema,
	adminUsersResponseSchema,
	MIN_ACTIVE_ADMINS,
	setUserRoleResponseSchema,
	setUserRoleSchema,
} from "@shared/members";
import { Hono } from "hono";
import { parseAdminAthleteIds } from "../../auth/oauth";
import { requireOwner } from "../../auth/owner";
import type { AuthUser } from "../../auth/session";
import type { AppEnvConfig } from "../../middleware/common";
import { validateWithReason } from "../../middleware/reason";
import { validateRequest } from "../../middleware/validate";
import { loadAdminEvent, parsePositiveIntId } from "../../services/admin-event";
import { prepareAuditInsert } from "../../services/audit";
import { disconnectUserSockets } from "../../services/notify-leaderboard";
import type { AdminRouteOptions } from "./index";

interface ParticipantDbRow {
	user_id: number;
	team_id: number | null;
	team_name: string | null;
	joined_at: number;
	display_name: string;
	avatar_url: string | null;
	sex: "M" | "F" | null;
	user_status: string;
	anonymized: number;
	points_km: number | null;
	valid_days: number | null;
	finished: number | null;
	override_count: number;
}

interface UserDbRow {
	id: number;
	strava_athlete_id: number;
	display_name: string;
	avatar_url: string | null;
	sex: "M" | "F" | null;
	role: "member" | "admin";
	status: string;
	created_at: number;
	event_count: number;
}

type UserBlockDbRow = Omit<AdminUserBlock, "liftable"> & {
	user_id: number;
	liftable: number;
};

function userStatus(
	row: UserDbRow,
	blocks: readonly AdminUserBlock[],
): AdminUserRow["status"] {
	if (row.strava_athlete_id < 0) return "left";
	if (blocks.length > 0 || row.status === "banned") return "blocked";
	if (row.status === "revoked") return "disconnected";
	return "normal";
}

function groupBlocks(
	rows: readonly UserBlockDbRow[],
): Map<number, AdminUserBlock[]> {
	const byUser = new Map<number, AdminUserBlock[]>();
	for (const { user_id, liftable, ...block } of rows) {
		const list = byUser.get(user_id) ?? [];
		list.push({ ...block, liftable: liftable === 1 });
		byUser.set(user_id, list);
	}
	return byUser;
}

function participantStatus(
	row: ParticipantDbRow & { blocks: readonly AdminUserBlock[] },
): AdminParticipantRow["status"] {
	if (row.anonymized === 1) return "left";
	if (row.blocks.length > 0) return "blocked";
	if (row.user_status === "revoked") return "disconnected";
	return "normal";
}

/** So khớp tên không phân biệt hoa thường, đúng với tiếng Việt (LIKE của SQLite chỉ xử lý ASCII). */
function nameMatches(name: string, q: string | undefined): boolean {
	if (!q) return true;
	const fold = (v: string) => v.normalize("NFC").toLocaleLowerCase("vi");
	return fold(name).includes(fold(q));
}

function currentAdmin(user: AuthUser | undefined): AuthUser {
	if (!user) {
		throw new AppError("UNAUTHENTICATED", 401, "Authentication required");
	}
	return user;
}

/**
 * Tab Thành viên, danh sách người dùng và phân quyền (docs/24 §4, §6, §12). `requireAuth` + `requireAdmin`
 * đã gắn ở router gốc `/api/admin`; bổ nhiệm/thu hồi thêm `requireOwner`.
 */
export function createAdminMembersRoutes(options: AdminRouteOptions = {}) {
	const routes = new Hono<AppEnvConfig>();
	const nowFn = options.now ?? (() => Math.floor(Date.now() / 1000));

	routes.get(
		"/events/:id/participants",
		validateRequest("query", adminParticipantsQuerySchema),
		async (c) => {
			const db = c.env.DB;
			const now = nowFn();
			const query = c.req.valid("query");
			const ev = await loadAdminEvent(
				db,
				parsePositiveIntId(c.req.param("id"), "id"),
			);

			const [partRes, teamRes, partBlockRes] = await db.batch([
				db
					.prepare(
						`SELECT ep.user_id, ep.team_id, t.name AS team_name, ep.joined_at,
							u.display_name, u.avatar_url, u.sex, u.status AS user_status,
							CASE WHEN u.strava_athlete_id < 0 THEN 1 ELSE 0 END AS anonymized,
							s.points_km, s.valid_days, s.finished,
							(SELECT COUNT(*) FROM activity_results ar
							 WHERE ar.event_id = ep.event_id AND ar.user_id = ep.user_id
							   AND ar.override_status IS NOT NULL) AS override_count
						 FROM event_participants ep
						 JOIN users u ON u.id = ep.user_id
						 LEFT JOIN teams t ON t.id = ep.team_id
						 LEFT JOIN user_event_stats s ON s.event_id = ep.event_id AND s.user_id = ep.user_id
						 WHERE ep.event_id = ?1
						 ORDER BY ep.joined_at DESC, ep.user_id DESC`,
					)
					.bind(ev.id),
				db
					.prepare(
						`SELECT t.id, t.name,
							(SELECT COUNT(*) FROM event_participants ep
							 WHERE ep.event_id = t.event_id AND ep.team_id = t.id) AS member_count
						 FROM teams t WHERE t.event_id = ?1 ORDER BY t.id`,
					)
					.bind(ev.id),
				db
					.prepare(
						`SELECT b.id, b.user_id, b.event_id, e.name AS event_name,
							b.reason_public, b.expires_at,
							COALESCE(e.status != 'finalized', 1) AS liftable
						 FROM user_blocks b
						 JOIN event_participants ep ON ep.user_id = b.user_id AND ep.event_id = ?1
						 LEFT JOIN events e ON e.id = b.event_id
						 WHERE b.status = 'active'
						   AND (b.event_id IS NULL OR b.event_id = ?1)
						   AND (b.expires_at IS NULL OR b.expires_at > ?2)
						 ORDER BY b.event_id IS NOT NULL, b.id`,
					)
					.bind(ev.id, now),
			]);

			const blocksByUser = groupBlocks(
				(partBlockRes?.results ?? []) as UserBlockDbRow[],
			);
			const all = ((partRes?.results ?? []) as ParticipantDbRow[]).map(
				(row) => ({ ...row, blocks: blocksByUser.get(row.user_id) ?? [] }),
			);
			const filtered = all.filter(
				(row) =>
					(query.team === undefined ||
						(query.team === "none"
							? row.team_id === null
							: row.team_id === query.team)) &&
					(query.status === undefined ||
						participantStatus(row) === query.status) &&
					nameMatches(row.display_name, query.q),
			);

			let start = 0;
			if (query.cursor) {
				const [joinedAt = 0, userId = 0] = query.cursor.split(":").map(Number);
				const index = filtered.findIndex(
					(r) =>
						r.joined_at < joinedAt ||
						(r.joined_at === joinedAt && r.user_id < userId),
				);
				start = index === -1 ? filtered.length : index;
			}
			const page = filtered.slice(start, start + query.limit);
			const last = page[page.length - 1];

			return c.json(
				adminParticipantsResponseSchema.parse({
					items: page.map((row) => ({
						user_id: row.user_id,
						display_name: row.display_name,
						avatar_url: row.avatar_url,
						sex: row.sex,
						team_id: row.team_id,
						team_name: row.team_name,
						joined_at: row.joined_at,
						points_km: Number(row.points_km ?? 0),
						valid_days: Number(row.valid_days ?? 0),
						finished: row.finished === 1,
						status: participantStatus(row),
						override_count: Number(row.override_count),
						blocks: row.blocks,
					})),
					next_cursor:
						last && start + page.length < filtered.length
							? `${last.joined_at}:${last.user_id}`
							: null,
					total: filtered.length,
					teams: teamRes?.results ?? [],
				}),
			);
		},
	);

	routes.get(
		"/users",
		validateRequest("query", adminUsersQuerySchema),
		async (c) => {
			const viewer = currentAdmin(c.get("user"));
			const query = c.req.valid("query");
			const owners = parseAdminAthleteIds(c.env.ADMIN_ATHLETE_IDS);
			const db = c.env.DB;
			const [userRes, blockRes] = await db.batch([
				db.prepare(
					`SELECT u.id, u.strava_athlete_id, u.display_name, u.avatar_url, u.sex,
						u.role, u.status, u.created_at,
						(SELECT COUNT(*) FROM event_participants ep WHERE ep.user_id = u.id) AS event_count
					 FROM users u`,
				),
				db
					.prepare(
						`SELECT b.id, b.user_id, b.event_id, e.name AS event_name,
							b.reason_public, b.expires_at,
							COALESCE(e.status != 'finalized', 1) AS liftable
						 FROM user_blocks b
						 LEFT JOIN events e ON e.id = b.event_id
						 WHERE b.status = 'active' AND (b.expires_at IS NULL OR b.expires_at > ?1)
						 ORDER BY b.event_id IS NOT NULL, b.id`,
					)
					.bind(nowFn()),
			]);

			const blocksByUser = groupBlocks(
				(blockRes?.results ?? []) as UserBlockDbRow[],
			);

			const rows = ((userRes?.results ?? []) as UserDbRow[])
				.map((row): AdminUserRow => {
					const blocks = blocksByUser.get(row.id) ?? [];
					return {
						user_id: row.id,
						display_name: row.display_name,
						avatar_url: row.avatar_url,
						sex: row.sex,
						role: row.role,
						is_owner: owners.has(row.strava_athlete_id),
						status: userStatus(row, blocks),
						joined_at: row.created_at,
						event_count: Number(row.event_count),
						blocks,
					};
				})
				.filter(
					(row) =>
						(query.role === undefined || row.role === query.role) &&
						(query.status === undefined || row.status === query.status) &&
						nameMatches(row.display_name, query.q),
				)
				.sort(
					(a, b) =>
						a.display_name.localeCompare(b.display_name, "vi") ||
						a.user_id - b.user_id,
				);

			const end = query.offset + query.limit;
			return c.json(
				adminUsersResponseSchema.parse({
					items: rows.slice(query.offset, end),
					next_offset: end < rows.length ? end : null,
					total: rows.length,
					viewer_is_owner: owners.has(viewer.strava_athlete_id),
				}),
			);
		},
	);

	routes.post(
		"/users/:id/role",
		requireOwner,
		validateWithReason("json", setUserRoleSchema),
		async (c) => {
			const actor = currentAdmin(c.get("user"));
			const db = c.env.DB;
			const now = nowFn();
			const targetId = parsePositiveIntId(c.req.param("id"), "id");
			const body = c.req.valid("json");

			const target = await db
				.prepare(
					"SELECT id, strava_athlete_id, role, status FROM users WHERE id = ?1",
				)
				.bind(targetId)
				.first<{
					id: number;
					strava_athlete_id: number;
					role: "member" | "admin";
					status: string;
				}>();
			if (!target || target.strava_athlete_id < 0) {
				throw new AppError("NOT_FOUND", 404, "User not found");
			}
			if (target.role === body.role) {
				throw new AppError("ROLE_UNCHANGED", 409, "User already has this role");
			}

			if (body.role === "admin") {
				if (target.status !== "active") {
					throw new AppError("NOT_FOUND", 404, "User is not active");
				}
				// BR-42: phải gỡ chặn trước. Chặn trong giải đã chốt không gỡ được (BR-15) nên không tính.
				const blocked = await db
					.prepare(
						`SELECT b.id FROM user_blocks b
						 LEFT JOIN events e ON e.id = b.event_id
						 WHERE b.user_id = ?1
						   AND b.status = 'active'
						   AND (b.expires_at IS NULL OR b.expires_at > ?2)
						   AND (b.event_id IS NULL OR e.status != 'finalized')
						 LIMIT 1`,
					)
					.bind(target.id, now)
					.first<{ id: number }>();
				if (blocked !== null) {
					throw new AppError(
						"TARGET_BLOCKED",
						409,
						"Lift all active blocks before granting the admin role",
					);
				}
			} else {
				const owners = parseAdminAthleteIds(c.env.ADMIN_ATHLETE_IDS);
				if (owners.has(target.strava_athlete_id)) {
					throw new AppError(
						"OWNER_PROTECTED",
						403,
						"System owners can only be changed in ADMIN_ATHLETE_IDS",
					);
				}
				const remaining = await db
					.prepare(
						`SELECT COUNT(*) AS cnt FROM users
						 WHERE role = 'admin' AND status = 'active' AND id != ?1`,
					)
					.bind(target.id)
					.first<{ cnt: number }>();
				if (Number(remaining?.cnt ?? 0) < MIN_ACTIVE_ADMINS) {
					throw new AppError(
						"LAST_ADMIN",
						409,
						`At least ${MIN_ACTIVE_ADMINS} active admins are required`,
					);
				}
			}

			await db.batch([
				db
					.prepare("UPDATE users SET role = ?1, updated_at = ?2 WHERE id = ?3")
					.bind(body.role, now, target.id),
				prepareAuditInsert(db, {
					eventId: null,
					actor: { id: actor.id, role: "admin" },
					action: body.role === "admin" ? "grant_admin" : "revoke_admin",
					targetType: "user",
					targetId: target.id,
					reason: body.reason,
					result: body.role,
					payload: { previous_role: target.role, role: body.role },
					nowSec: now,
				}),
			]);

			// WebSocket BXH gắn vai trò lúc kết nối → đóng để kết nối lại với vai trò mới.
			await disconnectUserSockets(c.env, target.id, {
				logSink: options.logSink,
			});

			return c.json(
				setUserRoleResponseSchema.parse({
					user_id: target.id,
					role: body.role,
				}),
			);
		},
	);

	return routes;
}
