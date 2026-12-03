import { CONSENT_COPY_VI } from "@shared/me";
import { Check, EyeOff } from "lucide-react";
import type { MouseEvent } from "react";
import { Link } from "react-router";
import { Button } from "@/components/ui/button";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogTitle,
} from "@/components/ui/dialog";
import { copy } from "@/copy";
import { useGiveConsent } from "@/hooks/useMe";

export interface ConsentDialogProps {
	open: boolean;
	onOpenChange: (open: boolean) => void;
}

function isPlainLeftClick(event: MouseEvent<HTMLAnchorElement>): boolean {
	return (
		event.button === 0 &&
		!event.metaKey &&
		!event.ctrlKey &&
		!event.shiftKey &&
		!event.altKey
	);
}

/**
 * Hộp thoại consent (rule 07, docs/13): nêu rõ dữ liệu người khác thấy / không bao giờ thấy.
 * Chỉ gọi `POST /api/me/consent` khi người dùng bấm đồng ý.
 */
export function ConsentDialog({ open, onOpenChange }: ConsentDialogProps) {
	const consent = useGiveConsent();

	const accept = () => {
		consent.mutate(undefined, { onSuccess: () => onOpenChange(false) });
	};

	const handlePrivacyNavigate = (event: MouseEvent<HTMLAnchorElement>) => {
		if (isPlainLeftClick(event)) {
			onOpenChange(false);
		}
	};

	return (
		<Dialog open={open} onOpenChange={onOpenChange}>
			<DialogContent>
				<DialogTitle>{CONSENT_COPY_VI.title}</DialogTitle>
				<DialogDescription className="mt-1">
					{CONSENT_COPY_VI.note}
				</DialogDescription>

				<h3 className="mt-5 text-sm font-semibold text-ink">
					{copy.consent.visibleHeading}
				</h3>
				<ul className="mt-2 space-y-2 text-sm text-ink-2">
					{CONSENT_COPY_VI.visible.map((item) => (
						<li key={item} className="flex gap-2">
							<Check
								aria-hidden
								className="mt-0.5 size-4 shrink-0 text-ok-text"
							/>
							<span>{item}</span>
						</li>
					))}
				</ul>

				<h3 className="mt-5 text-sm font-semibold text-ink">
					{copy.consent.neverHeading}
				</h3>
				<ul className="mt-2 space-y-2 text-sm text-ink-2">
					{CONSENT_COPY_VI.neverVisible.map((item) => (
						<li key={item} className="flex gap-2">
							<EyeOff
								aria-hidden
								className="mt-0.5 size-4 shrink-0 text-ink-muted"
							/>
							<span>{item}</span>
						</li>
					))}
				</ul>

				<p className="mt-4 text-xs text-ink-muted">
					<Link
						to="/privacy"
						onClick={handlePrivacyNavigate}
						className="font-medium text-brand-text underline underline-offset-4 hover:opacity-80"
					>
						{copy.consent.privacyLink}
					</Link>
				</p>

				{consent.isError && (
					<p
						role="alert"
						className="mt-4 rounded-md border border-danger-border bg-danger-bg p-3 text-sm text-danger-text"
					>
						{copy.consent.failed}
					</p>
				)}

				<div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
					<Button variant="ghost" onClick={() => onOpenChange(false)}>
						{copy.consent.later}
					</Button>
					<Button onClick={accept} disabled={consent.isPending}>
						{consent.isPending ? copy.consent.saving : copy.consent.accept}
					</Button>
				</div>
			</DialogContent>
		</Dialog>
	);
}
