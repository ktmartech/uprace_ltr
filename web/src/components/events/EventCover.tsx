import { useState } from "react";
import { EventArtwork, type EventArtworkProps } from "./EventArtwork";

/** Ảnh bìa do BTC tải lên; chưa có hoặc tải lỗi thì dùng hình vẽ theo loại sự kiện. */
export function EventCover({
	src,
	...artwork
}: EventArtworkProps & { src: string | null }) {
	const [failedSrc, setFailedSrc] = useState<string | null>(null);
	if (src === null || src === failedSrc) {
		return <EventArtwork {...artwork} />;
	}
	return (
		<img
			src={src}
			alt=""
			loading="lazy"
			onError={() => setFailedSrc(src)}
			className="block h-full w-full object-cover"
		/>
	);
}
