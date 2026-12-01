import poweredOrange from "@/assets/strava/api_logo_pwrdBy_strava_horiz_orange.svg";
import poweredWhite from "@/assets/strava/api_logo_pwrdBy_strava_horiz_white.svg";
import connectButton from "@/assets/strava/btn_strava_connect_with_orange.svg";
import { copy } from "@/copy";
import { STRAVA_LOGIN_PATH } from "@/lib/api";

/**
 * Nút "Connect with Strava" — ảnh chính thức từ Strava Brand Guidelines, không tự vẽ/đổi màu (rule 11).
 * Là liên kết thường: OAuth cần điều hướng toàn trang.
 */
export function ConnectWithStravaButton() {
	return (
		<a
			href={STRAVA_LOGIN_PATH}
			className="inline-block rounded-md"
			aria-label={copy.home.connectLabel}
		>
			<img
				src={connectButton}
				alt="Connect with Strava"
				width={237}
				height={48}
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
				width={182}
				height={18}
			/>
		</picture>
	);
}
