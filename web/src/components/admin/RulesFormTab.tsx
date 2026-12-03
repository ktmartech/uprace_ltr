import { formatPaceMmSs } from "@shared/events";
import { leaderboardVisibilitySchema } from "@shared/primitives";
import {
	DEFAULT_RULES,
	type PaceBasis,
	type Rules,
	rulesSchema,
} from "@shared/rules";
import { CircleAlert, Code2, RotateCcw } from "lucide-react";
import { useEffect, useId, useMemo, useState } from "react";
import { formatKm } from "@/components/me/me-format";
import { Button } from "@/components/ui/button";
import { adminCopy, notifyAdminToast } from "@/copy/admin";
import { cn } from "@/lib/utils";

const RUN_SPORT_TYPES = ["Run", "TrailRun", "VirtualRun"] as const;
const WALK_SPORT_TYPES = ["Walk", "Hike"] as const;

export function parsePaceInputSeconds(raw: string): number | null {
	const trimmed = raw.trim();
	if (trimmed.length === 0) return null;

	const mmSsMatch = /^(\d{1,3}):([0-5]\d)$/.exec(trimmed);
	if (mmSsMatch && mmSsMatch[1] !== undefined && mmSsMatch[2] !== undefined) {
		const total = Number(mmSsMatch[1]) * 60 + Number(mmSsMatch[2]);
		return total > 0 ? total : null;
	}

	if (/^\d+(\.\d+)?$/.test(trimmed)) {
		const sec = Math.round(Number(trimmed));
		return sec > 0 ? sec : null;
	}

	return null;
}

export function extractSportChipsFromRules(rules: Rules): string[] {
	const chips: string[] = [];
	for (const group of Object.values(rules.sports)) {
		if (!group.enabled) continue;
		for (const st of group.sport_types) {
			if (!chips.includes(st)) {
				chips.push(st);
			}
		}
	}
	return chips.length > 0 ? chips : ["Run", "TrailRun"];
}

export function syncSportsIntoRules(
	rules: Rules,
	selectedSports: readonly string[],
): Rules {
	const runTypes = RUN_SPORT_TYPES.filter((s) => selectedSports.includes(s));
	const walkTypes = WALK_SPORT_TYPES.filter((s) => selectedSports.includes(s));

	const baseRun = rules.sports.run ?? DEFAULT_RULES.sports.run;
	const baseWalk = rules.sports.walk ?? DEFAULT_RULES.sports.walk;

	const nextSports: Rules["sports"] = {};
	if (baseRun) {
		nextSports.run = {
			...baseRun,
			enabled: runTypes.length > 0 || walkTypes.length === 0,
			sport_types: runTypes.length > 0 ? [...runTypes] : ["Run", "TrailRun"],
		};
	}
	if (baseWalk) {
		nextSports.walk = {
			...baseWalk,
			enabled: walkTypes.length > 0,
			sport_types: walkTypes.length > 0 ? [...walkTypes] : ["Walk", "Hike"],
		};
	}

	return {
		...rules,
		sports: nextSports,
	};
}

export function validateRulesDraft(rules: Rules): string[] {
	const errors: string[] = [];
	const runGroup = rules.sports.run;
	if (runGroup) {
		if (runGroup.min_distance_km <= 0) {
			errors.push(adminCopy.rulesTab.validation.minDistancePositive);
		}
		if (runGroup.pace_min_s >= runGroup.pace_max_s) {
			errors.push(adminCopy.rulesTab.validation.paceOrder);
		}
	}
	const walkGroup = rules.sports.walk;
	if (walkGroup?.enabled) {
		if (walkGroup.min_distance_km <= 0) {
			errors.push(adminCopy.rulesTab.validation.minDistancePositive);
		}
		if (walkGroup.pace_min_s >= walkGroup.pace_max_s) {
			errors.push(adminCopy.rulesTab.validation.paceOrder);
		}
	}
	if (rules.sync_deadline_hours <= 0) {
		errors.push(adminCopy.rulesTab.validation.syncHoursPositive);
	}
	if (rules.daily_cap_km !== null && rules.daily_cap_km <= 0) {
		errors.push(adminCopy.rulesTab.validation.dailyCapPositive);
	}
	if (rules.suspicion.watch_at >= rules.suspicion.suspect_at) {
		errors.push(adminCopy.rulesTab.validation.watchLessThanSuspect);
	}

	const parsed = rulesSchema.safeParse(rules);
	if (!parsed.success && errors.length === 0) {
		errors.push(adminCopy.rulesTab.validation.invalidRules);
	}
	return errors;
}

export interface RulesFormTabProps {
	rules: Rules;
	onChange: (nextRules: Rules) => void;
	onResetDefault: () => void;
	errors: readonly string[];
	readOnly?: boolean;
}

/**
 * Tab biểu mẫu cấu hình bộ luật chấm điểm `rules_json` kèm khung xem trước JSON trực tiếp (`docs/12 §6.3`, `mockup/app.js:2850`).
 */
export function RulesFormTab({
	rules,
	onChange,
	onResetDefault,
	errors,
	readOnly = false,
}: RulesFormTabProps) {
	const baseId = useId();
	const runGroup = rules.sports.run ?? DEFAULT_RULES.sports.run;
	const walkGroup = rules.sports.walk ?? DEFAULT_RULES.sports.walk;

	const [runPaceMinText, setRunPaceMinText] = useState(() =>
		formatPaceMmSs(runGroup?.pace_min_s ?? 210),
	);
	const [runPaceMaxText, setRunPaceMaxText] = useState(() =>
		formatPaceMmSs(runGroup?.pace_max_s ?? 900),
	);
	const [walkPaceMinText, setWalkPaceMinText] = useState(() =>
		formatPaceMmSs(walkGroup?.pace_min_s ?? 360),
	);
	const [walkPaceMaxText, setWalkPaceMaxText] = useState(() =>
		formatPaceMmSs(walkGroup?.pace_max_s ?? 1200),
	);
	const [paceFieldError, setPaceFieldError] = useState<string | null>(null);
	const [showJsonMobile, setShowJsonMobile] = useState(true);

	useEffect(() => {
		if (runGroup) {
			setRunPaceMinText(formatPaceMmSs(runGroup.pace_min_s));
			setRunPaceMaxText(formatPaceMmSs(runGroup.pace_max_s));
		}
	}, [runGroup?.pace_min_s, runGroup?.pace_max_s, runGroup]);

	useEffect(() => {
		if (walkGroup) {
			setWalkPaceMinText(formatPaceMmSs(walkGroup.pace_min_s));
			setWalkPaceMaxText(formatPaceMmSs(walkGroup.pace_max_s));
		}
	}, [walkGroup?.pace_min_s, walkGroup?.pace_max_s, walkGroup]);

	const jsonPreview = useMemo(() => JSON.stringify(rules, null, 2), [rules]);

	const updateRunSport = (
		patch: Partial<NonNullable<Rules["sports"]["run"]>>,
	) => {
		if (!runGroup) return;
		onChange({
			...rules,
			sports: {
				...rules.sports,
				run: { ...runGroup, ...patch },
			},
		});
	};

	const updateWalkSport = (
		patch: Partial<NonNullable<Rules["sports"]["walk"]>>,
	) => {
		if (!walkGroup) return;
		onChange({
			...rules,
			sports: {
				...rules.sports,
				walk: { ...walkGroup, ...patch },
			},
		});
	};

	const handlePaceBlurOrChange = (
		rawValue: string,
		applySeconds: (sec: number) => void,
	) => {
		const sec = parsePaceInputSeconds(rawValue);
		if (sec === null) {
			setPaceFieldError(adminCopy.rulesTab.validation.paceFormat);
			return;
		}
		setPaceFieldError(null);
		applySeconds(sec);
	};

	const sundayMult = rules.multipliers.weekday["0"] ?? 1;
	const maleFinishKm = rules.finish.min_km.M ?? rules.finish.min_km.default;
	const femaleFinishKm = rules.finish.min_km.F ?? rules.finish.min_km.default;
	const runMinMeters = Math.round((runGroup?.min_distance_km ?? 1) * 1000);
	const walkMinMeters = Math.round((walkGroup?.min_distance_km ?? 1) * 1000);

	return (
		<div className="space-y-4">
			{(errors.length > 0 || paceFieldError) && (
				<div
					role="alert"
					className="rounded-lg border border-danger-border bg-danger-bg p-4 text-xs font-semibold text-danger-text"
				>
					<div className="flex items-start gap-2">
						<CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
						<ul className="list-disc space-y-1 pl-4">
							{paceFieldError && <li>{paceFieldError}</li>}
							{errors.map((e) => (
								<li key={e}>{e}</li>
							))}
						</ul>
					</div>
				</div>
			)}

			<div className="flex flex-wrap items-center justify-between gap-2">
				<Button
					variant="outline"
					size="sm"
					disabled={readOnly}
					onClick={() => {
						onResetDefault();
						setPaceFieldError(null);
						notifyAdminToast(adminCopy.rulesTab.resetDefaultDoneToast);
					}}
				>
					<RotateCcw aria-hidden />
					<span>{adminCopy.rulesTab.resetDefaultCta}</span>
				</Button>

				<Button
					variant="ghost"
					size="sm"
					onClick={() => setShowJsonMobile((prev) => !prev)}
					className="lg:hidden"
				>
					<Code2 aria-hidden />
					<span>
						{showJsonMobile
							? adminCopy.rulesTab.toggleJsonHide
							: adminCopy.rulesTab.toggleJsonShow}
					</span>
				</Button>
			</div>

			<div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_23rem]">
				<div className="space-y-6">
					{/* Phần 1: Cự ly, Pace & Nguồn ghi nhận */}
					<section className="rounded-xl border border-border bg-surface p-5 shadow-xs">
						<h2 className="text-base font-extrabold text-ink">
							{adminCopy.rulesTab.sec1Title}
						</h2>
						<p className="mt-1 text-xs text-ink-muted">
							{adminCopy.rulesTab.sec1Desc}
						</p>

						<div className="mt-4 grid grid-cols-1 gap-3.5 sm:grid-cols-3">
							<div className="flex flex-col gap-1.5">
								<label
									htmlFor={`${baseId}-min-m`}
									className="text-xs font-bold text-ink"
								>
									{adminCopy.rulesTab.minDistanceMetersLabel}
								</label>
								<input
									id={`${baseId}-min-m`}
									type="number"
									min={100}
									step={100}
									disabled={readOnly}
									value={runMinMeters}
									onChange={(e) => {
										const meters = Number(e.target.value);
										if (Number.isFinite(meters) && meters > 0) {
											updateRunSport({ min_distance_km: meters / 1000 });
										}
									}}
									className="h-10 w-full rounded-md border border-border bg-surface px-3 text-sm text-ink tabular-nums disabled:opacity-50"
								/>
								<span className="text-xs text-ink-muted tabular-nums">
									{adminCopy.rulesTab.minDistanceMetersHelp(
										formatKm(runGroup?.min_distance_km ?? 1),
									)}
								</span>
							</div>

							<div className="flex flex-col gap-1.5">
								<label
									htmlFor={`${baseId}-pace-min`}
									className="text-xs font-bold text-ink"
								>
									{adminCopy.rulesTab.paceMinLabel}
								</label>
								<input
									id={`${baseId}-pace-min`}
									type="text"
									disabled={readOnly}
									value={runPaceMinText}
									onChange={(e) => {
										setRunPaceMinText(e.target.value);
										const sec = parsePaceInputSeconds(e.target.value);
										if (sec !== null) {
											setPaceFieldError(null);
											updateRunSport({ pace_min_s: sec });
										}
									}}
									onBlur={(e) =>
										handlePaceBlurOrChange(e.target.value, (sec) =>
											updateRunSport({ pace_min_s: sec }),
										)
									}
									className="h-10 w-full rounded-md border border-border bg-surface px-3 text-sm text-ink tabular-nums disabled:opacity-50"
								/>
								<span className="text-xs text-ink-muted tabular-nums">
									{adminCopy.rulesTab.paceHelp(runGroup?.pace_min_s ?? 210)}
								</span>
							</div>

							<div className="flex flex-col gap-1.5">
								<label
									htmlFor={`${baseId}-pace-max`}
									className="text-xs font-bold text-ink"
								>
									{adminCopy.rulesTab.paceMaxLabel}
								</label>
								<input
									id={`${baseId}-pace-max`}
									type="text"
									disabled={readOnly}
									value={runPaceMaxText}
									onChange={(e) => {
										setRunPaceMaxText(e.target.value);
										const sec = parsePaceInputSeconds(e.target.value);
										if (sec !== null) {
											setPaceFieldError(null);
											updateRunSport({ pace_max_s: sec });
										}
									}}
									onBlur={(e) =>
										handlePaceBlurOrChange(e.target.value, (sec) =>
											updateRunSport({ pace_max_s: sec }),
										)
									}
									className="h-10 w-full rounded-md border border-border bg-surface px-3 text-sm text-ink tabular-nums disabled:opacity-50"
								/>
								<span className="text-xs text-ink-muted tabular-nums">
									{adminCopy.rulesTab.paceHelp(runGroup?.pace_max_s ?? 900)}
								</span>
							</div>
						</div>

						{walkGroup?.enabled && (
							<div className="mt-4 grid grid-cols-1 gap-3.5 rounded-lg border border-brand-100 bg-tint/50 p-3.5 sm:grid-cols-3">
								<div className="flex flex-col gap-1.5">
									<label
										htmlFor={`${baseId}-walk-m`}
										className="text-xs font-bold text-ink"
									>
										{adminCopy.rulesTab.walkMinDistanceMetersLabel}
									</label>
									<input
										id={`${baseId}-walk-m`}
										type="number"
										min={100}
										step={100}
										disabled={readOnly}
										value={walkMinMeters}
										onChange={(e) => {
											const meters = Number(e.target.value);
											if (Number.isFinite(meters) && meters > 0) {
												updateWalkSport({ min_distance_km: meters / 1000 });
											}
										}}
										className="h-10 w-full rounded-md border border-border bg-surface px-3 text-sm text-ink tabular-nums disabled:opacity-50"
									/>
								</div>

								<div className="flex flex-col gap-1.5">
									<label
										htmlFor={`${baseId}-walk-min`}
										className="text-xs font-bold text-ink"
									>
										{adminCopy.rulesTab.walkPaceMinLabel}
									</label>
									<input
										id={`${baseId}-walk-min`}
										type="text"
										disabled={readOnly}
										value={walkPaceMinText}
										onChange={(e) => {
											setWalkPaceMinText(e.target.value);
											const sec = parsePaceInputSeconds(e.target.value);
											if (sec !== null) {
												setPaceFieldError(null);
												updateWalkSport({ pace_min_s: sec });
											}
										}}
										className="h-10 w-full rounded-md border border-border bg-surface px-3 text-sm text-ink tabular-nums disabled:opacity-50"
									/>
								</div>

								<div className="flex flex-col gap-1.5">
									<label
										htmlFor={`${baseId}-walk-max`}
										className="text-xs font-bold text-ink"
									>
										{adminCopy.rulesTab.walkPaceMaxLabel}
									</label>
									<input
										id={`${baseId}-walk-max`}
										type="text"
										disabled={readOnly}
										value={walkPaceMaxText}
										onChange={(e) => {
											setWalkPaceMaxText(e.target.value);
											const sec = parsePaceInputSeconds(e.target.value);
											if (sec !== null) {
												setPaceFieldError(null);
												updateWalkSport({ pace_max_s: sec });
											}
										}}
										className="h-10 w-full rounded-md border border-border bg-surface px-3 text-sm text-ink tabular-nums disabled:opacity-50"
									/>
								</div>
							</div>
						)}

						<div className="mt-4 grid grid-cols-1 gap-3.5 sm:grid-cols-2">
							<div className="flex flex-col gap-1.5">
								<label
									htmlFor={`${baseId}-pace-basis`}
									className="text-xs font-bold text-ink"
								>
									{adminCopy.rulesTab.paceBasisLabel}
								</label>
								<select
									id={`${baseId}-pace-basis`}
									disabled={readOnly}
									value={rules.pace_basis}
									onChange={(e) =>
										onChange({
											...rules,
											pace_basis: e.target.value as PaceBasis,
										})
									}
									className="h-10 w-full rounded-md border border-border bg-surface px-3 text-sm font-medium text-ink disabled:opacity-50"
								>
									<option value="moving_time">
										{adminCopy.rulesTab.paceBasisOptions.moving_time}
									</option>
									<option value="elapsed_time">
										{adminCopy.rulesTab.paceBasisOptions.elapsed_time}
									</option>
								</select>
							</div>

							<div className="flex flex-col gap-1.5">
								<label
									htmlFor={`${baseId}-sync-lag`}
									className="text-xs font-bold text-ink"
								>
									{adminCopy.rulesTab.maxSyncLagHoursLabel}
								</label>
								<input
									id={`${baseId}-sync-lag`}
									type="number"
									min={1}
									max={720}
									step={1}
									disabled={readOnly}
									value={rules.sync_deadline_hours}
									onChange={(e) => {
										const val = Number(e.target.value);
										if (Number.isFinite(val) && val > 0) {
											onChange({ ...rules, sync_deadline_hours: val });
										}
									}}
									className="h-10 w-full rounded-md border border-border bg-surface px-3 text-sm text-ink tabular-nums disabled:opacity-50"
								/>
								<span className="text-xs text-ink-muted">
									{adminCopy.rulesTab.maxSyncLagHoursHelp}
								</span>
							</div>
						</div>

						<div className="mt-4 space-y-2.5">
							<div className="flex items-start justify-between gap-3 rounded-lg border border-border-subtle bg-subtle p-3">
								<div>
									<label
										htmlFor={`${baseId}-allow-manual`}
										className="text-sm font-bold text-ink"
									>
										{adminCopy.rulesTab.allowManualLabel}
									</label>
									<p className="text-xs text-ink-muted">
										{adminCopy.rulesTab.allowManualHelp}
									</p>
								</div>
								<input
									id={`${baseId}-allow-manual`}
									type="checkbox"
									disabled={readOnly}
									checked={!rules.reject_manual}
									onChange={(e) =>
										onChange({ ...rules, reject_manual: !e.target.checked })
									}
									className="mt-1 size-4 shrink-0 accent-brand-600 disabled:opacity-50"
								/>
							</div>

							<div className="flex items-start justify-between gap-3 rounded-lg border border-border-subtle bg-subtle p-3">
								<div>
									<label
										htmlFor={`${baseId}-req-gps`}
										className="text-sm font-bold text-ink"
									>
										{adminCopy.rulesTab.requireGpsLabel}
									</label>
									<p className="text-xs text-ink-muted">
										{adminCopy.rulesTab.requireGpsHelp}
									</p>
								</div>
								<input
									id={`${baseId}-req-gps`}
									type="checkbox"
									disabled={readOnly}
									checked={rules.require_gps}
									onChange={(e) =>
										onChange({ ...rules, require_gps: e.target.checked })
									}
									className="mt-1 size-4 shrink-0 accent-brand-600 disabled:opacity-50"
								/>
							</div>

							<div className="flex items-start justify-between gap-3 rounded-lg border border-border-subtle bg-subtle p-3">
								<div>
									<label
										htmlFor={`${baseId}-allow-virt`}
										className="text-sm font-bold text-ink"
									>
										{adminCopy.rulesTab.allowVirtualLabel}
									</label>
									<p className="text-xs text-ink-muted">
										{adminCopy.rulesTab.allowVirtualHelp}
									</p>
								</div>
								<input
									id={`${baseId}-allow-virt`}
									type="checkbox"
									disabled={readOnly}
									checked={rules.allow_trainer}
									onChange={(e) =>
										onChange({ ...rules, allow_trainer: e.target.checked })
									}
									className="mt-1 size-4 shrink-0 accent-brand-600 disabled:opacity-50"
								/>
							</div>
						</div>
					</section>

					{/* Phần 2: Hệ số nhân, Trần ngày & Hoàn thành */}
					<section className="rounded-xl border border-border bg-surface p-5 shadow-xs">
						<h2 className="text-base font-extrabold text-ink">
							{adminCopy.rulesTab.sec2Title}
						</h2>
						<p className="mt-1 text-xs text-ink-muted">
							{adminCopy.rulesTab.sec2Desc}
						</p>

						<div className="mt-4 grid grid-cols-1 gap-3.5 sm:grid-cols-3">
							<div className="flex flex-col gap-1.5">
								<label
									htmlFor={`${baseId}-sun-mult`}
									className="text-xs font-bold text-ink"
								>
									{adminCopy.rulesTab.sundayMultiplierLabel}
								</label>
								<input
									id={`${baseId}-sun-mult`}
									type="number"
									min={1}
									max={5}
									step={0.5}
									disabled={readOnly}
									value={sundayMult}
									onChange={(e) => {
										const mult = Number(e.target.value);
										if (!Number.isFinite(mult) || mult <= 0) return;
										const nextWeekday = { ...rules.multipliers.weekday };
										if (mult === 1) {
											delete nextWeekday["0"];
										} else {
											nextWeekday["0"] = mult;
										}
										onChange({
											...rules,
											multipliers: {
												...rules.multipliers,
												weekday: nextWeekday,
											},
										});
									}}
									className="h-10 w-full rounded-md border border-border bg-surface px-3 text-sm text-ink tabular-nums disabled:opacity-50"
								/>
							</div>

							<div className="flex flex-col gap-1.5">
								<label
									htmlFor={`${baseId}-daily-cap`}
									className="text-xs font-bold text-ink"
								>
									{adminCopy.rulesTab.dailyCapKmLabel}
								</label>
								<input
									id={`${baseId}-daily-cap`}
									type="number"
									min={1}
									step={0.5}
									disabled={readOnly}
									value={rules.daily_cap_km ?? ""}
									placeholder={adminCopy.rulesTab.dailyCapKmPlaceholder}
									onChange={(e) => {
										const raw = e.target.value.trim();
										if (raw === "") {
											onChange({ ...rules, daily_cap_km: null });
											return;
										}
										const parsed = Number(raw);
										if (Number.isFinite(parsed) && parsed > 0) {
											onChange({ ...rules, daily_cap_km: parsed });
										}
									}}
									className="h-10 w-full rounded-md border border-border bg-surface px-3 text-sm text-ink tabular-nums disabled:opacity-50"
								/>
							</div>

							<div className="flex flex-col gap-1.5">
								<label
									htmlFor={`${baseId}-fin-days`}
									className="text-xs font-bold text-ink"
								>
									{adminCopy.rulesTab.finishMinDaysLabel}
								</label>
								<input
									id={`${baseId}-fin-days`}
									type="number"
									min={0}
									step={1}
									disabled={readOnly}
									value={rules.finish.min_days}
									onChange={(e) => {
										const val = Number(e.target.value);
										if (Number.isInteger(val) && val >= 0) {
											onChange({
												...rules,
												finish: { ...rules.finish, min_days: val },
											});
										}
									}}
									className="h-10 w-full rounded-md border border-border bg-surface px-3 text-sm text-ink tabular-nums disabled:opacity-50"
								/>
							</div>
						</div>

						<div className="mt-4 grid grid-cols-1 gap-3.5 sm:grid-cols-3">
							<div className="flex flex-col gap-1.5">
								<label
									htmlFor={`${baseId}-fin-m`}
									className="text-xs font-bold text-ink"
								>
									{adminCopy.rulesTab.finishMaleKmLabel}
								</label>
								<input
									id={`${baseId}-fin-m`}
									type="number"
									min={0}
									step={1}
									disabled={readOnly}
									value={maleFinishKm}
									onChange={(e) => {
										const val = Number(e.target.value);
										if (Number.isFinite(val) && val >= 0) {
											onChange({
												...rules,
												finish: {
													...rules.finish,
													min_km: {
														M: val,
														F: femaleFinishKm,
														default: Math.min(val, femaleFinishKm),
													},
												},
											});
										}
									}}
									className="h-10 w-full rounded-md border border-border bg-surface px-3 text-sm text-ink tabular-nums disabled:opacity-50"
								/>
							</div>

							<div className="flex flex-col gap-1.5">
								<label
									htmlFor={`${baseId}-fin-f`}
									className="text-xs font-bold text-ink"
								>
									{adminCopy.rulesTab.finishFemaleKmLabel}
								</label>
								<input
									id={`${baseId}-fin-f`}
									type="number"
									min={0}
									step={1}
									disabled={readOnly}
									value={femaleFinishKm}
									onChange={(e) => {
										const val = Number(e.target.value);
										if (Number.isFinite(val) && val >= 0) {
											onChange({
												...rules,
												finish: {
													...rules.finish,
													min_km: {
														M: maleFinishKm,
														F: val,
														default: Math.min(maleFinishKm, val),
													},
												},
											});
										}
									}}
									className="h-10 w-full rounded-md border border-border bg-surface px-3 text-sm text-ink tabular-nums disabled:opacity-50"
								/>
							</div>

							<div className="flex flex-col gap-1.5">
								<label
									htmlFor={`${baseId}-fin-basis`}
									className="text-xs font-bold text-ink"
								>
									{adminCopy.rulesTab.finishKmBasisLabel}
								</label>
								<select
									id={`${baseId}-fin-basis`}
									disabled={readOnly}
									value={rules.finish.km_basis}
									onChange={(e) =>
										onChange({
											...rules,
											finish: {
												...rules.finish,
												km_basis: e.target.value as "total_km" | "points_km",
											},
										})
									}
									className="h-10 w-full rounded-md border border-border bg-surface px-3 text-sm font-medium text-ink disabled:opacity-50"
								>
									<option value="total_km">
										{adminCopy.rulesTab.finishKmBasisOptions.total_km}
									</option>
									<option value="points_km">
										{adminCopy.rulesTab.finishKmBasisOptions.points_km}
									</option>
								</select>
							</div>
						</div>
					</section>

					{/* Phần 3: Chống gian lận & Nghi vấn */}
					<section className="rounded-xl border border-border bg-surface p-5 shadow-xs">
						<h2 className="text-base font-extrabold text-ink">
							{adminCopy.rulesTab.sec3Title}
						</h2>
						<p className="mt-1 text-xs text-ink-muted">
							{adminCopy.rulesTab.sec3Desc}
						</p>

						<div className="mt-4 grid grid-cols-1 gap-3.5 sm:grid-cols-2">
							<div className="flex flex-col gap-1.5">
								<label
									htmlFor={`${baseId}-max-spd`}
									className="text-xs font-bold text-ink"
								>
									{adminCopy.rulesTab.maxSpeedKmhLabel}
								</label>
								<input
									id={`${baseId}-max-spd`}
									type="number"
									min={10}
									max={60}
									step={1}
									disabled={readOnly}
									aria-describedby={`${baseId}-max-spd-hint`}
									value={rules.split_check.max_speed_kmh}
									onChange={(e) => {
										const kmh = Number(e.target.value);
										if (Number.isFinite(kmh) && kmh > 0) {
											onChange({
												...rules,
												split_check: {
													...rules.split_check,
													max_speed_kmh: kmh,
												},
											});
										}
									}}
									className="h-10 w-full rounded-md border border-border bg-surface px-3 text-sm text-ink tabular-nums disabled:opacity-50"
								/>
								<p
									id={`${baseId}-max-spd-hint`}
									className="text-xs text-ink-muted"
								>
									{adminCopy.rulesTab.maxSpeedKmhHint}
								</p>
							</div>

							<div className="flex flex-col gap-1.5">
								<label
									htmlFor={`${baseId}-hr-mode`}
									className="text-xs font-bold text-ink"
								>
									{adminCopy.rulesTab.hrCheckModeLabel}
								</label>
								<select
									id={`${baseId}-hr-mode`}
									disabled={readOnly}
									value={rules.anti_cheat.hr_policy.mode}
									onChange={(e) =>
										onChange({
											...rules,
											anti_cheat: {
												...rules.anti_cheat,
												hr_policy: {
													...rules.anti_cheat.hr_policy,
													mode: e.target.value as
														| "off"
														| "top_n"
														| "threshold"
														| "all",
												},
											},
										})
									}
									className="h-10 w-full rounded-md border border-border bg-surface px-3 text-sm font-medium text-ink disabled:opacity-50"
								>
									<option value="off">
										{adminCopy.rulesTab.hrCheckModeOptions.off}
									</option>
									<option value="top_n">
										{adminCopy.rulesTab.hrCheckModeOptions.top_n}
									</option>
									<option value="threshold">
										{adminCopy.rulesTab.hrCheckModeOptions.threshold}
									</option>
									<option value="all">
										{adminCopy.rulesTab.hrCheckModeOptions.all}
									</option>
								</select>
							</div>

							{rules.anti_cheat.home_area && (
								<div className="flex flex-col items-start gap-1.5">
									<p className="text-xs font-bold text-ink">
										{adminCopy.rulesTab.homeAreaLabel}
									</p>
									<p className="text-xs text-ink-muted">
										{adminCopy.rulesTab.homeAreaHint(
											rules.anti_cheat.home_area.radius_km,
										)}
									</p>
									<Button
										type="button"
										variant="outline"
										size="sm"
										disabled={readOnly}
										onClick={() =>
											onChange({
												...rules,
												anti_cheat: { ...rules.anti_cheat, home_area: null },
											})
										}
									>
										{adminCopy.rulesTab.homeAreaRemove}
									</Button>
								</div>
							)}

							<div className="flex flex-col gap-1.5">
								<label
									htmlFor={`${baseId}-watch-at`}
									className="text-xs font-bold text-ink"
								>
									{adminCopy.rulesTab.watchAtLabel}
								</label>
								<input
									id={`${baseId}-watch-at`}
									type="number"
									min={0}
									max={99}
									step={1}
									disabled={readOnly}
									value={rules.suspicion.watch_at}
									onChange={(e) => {
										const val = Number(e.target.value);
										if (Number.isFinite(val) && val >= 0) {
											onChange({
												...rules,
												suspicion: { ...rules.suspicion, watch_at: val },
											});
										}
									}}
									className="h-10 w-full rounded-md border border-border bg-surface px-3 text-sm text-ink tabular-nums disabled:opacity-50"
								/>
							</div>

							<div className="flex flex-col gap-1.5">
								<label
									htmlFor={`${baseId}-suspect-at`}
									className="text-xs font-bold text-ink"
								>
									{adminCopy.rulesTab.suspectAtLabel}
								</label>
								<input
									id={`${baseId}-suspect-at`}
									type="number"
									min={1}
									max={100}
									step={1}
									disabled={readOnly}
									value={rules.suspicion.suspect_at}
									onChange={(e) => {
										const val = Number(e.target.value);
										if (Number.isFinite(val) && val > 0) {
											onChange({
												...rules,
												suspicion: { ...rules.suspicion, suspect_at: val },
											});
										}
									}}
									className="h-10 w-full rounded-md border border-border bg-surface px-3 text-sm text-ink tabular-nums disabled:opacity-50"
								/>
							</div>
						</div>

						<div className="mt-4 flex items-start justify-between gap-3 rounded-lg border border-border-subtle bg-subtle p-3">
							<div>
								<label
									htmlFor={`${baseId}-hold-new`}
									className="text-sm font-bold text-ink"
								>
									{adminCopy.rulesTab.holdNewLabel}
								</label>
								<p className="text-xs text-ink-muted">
									{adminCopy.rulesTab.holdNewHelp}
								</p>
							</div>
							<input
								id={`${baseId}-hold-new`}
								type="checkbox"
								disabled={readOnly}
								checked={rules.suspicion.action_on_suspect === "hold_new"}
								onChange={(e) =>
									onChange({
										...rules,
										suspicion: {
											...rules.suspicion,
											action_on_suspect: e.target.checked
												? "hold_new"
												: "flag_only",
										},
									})
								}
								className="mt-1 size-4 shrink-0 accent-brand-600 disabled:opacity-50"
							/>
						</div>
					</section>

					{/* Phần 4: Hiển thị Nhật ký & Bảng xếp hạng */}
					<section className="rounded-xl border border-border bg-surface p-5 shadow-xs">
						<h2 className="text-base font-extrabold text-ink">
							{adminCopy.rulesTab.sec4Title}
						</h2>
						<p className="mt-1 text-xs text-ink-muted">
							{adminCopy.rulesTab.sec4Desc}
						</p>

						<div className="mt-4 grid grid-cols-1 gap-3.5 sm:grid-cols-2">
							<div className="flex flex-col gap-1.5">
								<label
									htmlFor={`${baseId}-act-vis`}
									className="text-xs font-bold text-ink"
								>
									{adminCopy.rulesTab.activityLogVisibilityLabel}
								</label>
								<select
									id={`${baseId}-act-vis`}
									disabled={readOnly}
									value={rules.activity_log.visibility}
									onChange={(e) =>
										onChange({
											...rules,
											activity_log: {
												...rules.activity_log,
												visibility: e.target.value as
													| "off"
													| "summary"
													| "full",
											},
										})
									}
									className="h-10 w-full rounded-md border border-border bg-surface px-3 text-sm font-medium text-ink disabled:opacity-50"
								>
									<option value="off">
										{adminCopy.rulesTab.activityLogOptions.off}
									</option>
									<option value="summary">
										{adminCopy.rulesTab.activityLogOptions.summary}
									</option>
									<option value="full">
										{adminCopy.rulesTab.activityLogOptions.full}
									</option>
								</select>
							</div>

							<div className="flex flex-col gap-1.5">
								<label
									htmlFor={`${baseId}-lb-vis`}
									className="text-xs font-bold text-ink"
								>
									{adminCopy.rulesTab.leaderboardVisibilityLabel}
								</label>
								<select
									id={`${baseId}-lb-vis`}
									disabled={readOnly}
									value={rules.leaderboard.visibility}
									onChange={(e) => {
										const parsed = leaderboardVisibilitySchema.safeParse(
											e.target.value,
										);
										if (!parsed.success) return;
										onChange({
											...rules,
											leaderboard: {
												visibility: parsed.data,
											},
										});
									}}
									className="h-10 w-full rounded-md border border-border bg-surface px-3 text-sm font-medium text-ink disabled:opacity-50"
								>
									<option value="members">
										{adminCopy.rulesTab.leaderboardOptions.members}
									</option>
									<option value="self_only">
										{adminCopy.rulesTab.leaderboardOptions.self_only}
									</option>
								</select>
							</div>
						</div>
					</section>
				</div>

				{/* Cột xem trước JSON trực tiếp */}
				<aside className={cn("lg:block", showJsonMobile ? "block" : "hidden")}>
					<div className="sticky top-20 rounded-xl border border-border bg-subtle p-4 shadow-xs">
						<h3 className="text-sm font-extrabold text-ink">
							{adminCopy.rulesTab.jsonPreviewTitle}
						</h3>
						<p className="mt-0.5 text-xs text-ink-muted">
							{adminCopy.rulesTab.jsonPreviewSubtitle}
						</p>
						<pre className="mt-3 max-h-[34rem] overflow-auto rounded-lg border border-border bg-surface p-3 text-xs leading-relaxed text-ink-2 tabular-nums">
							{jsonPreview}
						</pre>
					</div>
				</aside>
			</div>
		</div>
	);
}
