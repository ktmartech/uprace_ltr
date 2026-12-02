import type { LeaderboardSort, TeamRow } from "@shared/leaderboard";
import { useId, useMemo } from "react";
import { Link, useNavigate } from "react-router";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { formatLeaderboardKm, leaderboardCopy } from "@/copy/leaderboard";
import { sortTeamRowsByAvg } from "@/hooks/useLeaderboardLive";
import { cn } from "@/lib/utils";
import { LeaderboardSkeleton, RankBadge } from "./LeaderboardPrimitives";

export interface TeamLeaderboardProps {
	readonly slug: string;
	/** Danh sách đội xếp theo tổng km (`sort: "total"`) từ cache TanStack Query / WebSocket. */
	readonly rows: readonly TeamRow[];
	readonly sort: LeaderboardSort;
	readonly onSortChange: (sort: LeaderboardSort) => void;
	readonly myTeamId: number | null;
	readonly isLoading: boolean;
	readonly isError: boolean;
	readonly onRetry: () => void;
}

/**
 * Bảng xếp hạng Đồng đội (`mockup/app.js:1413-1472`, `BR-13`, `BR-19`):
 * chuyển đổi `Tổng km` <-> `TB km / thành viên` ngay trên bộ nhớ cache (0 API phụ),
 * bấm hoặc nhấn `Enter`/`Space` vào đội điều hướng sang `/events/:slug/teams/:id`.
 */
export function TeamLeaderboard({
	slug,
	rows,
	sort,
	onSortChange,
	myTeamId,
	isLoading,
	isError,
	onRetry,
}: TeamLeaderboardProps) {
	const navigate = useNavigate();
	const rowDescBaseId = useId();

	const sortedRows = useMemo(
		() => (sort === "avg" ? sortTeamRowsByAvg(rows) : rows),
		[rows, sort],
	);

	const sortOptions = useMemo(
		() =>
			[
				{ value: "total", label: leaderboardCopy.teamBoard.sortTotal },
				{ value: "avg", label: leaderboardCopy.teamBoard.sortAvg },
			] as const,
		[],
	);

	if (isLoading) {
		return <LeaderboardSkeleton includePodium={false} />;
	}

	if (isError) {
		return (
			<div
				role="alert"
				className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-md border border-danger-border bg-danger-bg p-4 text-sm text-danger-text"
			>
				<span>{leaderboardCopy.common.loadFailed}</span>
				<Button variant="outline" size="sm" onClick={onRetry}>
					{leaderboardCopy.common.retry}
				</Button>
			</div>
		);
	}

	return (
		<div className="mt-3">
			<div className="mb-3 flex flex-wrap items-center justify-between gap-2.5">
				<p className="text-xs text-ink-muted">
					{leaderboardCopy.teamBoard.excludeBlockedHint}
				</p>
				<SegmentedControl
					ariaLabel={leaderboardCopy.teamBoard.sortAriaLabel}
					size="sm"
					value={sort}
					onValueChange={onSortChange}
					options={sortOptions}
				/>
			</div>

			{sortedRows.length === 0 ? (
				<div className="mx-auto mt-4 max-w-[540px] rounded-xl border border-dashed border-border bg-surface px-5 py-9 text-center">
					<h4 className="font-bold text-ink">
						{leaderboardCopy.teamBoard.emptyTeamsHeading}
					</h4>
					<p className="mt-2 text-xs text-ink-muted">
						{leaderboardCopy.teamBoard.emptyTeamsHint}
					</p>
				</div>
			) : (
				<section
					aria-label={leaderboardCopy.teamBoard.ariaLabel}
					className="rounded-xl border border-brand-100 bg-subtle px-3 pt-5 pb-4 md:px-5 md:pt-6 md:pb-5"
				>
					<div className="grid grid-cols-[44px_minmax(0,1fr)_auto] gap-2.5 px-3.5 pb-2.5 text-xs font-semibold text-ink-muted sm:grid-cols-[48px_minmax(0,1fr)_120px_128px]">
						<div>{leaderboardCopy.teamBoard.colRank}</div>
						<div>{leaderboardCopy.teamBoard.colTeam}</div>
						<div className="hidden sm:block">
							{leaderboardCopy.teamBoard.colFinishers}
						</div>
						<div className="text-right">
							{sort === "avg"
								? leaderboardCopy.teamBoard.colMetricAvg
								: leaderboardCopy.teamBoard.colMetricTotal}
						</div>
					</div>

					<div className="flex flex-col gap-2">
						{sortedRows.map((team, idx) => {
							const isMyTeam = myTeamId !== null && team.team_id === myTeamId;
							const excludedCount = Math.max(
								0,
								team.member_count - team.active_member_count,
							);
							const primaryMetric =
								sort === "avg" ? team.avg_points_km : team.points_km;
							const secondaryLabel =
								sort === "avg"
									? leaderboardCopy.teamBoard.secondaryTotal(
											formatLeaderboardKm(team.points_km),
										)
									: leaderboardCopy.teamBoard.secondaryAvg(
											formatLeaderboardKm(team.avg_points_km),
										);
							const subtitle = team.captain_display_name
								? leaderboardCopy.teamBoard.subtitleWithCaptain(
										team.member_count,
										team.captain_display_name,
									)
								: leaderboardCopy.teamBoard.subtitleNoCaptain(
										team.member_count,
									);
							const targetPath = `/events/${encodeURIComponent(slug)}/teams/${team.team_id}`;
							const rankId = `${rowDescBaseId}-rank-${team.team_id}`;
							const finishersId = `${rowDescBaseId}-finishers-${team.team_id}`;
							const kmId = `${rowDescBaseId}-km-${team.team_id}`;

							return (
								<Link
									key={team.team_id}
									to={targetPath}
									tabIndex={0}
									aria-label={leaderboardCopy.teamBoard.openTeamAriaLabel(
										team.name,
									)}
									aria-describedby={`${rankId} ${finishersId} ${kmId}`}
									data-testid={`team-row-${team.team_id}`}
									onKeyDown={(e) => {
										if (e.key === " ") {
											e.preventDefault();
											navigate(targetPath);
										}
									}}
									className={cn(
										"grid grid-cols-[40px_minmax(0,1fr)_auto] items-center gap-2.5 rounded-md border px-3.5 py-2.5 shadow-xs transition-all duration-[var(--duration-fast)] ease-spring hover:-translate-y-px hover:shadow-sm sm:grid-cols-[48px_minmax(0,1fr)_120px_128px]",
										isMyTeam
											? "border-brand-500/40 bg-tint"
											: "border-border-subtle bg-surface hover:border-border",
									)}
								>
									<div id={rankId} className="flex items-center justify-center">
										<RankBadge rank={team.rank} />
									</div>

									<div className="flex min-w-0 items-center gap-2.5">
										<span
											aria-hidden
											className="inline-grid size-9 shrink-0 place-items-center rounded-full border border-brand-100 bg-tint text-xs font-bold text-brand-text tabular-nums"
										>
											{leaderboardCopy.teamBoard.teamAvatarPrefix}
											{idx + 1}
										</span>
										<div className="min-w-0">
											<div className="flex flex-wrap items-center gap-1.5">
												<span className="truncate text-sm font-bold text-ink">
													{team.name}
												</span>
												{isMyTeam && (
													<Badge variant="blue">
														{leaderboardCopy.teamBoard.myTeamBadge}
													</Badge>
												)}
												{excludedCount > 0 && (
													<Badge variant="neutral" className="tabular-nums">
														{leaderboardCopy.teamBoard.excludedCountBadge(
															excludedCount,
														)}
													</Badge>
												)}
											</div>
											<div className="mt-0.5 truncate text-xs text-ink-muted tabular-nums">
												{subtitle}
											</div>
										</div>
									</div>

									<div
										id={finishersId}
										className="hidden text-sm text-ink-2 tabular-nums sm:block"
									>
										{team.finished_member_count !== undefined ? (
											<>
												<strong className="font-bold text-ink">
													{team.finished_member_count}
												</strong>
												<span className="text-ink-muted">
													{leaderboardCopy.teamBoard.finishersCountSuffix(
														team.member_count,
													)}
												</span>
											</>
										) : (
											<span>
												{leaderboardCopy.teamBoard.activeCountValue(
													team.active_member_count,
													team.member_count,
												)}
											</span>
										)}
									</div>

									<div id={kmId} className="text-right">
										<div className="text-sm font-bold text-ink tabular-nums">
											{formatLeaderboardKm(primaryMetric)}{" "}
											{leaderboardCopy.common.kmUnit}
										</div>
										<div className="text-xs text-ink-muted tabular-nums">
											{secondaryLabel}
										</div>
									</div>
								</Link>
							);
						})}
					</div>
				</section>
			)}
		</div>
	);
}
