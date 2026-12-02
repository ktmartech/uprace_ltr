import type { TeamMemberRow } from "@shared/leaderboard";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, Check, Crown, ShieldAlert, Users } from "lucide-react";
import { useMemo } from "react";
import { Link, useParams } from "react-router";
import {
	AthleteAvatar,
	BlockedReasonBadge,
	LeaderboardAuthGate,
	LeaderboardConsentGate,
	LeaderboardSkeleton,
	RankBadge,
} from "@/components/leaderboard/LeaderboardPrimitives";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { formatLeaderboardKm, leaderboardCopy } from "@/copy/leaderboard";
import { useMe } from "@/hooks/useMe";
import { ApiError, eventKeys, fetchTeamDetail } from "@/lib/api";
import { cn } from "@/lib/utils";

const POSITIVE_INT_RE = /^[1-9]\d*$/;

function parsePositiveTeamId(rawId: string | undefined): number | null {
	if (!rawId || !POSITIVE_INT_RE.test(rawId)) return null;
	const parsed = Number(rawId);
	return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

function shouldRetryTeamQuery(failureCount: number, err: unknown): boolean {
	return err instanceof ApiError && err.status < 500 ? false : failureCount < 1;
}

export interface TeamMembersProps {
	readonly members: readonly TeamMemberRow[];
	readonly viewerUserId: number | null;
	readonly isSelfOnlyRestricted?: boolean;
}

/**
 * Bảng thành viên đội thi đấu (`docs/19 T3.12b`, `BR-19`, `BR-27`):
 * thành viên hợp lệ xếp trước, thành viên bị chặn xếp cuối với `"—"` km + huy hiệu `Đã bị chặn` + tooltip lý do công khai.
 */
export function TeamMembers({
	members,
	viewerUserId,
	isSelfOnlyRestricted = false,
}: TeamMembersProps) {
	const { activeMembers, blockedMembers } = useMemo(() => {
		const active: TeamMemberRow[] = [];
		const blocked: TeamMemberRow[] = [];
		for (const m of members) {
			if (m.status === "blocked") {
				blocked.push(m);
			} else {
				active.push(m);
			}
		}
		return { activeMembers: active, blockedMembers: blocked };
	}, [members]);

	if (activeMembers.length === 0 && blockedMembers.length === 0) {
		if (isSelfOnlyRestricted) {
			return (
				<div className="flex items-start gap-2.5 rounded-xl border border-brand-100 bg-tint px-5 py-4 text-xs text-ink-2">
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
			);
		}
		return (
			<div className="rounded-xl border border-dashed border-border bg-surface px-5 py-9 text-center text-sm text-ink-muted">
				{leaderboardCopy.teamPage.emptyMembers}
			</div>
		);
	}

	return (
		<div className="space-y-3">
			{isSelfOnlyRestricted && (
				<div className="flex items-start gap-2.5 rounded-lg border border-brand-100 bg-tint px-4 py-3 text-xs text-ink-2">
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

			<section
				aria-label={leaderboardCopy.teamPage.membersAriaLabel}
				className="rounded-xl border border-brand-100 bg-subtle px-3 pt-5 pb-4 md:px-5 md:pt-6 md:pb-5"
			>
				<div className="grid grid-cols-[40px_minmax(0,1fr)_auto] gap-2.5 px-3.5 pb-2.5 text-xs font-semibold text-ink-muted sm:grid-cols-[48px_minmax(0,1fr)_120px_128px]">
					<div>{leaderboardCopy.teamPage.colRank}</div>
					<div>{leaderboardCopy.teamPage.colMember}</div>
					<div className="hidden sm:block">
						{leaderboardCopy.teamPage.colDays}
					</div>
					<div className="text-right">{leaderboardCopy.teamPage.colPoints}</div>
				</div>

				<div className="flex flex-col gap-2">
					{activeMembers.map((member, index) => {
						const isMe =
							viewerUserId !== null && member.user_id === viewerUserId;
						const validDays = member.valid_days ?? 0;

						return (
							<div
								key={member.user_id}
								data-testid={`team-member-${member.user_id}`}
								className={cn(
									"grid grid-cols-[40px_minmax(0,1fr)_auto] items-center gap-2.5 rounded-md border px-3.5 py-2.5 shadow-xs sm:grid-cols-[48px_minmax(0,1fr)_120px_128px]",
									isMe
										? "border-brand-500/40 bg-tint"
										: "border-border-subtle bg-surface",
								)}
							>
								<div className="flex items-center justify-center">
									<RankBadge rank={index + 1} />
								</div>

								<div className="flex min-w-0 items-center gap-2.5">
									<AthleteAvatar
										displayName={member.display_name}
										avatarUrl={member.avatar_url}
									/>
									<div className="min-w-0">
										<div className="flex flex-wrap items-center gap-1.5">
											<span className="truncate text-sm font-bold text-ink">
												{member.display_name}
											</span>
											{member.is_captain && (
												<Badge variant="warn">
													<Crown aria-hidden />
													<span>{leaderboardCopy.teamPage.captainBadge}</span>
												</Badge>
											)}
											{isMe && (
												<Badge variant="blue">
													{leaderboardCopy.table.youBadge}
												</Badge>
											)}
											{member.finished && (
												<Badge variant="ok">
													<Check aria-hidden />
													<span>{leaderboardCopy.table.finishedBadge}</span>
												</Badge>
											)}
										</div>
										<div className="mt-0.5 text-xs text-ink-muted tabular-nums sm:hidden">
											{leaderboardCopy.table.validDaysShort(validDays)}
										</div>
									</div>
								</div>

								<div className="hidden text-sm font-medium text-ink-2 tabular-nums sm:block">
									{leaderboardCopy.table.validDaysShort(validDays)}
								</div>

								<div className="text-right">
									<div className="text-sm font-bold text-ink tabular-nums">
										{formatLeaderboardKm(member.points_km)}{" "}
										{leaderboardCopy.common.kmUnit}
									</div>
									<div className="text-xs text-ink-muted tabular-nums">
										{leaderboardCopy.table.actualKm(
											formatLeaderboardKm(member.total_km),
										)}
									</div>
								</div>
							</div>
						);
					})}

					{blockedMembers.map((blocked) => (
						<div
							key={`blocked-${blocked.user_id}`}
							data-testid={`team-blocked-member-${blocked.user_id}`}
							className="grid grid-cols-[40px_minmax(0,1fr)_auto] items-center gap-2.5 rounded-md border border-border bg-subtle px-3.5 py-2.5 text-ink-muted opacity-85 sm:grid-cols-[48px_minmax(0,1fr)_120px_128px]"
						>
							<div className="flex items-center justify-center font-bold tabular-nums">
								{leaderboardCopy.common.dash}
							</div>

							<div className="flex min-w-0 items-center gap-2.5">
								<AthleteAvatar
									displayName={blocked.display_name}
									avatarUrl={blocked.avatar_url}
									muted
								/>
								<div className="min-w-0">
									<div className="flex flex-wrap items-center gap-1.5">
										<span className="truncate text-sm font-bold text-ink-muted">
											{blocked.display_name}
										</span>
										{blocked.is_captain && (
											<Badge variant="neutral">
												<Crown aria-hidden />
												<span>{leaderboardCopy.teamPage.captainBadge}</span>
											</Badge>
										)}
										<BlockedReasonBadge reason={blocked.block_public_reason} />
									</div>
									<div className="mt-0.5 text-xs text-ink-muted">
										{leaderboardCopy.teamPage.blockedSubtitle}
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
					))}
				</div>
			</section>
		</div>
	);
}

function TeamNotFoundCard({ backUrl }: { backUrl: string }) {
	return (
		<section className="mx-auto my-6 max-w-lg rounded-xl border border-border bg-surface p-8 text-center shadow-sm">
			<h1 className="font-display text-xl font-extrabold text-ink">
				{leaderboardCopy.teamPage.notFoundHeading}
			</h1>
			<p className="mt-2 mb-5 text-sm text-ink-muted">
				{leaderboardCopy.teamPage.notFoundDescription}
			</p>
			<Button variant="outline" asChild>
				<Link to={backUrl}>
					<ArrowLeft aria-hidden />
					<span>{leaderboardCopy.teamPage.backToTeamBoard}</span>
				</Link>
			</Button>
		</section>
	);
}

/**
 * Route độc lập `/events/:slug/teams/:id` (`T3.12b`, `docs/07 §3`, `BR-13`, `BR-19`).
 */
export function EventTeamPage() {
	const { slug, id } = useParams<{ slug: string; id: string }>();
	const me = useMe();

	const validTeamId = parsePositiveTeamId(id);
	const backToTeamBoardUrl = slug
		? `/events/${encodeURIComponent(slug)}?tab=board&mode=team`
		: "/events";

	const isMeUnauthorized =
		me.error instanceof ApiError && me.error.status === 401;
	const isGuest =
		(!me.isPending && !me.isError && me.data === null) || isMeUnauthorized;
	const canFetchTeam =
		Boolean(slug) &&
		validTeamId !== null &&
		!me.isPending &&
		!me.isError &&
		me.data != null;

	const teamQuery = useQuery({
		queryKey: eventKeys.teamDetail(slug ?? "", validTeamId ?? 0),
		queryFn: () => fetchTeamDetail(slug ?? "", validTeamId ?? 0),
		enabled: canFetchTeam,
		retry: shouldRetryTeamQuery,
	});

	if (isGuest) {
		return <LeaderboardAuthGate headingLevel="h1" />;
	}

	if (!slug || validTeamId === null) {
		return <TeamNotFoundCard backUrl={backToTeamBoardUrl} />;
	}

	if (me.isError) {
		return (
			<div
				role="alert"
				className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-danger-border bg-danger-bg p-4 text-sm text-danger-text"
			>
				<span>{leaderboardCopy.common.loadFailed}</span>
				<Button variant="outline" size="sm" onClick={() => void me.refetch()}>
					{leaderboardCopy.common.retry}
				</Button>
			</div>
		);
	}

	if (me.isPending || teamQuery.isPending) {
		return (
			<div className="space-y-4">
				<div className="h-9 w-44 animate-pulse rounded-md bg-muted" />
				<div className="h-32 animate-pulse rounded-xl bg-muted" />
				<LeaderboardSkeleton includePodium={false} />
			</div>
		);
	}

	if (teamQuery.error instanceof ApiError) {
		if (teamQuery.error.status === 401) {
			return <LeaderboardAuthGate headingLevel="h1" />;
		}
		if (
			teamQuery.error.status === 403 &&
			teamQuery.error.code === "CONSENT_REQUIRED"
		) {
			return <LeaderboardConsentGate headingLevel="h1" />;
		}
		if (teamQuery.error.status === 404) {
			return <TeamNotFoundCard backUrl={backToTeamBoardUrl} />;
		}
	}

	if (teamQuery.isError || !teamQuery.data) {
		return (
			<div
				role="alert"
				className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-danger-border bg-danger-bg p-4 text-sm text-danger-text"
			>
				<span>{leaderboardCopy.common.loadFailed}</span>
				<Button
					variant="outline"
					size="sm"
					onClick={() => void teamQuery.refetch()}
				>
					{leaderboardCopy.common.retry}
				</Button>
			</div>
		);
	}

	const { team, members } = teamQuery.data;
	const isSelfOnlyRestricted = members.length < team.member_count;

	return (
		<div className="space-y-6">
			<div>
				<Button variant="outline" size="sm" asChild>
					<Link to={backToTeamBoardUrl}>
						<ArrowLeft aria-hidden />
						<span>{leaderboardCopy.teamPage.backToTeamBoard}</span>
					</Link>
				</Button>
			</div>

			<section className="rounded-2xl border border-border bg-surface p-5 shadow-sm sm:p-7">
				<div className="flex flex-wrap items-start justify-between gap-4">
					<div>
						<div className="inline-flex items-center gap-2 text-xs font-bold text-brand-text">
							<Users aria-hidden className="size-4" />
							<span className="tabular-nums">
								{leaderboardCopy.teamPage.memberSummary(
									team.active_member_count,
									team.member_count,
								)}
							</span>
						</div>
						<h1 className="mt-1 font-display text-2xl font-extrabold tracking-tight text-ink sm:text-3xl">
							{team.name}
						</h1>
						<p className="mt-1.5 text-sm text-ink-2">
							{leaderboardCopy.teamPage.captainLabel}{" "}
							<strong className="font-semibold text-ink">
								{team.captain_display_name ??
									leaderboardCopy.teamPage.noCaptain}
							</strong>
						</p>
					</div>
				</div>

				<div className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-4">
					<div className="rounded-lg border border-brand-100 bg-tint px-4 py-3.5">
						<div className="text-xs font-medium text-ink-muted">
							{leaderboardCopy.teamPage.statPointsKm}
						</div>
						<div className="mt-1 font-display text-xl font-extrabold text-brand-text tabular-nums">
							{formatLeaderboardKm(team.points_km)}{" "}
							<span className="text-sm font-bold text-ink">
								{leaderboardCopy.common.kmUnit}
							</span>
						</div>
					</div>

					<div className="rounded-lg border border-border bg-subtle px-4 py-3.5">
						<div className="text-xs font-medium text-ink-muted">
							{leaderboardCopy.teamPage.statActualKm}
						</div>
						<div className="mt-1 font-display text-xl font-extrabold text-ink tabular-nums">
							{formatLeaderboardKm(team.total_km)}{" "}
							<span className="text-sm font-bold text-ink-2">
								{leaderboardCopy.common.kmUnit}
							</span>
						</div>
					</div>

					<div className="rounded-lg border border-border bg-subtle px-4 py-3.5">
						<div className="text-xs font-medium text-ink-muted">
							{leaderboardCopy.teamPage.statAvgPointsKm}
						</div>
						<div className="mt-1 font-display text-xl font-extrabold text-ink tabular-nums">
							{formatLeaderboardKm(team.avg_points_km)}{" "}
							<span className="text-sm font-bold text-ink-2">
								{leaderboardCopy.common.kmUnit}
							</span>
						</div>
					</div>

					<div className="rounded-lg border border-border bg-subtle px-4 py-3.5">
						<div className="text-xs font-medium text-ink-muted">
							{leaderboardCopy.teamPage.statActiveMembers}
						</div>
						<div className="mt-1 font-display text-xl font-extrabold text-ink tabular-nums">
							{team.active_member_count}/{team.member_count}
						</div>
					</div>
				</div>

				<div className="mt-7 border-t border-border-subtle pt-6">
					<h2 className="mb-3.5 font-display text-lg font-extrabold text-ink">
						{leaderboardCopy.teamPage.membersHeading}
					</h2>
					<TeamMembers
						members={members}
						viewerUserId={me.data?.id ?? null}
						isSelfOnlyRestricted={isSelfOnlyRestricted}
					/>
				</div>
			</section>
		</div>
	);
}
