// Tạo/cập nhật sự kiện từ file JSON (T2.0, docs/18 §5):
//   pnpm event:create -- --file events/pilot.json [--remote]
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { AppError } from "../shared/errors.ts";
import {
	buildEventCreateStatements,
	parseCliFlags,
	parseEventSeedJson,
} from "../shared/event-cli.ts";
import { executeD1Statements, rootDir } from "./d1-exec.mjs";

function main() {
	const flags = parseCliFlags(process.argv.slice(2), ["file"], ["remote"]);
	const fileArg = flags.file;
	if (typeof fileArg !== "string" || fileArg.trim().length === 0) {
		throw new AppError(
			"VALIDATION_ERROR",
			400,
			"Usage: pnpm event:create -- --file <events/pilot.json> [--remote]",
		);
	}
	const remote = flags.remote === true;
	const filePath = resolve(rootDir, fileArg);

	let rawJson;
	try {
		rawJson = readFileSync(filePath, "utf8");
	} catch {
		throw new AppError("NOT_FOUND", 404, `Cannot read event file: ${fileArg}`);
	}

	const seed = parseEventSeedJson(rawJson);
	const statements = buildEventCreateStatements(seed);
	executeD1Statements(statements, { remote });

	const targetLabel = remote ? "remote (prod)" : "local";
	console.log(
		`OK [${targetLabel}]: upserted event '${seed.slug}' (${seed.teams.length} team(s))`,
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
