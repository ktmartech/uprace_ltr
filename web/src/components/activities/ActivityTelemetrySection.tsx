import type {
	ActivityBestEffortItem,
	ActivityLapItem,
	ActivityRichSplitItem,
	ActivitySplitItem,
	StreamKmPoint,
	StreamSamplePoint,
} from "@shared/activities";
import { Award, Timer } from "lucide-react";
import { type PointerEvent, type ReactNode, useMemo, useState } from "react";
import { formatKm } from "@/components/me/me-format";
import {
	activitiesCopy,
	formatDurationHms,
	formatPaceMmSs,
	formatSignedElevM,
} from "@/copy/activities";
import { cn } from "@/lib/utils";

type XAxisMode = "distance" | "time";
export type TelemetryTrackId =
	| "pace"
	| "hr"
	| "elev"
	| "cadence"
	| "watts"
	| "temp";

const MAX_MOVING_PACE_SEC_PER_KM = 1080; // 18:00/km — loại bỏ nhiễu khi đứng chờ đèn đỏ

function smoothSeriesValues(
	raw: readonly (number | null)[],
	radius = 1,
): (number | null)[] {
	if (radius <= 0 || raw.length < 3) return [...raw];
	return raw.map((val, idx) => {
		if (val === null || !Number.isFinite(val)) return null;
		let weightedSum = 0;
		let weightTotal = 0;
		for (let offset = -radius; offset <= radius; offset++) {
			const neighbor = raw[idx + offset];
			if (
				neighbor === null ||
				neighbor === undefined ||
				!Number.isFinite(neighbor)
			) {
				continue;
			}
			const w = offset === 0 ? 2 : 1;
			weightedSum += neighbor * w;
			weightTotal += w;
		}
		return weightTotal > 0 ? weightedSum / weightTotal : val;
	});
}

function computeStats(
	values: readonly number[],
	invert: boolean,
): {
	readonly min: number;
	readonly max: number;
	readonly avg: number;
	readonly plotMin: number;
	readonly plotMax: number;
	readonly bestDisplay: number;
	readonly lowDisplay: number;
} | null {
	if (values.length === 0) return null;
	const sorted = [...values].sort((a, b) => a - b);
	const min = sorted[0] ?? 0;
	const max = sorted[sorted.length - 1] ?? 0;
	const sum = values.reduce((acc, v) => acc + v, 0);
	const avg = sum / values.length;

	const p02 = sorted[Math.floor(sorted.length * 0.02)] ?? min;
	const p96 = sorted[Math.floor(sorted.length * 0.96)] ?? max;
	const plotMin = invert ? p02 : min;
	const plotMax = invert ? Math.max(p02 + 10, p96) : max;

	return {
		min,
		max,
		avg,
		plotMin,
		plotMax,
		bestDisplay: invert ? min : max,
		lowDisplay: invert ? max : min,
	};
}

interface TelemetryTrackPlotProps {
	readonly trackId: TelemetryTrackId;
	readonly title: string;
	readonly ariaLabel: string;
	readonly samples: readonly StreamSamplePoint[];
	readonly xAxisMode: XAxisMode;
	readonly getValue: (pt: StreamSamplePoint) => number | null;
	readonly getSecondaryValue?: (pt: StreamSamplePoint) => number | null;
	readonly secondaryLabel?: string;
	readonly formatValue: (val: number) => string;
	readonly renderTooltipBody: (pt: StreamSamplePoint) => ReactNode;
	readonly renderCompactBadge: (pt: StreamSamplePoint) => string | null;
	readonly strokeClass: string;
	readonly fillClass: string;
	readonly dotClass: string;
	readonly badgeTextClass: string;
	readonly invert?: boolean;
	readonly clampOutliers?: boolean;
	readonly smoothRadius?: number;
	readonly activeIndex: number | null;
	readonly isHoveredTrack: boolean;
	readonly onHoverTrack: (
		trackId: TelemetryTrackId | null,
		index: number | null,
	) => void;
}

function TelemetryTrackPlot({
	trackId,
	title,
	ariaLabel,
	samples,
	xAxisMode,
	getValue,
	getSecondaryValue,
	secondaryLabel,
	formatValue,
	renderTooltipBody,
	renderCompactBadge,
	strokeClass,
	fillClass,
	dotClass,
	badgeTextClass,
	invert = false,
	clampOutliers = false,
	smoothRadius = 0,
	activeIndex,
	isHoveredTrack,
	onHoverTrack,
}: TelemetryTrackPlotProps) {
	const rawSeries = useMemo(() => samples.map(getValue), [samples, getValue]);
	const plottedSeries = useMemo(
		() => smoothSeriesValues(rawSeries, smoothRadius),
		[rawSeries, smoothRadius],
	);
	const secondaryPlottedSeries = useMemo(() => {
		if (!getSecondaryValue) return null;
		return smoothSeriesValues(samples.map(getSecondaryValue), smoothRadius);
	}, [samples, getSecondaryValue, smoothRadius]);

	const validStatsValues = useMemo(
		() =>
			rawSeries.filter((v): v is number => v !== null && Number.isFinite(v)),
		[rawSeries],
	);

	const stats = useMemo(
		() => computeStats(validStatsValues, clampOutliers && invert),
		[validStatsValues, clampOutliers, invert],
	);

	if (!stats || samples.length < 2) {
		return null;
	}

	const minBound = clampOutliers ? stats.plotMin : stats.min;
	const maxBound = clampOutliers ? stats.plotMax : stats.max;
	const span = Math.max(1e-3, maxBound - minBound);

	const firstX =
		xAxisMode === "distance" ? (samples[0]?.d ?? 0) : (samples[0]?.t ?? 0);
	const lastSample = samples[samples.length - 1];
	const lastX =
		xAxisMode === "distance"
			? (lastSample?.d ?? 1)
			: (lastSample?.t ?? samples.length - 1);
	const xSpan = Math.max(1e-3, lastX - firstX);

	const getXCoord = (idx: number): number => {
		const s = samples[idx];
		if (!s) return 0;
		const rawX = xAxisMode === "distance" ? s.d : s.t;
		return Math.max(0, Math.min(1000, ((rawX - firstX) / xSpan) * 1000));
	};

	const getYCoord = (val: number): number => {
		const clamped = Math.max(minBound, Math.min(maxBound, val));
		const ratio = (clamped - minBound) / span;
		const norm = invert ? ratio : 1 - ratio;
		return 12 + norm * 116;
	};

	const validCoords: { x: number; y: number }[] = [];
	for (let i = 0; i < samples.length; i++) {
		const v = plottedSeries[i] ?? null;
		if (v === null || !Number.isFinite(v)) continue;
		validCoords.push({
			x: getXCoord(i),
			y: getYCoord(v),
		});
	}

	if (validCoords.length < 2) return null;

	const linePath = validCoords
		.map(
			(pt, i) => `${i === 0 ? "M" : "L"}${pt.x.toFixed(1)},${pt.y.toFixed(1)}`,
		)
		.join(" ");
	const firstCoord = validCoords[0];
	const lastCoord = validCoords[validCoords.length - 1];
	const areaPath =
		firstCoord && lastCoord
			? `${linePath} L${lastCoord.x.toFixed(1)},138 L${firstCoord.x.toFixed(1)},138 Z`
			: "";

	let secondaryPath = "";
	if (secondaryPlottedSeries) {
		const secPts: string[] = [];
		for (let i = 0; i < samples.length; i++) {
			const sv = secondaryPlottedSeries[i] ?? null;
			if (sv === null || !Number.isFinite(sv)) continue;
			secPts.push(
				`${secPts.length === 0 ? "M" : "L"}${getXCoord(i).toFixed(1)},${getYCoord(sv).toFixed(1)}`,
			);
		}
		if (secPts.length >= 2) {
			secondaryPath = secPts.join(" ");
		}
	}

	const avgY = getYCoord(stats.avg);
	const topTickLabel = formatValue(invert ? minBound : maxBound);
	const midTickLabel = formatValue((minBound + maxBound) / 2);
	const botTickLabel = formatValue(invert ? maxBound : minBound);

	const activeSample = activeIndex !== null ? samples[activeIndex] : undefined;
	const activePlotVal =
		activeIndex !== null
			? (plottedSeries[activeIndex] ??
				(activeSample ? getValue(activeSample) : null))
			: null;
	const activeX = activeIndex !== null ? getXCoord(activeIndex) : null;
	const activeY =
		activePlotVal !== null && Number.isFinite(activePlotVal)
			? getYCoord(activePlotVal)
			: null;

	const xPct = activeX !== null ? (activeX / 1000) * 100 : null;
	const yPct = activeY !== null ? (activeY / 140) * 100 : null;
	const placeTooltipLeft = xPct !== null && xPct > 58;
	const compactBadgeText =
		!isHoveredTrack && activeSample ? renderCompactBadge(activeSample) : null;

	const resolveSampleFromPointer = (
		e: PointerEvent<SVGSVGElement>,
	): number | null => {
		const rect = e.currentTarget.getBoundingClientRect();
		if (rect.width <= 0) return null;
		const clientX = Number.isFinite(e.clientX) ? e.clientX : rect.left;
		const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
		const targetX = firstX + ratio * xSpan;

		let bestIdx = 0;
		let bestDiff = Infinity;
		for (let i = 0; i < samples.length; i++) {
			const s = samples[i];
			if (!s) continue;
			const curX = xAxisMode === "distance" ? s.d : s.t;
			const diff = Math.abs(curX - targetX);
			if (diff < bestDiff) {
				bestDiff = diff;
				bestIdx = i;
			}
		}
		return bestIdx;
	};

	const summaryLabel = invert
		? activitiesCopy.detail.charts.paceStatsSummary(
				formatValue(stats.lowDisplay),
				formatValue(stats.avg),
				formatValue(stats.bestDisplay),
			)
		: activitiesCopy.detail.charts.statsSummary(
				formatValue(stats.lowDisplay),
				formatValue(stats.avg),
				formatValue(stats.bestDisplay),
			);

	return (
		<div
			className={cn(
				"rounded-xl border bg-subtle/55 p-3.5 transition-colors",
				isHoveredTrack ? "border-border shadow-xs" : "border-border-subtle",
			)}
		>
			<div className="mb-2 flex flex-wrap items-center justify-between gap-2">
				<div className="flex flex-wrap items-center gap-2.5">
					<span className="text-xs font-bold text-ink">{title}</span>
					{secondaryPath && secondaryLabel && (
						<span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-ink-muted">
							<span
								aria-hidden
								className="inline-block w-3 border-t-2 border-dashed border-brand-600"
							/>
							<span>{secondaryLabel}</span>
						</span>
					)}
				</div>
				<span className="text-[11px] font-medium text-ink-muted tabular-nums">
					{summaryLabel}
				</span>
			</div>

			<div className="grid grid-cols-[48px_minmax(0,1fr)] items-stretch gap-2.5">
				<div
					aria-hidden
					className="flex flex-col justify-between py-1 text-right text-[10px] font-semibold text-ink-muted tabular-nums"
				>
					<span>{topTickLabel}</span>
					<span>{midTickLabel}</span>
					<span>{botTickLabel}</span>
				</div>

				{/* Khung ngoài overflow-visible để tooltip nổi tự nhiên không bị cắt mép */}
				<div className="relative h-32 w-full">
					<div className="absolute inset-0 overflow-hidden rounded-lg border border-border-subtle bg-canvas">
						<svg
							viewBox="0 0 1000 140"
							preserveAspectRatio="none"
							role="img"
							aria-label={ariaLabel}
							onPointerMove={(e) =>
								onHoverTrack(trackId, resolveSampleFromPointer(e))
							}
							onPointerDown={(e) =>
								onHoverTrack(trackId, resolveSampleFromPointer(e))
							}
							onPointerLeave={() => onHoverTrack(null, null)}
							className="h-full w-full cursor-crosshair touch-pan-y select-none"
						>
							<line
								x1="0"
								y1="12"
								x2="1000"
								y2="12"
								strokeWidth="1"
								vectorEffect="non-scaling-stroke"
								className="stroke-border-subtle"
							/>
							<line
								x1="0"
								y1="70"
								x2="1000"
								y2="70"
								strokeWidth="1"
								vectorEffect="non-scaling-stroke"
								className="stroke-border-subtle"
							/>
							<line
								x1="0"
								y1="128"
								x2="1000"
								y2="128"
								strokeWidth="1"
								vectorEffect="non-scaling-stroke"
								className="stroke-border-subtle"
							/>

							<line
								x1="0"
								y1={avgY}
								x2="1000"
								y2={avgY}
								strokeWidth="1"
								strokeDasharray="4 4"
								vectorEffect="non-scaling-stroke"
								className="stroke-ink-faint/55"
							/>

							{areaPath && <path d={areaPath} className={fillClass} />}

							{secondaryPath && (
								<path
									d={secondaryPath}
									fill="none"
									strokeWidth="1.6"
									strokeDasharray="5 4"
									vectorEffect="non-scaling-stroke"
									className="stroke-brand-600/80"
								/>
							)}

							<path
								d={linePath}
								fill="none"
								strokeWidth="2.1"
								strokeLinecap="round"
								strokeLinejoin="round"
								vectorEffect="non-scaling-stroke"
								className={strokeClass}
							/>

							{activeX !== null && (
								<line
									x1={activeX}
									y1="0"
									x2={activeX}
									y2="140"
									strokeWidth="1.5"
									vectorEffect="non-scaling-stroke"
									className="stroke-ink/65"
								/>
							)}
						</svg>
					</div>

					{/* Chấm vị trí trên đường cong */}
					{xPct !== null && yPct !== null && (
						<span
							aria-hidden
							style={{
								left: `${xPct}%`,
								top: `${yPct}%`,
							}}
							className={cn(
								"pointer-events-none absolute z-10 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-surface shadow-xs transition-transform",
								isHoveredTrack ? "size-3.5 scale-110" : "size-2.5",
								dotClass,
							)}
						/>
					)}

					{/* Tooltip nổi trực tiếp trên biểu đồ đang được hover */}
					{isHoveredTrack && activeSample && xPct !== null && (
						<div
							data-testid={`chart-tooltip-${trackId}`}
							style={{
								left: `${xPct}%`,
								top: `${Math.max(18, Math.min(82, yPct ?? 42))}%`,
							}}
							className={cn(
								"pointer-events-none absolute z-20 -translate-y-1/2 rounded-lg border border-border bg-surface/96 px-3 py-2 text-xs shadow-md backdrop-blur-xs whitespace-nowrap tabular-nums",
								placeTooltipLeft
									? "-translate-x-[calc(100%+12px)]"
									: "translate-x-3",
							)}
						>
							<div className="mb-1 flex items-center gap-2 border-b border-border-subtle pb-1 text-[11px] font-semibold text-ink-muted">
								<span>{formatKm(activeSample.d / 1000)} km</span>
								<span aria-hidden>·</span>
								<span>{formatDurationHms(activeSample.t)}</span>
								{!activeSample.moving && (
									<span className="rounded-sm bg-warn-bg px-1.5 py-0.2 text-[10px] font-bold text-warn-text">
										{activitiesCopy.detail.charts.pausedBadge}
									</span>
								)}
							</div>
							{renderTooltipBody(activeSample)}
						</div>
					)}

					{/* Nhãn gọn đồng bộ trên các biểu đồ còn lại khi đang rê chuột ở biểu đồ khác hoặc bản đồ */}
					{compactBadgeText && xPct !== null && (
						<div
							aria-hidden
							style={{ left: `${xPct}%` }}
							className={cn(
								"pointer-events-none absolute top-1.5 z-10 rounded-md border border-border-subtle bg-surface/92 px-1.5 py-0.5 text-[10px] font-bold shadow-xs whitespace-nowrap tabular-nums",
								placeTooltipLeft
									? "-translate-x-[calc(100%+6px)]"
									: "translate-x-1.5",
								badgeTextClass,
							)}
						>
							{compactBadgeText}
						</div>
					)}
				</div>
			</div>
		</div>
	);
}

function LegacyKmSparkline({
	values,
	ariaLabel,
	strokeClass,
	invert = false,
}: {
	readonly values: readonly number[];
	readonly ariaLabel: string;
	readonly strokeClass: string;
	readonly invert?: boolean;
}) {
	if (values.length === 0) return null;
	const minVal = Math.min(...values);
	const maxVal = Math.max(...values);
	const span = Math.max(1, maxVal - minVal);
	const points =
		values.length === 1
			? "8,14 92,14"
			: values
					.map((val, idx) => {
						const x = (idx / (values.length - 1)) * 92 + 4;
						const ratio = (val - minVal) / span;
						const normalized = invert ? ratio : 1 - ratio;
						const y = normalized * 20 + 4;
						return `${x.toFixed(1)},${y.toFixed(1)}`;
					})
					.join(" ");

	return (
		<svg
			viewBox="0 0 100 28"
			role="img"
			aria-label={ariaLabel}
			className="h-16 w-full rounded-md bg-subtle p-2"
		>
			<polyline
				points={points}
				fill="none"
				strokeWidth="2"
				strokeLinecap="round"
				strokeLinejoin="round"
				className={strokeClass}
			/>
		</svg>
	);
}

export function TelemetryAnalysisCard({
	samples,
	kmSeries,
	activeSampleIndex,
	onSelectSampleIndex,
}: {
	readonly samples: readonly StreamSamplePoint[];
	readonly kmSeries: readonly StreamKmPoint[];
	readonly activeSampleIndex: number | null;
	readonly onSelectSampleIndex: (index: number | null) => void;
}) {
	const [xAxisMode, setXAxisMode] = useState<XAxisMode>("distance");
	const [hoveredTrackId, setHoveredTrackId] = useState<TelemetryTrackId | null>(
		null,
	);

	const handleHoverTrack = (
		trackId: TelemetryTrackId | null,
		index: number | null,
	) => {
		setHoveredTrackId(trackId);
		onSelectSampleIndex(index);
	};

	if (samples.length < 2) {
		if (kmSeries.length === 0) return null;
		const paceValues = kmSeries
			.map((pt) => pt.pace_s_per_km)
			.filter((v): v is number => v !== null && v > 0);
		const hrValues = kmSeries
			.map((pt) => pt.hr)
			.filter((v): v is number => v !== null && v > 0);
		const elevValues = kmSeries
			.map((pt) => pt.elev_m)
			.filter((v): v is number => v !== null);
		if (
			paceValues.length === 0 &&
			hrValues.length === 0 &&
			elevValues.length === 0
		) {
			return null;
		}
		return (
			<section className="rounded-xl border border-border bg-surface p-5">
				<h2 className="mb-4 text-base font-bold text-ink">
					{activitiesCopy.detail.charts.legacyTitle}
				</h2>
				<div className="space-y-4">
					{paceValues.length > 0 && (
						<div>
							<div className="mb-1.5 text-xs font-bold text-ink-2">
								{activitiesCopy.detail.charts.paceTitle}
							</div>
							<LegacyKmSparkline
								values={paceValues}
								ariaLabel={activitiesCopy.detail.charts.paceAriaLabel}
								strokeClass="stroke-strava"
								invert
							/>
						</div>
					)}
					{hrValues.length > 0 && (
						<div>
							<div className="mb-1.5 text-xs font-bold text-ink-2">
								{activitiesCopy.detail.charts.hrTitle}
							</div>
							<LegacyKmSparkline
								values={hrValues}
								ariaLabel={activitiesCopy.detail.charts.hrAriaLabel}
								strokeClass="stroke-danger"
							/>
						</div>
					)}
					{elevValues.length > 0 && (
						<div>
							<div className="mb-1.5 text-xs font-bold text-ink-2">
								{activitiesCopy.detail.charts.elevTitle}
							</div>
							<LegacyKmSparkline
								values={elevValues}
								ariaLabel={activitiesCopy.detail.charts.elevAriaLabel}
								strokeClass="stroke-brand-600"
							/>
						</div>
					)}
				</div>
			</section>
		);
	}

	const getMovingPace = (pt: StreamSamplePoint): number | null =>
		pt.moving &&
		pt.pace_s_per_km !== null &&
		pt.pace_s_per_km > 0 &&
		pt.pace_s_per_km <= MAX_MOVING_PACE_SEC_PER_KM
			? pt.pace_s_per_km
			: null;

	const getMovingGap = (pt: StreamSamplePoint): number | null =>
		pt.moving &&
		pt.gap_s_per_km !== null &&
		pt.gap_s_per_km > 0 &&
		pt.gap_s_per_km <= MAX_MOVING_PACE_SEC_PER_KM
			? pt.gap_s_per_km
			: null;

	const hasPace = samples.some((s) => getMovingPace(s) !== null);
	const hasGap = samples.some((s) => {
		const p = getMovingPace(s);
		const g = getMovingGap(s);
		return p !== null && g !== null && Math.abs(g - p) >= 3;
	});
	const hasHr = samples.some((s) => s.hr !== null);
	const hasElev = samples.some((s) => s.elev_m !== null);
	const hasCadence = samples.some((s) => s.cadence !== null);
	const hasWatts = samples.some((s) => s.watts !== null && s.watts > 0);
	const hasTemp = samples.some((s) => s.temp_c !== null);

	if (!hasPace && !hasHr && !hasElev && !hasCadence && !hasWatts && !hasTemp) {
		return null;
	}

	const firstSample = samples[0];
	const lastSample = samples[samples.length - 1];
	const totalDistKm = ((lastSample?.d ?? 0) - (firstSample?.d ?? 0)) / 1000;
	const totalTimeS = (lastSample?.t ?? 0) - (firstSample?.t ?? 0);
	const tp = activitiesCopy.detail.charts.tooltip;

	return (
		<section className="rounded-xl border border-border bg-surface p-5">
			<div className="mb-4 flex flex-wrap items-center justify-between gap-2">
				<div>
					<h2 className="text-base font-bold text-ink">
						{activitiesCopy.detail.charts.title}
					</h2>
					<p className="mt-0.5 text-xs text-ink-muted">
						{activitiesCopy.detail.charts.scrubberHint}
					</p>
				</div>

				<fieldset
					aria-label={activitiesCopy.detail.charts.title}
					className="inline-flex items-center rounded-md border border-border bg-subtle p-0.5 text-xs"
				>
					<button
						type="button"
						onClick={() => setXAxisMode("distance")}
						aria-pressed={xAxisMode === "distance"}
						className={cn(
							"rounded-sm px-2.5 py-1 text-xs font-semibold transition-colors",
							xAxisMode === "distance"
								? "bg-surface text-ink shadow-xs"
								: "text-ink-muted hover:text-ink",
						)}
					>
						{activitiesCopy.detail.charts.xAxisDistance}
					</button>
					<button
						type="button"
						onClick={() => setXAxisMode("time")}
						aria-pressed={xAxisMode === "time"}
						className={cn(
							"rounded-sm px-2.5 py-1 text-xs font-semibold transition-colors",
							xAxisMode === "time"
								? "bg-surface text-ink shadow-xs"
								: "text-ink-muted hover:text-ink",
						)}
					>
						{activitiesCopy.detail.charts.xAxisTime}
					</button>
				</fieldset>
			</div>

			<div className="space-y-3.5">
				{hasPace && (
					<TelemetryTrackPlot
						trackId="pace"
						title={activitiesCopy.detail.charts.paceTitle}
						ariaLabel={activitiesCopy.detail.charts.paceAriaLabel}
						samples={samples}
						xAxisMode={xAxisMode}
						getValue={getMovingPace}
						getSecondaryValue={hasGap ? getMovingGap : undefined}
						secondaryLabel={activitiesCopy.detail.charts.gapLegend}
						formatValue={(v) => formatPaceMmSs(v)}
						renderTooltipBody={(pt) => (
							<div className="space-y-0.5">
								<div className="flex items-center justify-between gap-3">
									<span className="text-ink-muted">{tp.pace}:</span>
									<strong className="text-sm font-extrabold text-strava">
										{pt.pace_s_per_km !== null
											? `${formatPaceMmSs(pt.pace_s_per_km)}/km`
											: activitiesCopy.common.dash}
									</strong>
								</div>
								{hasGap && pt.gap_s_per_km !== null && (
									<div className="flex items-center justify-between gap-3">
										<span className="text-ink-muted">{tp.gap}:</span>
										<strong className="font-bold text-brand-text">
											{formatPaceMmSs(pt.gap_s_per_km)}/km
										</strong>
									</div>
								)}
							</div>
						)}
						renderCompactBadge={(pt) =>
							pt.pace_s_per_km !== null
								? `${formatPaceMmSs(pt.pace_s_per_km)}/km`
								: null
						}
						strokeClass="stroke-strava"
						fillClass="fill-strava/12"
						dotClass="bg-strava"
						badgeTextClass="text-strava"
						invert
						clampOutliers
						smoothRadius={2}
						activeIndex={activeSampleIndex}
						isHoveredTrack={hoveredTrackId === "pace"}
						onHoverTrack={handleHoverTrack}
					/>
				)}

				{hasHr && (
					<TelemetryTrackPlot
						trackId="hr"
						title={activitiesCopy.detail.charts.hrTitle}
						ariaLabel={activitiesCopy.detail.charts.hrAriaLabel}
						samples={samples}
						xAxisMode={xAxisMode}
						getValue={(pt) => pt.hr}
						formatValue={(v) => `${Math.round(v)}`}
						renderTooltipBody={(pt) => (
							<div className="flex items-center justify-between gap-3">
								<span className="text-ink-muted">{tp.hr}:</span>
								<strong className="text-sm font-extrabold text-danger-text">
									{pt.hr !== null
										? `${Math.round(pt.hr)} bpm`
										: activitiesCopy.common.dash}
								</strong>
							</div>
						)}
						renderCompactBadge={(pt) =>
							pt.hr !== null ? `${Math.round(pt.hr)} bpm` : null
						}
						strokeClass="stroke-danger"
						fillClass="fill-danger/12"
						dotClass="bg-danger"
						badgeTextClass="text-danger-text"
						smoothRadius={1}
						activeIndex={activeSampleIndex}
						isHoveredTrack={hoveredTrackId === "hr"}
						onHoverTrack={handleHoverTrack}
					/>
				)}

				{hasElev && (
					<TelemetryTrackPlot
						trackId="elev"
						title={activitiesCopy.detail.charts.elevTitle}
						ariaLabel={activitiesCopy.detail.charts.elevAriaLabel}
						samples={samples}
						xAxisMode={xAxisMode}
						getValue={(pt) => pt.elev_m}
						formatValue={(v) => `${Math.round(v)} m`}
						renderTooltipBody={(pt) => (
							<div className="space-y-0.5">
								<div className="flex items-center justify-between gap-3">
									<span className="text-ink-muted">{tp.elev}:</span>
									<strong className="text-sm font-extrabold text-brand-text">
										{pt.elev_m !== null
											? `${pt.elev_m.toFixed(1)} m`
											: activitiesCopy.common.dash}
									</strong>
								</div>
								{pt.grade_pct !== null && (
									<div className="flex items-center justify-between gap-3">
										<span className="text-ink-muted">{tp.grade}:</span>
										<strong className="font-bold text-ink">
											{pt.grade_pct > 0 ? "+" : ""}
											{pt.grade_pct.toFixed(1)}%
										</strong>
									</div>
								)}
							</div>
						)}
						renderCompactBadge={(pt) =>
							pt.elev_m !== null
								? `${pt.elev_m.toFixed(1)} m${pt.grade_pct !== null ? ` (${pt.grade_pct > 0 ? "+" : ""}${pt.grade_pct.toFixed(1)}%)` : ""}`
								: null
						}
						strokeClass="stroke-brand-600"
						fillClass="fill-brand-600/14"
						dotClass="bg-brand-600"
						badgeTextClass="text-brand-text"
						activeIndex={activeSampleIndex}
						isHoveredTrack={hoveredTrackId === "elev"}
						onHoverTrack={handleHoverTrack}
					/>
				)}

				{hasCadence && (
					<TelemetryTrackPlot
						trackId="cadence"
						title={activitiesCopy.detail.charts.cadenceTitle}
						ariaLabel={activitiesCopy.detail.charts.cadenceAriaLabel}
						samples={samples}
						xAxisMode={xAxisMode}
						getValue={(pt) => (pt.moving ? pt.cadence : null)}
						formatValue={(v) => `${Math.round(v)}`}
						renderTooltipBody={(pt) => (
							<div className="space-y-0.5">
								<div className="flex items-center justify-between gap-3">
									<span className="text-ink-muted">{tp.cadence}:</span>
									<strong className="text-sm font-extrabold text-ok-text">
										{pt.cadence !== null
											? `${Math.round(pt.cadence)} spm`
											: activitiesCopy.common.dash}
									</strong>
								</div>
								{pt.stride_m !== null && (
									<div className="flex items-center justify-between gap-3">
										<span className="text-ink-muted">{tp.stride}:</span>
										<strong className="font-bold text-ink">
											{pt.stride_m.toFixed(2)} m
										</strong>
									</div>
								)}
							</div>
						)}
						renderCompactBadge={(pt) =>
							pt.cadence !== null ? `${Math.round(pt.cadence)} spm` : null
						}
						strokeClass="stroke-ok"
						fillClass="fill-ok/12"
						dotClass="bg-ok"
						badgeTextClass="text-ok-text"
						smoothRadius={1}
						activeIndex={activeSampleIndex}
						isHoveredTrack={hoveredTrackId === "cadence"}
						onHoverTrack={handleHoverTrack}
					/>
				)}

				{hasWatts && (
					<TelemetryTrackPlot
						trackId="watts"
						title={activitiesCopy.detail.charts.wattsTitle}
						ariaLabel={activitiesCopy.detail.charts.wattsAriaLabel}
						samples={samples}
						xAxisMode={xAxisMode}
						getValue={(pt) => pt.watts}
						formatValue={(v) => `${Math.round(v)} W`}
						renderTooltipBody={(pt) => (
							<div className="flex items-center justify-between gap-3">
								<span className="text-ink-muted">{tp.watts}:</span>
								<strong className="text-sm font-extrabold text-warn-text">
									{pt.watts !== null
										? `${Math.round(pt.watts)} W`
										: activitiesCopy.common.dash}
								</strong>
							</div>
						)}
						renderCompactBadge={(pt) =>
							pt.watts !== null && pt.watts > 0
								? `${Math.round(pt.watts)} W`
								: null
						}
						strokeClass="stroke-warn"
						fillClass="fill-warn/14"
						dotClass="bg-warn"
						badgeTextClass="text-warn-text"
						smoothRadius={1}
						activeIndex={activeSampleIndex}
						isHoveredTrack={hoveredTrackId === "watts"}
						onHoverTrack={handleHoverTrack}
					/>
				)}

				{hasTemp && (
					<TelemetryTrackPlot
						trackId="temp"
						title={activitiesCopy.detail.charts.tempTitle}
						ariaLabel={activitiesCopy.detail.charts.tempAriaLabel}
						samples={samples}
						xAxisMode={xAxisMode}
						getValue={(pt) => pt.temp_c}
						formatValue={(v) => `${v.toFixed(1)}°`}
						renderTooltipBody={(pt) => (
							<div className="flex items-center justify-between gap-3">
								<span className="text-ink-muted">{tp.temp}:</span>
								<strong className="text-sm font-extrabold text-ink">
									{pt.temp_c !== null
										? `${pt.temp_c.toFixed(1)} °C`
										: activitiesCopy.common.dash}
								</strong>
							</div>
						)}
						renderCompactBadge={(pt) =>
							pt.temp_c !== null ? `${pt.temp_c.toFixed(1)} °C` : null
						}
						strokeClass="stroke-ink-2"
						fillClass="fill-ink-muted/10"
						dotClass="bg-ink-2"
						badgeTextClass="text-ink-2"
						activeIndex={activeSampleIndex}
						isHoveredTrack={hoveredTrackId === "temp"}
						onHoverTrack={handleHoverTrack}
					/>
				)}
			</div>

			{/* Mốc trục hoành dưới cùng */}
			<div className="mt-3 grid grid-cols-[48px_minmax(0,1fr)] gap-2.5">
				<span aria-hidden />
				<div className="flex items-center justify-between text-[11px] font-semibold text-ink-muted tabular-nums">
					{[0, 0.25, 0.5, 0.75, 1].map((ratio) => (
						<span key={ratio}>
							{xAxisMode === "distance"
								? `${formatKm(totalDistKm * ratio)} km`
								: formatDurationHms(Math.round(totalTimeS * ratio))}
						</span>
					))}
				</div>
			</div>
		</section>
	);
}

export function ActivitySegmentsCard({
	splits,
	laps,
	bestEfforts,
	kmSeries,
	showPrivilegedCols,
}: {
	readonly splits: readonly (ActivitySplitItem | ActivityRichSplitItem)[];
	readonly laps: readonly ActivityLapItem[];
	readonly bestEfforts: readonly ActivityBestEffortItem[];
	readonly kmSeries: readonly StreamKmPoint[];
	readonly showPrivilegedCols: boolean;
}) {
	const [activeTab, setActiveTab] = useState<"splits" | "laps" | "efforts">(
		splits.length > 0 ? "splits" : laps.length > 0 ? "laps" : "efforts",
	);

	if (splits.length === 0 && laps.length === 0 && bestEfforts.length === 0) {
		return null;
	}

	const hasMultipleTabs =
		showPrivilegedCols && (laps.length > 0 || bestEfforts.length > 0);
	const resolvedTab =
		activeTab === "laps" && laps.length > 0 && showPrivilegedCols
			? "laps"
			: activeTab === "efforts" && bestEfforts.length > 0 && showPrivilegedCols
				? "efforts"
				: "splits";

	const paces = splits.map((s) => (s.d > 0 ? (s.t / s.d) * 1000 : 0));
	const positivePaces = paces.filter((p) => p > 0);
	const fastest = positivePaces.length > 0 ? Math.min(...positivePaces) : 0;
	const slowest = positivePaces.length > 0 ? Math.max(...positivePaces) : 1;
	const range = Math.max(1, slowest - fastest);

	const hasSplitGap =
		showPrivilegedCols &&
		(splits.some((s) => "gap_s_per_km" in s && s.gap_s_per_km !== undefined) ||
			kmSeries.some(
				(k) => k.gap_s_per_km !== null && k.gap_s_per_km !== undefined,
			));
	const hasSplitCadence =
		showPrivilegedCols &&
		kmSeries.some((k) => k.cadence !== null && k.cadence !== undefined);
	const hasSplitWatts =
		showPrivilegedCols &&
		kmSeries.some(
			(k) => k.watts !== null && k.watts !== undefined && k.watts > 0,
		);

	return (
		<section className="overflow-hidden rounded-xl border border-border bg-surface">
			<div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-subtle px-5 py-3.5">
				<h2 className="text-base font-bold text-ink">
					{resolvedTab === "laps"
						? activitiesCopy.detail.laps.title
						: resolvedTab === "efforts"
							? activitiesCopy.detail.bestEfforts.title
							: activitiesCopy.detail.splits.title}
				</h2>

				{hasMultipleTabs && (
					<div
						role="tablist"
						aria-label={activitiesCopy.detail.splits.title}
						className="inline-flex flex-wrap items-center rounded-md border border-border bg-subtle p-0.5 text-xs"
					>
						{splits.length > 0 && (
							<button
								type="button"
								role="tab"
								aria-selected={resolvedTab === "splits"}
								onClick={() => setActiveTab("splits")}
								className={cn(
									"rounded-sm px-2.5 py-1 font-semibold transition-colors",
									resolvedTab === "splits"
										? "bg-surface text-ink shadow-xs"
										: "text-ink-muted hover:text-ink",
								)}
							>
								{activitiesCopy.detail.segments.splitsTab}
							</button>
						)}
						{laps.length > 0 && (
							<button
								type="button"
								role="tab"
								aria-selected={resolvedTab === "laps"}
								onClick={() => setActiveTab("laps")}
								className={cn(
									"inline-flex items-center gap-1 rounded-sm px-2.5 py-1 font-semibold transition-colors",
									resolvedTab === "laps"
										? "bg-surface text-ink shadow-xs"
										: "text-ink-muted hover:text-ink",
								)}
							>
								<Timer aria-hidden className="size-3.5" />
								<span>
									{activitiesCopy.detail.segments.lapsTab(laps.length)}
								</span>
							</button>
						)}
						{bestEfforts.length > 0 && (
							<button
								type="button"
								role="tab"
								aria-selected={resolvedTab === "efforts"}
								onClick={() => setActiveTab("efforts")}
								className={cn(
									"inline-flex items-center gap-1 rounded-sm px-2.5 py-1 font-semibold transition-colors",
									resolvedTab === "efforts"
										? "bg-surface text-ink shadow-xs"
										: "text-ink-muted hover:text-ink",
								)}
							>
								<Award aria-hidden className="size-3.5" />
								<span>
									{activitiesCopy.detail.segments.bestEffortsTab(
										bestEfforts.length,
									)}
								</span>
							</button>
						)}
					</div>
				)}
			</div>

			{resolvedTab === "splits" && splits.length > 0 && (
				<div className="overflow-x-auto">
					<table className="w-full border-collapse text-left text-sm">
						<thead>
							<tr className="border-b border-border bg-subtle text-xs font-bold uppercase tracking-wide text-ink-muted">
								<th className="px-4 py-2.5">
									{activitiesCopy.detail.splits.colKm}
								</th>
								<th className="px-4 py-2.5 text-right">
									{activitiesCopy.detail.splits.colDistance}
								</th>
								<th className="px-4 py-2.5 text-right">
									{activitiesCopy.detail.splits.colTime}
								</th>
								<th className="px-4 py-2.5 text-right">
									{activitiesCopy.detail.splits.colPace}
								</th>
								{hasSplitGap && (
									<th className="px-4 py-2.5 text-right">
										{activitiesCopy.detail.splits.colGap}
									</th>
								)}
								<th className="w-1/4 min-w-[110px] px-4 py-2.5">
									{activitiesCopy.detail.splits.colVisual}
								</th>
								{showPrivilegedCols && (
									<>
										<th className="px-4 py-2.5 text-right">
											{activitiesCopy.detail.splits.colHr}
										</th>
										<th className="px-4 py-2.5 text-right">
											{activitiesCopy.detail.splits.colElev}
										</th>
										{hasSplitCadence && (
											<th className="px-4 py-2.5 text-right">
												{activitiesCopy.detail.splits.colCadence}
											</th>
										)}
										{hasSplitWatts && (
											<th className="px-4 py-2.5 text-right">
												{activitiesCopy.detail.splits.colWatts}
											</th>
										)}
									</>
								)}
							</tr>
						</thead>
						<tbody className="divide-y divide-border-subtle tabular-nums">
							{splits.map((split, index) => {
								const kmNumber = index + 1;
								const distKm = split.d / 1000;
								const paceSec =
									split.d > 0 ? (sVal(split.t) / split.d) * 1000 : null;
								const widthPct =
									paceSec !== null
										? Math.round(30 + ((slowest - paceSec) / range) * 70)
										: 0;
								const seriesItem = kmSeries.find((k) => k.km === kmNumber);
								const rich = split as ActivityRichSplitItem;
								const splitHr = rich.hr ?? seriesItem?.hr ?? null;
								const splitElevDiff =
									rich.elev ??
									seriesItem?.elev_diff_m ??
									seriesItem?.elev_m ??
									null;
								const splitGap =
									rich.gap_s_per_km ?? seriesItem?.gap_s_per_km ?? null;

								return (
									<tr key={kmNumber} className="hover:bg-subtle">
										<td className="px-4 py-2.5 font-bold text-ink">
											{kmNumber}
										</td>
										<td className="px-4 py-2.5 text-right text-ink-2">
											{formatKm(distKm)} km
										</td>
										<td className="px-4 py-2.5 text-right text-ink-2">
											{formatDurationHms(split.t)}
										</td>
										<td className="px-4 py-2.5 text-right font-semibold text-ink">
											{formatPaceMmSs(paceSec)}
										</td>
										{hasSplitGap && (
											<td className="px-4 py-2.5 text-right text-ink-2">
												{formatPaceMmSs(splitGap)}
											</td>
										)}
										<td className="px-4 py-2.5">
											<div className="h-2 w-full overflow-hidden rounded-pill bg-muted">
												<div
													aria-hidden
													className="h-full rounded-pill bg-strava"
													style={{ width: `${widthPct}%` }}
												/>
											</div>
										</td>
										{showPrivilegedCols && (
											<>
												<td className="px-4 py-2.5 text-right text-ink-2">
													{splitHr !== null
														? `${Math.round(splitHr)}`
														: activitiesCopy.common.dash}
												</td>
												<td className="px-4 py-2.5 text-right text-ink-2">
													{rich.elev !== undefined ||
													seriesItem?.elev_diff_m !== undefined
														? formatSignedElevM(splitElevDiff)
														: splitElevDiff !== null
															? `${Math.round(splitElevDiff)} m`
															: activitiesCopy.common.dash}
												</td>
												{hasSplitCadence && (
													<td className="px-4 py-2.5 text-right text-ink-2">
														{seriesItem?.cadence !== null &&
														seriesItem?.cadence !== undefined
															? `${Math.round(seriesItem.cadence)}`
															: activitiesCopy.common.dash}
													</td>
												)}
												{hasSplitWatts && (
													<td className="px-4 py-2.5 text-right text-ink-2">
														{seriesItem?.watts !== null &&
														seriesItem?.watts !== undefined
															? `${Math.round(seriesItem.watts)} W`
															: activitiesCopy.common.dash}
													</td>
												)}
											</>
										)}
									</tr>
								);
							})}
						</tbody>
					</table>
				</div>
			)}

			{resolvedTab === "laps" && laps.length > 0 && (
				<div className="overflow-x-auto">
					<table className="w-full border-collapse text-left text-sm">
						<thead>
							<tr className="border-b border-border bg-subtle text-xs font-bold uppercase tracking-wide text-ink-muted">
								<th className="px-4 py-2.5">
									{activitiesCopy.detail.laps.colLap}
								</th>
								<th className="px-4 py-2.5 text-right">
									{activitiesCopy.detail.laps.colDistance}
								</th>
								<th className="px-4 py-2.5 text-right">
									{activitiesCopy.detail.laps.colMovingTime}
								</th>
								<th className="px-4 py-2.5 text-right">
									{activitiesCopy.detail.laps.colElapsedTime}
								</th>
								<th className="px-4 py-2.5 text-right">
									{activitiesCopy.detail.laps.colPace}
								</th>
								<th className="px-4 py-2.5 text-right">
									{activitiesCopy.detail.laps.colMaxPace}
								</th>
								<th className="px-4 py-2.5 text-right">
									{activitiesCopy.detail.laps.colElev}
								</th>
								<th className="px-4 py-2.5 text-right">
									{activitiesCopy.detail.laps.colHr}
								</th>
								<th className="px-4 py-2.5 text-right">
									{activitiesCopy.detail.laps.colCadence}
								</th>
								<th className="px-4 py-2.5 text-right">
									{activitiesCopy.detail.laps.colWatts}
								</th>
							</tr>
						</thead>
						<tbody className="divide-y divide-border-subtle tabular-nums">
							{laps.map((lap) => (
								<tr key={lap.lap} className="hover:bg-subtle">
									<td className="px-4 py-2.5 font-bold text-ink">
										{lap.name ||
											activitiesCopy.detail.laps.defaultLapName(lap.lap)}
									</td>
									<td className="px-4 py-2.5 text-right text-ink-2">
										{formatKm(lap.d / 1000)} km
									</td>
									<td className="px-4 py-2.5 text-right text-ink-2">
										{formatDurationHms(lap.t)}
									</td>
									<td className="px-4 py-2.5 text-right text-ink-muted">
										{formatDurationHms(lap.et)}
									</td>
									<td className="px-4 py-2.5 text-right font-semibold text-ink">
										{formatPaceMmSs(lap.avg_pace_s_per_km)}
									</td>
									<td className="px-4 py-2.5 text-right text-ink-2">
										{formatPaceMmSs(lap.max_pace_s_per_km)}
									</td>
									<td className="px-4 py-2.5 text-right text-ink-2">
										{lap.elev_gain_m !== null
											? `${Math.round(lap.elev_gain_m)} m`
											: activitiesCopy.common.dash}
									</td>
									<td className="px-4 py-2.5 text-right text-ink-2">
										{lap.avg_hr !== null
											? `${Math.round(lap.avg_hr)}${lap.max_hr !== null ? ` / ${Math.round(lap.max_hr)}` : ""}`
											: activitiesCopy.common.dash}
									</td>
									<td className="px-4 py-2.5 text-right text-ink-2">
										{lap.avg_cadence !== null
											? `${Math.round(lap.avg_cadence)} spm`
											: activitiesCopy.common.dash}
									</td>
									<td className="px-4 py-2.5 text-right text-ink-2">
										{lap.avg_watts !== null
											? `${Math.round(lap.avg_watts)} W`
											: activitiesCopy.common.dash}
									</td>
								</tr>
							))}
						</tbody>
					</table>
				</div>
			)}

			{resolvedTab === "efforts" && bestEfforts.length > 0 && (
				<div className="overflow-x-auto">
					<table className="w-full border-collapse text-left text-sm">
						<thead>
							<tr className="border-b border-border bg-subtle text-xs font-bold uppercase tracking-wide text-ink-muted">
								<th className="px-4 py-2.5">
									{activitiesCopy.detail.bestEfforts.colEffort}
								</th>
								<th className="px-4 py-2.5 text-right">
									{activitiesCopy.detail.bestEfforts.colTime}
								</th>
								<th className="px-4 py-2.5 text-right">
									{activitiesCopy.detail.bestEfforts.colPace}
								</th>
								<th className="px-4 py-2.5 text-right">
									{activitiesCopy.detail.bestEfforts.colPr}
								</th>
							</tr>
						</thead>
						<tbody className="divide-y divide-border-subtle tabular-nums">
							{bestEfforts.map((ef) => (
								<tr key={`${ef.name}-${ef.d}`} className="hover:bg-subtle">
									<td className="px-4 py-2.5 font-bold text-ink">{ef.name}</td>
									<td className="px-4 py-2.5 text-right font-semibold text-ink">
										{formatDurationHms(ef.t)}
									</td>
									<td className="px-4 py-2.5 text-right text-ink-2">
										{formatPaceMmSs(ef.avg_pace_s_per_km)}/km
									</td>
									<td className="px-4 py-2.5 text-right">
										{ef.pr_rank === 1 ? (
											<span className="inline-flex items-center gap-1 rounded-pill bg-podium-gold px-2 py-0.5 text-xs font-extrabold text-podium-ink">
												<Award aria-hidden className="size-3.5" />
												<span>{activitiesCopy.detail.bestEfforts.prGold}</span>
											</span>
										) : ef.pr_rank === 2 ? (
											<span className="inline-flex items-center gap-1 rounded-pill bg-podium-silver px-2 py-0.5 text-xs font-bold text-podium-ink">
												<span>
													{activitiesCopy.detail.bestEfforts.prSilver}
												</span>
											</span>
										) : ef.pr_rank === 3 ? (
											<span className="inline-flex items-center gap-1 rounded-pill bg-podium-bronze px-2 py-0.5 text-xs font-bold text-podium-ink">
												<span>
													{activitiesCopy.detail.bestEfforts.prBronze}
												</span>
											</span>
										) : (
											<span className="text-ink-muted">
												{activitiesCopy.common.dash}
											</span>
										)}
									</td>
								</tr>
							))}
						</tbody>
					</table>
				</div>
			)}
		</section>
	);
}

function sVal(n: number): number {
	return Number.isFinite(n) ? n : 0;
}
