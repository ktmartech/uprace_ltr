import { EVENT_COVER_HEIGHT, EVENT_COVER_WIDTH } from "@shared/event-cover";
import {
	type KeyboardEvent,
	type PointerEvent,
	useEffect,
	useId,
	useRef,
	useState,
} from "react";
import { Button } from "@/components/ui/button";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogTitle,
} from "@/components/ui/dialog";
import { adminCopy } from "@/copy/admin";
import {
	COVER_MAX_ZOOM,
	type CropState,
	cropRect,
	drawCrop,
	exportCover,
} from "@/lib/cover-crop";

const KEY_STEP = 0.04;

export function CoverCropDialog({
	image,
	onCancel,
	onConfirm,
}: {
	image: ImageBitmap;
	onCancel: () => void;
	onConfirm: (blob: Blob) => void;
}) {
	const zoomId = useId();
	const [canvas, setCanvas] = useState<HTMLCanvasElement | null>(null);
	const [state, setState] = useState<CropState>({
		zoom: 1,
		cx: image.width / 2,
		cy: image.height / 2,
	});
	const [busy, setBusy] = useState(false);
	const [failed, setFailed] = useState(false);
	const dragRef = useRef<{ x: number; y: number } | null>(null);
	const copy = adminCopy.cover;

	useEffect(() => {
		if (canvas) drawCrop(canvas, image, state);
	}, [canvas, image, state]);

	/** Dịch tâm theo tỉ lệ bề rộng/cao của vùng cắt, giữ tâm luôn hợp lệ. */
	const pan = (fx: number, fy: number) => {
		setState((prev) => {
			const rect = cropRect(image.width, image.height, prev);
			const next = cropRect(image.width, image.height, {
				zoom: prev.zoom,
				cx: rect.x + rect.width / 2 + fx * rect.width,
				cy: rect.y + rect.height / 2 + fy * rect.height,
			});
			return {
				zoom: prev.zoom,
				cx: next.x + next.width / 2,
				cy: next.y + next.height / 2,
			};
		});
	};

	const handlePointerMove = (e: PointerEvent<HTMLCanvasElement>) => {
		const last = dragRef.current;
		if (!last) return;
		const box = e.currentTarget.getBoundingClientRect();
		dragRef.current = { x: e.clientX, y: e.clientY };
		pan((last.x - e.clientX) / box.width, (last.y - e.clientY) / box.height);
	};

	const handleKeyDown = (e: KeyboardEvent<HTMLCanvasElement>) => {
		const moves: Record<string, readonly [number, number]> = {
			ArrowLeft: [-KEY_STEP, 0],
			ArrowRight: [KEY_STEP, 0],
			ArrowUp: [0, -KEY_STEP],
			ArrowDown: [0, KEY_STEP],
		};
		const move = moves[e.key];
		if (!move) return;
		e.preventDefault();
		pan(move[0], move[1]);
	};

	const confirm = async () => {
		setBusy(true);
		setFailed(false);
		const blob = await exportCover(image, state).catch(() => null);
		setBusy(false);
		if (blob) onConfirm(blob);
		else setFailed(true);
	};

	return (
		<Dialog open onOpenChange={(open) => !open && onCancel()}>
			<DialogContent className="w-[min(94vw,44rem)]">
				<DialogTitle>{copy.cropTitle}</DialogTitle>
				<DialogDescription className="mt-1">{copy.cropHelp}</DialogDescription>

				<canvas
					ref={setCanvas}
					width={EVENT_COVER_WIDTH / 2}
					height={EVENT_COVER_HEIGHT / 2}
					tabIndex={0}
					aria-label={copy.canvasLabel}
					onKeyDown={handleKeyDown}
					onPointerDown={(e) => {
						e.currentTarget.setPointerCapture(e.pointerId);
						dragRef.current = { x: e.clientX, y: e.clientY };
					}}
					onPointerMove={handlePointerMove}
					onPointerUp={() => {
						dragRef.current = null;
					}}
					onPointerCancel={() => {
						dragRef.current = null;
					}}
					className="mt-4 aspect-[16/9] w-full cursor-move touch-none rounded-lg border border-border bg-subtle"
				/>

				<div className="mt-3 flex items-center gap-3">
					<label htmlFor={zoomId} className="text-xs font-bold text-ink">
						{copy.zoomLabel}
					</label>
					<input
						id={zoomId}
						type="range"
						min={1}
						max={COVER_MAX_ZOOM}
						step={0.01}
						value={state.zoom}
						onChange={(e) => {
							const zoom = Number(e.target.value);
							setState((prev) => ({ ...prev, zoom }));
						}}
						className="flex-1 accent-brand-600"
					/>
				</div>

				{failed && (
					<p
						role="alert"
						className="mt-2 text-xs font-semibold text-danger-text"
					>
						{copy.exportFailed}
					</p>
				)}

				<div className="mt-5 flex justify-end gap-2">
					<Button variant="outline" onClick={onCancel}>
						{copy.cancel}
					</Button>
					<Button
						variant="primary"
						disabled={busy}
						onClick={() => void confirm()}
					>
						{copy.confirm}
					</Button>
				</div>
			</DialogContent>
		</Dialog>
	);
}
