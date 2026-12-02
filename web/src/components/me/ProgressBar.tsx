import { cn } from "@/lib/utils";

export interface ProgressBarProps {
	value: number;
	max: number;
	ariaLabel: string;
	variant?: "emerald" | "brand";
	className?: string;
}

/**
 * Thanh tiến độ chuẩn WCAG (`role="progressbar"`), khớp `.progress-track` / `.progress-fill` của mockup.
 * Chỉ dùng design token (`bg-ok`, `bg-brand-600`, `bg-muted`).
 */
export function ProgressBar({
	value,
	max,
	ariaLabel,
	variant = "brand",
	className,
}: ProgressBarProps) {
	const safeValue = Number.isFinite(value) ? Math.max(0, value) : 0;
	const safeMax = Number.isFinite(max) ? Math.max(0, max) : 0;
	const percentage =
		safeMax > 0
			? Math.min(100, Math.max(0, Math.round((safeValue / safeMax) * 100)))
			: safeValue > 0
				? 100
				: 0;

	return (
		<div
			role="progressbar"
			aria-label={ariaLabel}
			aria-valuenow={percentage}
			aria-valuemin={0}
			aria-valuemax={100}
			className={cn(
				"h-2.5 w-full overflow-hidden rounded-pill bg-muted",
				className,
			)}
		>
			<div
				className={cn(
					"h-full rounded-pill transition-[width] duration-[var(--duration-normal)] ease-spring",
					variant === "emerald" ? "bg-ok" : "bg-brand-600",
				)}
				style={{ width: `${percentage}%` }}
			/>
		</div>
	);
}
