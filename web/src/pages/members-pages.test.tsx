import type { EventPreview } from "@shared/members";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import type { ReactNode } from "react";
import { MemoryRouter } from "react-router";
import { describe, expect, it } from "vitest";
import { MembersTab } from "@/components/admin/MembersTab";
import { GuestEventPreview } from "@/components/events/GuestEventPreview";
import { ShareEventDialog } from "@/components/events/ShareEventDialog";
import { membersCopy } from "@/copy/members";
import { AdminUsersPage } from "@/pages/admin/AdminUsersPage";
import { api, member, server } from "@/test/server";

function renderAt(node: ReactNode, path = "/") {
	const client = new QueryClient({
		defaultOptions: { queries: { retry: false } },
	});
	return render(
		<QueryClientProvider client={client}>
			<MemoryRouter initialEntries={[path]}>{node}</MemoryRouter>
		</QueryClientProvider>,
	);
}

const preview: EventPreview = {
	slug: "giai-thu",
	name: "Giải Thử",
	description: null,
	category: "challenge",
	status: "running",
	start_at: 1_796_058_000,
	end_at: 1_798_736_399,
	timezone: "Asia/Ho_Chi_Minh",
	has_teams: false,
	team_names: [],
	sports: ["Run"],
	participant_count: 7,
};

describe("mời qua link/QR & thành viên (docs/24)", () => {
	it("[BR-37] guest preview shows event metadata and returns to the page after login", async () => {
		server.use(
			http.get("*/api/public/events/giai-thu/preview", () =>
				HttpResponse.json(preview),
			),
		);
		renderAt(
			<GuestEventPreview slug="giai-thu" fallback={null} />,
			"/events/giai-thu/join",
		);
		expect(
			await screen.findByRole("heading", { name: "Giải Thử" }),
		).toBeInTheDocument();
		expect(
			screen.getByText(membersCopy.preview.participants(7)),
		).toBeInTheDocument();
		expect(screen.getByRole("link")).toHaveAttribute(
			"href",
			"/auth/strava?next=%2Fevents%2Fgiai-thu%2Fjoin",
		);
	});

	it("share dialog shows the join link and a data-URL QR code", async () => {
		renderAt(<ShareEventDialog slug="giai-thu" eventName="Giải Thử" />);
		await userEvent.click(
			screen.getByRole("button", { name: membersCopy.share.cta }),
		);
		expect(
			screen.getByLabelText(membersCopy.share.linkLabel),
		).toHaveDisplayValue(`${window.location.origin}/events/giai-thu/join`);
		expect(
			screen.getByRole("img", { name: membersCopy.share.qrAlt("Giải Thử") }),
		).toHaveAttribute("src", expect.stringMatching(/^data:image\/svg\+xml/));
	});

	it("[BR-29] members tab requires a reason before removing an athlete", async () => {
		server.use(
			http.get("*/api/admin/events/5/participants", () =>
				HttpResponse.json({
					items: [
						{
							user_id: 9,
							display_name: "Lan",
							avatar_url: null,
							sex: "F",
							team_id: null,
							team_name: null,
							joined_at: 1_796_100_000,
							points_km: 12.5,
							valid_days: 2,
							finished: false,
							status: "normal",
							override_count: 0,
							blocks: [],
						},
					],
					next_cursor: null,
					total: 1,
					teams: [],
				}),
			),
		);
		renderAt(<MembersTab eventId={5} timezone="Asia/Ho_Chi_Minh" />);
		await userEvent.click(
			await screen.findByRole("button", { name: membersCopy.members.remove }),
		);
		await userEvent.click(
			screen.getByRole("button", { name: membersCopy.members.removeConfirm }),
		);
		expect(screen.getByRole("alert")).toBeInTheDocument();
		expect(api.calls.some((c) => c.method === "PUT")).toBe(false);
	});

	it("[BR-18] members tab offers unblock for a blocked athlete", async () => {
		server.use(
			http.get("*/api/admin/events/5/participants", () =>
				HttpResponse.json({
					items: [
						{
							user_id: 9,
							display_name: "Lan",
							avatar_url: null,
							sex: "F",
							team_id: null,
							team_name: null,
							joined_at: 1_796_100_000,
							points_km: 0,
							valid_days: 0,
							finished: false,
							status: "blocked",
							override_count: 0,
							blocks: [
								{
									id: 3,
									event_id: null,
									event_name: null,
									reason_public: "Vi phạm thể lệ",
									expires_at: null,
									liftable: true,
								},
							],
						},
					],
					next_cursor: null,
					total: 1,
					teams: [],
				}),
			),
		);
		renderAt(<MembersTab eventId={5} timezone="Asia/Ho_Chi_Minh" />);
		await userEvent.click(
			await screen.findByRole("button", {
				name: membersCopy.members.unblockGlobal,
			}),
		);
		expect(screen.getByRole("dialog")).toHaveTextContent("Vi phạm thể lệ");
		expect(
			screen.queryByRole("button", { name: membersCopy.members.block }),
		).not.toBeInTheDocument();
	});

	it("[BR-18][BR-38] users page offers global block; non-owners see no role controls", async () => {
		api.me = { ...member, role: "admin" };
		server.use(
			http.get("*/api/admin/users", () =>
				HttpResponse.json({
					viewer_is_owner: false,
					total: 1,
					next_offset: null,
					items: [
						{
							user_id: 2,
							display_name: "Người Dùng Khác",
							avatar_url: null,
							sex: null,
							role: "member",
							is_owner: false,
							status: "normal",
							joined_at: 1_796_100_000,
							event_count: 0,
							blocks: [],
						},
					],
				}),
			),
		);
		renderAt(<AdminUsersPage />);
		expect(await screen.findByText("Người Dùng Khác")).toBeInTheDocument();
		expect(
			screen.queryByRole("button", { name: membersCopy.users.grant }),
		).not.toBeInTheDocument();
		await userEvent.click(
			screen.getByRole("button", { name: membersCopy.users.block }),
		);
		expect(screen.getByRole("dialog")).toBeInTheDocument();
	});
});
