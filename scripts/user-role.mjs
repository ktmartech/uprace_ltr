// Cấp hoặc thu hồi quyền admin theo Strava Athlete ID (T4.2, docs/20 §8.14):
//   pnpm user:role -- --athlete <id> --role admin|member [--remote]
import { AppError } from "../shared/errors.ts";
import { parseCliFlags } from "../shared/event-cli.ts";
import {
	buildUserRoleStatements,
	parseUserRoleCliArgs,
} from "../shared/user-role-cli.ts";
import { executeD1Statements } from "./d1-exec.mjs";

function main() {
	const flags = parseCliFlags(
		process.argv.slice(2),
		["athlete", "role"],
		["remote"],
	);
	const parsed = parseUserRoleCliArgs(flags);
	const remote = flags.remote === true;

	const statements = buildUserRoleStatements(parsed);
	const results = executeD1Statements(statements, { remote });
	const foundRows = results?.[0]?.results ?? [];

	if (!Array.isArray(foundRows) || foundRows.length === 0) {
		throw new AppError(
			"NOT_FOUND",
			404,
			"Active user not found for the specified Strava athlete ID",
		);
	}

	const userId = foundRows[0]?.id;
	const targetLabel = remote ? "remote (prod)" : "local";
	// Không in strava_athlete_id ra stdout để tránh lưu lịch sử log nhạy cảm (rule 07, docs/20 T4.0).
	console.log(
		`OK [${targetLabel}]: set user #${String(userId)} role -> '${parsed.role}'`,
	);
}

try {
	main();
} catch (err) {
	if (err instanceof AppError) {
		console.error(`[${err.code}] ${err.message}`);
	} else {
		console.error(err instanceof Error ? err.message : String(err));
	}
	process.exit(1);
}
