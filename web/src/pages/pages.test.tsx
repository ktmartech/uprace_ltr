import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { copy } from "@/copy";
import { renderApp } from "@/test/render";
import { api, member } from "@/test/server";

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

	it("shows the 'Powered by Strava' logo in the footer", async () => {
		renderApp("/");
		const footer = await screen.findByRole("contentinfo");
		const logo = within(footer).getByRole("img", {
			name: copy.common.poweredByStrava,
		});
		expect(logo.getAttribute("src")).toMatch(/api_logo_pwrdBy_strava/);
		// Dòng ghi công đứng cạnh, không thay thế logo Strava bắt buộc.
		expect(within(footer).getByText(copy.common.credit)).toBeInTheDocument();
	});

	it.each([
		["access_denied", copy.authError.access_denied],
		["scope_missing", copy.authError.scope_missing],
		["something_else", copy.authError.unknown],
	] as const)("explains ?auth_error=%s", async (code, message) => {
		renderApp(`/?auth_error=${code}`);
		expect(await screen.findByRole("alert")).toHaveTextContent(message);
	});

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

describe("Trang khác", () => {
	it("renders the privacy page with the consent data lists", async () => {
		renderApp("/privacy");
		expect(
			await screen.findByRole("heading", { name: copy.privacy.title }),
		).toBeInTheDocument();
		expect(screen.getByText(copy.privacy.revoke)).toBeInTheDocument();
	});

	it("renders a not-found page for unknown routes", async () => {
		renderApp("/khong-co");
		expect(
			await screen.findByRole("heading", { name: copy.common.notFound }),
		).toBeInTheDocument();
	});
});
