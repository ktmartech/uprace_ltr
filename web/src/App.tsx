import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
	createBrowserRouter,
	type RouteObject,
	RouterProvider,
} from "react-router";
import { Layout } from "@/components/Layout";
import { HomePage } from "@/pages/HomePage";

// Trang chủ (khách) nằm trong bundle đầu; các trang còn lại tải khi cần (rule 11 §Hiệu năng:
// JS ban đầu < ~150 KB gzip). `lazy` của react-router tự chờ chunk trước khi render.
export const routes: RouteObject[] = [
	{
		element: <Layout />,
		children: [
			{ path: "/", element: <HomePage /> },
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
