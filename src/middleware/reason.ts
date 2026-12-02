import { zValidator } from "@hono/zod-validator";
import {
	AppError,
	formatZodErrorMessage,
	type ZodIssueLike,
} from "@shared/errors";
import type { ValidationTargets } from "hono";
import type { z } from "zod";

const REASON_FIELD_NAMES: ReadonlySet<string> = new Set([
	"reason",
	"note",
	"reason_internal",
]);

export function isReasonOnlyValidationFailure(
	issues: readonly ZodIssueLike[],
): boolean {
	if (issues.length === 0) {
		return false;
	}
	return issues.every((issue) => {
		if (issue.path.length !== 1) {
			return false;
		}
		const rootKey = String(issue.path[0]);
		return REASON_FIELD_NAMES.has(rootKey);
	});
}

/**
 * Bọc `@hono/zod-validator` cho các endpoint phê duyệt (T4.2, docs/15 §6, rule 06, rule 10):
 * - Nếu lỗi validate CHỈ nằm ở trường `reason` / `note` / `reason_internal` -> ném `AppError("REASON_REQUIRED", 400, ...)`.
 * - Các lỗi validate khác (trường lạ `.strict()`, sai kiểu/enum trường khác...) vẫn là `AppError("VALIDATION_ERROR", 400, ...)`.
 */
export function validateWithReason<
	Target extends keyof ValidationTargets,
	Schema extends z.ZodType,
>(target: Target, schema: Schema) {
	return zValidator(target, schema, (result) => {
		if (!result.success) {
			const message = formatZodErrorMessage(result.error);
			if (isReasonOnlyValidationFailure(result.error.issues)) {
				throw new AppError("REASON_REQUIRED", 400, message);
			}
			throw new AppError("VALIDATION_ERROR", 400, message);
		}
	});
}
