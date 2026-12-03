import type { EventSummary } from "@shared/events";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, ArrowRight, Calendar } from "lucide-react";
import { useId, useMemo } from "react";
import {
	Link,
	Navigate,
	useNavigate,
	useParams,
	useSearchParams,
} from "react-router";
import {
	formatEventStatusLabel,
	mapEventStatusToPill,
} from "@/components/events/EventCard";
import { pickDefaultJoinedSlug } from "@/components/Layout";
import { MyActivitiesTab } from "@/components/me/MyActivitiesTab";
import {
	BlockedAthleteBanner,
	MeConsentGate,
	MeGuestGate,
	MyProgressTab,
} from "@/components/me/MyProgressTab";
import { Badge, StatusPill } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { meEventCopy } from "@/copy/me-event";
import { useMe } from "@/hooks/useMe";
import {
	ApiError,
	eventKeys,
	fetchEventDetail,
	fetchEvents,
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

function NoJoinedEventsState({ events }: { events: readonly EventSummary[] }) {
	const joinableEvents = events
		.filter((ev) => ev.status === "running" || ev.status === "upcoming")
		.slice(0, 4);

	return (
		<div className="mx-auto max-w-2xl space-y-5">
			<section className="rounded-xl border border-dashed border-border bg-surface px-6 py-9 text-center shadow-xs">
				<div className="mx-auto mb-3.5 grid size-11 place-items-center rounded-full bg-tint text-brand-text">
					<Calendar aria-hidden className="size-5" />
				</div>
				<h1 className="font-display text-xl font-extrabold tracking-tight text-ink">
					{meEventCopy.page.noJoinedHeading}
				</h1>
				<p className="mx-auto mt-2 max-w-lg text-sm leading-relaxed text-ink-muted">
					{events.length > 0
						? meEventCopy.page.noJoinedDescription
						: meEventCopy.page.noClubEventsDescription}
				</p>
				<div className="mt-5">
					<Button variant="primary" asChild>
						<Link to="/events">
							<span>{meEventCopy.page.exploreEventsCta}</span>
							<ArrowRight aria-hidden />
						</Link>
					</Button>
				</div>
			</section>

			{joinableEvents.length > 0 && (
				<section className="rounded-xl border border-border bg-surface p-5 shadow-xs">
					<h2 className="mb-3 text-sm font-bold text-ink">
						{meEventCopy.page.openEventsHeading}
					</h2>
					<ul className="divide-y divide-border-subtle">
						{joinableEvents.map((ev) => (
							<li
								key={ev.slug}
								className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0 last:pb-0"
							>
								<div className="min-w-0">
									<div className="flex flex-wrap items-center gap-2">
										<Link
											to={`/events/${encodeURIComponent(ev.slug)}`}
											className="text-sm font-bold text-ink hover:text-brand-text hover:underline"
										>
											{ev.name}
										</Link>
										<StatusPill status={mapEventStatusToPill(ev.status)}>
											{formatEventStatusLabel(ev.status, ev.grace_hours)}
										</StatusPill>
									</div>
								</div>
								<div className="flex items-center gap-2">
									<Button variant="outline" size="sm" asChild>
										<Link to={`/events/${encodeURIComponent(ev.slug)}`}>
											{meEventCopy.page.viewEventCta}
										</Link>
									</Button>
									<Button variant="primary" size="sm" asChild>
										<Link to={`/events/${encodeURIComponent(ev.slug)}/join`}>
											{meEventCopy.page.joinEventCta}
										</Link>
									</Button>
								</div>
							</li>
						))}
					</ul>
				</section>
			)}
		</div>
	);
}

/**
 * Trang độc lập `/events/:slug/me` và `/my-progress` (`T3.12c`):
 * - Nếu chưa có `:slug` (`/my-progress`), tự chuyển tới giải đang tham gia hoặc hiển thị hướng dẫn tham gia giải.
 * - Nếu CLB/người dùng có nhiều sự kiện, hiển thị bộ chọn chuyển nhanh sự kiện ngay trên thanh tiêu đề.
 */
export function EventMyProgressPage() {
	const eventSelectId = useId();
	const navigate = useNavigate();
	const { slug = "" } = useParams<{ slug?: string }>();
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
	const isSignedInReady = !me.isPending && !me.isError && me.data != null;

	const eventsQuery = useQuery({
		queryKey: eventKeys.list(),
		queryFn: fetchEvents,
		enabled: isSignedInReady,
		retry: shouldRetryMePageQuery,
	});

	const detailQuery = useQuery({
		queryKey: eventKeys.detail(slug),
		queryFn: () => fetchEventDetail(slug),
		enabled: slug.length > 0 && isSignedInReady,
		retry: shouldRetryMePageQuery,
	});

	const myProgressQuery = useQuery({
		queryKey: eventKeys.myProgress(slug),
		queryFn: () => fetchMyEventProgress(slug),
		enabled: slug.length > 0 && detailQuery.isSuccess,
		retry: shouldRetryMePageQuery,
	});

	const allEvents = eventsQuery.data?.events ?? [];
	const sortedEvents = useMemo(() => {
		return [...allEvents].sort((a, b) => Number(b.joined) - Number(a.joined));
	}, [allEvents]);
	const joinedEvents = useMemo(
		() => allEvents.filter((ev) => ev.joined),
		[allEvents],
	);
	const defaultJoinedSlug = useMemo(
		() => pickDefaultJoinedSlug(allEvents),
		[allEvents],
	);

	if (isGuest) {
		return <MeGuestGate headingLevel="h1" />;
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

	// Route `/my-progress` (chưa gắn slug cụ thể)
	if (slug.length === 0) {
		if (me.isPending || eventsQuery.isPending) {
			return (
				<div
					role="status"
					aria-label={meEventCopy.common.loading}
					className="space-y-5"
				>
					<div className="h-24 animate-pulse rounded-lg border border-border bg-muted" />
					<div className="h-56 animate-pulse rounded-lg border border-border bg-muted" />
				</div>
			);
		}

		if (eventsQuery.isError) {
			if (
				eventsQuery.error instanceof ApiError &&
				eventsQuery.error.code === "CONSENT_REQUIRED"
			) {
				return <MeConsentGate headingLevel="h1" />;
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
						onClick={() => void eventsQuery.refetch()}
					>
						{meEventCopy.common.retry}
					</Button>
				</div>
			);
		}

		if (defaultJoinedSlug) {
			const suffix = rawView === "log" ? "?view=log" : "";
			return (
				<Navigate
					to={`/events/${encodeURIComponent(defaultJoinedSlug)}/me${suffix}`}
					replace
				/>
			);
		}

		return <NoJoinedEventsState events={allEvents} />;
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
	const showEventSwitcher = sortedEvents.length > 1;

	const handleSwitchEvent = (nextSlug: string) => {
		const suffix = activeView === "log" ? "?view=log" : "";
		navigate(`/events/${encodeURIComponent(nextSlug)}/me${suffix}`);
	};

	return (
		<div className="space-y-6">
			{blockedBanner !== null && (
				<BlockedAthleteBanner
					eventName={detail.name}
					blocked={blockedBanner}
					timezone={detail.timezone}
				/>
			)}

			<header className="flex flex-col gap-3.5 rounded-lg border border-border bg-surface p-5 shadow-xs lg:flex-row lg:items-center lg:justify-between">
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
						{joinedEvents.length > 1 && (
							<Badge variant="blue">
								{meEventCopy.page.joinedCountBadge(joinedEvents.length)}
							</Badge>
						)}
					</div>
				</div>

				<div className="flex flex-wrap items-center gap-2.5">
					{showEventSwitcher && (
						<div className="w-full sm:w-auto sm:min-w-56">
							<label htmlFor={eventSelectId} className="sr-only">
								{meEventCopy.page.eventSelectAriaLabel}
							</label>
							<select
								id={eventSelectId}
								aria-label={meEventCopy.page.eventSelectAriaLabel}
								value={detail.slug}
								onChange={(e) => handleSwitchEvent(e.target.value)}
								className="h-9 w-full rounded-md border border-border bg-subtle px-3 text-xs font-semibold text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600"
							>
								{!sortedEvents.some((ev) => ev.slug === detail.slug) && (
									<option value={detail.slug}>{detail.name}</option>
								)}
								{sortedEvents.map((ev) => (
									<option key={ev.slug} value={ev.slug}>
										{ev.joined
											? `${ev.name} (${meEventCopy.page.joinedSuffix})`
											: ev.name}
									</option>
								))}
							</select>
						</div>
					)}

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
				</div>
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
