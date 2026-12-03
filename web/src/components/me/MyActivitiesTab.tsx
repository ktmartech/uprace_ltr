import type { EventDetail } from "@shared/events";
import type { MyActivityRow } from "@shared/me";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { Search } from "lucide-react";
import { useId, useMemo, useState } from "react";
import { Link } from "react-router";
import {
	MyActivitiesTable,
	ReasonList,
	StatusBadge,
} from "@/components/me/MyActivitiesTable";
import { MeConsentGate, MeGuestGate } from "@/components/me/MyProgressTab";
import { formatDateTimeInTz } from "@/components/me/me-format";
import { Button } from "@/components/ui/button";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { meEventCopy } from "@/copy/me-event";
import { useMe } from "@/hooks/useMe";
import {
	ApiError,
	eventKeys,
	fetchMyEventActivities,
	fetchMyEventProgress,
} from "@/lib/api";

export { MyActivitiesTable, ReasonList, StatusBadge };

export type ActivityFilterValue = "all" | "valid" | "review" | "rejected";
export type ActivitySortValue = "newest" | "points_desc" | "dist_desc";

export interface MyActivitiesTabProps {
	detail: EventDetail;
	isBlocked?: boolean;
}

const DEFAULT_PAGE_LIMIT = 20;

function shouldRetryMeQuery(failureCount: number, error: unknown): boolean {
	if (error instanceof ApiError && error.status < 500) {
		return false;
	}
	return failureCount < 1;
}

function matchesActivitySearch(
	row: MyActivityRow,
	normalizedQuery: string,
	timezone: string,
): boolean {
	if (normalizedQuery.length === 0) return true;
	const reasonsText = row.reasons.map((r) => `${r.code} ${r.label}`).join(" ");
	const formattedStart = formatDateTimeInTz(row.start_time, timezone);
	const haystack = [
		meEventCopy.log.activityId(row.id),
		String(row.id),
		row.local_date,
		formattedStart,
		row.sport_type,
		row.device_name ?? "",
		reasonsText,
		row.override_reason ?? "",
	]
		.join(" ")
		.normalize("NFC")
		.toLowerCase();

	return haystack.includes(normalizedQuery);
}

function sortActivityRows(
	rows: readonly MyActivityRow[],
	sort: ActivitySortValue,
): MyActivityRow[] {
	const copyRows = [...rows];
	copyRows.sort((a, b) => {
		if (sort === "points_desc") {
			return (
				b.points_km - a.points_km || b.start_time - a.start_time || b.id - a.id
			);
		}
		if (sort === "dist_desc") {
			return (
				b.distance_km - a.distance_km ||
				b.start_time - a.start_time ||
				b.id - a.id
			);
		}
		return b.start_time - a.start_time || b.id - a.id;
	});
	return copyRows;
}

function ActivitiesSkeleton() {
	return (
		<div
			role="status"
			aria-label={meEventCopy.log.loading}
			className="overflow-hidden rounded-lg border border-border bg-surface shadow-xs"
		>
			<div className="space-y-3 border-b border-border bg-subtle p-4">
				<div className="h-8 w-64 animate-pulse rounded-sm bg-muted" />
				<div className="h-9 w-full max-w-sm animate-pulse rounded-md bg-muted" />
			</div>
			<div className="space-y-3 p-4">
				{[1, 2, 3, 4].map((item) => (
					<div key={item} className="h-14 animate-pulse rounded-sm bg-muted" />
				))}
			</div>
		</div>
	);
}

/**
 * Tab Nhật ký hoạt động của tôi (`T3.12c`, khớp `renderMyProgressTab(ev, 'log')` trong `mockup/app.js:1962-2172`).
 * Hỗ trợ phân trang con trỏ (`useInfiniteQuery`), lọc trạng thái, tìm kiếm và sắp xếp.
 */
export function MyActivitiesTab({ detail, isBlocked }: MyActivitiesTabProps) {
	const searchInputId = useId();
	const sortSelectId = useId();
	const me = useMe();

	const [filter, setFilter] = useState<ActivityFilterValue>("all");
	const [search, setSearch] = useState("");
	const [sort, setSort] = useState<ActivitySortValue>("newest");

	const isMeUnauthorized =
		me.error instanceof ApiError && me.error.status === 401;
	const isGuest =
		(!me.isPending && !me.isError && me.data === null) || isMeUnauthorized;
	const canFetchProtected = !me.isPending && !me.isError && me.data != null;

	const progressQuery = useQuery({
		queryKey: eventKeys.myProgress(detail.slug),
		queryFn: () => fetchMyEventProgress(detail.slug),
		enabled: isBlocked === undefined && canFetchProtected,
		retry: shouldRetryMeQuery,
	});

	const effectiveBlocked =
		isBlocked ??
		(progressQuery.data !== undefined && progressQuery.data.blocked !== null);

	const query = useInfiniteQuery({
		queryKey: ["events", "myActivities", detail.slug] as const,
		initialPageParam: undefined as string | undefined,
		queryFn: ({ pageParam }) =>
			fetchMyEventActivities(detail.slug, {
				cursor: pageParam,
				limit: DEFAULT_PAGE_LIMIT,
			}),
		getNextPageParam: (lastPage) => lastPage.next_cursor ?? undefined,
		enabled: canFetchProtected,
		retry: shouldRetryMeQuery,
	});

	const allRows = useMemo(
		() => query.data?.pages.flatMap((page) => page.items) ?? [],
		[query.data],
	);

	const counts = useMemo(() => {
		let valid = 0;
		let review = 0;
		let rejected = 0;
		for (const row of allRows) {
			if (row.final_status === "valid") valid += 1;
			else if (row.final_status === "review") review += 1;
			else rejected += 1;
		}
		return {
			all: allRows.length,
			valid,
			review,
			rejected,
		};
	}, [allRows]);

	const normalizedSearch = search.normalize("NFC").trim().toLowerCase();

	const filteredAndSortedRows = useMemo(() => {
		const filtered = allRows.filter((row) => {
			if (filter === "valid" && row.final_status !== "valid") return false;
			if (filter === "review" && row.final_status !== "review") return false;
			if (
				filter === "rejected" &&
				row.final_status !== "rejected" &&
				row.final_status !== "duplicate"
			) {
				return false;
			}
			return matchesActivitySearch(row, normalizedSearch, detail.timezone);
		});
		return sortActivityRows(filtered, sort);
	}, [allRows, filter, normalizedSearch, detail.timezone, sort]);

	if (isGuest) {
		return <MeGuestGate />;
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

	if (
		me.isPending ||
		query.isPending ||
		(isBlocked === undefined && progressQuery.isPending)
	) {
		return <ActivitiesSkeleton />;
	}

	if (query.isError) {
		if (query.error instanceof ApiError && query.error.status === 401) {
			return <MeGuestGate />;
		}
		if (
			query.error instanceof ApiError &&
			query.error.code === "CONSENT_REQUIRED"
		) {
			return <MeConsentGate />;
		}
		return (
			<div
				role="alert"
				className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-danger-border bg-danger-bg p-4 text-sm text-danger-text"
			>
				<span>{meEventCopy.common.loadFailed}</span>
				<Button variant="outline" size="sm" onClick={() => query.refetch()}>
					{meEventCopy.common.retry}
				</Button>
			</div>
		);
	}

	const hasActiveFilters = filter !== "all" || normalizedSearch.length > 0;

	const resetFilters = () => {
		setFilter("all");
		setSearch("");
	};

	const isJoinableStatus =
		detail.status === "upcoming" || detail.status === "running";

	return (
		<section className="overflow-hidden rounded-lg border border-border bg-surface shadow-xs">
			<div className="flex flex-col gap-3 border-b border-border bg-subtle/60 px-4 py-4 sm:px-5">
				<div className="flex flex-wrap items-center justify-between gap-3">
					<h2 className="text-base font-extrabold tracking-tight text-ink">
						{meEventCopy.log.panelTitle}
					</h2>
					<SegmentedControl<ActivityFilterValue>
						ariaLabel={meEventCopy.log.filterAriaLabel}
						variant="surface"
						size="sm"
						value={filter}
						onValueChange={setFilter}
						options={[
							{
								value: "all",
								label: meEventCopy.log.filters.all,
								count: counts.all,
							},
							{
								value: "valid",
								label: meEventCopy.log.filters.valid,
								count: counts.valid,
							},
							{
								value: "review",
								label: meEventCopy.log.filters.review,
								count: counts.review,
							},
							{
								value: "rejected",
								label: meEventCopy.log.filters.rejected,
								count: counts.rejected,
							},
						]}
					/>
				</div>

				<div className="flex flex-wrap items-center justify-between gap-3">
					<div className="relative min-w-52 flex-1 sm:max-w-sm">
						<Search
							aria-hidden
							className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-ink-faint"
						/>
						<input
							id={searchInputId}
							type="search"
							aria-label={meEventCopy.log.searchAriaLabel}
							placeholder={meEventCopy.log.searchPlaceholder}
							value={search}
							onChange={(e) => setSearch(e.target.value)}
							className="h-9 w-full rounded-md border border-border bg-surface pl-9 pr-3 text-sm text-ink placeholder:text-ink-faint"
						/>
					</div>

					<div className="flex items-center gap-2">
						<label
							htmlFor={sortSelectId}
							className="text-xs font-medium text-ink-muted"
						>
							{meEventCopy.log.sortLabel}
						</label>
						<select
							id={sortSelectId}
							value={sort}
							onChange={(e) => {
								const next = e.target.value;
								if (
									next === "newest" ||
									next === "points_desc" ||
									next === "dist_desc"
								) {
									setSort(next);
								}
							}}
							className="h-9 rounded-sm border border-border bg-surface px-2.5 text-xs font-semibold text-ink-2"
						>
							<option value="newest">{meEventCopy.log.sorts.newest}</option>
							<option value="points_desc">
								{meEventCopy.log.sorts.points_desc}
							</option>
							<option value="dist_desc">
								{meEventCopy.log.sorts.dist_desc}
							</option>
						</select>
					</div>
				</div>
			</div>

			{filteredAndSortedRows.length === 0 ? (
				<div className="px-5 py-10 text-center">
					{allRows.length === 0 && !hasActiveFilters && !query.hasNextPage ? (
						!detail.joined ? (
							<>
								<p className="text-sm font-bold text-ink">
									{meEventCopy.notJoined.heading}
								</p>
								<p className="mx-auto mt-1.5 max-w-md text-xs text-ink-muted">
									{meEventCopy.notJoined.description}
								</p>
								{isJoinableStatus && !effectiveBlocked && (
									<div className="mt-4">
										<Button asChild>
											<Link
												to={`/events/${encodeURIComponent(detail.slug)}/join`}
											>
												{meEventCopy.notJoined.cta}
											</Link>
										</Button>
									</div>
								)}
							</>
						) : (
							<>
								<p className="text-sm font-bold text-ink">
									{meEventCopy.log.emptyNoActivitiesTitle}
								</p>
								<p className="mx-auto mt-1.5 max-w-md text-xs text-ink-muted">
									{meEventCopy.log.emptyNoActivitiesHint}
								</p>
							</>
						)
					) : (
						<>
							<p className="text-sm font-bold text-ink">
								{meEventCopy.log.emptyFilteredTitle}
							</p>
							<p className="mx-auto mt-1.5 mb-3.5 max-w-md text-xs text-ink-muted">
								{meEventCopy.log.emptyFilteredHint}
							</p>
							{hasActiveFilters && (
								<Button variant="outline" size="sm" onClick={resetFilters}>
									{meEventCopy.log.resetFilters}
								</Button>
							)}
						</>
					)}
				</div>
			) : (
				<MyActivitiesTable
					rows={filteredAndSortedRows}
					timezone={detail.timezone}
					eventSlug={detail.slug}
					isBlocked={effectiveBlocked}
				/>
			)}

			{(allRows.length > 0 || query.hasNextPage) && (
				<div className="flex flex-wrap items-center justify-between gap-3 border-t border-border bg-subtle/60 px-4 py-3 text-xs text-ink-muted sm:px-5">
					<span className="tabular-nums">
						{meEventCopy.log.showingCount(filteredAndSortedRows.length)}
					</span>
					{query.hasNextPage && (
						<Button
							variant="outline"
							size="sm"
							onClick={() => query.fetchNextPage()}
							disabled={query.isFetchingNextPage}
						>
							{query.isFetchingNextPage
								? meEventCopy.log.loadingMore
								: meEventCopy.log.loadMore}
						</Button>
					)}
				</div>
			)}
		</section>
	);
}
