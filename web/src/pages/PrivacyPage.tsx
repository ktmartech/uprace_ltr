import { CONSENT_COPY_VI } from "@shared/me";
import { copy } from "@/copy";

export function PrivacyPage() {
	return (
		<article
			aria-labelledby="privacy-title"
			className="mx-auto max-w-2xl rounded-lg border border-border bg-surface p-6 shadow-sm sm:p-8"
		>
			<h1
				id="privacy-title"
				className="font-display text-2xl font-extrabold tracking-tight text-ink"
			>
				{copy.privacy.title}
			</h1>
			<p className="mt-3 text-ink-2">{copy.privacy.intro}</p>
			<h2 className="mt-6 font-semibold text-ink">
				{copy.consent.visibleHeading}
			</h2>
			<ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-ink-2">
				{CONSENT_COPY_VI.visible.map((v) => (
					<li key={v}>{v}</li>
				))}
			</ul>
			<h2 className="mt-6 font-semibold text-ink">
				{copy.consent.neverHeading}
			</h2>
			<ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-ink-2">
				{CONSENT_COPY_VI.neverVisible.map((v) => (
					<li key={v}>{v}</li>
				))}
			</ul>
			<p className="mt-6 text-sm text-ink-2">{CONSENT_COPY_VI.note}</p>
			<p className="mt-3 text-sm text-ink-2">{copy.privacy.revoke}</p>
		</article>
	);
}
