import { eventCoverUrl } from "@shared/event-cover";
import type { EventStatus, EventSummary } from "@shared/events";
import { Calendar, Footprints, Mountain, Users } from "lucide-react";
import { type KeyboardEvent, useId } from "react";
import { Link, useNavigate } from "react-router";
import { EventCover } from "@/components/events/EventCover";
import {
	Badge,
	StatusPill,
	type StatusPillStatus,
} from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { eventsCopy } from "@/copy/events";
import { cn } from "@/lib/utils";

const intFormatter = new Intl.NumberFormat("vi-VN");
const kmFormatter = new Intl.NumberFormat("vi-VN", {
	minimumFractionDigits: 0,
	maximumFractionDigits: 1,
});

export function formatInt(value: number): string {
	return intFormatter.format(Math.round(value));
}

export function formatKm(value: number): string {
	return kmFormatter.format(value);
}

export function mapEventStatusToPill(status: EventStatus): StatusPillStatus {
	if (status === "running") return "running";
	if (status === "grace") return "grace";
	if (status === "upcoming") return "upcoming";
	return "ended";
}

export function formatEventStatusLabel(
	status: EventStatus,
	graceHours: number,
): string {
	if (status === "running") return eventsCopy.status.running;
	if (status === "grace") return eventsCopy.status.graceWithHours(graceHours);
	if (status === "upcoming") return eventsCopy.status.upcoming;
	if (status === "awaiting_finalize") return eventsCopy.status.awaitingFinalize;
	if (status === "finalized") return eventsCopy.status.finalized;
	return eventsCopy.status.draft;
}

export function deriveEventCode(slug: string): string {
	const cleaned = slug
		.trim()
		.toUpperCase()
		.replace(/[^A-Z0-9-]+/g, "");
	if (cleaned.length <= 8) return cleaned || "CLB";
	const parts = cleaned.split("-").filter(Boolean);
	if (parts.length <= 1) return cleaned.slice(0, 8);
	const compact = parts
		.map((part) => (/^\d+$/.test(part) ? part.slice(-2) : (part[0] ?? "")))
		.join("");
	return (compact || cleaned).slice(0, 8);
}

const DEFAULT_EVENT_TIMEZONE = "Asia/Ho_Chi_Minh";
const dateShortFormatters = new Map<string, Intl.DateTimeFormat>();
const dateTimeShortFormatters = new Map<string, Intl.DateTimeFormat>();

const DATE_SHORT_OPTIONS: Intl.DateTimeFormatOptions = {
	day: "2-digit",
	month: "2-digit",
	year: "numeric",
};

const DATE_TIME_SHORT_OPTIONS: Intl.DateTimeFormatOptions = {
	day: "2-digit",
	month: "2-digit",
	year: "numeric",
	hour: "2-digit",
	minute: "2-digit",
	hour12: false,
};

function getCachedDateFormatter(
	cache: Map<string, Intl.DateTimeFormat>,
	timezone: string,
	options: Intl.DateTimeFormatOptions,
): Intl.DateTimeFormat {
	const key = timezone.trim() || DEFAULT_EVENT_TIMEZONE;
	const cached = cache.get(key);
	if (cached) return cached;
	try {
		const formatter = new Intl.DateTimeFormat("vi-VN", {
			...options,
			timeZone: key,
		});
		cache.set(key, formatter);
		return formatter;
	} catch {
		const fallback =
			cache.get(DEFAULT_EVENT_TIMEZONE) ??
			new Intl.DateTimeFormat("vi-VN", {
				...options,
				timeZone: DEFAULT_EVENT_TIMEZONE,
			});
		cache.set(DEFAULT_EVENT_TIMEZONE, fallback);
		return fallback;
	}
}

export function formatDateShort(epochSec: number, timezone: string): string {
	const fmt = getCachedDateFormatter(
		dateShortFormatters,
		timezone,
		DATE_SHORT_OPTIONS,
	);
	return fmt.format(new Date(epochSec * 1000));
}

export function formatDateTimeShort(
	epochSec: number,
	timezone: string,
): string {
	const fmt = getCachedDateFormatter(
		dateTimeShortFormatters,
		timezone,
		DATE_TIME_SHORT_OPTIONS,
	);
	return fmt.format(new Date(epochSec * 1000));
}

export function formatEventDateRange(
	startAtSec: number,
	endAtSec: number,
	timezone: string,
): string {
	return `${formatDateShort(startAtSec, timezone)} – ${formatDateShort(endAtSec, timezone)}`;
}

export function formatEventFullRange(
	startAtSec: number,
	endAtSec: number,
	timezone: string,
): string {
	return `${formatDateTimeShort(startAtSec, timezone)} – ${formatDateTimeShort(endAtSec, timezone)}`;
}

export function resolveSportFlags(sports?: readonly string[]): {
	hasRunOrWalk: boolean;
	hasTrail: boolean;
} {
	if (!sports || sports.length === 0) {
		return { hasRunOrWalk: true, hasTrail: false };
	}
	let hasRunOrWalk = false;
	let hasTrail = false;
	for (const raw of sports) {
		const lower = raw.toLowerCase();
		if (lower.includes("trail") || lower === "hike") {
			hasTrail = true;
		} else {
			hasRunOrWalk = true;
		}
	}
	if (!hasRunOrWalk && !hasTrail) {
		hasRunOrWalk = true;
	}
	return { hasRunOrWalk, hasTrail };
}

export function formatEventSports(sports?: readonly string[]): string {
	if (!sports || sports.length === 0) {
		return eventsCopy.sports.run;
	}
	const labels = new Set<string>();
	for (const raw of sports) {
		const lower = raw.toLowerCase();
		if (lower.includes("trail")) {
			labels.add(eventsCopy.sports.trail);
		} else if (lower.includes("walk") || lower === "hike") {
			labels.add(eventsCopy.sports.walk);
		} else {
			labels.add(eventsCopy.sports.run);
		}
	}
	return [...labels].join(", ") || eventsCopy.sports.run;
}

export interface EventCardProps {
	event: EventSummary;
	className?: string;
}

/**
 * Thẻ sự kiện tương tác khớp `renderEventCard` (`mockup/app.js:1012`),
 * hỗ trợ điều hướng chuột + bàn phím (`Enter` / `Space`).
 */
export function EventCard({ event, className }: EventCardProps) {
	const navigate = useNavigate();
	const statusId = useId();
	const joinedId = useId();
	const detailsId = useId();
	const to = `/events/${encodeURIComponent(event.slug)}`;
	const { hasRunOrWalk, hasTrail } = resolveSportFlags(event.sports);
	const describedBy = event.joined
		? `${statusId} ${joinedId} ${detailsId}`
		: `${statusId} ${detailsId}`;

	const handleKeyDown = (e: KeyboardEvent<HTMLAnchorElement>) => {
		if (e.key === " ") {
			e.preventDefault();
			navigate(to);
		}
	};

	return (
		<article
			className={cn(
				"group flex flex-col overflow-hidden rounded-lg border border-border bg-surface text-ink shadow-sm transition-shadow duration-[var(--duration-fast)] hover:shadow-md",
				className,
			)}
		>
			<Link
				to={to}
				aria-label={eventsCopy.card.openAriaLabel(event.name)}
				aria-describedby={describedBy}
				onKeyDown={handleKeyDown}
				className="flex flex-1 flex-col focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-600"
			>
				<div className="relative aspect-[16/9] overflow-hidden bg-tint">
					<StatusPill
						id={statusId}
						status={mapEventStatusToPill(event.status)}
						className="absolute top-2.5 left-2.5 z-10 shadow-xs"
					>
						{formatEventStatusLabel(event.status, event.grace_hours)}
					</StatusPill>

					<span
						title={eventsCopy.sports.badgeTitle}
						className="absolute top-2.5 right-2.5 z-10 inline-flex h-8.5 min-w-8.5 items-center justify-center gap-1 rounded-pill border border-border-subtle bg-surface/95 px-2 text-brand-text shadow-xs"
					>
						{hasRunOrWalk && <Footprints aria-hidden className="size-4" />}
						{hasTrail && <Mountain aria-hidden className="size-4" />}
					</span>

					<EventCover
						src={
							event.cover_version
								? eventCoverUrl(event.slug, event.cover_version)
								: null
						}
						category={event.category}
						title={event.name}
						code={deriveEventCode(event.slug)}
					/>
				</div>

				<div className="flex flex-1 flex-col p-4">
					<div className="mb-2.5 flex flex-wrap items-center justify-between gap-1.5">
						<span className="rounded-xs bg-muted px-2.5 py-0.5 text-xs font-semibold text-ink-2">
							{eventsCopy.categories[event.category]}
						</span>
						{event.joined && (
							<Badge id={joinedId} variant="ok">
								{eventsCopy.card.joinedBadge}
							</Badge>
						)}
					</div>

					<h3 className="mb-3 line-clamp-2 min-h-[2.75rem] text-base leading-snug font-bold text-ink">
						{event.name}
					</h3>

					<div
						id={detailsId}
						className="mt-auto mb-4 flex flex-col gap-1.5 text-xs text-ink-muted"
					>
						<div className="flex items-center gap-2">
							<Calendar
								aria-hidden
								className="size-3.5 shrink-0 text-brand-text"
							/>
							<span className="tabular-nums">
								{formatEventDateRange(
									event.start_at,
									event.end_at,
									event.timezone,
								)}
							</span>
						</div>
						<div className="flex items-center gap-2">
							<Users
								aria-hidden
								className="size-3.5 shrink-0 text-brand-text"
							/>
							<span>
								<strong className="font-bold text-ink-2 tabular-nums">
									{formatInt(event.participant_count)}
								</strong>{" "}
								{eventsCopy.card.participantsSuffix}
							</span>
						</div>
					</div>

					<span
						className={cn(
							buttonVariants({ variant: "primary", size: "md" }),
							"w-full group-hover:bg-brand-700",
						)}
					>
						{eventsCopy.card.viewDetailCta}
					</span>
				</div>
			</Link>
		</article>
	);
}
