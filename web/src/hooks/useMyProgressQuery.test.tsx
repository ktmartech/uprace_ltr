import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { HttpResponse, http } from "msw";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { server } from "@/test/server";
import {
	BACKFILL_POLL_FAST_MS,
	useMyProgressQuery,
} from "./useMyProgressQuery";

const progress = (backfill_status: "running" | "done") => ({
	joined: true,
	team_id: null,
	team_name: null,
	points_km: 0,
	total_km: 0,
	strava_km: 0,
	valid_days: 0,
	valid_activities: 0,
	review_activities: 0,
	target_km: 60,
	target_days: 0,
	km_basis: "total_km",
	rank: 1,
	finished: false,
	blocked: null,
	backfill_status,
	daily: [],
});

afterEach(() => {
	vi.useRealTimers();
});

describe("useMyProgressQuery", () => {
	it("polls while backfill is running, refreshes dependent data once done, then stops", async () => {
		vi.useFakeTimers({ shouldAdvanceTime: true });
		let calls = 0;
		server.use(
			http.get("*/api/events/:slug/me", () => {
				calls += 1;
				return HttpResponse.json(progress(calls < 2 ? "running" : "done"));
			}),
		);
		const client = new QueryClient();
		const invalidate = vi.spyOn(client, "invalidateQueries");
		const { result } = renderHook(
			() => useMyProgressQuery("clb", { enabled: true, retry: () => false }),
			{
				wrapper: ({ children }: { children: ReactNode }) => (
					<QueryClientProvider client={client}>{children}</QueryClientProvider>
				),
			},
		);

		// Máy CI bận: mặc định 1 giây của waitFor không đủ cho lượt fetch đầu.
		const slow = { timeout: 10_000 };
		await waitFor(() => expect(result.current.data).toBeDefined(), slow);
		await act(() => vi.advanceTimersByTimeAsync(BACKFILL_POLL_FAST_MS));
		await waitFor(
			() =>
				expect(invalidate).toHaveBeenCalledWith({
					queryKey: ["events", "myActivities", "clb"],
				}),
			slow,
		);

		await act(() => vi.advanceTimersByTimeAsync(BACKFILL_POLL_FAST_MS * 4));
		expect(calls).toBe(2);
	}, 30_000);
});
