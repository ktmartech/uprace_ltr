import {
	EVENT_COVER_HEIGHT,
	EVENT_COVER_MAX_BYTES,
	EVENT_COVER_WIDTH,
} from "@shared/event-cover";

export const COVER_MAX_ZOOM = 4;
const RATIO = EVENT_COVER_WIDTH / EVENT_COVER_HEIGHT;
const QUALITY_STEPS = [0.86, 0.76, 0.66, 0.54, 0.42] as const;

export interface CropState {
	/** 1 = phủ kín khung 16:9; tối đa `COVER_MAX_ZOOM`. */
	readonly zoom: number;
	/** Tâm vùng cắt theo toạ độ ảnh gốc. */
	readonly cx: number;
	readonly cy: number;
}

export interface CropRect {
	readonly x: number;
	readonly y: number;
	readonly width: number;
	readonly height: number;
}

const clamp = (v: number, min: number, max: number) =>
	Math.min(max, Math.max(min, v));

/** Vùng ảnh gốc được giữ lại: luôn đúng tỉ lệ 16:9 và không bao giờ vượt ra ngoài ảnh. */
export function cropRect(
	imageWidth: number,
	imageHeight: number,
	state: CropState,
): CropRect {
	const zoom = clamp(state.zoom, 1, COVER_MAX_ZOOM);
	const width = Math.min(imageWidth, imageHeight * RATIO) / zoom;
	const height = width / RATIO;
	return {
		x: clamp(state.cx - width / 2, 0, imageWidth - width),
		y: clamp(state.cy - height / 2, 0, imageHeight - height),
		width,
		height,
	};
}

export function drawCrop(
	canvas: HTMLCanvasElement,
	image: ImageBitmap,
	state: CropState,
): void {
	const ctx = canvas.getContext("2d");
	if (!ctx) return;
	const rect = cropRect(image.width, image.height, state);
	// Nền trắng cho ảnh PNG trong suốt khi xuất JPEG
	ctx.fillStyle = "white";
	ctx.fillRect(0, 0, canvas.width, canvas.height);
	ctx.imageSmoothingQuality = "high";
	ctx.drawImage(
		image,
		rect.x,
		rect.y,
		rect.width,
		rect.height,
		0,
		0,
		canvas.width,
		canvas.height,
	);
}

const toBlob = (canvas: HTMLCanvasElement, type: string, quality: number) =>
	new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, quality));

/** Xuất ảnh 1280×720 không vượt `EVENT_COVER_MAX_BYTES`; WebP, hoặc JPEG nếu trình duyệt không mã hoá được WebP. */
export async function exportCover(
	image: ImageBitmap,
	state: CropState,
): Promise<Blob | null> {
	const canvas = document.createElement("canvas");
	canvas.width = EVENT_COVER_WIDTH;
	canvas.height = EVENT_COVER_HEIGHT;
	drawCrop(canvas, image, state);

	for (const type of ["image/webp", "image/jpeg"]) {
		for (const quality of QUALITY_STEPS) {
			const blob = await toBlob(canvas, type, quality);
			if (blob?.type !== type) break;
			if (blob.size <= EVENT_COVER_MAX_BYTES) return blob;
		}
	}
	return null;
}

/** `data:` URL để xem trước ảnh chưa tải lên (CSP không cho `blob:`). */
export function blobToDataUrl(blob: Blob): Promise<string> {
	return new Promise((resolve, reject) => {
		const reader = new FileReader();
		reader.onload = () => resolve(String(reader.result));
		reader.onerror = () => reject(reader.error);
		reader.readAsDataURL(blob);
	});
}
