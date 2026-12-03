import { CONSENT_COPY_VI, CONSENT_VERSION } from "@shared/me";
import {
	Check,
	Database,
	EyeOff,
	FileCheck2,
	HelpCircle,
	Lock,
	type LucideIcon,
	ShieldCheck,
	Trash2,
	User,
	Users,
} from "lucide-react";
import type { ReactNode } from "react";
import { Link } from "react-router";
import { useConsentDialog } from "@/components/ConsentContext";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { copy } from "@/copy";
import { privacyCopy } from "@/copy/privacy";
import { useMe } from "@/hooks/useMe";

function PrivacyHeader() {
	const me = useMe();
	const { openConsentDialog } = useConsentDialog();
	const pendingConsent =
		me.data !== null && me.data !== undefined && me.data.consent_at === null;

	return (
		<header className="rounded-xl border border-border bg-surface p-6 shadow-xs sm:p-8">
			<div className="flex flex-wrap items-center gap-2">
				<Badge variant="blue">
					<ShieldCheck aria-hidden />
					<span>{privacyCopy.badgeVersion(CONSENT_VERSION)}</span>
				</Badge>
				<Badge variant="ok">
					<Check aria-hidden />
					<span>{privacyCopy.complianceBadge}</span>
				</Badge>
			</div>
			<h1
				id="privacy-title"
				className="mt-3 font-display text-2xl font-extrabold tracking-tight text-ink sm:text-3xl"
			>
				{privacyCopy.title}
			</h1>
			<p className="mt-3 max-w-3xl text-sm leading-relaxed text-ink-2 sm:text-base">
				{privacyCopy.intro}
			</p>

			{pendingConsent && (
				<div className="mt-4 flex flex-col gap-3 rounded-lg border border-brand-100 bg-tint px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between">
					<p className="text-xs font-medium leading-relaxed text-brand-text sm:text-sm">
						{privacyCopy.pendingConsentPrompt}
					</p>
					<Button
						size="sm"
						onClick={openConsentDialog}
						className="shrink-0 self-start sm:self-center"
					>
						{privacyCopy.pendingConsentCta}
					</Button>
				</div>
			)}
		</header>
	);
}

function PrivacyTableOfContents() {
	return (
		<nav
			aria-label={privacyCopy.tocLabel}
			className="rounded-lg border border-border bg-surface p-4 shadow-xs lg:sticky lg:top-20"
		>
			<p className="text-xs font-bold uppercase tracking-wide text-ink-muted">
				{privacyCopy.tocHeading}
			</p>
			<ol className="mt-2.5 flex flex-col gap-1 text-sm">
				{privacyCopy.toc.map((item) => (
					<li key={item.id}>
						<a
							href={`#${item.id}`}
							className="block rounded-sm px-2.5 py-1.5 font-medium text-ink-2 transition-colors duration-[var(--duration-fast)] hover:bg-muted hover:text-ink"
						>
							{item.label}
						</a>
					</li>
				))}
			</ol>
		</nav>
	);
}

function PolicySectionShell({
	id,
	headingId,
	icon: Icon,
	heading,
	lead,
	children,
}: {
	id: string;
	headingId: string;
	icon: LucideIcon;
	heading: string;
	lead: string;
	children: ReactNode;
}) {
	return (
		<section
			id={id}
			aria-labelledby={headingId}
			className="scroll-mt-24 rounded-lg border border-border bg-surface p-6 shadow-xs sm:p-7"
		>
			<div className="flex items-center gap-2.5">
				<Icon aria-hidden className="size-5 shrink-0 text-brand-text" />
				<h2
					id={headingId}
					className="font-display text-lg font-extrabold tracking-tight text-ink"
				>
					{heading}
				</h2>
			</div>
			<p className="mt-2.5 text-sm leading-relaxed text-ink-2">{lead}</p>
			{children}
		</section>
	);
}

function PolicyBulletSection({
	id,
	headingId,
	icon,
	heading,
	lead,
	items,
}: {
	id: string;
	headingId: string;
	icon: LucideIcon;
	heading: string;
	lead: string;
	items: readonly string[];
}) {
	return (
		<PolicySectionShell
			id={id}
			headingId={headingId}
			icon={icon}
			heading={heading}
			lead={lead}
		>
			<ul className="mt-3.5 list-disc space-y-2 pl-5 text-sm leading-relaxed text-ink-2">
				{items.map((item) => (
					<li key={item}>{item}</li>
				))}
			</ul>
		</PolicySectionShell>
	);
}

function MemberVisibilitySection() {
	const { memberVisibility } = privacyCopy.sections;
	return (
		<PolicySectionShell
			id={memberVisibility.id}
			headingId="privacy-sec-2"
			icon={Users}
			heading={memberVisibility.heading}
			lead={memberVisibility.lead}
		>
			<div className="mt-4 rounded-md border border-ok-border bg-ok-bg p-4">
				<h3 className="text-xs font-bold uppercase tracking-wide text-ok-text">
					{copy.consent.visibleHeading}
				</h3>
				<ul className="mt-2 space-y-1.5 text-sm text-ink">
					{CONSENT_COPY_VI.visible.map((v) => (
						<li key={v} className="flex items-start gap-2">
							<Check
								aria-hidden
								className="mt-0.5 size-4 shrink-0 text-ok-text"
							/>
							<span>{v}</span>
						</li>
					))}
				</ul>
			</div>

			<dl className="mt-4 divide-y divide-border-subtle border-t border-border-subtle">
				{memberVisibility.modes.map((mode) => (
					<div key={mode.title} className="py-3.5 first:pt-3.5 last:pb-0">
						<dt className="text-sm font-bold text-ink">{mode.title}</dt>
						<dd className="mt-1 text-sm leading-relaxed text-ink-2">
							{mode.detail}
						</dd>
					</div>
				))}
			</dl>
		</PolicySectionShell>
	);
}

function NeverVisibleSection() {
	const { neverVisible } = privacyCopy.sections;
	return (
		<PolicySectionShell
			id={neverVisible.id}
			headingId="privacy-sec-3"
			icon={EyeOff}
			heading={neverVisible.heading}
			lead={neverVisible.lead}
		>
			<div className="mt-4 rounded-md border border-border bg-subtle p-4">
				<h3 className="text-xs font-bold uppercase tracking-wide text-ink-muted">
					{copy.consent.neverHeading}
				</h3>
				<ul className="mt-2 space-y-1.5 text-sm text-ink">
					{CONSENT_COPY_VI.neverVisible.map((v) => (
						<li key={v} className="flex items-start gap-2">
							<EyeOff
								aria-hidden
								className="mt-0.5 size-4 shrink-0 text-ink-muted"
							/>
							<span>{v}</span>
						</li>
					))}
				</ul>
			</div>

			<p className="mt-3.5 text-sm leading-relaxed text-ink-2">
				{neverVisible.serverNote}
			</p>
		</PolicySectionShell>
	);
}

function DeletionLifecycleSection() {
	const { deletion } = privacyCopy.sections;
	return (
		<PolicySectionShell
			id={deletion.id}
			headingId="privacy-sec-6"
			icon={Trash2}
			heading={deletion.heading}
			lead={deletion.lead}
		>
			<p className="mt-2 text-sm leading-relaxed text-ink-2">
				{privacyCopy.revoke}
			</p>

			<div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
				<div className="rounded-md border border-danger-border bg-danger-bg p-4">
					<h3 className="text-xs font-bold uppercase tracking-wide text-danger-text">
						{deletion.deletedHeading}
					</h3>
					<ul className="mt-2 list-disc space-y-1.5 pl-4 text-sm leading-relaxed text-ink">
						{deletion.deletedItems.map((item) => (
							<li key={item}>{item}</li>
						))}
					</ul>
				</div>

				<div className="rounded-md border border-border bg-subtle p-4">
					<h3 className="text-xs font-bold uppercase tracking-wide text-ink-muted">
						{deletion.retainedHeading}
					</h3>
					<ul className="mt-2 list-disc space-y-1.5 pl-4 text-sm leading-relaxed text-ink-2">
						{deletion.retainedItems.map((item) => (
							<li key={item}>{item}</li>
						))}
					</ul>
				</div>
			</div>

			<p className="mt-4 rounded-md border border-border-subtle bg-subtle p-3.5 text-xs leading-relaxed text-ink-muted">
				{CONSENT_COPY_VI.note}
			</p>
		</PolicySectionShell>
	);
}

function OrganizerContactSection() {
	const { contact } = privacyCopy.sections;
	return (
		<PolicySectionShell
			id={contact.id}
			headingId="privacy-sec-7"
			icon={HelpCircle}
			heading={contact.heading}
			lead={contact.lead}
		>
			<p className="mt-2.5 rounded-md border border-brand-100 bg-tint px-3.5 py-2.5 text-xs font-medium leading-relaxed text-brand-text">
				{contact.privacyTip}
			</p>

			<div className="mt-4 flex flex-wrap gap-2.5">
				<Button asChild variant="outline" size="sm">
					<Link to="/help">
						<HelpCircle aria-hidden />
						<span>{contact.helpCta}</span>
					</Link>
				</Button>
				<Button asChild variant="outline" size="sm">
					<Link to="/me">
						<User aria-hidden />
						<span>{contact.profileCta}</span>
					</Link>
				</Button>
			</div>
		</PolicySectionShell>
	);
}

export function PrivacyPage() {
	const { sections } = privacyCopy;

	return (
		<article aria-labelledby="privacy-title" className="mx-auto max-w-5xl">
			<PrivacyHeader />

			<div className="mt-6 flex flex-col gap-6 lg:grid lg:grid-cols-[260px_1fr] lg:items-start lg:gap-8">
				<PrivacyTableOfContents />

				<div className="flex min-w-0 flex-col gap-5">
					<PolicyBulletSection
						id={sections.collection.id}
						headingId="privacy-sec-1"
						icon={Lock}
						heading={sections.collection.heading}
						lead={sections.collection.lead}
						items={sections.collection.items}
					/>
					<MemberVisibilitySection />
					<NeverVisibleSection />
					<PolicyBulletSection
						id={sections.adminAudit.id}
						headingId="privacy-sec-4"
						icon={FileCheck2}
						heading={sections.adminAudit.heading}
						lead={sections.adminAudit.lead}
						items={sections.adminAudit.items}
					/>
					<PolicyBulletSection
						id={sections.retentionBackup.id}
						headingId="privacy-sec-5"
						icon={Database}
						heading={sections.retentionBackup.heading}
						lead={sections.retentionBackup.lead}
						items={sections.retentionBackup.items}
					/>
					<DeletionLifecycleSection />
					<OrganizerContactSection />
				</div>
			</div>
		</article>
	);
}
