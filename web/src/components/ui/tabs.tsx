import * as TabsPrimitive from "@radix-ui/react-tabs";
import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

/**
 * Tabs gạch chân khớp `.underline-tabs` / `.tab-btn` của mockup/styles.css trên nền Radix Tabs.
 */
export const Tabs = TabsPrimitive.Root;

export function TabsList({
	className,
	...props
}: ComponentProps<typeof TabsPrimitive.List>) {
	return (
		<TabsPrimitive.List
			className={cn(
				"flex items-center gap-1.5 overflow-x-auto border-b border-border [scrollbar-width:none] [&::-webkit-scrollbar]:hidden",
				className,
			)}
			{...props}
		/>
	);
}

export function TabsTrigger({
	className,
	...props
}: ComponentProps<typeof TabsPrimitive.Trigger>) {
	return (
		<TabsPrimitive.Trigger
			className={cn(
				"group relative inline-flex items-center gap-2 whitespace-nowrap px-4 py-3 text-sm font-semibold text-ink-muted transition-colors duration-[var(--duration-fast)] hover:text-ink focus-visible:-outline-offset-2 data-[state=active]:text-brand-text after:absolute after:inset-x-0 after:-bottom-px after:h-[2.5px] after:rounded-t-xs after:bg-transparent data-[state=active]:after:bg-brand-text [&_svg]:size-4 [&_svg]:shrink-0",
				className,
			)}
			{...props}
		/>
	);
}

export function TabsCount({ className, ...props }: ComponentProps<"span">) {
	return (
		<span
			className={cn(
				"rounded-pill bg-muted px-1.5 py-0.5 text-xs font-bold tabular-nums leading-none text-ink-2 group-data-[state=active]:bg-tint group-data-[state=active]:text-brand-text",
				className,
			)}
			{...props}
		/>
	);
}

export function TabsContent({
	className,
	...props
}: ComponentProps<typeof TabsPrimitive.Content>) {
	return <TabsPrimitive.Content className={cn("mt-6", className)} {...props} />;
}
