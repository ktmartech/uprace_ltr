import type { EventSummary } from "@shared/events";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useId, useMemo, useState } from "react";
import { EventCard } from "@/components/events/EventCard";
import { eventsCopy } from "@/copy/events";
import { cn } from "@/lib/utils";

export interface FeaturedCarouselProps {
	events: readonly EventSummary[];
}

/**
 * Khu vực "Sự kiện nổi bật" nền xanh khớp `.featured-showcase` (`mockup/app.js:1142`),
 * ưu tiên sự kiện `featured`, tự động lùi về 3 sự kiện đầu nếu chưa gắn cờ `featured`.
 */
export function FeaturedCarousel({ events }: FeaturedCarouselProps) {
	const headingId = useId();
	const pool = useMemo(() => {
		const featuredOnly = events.filter((e) => e.featured);
		return featuredOnly.length > 0 ? featuredOnly : events.slice(0, 3);
	}, [events]);

	const [offset, setOffset] = useState(0);

	if (pool.length === 0) {
		return null;
	}

	const safeOffset = offset % pool.length;
	const visibleCount = Math.min(3, pool.length);
	const orderedFeatured: EventSummary[] = [];
	for (let i = 0; i < visibleCount; i++) {
		const item = pool[(safeOffset + i) % pool.length];
		if (item) orderedFeatured.push(item);
	}

	const canCycle = pool.length > 1;

	const handlePrev = () => {
		if (!canCycle) return;
		setOffset((prev) => (prev - 1 + pool.length) % pool.length);
	};

	const handleNext = () => {
		if (!canCycle) return;
		setOffset((prev) => (prev + 1) % pool.length);
	};

	return (
		<section
			aria-labelledby={headingId}
			className="relative overflow-hidden rounded-2xl bg-linear-to-br from-brand-800 via-brand-600 to-brand-500 p-5 text-white shadow-lg md:p-8"
		>
			<span
				aria-hidden="true"
				className="pointer-events-none absolute -top-9 -right-5 font-display text-[12rem] leading-none font-black tracking-tighter text-white/6 italic select-none md:text-[15rem]"
			>
				UR
			</span>

			<div className="relative z-10 mb-5 flex items-start justify-between gap-4">
				<div>
					<h2
						id={headingId}
						className="flex items-center gap-2.5 font-display text-xl font-bold tracking-tight text-white sm:text-2xl"
					>
						<span
							aria-hidden
							className="h-5.5 w-1 shrink-0 rounded-xs bg-white"
						/>
						<span>{eventsCopy.featured.title}</span>
					</h2>
					<p className="mt-1.5 text-sm text-white/85">
						{eventsCopy.featured.subtitle}
					</p>
				</div>

				<div className="flex shrink-0 items-center gap-2">
					<button
						type="button"
						onClick={handlePrev}
						disabled={!canCycle}
						aria-label={eventsCopy.featured.prevAria}
						className="grid size-9 place-items-center rounded-full bg-surface text-ink shadow-xs transition-transform duration-[var(--duration-fast)] ease-spring hover:bg-subtle active:enabled:scale-95 disabled:pointer-events-none disabled:opacity-45"
					>
						<ChevronLeft aria-hidden className="size-4" />
					</button>
					<button
						type="button"
						onClick={handleNext}
						disabled={!canCycle}
						aria-label={eventsCopy.featured.nextAria}
						className="grid size-9 place-items-center rounded-full bg-surface text-ink shadow-xs transition-transform duration-[var(--duration-fast)] ease-spring hover:bg-subtle active:enabled:scale-95 disabled:pointer-events-none disabled:opacity-45"
					>
						<ChevronRight aria-hidden className="size-4" />
					</button>
				</div>
			</div>

			<div className="relative z-10 grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
				{orderedFeatured.map((ev) => (
					<EventCard key={ev.slug} event={ev} />
				))}
			</div>

			<div
				aria-hidden="true"
				className="relative z-10 mt-5 flex items-center justify-center gap-1.5"
			>
				{pool.map((ev, idx) => (
					<span
						key={ev.slug}
						className={cn(
							"h-1.5 rounded-pill transition-all duration-[var(--duration-normal)] ease-spring",
							idx === safeOffset ? "w-5.5 bg-white" : "w-1.5 bg-white/35",
						)}
					/>
				))}
			</div>
		</section>
	);
}
