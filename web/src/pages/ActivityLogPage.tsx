import type {
	ActivityLogAdminRow,
	ActivityLogQuery,
	ActivityLogRow,
} from "@shared/activities";
import type { EventSummary } from "@shared/events";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { Calendar, Lock, Search } from "lucide-react";
import { type KeyboardEvent, useEffect, useId, useMemo, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { AuthGate } from "@/components/events/AuthGate";
import { UserAvatar } from "@/components/Layout";
import { formatKm } from "@/components/me/me-format";
import { LoadError } from "@/components/Status";
import { PoweredByStrava } from "@/components/StravaBrand";
import {
	Badge,
	StatusPill,
	type StatusPillStatus,
} from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { copy } from "@/copy";
import {
	activitiesCopy,
	formatActivityIdBadge,
	formatDurationHms,
	formatPaceMmSs,
	formatSportLabelVi,
} from "@/copy/activities";
import { formatIsoDateVi } from "@/copy/leaderboard";
import { useMe } from "@/hooks/useMe";
import {
	ApiError,
	eventKeys,
	fetchClubActivities,
	fetchEventDetail,
	fetchEvents,
} from "@/lib/api";
import { cn } from "@/lib/utils";

type StatusFilterOption =
	| "all"
	| "valid"
	| "processing"
	| "review"
	| "rejected"
	| "duplicate";

function shouldRetryActivityQuery(
	failureCount: number,
	error: unknown,
): boolean {
	if (error instanceof ApiError && error.status < 500) {
		return false;
	}
	return failureCount < 1;
}

function isAdminLogRow(row: ActivityLogRow): row is ActivityLogAdminRow {
	return "risk_score" in row;
}

function pickDefaultEventSlug(events: readonly EventSummary[]): string {
	const preferredStatuses: readonly EventSummary["status"][] = [
		"running",
		"grace",
		"awaiting_finalize",
		"finalized",
	];
	for (const status of preferredStatuses) {
		const joined = events.find((ev) => ev.status === status && ev.joined);
		if (joined) return joined.slug;
		const found = events.find((ev) => ev.status === status);
		if (found) return found.slug;
	}
	const anyJoined = events.find((ev) => ev.joined);
	if (anyJoined) return anyJoined.slug;
	return events[0]?.slug ?? "";
}

function mapLogRowStatusPill(row: ActivityLogRow): {
	pill: StatusPillStatus;
	label: string;
} {
	if (isAdminLogRow(row) && row.final_status === "review") {
		return { pill: "warn", label: activitiesCopy.status.review };
	}
	switch (row.status) {
		case "valid":
			return { pill: "ok", label: activitiesCopy.status.valid };
		case "processing":
			return { pill: "warn", label: activitiesCopy.status.processing };
		case "duplicate":
			return { pill: "neutral", label: activitiesCopy.status.duplicate };
		default:
			return { pill: "danger", label: activitiesCopy.status.rejected };
	}
}

function ActivityLogSkeleton() {
	return (
		<div
			role="status"
			aria-label={activitiesCopy.common.loading}
			className="space-y-4"
		>
			<div className="h-20 animate-pulse rounded-xl border border-border bg-surface p-5" />
			<div className="h-14 animate-pulse rounded-xl border border-border bg-surface p-4" />
			<div className="space-y-2 rounded-xl border border-border bg-surface p-4">
				{[1, 2, 3, 4, 5].map((item) => (
					<div key={item} className="h-14 animate-pulse rounded-md bg-muted" />
				))}
			</div>
		</div>
	);
}

/**
 * Trang Nhật ký hoạt động CLB (`/activities?event=<slug>`, `T4.10` + `T4.15`, `docs/13 §5`).
 * Hỗ trợ lọc theo sự kiện, từ khoá, đội, trạng thái, phân trang cursor và che dữ liệu `is_private`.
 */
export function ActivityLogPage() {
	const eventSelectId = useId();
	const searchInputId = useId();
	const teamSelectId = useId();
	const statusSelectId = useId();

	const navigate = useNavigate();
	const [searchParams, setSearchParams] = useSearchParams();
	const me = useMe();

	const [searchInput, setSearchInput] = useState("");
	const [selectedTeam, setSelectedTeam] = useState<string>("all");
	const [statusFilter, setStatusFilter] = useState<StatusFilterOption>("all");

	const canFetch = !me.isPending && !me.isError && me.data != null;
	const isAdmin = me.data?.role === "admin";

	const eventsQuery = useQuery({
		queryKey: eventKeys.list(),
		queryFn: fetchEvents,
		enabled: canFetch,
		retry: shouldRetryActivityQuery,
	});

	const events = eventsQuery.data?.events ?? [];
	const rawEventParam = searchParams.get("event")?.trim() || null;
	const defaultSlug = useMemo(() => pickDefaultEventSlug(events), [events]);
	const selectedSlug = rawEventParam ?? defaultSlug;

	const selectedEventSummary = useMemo(
		() => events.find((ev) => ev.slug === selectedSlug) ?? null,
		[events, selectedSlug],
	);

	const eventDetailQuery = useQuery({
		queryKey: eventKeys.detail(selectedSlug),
		queryFn: () => fetchEventDetail(selectedSlug),
		enabled: canFetch && selectedSlug.length > 0,
		retry: shouldRetryActivityQuery,
	});

	const queryFilterParams = useMemo<Partial<ActivityLogQuery>>(() => {
		const trimmedQ = searchInput.normalize("NFC").trim();
		const parsedTeam = Number(selectedTeam);
		const validTeam =
			selectedTeam !== "all" && Number.isInteger(parsedTeam) && parsedTeam > 0
				? parsedTeam
				: undefined;
		const validStatus =
			statusFilter === "all"
				? undefined
				: statusFilter === "review" && !isAdmin
					? undefined
					: statusFilter;

		return {
			...(trimmedQ.length > 0 ? { q: trimmedQ } : {}),
			...(validTeam !== undefined ? { team: validTeam } : {}),
			...(validStatus !== undefined ? { status: validStatus } : {}),
		};
	}, [isAdmin, searchInput, selectedTeam, statusFilter]);

	const logQuery = useInfiniteQuery({
		queryKey: eventKeys.clubActivities(selectedSlug, queryFilterParams),
		initialPageParam: undefined as string | undefined,
		queryFn: ({ pageParam }) =>
			fetchClubActivities(selectedSlug, {
				...queryFilterParams,
				...(pageParam ? { cursor: pageParam } : {}),
			}),
		getNextPageParam: (lastPage) => lastPage.next_cursor ?? undefined,
		enabled: canFetch && selectedSlug.length > 0,
		retry: shouldRetryActivityQuery,
	});

	const consentAt = me.data?.consent_at ?? null;
	const isConsentError =
		(eventsQuery.error instanceof ApiError &&
			eventsQuery.error.code === "CONSENT_REQUIRED") ||
		(logQuery.error instanceof ApiError &&
			logQuery.error.code === "CONSENT_REQUIRED");

	const refetchEvents = eventsQuery.refetch;
	const refetchLog = logQuery.refetch;

	useEffect(() => {
		if (consentAt !== null && isConsentError) {
			void refetchEvents();
			void refetchLog();
		}
	}, [consentAt, isConsentError, refetchEvents, refetchLog]);

	if (me.isError) {
		return <LoadError />;
	}

	const isUnauthorized =
		(!me.isPending && me.data === null) ||
		(eventsQuery.error instanceof ApiError &&
			eventsQuery.error.status === 401) ||
		(logQuery.error instanceof ApiError && logQuery.error.status === 401);

	if (isUnauthorized) {
		return <AuthGate />;
	}

	if (isConsentError) {
		return <AuthGate variant="consent" />;
	}

	if (me.isPending || (selectedSlug.length === 0 && eventsQuery.isPending)) {
		return <ActivityLogSkeleton />;
	}

	if (selectedSlug.length === 0) {
		if (eventsQuery.isError) {
			return <LoadError />;
		}
		return (
			<section className="mx-auto my-6 max-w-xl rounded-xl border border-dashed border-border bg-surface px-5 py-9 text-center">
				<div className="mx-auto mb-3 grid size-11 place-items-center rounded-md bg-tint text-brand-text">
					<Calendar aria-hidden className="size-5" />
				</div>
				<h1 className="font-display text-lg font-bold text-ink">
					{activitiesCopy.log.noEventsTitle}
				</h1>
				<p className="mt-2 text-sm text-ink-muted">
					{activitiesCopy.log.noEventsDescription}
				</p>
			</section>
		);
	}

	const isLogOffError =
		logQuery.error instanceof ApiError &&
		logQuery.error.code === "ACTIVITY_LOG_OFF";

	const firstPage = logQuery.data?.pages[0];
	const isVisibilityOffForMember =
		firstPage?.visibility === "off" && firstPage.tier !== "admin";

	const eventDisplayName =
		eventDetailQuery.data?.name ?? selectedEventSummary?.name ?? selectedSlug;

	const teams = eventDetailQuery.data?.has_teams
		? eventDetailQuery.data.teams
		: [];
	const showTeamFilter =
		teams.length > 0 || Boolean(selectedEventSummary?.has_teams);

	const allRows: ActivityLogRow[] =
		logQuery.data?.pages.flatMap((page) => page.items) ?? [];
	const isTierAdmin = firstPage?.tier === "admin";

	const handleEventChange = (nextSlug: string) => {
		setSelectedTeam("all");
		setSearchParams(
			(prev) => {
				const next = new URLSearchParams(prev);
				next.set("event", nextSlug);
				return next;
			},
			{ replace: true },
		);
	};

	const handleResetFilters = () => {
		setSearchInput("");
		setSelectedTeam("all");
		setStatusFilter("all");
	};

	const openRowDetail = (activityId: number) => {
		navigate(
			`/activities/${activityId}?event=${encodeURIComponent(selectedSlug)}`,
		);
	};

	const handleRowKeyDown = (
		event: KeyboardEvent<HTMLTableRowElement>,
		activityId: number,
	) => {
		if (event.target !== event.currentTarget) return;
		if (event.key === "Enter" || event.key === " ") {
			event.preventDefault();
			openRowDetail(activityId);
		}
	};

	const hasActiveFilters =
		searchInput.trim().length > 0 ||
		selectedTeam !== "all" ||
		statusFilter !== "all";

	return (
		<div className="space-y-5">
			<header className="rounded-2xl border border-border bg-surface p-5 shadow-xs sm:p-6">
				<div className="flex flex-wrap items-start justify-between gap-3">
					<div>
						<h1 className="font-display text-2xl font-extrabold tracking-tight text-ink">
							{activitiesCopy.log.title}
						</h1>
						<p className="mt-1 text-sm text-ink-2">
							<span>{activitiesCopy.log.subtitlePrefix} </span>
							<strong className="font-bold text-ink">{eventDisplayName}</strong>
						</p>
						<p className="mt-2 max-w-3xl text-xs leading-relaxed text-ink-muted">
							{activitiesCopy.log.privacyNotice}
						</p>
					</div>

					<div className="w-full sm:w-auto sm:min-w-64">
						<label htmlFor={eventSelectId} className="sr-only">
							{activitiesCopy.log.eventSelectAriaLabel}
						</label>
						<select
							id={eventSelectId}
							aria-label={activitiesCopy.log.eventSelectAriaLabel}
							value={selectedSlug}
							onChange={(e) => handleEventChange(e.target.value)}
							className="h-10 w-full rounded-md border border-border bg-subtle px-3 text-sm font-semibold text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600"
						>
							{events.length === 0 ? (
								<option value={selectedSlug}>{eventDisplayName}</option>
							) : (
								<>
									{!events.some((ev) => ev.slug === selectedSlug) && (
										<option value={selectedSlug}>{eventDisplayName}</option>
									)}
									{events.map((ev) => (
										<option key={ev.slug} value={ev.slug}>
											{ev.joined && events.length > 1
												? `${ev.name} (${activitiesCopy.log.joinedSuffix})`
												: ev.name}
										</option>
									))}
								</>
							)}
						</select>
					</div>
				</div>
			</header>

			{isLogOffError || isVisibilityOffForMember ? (
				<section className="mx-auto my-6 max-w-xl rounded-xl border border-dashed border-border bg-surface px-6 py-9 text-center">
					<div className="mx-auto mb-3.5 grid size-11 place-items-center rounded-md bg-tint text-brand-text">
						<Lock aria-hidden className="size-5" />
					</div>
					<h2 className="font-display text-lg font-extrabold tracking-tight text-ink">
						{activitiesCopy.log.logOffTitle}
					</h2>
					<p className="mx-auto mt-2 max-w-md text-sm text-ink-muted">
						{activitiesCopy.log.logOffDescription}
					</p>
					<div className="mt-5">
						<Button variant="outline" asChild>
							<Link
								to={`/events/${encodeURIComponent(selectedSlug)}?tab=my-log`}
							>
								<span>{eventDisplayName}</span>
							</Link>
						</Button>
					</div>
				</section>
			) : (
				<section className="overflow-hidden rounded-2xl border border-border bg-surface shadow-xs">
					<div className="flex flex-wrap items-center gap-2.5 border-b border-border bg-subtle p-4">
						<div className="relative min-w-56 flex-1">
							<Search
								aria-hidden
								className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-ink-faint"
							/>
							<label htmlFor={searchInputId} className="sr-only">
								{activitiesCopy.log.searchAriaLabel}
							</label>
							<input
								id={searchInputId}
								type="search"
								aria-label={activitiesCopy.log.searchAriaLabel}
								placeholder={activitiesCopy.log.searchPlaceholder}
								value={searchInput}
								onChange={(e) => setSearchInput(e.target.value)}
								className="h-10 w-full rounded-md border border-border bg-surface pr-3 pl-9 text-sm text-ink placeholder:text-ink-faint focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600"
							/>
						</div>

						{showTeamFilter && (
							<div>
								<label htmlFor={teamSelectId} className="sr-only">
									{activitiesCopy.log.teamSelectAriaLabel}
								</label>
								<select
									id={teamSelectId}
									aria-label={activitiesCopy.log.teamSelectAriaLabel}
									value={selectedTeam}
									onChange={(e) => setSelectedTeam(e.target.value)}
									className="h-10 rounded-md border border-border bg-surface px-3 text-sm font-medium text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600"
								>
									<option value="all">{activitiesCopy.log.teamAll}</option>
									{teams.map((team) => (
										<option key={team.id} value={String(team.id)}>
											{team.name}
										</option>
									))}
								</select>
							</div>
						)}

						<div>
							<label htmlFor={statusSelectId} className="sr-only">
								{activitiesCopy.log.statusSelectAriaLabel}
							</label>
							<select
								id={statusSelectId}
								aria-label={activitiesCopy.log.statusSelectAriaLabel}
								value={statusFilter}
								onChange={(e) =>
									setStatusFilter(e.target.value as StatusFilterOption)
								}
								className="h-10 rounded-md border border-border bg-surface px-3 text-sm font-medium text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600"
							>
								<option value="all">
									{activitiesCopy.log.statusOptions.all}
								</option>
								<option value="valid">
									{activitiesCopy.log.statusOptions.valid}
								</option>
								<option value="processing">
									{activitiesCopy.log.statusOptions.processing}
								</option>
								{isAdmin && (
									<option value="review">
										{activitiesCopy.log.statusOptions.review}
									</option>
								)}
								<option value="rejected">
									{activitiesCopy.log.statusOptions.rejected}
								</option>
								<option value="duplicate">
									{activitiesCopy.log.statusOptions.duplicate}
								</option>
							</select>
						</div>
					</div>

					{logQuery.isPending ? (
						<div className="p-5">
							<ActivityLogSkeleton />
						</div>
					) : logQuery.isError ? (
						<div
							role="alert"
							className="m-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-danger-border bg-danger-bg p-4 text-sm text-danger-text"
						>
							<span>{activitiesCopy.common.loadFailed}</span>
							<Button
								variant="outline"
								size="sm"
								onClick={() => void logQuery.refetch()}
							>
								{activitiesCopy.common.retry}
							</Button>
						</div>
					) : allRows.length === 0 ? (
						<div className="px-5 py-10 text-center">
							<h2 className="text-base font-bold text-ink">
								{activitiesCopy.log.emptyTitle}
							</h2>
							<p className="mt-1.5 text-sm text-ink-muted">
								{activitiesCopy.log.emptyDescription}
							</p>
							{hasActiveFilters && (
								<div className="mt-4">
									<Button
										variant="outline"
										size="sm"
										onClick={handleResetFilters}
									>
										{activitiesCopy.log.resetFilters}
									</Button>
								</div>
							)}
						</div>
					) : (
						<div className="overflow-x-auto">
							<table
								aria-label={activitiesCopy.log.tableAriaLabel}
								className="w-full border-collapse text-left text-sm"
							>
								<thead>
									<tr className="border-b border-border bg-subtle text-xs font-bold uppercase tracking-wide text-ink-muted">
										<th className="px-4 py-3">
											{activitiesCopy.log.columns.athlete}
										</th>
										<th className="px-4 py-3">
											{activitiesCopy.log.columns.activity}
										</th>
										<th className="px-4 py-3 text-right">
											{activitiesCopy.log.columns.distanceTime}
										</th>
										<th className="px-4 py-3 text-right">
											{activitiesCopy.log.columns.pace}
										</th>
										<th className="px-4 py-3 text-right">
											{activitiesCopy.log.columns.points}
										</th>
										<th className="px-4 py-3">
											{activitiesCopy.log.columns.status}
										</th>
										{isTierAdmin && (
											<th className="px-4 py-3 text-right">
												{activitiesCopy.log.columns.risk}
											</th>
										)}
									</tr>
								</thead>
								<tbody className="divide-y divide-border-subtle">
									{allRows.map((row) => {
										const dateText = formatIsoDateVi(row.local_date);
										const statusMeta = mapLogRowStatusPill(row);
										const adminRow = isAdminLogRow(row) ? row : null;
										const isMaskedPrivate = row.is_private;
										const canOpenDetail =
											isTierAdmin ||
											!row.is_private ||
											row.user_id === me.data?.id;

										return (
											<tr
												key={row.id}
												tabIndex={canOpenDetail ? 0 : undefined}
												aria-label={
													canOpenDetail
														? activitiesCopy.log.openRowAriaLabel(
																row.display_name,
																dateText,
															)
														: undefined
												}
												onClick={
													canOpenDetail
														? () => openRowDetail(row.id)
														: undefined
												}
												onKeyDown={
													canOpenDetail
														? (e) => handleRowKeyDown(e, row.id)
														: undefined
												}
												className={
													canOpenDetail
														? "cursor-pointer transition-colors duration-[var(--duration-fast)] hover:bg-subtle focus-visible:bg-tint"
														: "transition-colors duration-[var(--duration-fast)]"
												}
											>
												<td className="px-4 py-3.5">
													<div className="flex items-center gap-2.5">
														<UserAvatar
															src={row.avatar_url}
															alt={copy.me.avatarAlt(row.display_name)}
															width={32}
															height={32}
															lazy
															imgClassName="size-8 shrink-0 rounded-full object-cover"
															fallbackClassName="grid size-8 shrink-0 place-items-center rounded-full border border-brand-100 bg-tint text-brand-text"
															iconClassName="size-4"
														/>
														<div className="min-w-0">
															<div className="truncate font-bold text-ink">
																{row.display_name}
															</div>
															<div className="truncate text-xs text-ink-muted">
																{row.team_name ??
																	activitiesCopy.common.freeAthlete}
															</div>
														</div>
													</div>
												</td>

												<td className="px-4 py-3.5">
													{isMaskedPrivate ? (
														<div>
															<Badge variant="neutral">
																<Lock aria-hidden />
																<span>
																	{activitiesCopy.common.privateBadge}
																</span>
															</Badge>
															<div className="mt-1 text-xs text-ink-muted tabular-nums">
																<span>{dateText}</span>
															</div>
														</div>
													) : (
														<div>
															<span className="font-bold text-ink">
																{adminRow?.name?.trim() ||
																	formatSportLabelVi(row.sport_type)}
															</span>
															<div className="mt-0.5 text-xs text-ink-muted tabular-nums">
																<span>
																	{formatSportLabelVi(row.sport_type)} ·{" "}
																	{dateText}
																</span>
																{" · "}
																<span>{formatActivityIdBadge(row.id)}</span>
																{adminRow?.device_name && (
																	<>
																		{" · "}
																		<span>{adminRow.device_name}</span>
																	</>
																)}
															</div>
														</div>
													)}
												</td>

												<td className="px-4 py-3.5 text-right tabular-nums">
													{isMaskedPrivate || row.distance_km === null ? (
														<span className="text-ink-muted">
															{activitiesCopy.common.dash}
														</span>
													) : (
														<div>
															<div className="font-bold text-ink">
																{formatKm(row.distance_km)}{" "}
																{activitiesCopy.common.kmUnit}
															</div>
															<div className="text-xs text-ink-muted">
																{formatDurationHms(row.moving_time_s)}
															</div>
														</div>
													)}
												</td>

												<td className="px-4 py-3.5 text-right tabular-nums">
													{isMaskedPrivate || row.pace_s_per_km === null ? (
														<span className="text-ink-muted">
															{activitiesCopy.common.dash}
														</span>
													) : (
														<span className="font-medium text-ink">
															{formatPaceMmSs(row.pace_s_per_km)}
															{activitiesCopy.common.paceUnit}
														</span>
													)}
												</td>

												<td className="px-4 py-3.5 text-right tabular-nums">
													{isMaskedPrivate || row.points_km === null ? (
														<span className="text-ink-muted">
															{activitiesCopy.common.dash}
														</span>
													) : (
														<div className="inline-flex flex-wrap items-center justify-end gap-1.5">
															<span
																className={cn(
																	"font-bold",
																	row.points_km > 0
																		? "text-ok-text"
																		: "text-ink-muted",
																)}
															>
																{row.points_km > 0
																	? activitiesCopy.log.pointsPositive(
																			formatKm(row.points_km),
																		)
																	: activitiesCopy.log.pointsZero}
															</span>
															{row.multiplier !== null &&
																row.multiplier > 1 && (
																	<Badge variant="blue">
																		{activitiesCopy.log.multiplierBadge(
																			row.multiplier,
																		)}
																	</Badge>
																)}
														</div>
													)}
												</td>

												<td className="px-4 py-3.5">
													<StatusPill status={statusMeta.pill}>
														{statusMeta.label}
													</StatusPill>
												</td>

												{isTierAdmin && (
													<td className="px-4 py-3.5 text-right tabular-nums">
														{adminRow ? (
															<div className="flex flex-col items-end gap-1">
																<Badge
																	variant={
																		adminRow.risk_score >= 50
																			? "danger"
																			: adminRow.risk_score > 0
																				? "warn"
																				: "neutral"
																	}
																>
																	{adminRow.risk_score}
																</Badge>
																{adminRow.reasons.length > 0 && (
																	<div className="flex flex-wrap justify-end gap-1">
																		{adminRow.reasons.map((reason) => (
																			<Badge
																				key={reason.code}
																				variant={
																					reason.kind === "reject"
																						? "danger"
																						: reason.kind === "review"
																							? "warn"
																							: "neutral"
																				}
																			>
																				{reason.code}
																			</Badge>
																		))}
																	</div>
																)}
															</div>
														) : (
															<span className="text-ink-muted">
																{activitiesCopy.common.dash}
															</span>
														)}
													</td>
												)}
											</tr>
										);
									})}
								</tbody>
							</table>
						</div>
					)}

					<div className="flex flex-wrap items-center justify-between gap-3 border-t border-border bg-subtle px-4 py-3">
						<PoweredByStrava />

						{logQuery.hasNextPage && (
							<Button
								variant="outline"
								size="sm"
								onClick={() => void logQuery.fetchNextPage()}
								disabled={logQuery.isFetchingNextPage}
							>
								{logQuery.isFetchingNextPage
									? activitiesCopy.log.loadingMore
									: activitiesCopy.log.loadMore}
							</Button>
						)}
					</div>
				</section>
			)}
		</div>
	);
}
