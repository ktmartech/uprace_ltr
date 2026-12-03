import { formatPaceMmSs } from "@shared/events";
import type {
	MyActivityReason,
	MyActivityRow,
	MyActivityStatus,
} from "@shared/me";
import {
	Ban,
	CircleCheck,
	CircleX,
	Copy,
	ExternalLink,
	Lock,
	ShieldAlert,
} from "lucide-react";
import type { KeyboardEvent } from "react";
import { useLocation, useNavigate } from "react-router";
import { isSundayIsoDate } from "@/components/me/DailyKmChart";
import {
	formatCleanNumber,
	formatDateTimeInTz,
	formatKm,
	formatSportTypeVi,
} from "@/components/me/me-format";
import { Badge } from "@/components/ui/badge";
import { meEventCopy } from "@/copy/me-event";
import { cn } from "@/lib/utils";

export interface StatusBadgeProps {
	status: MyActivityStatus;
	isBlocked?: boolean;
}

/**
 * Huy hiệu trạng thái hoạt động kèm icon (WCAG 1.4.1 — không chỉ dựa vào màu).
 */
export function StatusBadge({ status, isBlocked = false }: StatusBadgeProps) {
	if (isBlocked) {
		return (
			<Badge variant="danger">
				<Ban aria-hidden />
				<span>{meEventCopy.log.status.blocked}</span>
			</Badge>
		);
	}

	switch (status) {
		case "valid":
			return (
				<Badge variant="ok">
					<CircleCheck aria-hidden />
					<span>{meEventCopy.log.status.valid}</span>
				</Badge>
			);
		case "review":
			return (
				<Badge variant="warn">
					<ShieldAlert aria-hidden />
					<span>{meEventCopy.log.status.review}</span>
				</Badge>
			);
		case "duplicate":
			return (
				<Badge variant="neutral">
					<Copy aria-hidden />
					<span>{meEventCopy.log.status.duplicate}</span>
				</Badge>
			);
		case "rejected":
			return (
				<Badge variant="danger">
					<CircleX aria-hidden />
					<span>{meEventCopy.log.status.rejected}</span>
				</Badge>
			);
	}
}

export interface ReasonListProps {
	reasons: readonly MyActivityReason[];
	overrideReason: string | null;
	finalStatus: MyActivityStatus;
}

/**
 * Danh sách mã lý do + nhãn tiếng Việt từ API (`tier = owner`) và ghi chú ghi đè của BTC (`BR-32`).
 */
export function ReasonList({
	reasons,
	overrideReason,
	finalStatus,
}: ReasonListProps) {
	const trimmedOverride = overrideReason?.trim() ?? "";
	const hasOverride = trimmedOverride.length > 0;

	return (
		<div className="space-y-1.5">
			{reasons.length > 0 ? (
				<ul
					className={cn(
						"space-y-0.5 text-xs leading-snug",
						finalStatus === "rejected"
							? "text-danger-text"
							: finalStatus === "review"
								? "text-warn-text"
								: "text-ink-muted",
					)}
				>
					{reasons.map((reason) => (
						<li key={`${reason.code}:${reason.label}`}>{reason.label}</li>
					))}
				</ul>
			) : (
				!hasOverride &&
				finalStatus === "valid" && (
					<p className="text-xs leading-snug text-ink-muted">
						{meEventCopy.log.defaultValidReason}
					</p>
				)
			)}

			{hasOverride && (
				<p className="rounded-xs border-l-2 border-brand-600 bg-subtle px-2.5 py-1.5 text-xs leading-snug text-ink-2">
					<strong className="font-semibold text-ink">
						{meEventCopy.log.overridePrefix}
					</strong>{" "}
					<span>{trimmedOverride}</span>
				</p>
			)}
		</div>
	);
}

export interface MyActivitiesTableProps {
	rows: readonly MyActivityRow[];
	timezone: string;
	eventSlug?: string;
	isBlocked?: boolean;
}

/**
 * Bảng hoạt động cá nhân & kết quả chấm (`mockup/app.js:2015-2138`, tuân thủ rule 04 & rule 11 §Accessibility).
 * Cho phép bấm chuột hoặc phím Enter/Space vào dòng để mở chi tiết hoạt động (`/activities/:id`).
 */
export function MyActivitiesTable({
	rows,
	timezone,
	eventSlug,
	isBlocked = false,
}: MyActivitiesTableProps) {
	const navigate = useNavigate();
	const { pathname } = useLocation();

	const openRowDetail = (activityId: number) => {
		if (!eventSlug) {
			navigate(`/activities/${activityId}`);
			return;
		}
		const fromSource =
			pathname === `/events/${eventSlug}` ? "event-log" : "me-log";
		navigate(
			`/activities/${activityId}?event=${encodeURIComponent(eventSlug)}&from=${fromSource}`,
		);
	};

	const handleRowKeyDown = (
		event: KeyboardEvent<HTMLTableRowElement>,
		activityId: number,
	) => {
		if (event.target !== event.currentTarget) return;
		if (event.key === "Enter" || event.key === " ") {
			event.preventDefault();
			openRowDetail(activityId);
		}
	};

	return (
		<div className="w-full overflow-x-auto">
			<table className="w-full border-collapse text-left text-sm">
				<thead>
					<tr className="border-b border-border bg-subtle text-xs font-bold uppercase tracking-wide text-ink-muted">
						<th className="px-4 py-3 whitespace-nowrap">
							{meEventCopy.log.columns.timeAndDevice}
						</th>
						<th className="hidden px-4 py-3 text-right whitespace-nowrap sm:table-cell">
							{meEventCopy.log.columns.distance}
						</th>
						<th className="hidden px-4 py-3 text-right whitespace-nowrap sm:table-cell">
							{meEventCopy.log.columns.pace}
						</th>
						<th className="hidden px-4 py-3 text-right whitespace-nowrap sm:table-cell">
							{meEventCopy.log.columns.points}
						</th>
						<th className="px-4 py-3 whitespace-nowrap">
							{meEventCopy.log.columns.statusAndReason}
						</th>
						<th className="px-4 py-3 text-right whitespace-nowrap">
							{meEventCopy.log.columns.actions}
						</th>
					</tr>
				</thead>
				<tbody className="divide-y divide-border-subtle">
					{rows.map((row) => {
						const isMuted =
							isBlocked ||
							row.final_status === "rejected" ||
							row.final_status === "duplicate";
						const effectivePoints = isBlocked ? 0 : row.points_km;
						const sunday = isSundayIsoDate(row.local_date);
						const paceDisplay =
							row.pace_s_per_km !== null
								? `${formatPaceMmSs(row.pace_s_per_km)} ${meEventCopy.log.paceSuffix}`
								: meEventCopy.log.paceDash;
						const hasCountedCap =
							row.counted_km !== undefined &&
							row.counted_km < row.distance_km &&
							(row.counted_km > 0 ||
								row.final_status === "valid" ||
								row.reasons.some((r) => r.code.startsWith("DAILY_CAP")));

						const formattedStart = formatDateTimeInTz(row.start_time, timezone);

						return (
							<tr
								key={row.id}
								tabIndex={0}
								aria-label={meEventCopy.log.openRowAriaLabel(
									formattedStart,
									row.id,
								)}
								onClick={() => openRowDetail(row.id)}
								onKeyDown={(e) => handleRowKeyDown(e, row.id)}
								className={cn(
									"group cursor-pointer transition-colors duration-[var(--duration-fast)] hover:bg-subtle focus-visible:bg-tint",
									isMuted && "bg-subtle/60",
								)}
							>
								<td className="px-4 py-3.5 align-top sm:align-middle">
									<div className="flex flex-wrap items-center gap-1.5">
										<span className="font-bold text-ink tabular-nums group-hover:text-brand-text group-hover:underline">
											{formattedStart}
										</span>
										{sunday && (
											<Badge variant="blue" title={meEventCopy.log.sundayTitle}>
												{meEventCopy.log.sundayBadge}
											</Badge>
										)}
										<Badge variant="neutral">
											{formatSportTypeVi(row.sport_type)}
										</Badge>
										{row.is_private && (
											<Badge variant="neutral">
												<Lock aria-hidden />
												<span>{meEventCopy.log.privateBadge}</span>
											</Badge>
										)}
									</div>

									<div className="mt-1 text-xs text-ink-muted">
										<span>
											{row.device_name ?? meEventCopy.log.unknownDevice}
										</span>
										<span aria-hidden> · </span>
										<span className="tabular-nums">
											{meEventCopy.log.activityId(row.id)}
										</span>
									</div>

									{/* Dải 3 chỉ số thu gọn chỉ hiển thị trên màn hình di động (< 640px) */}
									<div className="mt-2.5 grid grid-cols-3 gap-2 rounded-sm border border-border-subtle bg-subtle px-2.5 py-2 sm:hidden">
										<div>
											<div className="text-xs text-ink-muted">
												{meEventCopy.log.columns.distance}
											</div>
											<div className="font-bold text-ink tabular-nums">
												{meEventCopy.log.distanceValue(
													formatKm(row.distance_km),
												)}
											</div>
											{hasCountedCap && row.counted_km !== undefined && (
												<div className="text-xs text-ink-muted tabular-nums">
													{meEventCopy.log.countedSublabel(
														formatKm(row.counted_km),
													)}
												</div>
											)}
										</div>
										<div>
											<div className="text-xs text-ink-muted">
												{meEventCopy.log.columns.pace}
											</div>
											<div className="font-bold text-ink tabular-nums">
												{paceDisplay}
											</div>
										</div>
										<div>
											<div className="text-xs text-ink-muted">
												{meEventCopy.log.columns.points}
											</div>
											<div
												className={cn(
													"font-bold tabular-nums",
													effectivePoints > 0
														? "text-ok-text"
														: "text-ink-muted",
												)}
											>
												{effectivePoints > 0
													? meEventCopy.log.pointsPositive(
															formatKm(effectivePoints),
														)
													: meEventCopy.log.pointsZero}
											</div>
										</div>
									</div>
								</td>

								<td className="hidden px-4 py-3.5 text-right align-middle whitespace-nowrap sm:table-cell">
									<div className="font-bold text-ink tabular-nums">
										{meEventCopy.log.distanceValue(formatKm(row.distance_km))}
									</div>
									{hasCountedCap && row.counted_km !== undefined && (
										<div className="mt-0.5 text-xs text-ink-muted tabular-nums">
											{meEventCopy.log.countedSublabel(
												formatKm(row.counted_km),
											)}
										</div>
									)}
								</td>

								<td className="hidden px-4 py-3.5 text-right align-middle whitespace-nowrap sm:table-cell">
									<span className="text-ink-2 tabular-nums">{paceDisplay}</span>
								</td>

								<td className="hidden px-4 py-3.5 text-right align-middle whitespace-nowrap sm:table-cell">
									<div
										className={cn(
											"font-bold tabular-nums",
											effectivePoints > 0 ? "text-ok-text" : "text-ink-muted",
										)}
									>
										{effectivePoints > 0
											? meEventCopy.log.pointsPositive(
													formatKm(effectivePoints),
												)
											: meEventCopy.log.pointsZero}
									</div>
									{row.multiplier > 1 && !isBlocked && (
										<Badge variant="blue" className="mt-1 tabular-nums">
											{meEventCopy.log.multiplierBadge(
												formatCleanNumber(row.multiplier),
											)}
										</Badge>
									)}
								</td>

								<td className="max-w-xs px-4 py-3.5 align-top sm:align-middle">
									<div className="space-y-1.5">
										<div>
											<StatusBadge
												status={row.final_status}
												isBlocked={isBlocked}
											/>
										</div>
										<ReasonList
											reasons={row.reasons}
											overrideReason={row.override_reason}
											finalStatus={row.final_status}
										/>
									</div>
								</td>

								<td className="px-4 py-3.5 text-right align-middle whitespace-nowrap">
									<a
										href={row.strava_url}
										target="_blank"
										rel="noopener noreferrer"
										title={meEventCopy.log.viewOnStravaTitle}
										onClick={(e) => e.stopPropagation()}
										onKeyDown={(e) => e.stopPropagation()}
										className="inline-flex h-8 items-center gap-1.5 rounded-sm border border-strava/30 bg-strava/10 px-2.5 text-xs font-bold whitespace-nowrap text-strava transition-colors duration-[var(--duration-fast)] hover:bg-strava/15"
									>
										<span>{meEventCopy.log.viewOnStrava}</span>
										<ExternalLink aria-hidden className="size-3.5 shrink-0" />
									</a>
								</td>
							</tr>
						);
					})}
				</tbody>
			</table>
		</div>
	);
}
