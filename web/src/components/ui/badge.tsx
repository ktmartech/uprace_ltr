import { cva, type VariantProps } from "class-variance-authority";
import {
	Activity,
	Ban,
	Calendar,
	CircleAlert,
	CircleCheck,
	Clock,
	Lock,
} from "lucide-react";
import type { ComponentProps, ReactNode } from "react";
import { cn } from "@/lib/utils";

/** Huy hiệu trạng thái khớp .badge-* của mockup/styles.css. */
export const badgeVariants = cva(
	"inline-flex items-center gap-1 whitespace-nowrap rounded-pill border px-2 py-0.5 text-xs font-bold leading-tight [&_svg]:size-3.5 [&_svg]:shrink-0",
	{
		variants: {
			variant: {
				ok: "border-ok-border bg-ok-bg text-ok-text",
				warn: "border-warn-border bg-warn-bg text-warn-text",
				danger: "border-danger-border bg-danger-bg text-danger-text",
				blue: "border-brand-100 bg-tint text-brand-text",
				neutral: "border-border bg-muted text-ink-2",
			},
		},
		defaultVariants: { variant: "neutral" },
	},
);

export interface BadgeProps
	extends ComponentProps<"span">,
		VariantProps<typeof badgeVariants> {}

export function Badge({ className, variant, ...props }: BadgeProps) {
	return (
		<span className={cn(badgeVariants({ variant }), className)} {...props} />
	);
}

const statusPillVariants = cva(
	"inline-flex items-center gap-1.5 whitespace-nowrap rounded-pill px-2.5 py-1 text-xs font-bold leading-tight tabular-nums [&_svg]:size-3.5 [&_svg]:shrink-0",
	{
		variants: {
			status: {
				ok: "border border-ok-border bg-ok-bg text-ok-text",
				warn: "border border-warn-border bg-warn-bg text-warn-text",
				danger: "border border-danger-border bg-danger-bg text-danger-text",
				blocked: "border border-danger-border bg-danger-bg text-danger-text",
				running: "bg-brand-600 text-white",
				grace: "border border-warn-border bg-warn-bg text-warn-text",
				upcoming: "border border-brand-100 bg-tint text-brand-text",
				ended: "border border-border bg-muted text-ink-2",
				neutral: "border border-border bg-muted text-ink-2",
			},
		},
		defaultVariants: { status: "neutral" },
	},
);

export type StatusPillStatus = NonNullable<
	VariantProps<typeof statusPillVariants>["status"]
>;

const DEFAULT_STATUS_ICONS: Record<StatusPillStatus, typeof CircleCheck> = {
	ok: CircleCheck,
	warn: CircleAlert,
	danger: CircleAlert,
	blocked: Ban,
	running: Activity,
	grace: Clock,
	upcoming: Calendar,
	ended: Lock,
	neutral: CircleCheck,
};

export interface StatusPillProps
	extends Omit<ComponentProps<"span">, "children"> {
	status?: StatusPillStatus;
	/** Icon tuỳ chọn; mặc định luôn gắn icon theo trạng thái để không chỉ dựa vào màu (rule 11 WCAG). */
	icon?: ReactNode;
	children: ReactNode;
}

export function StatusPill({
	status = "neutral",
	icon,
	className,
	children,
	...props
}: StatusPillProps) {
	const DefaultIcon = DEFAULT_STATUS_ICONS[status];
	return (
		<span className={cn(statusPillVariants({ status }), className)} {...props}>
			{icon ?? <DefaultIcon aria-hidden />}
			<span>{children}</span>
		</span>
	);
}
