import type { MyBlockItem, MyEventBlockBanner } from "@shared/me";
import { Ban } from "lucide-react";
import { useState } from "react";
import { Link, useParams } from "react-router";
import { AppealDialog } from "@/components/events/AppealDialog";
import { StatusPill } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { eventsCopy } from "@/copy/events";
import { useMe } from "@/hooks/useMe";
import { cn } from "@/lib/utils";

export interface BlockedBannerProps {
	blocked: MyEventBlockBanner;
	eventName?: string;
	eventSlug?: string;
	blockItem?: MyBlockItem | null;
	timezone?: string;
	className?: string;
}

const DEFAULT_BLOCK_TIMEZONE = "Asia/Ho_Chi_Minh";
const blockDateFormatters = new Map<string, Intl.DateTimeFormat>();

function getBlockDateFormatter(timezone?: string): Intl.DateTimeFormat {
	const key = timezone?.trim() || DEFAULT_BLOCK_TIMEZONE;
	const cached = blockDateFormatters.get(key);
	if (cached) return cached;
	try {
		const formatter = new Intl.DateTimeFormat("vi-VN", {
			dateStyle: "medium",
			timeStyle: "short",
			timeZone: key,
		});
		blockDateFormatters.set(key, formatter);
		return formatter;
	} catch {
		const fallback =
			blockDateFormatters.get(DEFAULT_BLOCK_TIMEZONE) ??
			new Intl.DateTimeFormat("vi-VN", {
				dateStyle: "medium",
				timeStyle: "short",
				timeZone: DEFAULT_BLOCK_TIMEZONE,
			});
		blockDateFormatters.set(DEFAULT_BLOCK_TIMEZONE, fallback);
		return fallback;
	}
}

export function formatBlockExpiry(
	expiresAtSec: number,
	timezone?: string,
): string {
	return getBlockDateFormatter(timezone).format(new Date(expiresAtSec * 1000));
}

export function findMatchingBlockItem(
	blocks: readonly MyBlockItem[] | undefined,
	slug?: string | null,
): MyBlockItem | null {
	if (!blocks || blocks.length === 0) return null;
	const normalizedSlug = slug?.trim() || null;
	if (normalizedSlug) {
		const eventBlock = blocks.find(
			(b) => b.scope === "event" && b.event_slug === normalizedSlug,
		);
		if (eventBlock) return eventBlock;
	}
	return blocks.find((b) => b.scope === "global") ?? null;
}

/**
 * Banner thông báo tài khoản bị chặn trên trang sự kiện (`docs/10 §8.2`, `T4.15`, BR-19, BR-20).
 * Dùng icon + chữ chuẩn WCAG; tự khớp `me.data?.blocks` để hiển thị trạng thái hoặc nút kháng nghị.
 */
export function BlockedBanner({
	blocked,
	eventName,
	eventSlug,
	blockItem,
	timezone,
	className,
}: BlockedBannerProps) {
	const { slug: routeSlug } = useParams<{ slug?: string }>();
	const me = useMe();
	const [appealOpen, setAppealOpen] = useState(false);

	const resolvedBlock =
		blockItem !== undefined
			? blockItem
			: findMatchingBlockItem(me.data?.blocks, eventSlug ?? routeSlug);

	const publicReason =
		blocked.reason_public?.trim() || eventsCopy.blockedBanner.reasonFallback;
	const heading = eventName
		? eventsCopy.blockedBanner.headingWithEvent(eventName)
		: eventsCopy.blockedBanner.headingGeneric;

	return (
		<>
			<div
				role="alert"
				className={cn(
					"mb-5 flex flex-col gap-3 rounded-lg border border-danger-border bg-danger-bg px-5 py-4 md:flex-row md:items-center md:justify-between",
					className,
				)}
			>
				<div className="flex items-start gap-3">
					<Ban
						aria-hidden
						className="mt-0.5 size-5 shrink-0 text-danger-text"
					/>
					<div>
						<p className="text-sm font-bold text-danger-text">{heading}</p>
						<p className="mt-1 text-sm leading-relaxed text-ink-2">
							{eventsCopy.blockedBanner.reasonLabel}{" "}
							<strong className="font-bold text-ink">{publicReason}</strong>
							{blocked.expires_at !== null && (
								<>
									{" · "}
									<span className="tabular-nums">
										{eventsCopy.blockedBanner.expiresLabel(
											formatBlockExpiry(blocked.expires_at, timezone),
										)}
									</span>
								</>
							)}
							{" · "}
							<span>{eventsCopy.blockedBanner.scopeNote}</span>
							{" · "}
							<Link
								to="/help"
								className="font-semibold text-danger-text underline underline-offset-4 hover:opacity-80"
							>
								{eventsCopy.blockedBanner.helpLink}
							</Link>
						</p>
					</div>
				</div>

				{resolvedBlock && (
					<div className="shrink-0">
						{resolvedBlock.appeal_status === "open" ? (
							<StatusPill status="warn">
								{eventsCopy.blockedBanner.appealOpenBadge}
							</StatusPill>
						) : resolvedBlock.appeal_status === "rejected" ? (
							<StatusPill status="danger">
								{eventsCopy.blockedBanner.appealRejectedBadge}
							</StatusPill>
						) : resolvedBlock.appeal_status === "accepted" ? (
							<StatusPill status="ok">
								{eventsCopy.blockedBanner.appealAcceptedBadge}
							</StatusPill>
						) : (
							<Button
								variant="outline"
								size="sm"
								onClick={() => setAppealOpen(true)}
							>
								{eventsCopy.blockedBanner.appealCta}
							</Button>
						)}
					</div>
				)}
			</div>

			{resolvedBlock && resolvedBlock.appeal_status === null && (
				<AppealDialog
					open={appealOpen}
					onOpenChange={setAppealOpen}
					block={resolvedBlock}
				/>
			)}
		</>
	);
}
