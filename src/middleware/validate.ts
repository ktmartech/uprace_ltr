import { zValidator } from "@hono/zod-validator";
import { AppError, formatZodErrorMessage } from "@shared/errors";
import type { ValidationTargets } from "hono";
import type { z } from "zod";

/**
 * Bọc `@hono/zod-validator` để mọi lỗi validate đều ném `AppError('VALIDATION_ERROR', 400, ...)`
 * và trả đúng khung lỗi chuẩn `{ error: { code, message } }`.
 */
export function validateRequest<
	Target extends keyof ValidationTargets,
	Schema extends z.ZodType,
>(target: Target, schema: Schema) {
	return zValidator(target, schema, (result) => {
		if (!result.success) {
			throw new AppError(
				"VALIDATION_ERROR",
				400,
				formatZodErrorMessage(result.error),
			);
		}
	});
}
