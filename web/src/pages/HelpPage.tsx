import {
	OWNER_REASON_GUIDE,
	type OwnerReasonGuideItem,
	type ReasonKind,
} from "@shared/reasons";
import {
	Ban,
	CircleAlert,
	EyeOff,
	HelpCircle,
	Link2,
	type LucideIcon,
	RefreshCw,
	Search,
	ShieldCheck,
	Trash2,
	User,
} from "lucide-react";
import { type ReactNode, useId, useMemo, useState } from "react";
import { Link } from "react-router";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
	SegmentedControl,
	type SegmentedOption,
} from "@/components/ui/segmented-control";
import { helpCopy } from "@/copy/help";

type ReasonGroupFilter = "all" | "reject" | "review" | "other";

const REASON_GROUP_ORDER: readonly ReasonKind[] = [
	"reject",
	"review",
	"duplicate",
	"info",
];

function badgeVariantForReasonKind(
	kind: ReasonKind,
): "danger" | "warn" | "neutral" | "blue" {
	if (kind === "reject") return "danger";
	if (kind === "review") return "warn";
	if (kind === "duplicate") return "neutral";
	return "blue";
}

function matchesReasonSearch(
	item: OwnerReasonGuideItem,
	normalizedQuery: string,
): boolean {
	if (normalizedQuery.length === 0) return true;
	return (
		item.code.toLowerCase().includes(normalizedQuery) ||
		item.labelVi.toLowerCase().includes(normalizedQuery)
	);
}

function HelpSectionShell({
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

function HelpHeader() {
	return (
		<header className="rounded-xl border border-border bg-surface p-6 shadow-xs sm:p-8">
			<div className="flex flex-wrap items-center gap-2">
				<Badge variant="blue">
					<HelpCircle aria-hidden />
					<span>{helpCopy.categoryBadge}</span>
				</Badge>
			</div>
			<h1
				id="help-title"
				className="mt-3 font-display text-2xl font-extrabold tracking-tight text-ink sm:text-3xl"
			>
				{helpCopy.title}
			</h1>
			<p className="mt-3 max-w-3xl text-sm leading-relaxed text-ink-2 sm:text-base">
				{helpCopy.lead}
			</p>
		</header>
	);
}

function HelpTableOfContents() {
	return (
		<nav
			aria-label={helpCopy.tocLabel}
			className="rounded-lg border border-border bg-surface p-4 shadow-xs lg:sticky lg:top-20"
		>
			<p className="text-xs font-bold uppercase tracking-wide text-ink-muted">
				{helpCopy.tocHeading}
			</p>
			<ol className="mt-2.5 flex flex-col gap-1 text-sm">
				{helpCopy.toc.map((item) => (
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

function StravaConnectSection() {
	return (
		<HelpSectionShell
			id={helpCopy.connect.id}
			headingId="help-sec-1"
			icon={Link2}
			heading={helpCopy.connect.heading}
			lead={helpCopy.connect.lead}
		>
			<ol className="mt-3.5 list-decimal space-y-2 pl-5 text-sm leading-relaxed text-ink-2">
				{helpCopy.connect.steps.map((step) => (
					<li key={step}>{step}</li>
				))}
			</ol>

			<div className="mt-4 rounded-md border border-warn-border bg-warn-bg p-4">
				<h3 className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-warn-text">
					<CircleAlert aria-hidden className="size-4 shrink-0" />
					<span>{helpCopy.connect.troubleshootTitle}</span>
				</h3>
				<ul className="mt-2 list-disc space-y-1.5 pl-5 text-sm leading-relaxed text-ink">
					{helpCopy.connect.troubleshootItems.map((item) => (
						<li key={item}>{item}</li>
					))}
				</ul>
			</div>
		</HelpSectionShell>
	);
}

function ReasonKindTable({
	kind,
	items,
}: {
	kind: ReasonKind;
	items: readonly OwnerReasonGuideItem[];
}) {
	if (items.length === 0) return null;
	const groupMeta = helpCopy.reasons.groups[kind];
	const badgeVariant = badgeVariantForReasonKind(kind);

	return (
		<div className="rounded-md border border-border bg-subtle p-4">
			<div className="flex flex-wrap items-center gap-2">
				<Badge variant={badgeVariant}>{groupMeta.badge}</Badge>
				<h3 className="text-sm font-bold text-ink">{groupMeta.title}</h3>
			</div>
			<p className="mt-1.5 text-xs leading-relaxed text-ink-muted">
				{groupMeta.description}
			</p>

			<div className="mt-3 overflow-x-auto rounded-md border border-border bg-surface">
				<table
					aria-label={groupMeta.title}
					className="w-full border-collapse text-left text-sm"
				>
					<thead>
						<tr className="border-b border-border bg-muted/60 text-xs font-bold uppercase tracking-wide text-ink-muted">
							<th scope="col" className="px-3.5 py-2.5 sm:w-64">
								{helpCopy.reasons.colCode}
							</th>
							<th scope="col" className="px-3.5 py-2.5">
								{helpCopy.reasons.colExplanation}
							</th>
						</tr>
					</thead>
					<tbody className="divide-y divide-border-subtle">
						{items.map((item) => (
							<tr key={item.code} className="align-top">
								<td className="px-3.5 py-2.5">
									<code className="inline-block rounded-sm border border-border bg-muted px-2 py-0.5 font-mono text-xs font-bold text-ink">
										{item.code}
									</code>
								</td>
								<td className="px-3.5 py-2.5 text-ink-2">
									<p>{item.labelVi}</p>
									{item.code === "DUPLICATE_OF" && (
										<p className="mt-1 text-xs text-ink-muted">
											{helpCopy.reasons.duplicateParamNote}
										</p>
									)}
								</td>
							</tr>
						))}
					</tbody>
				</table>
			</div>
		</div>
	);
}

function ReasonGuideSection() {
	const searchInputId = useId();
	const [searchQuery, setSearchQuery] = useState("");
	const [groupFilter, setGroupFilter] = useState<ReasonGroupFilter>("all");

	const normalizedQuery = searchQuery.trim().toLowerCase();

	const searchedReasons = useMemo(
		() =>
			OWNER_REASON_GUIDE.filter((item) =>
				matchesReasonSearch(item, normalizedQuery),
			),
		[normalizedQuery],
	);

	const filterOptions: readonly SegmentedOption<ReasonGroupFilter>[] = useMemo(
		() => [
			{
				value: "all",
				label: helpCopy.reasons.filters.all,
				count: searchedReasons.length,
			},
			{
				value: "reject",
				label: helpCopy.reasons.filters.reject,
				count: searchedReasons.filter((r) => r.kind === "reject").length,
			},
			{
				value: "review",
				label: helpCopy.reasons.filters.review,
				count: searchedReasons.filter((r) => r.kind === "review").length,
			},
			{
				value: "other",
				label: helpCopy.reasons.filters.other,
				count: searchedReasons.filter(
					(r) => r.kind === "duplicate" || r.kind === "info",
				).length,
			},
		],
		[searchedReasons],
	);

	const visibleByKind = useMemo(() => {
		const filtered = searchedReasons.filter((item) => {
			if (groupFilter === "all") return true;
			if (groupFilter === "reject") return item.kind === "reject";
			if (groupFilter === "review") return item.kind === "review";
			return item.kind === "duplicate" || item.kind === "info";
		});

		const grouped: Record<ReasonKind, OwnerReasonGuideItem[]> = {
			reject: [],
			review: [],
			duplicate: [],
			info: [],
		};
		for (const item of filtered) {
			grouped[item.kind].push(item);
		}
		return grouped;
	}, [searchedReasons, groupFilter]);

	const totalVisible =
		visibleByKind.reject.length +
		visibleByKind.review.length +
		visibleByKind.duplicate.length +
		visibleByKind.info.length;

	return (
		<HelpSectionShell
			id={helpCopy.reasons.id}
			headingId="help-sec-2"
			icon={ShieldCheck}
			heading={helpCopy.reasons.heading}
			lead={helpCopy.reasons.lead}
		>
			<div className="mt-4 flex flex-col gap-3">
				<div className="relative">
					<label htmlFor={searchInputId} className="sr-only">
						{helpCopy.reasons.searchAriaLabel}
					</label>
					<Search
						aria-hidden
						className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-ink-muted"
					/>
					<input
						id={searchInputId}
						type="search"
						value={searchQuery}
						onChange={(e) => setSearchQuery(e.target.value)}
						placeholder={helpCopy.reasons.searchPlaceholder}
						className="w-full rounded-md border border-border bg-surface py-2 pl-9 pr-3 text-sm text-ink placeholder:text-ink-faint focus:border-brand-600"
					/>
				</div>

				<div>
					<SegmentedControl
						options={filterOptions}
						value={groupFilter}
						onValueChange={setGroupFilter}
						ariaLabel={helpCopy.reasons.filterAriaLabel}
						variant="surface"
						size="sm"
					/>
				</div>
			</div>

			{totalVisible === 0 ? (
				<div className="mt-4 rounded-md border border-dashed border-border bg-subtle p-6 text-center">
					<p className="text-sm text-ink-muted">
						{helpCopy.reasons.emptySearch}
					</p>
					<Button
						variant="outline"
						size="sm"
						className="mt-3"
						onClick={() => {
							setSearchQuery("");
							setGroupFilter("all");
						}}
					>
						{helpCopy.reasons.clearSearch}
					</Button>
				</div>
			) : (
				<div className="mt-4 flex flex-col gap-4">
					{REASON_GROUP_ORDER.map((kind) => (
						<ReasonKindTable
							key={kind}
							kind={kind}
							items={visibleByKind[kind]}
						/>
					))}
				</div>
			)}
		</HelpSectionShell>
	);
}

function HelpBulletSection({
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
		<HelpSectionShell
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
		</HelpSectionShell>
	);
}

function HelpOrderedSection({
	id,
	headingId,
	icon,
	heading,
	lead,
	steps,
}: {
	id: string;
	headingId: string;
	icon: LucideIcon;
	heading: string;
	lead: string;
	steps: readonly string[];
}) {
	return (
		<HelpSectionShell
			id={id}
			headingId={headingId}
			icon={icon}
			heading={heading}
			lead={lead}
		>
			<ol className="mt-3.5 list-decimal space-y-2 pl-5 text-sm leading-relaxed text-ink-2">
				{steps.map((step) => (
					<li key={step}>{step}</li>
				))}
			</ol>
		</HelpSectionShell>
	);
}

function DeleteAccountHelpSection() {
	const { deleteAccount } = helpCopy;
	return (
		<HelpSectionShell
			id={deleteAccount.id}
			headingId="help-sec-6"
			icon={Trash2}
			heading={deleteAccount.heading}
			lead={deleteAccount.lead}
		>
			<ol className="mt-3.5 list-decimal space-y-2 pl-5 text-sm leading-relaxed text-ink-2">
				{deleteAccount.steps.map((step) => (
					<li key={step}>{step}</li>
				))}
			</ol>
			<p className="mt-3.5 text-xs leading-relaxed text-ink-muted">
				{deleteAccount.footerNote}
			</p>

			<div className="mt-4 flex flex-wrap gap-2.5">
				<Button asChild variant="outline" size="sm">
					<Link to="/privacy">
						<ShieldCheck aria-hidden />
						<span>{deleteAccount.privacyLinkCta}</span>
					</Link>
				</Button>
				<Button asChild variant="outline" size="sm">
					<Link to="/me">
						<User aria-hidden />
						<span>{deleteAccount.profileLinkCta}</span>
					</Link>
				</Button>
			</div>
		</HelpSectionShell>
	);
}

export function HelpPage() {
	return (
		<article aria-labelledby="help-title" className="mx-auto max-w-5xl">
			<HelpHeader />

			<div className="mt-6 flex flex-col gap-6 lg:grid lg:grid-cols-[260px_1fr] lg:items-start lg:gap-8">
				<HelpTableOfContents />

				<div className="flex min-w-0 flex-col gap-5">
					<StravaConnectSection />
					<ReasonGuideSection />
					<HelpBulletSection
						id={helpCopy.resync.id}
						headingId="help-sec-3"
						icon={RefreshCw}
						heading={helpCopy.resync.heading}
						lead={helpCopy.resync.lead}
						items={helpCopy.resync.items}
					/>
					<HelpOrderedSection
						id={helpCopy.appeal.id}
						headingId="help-sec-4"
						icon={Ban}
						heading={helpCopy.appeal.heading}
						lead={helpCopy.appeal.lead}
						steps={helpCopy.appeal.steps}
					/>
					<HelpBulletSection
						id={helpCopy.onlyMe.id}
						headingId="help-sec-5"
						icon={EyeOff}
						heading={helpCopy.onlyMe.heading}
						lead={helpCopy.onlyMe.lead}
						items={helpCopy.onlyMe.items}
					/>
					<DeleteAccountHelpSection />
				</div>
			</div>
		</article>
	);
}
