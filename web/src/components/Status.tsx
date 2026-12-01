import { copy } from "@/copy";

export function Loading() {
	return (
		<p role="status" className="text-ink-muted">
			{copy.common.loading}
		</p>
	);
}

export function LoadError() {
	return (
		<p
			role="alert"
			className="rounded-control border border-danger-border bg-danger-bg p-4 text-danger-text"
		>
			{copy.common.loadFailed}
		</p>
	);
}
