import { z } from "zod";

export const ERROR_CODES = [
	"UNAUTHENTICATED",
	"FORBIDDEN",
	"VALIDATION_ERROR",
	"NOT_FOUND",
	"CONFIG_ERROR",
	"RATE_LIMITED",
	"INTERNAL",
	// T1.7 — Strava client
	"STRAVA_REAUTH_REQUIRED",
	"UPSTREAM_ERROR",
	// T1.8 — OAuth
	"OAUTH_STATE_INVALID",
	// T1.9 — route chừa sẵn cho sprint sau
	"NOT_IMPLEMENTED",
	// T3.1 — sự kiện, tham gia/đội & consent (Sprint 3)
	"CONSENT_REQUIRED",
	"BLOCKED",
	"TEAM_LOCKED",
	"EVENT_NOT_JOINABLE",
	"ALREADY_JOINED",
	"LEAVE_NOT_ALLOWED",
] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];

export type ErrorHttpStatus =
	| 400
	| 401
	| 403
	| 404
	| 409
	| 422
	| 429
	| 500
	| 501
	| 502
	| 503;

export const errorResponseSchema = z.object({
	error: z.object({
		code: z.enum(ERROR_CODES),
		message: z.string().min(1),
	}),
});

export type ErrorResponse = z.infer<typeof errorResponseSchema>;

export function createErrorBody(
	code: ErrorCode,
	message: string,
): ErrorResponse {
	return {
		error: {
			code,
			message,
		},
	};
}

export class AppError extends Error {
	readonly code: ErrorCode;
	readonly status: ErrorHttpStatus;

	constructor(
		code: ErrorCode,
		status: ErrorHttpStatus,
		message: string,
		options?: ErrorOptions,
	) {
		super(message, options);
		this.name = "AppError";
		this.code = code;
		this.status = status;
	}

	toJSON(): ErrorResponse {
		return createErrorBody(this.code, this.message);
	}
}

export interface ZodIssueLike {
	readonly path: ReadonlyArray<PropertyKey>;
	readonly message: string;
}

export function formatZodErrorMessage(error: {
	readonly issues: ReadonlyArray<ZodIssueLike>;
}): string {
	if (error.issues.length === 0) {
		return "Invalid request payload";
	}
	return error.issues
		.map((issue) => {
			const field =
				issue.path.length > 0
					? `${issue.path.map((p) => String(p)).join(".")}: `
					: "";
			return `${field}${issue.message}`;
		})
		.join("; ");
}
