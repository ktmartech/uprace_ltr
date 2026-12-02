import { useQuery } from "@tanstack/react-query";
import { ArrowLeft } from "lucide-react";
import { Link, useParams, useSearchParams } from "react-router";
import {
	formatEventStatusLabel,
	mapEventStatusToPill,
} from "@/components/events/EventCard";
import { MyActivitiesTab } from "@/components/me/MyActivitiesTab";
import {
	BlockedAthleteBanner,
	MeConsentGate,
	MeGuestGate,
	MyProgressTab,
} from "@/components/me/MyProgressTab";
import { StatusPill } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { meEventCopy } from "@/copy/me-event";
import { useMe } from "@/hooks/useMe";
import {
	ApiError,
	eventKeys,
	fetchEventDetail,
	fetchMyEventProgress,
} from "@/lib/api";

export type MePageView = "progress" | "log";

function shouldRetryMePageQuery(failureCount: number, error: unknown): boolean {
	if (error instanceof ApiError && error.status < 500) {
		return false;
	}
	return failureCount < 1;
}

function MeEventNotFoundCard() {
	return (
		<section className="rounded-lg border border-border bg-surface p-6 text-center shadow-xs">
			<h1 className="font-display text-lg font-extrabold tracking-tight text-ink">
				{meEventCopy.page.notFound}
			</h1>
			<div className="mt-4">
				<Button variant="outline" asChild>
					<Link to="/events">{meEventCopy.page.backToEventsList}</Link>
				</Button>
			</div>
		</section>
	);
}

/**
 * Trang độc lập `/events/:slug/me` (`T3.12c`): hiển thị tiêu đề sự kiện rút gọn,
 * liên kết quay lại `/events/:slug` và chuyển đổi `?view=progress|log`.
 */
export function EventMyProgressPage() {
	const { slug = "" } = useParams<{ slug: string }>();
	const [searchParams, setSearchParams] = useSearchParams();
	const me = useMe();

	const rawView = searchParams.get("view");
	const activeView: MePageView = rawView === "log" ? "log" : "progress";

	const handleViewChange = (nextView: MePageView) => {
		setSearchParams((prev) => {
			const next = new URLSearchParams(prev);
			next.set("view", nextView);
			return next;
		});
	};

	const isMeUnauthorized =
		me.error instanceof ApiError && me.error.status === 401;
	const isGuest =
		(!me.isPending && !me.isError && me.data === null) || isMeUnauthorized;

	const detailQuery = useQuery({
		queryKey: eventKeys.detail(slug),
		queryFn: () => fetchEventDetail(slug),
		enabled: slug.length > 0 && !me.isPending && !me.isError && me.data != null,
		retry: shouldRetryMePageQuery,
	});

	const myProgressQuery = useQuery({
		queryKey: eventKeys.myProgress(slug),
		queryFn: () => fetchMyEventProgress(slug),
		enabled: detailQuery.isSuccess,
		retry: shouldRetryMePageQuery,
	});

	if (isGuest) {
		return <MeGuestGate headingLevel="h1" />;
	}

	if (slug.length === 0) {
		return <MeEventNotFoundCard />;
	}

	if (me.isError) {
		return (
			<div
				role="alert"
				className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-danger-border bg-danger-bg p-4 text-sm text-danger-text"
			>
				<span>{meEventCopy.common.loadFailed}</span>
				<Button variant="outline" size="sm" onClick={() => void me.refetch()}>
					{meEventCopy.common.retry}
				</Button>
			</div>
		);
	}

	if (me.isPending || detailQuery.isPending) {
		return (
			<div
				role="status"
				aria-label={meEventCopy.common.loading}
				className="space-y-5"
			>
				<div className="h-24 animate-pulse rounded-lg border border-border bg-muted" />
				<div className="h-72 animate-pulse rounded-lg border border-border bg-muted" />
			</div>
		);
	}

	if (detailQuery.isError) {
		if (
			detailQuery.error instanceof ApiError &&
			detailQuery.error.status === 401
		) {
			return <MeGuestGate headingLevel="h1" />;
		}
		if (
			detailQuery.error instanceof ApiError &&
			detailQuery.error.code === "CONSENT_REQUIRED"
		) {
			return <MeConsentGate headingLevel="h1" />;
		}
		if (
			detailQuery.error instanceof ApiError &&
			detailQuery.error.status === 404
		) {
			return <MeEventNotFoundCard />;
		}
		return (
			<div
				role="alert"
				className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-danger-border bg-danger-bg p-4 text-sm text-danger-text"
			>
				<span>{meEventCopy.common.loadFailed}</span>
				<Button
					variant="outline"
					size="sm"
					onClick={() => detailQuery.refetch()}
				>
					{meEventCopy.common.retry}
				</Button>
			</div>
		);
	}

	const detail = detailQuery.data;
	const blockedBanner = myProgressQuery.data?.blocked ?? null;

	return (
		<div className="space-y-6">
			{blockedBanner !== null && (
				<BlockedAthleteBanner
					eventName={detail.name}
					blocked={blockedBanner}
					timezone={detail.timezone}
				/>
			)}

			<header className="flex flex-col gap-3 rounded-lg border border-border bg-surface p-5 shadow-xs sm:flex-row sm:items-center sm:justify-between">
				<div className="min-w-0">
					<Link
						to={`/events/${encodeURIComponent(detail.slug)}`}
						className="inline-flex items-center gap-1.5 text-xs font-semibold text-ink-muted transition-colors duration-[var(--duration-fast)] hover:text-brand-text"
					>
						<ArrowLeft aria-hidden className="size-3.5" />
						<span>{meEventCopy.page.backToEvent}</span>
					</Link>
					<div className="mt-1.5 flex flex-wrap items-center gap-2.5">
						<h1 className="font-display text-xl font-extrabold tracking-tight text-ink sm:text-2xl">
							{detail.name}
						</h1>
						<StatusPill status={mapEventStatusToPill(detail.status)}>
							{formatEventStatusLabel(detail.status, detail.grace_hours)}
						</StatusPill>
					</div>
				</div>

				<SegmentedControl<MePageView>
					ariaLabel={meEventCopy.page.viewAriaLabel}
					variant="brand"
					value={activeView}
					onValueChange={handleViewChange}
					options={[
						{ value: "progress", label: meEventCopy.page.views.progress },
						{ value: "log", label: meEventCopy.page.views.log },
					]}
				/>
			</header>

			{activeView === "progress" ? (
				<MyProgressTab
					detail={detail}
					hideBlockedBanner
					onOpenLogTab={() => handleViewChange("log")}
				/>
			) : (
				<MyActivitiesTab
					detail={detail}
					isBlocked={
						myProgressQuery.data
							? myProgressQuery.data.blocked !== null
							: undefined
					}
				/>
			)}
		</div>
	);
}
