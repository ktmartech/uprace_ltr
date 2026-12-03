import { existsSync, readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { EventsListResponse } from "@shared/events";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
	fireEvent,
	render,
	screen,
	waitFor,
	within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { useState } from "react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { describe, expect, it } from "vitest";
import { getInitials, Layout } from "@/components/Layout";
import { useLiveStatus } from "@/components/LiveStatusContext";
import { Badge, StatusPill } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { SegmentedControl } from "@/components/ui/segmented-control";
import {
	Tabs,
	TabsContent,
	TabsCount,
	TabsList,
	TabsTrigger,
} from "@/components/ui/tabs";
import { copy } from "@/copy";
import { eventsCopy } from "@/copy/events";
import { meEventCopy } from "@/copy/me-event";
import { renderApp } from "@/test/render";
import { api, member, server } from "@/test/server";

function StatusHarness() {
	const { setStatus } = useLiveStatus();
	return (
		<div>
			<button type="button" onClick={() => setStatus("ws")}>
				set-ws
			</button>
			<button type="button" onClick={() => setStatus("polling")}>
				set-poll
			</button>
			<button type="button" onClick={() => setStatus("idle")}>
				set-idle
			</button>
		</div>
	);
}

function DemoControls() {
	const [mode, setMode] = useState<"individual" | "team" | "daily">(
		"individual",
	);
	return (
		<div>
			<SegmentedControl
				ariaLabel="Chế độ BXH"
				value={mode}
				onValueChange={setMode}
				options={[
					{ value: "individual", label: "Cá nhân", count: 24 },
					{ value: "team", label: "Đồng đội", count: 4 },
					{ value: "daily", label: "Theo ngày" },
				]}
			/>
			<Tabs defaultValue="overview">
				<TabsList aria-label="Chi tiết giải">
					<TabsTrigger value="overview">
						Tổng quan <TabsCount>3</TabsCount>
					</TabsTrigger>
					<TabsTrigger value="board">Bảng thi đấu</TabsTrigger>
				</TabsList>
				<TabsContent value="overview">Nội dung tổng quan</TabsContent>
				<TabsContent value="board">Nội dung BXH</TabsContent>
			</Tabs>
		</div>
	);
}

describe("Application Shell (T3.11b)", () => {
	it("[BR-25] renders Sprint 3 desktop & mobile navigation items and omits Sprint 4 / sim-bar items (docs/19 §8.14)", async () => {
		api.me = { ...member, consent_at: 1_796_000_000 };
		renderApp("/events");

		expect(
			await screen.findByRole("heading", {
				name: eventsCopy.list.noEventsTitle,
			}),
		).toBeInTheDocument();

		const desktopNav = screen.getByRole("navigation", {
			name: copy.shell.desktopNavLabel,
		});
		expect(
			within(desktopNav).getByRole("link", {
				name: copy.shell.desktopNav.events,
			}),
		).toHaveAttribute("href", "/events");
		expect(
			within(desktopNav).queryByRole("link", {
				name: /Bảng xếp hạng/i,
			}),
		).not.toBeInTheDocument();
		expect(
			within(desktopNav).getByRole("link", {
				name: copy.shell.desktopNav.myProgress,
			}),
		).toBeInTheDocument();

		const mobileNav = screen.getByRole("navigation", {
			name: copy.shell.mobileNavLabel,
		});
		expect(
			within(mobileNav).getByRole("link", {
				name: copy.shell.mobileNav.events,
			}),
		).toBeInTheDocument();
		expect(
			within(mobileNav).queryByRole("link", {
				name: /Bảng đấu/i,
			}),
		).not.toBeInTheDocument();
		expect(
			within(mobileNav).getByRole("link", {
				name: copy.shell.mobileNav.mine,
			}),
		).toBeInTheDocument();

		// Sprint 4/5: chân trang có đủ liên kết Hướng dẫn & FAQ (/help) cạnh Quyền riêng tư (/privacy).
		const footer = screen.getByRole("contentinfo");
		expect(
			within(footer).getByRole("link", { name: copy.nav.help }),
		).toHaveAttribute("href", "/help");
		expect(
			within(footer).getByRole("link", { name: copy.nav.privacy }),
		).toHaveAttribute("href", "/privacy");

		// Sprint 4: hiển thị Nhật ký hoạt động cho thành viên, nhưng ẩn Quản lý sự kiện (chỉ admin), thanh demo mockup và thông tin hạ tầng nội bộ.
		expect(
			within(desktopNav).getByRole("link", {
				name: copy.shell.desktopNav.activityLog,
			}),
		).toHaveAttribute("href", "/activities");
		expect(
			within(mobileNav).getByRole("link", {
				name: copy.shell.mobileNav.activities,
			}),
		).toBeInTheDocument();
		expect(screen.queryByText(/Quản lý sự kiện/)).not.toBeInTheDocument();
		expect(screen.queryByText(/Vai trò kiểm thử/)).not.toBeInTheDocument();
		expect(screen.queryByText(/Mô phỏng Webhook/)).not.toBeInTheDocument();
		expect(
			screen.queryByText(
				/Cloudflare|Durable Objects|D1|LIVE · WS|Club Edition/,
			),
		).not.toBeInTheDocument();
		expect(document.querySelector(".sim-bar")).toBeNull();
	});

	it("[BR-25] renders User icon fallback in user-chip when avatar_url is null or fails to load, and auto-opens ConsentDialog when consent_at is null", async () => {
		api.me = { ...member, display_name: "Nguyễn Tất Thủy", avatar_url: null };
		const nullAvatarView = renderApp("/events");

		const dialog = await screen.findByRole("dialog");
		expect(dialog).toHaveTextContent(copy.consent.visibleHeading);
		const fallback = screen.getByTestId("avatar-user-fallback");
		expect(fallback.querySelector("svg")).not.toBeNull();
		nullAvatarView.unmount();

		// Khi avatar_url lỗi tải (onError), tự chuyển sang icon User thay vì hiện ảnh vỡ
		api.me = {
			...member,
			consent_at: 1_796_000_000,
			avatar_url: "https://broken.example.com/missing.jpg",
		};
		const brokenView = renderApp("/me");
		const avatarImg = await screen.findByRole("img", {
			name: copy.me.avatarAlt(member.display_name),
		});
		fireEvent.error(avatarImg);
		expect(
			screen.queryByRole("img", {
				name: copy.me.avatarAlt(member.display_name),
			}),
		).toBeNull();
		const meFallback = within(screen.getByRole("main")).getByTestId(
			"avatar-user-fallback",
		);
		expect(meFallback.querySelector("svg")).not.toBeNull();
		brokenView.unmount();
	});

	it("handles getInitials edge cases (single word, Vietnamese diacritics, empty/whitespace fallback)", () => {
		expect(getInitials("Lan")).toBe("LA");
		expect(getInitials("Đức")).toBe("ĐỨ");
		expect(getInitials("   ")).toBe("UR");
		expect(getInitials("Nguyễn Tất Thủy")).toBe("NT");
	});

	it("switches active nav item via ?tab=overview|board|me|my-log and handles guest topbar states", async () => {
		api.me = { ...member, consent_at: 1_796_000_000 };
		const boardTab = renderApp("/events/uprace-clb?tab=board");
		expect(
			await screen.findByRole("heading", {
				name: "Giải Chạy Nội Bộ CLB",
			}),
		).toBeInTheDocument();
		expect(
			within(
				screen.getByRole("navigation", { name: copy.shell.desktopNavLabel }),
			).getByRole("link", { name: copy.shell.desktopNav.events }),
		).toHaveAttribute("aria-current", "page");
		boardTab.unmount();

		const myLogTab = renderApp("/events/uprace-clb?tab=my-log");
		expect(
			await screen.findByRole("heading", {
				name: "Giải Chạy Nội Bộ CLB",
			}),
		).toBeInTheDocument();
		expect(
			within(
				screen.getByRole("navigation", { name: copy.shell.desktopNavLabel }),
			).getByRole("link", { name: copy.shell.desktopNav.myProgress }),
		).toHaveAttribute("aria-current", "page");
		myLogTab.unmount();

		// Guest state: header renders Connect with Strava CTA and hides LiveIndicator & user-chip
		api.me = null;
		const qc = new QueryClient({
			defaultOptions: { queries: { retry: false } },
		});
		const guestRouter = createMemoryRouter(
			[
				{
					element: <Layout initialLiveStatus="ws" />,
					children: [{ path: "/", element: <div>guest-home</div> }],
				},
			],
			{ initialEntries: ["/"] },
		);
		render(
			<QueryClientProvider client={qc}>
				<RouterProvider router={guestRouter} />
			</QueryClientProvider>,
		);
		await waitFor(() => {
			expect(
				within(screen.getByRole("banner")).getByRole("link", {
					name: /Connect with Strava/i,
				}),
			).toHaveAttribute("href", "/auth/strava");
		});
		expect(screen.queryByText(copy.shell.live.liveWs)).not.toBeInTheDocument();
	});

	it("wires contextual event routes (/events/:slug/leaderboard, /events/:slug/me, /events/:slug/join, /events/:slug/teams/:id)", async () => {
		api.me = { ...member, consent_at: 1_796_000_000 };
		const { unmount } = renderApp("/events/uprace-clb/leaderboard");
		expect(
			await screen.findByRole("heading", {
				name: "Giải Chạy Nội Bộ CLB",
			}),
		).toBeInTheDocument();

		const desktopNav = screen.getByRole("navigation", {
			name: copy.shell.desktopNavLabel,
		});
		expect(
			within(desktopNav).getByRole("link", {
				name: copy.shell.desktopNav.events,
			}),
		).toHaveAttribute("aria-current", "page");
		expect(
			within(desktopNav).getByRole("link", {
				name: copy.shell.desktopNav.myProgress,
			}),
		).toHaveAttribute("href", "/events/uprace-clb/me");
		unmount();

		const joinView = renderApp("/events/uprace-clb/join");
		expect(
			await screen.findByRole("heading", { name: eventsCopy.join.sec1Title }),
		).toBeInTheDocument();
		joinView.unmount();

		renderApp("/events/uprace-clb/teams/42");
		expect(
			await screen.findByRole("heading", {
				name: "Đội Tiên Phong",
			}),
		).toBeInTheDocument();
	});

	it("keeps /me separate from myProgress nav state and resolves default active event slug when outside /events/:slug", async () => {
		api.me = { ...member, role: "admin", consent_at: 1_796_000_000 };

		// 1. Khi chưa tham gia sự kiện nào: /me không làm sáng tab Tiến độ của tôi và trỏ tới /my-progress (hiển thị hướng dẫn tham gia giải rõ ràng)
		const emptyProfile = renderApp("/me");
		expect(
			await screen.findByRole("heading", { name: member.display_name }),
		).toBeInTheDocument();

		const emptyDesktopNav = screen.getByRole("navigation", {
			name: copy.shell.desktopNavLabel,
		});
		const myProgressEmptyLink = within(emptyDesktopNav).getByRole("link", {
			name: copy.shell.desktopNav.myProgress,
		});
		expect(myProgressEmptyLink).not.toHaveAttribute("aria-current");
		expect(myProgressEmptyLink).toHaveAttribute("href", "/my-progress");
		expect(
			within(screen.getByRole("banner")).getByRole("link", {
				name: member.display_name,
			}),
		).toHaveAttribute("aria-current", "page");
		emptyProfile.unmount();

		const noJoinedPage = renderApp("/my-progress");
		expect(
			await screen.findByRole("heading", {
				name: meEventCopy.page.noJoinedHeading,
			}),
		).toBeInTheDocument();
		noJoinedPage.unmount();

		// 2. Khi CLB có nhiều giải: Tiến độ của tôi ưu tiên giải đã tham gia & cho phép chuyển giải nhanh
		server.use(
			http.get("*/api/events", () => {
				const body: EventsListResponse = {
					events: [
						{
							slug: "giai-chua-tham-gia",
							name: "Giải Chưa Tham Gia",
							category: "challenge",
							status: "running",
							start_at: 1_795_000_000,
							end_at: 1_797_000_000,
							registration_open_at: 1_794_500_000,
							grace_hours: 72,
							timezone: "Asia/Ho_Chi_Minh",
							has_teams: false,
							team_lock_at: null,
							participant_count: 5,
							joined: false,
							my_team_id: null,
						},
						{
							slug: "giai-dang-chay",
							name: "Giải Đang Chạy",
							category: "challenge",
							status: "running",
							start_at: 1_795_000_000,
							end_at: 1_797_000_000,
							registration_open_at: 1_794_500_000,
							grace_hours: 72,
							timezone: "Asia/Ho_Chi_Minh",
							has_teams: false,
							team_lock_at: null,
							participant_count: 10,
							joined: true,
							my_team_id: null,
						},
					],
				};
				return HttpResponse.json(body);
			}),
		);

		const adminView = renderApp("/admin/events");
		await waitFor(() => {
			const nav = screen.getByRole("navigation", {
				name: copy.shell.desktopNavLabel,
			});
			expect(
				within(nav).getByRole("link", {
					name: copy.shell.desktopNav.myProgress,
				}),
			).toHaveAttribute("href", "/events/giai-dang-chay/me");
			expect(
				within(nav).getByRole("link", {
					name: copy.shell.desktopNav.activityLog,
				}),
			).toHaveAttribute("href", "/activities?event=giai-dang-chay");
		});
		adminView.unmount();

		// 3. Khi đang ở /activities?event=<slug>: giữ nguyên ngữ cảnh <slug> cho menu
		const logView = renderApp("/activities?event=giai-chua-tham-gia");
		const logNav = await screen.findByRole("navigation", {
			name: copy.shell.desktopNavLabel,
		});
		expect(
			within(logNav).getByRole("link", {
				name: copy.shell.desktopNav.myProgress,
			}),
		).toHaveAttribute("href", "/events/giai-chua-tham-gia/me");
		logView.unmount();
	});
});

describe("LiveStatusContext indicator", () => {
	function renderShellWithHarness(
		initialLiveStatus: "idle" | "ws" | "polling" = "idle",
	) {
		const queryClient = new QueryClient({
			defaultOptions: { queries: { retry: false } },
		});
		const router = createMemoryRouter(
			[
				{
					element: <Layout initialLiveStatus={initialLiveStatus} />,
					children: [{ path: "/events", element: <StatusHarness /> }],
				},
			],
			{ initialEntries: ["/events"] },
		);
		return render(
			<QueryClientProvider client={queryClient}>
				<RouterProvider router={router} />
			</QueryClientProvider>,
		);
	}

	it("switches between idle, 'Trực tiếp', and 'Cập nhật 30 s'", async () => {
		const user = userEvent.setup();
		api.me = { ...member, consent_at: 1_796_000_000 };
		renderShellWithHarness("ws");

		expect(await screen.findByText(copy.shell.live.liveWs)).toBeInTheDocument();
		expect(
			screen.queryByText(copy.shell.live.livePolling),
		).not.toBeInTheDocument();

		await user.click(screen.getByRole("button", { name: "set-poll" }));
		expect(screen.getByText(copy.shell.live.livePolling)).toBeInTheDocument();
		expect(screen.queryByText(copy.shell.live.liveWs)).not.toBeInTheDocument();

		await user.click(screen.getByRole("button", { name: "set-idle" }));
		await waitFor(() => {
			expect(
				screen.queryByText(copy.shell.live.livePolling),
			).not.toBeInTheDocument();
			expect(
				screen.queryByText(copy.shell.live.liveWs),
			).not.toBeInTheDocument();
		});
	});
});

describe("UI Primitives (T3.11a)", () => {
	it("[BR-19] renders Badge variants and StatusPill with non-color icon indicator (WCAG 1.4.1)", () => {
		const { container } = render(
			<div>
				<Badge variant="ok">Hợp lệ</Badge>
				<Badge variant="warn">Chờ duyệt</Badge>
				<Badge variant="danger">Bị loại</Badge>
				<Badge variant="blue">Đội của tôi</Badge>
				<Badge variant="neutral">Tạm dừng</Badge>
				<StatusPill status="blocked">Đã bị chặn</StatusPill>
				<Button variant="danger" size="sm">
					Xoá
				</Button>
				<Button variant="subtle" size="lg">
					Chi tiết
				</Button>
			</div>,
		);
		const pill = screen.getByText("Đã bị chặn").closest("span");
		expect(pill?.parentElement?.querySelector("svg")).not.toBeNull();
		expect(container.querySelectorAll("button")).toHaveLength(2);
	});

	it("supports arrow-key navigation in SegmentedControl and tab switching in underline Tabs", async () => {
		const user = userEvent.setup();
		render(<DemoControls />);

		const individualRadio = screen.getByRole("radio", { name: /Cá nhân/ });
		expect(individualRadio).toBeChecked();
		individualRadio.focus();
		await user.keyboard("{ArrowRight}");

		expect(screen.getByRole("radio", { name: /Đồng đội/ })).toBeChecked();

		expect(screen.getByText("Nội dung tổng quan")).toBeInTheDocument();
		await user.click(screen.getByRole("tab", { name: "Bảng thi đấu" }));
		expect(screen.getByText("Nội dung BXH")).toBeInTheDocument();

		// Khi dải tab tràn ngang trên màn hình hẹp, tự hiện nút cuộn phải để không che mất tab cuối
		const tabList = screen.getByRole("tablist", { name: "Chi tiết giải" });
		Object.defineProperty(tabList, "clientWidth", {
			configurable: true,
			value: 300,
		});
		Object.defineProperty(tabList, "scrollWidth", {
			configurable: true,
			value: 620,
		});
		fireEvent.scroll(tabList);
		expect(screen.getByTestId("tabs-scroll-right")).toBeInTheDocument();
	});

	it("contains zero hardcoded hex or rgb/rgba colors across web/src/**/*.{ts,tsx} (rule 11)", () => {
		const rootCandidate = resolve(process.cwd(), "web/src");
		const srcDir = existsSync(rootCandidate)
			? rootCandidate
			: resolve(process.cwd(), "src");
		const entries = readdirSync(srcDir, { recursive: true }).map((entry) =>
			String(entry),
		);
		const colorPattern = new RegExp(
			`(?:${"#"}[0-9a-fA-F]{3,8}\\b|\\brgba?\\s*\\()`,
		);
		const offenders: string[] = [];

		for (const rel of entries) {
			if (!rel.endsWith(".ts") && !rel.endsWith(".tsx")) continue;
			const content = readFileSync(resolve(srcDir, rel), "utf8");
			if (colorPattern.test(content)) {
				offenders.push(rel);
			}
		}

		expect(offenders).toEqual([]);
	});

	it("keeps eager web/src/copy.ts free of lazy-route copy imports and forbids @shared/index barrel imports in web/src (bundle hygiene)", () => {
		const rootCandidate = resolve(process.cwd(), "web/src");
		const srcDir = existsSync(rootCandidate)
			? rootCandidate
			: resolve(process.cwd(), "src");

		const eagerCopyContent = readFileSync(resolve(srcDir, "copy.ts"), "utf8");
		expect(eagerCopyContent).not.toMatch(
			/from\s+["']@\/copy\/(?:privacy|help|events|leaderboard|me-event|activities|admin)["']/,
		);

		const entries = readdirSync(srcDir, { recursive: true }).map((entry) =>
			String(entry),
		);
		const barrelImporters: string[] = [];
		for (const rel of entries) {
			if (!rel.endsWith(".ts") && !rel.endsWith(".tsx")) continue;
			const content = readFileSync(resolve(srcDir, rel), "utf8");
			if (/from\s+["']@shared(?:\/index)?["']/.test(content)) {
				barrelImporters.push(rel);
			}
		}
		expect(barrelImporters).toEqual([]);
	});
});
