import { formatPaceMmSs } from "@shared/events";
import { useInfiniteQuery, useQueryClient } from "@tanstack/react-query";
import { CircleCheck, CircleX, ExternalLink, ShieldAlert } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router";
import { DecisionDialog } from "@/components/admin/DecisionDialog";
import { formatDateTimeInTz, formatKm } from "@/components/me/me-format";
import { LoadError, Loading } from "@/components/Status";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { adminCopy, notifyAdminToast } from "@/copy/admin";
import {
	adminKeys,
	fetchReviewQueue,
	overrideAdminActivity,
	type ReviewQueueItem,
} from "@/lib/admin-api";

export interface ReviewQueueTabProps {
	eventId: number;
	eventSlug: string;
	timezone: string;
	isFinalized?: boolean;
}

interface PendingReviewDecision {
	item: ReviewQueueItem;
	status: "valid" | "rejected";
}

/**
 * Tab Hàng chờ duyệt hoạt động & ghi đè kết quả chấm (`T4.5`, `docs/12 §0`, `BR-14`).
 */
export function ReviewQueueTab({
	eventId,
	eventSlug,
	timezone,
	isFinalized = false,
}: ReviewQueueTabProps) {
	const queryClient = useQueryClient();
	const [pendingDecision, setPendingDecision] =
		useState<PendingReviewDecision | null>(null);

	const queueQuery = useInfiniteQuery({
		queryKey: [...adminKeys.reviewQueue(eventId), "infinite"] as const,
		initialPageParam: undefined as string | undefined,
		queryFn: ({ pageParam }) =>
			fetchReviewQueue(eventId, pageParam ? { cursor: pageParam } : undefined),
		getNextPageParam: (lastPage) => lastPage.next_cursor ?? undefined,
	});

	const items = queueQuery.data?.pages.flatMap((p) => p.items) ?? [];

	const handleConfirmOverride = async (reason: string) => {
		if (!pendingDecision) return;
		const { item, status } = pendingDecision;
		await overrideAdminActivity(eventId, item.activity_id, {
			status,
			reason,
		});
		await Promise.all([
			queryClient.invalidateQueries({
				queryKey: ["admin", "reviewQueue", eventId],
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
			status === "valid"
				? adminCopy.reviewTab.dialogs.approveToast(item.activity_id)
				: adminCopy.reviewTab.dialogs.rejectToast(item.activity_id),
		);
	};

	if (queueQuery.isPending) {
		return <Loading />;
	}

	if (queueQuery.isError) {
		return <LoadError />;
	}

	return (
		<section className="space-y-4">
			<div>
				<h2 className="text-base font-extrabold text-ink">
					{adminCopy.reviewTab.heading}
				</h2>
				<p className="mt-1 text-xs text-ink-muted">
					{adminCopy.reviewTab.description}
				</p>
			</div>

			{items.length === 0 ? (
				<div className="rounded-xl border border-dashed border-border bg-surface px-5 py-10 text-center">
					<h3 className="text-sm font-bold text-ink">
						{adminCopy.reviewTab.emptyHeading}
					</h3>
					<p className="mt-1.5 text-xs text-ink-muted">
						{adminCopy.reviewTab.emptyDescription}
					</p>
				</div>
			) : (
				<div className="overflow-x-auto rounded-xl border border-border bg-surface shadow-xs">
					<table className="w-full border-collapse text-left text-sm">
						<thead>
							<tr className="border-b border-border bg-subtle text-xs font-bold text-ink-muted">
								<th className="px-4 py-3 whitespace-nowrap">
									{adminCopy.reviewTab.columns.athlete}
								</th>
								<th className="px-4 py-3 whitespace-nowrap">
									{adminCopy.reviewTab.columns.activity}
								</th>
								<th className="px-4 py-3">
									{adminCopy.reviewTab.columns.reasons}
								</th>
								<th className="px-4 py-3 text-right whitespace-nowrap">
									{adminCopy.reviewTab.columns.actions}
								</th>
							</tr>
						</thead>
						<tbody className="divide-y divide-border-subtle">
							{items.map((item) => {
								const paceDisplay =
									item.pace_s_per_km !== null
										? `${formatPaceMmSs(item.pace_s_per_km)}/km`
										: adminCopy.common.dash;

								return (
									<tr key={item.activity_id} className="hover:bg-subtle/60">
										<td className="px-4 py-3.5 align-top">
											<div className="font-bold text-ink">
												{item.display_name}
											</div>
											<div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-ink-muted">
												<span>{item.team_name ?? adminCopy.common.noTeam}</span>
												<span aria-hidden>·</span>
												<Link
													to={`/activities/${item.activity_id}?event=${encodeURIComponent(eventSlug)}`}
													className="font-semibold text-brand-text underline underline-offset-2 tabular-nums"
												>
													{adminCopy.reviewTab.activityDetailLink(
														item.activity_id,
													)}
												</Link>
											</div>
										</td>

										<td className="px-4 py-3.5 align-top whitespace-nowrap">
											<div className="flex items-center gap-1.5 font-bold text-ink tabular-nums">
												<span>{formatKm(item.distance_km)} km</span>
												<span aria-hidden>·</span>
												<span>{paceDisplay}</span>
												<Badge variant="neutral">{item.sport_type}</Badge>
											</div>
											<div className="mt-1 text-xs text-ink-muted tabular-nums">
												{formatDateTimeInTz(item.start_at, timezone)} (
												{item.local_date}) ·{" "}
												{item.device_name ?? adminCopy.reviewTab.unknownDevice}
											</div>
										</td>

										<td className="max-w-md px-4 py-3.5 align-top">
											<div className="flex flex-wrap items-center gap-1.5">
												<Badge
													variant={item.risk_score >= 50 ? "danger" : "warn"}
													className="tabular-nums"
												>
													<ShieldAlert aria-hidden />
													<span>
														{adminCopy.reviewTab.riskScoreBadge(
															item.risk_score,
														)}
													</span>
												</Badge>
												{item.reasons.map((r) => (
													<Badge key={`${r.code}:${r.label}`} variant="neutral">
														{r.code}: {r.label}
													</Badge>
												))}
											</div>
										</td>

										<td className="px-4 py-3.5 text-right align-top whitespace-nowrap">
											<div className="flex flex-wrap items-center justify-end gap-1.5">
												<a
													href={item.strava_url}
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

												<Button
													variant="outline"
													size="sm"
													disabled={isFinalized}
													onClick={() =>
														setPendingDecision({ item, status: "valid" })
													}
												>
													<CircleCheck aria-hidden className="text-ok-text" />
													<span>{adminCopy.reviewTab.approveCta}</span>
												</Button>

												<Button
													variant="danger"
													size="sm"
													disabled={isFinalized}
													onClick={() =>
														setPendingDecision({ item, status: "rejected" })
													}
												>
													<CircleX aria-hidden />
													<span>{adminCopy.reviewTab.rejectCta}</span>
												</Button>
											</div>
										</td>
									</tr>
								);
							})}
						</tbody>
					</table>
				</div>
			)}

			{queueQuery.hasNextPage && (
				<div className="flex justify-center pt-2">
					<Button
						variant="outline"
						size="sm"
						disabled={queueQuery.isFetchingNextPage}
						onClick={() => void queueQuery.fetchNextPage()}
					>
						{queueQuery.isFetchingNextPage
							? adminCopy.common.loadingMore
							: adminCopy.common.loadMore}
					</Button>
				</div>
			)}

			<DecisionDialog
				open={pendingDecision !== null}
				onOpenChange={(nextOpen) => {
					if (!nextOpen) setPendingDecision(null);
				}}
				title={
					pendingDecision?.status === "valid"
						? adminCopy.reviewTab.dialogs.approveTitle(
								pendingDecision.item.activity_id,
							)
						: adminCopy.reviewTab.dialogs.rejectTitle(
								pendingDecision?.item.activity_id ?? 0,
							)
				}
				objectSummary={
					pendingDecision
						? `${pendingDecision.item.display_name} · #${pendingDecision.item.activity_id} · ${formatKm(pendingDecision.item.distance_km)} km`
						: undefined
				}
				consequences={
					pendingDecision?.status === "valid"
						? adminCopy.reviewTab.dialogs.approveConsequences
						: adminCopy.reviewTab.dialogs.rejectConsequences
				}
				presets={
					pendingDecision?.status === "valid"
						? adminCopy.reviewTab.dialogs.approvePresets
						: adminCopy.reviewTab.dialogs.rejectPresets
				}
				confirmLabel={
					pendingDecision?.status === "valid"
						? adminCopy.reviewTab.approveCta
						: adminCopy.reviewTab.rejectCta
				}
				tone={pendingDecision?.status === "rejected" ? "danger" : "primary"}
				onConfirm={handleConfirmOverride}
			/>
		</section>
	);
}
