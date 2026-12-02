import { useQuery } from "@tanstack/react-query";
import { Calendar, Search } from "lucide-react";
import { useEffect, useId, useMemo, useState } from "react";
import { AuthGate } from "@/components/events/AuthGate";
import { ClubDashboard } from "@/components/events/ClubDashboard";
import { deriveEventCode, EventCard } from "@/components/events/EventCard";
import {
	EventFilters,
	type EventStatusFilter,
} from "@/components/events/EventFilters";
import { FeaturedCarousel } from "@/components/events/FeaturedCarousel";
import { LoadError } from "@/components/Status";
import { Button } from "@/components/ui/button";
import { eventsCopy } from "@/copy/events";
import { useMe } from "@/hooks/useMe";
import { ApiError, eventKeys, fetchEvents } from "@/lib/api";

function shouldRetryEventQuery(failureCount: number, error: unknown): boolean {
	if (error instanceof ApiError && error.status < 500) {
		return false;
	}
	return failureCount < 1;
}

function EventsPageSkeleton() {
	return (
		<div
			role="status"
			aria-label={eventsCopy.list.loadingAriaLabel}
			className="space-y-9"
		>
			<div className="rounded-2xl border border-border bg-surface p-5 shadow-sm md:p-8">
				<div className="mb-5 space-y-2">
					<div className="h-7 w-48 animate-pulse rounded-sm bg-muted" />
					<div className="h-4 w-72 max-w-full animate-pulse rounded-sm bg-muted" />
				</div>
				<div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
					<div className="h-72 animate-pulse rounded-lg bg-muted" />
					<div className="hidden h-72 animate-pulse rounded-lg bg-muted md:block" />
					<div className="hidden h-72 animate-pulse rounded-lg bg-muted lg:block" />
				</div>
			</div>

			<div className="space-y-5">
				<div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
					<div className="h-7 w-40 animate-pulse rounded-sm bg-muted" />
					<div className="flex gap-2.5">
						<div className="h-10 w-64 animate-pulse rounded-md bg-muted" />
						<div className="h-10 w-44 animate-pulse rounded-md bg-muted" />
					</div>
				</div>
				<div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-4">
					<div className="h-72 animate-pulse rounded-lg bg-muted" />
					<div className="h-72 animate-pulse rounded-lg bg-muted" />
					<div className="h-72 animate-pulse rounded-lg bg-muted" />
					<div className="h-72 animate-pulse rounded-lg bg-muted" />
				</div>
			</div>
		</div>
	);
}

/**
 * Trang Danh sách sự kiện (`/events`) khớp `renderEventsPage` (`mockup/app.js:1124`).
 * Lọc theo từ khoá + trạng thái ngay trên bộ nhớ cache (0 API thừa); ẩn `renderClubDashboard` tới Sprint 4 (`docs/19 §8.14`).
 */
export function EventsPage() {
	const allEventsHeadingId = useId();
	const me = useMe();
	const eventsQuery = useQuery({
		queryKey: eventKeys.list(),
		queryFn: fetchEvents,
		enabled: !me.isPending && me.data != null,
		retry: shouldRetryEventQuery,
	});

	const [search, setSearch] = useState("");
	const [statusFilter, setStatusFilter] = useState<EventStatusFilter>("all");

	const consentAt = me.data?.consent_at ?? null;
	const isConsentError =
		eventsQuery.error instanceof ApiError &&
		eventsQuery.error.code === "CONSENT_REQUIRED";
	const refetchEvents = eventsQuery.refetch;

	useEffect(() => {
		if (consentAt !== null && isConsentError) {
			void refetchEvents();
		}
	}, [consentAt, isConsentError, refetchEvents]);

	const events = eventsQuery.data?.events ?? [];

	const filteredEvents = useMemo(() => {
		const q = search.normalize("NFC").trim().toLowerCase();
		return events.filter((ev) => {
			if (statusFilter !== "all") {
				if (statusFilter === "ended") {
					if (ev.status !== "awaiting_finalize" && ev.status !== "finalized") {
						return false;
					}
				} else if (ev.status !== statusFilter) {
					return false;
				}
			}

			if (q.length > 0) {
				const nameMatch = ev.name.toLowerCase().includes(q);
				const slugMatch = ev.slug.toLowerCase().includes(q);
				const codeMatch = deriveEventCode(ev.slug).toLowerCase().includes(q);
				if (!nameMatch && !slugMatch && !codeMatch) {
					return false;
				}
			}

			return true;
		});
	}, [events, search, statusFilter]);

	if (me.isError) {
		return <LoadError />;
	}

	const isUnauthorized =
		(eventsQuery.error instanceof ApiError &&
			eventsQuery.error.status === 401) ||
		(!me.isPending && me.data === null);

	if (isUnauthorized) {
		return <AuthGate />;
	}

	if (isConsentError) {
		return <AuthGate variant="consent" />;
	}

	if (me.isPending || eventsQuery.isPending) {
		return <EventsPageSkeleton />;
	}

	if (eventsQuery.isError) {
		return <LoadError />;
	}

	if (events.length === 0) {
		return (
			<section className="mx-auto my-6 max-w-[33.75rem] rounded-xl border border-dashed border-border bg-surface px-5 py-9 text-center">
				<div className="mx-auto mb-3 grid size-11 place-items-center rounded-md bg-tint text-brand-text">
					<Calendar aria-hidden className="size-5" />
				</div>
				<h1 className="font-display text-lg font-bold text-ink">
					{eventsCopy.list.noEventsTitle}
				</h1>
				<p className="mt-2 text-sm text-ink-muted">
					{eventsCopy.list.noEventsDescription}
				</p>
			</section>
		);
	}

	const handleResetFilters = () => {
		setSearch("");
		setStatusFilter("all");
	};

	return (
		<div>
			<h1 className="sr-only">{eventsCopy.list.pageHeading}</h1>
			<FeaturedCarousel events={events} />

			<ClubDashboard />

			<section aria-labelledby={allEventsHeadingId} className="mt-9">
				<EventFilters
					search={search}
					onSearchChange={setSearch}
					status={statusFilter}
					onStatusChange={setStatusFilter}
					headingId={allEventsHeadingId}
				/>

				{filteredEvents.length > 0 ? (
					<div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-4">
						{filteredEvents.map((ev) => (
							<EventCard key={ev.slug} event={ev} />
						))}
					</div>
				) : (
					<div className="mx-auto my-4 max-w-[33.75rem] rounded-xl border border-dashed border-border bg-surface px-5 py-9 text-center">
						<div className="mx-auto mb-2.5 grid size-10 place-items-center text-ink-faint">
							<Search aria-hidden className="size-6" />
						</div>
						<h3 className="text-base font-bold text-ink">
							{eventsCopy.filters.emptyTitle}
						</h3>
						<p className="mt-2 mb-4 text-sm text-ink-muted">
							{eventsCopy.filters.emptyDescription}
						</p>
						<Button variant="outline" onClick={handleResetFilters}>
							{eventsCopy.filters.resetCta}
						</Button>
					</div>
				)}
			</section>
		</div>
	);
}
