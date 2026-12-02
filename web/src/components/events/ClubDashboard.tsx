import { useQuery } from "@tanstack/react-query";
import { useId } from "react";
import { Link } from "react-router";
import {
	deriveEventCode,
	formatEventStatusLabel,
	formatInt,
	mapEventStatusToPill,
} from "@/components/events/EventCard";
import { Badge, StatusPill } from "@/components/ui/badge";
import { eventsCopy } from "@/copy/events";
import { ApiError, fetchStatsOverview, statsKeys } from "@/lib/api";
import { cn } from "@/lib/utils";

function shouldRetryOverview(failureCount: number, error: unknown): boolean {
	if (error instanceof ApiError && error.status < 500) {
		return false;
	}
	return failureCount < 1;
}

function formatDayMonth(isoDate: string): string {
	const parts = isoDate.split("-");
	if (parts.length === 3 && parts[2] && parts[1]) {
		return `${parts[2]}/${parts[1]}`;
	}
	return isoDate;
}

function DashboardKpi({
	label,
	value,
	unit,
	sub,
}: {
	label: string;
	value: string;
	unit?: string;
	sub: string;
}) {
	return (
		<div className="rounded-lg border border-border-subtle bg-subtle px-4 py-3.5">
			<div className="font-display text-2xl font-extrabold tracking-tight text-ink tabular-nums leading-tight">
				{value}
				{unit && (
					<small className="ml-0.5 font-sans text-xs font-semibold tracking-normal text-ink-muted">
						{unit}
					</small>
				)}
			</div>
			<div className="mt-1 text-xs font-bold uppercase tracking-wide text-ink-2">
				{label}
			</div>
			<div className="mt-0.5 text-xs text-ink-muted tabular-nums">{sub}</div>
		</div>
	);
}

/**
 * Khối Dashboard tổng quan toàn CLB trên trang `/events` (`T4.15`, `docs/14`, khớp `renderClubDashboard` ở `mockup/app.js:1050`).
 * Tự ẩn gọn khi API lỗi hoặc chưa có dữ liệu tổng hợp (`events.total === 0 && activities === 0`).
 */
export function ClubDashboard() {
	const headingId = useId();
	const overviewQuery = useQuery({
		queryKey: statsKeys.overview(),
		queryFn: fetchStatsOverview,
		staleTime: 60_000,
		retry: shouldRetryOverview,
	});

	if (overviewQuery.isPending || overviewQuery.isError || !overviewQuery.data) {
		return null;
	}

	const overview = overviewQuery.data;
	if (overview.events.total === 0 && overview.activities === 0) {
		return null;
	}

	const validRatePct = Math.round(overview.valid_rate * 100);
	const maxTopKm = Math.max(1, ...overview.top_events.map((ev) => ev.total_km));
	const maxDayKm = Math.max(15, ...overview.km_14d.map((day) => day.km));

	const statusBreakdown = [
		{
			key: "live",
			label: eventsCopy.dashboard.statusLegend.live,
			count: Math.max(0, overview.events.live - overview.events.grace),
			dotClass: "bg-ok",
			barClass: "bg-ok",
		},
		{
			key: "grace",
			label: eventsCopy.dashboard.statusLegend.grace,
			count: overview.events.grace,
			dotClass: "bg-warn",
			barClass: "bg-warn",
		},
		{
			key: "upcoming",
			label: eventsCopy.dashboard.statusLegend.upcoming,
			count: overview.events.upcoming,
			dotClass: "bg-brand-600",
			barClass: "bg-brand-600",
		},
		{
			key: "ended",
			label: eventsCopy.dashboard.statusLegend.ended,
			count: overview.events.ended,
			dotClass: "bg-ink-faint",
			barClass: "bg-ink-faint",
		},
	];

	return (
		<section
			aria-labelledby={headingId}
			className="mt-8 rounded-2xl border border-border bg-surface p-5 shadow-sm md:p-7"
		>
			<div className="mb-4 flex flex-wrap items-start justify-between gap-3">
				<div>
					<h2
						id={headingId}
						className="font-display text-lg font-extrabold tracking-tight text-ink sm:text-xl"
					>
						{eventsCopy.dashboard.heading}
					</h2>
					<p className="mt-1 text-xs text-ink-muted tabular-nums">
						{eventsCopy.dashboard.subtitle(overview.events.total)}
					</p>
				</div>
				<Badge variant="blue">
					<span aria-hidden className="size-2 rounded-full bg-brand-600" />
					<span>{eventsCopy.dashboard.liveBadge}</span>
				</Badge>
			</div>

			<div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
				<DashboardKpi
					label={eventsCopy.dashboard.kpi.eventsLabel}
					value={formatInt(overview.events.total)}
					sub={eventsCopy.dashboard.kpi.eventsSub(
						overview.events.live,
						overview.events.upcoming,
					)}
				/>
				<DashboardKpi
					label={eventsCopy.dashboard.kpi.participationsLabel}
					value={formatInt(overview.participations)}
					sub={eventsCopy.dashboard.kpi.participationsSub(
						formatInt(overview.unique_athletes),
					)}
				/>
				<DashboardKpi
					label={eventsCopy.dashboard.kpi.totalKmLabel}
					value={formatInt(overview.total_km)}
					unit={eventsCopy.dashboard.kpi.totalKmUnit}
					sub={eventsCopy.dashboard.kpi.totalKmSub}
				/>
				<DashboardKpi
					label={eventsCopy.dashboard.kpi.validActivitiesLabel}
					value={String(validRatePct)}
					unit={eventsCopy.dashboard.kpi.validRateUnit}
					sub={eventsCopy.dashboard.kpi.validActivitiesSub(
						formatInt(overview.valid_activities),
						formatInt(overview.activities),
					)}
				/>
			</div>

			<div className="mt-5 grid grid-cols-1 gap-5 lg:grid-cols-2">
				<div className="rounded-xl border border-border bg-subtle p-4 sm:p-5">
					<h3 className="mb-3.5 text-sm font-bold text-ink">
						{eventsCopy.dashboard.topEventsTitle}
					</h3>

					{overview.top_events.length === 0 ? (
						<p className="py-4 text-xs text-ink-muted">
							{eventsCopy.dashboard.topEventsEmpty}
						</p>
					) : (
						<div className="flex flex-col gap-3">
							{overview.top_events.map((ev) => {
								const widthPct = Math.max(
									4,
									Math.round((ev.total_km / maxTopKm) * 100),
								);
								const kmFormatted = formatInt(ev.total_km);
								return (
									<Link
										key={ev.slug}
										to={`/events/${encodeURIComponent(ev.slug)}`}
										aria-label={eventsCopy.dashboard.topEventAriaLabel(
											ev.name,
											kmFormatted,
										)}
										className="group rounded-md border border-border-subtle bg-surface px-3 py-2.5 transition-colors duration-[var(--duration-fast)] hover:border-brand-500"
									>
										<div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
											<div className="flex min-w-0 items-center gap-2">
												<span className="truncate text-xs font-bold text-ink group-hover:text-brand-text">
													{ev.name}
												</span>
												<span className="shrink-0 text-xs text-ink-muted">
													({deriveEventCode(ev.slug)})
												</span>
											</div>
											<div className="flex items-center gap-2">
												<StatusPill status={mapEventStatusToPill(ev.status)}>
													{formatEventStatusLabel(ev.status, 0)}
												</StatusPill>
												<span className="text-xs font-bold text-ink tabular-nums">
													{kmFormatted} km
												</span>
											</div>
										</div>
										<div className="h-2 w-full overflow-hidden rounded-pill bg-muted">
											<div
												aria-hidden
												className="h-full rounded-pill bg-brand-600"
												style={{ width: `${widthPct}%` }}
											/>
										</div>
									</Link>
								);
							})}
						</div>
					)}
				</div>

				<div className="rounded-xl border border-border bg-subtle p-4 sm:p-5">
					<h3 className="mb-2.5 text-sm font-bold text-ink">
						{eventsCopy.dashboard.statusTitle}
					</h3>

					{overview.events.total > 0 && (
						<div
							role="img"
							aria-label={eventsCopy.dashboard.statusStackAriaLabel}
							className="mb-3 flex h-2.5 w-full overflow-hidden rounded-pill bg-muted"
						>
							{statusBreakdown
								.filter((item) => item.count > 0)
								.map((item) => (
									<span
										key={item.key}
										className={cn("h-full", item.barClass)}
										style={{ flex: item.count }}
									/>
								))}
						</div>
					)}

					<ul className="flex flex-wrap gap-2">
						{statusBreakdown.map((item) => (
							<li
								key={item.key}
								className="inline-flex items-center gap-1.5 rounded-pill border border-border bg-surface px-2.5 py-1 text-xs text-ink-2 tabular-nums"
							>
								<span
									aria-hidden
									className={cn("size-2 rounded-full", item.dotClass)}
								/>
								<span>{item.label}</span>
								<strong className="font-bold text-ink">{item.count}</strong>
							</li>
						))}
					</ul>

					<div className="mt-5 border-t border-border pt-4">
						<div className="mb-2 flex flex-wrap items-center justify-between gap-2">
							<h3 className="text-sm font-bold text-ink">
								{eventsCopy.dashboard.chart14dTitle}
							</h3>
							<div className="inline-flex items-center gap-3 text-xs text-ink-muted">
								<span className="inline-flex items-center gap-1.5">
									<span
										aria-hidden
										className="inline-block size-2.5 rounded-xs bg-brand-600"
									/>
									<span>{eventsCopy.dashboard.sundayLegend}</span>
								</span>
								<span className="inline-flex items-center gap-1.5">
									<span
										aria-hidden
										className="inline-block size-2.5 rounded-xs bg-brand-500/75"
									/>
									<span>{eventsCopy.dashboard.weekdayLegend}</span>
								</span>
							</div>
						</div>

						{overview.km_14d.length === 0 ? (
							<p className="py-3 text-xs text-ink-muted">
								{eventsCopy.dashboard.chart14dEmpty}
							</p>
						) : (
							<div className="overflow-x-auto">
								<ul
									aria-label={eventsCopy.dashboard.chart14dAriaLabel}
									className="grid h-28 min-w-104 grid-cols-14 items-end gap-1.5 pt-3 sm:min-w-0"
								>
									{overview.km_14d.map((day) => {
										const isEmpty = day.km <= 0;
										const heightPx = isEmpty
											? 4
											: Math.max(10, Math.round((day.km / maxDayKm) * 76));
										const ddMm = formatDayMonth(day.date);
										const kmText = formatInt(day.km);
										const label = eventsCopy.dashboard.barLabel(
											ddMm,
											kmText,
											day.sunday,
										);
										return (
											<li
												key={day.date}
												title={label}
												aria-label={label}
												data-sunday={day.sunday ? "true" : "false"}
												className="flex h-full flex-col items-center justify-end gap-1"
											>
												<div
													aria-hidden
													className={cn(
														"min-h-1 w-full max-w-6 rounded-t-xs",
														isEmpty
															? "bg-muted"
															: day.sunday
																? "bg-brand-600"
																: "bg-brand-500/75",
													)}
													style={{ height: `${heightPx}px` }}
												/>
												<span
													className={cn(
														"text-xs leading-none tabular-nums",
														day.sunday
															? "font-bold text-brand-text"
															: "text-ink-muted",
													)}
												>
													{ddMm}
												</span>
											</li>
										);
									})}
								</ul>
							</div>
						)}
					</div>
				</div>
			</div>
		</section>
	);
}
