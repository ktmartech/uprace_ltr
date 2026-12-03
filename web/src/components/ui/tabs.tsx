import * as TabsPrimitive from "@radix-ui/react-tabs";
import { ChevronLeft, ChevronRight } from "lucide-react";
import {
	type ComponentProps,
	useCallback,
	useEffect,
	useRef,
	useState,
} from "react";
import { cn } from "@/lib/utils";

/**
 * Tabs gạch chân trên nền Radix Tabs.
 * Tự động phát hiện tràn ngang trên các dải nhiều tab (vd 9 tab quản trị sự kiện),
 * hiển thị nút cuộn trái/phải và tự đưa tab đang chọn vào vùng nhìn thấy.
 */
export const Tabs = TabsPrimitive.Root;

export function TabsList({
	className,
	ref,
	...props
}: ComponentProps<typeof TabsPrimitive.List>) {
	const internalRef = useRef<HTMLDivElement | null>(null);
	const [canScrollLeft, setCanScrollLeft] = useState(false);
	const [canScrollRight, setCanScrollRight] = useState(false);

	const updateOverflowState = useCallback(() => {
		const el = internalRef.current;
		if (!el) return;
		const maxScrollLeft = el.scrollWidth - el.clientWidth;
		setCanScrollLeft(el.scrollLeft > 2);
		setCanScrollRight(maxScrollLeft - el.scrollLeft > 2);
	}, []);

	const setMergedRef = useCallback(
		(node: HTMLDivElement | null) => {
			internalRef.current = node;
			if (typeof ref === "function") {
				ref(node);
			} else if (ref) {
				ref.current = node;
			}
		},
		[ref],
	);

	useEffect(() => {
		const el = internalRef.current;
		if (!el) return;

		updateOverflowState();

		const scrollActiveIntoView = () => {
			const activeTab = el.querySelector<HTMLElement>('[data-state="active"]');
			if (activeTab && typeof activeTab.scrollIntoView === "function") {
				activeTab.scrollIntoView({
					block: "nearest",
					inline: "nearest",
				});
			}
			updateOverflowState();
		};

		scrollActiveIntoView();

		el.addEventListener("scroll", updateOverflowState, { passive: true });
		window.addEventListener("resize", updateOverflowState);

		const resizeObserver =
			typeof ResizeObserver !== "undefined"
				? new ResizeObserver(() => updateOverflowState())
				: null;
		resizeObserver?.observe(el);

		const mutationObserver =
			typeof MutationObserver !== "undefined"
				? new MutationObserver(() => scrollActiveIntoView())
				: null;
		mutationObserver?.observe(el, {
			subtree: true,
			attributes: true,
			attributeFilter: ["data-state"],
		});

		return () => {
			el.removeEventListener("scroll", updateOverflowState);
			window.removeEventListener("resize", updateOverflowState);
			resizeObserver?.disconnect();
			mutationObserver?.disconnect();
		};
	}, [updateOverflowState]);

	const scrollByOffset = (delta: number) => {
		const el = internalRef.current;
		if (!el) return;
		if (typeof el.scrollBy === "function") {
			el.scrollBy({ left: delta, behavior: "smooth" });
		} else {
			el.scrollLeft += delta;
		}
		updateOverflowState();
	};

	return (
		<div className="relative border-b border-border">
			{canScrollLeft && (
				<div className="pointer-events-none absolute inset-y-0 left-0 z-10 flex items-center bg-linear-to-r from-surface via-surface/95 to-transparent pr-3">
					<button
						type="button"
						tabIndex={-1}
						aria-hidden
						data-testid="tabs-scroll-left"
						onClick={() => scrollByOffset(-220)}
						className="pointer-events-auto grid size-7 place-items-center rounded-full border border-border bg-surface text-ink-2 shadow-xs transition-colors hover:bg-subtle hover:text-ink"
					>
						<ChevronLeft aria-hidden className="size-4" />
					</button>
				</div>
			)}

			<TabsPrimitive.List
				ref={setMergedRef}
				className={cn(
					"flex items-center gap-0.5 overflow-x-auto scroll-smooth [scrollbar-width:none] [&::-webkit-scrollbar]:hidden",
					className,
				)}
				{...props}
			/>

			{canScrollRight && (
				<div className="pointer-events-none absolute inset-y-0 right-0 z-10 flex items-center bg-linear-to-l from-surface via-surface/95 to-transparent pl-3">
					<button
						type="button"
						tabIndex={-1}
						aria-hidden
						data-testid="tabs-scroll-right"
						onClick={() => scrollByOffset(220)}
						className="pointer-events-auto grid size-7 place-items-center rounded-full border border-border bg-surface text-ink-2 shadow-xs transition-colors hover:bg-subtle hover:text-ink"
					>
						<ChevronRight aria-hidden className="size-4" />
					</button>
				</div>
			)}
		</div>
	);
}

export function TabsTrigger({
	className,
	...props
}: ComponentProps<typeof TabsPrimitive.Trigger>) {
	return (
		<TabsPrimitive.Trigger
			className={cn(
				"group relative inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap px-3 py-2.5 text-[13px] font-semibold text-ink-muted transition-colors duration-[var(--duration-fast)] hover:text-ink focus-visible:-outline-offset-2 data-[state=active]:text-brand-text sm:text-sm after:absolute after:inset-x-0 after:bottom-0 after:h-[2.5px] after:rounded-t-xs after:bg-transparent data-[state=active]:after:bg-brand-text [&_svg]:size-4 [&_svg]:shrink-0",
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
