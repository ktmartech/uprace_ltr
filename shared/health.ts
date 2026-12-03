import { z } from "zod";

export const healthResponseSchema = z.object({
	ok: z.literal(true),
});

export type HealthResponse = z.infer<typeof healthResponseSchema>;

export const OPS_HEALTH_CHECK_CODES = [
	"webhook_backlog",
	"cron_stale",
	"strava_quota_high",
	"finalize_overdue",
] as const;

export const opsHealthCheckCodeSchema = z.enum(OPS_HEALTH_CHECK_CODES);

export type OpsHealthCheckCode = z.infer<typeof opsHealthCheckCodeSchema>;

export const opsHealthOkSchema = z
	.object({
		ok: z.literal(true),
	})
	.strict();

export type OpsHealthOkResponse = z.infer<typeof opsHealthOkSchema>;

export const opsHealthFailSchema = z
	.object({
		ok: z.literal(false),
		checks: z.array(opsHealthCheckCodeSchema).min(1),
	})
	.strict();

export type OpsHealthFailResponse = z.infer<typeof opsHealthFailSchema>;

export const opsHealthResponseSchema = z.discriminatedUnion("ok", [
	opsHealthOkSchema,
	opsHealthFailSchema,
]);

export type OpsHealthResponse = z.infer<typeof opsHealthResponseSchema>;
