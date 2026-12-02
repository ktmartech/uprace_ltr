import type { DailyProgressPoint } from "@shared/me";
import { meEventCopy } from "@/copy/me-event";
import { cn } from "@/lib/utils";

export interface DailyKmChartProps {
	daily: readonly DailyProgressPoint[];
	className?: string;
}

function formatDayMonth(isoDate: string): string {
	const parts = isoDate.split("-");
	if (parts.length === 3 && parts[2] && parts[1]) {
		return `${parts[2]}/${parts[1]}`;
	}
	return isoDate;
}

function formatBarKm(km: number): string {
	if (!Number.isFinite(km) || km <= 0) return "0";
	return String(Number(km.toFixed(2)));
}

export function isSundayIsoDate(isoDate: string): boolean {
	return new Date(`${isoDate}T00:00:00Z`).getUTCDay() === 0;
}

/**
 * Biểu đồ cột CSS thuần 14 ngày gần nhất (`docs/19 §8.15`, không dùng thư viện chart).
 * Chủ nhật (`getUTCDay() === 0`) dùng `bg-brand-600`, ngày thường dùng `bg-brand-500/75`, ngày 0 km dùng `bg-muted` (cao tối thiểu 4px).
 */
export function DailyKmChart({ daily, className }: DailyKmChartProps) {
	if (daily.length === 0) {
		return (
			<p className="py-4 text-xs text-ink-muted">{meEventCopy.chart.empty}</p>
		);
	}

	const maxDayKm = Math.max(...daily.map((d) => d.points_km), 15);

	return (
		<div className={cn("w-full", className)}>
			<div className="flex flex-wrap items-center justify-between gap-2 text-xs text-ink-muted">
				<span>{meEventCopy.chart.heading}</span>
				<div className="inline-flex items-center gap-3">
					<span className="inline-flex items-center gap-1.5">
						<span
							aria-hidden
							className="inline-block size-2.5 rounded-xs bg-brand-600"
						/>
						<span>{meEventCopy.chart.sundayLegend}</span>
					</span>
					<span className="inline-flex items-center gap-1.5">
						<span
							aria-hidden
							className="inline-block size-2.5 rounded-xs bg-brand-500/75"
						/>
						<span>{meEventCopy.chart.weekdayLegend}</span>
					</span>
				</div>
			</div>

			<div className="overflow-x-auto">
				<ul
					aria-label={meEventCopy.chart.ariaLabel}
					className="grid h-32 min-w-112 grid-cols-14 items-end gap-1.5 pt-4 sm:min-w-0"
				>
					{daily.map((point) => {
						const sunday = isSundayIsoDate(point.date);
						const isEmpty = point.points_km <= 0;
						const heightPx = isEmpty
							? 4
							: Math.max(12, Math.round((point.points_km / maxDayKm) * 86));
						const ddMm = formatDayMonth(point.date);
						const kmText = formatBarKm(point.points_km);
						const accessibleLabel = meEventCopy.chart.barLabel(
							ddMm,
							kmText,
							sunday,
						);

						return (
							<li
								key={point.date}
								title={accessibleLabel}
								aria-label={accessibleLabel}
								data-sunday={sunday ? "true" : "false"}
								className="flex h-full flex-col items-center justify-end gap-1.5"
							>
								<div
									aria-hidden
									className={cn(
										"min-h-1 w-full max-w-6 rounded-t-xs transition-transform duration-[var(--duration-fast)] ease-spring",
										isEmpty
											? "bg-muted"
											: sunday
												? "bg-brand-600"
												: "bg-brand-500/75",
									)}
									style={{ height: `${heightPx}px` }}
								/>
								<span
									className={cn(
										"text-xs leading-none tabular-nums",
										sunday ? "font-bold text-brand-text" : "text-ink-muted",
									)}
								>
									{ddMm}
								</span>
							</li>
						);
					})}
				</ul>
			</div>
		</div>
	);
}
