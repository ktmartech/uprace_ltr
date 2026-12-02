import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

/**
 * Nút bấm chuẩn hoá theo mockup/styles.css (.btn-primary, .btn-outline, .btn-danger, .btn-strava).
 * Biến thể `strava` chỉ dùng cho Connect / Powered by Strava / View on Strava (rule 04).
 */
export const buttonVariants = cva(
	"inline-flex items-center justify-center gap-2 whitespace-nowrap font-semibold transition-all duration-[var(--duration-fast)] ease-spring active:enabled:scale-[0.985] active:enabled:translate-y-px disabled:pointer-events-none disabled:opacity-50 [&_svg]:size-4 [&_svg]:shrink-0",
	{
		variants: {
			variant: {
				primary: "bg-brand-600 text-white hover:bg-brand-700",
				outline: "border border-border bg-surface text-ink hover:bg-subtle",
				danger: "bg-danger text-white hover:opacity-90",
				strava:
					"bg-strava font-bold text-white shadow-sm hover:bg-strava-hover",
				ghost: "text-ink-2 hover:bg-muted hover:text-ink",
				subtle: "bg-tint text-brand-text hover:bg-tint-hover",
			},
			size: {
				sm: "h-8 rounded-sm px-3 text-xs",
				md: "h-10 rounded-md px-4 text-sm",
				lg: "h-12 rounded-md px-6 text-base",
			},
		},
		defaultVariants: { variant: "primary", size: "md" },
	},
);

export interface ButtonProps
	extends ComponentProps<"button">,
		VariantProps<typeof buttonVariants> {
	asChild?: boolean;
}

export function Button({
	className,
	variant,
	size,
	asChild = false,
	type,
	...props
}: ButtonProps) {
	const Comp = asChild ? Slot : "button";
	return (
		<Comp
			className={cn(buttonVariants({ variant, size }), className)}
			type={asChild ? undefined : (type ?? "button")}
			{...props}
		/>
	);
}
