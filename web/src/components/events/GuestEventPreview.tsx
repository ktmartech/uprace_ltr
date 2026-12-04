import { eventCoverUrl } from "@shared/event-cover";
import { useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";
import {
	formatEventFullRange,
	formatEventSports,
} from "@/components/events/EventCard";
import { EventCover } from "@/components/events/EventCover";
import { ConnectWithStravaButton } from "@/components/StravaBrand";
import { Badge } from "@/components/ui/badge";
import { eventsCopy } from "@/copy/events";
import { membersCopy } from "@/copy/members";
import { fetchEventPreview } from "@/lib/api";

/**
 * Trang xem trước cho khách mở link/QR (BR-37): chỉ siêu dữ liệu sự kiện, không có thông tin VĐV.
 * `fallback` dùng khi không tải được (sự kiện ẩn hoặc không tồn tại).
 */
export function GuestEventPreview({
	slug,
	fallback,
}: {
	slug: string;
	fallback: ReactNode;
}) {
	const preview = useQuery({
		queryKey: ["public", "eventPreview", slug],
		queryFn: () => fetchEventPreview(slug),
		retry: false,
	});

	if (preview.isPending) {
		return <div className="h-64 animate-pulse rounded-lg bg-muted" />;
	}
	if (preview.isError) {
		return fallback;
	}
	const ev = preview.data;

	return (
		<section className="mx-auto max-w-[40rem] rounded-xl border border-border bg-surface p-6 shadow-xs sm:p-7">
			{ev.cover_version && (
				<div className="mb-4 aspect-[16/9] overflow-hidden rounded-lg bg-tint">
					<EventCover
						src={eventCoverUrl(ev.slug, ev.cover_version, "public")}
						category={ev.category}
						title={ev.name}
					/>
				</div>
			)}
			<Badge variant="blue" className="mb-2.5">
				{eventsCopy.categories[ev.category]}
			</Badge>
			<h1 className="font-display text-xl font-extrabold tracking-tight text-ink sm:text-2xl">
				{ev.name}
			</h1>
			<p className="mt-2 text-sm font-semibold text-ink tabular-nums">
				{formatEventFullRange(ev.start_at, ev.end_at, ev.timezone)}
			</p>
			{ev.description && (
				<p className="mt-3 whitespace-pre-line text-sm leading-relaxed text-ink-2">
					{ev.description}
				</p>
			)}
			<ul className="mt-3 space-y-1 text-sm text-ink-2">
				<li>
					{membersCopy.preview.sports}{" "}
					<strong className="text-ink">{formatEventSports(ev.sports)}</strong>
				</li>
				{ev.team_names.length > 0 && (
					<li>
						{membersCopy.preview.teams}{" "}
						<strong className="text-ink">{ev.team_names.join(", ")}</strong>
					</li>
				)}
				<li className="tabular-nums">
					{membersCopy.preview.participants(ev.participant_count)}
				</li>
			</ul>
			<p className="mt-4 rounded-md border border-border-subtle bg-subtle p-3.5 text-xs leading-relaxed text-ink-muted">
				{membersCopy.preview.steps} {eventsCopy.join.guestScopeNote}
			</p>
			<div className="mt-5">
				<ConnectWithStravaButton />
			</div>
		</section>
	);
}
