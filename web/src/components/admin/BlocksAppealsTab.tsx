import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
	CheckCircle2,
	LockOpen,
	ShieldAlert,
	Trash2,
	XCircle,
} from "lucide-react";
import { useId, useState } from "react";
import { DecisionDialog } from "@/components/admin/DecisionDialog";
import { formatDateTimeInTz } from "@/components/me/me-format";
import { LoadError, Loading } from "@/components/Status";
import { Badge, StatusPill } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { adminCopy, notifyAdminToast } from "@/copy/admin";
import { useMe } from "@/hooks/useMe";
import {
	type AdminAppealRow,
	type AdminBlockRow,
	adminKeys,
	deleteAdminUser,
	fetchAdminAppeals,
	fetchAdminBlocks,
	resolveAdminAppeal,
	unblockAdminBlock,
} from "@/lib/admin-api";

export interface BlocksAppealsTabProps {
	eventId: number;
	timezone: string;
	isFinalized?: boolean;
}

type PendingAppealAction = {
	appeal: AdminAppealRow;
	decision: "accepted" | "rejected";
};

/**
 * Tab Chặn & Kháng nghị (`T4.8`, `docs/10 §4, §8.3`, `BR-20`).
 */
export function BlocksAppealsTab({
	eventId,
	timezone,
	isFinalized = false,
}: BlocksAppealsTabProps) {
	const me = useMe();
	const currentAdminId = me.data?.id ?? null;
	const queryClient = useQueryClient();

	const appealFilterId = useId();
	const blockFilterId = useId();

	const [appealStatus, setAppealStatus] = useState<
		"open" | "accepted" | "rejected"
	>("open");
	const [blockStatus, setBlockStatus] = useState<
		"" | "active" | "lifted" | "expired"
	>("");

	const [pendingAppeal, setPendingAppeal] =
		useState<PendingAppealAction | null>(null);
	const [pendingUnblock, setPendingUnblock] = useState<AdminBlockRow | null>(
		null,
	);
	const [pendingDeleteUser, setPendingDeleteUser] = useState<{
		userId: number;
		displayName: string;
	} | null>(null);

	const appealsQuery = useQuery({
		queryKey: adminKeys.appeals({ event_id: eventId, status: appealStatus }),
		queryFn: () =>
			fetchAdminAppeals({ event_id: eventId, status: appealStatus }),
	});

	const blocksQuery = useQuery({
		queryKey: adminKeys.blocks({
			event_id: eventId,
			...(blockStatus ? { status: blockStatus } : {}),
		}),
		queryFn: () =>
			fetchAdminBlocks({
				event_id: eventId,
				...(blockStatus ? { status: blockStatus } : {}),
			}),
	});

	const invalidateModerationQueries = async () => {
		await Promise.all([
			queryClient.invalidateQueries({ queryKey: ["admin", "appeals"] }),
			queryClient.invalidateQueries({ queryKey: ["admin", "blocks"] }),
			queryClient.invalidateQueries({
				queryKey: ["admin", "suspects", eventId],
			}),
			queryClient.invalidateQueries({
				queryKey: adminKeys.eventDetail(eventId),
			}),
			queryClient.invalidateQueries({ queryKey: adminKeys.events() }),
			queryClient.invalidateQueries({
				queryKey: ["admin", "eventAudit", eventId],
			}),
		]);
	};

	const handleConfirmAppeal = async (reason: string) => {
		if (!pendingAppeal) return;
		const { appeal, decision } = pendingAppeal;
		await resolveAdminAppeal(appeal.id, {
			decision,
			note: reason,
		});
		await invalidateModerationQueries();
		notifyAdminToast(
			decision === "accepted"
				? adminCopy.blocksAppealsTab.dialogs.acceptAppealToast(
						appeal.user_display_name,
					)
				: adminCopy.blocksAppealsTab.dialogs.rejectAppealToast(
						appeal.user_display_name,
					),
		);
	};

	const handleConfirmUnblock = async (reason: string) => {
		if (!pendingUnblock) return;
		await unblockAdminBlock(pendingUnblock.id, { note: reason });
		await invalidateModerationQueries();
		notifyAdminToast(
			adminCopy.blocksAppealsTab.dialogs.unblockToast(
				pendingUnblock.user_display_name,
			),
		);
	};

	const handleConfirmDeleteUser = async (reason: string) => {
		if (!pendingDeleteUser) return;
		await deleteAdminUser(pendingDeleteUser.userId, {
			reason,
			event_id: eventId,
		});
		await invalidateModerationQueries();
		notifyAdminToast(
			adminCopy.blocksAppealsTab.dialogs.deleteUserToast(
				pendingDeleteUser.displayName,
			),
		);
	};

	return (
		<div className="space-y-8">
			{/* Phần 1: Đơn kháng nghị */}
			<section className="space-y-4">
				<div className="flex flex-wrap items-end justify-between gap-3">
					<div>
						<h2 className="text-base font-extrabold text-ink">
							{adminCopy.blocksAppealsTab.appealsHeading}
						</h2>
						<p className="mt-1 text-xs text-ink-muted">
							{adminCopy.blocksAppealsTab.appealsSubtitle}
						</p>
					</div>

					<div className="flex flex-col gap-1">
						<label
							htmlFor={appealFilterId}
							className="text-xs font-bold text-ink"
						>
							{adminCopy.blocksAppealsTab.appealStatusFilterLabel}
						</label>
						<select
							id={appealFilterId}
							value={appealStatus}
							onChange={(e) =>
								setAppealStatus(
									e.target.value as "open" | "accepted" | "rejected",
								)
							}
							className="h-9 rounded-md border border-border bg-surface px-3 text-xs font-semibold text-ink"
						>
							<option value="open">
								{adminCopy.blocksAppealsTab.appealStatusOptions.open}
							</option>
							<option value="accepted">
								{adminCopy.blocksAppealsTab.appealStatusOptions.accepted}
							</option>
							<option value="rejected">
								{adminCopy.blocksAppealsTab.appealStatusOptions.rejected}
							</option>
						</select>
					</div>
				</div>

				{appealsQuery.isPending ? (
					<Loading />
				) : appealsQuery.isError ? (
					<LoadError />
				) : appealsQuery.data.items.length === 0 ? (
					<div className="rounded-xl border border-dashed border-border bg-surface px-5 py-8 text-center text-xs text-ink-muted">
						{adminCopy.blocksAppealsTab.appealsEmpty}
					</div>
				) : (
					<div className="space-y-3">
						{appealsQuery.data.items.map((appeal) => {
							const isSameAdmin =
								currentAdminId !== null && appeal.blocked_by === currentAdminId;
							const codeLabel =
								adminCopy.blockUserDialog.reasonCodes[appeal.block_reason_code];

							return (
								<article
									key={appeal.id}
									className="rounded-xl border border-border bg-surface p-4 shadow-xs"
								>
									<div className="flex flex-wrap items-start justify-between gap-3">
										<div className="space-y-1">
											<div className="flex flex-wrap items-center gap-2">
												<span className="text-sm font-extrabold text-ink">
													{appeal.user_display_name}
												</span>
												<Badge
													variant={
														appeal.event_id === null ? "danger" : "neutral"
													}
												>
													{appeal.event_id === null
														? adminCopy.blocksAppealsTab.scopeGlobalBadge
														: adminCopy.blocksAppealsTab.scopeEventBadge}
												</Badge>
												<Badge
													variant={
														appeal.status === "open"
															? "warn"
															: appeal.status === "accepted"
																? "ok"
																: "danger"
													}
												>
													{
														adminCopy.blocksAppealsTab.appealStatusBadges[
															appeal.status
														]
													}
												</Badge>
											</div>
											<p className="text-xs text-ink-muted tabular-nums">
												{adminCopy.blocksAppealsTab.appealOriginalBlockInfo(
													appeal.blocked_by_name,
													codeLabel,
												)}{" "}
												· {formatDateTimeInTz(appeal.created_at, timezone)}
											</p>
										</div>

										{appeal.status === "open" && (
											<div className="flex flex-wrap items-center gap-2">
												<Button
													variant="outline"
													size="sm"
													disabled={isFinalized || isSameAdmin}
													title={
														isSameAdmin
															? adminCopy.blocksAppealsTab.sameAdminDisabledHint
															: undefined
													}
													onClick={() =>
														setPendingAppeal({
															appeal,
															decision: "accepted",
														})
													}
												>
													<CheckCircle2 aria-hidden className="text-ok-text" />
													<span>
														{adminCopy.blocksAppealsTab.acceptAppealCta}
													</span>
												</Button>
												<Button
													variant="danger"
													size="sm"
													disabled={isFinalized || isSameAdmin}
													title={
														isSameAdmin
															? adminCopy.blocksAppealsTab.sameAdminDisabledHint
															: undefined
													}
													onClick={() =>
														setPendingAppeal({
															appeal,
															decision: "rejected",
														})
													}
												>
													<XCircle aria-hidden />
													<span>
														{adminCopy.blocksAppealsTab.rejectAppealCta}
													</span>
												</Button>
											</div>
										)}
									</div>

									<div className="mt-3 rounded-lg border border-border-subtle bg-subtle p-3 text-sm text-ink">
										<div className="text-xs font-bold text-ink-muted">
											{adminCopy.blocksAppealsTab.appealAthleteMsgLabel}
										</div>
										<p className="mt-1 leading-relaxed">{appeal.message}</p>
									</div>

									<div className="mt-2.5 text-xs text-ink-2">
										<strong className="font-semibold text-ink">
											{adminCopy.blocksAppealsTab.appealInternalNotePrefix}
										</strong>{" "}
										{appeal.block_reason_internal}
									</div>

									{appeal.resolution_note && (
										<div className="mt-1.5 text-xs text-ink-2">
											<strong className="font-semibold text-ink">
												{adminCopy.blocksAppealsTab.appealResolutionPrefix}
											</strong>{" "}
											{appeal.resolution_note}
										</div>
									)}

									{appeal.status === "open" && isSameAdmin && (
										<p
											role="note"
											className="mt-3 flex items-start gap-2 rounded-md border border-warn-border bg-warn-bg p-2.5 text-xs font-medium text-warn-text"
										>
											<ShieldAlert
												aria-hidden
												className="mt-0.5 size-4 shrink-0"
											/>
											<span>
												{adminCopy.blocksAppealsTab.sameAdminDisabledHint}
											</span>
										</p>
									)}
								</article>
							);
						})}
					</div>
				)}
			</section>

			{/* Phần 2: Bảng danh sách lệnh chặn */}
			<section className="space-y-4">
				<div className="flex flex-wrap items-end justify-between gap-3">
					<h2 className="text-base font-extrabold text-ink">
						{adminCopy.blocksAppealsTab.blocksHeading}
					</h2>

					<div className="flex flex-col gap-1">
						<label
							htmlFor={blockFilterId}
							className="text-xs font-bold text-ink"
						>
							{adminCopy.blocksAppealsTab.blockStatusFilterLabel}
						</label>
						<select
							id={blockFilterId}
							value={blockStatus}
							onChange={(e) =>
								setBlockStatus(
									e.target.value as "" | "active" | "lifted" | "expired",
								)
							}
							className="h-9 rounded-md border border-border bg-surface px-3 text-xs font-semibold text-ink"
						>
							<option value="">
								{adminCopy.blocksAppealsTab.blockStatusOptions.all}
							</option>
							<option value="active">
								{adminCopy.blocksAppealsTab.blockStatusOptions.active}
							</option>
							<option value="lifted">
								{adminCopy.blocksAppealsTab.blockStatusOptions.lifted}
							</option>
							<option value="expired">
								{adminCopy.blocksAppealsTab.blockStatusOptions.expired}
							</option>
						</select>
					</div>
				</div>

				{blocksQuery.isPending ? (
					<Loading />
				) : blocksQuery.isError ? (
					<LoadError />
				) : blocksQuery.data.items.length === 0 ? (
					<div className="rounded-xl border border-dashed border-border bg-surface px-5 py-8 text-center text-xs text-ink-muted">
						{adminCopy.blocksAppealsTab.blocksEmpty}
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
										{adminCopy.suspectsTab.columns.status}
									</th>
									<th className="px-4 py-3">
										{adminCopy.auditTab.columns.reason}
									</th>
									<th className="px-4 py-3 text-right whitespace-nowrap">
										{adminCopy.suspectsTab.columns.actions}
									</th>
								</tr>
							</thead>
							<tbody className="divide-y divide-border-subtle">
								{blocksQuery.data.items.map((block) => (
									<tr key={block.id} className="hover:bg-subtle/60">
										<td className="px-4 py-3.5 align-top">
											<div className="font-bold text-ink">
												{block.user_display_name}
											</div>
											<div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-ink-muted tabular-nums">
												<Badge
													variant={
														block.event_id === null ? "danger" : "neutral"
													}
												>
													{block.event_id === null
														? adminCopy.blocksAppealsTab.scopeGlobalBadge
														: adminCopy.blocksAppealsTab.scopeEventBadge}
												</Badge>
												<span>
													{block.expires_at !== null
														? `${adminCopy.blocksAppealsTab.expiresAtPrefix} ${formatDateTimeInTz(block.expires_at, timezone)}`
														: adminCopy.blocksAppealsTab.permanentLabel}
												</span>
											</div>
										</td>

										<td className="px-4 py-3.5 align-top whitespace-nowrap">
											<StatusPill
												status={
													block.status === "active"
														? "blocked"
														: block.status === "lifted"
															? "ok"
															: "neutral"
												}
											>
												{
													adminCopy.blocksAppealsTab.blockStatusBadges[
														block.status
													]
												}
											</StatusPill>
											<div className="mt-1 text-xs text-ink-muted tabular-nums">
												{adminCopy.blocksAppealsTab.blockedByPrefix}{" "}
												{block.blocked_by_name ?? `#${block.blocked_by}`} ·{" "}
												{formatDateTimeInTz(block.blocked_at, timezone)}
											</div>
											{block.lifted_at !== null && (
												<div className="mt-0.5 text-xs text-ink-muted tabular-nums">
													{adminCopy.blocksAppealsTab.liftedByPrefix}{" "}
													{block.lifted_by_name ?? `#${block.lifted_by}`}
												</div>
											)}
										</td>

										<td className="max-w-md px-4 py-3.5 align-top">
											<div className="text-xs font-semibold text-ink">
												{
													adminCopy.blockUserDialog.reasonCodes[
														block.reason_code
													]
												}
											</div>
											<p className="mt-1 text-xs text-ink-2">
												{block.reason_internal}
											</p>
											{block.lift_note && (
												<p className="mt-1 text-xs text-ok-text">
													{block.lift_note}
												</p>
											)}
										</td>

										<td className="px-4 py-3.5 text-right align-top whitespace-nowrap">
											<div className="inline-flex flex-wrap justify-end gap-2">
												{block.status === "active" && (
													<Button
														variant="outline"
														size="sm"
														disabled={isFinalized}
														onClick={() => setPendingUnblock(block)}
													>
														<LockOpen aria-hidden />
														<span>{adminCopy.blocksAppealsTab.unblockCta}</span>
													</Button>
												)}
												{!block.user_display_name.startsWith(
													"VĐV đã rời #",
												) && (
													<Button
														variant="outline"
														size="sm"
														onClick={() =>
															setPendingDeleteUser({
																userId: block.user_id,
																displayName: block.user_display_name,
															})
														}
														className="border-danger-border text-danger-text hover:bg-danger-bg"
													>
														<Trash2 aria-hidden />
														<span>
															{adminCopy.blocksAppealsTab.deleteUserCta}
														</span>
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
			</section>

			<DecisionDialog
				open={pendingAppeal !== null}
				onOpenChange={(nextOpen) => {
					if (!nextOpen) setPendingAppeal(null);
				}}
				title={
					pendingAppeal?.decision === "accepted"
						? adminCopy.blocksAppealsTab.dialogs.acceptAppealTitle(
								pendingAppeal.appeal.user_display_name,
							)
						: adminCopy.blocksAppealsTab.dialogs.rejectAppealTitle(
								pendingAppeal?.appeal.user_display_name ?? "",
							)
				}
				objectSummary={pendingAppeal?.appeal.message}
				consequences={
					pendingAppeal?.decision === "accepted"
						? adminCopy.blocksAppealsTab.dialogs.acceptAppealConsequences
						: adminCopy.blocksAppealsTab.dialogs.rejectAppealConsequences
				}
				presets={
					pendingAppeal?.decision === "accepted"
						? adminCopy.blocksAppealsTab.dialogs.acceptAppealPresets
						: adminCopy.blocksAppealsTab.dialogs.rejectAppealPresets
				}
				confirmLabel={
					pendingAppeal?.decision === "accepted"
						? adminCopy.blocksAppealsTab.dialogs.acceptAppealConfirm
						: adminCopy.blocksAppealsTab.dialogs.rejectAppealConfirm
				}
				tone={pendingAppeal?.decision === "rejected" ? "danger" : "primary"}
				onConfirm={handleConfirmAppeal}
			/>

			<DecisionDialog
				open={pendingUnblock !== null}
				onOpenChange={(nextOpen) => {
					if (!nextOpen) setPendingUnblock(null);
				}}
				title={
					pendingUnblock
						? adminCopy.blocksAppealsTab.dialogs.unblockTitle(
								pendingUnblock.user_display_name,
							)
						: ""
				}
				objectSummary={pendingUnblock?.reason_internal}
				consequences={adminCopy.blocksAppealsTab.dialogs.unblockConsequences}
				presets={adminCopy.blocksAppealsTab.dialogs.unblockPresets}
				confirmLabel={adminCopy.blocksAppealsTab.dialogs.unblockConfirm}
				onConfirm={handleConfirmUnblock}
			/>

			<DecisionDialog
				open={pendingDeleteUser !== null}
				onOpenChange={(nextOpen) => {
					if (!nextOpen) setPendingDeleteUser(null);
				}}
				title={
					pendingDeleteUser
						? adminCopy.blocksAppealsTab.dialogs.deleteUserTitle(
								pendingDeleteUser.displayName,
							)
						: ""
				}
				consequences={adminCopy.blocksAppealsTab.dialogs.deleteUserConsequences}
				presets={adminCopy.blocksAppealsTab.dialogs.deleteUserPresets}
				confirmLabel={adminCopy.blocksAppealsTab.dialogs.deleteUserConfirm}
				tone="danger"
				onConfirm={handleConfirmDeleteUser}
			/>
		</div>
	);
}
