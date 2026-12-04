import { eventCoverUrl } from "@shared/event-cover";
import type { EventDetail, EventTeamSummary } from "@shared/events";
import {
	type BackfillStatus as BackfillStatusValue,
	displayNameSchema,
	type MyProgress,
	type PatchMeRequest,
} from "@shared/me";
import {
	type QueryClient,
	useMutation,
	useQuery,
	useQueryClient,
} from "@tanstack/react-query";
import {
	ArrowLeft,
	ArrowRight,
	Ban,
	Calendar,
	Check,
	CircleAlert,
	CircleCheck,
	Clock,
	Gauge,
	Lock,
	RefreshCw,
	Route,
	ShieldCheck,
	Trophy,
} from "lucide-react";
import { type FormEvent, useEffect, useId, useRef, useState } from "react";
import { Link, useParams } from "react-router";
import { toast } from "sonner";
import { useConsentDialog } from "@/components/ConsentContext";
import { AuthGate } from "@/components/events/AuthGate";
import {
	deriveEventCode,
	formatDateTimeShort,
	formatEventFullRange,
	formatEventStatusLabel,
	formatInt,
	mapEventStatusToPill,
} from "@/components/events/EventCard";
import { EventCover } from "@/components/events/EventCover";
import { GuestEventPreview } from "@/components/events/GuestEventPreview";
import { ChangeTeamDialog } from "@/components/me/ChangeTeamDialog";
import { LoadError } from "@/components/Status";
import {
	ConnectWithStravaButton,
	PoweredByStrava,
} from "@/components/StravaBrand";
import { Badge, StatusPill } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { eventsCopy } from "@/copy/events";
import { meQueryKey, useMe } from "@/hooks/useMe";
import { useMyProgressQuery } from "@/hooks/useMyProgressQuery";
import {
	ApiError,
	eventKeys,
	fetchEventDetail,
	giveConsent,
	type JoinEventResponse,
	joinEvent,
	leaveEvent,
	patchMe,
} from "@/lib/api";
import { cn } from "@/lib/utils";

type StepState = "pending" | "active" | "done";

function shouldRetryJoinQuery(failureCount: number, error: unknown): boolean {
	if (error instanceof ApiError && error.status < 500) {
		return false;
	}
	return failureCount < 1;
}

function resolveJoinApiErrorMessage(err: unknown): string {
	if (err instanceof ApiError) {
		switch (err.code) {
			case "TEAM_LOCKED":
				return eventsCopy.join.errTeamLocked;
			case "EVENT_NOT_JOINABLE":
				return eventsCopy.join.errNotJoinable;
			case "BLOCKED":
				return eventsCopy.join.errBlocked;
			case "EVENT_STARTED":
				return eventsCopy.join.errEventStarted;
			case "CONSENT_REQUIRED":
				return eventsCopy.join.errConsentApiRequired;
			case "VALIDATION_ERROR":
				return eventsCopy.join.errValidation;
			default:
				return eventsCopy.join.errGeneric;
		}
	}
	return eventsCopy.join.errGeneric;
}

async function invalidateEventJoinCaches(
	queryClient: QueryClient,
	eventSlug: string,
): Promise<void> {
	await Promise.all([
		queryClient.invalidateQueries({ queryKey: eventKeys.detail(eventSlug) }),
		queryClient.invalidateQueries({
			queryKey: eventKeys.myProgress(eventSlug),
		}),
		queryClient.invalidateQueries({
			queryKey: ["events", "myActivities", eventSlug],
		}),
		queryClient.invalidateQueries({ queryKey: eventKeys.list() }),
		queryClient.invalidateQueries({
			queryKey: eventKeys.leaderboards(eventSlug),
		}),
	]);
}

function JoinPageSkeleton() {
	return (
		<div
			role="status"
			aria-label={eventsCopy.join.loadingAriaLabel}
			className="space-y-6"
		>
			<div className="h-9 w-64 animate-pulse rounded-md bg-muted" />
			<div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
				<div className="h-16 animate-pulse rounded-md bg-muted" />
				<div className="h-16 animate-pulse rounded-md bg-muted" />
				<div className="h-16 animate-pulse rounded-md bg-muted" />
			</div>
			<div className="h-80 animate-pulse rounded-lg bg-muted" />
		</div>
	);
}

function JoinEventNotFoundState() {
	return (
		<section className="mx-auto my-6 max-w-[33.75rem] rounded-xl border border-dashed border-border bg-surface px-5 py-9 text-center">
			<h1 className="font-display text-xl font-extrabold text-ink">
				{eventsCopy.detail.notFoundTitle}
			</h1>
			<p className="mt-2 mb-5 text-sm text-ink-muted">
				{eventsCopy.detail.notFoundDescription}
			</p>
			<Button variant="outline" asChild>
				<Link to="/events">{eventsCopy.detail.backToEvents}</Link>
			</Button>
		</section>
	);
}

function JoinStepper({
	step1,
	step2,
	step3,
}: {
	step1: StepState;
	step2: StepState;
	step3: StepState;
}) {
	const steps = [
		{
			num: "1",
			meta: eventsCopy.join.step1Meta,
			title: eventsCopy.join.step1Title,
			state: step1,
		},
		{
			num: "2",
			meta: eventsCopy.join.step2Meta,
			title: eventsCopy.join.step2Title,
			state: step2,
		},
		{
			num: "3",
			meta: eventsCopy.join.step3Meta,
			title: eventsCopy.join.step3Title,
			state: step3,
		},
	];

	return (
		<ol
			aria-label={eventsCopy.join.stepperAriaLabel}
			className="mb-6 grid grid-cols-1 gap-2.5 sm:grid-cols-3 sm:gap-3.5"
		>
			{steps.map((step) => (
				<li
					key={step.num}
					className={cn(
						"flex items-center gap-3 rounded-md border px-3.5 py-3",
						step.state === "active" && "border-brand-600 bg-tint",
						step.state === "done" && "border-ok-border bg-ok-bg",
						step.state === "pending" && "border-border bg-surface",
					)}
				>
					<span
						aria-hidden="true"
						className={cn(
							"grid size-6.5 shrink-0 place-items-center rounded-full text-xs font-bold tabular-nums",
							step.state === "active" && "bg-brand-600 text-white",
							step.state === "done" &&
								"border border-ok-border bg-ok-bg text-ok-text",
							step.state === "pending" && "bg-muted text-ink-2",
						)}
					>
						{step.state === "done" ? <Check className="size-3.5" /> : step.num}
					</span>
					<div className="min-w-0">
						<div className="text-xs text-ink-muted">{step.meta}</div>
						<div className="truncate text-sm font-bold text-ink">
							{step.title}
						</div>
					</div>
				</li>
			))}
		</ol>
	);
}

function BackfillStatus({ status }: { status: BackfillStatusValue | null }) {
	const key = status ?? "idle";
	const label = eventsCopy.join.backfillStatus[key];

	const Icon =
		status === "done" || status === null
			? CircleCheck
			: status === "running"
				? RefreshCw
				: status === "failed"
					? CircleAlert
					: Clock;

	const colorClass =
		status === "done" || status === null
			? "text-ok-text"
			: status === "failed"
				? "text-warn-text"
				: "text-brand-text";

	return (
		<div className="relative overflow-hidden rounded-lg border border-brand-100 bg-tint p-4">
			<div className="text-xs font-medium text-ink-muted">
				{eventsCopy.join.receiptBackfillLabel}
			</div>
			<div
				className={cn(
					"mt-2 inline-flex items-center gap-1.5 text-sm font-bold",
					colorClass,
				)}
			>
				<Icon aria-hidden className="size-4 shrink-0" />
				<span>{label}</span>
			</div>
			<div className="mt-1.5 text-xs text-ink-muted">
				{eventsCopy.join.backfillSub}
			</div>
		</div>
	);
}

function TeamPicker({
	teams,
	selectedTeamId,
	onSelectTeam,
	isLocked,
	teamLockAt,
	timezone,
}: {
	teams: readonly EventTeamSummary[];
	selectedTeamId: number | null;
	onSelectTeam: (teamId: number | null) => void;
	isLocked: boolean;
	teamLockAt: number | null;
	timezone: string;
}) {
	const headingId = useId();
	const descId = useId();
	const descText =
		teamLockAt !== null
			? eventsCopy.join.sec2DescWithLock(
					formatDateTimeShort(teamLockAt, timezone),
				)
			: eventsCopy.join.sec2Desc;

	return (
		<div className="border-b border-border-subtle p-5 md:p-6">
			<div className="mb-4">
				<h2 id={headingId} className="text-base font-extrabold text-ink">
					{eventsCopy.join.sec2Title}
				</h2>
				<p id={descId} className="mt-0.5 text-xs text-ink-muted tabular-nums">
					{descText}
				</p>
			</div>

			{isLocked && (
				<div
					role="alert"
					className="mb-4 flex items-start gap-2.5 rounded-md border border-warn-border bg-warn-bg p-3.5 text-xs text-warn-text"
				>
					<Lock aria-hidden className="mt-0.5 size-4 shrink-0" />
					<div>
						<div className="font-bold">
							{eventsCopy.join.teamLockedBannerTitle}
						</div>
						<p className="mt-0.5 text-ink-2">
							{eventsCopy.join.teamLockedBannerDesc}
						</p>
					</div>
				</div>
			)}

			<fieldset
				aria-labelledby={headingId}
				aria-describedby={descId}
				className="m-0 grid min-w-0 grid-cols-1 gap-3 border-0 p-0 sm:grid-cols-2"
			>
				{teams.map((team) => {
					const selected = !isLocked && selectedTeamId === team.id;
					return (
						<button
							key={team.id}
							type="button"
							disabled={isLocked}
							aria-pressed={selected}
							onClick={() => onSelectTeam(selected ? null : team.id)}
							className={cn(
								"flex flex-col gap-1.5 rounded-md border p-3.5 text-left transition-colors duration-[var(--duration-fast)] disabled:cursor-not-allowed disabled:opacity-55",
								selected
									? "border-brand-600 bg-tint ring-1 ring-brand-600"
									: "border-border bg-surface hover:bg-subtle",
							)}
						>
							<div className="flex w-full items-center justify-between gap-2">
								<span className="text-sm font-bold text-ink">{team.name}</span>
								<Badge
									variant={selected ? "blue" : "neutral"}
									className="tabular-nums"
								>
									{formatInt(team.member_count)}{" "}
									{eventsCopy.overview.teamMembersSuffix}
								</Badge>
							</div>
							<span className="text-xs text-ink-muted">
								{eventsCopy.overview.teamCaptainLabel}{" "}
								<strong className="font-medium text-ink-2">
									{team.captain_display_name ??
										eventsCopy.overview.teamCaptainEmpty}
								</strong>
							</span>
						</button>
					);
				})}
			</fieldset>
		</div>
	);
}

function JoinSidebar({ detail }: { detail: EventDetail }) {
	const resolveIcon = (key: string) => {
		if (key === "pace") return Gauge;
		if (key === "min_distance") return Route;
		if (key === "finish") return Trophy;
		if (key === "multipliers_sync") return Calendar;
		return ShieldCheck;
	};

	return (
		<aside className="flex flex-col gap-4">
			<div className="overflow-hidden rounded-lg border border-border bg-surface">
				<div className="relative aspect-[16/9] overflow-hidden bg-tint">
					<StatusPill
						status={mapEventStatusToPill(detail.status)}
						className="absolute top-2.5 left-2.5 z-10 shadow-xs"
					>
						{formatEventStatusLabel(detail.status, detail.grace_hours)}
					</StatusPill>
					<EventCover
						src={
							detail.cover_version
								? eventCoverUrl(detail.slug, detail.cover_version)
								: null
						}
						category={detail.category}
						title={detail.name}
						code={deriveEventCode(detail.slug)}
					/>
				</div>
				<div className="p-4">
					<span className="inline-block rounded-xs bg-muted px-2.5 py-0.5 text-xs font-semibold text-ink-2">
						{eventsCopy.categories[detail.category]}
					</span>
					<h2 className="mt-2 mb-1.5 text-base font-extrabold text-ink">
						{detail.name}
					</h2>
					<p className="mb-3 text-xs text-ink-muted tabular-nums">
						{formatEventFullRange(
							detail.start_at,
							detail.end_at,
							detail.timezone,
						)}
					</p>
					<div className="flex items-center justify-between border-t border-border-subtle pt-3 text-xs">
						<span className="text-ink-muted">
							{eventsCopy.join.sideParticipantsLabel}
						</span>
						<strong className="font-bold text-ink tabular-nums">
							{formatInt(detail.participant_count)}{" "}
							{eventsCopy.join.sideParticipantsUnit}
						</strong>
					</div>
				</div>
			</div>

			<div className="rounded-lg border border-border bg-surface p-5">
				<h2 className="mb-3.5 border-b border-border-subtle pb-3 text-base font-bold text-ink">
					{eventsCopy.join.sideRulesTitle}
				</h2>
				<div className="flex flex-col gap-2.5 text-sm text-ink-2">
					{detail.rules_summary.map((item) => {
						const Icon = resolveIcon(item.key);
						return (
							<div key={item.key} className="flex items-start gap-2.5">
								<Icon
									aria-hidden
									className="mt-0.5 size-4 shrink-0 text-brand-text"
								/>
								<span>
									{item.label}:{" "}
									<strong className="font-bold text-ink tabular-nums">
										{item.value}
									</strong>
								</span>
							</div>
						);
					})}
				</div>
				<div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-border-subtle pt-3">
					<PoweredByStrava />
					<span className="text-xs font-semibold text-ink-muted tabular-nums">
						{eventsCopy.overview.timezonePrefix} {detail.timezone}
					</span>
				</div>
			</div>
		</aside>
	);
}

function JoinedReceiptSection({
	detail,
	myProgress,
	effectiveSex,
	resolvedTeamId,
	resolvedTeamName,
	finishRuleText,
	isTeamLocked,
	isBlocked,
	receiptError,
	isLeaving,
	onLeave,
}: {
	detail: EventDetail;
	myProgress: MyProgress | null;
	effectiveSex: "M" | "F" | null;
	resolvedTeamId: number | null;
	resolvedTeamName: string | null;
	finishRuleText: string;
	isTeamLocked: boolean;
	isBlocked: boolean;
	receiptError: string | null;
	isLeaving: boolean;
	onLeave: () => void;
}) {
	const [changeTeamOpen, setChangeTeamOpen] = useState(false);

	const canChangeTeam =
		detail.has_teams &&
		detail.teams.length > 0 &&
		!isTeamLocked &&
		!isBlocked &&
		(detail.status === "upcoming" || detail.status === "running");

	const boardPath = `/events/${encodeURIComponent(detail.slug)}?tab=board`;

	return (
		<section className="rounded-lg border border-border bg-surface p-6">
			<div className="mb-5 flex items-center gap-3">
				<span className="grid size-10.5 shrink-0 place-items-center rounded-md border border-ok-border bg-ok-bg text-ok-text">
					<Check aria-hidden className="size-5" />
				</span>
				<div>
					<Badge variant="ok">{eventsCopy.join.joinedBadge}</Badge>
					<h1 className="mt-1 font-display text-xl font-extrabold text-ink">
						{eventsCopy.join.joinedHeading}
					</h1>
				</div>
			</div>

			<div className="mb-5 grid grid-cols-1 gap-3.5 sm:grid-cols-3">
				<div className="relative overflow-hidden rounded-lg border border-brand-100 bg-tint p-4">
					<div className="text-xs font-medium text-ink-muted">
						{eventsCopy.join.receiptCategoryLabel}
					</div>
					<div className="mt-2 text-sm font-bold text-ink">
						{effectiveSex === "F"
							? eventsCopy.join.sexFemaleCard
							: effectiveSex === "M"
								? eventsCopy.join.sexMaleCard
								: eventsCopy.join.sexUnset}
					</div>
					<div className="mt-1.5 text-xs text-ink-muted tabular-nums">
						{myProgress?.joined
							? eventsCopy.join.receiptTarget(
									myProgress.target_km,
									myProgress.target_days,
								)
							: finishRuleText}
					</div>
				</div>

				<div className="relative overflow-hidden rounded-lg border border-brand-100 bg-tint p-4">
					<div className="text-xs font-medium text-ink-muted">
						{eventsCopy.join.receiptTeamLabel}
					</div>
					<div className="mt-2 text-sm font-bold text-ink">
						{detail.has_teams
							? (resolvedTeamName ?? eventsCopy.join.teamUnassigned)
							: eventsCopy.join.teamIndividual}
					</div>
					{detail.has_teams && (
						<div className="mt-1.5 text-xs text-ink-muted tabular-nums">
							{isTeamLocked
								? eventsCopy.join.teamLockedNote
								: detail.team_lock_at !== null
									? eventsCopy.join.teamLockBefore(
											formatDateTimeShort(detail.team_lock_at, detail.timezone),
										)
									: eventsCopy.join.teamOpenNote}
						</div>
					)}
				</div>

				<BackfillStatus
					status={
						myProgress?.joined
							? myProgress.backfill_status
							: ("pending" as BackfillStatusValue)
					}
				/>
			</div>

			{receiptError && (
				<p
					role="alert"
					className="mb-4 rounded-md border border-danger-border bg-danger-bg p-3 text-xs font-semibold text-danger-text"
				>
					{receiptError}
				</p>
			)}

			<div className="flex flex-wrap items-center justify-between gap-3 border-t border-border-subtle pt-4">
				<div>
					{detail.status === "upcoming" ? (
						<Button
							variant="outline"
							disabled={isLeaving}
							onClick={onLeave}
							className="border-danger-border text-danger-text hover:bg-danger-bg"
						>
							{isLeaving
								? eventsCopy.join.leavingEventCta
								: eventsCopy.join.leaveEventCta}
						</Button>
					) : (
						<span className="text-xs text-ink-muted">
							{eventsCopy.join.leaveLockedNote}
						</span>
					)}
				</div>

				<div className="flex flex-wrap items-center gap-2.5">
					{canChangeTeam && (
						<Button variant="outline" onClick={() => setChangeTeamOpen(true)}>
							{eventsCopy.join.changeTeamCta}
						</Button>
					)}

					<Button variant="primary" asChild>
						<Link to={boardPath}>
							<span>{eventsCopy.join.goBoardCta}</span>
							<ArrowRight aria-hidden />
						</Link>
					</Button>
				</div>
			</div>

			{canChangeTeam && (
				<ChangeTeamDialog
					open={changeTeamOpen}
					onOpenChange={setChangeTeamOpen}
					detail={detail}
					currentTeamId={resolvedTeamId}
				/>
			)}
		</section>
	);
}

function JoinRegistrationForm({
	detail,
	backPath,
	displayName,
	onDisplayNameChange,
	sex,
	lockedSex,
	onSelectSex,
	selectedTeamId,
	onSelectTeam,
	isTeamLocked,
	consentLeaderboard,
	onConsentLeaderboardChange,
	consentRules,
	onConsentRulesChange,
	onReviewTerms,
	formError,
	isSubmitting,
	onSubmit,
}: {
	detail: EventDetail;
	backPath: string;
	displayName: string;
	onDisplayNameChange: (value: string) => void;
	sex: "M" | "F" | null;
	lockedSex: "M" | "F" | null;
	onSelectSex: (next: "M" | "F") => void;
	selectedTeamId: number | null;
	onSelectTeam: (teamId: number | null) => void;
	isTeamLocked: boolean;
	consentLeaderboard: boolean;
	onConsentLeaderboardChange: (checked: boolean) => void;
	consentRules: boolean;
	onConsentRulesChange: (checked: boolean) => void;
	onReviewTerms: () => void;
	formError: string | null;
	isSubmitting: boolean;
	onSubmit: (e: FormEvent<HTMLFormElement>) => void;
}) {
	const displayNameInputId = useId();
	const displayNameHelpId = useId();
	const sexLabelId = useId();
	const sexHelpId = useId();

	const effectiveSex = lockedSex ?? sex;

	return (
		<form
			onSubmit={onSubmit}
			noValidate
			className="overflow-hidden rounded-lg border border-border bg-surface"
		>
			<h1 className="sr-only">{eventsCopy.join.pageHeading(detail.name)}</h1>

			<div className="border-b border-border-subtle p-5 md:p-6">
				<div className="mb-4 flex flex-wrap items-start justify-between gap-2">
					<div>
						<h2 className="text-base font-extrabold text-ink">
							{eventsCopy.join.sec1Title}
						</h2>
						<p className="mt-0.5 text-xs text-ink-muted">
							{eventsCopy.join.sec1Desc}
						</p>
					</div>
					<Badge variant="ok">
						<Check aria-hidden />
						<span>{eventsCopy.join.stravaLinkedBadge}</span>
					</Badge>
				</div>

				<div className="grid grid-cols-1 gap-4 md:grid-cols-2">
					<div className="flex flex-col gap-1.5">
						<label
							htmlFor={displayNameInputId}
							className="text-xs font-bold text-ink"
						>
							{eventsCopy.join.displayNameLabel}
						</label>
						<input
							id={displayNameInputId}
							name="displayName"
							type="text"
							required
							maxLength={40}
							aria-describedby={displayNameHelpId}
							value={displayName}
							onChange={(e) => onDisplayNameChange(e.target.value)}
							className="h-10 w-full rounded-md border border-border bg-surface px-3 text-sm text-ink"
						/>
						<span id={displayNameHelpId} className="text-xs text-ink-muted">
							{eventsCopy.join.displayNameHelp}
						</span>
					</div>

					<div className="flex flex-col gap-1.5">
						<span id={sexLabelId} className="text-xs font-bold text-ink">
							{eventsCopy.join.sexFieldLabel}
						</span>
						<fieldset
							aria-labelledby={sexLabelId}
							aria-describedby={lockedSex !== null ? sexHelpId : undefined}
							className="m-0 grid min-w-0 grid-cols-2 gap-2.5 border-0 p-0"
						>
							<button
								type="button"
								disabled={lockedSex !== null && lockedSex !== "M"}
								aria-pressed={effectiveSex === "M"}
								onClick={() => {
									if (lockedSex === null) onSelectSex("M");
								}}
								className={cn(
									"flex flex-col gap-1 rounded-md border p-3 text-left transition-colors duration-[var(--duration-fast)] disabled:cursor-not-allowed disabled:opacity-55",
									effectiveSex === "M"
										? "border-brand-600 bg-tint ring-1 ring-brand-600"
										: "border-border bg-surface hover:bg-subtle",
								)}
							>
								<span className="text-sm font-bold text-ink">
									{eventsCopy.join.sexMaleCard}
								</span>
								<span className="text-xs text-ink-muted">
									{eventsCopy.join.sexMaleHint}
								</span>
							</button>

							<button
								type="button"
								disabled={lockedSex !== null && lockedSex !== "F"}
								aria-pressed={effectiveSex === "F"}
								onClick={() => {
									if (lockedSex === null) onSelectSex("F");
								}}
								className={cn(
									"flex flex-col gap-1 rounded-md border p-3 text-left transition-colors duration-[var(--duration-fast)] disabled:cursor-not-allowed disabled:opacity-55",
									effectiveSex === "F"
										? "border-brand-600 bg-tint ring-1 ring-brand-600"
										: "border-border bg-surface hover:bg-subtle",
								)}
							>
								<span className="text-sm font-bold text-ink">
									{eventsCopy.join.sexFemaleCard}
								</span>
								<span className="text-xs text-ink-muted">
									{eventsCopy.join.sexFemaleHint}
								</span>
							</button>
						</fieldset>
						{lockedSex !== null && (
							<span id={sexHelpId} className="text-xs text-ink-muted">
								{eventsCopy.join.sexSyncedNote}
							</span>
						)}
					</div>
				</div>
			</div>

			{detail.has_teams && detail.teams.length > 0 && (
				<TeamPicker
					teams={detail.teams}
					selectedTeamId={selectedTeamId}
					onSelectTeam={onSelectTeam}
					isLocked={isTeamLocked}
					teamLockAt={detail.team_lock_at}
					timezone={detail.timezone}
				/>
			)}

			<div className="p-5 md:p-6">
				<div className="mb-4 flex flex-wrap items-start justify-between gap-2">
					<div>
						<h2 className="text-base font-extrabold text-ink">
							{eventsCopy.join.sec3Title}
						</h2>
						<p className="mt-0.5 text-xs text-ink-muted">
							{eventsCopy.join.sec3Desc}
						</p>
					</div>
					<button
						type="button"
						onClick={onReviewTerms}
						className="text-xs font-semibold text-brand-text underline underline-offset-4 hover:text-ink"
					>
						{eventsCopy.join.reviewPrivacyTermsCta}
					</button>
				</div>

				<div className="mb-4 flex items-start gap-3 rounded-md border border-brand-100 bg-tint px-4 py-3.5">
					<RefreshCw
						aria-hidden
						className="mt-0.5 size-4 shrink-0 text-brand-text"
					/>
					<p className="text-xs leading-relaxed text-ink-2">
						<strong className="font-bold text-ink">
							{eventsCopy.join.backfillNoticeStrong}
						</strong>{" "}
						{eventsCopy.join.backfillNoticeBody}
					</p>
				</div>

				<div className="flex flex-col gap-3">
					<label className="flex cursor-pointer items-start gap-3 rounded-md border border-border bg-subtle p-3.5">
						<input
							type="checkbox"
							checked={consentLeaderboard}
							onChange={(e) => onConsentLeaderboardChange(e.target.checked)}
							className="mt-0.5 size-4.5 shrink-0 accent-brand-600"
						/>
						<span className="text-xs leading-relaxed text-ink-2">
							<strong className="font-bold text-ink">
								{eventsCopy.join.consentLbStrong}
							</strong>{" "}
							{eventsCopy.join.consentLbBody}
						</span>
					</label>

					<label className="flex cursor-pointer items-start gap-3 rounded-md border border-border bg-subtle p-3.5">
						<input
							type="checkbox"
							checked={consentRules}
							onChange={(e) => onConsentRulesChange(e.target.checked)}
							className="mt-0.5 size-4.5 shrink-0 accent-brand-600"
						/>
						<span className="text-xs leading-relaxed text-ink-2">
							<strong className="font-bold text-ink">
								{eventsCopy.join.consentRulesStrong}
							</strong>{" "}
							{eventsCopy.join.consentRulesBody}
						</span>
					</label>
				</div>

				{formError && (
					<p
						role="alert"
						className="mt-3.5 rounded-md border border-danger-border bg-danger-bg p-3 text-xs font-semibold text-danger-text"
					>
						{formError}
					</p>
				)}

				<div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-border-subtle pt-4">
					<Button variant="outline" asChild>
						<Link to={backPath}>{eventsCopy.join.cancelCta}</Link>
					</Button>

					<Button type="submit" variant="primary" disabled={isSubmitting}>
						<Check aria-hidden />
						<span>{eventsCopy.join.submitCta}</span>
					</Button>
				</div>
			</div>
		</form>
	);
}

/**
 * Trang Đăng ký tham gia sự kiện (`/events/:slug/join`, UC-02) khớp `renderJoinEventPage` (`mockup/app.js:4244`).
 * Hỗ trợ: Khách (Step 1), Blocked (403 BR-19, không có nút kháng nghị), Đã tham gia + Đổi đội (BR-01) + Rời giải trước giờ mở,
 * cập nhật hồ sơ (`patchMe`) + `giveConsent` + `joinEvent`, và xử lý `TEAM_LOCKED` / `CONSENT_REQUIRED` / `EVENT_NOT_JOINABLE`.
 */
export function EventJoinPage() {
	const { slug } = useParams<{ slug: string }>();
	const queryClient = useQueryClient();
	const { openConsentDialog } = useConsentDialog();
	const me = useMe();

	const signedInMe = !me.isPending && me.data != null ? me.data : null;

	const detailQuery = useQuery({
		queryKey: eventKeys.detail(slug ?? ""),
		queryFn: () => fetchEventDetail(slug ?? ""),
		enabled: Boolean(slug) && signedInMe !== null,
		retry: shouldRetryJoinQuery,
	});

	const myProgressQuery = useMyProgressQuery(slug ?? "", {
		enabled: Boolean(slug) && signedInMe !== null,
		retry: shouldRetryJoinQuery,
	});

	const [displayName, setDisplayName] = useState("");
	const [sex, setSex] = useState<"M" | "F" | null>(null);
	const [selectedTeamId, setSelectedTeamId] = useState<number | null>(null);
	const [consentLeaderboard, setConsentLeaderboard] = useState(false);
	const [consentRules, setConsentRules] = useState(false);

	const [isSubmitting, setIsSubmitting] = useState(false);
	const [formError, setFormError] = useState<string | null>(null);
	const [receiptError, setReceiptError] = useState<string | null>(null);
	const [justJoined, setJustJoined] = useState<JoinEventResponse | null>(null);
	const [blockedFromApi, setBlockedFromApi] = useState(false);
	const [teamLockedFromApi, setTeamLockedFromApi] = useState(false);
	const [notJoinableFromApi, setNotJoinableFromApi] = useState(false);
	const [consentRequiredFromApi, setConsentRequiredFromApi] = useState(false);

	const initializedUserRef = useRef<number | null>(null);

	useEffect(() => {
		if (!signedInMe) {
			initializedUserRef.current = null;
			return;
		}
		if (initializedUserRef.current !== signedInMe.id) {
			initializedUserRef.current = signedInMe.id;
			setDisplayName(signedInMe.display_name);
			setSex(signedInMe.sex);
			const consented = signedInMe.consent_at !== null;
			setConsentLeaderboard(consented);
			setConsentRules(consented);
		} else {
			if (signedInMe.consent_at !== null) {
				setConsentLeaderboard(true);
			}
			if (signedInMe.sex !== null) {
				setSex(signedInMe.sex);
			}
		}
	}, [signedInMe]);

	const consentAt = signedInMe?.consent_at ?? null;
	const isDetailConsentError =
		detailQuery.error instanceof ApiError &&
		detailQuery.error.code === "CONSENT_REQUIRED";
	const refetchDetail = detailQuery.refetch;
	const refetchProgress = myProgressQuery.refetch;

	useEffect(() => {
		if (consentAt !== null && isDetailConsentError) {
			void refetchDetail();
			void refetchProgress();
		}
	}, [consentAt, isDetailConsentError, refetchDetail, refetchProgress]);

	const leaveMutation = useMutation({
		mutationFn: () => leaveEvent(slug ?? ""),
		onSuccess: async () => {
			setJustJoined(null);
			setReceiptError(null);
			toast.success(eventsCopy.join.leaveSuccessToast);
			if (slug) {
				await invalidateEventJoinCaches(queryClient, slug);
			}
		},
		onError: (err) => {
			if (err instanceof ApiError && err.code === "BLOCKED") {
				setBlockedFromApi(true);
				void refetchProgress();
				return;
			}
			if (err instanceof ApiError && err.code === "CONSENT_REQUIRED") {
				openConsentDialog();
				setReceiptError(eventsCopy.join.errConsentApiRequired);
				return;
			}
			setReceiptError(resolveJoinApiErrorMessage(err));
		},
	});

	const backPath = slug ? `/events/${encodeURIComponent(slug)}` : "/events";

	if (!slug) {
		return <JoinEventNotFoundState />;
	}

	if (me.isError) {
		return <LoadError />;
	}

	const isGuest =
		(!me.isPending && me.data === null) ||
		(detailQuery.error instanceof ApiError && detailQuery.error.status === 401);

	const detail = isGuest ? null : (detailQuery.data ?? null);
	const myProgress = isGuest ? null : (myProgressQuery.data ?? null);
	const isJoined = Boolean(detail?.joined || justJoined !== null);
	const blockedBanner = myProgress?.blocked ?? null;
	const isBlocked = blockedBanner !== null || blockedFromApi;

	const step1State: StepState = isGuest ? "active" : "done";
	const step2State: StepState = isGuest
		? "pending"
		: isJoined
			? "done"
			: "active";
	const step3State: StepState = isJoined
		? "done"
		: isSubmitting || isDetailConsentError || consentRequiredFromApi
			? "active"
			: "pending";

	if (me.isPending || (!isGuest && detailQuery.isPending)) {
		return <JoinPageSkeleton />;
	}

	if (
		!isGuest &&
		detailQuery.error instanceof ApiError &&
		(detailQuery.error.status === 404 || detailQuery.error.code === "NOT_FOUND")
	) {
		return <JoinEventNotFoundState />;
	}

	if (!isGuest && !isDetailConsentError && detailQuery.isError) {
		return <LoadError />;
	}

	const nowSec = Math.floor(Date.now() / 1000);
	const isTeamLocked =
		teamLockedFromApi ||
		(detail !== null &&
			detail.team_lock_at !== null &&
			nowSec >= detail.team_lock_at);

	const isEventNotJoinable =
		notJoinableFromApi ||
		(detail !== null &&
			!isJoined &&
			((detail.status !== "upcoming" && detail.status !== "running") ||
				(detail.registration_open_at !== null &&
					nowSec < detail.registration_open_at)));

	const lockedSex = signedInMe?.sex ?? null;

	const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
		e.preventDefault();
		if (!detail || !signedInMe || isSubmitting) return;

		setFormError(null);

		const parsedName = displayNameSchema.safeParse(displayName);
		if (!parsedName.success) {
			setFormError(eventsCopy.join.errDisplayNameInvalid);
			return;
		}
		const selectedSex = signedInMe.sex ?? sex;
		if (selectedSex === null) {
			setFormError(eventsCopy.join.errSexRequired);
			return;
		}
		if (!consentLeaderboard || !consentRules) {
			setFormError(eventsCopy.join.errConsentRequired);
			return;
		}

		setIsSubmitting(true);
		try {
			let currentMe = signedInMe;

			const patchPayload: PatchMeRequest = {};
			if (parsedName.data !== currentMe.display_name) {
				patchPayload.display_name = parsedName.data;
			}
			if (currentMe.sex === null) {
				patchPayload.sex = selectedSex;
			}

			if (
				patchPayload.display_name !== undefined ||
				patchPayload.sex !== undefined
			) {
				currentMe = await patchMe(patchPayload);
				queryClient.setQueryData(meQueryKey, currentMe);
			}

			if (currentMe.consent_at === null || consentRequiredFromApi) {
				currentMe = await giveConsent();
				queryClient.setQueryData(meQueryKey, currentMe);
				setConsentRequiredFromApi(false);
			}

			const teamIdToSubmit =
				detail.has_teams && !isTeamLocked && selectedTeamId !== null
					? selectedTeamId
					: undefined;

			const joinRes = await joinEvent(
				detail.slug,
				teamIdToSubmit !== undefined ? { team_id: teamIdToSubmit } : undefined,
			);

			setJustJoined(joinRes);
			toast.success(eventsCopy.join.joinSuccessToast);

			await invalidateEventJoinCaches(queryClient, detail.slug);
		} catch (err) {
			if (err instanceof ApiError) {
				if (err.code === "BLOCKED") {
					setBlockedFromApi(true);
					void refetchProgress();
					return;
				}
				if (err.code === "TEAM_LOCKED") {
					setTeamLockedFromApi(true);
					setSelectedTeamId(null);
					setFormError(eventsCopy.join.errTeamLocked);
					return;
				}
				if (err.code === "EVENT_NOT_JOINABLE") {
					setNotJoinableFromApi(true);
					setFormError(eventsCopy.join.errNotJoinable);
					return;
				}
				if (err.code === "CONSENT_REQUIRED") {
					setConsentRequiredFromApi(true);
					openConsentDialog();
					setFormError(eventsCopy.join.errConsentApiRequired);
					return;
				}
				if (err.code === "ALREADY_JOINED") {
					await invalidateEventJoinCaches(queryClient, detail.slug);
					return;
				}
				setFormError(resolveJoinApiErrorMessage(err));
				return;
			}
			setFormError(eventsCopy.join.errGeneric);
		} finally {
			setIsSubmitting(false);
		}
	};

	const effectiveSex = lockedSex ?? sex;
	const resolvedTeamId =
		(myProgress?.joined ? myProgress.team_id : null) ??
		detail?.my_team_id ??
		justJoined?.team_id ??
		null;
	const resolvedTeamName =
		(myProgress?.joined ? myProgress.team_name : null) ??
		detail?.teams.find((t) => t.id === resolvedTeamId)?.name ??
		null;

	const finishRuleText =
		detail?.rules_summary.find((r) => r.key === "finish")?.value ??
		eventsCopy.join.receiptTargetFallback;

	return (
		<div>
			<div className="mb-4 flex flex-wrap items-center justify-between gap-3">
				<div className="flex flex-wrap items-center gap-2.5">
					<Button variant="outline" size="sm" asChild>
						<Link to={backPath}>
							<ArrowLeft aria-hidden />
							<span>{eventsCopy.join.backToEvent}</span>
						</Link>
					</Button>
					<Badge variant="blue">{eventsCopy.join.ucBadge}</Badge>
				</div>
			</div>

			<JoinStepper step1={step1State} step2={step2State} step3={step3State} />

			<div
				className={cn(
					"grid grid-cols-1 items-start gap-6",
					detail && "lg:grid-cols-[1fr_320px] lg:gap-7",
				)}
			>
				<div className="min-w-0">
					{isGuest ? (
						<GuestEventPreview
							slug={slug}
							fallback={
								<section className="rounded-lg border border-border bg-surface p-6 shadow-xs sm:p-7">
									<Badge variant="blue" className="mb-2.5">
										{eventsCopy.join.guestBadge}
									</Badge>
									<h1 className="font-display text-xl font-extrabold tracking-tight text-ink sm:text-2xl">
										{eventsCopy.join.guestHeading(detail?.name ?? "")}
									</h1>
									<p className="mt-2.5 text-sm leading-relaxed text-ink-2">
										{eventsCopy.join.guestDescription}
									</p>
									<p className="mt-3 rounded-md border border-border-subtle bg-subtle p-3.5 text-xs leading-relaxed text-ink-muted">
										{eventsCopy.join.guestScopeNote}
									</p>
									<div className="mt-5">
										<ConnectWithStravaButton />
									</div>
								</section>
							}
						/>
					) : isDetailConsentError ? (
						<AuthGate variant="consent" className="my-0 max-w-none" />
					) : isBlocked ? (
						<section
							role="alert"
							className="rounded-lg border border-danger-border bg-danger-bg p-6"
						>
							<div className="mb-3 flex items-center gap-3">
								<span className="grid size-10 shrink-0 place-items-center rounded-md border border-danger-border bg-surface text-danger-text">
									<Ban aria-hidden className="size-5" />
								</span>
								<div>
									<Badge variant="danger">{eventsCopy.join.blockedBadge}</Badge>
									<h1 className="mt-1 font-display text-lg font-extrabold text-ink">
										{eventsCopy.join.blockedHeading}
									</h1>
								</div>
							</div>
							<p className="mb-4 text-sm leading-relaxed text-ink-2">
								{eventsCopy.join.blockedDescription}{" "}
								{eventsCopy.join.blockedReasonLabel}{" "}
								<strong className="font-bold text-ink">
									{blockedBanner?.reason_public?.trim() ||
										eventsCopy.join.blockedReasonFallback}
								</strong>
								{blockedBanner?.expires_at !== null &&
									blockedBanner?.expires_at !== undefined &&
									detail && (
										<>
											{" · "}
											<span className="tabular-nums">
												{eventsCopy.join.blockedExpiresLabel(
													formatDateTimeShort(
														blockedBanner.expires_at,
														detail.timezone,
													),
												)}
											</span>
										</>
									)}
								.
							</p>
							<Button variant="outline" asChild>
								<Link to={backPath}>{eventsCopy.join.blockedBackCta}</Link>
							</Button>
						</section>
					) : isSubmitting ? (
						<section
							role="status"
							className="rounded-lg border border-border bg-surface p-6"
						>
							<div className="mb-4 flex items-center gap-2.5">
								<span
									aria-hidden
									className="size-2.5 animate-pulse rounded-full bg-ok"
								/>
								<h1 className="text-lg font-extrabold text-ink">
									{eventsCopy.join.submittingHeading}
								</h1>
							</div>
							<div className="space-y-2.5">
								<div className="h-11 animate-pulse rounded-md bg-muted" />
								<div className="h-16 animate-pulse rounded-md bg-muted" />
								<div className="h-11 animate-pulse rounded-md bg-muted" />
							</div>
							<p className="mt-3 text-xs text-ink-muted">
								{eventsCopy.join.submittingDescription}
							</p>
						</section>
					) : isJoined && detail ? (
						<JoinedReceiptSection
							detail={detail}
							myProgress={myProgress}
							effectiveSex={effectiveSex}
							resolvedTeamId={resolvedTeamId}
							resolvedTeamName={resolvedTeamName}
							finishRuleText={finishRuleText}
							isTeamLocked={isTeamLocked}
							isBlocked={isBlocked}
							receiptError={receiptError}
							isLeaving={leaveMutation.isPending}
							onLeave={() => leaveMutation.mutate()}
						/>
					) : isEventNotJoinable && detail ? (
						<section
							role="alert"
							className="rounded-lg border border-warn-border bg-warn-bg p-6"
						>
							<Badge variant="warn">{eventsCopy.join.notJoinableBadge}</Badge>
							<h1 className="mt-2 font-display text-lg font-extrabold text-ink">
								{eventsCopy.join.notJoinableHeading}
							</h1>
							<p className="mt-1.5 mb-4 text-sm text-ink-2">
								{eventsCopy.join.notJoinableDescription}
							</p>
							<Button variant="outline" asChild>
								<Link to={backPath}>{eventsCopy.join.backToEvent}</Link>
							</Button>
						</section>
					) : detail ? (
						<JoinRegistrationForm
							detail={detail}
							backPath={backPath}
							displayName={displayName}
							onDisplayNameChange={setDisplayName}
							sex={sex}
							lockedSex={lockedSex}
							onSelectSex={setSex}
							selectedTeamId={selectedTeamId}
							onSelectTeam={setSelectedTeamId}
							isTeamLocked={isTeamLocked}
							consentLeaderboard={consentLeaderboard}
							onConsentLeaderboardChange={setConsentLeaderboard}
							consentRules={consentRules}
							onConsentRulesChange={setConsentRules}
							onReviewTerms={openConsentDialog}
							formError={formError}
							isSubmitting={isSubmitting}
							onSubmit={handleSubmit}
						/>
					) : null}
				</div>

				{detail && <JoinSidebar detail={detail} />}
			</div>
		</div>
	);
}
