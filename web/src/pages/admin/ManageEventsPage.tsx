import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
	createColumnHelper,
	tableFeatures,
	useTable,
} from "@tanstack/react-table";
import {
	Copy,
	ExternalLink,
	Eye,
	EyeOff,
	Lock,
	LockOpen,
	Pencil,
	Plus,
	Search,
	SlidersHorizontal,
	Square,
	Star,
} from "lucide-react";
import { type ReactNode, useId, useMemo, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { DecisionDialog } from "@/components/admin/DecisionDialog";
import {
	formatDateInTz,
	formatKm,
	formatTimezoneLabelVi,
} from "@/components/me/me-format";
import { LoadError, Loading } from "@/components/Status";
import {
	Badge,
	StatusPill,
	type StatusPillStatus,
} from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Tabs, TabsCount, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
	adminCopy,
	notifyAdminToast,
	resolveAdminApiError,
} from "@/copy/admin";
import { membersCopy } from "@/copy/members";
import {
	type AdminEventDisplayStatus,
	type AdminEventListItem,
	type AdminEventsTab,
	adminKeys,
	blockAdminEvent,
	duplicateAdminEvent,
	endNowAdminEvent,
	fetchAdminEvents,
	publishAdminEvent,
	unblockAdminEvent,
	unpublishAdminEvent,
} from "@/lib/admin-api";
import { cn } from "@/lib/utils";

const STATUS_TABS: readonly AdminEventsTab[] = [
	"all",
	"running",
	"upcoming",
	"grace",
	"ended",
	"draft",
	"blocked",
];

function parseTabParam(raw: string | null): AdminEventsTab {
	if (raw && (STATUS_TABS as readonly string[]).includes(raw)) {
		return raw as AdminEventsTab;
	}
	return "all";
}

export function mapAdminDisplayStatusToPill(
	status: AdminEventDisplayStatus,
): StatusPillStatus {
	switch (status) {
		case "running":
			return "running";
		case "upcoming":
			return "upcoming";
		case "grace":
			return "grace";
		case "blocked":
			return "blocked";
		case "ended":
			return "ended";
		case "draft":
			return "neutral";
	}
}

type PendingEventDialog = {
	kind: "block" | "unblock" | "endNow";
	event: AdminEventListItem;
};

const manageTableFeatures = tableFeatures({});
const columnHelper = createColumnHelper<
	typeof manageTableFeatures,
	AdminEventListItem
>();

function ActionIconTip({
	label,
	children,
}: {
	readonly label: string;
	readonly children: ReactNode;
}) {
	return (
		<span className="group/tip relative inline-flex shrink-0">
			{children}
			<span
				aria-hidden
				className="pointer-events-none invisible absolute right-0 bottom-[calc(100%+6px)] z-20 rounded-md bg-ink px-2 py-1 text-[11px] font-semibold whitespace-nowrap text-surface opacity-0 shadow-sm transition-opacity duration-[var(--duration-fast)] group-focus-within/tip:visible group-focus-within/tip:opacity-100 group-hover/tip:visible group-hover/tip:opacity-100"
			>
				{label}
			</span>
		</span>
	);
}

/**
 * Trang Quản lý danh sách sự kiện (`/admin/events`, `docs/12 §5`, `mockup/app.js:3236`).
 * Bất biến BR-21: TUYỆT ĐỐI KHÔNG bao giờ có nút xoá sự kiện.
 */
export function ManageEventsPage() {
	const searchId = useId();
	const navigate = useNavigate();
	const queryClient = useQueryClient();
	const [searchParams, setSearchParams] = useSearchParams();

	const activeTab = parseTabParam(searchParams.get("tab"));
	const [searchInput, setSearchInput] = useState(
		() => searchParams.get("q") ?? "",
	);
	const [pendingDialog, setPendingDialog] = useState<PendingEventDialog | null>(
		null,
	);

	const trimmedQ = searchInput.trim();
	const queryFilter = {
		tab: activeTab,
		...(trimmedQ.length > 0 ? { q: trimmedQ } : {}),
	};

	const eventsQuery = useQuery({
		queryKey: adminKeys.events(queryFilter),
		queryFn: () => fetchAdminEvents(queryFilter),
	});

	const invalidateEvents = async () => {
		await queryClient.invalidateQueries({ queryKey: ["admin", "events"] });
	};

	const publishMutation = useMutation({
		mutationFn: (ev: AdminEventListItem) => publishAdminEvent(ev.id),
		onSuccess: async (_detail, ev) => {
			await invalidateEvents();
			notifyAdminToast(adminCopy.manageEvents.toasts.published(ev.name));
		},
		onError: (err) => notifyAdminToast(resolveAdminApiError(err), "error"),
	});

	const unpublishMutation = useMutation({
		mutationFn: (ev: AdminEventListItem) => unpublishAdminEvent(ev.id),
		onSuccess: async (_detail, ev) => {
			await invalidateEvents();
			notifyAdminToast(adminCopy.manageEvents.toasts.unpublished(ev.name));
		},
		onError: (err) => notifyAdminToast(resolveAdminApiError(err), "error"),
	});

	const duplicateMutation = useMutation({
		mutationFn: (ev: AdminEventListItem) => duplicateAdminEvent(ev.id),
		onSuccess: async (created, ev) => {
			await invalidateEvents();
			notifyAdminToast(adminCopy.manageEvents.toasts.duplicated(ev.name));
			navigate(`/admin/events/${created.id}`);
		},
		onError: (err) => notifyAdminToast(resolveAdminApiError(err), "error"),
	});

	const handleConfirmDecision = async (reason: string) => {
		if (!pendingDialog) return;
		const { kind, event } = pendingDialog;
		if (kind === "block") {
			await blockAdminEvent(event.id, reason);
			await invalidateEvents();
			notifyAdminToast(adminCopy.manageEvents.toasts.blocked(event.name));
			return;
		}
		if (kind === "unblock") {
			await unblockAdminEvent(event.id, reason);
			await invalidateEvents();
			notifyAdminToast(adminCopy.manageEvents.toasts.unblocked(event.name));
			return;
		}
		if (kind === "endNow") {
			await endNowAdminEvent(event.id, reason);
			await invalidateEvents();
			notifyAdminToast(adminCopy.manageEvents.toasts.endedEarly(event.name));
		}
	};

	const handleTabChange = (nextVal: string) => {
		const nextTab = parseTabParam(nextVal);
		const nextParams = new URLSearchParams(searchParams);
		if (nextTab === "all") {
			nextParams.delete("tab");
		} else {
			nextParams.set("tab", nextTab);
		}
		setSearchParams(nextParams);
	};

	const handleSearchChange = (value: string) => {
		setSearchInput(value);
		const nextParams = new URLSearchParams(searchParams);
		if (value.trim().length > 0) {
			nextParams.set("q", value.trim());
		} else {
			nextParams.delete("q");
		}
		setSearchParams(nextParams, { replace: true });
	};

	const rows = eventsQuery.data?.events ?? [];
	const tabCounts = eventsQuery.data?.tab_counts ?? {
		all: 0,
		running: 0,
		upcoming: 0,
		grace: 0,
		ended: 0,
		draft: 0,
		blocked: 0,
	};

	const isBusyAction =
		publishMutation.isPending ||
		unpublishMutation.isPending ||
		duplicateMutation.isPending;

	const columns = useMemo(
		() =>
			columnHelper.columns([
				columnHelper.display({
					id: "event",
					header: () => adminCopy.manageEvents.columns.event,
					cell: ({ row }) => {
						const ev = row.original;
						return (
							<div className="space-y-1">
								<div className="flex flex-wrap items-center gap-1.5">
									<Link
										to={`/admin/events/${ev.id}?tab=info`}
										className="text-sm font-bold text-ink hover:text-brand-text hover:underline"
									>
										{ev.name}
									</Link>
									{ev.featured && (
										<Badge variant="blue">
											<Star aria-hidden />
											<span>{adminCopy.visibilityLabels.featuredBadge}</span>
										</Badge>
									)}
								</div>
								<div className="flex flex-wrap items-center gap-1.5 text-xs text-ink-muted">
									<span className="rounded-xs border border-border-subtle bg-subtle px-1.5 py-0.5 font-medium text-ink-2 tabular-nums">
										{ev.slug}
									</span>
									<span aria-hidden>·</span>
									<span>{adminCopy.categories[ev.category]}</span>
								</div>
							</div>
						);
					},
				}),
				columnHelper.display({
					id: "schedule",
					header: () => adminCopy.manageEvents.columns.schedule,
					cell: ({ row }) => {
						const ev = row.original;
						return (
							<div className="whitespace-nowrap">
								<div className="text-sm font-semibold text-ink tabular-nums">
									{formatDateInTz(ev.start_at, ev.timezone)} →{" "}
									{formatDateInTz(ev.end_at, ev.timezone)}
								</div>
								<div className="mt-0.5 text-xs text-ink-muted tabular-nums">
									{formatTimezoneLabelVi(ev.timezone)}
								</div>
							</div>
						);
					},
				}),
				columnHelper.display({
					id: "status",
					header: () => adminCopy.manageEvents.columns.status,
					cell: ({ row }) => {
						const ev = row.original;
						const visibilityLabel =
							ev.blocked_at !== null
								? adminCopy.visibilityLabels.locked
								: ev.published
									? adminCopy.visibilityLabels.public
									: adminCopy.visibilityLabels.draft;

						const subStatus =
							ev.status === "finalized"
								? adminCopy.lifecycleSubLabels.finalized
								: ev.status === "awaiting_finalize"
									? adminCopy.lifecycleSubLabels.awaitingFinalize
									: ev.ended_early_at !== null
										? adminCopy.lifecycleSubLabels.endedEarly
										: null;

						return (
							<div className="space-y-1">
								<StatusPill
									status={mapAdminDisplayStatusToPill(ev.display_status)}
								>
									{adminCopy.statusLabels[ev.display_status]}
								</StatusPill>
								<div className="text-xs text-ink-muted">
									<span>{visibilityLabel}</span>
									{subStatus && <span> · {subStatus}</span>}
								</div>
								{ev.blocked_at !== null && ev.blocked_reason && (
									<div className="max-w-56 text-xs font-medium text-danger-text">
										{adminCopy.manageEvents.lockedReasonPrefix}{" "}
										{ev.blocked_reason}
									</div>
								)}
							</div>
						);
					},
				}),
				columnHelper.display({
					id: "metrics",
					header: () => adminCopy.manageEvents.columns.metrics,
					cell: ({ row }) => {
						const ev = row.original;
						return (
							<div className="text-right whitespace-nowrap tabular-nums">
								<div className="text-sm font-bold text-ink">
									{adminCopy.manageEvents.metricsAthletes(ev.participant_count)}
								</div>
								<div className="text-xs text-ink-muted">
									{adminCopy.manageEvents.metricsKmBoards(
										formatKm(ev.total_km),
										ev.boards_count,
									)}
								</div>
							</div>
						);
					},
				}),
				columnHelper.display({
					id: "pending",
					header: () => adminCopy.manageEvents.columns.pending,
					cell: ({ row }) => {
						const ev = row.original;
						const totalPending =
							ev.pending.review + ev.pending.suspects + ev.pending.appeals;
						if (totalPending <= 0) {
							return (
								<span className="text-xs text-ink-muted">
									{adminCopy.manageEvents.pendingNone}
								</span>
							);
						}
						const targetTab =
							ev.pending.review > 0
								? "review"
								: ev.pending.suspects > 0
									? "suspects"
									: "blocks";

						return (
							<div className="space-y-1">
								<Link
									to={`/admin/events/${ev.id}?tab=${targetTab}`}
									className="inline-block"
								>
									<Badge variant="warn" className="tabular-nums">
										{adminCopy.manageEvents.pendingTotalBadge(totalPending)}
									</Badge>
								</Link>
								<div className="text-xs text-ink-muted tabular-nums">
									{adminCopy.manageEvents.pendingBreakdown(
										ev.pending.review,
										ev.pending.suspects,
										ev.pending.appeals,
									)}
								</div>
							</div>
						);
					},
				}),
				columnHelper.display({
					id: "actions",
					header: () => adminCopy.manageEvents.columns.actions,
					cell: ({ row }) => {
						const ev = row.original;
						const isLocked = ev.blocked_at !== null;
						const isEnded = ev.display_status === "ended";
						const canPublish = !ev.published && !isLocked && !isEnded;
						// BR-24: Gỡ công bố chỉ hiển thị khi sự kiện sắp diễn ra (chưa bắt đầu / chưa kết thúc / chưa khoá).
						const canUnpublish =
							ev.published &&
							!isLocked &&
							(ev.status === "upcoming" || ev.status === "draft") &&
							ev.display_status === "upcoming";
						const canBlock = ev.published && !isLocked && !isEnded;
						const canEndNow = ev.display_status === "running" && !isLocked;

						const hasDangerActions = canBlock || canEndNow;
						const iconBtnClass =
							"size-8 shrink-0 rounded-md p-0 text-ink-2 hover:text-ink";
						const dangerIconBtnClass =
							"size-8 shrink-0 rounded-md border-danger-border bg-danger-bg p-0 text-danger-text hover:bg-danger hover:text-white";

						return (
							<div className="inline-flex flex-nowrap items-center justify-end gap-1 whitespace-nowrap">
								<ActionIconTip label={adminCopy.manageEvents.actions.edit}>
									<Link
										to={`/admin/events/${ev.id}?tab=info`}
										title={adminCopy.manageEvents.actions.edit}
										aria-label={`${adminCopy.manageEvents.actions.edit} ${ev.name}`}
										className={cn(
											buttonVariants({ variant: "outline", size: "sm" }),
											iconBtnClass,
										)}
									>
										<Pencil aria-hidden />
									</Link>
								</ActionIconTip>

								<ActionIconTip label={adminCopy.manageEvents.actions.rules}>
									<Link
										to={`/admin/events/${ev.id}?tab=rules`}
										title={adminCopy.manageEvents.actions.rules}
										aria-label={`${adminCopy.manageEvents.actions.rules} ${ev.name}`}
										className={cn(
											buttonVariants({ variant: "outline", size: "sm" }),
											iconBtnClass,
										)}
									>
										<SlidersHorizontal aria-hidden />
									</Link>
								</ActionIconTip>

								{ev.published && !isLocked && (
									<ActionIconTip
										label={adminCopy.manageEvents.actions.viewPublic}
									>
										<Link
											to={`/events/${encodeURIComponent(ev.slug)}`}
											title={adminCopy.manageEvents.actions.viewPublic}
											aria-label={`${adminCopy.manageEvents.actions.viewPublic} ${ev.name}`}
											className={cn(
												buttonVariants({ variant: "outline", size: "sm" }),
												iconBtnClass,
											)}
										>
											<ExternalLink aria-hidden />
										</Link>
									</ActionIconTip>
								)}

								{canPublish && (
									<ActionIconTip label={adminCopy.manageEvents.actions.publish}>
										<Button
											variant="outline"
											size="sm"
											disabled={isBusyAction}
											title={adminCopy.manageEvents.actions.publish}
											aria-label={`${adminCopy.manageEvents.actions.publish} ${ev.name}`}
											onClick={() => publishMutation.mutate(ev)}
											className="size-8 shrink-0 rounded-md border-brand-100 bg-tint p-0 text-brand-text hover:bg-tint-hover"
										>
											<Eye aria-hidden />
										</Button>
									</ActionIconTip>
								)}

								{canUnpublish && (
									<ActionIconTip
										label={adminCopy.manageEvents.actions.unpublish}
									>
										<Button
											variant="outline"
											size="sm"
											disabled={isBusyAction}
											title={adminCopy.manageEvents.actions.unpublish}
											aria-label={`${adminCopy.manageEvents.actions.unpublish} ${ev.name}`}
											onClick={() => unpublishMutation.mutate(ev)}
											className="size-8 shrink-0 rounded-md border-warn-border bg-warn-bg p-0 text-warn-text hover:opacity-90"
										>
											<EyeOff aria-hidden />
										</Button>
									</ActionIconTip>
								)}

								<ActionIconTip label={adminCopy.manageEvents.actions.duplicate}>
									<Button
										variant="outline"
										size="sm"
										disabled={isBusyAction}
										title={adminCopy.manageEvents.actions.duplicate}
										aria-label={`${adminCopy.manageEvents.actions.duplicate} ${ev.name}`}
										onClick={() => duplicateMutation.mutate(ev)}
										className={iconBtnClass}
									>
										<Copy aria-hidden />
									</Button>
								</ActionIconTip>

								{isLocked && (
									<ActionIconTip label={adminCopy.manageEvents.actions.unblock}>
										<Button
											variant="outline"
											size="sm"
											title={adminCopy.manageEvents.actions.unblock}
											aria-label={`${adminCopy.manageEvents.actions.unblock} ${ev.name}`}
											onClick={() =>
												setPendingDialog({ kind: "unblock", event: ev })
											}
											className="size-8 shrink-0 rounded-md border-ok-border bg-ok-bg p-0 text-ok-text hover:opacity-90"
										>
											<LockOpen aria-hidden />
										</Button>
									</ActionIconTip>
								)}

								{hasDangerActions && (
									<span
										aria-hidden
										className="mx-0.5 h-4 w-px shrink-0 bg-border"
									/>
								)}

								{canBlock && (
									<ActionIconTip label={adminCopy.manageEvents.actions.block}>
										<Button
											variant="outline"
											size="sm"
											title={adminCopy.manageEvents.actions.block}
											aria-label={`${adminCopy.manageEvents.actions.block} ${ev.name}`}
											onClick={() =>
												setPendingDialog({ kind: "block", event: ev })
											}
											className={dangerIconBtnClass}
										>
											<Lock aria-hidden />
										</Button>
									</ActionIconTip>
								)}

								{canEndNow && (
									<ActionIconTip label={adminCopy.manageEvents.actions.endNow}>
										<Button
											variant="outline"
											size="sm"
											title={adminCopy.manageEvents.actions.endNow}
											aria-label={`${adminCopy.manageEvents.actions.endNow} ${ev.name}`}
											onClick={() =>
												setPendingDialog({ kind: "endNow", event: ev })
											}
											className={dangerIconBtnClass}
										>
											<Square aria-hidden />
										</Button>
									</ActionIconTip>
								)}
							</div>
						);
					},
				}),
			]),
		[isBusyAction, publishMutation, unpublishMutation, duplicateMutation],
	);

	const table = useTable({
		features: manageTableFeatures,
		data: rows,
		columns,
		getRowId: (row) => String(row.id),
	});

	const hasActiveFilters = activeTab !== "all" || trimmedQ.length > 0;

	return (
		<div className="space-y-6">
			{/* Đầu trang */}
			<div className="flex flex-wrap items-center justify-between gap-4">
				<div>
					<h1 className="font-display text-2xl font-extrabold tracking-tight text-ink sm:text-3xl">
						{adminCopy.manageEvents.title}
					</h1>
					<p className="mt-1 text-sm text-ink-muted tabular-nums">
						{adminCopy.manageEvents.subtitle(tabCounts.all, tabCounts.running)}
					</p>
				</div>

				<div className="flex flex-wrap gap-2">
					<Button variant="outline" asChild>
						<Link to="/admin/users">{membersCopy.users.link}</Link>
					</Button>
					<Button variant="primary" asChild>
						<Link to="/admin/events/new">
							<Plus aria-hidden />
							<span>{adminCopy.manageEvents.createCta}</span>
						</Link>
					</Button>
				</div>
			</div>

			{/* Thanh tìm kiếm */}
			<div className="max-w-md">
				<label htmlFor={searchId} className="sr-only">
					{adminCopy.manageEvents.searchLabel}
				</label>
				<div className="relative">
					<Search
						aria-hidden
						className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-ink-muted"
					/>
					<input
						id={searchId}
						type="search"
						value={searchInput}
						onChange={(e) => handleSearchChange(e.target.value)}
						placeholder={adminCopy.manageEvents.searchPlaceholder}
						className="h-10 w-full rounded-md border border-border bg-surface pr-3 pl-9 text-sm text-ink placeholder:text-ink-faint"
					/>
				</div>
			</div>

			{/* 7 tab trạng thái kèm số đếm */}
			<Tabs value={activeTab} onValueChange={handleTabChange}>
				<TabsList aria-label={adminCopy.manageEvents.tabsAriaLabel}>
					{STATUS_TABS.map((tabKey) => (
						<TabsTrigger key={tabKey} value={tabKey}>
							<span>{adminCopy.manageEvents.tabs[tabKey]}</span>
							<TabsCount>{tabCounts[tabKey]}</TabsCount>
						</TabsTrigger>
					))}
				</TabsList>
			</Tabs>

			{/* Bảng danh sách */}
			{eventsQuery.isPending ? (
				<Loading />
			) : eventsQuery.isError ? (
				<LoadError />
			) : rows.length === 0 ? (
				<div className="rounded-xl border border-dashed border-border bg-surface px-5 py-12 text-center">
					<h2 className="text-base font-bold text-ink">
						{adminCopy.manageEvents.emptyHeading}
					</h2>
					<p className="mt-1.5 mb-4 text-xs text-ink-muted">
						{adminCopy.manageEvents.emptyDescription}
					</p>
					{hasActiveFilters && (
						<Button
							variant="outline"
							size="sm"
							onClick={() => {
								setSearchInput("");
								setSearchParams(new URLSearchParams());
							}}
						>
							{adminCopy.manageEvents.resetFilterCta}
						</Button>
					)}
				</div>
			) : (
				<div className="overflow-x-auto rounded-xl border border-border bg-surface shadow-xs">
					<table
						aria-label={adminCopy.manageEvents.tableAriaLabel}
						className="w-full border-collapse text-left text-sm"
					>
						<thead>
							{table.getHeaderGroups().map((headerGroup) => (
								<tr
									key={headerGroup.id}
									className="border-b border-border bg-subtle text-xs font-bold text-ink-muted"
								>
									{headerGroup.headers.map((header) => (
										<th
											key={header.id}
											className={cn(
												"px-4 py-3 whitespace-nowrap",
												(header.column.id === "metrics" ||
													header.column.id === "actions") &&
													"text-right",
											)}
										>
											{header.isPlaceholder ? null : (
												<table.FlexRender header={header} />
											)}
										</th>
									))}
								</tr>
							))}
						</thead>
						<tbody className="divide-y divide-border-subtle">
							{table.getRowModel().rows.map((row) => (
								<tr
									key={row.id}
									className="transition-colors duration-[var(--duration-fast)] hover:bg-subtle/60"
								>
									{row.getAllCells().map((cell) => (
										<td
											key={cell.id}
											className={cn(
												"px-4 py-3.5",
												cell.column.id === "actions"
													? "text-right align-middle whitespace-nowrap"
													: "align-top",
											)}
										>
											<table.FlexRender cell={cell} />
										</td>
									))}
								</tr>
							))}
						</tbody>
					</table>
				</div>
			)}

			<DecisionDialog
				open={pendingDialog !== null}
				onOpenChange={(nextOpen) => {
					if (!nextOpen) setPendingDialog(null);
				}}
				title={
					pendingDialog?.kind === "block"
						? adminCopy.manageEvents.dialogs.blockTitle(
								pendingDialog.event.name,
							)
						: pendingDialog?.kind === "unblock"
							? adminCopy.manageEvents.dialogs.unblockTitle(
									pendingDialog.event.name,
								)
							: adminCopy.manageEvents.dialogs.endNowTitle(
									pendingDialog?.event.name ?? "",
								)
				}
				objectSummary={
					pendingDialog
						? `${pendingDialog.event.name} (${pendingDialog.event.slug})`
						: undefined
				}
				consequences={
					pendingDialog?.kind === "block"
						? adminCopy.manageEvents.dialogs.blockConsequences
						: pendingDialog?.kind === "unblock"
							? adminCopy.manageEvents.dialogs.unblockConsequences
							: adminCopy.manageEvents.dialogs.endNowConsequences
				}
				presets={
					pendingDialog?.kind === "block"
						? adminCopy.manageEvents.dialogs.blockPresets
						: pendingDialog?.kind === "unblock"
							? adminCopy.manageEvents.dialogs.unblockPresets
							: adminCopy.manageEvents.dialogs.endNowPresets
				}
				confirmLabel={
					pendingDialog?.kind === "block"
						? adminCopy.manageEvents.dialogs.blockConfirm
						: pendingDialog?.kind === "unblock"
							? adminCopy.manageEvents.dialogs.unblockConfirm
							: adminCopy.manageEvents.dialogs.endNowConfirm
				}
				tone={
					pendingDialog?.kind === "block" || pendingDialog?.kind === "endNow"
						? "danger"
						: "primary"
				}
				onConfirm={handleConfirmDecision}
			/>
		</div>
	);
}
