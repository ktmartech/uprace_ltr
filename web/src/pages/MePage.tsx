import type { MeResponse } from "@shared/me";
import { CircleAlert, CircleCheck, LogOut } from "lucide-react";
import type { ReactNode } from "react";
import { Navigate, useNavigate } from "react-router";
import { useConsentDialog } from "@/components/ConsentContext";
import { getInitials } from "@/components/Layout";
import { LoadError, Loading } from "@/components/Status";
import { Button } from "@/components/ui/button";
import { copy } from "@/copy";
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

function Profile({ me }: { me: MeResponse }) {
	const navigate = useNavigate();
	const logout = useLogout();
	const { openConsentDialog } = useConsentDialog();

	const onLogout = () => {
		logout.mutate(undefined, {
			onSuccess: () => navigate("/", { replace: true }),
		});
	};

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

			<dl className="mt-6 divide-y divide-border border-y border-border">
				<Row label={copy.me.roleLabel}>{copy.me.role[me.role]}</Row>
				<Row label={copy.me.sexLabel}>
					{me.sex ? copy.me.sex[me.sex] : copy.me.sex.unknown}
				</Row>
				<Row label={copy.me.scopeLabel}>
					<StatusText ok={me.scope_ok}>
						{me.scope_ok ? copy.me.scopeOk : copy.me.scopeMissing}
					</StatusText>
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

			<div className="mt-6 flex flex-wrap gap-2">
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
