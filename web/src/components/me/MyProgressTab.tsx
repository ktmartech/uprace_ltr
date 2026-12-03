import type { EventDetail } from "@shared/events";
import type {
	MyBlockItem,
	MyEventBlockBanner,
	MyProgressJoined,
} from "@shared/me";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
	ArrowRight,
	Ban,
	Calendar,
	CircleAlert,
	CircleCheck,
	Lock,
	RefreshCw,
	Users,
	Zap,
} from "lucide-react";
import { useState } from "react";
import { Link, useParams } from "react-router";
import { useConsentDialog } from "@/components/ConsentContext";
import { AppealDialog } from "@/components/events/AppealDialog";
import { findMatchingBlockItem } from "@/components/events/BlockedBanner";
import { ChangeTeamDialog } from "@/components/me/ChangeTeamDialog";
import { DailyKmChart } from "@/components/me/DailyKmChart";
import {
	formatCleanNumber,
	formatDateInTz,
	formatDateTimeInTz,
	formatKm,
	formatTimezoneLabelVi,
} from "@/components/me/me-format";
import { ProgressBar } from "@/components/me/ProgressBar";
import {
	ConnectWithStravaButton,
	PoweredByStrava,
} from "@/components/StravaBrand";
import { StatusPill } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { meEventCopy } from "@/copy/me-event";
import { useMe } from "@/hooks/useMe";
import { useMyProgressQuery } from "@/hooks/useMyProgressQuery";
import { ApiError, eventKeys, resyncMyActivities } from "@/lib/api";
import { cn } from "@/lib/utils";

function shouldRetryMeQuery(failureCount: number, error: unknown): boolean {
	if (error instanceof ApiError && error.status < 500) {
		return false;
	}
	return failureCount < 1;
}

export interface MyProgressTabProps {
	detail: EventDetail;
	onOpenLogTab?: () => void;
	hideBlockedBanner?: boolean;
}

export function MeGuestGate({
	headingLevel = "h2",
}: {
	headingLevel?: "h1" | "h2";
} = {}) {
	const HeadingTag = headingLevel;
	return (
		<section className="mx-auto my-4 max-w-xl rounded-xl border border-dashed border-border bg-surface px-5 py-9 text-center">
			<div className="mx-auto mb-3.5 grid size-12 place-items-center rounded-md bg-tint text-brand-text">
				<Lock aria-hidden className="size-5" />
			</div>
			<HeadingTag className="text-lg font-extrabold tracking-tight text-ink">
				{meEventCopy.guestGate.heading}
			</HeadingTag>
			<p className="mx-auto mt-2 mb-5 max-w-md text-sm text-ink-muted">
				{meEventCopy.guestGate.description}
			</p>
			<div className="flex justify-center">
				<ConnectWithStravaButton />
			</div>
		</section>
	);
}

export function MeConsentGate({
	headingLevel = "h2",
}: {
	headingLevel?: "h1" | "h2";
} = {}) {
	const { openConsentDialog } = useConsentDialog();
	const HeadingTag = headingLevel;
	return (
		<section className="mx-auto my-4 max-w-xl rounded-xl border border-border bg-surface px-5 py-8 text-center shadow-xs">
			<div className="mx-auto mb-3.5 grid size-11 place-items-center rounded-md bg-tint text-brand-text">
				<Lock aria-hidden className="size-5" />
			</div>
			<HeadingTag className="text-lg font-extrabold tracking-tight text-ink">
				{meEventCopy.consentGate.heading}
			</HeadingTag>
			<p className="mx-auto mt-2 mb-5 max-w-md text-sm text-ink-muted">
				{meEventCopy.consentGate.description}
			</p>
			<Button onClick={openConsentDialog}>
				{meEventCopy.consentGate.openButton}
			</Button>
		</section>
	);
}

export function BlockedAthleteBanner({
	eventName,
	eventSlug,
	blockItem,
	blocked,
	timezone,
}: {
	eventName: string;
	eventSlug?: string;
	blockItem?: MyBlockItem | null;
	blocked: MyEventBlockBanner;
	timezone: string;
}) {
	const { slug: routeSlug } = useParams<{ slug?: string }>();
	const me = useMe();
	const [appealOpen, setAppealOpen] = useState(false);

	const resolvedBlock =
		blockItem !== undefined
			? blockItem
			: findMatchingBlockItem(me.data?.blocks, eventSlug ?? routeSlug);

	const publicReason =
		blocked.reason_public?.trim() || meEventCopy.blocked.defaultReason;

	return (
		<>
			<div
				role="alert"
				className="mb-5 flex flex-col gap-3 rounded-lg border border-danger-border bg-danger-bg px-5 py-4 md:flex-row md:items-center md:justify-between"
			>
				<div className="flex items-start gap-3">
					<Ban
						aria-hidden
						className="mt-0.5 size-5 shrink-0 text-danger-text"
					/>
					<div className="min-w-0">
						<p className="font-bold text-danger-text">
							{meEventCopy.blocked.heading(eventName)}
						</p>
						<p className="mt-1 text-sm text-danger-text/90">
							<span>{meEventCopy.blocked.reasonPrefix} </span>
							<strong className="font-semibold">{publicReason}</strong>
							<span aria-hidden> · </span>
							{blocked.expires_at !== null ? (
								<span className="tabular-nums">
									{meEventCopy.blocked.expiresPrefix}{" "}
									{formatDateTimeInTz(blocked.expires_at, timezone)}
								</span>
							) : (
								<span>{meEventCopy.blocked.scopeNote}</span>
							)}
							<span aria-hidden> · </span>
							<Link
								to="/help"
								className="font-semibold underline underline-offset-4 hover:opacity-80"
							>
								{meEventCopy.blocked.helpLink}
							</Link>
						</p>
					</div>
				</div>

				{resolvedBlock && (
					<div className="shrink-0">
						{resolvedBlock.appeal_status === "open" ? (
							<StatusPill status="warn">
								{meEventCopy.blocked.appealOpenBadge}
							</StatusPill>
						) : resolvedBlock.appeal_status === "rejected" ? (
							<StatusPill status="danger">
								{meEventCopy.blocked.appealRejectedBadge}
							</StatusPill>
						) : resolvedBlock.appeal_status === "accepted" ? (
							<StatusPill status="ok">
								{meEventCopy.blocked.appealAcceptedBadge}
							</StatusPill>
						) : (
							<Button
								variant="outline"
								size="sm"
								onClick={() => setAppealOpen(true)}
							>
								{meEventCopy.blocked.appealCta}
							</Button>
						)}
					</div>
				)}
			</div>

			{resolvedBlock && resolvedBlock.appeal_status === null && (
				<AppealDialog
					open={appealOpen}
					onOpenChange={setAppealOpen}
					block={resolvedBlock}
				/>
			)}
		</>
	);
}

function ProgressSkeleton() {
	return (
		<div
			role="status"
			aria-label={meEventCopy.common.loading}
			className="space-y-5"
		>
			<div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
				{[1, 2, 3, 4, 5].map((item) => (
					<div
						key={item}
						className="h-20 animate-pulse rounded-lg border border-border bg-muted"
					/>
				))}
			</div>
			<div className="grid grid-cols-1 gap-6 lg:grid-cols-[1fr_320px]">
				<div className="h-80 animate-pulse rounded-lg border border-border bg-muted" />
				<div className="h-64 animate-pulse rounded-lg border border-border bg-muted" />
			</div>
		</div>
	);
}

function resolveResyncErrorMessage(error: unknown): string {
	if (
		error instanceof ApiError &&
		(error.code === "RESYNC_TOO_SOON" || error.status === 429)
	) {
		return meEventCopy.resync.rateLimitMessage;
	}
	return meEventCopy.resync.errorMessage;
}

function EventProgressSidebar({
	detail,
	canResync = false,
}: {
	detail: EventDetail;
	canResync?: boolean;
}) {
	const queryClient = useQueryClient();
	const dateRange = `${formatDateInTz(detail.start_at, detail.timezone)} – ${formatDateInTz(detail.end_at, detail.timezone)}`;

	const resyncMutation = useMutation({
		mutationFn: resyncMyActivities,
		onSuccess: async () => {
			await Promise.all([
				queryClient.invalidateQueries({
					queryKey: eventKeys.myProgress(detail.slug),
				}),
				queryClient.invalidateQueries({
					queryKey: ["events", "myActivities", detail.slug],
				}),
			]);
			import("sonner")
				.then(({ toast }) => {
					toast.success(meEventCopy.resync.successMessage);
				})
				.catch(() => {
					// Bỏ qua nếu môi trường test không nạp UI toast.
				});
		},
	});

	return (
		<aside className="flex flex-col gap-4">
			<div className="rounded-lg border border-border bg-surface p-5">
				<h3 className="mb-3.5 border-b border-border-subtle pb-3 text-base font-bold text-ink">
					{meEventCopy.sidebar.summaryTitle}
				</h3>
				<dl className="flex flex-col gap-3 text-sm">
					<div className="flex items-start gap-2.5 text-ink-2">
						<Calendar
							aria-hidden
							className="mt-0.5 size-4 shrink-0 text-brand-text"
						/>
						<div>
							<dt className="text-xs text-ink-muted">
								{meEventCopy.sidebar.timeRangeLabel}
							</dt>
							<dd className="font-semibold text-ink tabular-nums">
								{dateRange}
							</dd>
						</div>
					</div>
					<div className="flex items-start gap-2.5 text-ink-2">
						<Users
							aria-hidden
							className="mt-0.5 size-4 shrink-0 text-brand-text"
						/>
						<div>
							<dt className="text-xs text-ink-muted">
								{meEventCopy.sidebar.participantsLabel}
							</dt>
							<dd className="font-semibold text-ink tabular-nums">
								{meEventCopy.sidebar.participantsValue(
									detail.participant_count,
								)}
								<span aria-hidden> · </span>
								{meEventCopy.sidebar.totalEventKmValue(
									formatKm(detail.total_km_event),
								)}
							</dd>
						</div>
					</div>
					{detail.rules_readable.length > 0 && (
						<div className="border-t border-border-subtle pt-2.5">
							<dt className="text-xs font-semibold text-ink-muted">
								{meEventCopy.sidebar.rulesLabel}
							</dt>
							<dd className="mt-1 text-xs leading-relaxed text-ink-2 tabular-nums">
								{detail.rules_readable}
							</dd>
						</div>
					)}
				</dl>
			</div>

			<div className="rounded-lg border border-border bg-surface p-5">
				<h3 className="mb-3.5 border-b border-border-subtle pb-3 text-base font-bold text-ink">
					{meEventCopy.sidebar.syncSecurityTitle}
				</h3>
				<div className="flex flex-col gap-2.5 text-sm text-ink-2">
					<div className="flex items-start gap-2.5">
						<Zap
							aria-hidden
							className="mt-0.5 size-4 shrink-0 text-brand-text"
						/>
						<span>
							{meEventCopy.sidebar.webhookLead}{" "}
							<strong className="font-bold text-ink">
								{meEventCopy.sidebar.webhookValue}
							</strong>
						</span>
					</div>
					<div className="flex items-start gap-2.5">
						<Lock
							aria-hidden
							className="mt-0.5 size-4 shrink-0 text-brand-text"
						/>
						<span>{meEventCopy.sidebar.privacyNote}</span>
					</div>
				</div>

				{canResync && (
					<div className="mt-3.5 border-t border-border-subtle pt-3">
						<p className="mb-2 text-xs text-ink-muted">
							{meEventCopy.resync.hint}
						</p>
						<Button
							variant="outline"
							size="sm"
							onClick={() => resyncMutation.mutate()}
							disabled={resyncMutation.isPending}
							className="w-full"
						>
							<RefreshCw
								aria-hidden
								className={cn(resyncMutation.isPending && "animate-spin")}
							/>
							<span>
								{resyncMutation.isPending
									? meEventCopy.resync.pending
									: meEventCopy.resync.cta}
							</span>
						</Button>

						{resyncMutation.isSuccess && (
							<output
								aria-live="polite"
								className="mt-2.5 flex items-start gap-1.5 rounded-md border border-ok-border bg-ok-bg px-3 py-2 text-xs font-medium text-ok-text"
							>
								<CircleCheck aria-hidden className="mt-0.5 size-3.5 shrink-0" />
								<span>{meEventCopy.resync.successMessage}</span>
							</output>
						)}

						{resyncMutation.isError && (
							<div
								role="alert"
								className="mt-2.5 flex items-start gap-1.5 rounded-md border border-warn-border bg-warn-bg px-3 py-2 text-xs font-medium text-warn-text"
							>
								<CircleAlert aria-hidden className="mt-0.5 size-3.5 shrink-0" />
								<div className="min-w-0">
									<p>{resolveResyncErrorMessage(resyncMutation.error)}</p>
									<p className="mt-1">
										<Link
											to="/help"
											className="font-semibold underline underline-offset-4 hover:opacity-80"
										>
											{meEventCopy.resync.helpLink}
										</Link>
									</p>
								</div>
							</div>
						)}
					</div>
				)}

				<div className="mt-3.5 flex flex-wrap items-center justify-between gap-2 border-t border-border-subtle pt-3">
					<PoweredByStrava />
					<span className="text-xs text-ink-muted tabular-nums">
						{meEventCopy.sidebar.timezonePrefix}{" "}
						{formatTimezoneLabelVi(detail.timezone)}
					</span>
				</div>
			</div>
		</aside>
	);
}

function KpiCell({
	label,
	value,
	unit,
	tone = "default",
}: {
	label: string;
	value: string;
	unit?: string;
	tone?: "default" | "ok" | "warn" | "muted";
}) {
	return (
		<div className="border-b border-r border-border-subtle px-4 py-4">
			<div
				className={cn(
					"font-display text-2xl font-extrabold tracking-tight tabular-nums leading-tight",
					tone === "ok" && "text-ok-text",
					tone === "warn" && "text-warn-text",
					tone === "muted" && "text-ink-muted",
					tone === "default" && "text-ink",
				)}
			>
				{value}
				{unit && (
					<small className="ml-0.5 font-sans text-xs font-semibold tracking-normal text-ink-muted">
						{unit}
					</small>
				)}
			</div>
			<div className="mt-1 text-xs font-semibold uppercase tracking-wide text-ink-muted">
				{label}
			</div>
		</div>
	);
}

function JoinedProgressContent({
	detail,
	progress,
	onOpenLogTab,
	hideBlockedBanner = false,
}: {
	detail: EventDetail;
	progress: MyProgressJoined;
	onOpenLogTab?: () => void;
	hideBlockedBanner?: boolean;
}) {
	const [teamDialogOpen, setTeamDialogOpen] = useState(false);

	const canChangeTeam =
		detail.has_teams &&
		detail.teams.length > 0 &&
		progress.blocked === null &&
		(detail.status === "upcoming" || detail.status === "running") &&
		(detail.team_lock_at === null ||
			Math.floor(Date.now() / 1000) < detail.team_lock_at);

	const canResync =
		detail.status !== "finalized" &&
		detail.status !== "draft" &&
		progress.backfill_status !== "pending" &&
		progress.backfill_status !== "running";

	const currentBasisKm =
		progress.km_basis === "points_km" ? progress.points_km : progress.total_km;
	const remainingDays = Math.max(0, progress.target_days - progress.valid_days);

	const rankText =
		progress.rank !== null
			? meEventCopy.kpi.rankFormat(progress.rank)
			: meEventCopy.kpi.unranked;

	const validDaysKpiValue =
		progress.target_days > 0
			? `${progress.valid_days}/${progress.target_days}`
			: String(progress.valid_days);

	const stravaDiffKm = Math.max(0, progress.strava_km - progress.total_km);
	const hasStravaDiff = stravaDiffKm > 0.005;

	return (
		<div>
			{progress.blocked !== null && !hideBlockedBanner && (
				<BlockedAthleteBanner
					eventName={detail.name}
					eventSlug={detail.slug}
					blocked={progress.blocked}
					timezone={detail.timezone}
				/>
			)}

			<div className="mb-5 grid grid-cols-2 overflow-hidden rounded-lg border border-border bg-surface sm:grid-cols-3 lg:grid-cols-5">
				<KpiCell
					label={meEventCopy.kpi.totalKm}
					value={formatKm(progress.total_km)}
					unit={meEventCopy.kpi.kmUnit}
				/>
				<KpiCell
					label={meEventCopy.kpi.pointsKm}
					value={formatKm(progress.points_km)}
					unit={meEventCopy.kpi.kmUnit}
					tone="ok"
				/>
				<KpiCell label={meEventCopy.kpi.validDays} value={validDaysKpiValue} />
				<KpiCell
					label={meEventCopy.kpi.rank}
					value={rankText}
					tone={progress.rank === null ? "muted" : "default"}
				/>
				<KpiCell
					label={meEventCopy.kpi.reviewActivities}
					value={String(progress.review_activities)}
					unit={meEventCopy.kpi.activitiesUnit}
					tone={progress.review_activities > 0 ? "warn" : "default"}
				/>
			</div>

			<div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[1fr_320px]">
				<div className="min-w-0">
					<section className="mb-6 rounded-lg border border-border bg-subtle p-5">
						<div className="mb-4 flex flex-wrap items-start justify-between gap-3">
							<div>
								<div className="flex flex-wrap items-center gap-2">
									<h2 className="text-lg font-extrabold tracking-tight text-ink">
										{meEventCopy.progress.cardTitle}
									</h2>
									{progress.finished && (
										<StatusPill status="ok">
											{meEventCopy.progress.finishedBadge}
										</StatusPill>
									)}
								</div>
								<p className="mt-1.5 text-xs text-ink-muted">
									{detail.has_teams && (
										<>
											<span>{meEventCopy.progress.currentTeamPrefix} </span>
											<strong className="font-semibold text-ink">
												{progress.team_name ?? meEventCopy.progress.noTeam}
											</strong>
											<span aria-hidden> · </span>
										</>
									)}
									<span>{meEventCopy.progress.provisionalRankPrefix} </span>
									<strong className="font-semibold text-ink tabular-nums">
										{progress.blocked !== null
											? meEventCopy.progress.blockedRankText
											: rankText}
									</strong>
								</p>
							</div>

							{canChangeTeam && (
								<Button
									variant="outline"
									size="sm"
									onClick={() => setTeamDialogOpen(true)}
								>
									{progress.team_id !== null
										? meEventCopy.progress.changeTeamButton
										: meEventCopy.progress.selectTeamButton}
								</Button>
							)}
						</div>

						{(progress.backfill_status === "pending" ||
							progress.backfill_status === "running") && (
							<output
								aria-live="polite"
								className="mb-4 flex items-center gap-2.5 rounded-md border border-brand-100 bg-tint px-3.5 py-2.5 text-xs font-medium text-brand-text"
							>
								<RefreshCw
									aria-hidden
									className="size-3.5 shrink-0 animate-spin"
								/>
								<span>
									{progress.backfill_status === "running"
										? meEventCopy.progress.backfillRunning
										: meEventCopy.progress.backfillPending}
								</span>
							</output>
						)}

						{progress.backfill_status === "failed" && (
							<p
								role="alert"
								className="mb-4 flex flex-wrap items-center gap-x-2 gap-y-1 rounded-md border border-warn-border bg-warn-bg px-3.5 py-2.5 text-xs font-medium text-warn-text"
							>
								<CircleAlert aria-hidden className="size-3.5 shrink-0" />
								<span>{meEventCopy.progress.backfillFailed}</span>
								<Link
									to="/help"
									className="font-semibold underline underline-offset-4 hover:opacity-80"
								>
									{meEventCopy.progress.backfillHelpLink}
								</Link>
							</p>
						)}

						<div className="grid grid-cols-1 gap-4">
							<div>
								<div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-sm">
									<span className="font-bold text-ink">
										{progress.km_basis === "points_km"
											? meEventCopy.progress.kmLabelPoints
											: meEventCopy.progress.kmLabelTotal}
									</span>
									<span className="text-ink-2 tabular-nums">
										<strong className="font-bold text-ink">
											{formatKm(currentBasisKm)}
										</strong>
										{progress.target_km > 0 && (
											<>
												{" / "}
												{formatCleanNumber(progress.target_km)}{" "}
												{meEventCopy.progress.kmTargetUnit}
											</>
										)}{" "}
										<span className="text-xs text-ink-muted">
											(
											{progress.km_basis === "points_km"
												? meEventCopy.progress.kmActualSubtext(
														formatKm(progress.total_km),
													)
												: meEventCopy.progress.kmPointsSubtext(
														formatKm(progress.points_km),
													)}
											)
										</span>
									</span>
								</div>
								<ProgressBar
									value={currentBasisKm}
									max={progress.target_km}
									ariaLabel={meEventCopy.progress.kmAriaLabel}
									variant="emerald"
								/>
							</div>

							<div>
								<div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-sm">
									<span className="font-bold text-ink">
										{meEventCopy.progress.daysLabel}
									</span>
									<span className="text-ink-2 tabular-nums">
										<strong className="font-bold text-ink">
											{progress.valid_days}
										</strong>
										{progress.target_days > 0 ? (
											<>
												{" / "}
												{progress.target_days} {meEventCopy.progress.daysUnit}{" "}
												<span className="text-xs text-ink-muted">
													{remainingDays > 0
														? meEventCopy.progress.daysRemainingNote(
																remainingDays,
															)
														: meEventCopy.progress.daysCompletedNote}
												</span>
											</>
										) : (
											<> {meEventCopy.progress.daysUnit}</>
										)}
									</span>
								</div>
								<ProgressBar
									value={progress.valid_days}
									max={progress.target_days}
									ariaLabel={meEventCopy.progress.daysAriaLabel}
									variant="brand"
								/>
							</div>
						</div>

						<div className="mt-5 rounded-md border border-border bg-surface p-3.5">
							<div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
								<div>
									<div className="text-xs font-semibold text-ink-muted">
										{meEventCopy.progress.reconciliation.countedKmLabel}
									</div>
									<div className="mt-0.5 font-display text-lg font-extrabold text-ok-text tabular-nums">
										{formatKm(progress.total_km)}
										<small className="ml-0.5 font-sans text-xs font-semibold text-ink-muted">
											{meEventCopy.kpi.kmUnit}
										</small>
									</div>
								</div>
								<div>
									<div className="text-xs font-semibold text-ink-muted">
										{meEventCopy.progress.reconciliation.stravaKmLabel}
									</div>
									<div className="mt-0.5 font-display text-lg font-extrabold text-ink tabular-nums">
										{formatKm(progress.strava_km)}
										<small className="ml-0.5 font-sans text-xs font-semibold text-ink-muted">
											{meEventCopy.kpi.kmUnit}
										</small>
									</div>
								</div>
							</div>

							<div
								className={cn(
									"mt-3 flex flex-wrap items-center justify-between gap-2 border-t pt-2.5 text-xs",
									hasStravaDiff
										? "border-warn-border text-warn-text"
										: "border-border-subtle text-ink-muted",
								)}
							>
								<span className="font-medium tabular-nums">
									{hasStravaDiff
										? meEventCopy.progress.reconciliation.diffHint(
												formatKm(stravaDiffKm),
											)
										: meEventCopy.progress.reconciliation.matchedHint}
								</span>
								{onOpenLogTab ? (
									<Button
										variant="ghost"
										size="sm"
										onClick={onOpenLogTab}
										className="h-7 px-2 text-xs font-bold"
									>
										<span>
											{meEventCopy.progress.reconciliation.openMyLogCta}
										</span>
										<ArrowRight aria-hidden />
									</Button>
								) : (
									<Button
										variant="ghost"
										size="sm"
										asChild
										className="h-7 px-2 text-xs font-bold"
									>
										<Link
											to={`/events/${encodeURIComponent(detail.slug)}?tab=my-log`}
										>
											<span>
												{meEventCopy.progress.reconciliation.openMyLogCta}
											</span>
											<ArrowRight aria-hidden />
										</Link>
									</Button>
								)}
							</div>
						</div>

						<div className="mt-5 border-t border-border pt-4">
							<DailyKmChart daily={progress.daily} />
						</div>
					</section>

					<div className="mb-2">
						{onOpenLogTab ? (
							<Button variant="outline" onClick={onOpenLogTab}>
								<span>{meEventCopy.progress.openLogButton}</span>
								<ArrowRight aria-hidden />
							</Button>
						) : (
							<Button variant="outline" asChild>
								<Link
									to={`/events/${encodeURIComponent(detail.slug)}?tab=my-log`}
								>
									<span>{meEventCopy.progress.openLogButton}</span>
									<ArrowRight aria-hidden />
								</Link>
							</Button>
						)}
					</div>
				</div>

				<EventProgressSidebar detail={detail} canResync={canResync} />
			</div>

			{detail.has_teams && (
				<ChangeTeamDialog
					open={teamDialogOpen}
					onOpenChange={setTeamDialogOpen}
					detail={detail}
					currentTeamId={progress.team_id}
				/>
			)}
		</div>
	);
}

/**
 * Tab Tiến độ của tôi (`T3.12c` + `T4.15`, khớp `renderMyProgressTab(ev, 'progress')` trong `mockup/app.js:1839-1960`).
 */
export function MyProgressTab({
	detail,
	onOpenLogTab,
	hideBlockedBanner = false,
}: MyProgressTabProps) {
	const me = useMe();
	const isMeUnauthorized =
		me.error instanceof ApiError && me.error.status === 401;
	const isGuest =
		(!me.isPending && !me.isError && me.data === null) || isMeUnauthorized;

	const query = useMyProgressQuery(detail.slug, {
		enabled: !me.isPending && !me.isError && me.data != null,
		retry: shouldRetryMeQuery,
	});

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

	if (me.isPending || query.isPending) {
		return <ProgressSkeleton />;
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

	const progress = query.data;

	if (!progress.joined) {
		const isJoinable =
			progress.blocked === null &&
			(detail.status === "upcoming" || detail.status === "running");

		return (
			<div>
				{progress.blocked !== null && !hideBlockedBanner && (
					<BlockedAthleteBanner
						eventName={detail.name}
						eventSlug={detail.slug}
						blocked={progress.blocked}
						timezone={detail.timezone}
					/>
				)}
				<div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[1fr_320px]">
					<section className="rounded-lg border border-border bg-surface p-6 shadow-xs sm:p-8">
						<h2 className="text-lg font-extrabold tracking-tight text-ink">
							{meEventCopy.notJoined.heading}
						</h2>
						<p className="mt-2 max-w-prose text-sm text-ink-2">
							{meEventCopy.notJoined.description}
						</p>
						<div className="mt-5">
							{isJoinable ? (
								<Button asChild>
									<Link to={`/events/${encodeURIComponent(detail.slug)}/join`}>
										{meEventCopy.notJoined.cta}
									</Link>
								</Button>
							) : (
								progress.blocked === null && (
									<p className="text-sm font-medium text-ink-muted">
										{meEventCopy.notJoined.closedNote}
									</p>
								)
							)}
						</div>
					</section>
					<EventProgressSidebar detail={detail} canResync={false} />
				</div>
			</div>
		);
	}

	return (
		<JoinedProgressContent
			detail={detail}
			progress={progress}
			onOpenLogTab={onOpenLogTab}
			hideBlockedBanner={hideBlockedBanner}
		/>
	);
}
