import { AppError } from "@shared/errors";
import {
	EVENT_COVER_MAX_BYTES,
	EVENT_COVER_TYPES,
	type EventCoverType,
} from "@shared/event-cover";

const CHUNK_CHARS = 40_000;

/** Cột phụ cho truy vấn sự kiện có bí danh `e`. */
export const COVER_VERSION_COLUMN =
	"(SELECT version FROM event_covers c WHERE c.event_id = e.id) AS cover_version";

export async function loadCoverVersion(
	db: D1Database,
	eventId: number,
): Promise<number | null> {
	const row = await db
		.prepare("SELECT version FROM event_covers WHERE event_id = ?1")
		.bind(eventId)
		.first<{ version: number }>();
	return row?.version ?? null;
}

function matchesSignature(bytes: Uint8Array, type: EventCoverType): boolean {
	const ascii = (from: number, text: string) =>
		[...text].every((ch, i) => bytes[from + i] === ch.charCodeAt(0));
	if (type === "image/jpeg") {
		return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
	}
	return ascii(0, "RIFF") && ascii(8, "WEBP");
}

/** Kiểm lại ở server: đúng loại cho phép, đúng chữ ký tệp, không vượt dung lượng. */
export function parseCoverUpload(
	contentType: string | undefined,
	bytes: Uint8Array,
): EventCoverType {
	const type = EVENT_COVER_TYPES.find((t) => t === contentType);
	if (!type || !matchesSignature(bytes, type)) {
		throw new AppError(
			"VALIDATION_ERROR",
			400,
			"Cover image must be a valid JPEG or WebP file",
		);
	}
	if (bytes.byteLength > EVENT_COVER_MAX_BYTES) {
		throw new AppError(
			"VALIDATION_ERROR",
			400,
			`Cover image exceeds ${EVENT_COVER_MAX_BYTES} bytes`,
		);
	}
	return type;
}

function toBase64(bytes: Uint8Array): string {
	let binary = "";
	for (let i = 0; i < bytes.length; i += 0x8000) {
		binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
	}
	return btoa(binary);
}

export function prepareDeleteCover(
	db: D1Database,
	eventId: number,
): D1PreparedStatement[] {
	return [
		db
			.prepare("DELETE FROM event_cover_chunks WHERE event_id = ?1")
			.bind(eventId),
		db.prepare("DELETE FROM event_covers WHERE event_id = ?1").bind(eventId),
	];
}

export function prepareReplaceCover(
	db: D1Database,
	params: {
		readonly eventId: number;
		readonly type: EventCoverType;
		readonly bytes: Uint8Array;
		readonly version: number;
		readonly adminId: number;
	},
): D1PreparedStatement[] {
	const encoded = toBase64(params.bytes);
	const statements = prepareDeleteCover(db, params.eventId);
	statements.push(
		db
			.prepare(
				"INSERT INTO event_covers (event_id, content_type, byte_size, version, updated_by) VALUES (?1, ?2, ?3, ?4, ?5)",
			)
			.bind(
				params.eventId,
				params.type,
				params.bytes.byteLength,
				params.version,
				params.adminId,
			),
	);
	for (let seq = 0; seq * CHUNK_CHARS < encoded.length; seq++) {
		statements.push(
			db
				.prepare(
					"INSERT INTO event_cover_chunks (event_id, seq, data) VALUES (?1, ?2, ?3)",
				)
				.bind(
					params.eventId,
					seq,
					encoded.slice(seq * CHUNK_CHARS, (seq + 1) * CHUNK_CHARS),
				),
		);
	}
	return statements;
}

export async function coverResponse(
	db: D1Database,
	eventId: number,
	cacheControl: string,
): Promise<Response> {
	const { results } = await db
		.prepare(
			`SELECT c.content_type, k.data
			 FROM event_covers c
			 JOIN event_cover_chunks k ON k.event_id = c.event_id
			 WHERE c.event_id = ?1
			 ORDER BY k.seq`,
		)
		.bind(eventId)
		.all<{ content_type: string; data: string }>();
	const first = results[0];
	if (!first) {
		throw new AppError("NOT_FOUND", 404, "Event has no cover image");
	}
	const binary = atob(results.map((r) => r.data).join(""));
	const bytes = Uint8Array.from(binary, (ch) => ch.charCodeAt(0));
	return new Response(bytes, {
		headers: {
			"Content-Type": first.content_type,
			"Cache-Control": cacheControl,
		},
	});
}
