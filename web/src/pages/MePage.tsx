import type { MeResponse, MyBlockItem } from "@shared/me";
import { Ban, CircleAlert, CircleCheck, LogOut, Trash2 } from "lucide-react";
import { type ReactNode, useState } from "react";
import { Link, Navigate, useNavigate } from "react-router";
import { useConsentDialog } from "@/components/ConsentContext";
import { AppealDialog } from "@/components/events/AppealDialog";
import { formatBlockExpiry } from "@/components/events/BlockedBanner";
import { getInitials } from "@/components/Layout";
import { DeleteAccountDialog } from "@/components/me/DeleteAccountDialog";
import { LoadError, Loading } from "@/components/Status";
import { StatusPill } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { copy } from "@/copy";
import { meEventCopy } from "@/copy/me-event";
import { useLogout, useMe } from "@/hooks/useMe";
import { STRAVA_LOGIN_PATH } from "@/lib/api";
import { cn } from "@/lib/utils";

const dateFormat = new Intl.DateTimeFormat("vi-VN", { dateStyle: "long" });

function Row({ label, children }: { label: string; children: ReactNode }) {
	return (
		<div className="flex flex-col gap-1 py-3 sm:flex-row sm:items-center sm:justify-between">
			<dt className="text-sm text-ink-muted">{label}</dt>
			<dd className="text-sm font-medium text-ink">{children}</dd>
		</div>
	);
}

/** Trạng thái dùng icon + chữ, không chỉ dựa vào màu (rule 11 §Accessibility). */
function StatusText({ ok, children }: { ok: boolean; children: ReactNode }) {
	const Icon = ok ? CircleCheck : CircleAlert;
	return (
		<span
			className={cn(
				"inline-flex items-center gap-1.5",
				ok ? "text-ok-text" : "text-warn-text",
			)}
		>
			<Icon aria-hidden className="size-4" />
			{children}
		</span>
	);
}

function ActiveBlockCard({
	block,
	onOpenAppeal,
}: {
	block: MyBlockItem;
	onOpenAppeal: (block: MyBlockItem) => void;
}) {
	const scopeLabel =
		block.scope === "global"
			? meEventCopy.meBlocks.scopeGlobal
			: (block.event_name ??
				block.event_slug ??
				meEventCopy.meBlocks.scopeEventFallback);

	const heading =
		block.scope === "global"
			? meEventCopy.meBlocks.headingGlobal
			: meEventCopy.meBlocks.headingEvent(scopeLabel);

	const publicReason =
		block.reason_public.trim() || meEventCopy.blocked.defaultReason;

	return (
		<div
			role="alert"
			className="flex flex-col gap-3 rounded-lg border border-danger-border bg-danger-bg px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between"
		>
			<div className="flex items-start gap-2.5">
				<Ban
					aria-hidden
					className="mt-0.5 size-4.5 shrink-0 text-danger-text"
				/>
				<div className="min-w-0">
					<p className="text-sm font-bold text-danger-text">{heading}</p>
					<p className="mt-1 text-xs leading-relaxed text-ink-2">
						<span>{meEventCopy.meBlocks.scopeLabel} </span>
						<strong className="font-semibold text-ink">{scopeLabel}</strong>
						{" · "}
						<span>{meEventCopy.meBlocks.reasonLabel} </span>
						<strong className="font-semibold text-ink">{publicReason}</strong>
						{" · "}
						{block.expires_at !== null ? (
							<span className="tabular-nums">
								{meEventCopy.meBlocks.expiresLabel(
									formatBlockExpiry(block.expires_at),
								)}
							</span>
						) : (
							<span>{meEventCopy.meBlocks.permanentNote}</span>
						)}
						{" · "}
						<Link
							to="/help"
							className="font-semibold text-danger-text underline underline-offset-4 hover:opacity-80"
						>
							{meEventCopy.blocked.helpLink}
						</Link>
					</p>
				</div>
			</div>

			<div className="shrink-0">
				{block.appeal_status === "open" ? (
					<StatusPill status="warn">
						{meEventCopy.blocked.appealOpenBadge}
					</StatusPill>
				) : block.appeal_status === "rejected" ? (
					<StatusPill status="danger">
						{meEventCopy.blocked.appealRejectedBadge}
					</StatusPill>
				) : block.appeal_status === "accepted" ? (
					<StatusPill status="ok">
						{meEventCopy.blocked.appealAcceptedBadge}
					</StatusPill>
				) : (
					<Button
						variant="outline"
						size="sm"
						onClick={() => onOpenAppeal(block)}
					>
						{meEventCopy.blocked.appealCta}
					</Button>
				)}
			</div>
		</div>
	);
}

function Profile({ me }: { me: MeResponse }) {
	const navigate = useNavigate();
	const logout = useLogout();
	const { openConsentDialog } = useConsentDialog();

	const [appealBlock, setAppealBlock] = useState<MyBlockItem | null>(null);
	const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);

	const onLogout = () => {
		logout.mutate(undefined, {
			onSuccess: () => navigate("/", { replace: true }),
		});
	};

	const activeBlocks = me.blocks ?? [];

	return (
		<section
			aria-labelledby="me-title"
			className="mx-auto max-w-2xl rounded-lg border border-border bg-surface p-6 shadow-sm sm:p-8"
		>
			<div className="flex items-center gap-4">
				{me.avatar_url ? (
					<img
						src={me.avatar_url}
						alt={copy.me.avatarAlt(me.display_name)}
						width={64}
						height={64}
						className="size-16 rounded-full object-cover"
						referrerPolicy="no-referrer"
					/>
				) : (
					<div
						aria-hidden
						className="flex size-16 items-center justify-center rounded-full border border-brand-100 bg-tint text-xl font-bold text-brand-text"
					>
						{getInitials(me.display_name)}
					</div>
				)}
				<div>
					<p className="text-sm text-ink-muted">{copy.me.title}</p>
					<h1
						id="me-title"
						className="font-display text-2xl font-extrabold tracking-tight text-ink"
					>
						{me.display_name}
					</h1>
				</div>
			</div>

			{activeBlocks.length > 0 && (
				<div className="mt-5 flex flex-col gap-3">
					<h2 className="text-xs font-bold uppercase tracking-wide text-danger-text">
						{meEventCopy.meBlocks.sectionHeading}
					</h2>
					{activeBlocks.map((block) => (
						<ActiveBlockCard
							key={block.id}
							block={block}
							onOpenAppeal={(selected) => setAppealBlock(selected)}
						/>
					))}
				</div>
			)}

			<dl className="mt-6 divide-y divide-border border-y border-border">
				<Row label={copy.me.roleLabel}>{copy.me.role[me.role]}</Row>
				<Row label={copy.me.sexLabel}>
					{me.sex ? copy.me.sex[me.sex] : copy.me.sex.unknown}
				</Row>
				<Row label={copy.me.scopeLabel}>
					<div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
						<StatusText ok={me.scope_ok}>
							{me.scope_ok ? copy.me.scopeOk : copy.me.scopeMissing}
						</StatusText>
						{!me.scope_ok && (
							<Link
								to="/help"
								className="text-xs font-semibold text-brand-text underline underline-offset-4 hover:opacity-80"
							>
								{copy.me.scopeHelpLink}
							</Link>
						)}
					</div>
				</Row>
				<Row label={copy.me.consentLabel}>
					<StatusText ok={me.consent_at !== null}>
						{me.consent_at !== null
							? copy.me.consentGiven(
									dateFormat.format(new Date(me.consent_at * 1000)),
								)
							: copy.me.consentMissing}
					</StatusText>
				</Row>
			</dl>

			<div className="mt-6 flex flex-wrap items-center justify-between gap-2">
				<div className="flex flex-wrap gap-2">
					{!me.scope_ok && (
						<Button asChild>
							<a href={STRAVA_LOGIN_PATH}>{copy.me.reconnect}</a>
						</Button>
					)}
					{me.consent_at === null && (
						<Button variant="outline" onClick={openConsentDialog}>
							{copy.me.consentOpen}
						</Button>
					)}
					<Button
						variant="outline"
						onClick={onLogout}
						disabled={logout.isPending}
					>
						<LogOut aria-hidden />
						{logout.isPending ? copy.me.loggingOut : copy.me.logout}
					</Button>
				</div>

				<Button
					variant="outline"
					onClick={() => setDeleteDialogOpen(true)}
					className="border-danger-border text-danger-text hover:bg-danger-bg"
				>
					<Trash2 aria-hidden />
					<span>{meEventCopy.deleteAccount.triggerCta}</span>
				</Button>
			</div>

			{appealBlock && appealBlock.appeal_status === null && (
				<AppealDialog
					open={appealBlock !== null}
					onOpenChange={(open) => {
						if (!open) setAppealBlock(null);
					}}
					block={appealBlock}
				/>
			)}

			<DeleteAccountDialog
				open={deleteDialogOpen}
				onOpenChange={setDeleteDialogOpen}
			/>
		</section>
	);
}

export function MePage() {
	const me = useMe();
	if (me.isPending) return <Loading />;
	if (me.isError) return <LoadError />;
	if (!me.data) return <Navigate to="/" replace />;
	return <Profile me={me.data} />;
}
