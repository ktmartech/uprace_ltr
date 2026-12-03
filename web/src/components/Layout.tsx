import type { EventSummary } from "@shared/events";
import { useQuery } from "@tanstack/react-query";
import { Activity, Calendar, Shield, Trophy, User } from "lucide-react";
import {
	lazy,
	Suspense,
	useCallback,
	useEffect,
	useMemo,
	useState,
} from "react";
import { Link, Outlet, useLocation, useParams } from "react-router";
import { ConsentDialogContext } from "@/components/ConsentContext";
import {
	type LiveConnectionStatus,
	LiveStatusProvider,
	useLiveStatus,
} from "@/components/LiveStatusContext";
import {
	ConnectWithStravaButton,
	PoweredByStrava,
} from "@/components/StravaBrand";
import { copy } from "@/copy";
import { useMe } from "@/hooks/useMe";
import { ApiError, eventKeys, fetchEvents, onConsentRequired } from "@/lib/api";
import { cn } from "@/lib/utils";

const LazyConsentDialog = lazy(async () => ({
	default: (await import("@/components/ConsentDialog")).ConsentDialog,
}));

const LazyAdminNavBadge = lazy(async () => ({
	default: (await import("@/components/admin/AdminNavBadge")).AdminNavBadge,
}));

/** Chọn giải mặc định theo độ ưu tiên trạng thái (ưu tiên giải đã tham gia nếu cùng mức). */
function pickDefaultEventSlug(events: readonly EventSummary[]): string | null {
	const preferredStatuses: readonly EventSummary["status"][] = [
		"running",
		"grace",
		"awaiting_finalize",
		"finalized",
	];
	for (const status of preferredStatuses) {
		const joined = events.find((ev) => ev.status === status && ev.joined);
		if (joined) return joined.slug;
		const found = events.find((ev) => ev.status === status);
		if (found) return found.slug;
	}
	const anyJoined = events.find((ev) => ev.joined);
	if (anyJoined) return anyJoined.slug;
	return events[0]?.slug ?? null;
}

/** Rút 2 chữ cái đầu từ tên hiển thị (vd "Nguyễn Tất Thủy" → "NT", "Lan" → "LA"). */
export function getInitials(displayName: string): string {
	const parts = displayName.trim().split(/\s+/).filter(Boolean);
	if (parts.length === 0) return "UR";
	if (parts.length === 1) {
		return [...(parts[0] ?? "")].slice(0, 2).join("").toUpperCase();
	}
	const first = [...(parts[0] ?? "")][0] ?? "";
	const last = [...(parts[parts.length - 1] ?? "")][0] ?? "";
	return `${first}${last}`.toUpperCase();
}

export interface UserAvatarProps {
	src: string | null | undefined;
	alt?: string;
	width: number;
	height: number;
	imgClassName: string;
	fallbackClassName: string;
	iconClassName?: string;
	lazy?: boolean;
}

/** Avatar người dùng với fallback tự động sang icon `User` khi thiếu URL hoặc tải ảnh lỗi. */
export function UserAvatar({
	src,
	alt = "",
	width,
	height,
	imgClassName,
	fallbackClassName,
	iconClassName = "size-4",
	lazy: lazyLoad = false,
}: UserAvatarProps) {
	const [failedSrc, setFailedSrc] = useState<string | null>(null);
	const trimmedSrc = src?.trim() || null;
	const showImg = trimmedSrc !== null && failedSrc !== trimmedSrc;

	if (showImg) {
		return (
			<img
				src={trimmedSrc}
				alt={alt}
				aria-hidden={alt === "" ? true : undefined}
				width={width}
				height={height}
				loading={lazyLoad ? "lazy" : undefined}
				decoding={lazyLoad ? "async" : undefined}
				referrerPolicy="no-referrer"
				onError={() => setFailedSrc(trimmedSrc)}
				className={imgClassName}
			/>
		);
	}

	return (
		<span
			aria-hidden
			data-testid="avatar-user-fallback"
			className={fallbackClassName}
		>
			<User aria-hidden className={iconClassName} />
		</span>
	);
}

function LiveIndicator({ status }: { status: LiveConnectionStatus }) {
	if (status === "ws") {
		return (
			<output
				aria-live="polite"
				title={copy.shell.live.liveWsTitle}
				className="hidden items-center gap-1.5 rounded-pill border border-ok-border bg-ok-bg px-2.5 py-1 text-xs font-semibold text-ok-text sm:inline-flex"
			>
				<span aria-hidden className="size-2 animate-pulse rounded-full bg-ok" />
				<span>{copy.shell.live.liveWs}</span>
			</output>
		);
	}
	if (status === "polling") {
		return (
			<output
				aria-live="polite"
				title={copy.shell.live.livePollingTitle}
				className="hidden items-center gap-1.5 rounded-pill border border-border bg-muted px-2.5 py-1 text-xs font-semibold text-ink-2 sm:inline-flex"
			>
				<span aria-hidden className="size-2 rounded-full bg-ink-faint" />
				<span>{copy.shell.live.livePolling}</span>
			</output>
		);
	}
	return null;
}

function DeferredToaster() {
	const [ToasterComp, setToasterComp] = useState<
		typeof import("sonner").Toaster | null
	>(null);

	useEffect(() => {
		let active = true;
		const timer = setTimeout(() => {
			import("sonner").then((mod) => {
				if (active) setToasterComp(() => mod.Toaster);
			});
		}, 120);
		return () => {
			active = false;
			clearTimeout(timer);
		};
	}, []);

	if (!ToasterComp) return null;
	return <ToasterComp position="bottom-right" closeButton />;
}

function ShellContent() {
	const me = useMe();
	const { status } = useLiveStatus();
	const { pathname, search } = useLocation();
	const { slug } = useParams<{ slug?: string }>();

	const [dismissedUserId, setDismissedUserId] = useState<number | null>(null);
	const [manualConsentOpen, setManualConsentOpen] = useState(false);

	useEffect(() => {
		return onConsentRequired(() => {
			setManualConsentOpen(true);
		});
	}, []);

	const signedIn = me.data ?? null;
	const isPublicDocRoute = pathname === "/privacy" || pathname === "/help";
	const canShowConsent = me.isPending || signedIn !== null;
	const autoConsentOpen =
		!isPublicDocRoute &&
		signedIn !== null &&
		signedIn.consent_at === null &&
		dismissedUserId !== signedIn.id;
	const shouldMountConsent =
		canShowConsent && (manualConsentOpen || autoConsentOpen);
	const consentOpen = canShowConsent && (manualConsentOpen || autoConsentOpen);

	const handleConsentOpenChange = useCallback(
		(nextOpen: boolean) => {
			if (nextOpen) {
				setManualConsentOpen(true);
				return;
			}
			setManualConsentOpen(false);
			if (signedIn) {
				setDismissedUserId(signedIn.id);
			}
		},
		[signedIn],
	);

	const openConsentDialog = useCallback(() => {
		setManualConsentOpen(true);
	}, []);

	const consentCtx = useMemo(
		() => ({ openConsentDialog }),
		[openConsentDialog],
	);

	const searchParams = new URLSearchParams(search);
	const tab = searchParams.get("tab");
	const eventParamSlug = searchParams.get("event")?.trim() || null;
	const explicitSlug = slug ?? eventParamSlug;
	const isAdmin = signedIn?.role === "admin";

	const canResolveDefaultEvent =
		explicitSlug === null &&
		!isPublicDocRoute &&
		!me.isPending &&
		signedIn !== null &&
		signedIn.consent_at !== null;

	const eventsQuery = useQuery({
		queryKey: eventKeys.list(),
		queryFn: fetchEvents,
		enabled: canResolveDefaultEvent,
		retry: (failureCount, error) => {
			if (error instanceof ApiError && error.status < 500) return false;
			return failureCount < 1;
		},
	});

	const defaultSlug = useMemo(
		() => pickDefaultEventSlug(eventsQuery.data?.events ?? []),
		[eventsQuery.data?.events],
	);
	const activeSlug = explicitSlug ?? defaultSlug;
	const encodedActiveSlug = activeSlug ? encodeURIComponent(activeSlug) : null;

	const leaderboardTo = encodedActiveSlug
		? `/events/${encodedActiveSlug}/leaderboard`
		: "/events";
	const activityLogTo = encodedActiveSlug
		? `/activities?event=${encodedActiveSlug}`
		: "/activities";
	const myProgressTo = encodedActiveSlug
		? `/events/${encodedActiveSlug}/me`
		: "/events";

	const isLeaderboardActive =
		pathname.endsWith("/leaderboard") ||
		pathname.includes("/teams/") ||
		(Boolean(slug) && pathname === `/events/${slug}` && tab === "board");

	const isActivityLogActive = pathname.startsWith("/activities");
	const isAdminActive = pathname.startsWith("/admin");
	const isMeProfileActive = pathname === "/me";

	const isMyProgressActive =
		(Boolean(slug) && pathname === `/events/${slug}/me`) ||
		(Boolean(slug) &&
			pathname === `/events/${slug}` &&
			(tab === "me" || tab === "my-log"));

	const isEventsActive =
		pathname === "/events" ||
		(Boolean(slug) &&
			!isLeaderboardActive &&
			!isMyProgressActive &&
			pathname.startsWith("/events/"));

	const desktopItemClass = (active: boolean) =>
		cn(
			"inline-flex items-center gap-2 rounded-md px-3.5 py-2 text-sm font-semibold transition-colors duration-[var(--duration-fast)]",
			active
				? "bg-tint text-brand-text"
				: "text-ink-2 hover:bg-muted hover:text-ink",
		);

	const mobileItemClass = (active: boolean) =>
		cn(
			"relative flex flex-col items-center justify-center gap-1 text-xs font-semibold transition-colors duration-[var(--duration-fast)]",
			active
				? "text-brand-text before:absolute before:top-0 before:h-[3px] before:w-7 before:rounded-b-xs before:bg-brand-text"
				: "text-ink-muted hover:text-ink",
		);

	return (
		<ConsentDialogContext.Provider value={consentCtx}>
			<div className="flex min-h-dvh flex-col pb-[calc(var(--spacing-mobile-nav)+env(safe-area-inset-bottom,0px))] lg:pb-0">
				<a
					href="#main"
					className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-md focus:border focus:border-border focus:bg-surface focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:text-ink focus:shadow-md"
				>
					{copy.shell.skipToMain}
				</a>

				<header className="sticky top-0 z-30 h-header border-b border-border bg-surface/90 backdrop-blur-md">
					<div className="mx-auto flex h-full w-full max-w-[var(--container-max)] items-center justify-between gap-4 px-4 md:px-6">
						<Link
							to={signedIn ? "/events" : "/"}
							aria-label={copy.shell.brandAriaLabel}
							className="inline-flex items-center gap-2.5 font-display text-lg font-extrabold tracking-tight text-ink"
						>
							<span
								aria-hidden
								className="grid size-9 place-items-center rounded-sm bg-linear-to-br from-brand-600 to-brand-800 text-sm font-extrabold tracking-tight text-white shadow-xs"
							>
								{copy.shell.brandMark}
							</span>
							<span>{copy.appName}</span>
						</Link>

						<nav
							aria-label={copy.shell.desktopNavLabel}
							className="hidden items-center gap-1 lg:flex"
						>
							<Link
								to="/events"
								aria-current={isEventsActive ? "page" : undefined}
								className={desktopItemClass(isEventsActive)}
							>
								<Calendar aria-hidden className="size-4" />
								<span>{copy.shell.desktopNav.events}</span>
							</Link>
							<Link
								to={leaderboardTo}
								aria-current={isLeaderboardActive ? "page" : undefined}
								className={desktopItemClass(isLeaderboardActive)}
							>
								<Trophy aria-hidden className="size-4" />
								<span>{copy.shell.desktopNav.leaderboard}</span>
							</Link>
							<Link
								to={activityLogTo}
								aria-current={isActivityLogActive ? "page" : undefined}
								className={desktopItemClass(isActivityLogActive)}
							>
								<Activity aria-hidden className="size-4" />
								<span>{copy.shell.desktopNav.activityLog}</span>
							</Link>
							<Link
								to={myProgressTo}
								aria-current={isMyProgressActive ? "page" : undefined}
								className={desktopItemClass(isMyProgressActive)}
							>
								<User aria-hidden className="size-4" />
								<span>{copy.shell.desktopNav.myProgress}</span>
							</Link>
							{isAdmin && (
								<Link
									to="/admin/events"
									aria-current={isAdminActive ? "page" : undefined}
									className={desktopItemClass(isAdminActive)}
								>
									<Shield aria-hidden className="size-4" />
									<span>{copy.shell.desktopNav.manageEvents}</span>
									<Suspense fallback={null}>
										<LazyAdminNavBadge />
									</Suspense>
								</Link>
							)}
						</nav>

						<div className="flex items-center gap-2.5">
							{signedIn ? (
								<>
									<LiveIndicator status={status} />
									<Link
										to="/me"
										aria-current={isMeProfileActive ? "page" : undefined}
										className={cn(
											"inline-flex items-center gap-2 rounded-pill border py-1 pl-1 pr-3 text-sm font-semibold transition-colors duration-[var(--duration-fast)]",
											isMeProfileActive
												? "border-brand-600 bg-tint text-brand-text"
												: "border-border bg-surface text-ink hover:bg-subtle",
										)}
									>
										<UserAvatar
											src={signedIn.avatar_url}
											width={30}
											height={30}
											imgClassName="size-7.5 rounded-full object-cover"
											fallbackClassName="grid size-7.5 place-items-center rounded-full border border-brand-100 bg-tint text-brand-text"
											iconClassName="size-4"
										/>
										<span className="max-w-36 truncate">
											{signedIn.display_name}
										</span>
									</Link>
								</>
							) : (
								!me.isPending && <ConnectWithStravaButton compact />
							)}
						</div>
					</div>
				</header>

				<main
					id="main"
					className="mx-auto w-full max-w-[var(--container-max)] flex-1 px-4 py-6 md:px-6 md:py-8"
				>
					<Outlet />
				</main>

				<footer className="mt-8 border-t border-border bg-surface/70">
					<div className="mx-auto flex w-full max-w-[var(--container-max)] flex-wrap items-center justify-between gap-3 px-4 py-5 text-xs text-ink-muted md:px-6">
						<div className="flex flex-wrap items-center gap-x-2 gap-y-1">
							<strong className="font-bold text-ink">{copy.appName}</strong>
							<span aria-hidden>·</span>
							<span>{copy.shell.footer.compliance}</span>
						</div>
						<div className="flex flex-wrap items-center gap-4">
							<Link
								to="/help"
								className="font-medium underline underline-offset-4 hover:text-ink"
							>
								{copy.nav.help}
							</Link>
							<Link
								to="/privacy"
								className="font-medium underline underline-offset-4 hover:text-ink"
							>
								{copy.nav.privacy}
							</Link>
							<span>{copy.common.credit}</span>
							{/* Logo Strava bắt buộc theo Strava API Agreement/Brand Guidelines — không gỡ. */}
							<PoweredByStrava />
						</div>
					</div>
				</footer>

				<nav
					aria-label={copy.shell.mobileNavLabel}
					className={cn(
						"fixed inset-x-0 bottom-0 z-35 grid h-[calc(var(--spacing-mobile-nav)+env(safe-area-inset-bottom,0px))] border-t border-border bg-surface/95 pb-[env(safe-area-inset-bottom,0px)] backdrop-blur-md lg:hidden",
						isAdmin ? "grid-cols-5" : "grid-cols-4",
					)}
				>
					<Link
						to="/events"
						aria-current={isEventsActive ? "page" : undefined}
						className={mobileItemClass(isEventsActive)}
					>
						<Calendar aria-hidden className="size-5" />
						<span>{copy.shell.mobileNav.events}</span>
					</Link>
					<Link
						to={leaderboardTo}
						aria-current={isLeaderboardActive ? "page" : undefined}
						className={mobileItemClass(isLeaderboardActive)}
					>
						<Trophy aria-hidden className="size-5" />
						<span>{copy.shell.mobileNav.boards}</span>
					</Link>
					<Link
						to={activityLogTo}
						aria-current={isActivityLogActive ? "page" : undefined}
						className={mobileItemClass(isActivityLogActive)}
					>
						<Activity aria-hidden className="size-5" />
						<span>{copy.shell.mobileNav.activities}</span>
					</Link>
					<Link
						to={myProgressTo}
						aria-current={isMyProgressActive ? "page" : undefined}
						className={mobileItemClass(isMyProgressActive)}
					>
						<User aria-hidden className="size-5" />
						<span>{copy.shell.mobileNav.mine}</span>
					</Link>
					{isAdmin && (
						<Link
							to="/admin/events"
							aria-current={isAdminActive ? "page" : undefined}
							className={mobileItemClass(isAdminActive)}
						>
							<Shield aria-hidden className="size-5" />
							<span>{copy.shell.mobileNav.admin}</span>
						</Link>
					)}
				</nav>

				{shouldMountConsent && (
					<Suspense fallback={null}>
						<LazyConsentDialog
							open={consentOpen}
							onOpenChange={handleConsentOpenChange}
						/>
					</Suspense>
				)}

				{signedIn && <DeferredToaster />}
			</div>
		</ConsentDialogContext.Provider>
	);
}

export interface LayoutProps {
	/** Cho phép test truyền trạng thái kết nối ban đầu (`"ws"` / `"polling"`). */
	initialLiveStatus?: LiveConnectionStatus;
}

export function Layout({ initialLiveStatus = "idle" }: LayoutProps = {}) {
	return (
		<LiveStatusProvider initialStatus={initialLiveStatus}>
			<ShellContent />
		</LiveStatusProvider>
	);
}
