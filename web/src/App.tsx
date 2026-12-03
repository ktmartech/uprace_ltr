import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
	createBrowserRouter,
	Navigate,
	type RouteObject,
	RouterProvider,
} from "react-router";
import { Layout } from "@/components/Layout";
import { Loading } from "@/components/Status";
import { HomePage } from "@/pages/HomePage";

// Trang chủ (khách) nằm trong bundle đầu; các trang sự kiện/BXH/nhật ký/quản trị tải lazy (docs/19 T3.11c, docs/20 T4.14:
// JS ban đầu ≤ 140 KB gzip). `HydrateFallback` tránh cảnh báo của React Router khi nạp lazy route.
export const routes: RouteObject[] = [
	{
		element: <Layout />,
		HydrateFallback: Loading,
		children: [
			{ path: "/", element: <HomePage /> },
			{
				path: "/events",
				lazy: async () => ({
					Component: (await import("@/pages/EventsPage")).EventsPage,
				}),
			},
			{
				path: "/events/:slug",
				lazy: async () => ({
					Component: (await import("@/pages/EventDetailPage")).EventDetailPage,
				}),
			},
			{
				path: "/events/:slug/join",
				lazy: async () => ({
					Component: (await import("@/pages/EventJoinPage")).EventJoinPage,
				}),
			},
			{
				path: "/events/:slug/leaderboard",
				lazy: async () => ({
					Component: (await import("@/pages/EventLeaderboardPage"))
						.EventLeaderboardPage,
				}),
			},
			{
				path: "/events/:slug/teams/:id",
				lazy: async () => ({
					Component: (await import("@/pages/EventTeamPage")).EventTeamPage,
				}),
			},
			{
				path: "/events/:slug/me",
				lazy: async () => ({
					Component: (await import("@/pages/EventMyProgressPage"))
						.EventMyProgressPage,
				}),
			},
			{
				path: "/my-progress",
				lazy: async () => ({
					Component: (await import("@/pages/EventMyProgressPage"))
						.EventMyProgressPage,
				}),
			},
			{
				path: "/activities",
				lazy: async () => ({
					Component: (await import("@/pages/ActivityLogPage")).ActivityLogPage,
				}),
			},
			{
				path: "/activities/:id",
				lazy: async () => ({
					Component: (await import("@/pages/ActivityDetailPage"))
						.ActivityDetailPage,
				}),
			},
			{
				path: "/admin",
				element: <Navigate to="/admin/events" replace />,
			},
			{
				path: "/admin/events",
				lazy: async () => ({
					Component: (await import("@/pages/admin/AdminRouteGuard"))
						.AdminEventsListRoute,
				}),
			},
			{
				path: "/admin/events/new",
				lazy: async () => ({
					Component: (await import("@/pages/admin/AdminRouteGuard"))
						.AdminEventDetailRoute,
				}),
			},
			{
				path: "/admin/events/:id",
				lazy: async () => ({
					Component: (await import("@/pages/admin/AdminRouteGuard"))
						.AdminEventDetailRoute,
				}),
			},
			{
				path: "/admin/users",
				lazy: async () => ({
					Component: (await import("@/pages/admin/AdminRouteGuard"))
						.AdminUsersRoute,
				}),
			},
			{
				path: "/me",
				lazy: async () => ({
					Component: (await import("@/pages/MePage")).MePage,
				}),
			},
			{
				path: "/help",
				lazy: async () => ({
					Component: (await import("@/pages/HelpPage")).HelpPage,
				}),
			},
			{
				path: "/privacy",
				lazy: async () => ({
					Component: (await import("@/pages/PrivacyPage")).PrivacyPage,
				}),
			},
			{
				path: "*",
				lazy: async () => ({
					Component: (await import("@/pages/NotFoundPage")).NotFoundPage,
				}),
			},
		],
	},
];

export function createQueryClient() {
	return new QueryClient({
		defaultOptions: {
			queries: { retry: 1, staleTime: 30_000, refetchOnWindowFocus: false },
		},
	});
}

const router = createBrowserRouter(routes);
const queryClient = createQueryClient();

export function App() {
	return (
		<QueryClientProvider client={queryClient}>
			<RouterProvider router={router} />
		</QueryClientProvider>
	);
}
