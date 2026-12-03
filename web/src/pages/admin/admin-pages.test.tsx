import type {
	AdminAppealsListResponse,
	AdminBlocksListResponse,
	AdminEventDetail,
	AdminEventListItem,
	AdminEventsListResponse,
	AdminReconciliationResponse,
	AdminStravaCheckResponse,
	ReviewQueueResponse,
	SuspectsListResponse,
} from "@shared/admin";
import type { MeResponse } from "@shared/me";
import { DEFAULT_RULES } from "@shared/rules";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { useState } from "react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { describe, expect, it, vi } from "vitest";
import { AdminNavBadge } from "@/components/admin/AdminNavBadge";
import { DecisionDialog } from "@/components/admin/DecisionDialog";
import { OrganizerSidebar } from "@/components/admin/OrganizerSidebar";
import { adminCopy } from "@/copy/admin";
import { ApiError } from "@/lib/api";
import { AdminRouteGuard } from "@/pages/admin/AdminRouteGuard";
import { api, member, server } from "@/test/server";

const adminUser: MeResponse = {
	id: 99,
	display_name: "Admin Bảo Ngọc",
	avatar_url: null,
	sex: "F",
	role: "admin",
	scope_ok: true,
	consent_at: 1_795_000_000,
};

function renderAdminApp(initialPath: string) {
	const queryClient = new QueryClient({
		defaultOptions: {
			queries: { retry: false },
			mutations: { retry: false },
		},
	});
	const router = createMemoryRouter(
		[
			{ path: "/", element: <div data-testid="home-route">Trang chủ</div> },
			{
				path: "/events",
				element: <div data-testid="events-route">Danh sách giải</div>,
			},
			{
				path: "/events/:slug",
				element: <div data-testid="public-event-route">Trang công khai</div>,
			},
			{
				path: "/admin/events",
				element: <AdminRouteGuard page="list" />,
			},
			{
				path: "/admin/events/new",
				element: <AdminRouteGuard page="event" />,
			},
			{
				path: "/admin/events/:id",
				element: <AdminRouteGuard page="event" />,
			},
		],
		{ initialEntries: [initialPath] },
	);

	const utils = render(
		<QueryClientProvider client={queryClient}>
			<RouterProvider router={router} />
		</QueryClientProvider>,
	);

	return { ...utils, router, queryClient };
}

function makeAdminListItem(
	overrides: Partial<AdminEventListItem> = {},
): AdminEventListItem {
	return {
		id: 10,
		slug: "giai-mua-dong-2026-abc123xyz",
		name: "Giải Chạy Mùa Đông 2026",
		category: "challenge",
		status: "running",
		display_status: "running",
		published: true,
		featured: true,
		timezone: "Asia/Ho_Chi_Minh",
		start_at: 1_795_000_000,
		end_at: 1_797_000_000,
		grace_hours: 72,
		has_teams: false,
		blocked_at: null,
		blocked_reason: null,
		ended_early_at: null,
		finalized_at: null,
		participant_count: 45,
		total_km: 1280.5,
		boards_count: 2,
		pending: { review: 2, suspects: 1, appeals: 0 },
		...overrides,
	};
}

function makeAdminEventDetail(
	overrides: Partial<AdminEventDetail> = {},
): AdminEventDetail {
	return {
		id: 10,
		slug: "giai-mua-dong-2026-abc123xyz",
		name: "Giải Chạy Mùa Đông 2026",
		description: "Thử thách chạy bộ nội bộ mùa đông.",
		category: "challenge",
		status: "running",
		display_status: "running",
		published: true,
		featured: false,
		timezone: "Asia/Ho_Chi_Minh",
		registration_open_at: 1_794_395_200,
		start_at: 1_795_000_000,
		end_at: 1_797_000_000,
		team_lock_at: null,
		start_date: "2026-11-18",
		end_date: "2026-12-11",
		registration_open_date: "2026-11-11",
		team_lock_date: null,
		grace_hours: 72,
		has_teams: false,
		blocked_at: null,
		blocked_reason: null,
		ended_early_at: null,
		finalized_at: null,
		created_at: 1_794_000_000,
		participant_count: 45,
		total_km: 1280.5,
		rules: structuredClone(DEFAULT_RULES),
		boards: [
			{
				id: 1,
				slug: "bang-chung",
				name: "Bảng chung toàn CLB",
				format: "open",
				sex_filter: "all",
				goal_km: null,
				goal_days: null,
				sort_order: 0,
				participant_count: 45,
			},
		],
		teams: [],
		counts: {
			review: 1,
			suspects: 1,
			blocks: 1,
			appeals: 1,
			audit: 2,
		},
		...overrides,
	};
}

interface DecisionHarnessProps {
	title: string;
	objectSummary?: string;
	consequences: readonly string[];
	presets?: readonly string[];
	confirmLabel: string;
	tone?: "primary" | "danger";
	onConfirm: (reason: string) => Promise<void>;
	onOpenChangeSpy?: (open: boolean) => void;
}

function DecisionDialogHarness({
	title,
	objectSummary,
	consequences,
	presets,
	confirmLabel,
	tone,
	onConfirm,
	onOpenChangeSpy,
}: DecisionHarnessProps) {
	const [open, setOpen] = useState(true);
	return (
		<DecisionDialog
			open={open}
			onOpenChange={(next) => {
				onOpenChangeSpy?.(next);
				setOpen(next);
			}}
			title={title}
			objectSummary={objectSummary}
			consequences={consequences}
			presets={presets}
			confirmLabel={confirmLabel}
			tone={tone}
			onConfirm={onConfirm}
		/>
	);
}

describe("DecisionDialog (rule 10, docs/15 §3)", () => {
	it("chặn gửi khi lý do < 10 ký tự sau trim (kể cả khoảng trắng '   abc   ') và điền được gợi ý nhanh", async () => {
		const user = userEvent.setup();
		const onConfirm = vi.fn(async (_reason: string) => {});

		render(
			<DecisionDialogHarness
				title="Khoá sự kiện thử nghiệm"
				objectSummary="Giải Chạy Mùa Đông"
				consequences={["Bảng xếp hạng sẽ tạm đóng băng."]}
				presets={["Đã đối chiếu dữ liệu hợp lệ đầy đủ."]}
				confirmLabel="Xác nhận khoá"
				tone="danger"
				onConfirm={onConfirm}
			/>,
		);

		const textarea = screen.getByLabelText(/Lý do quyết định/i);
		const submitBtn = screen.getByRole("button", { name: "Xác nhận khoá" });

		await user.type(textarea, "   abc   ");
		await user.click(submitBtn);

		expect(onConfirm).not.toHaveBeenCalled();
		expect(screen.getByRole("alert")).toHaveTextContent(/tối thiểu 10 ký tự/i);

		await user.clear(textarea);
		await user.click(
			screen.getByRole("button", {
				name: "Đã đối chiếu dữ liệu hợp lệ đầy đủ.",
			}),
		);
		expect(textarea).toHaveValue("Đã đối chiếu dữ liệu hợp lệ đầy đủ.");

		await user.click(submitBtn);
		await waitFor(() => {
			expect(onConfirm).toHaveBeenCalledWith(
				"Đã đối chiếu dữ liệu hợp lệ đầy đủ.",
			);
		});
	});

	it("hiển thị lỗi 400 REASON_REQUIRED ngay trong hộp thoại mà không tự đóng và Esc đóng không gọi API", async () => {
		const user = userEvent.setup();
		const onConfirm = vi.fn(async () => {
			throw new ApiError(400, "REASON_REQUIRED", "Reason is too short");
		});
		const onOpenChange = vi.fn();

		render(
			<DecisionDialogHarness
				title="Duyệt hoạt động mã 101"
				consequences={["Cộng km vào bảng xếp hạng."]}
				confirmLabel="Duyệt hợp lệ"
				onConfirm={onConfirm}
				onOpenChangeSpy={onOpenChange}
			/>,
		);

		const textarea = screen.getByLabelText(/Lý do quyết định/i);
		await user.type(textarea, "Lý do đủ mười ký tự hợp lệ");
		await user.click(screen.getByRole("button", { name: "Duyệt hợp lệ" }));

		await waitFor(() => {
			expect(onConfirm).toHaveBeenCalledTimes(1);
		});
		expect(screen.getByRole("dialog")).toBeInTheDocument();
		expect(screen.getByRole("alert")).toHaveTextContent(
			adminCopy.errors.REASON_REQUIRED,
		);
		expect(onOpenChange).not.toHaveBeenCalledWith(false);

		onConfirm.mockClear();
		await user.keyboard("{Escape}");

		await waitFor(() => {
			expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
		});
		expect(onConfirm).not.toHaveBeenCalled();
	});
});

describe("AdminRouteGuard (bundle gate & RBAC)", () => {
	it("chuyển hướng khách chưa đăng nhập về trang chủ /", async () => {
		api.me = null;
		const { router } = renderAdminApp("/admin/events");

		await waitFor(() => {
			expect(router.state.location.pathname).toBe("/");
			expect(screen.getByTestId("home-route")).toBeInTheDocument();
		});
		const adminCalls = api.calls.filter((c) => c.path.startsWith("/api/admin"));
		expect(adminCalls).toHaveLength(0);
	});

	it("thành viên thường vào /admin/events thấy 403 'Không có quyền truy cập' và gọi 0 request /api/admin/*", async () => {
		api.me = { ...member, consent_at: 1_795_000_000 };
		renderAdminApp("/admin/events");

		const region = await screen.findByRole("region", {
			name: "Không có quyền truy cập",
		});
		expect(region).toBeInTheDocument();
		expect(
			within(region).getByRole("link", { name: /Quay về danh sách sự kiện/i }),
		).toHaveAttribute("href", "/events");

		const adminCalls = api.calls.filter((c) => c.path.startsWith("/api/admin"));
		expect(adminCalls).toHaveLength(0);
	});
});

describe("ManageEventsPage (BR-21, BR-22, BR-23, BR-24)", () => {
	it("BR-21 & BR-24: hiển thị tab trạng thái có đếm, slug chỉ đọc, ẩn Gỡ công bố ở sự kiện đang chạy và KHÔNG có nút xoá nào", async () => {
		const user = userEvent.setup();
		api.me = adminUser;

		const runningEv = makeAdminListItem({
			id: 10,
			name: "Giải Đang Chạy",
			slug: "giai-dang-chay-111aaa222",
			status: "running",
			display_status: "running",
			published: true,
		});
		const upcomingEv = makeAdminListItem({
			id: 11,
			name: "Giải Sắp Tới",
			slug: "giai-sap-toi-333bbb444",
			status: "upcoming",
			display_status: "upcoming",
			published: true,
			featured: false,
			pending: { review: 0, suspects: 0, appeals: 0 },
		});

		server.use(
			http.get("*/api/admin/events", () => {
				const body: AdminEventsListResponse = {
					events: [runningEv, upcomingEv],
					tab_counts: {
						all: 2,
						running: 1,
						upcoming: 1,
						grace: 0,
						ended: 0,
						draft: 0,
						blocked: 0,
					},
					pending_badge_total: 3,
				};
				return HttpResponse.json(body);
			}),
		);

		renderAdminApp("/admin/events");

		expect(
			await screen.findByRole("heading", { name: "Quản lý sự kiện" }),
		).toBeInTheDocument();
		expect(await screen.findByText("Giải Đang Chạy")).toBeInTheDocument();

		// Tab trạng thái kèm số đếm
		expect(screen.getByRole("tab", { name: /Tất cả/i })).toHaveTextContent("2");
		expect(
			screen.getByRole("tab", { name: /Đang diễn ra/i }),
		).toHaveTextContent("1");
		expect(screen.getByRole("tab", { name: /Sắp diễn ra/i })).toHaveTextContent(
			"1",
		);

		// Slug chỉ đọc hiển thị dưới tên (không phải ô input)
		expect(screen.getByText("giai-dang-chay-111aaa222")).toBeInTheDocument();
		expect(
			screen.queryByDisplayValue("giai-dang-chay-111aaa222"),
		).not.toBeInTheDocument();

		// BR-21: Không có bất kỳ nút xoá sự kiện nào trên trang
		expect(screen.queryByRole("button", { name: /xoá/i })).toBeNull();

		// BR-24: Gỡ công bố hiện cho upcoming nhưng ẩn cho running; các nút thao tác là icon 1 hàng (flex-nowrap)
		const unpublishUpcomingBtn = screen.getByRole("button", {
			name: /Gỡ công bố Giải Sắp Tới/i,
		});
		expect(unpublishUpcomingBtn).toBeInTheDocument();
		expect(unpublishUpcomingBtn.textContent).toBe("");
		expect(unpublishUpcomingBtn.closest("div.flex-nowrap")).not.toBeNull();
		expect(
			screen.queryByRole("button", { name: /Gỡ công bố Giải Đang Chạy/i }),
		).toBeNull();

		// BR-22: Bấm Khoá sự kiện mở DecisionDialog
		await user.click(
			screen.getByRole("button", { name: /Khoá sự kiện Giải Đang Chạy/i }),
		);
		expect(await screen.findByRole("dialog")).toHaveTextContent(
			/Khoá sự kiện "Giải Đang Chạy"/i,
		);
		await user.keyboard("{Escape}");

		// BR-23: Bấm Kết thúc sớm mở DecisionDialog
		await user.click(
			screen.getByRole("button", { name: /Kết thúc sớm Giải Đang Chạy/i }),
		);
		expect(await screen.findByRole("dialog")).toHaveTextContent(
			/Kết thúc sớm sự kiện "Giải Đang Chạy"/i,
		);
	});
});

describe("AdminEventPage (chuyển tab khi lỗi kiểm tra & BR-20 kháng nghị)", () => {
	it("BR-34: tự động chuyển từ tab Cấu hình luật về tab Thông tin hoặc Bảng thi đấu khi lưu bị lỗi validate", async () => {
		const user = userEvent.setup();
		api.me = adminUser;

		renderAdminApp("/admin/events/new?tab=rules");

		expect(
			await screen.findByRole("heading", { name: "Tạo sự kiện mới" }),
		).toBeInTheDocument();
		expect(screen.getByRole("tab", { name: "Cấu hình luật" })).toHaveAttribute(
			"data-state",
			"active",
		);

		// 1. Tên sự kiện đang rỗng (< 5 ký tự) ở tab info -> bấm Tạo sự kiện phải tự chuyển về tab info
		await user.click(screen.getByRole("button", { name: "Tạo sự kiện" }));

		await waitFor(() => {
			expect(
				screen.getByRole("tab", { name: "Thông tin sự kiện" }),
			).toHaveAttribute("data-state", "active");
		});
		expect(screen.getByRole("alert")).toHaveTextContent(
			adminCopy.infoTab.validation.nameMin,
		);

		// Điền tên hợp lệ ở tab Thông tin
		await user.type(
			screen.getByLabelText(adminCopy.infoTab.nameLabel),
			"Giải Chạy Thử Nghiệm Mùa Thu",
		);

		// 2. Chuyển sang tab Bảng thi đấu, đổi sang hình thức Đồng đội nhưng chưa tạo đủ 2 đội (BR-34)
		await user.click(screen.getByRole("tab", { name: /Bảng thi đấu/i }));
		await user.selectOptions(
			screen.getByLabelText(adminCopy.boardsTab.formatLabel),
			"team",
		);
		// Tự động điền sẵn mục tiêu 800 km và khoá giới tính 'all'
		expect(screen.getByLabelText(adminCopy.boardsTab.goalKmLabel)).toHaveValue(
			800,
		);
		expect(
			screen.getByLabelText(adminCopy.boardsTab.sexFilterLabel),
		).toBeDisabled();

		// Sang tab Cấu hình luật rồi bấm Tạo sự kiện -> tự động quay về tab Bảng thi đấu kèm lỗi >= 2 đội
		await user.click(screen.getByRole("tab", { name: "Cấu hình luật" }));
		await user.click(screen.getByRole("button", { name: "Tạo sự kiện" }));

		await waitFor(() => {
			expect(
				screen.getByRole("tab", { name: /Bảng thi đấu/i }),
			).toHaveAttribute("data-state", "active");
		});
		expect(screen.getByRole("alert")).toHaveTextContent(
			adminCopy.boardsTab.validation.minTwoTeams,
		);
	});

	it("BR-20: xử lý kháng nghị khoá cả nút Chấp nhận & Giữ nguyên chặn khi trùng admin chặn và hiển thị rõ lỗi 403 APPEAL_SAME_ADMIN từ máy chủ", async () => {
		const user = userEvent.setup();
		api.me = adminUser; // id = 99

		server.use(
			http.get("*/api/admin/events/:id", () =>
				HttpResponse.json(makeAdminEventDetail({ id: 10 })),
			),
			http.get("*/api/admin/appeals", () => {
				const body: AdminAppealsListResponse = {
					items: [
						{
							id: 501,
							block_id: 301,
							user_id: 7,
							user_display_name: "Hoàng Gia Huy",
							user_avatar_url: null,
							event_id: 10,
							event_slug: "giai-mua-dong-2026-abc123xyz",
							event_name: "Giải Chạy Mùa Đông 2026",
							block_reason_code: "FALSE_SPORT",
							block_reason_public:
								"Tài khoản bị loại khỏi xếp hạng do vi phạm thể lệ bộ môn.",
							block_reason_internal: "Tốc độ đỉnh 36 km/h trùng tuyến xe máy.",
							blocked_by: 99, // trùng currentAdminId = 99
							blocked_by_name: "Admin Bảo Ngọc",
							blocked_at: 1_795_100_000,
							message: "Tôi quên tắt đồng hồ khi lên xe buýt về nhà.",
							status: "open",
							created_at: 1_795_200_000,
							resolved_by: null,
							resolved_by_name: null,
							resolved_at: null,
							resolution_note: null,
						},
						{
							id: 502,
							block_id: 302,
							user_id: 8,
							user_display_name: "Phạm Thu Hà",
							user_avatar_url: null,
							event_id: 10,
							event_slug: "giai-mua-dong-2026-abc123xyz",
							event_name: "Giải Chạy Mùa Đông 2026",
							block_reason_code: "FALSE_SPORT",
							block_reason_public:
								"Tài khoản bị loại khỏi xếp hạng do vi phạm thể lệ bộ môn.",
							block_reason_internal: "Dữ liệu nghi vấn đồng bộ lệch.",
							blocked_by: 88, // bản chụp client từ admin khác, nhưng máy chủ vẫn trả 403 APPEAL_SAME_ADMIN
							blocked_by_name: "Admin Minh Tuấn",
							blocked_at: 1_795_100_100,
							message: "Nhờ BTC kiểm tra lại buổi chạy sáng.",
							status: "open",
							created_at: 1_795_200_100,
							resolved_by: null,
							resolved_by_name: null,
							resolved_at: null,
							resolution_note: null,
						},
					],
				};
				return HttpResponse.json(body);
			}),
			http.get("*/api/admin/blocks", () => {
				const body: AdminBlocksListResponse = { items: [] };
				return HttpResponse.json(body);
			}),
			http.post("*/api/admin/appeals/:id/resolve", () =>
				HttpResponse.json(
					{
						error: {
							code: "APPEAL_SAME_ADMIN",
							message: "Admin who issued the block cannot resolve its appeal",
						},
					},
					{ status: 403 },
				),
			),
		);

		renderAdminApp("/admin/events/10?tab=blocks");

		expect(await screen.findByText("Hoàng Gia Huy")).toBeInTheDocument();

		// Cả 2 nút Chấp nhận & Giữ nguyên chặn đều bị khoá ở kháng nghị mã 501 vì blocked_by === currentAdminId (BR-20)
		const acceptBtns = screen.getAllByRole("button", {
			name: adminCopy.blocksAppealsTab.acceptAppealCta,
		});
		const rejectBtns = screen.getAllByRole("button", {
			name: adminCopy.blocksAppealsTab.rejectAppealCta,
		});
		expect(acceptBtns[0]).toBeDisabled();
		expect(rejectBtns[0]).toBeDisabled();
		expect(
			screen.getByText(adminCopy.blocksAppealsTab.sameAdminDisabledHint),
		).toBeInTheDocument();

		// Khi gọi xử lý và máy chủ trả 403 APPEAL_SAME_ADMIN, hộp thoại hiển thị thông báo tiếng Việt rõ ràng
		const [, secondRejectBtn] = rejectBtns;
		if (!secondRejectBtn) {
			throw new Error("Expected second reject appeal button");
		}
		expect(secondRejectBtn).toBeEnabled();
		await user.click(secondRejectBtn);
		const dialog = await screen.findByRole("dialog");
		await user.type(
			within(dialog).getByLabelText(/Lý do quyết định/i),
			"Giữ nguyên quyết định chặn do dữ liệu tốc độ vượt ngưỡng.",
		);
		await user.click(
			within(dialog).getByRole("button", {
				name: adminCopy.blocksAppealsTab.dialogs.rejectAppealConfirm,
			}),
		);

		expect(await within(dialog).findByRole("alert")).toHaveTextContent(
			adminCopy.errors.APPEAL_SAME_ADMIN,
		);
		expect(screen.getByRole("dialog")).toBeInTheDocument();
	});

	it("BR-14: duyệt hoạt động ở ReviewQueueTab và hiển thị AdminNavBadge + OrganizerSidebar đúng cho admin", async () => {
		const user = userEvent.setup();
		api.me = adminUser;
		let overrideBodyCaptured: unknown = null;

		server.use(
			http.get("*/api/admin/events", () => {
				const body: AdminEventsListResponse = {
					events: [makeAdminListItem({ id: 10 })],
					tab_counts: {
						all: 1,
						running: 1,
						upcoming: 0,
						grace: 0,
						ended: 0,
						draft: 0,
						blocked: 0,
					},
					pending_badge_total: 3,
				};
				return HttpResponse.json(body);
			}),
			http.get("*/api/admin/events/:id", () =>
				HttpResponse.json(makeAdminEventDetail({ id: 10 })),
			),
			http.get("*/api/admin/events/:id/review-queue", () => {
				const body: ReviewQueueResponse = {
					items: [
						{
							activity_id: 8801,
							user_id: 5,
							display_name: "Lê Anh Vũ",
							avatar_url: null,
							team_name: "Đội Tia Chớp",
							sport_type: "Run",
							name: "Chạy sáng Hồ Xuân Hương",
							start_at: 1_795_120_000,
							local_date: "2026-11-20",
							distance_km: 12.4,
							moving_time_s: 3600,
							pace_s_per_km: 290,
							device_name: "Garmin Forerunner 265",
							auto_status: "review",
							final_status: "review",
							risk_score: 35,
							reasons: [
								{
									code: "SPLIT_TOO_FAST",
									kind: "review",
									label: "Có km chạy nhanh bất thường",
								},
							],
							strava_url: "https://www.strava.com/activities/8801",
						},
					],
					next_cursor: null,
				};
				return HttpResponse.json(body);
			}),
			http.get("*/api/admin/events/:id/suspects", () => {
				const body: SuspectsListResponse = { items: [] };
				return HttpResponse.json(body);
			}),
			http.post(
				"*/api/admin/events/:id/activities/:activityId/override",
				async ({ request }) => {
					overrideBodyCaptured = await request.json();
					return HttpResponse.json({
						activity_id: 8801,
						override_status: "valid",
						final_status: "valid",
					});
				},
			),
		);

		const { unmount } = renderAdminApp("/admin/events/10?tab=review");

		expect(await screen.findByText("Lê Anh Vũ")).toBeInTheDocument();
		await user.click(
			screen.getByRole("button", { name: adminCopy.reviewTab.approveCta }),
		);

		const dialog = await screen.findByRole("dialog");
		await user.click(
			within(dialog).getByRole("button", {
				name: adminCopy.reviewTab.dialogs.approvePresets[0],
			}),
		);
		await user.click(
			within(dialog).getByRole("button", {
				name: adminCopy.reviewTab.approveCta,
			}),
		);

		await waitFor(() => {
			expect(overrideBodyCaptured).toEqual({
				status: "valid",
				reason: adminCopy.reviewTab.dialogs.approvePresets[0],
			});
		});

		unmount();

		// Kiểm tra nhanh AdminNavBadge & OrganizerSidebar
		const qc = new QueryClient({
			defaultOptions: { queries: { retry: false } },
		});
		const sideRouter = createMemoryRouter([
			{
				path: "/",
				element: (
					<div>
						<AdminNavBadge />
						<OrganizerSidebar eventSlug="giai-mua-dong-2026-abc123xyz" />
					</div>
				),
			},
		]);
		render(
			<QueryClientProvider client={qc}>
				<RouterProvider router={sideRouter} />
			</QueryClientProvider>,
		);

		expect(await screen.findByLabelText("3 việc cần xử lý")).toHaveTextContent(
			"3",
		);
		expect(
			await screen.findByRole("link", { name: /Duyệt hoạt động/i }),
		).toHaveAttribute("href", "/admin/events/10?tab=review");
	});

	it("BR-17 & BR-18: mở RiskDrawer, chặn VĐV qua BlockUserDialog và xem Nhật ký quyết định ở AuditLogTab", async () => {
		const user = userEvent.setup();
		api.me = adminUser;
		let blockedPayloadCaptured: unknown = null;
		let deletedUserCaptured: { id: string; body: unknown } | null = null;

		server.use(
			http.get("*/api/admin/events/:id", () =>
				HttpResponse.json(makeAdminEventDetail({ id: 10 })),
			),
			http.get("*/api/admin/events/:id/suspects", () => {
				const body: SuspectsListResponse = {
					items: [
						{
							user_id: 21,
							display_name: "Phạm Quốc Đạt",
							avatar_url: null,
							team_id: 1,
							team_name: "Đội Bứt Phá",
							score: 72,
							level: "suspect",
							top_reasons: [{ code: "COPIED_ROUTE", points: 50 }],
							review_count: 2,
							rejected_count: 1,
							review_status: "open",
							admin_note: null,
							is_blocked: false,
							is_new: true,
							updated_at: 1_795_300_000,
						},
					],
				};
				return HttpResponse.json(body);
			}),
			http.get("*/api/admin/users/:id/risk", () =>
				HttpResponse.json({
					user: {
						id: 21,
						display_name: "Phạm Quốc Đạt",
						avatar_url: null,
						team_id: 1,
						team_name: "Đội Bứt Phá",
						points_km: 48.5,
						total_km: 48.5,
						is_blocked: false,
					},
					suspicion: {
						score: 72,
						level: "suspect",
						reasons: [{ code: "COPIED_ROUTE", points: 50 }],
						review_status: "open",
						cleared_patterns: {},
						admin_note: null,
						first_flagged_at: 1_795_250_000,
						reviewed_at: null,
					},
					activities: [],
					changes: [
						{
							id: 1,
							activity_id: 9001,
							field: "sport_type",
							old_value: "Ride",
							new_value: "Run",
							changed_at: 1_795_260_000,
						},
					],
				}),
			),
			http.post("*/api/admin/users/:id/block", async ({ request }) => {
				blockedPayloadCaptured = await request.json();
				return HttpResponse.json(
					{
						id: 701,
						user_id: 21,
						user_display_name: "Phạm Quốc Đạt",
						user_avatar_url: null,
						event_id: 10,
						event_slug: "giai-mua-dong-2026-abc123xyz",
						event_name: "Giải Chạy Mùa Đông 2026",
						status: "active",
						reason_code: "COPIED_DATA",
						reason_public:
							"Tài khoản bị loại khỏi xếp hạng do dữ liệu hoạt động không hợp lệ.",
						reason_internal: "Trùng mã tuyến đường với tài khoản khác.",
						blocked_by: 99,
						blocked_by_name: "Admin Bảo Ngọc",
						blocked_at: 1_795_400_000,
						expires_at: null,
						lifted_by: null,
						lifted_by_name: null,
						lifted_at: null,
						lift_note: null,
						open_appeal_id: null,
					},
					{ status: 201 },
				);
			}),
			http.delete("*/api/admin/users/:id", async ({ params, request }) => {
				deletedUserCaptured = {
					id: String(params.id),
					body: await request.json(),
				};
				return new HttpResponse(null, { status: 204 });
			}),
			http.get("*/api/admin/events/:id/audit-log", () =>
				HttpResponse.json({
					items: [
						{
							id: 91,
							event_id: 10,
							actor_user_id: 99,
							actor_display_name: "Admin Bảo Ngọc",
							actor_role: "admin",
							action: "block_user",
							target_type: "user",
							target_id: "21",
							reason: "Trùng mã tuyến đường với tài khoản khác.",
							result: "blocked",
							payload: { reason_code: "COPIED_DATA" },
							created_at: 1_795_400_000,
						},
					],
					next_cursor: null,
				}),
			),
		);

		renderAdminApp("/admin/events/10?tab=suspects");

		expect(await screen.findByText("Phạm Quốc Đạt")).toBeInTheDocument();
		expect(
			screen.getByText(adminCopy.suspectsTab.newBadge),
		).toBeInTheDocument();

		// Mở RiskDrawer xem lịch sử đổi thuộc tính và kiểm tra xoá & ẩn danh tài khoản qua DecisionDialog
		await user.click(
			screen.getByRole("button", {
				name: adminCopy.suspectsTab.openRiskDrawerCta,
			}),
		);
		expect(
			await screen.findByText(/Hồ sơ rủi ro: Phạm Quốc Đạt/i),
		).toBeInTheDocument();
		expect(screen.getByText(/Ride → Run/i)).toBeInTheDocument();

		await user.click(
			screen.getByRole("button", { name: adminCopy.riskDrawer.deleteUserCta }),
		);
		const deleteDialog = screen.getAllByRole("dialog").at(-1);
		if (!deleteDialog)
			throw new Error("Expected DecisionDialog for delete user");
		await user.type(
			within(deleteDialog).getByLabelText(/Lý do quyết định/i),
			"Xoá tài khoản theo yêu cầu từ vận động viên.",
		);
		await user.click(
			within(deleteDialog).getByRole("button", {
				name: adminCopy.blocksAppealsTab.dialogs.deleteUserConfirm,
			}),
		);
		await waitFor(() => {
			expect(deletedUserCaptured).toEqual({
				id: "21",
				body: {
					reason: "Xoá tài khoản theo yêu cầu từ vận động viên.",
					event_id: 10,
				},
			});
		});

		// Mở BlockUserDialog chặn VĐV
		await user.click(
			screen.getByRole("button", { name: adminCopy.suspectsTab.blockUserCta }),
		);
		const blockDialog = await screen.findByRole("dialog");
		await user.selectOptions(
			within(blockDialog).getByLabelText(
				adminCopy.blockUserDialog.reasonCodeLabel,
			),
			"COPIED_DATA",
		);
		await user.type(
			within(blockDialog).getByLabelText(/Ghi chú bằng chứng nội bộ/i),
			"Trùng mã tuyến đường với tài khoản khác.",
		);
		await user.click(
			within(blockDialog).getByRole("button", {
				name: adminCopy.blockUserDialog.confirmCta,
			}),
		);

		await waitFor(() => {
			expect(blockedPayloadCaptured).toEqual({
				event_id: 10,
				reason_code: "COPIED_DATA",
				reason_public:
					"Tài khoản bị loại khỏi xếp hạng do dữ liệu hoạt động không hợp lệ.",
				reason_internal: "Trùng mã tuyến đường với tài khoản khác.",
				expires_at: null,
			});
		});

		// Chuyển qua tab Nhật ký quyết định
		await user.click(screen.getByRole("tab", { name: /Nhật ký quyết định/i }));
		expect(
			await screen.findByText("Trùng mã tuyến đường với tài khoản khác."),
		).toBeInTheDocument();
	});

	it("[BR-11][BR-30] T5.1 ReconciliationTab renders reason breakdown chips, highlights unexplained rows with warn status, opens RiskDrawer, and runs Strava direct check", async () => {
		const user = userEvent.setup();
		api.me = adminUser;
		const stravaCheckCalls: number[] = [];

		const reconciliationData: AdminReconciliationResponse = {
			event_id: 10,
			summary: {
				participants_count: 2,
				discrepancy_count: 2,
				unexplained_count: 1,
				total_strava_km: 56.7,
				total_valid_km: 30,
				total_points_km: 34,
			},
			items: [
				{
					user_id: 31,
					display_name: "Trần Thanh Tùng",
					user_status: "active",
					team_id: 1,
					team_name: "Đội Bình Minh",
					blocked: false,
					strava_km: 17.5,
					valid_km: 10,
					points_km: 10,
					delta_km: 7.5,
					unexplained_km: 7.5,
					unexplained: true,
					counts: {
						total: 2,
						valid: 1,
						review: 0,
						rejected: 0,
						duplicate: 0,
						unevaluated: 1,
					},
					breakdown: [],
				},
				{
					user_id: 32,
					display_name: "Lê Thu Thảo",
					user_status: "active",
					team_id: 2,
					team_name: "Đội Tia Chớp",
					blocked: false,
					strava_km: 39.2,
					valid_km: 20,
					points_km: 24,
					delta_km: 19.2,
					unexplained_km: 0,
					unexplained: false,
					counts: {
						total: 5,
						valid: 2,
						review: 0,
						rejected: 2,
						duplicate: 1,
						unevaluated: 0,
					},
					breakdown: [
						{ code: "LATE_SYNC", km: 8.2, count: 1 },
						{ code: "DUPLICATE_OF", km: 6, count: 1 },
						{ code: "MANUAL", km: 5, count: 1 },
					],
				},
			],
		};

		server.use(
			http.get("*/api/admin/events/:id", () =>
				HttpResponse.json(makeAdminEventDetail({ id: 10 })),
			),
			http.get("*/api/admin/events/:id/reconciliation", () =>
				HttpResponse.json(reconciliationData),
			),
			http.post(
				"*/api/admin/events/:id/reconciliation/:userId/strava-check",
				({ params }) => {
					const uid = Number(params.userId);
					stravaCheckCalls.push(uid);
					const body: AdminStravaCheckResponse =
						uid === 31
							? {
									event_id: 10,
									user_id: 31,
									checked_count: 4,
									pages_checked: 1,
									stopped_by_quota: false,
									missing_activities: [
										{
											id: 123456789,
											sport_type: "Run",
											start_at: 1_795_500_000,
											distance_km: 7.5,
											moving_time_s: 2250,
											manual: false,
											trainer: false,
										},
									],
								}
							: {
									event_id: 10,
									user_id: 32,
									checked_count: 0,
									pages_checked: 0,
									stopped_by_quota: true,
									missing_activities: [],
								};
					return HttpResponse.json(body);
				},
			),
			http.get("*/api/admin/users/:id/risk", ({ params }) =>
				HttpResponse.json({
					user: {
						id: Number(params.id),
						display_name: "Trần Thanh Tùng",
						avatar_url: null,
						team_id: 1,
						team_name: "Đội Bình Minh",
						points_km: 10,
						total_km: 10,
						is_blocked: false,
					},
					suspicion: {
						score: 0,
						level: "ok",
						reasons: [],
						review_status: "open",
						cleared_patterns: {},
						admin_note: null,
						first_flagged_at: null,
						reviewed_at: null,
					},
					activities: [],
					changes: [],
				}),
			),
		);

		renderAdminApp("/admin/events/10?tab=reconciliation");

		expect(
			await screen.findByRole("heading", {
				name: adminCopy.reconciliationTab.heading,
			}),
		).toBeInTheDocument();

		// Liên kết xuất CSV đối soát
		expect(
			screen.getByRole("link", {
				name: adminCopy.reconciliationTab.exportCsvCta,
			}),
		).toHaveAttribute("href", "/api/admin/events/10/reconciliation.csv");

		// Cờ chưa giải thích tô màu cảnh báo (StatusPill warn) + các chip phân rã lý do
		expect(
			screen.getByText(adminCopy.reconciliationTab.unexplainedBadge("7.5")),
		).toBeInTheDocument();
		expect(screen.getByText("LATE_SYNC: 8.2 km")).toBeInTheDocument();
		expect(screen.getByText("DUPLICATE_OF: 6.0 km")).toBeInTheDocument();
		expect(screen.getByText("MANUAL: 5.0 km")).toBeInTheDocument();

		// Gọi Đối chiếu Strava cho VĐV 31 -> hiện hoạt động thiếu + nút gợi ý Đồng bộ lại VĐV
		await user.click(
			screen.getByRole("button", { name: "Đối chiếu Strava Trần Thanh Tùng" }),
		);
		expect(
			await screen.findByText(/Phát hiện 1\/4 hoạt động có trên Strava/i),
		).toBeInTheDocument();
		expect(screen.getByText(/#123456789 · Run · 7\.5 km/)).toBeInTheDocument();
		expect(
			screen.getByRole("button", {
				name: adminCopy.reconciliationTab.stravaCheck.resyncSuggestionCta,
			}),
		).toBeInTheDocument();

		// Gọi Đối chiếu Strava cho VĐV 32 -> hiện thông báo tạm dừng ở ngưỡng 80% hạn mức Strava
		await user.click(
			screen.getByRole("button", { name: "Đối chiếu Strava Lê Thu Thảo" }),
		);
		expect(
			await screen.findByText(
				adminCopy.reconciliationTab.stravaCheck.stoppedByQuotaZero,
			),
		).toBeInTheDocument();
		expect(stravaCheckCalls).toEqual([31, 32]);

		// Bộ lọc "Chưa giải thích" chỉ giữ lại dòng Trần Thanh Tùng
		await user.click(screen.getByRole("button", { name: /Chưa giải thích/i }));
		expect(screen.getByText("Trần Thanh Tùng")).toBeInTheDocument();
		expect(screen.queryByText("Lê Thu Thảo")).not.toBeInTheDocument();

		// WCAG 4.1.2: không có `<button>` hoặc `<a>` lồng bên trong `<tr[tabindex]>` hay `[role="button"]`
		const table = screen.getByRole("table", {
			name: adminCopy.reconciliationTab.tableAriaLabel,
		});
		expect(
			table.querySelectorAll(
				'tr[tabindex] button, tr[tabindex] a, [role="button"] button, [role="button"] a',
			),
		).toHaveLength(0);

		// Bấm trực tiếp tên VĐV hoặc nút Chi tiết đều mở RiskDrawer
		await user.click(screen.getByRole("button", { name: "Trần Thanh Tùng" }));
		expect(
			await screen.findByText(/Hồ sơ rủi ro: Trần Thanh Tùng/i),
		).toBeInTheDocument();
		await user.keyboard("{Escape}");

		await user.click(
			screen.getByRole("button", { name: "Chi tiết Trần Thanh Tùng" }),
		);
		expect(
			await screen.findByText(/Hồ sơ rủi ro: Trần Thanh Tùng/i),
		).toBeInTheDocument();
	});

	it("[BR-25] RulesFormTab exposes members and self_only leaderboard visibility options (never unauthenticated public) and saves rules_json cleanly", async () => {
		const user = userEvent.setup();
		api.me = adminUser;
		let patchedBody: Record<string, unknown> | null = null;

		server.use(
			http.get("*/api/admin/events/:id", () =>
				HttpResponse.json(makeAdminEventDetail({ id: 10 })),
			),
			http.patch("*/api/admin/events/:id", async ({ request }) => {
				patchedBody = (await request.json()) as Record<string, unknown>;
				const nextRules = structuredClone(DEFAULT_RULES);
				nextRules.leaderboard.visibility = "self_only";
				nextRules.activity_log.visibility = "off";
				return HttpResponse.json(
					makeAdminEventDetail({ id: 10, rules: nextRules }),
				);
			}),
			http.put("*/api/admin/events/:id/boards", () =>
				HttpResponse.json(makeAdminEventDetail({ id: 10 })),
			),
		);

		renderAdminApp("/admin/events/10?tab=rules");

		const lbSelect = (await screen.findByLabelText(
			adminCopy.rulesTab.leaderboardVisibilityLabel,
		)) as HTMLSelectElement;
		const optionValues = Array.from(lbSelect.options).map((o) => o.value);
		expect(optionValues).toEqual(["members", "self_only"]);

		const actSelect = screen.getByLabelText(
			adminCopy.rulesTab.activityLogVisibilityLabel,
		);
		await user.selectOptions(actSelect, "off");
		await user.selectOptions(lbSelect, "self_only");

		await user.click(
			screen.getByRole("button", {
				name: adminCopy.eventPage.saveBar.saveChangesCta,
			}),
		);

		await waitFor(() => {
			expect(patchedBody).not.toBeNull();
		});
		const savedRules = (patchedBody as { rules?: typeof DEFAULT_RULES } | null)
			?.rules;
		expect(savedRules?.leaderboard.visibility).toBe("self_only");
		expect(savedRules?.activity_log.visibility).toBe("off");
	});
});
