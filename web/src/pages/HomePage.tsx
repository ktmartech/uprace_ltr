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
	// Đã đăng nhập → admin vào thẳng `/admin/events`, thành viên vào `/events` (docs/20 T4.14, docs/19 §8.16).
	if (me.data) {
		return (
			<Navigate
				to={me.data.role === "admin" ? "/admin/events" : "/events"}
				replace
			/>
		);
	}

	return (
		<section
			aria-labelledby="home-title"
			className="mx-auto max-w-2xl rounded-xl border border-border bg-surface p-6 shadow-md sm:p-10"
		>
			<h1
				id="home-title"
				className="font-display text-3xl font-extrabold tracking-tight text-ink sm:text-4xl"
			>
				{copy.home.title}
			</h1>
			<p className="mt-3 text-ink-2">{copy.home.lead}</p>

			{errorMessage && (
				<div
					role="alert"
					className="mt-5 flex gap-2 rounded-md border border-warn-border bg-warn-bg p-3 text-sm text-warn-text"
				>
					<CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
					<div className="min-w-0">
						<p>{errorMessage}</p>
						<p className="mt-1 text-xs">
							<Link
								to="/help"
								className="font-semibold underline underline-offset-4 hover:opacity-80"
							>
								{copy.home.authErrorHelpLink}
							</Link>
						</p>
					</div>
				</div>
			)}

			<ul className="mt-5 list-disc space-y-1.5 pl-5 text-sm text-ink-2">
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
