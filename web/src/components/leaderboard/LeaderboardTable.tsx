import { useAutoAnimate } from "@formkit/auto-animate/react";
import {
	createColumnHelper,
	tableFeatures,
	useTable,
} from "@tanstack/react-table";
import { Check, ChevronUp } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
	formatLeaderboardKm,
	leaderboardCopy,
	matchesAthleteSearch,
} from "@/copy/leaderboard";
import { cn } from "@/lib/utils";
import {
	AthleteAvatar,
	BlockedReasonBadge,
	LeaderboardAuthGate,
	LeaderboardConsentGate,
	LeaderboardSkeleton,
	RankBadge,
} from "./LeaderboardPrimitives";
import type { PodiumAthlete } from "./Podium";

export {
	AthleteAvatar,
	BlockedReasonBadge,
	LeaderboardAuthGate,
	LeaderboardConsentGate,
	LeaderboardSkeleton,
	RankBadge,
};

export interface LeaderboardTableRow extends PodiumAthlete {
	readonly rank: number | null;
	readonly team_id: number | null;
	readonly team: string | null;
	readonly total_km: number | null;
	readonly valid_days: number | null;
	readonly finished: boolean;
	readonly status: "ok" | "blocked";
	readonly block_public_reason?: string | null;
	readonly activities_count?: number;
}

export function prefersReducedMotionNow(): boolean {
	if (
		typeof window === "undefined" ||
		typeof window.matchMedia !== "function"
	) {
		return false;
	}
	return Boolean(
		window.matchMedia("(prefers-reduced-motion: reduce)")?.matches,
	);
}

export function usePrefersReducedMotion(): boolean {
	const [reduced, setReduced] = useState<boolean>(prefersReducedMotionNow);

	useEffect(() => {
		if (
			typeof window === "undefined" ||
			typeof window.matchMedia !== "function"
		) {
			return;
		}
		const mql = window.matchMedia("(prefers-reduced-motion: reduce)");
		if (!mql) return;
		const onChange = () => setReduced(Boolean(mql.matches));
		onChange();
		if (typeof mql.addEventListener === "function") {
			mql.addEventListener("change", onChange);
			return () => mql.removeEventListener("change", onChange);
		}
		return;
	}, []);

	return reduced;
}

/** Dòng VĐV bị chặn xếp cuối bảng (`BR-19`, `docs/10 §8.1`, `mockup/app.js:1636`). */
export function BlockedRow({ row }: { row: LeaderboardTableRow }) {
	const teamName = row.team ?? leaderboardCopy.table.noTeam;
	return (
		<div
			data-testid={`blocked-row-${row.user_id}`}
			className="grid grid-cols-[40px_minmax(0,1fr)_auto] items-center gap-2.5 rounded-md border border-border bg-subtle px-3.5 py-2.5 text-ink-muted opacity-85 sm:grid-cols-[48px_minmax(0,1fr)_120px_128px]"
		>
			<div className="flex items-center justify-center font-bold tabular-nums">
				{leaderboardCopy.common.dash}
			</div>
			<div className="flex min-w-0 items-center gap-2.5">
				<AthleteAvatar
					displayName={row.display_name}
					avatarUrl={row.avatar_url}
					muted
				/>
				<div className="min-w-0">
					<div className="flex flex-wrap items-center gap-1.5">
						<span className="truncate text-sm font-bold text-ink-muted">
							{row.display_name}
						</span>
						<BlockedReasonBadge reason={row.block_public_reason} />
					</div>
					<div className="mt-0.5 text-xs text-ink-muted">
						{leaderboardCopy.table.blockedSubtitle(teamName)}
					</div>
				</div>
			</div>
			<div className="hidden text-xs text-ink-muted tabular-nums sm:block">
				{leaderboardCopy.common.dash}
			</div>
			<div className="text-right text-sm font-bold text-ink-muted tabular-nums">
				{leaderboardCopy.common.dash}
			</div>
		</div>
	);
}

/**
 * Lọc danh sách VĐV trên bộ nhớ trình duyệt (0 gọi API phụ):
 * bảo toàn nguyên vẹn `row.rank` chuẩn của server (`BR-12`).
 */
export function filterLeaderboardRowsInMemory(
	rows: readonly LeaderboardTableRow[],
	options: {
		teamFilter: "all" | number;
		searchQuery: string;
		showBlocked: boolean;
	},
): {
	activeRows: LeaderboardTableRow[];
	blockedRows: LeaderboardTableRow[];
} {
	const activeRows: LeaderboardTableRow[] = [];
	const blockedRows: LeaderboardTableRow[] = [];

	for (const row of rows) {
		if (options.teamFilter !== "all" && row.team_id !== options.teamFilter) {
			continue;
		}
		if (!matchesAthleteSearch(row.display_name, options.searchQuery)) {
			continue;
		}
		if (row.status === "blocked") {
			if (options.showBlocked) {
				blockedRows.push(row);
			}
		} else {
			activeRows.push(row);
		}
	}

	return { activeRows, blockedRows };
}

export interface LeaderboardTableProps {
	readonly mode: "individual" | "daily";
	/** Toàn bộ dòng từ snapshot hiện hành để theo dõi biến động thứ hạng qua WebSocket. */
	readonly snapshotRows: readonly LeaderboardTableRow[];
	/** Dòng hợp lệ (`status === "ok"`) sau khi lọc client-side. */
	readonly activeRows: readonly LeaderboardTableRow[];
	/** Dòng bị chặn (`status === "blocked"`) sau khi lọc client-side (khi `showBlocked = true`). */
	readonly blockedRows: readonly LeaderboardTableRow[];
	readonly viewerUserId?: number | null;
	readonly minGoalDays?: number | null;
	readonly hasActiveFilters: boolean;
	readonly onResetFilters: () => void;
	/** Khoá ngữ cảnh (`mode:sex:date`) để reset bộ nhớ thứ hạng khi chuyển chế độ/bảng lọc server. */
	readonly contextKey?: string;
}

const leaderboardTableFeatures = tableFeatures({});
const columnHelper = createColumnHelper<
	typeof leaderboardTableFeatures,
	LeaderboardTableRow
>();

/**
 * Bảng xếp hạng VĐV dùng `@tanstack/react-table` + `@formkit/auto-animate/react` (`T3.12b`).
 */
export function LeaderboardTable({
	mode,
	snapshotRows,
	activeRows,
	blockedRows,
	viewerUserId = null,
	minGoalDays = null,
	hasActiveFilters,
	onResetFilters,
	contextKey = mode,
}: LeaderboardTableProps) {
	const reducedMotion = usePrefersReducedMotion();
	const [autoAnimateRef, setAutoAnimateEnabled] =
		useAutoAnimate<HTMLDivElement>({
			duration: 240,
		});

	useEffect(() => {
		setAutoAnimateEnabled(!reducedMotion);
	}, [reducedMotion, setAutoAnimateEnabled]);

	const prevRanksRef = useRef<Map<number, number>>(new Map());
	const prevContextKeyRef = useRef<string | null>(null);
	const highlightTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

	const [rankUpDeltas, setRankUpDeltas] = useState<ReadonlyMap<number, number>>(
		() => new Map(),
	);
	const [highlightedUserIds, setHighlightedUserIds] = useState<
		ReadonlySet<number>
	>(() => new Set());

	useEffect(() => {
		return () => {
			if (highlightTimerRef.current !== null) {
				clearTimeout(highlightTimerRef.current);
				highlightTimerRef.current = null;
			}
		};
	}, []);

	useEffect(() => {
		if (prevContextKeyRef.current !== contextKey) {
			prevContextKeyRef.current = contextKey;
			const initialMap = new Map<number, number>();
			for (const row of snapshotRows) {
				if (row.status === "ok" && typeof row.rank === "number") {
					initialMap.set(row.user_id, row.rank);
				}
			}
			prevRanksRef.current = initialMap;
			setRankUpDeltas(new Map());
			setHighlightedUserIds(new Set());
			return;
		}

		const improved = new Map<number, number>();
		for (const row of snapshotRows) {
			if (row.status !== "ok" || typeof row.rank !== "number") continue;
			const prevRank = prevRanksRef.current.get(row.user_id);
			if (prevRank !== undefined && prevRank > row.rank) {
				improved.set(row.user_id, prevRank - row.rank);
			}
			prevRanksRef.current.set(row.user_id, row.rank);
		}

		if (improved.size > 0) {
			setRankUpDeltas(improved);
			if (!prefersReducedMotionNow()) {
				setHighlightedUserIds(new Set(improved.keys()));
				if (highlightTimerRef.current !== null) {
					clearTimeout(highlightTimerRef.current);
				}
				highlightTimerRef.current = setTimeout(() => {
					highlightTimerRef.current = null;
					setHighlightedUserIds(new Set());
				}, 2200);
			}
		} else {
			setRankUpDeltas((prev) => (prev.size === 0 ? prev : new Map()));
		}
	}, [contextKey, snapshotRows]);

	const columns = useMemo(
		() =>
			columnHelper.columns([
				columnHelper.display({
					id: "rank",
					header: () => leaderboardCopy.table.colRank,
					cell: ({ row }) => (
						<div className="flex items-center justify-center">
							<RankBadge rank={row.original.rank} />
						</div>
					),
				}),
				columnHelper.display({
					id: "athlete",
					header: () => leaderboardCopy.table.colAthlete,
					cell: ({ row }) => {
						const item = row.original;
						const isMe =
							viewerUserId !== null &&
							viewerUserId !== undefined &&
							item.user_id === viewerUserId;
						const delta = rankUpDeltas.get(item.user_id) ?? 0;
						const teamLabel = item.team ?? leaderboardCopy.table.noTeam;
						const subMetric =
							mode === "daily"
								? leaderboardCopy.table.dailyActivitiesShort(
										item.activities_count ?? 1,
									)
								: leaderboardCopy.table.validDaysShort(item.valid_days ?? 0);

						return (
							<div className="flex min-w-0 items-center gap-2.5">
								<AthleteAvatar
									displayName={item.display_name}
									avatarUrl={item.avatar_url}
								/>
								<div className="min-w-0">
									<div className="flex flex-wrap items-center gap-1.5">
										<span className="truncate text-sm font-bold text-ink">
											{item.display_name}
										</span>
										{isMe && (
											<Badge variant="blue">
												{leaderboardCopy.table.youBadge}
											</Badge>
										)}
										{item.finished && (
											<Badge variant="ok">
												<Check aria-hidden />
												<span>{leaderboardCopy.table.finishedBadge}</span>
											</Badge>
										)}
									</div>
									<div className="mt-0.5 flex items-center gap-2">
										{delta > 0 && (
											<output
												aria-label={leaderboardCopy.table.rankUpAriaLabel(
													delta,
												)}
												className="inline-flex items-center gap-0.5 text-xs font-bold text-ok-text tabular-nums"
											>
												<ChevronUp aria-hidden className="size-3.5" />+{delta}
											</output>
										)}
										<span className="truncate text-xs text-ink-muted tabular-nums sm:hidden">
											{teamLabel} · {subMetric}
										</span>
									</div>
								</div>
							</div>
						);
					},
				}),
				columnHelper.display({
					id: "teamDays",
					header: () => leaderboardCopy.table.colTeamDays,
					cell: ({ row }) => {
						const item = row.original;
						const teamLabel = item.team ?? leaderboardCopy.table.noTeam;
						const daysLabel =
							mode === "daily"
								? leaderboardCopy.table.dailyActivitiesShort(
										item.activities_count ?? 1,
									)
								: leaderboardCopy.table.validDaysDesktop(
										item.valid_days ?? 0,
										minGoalDays,
									);

						return (
							<div className="text-xs text-ink-muted">
								<div className="truncate font-semibold text-ink-2">
									{teamLabel}
								</div>
								<div className="tabular-nums">{daysLabel}</div>
							</div>
						);
					},
				}),
				columnHelper.display({
					id: "distance",
					header: () => leaderboardCopy.table.colDistance,
					cell: ({ row }) => {
						const item = row.original;
						return (
							<div className="text-right">
								<div className="text-sm font-bold text-ink tabular-nums">
									{formatLeaderboardKm(item.points_km)}{" "}
									{leaderboardCopy.common.kmUnit}
								</div>
								<div className="text-xs text-ink-muted tabular-nums">
									{leaderboardCopy.table.actualKm(
										formatLeaderboardKm(item.total_km),
									)}
								</div>
							</div>
						);
					},
				}),
			]),
		[minGoalDays, mode, rankUpDeltas, viewerUserId],
	);

	const table = useTable({
		features: leaderboardTableFeatures,
		data: activeRows,
		columns,
		getRowId: (row) => String(row.user_id),
	});

	if (activeRows.length === 0 && blockedRows.length === 0) {
		if (hasActiveFilters) {
			return (
				<div className="mx-auto mt-4 max-w-[540px] rounded-xl border border-dashed border-border bg-surface px-5 py-9 text-center">
					<h4 className="font-bold text-ink">
						{leaderboardCopy.table.emptyFilterHeading}
					</h4>
					<p className="mt-2 mb-3.5 text-xs text-ink-muted">
						{leaderboardCopy.table.emptyFilterHint}
					</p>
					<Button variant="outline" size="sm" onClick={onResetFilters}>
						{leaderboardCopy.table.resetFilters}
					</Button>
				</div>
			);
		}

		return (
			<div className="mx-auto mt-4 max-w-[540px] rounded-xl border border-dashed border-border bg-surface px-5 py-9 text-center">
				<h4 className="font-bold text-ink">
					{leaderboardCopy.table.emptyEventHeading}
				</h4>
				<p className="mt-2 text-xs text-ink-muted">
					{leaderboardCopy.table.emptyEventHint}
				</p>
			</div>
		);
	}

	return (
		<section aria-label={leaderboardCopy.table.ariaLabel}>
			{table.getHeaderGroups().map((headerGroup) => (
				<div
					key={headerGroup.id}
					className="grid grid-cols-[44px_minmax(0,1fr)_auto] gap-2.5 px-3.5 pb-2.5 text-xs font-semibold text-ink-muted sm:grid-cols-[48px_minmax(0,1fr)_120px_128px]"
				>
					{headerGroup.headers.map((header) => (
						<div
							key={header.id}
							className={cn(
								header.column.id === "teamDays" && "hidden sm:block",
								header.column.id === "distance" && "text-right",
							)}
						>
							{header.isPlaceholder ? null : (
								<table.FlexRender header={header} />
							)}
						</div>
					))}
				</div>
			))}

			<div
				ref={reducedMotion ? undefined : autoAnimateRef}
				className="flex flex-col gap-2"
			>
				{table.getRowModel().rows.map((row) => {
					const item = row.original;
					const isMe =
						viewerUserId !== null &&
						viewerUserId !== undefined &&
						item.user_id === viewerUserId;
					const isHighlighted =
						!reducedMotion && highlightedUserIds.has(item.user_id);

					return (
						<div
							key={row.id}
							data-testid={`athlete-row-${item.user_id}`}
							className={cn(
								"grid grid-cols-[40px_minmax(0,1fr)_auto] items-center gap-2.5 rounded-md border px-3.5 py-2.5 shadow-xs transition-colors duration-[var(--duration-normal)] sm:grid-cols-[48px_minmax(0,1fr)_120px_128px]",
								isMe || isHighlighted
									? "border-brand-500/40 bg-tint"
									: "border-border-subtle bg-surface hover:border-border",
							)}
						>
							{row.getAllCells().map((cell) => (
								<div
									key={cell.id}
									className={cn(
										"min-w-0",
										cell.column.id === "teamDays" && "hidden sm:block",
									)}
								>
									<table.FlexRender cell={cell} />
								</div>
							))}
						</div>
					);
				})}

				{blockedRows.map((blocked) => (
					<BlockedRow key={`blocked-${blocked.user_id}`} row={blocked} />
				))}
			</div>
		</section>
	);
}
