import {
	type AdminUserRow,
	adminParticipantStatusSchema,
} from "@shared/members";
import { useInfiniteQuery, useQueryClient } from "@tanstack/react-query";
import { Ban, ChevronLeft, LockOpen, Trash2 } from "lucide-react";
import { useId, useState } from "react";
import { Link } from "react-router";
import { BlockUserDialog } from "@/components/admin/BlockUserDialog";
import { DecisionDialog } from "@/components/admin/DecisionDialog";
import { LoadError, Loading } from "@/components/Status";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { notifyAdminToast } from "@/copy/admin";
import { membersCopy } from "@/copy/members";
import { useMe } from "@/hooks/useMe";
import {
	adminKeys,
	deleteAdminUser,
	fetchAdminUsers,
	setAdminUserRole,
	type UserFilters,
	unblockAdminBlock,
} from "@/lib/admin-api";

const copy = membersCopy.users;
const statusCopy = membersCopy.members.status;
const FIELD_CLASS =
	"h-10 rounded-md border border-border bg-surface px-3 text-sm text-ink";

type Pending =
	| { kind: "unblock"; user: AdminUserRow; blockId: number }
	| { kind: "delete" | "grant" | "revoke"; user: AdminUserRow };

function dialogProps(kind: Pending["kind"]) {
	switch (kind) {
		case "unblock":
			return {
				title: copy.unblockTitle,
				consequences: copy.unblockConsequences,
				confirmLabel: copy.unblock,
				toast: copy.unblockToast,
				tone: "primary" as const,
			};
		case "delete":
			return {
				title: copy.removeTitle,
				consequences: copy.removeConsequences,
				confirmLabel: copy.remove,
				toast: copy.removeToast,
				tone: "danger" as const,
			};
		case "grant":
			return {
				title: copy.grantTitle,
				consequences: copy.grantConsequences,
				confirmLabel: copy.grant,
				toast: copy.grantToast,
				tone: "danger" as const,
			};
		case "revoke":
			return {
				title: copy.revokeTitle,
				consequences: copy.revokeConsequences,
				confirmLabel: copy.revoke,
				toast: copy.revokeToast,
				tone: "danger" as const,
			};
	}
}

async function runAction(pending: Pending, reason: string) {
	const userId = pending.user.user_id;
	switch (pending.kind) {
		case "unblock":
			await unblockAdminBlock(pending.blockId, { note: reason });
			return;
		case "delete":
			await deleteAdminUser(userId, { reason });
			return;
		case "grant":
			await setAdminUserRole(userId, { role: "admin", reason });
			return;
		case "revoke":
			await setAdminUserRole(userId, { role: "member", reason });
	}
}

/** Danh sách người dùng: chặn/gỡ chặn, xoá tài khoản, phân quyền (docs/24 §12). Quyền do server kiểm. */
export function AdminUsersPage() {
	const queryClient = useQueryClient();
	const me = useMe();
	const searchId = useId();
	const roleId = useId();
	const statusId = useId();
	const [filters, setFilters] = useState<UserFilters>({});
	const [pending, setPending] = useState<Pending | null>(null);
	const [blocking, setBlocking] = useState<AdminUserRow | null>(null);

	const query = useInfiniteQuery({
		queryKey: adminKeys.users(filters),
		queryFn: ({ pageParam }) => fetchAdminUsers(filters, pageParam),
		initialPageParam: 0,
		getNextPageParam: (last) => last.next_offset,
	});

	const rows = query.data?.pages.flatMap((p) => p.items) ?? [];
	const first = query.data?.pages[0];
	const isOwner = first?.viewer_is_owner ?? false;
	const dialog = pending ? dialogProps(pending.kind) : null;

	return (
		<div className="space-y-5">
			<div>
				<Button variant="ghost" size="sm" asChild className="-ml-2 mb-2">
					<Link to="/admin/events">
						<ChevronLeft aria-hidden />
						<span>{copy.back}</span>
					</Link>
				</Button>
				<h1 className="font-display text-2xl font-extrabold tracking-tight text-ink sm:text-3xl">
					{copy.title}
				</h1>
				<p className="mt-1 text-sm text-ink-muted">{copy.subtitle}</p>
			</div>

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
				<div className="flex flex-col gap-1">
					<label htmlFor={roleId} className="text-xs font-bold text-ink">
						{copy.roleLabel}
					</label>
					<select
						id={roleId}
						value={filters.role ?? ""}
						onChange={(e) => {
							const v = e.target.value;
							setFilters({
								...filters,
								role: v === "admin" || v === "member" ? v : "",
							});
						}}
						className={FIELD_CLASS}
					>
						<option value="">{copy.all}</option>
						<option value="admin">{copy.roles.admin}</option>
						<option value="member">{copy.roles.member}</option>
					</select>
				</div>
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
								{statusCopy[s]}
							</option>
						))}
					</select>
				</div>
				{first && (
					<p className="ml-auto text-sm text-ink-muted tabular-nums">
						{copy.total(first.total)}
					</p>
				)}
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
				<ul className="divide-y divide-border-subtle rounded-lg border border-border bg-surface">
					{rows.map((user) => {
						const isSelf = user.user_id === me.data?.id;
						const left = user.status === "left";
						const globallyBlocked = user.blocks.some(
							(b) => b.event_id === null,
						);
						const needsUnblock =
							user.role !== "admin" && user.blocks.some((b) => b.liftable);
						return (
							<li
								key={user.user_id}
								className="flex flex-wrap items-start justify-between gap-3 px-4 py-3"
							>
								<div className="min-w-0 space-y-1.5">
									<div className="flex flex-wrap items-center gap-2 text-sm font-semibold text-ink">
										<span>{user.display_name}</span>
										{user.role === "admin" && (
											<Badge variant="blue">
												{user.is_owner ? copy.owner : copy.roles.admin}
											</Badge>
										)}
										<Badge
											variant={
												user.status === "blocked"
													? "danger"
													: user.status === "normal"
														? "neutral"
														: "warn"
											}
										>
											{statusCopy[user.status]}
										</Badge>
									</div>
									<p className="text-xs text-ink-muted tabular-nums">
										{copy.eventCount(user.event_count)}
										{isOwner && needsUnblock && ` · ${copy.grantNeedsUnblock}`}
									</p>
									{user.blocks.map((block) => (
										<div
											key={block.id}
											className="flex flex-wrap items-center gap-2 text-xs text-ink-2"
										>
											<Ban aria-hidden className="size-3.5 text-danger-text" />
											<span>
												<strong>
													{block.event_id === null
														? copy.globalBlock
														: copy.eventBlock(block.event_name ?? "")}
												</strong>
												: {block.reason_public}
											</span>
											{block.liftable ? (
												<Button
													variant="outline"
													size="sm"
													onClick={() =>
														setPending({
															kind: "unblock",
															user,
															blockId: block.id,
														})
													}
												>
													<LockOpen aria-hidden />
													<span>{copy.unblock}</span>
												</Button>
											) : (
												<span className="text-ink-muted">
													{copy.finalizedBlock}
												</span>
											)}
										</div>
									))}
								</div>
								<div className="flex flex-wrap gap-1.5">
									{isOwner && !user.is_owner && !isSelf && !left && (
										<Button
											variant="outline"
											size="sm"
											disabled={needsUnblock}
											title={needsUnblock ? copy.grantNeedsUnblock : undefined}
											onClick={() =>
												setPending({
													kind: user.role === "admin" ? "revoke" : "grant",
													user,
												})
											}
										>
											{user.role === "admin" ? copy.revoke : copy.grant}
										</Button>
									)}
									{!isSelf &&
										!left &&
										!globallyBlocked &&
										!user.is_owner &&
										user.role !== "admin" && (
											<Button
												variant="outline"
												size="sm"
												onClick={() => setBlocking(user)}
											>
												<Ban aria-hidden />
												<span>{copy.block}</span>
											</Button>
										)}
									{!isSelf && !left && user.role !== "admin" && (
										<Button
											variant="outline"
											size="sm"
											onClick={() => setPending({ kind: "delete", user })}
										>
											<Trash2 aria-hidden />
											<span>{copy.remove}</span>
										</Button>
									)}
								</div>
							</li>
						);
					})}
				</ul>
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

			<BlockUserDialog
				open={blocking !== null}
				onOpenChange={(open) => !open && setBlocking(null)}
				userId={blocking?.user_id ?? null}
				userDisplayName={blocking?.display_name ?? ""}
				eventId={null}
			/>
			<DecisionDialog
				open={pending !== null}
				onOpenChange={(open) => !open && setPending(null)}
				title={dialog?.title ?? ""}
				objectSummary={pending?.user.display_name}
				consequences={dialog?.consequences ?? []}
				confirmLabel={dialog?.confirmLabel ?? ""}
				tone={dialog?.tone}
				onConfirm={async (reason) => {
					if (!pending || !dialog) return;
					await runAction(pending, reason);
					await queryClient.invalidateQueries({ queryKey: adminKeys.all });
					notifyAdminToast(dialog.toast(pending.user.display_name));
				}}
			/>
		</div>
	);
}
