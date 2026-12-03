import type { MyProgress } from "@shared/me";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import { meEventCopy } from "@/copy/me-event";
import { eventKeys, fetchMyEventProgress } from "@/lib/api";

export const BACKFILL_POLL_FAST_MS = 5_000;
export const BACKFILL_POLL_SLOW_MS = 30_000;
/** Sau chừng này vẫn chưa xong (thường do chờ quota Strava) thì hỏi thưa hơn để đỡ tốn request. */
export const BACKFILL_POLL_FAST_WINDOW_MS = 120_000;

function isBackfillActive(data: MyProgress | undefined): boolean {
	return (
		data?.joined === true &&
		(data.backfill_status === "pending" || data.backfill_status === "running")
	);
}

/**
 * Tiến độ của tôi, tự hỏi lại server khi đang backfill; xong thì làm mới hoạt động và BXH.
 * `refetchInterval` của TanStack Query tự tạm dừng khi tab không được focus.
 */
export function useMyProgressQuery(
	slug: string,
	options: {
		enabled: boolean;
		retry: (failureCount: number, error: Error) => boolean;
	},
) {
	const queryClient = useQueryClient();
	const activeSince = useRef<number | null>(null);

	const query = useQuery({
		queryKey: eventKeys.myProgress(slug),
		queryFn: () => fetchMyEventProgress(slug),
		enabled: options.enabled,
		retry: options.retry,
		refetchInterval: (q) => {
			if (!isBackfillActive(q.state.data)) {
				activeSince.current = null;
				return false;
			}
			activeSince.current ??= Date.now();
			return Date.now() - activeSince.current < BACKFILL_POLL_FAST_WINDOW_MS
				? BACKFILL_POLL_FAST_MS
				: BACKFILL_POLL_SLOW_MS;
		},
	});

	const active = isBackfillActive(query.data);
	const status = query.data?.joined ? query.data.backfill_status : null;
	const previous = useRef({ slug, active });

	useEffect(() => {
		const finished =
			previous.current.slug === slug && previous.current.active && !active;
		previous.current = { slug, active };
		if (!finished) return;
		void queryClient.invalidateQueries({
			queryKey: ["events", "myActivities", slug],
		});
		void queryClient.invalidateQueries({
			queryKey: eventKeys.leaderboards(slug),
		});
		void queryClient.invalidateQueries({ queryKey: eventKeys.detail(slug) });
		if (status !== "done") return;
		import("sonner")
			.then(({ toast }) => {
				toast.success(meEventCopy.progress.backfillDone);
			})
			.catch(() => {
				// Bỏ qua nếu môi trường test không nạp UI toast.
			});
	}, [slug, active, status, queryClient]);

	return query;
}
