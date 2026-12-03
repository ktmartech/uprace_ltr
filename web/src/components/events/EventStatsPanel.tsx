import { useQuery } from "@tanstack/react-query";
import { useId } from "react";
import { formatInt } from "@/components/events/EventCard";
import { eventsCopy } from "@/copy/events";
import { eventKeys, fetchEventStats } from "@/lib/api";
import { cn } from "@/lib/utils";

function formatDayMonth(isoDate: string): string {
	const [, month, day] = isoDate.split("-");
	return `${day}/${month}`;
}

/**
 * Biểu đồ km 14 ngày + tỷ lệ hợp lệ của một sự kiện, trong tab Tổng quan (`docs/14`).
 * Tự ẩn khi API lỗi hoặc giải chưa bắt đầu.
 */
export function EventStatsPanel({ slug }: { slug: string }) {
	const headingId = useId();
	const { data } = useQuery({
		queryKey: eventKeys.stats(slug),
		queryFn: () => fetchEventStats(slug),
		staleTime: 60_000,
		retry: false,
	});

	if (!data || data.km_14d.length === 0) {
		return null;
	}

	const maxDayKm = Math.max(15, ...data.km_14d.map((day) => day.km));

	return (
		<section
			aria-labelledby={headingId}
			className="mb-7 rounded-lg border border-border bg-surface p-4 sm:p-5"
		>
			<div className="flex flex-wrap items-center justify-between gap-2">
				<h2 id={headingId} className="text-base font-bold text-ink">
					{eventsCopy.eventStats.title}
				</h2>
				<div className="inline-flex items-center gap-3 text-xs text-ink-muted">
					<span className="inline-flex items-center gap-1.5">
						<span
							aria-hidden
							className="inline-block size-2.5 rounded-xs bg-brand-600"
						/>
						<span>{eventsCopy.eventStats.sundayLegend}</span>
					</span>
					<span className="inline-flex items-center gap-1.5">
						<span
							aria-hidden
							className="inline-block size-2.5 rounded-xs bg-brand-500/75"
						/>
						<span>{eventsCopy.eventStats.weekdayLegend}</span>
					</span>
				</div>
			</div>
			<p className="mt-1 text-xs text-ink-muted tabular-nums">
				{eventsCopy.eventStats.validRate(
					Math.round(data.valid_rate * 100),
					formatInt(data.valid_activities),
					formatInt(data.activities),
				)}
			</p>

			<div className="mt-2 overflow-x-auto overflow-y-hidden">
				<ul
					aria-label={eventsCopy.eventStats.chartAriaLabel}
					className="flex h-32 min-w-136 gap-1.5 pt-3 sm:min-w-0"
				>
					{data.km_14d.map((day) => {
						const isEmpty = day.km <= 0;
						const heightPx = isEmpty
							? 4
							: Math.max(10, Math.round((day.km / maxDayKm) * 84));
						const ddMm = formatDayMonth(day.date);
						const label = eventsCopy.eventStats.barLabel(
							ddMm,
							formatInt(day.km),
							day.sunday,
						);
						return (
							<li
								key={day.date}
								title={label}
								aria-label={label}
								data-sunday={day.sunday ? "true" : "false"}
								className="flex min-w-0 flex-1 flex-col items-center justify-end gap-1"
							>
								<div
									aria-hidden
									className={cn(
										"w-full max-w-6 rounded-t-xs",
										isEmpty
											? "bg-muted"
											: day.sunday
												? "bg-brand-600"
												: "bg-brand-500/75",
									)}
									style={{ height: `${heightPx}px` }}
								/>
								<span
									className={cn(
										"text-xs leading-none tabular-nums",
										day.sunday ? "font-bold text-brand-text" : "text-ink-muted",
									)}
								>
									{ddMm}
								</span>
							</li>
						);
					})}
				</ul>
			</div>
		</section>
	);
}
