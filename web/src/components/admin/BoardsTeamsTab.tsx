import { boardsPutSchema } from "@shared/admin";
import { CircleAlert, MinusCircle, Plus, Users } from "lucide-react";
import { useId } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { adminCopy } from "@/copy/admin";
import type {
	BoardFormat,
	BoardSexFilter,
	BoardsPutRequest,
	TeamInput,
} from "@/lib/admin-api";
import { cn } from "@/lib/utils";

export interface EditableBoardItem {
	key: string;
	slug?: string;
	name: string;
	format: BoardFormat;
	sex_filter: BoardSexFilter;
	goal_km: string;
	goal_days: string;
	participant_count?: number;
}

export interface EditableTeamItem {
	key: string;
	id?: number;
	name: string;
	captain_user_id: string;
	captain_display_name?: string | null;
	member_count?: number;
}

export interface BoardsDraftState {
	boards: EditableBoardItem[];
	teams: EditableTeamItem[];
}

export interface BoardsValidationResult {
	valid: boolean;
	payload: BoardsPutRequest | null;
	errors: string[];
	boardFieldErrors: Record<string, string>;
	teamFieldErrors: Record<string, string>;
}

let nextKeySeq = 1;
export function createDraftKey(prefix: string): string {
	nextKeySeq += 1;
	return `${prefix}-${nextKeySeq}`;
}

export function createDefaultBoardsDraft(): BoardsDraftState {
	return {
		boards: [
			{
				key: "bd-default",
				slug: "bang-chung",
				name: "Bảng chung toàn CLB",
				format: "open",
				sex_filter: "all",
				goal_km: "",
				goal_days: "",
			},
		],
		teams: [],
	};
}

export function isDefaultSingleOpenBoard(draft: BoardsDraftState): boolean {
	if (draft.teams.length > 0 || draft.boards.length !== 1) {
		return false;
	}
	const only = draft.boards[0];
	if (!only) return true;
	return (
		only.name.trim() === "Bảng chung toàn CLB" &&
		only.format === "open" &&
		only.sex_filter === "all" &&
		only.goal_km.trim() === "" &&
		only.goal_days.trim() === ""
	);
}

export function validateAndBuildBoardsPayload(
	draft: BoardsDraftState,
): BoardsValidationResult {
	const errors: string[] = [];
	const boardFieldErrors: Record<string, string> = {};
	const teamFieldErrors: Record<string, string> = {};

	if (draft.boards.length === 0) {
		errors.push(adminCopy.boardsTab.validation.minOneBoard);
	}

	const seenBoardNames = new Set<string>();
	let hasTeamBoard = false;

	const mappedBoards = draft.boards.map((b, idx) => {
		const trimmedName = b.name.trim();
		if (trimmedName.length < 3 || trimmedName.length > 80) {
			const msg = adminCopy.boardsTab.validation.boardNameMin(idx);
			errors.push(msg);
			boardFieldErrors[`${b.key}:name`] = msg;
		} else {
			const norm = trimmedName.normalize("NFC").toLocaleLowerCase("vi");
			if (seenBoardNames.has(norm)) {
				const msg = adminCopy.boardsTab.validation.boardNameDuplicate(idx);
				errors.push(msg);
				boardFieldErrors[`${b.key}:name`] = msg;
			}
			seenBoardNames.add(norm);
		}

		if (b.format === "team") {
			hasTeamBoard = true;
		}

		let goalKm: number | null = null;
		const rawGoalKm = b.goal_km.trim();
		if (rawGoalKm.length > 0) {
			const parsedKm = Number(rawGoalKm);
			if (!Number.isFinite(parsedKm) || parsedKm < 0) {
				const msg = adminCopy.boardsTab.validation.goalKmInvalid(idx);
				errors.push(msg);
				boardFieldErrors[`${b.key}:goal_km`] = msg;
			} else {
				goalKm = parsedKm;
			}
		}

		if (b.format === "team" && (goalKm === null || goalKm <= 0)) {
			const msg = adminCopy.boardsTab.validation.teamBoardGoalKm(idx);
			errors.push(msg);
			boardFieldErrors[`${b.key}:goal_km`] = msg;
		}

		let goalDays: number | null = null;
		const rawGoalDays = b.goal_days.trim();
		if (rawGoalDays.length > 0) {
			const parsedDays = Number(rawGoalDays);
			if (!Number.isInteger(parsedDays) || parsedDays < 0) {
				const msg = adminCopy.boardsTab.validation.goalDaysInvalid(idx);
				errors.push(msg);
				boardFieldErrors[`${b.key}:goal_days`] = msg;
			} else {
				goalDays = parsedDays;
			}
		}

		return {
			...(b.slug ? { slug: b.slug } : {}),
			name: trimmedName,
			format: b.format,
			sex_filter: b.format === "team" ? ("all" as const) : b.sex_filter,
			goal_km: goalKm,
			goal_days: goalDays,
		};
	});

	const seenTeamNames = new Set<string>();
	const mappedTeams: TeamInput[] = draft.teams.map((t, idx) => {
		const trimmedName = t.name.trim();
		if (trimmedName.length < 1 || trimmedName.length > 80) {
			const msg = adminCopy.boardsTab.validation.teamNameRequired(idx);
			errors.push(msg);
			teamFieldErrors[`${t.key}:name`] = msg;
		} else {
			const norm = trimmedName.normalize("NFC").toLocaleLowerCase("vi");
			if (seenTeamNames.has(norm)) {
				const msg = adminCopy.boardsTab.validation.teamNameDuplicate(idx);
				errors.push(msg);
				teamFieldErrors[`${t.key}:name`] = msg;
			}
			seenTeamNames.add(norm);
		}

		let captainUserId: number | null = null;
		const rawCaptain = t.captain_user_id.trim();
		if (rawCaptain.length > 0) {
			const parsedCap = Number(rawCaptain);
			if (!Number.isInteger(parsedCap) || parsedCap <= 0) {
				const msg = adminCopy.boardsTab.validation.captainIdInvalid(idx);
				errors.push(msg);
				teamFieldErrors[`${t.key}:captain`] = msg;
			} else {
				captainUserId = parsedCap;
			}
		}

		return {
			...(t.id !== undefined ? { id: t.id } : {}),
			name: trimmedName,
			captain_user_id: captainUserId,
		};
	});

	if (hasTeamBoard && mappedTeams.length < 2) {
		errors.push(adminCopy.boardsTab.validation.minTwoTeams);
	}

	if (errors.length > 0) {
		return {
			valid: false,
			payload: null,
			errors,
			boardFieldErrors,
			teamFieldErrors,
		};
	}

	const parsed = boardsPutSchema.safeParse({
		boards: mappedBoards,
		teams: mappedTeams,
	});
	if (!parsed.success) {
		return {
			valid: false,
			payload: null,
			errors: parsed.error.issues.map((i) => i.message),
			boardFieldErrors,
			teamFieldErrors,
		};
	}

	return {
		valid: true,
		payload: parsed.data,
		errors: [],
		boardFieldErrors: {},
		teamFieldErrors: {},
	};
}

export interface BoardsTeamsTabProps {
	draft: BoardsDraftState;
	onChange: (next: BoardsDraftState) => void;
	validation: BoardsValidationResult | null;
	eventStarted?: boolean;
	readOnly?: boolean;
}

/**
 * Tab cấu hình Bảng thi đấu & Đội thi đấu (`T4.4`, `docs/16`, `mockup/app.js:2312`).
 */
export function BoardsTeamsTab({
	draft,
	onChange,
	validation,
	eventStarted = false,
	readOnly = false,
}: BoardsTeamsTabProps) {
	const baseId = useId();
	const hasTeamBoard = draft.boards.some((b) => b.format === "team");
	const showTeamsSection = hasTeamBoard || draft.teams.length > 0;

	const handleAddBoard = () => {
		if (readOnly) return;
		const nextIdx = draft.boards.length + 1;
		onChange({
			...draft,
			boards: [
				...draft.boards,
				{
					key: createDraftKey("bd"),
					name: `Bảng thi đấu ${nextIdx}`,
					format: "individual",
					sex_filter: "all",
					goal_km: "",
					goal_days: "",
				},
			],
		});
	};

	const handleRemoveBoard = (key: string) => {
		if (readOnly || draft.boards.length <= 1) return;
		onChange({
			...draft,
			boards: draft.boards.filter((b) => b.key !== key),
		});
	};

	const handleBoardChange = (
		key: string,
		patch: Partial<EditableBoardItem>,
	) => {
		onChange({
			...draft,
			boards: draft.boards.map((b) => {
				if (b.key !== key) return b;
				const next = { ...b, ...patch };
				if (patch.format === "team") {
					next.sex_filter = "all";
					if (next.goal_km.trim() === "") {
						next.goal_km = "800";
					}
				}
				return next;
			}),
		});
	};

	const handleAddTeam = () => {
		if (readOnly) return;
		onChange({
			...draft,
			teams: [
				...draft.teams,
				{
					key: createDraftKey("tm"),
					name: "",
					captain_user_id: "",
				},
			],
		});
	};

	const handleRemoveTeam = (key: string) => {
		if (readOnly) return;
		onChange({
			...draft,
			teams: draft.teams.filter((t) => t.key !== key),
		});
	};

	const handleTeamChange = (key: string, patch: Partial<EditableTeamItem>) => {
		onChange({
			...draft,
			teams: draft.teams.map((t) => (t.key === key ? { ...t, ...patch } : t)),
		});
	};

	return (
		<div className="space-y-6">
			{validation && validation.errors.length > 0 && (
				<div
					role="alert"
					className="rounded-lg border border-danger-border bg-danger-bg p-4 text-xs font-semibold text-danger-text"
				>
					<div className="flex items-start gap-2">
						<CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
						<ul className="list-disc space-y-1 pl-4">
							{validation.errors.map((err) => (
								<li key={err}>{err}</li>
							))}
						</ul>
					</div>
				</div>
			)}

			{/* Khối Bảng thi đấu */}
			<section className="rounded-xl border border-border bg-surface p-5 shadow-xs">
				<div className="flex flex-wrap items-start justify-between gap-3">
					<div className="max-w-2xl">
						<h2 className="text-base font-extrabold text-ink">
							{adminCopy.boardsTab.heading}
						</h2>
						<p className="mt-1 text-xs leading-relaxed text-ink-muted">
							{adminCopy.boardsTab.description}
						</p>
					</div>
					<Button
						variant="outline"
						size="sm"
						disabled={readOnly}
						onClick={handleAddBoard}
					>
						<Plus aria-hidden />
						<span>{adminCopy.boardsTab.addBoardCta}</span>
					</Button>
				</div>

				<div className="mt-5 space-y-4">
					{draft.boards.map((board, index) => {
						const hasParticipants =
							eventStarted && (board.participant_count ?? 0) > 0;
						const removeDisabled =
							readOnly || draft.boards.length <= 1 || hasParticipants;
						const nameErr = validation?.boardFieldErrors[`${board.key}:name`];
						const goalKmErr =
							validation?.boardFieldErrors[`${board.key}:goal_km`];
						const goalDaysErr =
							validation?.boardFieldErrors[`${board.key}:goal_days`];

						const nameInputId = `${baseId}-bd-name-${board.key}`;
						const formatSelectId = `${baseId}-bd-fmt-${board.key}`;
						const sexSelectId = `${baseId}-bd-sex-${board.key}`;
						const goalKmInputId = `${baseId}-bd-km-${board.key}`;
						const goalDaysInputId = `${baseId}-bd-days-${board.key}`;

						return (
							<article
								key={board.key}
								className="rounded-lg border border-border bg-subtle/60 p-4"
							>
								<div className="flex flex-wrap items-center justify-between gap-2 pb-3">
									<div className="flex items-center gap-2">
										<span className="inline-flex size-6 items-center justify-center rounded-full bg-brand-600 text-xs font-bold text-white tabular-nums">
											{index + 1}
										</span>
										<span className="text-sm font-bold text-ink">
											{adminCopy.boardsTab.boardCardTitle(index)}
										</span>
										{board.participant_count !== undefined && (
											<Badge variant="neutral" className="tabular-nums">
												{adminCopy.boardsTab.participantsBadge(
													board.participant_count,
												)}
											</Badge>
										)}
									</div>

									<Button
										variant="ghost"
										size="sm"
										disabled={removeDisabled}
										title={
											draft.boards.length <= 1
												? adminCopy.boardsTab.removeBoardMinHint
												: hasParticipants
													? adminCopy.boardsTab.removeBoardLockedHint
													: adminCopy.boardsTab.removeBoardCta
										}
										onClick={() => handleRemoveBoard(board.key)}
										className="text-danger-text hover:bg-danger-bg hover:text-danger-text"
									>
										<MinusCircle aria-hidden />
										<span>{adminCopy.boardsTab.removeBoardCta}</span>
									</Button>
								</div>

								<div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-5">
									<div className="flex flex-col gap-1.5 sm:col-span-2 lg:col-span-2">
										<label
											htmlFor={nameInputId}
											className="text-xs font-bold text-ink"
										>
											{adminCopy.boardsTab.nameLabel}
										</label>
										<input
											id={nameInputId}
											type="text"
											maxLength={80}
											disabled={readOnly}
											value={board.name}
											onChange={(e) =>
												handleBoardChange(board.key, { name: e.target.value })
											}
											placeholder={adminCopy.boardsTab.namePlaceholder}
											className={cn(
												"h-10 w-full rounded-md border bg-surface px-3 text-sm text-ink disabled:opacity-50",
												nameErr ? "border-danger-border" : "border-border",
											)}
										/>
									</div>

									<div className="flex flex-col gap-1.5">
										<label
											htmlFor={formatSelectId}
											className="text-xs font-bold text-ink"
										>
											{adminCopy.boardsTab.formatLabel}
										</label>
										<select
											id={formatSelectId}
											disabled={readOnly || hasParticipants}
											value={board.format}
											onChange={(e) =>
												handleBoardChange(board.key, {
													format: e.target.value as BoardFormat,
												})
											}
											className="h-10 w-full rounded-md border border-border bg-surface px-3 text-sm font-medium text-ink disabled:opacity-50"
										>
											<option value="open">
												{adminCopy.boardsTab.formats.open}
											</option>
											<option value="individual">
												{adminCopy.boardsTab.formats.individual}
											</option>
											<option value="team">
												{adminCopy.boardsTab.formats.team}
											</option>
										</select>
									</div>

									<div className="flex flex-col gap-1.5">
										<label
											htmlFor={sexSelectId}
											className="text-xs font-bold text-ink"
										>
											{adminCopy.boardsTab.sexFilterLabel}
										</label>
										<select
											id={sexSelectId}
											disabled={
												readOnly || board.format === "team" || hasParticipants
											}
											value={board.format === "team" ? "all" : board.sex_filter}
											onChange={(e) =>
												handleBoardChange(board.key, {
													sex_filter: e.target.value as BoardSexFilter,
												})
											}
											className="h-10 w-full rounded-md border border-border bg-surface px-3 text-sm font-medium text-ink disabled:opacity-50"
										>
											<option value="all">
												{adminCopy.boardsTab.sexFilters.all}
											</option>
											<option value="M">
												{adminCopy.boardsTab.sexFilters.M}
											</option>
											<option value="F">
												{adminCopy.boardsTab.sexFilters.F}
											</option>
										</select>
									</div>

									<div className="grid grid-cols-2 gap-2 sm:col-span-2 lg:col-span-1">
										<div className="flex flex-col gap-1.5">
											<label
												htmlFor={goalKmInputId}
												className="text-xs font-bold text-ink"
											>
												{adminCopy.boardsTab.goalKmLabel}
											</label>
											<input
												id={goalKmInputId}
												type="number"
												min={0}
												step="any"
												disabled={readOnly}
												value={board.goal_km}
												onChange={(e) =>
													handleBoardChange(board.key, {
														goal_km: e.target.value,
													})
												}
												placeholder={
													board.format === "team"
														? adminCopy.boardsTab.goalKmTeamPlaceholder
														: adminCopy.boardsTab.goalKmOptionalPlaceholder
												}
												className={cn(
													"h-10 w-full rounded-md border bg-surface px-2.5 text-sm text-ink tabular-nums disabled:opacity-50",
													goalKmErr ? "border-danger-border" : "border-border",
												)}
											/>
										</div>

										<div className="flex flex-col gap-1.5">
											<label
												htmlFor={goalDaysInputId}
												className="text-xs font-bold text-ink"
											>
												{adminCopy.boardsTab.goalDaysLabel}
											</label>
											<input
												id={goalDaysInputId}
												type="number"
												min={0}
												step={1}
												disabled={readOnly}
												value={board.goal_days}
												onChange={(e) =>
													handleBoardChange(board.key, {
														goal_days: e.target.value,
													})
												}
												placeholder={adminCopy.boardsTab.goalDaysPlaceholder}
												className={cn(
													"h-10 w-full rounded-md border bg-surface px-2.5 text-sm text-ink tabular-nums disabled:opacity-50",
													goalDaysErr
														? "border-danger-border"
														: "border-border",
												)}
											/>
										</div>
									</div>
								</div>

								<p className="mt-2.5 text-xs text-ink-muted">
									{board.format === "team"
										? adminCopy.boardsTab.teamBoardHelp
										: adminCopy.boardsTab.individualBoardHelp}
								</p>
							</article>
						);
					})}
				</div>
			</section>

			{/* Khối Đội thi đấu — tự động mở khi có ít nhất 1 bảng Đồng đội */}
			{showTeamsSection && (
				<section className="rounded-xl border border-border bg-surface p-5 shadow-xs">
					<div className="flex flex-wrap items-start justify-between gap-3">
						<div className="max-w-2xl">
							<h2 className="flex items-center gap-2 text-base font-extrabold text-ink">
								<Users aria-hidden className="size-4 text-brand-text" />
								<span>{adminCopy.boardsTab.teamsHeading}</span>
							</h2>
							<p className="mt-1 text-xs leading-relaxed text-ink-muted">
								{adminCopy.boardsTab.teamsDescription}
							</p>
						</div>
						<Button
							variant="outline"
							size="sm"
							disabled={readOnly}
							onClick={handleAddTeam}
						>
							<Plus aria-hidden />
							<span>{adminCopy.boardsTab.addTeamCta}</span>
						</Button>
					</div>

					<div className="mt-4 space-y-3">
						{draft.teams.map((team, idx) => {
							const hasMembers = eventStarted && (team.member_count ?? 0) > 0;
							const teamNameId = `${baseId}-tm-name-${team.key}`;
							const captainId = `${baseId}-tm-cap-${team.key}`;
							const nameErr = validation?.teamFieldErrors[`${team.key}:name`];
							const capErr = validation?.teamFieldErrors[`${team.key}:captain`];

							return (
								<div
									key={team.key}
									className="rounded-lg border border-border bg-subtle/60 p-3.5"
								>
									<div className="grid grid-cols-1 items-end gap-3 sm:grid-cols-[minmax(0,1fr)_13rem_auto]">
										<div className="flex flex-col gap-1.5">
											<label
												htmlFor={teamNameId}
												className="text-xs font-bold text-ink"
											>
												{adminCopy.boardsTab.teamNameLabel(idx)}
											</label>
											<input
												id={teamNameId}
												type="text"
												maxLength={80}
												disabled={readOnly}
												value={team.name}
												onChange={(e) =>
													handleTeamChange(team.key, { name: e.target.value })
												}
												placeholder={adminCopy.boardsTab.teamNamePlaceholder}
												className={cn(
													"h-10 w-full rounded-md border bg-surface px-3 text-sm text-ink disabled:opacity-50",
													nameErr ? "border-danger-border" : "border-border",
												)}
											/>
										</div>

										<div className="flex flex-col gap-1.5">
											<label
												htmlFor={captainId}
												className="text-xs font-bold text-ink"
											>
												{adminCopy.boardsTab.captainIdLabel(idx)}
											</label>
											<input
												id={captainId}
												type="number"
												min={1}
												step={1}
												disabled={readOnly}
												value={team.captain_user_id}
												onChange={(e) =>
													handleTeamChange(team.key, {
														captain_user_id: e.target.value,
													})
												}
												placeholder={adminCopy.boardsTab.captainIdPlaceholder}
												className={cn(
													"h-10 w-full rounded-md border bg-surface px-3 text-sm text-ink tabular-nums disabled:opacity-50",
													capErr ? "border-danger-border" : "border-border",
												)}
											/>
										</div>

										<Button
											variant="ghost"
											size="sm"
											disabled={readOnly || hasMembers}
											title={
												hasMembers
													? adminCopy.boardsTab.removeTeamLockedHint
													: adminCopy.boardsTab.removeTeamCta
											}
											onClick={() => handleRemoveTeam(team.key)}
											className="h-10 text-danger-text hover:bg-danger-bg hover:text-danger-text"
										>
											<MinusCircle aria-hidden />
											<span>{adminCopy.boardsTab.removeTeamCta}</span>
										</Button>
									</div>

									{team.member_count !== undefined && (
										<div className="mt-2 text-xs text-ink-muted tabular-nums">
											{adminCopy.boardsTab.teamMeta(
												team.member_count,
												team.captain_display_name ?? null,
											)}
										</div>
									)}
								</div>
							);
						})}
					</div>
				</section>
			)}
		</div>
	);
}
