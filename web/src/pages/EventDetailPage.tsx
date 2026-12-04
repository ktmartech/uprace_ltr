import { eventCoverUrl } from "@shared/event-cover";
import type { EventDetail } from "@shared/events";
import { useQuery } from "@tanstack/react-query";
import {
	ArrowRight,
	BarChart3,
	Calendar,
	Check,
	ChevronLeft,
	Footprints,
} from "lucide-react";
import { lazy, type ReactNode, Suspense, useEffect } from "react";
import { Link, useParams, useSearchParams } from "react-router";
import { AuthGate } from "@/components/events/AuthGate";
import { BlockedBanner } from "@/components/events/BlockedBanner";
import { EventHeroArtwork } from "@/components/events/EventArtwork";
import {
	formatEventFullRange,
	formatEventSports,
	formatEventStatusLabel,
	mapEventStatusToPill,
} from "@/components/events/EventCard";
import { EventCover } from "@/components/events/EventCover";
import { GuestEventPreview } from "@/components/events/GuestEventPreview";
import { OverviewTab } from "@/components/events/OverviewTab";
import { ShareEventDialog } from "@/components/events/ShareEventDialog";
import { LoadError, Loading } from "@/components/Status";
import { StatusPill } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { eventsCopy } from "@/copy/events";
import { useMe } from "@/hooks/useMe";
import {
	ApiError,
	eventKeys,
	fetchEventDetail,
	fetchMyEventProgress,
} from "@/lib/api";

export interface EventDetailPageProps {
	renderBoardTab?: (detail: EventDetail) => ReactNode;
	renderMeTab?: (detail: EventDetail) => ReactNode;
	renderMyLogTab?: (detail: EventDetail) => ReactNode;
}

type EventDetailTab = "overview" | "board" | "me" | "my-log";

function parseEventTab(raw: string | null): EventDetailTab {
	if (raw === "board" || raw === "me" || raw === "my-log") {
		return raw;
	}
	return "overview";
}

function shouldRetryDetailQuery(failureCount: number, error: unknown): boolean {
	if (error instanceof ApiError && error.status < 500) {
		return false;
	}
	return failureCount < 1;
}

function EventDetailSkeleton() {
	return (
		<div role="status" aria-label={eventsCopy.detail.loadingAriaLabel}>
			<div className="h-44 w-full animate-pulse rounded-2xl bg-muted md:h-56" />
			<div className="relative z-10 -mt-9 rounded-2xl border border-border bg-surface p-5 shadow-md md:-mt-12 md:p-8">
				<div className="mb-4 flex items-center justify-between gap-3">
					<div className="h-8 w-40 animate-pulse rounded-sm bg-muted" />
					<div className="h-10 w-44 animate-pulse rounded-md bg-muted" />
				</div>
				<div className="mb-3 h-9 w-2/3 animate-pulse rounded-sm bg-muted" />
				<div className="mb-6 h-5 w-1/2 animate-pulse rounded-sm bg-muted" />
				<div className="mb-6 h-10 w-full animate-pulse rounded-sm bg-muted" />
				<div className="grid grid-cols-1 gap-3.5 sm:grid-cols-3">
					<div className="h-28 animate-pulse rounded-lg bg-muted" />
					<div className="h-28 animate-pulse rounded-lg bg-muted" />
					<div className="h-28 animate-pulse rounded-lg bg-muted" />
				</div>
			</div>
		</div>
	);
}

function EventNotFoundState() {
	return (
		<section className="mx-auto my-6 max-w-[33.75rem] rounded-xl border border-dashed border-border bg-surface px-5 py-9 text-center">
			<h1 className="font-display text-xl font-extrabold tracking-tight text-ink">
				{eventsCopy.detail.notFoundTitle}
			</h1>
			<p className="mt-2 mb-5 text-sm text-ink-muted">
				{eventsCopy.detail.notFoundDescription}
			</p>
			<Button variant="outline" asChild>
				<Link to="/events">
					<ChevronLeft aria-hidden />
					<span>{eventsCopy.detail.backToEvents}</span>
				</Link>
			</Button>
		</section>
	);
}

const LazyBoardTab = lazy(async () => ({
	default: (await import("@/components/leaderboard/BoardTab")).BoardTab,
}));

const LazyMyProgressTab = lazy(async () => ({
	default: (await import("@/components/me/MyProgressTab")).MyProgressTab,
}));

const LazyMyActivitiesTab = lazy(async () => ({
	default: (await import("@/components/me/MyActivitiesTab")).MyActivitiesTab,
}));

const LazyOrganizerSidebar = lazy(async () => ({
	default: (await import("@/components/admin/OrganizerSidebar"))
		.OrganizerSidebar,
}));

/**
 * Trang Chi tiết sự kiện (`/events/:slug`) khớp `renderEventDetailPage` (`mockup/app.js:2181`).
 * Đồng bộ tab qua `?tab=overview|board|me|my-log`; ẩn nút "Chia sẻ" tới Sprint 4 (`docs/19 §8.14`).
 */
export function EventDetailPage({
	renderBoardTab,
	renderMeTab,
	renderMyLogTab,
}: EventDetailPageProps = {}) {
	const { slug } = useParams<{ slug: string }>();
	const [searchParams, setSearchParams] = useSearchParams();
	const activeTab = parseEventTab(searchParams.get("tab"));

	const me = useMe();
	const canFetchDetail = Boolean(slug) && !me.isPending && me.data != null;

	const detailQuery = useQuery({
		queryKey: eventKeys.detail(slug ?? ""),
		queryFn: () => fetchEventDetail(slug ?? ""),
		enabled: canFetchDetail,
		retry: shouldRetryDetailQuery,
	});

	const myProgressQuery = useQuery({
		queryKey: eventKeys.myProgress(slug ?? ""),
		queryFn: () => fetchMyEventProgress(slug ?? ""),
		enabled: canFetchDetail,
		retry: shouldRetryDetailQuery,
	});

	const consentAt = me.data?.consent_at ?? null;
	const isConsentError =
		detailQuery.error instanceof ApiError &&
		detailQuery.error.code === "CONSENT_REQUIRED";
	const refetchDetail = detailQuery.refetch;
	const refetchProgress = myProgressQuery.refetch;

	useEffect(() => {
		if (consentAt !== null && isConsentError) {
			void refetchDetail();
			void refetchProgress();
		}
	}, [consentAt, isConsentError, refetchDetail, refetchProgress]);

	if (!slug) {
		return <EventNotFoundState />;
	}

	if (me.isError) {
		return <LoadError />;
	}

	const isUnauthorized =
		(detailQuery.error instanceof ApiError &&
			detailQuery.error.status === 401) ||
		(!me.isPending && me.data === null);

	if (isUnauthorized) {
		return <GuestEventPreview slug={slug} fallback={<AuthGate />} />;
	}

	if (isConsentError) {
		return <AuthGate variant="consent" />;
	}

	if (
		detailQuery.error instanceof ApiError &&
		(detailQuery.error.status === 404 || detailQuery.error.code === "NOT_FOUND")
	) {
		return <EventNotFoundState />;
	}

	if (me.isPending || detailQuery.isPending) {
		return <EventDetailSkeleton />;
	}

	if (detailQuery.isError || !detailQuery.data) {
		return <LoadError />;
	}

	const detail = detailQuery.data;
	const joinPath = `/events/${encodeURIComponent(detail.slug)}/join`;
	const blockedInfo = myProgressQuery.data?.blocked ?? null;
	const isJoinableStatus =
		detail.status === "upcoming" || detail.status === "running";

	const handleTabChange = (nextValue: string) => {
		const nextTab = parseEventTab(nextValue);
		const nextParams = new URLSearchParams(searchParams);
		nextParams.set("tab", nextTab);
		setSearchParams(nextParams);
	};

	return (
		<div>
			{detail.cover_version ? (
				// Ảnh BTC tải lên giữ đúng khung 16:9, không kéo dãn theo banner rộng
				<div className="mx-auto aspect-[16/9] w-full max-w-3xl overflow-hidden rounded-2xl border border-border bg-tint">
					<EventCover
						src={eventCoverUrl(detail.slug, detail.cover_version)}
						category={detail.category}
						title={detail.name}
					/>
				</div>
			) : (
				<div className="h-44 w-full overflow-hidden rounded-2xl border border-border bg-tint md:h-56">
					<EventHeroArtwork />
				</div>
			)}

			<div className="relative z-10 -mt-9 rounded-2xl border border-border bg-surface p-5 shadow-md md:-mt-12 md:p-8">
				{blockedInfo !== null && (
					<BlockedBanner
						blocked={blockedInfo}
						eventName={detail.name}
						timezone={detail.timezone}
					/>
				)}

				<div className="mb-3.5 flex flex-wrap items-center justify-between gap-3">
					<div className="flex flex-wrap items-center gap-2">
						<Button variant="outline" size="sm" asChild>
							<Link to="/events">
								<ChevronLeft aria-hidden />
								<span>{eventsCopy.detail.backToEvents}</span>
							</Link>
						</Button>

						<StatusPill status={mapEventStatusToPill(detail.status)}>
							{formatEventStatusLabel(detail.status, detail.grace_hours)}
						</StatusPill>
					</div>

					{isJoinableStatus && (
						<div className="flex flex-wrap items-center gap-2">
							<ShareEventDialog slug={detail.slug} eventName={detail.name} />
							{detail.joined ? (
								<Button variant="outline" asChild>
									<Link to={joinPath}>
										<Check aria-hidden />
										<span>{eventsCopy.detail.joinedManageCta}</span>
									</Link>
								</Button>
							) : (
								<Button variant="primary" asChild>
									<Link to={joinPath}>
										<span>{eventsCopy.detail.joinCta}</span>
										<ArrowRight aria-hidden />
									</Link>
								</Button>
							)}
						</div>
					)}
				</div>

				<h1 className="mb-3 font-display text-2xl leading-tight font-extrabold tracking-tight text-ink sm:text-3xl">
					{detail.name}
				</h1>

				<div className="mb-5 flex flex-wrap items-center gap-x-5 gap-y-2 text-sm text-ink-2">
					<span className="inline-flex items-center gap-1.5">
						<Calendar aria-hidden className="size-4 shrink-0 text-brand-text" />
						<strong className="font-semibold text-ink tabular-nums">
							{formatEventFullRange(
								detail.start_at,
								detail.end_at,
								detail.timezone,
							)}
						</strong>
					</span>

					<span className="inline-flex items-center gap-1.5">
						<Footprints
							aria-hidden
							className="size-4 shrink-0 text-brand-text"
						/>
						<span>
							{eventsCopy.detail.sportsLabel}{" "}
							<strong className="font-semibold text-ink">
								{formatEventSports(detail.sports)}
							</strong>
						</span>
					</span>

					<span className="inline-flex items-center gap-1.5">
						<BarChart3
							aria-hidden
							className="size-4 shrink-0 text-brand-text"
						/>
						<span>
							{eventsCopy.detail.categoryLabel}{" "}
							<strong className="font-semibold text-ink">
								{eventsCopy.categories[detail.category]}
							</strong>
						</span>
					</span>
				</div>

				{me.data?.role === "admin" && (
					<div className="mb-5">
						<Suspense fallback={null}>
							<LazyOrganizerSidebar eventSlug={detail.slug} />
						</Suspense>
					</div>
				)}

				<Tabs value={activeTab} onValueChange={handleTabChange}>
					<TabsList aria-label={eventsCopy.detail.tabsAriaLabel}>
						<TabsTrigger value="overview">
							{eventsCopy.detail.tabs.overview}
						</TabsTrigger>
						<TabsTrigger value="board">
							{eventsCopy.detail.tabs.board}
						</TabsTrigger>
						<TabsTrigger value="me">{eventsCopy.detail.tabs.me}</TabsTrigger>
						<TabsTrigger value="my-log">
							{eventsCopy.detail.tabs.myLog}
						</TabsTrigger>
					</TabsList>

					<TabsContent value="overview">
						<OverviewTab detail={detail} />
					</TabsContent>

					<TabsContent value="board">
						{renderBoardTab ? (
							renderBoardTab(detail)
						) : (
							<Suspense fallback={<Loading />}>
								<LazyBoardTab detail={detail} />
							</Suspense>
						)}
					</TabsContent>

					<TabsContent value="me">
						{renderMeTab ? (
							renderMeTab(detail)
						) : (
							<Suspense fallback={<Loading />}>
								<LazyMyProgressTab
									detail={detail}
									hideBlockedBanner
									onOpenLogTab={() => handleTabChange("my-log")}
								/>
							</Suspense>
						)}
					</TabsContent>

					<TabsContent value="my-log">
						{renderMyLogTab ? (
							renderMyLogTab(detail)
						) : (
							<Suspense fallback={<Loading />}>
								<LazyMyActivitiesTab
									detail={detail}
									isBlocked={blockedInfo !== null}
								/>
							</Suspense>
						)}
					</TabsContent>
				</Tabs>
			</div>
		</div>
	);
}
