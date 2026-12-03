import type { AdminEventListItem } from "@shared/admin";
import { useQuery } from "@tanstack/react-query";
import {
	ArrowRight,
	Ban,
	ClipboardCheck,
	Flag,
	LayoutGrid,
	type LucideIcon,
	Pencil,
	Scale,
	ShieldAlert,
	SlidersHorizontal,
	UserCog,
	Users,
} from "lucide-react";
import { Link } from "react-router";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { adminCopy } from "@/copy/admin";
import { useMe } from "@/hooks/useMe";
import { adminKeys, fetchAdminEvents } from "@/lib/admin-api";
import { cn } from "@/lib/utils";

export interface OrganizerSidebarProps {
	eventSlug: string;
	className?: string;
}

const copy = adminCopy.organizerSidebar;

interface OpsTile {
	readonly tab: string;
	readonly icon: LucideIcon;
	readonly label: string;
	readonly hint: string;
	readonly pending: number;
	readonly pendingHint: (count: number) => string;
	readonly tone: "warn" | "danger";
}

function opsTiles(event: AdminEventListItem): readonly OpsTile[] {
	return [
		{
			tab: "review",
			icon: ClipboardCheck,
			label: copy.reviewQueue,
			hint: copy.reviewIdle,
			pending: event.pending.review,
			pendingHint: copy.reviewPending,
			tone: "warn",
		},
		{
			tab: "suspects",
			icon: ShieldAlert,
			label: copy.suspects,
			hint: copy.suspectsIdle,
			pending: event.pending.suspects,
			pendingHint: copy.suspectsPending,
			tone: "danger",
		},
		{
			tab: "blocks",
			icon: Ban,
			label: copy.blocksAppeals,
			hint: copy.appealsIdle,
			pending: event.pending.appeals,
			pendingHint: copy.appealsPending,
			tone: "warn",
		},
		{
			tab: "reconciliation",
			icon: Scale,
			label: copy.reconciliation,
			hint: copy.reconciliationHint,
			pending: 0,
			pendingHint: () => copy.reconciliationHint,
			tone: "warn",
		},
	];
}

function OpsTileLink({ eventId, tile }: { eventId: number; tile: OpsTile }) {
	const Icon = tile.icon;
	const hasPending = tile.pending > 0;
	const danger = tile.tone === "danger";
	return (
		<Link
			to={`/admin/events/${eventId}?tab=${tile.tab}`}
			className={cn(
				"group flex min-h-16 flex-col items-start gap-2 rounded-md border bg-surface p-3 transition-colors duration-[var(--duration-fast)] hover:bg-subtle sm:flex-row sm:items-center sm:gap-3",
				!hasPending && "border-border",
				hasPending && (danger ? "border-danger-border" : "border-warn-border"),
			)}
		>
			<span
				aria-hidden
				className={cn(
					"grid size-9 shrink-0 place-items-center rounded-sm",
					!hasPending && "bg-tint text-brand-text",
					hasPending &&
						(danger
							? "bg-danger-bg text-danger-text"
							: "bg-warn-bg text-warn-text"),
				)}
			>
				<Icon className="size-4" />
			</span>
			<span className="min-w-0 flex-1">
				<span className="block text-sm font-bold text-ink">{tile.label}</span>
				<span
					className={cn(
						"block text-xs",
						!hasPending && "text-ink-muted",
						hasPending &&
							cn(
								"font-semibold",
								danger ? "text-danger-text" : "text-warn-text",
							),
					)}
				>
					{hasPending ? tile.pendingHint(tile.pending) : tile.hint}
				</span>
			</span>
			<ArrowRight
				aria-hidden
				className="hidden size-4 shrink-0 text-ink-faint transition-transform sm:block duration-[var(--duration-fast)] group-hover:translate-x-0.5 motion-reduce:transition-none"
			/>
		</Link>
	);
}

/**
 * Bảng lối tắt Ban Tổ Chức trên trang chi tiết sự kiện `/events/:slug` (`docs/20 T4.14`):
 * việc vận hành (kèm số đang chờ) tách khỏi phần thiết lập.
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

	const event =
		eventsQuery.data?.events.find((ev) => ev.slug === eventSlug) ?? null;
	const pendingTotal = event
		? event.pending.review + event.pending.suspects + event.pending.appeals
		: 0;

	const setupLinks = event
		? [
				{ tab: "info", icon: Pencil, label: copy.editEvent },
				{ tab: "rules", icon: SlidersHorizontal, label: copy.rules },
				{ tab: "boards", icon: Flag, label: copy.boards(event.boards_count) },
				...(event.published
					? [{ tab: "members", icon: Users, label: copy.members }]
					: []),
			]
		: [];

	return (
		<aside
			aria-label={copy.heading}
			className={cn(
				"rounded-lg border border-brand-100 bg-tint/60 p-4",
				className,
			)}
		>
			<div className="flex flex-wrap items-center justify-between gap-2">
				<div className="flex flex-wrap items-center gap-2">
					<UserCog aria-hidden className="size-4 shrink-0 text-brand-text" />
					<h2 className="text-sm font-extrabold text-ink">{copy.heading}</h2>
					{event?.published && (
						<Badge
							variant={pendingTotal > 0 ? "warn" : "ok"}
							className="tabular-nums"
						>
							{pendingTotal > 0
								? copy.pendingTotal(pendingTotal)
								: copy.nothingPending}
						</Badge>
					)}
				</div>
				<Button variant="ghost" size="sm" asChild>
					<Link to="/admin/events">
						<LayoutGrid aria-hidden />
						<span>{copy.manageAllEvents}</span>
					</Link>
				</Button>
			</div>

			{eventsQuery.isPending && (
				<div aria-hidden className="mt-3 grid grid-cols-2 gap-2 lg:grid-cols-4">
					{["a", "b", "c", "d"].map((key) => (
						<div
							key={key}
							className="h-16 animate-pulse rounded-md bg-muted motion-reduce:animate-none"
						/>
					))}
				</div>
			)}

			{eventsQuery.isError && (
				<div
					role="alert"
					className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-danger-text"
				>
					<span>{copy.loadFailed}</span>
					<Button
						variant="outline"
						size="sm"
						onClick={() => void eventsQuery.refetch()}
					>
						{copy.retry}
					</Button>
				</div>
			)}

			{event?.published && (
				<div className="mt-3 grid grid-cols-2 gap-2 lg:grid-cols-4">
					{opsTiles(event).map((tile) => (
						<OpsTileLink key={tile.tab} eventId={event.id} tile={tile} />
					))}
				</div>
			)}

			{event && (
				<nav
					aria-label={copy.setupLabel}
					className="mt-3 flex flex-wrap items-center gap-2"
				>
					<span className="mr-1 text-xs font-semibold text-ink-muted">
						{copy.setupLabel}
					</span>
					{setupLinks.map(({ tab, icon: Icon, label }) => (
						<Button key={tab} variant="outline" size="sm" asChild>
							<Link to={`/admin/events/${event.id}?tab=${tab}`}>
								<Icon aria-hidden />
								<span className="tabular-nums">{label}</span>
							</Link>
						</Button>
					))}
				</nav>
			)}
		</aside>
	);
}
