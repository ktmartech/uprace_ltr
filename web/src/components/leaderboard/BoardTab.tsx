import type {
	EventDetail,
	EventTeamSummary,
	RuleSummaryItem,
} from "@shared/events";
import {
	LEADERBOARD_SEARCH_MAX,
	type LeaderboardSort,
	type LeaderboardType,
	type PublicEventBoard,
	type TeamRow,
} from "@shared/leaderboard";
import { isoDateSchema } from "@shared/primitives";
import { useQuery } from "@tanstack/react-query";
import {
	Activity,
	Calendar,
	Check,
	ChevronDown,
	Gauge,
	Lock,
	RefreshCw,
	Route,
	ShieldAlert,
	ShieldCheck,
	Trophy,
	User,
	Users,
} from "lucide-react";
import { useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { getInitials } from "@/components/Layout";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { SegmentedControl } from "@/components/ui/segmented-control";
import {
	clampIsoDate,
	formatEpochIsoDateInTimezone,
	formatLeaderboardInt,
	formatLeaderboardKm,
	formatTimelineDateTime,
	getTodayIsoInTimezone,
	leaderboardCopy,
} from "@/copy/leaderboard";
import {
	type UseLeaderboardLiveOptions,
	useLeaderboardLive,
} from "@/hooks/useLeaderboardLive";
import { useMe } from "@/hooks/useMe";
import {
	ApiError,
	eventKeys,
	fetchEventBoards,
	fetchLeaderboard,
} from "@/lib/api";
import { cn } from "@/lib/utils";
import {
	LeaderboardFilters,
	type LeaderboardSexFilter,
	type LeaderboardTeamFilter,
} from "./LeaderboardFilters";
import {
	LeaderboardAuthGate,
	LeaderboardConsentGate,
	LeaderboardSkeleton,
} from "./LeaderboardPrimitives";
import {
	filterLeaderboardRowsInMemory,
	LeaderboardTable,
	type LeaderboardTableRow,
	usePrefersReducedMotion,
} from "./LeaderboardTable";
import { Podium } from "./Podium";
import { TeamLeaderboard } from "./TeamLeaderboard";

export { LeaderboardConsentGate };

const EMPTY_TEAM_ROWS: readonly TeamRow[] = [];
const POSITIVE_INT_RE = /^[1-9]\d*$/;

function shouldRetryLeaderboardQuery(
	failureCount: number,
	err: unknown,
): boolean {
	return err instanceof ApiError && err.status < 500 ? false : failureCount < 1;
}

function parseSexFilterParam(raw: string | null): LeaderboardSexFilter {
	return raw === "M" || raw === "F" ? raw : "all";
}

function parseTeamFilterParam(
	raw: string | null,
	teams: readonly EventTeamSummary[],
): LeaderboardTeamFilter {
	if (!raw || !POSITIVE_INT_RE.test(raw)) return "all";
	const parsed = Number(raw);
	if (!Number.isSafeInteger(parsed) || parsed <= 0) return "all";
	return teams.some((t) => t.id === parsed) ? parsed : "all";
}

function extractMinGoalDays(finishValue: string | undefined): number | null {
	if (!finishValue) return null;
	const match = /(\d+)\s*ngày/u.exec(finishValue);
	if (!match?.[1]) return null;
	const parsed = Number(match[1]);
	return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

function formatCleanGoalKm(goalKm: number): string {
	if (Number.isInteger(goalKm)) {
		return formatLeaderboardInt(goalKm);
	}
	return formatLeaderboardKm(goalKm);
}

function formatBoardGoalLabel(board: PublicEventBoard): string {
	const kmText = formatCleanGoalKm(board.goal_km);
	if (board.goal_km > 0 && board.goal_days > 0) {
		return leaderboardCopy.board.boardGoalBoth(kmText, board.goal_days);
	}
	if (board.goal_km > 0) {
		return leaderboardCopy.board.boardGoalKmOnly(kmText);
	}
	if (board.goal_days > 0) {
		return leaderboardCopy.board.boardGoalDaysOnly(board.goal_days);
	}
	return leaderboardCopy.board.goalFallback;
}

function getBoardBadgeMeta(board: PublicEventBoard): {
	label: string;
	variant: "blue" | "ok" | "neutral";
} {
	if (board.format === "team") {
		return { label: leaderboardCopy.board.boardBadge.team, variant: "blue" };
	}
	if (board.format === "open") {
		return { label: leaderboardCopy.board.boardBadge.open, variant: "neutral" };
	}
	if (board.sex_filter === "M") {
		return { label: leaderboardCopy.board.boardBadge.male, variant: "blue" };
	}
	if (board.sex_filter === "F") {
		return { label: leaderboardCopy.board.boardBadge.female, variant: "ok" };
	}
	return {
		label: leaderboardCopy.board.boardBadge.individual,
		variant: "neutral",
	};
}

function RuleMiniIcon({ ruleKey }: { ruleKey: string }) {
	switch (ruleKey) {
		case "min_distance":
			return <Route aria-hidden className="mb-2 size-4.5 text-brand-text" />;
		case "pace":
			return <Gauge aria-hidden className="mb-2 size-4.5 text-brand-text" />;
		case "multipliers_sync":
			return <Calendar aria-hidden className="mb-2 size-4.5 text-brand-text" />;
		case "daily_cap":
			return (
				<ShieldCheck aria-hidden className="mb-2 size-4.5 text-brand-text" />
			);
		default:
			return <Trophy aria-hidden className="mb-2 size-4.5 text-brand-text" />;
	}
}

function formatSportsLabel(sports: readonly string[] | undefined): string {
	if (!sports || sports.length === 0) {
		return leaderboardCopy.board.sidebar.sportDefault;
	}
	return sports
		.map((s) => leaderboardCopy.board.sidebar.sportNames[s] ?? s)
		.join(" · ");
}

interface TimelineStep {
	readonly key: string;
	readonly label: string;
	readonly timeText: string;
	readonly state: "done" | "current" | "upcoming";
}

export function buildTimelineSteps(
	detail: EventDetail,
	expanded: boolean,
	nowSec: number,
): TimelineStep[] {
	const isFinalized = detail.status === "finalized";
	const rawSteps: {
		key: string;
		label: string;
		at: number | null;
		order: number;
		fallbackText?: string;
	}[] = [];

	if (detail.registration_open_at !== null) {
		rawSteps.push({
			key: "registration",
			label: leaderboardCopy.board.sidebar.steps.registrationOpen,
			at: detail.registration_open_at,
			order: 1,
		});
	}

	rawSteps.push({
		key: "start",
		label: leaderboardCopy.board.sidebar.steps.start,
		at: detail.start_at,
		order: 2,
	});

	if (detail.has_teams && detail.team_lock_at !== null) {
		rawSteps.push({
			key: "team_lock",
			label: leaderboardCopy.board.sidebar.steps.teamLock,
			at: detail.team_lock_at,
			order: 3,
		});
	}

	rawSteps.push({
		key: "end",
		label: leaderboardCopy.board.sidebar.steps.end,
		at: detail.end_at,
		order: 4,
	});

	if (expanded) {
		if (detail.grace_hours > 0) {
			rawSteps.push({
				key: "grace",
				label: leaderboardCopy.board.sidebar.steps.graceDeadline(
					detail.grace_hours,
				),
				at: detail.end_at + detail.grace_hours * 3600,
				order: 5,
			});
		}
		rawSteps.push({
			key: "finalize",
			label: leaderboardCopy.board.sidebar.steps.finalize,
			at: null,
			order: 6,
			fallbackText: leaderboardCopy.board.sidebar.steps.finalizeNote,
		});
	}

	rawSteps.sort((a, b) => {
		if (a.at === null && b.at === null) return a.order - b.order;
		if (a.at === null) return 1;
		if (b.at === null) return -1;
		return a.at - b.at || a.order - b.order;
	});

	let markedCurrent = false;
	return rawSteps.map((step) => {
		const timeText =
			step.at !== null
				? formatTimelineDateTime(step.at, detail.timezone)
				: (step.fallbackText ?? leaderboardCopy.common.dash);

		if (isFinalized) {
			return { key: step.key, label: step.label, timeText, state: "done" };
		}
		if (step.at !== null && nowSec >= step.at) {
			return { key: step.key, label: step.label, timeText, state: "done" };
		}
		if (!markedCurrent) {
			markedCurrent = true;
			return { key: step.key, label: step.label, timeText, state: "current" };
		}
		return { key: step.key, label: step.label, timeText, state: "upcoming" };
	});
}

export interface BoardTabProps {
	readonly detail: EventDetail;
	/** Tuỳ chọn chuyển tiếp cho `useLeaderboardLive` (hữu ích khi kiểm thử WebSocket). */
	readonly liveOptions?: UseLeaderboardLiveOptions;
}

/**
 * Tab Bảng thi đấu & Bảng xếp hạng (`renderBoardDetailView` + `renderBoardsListView`, `T3.12b` & `T4.4`/`T4.15`).
 */
export function BoardTab({ detail, liveOptions }: BoardTabProps) {
	const me = useMe();
	const reducedMotion = usePrefersReducedMotion();
	const [searchParams, setSearchParams] = useSearchParams();

	const signedInMe = me.data ?? null;
	const isMeUnauthorized =
		me.error instanceof ApiError && me.error.status === 401;
	const isGuest =
		(!me.isPending && !me.isError && me.data === null) || isMeUnauthorized;
	const isMeError = me.isError && !isMeUnauthorized;
	const canFetchProtected = !me.isPending && !me.isError && me.data != null;

	const boardsQuery = useQuery({
		queryKey: eventKeys.boards(detail.slug),
		queryFn: () => fetchEventBoards(detail.slug),
		staleTime: 60_000,
		retry: shouldRetryLeaderboardQuery,
		enabled: canFetchProtected,
	});

	const boards = boardsQuery.data?.boards ?? [];
	const hasMultipleBoards = boards.length > 1;
	const rawBoardParam = searchParams.get("board")?.trim() || null;
	const showBoardsSelector =
		(hasMultipleBoards || rawBoardParam !== null) && boards.length > 0;

	const selectedBoard: PublicEventBoard | null = useMemo(() => {
		if (rawBoardParam !== null) {
			return (
				boards.find((b) => b.slug === rawBoardParam) ??
				(hasMultipleBoards ? (boards[0] ?? null) : null)
			);
		}
		if (hasMultipleBoards) {
			return boards[0] ?? null;
		}
		return null;
	}, [boards, hasMultipleBoards, rawBoardParam]);

	const activeBoardSlug: string | undefined =
		rawBoardParam ??
		(hasMultipleBoards ? selectedBoard?.slug : undefined) ??
		undefined;

	const rawModeParam = searchParams.get("mode");
	const effectiveMode: LeaderboardType = useMemo(() => {
		if (rawModeParam === "team" && detail.has_teams) return "team";
		if (rawModeParam === "daily") return "daily";
		if (
			rawModeParam === null &&
			selectedBoard?.format === "team" &&
			detail.has_teams
		) {
			return "team";
		}
		return "individual";
	}, [detail.has_teams, rawModeParam, selectedBoard?.format]);

	const handleSelectBoard = (board: PublicEventBoard) => {
		setSearchParams(
			(prev) => {
				const next = new URLSearchParams(prev);
				next.set("board", board.slug);
				if (board.format === "team" && detail.has_teams) {
					next.set("mode", "team");
				} else {
					next.set("mode", "individual");
				}
				next.delete("sex");
				return next;
			},
			{ replace: true },
		);
	};

	const handleModeChange = (nextMode: LeaderboardType) => {
		setSearchParams(
			(prev) => {
				const next = new URLSearchParams(prev);
				next.set("mode", nextMode);
				return next;
			},
			{ replace: true },
		);
	};

	const rawQueryParam = searchParams.get("q");
	const [searchQuery, setSearchQuery] = useState<string>(() =>
		rawQueryParam ? rawQueryParam.slice(0, LEADERBOARD_SEARCH_MAX) : "",
	);
	const [prevRawQueryParam, setPrevRawQueryParam] = useState<string | null>(
		rawQueryParam,
	);
	if (rawQueryParam !== prevRawQueryParam) {
		setPrevRawQueryParam(rawQueryParam);
		const nextFromUrl = rawQueryParam
			? rawQueryParam.slice(0, LEADERBOARD_SEARCH_MAX)
			: "";
		if (nextFromUrl.trim() !== searchQuery.trim()) {
			setSearchQuery(nextFromUrl);
		}
	}

	const sexFilter = parseSexFilterParam(searchParams.get("sex"));
	const teamFilter = detail.has_teams
		? parseTeamFilterParam(searchParams.get("team"), detail.teams)
		: "all";

	const [showBlocked, setShowBlocked] = useState<boolean>(true);
	const [teamSort, setTeamSort] = useState<LeaderboardSort>("total");
	const [timelineExpanded, setTimelineExpanded] = useState<boolean>(false);

	const { minDate, maxDate } = useMemo(() => {
		const startIso = formatEpochIsoDateInTimezone(
			detail.start_at,
			detail.timezone,
		);
		const endIso = formatEpochIsoDateInTimezone(detail.end_at, detail.timezone);
		return startIso <= endIso
			? { minDate: startIso, maxDate: endIso }
			: { minDate: endIso, maxDate: startIso };
	}, [detail.end_at, detail.start_at, detail.timezone]);

	const defaultDailyDate = useMemo(
		() =>
			clampIsoDate(getTodayIsoInTimezone(detail.timezone), minDate, maxDate),
		[detail.timezone, maxDate, minDate],
	);

	const rawDateParam = searchParams.get("date");
	const selectedDate = useMemo(() => {
		if (rawDateParam !== null) {
			const parsed = isoDateSchema.safeParse(rawDateParam);
			if (parsed.success) {
				return clampIsoDate(parsed.data, minDate, maxDate);
			}
		}
		return defaultDailyDate;
	}, [defaultDailyDate, maxDate, minDate, rawDateParam]);

	const handleSearchChange = (nextValue: string) => {
		setSearchQuery(nextValue);
		setSearchParams(
			(prev) => {
				const next = new URLSearchParams(prev);
				if (nextValue.trim().length > 0) {
					next.set("q", nextValue);
				} else {
					next.delete("q");
				}
				return next;
			},
			{ replace: true },
		);
	};

	const handleSexFilterChange = (nextSex: LeaderboardSexFilter) => {
		setSearchParams(
			(prev) => {
				const next = new URLSearchParams(prev);
				if (nextSex === "all") {
					next.delete("sex");
				} else {
					next.set("sex", nextSex);
				}
				return next;
			},
			{ replace: true },
		);
	};

	const handleTeamFilterChange = (nextTeam: LeaderboardTeamFilter) => {
		setSearchParams(
			(prev) => {
				const next = new URLSearchParams(prev);
				if (nextTeam === "all") {
					next.delete("team");
				} else {
					next.set("team", String(nextTeam));
				}
				return next;
			},
			{ replace: true },
		);
	};

	const handleDateChange = (nextDate: string) => {
		const parsed = isoDateSchema.safeParse(nextDate);
		if (!parsed.success) return;
		const clamped = clampIsoDate(parsed.data, minDate, maxDate);
		setSearchParams(
			(prev) => {
				const next = new URLSearchParams(prev);
				next.set("date", clamped);
				return next;
			},
			{ replace: true },
		);
	};

	const sexQueryParam = sexFilter === "all" ? undefined : sexFilter;

	const individualQueryParams = useMemo(
		() => ({
			type: "individual" as const,
			...(activeBoardSlug !== undefined ? { board: activeBoardSlug } : {}),
			...(sexQueryParam !== undefined ? { sex: sexQueryParam } : {}),
		}),
		[activeBoardSlug, sexQueryParam],
	);

	const individualQuery = useQuery({
		queryKey: eventKeys.leaderboard(detail.slug, individualQueryParams),
		queryFn: async () => {
			const res = await fetchLeaderboard(detail.slug, individualQueryParams);
			if (res.type !== "individual") {
				throw new Error("Unexpected leaderboard response type");
			}
			return res;
		},
		staleTime: 60_000,
		retry: shouldRetryLeaderboardQuery,
		enabled: canFetchProtected && effectiveMode === "individual",
	});

	const teamQueryParams = useMemo(
		() => ({
			type: "team" as const,
			sort: "total" as const,
			...(activeBoardSlug !== undefined ? { board: activeBoardSlug } : {}),
		}),
		[activeBoardSlug],
	);

	const teamQuery = useQuery({
		queryKey: eventKeys.leaderboard(detail.slug, teamQueryParams),
		queryFn: async () => {
			const res = await fetchLeaderboard(detail.slug, teamQueryParams);
			if (res.type !== "team") {
				throw new Error("Unexpected leaderboard response type");
			}
			return res;
		},
		staleTime: 60_000,
		retry: shouldRetryLeaderboardQuery,
		enabled: canFetchProtected && detail.has_teams && effectiveMode === "team",
	});

	const dailyQueryParams = useMemo(
		() => ({
			type: "daily" as const,
			date: selectedDate,
			...(activeBoardSlug !== undefined ? { board: activeBoardSlug } : {}),
			...(sexQueryParam !== undefined ? { sex: sexQueryParam } : {}),
		}),
		[activeBoardSlug, selectedDate, sexQueryParam],
	);

	const dailyQuery = useQuery({
		queryKey: eventKeys.leaderboard(detail.slug, dailyQueryParams),
		queryFn: async () => {
			const res = await fetchLeaderboard(detail.slug, dailyQueryParams);
			if (res.type !== "daily") {
				throw new Error("Unexpected leaderboard response type");
			}
			return res;
		},
		staleTime: 60_000,
		retry: shouldRetryLeaderboardQuery,
		enabled: canFetchProtected && effectiveMode === "daily",
	});

	const activeQuery =
		effectiveMode === "team"
			? teamQuery
			: effectiveMode === "daily"
				? dailyQuery
				: individualQuery;

	const activeError = activeQuery.error;
	const isUnauthorizedError =
		isGuest || (activeError instanceof ApiError && activeError.status === 401);
	const isConsentError =
		activeError instanceof ApiError &&
		activeError.status === 403 &&
		activeError.code === "CONSENT_REQUIRED";

	const canConnectLive =
		canFetchProtected &&
		signedInMe !== null &&
		signedInMe.consent_at !== null &&
		!isUnauthorizedError &&
		!isConsentError &&
		detail.status !== "finalized" &&
		detail.status !== "draft" &&
		(liveOptions?.enabled ?? true);

	useLeaderboardLive(detail.slug, {
		...liveOptions,
		enabled: canConnectLive,
	});

	const handleManualRefresh = () => {
		void activeQuery.refetch();
	};

	const resetFilters = () => {
		setSearchQuery("");
		setShowBlocked(true);
		setSearchParams(
			(prev) => {
				const next = new URLSearchParams(prev);
				next.delete("sex");
				next.delete("team");
				next.delete("q");
				next.delete("date");
				return next;
			},
			{ replace: true },
		);
	};

	const modeOptions = useMemo(() => {
		const opts: { value: LeaderboardType; label: string }[] = [
			{ value: "individual", label: leaderboardCopy.board.modes.individual },
		];
		if (detail.has_teams) {
			opts.push({ value: "team", label: leaderboardCopy.board.modes.team });
		}
		opts.push({ value: "daily", label: leaderboardCopy.board.modes.daily });
		return opts;
	}, [detail.has_teams]);

	const finishSummaryItem = useMemo(
		() => detail.rules_summary.find((item) => item.key === "finish"),
		[detail.rules_summary],
	);

	const sportSummaryCards = useMemo<readonly RuleSummaryItem[]>(() => {
		const nonFinish = detail.rules_summary.filter(
			(item) => item.key !== "finish",
		);
		return nonFinish.length > 0 ? nonFinish : detail.rules_summary;
	}, [detail.rules_summary]);

	const defaultMinGoalDays = useMemo(
		() => extractMinGoalDays(finishSummaryItem?.value),
		[finishSummaryItem?.value],
	);

	const effectiveMinGoalDays = useMemo(() => {
		if (selectedBoard !== null) {
			return selectedBoard.goal_days > 0 ? selectedBoard.goal_days : null;
		}
		return defaultMinGoalDays;
	}, [defaultMinGoalDays, selectedBoard]);

	const goalDisplayValue = useMemo(() => {
		if (selectedBoard !== null) {
			return formatBoardGoalLabel(selectedBoard);
		}
		return finishSummaryItem?.value ?? leaderboardCopy.board.goalFallback;
	}, [finishSummaryItem?.value, selectedBoard]);

	const goalDisplaySubLabel = useMemo(() => {
		if (selectedBoard !== null) {
			return leaderboardCopy.board.boardOverriddenSubLabel(selectedBoard.name);
		}
		return leaderboardCopy.board.goalSubLabel;
	}, [selectedBoard]);

	const snapshotRows = useMemo<readonly LeaderboardTableRow[]>(() => {
		if (effectiveMode === "daily") {
			const rows = dailyQuery.data?.rows ?? [];
			return rows.map((r) => ({
				rank: r.rank,
				user_id: r.user_id,
				display_name: r.display_name,
				avatar_url: r.avatar_url,
				team_id: r.team_id,
				team: r.team,
				points_km: r.points_km,
				total_km: r.total_km,
				valid_days: null,
				finished: false,
				status: "ok" as const,
				activities_count: r.activities_count,
			}));
		}
		return individualQuery.data?.rows ?? [];
	}, [dailyQuery.data?.rows, effectiveMode, individualQuery.data?.rows]);

	const { activeRows, blockedRows } = useMemo(
		() =>
			filterLeaderboardRowsInMemory(snapshotRows, {
				teamFilter: detail.has_teams ? teamFilter : "all",
				searchQuery,
				showBlocked: effectiveMode === "individual" ? showBlocked : false,
			}),
		[
			detail.has_teams,
			effectiveMode,
			searchQuery,
			showBlocked,
			snapshotRows,
			teamFilter,
		],
	);

	const hasActiveFilters =
		searchQuery.trim().length > 0 ||
		sexFilter !== "all" ||
		(detail.has_teams && teamFilter !== "all") ||
		(effectiveMode === "individual" && !showBlocked);

	const effectiveVisibility =
		(effectiveMode === "team"
			? teamQuery.data?.visibility
			: effectiveMode === "daily"
				? dailyQuery.data?.visibility
				: individualQuery.data?.visibility) ?? detail.leaderboard_visibility;

	const hidePodiumForSelfOnly =
		effectiveVisibility === "self_only" && signedInMe?.role !== "admin";

	const effectiveTotalKmEvent =
		individualQuery.data?.total_km_event ??
		teamQuery.data?.total_km_event ??
		detail.total_km_event;

	const effectiveDailyDate = dailyQuery.data?.date ?? selectedDate;

	const timelineSteps = useMemo(
		() =>
			buildTimelineSteps(
				detail,
				timelineExpanded,
				Math.floor(Date.now() / 1000),
			),
		[detail, timelineExpanded],
	);

	const previewAthletes = useMemo(
		() =>
			(individualQuery.data?.rows ?? [])
				.filter((r) => r.status === "ok")
				.slice(0, 5),
		[individualQuery.data?.rows],
	);

	const remainingParticipants = Math.max(
		0,
		detail.participant_count - previewAthletes.length,
	);

	const contextBoardPart = activeBoardSlug ?? "";

	return (
		<div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[minmax(0,1fr)_320px] lg:gap-7">
			{/* Cột trái chính: Chọn bảng + Mục tiêu + Quy định + Bảng xếp hạng */}
			<div className="min-w-0">
				<h2 className="mb-4 font-display text-xl font-extrabold tracking-tight text-ink sm:text-2xl">
					{detail.has_teams
						? leaderboardCopy.board.headingWithTeams
						: leaderboardCopy.board.headingIndividual}
				</h2>

				{showBoardsSelector && (
					<section
						aria-label={leaderboardCopy.board.boardsSelectorAriaLabel}
						className="mb-6"
					>
						<h3 className="mb-2.5 text-sm font-bold text-ink">
							{leaderboardCopy.board.boardsSelectorHeading}
						</h3>
						<div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
							{boards.map((board) => {
								const isSelected = selectedBoard?.slug === board.slug;
								const badgeMeta = getBoardBadgeMeta(board);
								return (
									<button
										key={board.id}
										type="button"
										aria-pressed={isSelected}
										onClick={() => handleSelectBoard(board)}
										className={cn(
											"flex flex-col justify-between gap-2.5 rounded-lg border p-4 text-left transition-colors duration-[var(--duration-fast)]",
											isSelected
												? "border-brand-600 bg-tint"
												: "border-border bg-surface hover:border-brand-500 hover:bg-subtle",
										)}
									>
										<div className="flex items-start justify-between gap-2">
											<span className="text-sm font-extrabold text-ink">
												{board.name}
											</span>
											<Badge variant={badgeMeta.variant}>
												{badgeMeta.label}
											</Badge>
										</div>
										<div className="flex flex-wrap items-center justify-between gap-2 text-xs text-ink-2 tabular-nums">
											<span className="font-semibold text-brand-text">
												{formatBoardGoalLabel(board)}
											</span>
											<span className="text-ink-muted">
												{leaderboardCopy.board.boardParticipants(
													formatLeaderboardInt(board.participant_count),
												)}
											</span>
										</div>
									</button>
								);
							})}
						</div>
					</section>
				)}

				{/* Mục tiêu hoàn thành bảng đấu */}
				<section className="mb-6">
					<h3 className="mb-2.5 text-sm font-bold text-ink">
						{leaderboardCopy.board.goalHeading}
					</h3>
					<div className="inline-block min-w-[220px] rounded-lg border border-brand-100 bg-tint px-5 py-4">
						<div className="font-display text-xl font-extrabold tracking-tight text-brand-text tabular-nums sm:text-2xl">
							{goalDisplayValue}
						</div>
						<div className="mt-1 text-xs font-medium text-ink-muted">
							{goalDisplaySubLabel}
						</div>
					</div>
				</section>

				{/* Quy định đánh giá hoạt động hợp lệ */}
				<section className="mb-6 border-t border-border-subtle pt-5">
					<h3 className="mb-3.5 text-base font-bold text-ink">
						{leaderboardCopy.board.rulesHeading}
					</h3>

					<div className="mb-2 text-sm font-bold text-ink">
						{leaderboardCopy.board.generalRulesHeading}
					</div>
					<div className="mb-4 rounded-md border border-border bg-surface px-4 py-3.5">
						<div className="mb-1.5 text-xs text-ink-muted">
							{leaderboardCopy.board.generalRulesHint}
						</div>
						<div className="text-sm font-semibold leading-relaxed text-ink tabular-nums">
							{detail.rules_readable}
						</div>
					</div>

					{sportSummaryCards.length > 0 && (
						<>
							<div className="mb-2 text-sm font-bold text-ink">
								{leaderboardCopy.board.sportRulesHeading}
							</div>
							<div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
								{sportSummaryCards.map((card) => (
									<div
										key={card.key}
										className="rounded-md border border-border bg-surface px-4 py-3.5"
									>
										<RuleMiniIcon ruleKey={card.key} />
										<div className="text-sm font-bold text-ink tabular-nums">
											{card.value}
										</div>
										<div className="mt-0.5 text-xs text-ink-muted">
											{card.label}
										</div>
									</div>
								))}
							</div>
						</>
					)}
				</section>

				{/* Bảng xếp hạng + Chuyển chế độ */}
				<section className="border-t border-border-subtle pt-5">
					<div className="flex flex-wrap items-center justify-between gap-3">
						<div className="flex flex-wrap items-center gap-2.5">
							<h3 className="font-display text-lg font-extrabold text-ink">
								{leaderboardCopy.board.leaderboardHeading}
							</h3>
							{!isUnauthorizedError && !isConsentError && !isMeError && (
								<Button
									variant="outline"
									size="sm"
									onClick={handleManualRefresh}
									disabled={activeQuery.isFetching}
									title={leaderboardCopy.board.refreshTitle}
									aria-label={leaderboardCopy.board.refreshTitle}
									className="px-2.5"
								>
									<RefreshCw
										aria-hidden
										className={cn(
											"size-4",
											activeQuery.isFetching &&
												!reducedMotion &&
												"animate-spin",
										)}
									/>
								</Button>
							)}
							{detail.status === "finalized" && (
								<Badge variant="neutral">
									<Lock aria-hidden />
									<span>{leaderboardCopy.board.finalizedBadge}</span>
								</Badge>
							)}
						</div>

						<SegmentedControl
							ariaLabel={leaderboardCopy.board.modeAriaLabel}
							value={effectiveMode}
							onValueChange={handleModeChange}
							options={modeOptions}
						/>
					</div>

					{effectiveVisibility === "self_only" && !isUnauthorizedError && (
						<div className="mt-3 flex items-start gap-2.5 rounded-lg border border-brand-100 bg-tint px-4 py-3 text-xs text-ink-2">
							<ShieldAlert
								aria-hidden
								className="mt-0.5 size-4 shrink-0 text-brand-text"
							/>
							<div>
								<div className="font-bold text-ink">
									{leaderboardCopy.board.selfOnlyTitle}
								</div>
								<p className="mt-0.5 leading-relaxed text-ink-muted">
									{leaderboardCopy.board.selfOnlyDescription}
								</p>
							</div>
						</div>
					)}

					{isUnauthorizedError ? (
						<LeaderboardAuthGate />
					) : isConsentError ? (
						<LeaderboardConsentGate />
					) : isMeError ? (
						<div
							role="alert"
							className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-md border border-danger-border bg-danger-bg p-4 text-sm text-danger-text"
						>
							<span>{leaderboardCopy.common.loadFailed}</span>
							<Button
								variant="outline"
								size="sm"
								onClick={() => void me.refetch()}
							>
								{leaderboardCopy.common.retry}
							</Button>
						</div>
					) : effectiveMode === "team" ? (
						<TeamLeaderboard
							slug={detail.slug}
							rows={teamQuery.data?.rows ?? EMPTY_TEAM_ROWS}
							sort={teamSort}
							onSortChange={setTeamSort}
							myTeamId={detail.my_team_id}
							isLoading={me.isPending || teamQuery.isPending}
							isError={teamQuery.isError}
							onRetry={() => void teamQuery.refetch()}
						/>
					) : (
						<>
							<LeaderboardFilters
								mode={effectiveMode}
								searchQuery={searchQuery}
								onSearchChange={handleSearchChange}
								sexFilter={sexFilter}
								onSexFilterChange={handleSexFilterChange}
								hasTeams={detail.has_teams}
								teams={detail.teams}
								teamFilter={teamFilter}
								onTeamFilterChange={handleTeamFilterChange}
								showBlocked={showBlocked}
								onShowBlockedChange={setShowBlocked}
								selectedDate={
									effectiveMode === "daily" ? selectedDate : undefined
								}
								minDate={minDate}
								maxDate={maxDate}
								onDateChange={handleDateChange}
							/>

							{me.isPending || activeQuery.isPending ? (
								<LeaderboardSkeleton includePodium={!hidePodiumForSelfOnly} />
							) : activeQuery.isError ? (
								<div
									role="alert"
									className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-md border border-danger-border bg-danger-bg p-4 text-sm text-danger-text"
								>
									<span>{leaderboardCopy.common.loadFailed}</span>
									<Button
										variant="outline"
										size="sm"
										onClick={() => void activeQuery.refetch()}
									>
										{leaderboardCopy.common.retry}
									</Button>
								</div>
							) : activeRows.length === 0 && blockedRows.length === 0 ? (
								<LeaderboardTable
									mode={effectiveMode}
									snapshotRows={snapshotRows}
									activeRows={activeRows}
									blockedRows={blockedRows}
									viewerUserId={signedInMe?.id ?? null}
									minGoalDays={effectiveMinGoalDays}
									hasActiveFilters={hasActiveFilters}
									onResetFilters={resetFilters}
									contextKey={`${contextBoardPart}:${effectiveMode}:${sexFilter}:${effectiveMode === "daily" ? effectiveDailyDate : ""}`}
								/>
							) : (
								<div className="mt-3.5 rounded-xl border border-brand-100 bg-subtle px-3 pt-5 pb-4 md:px-5 md:pt-7 md:pb-5">
									{activeRows.length > 0 && !hidePodiumForSelfOnly && (
										<Podium rows={activeRows} />
									)}
									<LeaderboardTable
										mode={effectiveMode}
										snapshotRows={snapshotRows}
										activeRows={activeRows}
										blockedRows={blockedRows}
										viewerUserId={signedInMe?.id ?? null}
										minGoalDays={effectiveMinGoalDays}
										hasActiveFilters={hasActiveFilters}
										onResetFilters={resetFilters}
										contextKey={`${contextBoardPart}:${effectiveMode}:${sexFilter}:${effectiveMode === "daily" ? effectiveDailyDate : ""}`}
									/>
								</div>
							)}
						</>
					)}
				</section>
			</div>

			{/* Cột phải Sidebar: Thông tin chung + Mốc thời gian + CTA tham gia */}
			<aside className="flex flex-col gap-4">
				<section className="rounded-lg border border-border bg-surface p-5">
					<h3 className="mb-3.5 border-b border-border-subtle pb-3 text-base font-bold text-ink">
						{leaderboardCopy.board.sidebar.generalTitle}
					</h3>
					<div className="flex flex-col gap-2.5 text-sm text-ink-2">
						<div className="flex items-center gap-2.5">
							{detail.has_teams ? (
								<Users
									aria-hidden
									className="size-4 shrink-0 text-brand-text"
								/>
							) : (
								<User aria-hidden className="size-4 shrink-0 text-brand-text" />
							)}
							<span>
								{leaderboardCopy.board.sidebar.formatLabel}{" "}
								<strong className="font-bold text-ink">
									{detail.has_teams
										? leaderboardCopy.board.sidebar.formatTeam
										: leaderboardCopy.board.sidebar.formatIndividual}
								</strong>
							</span>
						</div>

						<div className="flex items-center gap-2.5">
							<Activity
								aria-hidden
								className="size-4 shrink-0 text-brand-text"
							/>
							<span>
								{leaderboardCopy.board.sidebar.sportLabel}{" "}
								<strong className="font-bold text-ink">
									{formatSportsLabel(detail.sports)}
								</strong>
							</span>
						</div>

						<div className="flex items-center gap-2.5">
							<Route aria-hidden className="size-4 shrink-0 text-brand-text" />
							<span>
								{leaderboardCopy.board.sidebar.totalKmLabel}{" "}
								<strong className="font-bold text-ink tabular-nums">
									{formatLeaderboardKm(effectiveTotalKmEvent)}{" "}
									{leaderboardCopy.common.kmUnit}
								</strong>
							</span>
						</div>
					</div>
				</section>

				<section className="rounded-lg border border-border bg-surface p-5">
					<h3 className="mb-3.5 border-b border-border-subtle pb-3 text-base font-bold text-ink">
						{leaderboardCopy.board.sidebar.timelineTitle}
					</h3>

					<ol className="flex flex-col">
						{timelineSteps.map((step, index) => {
							const isLast = index === timelineSteps.length - 1;
							const isDone = step.state === "done";
							const isActiveOrDone = isDone || step.state === "current";
							return (
								<li
									key={step.key}
									aria-current={step.state === "current" ? "step" : undefined}
									className={cn(
										"relative grid grid-cols-[22px_1fr] gap-3",
										isLast ? "pb-1" : "pb-4",
									)}
								>
									{!isLast && (
										<span
											aria-hidden
											className={cn(
												"absolute top-[22px] bottom-0.5 left-[10px] w-0.5",
												isDone ? "bg-brand-600" : "bg-border",
											)}
										/>
									)}
									<span
										aria-hidden
										className={cn(
											"relative z-10 grid size-[22px] place-items-center rounded-full border-2",
											isDone
												? "border-brand-600 bg-brand-600 text-on-brand"
												: isActiveOrDone
													? "border-brand-600 bg-surface"
													: "border-border bg-surface",
										)}
									>
										{isDone ? (
											<Check aria-hidden className="size-3 stroke-[3]" />
										) : (
											<span
												className={cn(
													"size-2 rounded-full",
													isActiveOrDone ? "bg-brand-600" : "bg-border",
												)}
											/>
										)}
									</span>
									<div>
										<div
											className={cn(
												"text-xs tabular-nums",
												isActiveOrDone
													? "font-semibold text-brand-text"
													: "text-ink-muted",
											)}
										>
											{step.label}
										</div>
										<div
											className={cn(
												"mt-0.5 text-sm font-bold tabular-nums",
												isActiveOrDone ? "text-brand-text" : "text-ink",
											)}
										>
											{step.timeText}
										</div>
									</div>
								</li>
							);
						})}
					</ol>

					<button
						type="button"
						onClick={() => setTimelineExpanded((prev) => !prev)}
						className="mt-2 inline-flex items-center gap-1 rounded-sm py-1 text-xs font-bold text-brand-text transition-colors duration-[var(--duration-fast)] hover:underline"
					>
						<span>
							{timelineExpanded
								? leaderboardCopy.board.sidebar.collapse
								: leaderboardCopy.board.sidebar.expandMore}
						</span>
						<ChevronDown
							aria-hidden
							className={cn(
								"size-3.5 transition-transform duration-[var(--duration-fast)]",
								timelineExpanded && "rotate-180",
							)}
						/>
					</button>
				</section>

				<section className="rounded-lg border border-border bg-surface p-5">
					<h3 className="mb-3.5 border-b border-border-subtle pb-3 text-base font-bold text-ink">
						{leaderboardCopy.board.sidebar.athletesTitle}
					</h3>

					<div className="flex items-center justify-between gap-3">
						{previewAthletes.length > 0 ? (
							<>
								<div className="flex items-center">
									{previewAthletes.map((athlete, idx) => (
										<span
											key={athlete.user_id}
											aria-hidden
											className={cn(
												"inline-grid size-7.5 place-items-center rounded-full border-2 border-surface bg-tint text-xs font-bold text-brand-text",
												idx > 0 && "-ml-2",
											)}
										>
											{getInitials(athlete.display_name)}
										</span>
									))}
								</div>
								<span className="text-xs font-bold text-ink-muted tabular-nums">
									{remainingParticipants > 0
										? leaderboardCopy.board.sidebar.participantsExtra(
												formatLeaderboardInt(remainingParticipants),
											)
										: leaderboardCopy.board.sidebar.participantsTotal(
												formatLeaderboardInt(detail.participant_count),
											)}
								</span>
							</>
						) : (
							<span className="text-xs font-bold text-ink-muted tabular-nums">
								{leaderboardCopy.board.sidebar.participantsTotal(
									formatLeaderboardInt(detail.participant_count),
								)}
							</span>
						)}
					</div>

					<Button asChild className="mt-4 w-full">
						<Link to={`/events/${encodeURIComponent(detail.slug)}/join`}>
							{detail.joined
								? leaderboardCopy.board.sidebar.ctaJoined
								: leaderboardCopy.board.sidebar.ctaJoin}
						</Link>
					</Button>
				</section>
			</aside>
		</div>
	);
}
