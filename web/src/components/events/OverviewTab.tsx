import type { EventDetail, RuleSummaryItem } from "@shared/events";
import {
	Calendar,
	ClipboardCheck,
	Gauge,
	Lock,
	Route,
	ShieldCheck,
	Trophy,
	Users,
	Zap,
} from "lucide-react";
import type { ReactNode } from "react";
import { Link } from "react-router";
import {
	formatDateTimeShort,
	formatInt,
	formatKm,
} from "@/components/events/EventCard";
import { EventStatsPanel } from "@/components/events/EventStatsPanel";
import { formatTimezoneLabelVi } from "@/components/me/me-format";
import { PoweredByStrava } from "@/components/StravaBrand";
import { Badge } from "@/components/ui/badge";
import { eventsCopy } from "@/copy/events";

export interface OverviewTabProps {
	detail: EventDetail;
}

interface StatCardProps {
	icon: ReactNode;
	value: string;
	label: string;
}

function StatCard({ icon, value, label }: StatCardProps) {
	return (
		<div className="relative overflow-hidden rounded-lg border border-brand-100 bg-tint px-5 py-4">
			<span
				aria-hidden="true"
				className="pointer-events-none absolute -right-1.5 -bottom-3.5 font-display text-7xl leading-none font-black text-brand-600/5 italic select-none"
			>
				UR
			</span>
			<div className="mb-2.5 text-brand-text">{icon}</div>
			<div className="font-display text-2xl leading-tight font-extrabold tracking-tight text-ink tabular-nums">
				{value}
			</div>
			<div className="mt-1 text-xs font-medium text-ink-muted">{label}</div>
		</div>
	);
}

function resolveRuleIcon(key: string) {
	if (key === "pace") return Gauge;
	if (key === "min_distance") return Route;
	if (key === "finish") return Trophy;
	if (key === "multipliers_sync") return Calendar;
	if (key === "daily_cap") return ShieldCheck;
	return ClipboardCheck;
}

function RuleMiniCard({ item }: { item: RuleSummaryItem }) {
	const Icon = resolveRuleIcon(item.key);
	return (
		<div className="rounded-md border border-border bg-surface px-4 py-3.5">
			<Icon aria-hidden className="mb-2 size-4 text-brand-text" />
			<div className="text-sm font-bold text-ink tabular-nums">
				{item.value}
			</div>
			<div className="mt-0.5 text-xs text-ink-muted">{item.label}</div>
		</div>
	);
}

/**
 * Tab Tổng quan chi tiết sự kiện khớp `renderOverviewTab` (`mockup/app.js:1264`):
 * - Trái: 3 thẻ số liệu tổng hợp, mô tả giải, tóm tắt thể lệ tự động, danh sách đội thi đấu.
 * - Phải: Đơn vị tổ chức (không có nút "Liên hệ BTC" giả — `docs/19 §8.14`) + Đồng bộ & Bảo mật dữ liệu.
 */
export function OverviewTab({ detail }: OverviewTabProps) {
	const descriptionText =
		detail.description?.trim() || eventsCopy.overview.descriptionFallback;

	return (
		<div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[1fr_320px] lg:gap-7">
			<div className="min-w-0">
				<div className="mb-7 grid grid-cols-1 gap-3.5 sm:grid-cols-3">
					<StatCard
						icon={<Route aria-hidden className="size-5" />}
						value={`${formatKm(detail.total_km_event)} ${eventsCopy.overview.kmUnit}`}
						label={eventsCopy.overview.totalKmLabel}
					/>
					<StatCard
						icon={<Users aria-hidden className="size-5" />}
						value={formatInt(detail.participant_count)}
						label={eventsCopy.overview.participantsLabel}
					/>
					<StatCard
						icon={<ClipboardCheck aria-hidden className="size-5" />}
						value={formatInt(detail.valid_activities_count)}
						label={eventsCopy.overview.validActivitiesLabel}
					/>
				</div>

				<EventStatsPanel slug={detail.slug} />

				<section className="mb-6">
					<h2 className="mb-2.5 text-base font-bold text-ink">
						{eventsCopy.overview.descriptionHeading}
					</h2>
					<p className="max-w-[68ch] text-sm leading-relaxed whitespace-pre-line text-ink-2">
						{descriptionText}
					</p>
				</section>

				<section className="border-t border-border-subtle pt-6">
					<h2 className="text-base font-bold text-ink">
						{eventsCopy.overview.rulesHeading}
					</h2>
					{detail.rules_readable && (
						<p className="mt-1.5 text-xs font-medium text-ink-muted tabular-nums">
							{detail.rules_readable}
						</p>
					)}

					{detail.rules_summary.length > 0 && (
						<div className="mt-3.5 grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
							{detail.rules_summary.map((item) => (
								<RuleMiniCard key={item.key} item={item} />
							))}
						</div>
					)}
				</section>

				{detail.has_teams && detail.teams.length > 0 && (
					<section className="mt-6 border-t border-border-subtle pt-6">
						<div className="flex flex-wrap items-center justify-between gap-2">
							<h2 className="text-base font-bold text-ink">
								{eventsCopy.overview.teamsHeading}
							</h2>
							{detail.team_lock_at !== null && (
								<span className="text-xs font-medium text-ink-muted tabular-nums">
									{eventsCopy.overview.teamLockNote(
										formatDateTimeShort(detail.team_lock_at, detail.timezone),
									)}
								</span>
							)}
						</div>

						<div className="mt-3.5 grid grid-cols-1 gap-3 sm:grid-cols-2">
							{detail.teams.map((team) => {
								const isMyTeam = detail.my_team_id === team.id;
								return (
									<Link
										key={team.id}
										to={`/events/${encodeURIComponent(detail.slug)}/teams/${team.id}`}
										className="flex flex-col gap-1.5 rounded-md border border-border bg-surface p-3.5 transition-colors duration-[var(--duration-fast)] hover:bg-subtle"
									>
										<div className="flex items-center justify-between gap-2">
											<span className="text-sm font-bold text-ink">
												{team.name}
											</span>
											<div className="flex items-center gap-1.5">
												{isMyTeam && (
													<Badge variant="ok">
														{eventsCopy.overview.myTeamBadge}
													</Badge>
												)}
												<Badge
													variant={isMyTeam ? "blue" : "neutral"}
													className="tabular-nums"
												>
													{formatInt(team.member_count)}{" "}
													{eventsCopy.overview.teamMembersSuffix}
												</Badge>
											</div>
										</div>
										<span className="text-xs text-ink-muted">
											{eventsCopy.overview.teamCaptainLabel}{" "}
											<strong className="font-medium text-ink-2">
												{team.captain_display_name ??
													eventsCopy.overview.teamCaptainEmpty}
											</strong>
										</span>
									</Link>
								);
							})}
						</div>
					</section>
				)}
			</div>

			<aside className="flex flex-col gap-4">
				<section className="rounded-lg border border-border bg-surface p-5">
					<h2 className="mb-3.5 border-b border-border-subtle pb-3 text-base font-bold text-ink">
						{eventsCopy.overview.organizerHeading}
					</h2>
					<div className="flex items-center gap-3">
						<span
							aria-hidden="true"
							className="grid size-9 shrink-0 place-items-center rounded-full border border-brand-100 bg-tint text-xs font-bold text-brand-text"
						>
							{eventsCopy.overview.organizerInitials}
						</span>
						<div className="min-w-0">
							<div className="truncate text-sm font-bold text-ink">
								{eventsCopy.overview.organizerName}
							</div>
							<div className="text-xs text-ink-muted">
								{eventsCopy.overview.organizerSubtitle}
							</div>
						</div>
					</div>
				</section>

				<section className="rounded-lg border border-border bg-surface p-5">
					<h2 className="mb-3.5 border-b border-border-subtle pb-3 text-base font-bold text-ink">
						{eventsCopy.overview.syncPrivacyHeading}
					</h2>
					<div className="flex flex-col gap-3 text-sm text-ink-2">
						<div className="flex items-start gap-2.5">
							<Zap
								aria-hidden
								className="mt-0.5 size-4 shrink-0 text-brand-text"
							/>
							<span>
								{eventsCopy.overview.webhookLabel}{" "}
								<strong className="font-bold text-ink tabular-nums">
									{eventsCopy.overview.webhookValue}
								</strong>
							</span>
						</div>
						<div className="flex items-start gap-2.5">
							<Lock
								aria-hidden
								className="mt-0.5 size-4 shrink-0 text-brand-text"
							/>
							<span>
								{eventsCopy.overview.privacyPrefix}{" "}
								<strong className="font-bold text-ink">
									{eventsCopy.overview.privacyStrong}
								</strong>
								{eventsCopy.overview.privacySuffix}
							</span>
						</div>
					</div>

					<div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-border-subtle pt-3">
						<PoweredByStrava />
						<span className="text-xs font-semibold text-ink-muted tabular-nums">
							{eventsCopy.overview.timezonePrefix}{" "}
							{formatTimezoneLabelVi(detail.timezone)}
						</span>
					</div>
				</section>
			</aside>
		</div>
	);
}
