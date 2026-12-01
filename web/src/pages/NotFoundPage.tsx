import { Link } from "react-router";
import { copy } from "@/copy";

export function NotFoundPage() {
	return (
		<div className="text-center">
			<h1 className="text-xl font-bold text-ink">{copy.common.notFound}</h1>
			<Link to="/" className="mt-4 inline-block underline underline-offset-4">
				{copy.common.backHome}
			</Link>
		</div>
	);
}
