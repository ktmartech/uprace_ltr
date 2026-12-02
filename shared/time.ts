import { z } from "zod";
import { isoDateSchema } from "./primitives.ts";

const formatterCache = new Map<string, Intl.DateTimeFormat>();
const dateOnlyFormatterCache = new Map<string, Intl.DateTimeFormat>();

export function isValidIanaTimeZone(tz: string): boolean {
	if (typeof tz !== "string" || tz.trim().length === 0) {
		return false;
	}
	try {
		new Intl.DateTimeFormat("en-US", { timeZone: tz });
		return true;
	} catch {
		return false;
	}
}

export const ianaTimeZoneSchema = z
	.string({ error: "Timezone must be a string" })
	.trim()
	.min(1, { error: "Timezone must not be empty" })
	.refine(isValidIanaTimeZone, {
		error: "Invalid IANA timezone",
	});

function getPartsFormatter(tz: string): Intl.DateTimeFormat {
	let fmt = formatterCache.get(tz);
	if (!fmt) {
		fmt = new Intl.DateTimeFormat("en-US", {
			timeZone: tz,
			year: "numeric",
			month: "2-digit",
			day: "2-digit",
			hour: "2-digit",
			minute: "2-digit",
			second: "2-digit",
			hourCycle: "h23",
		});
		formatterCache.set(tz, fmt);
	}
	return fmt;
}

function getTimeZoneOffsetMs(utcMs: number, tz: string): number {
	const parts = getPartsFormatter(tz).formatToParts(new Date(utcMs));
	let year = 0;
	let month = 0;
	let day = 0;
	let hour = 0;
	let minute = 0;
	let second = 0;

	for (const part of parts) {
		switch (part.type) {
			case "year":
				year = Number(part.value);
				break;
			case "month":
				month = Number(part.value);
				break;
			case "day":
				day = Number(part.value);
				break;
			case "hour":
				hour = Number(part.value);
				break;
			case "minute":
				minute = Number(part.value);
				break;
			case "second":
				second = Number(part.value);
				break;
		}
	}

	// Một số engine ICU trả "24" cho 00:00 với h24; h23 trả 00..23 nhưng chuẩn hoá phòng vệ.
	if (hour === 24) {
		hour = 0;
	}

	const asUtcMs = Date.UTC(year, month - 1, day, hour, minute, second);
	return asUtcMs - Math.floor(utcMs / 1000) * 1000;
}

function zonedDateTimeToEpoch(
	dateStr: string,
	tz: string,
	hour: number,
	minute: number,
	second: number,
): number {
	const parsedDate = isoDateSchema.parse(dateStr);
	if (!isValidIanaTimeZone(tz)) {
		throw new RangeError(`Invalid IANA timezone: ${tz}`);
	}

	const [yStr, mStr, dStr] = parsedDate.split("-");
	const year = Number(yStr);
	const month = Number(mStr);
	const day = Number(dStr);

	const wallAsUtcMs = Date.UTC(year, month - 1, day, hour, minute, second);
	const firstOffset = getTimeZoneOffsetMs(wallAsUtcMs, tz);
	const firstGuessMs = wallAsUtcMs - firstOffset;
	const secondOffset = getTimeZoneOffsetMs(firstGuessMs, tz);
	return Math.floor((wallAsUtcMs - secondOffset) / 1000);
}

/**
 * Chuyển ngày `YYYY-MM-DD` lúc `00:00:00` theo múi giờ `tz` sang Unix epoch giây UTC (docs/20 T4.1).
 * Thuần `Intl.DateTimeFormat`, không thư viện ngoài.
 */
export function zonedDayStartToEpoch(date: string, tz: string): number {
	return zonedDateTimeToEpoch(date, tz, 0, 0, 0);
}

/**
 * Chuyển ngày `YYYY-MM-DD` lúc `23:59:59` theo múi giờ `tz` sang Unix epoch giây UTC (docs/20 T4.1).
 */
export function zonedDayEndToEpoch(date: string, tz: string): number {
	return zonedDateTimeToEpoch(date, tz, 23, 59, 59);
}

/**
 * Chuyển Unix epoch giây UTC về chuỗi `YYYY-MM-DD` theo múi giờ `tz` (dùng điền sẵn form sửa sự kiện).
 */
export function epochToZonedIsoDate(epochSec: number, tz: string): string {
	if (!isValidIanaTimeZone(tz)) {
		throw new RangeError(`Invalid IANA timezone: ${tz}`);
	}
	let fmt = dateOnlyFormatterCache.get(tz);
	if (!fmt) {
		fmt = new Intl.DateTimeFormat("en-CA", {
			timeZone: tz,
			year: "numeric",
			month: "2-digit",
			day: "2-digit",
		});
		dateOnlyFormatterCache.set(tz, fmt);
	}
	return fmt.format(new Date(epochSec * 1000));
}
