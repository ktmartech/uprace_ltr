import {
	AppError,
	createErrorBody,
	ERROR_CODES,
	type ErrorCode,
	type ErrorResponse,
	errorResponseSchema,
	formatZodErrorMessage,
} from "@shared/errors";
import * as sharedBarrel from "@shared/index";
import { describe, expect, expectTypeOf, it } from "vitest";
import { z } from "zod";

describe("shared/errors (unit)", () => {
	it("defines the standard error codes including Sprint 3 and Sprint 4 codes", () => {
		expect(ERROR_CODES).toEqual([
			"UNAUTHENTICATED",
			"FORBIDDEN",
			"VALIDATION_ERROR",
			"NOT_FOUND",
			"CONFIG_ERROR",
			"RATE_LIMITED",
			"INTERNAL",
			"STRAVA_REAUTH_REQUIRED",
			"UPSTREAM_ERROR",
			"OAUTH_STATE_INVALID",
			"NOT_IMPLEMENTED",
			"CONSENT_REQUIRED",
			"BLOCKED",
			"TEAM_LOCKED",
			"EVENT_NOT_JOINABLE",
			"ALREADY_JOINED",
			"LEAVE_NOT_ALLOWED",
			"REASON_REQUIRED",
			"EVENT_LOCKED",
			"EVENT_ENDED",
			"EVENT_FINALIZED",
			"EVENT_NOT_FINALIZABLE",
			"REVIEW_QUEUE_NOT_EMPTY",
			"ALREADY_BLOCKED",
			"APPEAL_EXISTS",
			"APPEAL_SAME_ADMIN",
			"BOARD_HAS_PARTICIPANTS",
			"RESYNC_TOO_SOON",
			"ACTIVITY_LOG_OFF",
			"HAS_OVERRIDES",
			"LAST_ADMIN",
			"OWNER_PROTECTED",
			"ROLE_UNCHANGED",
			"SELF_BLOCK",
			"ADMIN_PROTECTED",
			"TARGET_BLOCKED",
		]);
	});

	it("constructs AppError with code, status, message, cause, and serializes via toJSON()", () => {
		const rootCause = new Error("underlying");
		const err = new AppError("FORBIDDEN", 403, "Admin role required", {
			cause: rootCause,
		});

		expect(err).toBeInstanceOf(Error);
		expect(err).toBeInstanceOf(AppError);
		expect(err.name).toBe("AppError");
		expect(err.code).toBe("FORBIDDEN");
		expect(err.status).toBe(403);
		expect(err.message).toBe("Admin role required");
		expect(err.cause).toBe(rootCause);

		const serialized = err.toJSON();
		expect(errorResponseSchema.parse(serialized)).toEqual({
			error: {
				code: "FORBIDDEN",
				message: "Admin role required",
			},
		});
		expectTypeOf(serialized).toEqualTypeOf<ErrorResponse>();
	});

	it.each(ERROR_CODES)(
		"validates error envelope for code %s",
		(code: ErrorCode) => {
			const body = createErrorBody(code, "Sample error message");
			expect(errorResponseSchema.parse(body)).toEqual({
				error: { code, message: "Sample error message" },
			});
		},
	);

	it("rejects unknown error codes, empty messages, and strips undeclared properties", () => {
		expect(
			errorResponseSchema.safeParse({
				error: { code: "UNKNOWN_CODE", message: "msg" },
			}).success,
		).toBe(false);

		expect(
			errorResponseSchema.safeParse({
				error: { code: "INTERNAL", message: "" },
			}).success,
		).toBe(false);

		const parsed = errorResponseSchema.parse({
			error: {
				code: "INTERNAL",
				message: "Internal server error",
				stack: "should-be-stripped",
			},
		});
		expect("stack" in parsed.error).toBe(false);
	});

	it("formats nested and root ZodError issues into concise readable string", () => {
		const schema = z.object({
			profile: z.object({
				display_name: z.string().min(2),
			}),
			age: z.number().int(),
		});

		const result = schema.safeParse({
			profile: { display_name: "A" },
			age: "nan",
		});
		expect(result.success).toBe(false);
		if (!result.success) {
			const msg = formatZodErrorMessage(result.error);
			expect(msg).toContain("profile.display_name:");
			expect(msg).toContain("age:");
		}

		expect(formatZodErrorMessage(new z.ZodError([]))).toBe(
			"Invalid request payload",
		);
	});

	it("re-exports error types and helpers from @shared/index", () => {
		expect(sharedBarrel.AppError).toBe(AppError);
		expect(sharedBarrel.ERROR_CODES).toBe(ERROR_CODES);
		expect(sharedBarrel.errorResponseSchema).toBe(errorResponseSchema);
		expect(sharedBarrel.createErrorBody).toBe(createErrorBody);
		expect(sharedBarrel.formatZodErrorMessage).toBe(formatZodErrorMessage);
	});
});
