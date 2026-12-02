import { useParams } from "react-router";
import { copy } from "@/copy";

function StubCard({ title, detail }: { title: string; detail?: string }) {
	return (
		<section className="rounded-lg border border-border bg-surface p-6 shadow-sm sm:p-8">
			<h1 className="font-display text-2xl font-extrabold tracking-tight text-ink">
				{title}
			</h1>
			{detail && <p className="mt-2 text-sm text-ink-2">{detail}</p>}
		</section>
	);
}

/** Route khung chờ T3.12 thay thế bằng màn hình đầy đủ. */
export function EventsPageStub() {
	return (
		<StubCard
			title={copy.shell.stubs.eventsTitle}
			detail={copy.shell.stubs.eventsLead}
		/>
	);
}

export function EventDetailPageStub() {
	const { slug } = useParams<{ slug: string }>();
	return <StubCard title={copy.shell.stubs.eventDetailTitle} detail={slug} />;
}

export function EventJoinPageStub() {
	const { slug } = useParams<{ slug: string }>();
	return <StubCard title={copy.shell.stubs.joinTitle} detail={slug} />;
}

export function EventLeaderboardPageStub() {
	const { slug } = useParams<{ slug: string }>();
	return <StubCard title={copy.shell.stubs.leaderboardTitle} detail={slug} />;
}

export function EventTeamPageStub() {
	const { slug, id } = useParams<{ slug: string; id: string }>();
	return (
		<StubCard
			title={copy.shell.stubs.teamDetailTitle}
			detail={slug && id ? `${slug} · #${id}` : slug}
		/>
	);
}

export function EventMyProgressPageStub() {
	const { slug } = useParams<{ slug: string }>();
	return <StubCard title={copy.shell.stubs.myProgressTitle} detail={slug} />;
}
