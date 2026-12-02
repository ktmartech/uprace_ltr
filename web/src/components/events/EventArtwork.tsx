import type { EventCategory } from "@shared/events";
import { useId } from "react";
import { eventsCopy } from "@/copy/events";
import { cn } from "@/lib/utils";

export interface EventArtworkProps {
	category: EventCategory;
	title: string;
	code?: string;
	className?: string;
}

function truncateBannerText(text: string, maxChars = 24): string {
	const clean = text.trim();
	const chars = [...clean];
	if (chars.length <= maxChars) return clean.toUpperCase();
	return `${chars.slice(0, maxChars - 1).join("")}…`.toUpperCase();
}

/**
 * Banner SVG theo loại hình sự kiện (`challenge` | `team_battle` | `distance`),
 * lấy cảm hứng từ `renderEventArtwork` (`mockup/app.js:51`) và chỉ dùng biến màu CSS token (rule 11).
 */
export function EventArtwork({
	category,
	title,
	code,
	className,
}: EventArtworkProps) {
	const uid = useId().replace(/[^a-zA-Z0-9_-]/g, "");
	const gradId = `grad-ev-${uid}`;
	const headline = code ? code.toUpperCase() : truncateBannerText(title, 18);

	if (category === "team_battle") {
		return (
			<svg
				aria-hidden="true"
				viewBox="0 0 400 225"
				preserveAspectRatio="xMidYMid slice"
				className={cn("block h-full w-full", className)}
			>
				<defs>
					<linearGradient id={gradId} x1="0" y1="0" x2="1" y2="1">
						<stop offset="0%" stopColor="var(--color-brand-800)" />
						<stop offset="60%" stopColor="var(--color-brand-600)" />
						<stop offset="100%" stopColor="var(--color-brand-500)" />
					</linearGradient>
				</defs>
				<rect width="400" height="225" fill={`url(#${gradId})`} />
				<path
					d="M225 225L332 0h68L295 225z"
					fill="var(--color-on-brand)"
					opacity="0.12"
				/>
				<path
					d="M286 225L378 0h22L318 225z"
					fill="var(--color-podium-gold)"
					opacity="0.22"
				/>
				<circle
					cx="336"
					cy="112"
					r="42"
					fill="var(--color-on-brand)"
					opacity="0.1"
				/>
				<text
					x="26"
					y="78"
					fill="var(--color-on-brand-muted)"
					fontSize="11"
					fontWeight="700"
					letterSpacing="0.8"
				>
					{eventsCopy.artwork.teamBattleBadge}
				</text>
				<text
					x="26"
					y="114"
					fill="var(--color-on-brand)"
					fontSize="26"
					fontWeight="900"
					fontStyle="italic"
				>
					{headline}
				</text>
				<text
					x="26"
					y="140"
					fill="var(--color-on-brand-muted)"
					fontSize="11"
					fontWeight="600"
				>
					{eventsCopy.artwork.teamBattleSub}
				</text>
			</svg>
		);
	}

	if (category === "distance") {
		return (
			<svg
				aria-hidden="true"
				viewBox="0 0 400 225"
				preserveAspectRatio="xMidYMid slice"
				className={cn("block h-full w-full", className)}
			>
				<defs>
					<linearGradient id={gradId} x1="0" y1="0" x2="1" y2="1">
						<stop offset="0%" stopColor="var(--color-brand-800)" />
						<stop offset="70%" stopColor="var(--color-brand-700)" />
						<stop offset="100%" stopColor="var(--color-brand-600)" />
					</linearGradient>
				</defs>
				<rect width="400" height="225" fill={`url(#${gradId})`} />
				<path
					d="M0 174 Q80 152 160 170 T320 166 T400 158 L400 225 L0 225 Z"
					fill="var(--color-brand-500)"
					opacity="0.26"
				/>
				<path
					d="M318 54l38 15v32c0 28-17 48-38 58-21-10-38-30-38-58V69l38-15z"
					fill="var(--color-brand-600)"
					stroke="var(--color-on-brand-muted)"
					strokeWidth="2.2"
					opacity="0.9"
				/>
				<text
					x="26"
					y="82"
					fill="var(--color-podium-gold)"
					fontSize="11"
					fontWeight="800"
					letterSpacing="0.8"
				>
					{eventsCopy.artwork.distanceBadge}
				</text>
				<text
					x="26"
					y="114"
					fill="var(--color-on-brand)"
					fontSize="24"
					fontWeight="900"
				>
					{headline}
				</text>
				<text
					x="26"
					y="139"
					fill="var(--color-on-brand-muted)"
					fontSize="11"
					fontWeight="600"
				>
					{eventsCopy.artwork.distanceSub}
				</text>
			</svg>
		);
	}

	return (
		<svg
			aria-hidden="true"
			viewBox="0 0 400 225"
			preserveAspectRatio="xMidYMid slice"
			className={cn("block h-full w-full", className)}
		>
			<defs>
				<linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
					<stop offset="0%" stopColor="var(--color-brand-500)" />
					<stop offset="62%" stopColor="var(--color-brand-100)" />
					<stop offset="100%" stopColor="var(--color-tint)" />
				</linearGradient>
			</defs>
			<rect width="400" height="225" fill={`url(#${gradId})`} />
			<path
				d="M0 185h28v-52h18v52h10v-74h24v74h12v-40h20v40h210v40H0z"
				fill="var(--color-brand-700)"
				opacity="0.16"
			/>
			<path
				d="M290 185h16v-46h22v46h12v-64h26v64h34v40H290z"
				fill="var(--color-brand-800)"
				opacity="0.16"
			/>
			<circle
				cx="200"
				cy="82"
				r="92"
				fill="var(--color-surface)"
				opacity="0.72"
			/>
			<text
				x="200"
				y="68"
				textAnchor="middle"
				fill="var(--color-ink)"
				fontSize="11.5"
				fontWeight="800"
				letterSpacing="1"
			>
				{eventsCopy.artwork.challengeBadge}
			</text>
			<text
				x="200"
				y="98"
				textAnchor="middle"
				fill="var(--color-ink)"
				fontSize="23"
				fontWeight="900"
			>
				{headline}
			</text>
			<text
				x="200"
				y="118"
				textAnchor="middle"
				fill="var(--color-ink-2)"
				fontSize="10.5"
				fontWeight="700"
			>
				{eventsCopy.artwork.challengeSub}
			</text>
			<path
				d="M0 198 Q100 182 200 194 T400 188 L400 225 L0 225 Z"
				fill="var(--color-ok)"
				opacity="0.76"
			/>
			<g fill="var(--color-brand-700)">
				<circle cx="164" cy="152" r="7" />
				<path d="M156 196l5-24 9 10 4 14h-6l-3-10-4 10z" />
				<circle cx="202" cy="142" r="8.5" />
				<path d="M192 196l6-32 12 12 6 20h-7l-4-13-6 13z" />
				<circle cx="238" cy="154" r="6.5" />
				<path d="M231 196l5-22 8 9 4 13h-6l-3-9-4 9z" />
			</g>
		</svg>
	);
}

export interface EventHeroArtworkProps {
	className?: string;
}

/**
 * Banner rộng toàn cảnh thành phố + vận động viên chạy trên trang Chi tiết sự kiện
 * (`renderHeroArtwork`, `mockup/app.js:132`), chỉ dùng biến màu CSS token.
 */
export function EventHeroArtwork({ className }: EventHeroArtworkProps) {
	const uid = useId().replace(/[^a-zA-Z0-9_-]/g, "");
	const gradId = `grad-hero-${uid}`;

	return (
		<svg
			aria-hidden="true"
			viewBox="0 0 1440 260"
			preserveAspectRatio="xMidYMid slice"
			className={cn("block h-full w-full", className)}
		>
			<defs>
				<linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
					<stop offset="0%" stopColor="var(--color-brand-500)" />
					<stop offset="65%" stopColor="var(--color-brand-100)" />
					<stop offset="100%" stopColor="var(--color-tint)" />
				</linearGradient>
			</defs>
			<rect width="1440" height="260" fill={`url(#${gradId})`} />
			<path
				d="M980 210 Q1180 60 1440 20"
				stroke="var(--color-on-brand)"
				strokeWidth="2"
				fill="none"
				opacity="0.45"
			/>
			<path
				d="M1030 220 Q1220 90 1440 50"
				stroke="var(--color-on-brand-muted)"
				strokeWidth="1.5"
				fill="none"
				opacity="0.3"
			/>
			<g fill="var(--color-brand-700)" opacity="0.24">
				<rect x="70" y="95" width="44" height="145" />
				<rect x="122" y="62" width="52" height="178" />
				<rect x="184" y="114" width="38" height="126" />
				<rect x="232" y="82" width="48" height="158" />
				<rect x="290" y="128" width="40" height="112" />
				<rect x="1160" y="102" width="48" height="138" />
				<rect x="1220" y="74" width="56" height="166" />
				<rect x="1288" y="118" width="42" height="122" />
			</g>
			<g fill="var(--color-brand-700)">
				<circle cx="510" cy="144" r="11" />
				<path d="M495 230l10-66 22 22 8 44h-14l-6-28-9 28z" />
				<circle cx="606" cy="116" r="14" />
				<path d="M586 230l14-88 28 26 12 62h-16l-8-40-12 40z" />
				<circle cx="728" cy="88" r="18" />
				<path d="M700 230l18-112 38 36 14 76h-20l-10-52-18 52z" />
				<circle cx="844" cy="122" r="13" />
				<path d="M826 230l12-80 25 24 10 56h-15l-7-36-11 36z" />
				<circle cx="940" cy="148" r="11" />
				<path d="M926 230l10-62 20 20 8 42h-13l-6-26-8 26z" />
			</g>
		</svg>
	);
}
