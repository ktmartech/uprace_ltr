import { z } from "zod";
import { AppError, formatZodErrorMessage } from "./errors.ts";

export const userRoleCliInputSchema = z
	.object({
		athlete: z.preprocess((v) => {
			if (typeof v === "string" && /^[1-9]\d*$/.test(v.trim())) {
				return Number(v.trim());
			}
			return v;
		}, z
			.number({ error: "athlete must be a positive integer" })
			.int()
			.positive()
			.safe()),
		role: z.enum(["admin", "member"], {
			error: "role must be 'admin' or 'member'",
		}),
	})
	.strict();

export type UserRoleCliInput = z.infer<typeof userRoleCliInputSchema>;

function sqlStringLiteral(val: string): string {
	return `'${val.replace(/'/g, "''")}'`;
}

export function parseUserRoleCliArgs(flags: {
	readonly athlete?: string | boolean;
	readonly role?: string | boolean;
}): UserRoleCliInput {
	const parsed = userRoleCliInputSchema.safeParse({
		athlete: flags.athlete,
		role: flags.role,
	});
	if (!parsed.success) {
		throw new AppError(
			"VALIDATION_ERROR",
			400,
			`Usage: pnpm user:role -- --athlete <id> --role admin|member [--remote] (${formatZodErrorMessage(parsed.error)})`,
		);
	}
	return parsed.data;
}

/**
 * Sinh các câu lệnh SQL tham số đã escape an toàn để chạy trong 1 lượt `wrangler d1 execute`:
 * 1) Kiểm tra sự tồn tại của `users` theo `strava_athlete_id`
 * 2) Cập nhật `users.role`
 * 3) Ghi `audit_logs(action='grant_admin'|'revoke_admin', actor_role='system')` (không lưu athlete_id vào audit_logs — Policy §7.4).
 */
export function buildUserRoleStatements(input: UserRoleCliInput): string[] {
	const validated = userRoleCliInputSchema.parse(input);
	const action = validated.role === "admin" ? "grant_admin" : "revoke_admin";
	const payloadJson = JSON.stringify({ role: validated.role });

	return [
		`SELECT id, role FROM users WHERE strava_athlete_id = ${validated.athlete} AND status = 'active';`,
		`UPDATE users SET role = ${sqlStringLiteral(validated.role)}, updated_at = unixepoch() WHERE strava_athlete_id = ${validated.athlete} AND status = 'active';`,
		`INSERT INTO audit_logs (event_id, actor_user_id, actor_role, action, target_type, target_id, reason, result, payload_json, created_at) SELECT NULL, NULL, 'system', ${sqlStringLiteral(action)}, 'user', CAST(id AS TEXT), NULL, ${sqlStringLiteral(validated.role)}, ${sqlStringLiteral(payloadJson)}, unixepoch() FROM users WHERE strava_athlete_id = ${validated.athlete} AND status = 'active';`,
	];
}
