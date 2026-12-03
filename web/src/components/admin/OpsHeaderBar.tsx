import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
	ChevronDown,
	CircleCheck,
	Download,
	Lock,
	LockOpen,
	RefreshCw,
	TriangleAlert,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { DecisionDialog } from "@/components/admin/DecisionDialog";
import { formatKm } from "@/components/me/me-format";
import { Button, buttonVariants } from "@/components/ui/button";
import { adminCopy, notifyAdminToast } from "@/copy/admin";
import {
	type AdminEventDetail,
	adminKeys,
	fetchAdminHealth,
	finalizeAdminEvent,
	getAdminEventExportCsvUrl,
	reevaluateAdminEvent,
	unfinalizeAdminEvent,
} from "@/lib/admin-api";
import { cn } from "@/lib/utils";

export interface OpsHeaderBarProps {
	event: AdminEventDetail;
}

type OpsActionKind = "reevaluate" | "finalize" | "unfinalize";

/**
 * Thanh hành động vận hành đầu trang sự kiện đã công bố + dải sức khoẻ hệ thống (`docs/12 §0`, `docs/20 T4.14`).
 */
export function OpsHeaderBar({ event }: OpsHeaderBarProps) {
	const queryClient = useQueryClient();
	const [activeDialog, setActiveDialog] = useState<OpsActionKind | null>(null);
	const [csvMenuOpen, setCsvMenuOpen] = useState(false);
	const csvMenuRef = useRef<HTMLDivElement | null>(null);

	useEffect(() => {
		if (!csvMenuOpen) return;
		const handlePointerDown = (e: MouseEvent) => {
			if (
				csvMenuRef.current &&
				e.target instanceof Node &&
				!csvMenuRef.current.contains(e.target)
			) {
				setCsvMenuOpen(false);
			}
		};
		const handleKeyDown = (e: KeyboardEvent) => {
			if (e.key === "Escape") {
				setCsvMenuOpen(false);
			}
		};
		document.addEventListener("mousedown", handlePointerDown);
		document.addEventListener("keydown", handleKeyDown);
		return () => {
			document.removeEventListener("mousedown", handlePointerDown);
			document.removeEventListener("keydown", handleKeyDown);
		};
	}, [csvMenuOpen]);

	const healthQuery = useQuery({
		queryKey: adminKeys.health(),
		queryFn: fetchAdminHealth,
		retry: false,
	});

	const health = healthQuery.data;
	const staleCrons = health ? health.crons.filter((c) => c.stale) : [];
	const canFinalize =
		event.status === "awaiting_finalize" || event.status === "grace";
	const isFinalized = event.status === "finalized";

	const finalizeWarningBanner = (() => {
		const warnings: string[] = [];
		if (event.status === "grace") {
			warnings.push(adminCopy.opsHeader.dialogs.finalizeGraceWarning);
		}
		if (event.counts.appeals > 0) {
			warnings.push(
				adminCopy.opsHeader.dialogs.finalizeAppealsWarning(
					event.counts.appeals,
				),
			);
		}
		return warnings.length > 0 ? warnings.join(" ") : null;
	})();

	const invalidateAfterOps = async () => {
		await Promise.all([
			queryClient.invalidateQueries({
				queryKey: adminKeys.eventDetail(event.id),
			}),
			queryClient.invalidateQueries({ queryKey: adminKeys.events() }),
			queryClient.invalidateQueries({
				queryKey: adminKeys.eventAudit(event.id),
			}),
			queryClient.invalidateQueries({ queryKey: adminKeys.health() }),
		]);
	};

	const handleConfirmDialog = async (reason: string) => {
		if (activeDialog === "reevaluate") {
			const res = await reevaluateAdminEvent(event.id, reason);
			await invalidateAfterOps();
			notifyAdminToast(
				adminCopy.opsHeader.dialogs.reevaluateToast(res.evaluated_count),
			);
			return;
		}
		if (activeDialog === "finalize") {
			await finalizeAdminEvent(event.id, reason);
			await invalidateAfterOps();
			notifyAdminToast(adminCopy.opsHeader.dialogs.finalizeToast);
			return;
		}
		if (activeDialog === "unfinalize") {
			await unfinalizeAdminEvent(event.id, reason);
			await invalidateAfterOps();
			notifyAdminToast(adminCopy.opsHeader.dialogs.unfinalizeToast);
		}
	};

	return (
		<section
			aria-label={adminCopy.opsHeader.healthAriaLabel}
			className="mt-4 space-y-3"
		>
			{/* Các nút điều hành giải */}
			<div className="flex flex-wrap items-center justify-end gap-2">
				<Button
					variant="outline"
					size="sm"
					disabled={isFinalized}
					onClick={() => setActiveDialog("reevaluate")}
				>
					<RefreshCw aria-hidden />
					<span>{adminCopy.opsHeader.reevaluateCta}</span>
				</Button>

				<div ref={csvMenuRef} className="relative inline-flex items-center">
					<a
						href={getAdminEventExportCsvUrl(event.id, "actual")}
						download
						className={cn(
							buttonVariants({ variant: "outline", size: "sm" }),
							"rounded-r-none border-r-0",
						)}
					>
						<Download aria-hidden />
						<span>{adminCopy.opsHeader.exportCsvCta}</span>
					</a>
					<button
						type="button"
						aria-haspopup="menu"
						aria-expanded={csvMenuOpen}
						aria-label={adminCopy.opsHeader.exportCsvOptionsAriaLabel}
						onClick={() => setCsvMenuOpen((v) => !v)}
						className={cn(
							buttonVariants({ variant: "outline", size: "sm" }),
							"rounded-l-none px-2",
						)}
					>
						<ChevronDown aria-hidden className="size-3.5" />
					</button>

					{csvMenuOpen && (
						<div
							role="menu"
							className="absolute top-[calc(100%+6px)] right-0 z-30 w-68 rounded-lg border border-border bg-surface p-1.5 shadow-md"
						>
							<a
								role="menuitem"
								href={getAdminEventExportCsvUrl(event.id, "actual")}
								download
								onClick={() => setCsvMenuOpen(false)}
								className="block rounded-md px-3 py-2 text-left transition-colors hover:bg-subtle"
							>
								<div className="text-xs font-bold text-ink">
									{adminCopy.opsHeader.exportActualLabel}
								</div>
								<div className="mt-0.5 text-[11px] text-ink-muted">
									{adminCopy.opsHeader.exportActualHint}
								</div>
							</a>
							<a
								role="menuitem"
								href={getAdminEventExportCsvUrl(event.id, "points")}
								download
								onClick={() => setCsvMenuOpen(false)}
								className="block rounded-md px-3 py-2 text-left transition-colors hover:bg-subtle"
							>
								<div className="text-xs font-bold text-ink">
									{adminCopy.opsHeader.exportPointsLabel}
								</div>
								<div className="mt-0.5 text-[11px] text-ink-muted">
									{adminCopy.opsHeader.exportPointsHint}
								</div>
							</a>
						</div>
					)}
				</div>

				{canFinalize && (
					<Button
						variant="primary"
						size="sm"
						onClick={() => setActiveDialog("finalize")}
					>
						<Lock aria-hidden />
						<span>{adminCopy.opsHeader.finalizeCta}</span>
					</Button>
				)}

				{isFinalized && (
					<Button
						variant="danger"
						size="sm"
						onClick={() => setActiveDialog("unfinalize")}
					>
						<LockOpen aria-hidden />
						<span>{adminCopy.opsHeader.unfinalizeCta}</span>
					</Button>
				)}
			</div>

			{/* Dải chỉ số vận hành sự kiện & sức khoẻ hệ thống */}
			<div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
				<div className="rounded-lg border border-border bg-surface p-3.5 shadow-xs">
					<div className="text-xs font-medium text-ink-muted">
						{adminCopy.opsHeader.eventOpsLabel}
					</div>
					<div className="mt-1.5 text-sm font-extrabold text-ink tabular-nums">
						{adminCopy.opsHeader.eventOpsValue(
							event.counts.review,
							event.counts.suspects,
							event.counts.appeals,
						)}
					</div>
					<div className="mt-1 text-xs text-ink-muted tabular-nums">
						{adminCopy.opsHeader.eventOpsSub(
							event.participant_count,
							formatKm(event.total_km),
						)}
					</div>
				</div>

				<div className="rounded-lg border border-border bg-surface p-3.5 shadow-xs">
					<div className="text-xs font-medium text-ink-muted">
						{adminCopy.opsHeader.webhookLabel}
					</div>
					<div
						className={cn(
							"mt-1.5 text-sm font-extrabold tabular-nums",
							health && health.webhooks.failed > 0
								? "text-danger-text"
								: "text-ink",
						)}
					>
						{health
							? adminCopy.opsHeader.webhookValue(
									health.webhooks.pending,
									health.webhooks.failed,
								)
							: adminCopy.common.dash}
					</div>
					<div className="mt-1 text-xs text-ink-muted">
						{health && health.webhooks.failed > 0
							? adminCopy.opsHeader.webhookWarnSub
							: adminCopy.opsHeader.webhookOkSub}
					</div>
				</div>

				<div className="rounded-lg border border-border bg-surface p-3.5 shadow-xs">
					<div className="text-xs font-medium text-ink-muted">
						{adminCopy.opsHeader.quotaLabel}
					</div>
					<div className="mt-1.5 text-sm font-extrabold text-ink tabular-nums">
						{health?.strava_rate_limit
							? adminCopy.opsHeader.quotaValue(
									health.strava_rate_limit.usage_15m,
									health.strava_rate_limit.limit_15m,
									health.strava_rate_limit.usage_daily,
									health.strava_rate_limit.limit_daily,
								)
							: adminCopy.opsHeader.quotaEmpty}
					</div>
					<div className="mt-1 text-xs text-ink-muted">
						{adminCopy.opsHeader.quotaSub}
					</div>
				</div>

				<div className="rounded-lg border border-border bg-surface p-3.5 shadow-xs">
					<div className="text-xs font-medium text-ink-muted">
						{adminCopy.opsHeader.cronLabel}
					</div>
					<div
						className={cn(
							"mt-1.5 flex items-center gap-1.5 text-sm font-extrabold tabular-nums",
							staleCrons.length > 0 ? "text-warn-text" : "text-ok-text",
						)}
					>
						{staleCrons.length > 0 ? (
							<>
								<TriangleAlert aria-hidden className="size-4 shrink-0" />
								<span>{adminCopy.opsHeader.cronStale(staleCrons.length)}</span>
							</>
						) : (
							<>
								<CircleCheck aria-hidden className="size-4 shrink-0" />
								<span>{adminCopy.opsHeader.cronOk}</span>
							</>
						)}
					</div>
					<div className="mt-1 text-xs text-ink-muted tabular-nums">
						{adminCopy.opsHeader.cronSub(health?.reauth_required_users ?? 0)}
					</div>
				</div>
			</div>

			<DecisionDialog
				open={activeDialog !== null}
				onOpenChange={(nextOpen) => {
					if (!nextOpen) setActiveDialog(null);
				}}
				title={
					activeDialog === "finalize"
						? adminCopy.opsHeader.dialogs.finalizeTitle(event.name)
						: activeDialog === "unfinalize"
							? adminCopy.opsHeader.dialogs.unfinalizeTitle(event.name)
							: adminCopy.opsHeader.dialogs.reevaluateTitle(event.name)
				}
				objectSummary={`${event.name} (${event.slug})`}
				consequences={
					activeDialog === "finalize"
						? adminCopy.opsHeader.dialogs.finalizeConsequences
						: activeDialog === "unfinalize"
							? adminCopy.opsHeader.dialogs.unfinalizeConsequences
							: adminCopy.opsHeader.dialogs.reevaluateConsequences
				}
				presets={
					activeDialog === "finalize"
						? adminCopy.opsHeader.dialogs.finalizePresets
						: activeDialog === "unfinalize"
							? adminCopy.opsHeader.dialogs.unfinalizePresets
							: adminCopy.opsHeader.dialogs.reevaluatePresets
				}
				confirmLabel={
					activeDialog === "finalize"
						? adminCopy.opsHeader.dialogs.finalizeConfirm
						: activeDialog === "unfinalize"
							? adminCopy.opsHeader.dialogs.unfinalizeConfirm
							: adminCopy.opsHeader.dialogs.reevaluateConfirm
				}
				tone={activeDialog === "unfinalize" ? "danger" : "primary"}
				warningBanner={
					activeDialog === "finalize" ? finalizeWarningBanner : null
				}
				onConfirm={handleConfirmDialog}
			/>
		</section>
	);
}
