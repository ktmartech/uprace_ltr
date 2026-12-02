import { z } from "zod";

const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Ngày lịch thực dạng `YYYY-MM-DD` (UTC). Tách riêng để bundle web không kéo toàn bộ `shared/rules.ts`. */
export const isoDateSchema = z
	.string({ error: "Date must be YYYY-MM-DD" })
	.refine(
		(val) => {
			const match = ISO_DATE_RE.exec(val);
			if (!match) return false;
			const year = Number(match[1]);
			const month = Number(match[2]);
			const day = Number(match[3]);
			const dt = new Date(Date.UTC(year, month - 1, day));
			return (
				dt.getUTCFullYear() === year &&
				dt.getUTCMonth() + 1 === month &&
				dt.getUTCDate() === day
			);
		},
		{ error: "Date must be a valid calendar date in YYYY-MM-DD format" },
	);

export const leaderboardVisibilitySchema = z.enum(["members", "self_only"]);
export type LeaderboardVisibility = z.infer<typeof leaderboardVisibilitySchema>;
