import { CircleAlert } from "lucide-react";
import { Link, Navigate, useSearchParams } from "react-router";
import { LoadError, Loading } from "@/components/Status";
import { ConnectWithStravaButton } from "@/components/StravaBrand";
import { type AuthErrorCode, copy } from "@/copy";
import { useMe } from "@/hooks/useMe";

function authErrorMessage(code: string | null): string | null {
	if (code === null) return null;
	return code in copy.authError
		? copy.authError[code as AuthErrorCode]
		: copy.authError.unknown;
}

export function HomePage() {
	const me = useMe();
	const [params] = useSearchParams();
	const errorMessage = authErrorMessage(params.get("auth_error"));

	if (me.isPending) return <Loading />;
	if (me.isError) return <LoadError />;
	if (me.data) return <Navigate to="/me" replace />;

	return (
		<section
			aria-labelledby="home-title"
			className="rounded-card border border-line bg-surface p-6 shadow-card sm:p-8"
		>
			<h1
				id="home-title"
				className="text-3xl font-extrabold tracking-tight text-ink"
			>
				{copy.home.title}
			</h1>
			<p className="mt-3 text-ink-secondary">{copy.home.lead}</p>

			{errorMessage && (
				<p
					role="alert"
					className="mt-5 flex gap-2 rounded-control border border-warn-border bg-warn-bg p-3 text-sm text-warn-text"
				>
					<CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
					<span>{errorMessage}</span>
				</p>
			)}

			<ul className="mt-5 list-disc space-y-1 pl-5 text-sm text-ink-secondary">
				{copy.home.points.map((p) => (
					<li key={p}>{p}</li>
				))}
			</ul>

			<div className="mt-6">
				<ConnectWithStravaButton />
			</div>
			<p className="mt-4 text-xs text-ink-muted">
				{copy.home.termsPrefix}{" "}
				<Link
					to="/privacy"
					className="underline underline-offset-4 hover:text-ink"
				>
					{copy.home.privacyLink}
				</Link>
				.
			</p>
		</section>
	);
}
