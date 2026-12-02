import type { Env } from "../env";
import { evaluateUser } from "../scoring/evaluate-user";
import { notifyLeaderboard } from "./notify-leaderboard";

export const DEFAULT_REEVALUATE_MAX_DURATION_MS = 25_000;

export interface ReevaluateEventOptions {
	readonly nowSec?: number;
	readonly clockMs?: () => number;
	readonly maxDurationMs?: number;
	readonly forceNotify?: boolean;
	readonly logSink?: (line: string) => void;
}

export interface ReevaluateEventResult {
	readonly eventId: number;
	readonly totalParticipants: number;
	readonly evaluatedCount: number;
	readonly rowsWritten: number;
	readonly stoppedByBudget: boolean;
}

/**
 * Chấm lại toàn bộ VĐV của một sự kiện theo lô có giới hạn thời gian và gộp **1** thông báo `/changed`
 * tới Durable Object `LeaderboardRoom` (T4.6, docs/20 §5, BR-14 giữ nguyên `override_*`).
 */
export async function reevaluateEvent(
	env: Env,
	eventId: number,
	options: ReevaluateEventOptions = {},
): Promise<ReevaluateEventResult> {
	const nowSec = options.nowSec ?? Math.floor(Date.now() / 1000);
	const clockMs = options.clockMs ?? (() => performance.now());
	const maxDurationMs =
		options.maxDurationMs ?? DEFAULT_REEVALUATE_MAX_DURATION_MS;
	const startedAtMs = clockMs();

	const { results: rows } = await env.DB.prepare(
		`SELECT ep.user_id
		 FROM event_participants ep
		 LEFT JOIN user_event_stats s
		   ON s.event_id = ep.event_id AND s.user_id = ep.user_id
		 WHERE ep.event_id = ?1
		 ORDER BY s.updated_at IS NOT NULL, s.updated_at ASC, ep.user_id ASC`,
	)
		.bind(eventId)
		.all<{ user_id: number }>();

	let evaluatedCount = 0;
	let rowsWritten = 0;
	let stoppedByBudget = false;

	for (const row of rows) {
		if (clockMs() - startedAtMs >= maxDurationMs) {
			stoppedByBudget = true;
			break;
		}
		const res = await evaluateUser(env.DB, eventId, row.user_id, nowSec);
		if (res.skipped !== null) {
			break;
		}
		evaluatedCount += 1;
		rowsWritten += res.rowsWritten;
	}

	if (rowsWritten > 0 || options.forceNotify === true) {
		await notifyLeaderboard(env, [eventId], undefined, {
			logSink: options.logSink,
		});
	}

	return {
		eventId,
		totalParticipants: rows.length,
		evaluatedCount,
		rowsWritten,
		stoppedByBudget,
	};
}
