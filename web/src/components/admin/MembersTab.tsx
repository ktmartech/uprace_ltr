import {
	type AdminUserBlock,
	adminParticipantStatusSchema,
} from "@shared/members";
import { useInfiniteQuery, useQueryClient } from "@tanstack/react-query";
import { Ban, LockOpen, UserMinus } from "lucide-react";
import { useId, useState } from "react";
import { BlockUserDialog } from "@/components/admin/BlockUserDialog";
import { DecisionDialog } from "@/components/admin/DecisionDialog";
import { formatDateTimeInTz } from "@/components/me/me-format";
import { LoadError, Loading } from "@/components/Status";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { notifyAdminToast } from "@/copy/admin";
import { membersCopy } from "@/copy/members";
import {
	adminKeys,
	fetchEventParticipants,
	type ParticipantFilters,
	unblockAdminBlock,
	updateAdminParticipant,
} from "@/lib/admin-api";

const copy = membersCopy.members;
const FIELD_CLASS =
	"h-10 rounded-md border border-border bg-surface px-3 text-sm text-ink";

type Target = { userId: number; name: string };
type PendingTeam = Target & { teamId: number | null; teamName: string };

/** Tab Thành viên của sự kiện (docs/24 §4). Không có thao tác thêm VĐV: mời bằng link/QR. */
export function MembersTab({
	eventId,
	timezone,
	isFinalized = false,
}: {
	eventId: number;
	timezone: string;
	isFinalized?: boolean;
}) {
	const queryClient = useQueryClient();
	const searchId = useId();
	const teamFilterId = useId();
	const statusId = useId();
	const [filters, setFilters] = useState<ParticipantFilters>({});
	const [pendingTeam, setPendingTeam] = useState<PendingTeam | null>(null);
	const [pendingRemove, setPendingRemove] = useState<Target | null>(null);
	const [pendingBlock, setPendingBlock] = useState<Target | null>(null);
	const [pendingUnblock, setPendingUnblock] = useState<
		(Target & { block: AdminUserBlock }) | null
	>(null);
	const isGlobalUnblock = pendingUnblock?.block.event_id === null;

	const query = useInfiniteQuery({
		queryKey: adminKeys.participants(eventId, filters),
		queryFn: ({ pageParam }) =>
			fetchEventParticipants(eventId, filters, pageParam),
		initialPageParam: null as string | null,
		getNextPageParam: (last) => last.next_cursor,
	});

	const refresh = async () => {
		await Promise.all(
			[
				["admin", "participants", eventId],
				["admin", "eventDetail", eventId],
				["admin", "eventAudit", eventId],
				["admin", "blocks"],
			].map((queryKey) => queryClient.invalidateQueries({ queryKey })),
		);
	};

	const rows = query.data?.pages.flatMap((p) => p.items) ?? [];
	const teams = query.data?.pages[0]?.teams ?? [];
	const total = query.data?.pages[0]?.total ?? 0;

	return (
		<div className="space-y-4">
			<div className="flex flex-wrap items-end gap-3">
				<div className="flex flex-col gap-1">
					<label htmlFor={searchId} className="text-xs font-bold text-ink">
						{copy.searchLabel}
					</label>
					<input
						id={searchId}
						type="search"
						maxLength={60}
						value={filters.q ?? ""}
						onChange={(e) => setFilters({ ...filters, q: e.target.value })}
						className={FIELD_CLASS}
					/>
				</div>
				{teams.length > 0 && (
					<div className="flex flex-col gap-1">
						<label
							htmlFor={teamFilterId}
							className="text-xs font-bold text-ink"
						>
							{copy.teamLabel}
						</label>
						<select
							id={teamFilterId}
							value={filters.team ?? ""}
							onChange={(e) => setFilters({ ...filters, team: e.target.value })}
							className={FIELD_CLASS}
						>
							<option value="">{copy.all}</option>
							<option value="none">{copy.noTeam}</option>
							{teams.map((t) => (
								<option key={t.id} value={t.id}>
									{t.name} ({t.member_count})
								</option>
							))}
						</select>
					</div>
				)}
				<div className="flex flex-col gap-1">
					<label htmlFor={statusId} className="text-xs font-bold text-ink">
						{copy.statusLabel}
					</label>
					<select
						id={statusId}
						value={filters.status ?? ""}
						onChange={(e) =>
							setFilters({
								...filters,
								status:
									adminParticipantStatusSchema.safeParse(e.target.value).data ??
									"",
							})
						}
						className={FIELD_CLASS}
					>
						<option value="">{copy.all}</option>
						{adminParticipantStatusSchema.options.map((s) => (
							<option key={s} value={s}>
								{copy.status[s]}
							</option>
						))}
					</select>
				</div>
				<p className="ml-auto text-sm text-ink-muted tabular-nums">
					{copy.total(total)}
				</p>
			</div>

			{query.isPending ? (
				<Loading />
			) : query.isError ? (
				<LoadError />
			) : rows.length === 0 ? (
				<p className="rounded-lg border border-dashed border-border bg-surface p-8 text-center text-sm text-ink-muted">
					{copy.empty}
				</p>
			) : (
				<div className="overflow-x-auto rounded-lg border border-border bg-surface">
					<table className="w-full min-w-[48rem] text-left text-sm">
						<thead className="border-b border-border bg-subtle text-xs text-ink-muted">
							<tr>
								{Object.values(copy.columns).map((label) => (
									<th key={label} scope="col" className="px-3 py-2.5 font-bold">
										{label}
									</th>
								))}
							</tr>
						</thead>
						<tbody>
							{rows.map((row) => {
								const target = { userId: row.user_id, name: row.display_name };
								const locked = isFinalized || row.status === "left";
								return (
									<tr
										key={row.user_id}
										className="border-b border-border-subtle last:border-0"
									>
										<td className="px-3 py-2.5 font-semibold text-ink">
											{row.display_name}
											{row.override_count > 0 && (
												<span className="mt-0.5 block text-xs font-normal text-ink-muted">
													{copy.hasOverrides(row.override_count)}
												</span>
											)}
										</td>
										<td className="px-3 py-2.5">
											{teams.length === 0 ? (
												"—"
											) : (
												<select
													aria-label={copy.changeTeamAria(row.display_name)}
													value={row.team_id ?? ""}
													disabled={locked}
													onChange={(e) => {
														const next = e.target.value
															? Number(e.target.value)
															: null;
														setPendingTeam({
															...target,
															teamId: next,
															teamName:
																teams.find((t) => t.id === next)?.name ??
																copy.noTeam,
														});
													}}
													className={FIELD_CLASS}
												>
													<option value="">{copy.noTeam}</option>
													{teams.map((t) => (
														<option key={t.id} value={t.id}>
															{t.name}
														</option>
													))}
												</select>
											)}
										</td>
										<td className="px-3 py-2.5 tabular-nums">
											{formatDateTimeInTz(row.joined_at, timezone)}
										</td>
										<td className="px-3 py-2.5 tabular-nums">
											{row.points_km.toFixed(2)}
										</td>
										<td className="px-3 py-2.5 tabular-nums">
											{row.valid_days}
											{row.finished && (
												<Badge variant="ok" className="ml-1.5">
													{copy.finished}
												</Badge>
											)}
										</td>
										<td className="px-3 py-2.5">
											<Badge
												variant={
													row.status === "blocked"
														? "danger"
														: row.status === "normal"
															? "neutral"
															: "warn"
												}
											>
												{copy.status[row.status]}
											</Badge>
										</td>
										<td className="px-3 py-2.5">
											<div className="flex gap-1.5">
												{row.blocks.length === 0 ? (
													<Button
														variant="outline"
														size="sm"
														disabled={locked}
														onClick={() => setPendingBlock(target)}
													>
														<Ban aria-hidden />
														<span>{copy.block}</span>
													</Button>
												) : (
													row.blocks.map((block) => (
														<Button
															key={block.id}
															variant="outline"
															size="sm"
															disabled={!block.liftable}
															title={
																block.liftable
																	? block.reason_public
																	: membersCopy.users.finalizedBlock
															}
															onClick={() =>
																setPendingUnblock({ ...target, block })
															}
														>
															<LockOpen aria-hidden />
															<span>
																{block.event_id === null
																	? copy.unblockGlobal
																	: copy.unblock}
															</span>
														</Button>
													))
												)}
												<Button
													variant="outline"
													size="sm"
													disabled={isFinalized}
													onClick={() => setPendingRemove(target)}
												>
													<UserMinus aria-hidden />
													<span>{copy.remove}</span>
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

			{query.hasNextPage && (
				<div className="flex justify-center">
					<Button
						variant="outline"
						disabled={query.isFetchingNextPage}
						onClick={() => void query.fetchNextPage()}
					>
						{copy.loadMore}
					</Button>
				</div>
			)}

			<DecisionDialog
				open={pendingTeam !== null}
				onOpenChange={(open) => !open && setPendingTeam(null)}
				title={copy.changeTeamTitle}
				objectSummary={
					pendingTeam
						? copy.changeTeamSummary(pendingTeam.name, pendingTeam.teamName)
						: undefined
				}
				consequences={copy.changeTeamConsequences}
				confirmLabel={copy.changeTeamConfirm}
				onConfirm={async (reason) => {
					if (!pendingTeam) return;
					await updateAdminParticipant(eventId, pendingTeam.userId, {
						team_id: pendingTeam.teamId,
						reason,
					});
					await refresh();
					notifyAdminToast(copy.changeTeamToast);
				}}
			/>
			<DecisionDialog
				open={pendingRemove !== null}
				onOpenChange={(open) => !open && setPendingRemove(null)}
				title={copy.removeTitle}
				objectSummary={pendingRemove?.name}
				consequences={copy.removeConsequences}
				confirmLabel={copy.removeConfirm}
				tone="danger"
				onConfirm={async (reason) => {
					if (!pendingRemove) return;
					await updateAdminParticipant(eventId, pendingRemove.userId, {
						remove: true,
						reason,
					});
					await refresh();
					notifyAdminToast(copy.removeToast);
				}}
			/>
			<DecisionDialog
				open={pendingUnblock !== null}
				onOpenChange={(open) => !open && setPendingUnblock(null)}
				title={membersCopy.users.unblockTitle}
				objectSummary={
					pendingUnblock
						? `${pendingUnblock.name} · ${pendingUnblock.block.reason_public}`
						: undefined
				}
				consequences={
					isGlobalUnblock
						? copy.unblockGlobalConsequences
						: membersCopy.users.unblockConsequences
				}
				confirmLabel={isGlobalUnblock ? copy.unblockGlobal : copy.unblock}
				onConfirm={async (reason) => {
					if (!pendingUnblock) return;
					await unblockAdminBlock(pendingUnblock.block.id, { note: reason });
					await queryClient.invalidateQueries({ queryKey: adminKeys.all });
					notifyAdminToast(membersCopy.users.unblockToast(pendingUnblock.name));
				}}
			/>
			<BlockUserDialog
				open={pendingBlock !== null}
				onOpenChange={(open) => !open && setPendingBlock(null)}
				userId={pendingBlock?.userId ?? null}
				userDisplayName={pendingBlock?.name ?? ""}
				eventId={eventId}
				timezone={timezone}
				onBlocked={() => void refresh()}
			/>
		</div>
	);
}
