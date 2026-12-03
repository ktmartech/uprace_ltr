/**
 * Chuỗi giao diện Bảng xếp hạng & Chi tiết đội thi đấu (`T3.12b`, rule 11 §i18n).
 * Tách module độc lập trong `web/src/copy/` để tránh xung đột với `copy.ts` dùng chung.
 */

const kmNumberFormat = new Intl.NumberFormat("vi-VN", {
	minimumFractionDigits: 1,
	maximumFractionDigits: 2,
});

const intNumberFormat = new Intl.NumberFormat("vi-VN", {
	maximumFractionDigits: 0,
});

/** Định dạng số km hiển thị (locale `vi-VN`, luôn dùng kèm `.tabular-nums`). */
export function formatLeaderboardKm(value: number | null | undefined): string {
	if (value === null || value === undefined || Number.isNaN(value)) {
		return "—";
	}
	return kmNumberFormat.format(value);
}

/** Định dạng số nguyên hiển thị theo locale `vi-VN`. */
export function formatLeaderboardInt(value: number): string {
	return intNumberFormat.format(value);
}

/** Định dạng mốc thời gian epoch (giây) theo múi giờ của sự kiện (`dd/MM/yyyy - HH:mm`). */
export function formatTimelineDateTime(
	epochSeconds: number,
	timeZone: string,
): string {
	const date = new Date(epochSeconds * 1000);
	try {
		const parts = new Intl.DateTimeFormat("vi-VN", {
			timeZone,
			day: "2-digit",
			month: "2-digit",
			year: "numeric",
			hour: "2-digit",
			minute: "2-digit",
			hourCycle: "h23",
		}).formatToParts(date);
		const get = (t: Intl.DateTimeFormatPartTypes) =>
			parts.find((p) => p.type === t)?.value ?? "";
		return `${get("day")}/${get("month")}/${get("year")} - ${get("hour")}:${get("minute")}`;
	} catch {
		const iso = date.toISOString();
		return `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)} - ${iso.slice(11, 16)}`;
	}
}

/** Định dạng mốc epoch (giây) thành `YYYY-MM-DD` theo múi giờ sự kiện. */
export function formatEpochIsoDateInTimezone(
	epochSeconds: number,
	timeZone: string,
): string {
	const date = new Date(epochSeconds * 1000);
	try {
		const parts = new Intl.DateTimeFormat("en-CA", {
			timeZone,
			year: "numeric",
			month: "2-digit",
			day: "2-digit",
		}).formatToParts(date);
		const year = parts.find((p) => p.type === "year")?.value;
		const month = parts.find((p) => p.type === "month")?.value;
		const day = parts.find((p) => p.type === "day")?.value;
		if (year && month && day) {
			return `${year}-${month}-${day}`;
		}
	} catch {
		// Múi giờ không hợp lệ — fallback UTC ISO date.
	}
	return date.toISOString().slice(0, 10);
}

/** Lấy ngày hiện tại `YYYY-MM-DD` theo múi giờ sự kiện (cho `<input type="date">`). */
export function getTodayIsoInTimezone(timeZone: string): string {
	return formatEpochIsoDateInTimezone(Math.floor(Date.now() / 1000), timeZone);
}

/** Giới hạn ngày `YYYY-MM-DD` nằm trong khoảng `[minDate, maxDate]`. */
export function clampIsoDate(
	isoDate: string,
	minDate: string,
	maxDate: string,
): string {
	if (minDate && maxDate && minDate <= maxDate) {
		if (isoDate < minDate) return minDate;
		if (isoDate > maxDate) return maxDate;
	}
	return isoDate;
}

/** Đổi `YYYY-MM-DD` sang `DD/MM/YYYY` cho dòng chú thích BXH theo ngày. */
export function formatIsoDateVi(isoDate: string): string {
	const parts = isoDate.split("-");
	if (parts.length === 3 && parts[0] && parts[1] && parts[2]) {
		return `${parts[2]}/${parts[1]}/${parts[0]}`;
	}
	return isoDate;
}

/**
 * So khớp chuỗi con tiếng Việt chuẩn NFC không phân biệt hoa/thường (hỗ trợ đầy đủ `Đ/đ`),
 * đồng bộ 1-1 với `matchesSearchQuery` ở Worker (`src/services/leaderboard.ts`).
 */
export function matchesAthleteSearch(displayName: string, q: string): boolean {
	const needle = q.normalize("NFC").trim().toLocaleLowerCase("vi");
	if (needle.length === 0) return true;
	return displayName.normalize("NFC").toLocaleLowerCase("vi").includes(needle);
}

export const leaderboardCopy = {
	common: {
		dash: "—",
		kmUnit: "km",
		loading: "Đang tải dữ liệu bảng xếp hạng…",
		loadFailed: "Không tải được dữ liệu bảng xếp hạng. Vui lòng thử lại.",
		retry: "Thử lại",
	},
	authGate: {
		heading: "Đăng nhập thành viên CLB để xem Bảng xếp hạng",
		description:
			"Theo quy định bảo mật dữ liệu với Strava: Bảng xếp hạng chỉ hiển thị số liệu tổng hợp (km điểm, số ngày hợp lệ) nội bộ cho thành viên CLB đã đăng nhập và đồng ý chia sẻ.",
	},
	consentGate: {
		heading: "Cần đồng ý chia sẻ số liệu nội bộ CLB",
		description:
			"Vui lòng xác nhận đồng ý chia sẻ tổng km và số ngày hợp lệ để xem Bảng xếp hạng và danh sách đội thi đấu.",
		cta: "Xem và đồng ý chia sẻ",
	},
	podium: {
		ariaLabel: "Top 3 vận động viên dẫn đầu",
		rank1: "1",
		rank2: "2",
		rank3: "3",
	},
	filters: {
		searchPlaceholder: "Nhập tên vận động viên...",
		searchAriaLabel: "Nhập tên vận động viên",
		sexAriaLabel: "Lọc giới tính",
		sexAll: "Giới tính: Theo bảng",
		sexMale: "Nam",
		sexFemale: "Nữ",
		teamAriaLabel: "Lọc đội nhóm",
		teamAll: "Tất cả đội",
		dateAriaLabel: "Chọn ngày xếp hạng",
		rankingRule: "Xếp hạng: Km điểm ↓ · Số ngày hợp lệ ↓ · Thời điểm đạt mốc ↑",
		dailyCaptionPrefix: "Đang xem BXH ngày",
		showBlocked: "Hiện tài khoản bị chặn",
	},
	table: {
		ariaLabel: "Bảng xếp hạng vận động viên",
		loadingAriaLabel: "Đang tải bảng xếp hạng",
		colRank: "Hạng",
		colAthlete: "Tên vận động viên",
		colTeamDays: "Đội · Ngày HL",
		colDistance: "Quãng đường tích lũy",
		youBadge: "Bạn",
		finishedBadge: "Hoàn thành",
		blockedBadge: "Đã bị chặn",
		blockedDefaultReason:
			"Tài khoản bị loại khỏi xếp hạng do vi phạm thể lệ giải.",
		noTeam: "Tự do",
		validDaysShort: (days: number) => `${days} ngày`,
		validDaysDesktop: (days: number, minDays: number | null) =>
			minDays !== null && minDays > 0
				? `${days}/${minDays} ngày HL`
				: `${days} ngày HL`,
		dailyActivitiesShort: (count: number) => `${count} bài hợp lệ`,
		actualKm: (kmFormatted: string) => `Thực: ${kmFormatted} km`,
		blockedSubtitle: (teamName: string) =>
			`${teamName} · Không tính vào BXH & đội`,
		rankUpAriaLabel: (delta: number) => `Tăng ${delta} hạng`,
		emptyFilterHeading: "Không có vận động viên khớp bộ lọc",
		emptyFilterHint: "Thử xoá từ khoá tìm kiếm hoặc chọn Tất cả đội.",
		resetFilters: "Đặt lại bộ lọc BXH",
		emptyEventHeading: "Chưa có dữ liệu xếp hạng",
		emptyEventHint:
			"Bảng xếp hạng sẽ tự động cập nhật ngay khi có hoạt động hợp lệ được đồng bộ từ Strava.",
	},
	teamBoard: {
		ariaLabel: "Bảng xếp hạng đồng đội",
		excludeBlockedHint:
			"Km của tài khoản bị chặn tự động loại khỏi tổng và trung bình đội.",
		sortAriaLabel: "Tiêu chí xếp hạng đồng đội",
		sortTotal: "Xếp theo Tổng km",
		sortAvg: "TB km / thành viên",
		colRank: "Hạng",
		colTeam: "Đội thi đấu (Bấm xem thành viên)",
		colFinishers: "Hoàn thành",
		colMetricTotal: "Tổng km điểm",
		colMetricAvg: "TB km / người",
		teamAvatarPrefix: "Đ",
		myTeamBadge: "Đội của tôi",
		excludedCountBadge: (count: number) => `${count} không tính`,
		subtitleWithCaptain: (members: number, captain: string) =>
			`${members} thành viên · Đội trưởng: ${captain}`,
		subtitleNoCaptain: (members: number) =>
			`${members} thành viên · Đội thi đấu`,
		finishersCountSuffix: (total: number) => `/${total} VĐV`,
		activeCountValue: (active: number, total: number) =>
			`${active}/${total} VĐV`,
		secondaryAvg: (kmFormatted: string) => `TB ${kmFormatted} km/TV`,
		secondaryTotal: (kmFormatted: string) => `Tổng ${kmFormatted} km`,
		openTeamAriaLabel: (name: string) => `Xem chi tiết đội ${name}`,
		emptyTeamsHeading: "Chưa có đội thi đấu",
		emptyTeamsHint: "Sự kiện này hiện chưa ghi nhận danh sách đội thi đấu.",
	},
	board: {
		headingWithTeams: "Bảng thi đấu Cá nhân & Đồng đội",
		headingIndividual: "Bảng thi đấu Cá nhân",
		boardsSelectorHeading: "Chọn bảng thi đấu",
		boardsSelectorAriaLabel: "Danh sách bảng thi đấu của sự kiện",
		boardBadge: {
			team: "Đồng đội",
			open: "Mở rộng",
			male: "Nam",
			female: "Nữ",
			individual: "Cá nhân",
		},
		boardGoalBoth: (km: string, days: number) => `${km} km · ${days} ngày`,
		boardGoalKmOnly: (km: string) => `${km} km`,
		boardGoalDaysOnly: (days: number) => `${days} ngày`,
		boardParticipants: (count: string) => `${count} VĐV`,
		boardOverriddenSubLabel: (boardName: string) =>
			`Mục tiêu áp dụng cho bảng "${boardName}"`,
		goalHeading: "Mục tiêu hoàn thành bảng đấu",
		goalSubLabel: "Tổng quãng đường thực & số ngày hợp lệ tối thiểu",
		goalFallback: "Hoàn thành theo thể lệ sự kiện",
		rulesHeading: "Quy định đánh giá hoạt động hợp lệ",
		generalRulesHeading: "Quy định chung",
		generalRulesHint: "Tóm tắt thể lệ tự động từ cấu hình giải đấu:",
		sportRulesHeading: "Quy định theo bộ môn",
		leaderboardHeading: "Bảng xếp hạng",
		refreshTitle: "Làm mới bảng xếp hạng",
		finalizedBadge: "Đã khoá kết quả",
		modeAriaLabel: "Chế độ bảng xếp hạng",
		modes: {
			individual: "Cá nhân",
			team: "Đồng đội",
			daily: "Theo ngày",
		},
		selfOnlyTitle: "Chế độ riêng tư: Chỉ hiển thị kết quả của bạn",
		selfOnlyDescription:
			"Bảng xếp hạng sự kiện này đang bật chế độ cá nhân hoá — thành viên chỉ xem thứ hạng, số liệu của chính mình và tổng quãng đường toàn giải.",
		sidebar: {
			generalTitle: "Thông tin chung",
			formatLabel: "Hình thức thi đấu:",
			formatTeam: "Cá nhân & Đồng đội",
			formatIndividual: "Cá nhân",
			sportLabel: "Bộ môn:",
			sportDefault: "Chạy bộ",
			sportNames: {
				run: "Chạy bộ",
				walk: "Đi bộ",
				trail: "Chạy địa hình",
			} as Readonly<Record<string, string>>,
			totalKmLabel: "Tổng quãng đường:",
			timelineTitle: "Thời gian diễn ra bảng thi đấu",
			steps: {
				registrationOpen: "Mở đăng ký",
				teamLock: "Khoá đổi đội",
				start: "Bắt đầu thi đấu",
				end: "Kết thúc thi đấu",
				graceDeadline: (hours: number) =>
					`Hạn chót đồng bộ Strava (+${hours}h)`,
				finalize: "BTC chốt kết quả chính thức",
				finalizeNote: "Sau khi đối soát kết quả",
			},
			expandMore: "Xem thêm",
			collapse: "Thu gọn",
			athletesTitle: "Vận động viên",
			participantsTotal: (count: string) => `${count} tham gia`,
			participantsExtra: (extra: string) => `+ ${extra} tham gia`,
			ctaJoin: "Tham gia sự kiện ngay",
			ctaJoined: "Đã tham gia · Xem hồ sơ / Đổi đội",
		},
	},
	leaderboardPage: {
		backToEvent: "Quay lại sự kiện",
		badgeLabel: "Bảng xếp hạng trực tiếp",
		notFoundHeading: "Không tìm thấy sự kiện",
		notFoundDescription:
			"Sự kiện bạn đang tìm không tồn tại hoặc chưa được công bố.",
		backToEvents: "Về danh sách sự kiện",
	},
	teamPage: {
		backToTeamBoard: "Quay lại BXH đồng đội",
		captainLabel: "Đội trưởng:",
		noCaptain: "Chưa chỉ định",
		memberSummary: (active: number, total: number) =>
			`${total} thành viên (${active} tính điểm)`,
		statPointsKm: "Tổng km điểm",
		statActualKm: "Tổng km thực",
		statAvgPointsKm: "TB km / thành viên",
		statActiveMembers: "Thành viên hợp lệ",
		membersHeading: "Danh sách thành viên đội",
		membersAriaLabel: "Bảng thành viên đội thi đấu",
		colRank: "Hạng",
		colMember: "Vận động viên",
		colDays: "Ngày hợp lệ",
		colPoints: "Km tích lũy",
		captainBadge: "Captain",
		blockedSubtitle: "Đã loại khỏi thống kê đội",
		emptyMembers: "Đội hiện chưa có thành viên tham gia.",
		notFoundHeading: "Không tìm thấy đội thi đấu",
		notFoundDescription:
			"Đội thi đấu này không thuộc sự kiện hoặc không tồn tại.",
	},
} as const;
