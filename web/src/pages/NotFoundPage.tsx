import { Link } from "react-router";
import { copy } from "@/copy";

export function NotFoundPage() {
	return (
		<div className="py-12 text-center">
			<h1 className="font-display text-xl font-bold text-ink">
				{copy.common.notFound}
			</h1>
			<Link
				to="/"
				className="mt-4 inline-block text-sm font-semibold text-brand-text underline underline-offset-4 hover:opacity-80"
			>
				{copy.common.backHome}
			</Link>
		</div>
	);
}
