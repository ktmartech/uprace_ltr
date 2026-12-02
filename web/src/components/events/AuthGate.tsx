import { Lock } from "lucide-react";
import { useConsentDialog } from "@/components/ConsentContext";
import { ConnectWithStravaButton } from "@/components/StravaBrand";
import { Button } from "@/components/ui/button";
import { eventsCopy } from "@/copy/events";
import { cn } from "@/lib/utils";

export interface AuthGateProps {
	/** `guest`: yêu cầu đăng nhập Strava (401); `consent`: yêu cầu đồng ý điều khoản (403 CONSENT_REQUIRED). */
	variant?: "guest" | "consent";
	headingLevel?: "h1" | "h2";
	title?: string;
	description?: string;
	className?: string;
}

/**
 * Hộp chặn khách chưa đăng nhập (`401`) hoặc chưa đồng ý chia sẻ số liệu (`403 CONSENT_REQUIRED`),
 * khớp `.auth-gate-box` trong `mockup/app.js:1370` và tuân thủ Strava Brand Guidelines (rule 04, 07).
 */
export function AuthGate({
	variant = "guest",
	headingLevel = "h1",
	title,
	description,
	className,
}: AuthGateProps) {
	const { openConsentDialog } = useConsentDialog();

	const isConsent = variant === "consent";
	const HeadingTag = headingLevel;
	const heading =
		title ??
		(isConsent
			? eventsCopy.authGate.consentTitle
			: eventsCopy.authGate.defaultTitle);
	const body =
		description ??
		(isConsent
			? eventsCopy.authGate.consentDescription
			: eventsCopy.authGate.defaultDescription);

	return (
		<section
			className={cn(
				"mx-auto my-4 max-w-[33.75rem] rounded-xl border border-dashed border-border bg-surface px-5 py-9 text-center shadow-xs",
				className,
			)}
		>
			<div className="mx-auto mb-3.5 grid size-12 place-items-center rounded-md border border-brand-100 bg-tint text-brand-text">
				<Lock aria-hidden className="size-5" />
			</div>

			<HeadingTag className="font-display text-lg font-extrabold tracking-tight text-ink">
				{heading}
			</HeadingTag>

			<p className="mx-auto mt-2 mb-5 max-w-[46ch] text-sm leading-relaxed text-ink-muted">
				{body}
			</p>

			<div className="flex justify-center">
				{isConsent ? (
					<Button onClick={openConsentDialog}>
						{eventsCopy.authGate.consentCta}
					</Button>
				) : (
					<ConnectWithStravaButton />
				)}
			</div>
		</section>
	);
}
