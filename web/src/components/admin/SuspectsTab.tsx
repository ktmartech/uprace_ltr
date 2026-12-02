import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Ban, CheckCheck, Eye, Sparkles } from "lucide-react";
import { useId, useState } from "react";
import { BlockUserDialog } from "@/components/admin/BlockUserDialog";
import { DecisionDialog } from "@/components/admin/DecisionDialog";
import { RiskDrawer } from "@/components/admin/RiskDrawer";
import { LoadError, Loading } from "@/components/Status";
import { Badge, StatusPill } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { adminCopy, notifyAdminToast } from "@/copy/admin";
import {
	adminKeys,
	fetchEventSuspects,
	reviewUserSuspicion,
	type SuspectRow,
	type SuspicionReviewStatus,
} from "@/lib/admin-api";
import { cn } from "@/lib/utils";

export interface SuspectsTabProps {
	eventId: number;
	timezone: string;
	isFinalized?: boolean;
}

/**
 * Tab Giám sát nghi vấn cấp vận động viên (`T4.7`, `T4.8`, `docs/10 §8.3`).
 */
export function SuspectsTab({
	eventId,
	timezone,
	isFinalized = false,
}: SuspectsTabProps) {
	const queryClient = useQueryClient();
	const levelFilterId = useId();
	const statusFilterId = useId();

	const [levelFilter, setLevelFilter] = useState<"" | "watch" | "suspect">("");
	const [statusFilter, setStatusFilter] = useState<"" | SuspicionReviewStatus>(
		"",
	);
	const [drawerTarget, setDrawerTarget] = useState<{
		userId: number;
		displayName: string;
	} | null>(null);
	const [blockTarget, setBlockTarget] = useState<{
		userId: number;
		displayName: string;
	} | null>(null);
	const [clearTarget, setClearTarget] = useState<SuspectRow | null>(null);

	const queryParams = {
		...(levelFilter ? { level: levelFilter } : {}),
		...(statusFilter ? { review_status: statusFilter } : {}),
	};

	const suspectsQuery = useQuery({
		queryKey: adminKeys.suspects(eventId, queryParams),
		queryFn: () => fetchEventSuspects(eventId, queryParams),
	});

	const handleConfirmClear = async (reason: string) => {
		if (!clearTarget) return;
		const patterns = clearTarget.top_reasons.map((r) => r.code);
		await reviewUserSuspicion(clearTarget.user_id, {
			event_id: eventId,
			status: "cleared",
			...(patterns.length > 0 ? { clear_patterns: patterns } : {}),
			note: reason,
		});

		await Promise.all([
			queryClient.invalidateQueries({
				queryKey: ["admin", "suspects", eventId],
			}),
			queryClient.invalidateQueries({
				queryKey: adminKeys.userRisk(clearTarget.user_id, eventId),
			}),
			queryClient.invalidateQueries({
				queryKey: adminKeys.eventDetail(eventId),
			}),
			queryClient.invalidateQueries({
				queryKey: adminKeys.events(),
			}),
			queryClient.invalidateQueries({
				queryKey: ["admin", "eventAudit", eventId],
			}),
		]);

		notifyAdminToast(
			adminCopy.suspectsTab.clearDialog.toast(clearTarget.display_name),
		);
	};

	return (
		<section className="space-y-4">
			<div className="flex flex-wrap items-end justify-between gap-3">
				<div>
					<h2 className="text-base font-extrabold text-ink">
						{adminCopy.suspectsTab.heading}
					</h2>
					<p className="mt-1 text-xs text-ink-muted">
						{adminCopy.suspectsTab.description}
					</p>
				</div>

				<div className="flex flex-wrap items-center gap-3">
					<div className="flex flex-col gap-1">
						<label
							htmlFor={levelFilterId}
							className="text-xs font-bold text-ink"
						>
							{adminCopy.suspectsTab.levelFilterLabel}
						</label>
						<select
							id={levelFilterId}
							value={levelFilter}
							onChange={(e) =>
								setLevelFilter(e.target.value as "" | "watch" | "suspect")
							}
							className="h-9 rounded-md border border-border bg-surface px-3 text-xs font-semibold text-ink"
						>
							<option value="">{adminCopy.suspectsTab.levelOptions.all}</option>
							<option value="suspect">
								{adminCopy.suspectsTab.levelOptions.suspect}
							</option>
							<option value="watch">
								{adminCopy.suspectsTab.levelOptions.watch}
							</option>
						</select>
					</div>

					<div className="flex flex-col gap-1">
						<label
							htmlFor={statusFilterId}
							className="text-xs font-bold text-ink"
						>
							{adminCopy.suspectsTab.statusFilterLabel}
						</label>
						<select
							id={statusFilterId}
							value={statusFilter}
							onChange={(e) =>
								setStatusFilter(e.target.value as "" | SuspicionReviewStatus)
							}
							className="h-9 rounded-md border border-border bg-surface px-3 text-xs font-semibold text-ink"
						>
							<option value="">
								{adminCopy.suspectsTab.statusOptions.all}
							</option>
							<option value="open">
								{adminCopy.suspectsTab.statusOptions.open}
							</option>
							<option value="cleared">
								{adminCopy.suspectsTab.statusOptions.cleared}
							</option>
							<option value="confirmed">
								{adminCopy.suspectsTab.statusOptions.confirmed}
							</option>
						</select>
					</div>
				</div>
			</div>

			{suspectsQuery.isPending ? (
				<Loading />
			) : suspectsQuery.isError ? (
				<LoadError />
			) : suspectsQuery.data.items.length === 0 ? (
				<div className="rounded-xl border border-dashed border-border bg-surface px-5 py-10 text-center">
					<h3 className="text-sm font-bold text-ink">
						{adminCopy.suspectsTab.emptyHeading}
					</h3>
					<p className="mt-1.5 text-xs text-ink-muted">
						{adminCopy.suspectsTab.emptyDescription}
					</p>
				</div>
			) : (
				<div className="overflow-x-auto rounded-xl border border-border bg-surface shadow-xs">
					<table className="w-full border-collapse text-left text-sm">
						<thead>
							<tr className="border-b border-border bg-subtle text-xs font-bold text-ink-muted">
								<th className="px-4 py-3 whitespace-nowrap">
									{adminCopy.suspectsTab.columns.athlete}
								</th>
								<th className="px-4 py-3 whitespace-nowrap">
									{adminCopy.suspectsTab.columns.score}
								</th>
								<th className="px-4 py-3">
									{adminCopy.suspectsTab.columns.reasons}
								</th>
								<th className="px-4 py-3 whitespace-nowrap">
									{adminCopy.suspectsTab.columns.status}
								</th>
								<th className="px-4 py-3 text-right whitespace-nowrap">
									{adminCopy.suspectsTab.columns.actions}
								</th>
							</tr>
						</thead>
						<tbody className="divide-y divide-border-subtle">
							{suspectsQuery.data.items.map((row) => (
								<tr key={row.user_id} className="hover:bg-subtle/60">
									<td className="px-4 py-3.5 align-top">
										<div className="flex flex-wrap items-center gap-1.5">
											<span className="font-bold text-ink">
												{row.display_name}
											</span>
											{row.is_new && (
												<Badge variant="blue">
													<Sparkles aria-hidden />
													<span>{adminCopy.suspectsTab.newBadge}</span>
												</Badge>
											)}
											{row.is_blocked && (
												<StatusPill status="blocked">
													{adminCopy.suspectsTab.blockedBadge}
												</StatusPill>
											)}
										</div>
										<div className="mt-0.5 text-xs text-ink-muted tabular-nums">
											{row.team_name ?? adminCopy.common.noTeam} ·{" "}
											{adminCopy.suspectsTab.activityCounts(
												row.review_count,
												row.rejected_count,
											)}
										</div>
									</td>

									<td className="min-w-44 px-4 py-3.5 align-top">
										<div className="flex items-center justify-between gap-2">
											<StatusPill
												status={
													row.level === "suspect"
														? "danger"
														: row.level === "watch"
															? "warn"
															: "ok"
												}
											>
												{adminCopy.suspectsTab.levelBadges[row.level]}
											</StatusPill>
											<span className="text-xs font-extrabold text-ink tabular-nums">
												{row.score} / 100
											</span>
										</div>
										<div className="mt-2 h-2 w-full overflow-hidden rounded-pill bg-muted">
											<div
												className={cn(
													"h-full rounded-pill transition-all duration-[var(--duration-normal)]",
													row.level === "suspect" ? "bg-danger" : "bg-warn",
												)}
												style={{
													width: `${Math.min(100, Math.max(0, row.score))}%`,
												}}
											/>
										</div>
									</td>

									<td className="max-w-sm px-4 py-3.5 align-top">
										<div className="flex flex-wrap gap-1.5">
											{row.top_reasons.length === 0 ? (
												<span className="text-xs text-ink-muted">
													{adminCopy.common.dash}
												</span>
											) : (
												row.top_reasons.map((r) => (
													<Badge
														key={`${r.code}:${r.activity_id ?? 0}`}
														variant="neutral"
														className="tabular-nums"
													>
														{r.code} (+{r.points})
													</Badge>
												))
											)}
										</div>
									</td>

									<td className="px-4 py-3.5 align-top">
										<Badge
											variant={
												row.review_status === "cleared"
													? "ok"
													: row.review_status === "confirmed"
														? "danger"
														: "warn"
											}
										>
											{
												adminCopy.suspectsTab.reviewStatusBadges[
													row.review_status
												]
											}
										</Badge>
										{row.admin_note && (
											<div className="mt-1 max-w-52 text-xs text-ink-muted">
												{adminCopy.suspectsTab.notePrefix} {row.admin_note}
											</div>
										)}
									</td>

									<td className="px-4 py-3.5 text-right align-top whitespace-nowrap">
										<div className="flex flex-wrap items-center justify-end gap-1.5">
											<Button
												variant="outline"
												size="sm"
												onClick={() =>
													setDrawerTarget({
														userId: row.user_id,
														displayName: row.display_name,
													})
												}
											>
												<Eye aria-hidden />
												<span>{adminCopy.suspectsTab.openRiskDrawerCta}</span>
											</Button>

											<Button
												variant="outline"
												size="sm"
												disabled={isFinalized}
												onClick={() => setClearTarget(row)}
											>
												<CheckCheck aria-hidden />
												<span>{adminCopy.suspectsTab.clearFlagsCta}</span>
											</Button>

											{!row.is_blocked && (
												<Button
													variant="danger"
													size="sm"
													disabled={isFinalized}
													onClick={() =>
														setBlockTarget({
															userId: row.user_id,
															displayName: row.display_name,
														})
													}
												>
													<Ban aria-hidden />
													<span>{adminCopy.suspectsTab.blockUserCta}</span>
												</Button>
											)}
										</div>
									</td>
								</tr>
							))}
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

			<BlockUserDialog
				open={blockTarget !== null}
				onOpenChange={(nextOpen) => {
					if (!nextOpen) setBlockTarget(null);
				}}
				userId={blockTarget?.userId ?? null}
				userDisplayName={blockTarget?.displayName ?? ""}
				eventId={eventId}
				timezone={timezone}
			/>

			<DecisionDialog
				open={clearTarget !== null}
				onOpenChange={(nextOpen) => {
					if (!nextOpen) setClearTarget(null);
				}}
				title={
					clearTarget
						? adminCopy.suspectsTab.clearDialog.title(clearTarget.display_name)
						: ""
				}
				objectSummary={
					clearTarget
						? `${clearTarget.display_name} · ${clearTarget.score}/100`
						: undefined
				}
				consequences={adminCopy.suspectsTab.clearDialog.consequences}
				presets={adminCopy.suspectsTab.clearDialog.presets}
				confirmLabel={adminCopy.suspectsTab.clearDialog.confirmLabel}
				onConfirm={handleConfirmClear}
			/>
		</section>
	);
}
