import { AUDIT_ACTIONS } from "@shared/audit";
import { useInfiniteQuery } from "@tanstack/react-query";
import { useId, useState } from "react";
import { formatDateTimeInTz } from "@/components/me/me-format";
import { LoadError, Loading } from "@/components/Status";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { adminCopy } from "@/copy/admin";
import {
	type AuditAction,
	adminKeys,
	fetchEventAuditLog,
} from "@/lib/admin-api";

export interface AuditLogTabProps {
	eventId: number;
	timezone: string;
}

/**
 * Tab Nhật ký quyết định bất biến theo sự kiện (`T4.9`, `docs/15 §7`, `mockup/app.js:2547`).
 */
export function AuditLogTab({ eventId, timezone }: AuditLogTabProps) {
	const actionFilterId = useId();
	const targetFilterId = useId();

	const [actionFilter, setActionFilter] = useState<"" | AuditAction>("");
	const [targetFilter, setTargetFilter] = useState("");

	const trimmedTarget = targetFilter.trim();
	const queryParams = {
		...(actionFilter ? { action: actionFilter } : {}),
		...(trimmedTarget.length > 0 ? { target: trimmedTarget } : {}),
	};

	const auditQuery = useInfiniteQuery({
		queryKey: [
			...adminKeys.eventAudit(eventId, queryParams),
			"infinite",
		] as const,
		initialPageParam: undefined as string | undefined,
		queryFn: ({ pageParam }) =>
			fetchEventAuditLog(eventId, {
				...queryParams,
				...(pageParam ? { cursor: pageParam } : {}),
			}),
		getNextPageParam: (lastPage) => lastPage.next_cursor ?? undefined,
	});

	const items = auditQuery.data?.pages.flatMap((p) => p.items) ?? [];
	const hasFilters = actionFilter !== "" || trimmedTarget.length > 0;

	return (
		<section className="space-y-4">
			<div className="flex flex-wrap items-end justify-between gap-3">
				<div>
					<h2 className="text-base font-extrabold text-ink">
						{adminCopy.auditTab.heading}
					</h2>
					<p className="mt-1 text-xs text-ink-muted">
						{adminCopy.auditTab.description}
					</p>
				</div>

				<div className="flex flex-wrap items-end gap-2.5">
					<div className="flex flex-col gap-1">
						<label
							htmlFor={actionFilterId}
							className="text-xs font-bold text-ink"
						>
							{adminCopy.auditTab.actionFilterLabel}
						</label>
						<select
							id={actionFilterId}
							value={actionFilter}
							onChange={(e) =>
								setActionFilter(e.target.value as "" | AuditAction)
							}
							className="h-9 rounded-md border border-border bg-surface px-3 text-xs font-semibold text-ink"
						>
							<option value="">{adminCopy.auditTab.actionFilterAll}</option>
							{AUDIT_ACTIONS.map((act) => (
								<option key={act} value={act}>
									{adminCopy.auditTab.actionLabels[act]}
								</option>
							))}
						</select>
					</div>

					<div className="flex flex-col gap-1">
						<label
							htmlFor={targetFilterId}
							className="text-xs font-bold text-ink"
						>
							{adminCopy.auditTab.targetFilterLabel}
						</label>
						<input
							id={targetFilterId}
							type="text"
							maxLength={64}
							value={targetFilter}
							onChange={(e) => setTargetFilter(e.target.value)}
							placeholder={adminCopy.auditTab.targetFilterPlaceholder}
							className="h-9 w-48 rounded-md border border-border bg-surface px-3 text-xs text-ink placeholder:text-ink-faint"
						/>
					</div>

					{hasFilters && (
						<Button
							variant="outline"
							size="sm"
							onClick={() => {
								setActionFilter("");
								setTargetFilter("");
							}}
							className="h-9"
						>
							{adminCopy.auditTab.clearFiltersCta}
						</Button>
					)}
				</div>
			</div>

			{auditQuery.isPending ? (
				<Loading />
			) : auditQuery.isError ? (
				<LoadError />
			) : items.length === 0 ? (
				<div className="rounded-xl border border-dashed border-border bg-surface px-5 py-10 text-center">
					<h3 className="text-sm font-bold text-ink">
						{adminCopy.auditTab.emptyHeading}
					</h3>
					<p className="mt-1.5 text-xs text-ink-muted">
						{adminCopy.auditTab.emptyDescription}
					</p>
				</div>
			) : (
				<div className="overflow-x-auto rounded-xl border border-border bg-surface shadow-xs">
					<table className="w-full border-collapse text-left text-sm">
						<thead>
							<tr className="border-b border-border bg-subtle text-xs font-bold text-ink-muted">
								<th className="px-4 py-3 whitespace-nowrap">
									{adminCopy.auditTab.columns.time}
								</th>
								<th className="px-4 py-3 whitespace-nowrap">
									{adminCopy.auditTab.columns.actor}
								</th>
								<th className="px-4 py-3 whitespace-nowrap">
									{adminCopy.auditTab.columns.action}
								</th>
								<th className="px-4 py-3 whitespace-nowrap">
									{adminCopy.auditTab.columns.target}
								</th>
								<th className="px-4 py-3">
									{adminCopy.auditTab.columns.reason}
								</th>
							</tr>
						</thead>
						<tbody className="divide-y divide-border-subtle">
							{items.map((row) => {
								const actorText =
									row.actor_display_name ??
									(row.actor_role === "system"
										? adminCopy.auditTab.systemActor
										: adminCopy.auditTab.unknownActor(row.actor_user_id));

								const isDangerAction =
									row.action === "block_user" ||
									row.action === "block_event" ||
									row.action === "end_event_early" ||
									row.result === "rejected";

								const targetTypeLabel = row.target_type
									? (adminCopy.auditTab.targetTypes[row.target_type] ??
										row.target_type)
									: "";
								const targetDisplay = row.target_label
									? row.target_label
									: row.target_id
										? `${targetTypeLabel} #${row.target_id}`.trim()
										: adminCopy.common.dash;

								const resultLabel = row.result
									? (adminCopy.auditTab.resultLabels[row.result] ?? row.result)
									: null;

								return (
									<tr key={row.id} className="hover:bg-subtle/60">
										<td className="px-4 py-3.5 align-top text-xs text-ink-2 whitespace-nowrap tabular-nums">
											{formatDateTimeInTz(row.created_at, timezone)}
										</td>
										<td className="px-4 py-3.5 align-top font-semibold text-ink whitespace-nowrap">
											{actorText}
										</td>
										<td className="px-4 py-3.5 align-top whitespace-nowrap">
											<Badge variant={isDangerAction ? "danger" : "neutral"}>
												{adminCopy.auditTab.actionLabels[row.action]}
											</Badge>
											{resultLabel && (
												<div className="mt-1 text-xs text-ink-muted">
													→ {resultLabel}
												</div>
											)}
										</td>
										<td className="px-4 py-3.5 align-top text-xs font-medium text-ink-2 whitespace-nowrap tabular-nums">
											{targetDisplay}
										</td>
										<td className="max-w-lg px-4 py-3.5 align-top text-xs leading-relaxed text-ink-2">
											{row.reason ?? adminCopy.common.dash}
										</td>
									</tr>
								);
							})}
						</tbody>
					</table>
				</div>
			)}

			{auditQuery.hasNextPage && (
				<div className="flex justify-center pt-2">
					<Button
						variant="outline"
						size="sm"
						disabled={auditQuery.isFetchingNextPage}
						onClick={() => void auditQuery.fetchNextPage()}
					>
						{auditQuery.isFetchingNextPage
							? adminCopy.common.loadingMore
							: adminCopy.common.loadMore}
					</Button>
				</div>
			)}
		</section>
	);
}
