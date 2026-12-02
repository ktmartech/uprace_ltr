import { type ReactNode, useId } from "react";
import { cn } from "@/lib/utils";

export interface SegmentedOption<T extends string = string> {
	value: T;
	label: ReactNode;
	icon?: ReactNode;
	count?: number;
	disabled?: boolean;
}

export interface SegmentedControlProps<T extends string = string> {
	options: readonly SegmentedOption<T>[];
	value: T;
	onValueChange: (value: T) => void;
	ariaLabel: string;
	/** `brand`: pill xanh như chuyển chế độ BXH; `surface`: thẻ nổi như bộ lọc nhật ký (.seg-tabs). */
	variant?: "brand" | "surface";
	size?: "sm" | "md";
	className?: string;
}

/**
 * Nhóm nút phân đoạn dùng `<fieldset>` + `<input type="radio">` ngữ nghĩa chuẩn WCAG,
 * thay thế `.sim-pill` và `.seg-tabs` của mockup.
 */
export function SegmentedControl<T extends string = string>({
	options,
	value,
	onValueChange,
	ariaLabel,
	variant = "brand",
	size = "md",
	className,
}: SegmentedControlProps<T>) {
	const groupName = useId();

	return (
		<fieldset
			aria-label={ariaLabel}
			className={cn(
				"inline-flex max-w-full items-center gap-1 overflow-x-auto rounded-md border-0 bg-muted p-1",
				className,
			)}
		>
			{options.map((opt) => {
				const active = opt.value === value;
				return (
					<label
						key={opt.value}
						className={cn(
							"inline-flex cursor-pointer items-center gap-1.5 whitespace-nowrap font-semibold transition-all duration-[var(--duration-fast)] ease-spring focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-brand-600 has-disabled:pointer-events-none has-disabled:opacity-50 [&_svg]:size-3.5 [&_svg]:shrink-0",
							size === "sm"
								? "rounded-sm px-2.5 py-1 text-xs"
								: "rounded-sm px-3 py-1.5 text-xs sm:text-sm",
							active
								? variant === "brand"
									? "bg-brand-600 text-white shadow-xs"
									: "bg-surface text-brand-text shadow-xs"
								: "text-ink-2 hover:text-ink",
						)}
					>
						<input
							type="radio"
							name={groupName}
							value={opt.value}
							checked={active}
							disabled={opt.disabled}
							onChange={() => onValueChange(opt.value)}
							className="sr-only"
						/>
						{opt.icon}
						<span>{opt.label}</span>
						{opt.count !== undefined && (
							<span
								className={cn(
									"rounded-pill px-1.5 py-0.5 text-xs font-bold tabular-nums leading-none",
									active
										? variant === "brand"
											? "bg-white/20 text-white"
											: "bg-tint text-brand-text"
										: "bg-surface/80 text-ink-2",
								)}
							>
								{opt.count}
							</span>
						)}
					</label>
				);
			})}
		</fieldset>
	);
}
