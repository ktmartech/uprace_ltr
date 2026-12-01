import { Link, NavLink, Outlet } from "react-router";
import { PoweredByStrava } from "@/components/StravaBrand";
import { copy } from "@/copy";
import { cn } from "@/lib/utils";

const navClass = ({ isActive }: { isActive: boolean }) =>
	cn(
		"rounded-control px-3 py-2 text-sm font-medium",
		isActive
			? "bg-brand-50 text-brand-700"
			: "text-ink-secondary hover:text-ink",
	);

export function Layout() {
	return (
		<div className="flex min-h-dvh flex-col">
			<a
				href="#main"
				className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-50 focus:rounded-control focus:bg-surface focus:px-4 focus:py-2"
			>
				Bỏ qua tới nội dung
			</a>
			<header className="border-b border-line bg-surface">
				<div className="mx-auto flex h-16 max-w-3xl items-center justify-between px-4">
					<Link
						to="/"
						className="text-lg font-extrabold tracking-tight text-ink"
					>
						{copy.appName}
					</Link>
					<nav aria-label="Chính" className="flex gap-1">
						<NavLink to="/" end className={navClass}>
							{copy.nav.home}
						</NavLink>
						<NavLink to="/me" className={navClass}>
							{copy.nav.me}
						</NavLink>
					</nav>
				</div>
			</header>

			<main id="main" className="mx-auto w-full max-w-3xl flex-1 px-4 py-8">
				<Outlet />
			</main>

			<footer className="border-t border-line bg-surface">
				<div className="mx-auto flex max-w-3xl flex-wrap items-center justify-between gap-3 px-4 py-5 text-sm text-ink-muted">
					{/* Logo Strava bắt buộc theo Strava API Agreement/Brand Guidelines — không gỡ. */}
					<PoweredByStrava />
					<div className="flex items-center gap-4">
						<span>{copy.common.credit}</span>
						<Link
							to="/privacy"
							className="underline underline-offset-4 hover:text-ink"
						>
							{copy.nav.privacy}
						</Link>
					</div>
				</div>
			</footer>
		</div>
	);
}
