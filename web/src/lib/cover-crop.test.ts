import { describe, expect, it } from "vitest";
import { COVER_MAX_ZOOM, cropRect } from "./cover-crop";

describe("cropRect", () => {
	it("ảnh vuông: giữ trọn chiều ngang, cắt đúng 16:9 ở giữa", () => {
		const r = cropRect(1600, 1600, { zoom: 1, cx: 800, cy: 800 });
		expect(r).toEqual({ x: 0, y: 350, width: 1600, height: 900 });
	});

	it("ảnh rất rộng: giữ trọn chiều cao", () => {
		const r = cropRect(4000, 900, { zoom: 1, cx: 2000, cy: 450 });
		expect(r).toEqual({ x: 1200, y: 0, width: 1600, height: 900 });
	});

	it("kéo quá mép hoặc phóng quá giới hạn vẫn nằm trong ảnh", () => {
		const r = cropRect(1600, 900, { zoom: 99, cx: -500, cy: 5000 });
		expect(r.width).toBe(1600 / COVER_MAX_ZOOM);
		expect(r.x).toBe(0);
		expect(r.y + r.height).toBe(900);
		expect(r.width / r.height).toBeCloseTo(16 / 9);
	});
});
