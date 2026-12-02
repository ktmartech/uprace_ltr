import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
	createBrowserRouter,
	type RouteObject,
	RouterProvider,
} from "react-router";
import { Layout } from "@/components/Layout";
import { Loading } from "@/components/Status";
import { HomePage } from "@/pages/HomePage";

// Trang chủ (khách) nằm trong bundle đầu; các trang sự kiện/BXH/hồ sơ tải lazy (docs/19 T3.11c:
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
					Component: (await import("@/pages/EventsStubPages")).EventsPageStub,
				}),
			},
			{
				path: "/events/:slug",
				lazy: async () => ({
					Component: (await import("@/pages/EventsStubPages"))
						.EventDetailPageStub,
				}),
			},
			{
				path: "/events/:slug/join",
				lazy: async () => ({
					Component: (await import("@/pages/EventsStubPages"))
						.EventJoinPageStub,
				}),
			},
			{
				path: "/events/:slug/leaderboard",
				lazy: async () => ({
					Component: (await import("@/pages/EventsStubPages"))
						.EventLeaderboardPageStub,
				}),
			},
			{
				path: "/events/:slug/teams/:id",
				lazy: async () => ({
					Component: (await import("@/pages/EventsStubPages"))
						.EventTeamPageStub,
				}),
			},
			{
				path: "/events/:slug/me",
				lazy: async () => ({
					Component: (await import("@/pages/EventsStubPages"))
						.EventMyProgressPageStub,
				}),
			},
			{
				path: "/me",
				lazy: async () => ({
					Component: (await import("@/pages/MePage")).MePage,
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
