import { REASON_MAX_LENGTH } from "@shared/audit";
import { CircleAlert, ShieldAlert, TriangleAlert } from "lucide-react";
import {
	type FormEvent,
	type ReactNode,
	useEffect,
	useId,
	useState,
} from "react";
import { Button } from "@/components/ui/button";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogTitle,
} from "@/components/ui/dialog";
import { adminCopy, resolveAdminApiError } from "@/copy/admin";
import { REASON_MIN_LENGTH, reasonSchema } from "@/lib/admin-api";
import { ApiError } from "@/lib/api";
import { cn } from "@/lib/utils";

export interface DecisionDialogProps {
	open: boolean;
	onOpenChange: (open: boolean) => void;
	title: string;
	objectSummary?: ReactNode;
	consequences: readonly string[];
	presets?: readonly string[];
	confirmLabel: string;
	tone?: "primary" | "danger";
	warningBanner?: string | null;
	onConfirm: (reason: string) => Promise<void>;
}

function validateReasonInput(raw: string): string | null {
	const parsed = reasonSchema.safeParse(raw);
	if (parsed.success) {
		return null;
	}
	const normalized = raw.normalize("NFC").trim();
	const codePointLen = [...normalized].length;
	if (codePointLen < REASON_MIN_LENGTH) {
		return adminCopy.decisionDialog.errTooShort(REASON_MIN_LENGTH);
	}
	if (codePointLen > REASON_MAX_LENGTH) {
		return adminCopy.decisionDialog.errTooLong(REASON_MAX_LENGTH);
	}
	return adminCopy.decisionDialog.errControlChars;
}

/**
 * Hộp thoại xác nhận quyết định quản trị bắt buộc lý do ≥ 10 ký tự (`docs/15 §3`, rule 10).
 * Esc, Huỷ hoặc đóng nền tuyệt đối không gọi `onConfirm`.
 */
export function DecisionDialog({
	open,
	onOpenChange,
	title,
	objectSummary,
	consequences,
	presets,
	confirmLabel,
	tone = "primary",
	warningBanner,
	onConfirm,
}: DecisionDialogProps) {
	const textareaId = useId();
	const errorId = useId();

	const [reason, setReason] = useState("");
	const [fieldError, setFieldError] = useState<string | null>(null);
	const [apiError, setApiError] = useState<string | null>(null);
	const [isSubmitting, setIsSubmitting] = useState(false);

	useEffect(() => {
		if (open) {
			setReason("");
			setFieldError(null);
			setApiError(null);
			setIsSubmitting(false);
		}
	}, [open]);

	const trimmedLen = [...reason.normalize("NFC").trim()].length;

	const handleOpenChange = (nextOpen: boolean) => {
		if (isSubmitting && !nextOpen) {
			return;
		}
		onOpenChange(nextOpen);
	};

	const handlePresetClick = (preset: string) => {
		setReason((prev) => {
			const trimmed = prev.trim();
			if (trimmed.length === 0) {
				return preset;
			}
			if (trimmed.includes(preset)) {
				return prev;
			}
			return `${trimmed} ${preset}`;
		});
		setFieldError(null);
		setApiError(null);
	};

	const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
		event.preventDefault();
		if (isSubmitting) return;

		setApiError(null);
		const validationMsg = validateReasonInput(reason);
		if (validationMsg !== null) {
			setFieldError(validationMsg);
			return;
		}

		const parsed = reasonSchema.parse(reason);
		setFieldError(null);
		setIsSubmitting(true);

		try {
			await onConfirm(parsed);
			onOpenChange(false);
		} catch (err) {
			if (err instanceof ApiError && err.code === "REASON_REQUIRED") {
				setFieldError(resolveAdminApiError(err));
			} else {
				setApiError(resolveAdminApiError(err));
			}
		} finally {
			setIsSubmitting(false);
		}
	};

	return (
		<Dialog open={open} onOpenChange={handleOpenChange}>
			<DialogContent className="max-w-[34rem]">
				<div>
					<DialogTitle className="flex items-center gap-2">
						<ShieldAlert
							aria-hidden
							className={cn(
								"size-5 shrink-0",
								tone === "danger" ? "text-danger-text" : "text-brand-text",
							)}
						/>
						<span>{title}</span>
					</DialogTitle>
					<DialogDescription
						className={cn(
							"mt-1.5 text-sm text-ink-2",
							!objectSummary && "sr-only",
						)}
					>
						{objectSummary ?? title}
					</DialogDescription>
				</div>

				{warningBanner && (
					<div
						role="note"
						className="mt-4 flex items-start gap-2.5 rounded-md border border-warn-border bg-warn-bg p-3 text-xs font-medium leading-relaxed text-warn-text"
					>
						<TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
						<span>{warningBanner}</span>
					</div>
				)}

				{consequences.length > 0 && (
					<div className="mt-4 rounded-md border border-border bg-subtle p-3.5">
						<div className="text-xs font-bold text-ink">
							{adminCopy.decisionDialog.consequencesHeading}
						</div>
						<ul className="mt-2 list-disc space-y-1 pl-4 text-xs leading-relaxed text-ink-2">
							{consequences.map((item) => (
								<li key={item}>{item}</li>
							))}
						</ul>
					</div>
				)}

				<form
					onSubmit={handleSubmit}
					noValidate
					className="mt-4 flex flex-col gap-3.5"
				>
					<div className="flex flex-col gap-2">
						<div className="flex flex-wrap items-baseline justify-between gap-2">
							<label
								htmlFor={textareaId}
								className="text-xs font-bold text-ink"
							>
								{adminCopy.decisionDialog.reasonLabel(REASON_MIN_LENGTH)}
							</label>
							<span
								className={cn(
									"text-xs font-semibold tabular-nums",
									trimmedLen >= REASON_MIN_LENGTH
										? "text-ok-text"
										: "text-ink-muted",
								)}
							>
								{adminCopy.decisionDialog.charCounter(
									trimmedLen,
									REASON_MIN_LENGTH,
								)}
							</span>
						</div>

						{presets && presets.length > 0 && (
							<div className="flex flex-wrap items-center gap-1.5">
								<span className="text-xs text-ink-muted">
									{adminCopy.decisionDialog.presetsLabel}
								</span>
								{presets.map((preset) => (
									<button
										key={preset}
										type="button"
										disabled={isSubmitting}
										onClick={() => handlePresetClick(preset)}
										className="rounded-pill border border-border bg-surface px-2.5 py-1 text-left text-xs font-medium text-ink-2 transition-colors duration-[var(--duration-fast)] hover:border-brand-500/40 hover:bg-tint hover:text-brand-text disabled:opacity-50"
									>
										{preset}
									</button>
								))}
							</div>
						)}

						<textarea
							id={textareaId}
							rows={3}
							maxLength={REASON_MAX_LENGTH}
							value={reason}
							onChange={(e) => {
								setReason(e.target.value);
								if (fieldError) setFieldError(null);
								if (apiError) setApiError(null);
							}}
							disabled={isSubmitting}
							aria-invalid={fieldError !== null}
							aria-describedby={fieldError ? errorId : undefined}
							placeholder={adminCopy.decisionDialog.reasonPlaceholder}
							className={cn(
								"w-full rounded-md border bg-surface px-3 py-2.5 text-sm text-ink transition-colors duration-[var(--duration-fast)] placeholder:text-ink-faint focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600 disabled:opacity-50",
								fieldError ? "border-danger-border" : "border-border",
							)}
						/>

						{fieldError && (
							<p
								id={errorId}
								role="alert"
								className="flex items-start gap-2 rounded-md border border-danger-border bg-danger-bg p-2.5 text-xs font-semibold text-danger-text"
							>
								<CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
								<span>{fieldError}</span>
							</p>
						)}
					</div>

					{apiError && (
						<p
							role="alert"
							className="flex items-start gap-2 rounded-md border border-danger-border bg-danger-bg p-3 text-xs font-semibold text-danger-text"
						>
							<CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
							<span>{apiError}</span>
						</p>
					)}

					<div className="mt-1 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
						<Button
							type="button"
							variant="outline"
							disabled={isSubmitting}
							onClick={() => onOpenChange(false)}
						>
							{adminCopy.common.cancel}
						</Button>
						<Button
							type="submit"
							variant={tone === "danger" ? "danger" : "primary"}
							disabled={isSubmitting}
						>
							{isSubmitting ? adminCopy.common.submitting : confirmLabel}
						</Button>
					</div>
				</form>
			</DialogContent>
		</Dialog>
	);
}
