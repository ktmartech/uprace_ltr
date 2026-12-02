import { ChevronDown, Search } from "lucide-react";
import { useId } from "react";
import { eventsCopy } from "@/copy/events";

export type EventStatusFilter =
	| "all"
	| "running"
	| "grace"
	| "upcoming"
	| "ended";

export interface EventFiltersProps {
	search: string;
	onSearchChange: (value: string) => void;
	status: EventStatusFilter;
	onStatusChange: (status: EventStatusFilter) => void;
	headingId?: string;
}

/**
 * Thanh tìm kiếm và lọc trạng thái sự kiện khớp `.all-events-toolbar` (`mockup/app.js:1167`).
 * Trạng thái `ended` khớp cả `awaiting_finalize` và `finalized`.
 */
export function EventFilters({
	search,
	onSearchChange,
	status,
	onStatusChange,
	headingId,
}: EventFiltersProps) {
	const fallbackHeadingId = useId();
	const resolvedHeadingId = headingId ?? fallbackHeadingId;

	return (
		<div className="mb-5 flex flex-col gap-3.5 md:flex-row md:items-center md:justify-between">
			<h2
				id={resolvedHeadingId}
				className="flex items-center gap-2.5 font-display text-xl font-bold tracking-tight text-ink"
			>
				<span
					aria-hidden
					className="h-5.5 w-1 shrink-0 rounded-xs bg-brand-600"
				/>
				<span>{eventsCopy.filters.allEventsTitle}</span>
			</h2>

			<div className="flex w-full flex-wrap gap-2.5 md:w-auto md:flex-nowrap">
				<div className="relative min-w-[220px] flex-1 md:w-80">
					<Search
						aria-hidden
						className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-ink-faint"
					/>
					<input
						type="search"
						value={search}
						onChange={(e) => onSearchChange(e.target.value)}
						placeholder={eventsCopy.filters.searchPlaceholder}
						aria-label={eventsCopy.filters.searchAriaLabel}
						className="h-10 w-full rounded-md border border-border bg-surface pr-3 pl-9 text-sm text-ink placeholder:text-ink-faint"
					/>
				</div>

				<div className="relative w-full sm:w-auto">
					<select
						value={status}
						onChange={(e) =>
							onStatusChange(e.target.value as EventStatusFilter)
						}
						aria-label={eventsCopy.filters.statusAriaLabel}
						className="h-10 w-full appearance-none rounded-md border border-border bg-surface pr-9 pl-3 text-sm font-medium text-ink-2 sm:w-auto"
					>
						<option value="all">{eventsCopy.filters.statusOptions.all}</option>
						<option value="running">
							{eventsCopy.filters.statusOptions.running}
						</option>
						<option value="grace">
							{eventsCopy.filters.statusOptions.grace}
						</option>
						<option value="upcoming">
							{eventsCopy.filters.statusOptions.upcoming}
						</option>
						<option value="ended">
							{eventsCopy.filters.statusOptions.ended}
						</option>
					</select>
					<ChevronDown
						aria-hidden
						className="pointer-events-none absolute top-1/2 right-3 size-4 -translate-y-1/2 text-ink-muted"
					/>
				</div>
			</div>
		</div>
	);
}
