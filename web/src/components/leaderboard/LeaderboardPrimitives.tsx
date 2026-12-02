import { Ban, Lock, ShieldCheck } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { useConsentDialog } from "@/components/ConsentContext";
import { getInitials } from "@/components/Layout";
import { ConnectWithStravaButton } from "@/components/StravaBrand";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { leaderboardCopy } from "@/copy/leaderboard";
import { cn } from "@/lib/utils";

/** Huy hiệu thứ hạng 1–3 hoặc chữ số `tabular-nums` dùng chung cho BXH cá nhân, đội và thành viên đội. */
export function RankBadge({ rank }: { rank: number | null }) {
	if (rank === null) {
		return (
			<span className="text-sm font-bold text-ink-muted tabular-nums">
				{leaderboardCopy.common.dash}
			</span>
		);
	}
	if (rank === 1) {
		return (
			<span className="grid size-6.5 place-items-center rounded-full bg-podium-gold text-xs font-extrabold text-podium-ink tabular-nums">
				1
			</span>
		);
	}
	if (rank === 2) {
		return (
			<span className="grid size-6.5 place-items-center rounded-full bg-podium-silver text-xs font-extrabold text-podium-ink tabular-nums">
				2
			</span>
		);
	}
	if (rank === 3) {
		return (
			<span className="grid size-6.5 place-items-center rounded-full bg-podium-bronze text-xs font-extrabold text-podium-ink tabular-nums">
				3
			</span>
		);
	}
	return (
		<span className="text-sm font-bold text-ink-2 tabular-nums">{rank}</span>
	);
}

/** Avatar VĐV với fallback 2 chữ cái đầu (`getInitials`). */
export function AthleteAvatar({
	displayName,
	avatarUrl,
	muted = false,
	size = "md",
}: {
	displayName: string;
	avatarUrl: string | null;
	muted?: boolean;
	size?: "sm" | "md";
}) {
	const dim = size === "sm" ? 30 : 36;
	const sizeClass = size === "sm" ? "size-7.5 text-xs" : "size-9 text-xs";

	if (avatarUrl) {
		return (
			<img
				src={avatarUrl}
				alt=""
				aria-hidden
				width={dim}
				height={dim}
				loading="lazy"
				decoding="async"
				referrerPolicy="no-referrer"
				className={cn(
					"shrink-0 rounded-full object-cover",
					sizeClass,
					muted
						? "border border-border opacity-75 grayscale"
						: "border border-brand-100",
				)}
			/>
		);
	}

	return (
		<span
			aria-hidden
			className={cn(
				"inline-grid shrink-0 place-items-center rounded-full font-bold",
				sizeClass,
				muted
					? "border border-border bg-muted text-ink-muted"
					: "border border-brand-100 bg-tint text-brand-text",
			)}
		>
			{getInitials(displayName)}
		</span>
	);
}

/**
 * Huy hiệu "Đã bị chặn" kèm biểu tượng `Ban` (WCAG 1.4.1) và tooltip công khai
 * đạt chuẩn WCAG 1.4.13 (Hoverable qua cầu nối 8px + Dismissible bằng `Escape` không làm mất focus).
 */
export function BlockedReasonBadge({
	reason,
}: {
	reason?: string | null | undefined;
}) {
	const tooltipId = useId();
	const wrapperRef = useRef<HTMLSpanElement | null>(null);
	const [open, setOpen] = useState(false);

	useEffect(() => {
		const el = wrapperRef.current;
		if (!el) return;
		const onEnter = () => setOpen(true);
		const onLeave = () => setOpen(false);
		el.addEventListener("mouseenter", onEnter);
		el.addEventListener("mouseleave", onLeave);
		return () => {
			el.removeEventListener("mouseenter", onEnter);
			el.removeEventListener("mouseleave", onLeave);
		};
	}, []);

	useEffect(() => {
		if (!open) return;
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.key === "Escape") {
				setOpen(false);
			}
		};
		document.addEventListener("keydown", onKeyDown);
		return () => {
			document.removeEventListener("keydown", onKeyDown);
		};
	}, [open]);

	const publicReason =
		reason && reason.trim().length > 0
			? reason.trim()
			: leaderboardCopy.table.blockedDefaultReason;

	return (
		<span ref={wrapperRef} className="relative inline-flex">
			<button
				type="button"
				tabIndex={0}
				aria-describedby={tooltipId}
				onMouseEnter={() => setOpen(true)}
				onFocus={() => setOpen(true)}
				onBlur={() => setOpen(false)}
				className="inline-flex cursor-help rounded-pill border-0 bg-transparent p-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600"
			>
				<Badge variant="danger">
					<Ban aria-hidden />
					<span>{leaderboardCopy.table.blockedBadge}</span>
				</Badge>
			</button>
			<span
				id={tooltipId}
				role="tooltip"
				data-state={open ? "open" : "closed"}
				className={cn(
					"absolute bottom-[calc(100%+8px)] left-1/2 z-20 w-max max-w-60 -translate-x-1/2 rounded-sm bg-ink px-2.5 py-1.5 text-left text-xs font-medium leading-snug whitespace-normal text-surface shadow-md transition-all duration-[var(--duration-fast)] after:absolute after:inset-x-0 after:top-full after:h-2",
					open
						? "visible translate-y-0 opacity-100"
						: "invisible translate-y-1 opacity-0",
				)}
			>
				{publicReason}
			</span>
		</span>
	);
}

/** Skeleton tải BXH khớp `mockup/app.js:1395-1409` (3 cột bục + 4 dòng bảng). */
export function LeaderboardSkeleton({
	includePodium = true,
}: {
	includePodium?: boolean;
}) {
	return (
		<output
			aria-label={leaderboardCopy.table.loadingAriaLabel}
			className="mt-3.5 block rounded-xl border border-brand-100 bg-subtle px-3 py-5 md:px-5 md:py-7"
		>
			{includePodium && (
				<div className="mx-auto mt-2 mb-6 grid max-w-[560px] grid-cols-3 items-end gap-3">
					<div className="h-[110px] animate-pulse rounded-md bg-muted" />
					<div className="h-[140px] animate-pulse rounded-md bg-muted" />
					<div className="h-[96px] animate-pulse rounded-md bg-muted" />
				</div>
			)}
			<div className="flex flex-col gap-2.5">
				<div className="h-[52px] animate-pulse rounded-md bg-muted" />
				<div className="h-[52px] animate-pulse rounded-md bg-muted" />
				<div className="h-[52px] animate-pulse rounded-md bg-muted" />
				<div className="h-[52px] animate-pulse rounded-md bg-muted" />
			</div>
		</output>
	);
}

/** Hộp chặn khách `401` theo điều khoản Strava (`mockup/app.js:1370-1391`, rule 04, BR-25). */
export function LeaderboardAuthGate({
	headingLevel = "h2",
}: {
	headingLevel?: "h1" | "h2";
} = {}) {
	const HeadingTag = headingLevel;
	return (
		<section className="mx-auto my-4 max-w-[540px] rounded-xl border border-dashed border-border bg-surface px-5 py-9 text-center shadow-xs">
			<div className="mx-auto mb-3.5 grid size-12 place-items-center rounded-md bg-tint text-brand-text">
				<Lock aria-hidden className="size-5" />
			</div>
			<HeadingTag className="font-display text-lg font-extrabold text-ink">
				{leaderboardCopy.authGate.heading}
			</HeadingTag>
			<p className="mt-2 mb-5 text-sm leading-relaxed text-ink-muted">
				{leaderboardCopy.authGate.description}
			</p>
			<div className="flex justify-center">
				<ConnectWithStravaButton />
			</div>
		</section>
	);
}

/** Hộp nhắc đồng ý chia sẻ số liệu khi API trả `403 CONSENT_REQUIRED`. */
export function LeaderboardConsentGate({
	headingLevel = "h2",
}: {
	headingLevel?: "h1" | "h2";
} = {}) {
	const { openConsentDialog } = useConsentDialog();
	const HeadingTag = headingLevel;
	return (
		<section className="mx-auto my-4 max-w-[540px] rounded-xl border border-dashed border-border bg-surface px-5 py-9 text-center shadow-xs">
			<div className="mx-auto mb-3.5 grid size-12 place-items-center rounded-md bg-tint text-brand-text">
				<ShieldCheck aria-hidden className="size-5" />
			</div>
			<HeadingTag className="font-display text-lg font-extrabold text-ink">
				{leaderboardCopy.consentGate.heading}
			</HeadingTag>
			<p className="mt-2 mb-5 text-sm leading-relaxed text-ink-muted">
				{leaderboardCopy.consentGate.description}
			</p>
			<Button onClick={openConsentDialog}>
				{leaderboardCopy.consentGate.cta}
			</Button>
		</section>
	);
}
