import { useMutation, useQueryClient } from "@tanstack/react-query";
import { CircleAlert, ShieldCheck, Trash2 } from "lucide-react";
import { type FormEvent, useEffect, useId, useState } from "react";
import { useNavigate } from "react-router";
import { Button } from "@/components/ui/button";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogTitle,
} from "@/components/ui/dialog";
import { meEventCopy } from "@/copy/me-event";
import { meQueryKey } from "@/hooks/useMe";
import { deleteMyAccount } from "@/lib/api";

export interface DeleteAccountDialogProps {
	open: boolean;
	onOpenChange: (open: boolean) => void;
}

/**
 * Hộp thoại xoá tài khoản xác nhận 2 bước (`T4.15`, `docs/20 T4.13`, Strava API Policy §5.4 / §7.4).
 * Bước 1: liệt kê rõ dữ liệu bị xoá vĩnh viễn và dữ liệu giữ ẩn danh.
 * Bước 2: yêu cầu nhập chính xác cụm chữ xác nhận trước khi gọi `DELETE /api/me`.
 */
export function DeleteAccountDialog({
	open,
	onOpenChange,
}: DeleteAccountDialogProps) {
	const confirmInputId = useId();
	const navigate = useNavigate();
	const queryClient = useQueryClient();

	const [step, setStep] = useState<1 | 2>(1);
	const [confirmText, setConfirmText] = useState("");

	const mutation = useMutation({
		mutationFn: deleteMyAccount,
		onSuccess: () => {
			onOpenChange(false);
			queryClient.clear();
			queryClient.setQueryData(meQueryKey, null);
			navigate("/", { replace: true });
		},
	});

	const resetMutation = mutation.reset;

	useEffect(() => {
		if (open) {
			setStep(1);
			setConfirmText("");
			resetMutation();
		}
	}, [open, resetMutation]);

	const isPhraseMatched =
		confirmText.trim() === meEventCopy.deleteAccount.confirmPhrase;

	const handleStep2Submit = (event: FormEvent<HTMLFormElement>) => {
		event.preventDefault();
		if (!isPhraseMatched || mutation.isPending) return;
		mutation.mutate();
	};

	return (
		<Dialog open={open} onOpenChange={onOpenChange}>
			<DialogContent>
				<div>
					<DialogTitle>{meEventCopy.deleteAccount.title}</DialogTitle>
					<DialogDescription className="mt-1.5">
						{step === 1
							? meEventCopy.deleteAccount.step1Lead
							: meEventCopy.deleteAccount.step2Lead}
					</DialogDescription>
				</div>

				{step === 1 ? (
					<div className="mt-4 flex flex-col gap-3.5">
						<div className="rounded-md border border-danger-border bg-danger-bg p-3.5">
							<div className="flex items-center gap-2 text-xs font-bold text-danger-text">
								<Trash2 aria-hidden className="size-4 shrink-0" />
								<span>{meEventCopy.deleteAccount.deletedHeading}</span>
							</div>
							<ul className="mt-2 list-disc space-y-1 pl-5 text-xs leading-relaxed text-ink-2">
								{meEventCopy.deleteAccount.deletedItems.map((item) => (
									<li key={item}>{item}</li>
								))}
							</ul>
						</div>

						<div className="rounded-md border border-border bg-subtle p-3.5">
							<div className="flex items-center gap-2 text-xs font-bold text-ink">
								<ShieldCheck
									aria-hidden
									className="size-4 shrink-0 text-brand-text"
								/>
								<span>{meEventCopy.deleteAccount.retainedHeading}</span>
							</div>
							<ul className="mt-2 list-disc space-y-1 pl-5 text-xs leading-relaxed text-ink-2">
								{meEventCopy.deleteAccount.retainedItems.map((item) => (
									<li key={item}>{item}</li>
								))}
							</ul>
						</div>

						<div className="mt-2 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
							<Button variant="outline" onClick={() => onOpenChange(false)}>
								{meEventCopy.deleteAccount.cancelCta}
							</Button>
							<Button variant="danger" onClick={() => setStep(2)}>
								{meEventCopy.deleteAccount.continueCta}
							</Button>
						</div>
					</div>
				) : (
					<form
						onSubmit={handleStep2Submit}
						className="mt-4 flex flex-col gap-4"
					>
						<div className="flex flex-col gap-2">
							<label
								htmlFor={confirmInputId}
								className="text-xs font-bold text-ink"
							>
								{meEventCopy.deleteAccount.confirmInputLabel}
							</label>
							<input
								id={confirmInputId}
								type="text"
								autoComplete="off"
								value={confirmText}
								onChange={(e) => {
									setConfirmText(e.target.value);
									if (mutation.isError) {
										mutation.reset();
									}
								}}
								disabled={mutation.isPending}
								placeholder={meEventCopy.deleteAccount.confirmInputPlaceholder}
								className="h-10 w-full rounded-md border border-border bg-surface px-3 text-sm font-semibold text-ink transition-colors duration-[var(--duration-fast)] placeholder:text-ink-faint focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600 disabled:opacity-50"
							/>
						</div>

						{mutation.isError && (
							<p
								role="alert"
								className="flex items-start gap-2 rounded-md border border-danger-border bg-danger-bg p-3 text-sm font-medium text-danger-text"
							>
								<CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
								<span>{meEventCopy.deleteAccount.errorGeneric}</span>
							</p>
						)}

						<div className="mt-1 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
							<Button
								variant="outline"
								onClick={() => setStep(1)}
								disabled={mutation.isPending}
							>
								{meEventCopy.deleteAccount.backCta}
							</Button>
							<Button
								variant="outline"
								onClick={() => onOpenChange(false)}
								disabled={mutation.isPending}
							>
								{meEventCopy.deleteAccount.cancelCta}
							</Button>
							<Button
								type="submit"
								variant="danger"
								disabled={!isPhraseMatched || mutation.isPending}
							>
								{mutation.isPending
									? meEventCopy.deleteAccount.confirmSubmittingCta
									: meEventCopy.deleteAccount.confirmSubmitCta}
							</Button>
						</div>
					</form>
				)}
			</DialogContent>
		</Dialog>
	);
}
