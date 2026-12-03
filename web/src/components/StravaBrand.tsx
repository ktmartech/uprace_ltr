import { sanitizeNextPath } from "@shared/redirect";
import { useLocation } from "react-router";
import poweredOrange from "@/assets/strava/api_logo_pwrdBy_strava_horiz_orange.svg";
import poweredWhite from "@/assets/strava/api_logo_pwrdBy_strava_horiz_white.svg";
import connectButton from "@/assets/strava/btn_strava_connect_with_orange.svg";
import { copy } from "@/copy";
import { STRAVA_LOGIN_PATH } from "@/lib/api";
import { cn } from "@/lib/utils";

export interface ConnectWithStravaButtonProps {
	/** Phiên bản gọn cho thanh trên (`topbar`), vẫn giữ nguyên tỷ lệ SVG chính thức của Strava. */
	compact?: boolean;
	className?: string;
}

/**
 * Nút "Connect with Strava" — ảnh chính thức từ Strava Brand Guidelines, không tự vẽ/đổi màu (rule 04, 11).
 * Là liên kết thường: OAuth cần điều hướng toàn trang.
 */
export function ConnectWithStravaButton({
	compact = false,
	className,
}: ConnectWithStravaButtonProps = {}) {
	// Đăng nhập xong quay lại đúng trang sự kiện đang xem (docs/24 §5.1).
	const next = sanitizeNextPath(useLocation().pathname);
	const href = next
		? `${STRAVA_LOGIN_PATH}?next=${encodeURIComponent(next)}`
		: STRAVA_LOGIN_PATH;
	return (
		<a
			href={href}
			className={cn(
				"inline-flex items-center rounded-md transition-transform duration-[var(--duration-fast)] ease-spring active:scale-[0.985]",
				className,
			)}
			aria-label={compact ? undefined : copy.home.connectLabel}
		>
			<img
				src={connectButton}
				alt="Connect with Strava"
				width={compact ? 188 : 237}
				height={compact ? 38 : 48}
				className={compact ? "h-9.5 w-auto" : undefined}
			/>
		</a>
	);
}

/** Logo "Powered by Strava" chính thức; bản trắng cho nền tối. */
export function PoweredByStrava() {
	return (
		<picture>
			<source srcSet={poweredWhite} media="(prefers-color-scheme: dark)" />
			<img
				src={poweredOrange}
				alt={copy.common.poweredByStrava}
				width={162}
				height={16}
				className="h-4 w-auto"
			/>
		</picture>
	);
}
