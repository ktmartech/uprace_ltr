import { DEFAULT_RULES, type Rules } from "@shared/rules";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { adminCopy } from "@/copy/admin";
import { RulesFormTab } from "./RulesFormTab";

describe("RulesFormTab speed thresholds", () => {
	it("editing the review speed never changes the hard rejection speed", () => {
		const onChange = vi.fn<(next: Rules) => void>();
		render(
			<RulesFormTab
				rules={DEFAULT_RULES}
				onChange={onChange}
				onResetDefault={() => {}}
				errors={[]}
			/>,
		);
		fireEvent.change(
			screen.getByLabelText(adminCopy.rulesTab.maxSpeedKmhLabel),
			{ target: { value: "28" } },
		);
		const next = onChange.mock.calls[0]?.[0];
		expect(next?.split_check.max_speed_kmh).toBe(28);
		expect(next?.anti_cheat.hard.max_speed_ms).toBe(
			DEFAULT_RULES.anti_cheat.hard.max_speed_ms,
		);
	});

	it("removes a stored home area, and defaults have none", () => {
		expect(DEFAULT_RULES.anti_cheat.home_area).toBeUndefined();
		const onChange = vi.fn<(next: Rules) => void>();
		render(
			<RulesFormTab
				rules={{
					...DEFAULT_RULES,
					anti_cheat: {
						...DEFAULT_RULES.anti_cheat,
						home_area: { lat: 10.78, lng: 106.7, radius_km: 80 },
					},
				}}
				onChange={onChange}
				onResetDefault={() => {}}
				errors={[]}
			/>,
		);
		fireEvent.click(
			screen.getByRole("button", { name: adminCopy.rulesTab.homeAreaRemove }),
		);
		expect(onChange.mock.calls[0]?.[0].anti_cheat.home_area).toBeNull();
	});
});
