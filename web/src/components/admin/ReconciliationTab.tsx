import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
	CircleAlert,
	CircleCheck,
	Download,
	Eye,
	RefreshCw,
	SearchCheck,
} from "lucide-react";
import { Fragment, useState } from "react";
import { RiskDrawer } from "@/components/admin/RiskDrawer";
import { formatDateTimeInTz, formatKm } from "@/components/me/me-format";
import { LoadError, Loading } from "@/components/Status";
import { Badge, StatusPill } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
	adminCopy,
	notifyAdminToast,
	resolveAdminApiError,
} from "@/copy/admin";
import {
	type AdminStravaCheckResponse,
	adminKeys,
	checkAdminUserStrava,
	fetchEventReconciliation,
	getAdminEventReconciliationCsvUrl,
	type ReconciliationRow,
	type ReconciliationSummary,
	resyncAdminUser,
} from "@/lib/admin-api";
import { cn } from "@/lib/utils";

export interface ReconciliationTabProps {
	eventId: number;
	timezone: string;
	isFinalized?: boolean;
}

type ReconciliationFilterMode = "all" | "discrepancy" | "unexplained";

const DISCREPANCY_TOLERANCE_KM = 0.005;

function formatSignedDeltaKm(deltaKm: number): string {
	if (Math.abs(deltaKm) <= DISCREPANCY_TOLERANCE_KM) {
		return "0.0";
	}
	const prefix = deltaKm > 0 ? "+" : "-";
	return `${prefix}${formatKm(Math.abs(deltaKm))}`;
}

function makeEventUserKey(eventId: number, userId: number): string {
	return `${eventId}:${userId}`;
}

function ReconciliationKpiStrip({
	summary,
}: {
	summary: ReconciliationSummary;
}) {
	return (
		<section
			aria-label={adminCopy.reconciliationTab.summaryAriaLabel}
			className="grid grid-cols-2 overflow-hidden rounded-xl border border-border bg-surface shadow-xs sm:grid-cols-4"
		>
			<div className="border-b border-r border-border-subtle px-4 py-3.5 sm:border-b-0">
				<div className="font-display text-xl font-extrabold text-ink tabular-nums">
					{summary.participants_count}
					<small className="ml-1 font-sans text-xs font-semibold text-ink-muted">
						{adminCopy.common.athleteUnit}
					</small>
				</div>
				<div className="mt-0.5 text-xs font-semibold text-ink-muted">
					{adminCopy.reconciliationTab.kpi.participants}
				</div>
			</div>

			<div className="border-b border-border-subtle px-4 py-3.5 sm:border-b-0 sm:border-r">
				<div className="font-display text-xl font-extrabold text-ink tabular-nums">
					{formatKm(summary.total_strava_km)}
					<small className="ml-1 font-sans text-xs font-semibold text-ink-muted">
						{adminCopy.common.kmUnit}
					</small>
				</div>
				<div className="mt-0.5 text-xs font-semibold text-ink-muted">
					{adminCopy.reconciliationTab.kpi.stravaKm}
				</div>
			</div>

			<div className="border-r border-border-subtle px-4 py-3.5">
				<div className="font-display text-xl font-extrabold text-ok-text tabular-nums">
					{formatKm(summary.total_valid_km)}
					<small className="ml-1 font-sans text-xs font-semibold text-ink-muted">
						{adminCopy.common.kmUnit}
					</small>
				</div>
				<div className="mt-0.5 text-xs font-semibold text-ink-muted">
					{adminCopy.reconciliationTab.kpi.validKm}
				</div>
			</div>

			<div
				className={cn(
					"px-4 py-3.5",
					summary.unexplained_count > 0 && "bg-warn-bg/50",
				)}
			>
				<div
					className={cn(
						"font-display text-xl font-extrabold tabular-nums",
						summary.unexplained_count > 0 ? "text-warn-text" : "text-ink",
					)}
				>
					{summary.unexplained_count}
					<small className="ml-1 font-sans text-xs font-semibold text-ink-muted">
						{adminCopy.common.athleteUnit}
					</small>
				</div>
				<div className="mt-0.5 text-xs font-semibold text-ink-muted">
					{adminCopy.reconciliationTab.kpi.unexplained}
				</div>
			</div>
		</section>
	);
}

function ReconciliationFilterBar({
	filterMode,
	summary,
	onSelect,
}: {
	filterMode: ReconciliationFilterMode;
	summary: ReconciliationSummary;
	onSelect: (mode: ReconciliationFilterMode) => void;
}) {
	const options = [
		{
			key: "all" as const,
			label: adminCopy.reconciliationTab.filters.all,
			count: summary.participants_count,
		},
		{
			key: "discrepancy" as const,
			label: adminCopy.reconciliationTab.filters.discrepancy,
			count: summary.discrepancy_count,
		},
		{
			key: "unexplained" as const,
			label: adminCopy.reconciliationTab.filters.unexplained,
			count: summary.unexplained_count,
		},
	] as const;

	return (
		<fieldset
			aria-label={adminCopy.reconciliationTab.filterAriaLabel}
			className="flex flex-wrap items-center gap-2 border-0 p-0"
		>
			{options.map((option) => {
				const active = filterMode === option.key;
				return (
					<Button
						key={option.key}
						type="button"
						variant={active ? "primary" : "outline"}
						size="sm"
						aria-pressed={active}
						onClick={() => onSelect(option.key)}
					>
						<span>{option.label}</span>
						<span className="tabular-nums opacity-85">({option.count})</span>
					</Button>
				);
			})}
		</fieldset>
	);
}

function StravaCheckBanner({
	checkRes,
	row,
	timezone,
	isFinalized,
	isResyncingThis,
	resyncDisabled,
	onResync,
}: {
	checkRes: AdminStravaCheckResponse;
	row: ReconciliationRow;
	timezone: string;
	isFinalized: boolean;
	isResyncingThis: boolean;
	resyncDisabled: boolean;
	onResync: (userId: number, displayName: string) => void;
}) {
	if (checkRes.stopped_by_quota && checkRes.pages_checked === 0) {
		return (
			<div
				role="status"
				className="flex items-start gap-2 rounded-lg border border-warn-border bg-warn-bg px-3.5 py-2.5 text-xs font-medium text-warn-text"
			>
				<CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
				<span>
					{adminCopy.reconciliationTab.stravaCheck.stoppedByQuotaZero}
				</span>
			</div>
		);
	}

	if (checkRes.missing_activities.length === 0) {
		return (
			<div
				role="status"
				className="flex flex-col gap-1.5 rounded-lg border border-ok-border bg-ok-bg px-3.5 py-2.5 text-xs font-medium text-ok-text"
			>
				<div className="flex items-center gap-2">
					<CircleCheck aria-hidden className="size-4 shrink-0" />
					<span>
						{adminCopy.reconciliationTab.stravaCheck.matched(
							checkRes.checked_count,
						)}
					</span>
				</div>
				{checkRes.stopped_by_quota && (
					<p className="text-warn-text">
						{adminCopy.reconciliationTab.stravaCheck.stoppedByQuotaPartial}
					</p>
				)}
			</div>
		);
	}

	return (
		<div
			role="status"
			className="space-y-2.5 rounded-lg border border-warn-border bg-warn-bg px-3.5 py-3 text-xs text-warn-text"
		>
			<div className="flex flex-wrap items-center justify-between gap-2">
				<div className="flex items-center gap-2 font-bold">
					<CircleAlert aria-hidden className="size-4 shrink-0" />
					<span>
						{adminCopy.reconciliationTab.stravaCheck.missingFound(
							checkRes.missing_activities.length,
							checkRes.checked_count,
						)}
					</span>
				</div>

				{!isFinalized && (
					<Button
						type="button"
						variant="outline"
						size="sm"
						disabled={resyncDisabled}
						onClick={() => onResync(row.user_id, row.display_name)}
					>
						<RefreshCw
							aria-hidden
							className={cn(isResyncingThis && "animate-spin")}
						/>
						<span>
							{isResyncingThis
								? adminCopy.reconciliationTab.stravaCheck.resyncingCta
								: adminCopy.reconciliationTab.stravaCheck.resyncSuggestionCta}
						</span>
					</Button>
				)}
			</div>

			<ul className="space-y-1 pl-6 text-ink">
				{checkRes.missing_activities.map((act) => (
					<li
						key={act.id}
						className="flex flex-wrap items-center gap-1.5 tabular-nums"
					>
						<span className="font-medium">
							{adminCopy.reconciliationTab.stravaCheck.missingItem(
								act.id,
								act.sport_type,
								formatKm(act.distance_km),
								formatDateTimeInTz(act.start_at, timezone),
							)}
						</span>
						{act.manual && (
							<Badge variant="neutral">
								{adminCopy.reconciliationTab.stravaCheck.manualTag}
							</Badge>
						)}
						{act.trainer && (
							<Badge variant="neutral">
								{adminCopy.reconciliationTab.stravaCheck.trainerTag}
							</Badge>
						)}
					</li>
				))}
			</ul>

			{checkRes.stopped_by_quota && (
				<p className="font-medium">
					{adminCopy.reconciliationTab.stravaCheck.stoppedByQuotaPartial}
				</p>
			)}
		</div>
	);
}

function ReconciliationParticipantRow({
	row,
	timezone,
	isFinalized,
	checkRes,
	checkErr,
	isCheckingThis,
	checkDisabled,
	isResyncingThis,
	resyncDisabled,
	onOpenDrawer,
	onRunStravaCheck,
	onResyncUser,
}: {
	row: ReconciliationRow;
	timezone: string;
	isFinalized: boolean;
	checkRes?: AdminStravaCheckResponse;
	checkErr?: string;
	isCheckingThis: boolean;
	checkDisabled: boolean;
	isResyncingThis: boolean;
	resyncDisabled: boolean;
	onOpenDrawer: (row: ReconciliationRow) => void;
	onRunStravaCheck: (userId: number) => void;
	onResyncUser: (userId: number, displayName: string) => void;
}) {
	return (
		<Fragment>
			<tr
				className={cn(
					"transition-colors duration-[var(--duration-fast)] hover:bg-subtle/60",
					row.unexplained && "bg-warn-bg/30",
				)}
			>
				<td className="px-4 py-3.5 align-top">
					<div className="flex flex-wrap items-center gap-1.5">
						<button
							type="button"
							onClick={() => onOpenDrawer(row)}
							className="cursor-pointer rounded-xs text-left font-bold text-ink underline-offset-2 hover:text-brand-text hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600"
						>
							{row.display_name}
						</button>
						{row.blocked && (
							<StatusPill status="blocked">
								{adminCopy.suspectsTab.blockedBadge}
							</StatusPill>
						)}
						{row.user_status === "revoked" && (
							<Badge variant="neutral">
								{adminCopy.reconciliationTab.revokedBadge}
							</Badge>
						)}
					</div>
					<div className="mt-0.5 text-xs text-ink-muted tabular-nums">
						{row.team_name ?? adminCopy.common.noTeam} ·{" "}
						{adminCopy.reconciliationTab.countsLine(
							row.counts.valid,
							row.counts.review,
							row.counts.rejected,
							row.counts.duplicate,
							row.counts.unevaluated,
						)}
					</div>
				</td>

				<td className="px-3 py-3.5 text-right align-top font-semibold text-ink whitespace-nowrap tabular-nums">
					{formatKm(row.strava_km)}
				</td>

				<td className="px-3 py-3.5 text-right align-top font-semibold text-ok-text whitespace-nowrap tabular-nums">
					{formatKm(row.valid_km)}
				</td>

				<td className="px-3 py-3.5 text-right align-top text-ink-2 whitespace-nowrap tabular-nums">
					{formatKm(row.points_km)}
				</td>

				<td
					className={cn(
						"px-4 py-3.5 align-top whitespace-nowrap tabular-nums",
						row.unexplained && "bg-warn-bg/60",
					)}
				>
					<div
						className={cn(
							"font-bold",
							row.unexplained
								? "text-warn-text"
								: Math.abs(row.delta_km) > DISCREPANCY_TOLERANCE_KM
									? "text-ink"
									: "text-ink-muted",
						)}
					>
						{formatSignedDeltaKm(row.delta_km)} {adminCopy.common.kmUnit}
					</div>
					<div className="mt-1">
						{row.unexplained ? (
							<StatusPill status="warn">
								{adminCopy.reconciliationTab.unexplainedBadge(
									formatKm(Math.abs(row.unexplained_km)),
								)}
							</StatusPill>
						) : (
							<Badge variant="ok">
								{adminCopy.reconciliationTab.matchedBadge}
							</Badge>
						)}
					</div>
				</td>

				<td className="max-w-md px-4 py-3.5 align-top">
					{row.breakdown.length === 0 ? (
						<span className="text-xs text-ink-muted">
							{adminCopy.common.dash}
						</span>
					) : (
						<div className="flex flex-wrap gap-1.5">
							{row.breakdown.map((b) => (
								<Badge key={b.code} variant="neutral" className="tabular-nums">
									{adminCopy.reconciliationTab.breakdownChip(
										b.code,
										formatKm(b.km),
										b.count,
									)}
								</Badge>
							))}
						</div>
					)}
				</td>

				<td className="px-4 py-3.5 text-right align-top whitespace-nowrap">
					<div className="flex flex-wrap items-center justify-end gap-1.5">
						<Button
							type="button"
							variant="outline"
							size="sm"
							aria-label={`${adminCopy.reconciliationTab.detailCta} ${row.display_name}`}
							onClick={() => onOpenDrawer(row)}
						>
							<Eye aria-hidden />
							<span>{adminCopy.reconciliationTab.detailCta}</span>
						</Button>

						{row.user_status !== "revoked" && (
							<Button
								type="button"
								variant="outline"
								size="sm"
								disabled={checkDisabled}
								aria-label={`${adminCopy.reconciliationTab.stravaCheckCta} ${row.display_name}`}
								onClick={() => onRunStravaCheck(row.user_id)}
							>
								<SearchCheck aria-hidden />
								<span>
									{isCheckingThis
										? adminCopy.reconciliationTab.stravaCheckingCta
										: adminCopy.reconciliationTab.stravaCheckCta}
								</span>
							</Button>
						)}
					</div>
				</td>
			</tr>

			{checkErr && (
				<tr className="bg-danger-bg/40">
					<td colSpan={7} className="px-4 py-3">
						<div
							role="alert"
							className="flex items-start gap-2 text-xs font-semibold text-danger-text"
						>
							<CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
							<span>{checkErr}</span>
						</div>
					</td>
				</tr>
			)}

			{checkRes && !checkErr && (
				<tr className="bg-subtle/50">
					<td colSpan={7} className="px-4 py-3">
						<StravaCheckBanner
							checkRes={checkRes}
							row={row}
							timezone={timezone}
							isFinalized={isFinalized}
							isResyncingThis={isResyncingThis}
							resyncDisabled={resyncDisabled}
							onResync={onResyncUser}
						/>
					</td>
				</tr>
			)}
		</Fragment>
	);
}

/**
 * Tab Đối soát km theo vận động viên (`T5.1`, `docs/07 §5`, `docs/21 T5.1`).
 */
export function ReconciliationTab({
	eventId,
	timezone,
	isFinalized = false,
}: ReconciliationTabProps) {
	const queryClient = useQueryClient();
	const [filterMode, setFilterMode] = useState<ReconciliationFilterMode>("all");
	const [drawerTarget, setDrawerTarget] = useState<{
		userId: number;
		displayName: string;
	} | null>(null);

	const [checkingKey, setCheckingKey] = useState<string | null>(null);
	const [resyncingKey, setResyncingKey] = useState<string | null>(null);
	const [checkResults, setCheckResults] = useState<
		Record<string, AdminStravaCheckResponse>
	>({});
	const [checkErrors, setCheckErrors] = useState<Record<string, string>>({});

	const reconciliationQuery = useQuery({
		queryKey: adminKeys.reconciliation(eventId),
		queryFn: () => fetchEventReconciliation(eventId),
	});

	const handleRunStravaCheck = async (userId: number) => {
		if (checkingKey !== null) return;
		const requestEventId = eventId;
		const stateKey = makeEventUserKey(requestEventId, userId);
		setCheckingKey(stateKey);
		setCheckErrors((prev) => {
			const next = { ...prev };
			delete next[stateKey];
			return next;
		});

		try {
			const result = await checkAdminUserStrava(requestEventId, userId);
			setCheckResults((prev) => ({ ...prev, [stateKey]: result }));
			await Promise.all([
				queryClient.invalidateQueries({
					queryKey: ["admin", "eventAudit", requestEventId],
				}),
				queryClient.invalidateQueries({
					queryKey: adminKeys.eventDetail(requestEventId),
				}),
			]);
		} catch (err) {
			setCheckErrors((prev) => ({
				...prev,
				[stateKey]: resolveAdminApiError(err),
			}));
		} finally {
			setCheckingKey((curr) => (curr === stateKey ? null : curr));
		}
	};

	const handleResyncUser = async (userId: number, displayName: string) => {
		if (resyncingKey !== null) return;
		const requestEventId = eventId;
		const stateKey = makeEventUserKey(requestEventId, userId);
		setResyncingKey(stateKey);
		try {
			await resyncAdminUser(userId, requestEventId);
			await Promise.all([
				queryClient.invalidateQueries({
					queryKey: ["admin", "eventAudit", requestEventId],
				}),
				queryClient.invalidateQueries({
					queryKey: adminKeys.reconciliation(requestEventId),
				}),
			]);
			notifyAdminToast(
				adminCopy.reconciliationTab.stravaCheck.resyncSuccessToast(displayName),
			);
		} catch (err) {
			notifyAdminToast(resolveAdminApiError(err), "error");
		} finally {
			setResyncingKey((curr) => (curr === stateKey ? null : curr));
		}
	};

	const openRowDrawer = (row: ReconciliationRow) => {
		setDrawerTarget({
			userId: row.user_id,
			displayName: row.display_name,
		});
	};

	if (reconciliationQuery.isPending) {
		return <Loading />;
	}

	if (reconciliationQuery.isError || !reconciliationQuery.data) {
		return <LoadError />;
	}

	const { summary, items } = reconciliationQuery.data;

	const filteredItems = items.filter((row) => {
		if (filterMode === "unexplained") {
			return row.unexplained;
		}
		if (filterMode === "discrepancy") {
			return (
				Math.abs(row.delta_km) > DISCREPANCY_TOLERANCE_KM ||
				row.breakdown.length > 0 ||
				row.unexplained
			);
		}
		return true;
	});

	return (
		<section className="space-y-4">
			<div className="flex flex-wrap items-start justify-between gap-3">
				<div>
					<h2 className="text-base font-extrabold text-ink">
						{adminCopy.reconciliationTab.heading}
					</h2>
					<p className="mt-1 max-w-3xl text-xs text-ink-muted">
						{adminCopy.reconciliationTab.description}
					</p>
				</div>

				<Button variant="outline" size="sm" asChild>
					<a href={getAdminEventReconciliationCsvUrl(eventId)} download>
						<Download aria-hidden />
						<span>{adminCopy.reconciliationTab.exportCsvCta}</span>
					</a>
				</Button>
			</div>

			<ReconciliationKpiStrip summary={summary} />

			<ReconciliationFilterBar
				filterMode={filterMode}
				summary={summary}
				onSelect={setFilterMode}
			/>

			{filteredItems.length === 0 ? (
				<div className="rounded-xl border border-dashed border-border bg-surface px-5 py-10 text-center">
					<h3 className="text-sm font-bold text-ink">
						{adminCopy.reconciliationTab.emptyHeading}
					</h3>
					<p className="mt-1.5 text-xs text-ink-muted">
						{adminCopy.reconciliationTab.emptyDescription}
					</p>
				</div>
			) : (
				<div className="overflow-x-auto rounded-xl border border-border bg-surface shadow-xs">
					<table
						aria-label={adminCopy.reconciliationTab.tableAriaLabel}
						className="w-full border-collapse text-left text-sm"
					>
						<thead>
							<tr className="border-b border-border bg-subtle text-xs font-bold text-ink-muted">
								<th className="px-4 py-3 whitespace-nowrap">
									{adminCopy.reconciliationTab.columns.athlete}
								</th>
								<th className="px-3 py-3 text-right whitespace-nowrap">
									{adminCopy.reconciliationTab.columns.stravaKm}
								</th>
								<th className="px-3 py-3 text-right whitespace-nowrap">
									{adminCopy.reconciliationTab.columns.validKm}
								</th>
								<th className="px-3 py-3 text-right whitespace-nowrap">
									{adminCopy.reconciliationTab.columns.pointsKm}
								</th>
								<th className="px-4 py-3 whitespace-nowrap">
									{adminCopy.reconciliationTab.columns.deltaKm}
								</th>
								<th className="px-4 py-3">
									{adminCopy.reconciliationTab.columns.breakdown}
								</th>
								<th className="px-4 py-3 text-right whitespace-nowrap">
									{adminCopy.reconciliationTab.columns.actions}
								</th>
							</tr>
						</thead>
						<tbody className="divide-y divide-border-subtle">
							{filteredItems.map((row) => {
								const rowKey = makeEventUserKey(eventId, row.user_id);
								return (
									<ReconciliationParticipantRow
										key={row.user_id}
										row={row}
										timezone={timezone}
										isFinalized={isFinalized}
										checkRes={checkResults[rowKey]}
										checkErr={checkErrors[rowKey]}
										isCheckingThis={checkingKey === rowKey}
										checkDisabled={checkingKey !== null}
										isResyncingThis={resyncingKey === rowKey}
										resyncDisabled={resyncingKey !== null}
										onOpenDrawer={openRowDrawer}
										onRunStravaCheck={(uid) => void handleRunStravaCheck(uid)}
										onResyncUser={(uid, name) =>
											void handleResyncUser(uid, name)
										}
									/>
								);
							})}
						</tbody>
					</table>
				</div>
			)}

			<RiskDrawer
				open={drawerTarget !== null}
				onOpenChange={(nextOpen) => {
					if (!nextOpen) setDrawerTarget(null);
				}}
				userId={drawerTarget?.userId ?? null}
				userDisplayName={drawerTarget?.displayName ?? ""}
				eventId={eventId}
				timezone={timezone}
				isEventFinalized={isFinalized}
			/>
		</section>
	);
}
