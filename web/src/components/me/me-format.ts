/**
 * Hàm định dạng số & ngày giờ tất định theo múi giờ sự kiện cho module `me` (T3.12c).
 */

const FALLBACK_TIMEZONE = "Asia/Ho_Chi_Minh";
const dateTimeFormatters = new Map<string, Intl.DateTimeFormat>();
const dateFormatters = new Map<string, Intl.DateTimeFormat>();

export function formatKm(value: number): string {
	if (!Number.isFinite(value)) return "0.0";
	const rounded2 = Math.round((value + Number.EPSILON) * 100) / 100;
	const rounded1 = Math.round((value + Number.EPSILON) * 10) / 10;
	if (Math.abs(rounded2 - rounded1) < 1e-6) {
		return rounded1.toFixed(1);
	}
	return rounded2.toFixed(2);
}

export function formatCleanNumber(value: number): string {
	if (!Number.isFinite(value)) return "0";
	return String(Number(value.toFixed(2)));
}

function getDateTimeFormatter(timezone: string): Intl.DateTimeFormat {
	const cached = dateTimeFormatters.get(timezone);
	if (cached) return cached;
	let formatter: Intl.DateTimeFormat;
	try {
		formatter = new Intl.DateTimeFormat("vi-VN", {
			timeZone: timezone,
			day: "2-digit",
			month: "2-digit",
			year: "numeric",
			hour: "2-digit",
			minute: "2-digit",
			hour12: false,
		});
	} catch {
		formatter = new Intl.DateTimeFormat("vi-VN", {
			timeZone: FALLBACK_TIMEZONE,
			day: "2-digit",
			month: "2-digit",
			year: "numeric",
			hour: "2-digit",
			minute: "2-digit",
			hour12: false,
		});
	}
	dateTimeFormatters.set(timezone, formatter);
	return formatter;
}

function getDateFormatter(timezone: string): Intl.DateTimeFormat {
	const cached = dateFormatters.get(timezone);
	if (cached) return cached;
	let formatter: Intl.DateTimeFormat;
	try {
		formatter = new Intl.DateTimeFormat("vi-VN", {
			timeZone: timezone,
			day: "2-digit",
			month: "2-digit",
			year: "numeric",
		});
	} catch {
		formatter = new Intl.DateTimeFormat("vi-VN", {
			timeZone: FALLBACK_TIMEZONE,
			day: "2-digit",
			month: "2-digit",
			year: "numeric",
		});
	}
	dateFormatters.set(timezone, formatter);
	return formatter;
}

export function formatDateTimeInTz(
	epochSeconds: number,
	timezone: string,
): string {
	const parts = getDateTimeFormatter(timezone).formatToParts(
		new Date(epochSeconds * 1000),
	);
	const lookup = (type: Intl.DateTimeFormatPartTypes) =>
		parts.find((p) => p.type === type)?.value ?? "00";

	return `${lookup("day")}/${lookup("month")}/${lookup("year")} · ${lookup("hour")}:${lookup("minute")}`;
}

export function formatDateInTz(epochSeconds: number, timezone: string): string {
	const parts = getDateFormatter(timezone).formatToParts(
		new Date(epochSeconds * 1000),
	);
	const lookup = (type: Intl.DateTimeFormatPartTypes) =>
		parts.find((p) => p.type === type)?.value ?? "00";

	return `${lookup("day")}/${lookup("month")}/${lookup("year")}`;
}

const TIMEZONE_LABELS_VI: Readonly<Record<string, string>> = {
	"Asia/Ho_Chi_Minh": "Giờ Việt Nam (GMT+7)",
	"Asia/Saigon": "Giờ Việt Nam (GMT+7)",
	"Asia/Bangkok": "Thái Lan (GMT+7)",
	"Asia/Singapore": "Singapore (GMT+8)",
	"Asia/Tokyo": "Nhật Bản (GMT+9)",
	UTC: "Giờ quốc tế (GMT+0)",
};

export function formatTimezoneLabelVi(timezone: string): string {
	return TIMEZONE_LABELS_VI[timezone] ?? timezone;
}

const SPORT_LABELS_VI: Readonly<Record<string, string>> = {
	run: "Chạy bộ",
	trailrun: "Chạy địa hình",
	trail: "Chạy địa hình",
	virtualrun: "Chạy ảo",
	walk: "Đi bộ",
	hike: "Đi bộ đường dài",
};

export function formatSportTypeVi(sportType: string): string {
	const key = sportType.trim().toLowerCase();
	return SPORT_LABELS_VI[key] ?? sportType;
}
