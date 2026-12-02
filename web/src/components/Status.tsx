import { copy } from "@/copy";

export function Loading() {
	return (
		<p role="status" className="text-sm text-ink-muted">
			{copy.common.loading}
		</p>
	);
}

export function LoadError() {
	return (
		<p
			role="alert"
			className="rounded-md border border-danger-border bg-danger-bg p-4 text-sm text-danger-text"
		>
			{copy.common.loadFailed}
		</p>
	);
}
