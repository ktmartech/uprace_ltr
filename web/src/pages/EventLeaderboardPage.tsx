import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, Trophy } from "lucide-react";
import { Link, useParams } from "react-router";
import { BoardTab } from "@/components/leaderboard/BoardTab";
import {
	LeaderboardAuthGate,
	LeaderboardConsentGate,
	LeaderboardSkeleton,
} from "@/components/leaderboard/LeaderboardPrimitives";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { leaderboardCopy } from "@/copy/leaderboard";
import { useMe } from "@/hooks/useMe";
import { ApiError, eventKeys, fetchEventDetail } from "@/lib/api";

function shouldRetryDetailQuery(failureCount: number, err: unknown): boolean {
	return err instanceof ApiError && err.status < 500 ? false : failureCount < 1;
}

/**
 * Route độc lập `/events/:slug/leaderboard` (`T3.12b`, `docs/19 T3.11c`):
 * tải `fetchEventDetail(slug)`, hiển thị liên kết quay về trang chi tiết sự kiện + tiêu đề giải + `<BoardTab />`,
 * và chặn khách `401` bằng `LeaderboardAuthGate` (`ConnectWithStravaButton`).
 */
export function EventLeaderboardPage() {
	const { slug } = useParams<{ slug: string }>();
	const me = useMe();

	const isMeUnauthorized =
		me.error instanceof ApiError && me.error.status === 401;
	const isGuest =
		(!me.isPending && !me.isError && me.data === null) || isMeUnauthorized;
	const canLoadEvent =
		Boolean(slug) && !me.isPending && !me.isError && me.data != null;

	const detailQuery = useQuery({
		queryKey: eventKeys.detail(slug ?? ""),
		queryFn: () => fetchEventDetail(slug ?? ""),
		enabled: canLoadEvent,
		retry: shouldRetryDetailQuery,
	});

	const backToEventPath = slug
		? `/events/${encodeURIComponent(slug)}`
		: "/events";

	if (isGuest) {
		return <LeaderboardAuthGate headingLevel="h1" />;
	}

	if (me.isError) {
		return (
			<div
				role="alert"
				className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-danger-border bg-danger-bg p-4 text-sm text-danger-text"
			>
				<span>{leaderboardCopy.common.loadFailed}</span>
				<Button variant="outline" size="sm" onClick={() => void me.refetch()}>
					{leaderboardCopy.common.retry}
				</Button>
			</div>
		);
	}

	if (!slug) {
		return (
			<section className="mx-auto my-6 max-w-lg rounded-xl border border-border bg-surface p-8 text-center shadow-sm">
				<h1 className="font-display text-xl font-extrabold text-ink">
					{leaderboardCopy.leaderboardPage.notFoundHeading}
				</h1>
				<p className="mt-2 mb-5 text-sm text-ink-muted">
					{leaderboardCopy.leaderboardPage.notFoundDescription}
				</p>
				<Button variant="outline" asChild>
					<Link to="/events">
						<ArrowLeft aria-hidden />
						<span>{leaderboardCopy.leaderboardPage.backToEvents}</span>
					</Link>
				</Button>
			</section>
		);
	}

	if (me.isPending || detailQuery.isPending) {
		return (
			<div className="space-y-4">
				<div className="h-9 w-40 animate-pulse rounded-md bg-muted" />
				<div className="h-8 w-72 animate-pulse rounded-md bg-muted" />
				<LeaderboardSkeleton />
			</div>
		);
	}

	if (detailQuery.error instanceof ApiError) {
		if (detailQuery.error.status === 401) {
			return <LeaderboardAuthGate headingLevel="h1" />;
		}
		if (
			detailQuery.error.status === 403 &&
			detailQuery.error.code === "CONSENT_REQUIRED"
		) {
			return <LeaderboardConsentGate headingLevel="h1" />;
		}
		if (detailQuery.error.status === 404) {
			return (
				<section className="mx-auto my-6 max-w-lg rounded-xl border border-border bg-surface p-8 text-center shadow-sm">
					<h1 className="font-display text-xl font-extrabold text-ink">
						{leaderboardCopy.leaderboardPage.notFoundHeading}
					</h1>
					<p className="mt-2 mb-5 text-sm text-ink-muted">
						{leaderboardCopy.leaderboardPage.notFoundDescription}
					</p>
					<Button variant="outline" asChild>
						<Link to="/events">
							<ArrowLeft aria-hidden />
							<span>{leaderboardCopy.leaderboardPage.backToEvents}</span>
						</Link>
					</Button>
				</section>
			);
		}
	}

	if (detailQuery.isError || !detailQuery.data) {
		return (
			<div
				role="alert"
				className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-danger-border bg-danger-bg p-4 text-sm text-danger-text"
			>
				<span>{leaderboardCopy.common.loadFailed}</span>
				<Button
					variant="outline"
					size="sm"
					onClick={() => void detailQuery.refetch()}
				>
					{leaderboardCopy.common.retry}
				</Button>
			</div>
		);
	}

	const detail = detailQuery.data;

	return (
		<div className="space-y-6">
			<header className="rounded-xl border border-border bg-surface px-5 py-5 shadow-xs sm:px-7">
				<div className="mb-3 flex flex-wrap items-center justify-between gap-2.5">
					<Button variant="outline" size="sm" asChild>
						<Link to={backToEventPath}>
							<ArrowLeft aria-hidden />
							<span>{leaderboardCopy.leaderboardPage.backToEvent}</span>
						</Link>
					</Button>
					<Badge variant="blue">
						<Trophy aria-hidden />
						<span>{leaderboardCopy.leaderboardPage.badgeLabel}</span>
					</Badge>
				</div>

				<h1 className="font-display text-2xl font-extrabold tracking-tight text-ink sm:text-3xl">
					{detail.name}
				</h1>
			</header>

			<div className="rounded-2xl border border-border bg-surface p-4 shadow-sm sm:p-7">
				<BoardTab detail={detail} />
			</div>
		</div>
	);
}
