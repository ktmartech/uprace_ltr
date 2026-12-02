import type { EventTeamSummary } from "@shared/events";
import { LEADERBOARD_SEARCH_MAX } from "@shared/leaderboard";
import { Calendar, ChevronDown, Search } from "lucide-react";
import { formatIsoDateVi, leaderboardCopy } from "@/copy/leaderboard";

export type LeaderboardSexFilter = "all" | "M" | "F";
export type LeaderboardTeamFilter = "all" | number;

export interface LeaderboardFiltersProps {
	readonly mode: "individual" | "daily";
	readonly searchQuery: string;
	readonly onSearchChange: (value: string) => void;
	readonly sexFilter: LeaderboardSexFilter;
	readonly onSexFilterChange: (sex: LeaderboardSexFilter) => void;
	readonly hasTeams?: boolean;
	readonly teams: readonly EventTeamSummary[];
	readonly teamFilter: LeaderboardTeamFilter;
	readonly onTeamFilterChange: (team: LeaderboardTeamFilter) => void;
	readonly showBlocked: boolean;
	readonly onShowBlockedChange: (checked: boolean) => void;
	readonly selectedDate?: string;
	readonly minDate?: string;
	readonly maxDate?: string;
	readonly onDateChange?: (date: string) => void;
}

const controlSelectClass =
	"h-10 appearance-none rounded-md border border-border bg-surface pr-9 pl-3 text-sm font-medium text-ink-2 transition-colors duration-[var(--duration-fast)] hover:border-ink-faint";

/**
 * Thanh lọc BXH Cá nhân & Theo ngày (`mockup/app.js:1509-1543`):
 * tìm tên VĐV (client-side NFC), lọc giới tính, lọc đội (client-side), ngày thi đấu và ẩn/hiện tài khoản bị chặn.
 */
export function LeaderboardFilters({
	mode,
	searchQuery,
	onSearchChange,
	sexFilter,
	onSexFilterChange,
	hasTeams = true,
	teams,
	teamFilter,
	onTeamFilterChange,
	showBlocked,
	onShowBlockedChange,
	selectedDate,
	minDate,
	maxDate,
	onDateChange,
}: LeaderboardFiltersProps) {
	return (
		<div className="mt-3 space-y-3">
			<div className="flex flex-wrap items-center gap-2.5 md:flex-nowrap">
				<div className="relative min-w-[200px] flex-1">
					<Search
						aria-hidden
						className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-ink-faint"
					/>
					<input
						type="search"
						value={searchQuery}
						maxLength={LEADERBOARD_SEARCH_MAX}
						onChange={(e) => onSearchChange(e.target.value)}
						placeholder={leaderboardCopy.filters.searchPlaceholder}
						aria-label={leaderboardCopy.filters.searchAriaLabel}
						className="h-10 w-full rounded-md border border-border bg-surface pr-3 pl-9 text-sm text-ink placeholder:text-ink-faint"
					/>
				</div>

				{mode === "daily" && selectedDate !== undefined && (
					<div className="relative inline-flex items-center">
						<Calendar
							aria-hidden
							className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-brand-text"
						/>
						<input
							type="date"
							value={selectedDate}
							min={minDate}
							max={maxDate}
							onChange={(e) => {
								if (e.target.value) {
									onDateChange?.(e.target.value);
								}
							}}
							aria-label={leaderboardCopy.filters.dateAriaLabel}
							className="h-10 rounded-md border border-border bg-surface pr-3 pl-9 text-sm font-medium text-ink tabular-nums"
						/>
					</div>
				)}

				<div className="relative">
					<select
						aria-label={leaderboardCopy.filters.sexAriaLabel}
						value={sexFilter}
						onChange={(e) => {
							const next = e.target.value;
							if (next === "M" || next === "F" || next === "all") {
								onSexFilterChange(next);
							}
						}}
						className={controlSelectClass}
					>
						<option value="all">{leaderboardCopy.filters.sexAll}</option>
						<option value="M">{leaderboardCopy.filters.sexMale}</option>
						<option value="F">{leaderboardCopy.filters.sexFemale}</option>
					</select>
					<ChevronDown
						aria-hidden
						className="pointer-events-none absolute top-1/2 right-2.5 size-4 -translate-y-1/2 text-ink-muted"
					/>
				</div>

				{hasTeams && (
					<div className="relative">
						<select
							aria-label={leaderboardCopy.filters.teamAriaLabel}
							value={teamFilter === "all" ? "all" : String(teamFilter)}
							onChange={(e) => {
								const raw = e.target.value;
								if (raw === "all") {
									onTeamFilterChange("all");
									return;
								}
								const parsed = Number(raw);
								if (Number.isInteger(parsed) && parsed > 0) {
									onTeamFilterChange(parsed);
								}
							}}
							className={controlSelectClass}
						>
							<option value="all">{leaderboardCopy.filters.teamAll}</option>
							{teams.map((t) => (
								<option key={t.id} value={String(t.id)}>
									{t.name}
								</option>
							))}
						</select>
						<ChevronDown
							aria-hidden
							className="pointer-events-none absolute top-1/2 right-2.5 size-4 -translate-y-1/2 text-ink-muted"
						/>
					</div>
				)}
			</div>

			<div className="flex flex-wrap items-center justify-between gap-2">
				<p className="text-xs text-ink-muted">
					{mode === "daily" && selectedDate ? (
						<>
							{leaderboardCopy.filters.dailyCaptionPrefix}{" "}
							<strong className="font-bold text-ink tabular-nums">
								{formatIsoDateVi(selectedDate)}
							</strong>
						</>
					) : (
						leaderboardCopy.filters.rankingRule
					)}
				</p>

				{mode === "individual" && (
					<label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-ink-2 select-none">
						<input
							type="checkbox"
							checked={showBlocked}
							onChange={(e) => onShowBlockedChange(e.target.checked)}
							className="size-4 cursor-pointer rounded-xs accent-brand-600"
						/>
						<span>{leaderboardCopy.filters.showBlocked}</span>
					</label>
				)}
			</div>
		</div>
	);
}
