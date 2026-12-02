import type { EventDetail } from "@shared/events";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { CircleAlert, Users } from "lucide-react";
import { type FormEvent, useEffect, useId, useState } from "react";
import { formatDateTimeInTz } from "@/components/me/me-format";
import { Button } from "@/components/ui/button";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogTitle,
} from "@/components/ui/dialog";
import { meEventCopy } from "@/copy/me-event";
import { ApiError, changeEventTeam, eventKeys } from "@/lib/api";

export interface ChangeTeamDialogProps {
	open: boolean;
	onOpenChange: (open: boolean) => void;
	detail: EventDetail;
	currentTeamId: number | null;
}

function resolveChangeTeamErrorMessage(error: unknown): string {
	if (error instanceof ApiError) {
		if (error.code === "TEAM_LOCKED") {
			return meEventCopy.changeTeam.errors.TEAM_LOCKED;
		}
		if (error.code === "BLOCKED") {
			return meEventCopy.changeTeam.errors.BLOCKED;
		}
		if (error.code === "VALIDATION_ERROR") {
			return meEventCopy.changeTeam.errors.VALIDATION_ERROR;
		}
	}
	return meEventCopy.changeTeam.errors.default;
}

/**
 * Hộp thoại chọn / đổi đội thi đấu (`BR-01`, khớp `openTeamChangeModal` trong `mockup/app.js:4598-4620`).
 */
export function ChangeTeamDialog({
	open,
	onOpenChange,
	detail,
	currentTeamId,
}: ChangeTeamDialogProps) {
	const selectId = useId();
	const queryClient = useQueryClient();
	const firstTeamId = detail.teams[0]?.id ?? null;

	const [selectedTeamId, setSelectedTeamId] = useState<number | null>(
		currentTeamId ?? firstTeamId,
	);

	const mutation = useMutation({
		mutationFn: (teamId: number) =>
			changeEventTeam(detail.slug, { team_id: teamId }),
		onSuccess: async (_res, teamId) => {
			await Promise.all([
				queryClient.invalidateQueries({
					queryKey: eventKeys.myProgress(detail.slug),
				}),
				queryClient.invalidateQueries({
					queryKey: eventKeys.detail(detail.slug),
				}),
				queryClient.invalidateQueries({
					queryKey: eventKeys.list(),
				}),
				queryClient.invalidateQueries({
					queryKey: eventKeys.leaderboards(detail.slug),
				}),
			]);

			const chosenTeam = detail.teams.find((t) => t.id === teamId);
			const teamLabel = chosenTeam ? chosenTeam.name : String(teamId);
			import("sonner")
				.then(({ toast }) => {
					toast.success(meEventCopy.changeTeam.successToast(teamLabel));
				})
				.catch(() => {
					// Bỏ qua nếu môi trường test không nạp UI toast.
				});

			onOpenChange(false);
		},
	});

	const resetMutation = mutation.reset;

	useEffect(() => {
		if (open) {
			setSelectedTeamId(currentTeamId ?? firstTeamId);
			resetMutation();
		}
	}, [open, currentTeamId, firstTeamId, resetMutation]);

	const selectedTeam =
		detail.teams.find((t) => t.id === selectedTeamId) ?? null;

	const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
		event.preventDefault();
		if (selectedTeamId === null || mutation.isPending) return;
		mutation.mutate(selectedTeamId);
	};

	return (
		<Dialog open={open} onOpenChange={onOpenChange}>
			<DialogContent>
				<div>
					<DialogTitle>{meEventCopy.changeTeam.title}</DialogTitle>
					<DialogDescription className="mt-1.5">
						{meEventCopy.changeTeam.description}
					</DialogDescription>
					{detail.team_lock_at !== null && (
						<p className="mt-1.5 text-xs font-medium text-ink-2 tabular-nums">
							{meEventCopy.changeTeam.lockDeadline(
								formatDateTimeInTz(detail.team_lock_at, detail.timezone),
							)}
						</p>
					)}
				</div>

				{detail.teams.length === 0 ? (
					<p className="mt-4 rounded-md border border-border bg-subtle p-3.5 text-sm text-ink-muted">
						{meEventCopy.changeTeam.noTeams}
					</p>
				) : (
					<form onSubmit={handleSubmit} className="mt-5 flex flex-col gap-4">
						<div className="flex flex-col gap-2">
							<label htmlFor={selectId} className="text-xs font-bold text-ink">
								{meEventCopy.changeTeam.teamFieldLabel}
							</label>
							<select
								id={selectId}
								value={selectedTeamId !== null ? String(selectedTeamId) : ""}
								onChange={(e) => {
									const parsed = Number(e.target.value);
									if (Number.isInteger(parsed) && parsed > 0) {
										setSelectedTeamId(parsed);
										if (mutation.isError) {
											mutation.reset();
										}
									}
								}}
								disabled={mutation.isPending}
								className="h-10 w-full rounded-md border border-border bg-surface px-3 text-sm font-medium text-ink transition-colors duration-[var(--duration-fast)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600 disabled:opacity-50"
							>
								{detail.teams.map((team) => {
									const label = team.captain_display_name
										? meEventCopy.changeTeam.optionWithCaptain(
												team.name,
												team.captain_display_name,
											)
										: team.name;
									return (
										<option key={team.id} value={String(team.id)}>
											{label}
										</option>
									);
								})}
							</select>

							{selectedTeam && (
								<div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border-subtle bg-subtle px-3 py-2 text-xs text-ink-2">
									<span>
										{meEventCopy.changeTeam.captainLabel}{" "}
										<strong className="font-semibold text-ink">
											{selectedTeam.captain_display_name ??
												meEventCopy.changeTeam.noCaptain}
										</strong>
									</span>
									<span className="inline-flex items-center gap-1 tabular-nums text-ink-muted">
										<Users aria-hidden className="size-3.5 text-brand-text" />
										<span>
											{meEventCopy.changeTeam.memberCountLabel(
												selectedTeam.member_count,
											)}
										</span>
									</span>
								</div>
							)}
						</div>

						{mutation.isError && (
							<p
								role="alert"
								className="flex items-start gap-2 rounded-md border border-danger-border bg-danger-bg p-3 text-sm font-medium text-danger-text"
							>
								<CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
								<span>{resolveChangeTeamErrorMessage(mutation.error)}</span>
							</p>
						)}

						<div className="mt-2 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
							<Button
								variant="outline"
								onClick={() => onOpenChange(false)}
								disabled={mutation.isPending}
							>
								{meEventCopy.changeTeam.cancel}
							</Button>
							<Button
								type="submit"
								disabled={mutation.isPending || selectedTeamId === null}
							>
								{mutation.isPending
									? meEventCopy.changeTeam.submitting
									: meEventCopy.changeTeam.submit}
							</Button>
						</div>
					</form>
				)}
			</DialogContent>
		</Dialog>
	);
}
