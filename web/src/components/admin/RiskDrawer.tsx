import { formatPaceMmSs } from "@shared/events";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
	Ban,
	CircleCheck,
	CircleX,
	ExternalLink,
	RefreshCw,
	ShieldAlert,
	Trash2,
	X,
} from "lucide-react";
import { useState } from "react";
import { BlockUserDialog } from "@/components/admin/BlockUserDialog";
import { DecisionDialog } from "@/components/admin/DecisionDialog";
import {
	formatDateInTz,
	formatDateTimeInTz,
	formatKm,
} from "@/components/me/me-format";
import { LoadError, Loading } from "@/components/Status";
import { Badge, StatusPill } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
	Dialog,
	DialogClose,
	DialogContent,
	DialogDescription,
	DialogTitle,
} from "@/components/ui/dialog";
import {
	adminCopy,
	notifyAdminToast,
	resolveAdminApiError,
} from "@/copy/admin";
import {
	adminKeys,
	deleteAdminUser,
	fetchUserRisk,
	overrideAdminActivity,
	resyncAdminUser,
	type UserRiskResponse,
} from "@/lib/admin-api";

export interface RiskDrawerProps {
	open: boolean;
	onOpenChange: (open: boolean) => void;
	userId: number | null;
	userDisplayName: string;
	eventId: number;
	timezone: string;
	isEventFinalized?: boolean;
}

type PendingOverrideAction = {
	activityId: number;
	status: "valid" | "rejected";
	summary: string;
};

/**
 * Ngăn kéo chi tiết hồ sơ rủi ro của một vận động viên (`docs/10 §8.3`, T4.8 / T4.14).
 */
export function RiskDrawer({
	open,
	onOpenChange,
	userId,
	userDisplayName,
	eventId,
	timezone,
	isEventFinalized = false,
}: RiskDrawerProps) {
	const queryClient = useQueryClient();
	const [blockDialogOpen, setBlockDialogOpen] = useState(false);
	const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
	const [pendingOverride, setPendingOverride] =
		useState<PendingOverrideAction | null>(null);

	const riskQuery = useQuery({
		queryKey: adminKeys.userRisk(userId ?? 0, eventId),
		queryFn: () => fetchUserRisk(userId ?? 0, eventId),
		enabled: open && userId !== null && userId > 0,
	});

	const resyncMutation = useMutation({
		mutationFn: async () => {
			if (userId === null) return;
			await resyncAdminUser(userId, eventId);
		},
		onSuccess: async () => {
			await queryClient.invalidateQueries({
				queryKey: adminKeys.eventAudit(eventId),
			});
			notifyAdminToast(adminCopy.riskDrawer.resyncSuccessToast);
		},
		onError: (err) => {
			notifyAdminToast(resolveAdminApiError(err), "error");
		},
	});

	const data: UserRiskResponse | undefined = riskQuery.data;
	const effectiveName = data?.user.display_name ?? userDisplayName;
	const clearedEntries = data
		? Object.entries(data.suspicion.cleared_patterns)
		: [];

	const handleConfirmOverride = async (reason: string) => {
		if (!pendingOverride) return;
		await overrideAdminActivity(eventId, pendingOverride.activityId, {
			status: pendingOverride.status,
			reason,
		});
		await Promise.all([
			queryClient.invalidateQueries({
				queryKey: adminKeys.userRisk(userId ?? 0, eventId),
			}),
			queryClient.invalidateQueries({
				queryKey: adminKeys.suspects(eventId),
			}),
			queryClient.invalidateQueries({
				queryKey: adminKeys.reviewQueue(eventId),
			}),
			queryClient.invalidateQueries({
				queryKey: adminKeys.eventDetail(eventId),
			}),
		]);
		notifyAdminToast(
			pendingOverride.status === "valid"
				? adminCopy.reviewTab.dialogs.approveToast(pendingOverride.activityId)
				: adminCopy.reviewTab.dialogs.rejectToast(pendingOverride.activityId),
		);
	};

	const handleConfirmDeleteUser = async (reason: string) => {
		if (userId === null) return;
		await deleteAdminUser(userId, { reason, event_id: eventId });
		await Promise.all([
			queryClient.invalidateQueries({
				queryKey: adminKeys.userRisk(userId, eventId),
			}),
			queryClient.invalidateQueries({
				queryKey: ["admin", "suspects", eventId],
			}),
			queryClient.invalidateQueries({
				queryKey: ["admin", "reviewQueue", eventId],
			}),
			queryClient.invalidateQueries({
				queryKey: ["admin", "reconciliation", eventId],
			}),
			queryClient.invalidateQueries({
				queryKey: ["admin", "blocks"],
			}),
			queryClient.invalidateQueries({
				queryKey: ["admin", "appeals"],
			}),
			queryClient.invalidateQueries({
				queryKey: adminKeys.eventDetail(eventId),
			}),
			queryClient.invalidateQueries({
				queryKey: ["admin", "eventAudit", eventId],
			}),
		]);
		notifyAdminToast(
			adminCopy.blocksAppealsTab.dialogs.deleteUserToast(effectiveName),
		);
		onOpenChange(false);
	};

	return (
		<>
			<Dialog open={open} onOpenChange={onOpenChange}>
				<DialogContent className="left-auto right-0 top-0 h-dvh max-h-dvh w-[min(96vw,44rem)] translate-x-0 translate-y-0 rounded-none rounded-l-xl p-5 sm:p-6">
					<div className="flex items-start justify-between gap-3 border-b border-border pb-4">
						<div>
							<DialogTitle className="text-lg font-extrabold text-ink">
								{adminCopy.riskDrawer.title(effectiveName)}
							</DialogTitle>
							<DialogDescription className="mt-1">
								{adminCopy.riskDrawer.description}
							</DialogDescription>
						</div>
						<DialogClose asChild>
							<Button
								variant="ghost"
								size="sm"
								aria-label={adminCopy.common.close}
							>
								<X aria-hidden />
							</Button>
						</DialogClose>
					</div>

					{riskQuery.isPending ? (
						<div className="py-8">
							<Loading />
						</div>
					) : riskQuery.isError || !data ? (
						<div className="py-6">
							<LoadError />
						</div>
					) : (
						<div className="mt-4 flex flex-col gap-5">
							{/* Tóm tắt vận động viên & hành động nhanh */}
							<div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-subtle p-4">
								<div className="space-y-1">
									<div className="flex flex-wrap items-center gap-2">
										<span className="text-base font-bold text-ink">
											{data.user.display_name}
										</span>
										<Badge variant="neutral">
											{data.user.team_name ?? adminCopy.common.noTeam}
										</Badge>
										{data.user.is_blocked && (
											<StatusPill status="blocked">
												{adminCopy.suspectsTab.blockedBadge}
											</StatusPill>
										)}
										{data.user.is_deleted && (
											<Badge variant="neutral">
												{adminCopy.riskDrawer.deletedBadge}
											</Badge>
										)}
									</div>
									<div className="text-xs font-medium text-ink-2 tabular-nums">
										{adminCopy.riskDrawer.summaryKm(
											formatKm(data.user.points_km),
											formatKm(data.user.total_km),
										)}
									</div>
								</div>

								<div className="flex flex-wrap items-center gap-2">
									<Button
										variant="outline"
										size="sm"
										disabled={isEventFinalized || resyncMutation.isPending}
										onClick={() => resyncMutation.mutate()}
									>
										<RefreshCw aria-hidden />
										<span>
											{resyncMutation.isPending
												? adminCopy.riskDrawer.resyncingCta
												: adminCopy.riskDrawer.resyncCta}
										</span>
									</Button>
									{!data.user.is_blocked && !isEventFinalized && (
										<Button
											variant="danger"
											size="sm"
											onClick={() => setBlockDialogOpen(true)}
										>
											<Ban aria-hidden />
											<span>{adminCopy.riskDrawer.blockCta}</span>
										</Button>
									)}
									{data.user.role !== "admin" && !data.user.is_deleted && (
										<Button
											variant="outline"
											size="sm"
											onClick={() => setDeleteDialogOpen(true)}
											className="border-danger-border text-danger-text hover:bg-danger-bg"
										>
											<Trash2 aria-hidden />
											<span>{adminCopy.riskDrawer.deleteUserCta}</span>
										</Button>
									)}
								</div>
							</div>

							{/* Điểm nghi vấn & các pattern đã miễn */}
							<div className="rounded-lg border border-border bg-surface p-4">
								<div className="flex flex-wrap items-center justify-between gap-2">
									<div className="flex items-center gap-2">
										<StatusPill
											status={
												data.suspicion.level === "suspect"
													? "danger"
													: data.suspicion.level === "watch"
														? "warn"
														: "ok"
											}
										>
											{adminCopy.suspectsTab.levelBadges[data.suspicion.level]}
										</StatusPill>
										<Badge variant="neutral">
											{
												adminCopy.suspectsTab.reviewStatusBadges[
													data.suspicion.review_status
												]
											}
										</Badge>
									</div>
									<span className="text-sm font-extrabold text-ink tabular-nums">
										{data.suspicion.score} / 100
									</span>
								</div>

								{data.suspicion.reasons.length > 0 && (
									<div className="mt-3 flex flex-wrap gap-1.5">
										{data.suspicion.reasons.map((r) => (
											<Badge
												key={`${r.code}:${r.activity_id ?? 0}`}
												variant="warn"
												className="tabular-nums"
											>
												<ShieldAlert aria-hidden />
												<span>
													{r.code} (+{r.points})
												</span>
											</Badge>
										))}
									</div>
								)}

								{data.suspicion.admin_note && (
									<p className="mt-2.5 text-xs text-ink-2">
										<strong className="font-semibold text-ink">
											{adminCopy.suspectsTab.notePrefix}
										</strong>{" "}
										{data.suspicion.admin_note}
									</p>
								)}

								{clearedEntries.length > 0 && (
									<div className="mt-3 border-t border-border-subtle pt-2.5">
										<div className="text-xs font-semibold text-ink-muted">
											{adminCopy.riskDrawer.clearedPatternsHeading}
										</div>
										<div className="mt-1.5 flex flex-wrap gap-1.5">
											{clearedEntries.map(([code, untilEpoch]) => (
												<Badge key={code} variant="ok" className="tabular-nums">
													{adminCopy.riskDrawer.clearedUntil(
														code,
														formatDateInTz(untilEpoch, timezone),
													)}
												</Badge>
											))}
										</div>
									</div>
								)}
							</div>

							{/* Lịch sử đổi thuộc tính */}
							<div className="rounded-lg border border-border bg-surface p-4">
								<h3 className="text-sm font-bold text-ink">
									{adminCopy.riskDrawer.changesHeading}
								</h3>
								{data.changes.length === 0 ? (
									<p className="mt-1.5 text-xs text-ink-muted">
										{adminCopy.riskDrawer.changesEmpty}
									</p>
								) : (
									<ul className="mt-2 space-y-1.5 text-xs text-ink-2">
										{data.changes.map((chg) => (
											<li
												key={chg.id}
												className="flex flex-wrap items-center justify-between gap-2 rounded-sm bg-subtle px-2.5 py-1.5"
											>
												<span>
													{adminCopy.riskDrawer.changeRow(
														chg.activity_id,
														chg.field,
														chg.old_value,
														chg.new_value,
													)}
												</span>
												<span className="text-ink-muted tabular-nums">
													{formatDateTimeInTz(chg.changed_at, timezone)}
												</span>
											</li>
										))}
									</ul>
								)}
							</div>

							{/* Dòng thời gian hoạt động */}
							<div className="space-y-3">
								<h3 className="text-sm font-bold text-ink">
									{adminCopy.riskDrawer.timelineHeading}
								</h3>
								{data.activities.length === 0 ? (
									<p className="rounded-md border border-dashed border-border p-4 text-center text-xs text-ink-muted">
										{adminCopy.riskDrawer.timelineEmpty}
									</p>
								) : (
									<div className="space-y-2.5">
										{data.activities.map((act) => {
											const paceText =
												act.pace_s_per_km !== null
													? `${formatPaceMmSs(act.pace_s_per_km)}/km`
													: adminCopy.common.dash;
											return (
												<article
													key={act.activity_id}
													className="rounded-lg border border-border bg-surface p-3.5"
												>
													<div className="flex flex-wrap items-start justify-between gap-2">
														<div>
															<div className="flex flex-wrap items-center gap-1.5">
																<span className="text-sm font-bold text-ink tabular-nums">
																	#{act.activity_id}
																</span>
																<Badge variant="neutral">
																	{act.sport_type}
																</Badge>
																<Badge
																	variant={
																		act.final_status === "valid"
																			? "ok"
																			: act.final_status === "review"
																				? "warn"
																				: "danger"
																	}
																>
																	{
																		adminCopy.riskDrawer.statusBadges[
																			act.final_status
																		]
																	}
																</Badge>
																{act.risk_score > 0 && (
																	<Badge
																		variant={
																			act.risk_score >= 50 ? "danger" : "warn"
																		}
																		className="tabular-nums"
																	>
																		{adminCopy.reviewTab.riskScoreBadge(
																			act.risk_score,
																		)}
																	</Badge>
																)}
															</div>
															<div className="mt-1 text-xs font-medium text-ink-2 tabular-nums">
																{formatDateTimeInTz(act.start_at, timezone)} ·{" "}
																{formatKm(act.distance_km)} km · {paceText} ·{" "}
																{act.device_name ??
																	adminCopy.reviewTab.unknownDevice}
															</div>
														</div>

														<a
															href={act.strava_url}
															target="_blank"
															rel="noopener noreferrer"
															className="inline-flex h-8 items-center gap-1 rounded-sm border border-strava/30 bg-strava/10 px-2.5 text-xs font-bold text-strava hover:bg-strava/15"
														>
															<span>{adminCopy.common.viewOnStrava}</span>
															<ExternalLink
																aria-hidden
																className="size-3.5 shrink-0"
															/>
														</a>
													</div>

													<div className="mt-2 text-xs text-ink-muted tabular-nums">
														{adminCopy.riskDrawer.hashLabels.hrCadence(
															act.avg_hr,
															act.max_hr,
															act.avg_cadence,
														)}
														{act.polyline_hash && (
															<span>
																{" · "}
																{adminCopy.riskDrawer.hashLabels.polyline}{" "}
																{act.polyline_hash.slice(0, 10)}
															</span>
														)}
														{act.stream_hash && (
															<span>
																{" · "}
																{adminCopy.riskDrawer.hashLabels.stream}{" "}
																{act.stream_hash.slice(0, 10)}
															</span>
														)}
													</div>

													{act.metrics &&
														Object.keys(act.metrics).length > 0 && (
															<div className="mt-1.5 flex flex-wrap gap-1.5 text-xs text-ink-muted tabular-nums">
																{Object.entries(act.metrics).map(([k, v]) => (
																	<span
																		key={k}
																		className="rounded-xs bg-muted px-1.5 py-0.5"
																	>
																		{k}: {String(v)}
																	</span>
																))}
															</div>
														)}

													{act.reasons.length > 0 && (
														<div className="mt-2 flex flex-wrap gap-1">
															{act.reasons.map((r) => (
																<Badge
																	key={`${r.code}:${r.label}`}
																	variant={
																		r.kind === "reject"
																			? "danger"
																			: r.kind === "review"
																				? "warn"
																				: "neutral"
																	}
																>
																	{r.code}: {r.label}
																</Badge>
															))}
														</div>
													)}

													{!isEventFinalized && (
														<div className="mt-3 flex flex-wrap justify-end gap-2 border-t border-border-subtle pt-2.5">
															<Button
																variant="outline"
																size="sm"
																onClick={() =>
																	setPendingOverride({
																		activityId: act.activity_id,
																		status: "valid",
																		summary: `${effectiveName} · #${act.activity_id} · ${formatKm(act.distance_km)} km · ${paceText}`,
																	})
																}
															>
																<CircleCheck
																	aria-hidden
																	className="text-ok-text"
																/>
																<span>{adminCopy.reviewTab.approveCta}</span>
															</Button>
															<Button
																variant="outline"
																size="sm"
																onClick={() =>
																	setPendingOverride({
																		activityId: act.activity_id,
																		status: "rejected",
																		summary: `${effectiveName} · #${act.activity_id} · ${formatKm(act.distance_km)} km · ${paceText}`,
																	})
																}
															>
																<CircleX
																	aria-hidden
																	className="text-danger-text"
																/>
																<span>{adminCopy.reviewTab.rejectCta}</span>
															</Button>
														</div>
													)}
												</article>
											);
										})}
									</div>
								)}
							</div>
						</div>
					)}
				</DialogContent>
			</Dialog>

			<BlockUserDialog
				open={blockDialogOpen}
				onOpenChange={setBlockDialogOpen}
				userId={userId}
				userDisplayName={effectiveName}
				eventId={eventId}
				timezone={timezone}
			/>

			<DecisionDialog
				open={pendingOverride !== null}
				onOpenChange={(nextOpen) => {
					if (!nextOpen) setPendingOverride(null);
				}}
				title={
					pendingOverride?.status === "valid"
						? adminCopy.reviewTab.dialogs.approveTitle(
								pendingOverride.activityId,
							)
						: adminCopy.reviewTab.dialogs.rejectTitle(
								pendingOverride?.activityId ?? 0,
							)
				}
				objectSummary={pendingOverride?.summary}
				consequences={
					pendingOverride?.status === "valid"
						? adminCopy.reviewTab.dialogs.approveConsequences
						: adminCopy.reviewTab.dialogs.rejectConsequences
				}
				presets={
					pendingOverride?.status === "valid"
						? adminCopy.reviewTab.dialogs.approvePresets
						: adminCopy.reviewTab.dialogs.rejectPresets
				}
				confirmLabel={
					pendingOverride?.status === "valid"
						? adminCopy.reviewTab.approveCta
						: adminCopy.reviewTab.rejectCta
				}
				tone={pendingOverride?.status === "rejected" ? "danger" : "primary"}
				onConfirm={handleConfirmOverride}
			/>

			<DecisionDialog
				open={deleteDialogOpen}
				onOpenChange={setDeleteDialogOpen}
				title={adminCopy.blocksAppealsTab.dialogs.deleteUserTitle(
					effectiveName,
				)}
				consequences={adminCopy.blocksAppealsTab.dialogs.deleteUserConsequences}
				presets={adminCopy.blocksAppealsTab.dialogs.deleteUserPresets}
				confirmLabel={adminCopy.blocksAppealsTab.dialogs.deleteUserConfirm}
				tone="danger"
				onConfirm={handleConfirmDeleteUser}
			/>
		</>
	);
}
