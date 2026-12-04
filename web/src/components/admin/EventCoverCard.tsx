import { ImagePlus, Trash2 } from "lucide-react";
import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { adminCopy } from "@/copy/admin";
import { CoverCropDialog } from "./CoverCropDialog";

const MAX_SOURCE_BYTES = 15 * 1024 * 1024;
const ACCEPTED_TYPES = ["image/jpeg", "image/png", "image/webp"];

export function EventCoverCard({
	previewUrl,
	pendingCreate,
	busy,
	readOnly,
	onPick,
	onRemove,
}: {
	previewUrl: string | null;
	/** Sự kiện chưa tạo: ảnh được giữ tạm và tải lên sau khi lưu. */
	pendingCreate: boolean;
	busy: boolean;
	readOnly: boolean;
	onPick: (blob: Blob) => void;
	onRemove: () => void;
}) {
	const inputRef = useRef<HTMLInputElement>(null);
	const [source, setSource] = useState<ImageBitmap | null>(null);
	const [error, setError] = useState<string | null>(null);
	const copy = adminCopy.cover;

	const closeCrop = () => {
		source?.close();
		setSource(null);
	};

	const handleFile = async (file: File | undefined) => {
		if (!file) return;
		setError(null);
		if (!ACCEPTED_TYPES.includes(file.type) || file.size > MAX_SOURCE_BYTES) {
			setError(copy.invalidFile);
			return;
		}
		try {
			setSource(await createImageBitmap(file));
		} catch {
			setError(copy.invalidFile);
		}
	};

	return (
		<section className="rounded-xl border border-border bg-surface p-5 shadow-xs">
			<h2 className="text-base font-extrabold text-ink">{copy.title}</h2>
			<p className="mt-0.5 text-xs text-ink-muted">
				{pendingCreate ? copy.helpCreate : copy.help}
			</p>

			<div className="mt-4 flex aspect-[16/9] w-full max-w-md items-center justify-center overflow-hidden rounded-lg border border-border-subtle bg-subtle">
				{previewUrl ? (
					<img
						src={previewUrl}
						alt={copy.previewAlt}
						className="h-full w-full object-cover"
					/>
				) : (
					<span className="px-4 text-center text-xs text-ink-muted">
						{copy.empty}
					</span>
				)}
			</div>

			<input
				ref={inputRef}
				type="file"
				accept={ACCEPTED_TYPES.join(",")}
				aria-label={copy.choose}
				className="sr-only"
				tabIndex={-1}
				disabled={readOnly || busy}
				onChange={(e) => {
					void handleFile(e.target.files?.[0]);
					e.target.value = "";
				}}
			/>
			<div className="mt-3 flex flex-wrap gap-2">
				<Button
					variant="outline"
					size="sm"
					disabled={readOnly || busy}
					onClick={() => inputRef.current?.click()}
				>
					<ImagePlus aria-hidden />
					<span>{previewUrl ? copy.replace : copy.choose}</span>
				</Button>
				{previewUrl && (
					<Button
						variant="outline"
						size="sm"
						disabled={readOnly || busy}
						onClick={onRemove}
					>
						<Trash2 aria-hidden />
						<span>{copy.remove}</span>
					</Button>
				)}
			</div>

			{error && (
				<p role="alert" className="mt-2 text-xs font-semibold text-danger-text">
					{error}
				</p>
			)}

			{source && (
				<CoverCropDialog
					image={source}
					onCancel={closeCrop}
					onConfirm={(blob) => {
						closeCrop();
						onPick(blob);
					}}
				/>
			)}
		</section>
	);
}
