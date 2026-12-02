import { existsSync, readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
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
import { renderApp } from "@/test/render";
import { api, member } from "@/test/server";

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
			within(desktopNav).getByRole("link", {
				name: copy.shell.desktopNav.leaderboard,
			}),
		).toBeInTheDocument();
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
			within(mobileNav).getByRole("link", {
				name: copy.shell.mobileNav.boards,
			}),
		).toBeInTheDocument();
		expect(
			within(mobileNav).getByRole("link", {
				name: copy.shell.mobileNav.mine,
			}),
		).toBeInTheDocument();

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

	it("[BR-25] renders initials in user-chip when avatar_url is null and auto-opens ConsentDialog on /events when consent_at is null", async () => {
		api.me = { ...member, display_name: "Nguyễn Tất Thủy", avatar_url: null };
		renderApp("/events");

		const dialog = await screen.findByRole("dialog");
		expect(dialog).toHaveTextContent(copy.consent.visibleHeading);
		expect(screen.getByText("NT")).toBeInTheDocument();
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
			).getByRole("link", { name: copy.shell.desktopNav.leaderboard }),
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
				name: copy.shell.desktopNav.leaderboard,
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
});
