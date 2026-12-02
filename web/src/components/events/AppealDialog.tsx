import { appealCreateSchema, type MyBlockItem } from "@shared/me";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { CircleAlert } from "lucide-react";
import { type FormEvent, useEffect, useId, useState } from "react";
import { Button } from "@/components/ui/button";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogTitle,
} from "@/components/ui/dialog";
import { eventsCopy } from "@/copy/events";
import { meQueryKey } from "@/hooks/useMe";
import { ApiError, createAppeal, eventKeys } from "@/lib/api";

export interface AppealDialogProps {
	open: boolean;
	onOpenChange: (open: boolean) => void;
	block: MyBlockItem;
}

function resolveAppealErrorMessage(error: unknown): string {
	if (error instanceof ApiError) {
		if (error.code === "APPEAL_EXISTS" || error.status === 409) {
			return eventsCopy.appealDialog.errors.APPEAL_EXISTS;
		}
	}
	return eventsCopy.appealDialog.errors.default;
}

/**
 * Hộp thoại gửi kháng nghị quyết định chặn (`T4.15`, `docs/10 §8.2`, BR-20).
 * Kiểm tra `10–1.000` ký tự sau `trim()` qua `appealCreateSchema` và xử lý `409 APPEAL_EXISTS`.
 */
export function AppealDialog({ open, onOpenChange, block }: AppealDialogProps) {
	const textareaId = useId();
	const queryClient = useQueryClient();
	const [message, setMessage] = useState("");
	const [attemptedSubmit, setAttemptedSubmit] = useState(false);

	const mutation = useMutation({
		mutationFn: (trimmedMessage: string) =>
			createAppeal({ block_id: block.id, message: trimmedMessage }),
		onSuccess: async () => {
			await Promise.all([
				queryClient.invalidateQueries({ queryKey: meQueryKey }),
				queryClient.invalidateQueries({ queryKey: eventKeys.all }),
			]);
			import("sonner")
				.then(({ toast }) => {
					toast.success(eventsCopy.appealDialog.successToast);
				})
				.catch(() => {
					// Bỏ qua nếu môi trường test không nạp toast UI.
				});
			onOpenChange(false);
		},
	});

	const resetMutation = mutation.reset;

	useEffect(() => {
		if (open) {
			setMessage("");
			setAttemptedSubmit(false);
			resetMutation();
		}
	}, [open, resetMutation]);

	const trimmed = message.trim();
	const trimmedLength = trimmed.length;
	const isTooShort = trimmedLength < 10;
	const isTooLong = trimmedLength > 1000;
	const showValidationError =
		(attemptedSubmit || message.length > 0) && (isTooShort || isTooLong);

	const scopeDisplay =
		block.scope === "global"
			? eventsCopy.appealDialog.scopeGlobal
			: (block.event_name ??
				block.event_slug ??
				eventsCopy.appealDialog.scopeEventFallback);

	const publicReason =
		block.reason_public.trim() || eventsCopy.blockedBanner.reasonFallback;

	const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
		event.preventDefault();
		setAttemptedSubmit(true);
		const parsed = appealCreateSchema.safeParse({
			block_id: block.id,
			message,
		});
		if (!parsed.success || mutation.isPending) {
			return;
		}
		mutation.mutate(parsed.data.message);
	};

	return (
		<Dialog open={open} onOpenChange={onOpenChange}>
			<DialogContent>
				<div>
					<DialogTitle>{eventsCopy.appealDialog.title}</DialogTitle>
					<DialogDescription className="mt-1.5">
						{eventsCopy.appealDialog.description}
					</DialogDescription>
				</div>

				<div className="mt-4 rounded-md border border-border-subtle bg-subtle px-3.5 py-2.5 text-xs text-ink-2">
					<div>
						<span>{eventsCopy.appealDialog.scopeLabel} </span>
						<strong className="font-semibold text-ink">{scopeDisplay}</strong>
					</div>
					<div className="mt-1">
						<span>{eventsCopy.appealDialog.reasonLabel} </span>
						<strong className="font-semibold text-ink">{publicReason}</strong>
					</div>
				</div>

				<form onSubmit={handleSubmit} className="mt-4 flex flex-col gap-3.5">
					<div className="flex flex-col gap-1.5">
						<div className="flex flex-wrap items-center justify-between gap-2">
							<label
								htmlFor={textareaId}
								className="text-xs font-bold text-ink"
							>
								{eventsCopy.appealDialog.messageLabel}
							</label>
							<span className="text-xs text-ink-muted tabular-nums">
								{eventsCopy.appealDialog.charCount(trimmedLength)}
							</span>
						</div>
						<textarea
							id={textareaId}
							rows={4}
							maxLength={1000}
							value={message}
							onChange={(e) => {
								setMessage(e.target.value);
								if (mutation.isError) {
									mutation.reset();
								}
							}}
							disabled={mutation.isPending}
							placeholder={eventsCopy.appealDialog.messagePlaceholder}
							className="w-full rounded-md border border-border bg-surface px-3 py-2.5 text-sm text-ink transition-colors duration-[var(--duration-fast)] placeholder:text-ink-faint focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600 disabled:opacity-50"
						/>

						{showValidationError && (
							<p
								role="alert"
								className="flex items-start gap-1.5 text-xs font-medium text-danger-text"
							>
								<CircleAlert aria-hidden className="mt-0.5 size-3.5 shrink-0" />
								<span>
									{isTooLong
										? eventsCopy.appealDialog.errors.tooLong
										: eventsCopy.appealDialog.errors.tooShort}
								</span>
							</p>
						)}
					</div>

					{mutation.isError && (
						<p
							role="alert"
							className="flex items-start gap-2 rounded-md border border-danger-border bg-danger-bg p-3 text-sm font-medium text-danger-text"
						>
							<CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
							<span>{resolveAppealErrorMessage(mutation.error)}</span>
						</p>
					)}

					<div className="mt-1 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
						<Button
							variant="outline"
							onClick={() => onOpenChange(false)}
							disabled={mutation.isPending}
						>
							{eventsCopy.appealDialog.cancel}
						</Button>
						<Button
							type="submit"
							disabled={mutation.isPending || isTooShort || isTooLong}
						>
							{mutation.isPending
								? eventsCopy.appealDialog.submitting
								: eventsCopy.appealDialog.submit}
						</Button>
					</div>
				</form>
			</DialogContent>
		</Dialog>
	);
}
