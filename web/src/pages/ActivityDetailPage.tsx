import type {
	ActivityAdminDetail,
	ActivityDetailResponse,
	ActivitySplitItem,
	StreamKmPoint,
	StreamSvgPoint,
} from "@shared/activities";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
	Check,
	ChevronLeft,
	CircleAlert,
	ExternalLink,
	Lock,
	ShieldAlert,
	X,
} from "lucide-react";
import { type FormEvent, useEffect, useId, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router";
import { AuthGate } from "@/components/events/AuthGate";
import { getInitials } from "@/components/Layout";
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
	muted = false,
	title,
}: {
	label: string;
	value: string;
	unit?: string;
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
		</div>
	);
}

function RouteSvgCard({
	points,
	isLoading,
	error,
}: {
	points: readonly StreamSvgPoint[];
	isLoading: boolean;
	error: unknown;
}) {
	if (isLoading) {
		return (
			<section className="rounded-xl border border-border bg-surface p-5">
				<h2 className="mb-3 text-base font-bold text-ink">
					{activitiesCopy.detail.routeCard.title}
				</h2>
				<div
					role="status"
					aria-label={activitiesCopy.detail.routeCard.loading}
					className="h-56 animate-pulse rounded-lg bg-muted"
				/>
			</section>
		);
	}

	if (error) {
		const isQuotaOrRateLimit =
			error instanceof ApiError &&
			(error.status === 429 ||
				error.status === 503 ||
				error.code === "RATE_LIMITED" ||
				error.code === "STRAVA_QUOTA_HIGH");

		return (
			<section className="rounded-xl border border-border bg-surface p-5">
				<h2 className="mb-3 text-base font-bold text-ink">
					{activitiesCopy.detail.routeCard.title}
				</h2>
				<p className="rounded-lg border border-warn-border bg-warn-bg p-4 text-xs leading-relaxed text-warn-text">
					{isQuotaOrRateLimit
						? activitiesCopy.detail.routeCard.quotaHigh
						: activitiesCopy.detail.routeCard.unavailable}
				</p>
			</section>
		);
	}

	const startPoint = points[0];
	const endPoint = points[points.length - 1];

	if (points.length < 2 || !startPoint || !endPoint) {
		return (
			<section className="rounded-xl border border-border bg-surface p-5">
				<h2 className="mb-3 text-base font-bold text-ink">
					{activitiesCopy.detail.routeCard.title}
				</h2>
				<p className="rounded-lg border border-border-subtle bg-subtle p-4 text-xs text-ink-muted">
					{activitiesCopy.detail.routeCard.emptyPoints}
				</p>
			</section>
		);
	}

	const polylinePoints = points.map((p) => `${p.x},${p.y}`).join(" ");

	return (
		<section className="overflow-hidden rounded-xl border border-border bg-surface">
			<div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-subtle px-5 py-3.5">
				<h2 className="text-base font-bold text-ink">
					{activitiesCopy.detail.routeCard.title}
				</h2>
				<div className="inline-flex items-center gap-3 text-xs text-ink-muted">
					<span className="inline-flex items-center gap-1.5">
						<span aria-hidden className="size-2.5 rounded-full bg-ok" />
						<span>{activitiesCopy.detail.routeCard.startLabel}</span>
					</span>
					<span className="inline-flex items-center gap-1.5">
						<span aria-hidden className="size-2.5 rounded-full bg-brand-600" />
						<span>{activitiesCopy.detail.routeCard.endLabel}</span>
					</span>
				</div>
			</div>

			<div className="bg-subtle p-4 sm:p-6">
				<svg
					viewBox="0 0 100 100"
					role="img"
					aria-label={activitiesCopy.detail.routeCard.svgAriaLabel}
					className="mx-auto h-64 w-full max-w-xl overflow-visible rounded-lg border border-border-subtle bg-canvas p-3"
				>
					<polyline
						points={polylinePoints}
						fill="none"
						strokeWidth="3.6"
						strokeLinecap="round"
						strokeLinejoin="round"
						className="stroke-surface"
					/>
					<polyline
						data-testid="activity-route-polyline"
						points={polylinePoints}
						fill="none"
						strokeWidth="2.2"
						strokeLinecap="round"
						strokeLinejoin="round"
						className="stroke-strava"
					/>
					<circle
						cx={startPoint.x}
						cy={startPoint.y}
						r="2.8"
						strokeWidth="1"
						className="fill-ok stroke-surface"
					/>
					<circle
						cx={endPoint.x}
						cy={endPoint.y}
						r="2.8"
						strokeWidth="1"
						className="fill-brand-600 stroke-surface"
					/>
				</svg>
			</div>

			<div className="border-t border-border-subtle px-5 py-2.5 text-xs text-ink-muted">
				{activitiesCopy.detail.routeCard.stravaNote}
			</div>
		</section>
	);
}

function KmSparkline({
	values,
	ariaLabel,
	strokeClass,
	invert = false,
}: {
	values: readonly number[];
	ariaLabel: string;
	strokeClass: string;
	invert?: boolean;
}) {
	if (values.length === 0) return null;
	if (values.length === 1) {
		return (
			<svg
				viewBox="0 0 100 28"
				role="img"
				aria-label={ariaLabel}
				className="h-14 w-full rounded-md bg-subtle p-2"
			>
				<line
					x1="8"
					y1="14"
					x2="92"
					y2="14"
					strokeWidth="2"
					strokeLinecap="round"
					className={strokeClass}
				/>
			</svg>
		);
	}

	const minVal = Math.min(...values);
	const maxVal = Math.max(...values);
	const span = Math.max(1, maxVal - minVal);

	const points = values
		.map((val, idx) => {
			const x = (idx / (values.length - 1)) * 92 + 4;
			const ratio = (val - minVal) / span;
			const normalized = invert ? ratio : 1 - ratio;
			const y = normalized * 20 + 4;
			return `${x.toFixed(1)},${y.toFixed(1)}`;
		})
		.join(" ");

	return (
		<svg
			viewBox="0 0 100 28"
			role="img"
			aria-label={ariaLabel}
			className="h-16 w-full rounded-md bg-subtle p-2"
		>
			<polyline
				points={points}
				fill="none"
				strokeWidth="2"
				strokeLinecap="round"
				strokeLinejoin="round"
				className={strokeClass}
			/>
		</svg>
	);
}

function KmSeriesChartsCard({
	kmSeries,
}: {
	kmSeries: readonly StreamKmPoint[];
}) {
	if (kmSeries.length === 0) return null;

	const paceValues = kmSeries
		.map((pt) => pt.pace_s_per_km)
		.filter((v): v is number => v !== null && v > 0);
	const hrValues = kmSeries
		.map((pt) => pt.hr)
		.filter((v): v is number => v !== null && v > 0);
	const elevValues = kmSeries
		.map((pt) => pt.elev_m)
		.filter((v): v is number => v !== null);

	if (
		paceValues.length === 0 &&
		hrValues.length === 0 &&
		elevValues.length === 0
	) {
		return null;
	}

	return (
		<section className="rounded-xl border border-border bg-surface p-5">
			<h2 className="mb-4 text-base font-bold text-ink">
				{activitiesCopy.detail.charts.title}
			</h2>
			<div className="space-y-4">
				{paceValues.length > 0 && (
					<div>
						<div className="mb-1.5 text-xs font-bold text-ink-2">
							{activitiesCopy.detail.charts.paceTitle}
						</div>
						<KmSparkline
							values={paceValues}
							ariaLabel={activitiesCopy.detail.charts.paceAriaLabel}
							strokeClass="stroke-strava"
							invert
						/>
					</div>
				)}
				{hrValues.length > 0 && (
					<div>
						<div className="mb-1.5 text-xs font-bold text-ink-2">
							{activitiesCopy.detail.charts.hrTitle}
						</div>
						<KmSparkline
							values={hrValues}
							ariaLabel={activitiesCopy.detail.charts.hrAriaLabel}
							strokeClass="stroke-danger"
						/>
					</div>
				)}
				{elevValues.length > 0 && (
					<div>
						<div className="mb-1.5 text-xs font-bold text-ink-2">
							{activitiesCopy.detail.charts.elevTitle}
						</div>
						<KmSparkline
							values={elevValues}
							ariaLabel={activitiesCopy.detail.charts.elevAriaLabel}
							strokeClass="stroke-brand-600"
						/>
					</div>
				)}
			</div>
		</section>
	);
}

function SplitsTableCard({
	splits,
	kmSeries,
	showHrElev,
}: {
	splits: readonly ActivitySplitItem[];
	kmSeries: readonly StreamKmPoint[];
	showHrElev: boolean;
}) {
	if (splits.length === 0) return null;

	const paces = splits.map((s) => (s.d > 0 ? (s.t / s.d) * 1000 : 0));
	const positivePaces = paces.filter((p) => p > 0);
	const fastest = positivePaces.length > 0 ? Math.min(...positivePaces) : 0;
	const slowest = positivePaces.length > 0 ? Math.max(...positivePaces) : 1;
	const range = Math.max(1, slowest - fastest);

	return (
		<section className="overflow-hidden rounded-xl border border-border bg-surface">
			<div className="border-b border-border-subtle px-5 py-3.5">
				<h2 className="text-base font-bold text-ink">
					{activitiesCopy.detail.splits.title}
				</h2>
			</div>
			<div className="overflow-x-auto">
				<table className="w-full border-collapse text-left text-sm">
					<thead>
						<tr className="border-b border-border bg-subtle text-xs font-bold uppercase tracking-wide text-ink-muted">
							<th className="px-4 py-2.5">
								{activitiesCopy.detail.splits.colKm}
							</th>
							<th className="px-4 py-2.5 text-right">
								{activitiesCopy.detail.splits.colDistance}
							</th>
							<th className="px-4 py-2.5 text-right">
								{activitiesCopy.detail.splits.colTime}
							</th>
							<th className="px-4 py-2.5 text-right">
								{activitiesCopy.detail.splits.colPace}
							</th>
							<th className="w-2/5 px-4 py-2.5">
								{activitiesCopy.detail.splits.colVisual}
							</th>
							{showHrElev && (
								<>
									<th className="px-4 py-2.5 text-right">
										{activitiesCopy.detail.splits.colHr}
									</th>
									<th className="px-4 py-2.5 text-right">
										{activitiesCopy.detail.splits.colElev}
									</th>
								</>
							)}
						</tr>
					</thead>
					<tbody className="divide-y divide-border-subtle tabular-nums">
						{splits.map((split, index) => {
							const kmNumber = index + 1;
							const distKm = split.d / 1000;
							const paceSec = split.d > 0 ? (split.t / split.d) * 1000 : null;
							const widthPct =
								paceSec !== null
									? Math.round(30 + ((slowest - paceSec) / range) * 70)
									: 0;
							const seriesItem = kmSeries.find((k) => k.km === kmNumber);

							return (
								<tr key={kmNumber} className="hover:bg-subtle">
									<td className="px-4 py-2.5 font-bold text-ink">{kmNumber}</td>
									<td className="px-4 py-2.5 text-right text-ink-2">
										{formatKm(distKm)} km
									</td>
									<td className="px-4 py-2.5 text-right text-ink-2">
										{formatDurationHms(split.t)}
									</td>
									<td className="px-4 py-2.5 text-right font-semibold text-ink">
										{formatPaceMmSs(paceSec)}
									</td>
									<td className="px-4 py-2.5">
										<div className="h-2 w-full overflow-hidden rounded-pill bg-muted">
											<div
												aria-hidden
												className="h-full rounded-pill bg-strava"
												style={{ width: `${widthPct}%` }}
											/>
										</div>
									</td>
									{showHrElev && (
										<>
											<td className="px-4 py-2.5 text-right text-ink-2">
												{seriesItem?.hr !== null && seriesItem?.hr !== undefined
													? `${Math.round(seriesItem.hr)}`
													: activitiesCopy.common.dash}
											</td>
											<td className="px-4 py-2.5 text-right text-ink-2">
												{seriesItem?.elev_m !== null &&
												seriesItem?.elev_m !== undefined
													? `${Math.round(seriesItem.elev_m)} m`
													: activitiesCopy.common.dash}
											</td>
										</>
									)}
								</tr>
							);
						})}
					</tbody>
				</table>
			</div>
		</section>
	);
}

function AdminOverrideDialog({
	open,
	onOpenChange,
	eventId,
	activityId,
	eventSlug,
	targetStatus,
}: {
	open: boolean;
	onOpenChange: (open: boolean) => void;
	eventId: number;
	activityId: number;
	eventSlug: string | null;
	targetStatus: "valid" | "rejected";
}) {
	const reasonInputId = useId();
	const queryClient = useQueryClient();
	const [reason, setReason] = useState("");
	const [attempted, setAttempted] = useState(false);

	const mutation = useMutation({
		mutationFn: async (trimmedReason: string) => {
			const { overrideAdminActivity } = await import("@/lib/admin-api");
			return overrideAdminActivity(eventId, activityId, {
				status: targetStatus,
				reason: trimmedReason,
			});
		},
		onSuccess: async () => {
			await Promise.all([
				queryClient.invalidateQueries({
					queryKey: activityKeys.detail(activityId, eventSlug),
				}),
				queryClient.invalidateQueries({ queryKey: eventKeys.all }),
			]);
			import("sonner")
				.then(({ toast }) => {
					toast.success(
						targetStatus === "valid"
							? activitiesCopy.detail.adminCard.overrideDialog
									.successApproveToast
							: activitiesCopy.detail.adminCard.overrideDialog
									.successRejectToast,
					);
				})
				.catch(() => {
					// Bỏ qua nếu môi trường test không nạp toast UI.
				});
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
							: copyDialog.rejectTitle}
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
									: copyDialog.confirmReject}
						</Button>
					</div>
				</form>
			</DialogContent>
		</Dialog>
	);
}

function AdminAntiCheatSection({
	detail,
	eventSlug,
}: {
	detail: ActivityAdminDetail;
	eventSlug: string | null;
}) {
	const [overrideModalStatus, setOverrideModalStatus] = useState<
		"valid" | "rejected" | null
	>(null);

	const metricsEntries = detail.metrics ? Object.entries(detail.metrics) : [];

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
								<dt className="font-mono text-ink-muted">{key}</dt>
								<dd className="font-semibold text-ink">{String(value)}</dd>
							</div>
						))}
					</dl>
				</div>
			)}

			{detail.event_id !== null && (
				<div className="mt-4 flex flex-wrap gap-2 border-t border-border-subtle pt-3.5">
					<Button
						variant="outline"
						size="sm"
						onClick={() => setOverrideModalStatus("valid")}
						className="border-ok-border text-ok-text hover:bg-ok-bg"
					>
						<Check aria-hidden />
						<span>{activitiesCopy.detail.adminCard.approveCta}</span>
					</Button>
					<Button
						variant="outline"
						size="sm"
						onClick={() => setOverrideModalStatus("rejected")}
						className="border-danger-border text-danger-text hover:bg-danger-bg"
					>
						<X aria-hidden />
						<span>{activitiesCopy.detail.adminCard.rejectCta}</span>
					</Button>
				</div>
			)}

			{detail.event_id !== null && overrideModalStatus !== null && (
				<AdminOverrideDialog
					open={overrideModalStatus !== null}
					onOpenChange={(open) => {
						if (!open) setOverrideModalStatus(null);
					}}
					eventId={detail.event_id}
					activityId={detail.id}
					eventSlug={eventSlug}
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

	const parsedId = Number(rawId);
	const isValidId = Number.isInteger(parsedId) && parsedId > 0;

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

	const backHref = eventParam
		? `/activities?event=${encodeURIComponent(eventParam)}`
		: "/activities";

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
						<span>{activitiesCopy.detail.backToLog}</span>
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
						<span>{activitiesCopy.detail.backToLog}</span>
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
	const resolvedBackHref = effectiveEventSlug
		? `/activities?event=${encodeURIComponent(effectiveEventSlug)}`
		: "/activities";

	const isPrivileged = detail.tier === "owner" || detail.tier === "admin";
	const dateFormatted = formatIsoDateVi(detail.date);
	const sportLabel = formatSportLabelVi(detail.sport);
	const pageTitle = isPrivileged
		? detail.name?.trim() || `${sportLabel} · ${dateFormatted}`
		: `${sportLabel} · ${dateFormatted}`;

	const statusMeta = mapDetailStatusPill(detail);
	const splits = detail.splits ?? [];
	const kmSeries = isPrivileged ? (streamsQuery.data?.km_series ?? []) : [];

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

	return (
		<div className="space-y-5">
			<div>
				<Button variant="outline" size="sm" asChild>
					<Link to={resolvedBackHref}>
						<ChevronLeft aria-hidden />
						<span>{activitiesCopy.detail.backToLog}</span>
					</Link>
				</Button>
			</div>

			<header className="rounded-2xl border border-border bg-surface p-5 shadow-xs sm:p-6">
				<div className="flex flex-wrap items-start justify-between gap-4">
					<div className="flex items-start gap-3.5">
						{detail.athlete.avatar_url ? (
							<img
								src={detail.athlete.avatar_url}
								alt={copy.me.avatarAlt(detail.athlete.name)}
								width={48}
								height={48}
								className="size-12 shrink-0 rounded-full object-cover"
								referrerPolicy="no-referrer"
							/>
						) : (
							<span
								aria-hidden
								className="grid size-12 shrink-0 place-items-center rounded-full border border-brand-100 bg-tint text-sm font-bold text-brand-text"
							>
								{getInitials(detail.athlete.name)}
							</span>
						)}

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
				/>
				<KpiStatCell
					label={activitiesCopy.detail.kpi.avgPace}
					value={formatPaceMmSs(detail.avg_pace_s_per_km)}
					unit={
						detail.avg_pace_s_per_km !== null
							? activitiesCopy.detail.kpi.avgPaceUnit
							: undefined
					}
				/>
				<KpiStatCell
					label={activitiesCopy.detail.kpi.elevGain}
					value={elevValue}
					unit={
						isPrivileged && detail.elev_gain_m !== null
							? activitiesCopy.detail.kpi.elevUnit
							: undefined
					}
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
					muted={!isPrivileged}
					title={
						!isPrivileged ? activitiesCopy.detail.kpi.hiddenTitle : undefined
					}
				/>
			</div>

			{/* Hai cột chính & bên */}
			<div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
				<div className="min-w-0 space-y-5">
					{isPrivileged ? (
						<RouteSvgCard
							points={streamsQuery.data?.points ?? []}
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

					{isPrivileged && <KmSeriesChartsCard kmSeries={kmSeries} />}

					<SplitsTableCard
						splits={splits}
						kmSeries={kmSeries}
						showHrElev={isPrivileged}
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
																		: "blue"
															}
														>
															{reason.code}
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
					{detail.tier === "admin" && (
						<AdminAntiCheatSection
							detail={detail}
							eventSlug={effectiveEventSlug}
						/>
					)}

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
