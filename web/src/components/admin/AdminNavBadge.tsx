import { useQuery } from "@tanstack/react-query";
import { adminCopy } from "@/copy/admin";
import { useMe } from "@/hooks/useMe";
import { adminKeys, fetchAdminEvents } from "@/lib/admin-api";
import { cn } from "@/lib/utils";

export interface AdminNavBadgeProps {
	className?: string;
}

/**
 * Huy hiệu tổng số việc chờ xử lý trên thanh điều hướng quản trị (`docs/12 §0`).
 * Chỉ gọi API khi người dùng hiện tại có vai trò `admin`; trả `null` khi bằng 0 hoặc lỗi.
 */
export function AdminNavBadge({ className }: AdminNavBadgeProps = {}) {
	const me = useMe();
	const isAdmin = me.data?.role === "admin";

	const eventsQuery = useQuery({
		queryKey: adminKeys.events({ tab: "all" }),
		queryFn: () => fetchAdminEvents({ tab: "all" }),
		enabled: isAdmin,
		retry: false,
	});

	const total = eventsQuery.data?.pending_badge_total ?? 0;
	if (!isAdmin || total <= 0) {
		return null;
	}

	return (
		<output
			aria-label={adminCopy.navBadge.ariaLabel(total)}
			className={cn(
				"inline-flex min-w-5 items-center justify-center rounded-pill bg-danger px-1.5 py-0.5 text-xs font-bold leading-none text-white tabular-nums",
				className,
			)}
		>
			{total}
		</output>
	);
}
