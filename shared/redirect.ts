/**
 * Đường dẫn được phép quay về sau đăng nhập (docs/24 §5.1). Dùng chung Worker + web.
 * Chỉ nhận đường dẫn tương đối của trang sự kiện → chặn open-redirect.
 */
const NEXT_PATH_RE = /^\/events\/[A-Za-z0-9-]{1,120}(?:\/join)?$/;

export function sanitizeNextPath(raw: unknown): string | null {
	return typeof raw === "string" && NEXT_PATH_RE.test(raw) ? raw : null;
}
