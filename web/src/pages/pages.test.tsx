import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { describe, expect, it } from "vitest";
import { copy } from "@/copy";
import { helpCopy } from "@/copy/help";
import { meEventCopy } from "@/copy/me-event";
import { privacyCopy } from "@/copy/privacy";
import { renderApp } from "@/test/render";
import { api, member, server } from "@/test/server";

describe("Trang khách (/)", () => {
	it("shows the intro and the official Connect with Strava button linking to /auth/strava", async () => {
		renderApp("/");

		expect(
			await screen.findByRole("heading", { name: copy.home.title }),
		).toBeInTheDocument();
		const connect = screen.getByRole("link", { name: copy.home.connectLabel });
		expect(connect).toHaveAttribute("href", "/auth/strava");
		const img = within(connect).getByRole("img", {
			name: "Connect with Strava",
		});
		expect(img.getAttribute("src")).toMatch(/btn_strava_connect_with_orange/);
		expect(
			screen.getByRole("link", { name: copy.home.privacyLink }),
		).toHaveAttribute("href", "/privacy");
	});

	it("shows the 'Powered by Strava' logo and links to /help & /privacy in the footer", async () => {
		renderApp("/");
		const footer = await screen.findByRole("contentinfo");
		const logo = within(footer).getByRole("img", {
			name: copy.common.poweredByStrava,
		});
		expect(logo.getAttribute("src")).toMatch(/api_logo_pwrdBy_strava/);
		expect(
			within(footer).getByRole("link", { name: copy.nav.help }),
		).toHaveAttribute("href", "/help");
		expect(
			within(footer).getByRole("link", { name: copy.nav.privacy }),
		).toHaveAttribute("href", "/privacy");
		// Dòng ghi công đứng cạnh, không thay thế logo Strava bắt buộc.
		expect(within(footer).getByText(copy.common.credit)).toBeInTheDocument();
	});

	it.each([
		["access_denied", copy.authError.access_denied],
		["scope_missing", copy.authError.scope_missing],
		["something_else", copy.authError.unknown],
	] as const)(
		"explains ?auth_error=%s and links the error banner to /help",
		async (code, message) => {
			renderApp(`/?auth_error=${code}`);
			const alert = await screen.findByRole("alert");
			expect(alert).toHaveTextContent(message);
			expect(
				within(alert).getByRole("link", { name: copy.home.authErrorHelpLink }),
			).toHaveAttribute("href", "/help");
		},
	);

	it("shows no error banner without ?auth_error", async () => {
		renderApp("/");
		await screen.findByRole("heading", { name: copy.home.title });
		expect(screen.queryByRole("alert")).not.toBeInTheDocument();
	});

	it("is keyboard reachable: skip link first, then the Connect button", async () => {
		const user = userEvent.setup();
		renderApp("/");
		await screen.findByRole("heading", { name: copy.home.title });

		await user.tab();
		expect(
			screen.getByRole("link", { name: /Bỏ qua tới nội dung/ }),
		).toHaveFocus();
		const connect = screen.getByRole("link", { name: copy.home.connectLabel });
		for (let i = 0; i < 10 && document.activeElement !== connect; i++) {
			await user.tab();
		}
		expect(connect).toHaveFocus();
	});

	it("redirects a signed-in user to /events and user-chip navigates to /me", async () => {
		const user = userEvent.setup();
		api.me = { ...member, consent_at: 1_796_000_000 };
		const { router } = renderApp("/");
		await waitFor(() => expect(router.state.location.pathname).toBe("/events"));

		const chip = await screen.findByRole("link", { name: member.display_name });
		await user.click(chip);
		await waitFor(() => expect(router.state.location.pathname).toBe("/me"));
		expect(
			await screen.findByRole("heading", { name: member.display_name }),
		).toBeInTheDocument();
	});
});

describe("Consent sau lần đăng nhập đầu", () => {
	it("opens the consent dialog listing what others can and cannot see", async () => {
		api.me = { ...member };
		renderApp("/me");

		const dialog = await screen.findByRole("dialog");
		expect(dialog).toHaveTextContent(copy.consent.visibleHeading);
		expect(dialog).toHaveTextContent(copy.consent.neverHeading);
		expect(dialog).toHaveTextContent(/Bản đồ/);
		expect(dialog).toHaveTextContent(/Nhịp tim/);
	});

	it("POSTs consent only after the user agrees, then closes and shows the date", async () => {
		const user = userEvent.setup();
		api.me = { ...member };
		renderApp("/me");

		const dialog = await screen.findByRole("dialog");
		expect(api.calls.some((c) => c.path === "/api/me/consent")).toBe(false);

		await user.click(
			within(dialog).getByRole("button", { name: copy.consent.accept }),
		);

		await waitFor(() =>
			expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
		);
		expect(
			api.calls.filter(
				(c) => c.method === "POST" && c.path === "/api/me/consent",
			),
		).toHaveLength(1);
		expect(screen.getByText(/Đã đồng ý ngày/)).toBeInTheDocument();
	});

	it("'Để sau' closes without consenting and the user can reopen it", async () => {
		const user = userEvent.setup();
		api.me = { ...member };
		renderApp("/me");

		await user.click(
			within(await screen.findByRole("dialog")).getByRole("button", {
				name: copy.consent.later,
			}),
		);
		expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
		expect(api.calls.some((c) => c.path === "/api/me/consent")).toBe(false);
		expect(screen.getByText(copy.me.consentMissing)).toBeInTheDocument();

		await user.click(screen.getByRole("button", { name: copy.me.consentOpen }));
		expect(await screen.findByRole("dialog")).toBeInTheDocument();
	});

	it("closes with Escape (keyboard)", async () => {
		const user = userEvent.setup();
		api.me = { ...member };
		renderApp("/me");
		await screen.findByRole("dialog");
		await user.keyboard("{Escape}");
		expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
	});

	it("shows an error and stays open when saving consent fails", async () => {
		const user = userEvent.setup();
		api.me = { ...member };
		api.consentStatus = 500;
		renderApp("/me");

		const dialog = await screen.findByRole("dialog");
		await user.click(
			within(dialog).getByRole("button", { name: copy.consent.accept }),
		);
		expect(await within(dialog).findByRole("alert")).toHaveTextContent(
			copy.consent.failed,
		);
		expect(screen.getByRole("dialog")).toBeInTheDocument();
	});

	it("does not open the dialog when consent was already given", async () => {
		api.me = { ...member, consent_at: 1_796_000_000 };
		renderApp("/me");
		await screen.findByRole("heading", { name: member.display_name });
		expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
	});

	it("[BR-25] clicking '/privacy' link inside ConsentDialog closes the modal so /privacy is unobstructed, and direct /privacy visit does not ambush-open the modal", async () => {
		const user = userEvent.setup();
		api.me = { ...member, consent_at: null };
		const firstRender = renderApp("/events");

		const dialog = await screen.findByRole("dialog");
		await user.click(
			within(dialog).getByRole("link", { name: copy.consent.privacyLink }),
		);

		await waitFor(() =>
			expect(firstRender.router.state.location.pathname).toBe("/privacy"),
		);
		expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
		expect(
			await screen.findByRole("heading", { name: privacyCopy.title }),
		).toBeInTheDocument();
		firstRender.unmount();

		// Direct /privacy navigation while signed-in & unconsented keeps policy readable without modal backdrop,
		// and provides an inline CTA to open ConsentDialog and accept v3 right after reading.
		renderApp("/privacy");
		expect(
			await screen.findByRole("heading", { name: privacyCopy.title }),
		).toBeInTheDocument();
		expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

		await user.click(
			await screen.findByRole("button", {
				name: privacyCopy.pendingConsentCta,
			}),
		);
		const reopened = await screen.findByRole("dialog");
		await user.click(
			within(reopened).getByRole("button", { name: copy.consent.accept }),
		);
		await waitFor(() =>
			expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
		);
		expect(
			screen.queryByRole("button", { name: privacyCopy.pendingConsentCta }),
		).not.toBeInTheDocument();
	});
});

describe("Trang /me", () => {
	it("shows avatar, name, role, sex, scope and consent status", async () => {
		api.me = { ...member, role: "admin", consent_at: 1_796_000_000 };
		renderApp("/me");

		expect(
			await screen.findByRole("heading", { name: member.display_name }),
		).toBeInTheDocument();
		expect(
			screen.getByRole("img", { name: copy.me.avatarAlt(member.display_name) }),
		).toHaveAttribute("src", member.avatar_url);
		expect(screen.getByText(copy.me.role.admin)).toBeInTheDocument();
		expect(screen.getByText(copy.me.sex.F)).toBeInTheDocument();
		expect(screen.getByText(copy.me.scopeOk)).toBeInTheDocument();
		expect(
			screen.queryByRole("link", { name: copy.me.reconnect }),
		).not.toBeInTheDocument();
	});

	it("warns with text (not just colour) and offers reconnect when scope is missing", async () => {
		api.me = {
			...member,
			scope_ok: false,
			sex: null,
			avatar_url: null,
			consent_at: 1_796_000_000,
		};
		renderApp("/me");

		expect(await screen.findByText(copy.me.scopeMissing)).toBeInTheDocument();
		expect(screen.getByText(copy.me.sex.unknown)).toBeInTheDocument();
		expect(
			screen.getByRole("link", { name: copy.me.reconnect }),
		).toHaveAttribute("href", "/auth/strava");
		expect(
			screen.getByRole("link", { name: copy.me.scopeHelpLink }),
		).toHaveAttribute("href", "/help");
		// Không có ảnh đại diện trong nội dung chính (logo Strava ở footer không tính).
		expect(within(screen.getByRole("main")).queryByRole("img")).toBeNull();
	});

	it("logs out via POST /auth/logout and returns to the guest page", async () => {
		const user = userEvent.setup();
		api.me = { ...member, consent_at: 1_796_000_000 };
		const { router } = renderApp("/me");

		await user.click(
			await screen.findByRole("button", { name: copy.me.logout }),
		);

		await waitFor(() => expect(router.state.location.pathname).toBe("/"));
		expect(
			await screen.findByRole("link", { name: copy.home.connectLabel }),
		).toBeInTheDocument();
		expect(
			api.calls.filter((c) => c.method === "POST" && c.path === "/auth/logout"),
		).toHaveLength(1);
	});

	it("sends guests back to /", async () => {
		const { router } = renderApp("/me");
		await waitFor(() => expect(router.state.location.pathname).toBe("/"));
	});
});

describe("Trang /privacy & /help (T5.4)", () => {
	it("[BR-16] [BR-25] [BR-27] renders the official Privacy Policy page with all 7 sections, 14-day backup retention, BTC immutable audit disclosure, anonymized 'VĐV đã rời', and zero internal tech/table leaks", async () => {
		renderApp("/privacy");

		const article = await screen.findByRole("article", {
			name: privacyCopy.title,
		});
		expect(article).toBeInTheDocument();
		expect(
			within(article).getByRole("navigation", { name: privacyCopy.tocLabel }),
		).toBeInTheDocument();

		for (const sec of Object.values(privacyCopy.sections)) {
			expect(
				within(article).getByRole("heading", { name: sec.heading }),
			).toBeInTheDocument();
		}

		expect(article).toHaveTextContent(/không bán dữ liệu/i);
		expect(article).toHaveTextContent(/AI\/ML/);
		expect(article).toHaveTextContent(/chế độ chỉ xem cá nhân/i);
		expect(article).toHaveTextContent(/tắt nhật ký chung/i);
		expect(article).toHaveTextContent(/Only Me/);
		expect(article).toHaveTextContent(/nhật ký kiểm tra bất biến/i);
		expect(article).toHaveTextContent(/14 ngày/);
		expect(article).toHaveTextContent(/Strava API Policy §7\.4/);
		expect(article).toHaveTextContent(/VĐV đã rời/);
		expect(screen.getByText(privacyCopy.revoke)).toBeInTheDocument();

		// Tuân thủ quy ước ef7a236: không lộ tên bảng/cột nội bộ, mã BR hay hạ tầng kỹ thuật ra giao diện người dùng
		expect(article.textContent).not.toMatch(
			/Cloudflare|\bD1\b|Durable Objects|audit_logs|view_private_activity|INSERT-only|PBKDF2|BR-\d+|leaderboard\.visibility|activity_log\.visibility/i,
		);

		expect(
			within(article).getByRole("link", {
				name: privacyCopy.sections.contact.helpCta,
			}),
		).toHaveAttribute("href", "/help");
		expect(
			within(article).getByRole("link", {
				name: privacyCopy.sections.contact.profileCta,
			}),
		).toHaveAttribute("href", "/me");
	});

	it("[BR-16] [BR-20] [BR-26] [BR-27] renders lazy /help with Strava connection, searchable/grouped Vietnamese reason codes (zero points leaked), 7-day resync, independent appeals, Only Me privacy, and account deletion", async () => {
		const user = userEvent.setup();
		renderApp("/help");

		const article = await screen.findByRole("article", {
			name: helpCopy.title,
		});
		expect(article).toHaveTextContent("Xem dữ liệu về các hoạt động của bạn");
		expect(article).toHaveTextContent("Đồng bộ lại 7 ngày");
		expect(article).toHaveTextContent("10 phút");
		expect(article).toHaveTextContent("Km được tính");
		expect(article).toHaveTextContent("Quản trị viên thứ hai");
		expect(article).toHaveTextContent("Only Me");
		expect(article).toHaveTextContent("Hoạt động riêng tư");
		expect(article).toHaveTextContent("Thu hồi quyền truy cập");

		// Tuân thủ quy ước ef7a236: không lộ mã BR nội bộ, tên bảng hay mã lỗi HTTP thô trong văn bản hướng dẫn
		expect(article.textContent).not.toMatch(
			/Cloudflare|\bD1\b|audit_logs|view_private_activity|BR-\d+|RESYNC_TOO_SOON|scope_missing|access_denied|activity:read_all/i,
		);

		// Bảng mã lý do đầy đủ, phân nhóm rõ ràng và có aria-label ngữ nghĩa trên từng bảng
		expect(
			within(article).getByRole("table", {
				name: helpCopy.reasons.groups.reject.title,
			}),
		).toBeInTheDocument();
		for (const code of [
			"MANUAL",
			"PACE_TOO_SLOW",
			"LATE_SYNC",
			"DUPLICATE_OF",
			"DAILY_CAP",
			"SPLIT_TOO_FAST",
		]) {
			expect(within(article).getByText(code)).toBeInTheDocument();
		}

		// Kiểm tra bảo mật rule 07: KHÔNG lộ trường/cột điểm rủi ro (risk_score / points) trên trang /help
		const reasonsSection = article.querySelector("#muc-ma-ly-do");
		expect(reasonsSection).not.toBeNull();
		expect(reasonsSection?.textContent).not.toMatch(/risk_score|points/i);

		// Lọc theo nhóm "Chờ duyệt" -> ẩn MANUAL, giữ SPLIT_TOO_FAST
		await user.click(
			within(article).getByRole("radio", {
				name: new RegExp(helpCopy.reasons.filters.review),
			}),
		);
		expect(within(article).queryByText("MANUAL")).not.toBeInTheDocument();
		expect(within(article).getByText("SPLIT_TOO_FAST")).toBeInTheDocument();

		// Lọc lại "Tất cả mã" và tìm kiếm theo từ khoá "DAILY_CAP"
		await user.click(
			within(article).getByRole("radio", {
				name: new RegExp(helpCopy.reasons.filters.all),
			}),
		);
		const searchInput = within(article).getByRole("searchbox", {
			name: helpCopy.reasons.searchAriaLabel,
		});
		await user.type(searchInput, "DAILY_CAP");
		expect(within(article).getByText("DAILY_CAP")).toBeInTheDocument();
		expect(within(article).queryByText("MANUAL")).not.toBeInTheDocument();

		// Tìm từ khoá không tồn tại -> hiển thị trạng thái rỗng và nút xoá tìm kiếm
		await user.clear(searchInput);
		await user.type(searchInput, "MA_KHONG_TON_TAI_XYZ");
		expect(
			within(article).getByText(helpCopy.reasons.emptySearch),
		).toBeInTheDocument();
		await user.click(
			within(article).getByRole("button", {
				name: helpCopy.reasons.clearSearch,
			}),
		);
		expect(within(article).getByText("MANUAL")).toBeInTheDocument();
	});

	it("[BR-19] links blocked banner, backfill failure banner, and resync error banner to /help", async () => {
		const user = userEvent.setup();
		api.me = {
			...member,
			consent_at: 1_796_000_000,
			blocks: [
				{
					id: 9,
					scope: "event",
					event_slug: "uprace-clb",
					event_name: "Giải Chạy Nội Bộ CLB",
					reason_public: "Đang đối chiếu thiết bị",
					expires_at: null,
					appeal_status: null,
				},
			],
		};

		server.use(
			http.get("*/api/events/:slug/me", () =>
				HttpResponse.json({
					joined: true,
					team_id: 42,
					team_name: "Đội Tiên Phong",
					points_km: 12,
					total_km: 12,
					strava_km: 12,
					valid_days: 2,
					valid_activities: 2,
					review_activities: 0,
					target_km: 60,
					target_days: 12,
					km_basis: "total_km",
					rank: null,
					finished: false,
					blocked: {
						reason_public: "Đang đối chiếu thiết bị",
						expires_at: null,
					},
					backfill_status: "failed",
					daily: [],
				}),
			),
			http.post("*/api/me/resync", () =>
				HttpResponse.json(
					{
						error: {
							code: "RESYNC_TOO_SOON",
							message: "Wait before syncing again",
						},
					},
					{ status: 429 },
				),
			),
		);

		renderApp("/events/uprace-clb/me");

		expect(
			await screen.findByText(meEventCopy.progress.backfillFailed),
		).toBeInTheDocument();
		expect(
			screen.getByRole("link", { name: meEventCopy.progress.backfillHelpLink }),
		).toHaveAttribute("href", "/help");
		expect(
			screen.getByRole("link", { name: meEventCopy.blocked.helpLink }),
		).toHaveAttribute("href", "/help");

		await user.click(
			screen.getByRole("button", { name: meEventCopy.resync.cta }),
		);
		expect(
			await screen.findByText(meEventCopy.resync.rateLimitMessage),
		).toBeInTheDocument();
		expect(
			screen.getByRole("link", { name: meEventCopy.resync.helpLink }),
		).toHaveAttribute("href", "/help");
	});

	it("renders a not-found page for unknown routes", async () => {
		renderApp("/khong-co");
		expect(
			await screen.findByRole("heading", { name: copy.common.notFound }),
		).toBeInTheDocument();
	});
});
