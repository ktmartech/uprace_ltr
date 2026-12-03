import type {
	StreamKmMarker,
	StreamLatLngTuple,
	StreamSamplePoint,
	StreamSvgPoint,
} from "@shared/activities";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { Layers, LocateFixed, MapPin } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { formatKm } from "@/components/me/me-format";
import { Button } from "@/components/ui/button";
import {
	activitiesCopy,
	formatDurationHms,
	formatPaceMmSs,
} from "@/copy/activities";
import { ApiError } from "@/lib/api";
import { cn } from "@/lib/utils";

type MapTileStyle = "street" | "light" | "dark";
type RouteColorMode = "solid" | "pace" | "hr" | "elev";

const TILE_CONFIGS: Record<
	MapTileStyle,
	{ readonly url: string; readonly attribution: string }
> = {
	street: {
		url: "https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png",
		attribution:
			'&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a>',
	},
	light: {
		url: "https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png",
		attribution:
			'&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OSM</a> &copy; <a href="https://carto.com/attributions" target="_blank" rel="noopener noreferrer">CARTO</a>',
	},
	dark: {
		url: "https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png",
		attribution:
			'&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OSM</a> &copy; <a href="https://carto.com/attributions" target="_blank" rel="noopener noreferrer">CARTO</a>',
	},
};

const GRADIENT_RAMP_VARS = [
	"var(--color-brand-600)",
	"var(--color-ok)",
	"var(--color-warn)",
	"var(--color-strava)",
	"var(--color-danger)",
] as const;

function detectInitialMapStyle(): MapTileStyle {
	if (
		typeof window !== "undefined" &&
		typeof window.matchMedia === "function" &&
		window.matchMedia("(prefers-color-scheme: dark)").matches
	) {
		return "dark";
	}
	return "street";
}

function pickRampColor(ratio01: number): string {
	const clamped = Math.max(0, Math.min(1, ratio01));
	const idx = Math.min(
		GRADIENT_RAMP_VARS.length - 1,
		Math.floor(clamped * GRADIENT_RAMP_VARS.length),
	);
	return GRADIENT_RAMP_VARS[idx] ?? "var(--color-strava)";
}

interface ColoredSegment {
	readonly coords: [number, number][];
	readonly color: string;
}

function buildColoredSegments(
	samples: readonly StreamSamplePoint[],
	mode: Exclude<RouteColorMode, "solid">,
): ColoredSegment[] {
	const validPts: { lat: number; lng: number; val: number }[] = [];
	for (const s of samples) {
		if (s.lat === null || s.lng === null) continue;
		const metric =
			mode === "pace" ? s.pace_s_per_km : mode === "hr" ? s.hr : s.elev_m;
		if (metric === null || !Number.isFinite(metric)) continue;
		validPts.push({ lat: s.lat, lng: s.lng, val: metric });
	}
	if (validPts.length < 2) return [];

	const sortedVals = validPts.map((p) => p.val).sort((a, b) => a - b);
	const p10 =
		sortedVals[Math.floor(sortedVals.length * 0.1)] ?? sortedVals[0] ?? 0;
	const p90 =
		sortedVals[Math.floor(sortedVals.length * 0.9)] ??
		sortedVals[sortedVals.length - 1] ??
		1;
	const span = Math.max(1e-3, p90 - p10);

	const segments: ColoredSegment[] = [];
	let currentColor = "";
	let currentCoords: [number, number][] = [];

	for (let i = 1; i < validPts.length; i++) {
		const prev = validPts[i - 1];
		const curr = validPts[i];
		if (!prev || !curr) continue;
		const avgVal = (prev.val + curr.val) / 2;
		const rawRatio = (avgVal - p10) / span;
		// Với Pace: số giây/km nhỏ hơn nghĩa là chạy nhanh hơn -> đảo chiều màu sang mức cường độ cao
		const intensity = mode === "pace" ? 1 - rawRatio : rawRatio;
		const color = pickRampColor(intensity);

		if (color === currentColor && currentCoords.length > 0) {
			currentCoords.push([curr.lat, curr.lng]);
		} else {
			if (currentCoords.length >= 2) {
				segments.push({ coords: currentCoords, color: currentColor });
			}
			currentColor = color;
			currentCoords = [
				[prev.lat, prev.lng],
				[curr.lat, curr.lng],
			];
		}
	}
	if (currentCoords.length >= 2) {
		segments.push({ coords: currentCoords, color: currentColor });
	}
	return segments;
}

export interface RouteStreetMapCardProps {
	readonly track: readonly StreamLatLngTuple[];
	readonly points: readonly StreamSvgPoint[];
	readonly kmMarkers: readonly StreamKmMarker[];
	readonly samples: readonly StreamSamplePoint[];
	readonly activeSampleIndex: number | null;
	readonly onSelectSampleIndex?: (index: number | null) => void;
	readonly isLoading: boolean;
	readonly error: unknown;
}

export function RouteStreetMapCard({
	track,
	points,
	kmMarkers,
	samples,
	activeSampleIndex,
	onSelectSampleIndex,
	isLoading,
	error,
}: RouteStreetMapCardProps) {
	const [tileStyle, setTileStyle] = useState<MapTileStyle>(
		detectInitialMapStyle,
	);
	const [colorMode, setColorMode] = useState<RouteColorMode>("solid");
	const [showKmMarkers, setShowKmMarkers] = useState(true);

	const mapContainerRef = useRef<HTMLElement | null>(null);
	const mapInstanceRef = useRef<L.Map | null>(null);
	const tileLayerRef = useRef<L.TileLayer | null>(null);
	const routeGroupRef = useRef<L.LayerGroup | null>(null);
	const kmGroupRef = useRef<L.LayerGroup | null>(null);
	const cursorMarkerRef = useRef<L.Marker | null>(null);
	const onSelectRef = useRef(onSelectSampleIndex);
	onSelectRef.current = onSelectSampleIndex;

	const hasPaceData = useMemo(
		() => samples.some((s) => s.pace_s_per_km !== null && s.lat !== null),
		[samples],
	);
	const hasHrData = useMemo(
		() => samples.some((s) => s.hr !== null && s.lat !== null),
		[samples],
	);
	const hasElevData = useMemo(
		() => samples.some((s) => s.elev_m !== null && s.lat !== null),
		[samples],
	);

	const hasStreetTrack = track.length >= 2;
	const hasSvgFallback = !hasStreetTrack && points.length >= 2;

	// Khởi tạo bản đồ Leaflet khi có toạ độ tuyến đường thật
	useEffect(() => {
		const container = mapContainerRef.current;
		if (!hasStreetTrack || !container) {
			return;
		}

		const map = L.map(container, {
			zoomControl: true,
			attributionControl: true,
			scrollWheelZoom: false,
		});
		mapInstanceRef.current = map;

		const initialCfg = TILE_CONFIGS[detectInitialMapStyle()];
		const tile = L.tileLayer(initialCfg.url, {
			attribution: initialCfg.attribution,
			maxZoom: 19,
		}).addTo(map);
		tileLayerRef.current = tile;

		const routeGroup = L.layerGroup().addTo(map);
		const kmGroup = L.layerGroup().addTo(map);
		routeGroupRef.current = routeGroup;
		kmGroupRef.current = kmGroup;

		const bounds = L.latLngBounds(track.map(([lat, lng]) => [lat, lng]));
		if (bounds.isValid()) {
			map.fitBounds(bounds, { padding: [28, 28], maxZoom: 17 });
		}

		return () => {
			cursorMarkerRef.current = null;
			routeGroupRef.current = null;
			kmGroupRef.current = null;
			tileLayerRef.current = null;
			mapInstanceRef.current = null;
			map.remove();
		};
	}, [hasStreetTrack, track]);

	// Đổi lớp tile đường phố (OSM / Light / Dark)
	useEffect(() => {
		const map = mapInstanceRef.current;
		if (!map) return;
		if (tileLayerRef.current) {
			tileLayerRef.current.remove();
		}
		const cfg = TILE_CONFIGS[tileStyle];
		tileLayerRef.current = L.tileLayer(cfg.url, {
			attribution: cfg.attribution,
			maxZoom: 19,
		}).addTo(map);
	}, [tileStyle]);

	// Vẽ polyline + điểm đầu/cuối + bắt sự kiện trỏ chuột dọc đường chạy
	useEffect(() => {
		const map = mapInstanceRef.current;
		const routeGroup = routeGroupRef.current;
		if (!map || !routeGroup || track.length < 2) return;

		routeGroup.clearLayers();
		const latLngs: [number, number][] = track.map(([lat, lng]) => [lat, lng]);

		// Viền nền giúp đường chạy nổi bật trên mọi loại bản đồ đường phố
		L.polyline(latLngs, {
			color: "var(--color-surface)",
			weight: 7,
			opacity: 0.9,
			lineCap: "round",
			lineJoin: "round",
			interactive: false,
		}).addTo(routeGroup);

		const coloredSegments =
			colorMode === "solid" ? [] : buildColoredSegments(samples, colorMode);

		if (coloredSegments.length > 0) {
			coloredSegments.forEach((seg, idx) => {
				const segLine = L.polyline(seg.coords, {
					color: seg.color,
					weight: 4.5,
					opacity: 0.96,
					lineCap: "round",
					lineJoin: "round",
					interactive: false,
				}).addTo(routeGroup);
				if (idx === 0) {
					segLine
						.getElement()
						?.setAttribute("data-testid", "activity-route-polyline");
				}
			});
		} else {
			const mainLine = L.polyline(latLngs, {
				color: "var(--color-strava)",
				weight: 4.5,
				opacity: 0.96,
				lineCap: "round",
				lineJoin: "round",
				interactive: false,
			}).addTo(routeGroup);
			mainLine
				.getElement()
				?.setAttribute("data-testid", "activity-route-polyline");
		}

		// Lớp bắt con trỏ vô hình rộng hơn để dễ rê chuột trên đường chạy
		if (samples.length >= 2) {
			const hitLine = L.polyline(latLngs, {
				color: "var(--color-strava)",
				weight: 18,
				opacity: 0,
				interactive: true,
			}).addTo(routeGroup);

			const findNearestSample = (lat: number, lng: number): number | null => {
				let bestIdx: number | null = null;
				let bestDist2 = Infinity;
				for (let i = 0; i < samples.length; i++) {
					const s = samples[i];
					if (!s || s.lat === null || s.lng === null) continue;
					const dLat = s.lat - lat;
					const dLng = s.lng - lng;
					const d2 = dLat * dLat + dLng * dLng;
					if (d2 < bestDist2) {
						bestDist2 = d2;
						bestIdx = i;
					}
				}
				return bestIdx;
			};

			hitLine.on("mousemove", (ev: L.LeafletMouseEvent) => {
				const idx = findNearestSample(ev.latlng.lat, ev.latlng.lng);
				if (idx !== null) {
					onSelectRef.current?.(idx);
				}
			});
			hitLine.on("mouseout", () => {
				onSelectRef.current?.(null);
			});
		}

		const startCoord = latLngs[0];
		const endCoord = latLngs[latLngs.length - 1];
		if (startCoord) {
			L.marker(startCoord, {
				interactive: false,
				icon: L.divIcon({
					className: "route-pin-start",
					html: "<span></span>",
					iconSize: [16, 16],
					iconAnchor: [8, 8],
				}),
			}).addTo(routeGroup);
		}
		if (endCoord) {
			L.marker(endCoord, {
				interactive: false,
				icon: L.divIcon({
					className: "route-pin-end",
					html: "<span></span>",
					iconSize: [16, 16],
					iconAnchor: [8, 8],
				}),
			}).addTo(routeGroup);
		}
	}, [track, colorMode, samples]);

	// Vẽ các cọc số km dọc đường chạy
	useEffect(() => {
		const kmGroup = kmGroupRef.current;
		if (!kmGroup) return;
		kmGroup.clearLayers();
		if (!showKmMarkers || kmMarkers.length === 0) return;

		// Nếu cự ly quá dài (> 25 km), giãn mật độ nhãn để không chồng lấn trên bản đồ
		const step = kmMarkers.length > 30 ? 5 : kmMarkers.length > 16 ? 2 : 1;
		for (const m of kmMarkers) {
			if (m.km % step !== 0 && m.km !== kmMarkers.length) continue;
			L.marker([m.lat, m.lng], {
				interactive: false,
				icon: L.divIcon({
					className: "route-km-pill",
					html: `<span>${m.km}</span>`,
					iconSize: [24, 18],
					iconAnchor: [12, 9],
				}),
			}).addTo(kmGroup);
		}
	}, [kmMarkers, showKmMarkers]);

	// Đồng bộ chấm vị trí đang trỏ từ biểu đồ phân tích lên bản đồ đường phố
	useEffect(() => {
		const map = mapInstanceRef.current;
		if (!map) return;

		const activeSample =
			activeSampleIndex !== null ? samples[activeSampleIndex] : undefined;

		if (
			!activeSample ||
			activeSample.lat === null ||
			activeSample.lng === null
		) {
			if (cursorMarkerRef.current) {
				cursorMarkerRef.current.remove();
				cursorMarkerRef.current = null;
			}
			return;
		}

		const targetLatLng: [number, number] = [activeSample.lat, activeSample.lng];
		if (!cursorMarkerRef.current) {
			cursorMarkerRef.current = L.marker(targetLatLng, {
				interactive: false,
				zIndexOffset: 1000,
				icon: L.divIcon({
					className: "route-pin-cursor",
					html: "<span></span>",
					iconSize: [18, 18],
					iconAnchor: [9, 9],
				}),
			}).addTo(map);
		} else {
			cursorMarkerRef.current.setLatLng(targetLatLng);
		}
	}, [activeSampleIndex, samples]);

	const handleFitBounds = () => {
		const map = mapInstanceRef.current;
		if (!map || track.length < 2) return;
		const bounds = L.latLngBounds(track.map(([lat, lng]) => [lat, lng]));
		if (bounds.isValid()) {
			map.fitBounds(bounds, { padding: [28, 28], maxZoom: 17 });
		}
	};

	if (isLoading) {
		return (
			<section className="rounded-xl border border-border bg-surface p-5">
				<h2 className="mb-3 text-base font-bold text-ink">
					{activitiesCopy.detail.routeCard.title}
				</h2>
				<div
					role="status"
					aria-label={activitiesCopy.detail.routeCard.loading}
					className="h-80 animate-pulse rounded-lg bg-muted"
				/>
			</section>
		);
	}

	if (error) {
		const isQuotaOrRateLimit =
			error instanceof ApiError &&
			(error.status === 429 ||
				error.status === 503 ||
				error.code === "RATE_LIMITED" ||
				error.code === "STRAVA_QUOTA_HIGH");

		return (
			<section className="rounded-xl border border-border bg-surface p-5">
				<h2 className="mb-3 text-base font-bold text-ink">
					{activitiesCopy.detail.routeCard.title}
				</h2>
				<p className="rounded-lg border border-warn-border bg-warn-bg p-4 text-xs leading-relaxed text-warn-text">
					{isQuotaOrRateLimit
						? activitiesCopy.detail.routeCard.quotaHigh
						: activitiesCopy.detail.routeCard.unavailable}
				</p>
			</section>
		);
	}

	if (!hasStreetTrack && !hasSvgFallback) {
		return (
			<section className="rounded-xl border border-border bg-surface p-5">
				<h2 className="mb-3 text-base font-bold text-ink">
					{activitiesCopy.detail.routeCard.title}
				</h2>
				<p className="rounded-lg border border-border-subtle bg-subtle p-4 text-xs text-ink-muted">
					{activitiesCopy.detail.routeCard.emptyPoints}
				</p>
			</section>
		);
	}

	const activeSample =
		activeSampleIndex !== null ? samples[activeSampleIndex] : undefined;

	return (
		<section className="overflow-hidden rounded-xl border border-border bg-surface">
			{/* Thanh tiêu đề + điều khiển lớp bản đồ kiểu Strava */}
			<div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-border-subtle px-5 py-3.5">
				<div className="flex flex-wrap items-center gap-3">
					<h2 className="text-base font-bold text-ink">
						{activitiesCopy.detail.routeCard.title}
					</h2>
					<div className="inline-flex items-center gap-3 text-xs text-ink-muted">
						<span className="inline-flex items-center gap-1.5">
							<span aria-hidden className="size-2.5 rounded-full bg-ok" />
							<span>{activitiesCopy.detail.routeCard.startLabel}</span>
						</span>
						<span className="inline-flex items-center gap-1.5">
							<span
								aria-hidden
								className="size-2.5 rounded-full bg-brand-600"
							/>
							<span>{activitiesCopy.detail.routeCard.endLabel}</span>
						</span>
					</div>
				</div>

				{hasStreetTrack && (
					<div className="flex flex-wrap items-center gap-1.5">
						{/* Chuyển chế độ tô màu đường chạy */}
						{(hasPaceData || hasHrData || hasElevData) && (
							<fieldset
								aria-label={activitiesCopy.detail.routeCard.colorByLabel}
								className="inline-flex items-center rounded-md border border-border bg-subtle p-0.5 text-xs"
							>
								{(
									[
										{
											id: "solid" as const,
											label: activitiesCopy.detail.routeCard.colorModes.solid,
											enabled: true,
										},
										{
											id: "pace" as const,
											label: activitiesCopy.detail.routeCard.colorModes.pace,
											enabled: hasPaceData,
										},
										{
											id: "hr" as const,
											label: activitiesCopy.detail.routeCard.colorModes.hr,
											enabled: hasHrData,
										},
										{
											id: "elev" as const,
											label: activitiesCopy.detail.routeCard.colorModes.elev,
											enabled: hasElevData,
										},
									] as const
								)
									.filter((opt) => opt.enabled)
									.map((opt) => (
										<button
											key={opt.id}
											type="button"
											onClick={() => setColorMode(opt.id)}
											aria-pressed={colorMode === opt.id}
											className={cn(
												"rounded-sm px-2 py-1 text-[11px] font-semibold transition-colors",
												colorMode === opt.id
													? "bg-surface text-ink shadow-xs"
													: "text-ink-muted hover:text-ink",
											)}
										>
											{opt.label}
										</button>
									))}
							</fieldset>
						)}

						{/* Đổi nền bản đồ đường phố */}
						<fieldset
							aria-label={activitiesCopy.detail.routeCard.styleLabel}
							className="inline-flex items-center rounded-md border border-border bg-subtle p-0.5 text-xs"
						>
							<Layers aria-hidden className="mx-1.5 size-3.5 text-ink-muted" />
							{(["street", "light", "dark"] as const).map((styleId) => (
								<button
									key={styleId}
									type="button"
									onClick={() => setTileStyle(styleId)}
									aria-pressed={tileStyle === styleId}
									className={cn(
										"rounded-sm px-2 py-1 text-[11px] font-semibold transition-colors",
										tileStyle === styleId
											? "bg-surface text-ink shadow-xs"
											: "text-ink-muted hover:text-ink",
									)}
								>
									{activitiesCopy.detail.routeCard.styles[styleId]}
								</button>
							))}
						</fieldset>

						{kmMarkers.length > 0 && (
							<Button
								type="button"
								variant="outline"
								size="sm"
								onClick={() => setShowKmMarkers((v) => !v)}
								aria-pressed={showKmMarkers}
								className={cn(
									"h-7 px-2.5 text-xs",
									showKmMarkers && "border-brand-600 bg-tint text-brand-text",
								)}
							>
								<MapPin aria-hidden className="size-3.5" />
								<span>{activitiesCopy.detail.routeCard.kmMarkersToggle}</span>
							</Button>
						)}

						<Button
							type="button"
							variant="outline"
							size="sm"
							onClick={handleFitBounds}
							className="h-7 px-2.5 text-xs"
						>
							<LocateFixed aria-hidden className="size-3.5" />
							<span>{activitiesCopy.detail.routeCard.resetViewLabel}</span>
						</Button>
					</div>
				)}
			</div>

			{/* Khung bản đồ đường phố thật (hoặc SVG chuẩn hoá dự phòng) */}
			{hasStreetTrack ? (
				<div className="activity-leaflet-root relative">
					<section
						ref={mapContainerRef}
						aria-label={activitiesCopy.detail.routeCard.svgAriaLabel}
						data-testid="activity-street-map"
						className="h-80 w-full sm:h-96"
					/>
					{activeSample && (
						<div className="pointer-events-none absolute top-3 right-3 z-[400] inline-flex flex-wrap items-center gap-2 rounded-lg border border-border bg-surface/95 px-2.5 py-1.5 text-xs font-semibold text-ink shadow-sm backdrop-blur-xs tabular-nums">
							<span>{formatKm(activeSample.d / 1000)} km</span>
							<span aria-hidden className="text-ink-faint">
								·
							</span>
							<span className="text-ink-muted">
								{formatDurationHms(activeSample.t)}
							</span>
							{activeSample.pace_s_per_km !== null &&
								activeSample.pace_s_per_km > 0 && (
									<>
										<span aria-hidden className="text-ink-faint">
											·
										</span>
										<span className="font-bold text-strava">
											{formatPaceMmSs(activeSample.pace_s_per_km)}/km
										</span>
									</>
								)}
							{activeSample.hr !== null && (
								<>
									<span aria-hidden className="text-ink-faint">
										·
									</span>
									<span className="font-bold text-danger-text">
										{Math.round(activeSample.hr)} bpm
									</span>
								</>
							)}
						</div>
					)}
					{colorMode !== "solid" && (
						<div className="pointer-events-none absolute bottom-6 left-3 z-[400] inline-flex items-center gap-2 rounded-md border border-border bg-surface/95 px-2.5 py-1 text-[11px] font-semibold text-ink shadow-xs">
							<span className="inline-flex items-center gap-0.5" aria-hidden>
								<span className="h-2 w-3 rounded-l-sm bg-brand-600" />
								<span className="h-2 w-3 bg-ok" />
								<span className="h-2 w-3 bg-warn" />
								<span className="h-2 w-3 bg-strava" />
								<span className="h-2 w-3 rounded-r-sm bg-danger" />
							</span>
							<span>
								{colorMode === "pace"
									? activitiesCopy.detail.routeCard.legendSlowFast
									: activitiesCopy.detail.routeCard.legendLowHigh}
							</span>
						</div>
					)}
				</div>
			) : (
				<div className="bg-subtle p-4 sm:p-6">
					<svg
						viewBox="0 0 100 100"
						role="img"
						aria-label={activitiesCopy.detail.routeCard.svgAriaLabel}
						className="mx-auto h-64 w-full max-w-xl overflow-visible rounded-lg border border-border-subtle bg-canvas p-3"
					>
						<polyline
							points={points.map((p) => `${p.x},${p.y}`).join(" ")}
							fill="none"
							strokeWidth="3.6"
							strokeLinecap="round"
							strokeLinejoin="round"
							className="stroke-surface"
						/>
						<polyline
							data-testid="activity-route-polyline"
							points={points.map((p) => `${p.x},${p.y}`).join(" ")}
							fill="none"
							strokeWidth="2.2"
							strokeLinecap="round"
							strokeLinejoin="round"
							className="stroke-strava"
						/>
						{points[0] && (
							<circle
								cx={points[0].x}
								cy={points[0].y}
								r="2.8"
								strokeWidth="1"
								className="fill-ok stroke-surface"
							/>
						)}
						{points[points.length - 1] && (
							<circle
								cx={points[points.length - 1]?.x}
								cy={points[points.length - 1]?.y}
								r="2.8"
								strokeWidth="1"
								className="fill-brand-600 stroke-surface"
							/>
						)}
						{activeSample &&
							activeSample.svg_x !== null &&
							activeSample.svg_y !== null && (
								<circle
									cx={activeSample.svg_x}
									cy={activeSample.svg_y}
									r="3.2"
									strokeWidth="1.2"
									className="fill-strava stroke-surface"
								/>
							)}
					</svg>
				</div>
			)}

			<div className="border-t border-border-subtle px-5 py-2.5 text-xs text-ink-muted">
				{activitiesCopy.detail.routeCard.stravaNote}
			</div>
		</section>
	);
}
