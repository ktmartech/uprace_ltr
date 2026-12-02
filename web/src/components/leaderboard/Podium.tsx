import { getInitials } from "@/components/Layout";
import { formatLeaderboardKm, leaderboardCopy } from "@/copy/leaderboard";
import { cn } from "@/lib/utils";

export interface PodiumAthlete {
	readonly user_id: number;
	readonly display_name: string;
	readonly avatar_url: string | null;
	readonly points_km: number | null;
	readonly status?: "ok" | "blocked";
}

export interface PodiumProps {
	/** Danh sách VĐV hợp lệ (`status === "ok"`) đã xếp theo thứ hạng từ cao xuống thấp. */
	readonly rows: readonly PodiumAthlete[];
	readonly className?: string;
}

function PodiumAvatar({
	athlete,
	isFirst,
}: {
	athlete: PodiumAthlete;
	isFirst: boolean;
}) {
	if (athlete.avatar_url) {
		return (
			<img
				src={athlete.avatar_url}
				alt=""
				aria-hidden
				width={52}
				height={52}
				referrerPolicy="no-referrer"
				className={cn(
					"size-13 shrink-0 rounded-full object-cover",
					isFirst
						? "border-2 border-podium-gold"
						: "border-[1.5px] border-brand-100",
				)}
			/>
		);
	}

	return (
		<span
			aria-hidden
			className={cn(
				"grid size-13 shrink-0 place-items-center rounded-full text-sm font-bold",
				isFirst
					? "border-2 border-podium-gold bg-warn-bg text-warn-text"
					: "border-[1.5px] border-brand-100 bg-tint text-brand-text",
			)}
		>
			{getInitials(athlete.display_name)}
		</span>
	);
}

interface PedestalSlotProps {
	athlete: PodiumAthlete | undefined;
	rankLabel: string;
	isFirst?: boolean;
	pedestalClass: string;
	capClass: string;
}

function PedestalSlot({
	athlete,
	rankLabel,
	isFirst = false,
	pedestalClass,
	capClass,
}: PedestalSlotProps) {
	return (
		<div className="flex min-w-0 flex-col items-center text-center">
			{athlete ? (
				<>
					<PodiumAvatar athlete={athlete} isFirst={isFirst} />
					<div className="mt-2 line-clamp-1 max-w-full px-1 text-xs font-bold leading-snug text-ink sm:text-sm">
						{athlete.display_name}
					</div>
					<div className="mt-0.5 mb-2.5 text-xs font-semibold text-ink-muted tabular-nums">
						{formatLeaderboardKm(athlete.points_km)}{" "}
						{leaderboardCopy.common.kmUnit}
					</div>
				</>
			) : (
				<div aria-hidden className="h-22" />
			)}
			<div
				className={cn(
					"relative flex w-full items-center justify-center rounded-t-sm pt-2 font-display font-extrabold text-podium-ink tabular-nums",
					pedestalClass,
				)}
			>
				<span
					aria-hidden
					className={cn(
						"absolute inset-x-1.5 top-0 h-1.5 -translate-y-full rounded-t-xs",
						capClass,
					)}
				/>
				<span>{rankLabel}</span>
			</div>
		</div>
	);
}

/**
 * Bục vinh danh Top 3 (`2 - 1 - 3` khớp `mockup/app.js:1555`) cho chế độ Cá nhân & Theo ngày.
 */
export function Podium({ rows, className }: PodiumProps) {
	const eligible = rows.filter((r) => r.status !== "blocked");
	const top1 = eligible[0];
	const top2 = eligible[1];
	const top3 = eligible[2];

	if (!top1) {
		return null;
	}

	return (
		<section
			aria-label={leaderboardCopy.podium.ariaLabel}
			className={cn(
				"mx-auto mt-2 mb-6 grid max-w-[660px] grid-cols-[minmax(0,1fr)_minmax(0,1.14fr)_minmax(0,1fr)] items-end gap-1.5 pt-2.5 sm:gap-3",
				className,
			)}
		>
			<PedestalSlot
				athlete={top2}
				rankLabel={leaderboardCopy.podium.rank2}
				pedestalClass="h-[70px] bg-podium-silver text-3xl"
				capClass="bg-podium-silver-top"
			/>
			<PedestalSlot
				athlete={top1}
				rankLabel={leaderboardCopy.podium.rank1}
				isFirst
				pedestalClass="h-[92px] bg-podium-gold text-4xl"
				capClass="bg-podium-gold-top"
			/>
			<PedestalSlot
				athlete={top3}
				rankLabel={leaderboardCopy.podium.rank3}
				pedestalClass="h-[56px] bg-podium-bronze text-2xl"
				capClass="bg-podium-bronze-top"
			/>
		</section>
	);
}
