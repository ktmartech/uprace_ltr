import { BLOCK_REASON_CODES } from "@shared/admin";
import { REASON_MAX_LENGTH } from "@shared/audit";
import { zonedDayEndToEpoch } from "@shared/time";
import { useQueryClient } from "@tanstack/react-query";
import { Ban, CircleAlert } from "lucide-react";
import { type FormEvent, useEffect, useId, useState } from "react";
import { Button } from "@/components/ui/button";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogTitle,
} from "@/components/ui/dialog";
import {
	adminCopy,
	notifyAdminToast,
	resolveAdminApiError,
} from "@/copy/admin";
import {
	adminKeys,
	type BlockReasonCode,
	blockAdminUser,
	DEFAULT_PUBLIC_BLOCK_REASONS,
	REASON_MIN_LENGTH,
	reasonSchema,
} from "@/lib/admin-api";
import { cn } from "@/lib/utils";

type BlockScopeOption = "event" | "global";
type BlockDurationOption = "permanent" | "7d" | "30d" | "custom";

export interface BlockUserDialogProps {
	open: boolean;
	onOpenChange: (open: boolean) => void;
	userId: number | null;
	userDisplayName: string;
	eventId: number | null;
	timezone?: string;
	onBlocked?: () => void;
}

/**
 * Hộp thoại chặn thủ công vận động viên (`docs/10 §4, §8.3`, `mockup/app.js:4149`).
 * Bắt buộc ghi chú nội bộ ≥ 10 ký tự và điền sẵn lý do công khai theo mã vi phạm.
 */
export function BlockUserDialog({
	open,
	onOpenChange,
	userId,
	userDisplayName,
	eventId,
	timezone = "Asia/Ho_Chi_Minh",
	onBlocked,
}: BlockUserDialogProps) {
	const queryClient = useQueryClient();
	const scopeId = useId();
	const durationId = useId();
	const customDateId = useId();
	const reasonCodeId = useId();
	const reasonPublicId = useId();
	const reasonInternalId = useId();

	const [scope, setScope] = useState<BlockScopeOption>(
		eventId !== null ? "event" : "global",
	);
	const [duration, setDuration] = useState<BlockDurationOption>("permanent");
	const [customDate, setCustomDate] = useState("");
	const [reasonCode, setReasonCode] =
		useState<BlockReasonCode>("RULE_VIOLATION");
	const [reasonPublic, setReasonPublic] = useState<string>(
		DEFAULT_PUBLIC_BLOCK_REASONS.RULE_VIOLATION,
	);
	const [publicEdited, setPublicEdited] = useState(false);
	const [reasonInternal, setReasonInternal] = useState("");
	const [errorMessage, setErrorMessage] = useState<string | null>(null);
	const [isSubmitting, setIsSubmitting] = useState(false);

	useEffect(() => {
		if (open) {
			setScope(eventId !== null ? "event" : "global");
			setDuration("permanent");
			setCustomDate("");
			setReasonCode("RULE_VIOLATION");
			setReasonPublic(DEFAULT_PUBLIC_BLOCK_REASONS.RULE_VIOLATION);
			setPublicEdited(false);
			setReasonInternal("");
			setErrorMessage(null);
			setIsSubmitting(false);
		}
	}, [open, eventId]);

	const handleReasonCodeChange = (nextCode: BlockReasonCode) => {
		setReasonCode(nextCode);
		if (!publicEdited) {
			setReasonPublic(DEFAULT_PUBLIC_BLOCK_REASONS[nextCode]);
		}
		if (errorMessage) setErrorMessage(null);
	};

	const computeExpiresAtEpoch = (): number | null | "invalid" => {
		const nowSec = Math.floor(Date.now() / 1000);
		if (duration === "permanent") {
			return null;
		}
		if (duration === "7d") {
			return nowSec + 7 * 86_400;
		}
		if (duration === "30d") {
			return nowSec + 30 * 86_400;
		}
		if (!customDate || customDate.trim().length === 0) {
			return "invalid";
		}
		try {
			const epoch = zonedDayEndToEpoch(customDate.trim(), timezone);
			if (epoch <= nowSec) {
				return "invalid";
			}
			return epoch;
		} catch {
			return "invalid";
		}
	};

	const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
		event.preventDefault();
		if (isSubmitting || userId === null) return;

		const parsedInternal = reasonSchema.safeParse(reasonInternal);
		if (!parsedInternal.success) {
			setErrorMessage(adminCopy.decisionDialog.errTooShort(REASON_MIN_LENGTH));
			return;
		}

		const expiresAt = computeExpiresAtEpoch();
		if (expiresAt === "invalid") {
			setErrorMessage(adminCopy.blockUserDialog.errCustomDateRequired);
			return;
		}

		setErrorMessage(null);
		setIsSubmitting(true);

		try {
			await blockAdminUser(userId, {
				event_id: scope === "event" && eventId !== null ? eventId : null,
				reason_code: reasonCode,
				reason_public:
					reasonPublic.trim().length > 0
						? reasonPublic.trim()
						: DEFAULT_PUBLIC_BLOCK_REASONS[reasonCode],
				reason_internal: parsedInternal.data,
				expires_at: expiresAt,
			});

			await queryClient.invalidateQueries({ queryKey: adminKeys.all });
			notifyAdminToast(adminCopy.blockUserDialog.successToast(userDisplayName));
			onBlocked?.();
			onOpenChange(false);
		} catch (err) {
			setErrorMessage(resolveAdminApiError(err));
		} finally {
			setIsSubmitting(false);
		}
	};

	const internalLen = [...reasonInternal.normalize("NFC").trim()].length;

	return (
		<Dialog
			open={open}
			onOpenChange={(nextOpen) => {
				if (isSubmitting && !nextOpen) return;
				onOpenChange(nextOpen);
			}}
		>
			<DialogContent className="max-w-[36rem]">
				<div>
					<DialogTitle className="flex items-center gap-2">
						<Ban aria-hidden className="size-5 shrink-0 text-danger-text" />
						<span>{adminCopy.blockUserDialog.title(userDisplayName)}</span>
					</DialogTitle>
					<DialogDescription className="mt-1.5">
						{adminCopy.blockUserDialog.description}
					</DialogDescription>
				</div>

				<form
					onSubmit={handleSubmit}
					noValidate
					className="mt-4 flex flex-col gap-3.5"
				>
					<div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
						<div className="flex flex-col gap-1.5">
							<label htmlFor={scopeId} className="text-xs font-bold text-ink">
								{adminCopy.blockUserDialog.scopeLabel}
							</label>
							<select
								id={scopeId}
								value={scope}
								disabled={isSubmitting || eventId === null}
								onChange={(e) => setScope(e.target.value as BlockScopeOption)}
								className="h-10 w-full rounded-md border border-border bg-surface px-3 text-sm font-medium text-ink disabled:opacity-50"
							>
								{eventId !== null && (
									<option value="event">
										{adminCopy.blockUserDialog.scopeEvent}
									</option>
								)}
								<option value="global">
									{adminCopy.blockUserDialog.scopeGlobal}
								</option>
							</select>
						</div>

						<div className="flex flex-col gap-1.5">
							<label
								htmlFor={durationId}
								className="text-xs font-bold text-ink"
							>
								{adminCopy.blockUserDialog.durationLabel}
							</label>
							<select
								id={durationId}
								value={duration}
								disabled={isSubmitting}
								onChange={(e) => {
									setDuration(e.target.value as BlockDurationOption);
									if (errorMessage) setErrorMessage(null);
								}}
								className="h-10 w-full rounded-md border border-border bg-surface px-3 text-sm font-medium text-ink disabled:opacity-50"
							>
								<option value="permanent">
									{adminCopy.blockUserDialog.durationPermanent}
								</option>
								<option value="7d">
									{adminCopy.blockUserDialog.duration7d}
								</option>
								<option value="30d">
									{adminCopy.blockUserDialog.duration30d}
								</option>
								<option value="custom">
									{adminCopy.blockUserDialog.durationCustom}
								</option>
							</select>
						</div>
					</div>

					{duration === "custom" && (
						<div className="flex flex-col gap-1.5">
							<label
								htmlFor={customDateId}
								className="text-xs font-bold text-ink"
							>
								{adminCopy.blockUserDialog.customDateLabel}
							</label>
							<input
								id={customDateId}
								type="date"
								value={customDate}
								disabled={isSubmitting}
								onChange={(e) => {
									setCustomDate(e.target.value);
									if (errorMessage) setErrorMessage(null);
								}}
								className="h-10 w-full rounded-md border border-border bg-surface px-3 text-sm text-ink tabular-nums disabled:opacity-50"
							/>
						</div>
					)}

					<div className="flex flex-col gap-1.5">
						<label
							htmlFor={reasonCodeId}
							className="text-xs font-bold text-ink"
						>
							{adminCopy.blockUserDialog.reasonCodeLabel}
						</label>
						<select
							id={reasonCodeId}
							value={reasonCode}
							disabled={isSubmitting}
							onChange={(e) =>
								handleReasonCodeChange(e.target.value as BlockReasonCode)
							}
							className="h-10 w-full rounded-md border border-border bg-surface px-3 text-sm font-medium text-ink disabled:opacity-50"
						>
							{BLOCK_REASON_CODES.map((code) => (
								<option key={code} value={code}>
									{adminCopy.blockUserDialog.reasonCodes[code]}
								</option>
							))}
						</select>
					</div>

					<div className="flex flex-col gap-1.5">
						<label
							htmlFor={reasonPublicId}
							className="text-xs font-bold text-ink"
						>
							{adminCopy.blockUserDialog.reasonPublicLabel}
						</label>
						<input
							id={reasonPublicId}
							type="text"
							maxLength={240}
							value={reasonPublic}
							disabled={isSubmitting}
							onChange={(e) => {
								setReasonPublic(e.target.value);
								setPublicEdited(true);
							}}
							className="h-10 w-full rounded-md border border-border bg-surface px-3 text-sm text-ink disabled:opacity-50"
						/>
					</div>

					<div className="flex flex-col gap-1.5">
						<div className="flex flex-wrap items-baseline justify-between gap-2">
							<label
								htmlFor={reasonInternalId}
								className="text-xs font-bold text-ink"
							>
								{adminCopy.blockUserDialog.reasonInternalLabel(
									REASON_MIN_LENGTH,
								)}
							</label>
							<span
								className={cn(
									"text-xs font-semibold tabular-nums",
									internalLen >= REASON_MIN_LENGTH
										? "text-ok-text"
										: "text-ink-muted",
								)}
							>
								{adminCopy.decisionDialog.charCounter(
									internalLen,
									REASON_MIN_LENGTH,
								)}
							</span>
						</div>
						<textarea
							id={reasonInternalId}
							rows={3}
							maxLength={REASON_MAX_LENGTH}
							value={reasonInternal}
							disabled={isSubmitting}
							onChange={(e) => {
								setReasonInternal(e.target.value);
								if (errorMessage) setErrorMessage(null);
							}}
							placeholder={adminCopy.blockUserDialog.reasonInternalPlaceholder}
							className="w-full rounded-md border border-border bg-surface px-3 py-2.5 text-sm text-ink placeholder:text-ink-faint disabled:opacity-50"
						/>
					</div>

					<div className="rounded-md border border-danger-border bg-danger-bg/60 p-3.5">
						<div className="text-xs font-bold text-danger-text">
							{adminCopy.blockUserDialog.impactHeading}
						</div>
						<ul className="mt-1.5 list-disc space-y-1 pl-4 text-xs leading-relaxed text-ink-2">
							{adminCopy.blockUserDialog.impactItems.map((item) => (
								<li key={item}>{item}</li>
							))}
						</ul>
					</div>

					{errorMessage && (
						<p
							role="alert"
							className="flex items-start gap-2 rounded-md border border-danger-border bg-danger-bg p-3 text-xs font-semibold text-danger-text"
						>
							<CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
							<span>{errorMessage}</span>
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
						<Button type="submit" variant="danger" disabled={isSubmitting}>
							{isSubmitting
								? adminCopy.common.submitting
								: adminCopy.blockUserDialog.confirmCta}
						</Button>
					</div>
				</form>
			</DialogContent>
		</Dialog>
	);
}
