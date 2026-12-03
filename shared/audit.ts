import { z } from "zod";

export const REASON_MIN_LENGTH = 10;
export const REASON_MAX_LENGTH = 1000;

function hasForbiddenControlChar(value: string): boolean {
	for (let i = 0; i < value.length; i++) {
		const code = value.charCodeAt(i);
		if (
			(code >= 0 && code <= 8) ||
			code === 11 ||
			code === 12 ||
			(code >= 14 && code <= 31) ||
			code === 127
		) {
			return true;
		}
	}
	return false;
}

/**
 * Schema kiểm tra lý do phê duyệt dùng chung API + giao diện (rule 10, docs/15 §6, docs/20 T4.1).
 * `trim()` trước khi đếm ký tự (code point) để chuỗi toàn khoảng trắng hoặc < 10 ký tự bị chặn.
 */
export const reasonSchema = z
	.string({ error: "Reason is required" })
	.refine((v) => !hasForbiddenControlChar(v), {
		error: "Reason must not contain control characters",
	})
	.transform((v) => v.normalize("NFC").trim())
	.refine((v) => [...v].length >= REASON_MIN_LENGTH, {
		error: `Reason must be at least ${REASON_MIN_LENGTH} characters`,
	})
	.refine((v) => [...v].length <= REASON_MAX_LENGTH, {
		error: `Reason must be at most ${REASON_MAX_LENGTH} characters`,
	});

export const REASON_REQUIRED_ACTIONS = [
	"override_activity",
	"clear_suspect",
	"block_user",
	"unblock_user",
	"resolve_appeal",
	"finalize_event",
	"unfinalize_event",
	"reevaluate_event",
	"block_event",
	"unblock_event",
	"end_event_early",
	"admin_change_team",
	"remove_participant",
] as const;

export type ReasonRequiredAction = (typeof REASON_REQUIRED_ACTIONS)[number];

export const AUDIT_ACTIONS = [
	...REASON_REQUIRED_ACTIONS,
	"create_event",
	"update_event",
	"publish_event",
	"unpublish_event",
	"duplicate_event",
	"update_boards",
	"auto_flag",
	"expire_block",
	"view_private_activity",
	"export_event_csv",
	"resync_user",
	"reconcile_user",
	"delete_account",
	"grant_admin",
	"revoke_admin",
] as const;

export type AuditAction = (typeof AUDIT_ACTIONS)[number];

export const auditActionSchema = z.enum(AUDIT_ACTIONS);

export const REASON_REQUIRED_ACTION_SET: ReadonlySet<AuditAction> = new Set(
	REASON_REQUIRED_ACTIONS,
);

export function isReasonRequiredAction(
	action: AuditAction,
): action is ReasonRequiredAction {
	return REASON_REQUIRED_ACTION_SET.has(action);
}

export const auditTargetTypeSchema = z.enum([
	"activity",
	"user",
	"appeal",
	"event",
	"block",
]);
export type AuditTargetType = z.infer<typeof auditTargetTypeSchema>;

export const auditActorRoleSchema = z.enum(["admin", "member", "system"]);
export type AuditActorRole = z.infer<typeof auditActorRoleSchema>;

/**
 * Dòng nhật ký quyết định trả cho admin (`GET /api/admin/events/:id/audit-log` & `/api/admin/audit`).
 * `.strict()` đảm bảo không bao giờ lọt token hay dữ liệu Strava gốc (Strava Policy §7.4).
 */
export const auditLogRowSchema = z
	.object({
		id: z.number().int().positive(),
		event_id: z.number().int().positive().nullable(),
		event_slug: z.string().nullable().optional(),
		event_name: z.string().nullable().optional(),
		actor_user_id: z.number().int().positive().nullable(),
		actor_display_name: z.string().nullable(),
		actor_role: z.string().nullable(),
		action: auditActionSchema,
		target_type: z.string().nullable(),
		target_id: z.string().nullable(),
		target_label: z.string().nullable().optional(),
		reason: z.string().nullable(),
		result: z.string().nullable(),
		payload: z.record(z.string(), z.unknown()).nullable(),
		created_at: z.number().int(),
	})
	.strict();
export type AuditLogRow = z.infer<typeof auditLogRowSchema>;

const emptyQueryToUndefined = (v: unknown) => (v === "" ? undefined : v);

export const eventAuditLogQuerySchema = z
	.object({
		action: z.preprocess(emptyQueryToUndefined, auditActionSchema.optional()),
		actor: z.preprocess(
			emptyQueryToUndefined,
			z.coerce.number().int().positive().optional(),
		),
		target: z.preprocess(
			emptyQueryToUndefined,
			z.string().trim().min(1).max(64).optional(),
		),
		cursor: z.preprocess(
			emptyQueryToUndefined,
			z.string().trim().min(1).max(64).optional(),
		),
		limit: z.preprocess(
			emptyQueryToUndefined,
			z.coerce.number().int().min(1).max(100).default(30),
		),
	})
	.strict();
export type EventAuditLogQuery = z.infer<typeof eventAuditLogQuerySchema>;

export const systemAuditLogQuerySchema = z
	.object({
		action: z.preprocess(emptyQueryToUndefined, auditActionSchema.optional()),
		cursor: z.preprocess(
			emptyQueryToUndefined,
			z.string().trim().min(1).max(64).optional(),
		),
		limit: z.preprocess(
			emptyQueryToUndefined,
			z.coerce.number().int().min(1).max(100).default(30),
		),
	})
	.strict();
export type SystemAuditLogQuery = z.infer<typeof systemAuditLogQuerySchema>;

export const auditLogListResponseSchema = z
	.object({
		items: z.array(auditLogRowSchema),
		next_cursor: z.string().nullable(),
	})
	.strict();
export type AuditLogListResponse = z.infer<typeof auditLogListResponseSchema>;
