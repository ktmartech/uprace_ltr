// Thêm VĐV vào sự kiện theo Strava athlete ID (T2.0, docs/18 §5):
//   pnpm event:join -- --event <slug> --athlete <strava_athlete_id> [--team <name>] [--remote]
// Lưu ý vận hành (T3.4): `pnpm event:join` được giữ lại cho vận hành/seed dữ liệu;
// ưu tiên dùng `POST /api/events/:slug/join` khi có thể.
import { AppError, formatZodErrorMessage } from "../shared/errors.ts";
import {
	buildEventJoinLookupStatements,
	buildEventJoinStatements,
	joinCliOptionsSchema,
	parseCliFlags,
	resolveEventJoinTarget,
} from "../shared/event-cli.ts";
import { executeD1Statements } from "./d1-exec.mjs";

function main() {
	const flags = parseCliFlags(
		process.argv.slice(2),
		["event", "athlete", "team"],
		["remote"],
	);

	const parsed = joinCliOptionsSchema.safeParse({
		event: flags.event,
		athlete: flags.athlete,
		team: flags.team,
		remote: flags.remote === true,
	});
	if (!parsed.success) {
		throw new AppError(
			"VALIDATION_ERROR",
			400,
			`${formatZodErrorMessage(parsed.error)} (Usage: pnpm event:join -- --event <slug> --athlete <id> [--team <name>] [--remote])`,
		);
	}

	const opts = parsed.data;
	const lookupSqls = buildEventJoinLookupStatements({
		eventSlug: opts.event,
		athleteId: opts.athlete,
		teamName: opts.team,
	});

	// PRAGMA foreign_keys = ON chiếm kết quả [0] nếu wrangler trả về; lọc các tập có mảng results.
	const batches = executeD1Statements(lookupSqls, { remote: opts.remote });
	const queryBatches = Array.isArray(batches)
		? batches.filter((b) => b && Array.isArray(b.results))
		: [];
	// PRAGMA không trả hàng nên tuỳ bản wrangler có thể có hoặc không nằm trong mảng; lấy từ cuối lên theo số câu SELECT.
	const selectBatches = queryBatches.slice(-lookupSqls.length);

	const eventRow = selectBatches[0]?.results?.[0] ?? null;
	const userRow = selectBatches[1]?.results?.[0] ?? null;
	const teamRow =
		opts.team !== undefined ? (selectBatches[2]?.results?.[0] ?? null) : null;

	const target = resolveEventJoinTarget({
		opts,
		event: eventRow,
		user: userRow,
		team: teamRow,
	});

	executeD1Statements(buildEventJoinStatements(target), {
		remote: opts.remote,
	});

	const targetLabel = opts.remote ? "remote (prod)" : "local";
	const teamInfo = opts.team ? `, team='${opts.team}'` : "";
	console.log(
		`OK [${targetLabel}]: athlete ${opts.athlete} (user_id=${target.userId}) joined '${opts.event}' (event_id=${target.eventId}${teamInfo})`,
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
