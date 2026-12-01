import { AppError } from "@shared/errors";
import {
	CONSENT_VERSION,
	type MeResponse,
	meResponseSchema,
	patchMeSchema,
} from "@shared/me";
import { type Context, Hono } from "hono";
import { hasActivityReadScope } from "../auth/oauth";
import { requireAuth } from "../auth/session";
import type { AppEnvConfig } from "../middleware/common";
import { validateRequest } from "../middleware/validate";

interface MeRow {
	id: number;
	display_name: string;
	avatar_url: string | null;
	sex: "M" | "F" | null;
	role: "member" | "admin";
	consent_at: number | null;
	consent_version: number | null;
	scope: string | null;
}

/** Chỉ đọc đúng các cột của hợp đồng (projection ở server, rule 07) + scope để suy `scope_ok`. */
async function loadMe(db: D1Database, userId: number): Promise<MeResponse> {
	const row = await db
		.prepare(
			`SELECT u.id, u.display_name, u.avatar_url, u.sex, u.role, u.consent_at, u.consent_version, t.scope
			 FROM users u
			 LEFT JOIN strava_tokens t ON t.user_id = u.id
			 WHERE u.id = ?`,
		)
		.bind(userId)
		.first<MeRow>();
	if (!row) {
		throw new AppError("UNAUTHENTICATED", 401, "Authentication required");
	}
	// Parse qua schema strict: trường nào ngoài hợp đồng lọt vào sẽ lỗi ngay ở đây.
	// Lệch schema là lỗi SERVER → 500 INTERNAL (không để handler chung biến ZodError thành 400 kèm tên trường).
	const parsed = meResponseSchema.safeParse({
		id: row.id,
		display_name: row.display_name,
		avatar_url: row.avatar_url,
		sex: row.sex,
		role: row.role,
		// Đồng ý bản consent cũ coi như chưa đồng ý → giao diện tự hỏi lại bản mới
		consent_at: row.consent_version === CONSENT_VERSION ? row.consent_at : null,
		scope_ok: row.scope !== null && hasActivityReadScope(row.scope),
	});
	if (!parsed.success) {
		throw new AppError("INTERNAL", 500, "Profile data is inconsistent");
	}
	return parsed.data;
}

function currentUserId(c: Context<AppEnvConfig>): number {
	const user = c.get("user");
	if (!user) {
		throw new AppError("UNAUTHENTICATED", 401, "Authentication required");
	}
	return user.id;
}

function respondMe(c: Context<AppEnvConfig>, me: MeResponse) {
	// Dữ liệu cá nhân: không cho proxy/trình duyệt chia sẻ cache.
	c.header("Cache-Control", "private, no-store");
	return c.json(me);
}

export function createMeRoutes() {
	const routes = new Hono<AppEnvConfig>();
	routes.use("*", requireAuth);

	routes.get("/", async (c) =>
		respondMe(c, await loadMe(c.env.DB, currentUserId(c))),
	);

	/**
	 * Ghi nhận đồng ý bản consent hiện hành (kèm `consent_version` làm bằng chứng thoả thuận, Strava API Policy §7.4).
	 * Idempotent trong cùng phiên bản: lần sau giữ nguyên mốc đầu tiên; đồng ý bản mới thì ghi mốc mới.
	 */
	routes.post("/consent", async (c) => {
		const userId = currentUserId(c);
		await c.env.DB.prepare(
			`UPDATE users
			 SET consent_at = unixepoch(), consent_version = ?1, updated_at = unixepoch()
			 WHERE id = ?2 AND (consent_version IS NULL OR consent_version <> ?1)`,
		)
			.bind(CONSENT_VERSION, userId)
			.run();
		return respondMe(c, await loadMe(c.env.DB, userId));
	});

	routes.patch("/", validateRequest("json", patchMeSchema), async (c) => {
		const userId = currentUserId(c);
		const body = c.req.valid("json");

		// Một câu UPDATE nguyên tử (rule 03): `sex` chỉ đặt được khi đang NULL (docs/07);
		// nếu `sex` bị từ chối thì `display_name` gửi kèm cũng không đổi.
		const result = await c.env.DB.prepare(
			`UPDATE users
			 SET display_name = COALESCE(?1, display_name),
			     sex          = COALESCE(?2, sex),
			     updated_at   = unixepoch()
			 WHERE id = ?3 AND (?2 IS NULL OR sex IS NULL)`,
		)
			.bind(body.display_name ?? null, body.sex ?? null, userId)
			.run();
		if ((result.meta.changes ?? 0) === 0) {
			throw new AppError(
				"VALIDATION_ERROR",
				400,
				"sex: already provided by Strava and cannot be changed",
			);
		}
		return respondMe(c, await loadMe(c.env.DB, userId));
	});

	// Xoá tài khoản + deauthorize Strava: Sprint 4 (docs/07 §1, docs/17 T1.9).
	routes.delete("/", () => {
		throw new AppError(
			"NOT_IMPLEMENTED",
			501,
			"Account deletion is not available yet",
		);
	});

	return routes;
}
