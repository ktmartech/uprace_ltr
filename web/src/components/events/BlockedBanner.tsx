import type { MyEventBlockBanner } from "@shared/me";
import { Ban } from "lucide-react";
import { eventsCopy } from "@/copy/events";
import { cn } from "@/lib/utils";

export interface BlockedBannerProps {
	blocked: MyEventBlockBanner;
	eventName?: string;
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

function formatBlockExpiry(expiresAtSec: number, timezone?: string): string {
	return getBlockDateFormatter(timezone).format(new Date(expiresAtSec * 1000));
}

/**
 * Banner thông báo tài khoản bị chặn trên trang sự kiện (`docs/10 §8.2`, `docs/19 T3.12`, BR-19).
 * Dùng icon + chữ chuẩn WCAG; ẩn nút "Gửi kháng nghị" tới Sprint 4 (`docs/19 §8.14`).
 */
export function BlockedBanner({
	blocked,
	eventName,
	timezone,
	className,
}: BlockedBannerProps) {
	const publicReason =
		blocked.reason_public?.trim() || eventsCopy.blockedBanner.reasonFallback;
	const heading = eventName
		? eventsCopy.blockedBanner.headingWithEvent(eventName)
		: eventsCopy.blockedBanner.headingGeneric;

	return (
		<div
			role="alert"
			className={cn(
				"mb-5 flex flex-col gap-3 rounded-lg border border-danger-border bg-danger-bg px-5 py-4 md:flex-row md:items-center md:justify-between",
				className,
			)}
		>
			<div className="flex items-start gap-3">
				<Ban aria-hidden className="mt-0.5 size-5 shrink-0 text-danger-text" />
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
					</p>
				</div>
			</div>
		</div>
	);
}
