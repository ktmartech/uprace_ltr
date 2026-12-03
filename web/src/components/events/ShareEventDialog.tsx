import { Download, Printer, Share2 } from "lucide-react";
import { useId, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { encode, renderSVG } from "uqr";
import { Button } from "@/components/ui/button";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogTitle,
	DialogTrigger,
} from "@/components/ui/dialog";
import { membersCopy } from "@/copy/members";

const QR_OPTIONS = { ecc: "M", border: 2 } as const;
const PNG_MODULE_PX = 16;

function downloadQrPng(url: string, filename: string) {
	const { data, size } = encode(url, QR_OPTIONS);
	const canvas = document.createElement("canvas");
	canvas.width = size * PNG_MODULE_PX;
	canvas.height = size * PNG_MODULE_PX;
	const ctx = canvas.getContext("2d");
	if (!ctx) return;
	ctx.fillStyle = "white";
	ctx.fillRect(0, 0, canvas.width, canvas.height);
	ctx.fillStyle = "black";
	data.forEach((row, y) => {
		row.forEach((dark, x) => {
			if (dark) {
				ctx.fillRect(
					x * PNG_MODULE_PX,
					y * PNG_MODULE_PX,
					PNG_MODULE_PX,
					PNG_MODULE_PX,
				);
			}
		});
	});
	const link = document.createElement("a");
	link.href = canvas.toDataURL("image/png");
	link.download = filename;
	link.click();
}

/** Link + mã QR mời tham gia giải (docs/24 §5.3). QR sinh ngay trên trình duyệt, chỉ chứa URL. */
export function ShareEventDialog({
	slug,
	eventName,
}: {
	slug: string;
	eventName: string;
}) {
	const [open, setOpen] = useState(false);
	const [copyMessage, setCopyMessage] = useState<string | null>(null);
	const inputId = useId();
	const url = `${window.location.origin}/events/${encodeURIComponent(slug)}/join`;
	const qrSrc = useMemo(
		() =>
			open
				? `data:image/svg+xml;charset=utf-8,${encodeURIComponent(renderSVG(url, QR_OPTIONS))}`
				: undefined,
		[open, url],
	);

	const copyLink = async () => {
		try {
			await navigator.clipboard.writeText(url);
			setCopyMessage(membersCopy.share.copied);
		} catch {
			setCopyMessage(membersCopy.share.copyFailed);
		}
	};

	return (
		<Dialog
			open={open}
			onOpenChange={(next) => {
				setOpen(next);
				setCopyMessage(null);
			}}
		>
			<DialogTrigger asChild>
				<Button variant="outline" size="sm">
					<Share2 aria-hidden />
					<span>{membersCopy.share.cta}</span>
				</Button>
			</DialogTrigger>
			<DialogContent>
				<DialogTitle>{membersCopy.share.title}</DialogTitle>
				<DialogDescription className="mt-1.5">
					{membersCopy.share.description}
				</DialogDescription>

				<label
					htmlFor={inputId}
					className="mt-4 block text-xs font-bold text-ink"
				>
					{membersCopy.share.linkLabel}
				</label>
				<div className="mt-1.5 flex gap-2">
					<input
						id={inputId}
						readOnly
						value={url}
						onFocus={(e) => e.currentTarget.select()}
						className="h-10 w-full min-w-0 rounded-md border border-border bg-subtle px-3 text-sm text-ink"
					/>
					<Button variant="primary" onClick={() => void copyLink()}>
						{membersCopy.share.copyLink}
					</Button>
				</div>
				<p role="status" className="mt-1 min-h-4 text-xs text-ink-muted">
					{copyMessage}
				</p>

				<img
					src={qrSrc}
					alt={membersCopy.share.qrAlt(eventName)}
					className="mx-auto mt-2 size-56 rounded-md border border-border bg-white"
				/>

				<div className="mt-4 flex flex-wrap justify-center gap-2">
					<Button
						variant="outline"
						onClick={() => downloadQrPng(url, `qr-${slug}.png`)}
					>
						<Download aria-hidden />
						<span>{membersCopy.share.downloadPng}</span>
					</Button>
					<Button variant="outline" onClick={() => window.print()}>
						<Printer aria-hidden />
						<span>{membersCopy.share.print}</span>
					</Button>
				</div>

				{open &&
					createPortal(
						<div className="print-poster">
							<h1>{eventName}</h1>
							<img src={qrSrc} alt="" />
							<p>{url}</p>
							<ol>
								{membersCopy.share.posterSteps.map((step) => (
									<li key={step}>{step}</li>
								))}
							</ol>
						</div>,
						document.body,
					)}
			</DialogContent>
		</Dialog>
	);
}
