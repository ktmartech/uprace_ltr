import { useQuery } from "@tanstack/react-query";
import {
	Ban,
	ClipboardCheck,
	LayoutGrid,
	Pencil,
	Scale,
	Settings2,
	ShieldAlert,
	SlidersHorizontal,
} from "lucide-react";
import { Link } from "react-router";
import { Badge } from "@/components/ui/badge";
import { adminCopy } from "@/copy/admin";
import { useMe } from "@/hooks/useMe";
import { adminKeys, fetchAdminEvents } from "@/lib/admin-api";
import { cn } from "@/lib/utils";

export interface OrganizerSidebarProps {
	eventSlug: string;
	className?: string;
}

/**
 * Thẻ lối tắt Ban Tổ Chức hiển thị trên trang chi tiết sự kiện công khai `/events/:slug` (`docs/20 T4.14`).
 */
export function OrganizerSidebar({
	eventSlug,
	className,
}: OrganizerSidebarProps) {
	const me = useMe();
	const isAdmin = me.data?.role === "admin";

	const eventsQuery = useQuery({
		queryKey: adminKeys.events({ tab: "all" }),
		queryFn: () => fetchAdminEvents({ tab: "all" }),
		enabled: isAdmin,
		retry: false,
	});

	if (!isAdmin) {
		return null;
	}

	const matchedEvent =
		eventsQuery.data?.events.find((ev) => ev.slug === eventSlug) ?? null;

	return (
		<aside
			aria-label={adminCopy.organizerSidebar.heading}
			className={cn(
				"rounded-xl border border-brand-100 bg-tint/60 p-4 shadow-xs",
				className,
			)}
		>
			<div className="flex items-start gap-2.5">
				<Settings2
					aria-hidden
					className="mt-0.5 size-4 shrink-0 text-brand-text"
				/>
				<div>
					<h2 className="text-sm font-extrabold text-ink">
						{adminCopy.organizerSidebar.heading}
					</h2>
					<p className="mt-0.5 text-xs text-ink-muted">
						{adminCopy.organizerSidebar.subtitle}
					</p>
				</div>
			</div>

			<div className="mt-3.5 flex flex-col gap-1.5">
				<Link
					to="/admin/events"
					className="flex items-center justify-between rounded-md border border-border bg-surface px-3 py-2 text-xs font-semibold text-ink transition-colors duration-[var(--duration-fast)] hover:bg-subtle"
				>
					<span className="inline-flex items-center gap-2">
						<LayoutGrid aria-hidden className="size-3.5 text-brand-text" />
						<span>{adminCopy.organizerSidebar.manageAllEvents}</span>
					</span>
				</Link>

				{matchedEvent && (
					<>
						<Link
							to={`/admin/events/${matchedEvent.id}?tab=info`}
							className="flex items-center justify-between rounded-md border border-border bg-surface px-3 py-2 text-xs font-semibold text-ink transition-colors duration-[var(--duration-fast)] hover:bg-subtle"
						>
							<span className="inline-flex items-center gap-2">
								<Pencil aria-hidden className="size-3.5 text-brand-text" />
								<span>{adminCopy.organizerSidebar.editEvent}</span>
							</span>
						</Link>

						{matchedEvent.published && (
							<>
								<Link
									to={`/admin/events/${matchedEvent.id}?tab=review`}
									className="flex items-center justify-between rounded-md border border-border bg-surface px-3 py-2 text-xs font-semibold text-ink transition-colors duration-[var(--duration-fast)] hover:bg-subtle"
								>
									<span className="inline-flex items-center gap-2">
										<ClipboardCheck
											aria-hidden
											className="size-3.5 text-brand-text"
										/>
										<span>{adminCopy.organizerSidebar.reviewQueue}</span>
									</span>
									{matchedEvent.pending.review > 0 && (
										<Badge variant="warn" className="tabular-nums">
											{matchedEvent.pending.review}
										</Badge>
									)}
								</Link>

								<Link
									to={`/admin/events/${matchedEvent.id}?tab=reconciliation`}
									className="flex items-center justify-between rounded-md border border-border bg-surface px-3 py-2 text-xs font-semibold text-ink transition-colors duration-[var(--duration-fast)] hover:bg-subtle"
								>
									<span className="inline-flex items-center gap-2">
										<Scale aria-hidden className="size-3.5 text-brand-text" />
										<span>{adminCopy.organizerSidebar.reconciliation}</span>
									</span>
								</Link>

								<Link
									to={`/admin/events/${matchedEvent.id}?tab=suspects`}
									className="flex items-center justify-between rounded-md border border-border bg-surface px-3 py-2 text-xs font-semibold text-ink transition-colors duration-[var(--duration-fast)] hover:bg-subtle"
								>
									<span className="inline-flex items-center gap-2">
										<ShieldAlert
											aria-hidden
											className="size-3.5 text-brand-text"
										/>
										<span>{adminCopy.organizerSidebar.suspects}</span>
									</span>
									{matchedEvent.pending.suspects > 0 && (
										<Badge variant="danger" className="tabular-nums">
											{matchedEvent.pending.suspects}
										</Badge>
									)}
								</Link>

								<Link
									to={`/admin/events/${matchedEvent.id}?tab=blocks`}
									className="flex items-center justify-between rounded-md border border-border bg-surface px-3 py-2 text-xs font-semibold text-ink transition-colors duration-[var(--duration-fast)] hover:bg-subtle"
								>
									<span className="inline-flex items-center gap-2">
										<Ban aria-hidden className="size-3.5 text-brand-text" />
										<span>{adminCopy.organizerSidebar.blocksAppeals}</span>
									</span>
									{matchedEvent.pending.appeals > 0 && (
										<Badge variant="warn" className="tabular-nums">
											{matchedEvent.pending.appeals}
										</Badge>
									)}
								</Link>
							</>
						)}

						<div className="grid grid-cols-2 gap-1.5">
							<Link
								to={`/admin/events/${matchedEvent.id}?tab=boards`}
								className="flex items-center justify-center gap-1.5 rounded-md border border-border bg-surface px-2.5 py-2 text-xs font-semibold text-ink-2 transition-colors duration-[var(--duration-fast)] hover:bg-subtle hover:text-ink"
							>
								<span className="tabular-nums">
									{adminCopy.organizerSidebar.boards(matchedEvent.boards_count)}
								</span>
							</Link>
							<Link
								to={`/admin/events/${matchedEvent.id}?tab=rules`}
								className="flex items-center justify-center gap-1.5 rounded-md border border-border bg-surface px-2.5 py-2 text-xs font-semibold text-ink-2 transition-colors duration-[var(--duration-fast)] hover:bg-subtle hover:text-ink"
							>
								<SlidersHorizontal aria-hidden className="size-3.5" />
								<span>{adminCopy.organizerSidebar.rules}</span>
							</Link>
						</div>
					</>
				)}
			</div>
		</aside>
	);
}
