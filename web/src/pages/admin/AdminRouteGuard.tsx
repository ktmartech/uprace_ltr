import { ChevronLeft, ShieldAlert } from "lucide-react";
import { lazy, Suspense, useId } from "react";
import { Link, Navigate } from "react-router";
import { LoadError, Loading } from "@/components/Status";
import { Button } from "@/components/ui/button";
import { adminCopy } from "@/copy/admin";
import { useMe } from "@/hooks/useMe";

const LazyManageEventsPage = lazy(async () => ({
	default: (await import("@/pages/admin/ManageEventsPage")).ManageEventsPage,
}));

const LazyAdminEventPage = lazy(async () => ({
	default: (await import("@/pages/admin/AdminEventPage")).AdminEventPage,
}));

const LazyAdminUsersPage = lazy(async () => ({
	default: (await import("@/pages/admin/AdminUsersPage")).AdminUsersPage,
}));

export interface AdminRouteGuardProps {
	page: "list" | "event" | "users";
}

/**
 * Cổng phân quyền quản trị kiểm tra `useMe()` TRƯỚC khi kích hoạt tải chunk trang admin (`docs/20 T4.14`).
 * - Khách (`me.data === null`) -> chuyển hướng về `/`.
 * - Thành viên thường (`role !== "admin"`) -> hiển thị trạng thái 403, không tải chunk admin và không gọi `/api/admin/*`.
 */
export function AdminRouteGuard({ page }: AdminRouteGuardProps) {
	const headingId = useId();
	const me = useMe();

	if (me.isPending) {
		return <Loading />;
	}

	if (me.isError) {
		return <LoadError />;
	}

	if (me.data === null) {
		return <Navigate to="/" replace />;
	}

	if (me.data.role !== "admin") {
		return (
			<section
				aria-labelledby={headingId}
				className="mx-auto my-8 max-w-[32rem] rounded-xl border border-danger-border bg-surface px-6 py-10 text-center shadow-sm"
			>
				<div className="mx-auto mb-3 grid size-11 place-items-center rounded-full bg-danger-bg text-danger-text">
					<ShieldAlert aria-hidden className="size-6" />
				</div>
				<h1
					id={headingId}
					className="font-display text-xl font-extrabold tracking-tight text-ink"
				>
					{adminCopy.guard.forbiddenHeading}
				</h1>
				<p className="mt-2 mb-6 text-sm leading-relaxed text-ink-muted">
					{adminCopy.guard.forbiddenDescription}
				</p>
				<Button variant="outline" asChild>
					<Link to="/events">
						<ChevronLeft aria-hidden />
						<span>{adminCopy.guard.backToEventsCta}</span>
					</Link>
				</Button>
			</section>
		);
	}

	return (
		<Suspense fallback={<Loading />}>
			{page === "list" ? (
				<LazyManageEventsPage />
			) : page === "users" ? (
				<LazyAdminUsersPage />
			) : (
				<LazyAdminEventPage />
			)}
		</Suspense>
	);
}

export function AdminEventsListRoute() {
	return <AdminRouteGuard page="list" />;
}

export function AdminEventDetailRoute() {
	return <AdminRouteGuard page="event" />;
}

export function AdminUsersRoute() {
	return <AdminRouteGuard page="users" />;
}
