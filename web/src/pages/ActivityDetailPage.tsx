import type {
	ActivityAdminDetail,
	ActivityDetailResponse,
} from "@shared/activities";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
	Check,
	ChevronLeft,
	CircleAlert,
	ExternalLink,
	Flame,
	Lock,
	RotateCcw,
	ShieldAlert,
	X,
	Zap,
} from "lucide-react";
import { type FormEvent, useEffect, useId, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router";
import {
	ActivitySegmentsCard,
	TelemetryAnalysisCard,
} from "@/components/activities/ActivityTelemetrySection";
import { RouteStreetMapCard } from "@/components/activities/RouteStreetMap";
import { AuthGate } from "@/components/events/AuthGate";
import { UserAvatar } from "@/components/Layout";
import { formatDateTimeInTz, formatKm } from "@/components/me/me-format";
import { LoadError } from "@/components/Status";
import { PoweredByStrava } from "@/components/StravaBrand";
import {
	Badge,
	StatusPill,
	type StatusPillStatus,
} from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogTitle,
} from "@/components/ui/dialog";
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
	activityKeys,
	eventKeys,
	fetchActivityDetail,
	fetchActivityStreams,
} from "@/lib/api";
import { cn } from "@/lib/utils";

const ADMIN_REASON_MIN_LENGTH = 10;

function shouldRetryDetailQuery(failureCount: number, error: unknown): boolean {
	if (error instanceof ApiError && error.status < 500) {
		return false;
	}
	return failureCount < 1;
}

function mapDetailStatusPill(detail: ActivityDetailResponse): {
	pill: StatusPillStatus;
	label: string;
} {
	if (!detail.result) {
		return { pill: "neutral", label: activitiesCopy.common.dash };
	}
	if (detail.tier === "member") {
		switch (detail.result.status) {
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
	switch (detail.result.final_status) {
		case "valid":
			return { pill: "ok", label: activitiesCopy.status.valid };
		case "review":
			return { pill: "warn", label: activitiesCopy.status.review };
		case "duplicate":
			return { pill: "neutral", label: activitiesCopy.status.duplicate };
		default:
			return { pill: "danger", label: activitiesCopy.status.rejected };
	}
}

function KpiStatCell({
	label,
	value,
	unit,
	subtext,
	muted = false,
	title,
}: {
	label: string;
	value: string;
	unit?: string;
	subtext?: string | null;
	muted?: boolean;
	title?: string;
}) {
	return (
		<div
			title={title}
			className="border-b border-r border-border-subtle px-4 py-4"
		>
			<div
				className={cn(
					"font-display text-xl font-extrabold tracking-tight tabular-nums leading-tight sm:text-2xl",
					muted ? "text-ink-faint" : "text-ink",
				)}
			>
				{value}
				{!muted && unit && (
					<small className="ml-0.5 font-sans text-xs font-semibold tracking-normal text-ink-muted">
						{unit}
					</small>
				)}
			</div>
			<div className="mt-1 text-xs font-semibold uppercase tracking-wide text-ink-muted">
				{label}
			</div>
			{!muted && subtext && (
				<div className="mt-0.5 text-[11px] font-medium text-ink-2 tabular-nums">
					{subtext}
				</div>
			)}
		</div>
	);
}

type OverrideModalTarget = "valid" | "rejected" | "reset";

function AdminOverrideDialog({
	open,
	onOpenChange,
	onSuccessComplete,
	eventId,
	activityId,
	targetStatus,
}: {
	open: boolean;
	onOpenChange: (open: boolean) => void;
	onSuccessComplete?: () => void;
	eventId: number;
	activityId: number;
	targetStatus: OverrideModalTarget;
}) {
	const reasonInputId = useId();
	const queryClient = useQueryClient();
	const [reason, setReason] = useState("");
	const [attempted, setAttempted] = useState(false);

	const apiStatus: "valid" | "rejected" | null =
		targetStatus === "reset" ? null : targetStatus;

	const mutation = useMutation({
		mutationFn: async (trimmedReason: string) => {
			const { overrideAdminActivity } = await import("@/lib/admin-api");
			return overrideAdminActivity(eventId, activityId, {
				status: apiStatus,
				reason: trimmedReason,
			});
		},
		onSuccess: async () => {
			await Promise.all([
				queryClient.invalidateQueries({ queryKey: activityKeys.all }),
				queryClient.invalidateQueries({ queryKey: eventKeys.all }),
				queryClient.invalidateQueries({ queryKey: ["admin"] }),
			]);
			import("sonner")
				.then(({ toast }) => {
					toast.success(
						targetStatus === "valid"
							? activitiesCopy.detail.adminCard.overrideDialog
									.successApproveToast
							: targetStatus === "rejected"
								? activitiesCopy.detail.adminCard.overrideDialog
										.successRejectToast
								: activitiesCopy.detail.adminCard.overrideDialog
										.successResetToast,
					);
				})
				.catch(() => {
					// Bỏ qua nếu môi trường test không nạp toast UI.
				});
			onSuccessComplete?.();
			onOpenChange(false);
		},
	});

	const resetMutation = mutation.reset;

	useEffect(() => {
		if (open) {
			setReason("");
			setAttempted(false);
			resetMutation();
		}
	}, [open, resetMutation]);

	const trimmedReason = reason.trim();
	const isReasonValid = trimmedReason.length >= ADMIN_REASON_MIN_LENGTH;

	const handleSubmit = (e: FormEvent<HTMLFormElement>) => {
		e.preventDefault();
		setAttempted(true);
		if (!isReasonValid || mutation.isPending) return;
		mutation.mutate(trimmedReason);
	};

	const copyDialog = activitiesCopy.detail.adminCard.overrideDialog;

	return (
		<Dialog open={open} onOpenChange={onOpenChange}>
			<DialogContent>
				<div>
					<DialogTitle>
						{targetStatus === "valid"
							? copyDialog.approveTitle
							: targetStatus === "rejected"
								? copyDialog.rejectTitle
								: copyDialog.resetTitle}
					</DialogTitle>
					<DialogDescription className="mt-1.5">
						{copyDialog.description}
					</DialogDescription>
				</div>

				<form onSubmit={handleSubmit} className="mt-4 flex flex-col gap-3.5">
					<div className="flex flex-col gap-1.5">
						<label
							htmlFor={reasonInputId}
							className="text-xs font-bold text-ink"
						>
							{copyDialog.reasonLabel}
						</label>
						<textarea
							id={reasonInputId}
							rows={3}
							value={reason}
							onChange={(e) => {
								setReason(e.target.value);
								if (mutation.isError) {
									mutation.reset();
								}
							}}
							disabled={mutation.isPending}
							placeholder={copyDialog.reasonPlaceholder}
							className="w-full rounded-md border border-border bg-surface px-3 py-2 text-sm text-ink placeholder:text-ink-faint focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600 disabled:opacity-50"
						/>
						{(attempted || reason.length > 0) && !isReasonValid && (
							<p role="alert" className="text-xs font-medium text-danger-text">
								{copyDialog.reasonError}
							</p>
						)}
					</div>

					{mutation.isError && (
						<p
							role="alert"
							className="rounded-md border border-danger-border bg-danger-bg p-3 text-xs font-medium text-danger-text"
						>
							{mutation.error instanceof ApiError
								? mutation.error.message
								: copyDialog.errorDefault}
						</p>
					)}

					<div className="mt-1 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
						<Button
							variant="outline"
							onClick={() => onOpenChange(false)}
							disabled={mutation.isPending}
						>
							{copyDialog.cancel}
						</Button>
						<Button
							type="submit"
							variant={targetStatus === "rejected" ? "danger" : "primary"}
							disabled={!isReasonValid || mutation.isPending}
						>
							{mutation.isPending
								? copyDialog.submitting
								: targetStatus === "valid"
									? copyDialog.confirmApprove
									: targetStatus === "rejected"
										? copyDialog.confirmReject
										: copyDialog.confirmReset}
						</Button>
					</div>
				</form>
			</DialogContent>
		</Dialog>
	);
}

function AdminAntiCheatSection({ detail }: { detail: ActivityAdminDetail }) {
	const [overrideModalStatus, setOverrideModalStatus] =
		useState<OverrideModalTarget | null>(null);
	const [changeActionKey, setChangeActionKey] = useState<string | null>(null);

	const overrideStatus = detail.result?.override_status ?? null;
	const finalStatus = detail.result?.final_status ?? null;
	const stateKey = `${detail.id}:${overrideStatus ?? "none"}:${finalStatus ?? "none"}`;
	const showChangeActions = changeActionKey === stateKey;

	const metricsEntries = detail.metrics ? Object.entries(detail.metrics) : [];

	const canApprove =
		overrideStatus === null
			? finalStatus !== "valid"
			: overrideStatus !== "valid";
	const canReject =
		overrideStatus === null
			? finalStatus !== "rejected" && finalStatus !== "duplicate"
			: overrideStatus !== "rejected";

	return (
		<section className="rounded-xl border border-border bg-surface p-5">
			<div className="mb-3.5 flex items-center justify-between gap-2 border-b border-border-subtle pb-3">
				<div className="flex items-center gap-2">
					<ShieldAlert aria-hidden className="size-4 text-brand-text" />
					<h2 className="text-base font-bold text-ink">
						{activitiesCopy.detail.adminCard.title}
					</h2>
				</div>
				<Badge
					variant={
						detail.risk_score >= 50
							? "danger"
							: detail.risk_score > 0
								? "warn"
								: "ok"
					}
				>
					{activitiesCopy.detail.adminCard.riskScoreFormat(detail.risk_score)}
				</Badge>
			</div>

			<dl className="space-y-2 text-xs">
				<div className="flex items-center justify-between gap-2">
					<dt className="text-ink-muted">
						{activitiesCopy.detail.adminCard.elapsedLabel}
					</dt>
					<dd className="font-semibold text-ink tabular-nums">
						{formatDurationHms(detail.elapsed_time_s)}
					</dd>
				</div>
				<div className="flex items-center justify-between gap-2">
					<dt className="text-ink-muted">
						{activitiesCopy.detail.adminCard.stoppedLabel}
					</dt>
					<dd className="font-semibold text-ink tabular-nums">
						{formatDurationHms(detail.stopped_time_s)}
					</dd>
				</div>
				<div className="flex items-center justify-between gap-2">
					<dt className="text-ink-muted">
						{activitiesCopy.detail.adminCard.gearLabel}
					</dt>
					<dd className="font-semibold text-ink">
						{detail.gear_id ?? activitiesCopy.common.dash}
					</dd>
				</div>
				<div className="flex items-center justify-between gap-2">
					<dt className="text-ink-muted">
						{activitiesCopy.detail.adminCard.polylineHashLabel}
					</dt>
					<dd className="truncate font-mono text-ink">
						{detail.hashes.polyline_hash ?? activitiesCopy.common.dash}
					</dd>
				</div>
				<div className="flex items-center justify-between gap-2">
					<dt className="text-ink-muted">
						{activitiesCopy.detail.adminCard.streamHashLabel}
					</dt>
					<dd className="truncate font-mono text-ink">
						{detail.hashes.stream_hash ?? activitiesCopy.common.dash}
					</dd>
				</div>
			</dl>

			{metricsEntries.length > 0 && (
				<div className="mt-3.5 border-t border-border-subtle pt-3">
					<div className="mb-1.5 text-xs font-bold text-ink-2">
						{activitiesCopy.detail.adminCard.metricsHeading}
					</div>
					<dl className="grid grid-cols-1 gap-1.5 rounded-md bg-subtle p-2.5 text-xs">
						{metricsEntries.map(([key, value]) => (
							<div
								key={key}
								className="flex items-center justify-between gap-2 tabular-nums"
							>
								<dt className="text-ink-muted">
									{activitiesCopy.detail.adminCard.metricLabels[key] ?? key}
								</dt>
								<dd className="font-semibold text-ink">{String(value)}</dd>
							</div>
						))}
					</dl>
				</div>
			)}

			{detail.event_id !== null && (
				<div className="mt-4 border-t border-border-subtle pt-3.5">
					{overrideStatus !== null && !showChangeActions ? (
						<div className="flex flex-wrap items-center justify-between gap-2">
							<Badge variant={overrideStatus === "valid" ? "ok" : "danger"}>
								{overrideStatus === "valid" ? (
									<Check aria-hidden />
								) : (
									<X aria-hidden />
								)}
								<span>
									{overrideStatus === "valid"
										? activitiesCopy.detail.adminCard.approvedDecisionBadge
										: activitiesCopy.detail.adminCard.rejectedDecisionBadge}
								</span>
							</Badge>

							<button
								type="button"
								onClick={() => setChangeActionKey(stateKey)}
								className="text-xs font-semibold text-brand-text hover:underline"
							>
								{activitiesCopy.detail.adminCard.changeDecisionCta}
							</button>
						</div>
					) : (
						<div className="flex flex-wrap items-center gap-2">
							{canApprove && (
								<Button
									variant="outline"
									size="sm"
									onClick={() => setOverrideModalStatus("valid")}
									className="border-ok-border text-ok-text hover:bg-ok-bg"
								>
									<Check aria-hidden />
									<span>{activitiesCopy.detail.adminCard.approveCta}</span>
								</Button>
							)}
							{canReject && (
								<Button
									variant="outline"
									size="sm"
									onClick={() => setOverrideModalStatus("rejected")}
									className="border-danger-border text-danger-text hover:bg-danger-bg"
								>
									<X aria-hidden />
									<span>{activitiesCopy.detail.adminCard.rejectCta}</span>
								</Button>
							)}
							{overrideStatus !== null && (
								<>
									<Button
										variant="outline"
										size="sm"
										onClick={() => setOverrideModalStatus("reset")}
									>
										<RotateCcw aria-hidden />
										<span>
											{activitiesCopy.detail.adminCard.resetOverrideCta}
										</span>
									</Button>
									<button
										type="button"
										onClick={() => setChangeActionKey(null)}
										className="ml-auto text-xs font-semibold text-ink-muted hover:text-ink"
									>
										{activitiesCopy.detail.adminCard.cancelChangeCta}
									</button>
								</>
							)}
						</div>
					)}
				</div>
			)}

			{detail.event_id !== null && overrideModalStatus !== null && (
				<AdminOverrideDialog
					open={overrideModalStatus !== null}
					onOpenChange={(open) => {
						if (!open) setOverrideModalStatus(null);
					}}
					onSuccessComplete={() => setChangeActionKey(null)}
					eventId={detail.event_id}
					activityId={detail.id}
					targetStatus={overrideModalStatus}
				/>
			)}
		</section>
	);
}

/**
 * Trang Chi tiết hoạt động theo 3 tier (`member` | `owner` | `admin`) (`T4.10` + `T4.15`, `docs/13 §4, §6`).
 * Tuân thủ nghiêm ngặt quy tắc riêng tư Strava: `tier === "member"` KHÔNG gọi `/streams`, ẩn các chỉ số nhạy cảm bằng `—` và không hiện link Strava gốc.
 */
export function ActivityDetailPage() {
	const { id: rawId } = useParams<{ id: string }>();
	const [searchParams] = useSearchParams();
	const eventParam = searchParams.get("event")?.trim() || null;
	const fromParam = searchParams.get("from")?.trim() || null;

	const parsedId = Number(rawId);
	const isValidId = Number.isInteger(parsedId) && parsedId > 0;
	const [sampleSelection, setSampleSelection] = useState<{
		activityId: number;
		index: number | null;
	}>({ activityId: 0, index: null });
	const activeSampleIndex =
		sampleSelection.activityId === parsedId ? sampleSelection.index : null;
	const setActiveSampleIndex = (index: number | null) => {
		setSampleSelection({ activityId: parsedId, index });
	};

	const me = useMe();
	const canFetch = isValidId && !me.isPending && !me.isError && me.data != null;

	const detailQuery = useQuery({
		queryKey: activityKeys.detail(isValidId ? parsedId : 0, eventParam),
		queryFn: () => fetchActivityDetail(parsedId, eventParam),
		enabled: canFetch,
		retry: shouldRetryDetailQuery,
	});

	const canViewPrivateStreams =
		detailQuery.data?.tier === "owner" || detailQuery.data?.tier === "admin";

	const streamsQuery = useQuery({
		queryKey: activityKeys.streams(isValidId ? parsedId : 0),
		queryFn: () => fetchActivityStreams(parsedId),
		enabled: Boolean(canFetch && canViewPrivateStreams),
		staleTime: 5 * 60_000,
		retry: false,
	});

	const consentAt = me.data?.consent_at ?? null;
	const isConsentError =
		detailQuery.error instanceof ApiError &&
		detailQuery.error.code === "CONSENT_REQUIRED";
	const refetchDetail = detailQuery.refetch;

	useEffect(() => {
		if (consentAt !== null && isConsentError) {
			void refetchDetail();
		}
	}, [consentAt, isConsentError, refetchDetail]);

	const resolveBackTarget = (slugValue: string | null) => {
		if (slugValue && fromParam === "me-log") {
			return {
				href: `/events/${encodeURIComponent(slugValue)}/me?view=log`,
				label: activitiesCopy.detail.backToMyLog,
			};
		}
		if (slugValue && fromParam === "event-log") {
			return {
				href: `/events/${encodeURIComponent(slugValue)}?tab=my-log`,
				label: activitiesCopy.detail.backToMyLog,
			};
		}
		return {
			href: slugValue
				? `/activities?event=${encodeURIComponent(slugValue)}`
				: "/activities",
			label: activitiesCopy.detail.backToLog,
		};
	};

	const fallbackBack = resolveBackTarget(eventParam);
	const backHref = fallbackBack.href;
	const fallbackBackLabel = fallbackBack.label;

	if (!isValidId) {
		return (
			<section className="mx-auto my-6 max-w-xl rounded-xl border border-dashed border-border bg-surface px-6 py-9 text-center">
				<h1 className="font-display text-xl font-extrabold text-ink">
					{activitiesCopy.detail.notFoundTitle}
				</h1>
				<p className="mt-2 mb-5 text-sm text-ink-muted">
					{activitiesCopy.detail.notFoundDescription}
				</p>
				<Button variant="outline" asChild>
					<Link to={backHref}>
						<ChevronLeft aria-hidden />
						<span>{fallbackBackLabel}</span>
					</Link>
				</Button>
			</section>
		);
	}

	if (me.isError) {
		return <LoadError />;
	}

	const isUnauthorized =
		(!me.isPending && me.data === null) ||
		(detailQuery.error instanceof ApiError && detailQuery.error.status === 401);

	if (isUnauthorized) {
		return <AuthGate />;
	}

	if (isConsentError) {
		return <AuthGate variant="consent" />;
	}

	if (
		detailQuery.error instanceof ApiError &&
		(detailQuery.error.status === 404 || detailQuery.error.code === "NOT_FOUND")
	) {
		return (
			<section className="mx-auto my-6 max-w-xl rounded-xl border border-dashed border-border bg-surface px-6 py-9 text-center">
				<h1 className="font-display text-xl font-extrabold text-ink">
					{activitiesCopy.detail.notFoundTitle}
				</h1>
				<p className="mt-2 mb-5 text-sm text-ink-muted">
					{activitiesCopy.detail.notFoundDescription}
				</p>
				<Button variant="outline" asChild>
					<Link to={backHref}>
						<ChevronLeft aria-hidden />
						<span>{fallbackBackLabel}</span>
					</Link>
				</Button>
			</section>
		);
	}

	if (me.isPending || detailQuery.isPending) {
		return (
			<div
				role="status"
				aria-label={activitiesCopy.common.loading}
				className="space-y-5"
			>
				<div className="h-28 animate-pulse rounded-2xl border border-border bg-surface p-6" />
				<div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
					{[1, 2, 3, 4, 5, 6].map((item) => (
						<div
							key={item}
							className="h-20 animate-pulse rounded-lg border border-border bg-muted"
						/>
					))}
				</div>
				<div className="h-72 animate-pulse rounded-xl border border-border bg-surface" />
			</div>
		);
	}

	if (detailQuery.isError || !detailQuery.data) {
		return <LoadError />;
	}

	const detail = detailQuery.data;
	const effectiveEventSlug = eventParam ?? detail.event_slug;
	const resolvedBack = resolveBackTarget(effectiveEventSlug);
	const resolvedBackHref = resolvedBack.href;
	const resolvedBackLabel = resolvedBack.label;

	const isPrivileged = detail.tier === "owner" || detail.tier === "admin";
	const dateFormatted = formatIsoDateVi(detail.date);
	const sportLabel = formatSportLabelVi(detail.sport);
	const pageTitle = isPrivileged
		? detail.name?.trim() || `${sportLabel} · ${dateFormatted}`
		: `${sportLabel} · ${dateFormatted}`;

	const statusMeta = mapDetailStatusPill(detail);
	const splits = detail.splits ?? [];
	const laps = isPrivileged ? detail.laps : [];
	const bestEfforts = isPrivileged ? detail.best_efforts : [];
	const kmSeries = isPrivileged ? (streamsQuery.data?.km_series ?? []) : [];
	const samples = isPrivileged ? (streamsQuery.data?.samples ?? []) : [];
	const track = isPrivileged ? (streamsQuery.data?.track ?? []) : [];
	const kmMarkers = isPrivileged ? (streamsQuery.data?.km_markers ?? []) : [];

	const elevValue = isPrivileged
		? detail.elev_gain_m !== null
			? String(Math.round(detail.elev_gain_m))
			: activitiesCopy.common.dash
		: activitiesCopy.common.dash;

	const hrValue = isPrivileged
		? detail.avg_hr !== null
			? String(Math.round(detail.avg_hr))
			: activitiesCopy.common.dash
		: activitiesCopy.common.dash;

	const cadenceValue = isPrivileged
		? detail.avg_cadence !== null
			? String(Math.round(detail.avg_cadence))
			: activitiesCopy.common.dash
		: activitiesCopy.common.dash;

	const movingSubtext =
		isPrivileged && detail.elapsed_time_s > detail.moving_time_s
			? activitiesCopy.detail.kpi.elapsedSub(
					formatDurationHms(detail.elapsed_time_s),
				)
			: null;
	const paceSubtext =
		isPrivileged && detail.max_pace_s_per_km !== null
			? activitiesCopy.detail.kpi.maxPaceSub(
					formatPaceMmSs(detail.max_pace_s_per_km),
				)
			: null;
	const elevSubtext =
		isPrivileged && detail.elev_low_m !== null && detail.elev_high_m !== null
			? activitiesCopy.detail.kpi.elevRangeSub(
					Math.round(detail.elev_low_m),
					Math.round(detail.elev_high_m),
				)
			: null;
	const hrSubtext =
		isPrivileged && detail.max_hr !== null
			? activitiesCopy.detail.kpi.maxHrSub(Math.round(detail.max_hr))
			: null;
	const cadenceSubtext =
		isPrivileged && detail.avg_stride_m !== null
			? activitiesCopy.detail.kpi.strideSub(detail.avg_stride_m.toFixed(2))
			: null;
	const showPowerOrEnergyStrip =
		isPrivileged &&
		(detail.avg_watts !== null ||
			detail.weighted_avg_watts !== null ||
			detail.calories !== null);

	return (
		<div className="space-y-5">
			<div>
				<Button variant="outline" size="sm" asChild>
					<Link to={resolvedBackHref}>
						<ChevronLeft aria-hidden />
						<span>{resolvedBackLabel}</span>
					</Link>
				</Button>
			</div>

			<header className="rounded-2xl border border-border bg-surface p-5 shadow-xs sm:p-6">
				<div className="flex flex-wrap items-start justify-between gap-4">
					<div className="flex items-start gap-3.5">
						<UserAvatar
							src={detail.athlete.avatar_url}
							alt={copy.me.avatarAlt(detail.athlete.name)}
							width={48}
							height={48}
							imgClassName="size-12 shrink-0 rounded-full object-cover"
							fallbackClassName="grid size-12 shrink-0 place-items-center rounded-full border border-brand-100 bg-tint text-brand-text"
							iconClassName="size-6"
						/>

						<div className="min-w-0">
							<div className="flex flex-wrap items-center gap-1.5 text-xs font-semibold text-ink-2">
								<span className="font-bold text-ink">
									{detail.athlete.name}
								</span>
								{detail.athlete.team && (
									<>
										<span aria-hidden>·</span>
										<span className="text-ink-muted">
											{detail.athlete.team}
										</span>
									</>
								)}
							</div>

							<h1 className="mt-1 font-display text-xl font-extrabold tracking-tight text-ink sm:text-2xl">
								{pageTitle}
							</h1>

							<div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-ink-muted tabular-nums">
								{isPrivileged ? (
									<>
										<span>
											{formatDateTimeInTz(
												detail.start_time,
												"Asia/Ho_Chi_Minh",
											)}
										</span>
										<span>·</span>
										<span>{sportLabel}</span>
										{detail.device_name && (
											<>
												<span>·</span>
												<span>{detail.device_name}</span>
											</>
										)}
										<span>·</span>
										<span>{formatActivityIdBadge(detail.id)}</span>
										{detail.is_private && (
											<Badge variant="neutral">
												<Lock aria-hidden />
												<span>{activitiesCopy.common.privateBadge}</span>
											</Badge>
										)}
									</>
								) : (
									<>
										<span>{dateFormatted}</span>
										<span>·</span>
										<span>{sportLabel}</span>
										<span>·</span>
										<span>{formatActivityIdBadge(detail.id)}</span>
									</>
								)}
							</div>
						</div>
					</div>

					<div className="flex flex-wrap items-center gap-2.5">
						<StatusPill status={statusMeta.pill}>{statusMeta.label}</StatusPill>

						{isPrivileged && detail.strava_url && (
							<Button variant="strava" size="sm" asChild>
								<a
									href={detail.strava_url}
									target="_blank"
									rel="noopener noreferrer"
								>
									<span>{activitiesCopy.detail.viewOnStrava}</span>
									<ExternalLink aria-hidden />
								</a>
							</Button>
						)}
					</div>
				</div>
			</header>

			{detail.tier === "member" && (
				<div className="rounded-lg border border-border bg-subtle px-4 py-3 text-xs text-ink-2">
					{activitiesCopy.detail.memberBanner}
				</div>
			)}

			{/* 6-KPI Strip */}
			<div className="grid grid-cols-2 overflow-hidden rounded-xl border border-border bg-surface sm:grid-cols-3 lg:grid-cols-6">
				<KpiStatCell
					label={activitiesCopy.detail.kpi.distance}
					value={formatKm(detail.distance_km)}
					unit={activitiesCopy.detail.kpi.distanceUnit}
				/>
				<KpiStatCell
					label={activitiesCopy.detail.kpi.movingTime}
					value={formatDurationHms(detail.moving_time_s)}
					subtext={movingSubtext}
				/>
				<KpiStatCell
					label={activitiesCopy.detail.kpi.avgPace}
					value={formatPaceMmSs(detail.avg_pace_s_per_km)}
					unit={
						detail.avg_pace_s_per_km !== null
							? activitiesCopy.detail.kpi.avgPaceUnit
							: undefined
					}
					subtext={paceSubtext}
				/>
				<KpiStatCell
					label={activitiesCopy.detail.kpi.elevGain}
					value={elevValue}
					unit={
						isPrivileged && detail.elev_gain_m !== null
							? activitiesCopy.detail.kpi.elevUnit
							: undefined
					}
					subtext={elevSubtext}
					muted={!isPrivileged}
					title={
						!isPrivileged ? activitiesCopy.detail.kpi.hiddenTitle : undefined
					}
				/>
				<KpiStatCell
					label={activitiesCopy.detail.kpi.avgHr}
					value={hrValue}
					unit={
						isPrivileged && detail.avg_hr !== null
							? activitiesCopy.detail.kpi.hrUnit
							: undefined
					}
					subtext={hrSubtext}
					muted={!isPrivileged}
					title={
						!isPrivileged ? activitiesCopy.detail.kpi.hiddenTitle : undefined
					}
				/>
				<KpiStatCell
					label={activitiesCopy.detail.kpi.cadence}
					value={cadenceValue}
					unit={
						isPrivileged && detail.avg_cadence !== null
							? activitiesCopy.detail.kpi.cadenceUnit
							: undefined
					}
					subtext={cadenceSubtext}
					muted={!isPrivileged}
					title={
						!isPrivileged ? activitiesCopy.detail.kpi.hiddenTitle : undefined
					}
				/>
			</div>

			{/* Dải Công suất & Năng lượng bổ sung (chỉ hiện khi thiết bị/Strava có dữ liệu) */}
			{showPowerOrEnergyStrip && isPrivileged && (
				<div className="flex flex-wrap items-center gap-x-6 gap-y-2 rounded-xl border border-border bg-surface px-5 py-3 text-xs tabular-nums">
					{(detail.avg_watts !== null ||
						detail.weighted_avg_watts !== null) && (
						<div className="inline-flex flex-wrap items-center gap-2">
							<Zap aria-hidden className="size-4 text-warn" />
							<span className="font-semibold text-ink-muted">
								{activitiesCopy.detail.kpi.avgWatts}:
							</span>
							<strong className="font-display text-sm font-extrabold text-ink">
								{Math.round(detail.avg_watts ?? detail.weighted_avg_watts ?? 0)}
								{activitiesCopy.detail.kpi.wattsUnit}
							</strong>
							{detail.device_watts !== null && (
								<Badge variant={detail.device_watts ? "blue" : "neutral"}>
									{detail.device_watts
										? activitiesCopy.detail.kpi.sensorPowerBadge
										: activitiesCopy.detail.kpi.estimatedPowerBadge}
								</Badge>
							)}
							{detail.weighted_avg_watts !== null && (
								<span className="text-ink-2">
									·{" "}
									{activitiesCopy.detail.kpi.weightedWattsSub(
										Math.round(detail.weighted_avg_watts),
									)}
								</span>
							)}
							{detail.max_watts !== null && (
								<span className="text-ink-muted">
									·{" "}
									{activitiesCopy.detail.kpi.maxWattsSub(
										Math.round(detail.max_watts),
									)}
								</span>
							)}
						</div>
					)}

					{detail.calories !== null && (
						<div className="inline-flex flex-wrap items-center gap-2">
							<Flame aria-hidden className="size-4 text-strava" />
							<span className="font-semibold text-ink-muted">
								{activitiesCopy.detail.kpi.calories}:
							</span>
							<strong className="font-display text-sm font-extrabold text-ink">
								{Math.round(detail.calories)}
								{activitiesCopy.detail.kpi.caloriesUnit}
							</strong>
							{detail.kilojoules !== null && (
								<span className="text-ink-muted">
									·{" "}
									{activitiesCopy.detail.kpi.kilojoulesSub(
										Math.round(detail.kilojoules),
									)}
								</span>
							)}
						</div>
					)}
				</div>
			)}

			{/* Hai cột chính & bên */}
			<div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
				<div className="min-w-0 space-y-5">
					{isPrivileged ? (
						<RouteStreetMapCard
							track={track}
							points={streamsQuery.data?.points ?? []}
							kmMarkers={kmMarkers}
							samples={samples}
							activeSampleIndex={activeSampleIndex}
							onSelectSampleIndex={setActiveSampleIndex}
							isLoading={streamsQuery.isPending}
							error={streamsQuery.isError ? streamsQuery.error : null}
						/>
					) : (
						<section className="flex items-start gap-3.5 rounded-xl border border-dashed border-border bg-surface p-5">
							<div className="grid size-10 shrink-0 place-items-center rounded-md bg-tint text-brand-text">
								<Lock aria-hidden className="size-5" />
							</div>
							<div>
								<h2 className="text-sm font-bold text-ink">
									{activitiesCopy.detail.lockedMap.title}
								</h2>
								<p className="mt-1 text-xs leading-relaxed text-ink-muted">
									{activitiesCopy.detail.lockedMap.description}
								</p>
							</div>
						</section>
					)}

					{isPrivileged && (
						<TelemetryAnalysisCard
							samples={samples}
							kmSeries={kmSeries}
							activeSampleIndex={activeSampleIndex}
							onSelectSampleIndex={setActiveSampleIndex}
						/>
					)}

					<ActivitySegmentsCard
						splits={splits}
						laps={laps}
						bestEfforts={bestEfforts}
						kmSeries={kmSeries}
						showPrivilegedCols={isPrivileged}
					/>
				</div>

				<aside className="space-y-5">
					{/* Scoring Result Card */}
					<section className="rounded-xl border border-border bg-surface p-5">
						<div className="mb-3.5 flex items-center justify-between gap-2 border-b border-border-subtle pb-3">
							<h2 className="text-base font-bold text-ink">
								{activitiesCopy.detail.scoring.title}
							</h2>
							<StatusPill status={statusMeta.pill}>
								{statusMeta.label}
							</StatusPill>
						</div>

						{!detail.result ? (
							<p className="text-xs text-ink-muted">
								{activitiesCopy.detail.scoring.unscoredNote}
							</p>
						) : (
							<>
								<dl className="space-y-2 text-sm tabular-nums">
									<div className="flex items-center justify-between gap-2">
										<dt className="text-ink-muted">
											{activitiesCopy.detail.scoring.countedKmLabel}
										</dt>
										<dd className="font-bold text-ink">
											{formatKm(detail.result.counted_km)} km
										</dd>
									</div>
									<div className="flex items-center justify-between gap-2">
										<dt className="text-ink-muted">
											{activitiesCopy.detail.scoring.multiplierLabel}
										</dt>
										<dd className="font-bold text-ink">
											{activitiesCopy.log.multiplierBadge(
												detail.result.multiplier,
											)}
										</dd>
									</div>
									<div className="flex items-center justify-between gap-2">
										<dt className="text-ink-muted">
											{activitiesCopy.detail.scoring.pointsKmLabel}
										</dt>
										<dd
											className={cn(
												"font-extrabold",
												detail.result.points_km > 0
													? "text-ok-text"
													: "text-ink-muted",
											)}
										>
											{detail.result.points_km > 0
												? activitiesCopy.log.pointsPositive(
														formatKm(detail.result.points_km),
													)
												: activitiesCopy.log.pointsZero}
										</dd>
									</div>
								</dl>

								{detail.tier === "member" ? (
									<p className="mt-3.5 border-t border-border-subtle pt-3 text-xs text-ink-muted">
										{detail.result.status === "valid"
											? activitiesCopy.detail.scoring.memberSummaryValid
											: detail.result.status === "processing"
												? activitiesCopy.detail.scoring.memberSummaryProcessing
												: activitiesCopy.detail.scoring.memberSummaryRejected}
									</p>
								) : (
									<div className="mt-3.5 border-t border-border-subtle pt-3">
										<div className="mb-2 text-xs font-bold text-ink-2">
											{activitiesCopy.detail.scoring.reasonsHeading}
										</div>
										{detail.result.reasons.length === 0 ? (
											<p className="text-xs text-ink-muted">
												{activitiesCopy.detail.scoring.noReasonsNote}
											</p>
										) : (
											<ul className="space-y-1.5">
												{detail.result.reasons.map((reason) => (
													<li
														key={reason.code}
														className="flex flex-wrap items-center gap-1.5 text-xs text-ink-2"
													>
														<Badge
															variant={
																reason.kind === "reject"
																	? "danger"
																	: reason.kind === "review"
																		? "warn"
																		: reason.kind === "duplicate"
																			? "neutral"
																			: "blue"
															}
														>
															{activitiesCopy.detail.scoring.reasonKindLabels[
																reason.kind
															] ??
																activitiesCopy.detail.scoring.reasonKindLabels
																	.info}
														</Badge>
														<span>{reason.label}</span>
													</li>
												))}
											</ul>
										)}

										{detail.result.override_reason && (
											<div className="mt-3 rounded-md border border-brand-100 bg-tint px-3 py-2 text-xs text-ink-2">
												<strong className="font-bold text-ink">
													{activitiesCopy.detail.scoring.overridePrefix}{" "}
												</strong>
												<span>{detail.result.override_reason}</span>
											</div>
										)}
									</div>
								)}
							</>
						)}
					</section>

					{/* Admin Anti-Cheat Card */}
					{detail.tier === "admin" && <AdminAntiCheatSection detail={detail} />}

					{/* Processing Timeline (owner & admin) */}
					{isPrivileged && (
						<section className="rounded-xl border border-border bg-surface p-5">
							<h2 className="mb-3.5 border-b border-border-subtle pb-3 text-base font-bold text-ink">
								{activitiesCopy.detail.timeline.title}
							</h2>
							{detail.timeline.length === 0 ? (
								<p className="text-xs text-ink-muted">
									{activitiesCopy.detail.timeline.empty}
								</p>
							) : (
								<ol className="space-y-3">
									{detail.timeline.map((item) => {
										const actorName =
											detail.tier === "admin" && "actor_display_name" in item
												? item.actor_display_name
												: null;

										return (
											<li
												key={`${item.kind}-${item.at}-${item.label}`}
												className="rounded-md border border-border-subtle bg-subtle px-3 py-2.5 text-xs"
											>
												<div className="flex flex-wrap items-center justify-between gap-1">
													<strong className="font-bold text-ink">
														{item.label}
													</strong>
													<span className="text-ink-muted tabular-nums">
														{formatDateTimeInTz(item.at, "Asia/Ho_Chi_Minh")}
													</span>
												</div>
												{actorName && (
													<div className="mt-1 text-ink-2">
														<span>
															{activitiesCopy.detail.timeline.actorPrefix}{" "}
														</span>
														<strong className="font-semibold text-ink">
															{actorName}
														</strong>
													</div>
												)}
												{item.reason && (
													<div className="mt-1 flex items-start gap-1 text-ink-2">
														<CircleAlert
															aria-hidden
															className="mt-0.5 size-3.5 shrink-0 text-brand-text"
														/>
														<span>
															{activitiesCopy.detail.timeline.reasonPrefix}{" "}
															{item.reason}
														</span>
													</div>
												)}
											</li>
										);
									})}
								</ol>
							)}
						</section>
					)}

					{/* Powered by Strava */}
					<section className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-surface px-4 py-3">
						<span className="text-xs text-ink-muted">
							{activitiesCopy.detail.attributionNote}
						</span>
						<PoweredByStrava />
					</section>
				</aside>
			</div>
		</div>
	);
}
