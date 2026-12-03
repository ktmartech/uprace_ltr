// Chụp ảnh màn hình đối chiếu giao diện React Sprint 3 với `mockup/index.html` (T3.12 tiêu chí 6, T3.13).
// Chạy: `pnpm screenshots` -> xuất PNG vào `test-results/mockup-compare/` (đã ignore trong `.gitignore`).
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
	existsSync,
	lstatSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	rmSync,
} from "node:fs";
import { createServer } from "node:http";
import { extname, isAbsolute, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { chromium } from "@playwright/test";

const MOCK_DEFAULT_RULES = {
	sports: {
		run: {
			sport_types: ["Run", "TrailRun"],
			enabled: true,
			pace_min_s: 210,
			pace_max_s: 900,
			min_distance_km: 1,
		},
		walk: {
			sport_types: ["Walk", "Hike"],
			enabled: false,
			pace_min_s: 360,
			pace_max_s: 1200,
			min_distance_km: 1,
		},
	},
	pace_basis: "moving_time",
	reject_manual: true,
	require_gps: true,
	allow_trainer: false,
	sync_deadline_hours: 72,
	dedupe: {
		enabled: true,
		overlap_ratio: 0.5,
		device_priority: [
			"garmin",
			"coros",
			"suunto",
			"polar",
			"apple watch",
			"amazfit",
			"wahoo",
			"huawei",
		],
	},
	split_check: {
		enabled: true,
		fastest_split_pace_s: 180,
		max_speed_kmh: 25,
		min_split_distance_m: 500,
	},
	review_counts: false,
	multipliers: { weekday: { 0: 2 }, dates: {} },
	daily_cap_km: null,
	finish: {
		min_days: 12,
		min_km: { M: 60, F: 60, default: 60 },
		km_basis: "total_km",
	},
	wearable_required_above_km: null,
	count_before_join: true,
	activity_log: {
		visibility: "summary",
		map_hr_cadence: "owner_and_admin",
	},
	leaderboard: { visibility: "members" },
	anti_cheat: {
		enabled: true,
		fetch_streams: "off",
		hard: {
			reject_gear_prefix: ["b"],
			reject_device_watts: true,
			max_peak_speed_60s_ms: 8,
			max_speed_ms: 12,
			copied_route_min_gap_s: 300,
			reject_retyped_from: [
				"Ride",
				"EBikeRide",
				"VirtualRide",
				"Handcycle",
				"Velomobile",
			],
		},
		soft: {
			speed_share_threshold_ms: 6,
			speed_share_pct: 0.1,
			cadence_zero_pct: 0.3,
			uniform_speed_cv: 0.05,
			uniform_speed_min_km: 3,
			gps_jump_speed_ms: 12,
			gps_jump_count: 3,
			min_moving_ratio: 0.6,
			hr_floor_bpm: 100,
			hr_floor_pace_s: 300,
		},
		hr_policy: {
			mode: "top_n",
			top_n: 10,
			min_hr_coverage: 0.7,
			threshold_km_per_day: 15,
			baseline_min_activities: 3,
			baseline_deviation_pct: 0.25,
			min_hr_speed_corr: 0.2,
			min_warmup_rise_bpm: 15,
		},
		risk_review_threshold: 25,
		risk_priority_threshold: 50,
		home_area: { lat: 10.78, lng: 106.7, radius_km: 80 },
	},
	suspicion: {
		enabled: true,
		watch_at: 30,
		suspect_at: 60,
		decay_half_life_days: 7,
		action_on_suspect: "flag_only",
		notify_admin: true,
		keep_syncing_when_blocked: true,
		public_display: "badge",
	},
};

const rootDir = resolve(fileURLToPath(new URL("..", import.meta.url)));
const publicDir = resolve(rootDir, "public");
const indexHtmlPath = resolve(publicDir, "index.html");
const mockupHtmlPath = resolve(rootDir, "mockup/index.html");
const outDir = resolve(rootDir, "test-results/mockup-compare");

const WS_MAGIC_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";

const MIME_TYPES = {
	".css": "text/css; charset=utf-8",
	".gif": "image/gif",
	".html": "text/html; charset=utf-8",
	".ico": "image/x-icon",
	".jpeg": "image/jpeg",
	".jpg": "image/jpeg",
	".js": "text/javascript; charset=utf-8",
	".json": "application/json; charset=utf-8",
	".png": "image/png",
	".svg": "image/svg+xml",
	".txt": "text/plain; charset=utf-8",
	".webp": "image/webp",
	".woff": "font/woff",
	".woff2": "font/woff2",
};

function ensureWebBuild() {
	const hasBuiltAssets =
		existsSync(indexHtmlPath) &&
		existsSync(resolve(publicDir, "assets")) &&
		readFileSync(indexHtmlPath, "utf8").includes("/assets/");

	if (process.env.SKIP_WEB_BUILD === "1" && hasBuiltAssets) {
		return;
	}

	console.log("[screenshots] Building web bundle into public/...");
	const npmExecPath = process.env.npm_execpath;
	if (npmExecPath && existsSync(npmExecPath)) {
		if (/\.(?:c|m)?js$/i.test(npmExecPath)) {
			execFileSync(process.execPath, [npmExecPath, "run", "build:web"], {
				cwd: rootDir,
				stdio: "inherit",
			});
			return;
		}
		if (/\.exe$/i.test(npmExecPath)) {
			execFileSync(npmExecPath, ["run", "build:web"], {
				cwd: rootDir,
				stdio: "inherit",
			});
			return;
		}
	}

	execFileSync(
		process.execPath,
		[
			resolve(rootDir, "node_modules/vite/bin/vite.js"),
			"build",
			"--config",
			"web/vite.config.ts",
		],
		{ cwd: rootDir, stdio: "inherit" },
	);
	execFileSync(
		process.execPath,
		[resolve(rootDir, "scripts/check-bundle.mjs")],
		{
			cwd: rootDir,
			stdio: "inherit",
		},
	);
}

function epochAt(isoWithOffset) {
	return Math.floor(Date.parse(isoWithOffset) / 1000);
}

const PILOT_TIMESTAMPS = {
	consentAt: epochAt("2026-11-20T08:00:00+07:00"),
	registrationOpenAt: epochAt("2026-11-18T00:00:00+07:00"),
	startAt: epochAt("2026-11-21T00:00:00+07:00"),
	teamLockAt: epochAt("2027-02-15T23:59:00+07:00"),
	endAt: epochAt("2027-02-28T23:59:59+07:00"),
	updatedAt: epochAt("2026-11-29T18:30:00+07:00"),
};

const PILOT_TEAMS = [
	{
		id: 1,
		name: "Đội Bình Minh",
		captain_user_id: 1,
		captain_display_name: "Nguyễn Ngọc Uý",
		member_count: 26,
	},
	{
		id: 2,
		name: "Đội Tia Chớp",
		captain_user_id: 2,
		captain_display_name: "Lê Hồng Phong",
		member_count: 27,
	},
	{
		id: 3,
		name: "Đội Cao Nguyên",
		captain_user_id: 3,
		captain_display_name: "Cao Đình Thông",
		member_count: 25,
	},
	{
		id: 4,
		name: "Đội Bứt Phá",
		captain_user_id: 4,
		captain_display_name: "Trần Minh Khuê",
		member_count: 26,
	},
];

function buildPilotEventSummary(joined) {
	return {
		slug: "pilot-2026",
		name: "50 năm ĐLPC vững bước và phát triển",
		category: "challenge",
		status: "running",
		start_at: PILOT_TIMESTAMPS.startAt,
		end_at: PILOT_TIMESTAMPS.endAt,
		registration_open_at: PILOT_TIMESTAMPS.registrationOpenAt,
		grace_hours: 72,
		timezone: "Asia/Ho_Chi_Minh",
		has_teams: true,
		team_lock_at: PILOT_TIMESTAMPS.teamLockAt,
		participant_count: 104,
		joined,
		my_team_id: joined ? 2 : null,
		featured: true,
		sports: ["Run", "TrailRun"],
	};
}

function buildEventsListPayload(joined) {
	return {
		events: [
			buildPilotEventSummary(joined),
			{
				slug: "nsn-23-vung-buoc-vuon-xa",
				name: "NSN 23 Vững bước vươn xa",
				category: "challenge",
				status: "running",
				start_at: epochAt("2026-11-23T00:00:00+07:00"),
				end_at: epochAt("2027-02-20T23:59:59+07:00"),
				registration_open_at: epochAt("2026-11-20T00:00:00+07:00"),
				grace_hours: 72,
				timezone: "Asia/Ho_Chi_Minh",
				has_teams: true,
				team_lock_at: epochAt("2027-02-10T23:59:00+07:00"),
				participant_count: 86,
				joined: true,
				my_team_id: 2,
				featured: true,
				sports: ["Run", "TrailRun"],
			},
			{
				slug: "run-your-24-clb-ekiden",
				name: "CLB Ekiden 2026 - Tạo dấu ấn trên từng bước chạy",
				category: "team_battle",
				status: "grace",
				start_at: epochAt("2026-10-25T00:00:00+07:00"),
				end_at: epochAt("2026-11-28T23:59:59+07:00"),
				registration_open_at: epochAt("2026-10-20T00:00:00+07:00"),
				grace_hours: 72,
				timezone: "Asia/Ho_Chi_Minh",
				has_teams: true,
				team_lock_at: epochAt("2026-11-01T23:59:00+07:00"),
				participant_count: 99,
				joined: false,
				my_team_id: null,
				featured: true,
				sports: ["Run"],
			},
			{
				slug: "cung-nhau-chay-bo-thang-12",
				name: "Chào Tháng 12 - Cùng nhau giữ lửa đường dài",
				category: "challenge",
				status: "upcoming",
				start_at: epochAt("2027-03-01T00:00:00+07:00"),
				end_at: epochAt("2027-03-31T23:59:59+07:00"),
				registration_open_at: epochAt("2026-11-25T00:00:00+07:00"),
				grace_hours: 72,
				timezone: "Asia/Ho_Chi_Minh",
				has_teams: false,
				team_lock_at: null,
				participant_count: 68,
				joined: false,
				my_team_id: null,
				featured: false,
				sports: ["Run", "TrailRun"],
			},
			{
				slug: "sportsfest-endurance-2026",
				name: "CLB SportsFest 2026 - Endurance Challenge",
				category: "distance",
				status: "finalized",
				start_at: epochAt("2026-08-17T00:00:00+07:00"),
				end_at: epochAt("2026-08-30T23:59:59+07:00"),
				registration_open_at: epochAt("2026-08-10T00:00:00+07:00"),
				grace_hours: 72,
				timezone: "Asia/Ho_Chi_Minh",
				has_teams: true,
				team_lock_at: epochAt("2026-08-20T23:59:00+07:00"),
				participant_count: 74,
				joined: true,
				my_team_id: 1,
				featured: false,
				sports: ["Run"],
			},
		],
	};
}

function buildPilotDetailPayload(joined) {
	return {
		...buildPilotEventSummary(joined),
		description:
			"Giải chạy bộ trực tuyến kỷ niệm 50 năm thành lập đơn vị và thúc đẩy phong trào rèn luyện bền bỉ trong CLB. Tự động đồng bộ hoạt động qua Strava, chấm hợp lệ theo Rule Engine thời gian thực và nhân đôi quãng đường điểm vào Chủ nhật.",
		teams: PILOT_TEAMS,
		rules_readable:
			"Pace 3:30–15:00/km · Tối thiểu 1 km · Chủ nhật ×2, Ngày 21/11 ×1.5 · Hoàn thành: 60 km nữ / 72 km nam trong 12 ngày",
		rules_summary: [
			{
				key: "pace",
				label: "Pace TB hợp lệ (Moving time)",
				value: "3:30–15:00/km",
			},
			{
				key: "min_distance",
				label: "Quãng đường tối thiểu / bài",
				value: "≥ 1 km",
			},
			{
				key: "finish",
				label: "Điều kiện hoàn thành giải",
				value: "60 km nữ / 72 km nam trong 12 ngày",
			},
			{
				key: "multipliers_sync",
				label: "Nhân hệ số & Hạn đồng bộ",
				value: "Chủ nhật ×2, Ngày 21/11 ×1.5 · Sync 72h",
			},
		],
		total_km_event: 7975.4,
		valid_activities_count: 1482,
		leaderboard_visibility: "members",
	};
}

const INDIVIDUAL_ROWS = [
	{
		rank: 1,
		user_id: 1,
		display_name: "Nguyễn Ngọc Uý",
		avatar_url: null,
		team_id: 1,
		team: "Đội Bình Minh",
		points_km: 144.2,
		total_km: 121.8,
		valid_days: 14,
		finished: true,
		status: "ok",
	},
	{
		rank: 2,
		user_id: 2,
		display_name: "Lê Hồng Phong",
		avatar_url: null,
		team_id: 2,
		team: "Đội Tia Chớp",
		points_km: 120.6,
		total_km: 104.2,
		valid_days: 13,
		finished: true,
		status: "ok",
	},
	{
		rank: 3,
		user_id: 3,
		display_name: "Cao Đình Thông",
		avatar_url: null,
		team_id: 3,
		team: "Đội Cao Nguyên",
		points_km: 119.1,
		total_km: 101.5,
		valid_days: 13,
		finished: true,
		status: "ok",
	},
	{
		rank: 4,
		user_id: 4,
		display_name: "Trần Minh Khuê",
		avatar_url: null,
		team_id: 4,
		team: "Đội Bứt Phá",
		points_km: 116.4,
		total_km: 96.4,
		valid_days: 14,
		finished: true,
		status: "ok",
	},
	{
		rank: 5,
		user_id: 5,
		display_name: "Lê Anh Vũ",
		avatar_url: null,
		team_id: 1,
		team: "Đội Bình Minh",
		points_km: 110.3,
		total_km: 94.0,
		valid_days: 12,
		finished: true,
		status: "ok",
	},
	{
		rank: 6,
		user_id: 6,
		display_name: "Nguyễn Tất Thủy",
		avatar_url: null,
		team_id: 2,
		team: "Đội Tia Chớp",
		points_km: 106.0,
		total_km: 88.5,
		valid_days: 11,
		finished: false,
		status: "ok",
	},
	{
		rank: 7,
		user_id: 7,
		display_name: "Phạm Hoàng Yến",
		avatar_url: null,
		team_id: 1,
		team: "Đội Bình Minh",
		points_km: 98.8,
		total_km: 82.4,
		valid_days: 12,
		finished: true,
		status: "ok",
	},
	{
		rank: null,
		user_id: 12,
		display_name: "Hoàng Gia Huy",
		avatar_url: null,
		team_id: 4,
		team: "Đội Bứt Phá",
		points_km: null,
		total_km: null,
		valid_days: null,
		finished: false,
		status: "blocked",
		block_public_reason:
			"Tài khoản bị loại khỏi xếp hạng do vi phạm thể lệ giải.",
	},
];

const TEAM_ROWS = [
	{
		rank: 1,
		team_id: 1,
		name: "Đội Bình Minh",
		member_count: 26,
		active_member_count: 26,
		points_km: 2145.3,
		total_km: 1820.4,
		avg_points_km: 82.51,
		captain_display_name: "Nguyễn Ngọc Uý",
		finished_member_count: 19,
	},
	{
		rank: 2,
		team_id: 2,
		name: "Đội Tia Chớp",
		member_count: 27,
		active_member_count: 27,
		points_km: 2068.8,
		total_km: 1756.2,
		avg_points_km: 76.62,
		captain_display_name: "Lê Hồng Phong",
		finished_member_count: 17,
	},
	{
		rank: 3,
		team_id: 3,
		name: "Đội Cao Nguyên",
		member_count: 25,
		active_member_count: 25,
		points_km: 1942.0,
		total_km: 1640.5,
		avg_points_km: 77.68,
		captain_display_name: "Cao Đình Thông",
		finished_member_count: 15,
	},
	{
		rank: 4,
		team_id: 4,
		name: "Đội Bứt Phá",
		member_count: 26,
		active_member_count: 25,
		points_km: 1819.3,
		total_km: 1548.0,
		avg_points_km: 72.77,
		captain_display_name: "Trần Minh Khuê",
		finished_member_count: 14,
	},
];

const DAILY_ROWS = [
	{
		rank: 1,
		user_id: 1,
		display_name: "Nguyễn Ngọc Uý",
		avatar_url: null,
		team_id: 1,
		team: "Đội Bình Minh",
		points_km: 28.4,
		total_km: 14.2,
		activities_count: 1,
	},
	{
		rank: 2,
		user_id: 4,
		display_name: "Trần Minh Khuê",
		avatar_url: null,
		team_id: 4,
		team: "Đội Bứt Phá",
		points_km: 25.2,
		total_km: 12.6,
		activities_count: 1,
	},
	{
		rank: 3,
		user_id: 2,
		display_name: "Lê Hồng Phong",
		avatar_url: null,
		team_id: 2,
		team: "Đội Tia Chớp",
		points_km: 23.0,
		total_km: 11.5,
		activities_count: 1,
	},
	{
		rank: 4,
		user_id: 6,
		display_name: "Nguyễn Tất Thủy",
		avatar_url: null,
		team_id: 2,
		team: "Đội Tia Chớp",
		points_km: 17.2,
		total_km: 8.6,
		activities_count: 1,
	},
];

const TEAM_1_DETAIL = {
	event: "pilot-2026",
	team: {
		id: 1,
		name: "Đội Bình Minh",
		captain_user_id: 1,
		captain_display_name: "Nguyễn Ngọc Uý",
		member_count: 5,
		active_member_count: 4,
		points_km: 428.2,
		total_km: 363.2,
		avg_points_km: 107.05,
	},
	members: [
		{
			user_id: 1,
			display_name: "Nguyễn Ngọc Uý",
			avatar_url: null,
			is_captain: true,
			points_km: 144.2,
			total_km: 121.8,
			valid_days: 14,
			finished: true,
			status: "ok",
		},
		{
			user_id: 5,
			display_name: "Lê Anh Vũ",
			avatar_url: null,
			is_captain: false,
			points_km: 110.3,
			total_km: 94.0,
			valid_days: 12,
			finished: true,
			status: "ok",
		},
		{
			user_id: 7,
			display_name: "Phạm Hoàng Yến",
			avatar_url: null,
			is_captain: false,
			points_km: 98.8,
			total_km: 82.4,
			valid_days: 12,
			finished: true,
			status: "ok",
		},
		{
			user_id: 10,
			display_name: "Bùi Hữu Nghĩa",
			avatar_url: null,
			is_captain: false,
			points_km: 74.9,
			total_km: 65.0,
			valid_days: 10,
			finished: false,
			status: "ok",
		},
		{
			user_id: 12,
			display_name: "Hoàng Gia Huy",
			avatar_url: null,
			is_captain: false,
			points_km: null,
			total_km: null,
			valid_days: null,
			finished: false,
			status: "blocked",
			block_public_reason:
				"Tài khoản bị loại khỏi xếp hạng do vi phạm thể lệ giải.",
		},
	],
};

const MY_PROGRESS_JOINED = {
	joined: true,
	team_id: 2,
	team_name: "Đội Tia Chớp",
	points_km: 106.0,
	total_km: 88.5,
	strava_km: 93.5,
	valid_days: 11,
	valid_activities: 9,
	review_activities: 1,
	target_km: 72,
	target_days: 12,
	km_basis: "total_km",
	rank: 6,
	finished: false,
	blocked: null,
	backfill_status: "done",
	daily: [
		{ date: "2026-11-19", points_km: 7.4 },
		{ date: "2026-11-20", points_km: 0 },
		{ date: "2026-11-21", points_km: 12.0 },
		{ date: "2026-11-22", points_km: 27.0 },
		{ date: "2026-11-23", points_km: 5.0 },
		{ date: "2026-11-24", points_km: 0 },
		{ date: "2026-11-25", points_km: 9.2 },
		{ date: "2026-11-26", points_km: 12.0 },
		{ date: "2026-11-27", points_km: 0 },
		{ date: "2026-11-28", points_km: 8.6 },
		{ date: "2026-11-29", points_km: 28.4 },
		{ date: "2026-11-30", points_km: 6.4 },
		{ date: "2026-12-01", points_km: 8.2 },
		{ date: "2026-12-02", points_km: 10.5 },
	],
};

const MY_ACTIVITIES_PAYLOAD = {
	items: [
		{
			id: 1360884120,
			sport_type: "Run",
			start_time: epochAt("2026-11-29T05:42:00+07:00"),
			local_date: "2026-11-29",
			distance_km: 14.2,
			counted_km: 14.2,
			moving_time_s: 4516,
			pace_s_per_km: 318,
			device_name: "Garmin Forerunner 265",
			is_private: false,
			auto_status: "valid",
			final_status: "valid",
			reasons: [
				{
					code: "MULTIPLIER",
					kind: "info",
					label: "Chủ nhật ×2",
				},
			],
			override_reason: null,
			points_km: 28.4,
			multiplier: 2,
			strava_url: "https://www.strava.com/activities/1360884120",
		},
		{
			id: 1360791044,
			sport_type: "Run",
			start_time: epochAt("2026-11-28T17:30:00+07:00"),
			local_date: "2026-11-28",
			distance_km: 8.6,
			counted_km: 8.6,
			moving_time_s: 2941,
			pace_s_per_km: 342,
			device_name: "Garmin Forerunner 265",
			is_private: false,
			auto_status: "valid",
			final_status: "valid",
			reasons: [],
			override_reason: null,
			points_km: 8.6,
			multiplier: 1,
			strava_url: "https://www.strava.com/activities/1360791044",
		},
		{
			id: 1360702310,
			sport_type: "Run",
			start_time: epochAt("2026-11-27T06:05:00+07:00"),
			local_date: "2026-11-27",
			distance_km: 10.4,
			counted_km: 0,
			moving_time_s: 3037,
			pace_s_per_km: 292,
			device_name: "Garmin Forerunner 265",
			is_private: false,
			auto_status: "review",
			final_status: "review",
			reasons: [
				{
					code: "SPLIT_TOO_FAST",
					kind: "review",
					label: "Có km chạy nhanh hơn ngưỡng pace tối đa (cần kiểm tra)",
				},
			],
			override_reason: null,
			points_km: 0,
			multiplier: 1,
			strava_url: "https://www.strava.com/activities/1360702310",
		},
		{
			id: 1360619802,
			sport_type: "TrailRun",
			start_time: epochAt("2026-11-26T05:50:00+07:00"),
			local_date: "2026-11-26",
			distance_km: 12.0,
			counted_km: 12.0,
			moving_time_s: 4488,
			pace_s_per_km: 374,
			device_name: "COROS Pace 3",
			is_private: false,
			auto_status: "review",
			final_status: "valid",
			reasons: [],
			override_reason:
				"Admin duyệt hợp lệ: Đoạn đổ dốc đèo có xác nhận đồng hồ",
			points_km: 12.0,
			multiplier: 1,
			strava_url: "https://www.strava.com/activities/1360619802",
		},
		{
			id: 1360619899,
			sport_type: "Run",
			start_time: epochAt("2026-11-26T05:51:00+07:00"),
			local_date: "2026-11-26",
			distance_km: 11.8,
			counted_km: 0,
			moving_time_s: 4460,
			pace_s_per_km: 378,
			device_name: "Strava iPhone App",
			is_private: true,
			auto_status: "duplicate",
			final_status: "duplicate",
			reasons: [
				{
					code: "DUPLICATE_OF:1360619802",
					kind: "duplicate",
					label: "Trùng thời gian với hoạt động #1360619802 (ưu tiên đồng hồ)",
				},
			],
			override_reason: null,
			points_km: 0,
			multiplier: 1,
			strava_url: "https://www.strava.com/activities/1360619899",
		},
		{
			id: 1360504112,
			sport_type: "Run",
			start_time: epochAt("2026-11-24T18:45:00+07:00"),
			local_date: "2026-11-24",
			distance_km: 4.2,
			counted_km: 0,
			moving_time_s: 4108,
			pace_s_per_km: 978,
			device_name: "Garmin Forerunner 265",
			is_private: false,
			auto_status: "rejected",
			final_status: "rejected",
			reasons: [
				{
					code: "PACE_TOO_SLOW",
					kind: "reject",
					label: "Pace trung bình chậm hơn ngưỡng tối đa 15:00/km",
				},
			],
			override_reason: null,
			points_km: 0,
			multiplier: 1,
			strava_url: "https://www.strava.com/activities/1360504112",
		},
	],
	next_cursor: null,
};

function parseCookies(cookieHeader) {
	const map = new Map();
	if (!cookieHeader) return map;
	for (const part of cookieHeader.split(";")) {
		const idx = part.indexOf("=");
		if (idx <= 0) continue;
		const k = part.slice(0, idx).trim();
		const v = part.slice(idx + 1).trim();
		map.set(k, v);
	}
	return map;
}

function sendJson(res, status, payload) {
	const body = JSON.stringify(payload);
	res.writeHead(status, {
		"Content-Type": "application/json; charset=utf-8",
		"Cache-Control": "no-store",
		"Content-Length": Buffer.byteLength(body),
	});
	res.end(body);
}

function encodeWsTextFrame(text) {
	const payload = Buffer.from(text, "utf8");
	const len = payload.byteLength;
	if (len < 126) {
		return Buffer.concat([Buffer.from([0x81, len]), payload]);
	}
	const header = Buffer.alloc(4);
	header[0] = 0x81;
	header[1] = 126;
	header.writeUInt16BE(len, 2);
	return Buffer.concat([header, payload]);
}

function startLocalMockServer() {
	const openSockets = new Set();

	const server = createServer((req, res) => {
		const reqUrl = new URL(req.url ?? "/", "http://127.0.0.1");
		const pathname = reqUrl.pathname;
		const cookies = parseCookies(req.headers.cookie ?? "");
		const isAuthenticated = cookies.get("sid") === "mock-session";
		const joined = cookies.get("mock_joined") !== "0";
		const isBlocked = cookies.get("mock_blocked") === "1";
		const isAdmin = cookies.get("mock_admin") === "1";
		const blockedBanner = isBlocked
			? { reason_public: "Vi phạm thể lệ giải", expires_at: null }
			: null;

		if (pathname === "/api/health") {
			sendJson(res, 200, { ok: true });
			return;
		}

		if (pathname === "/api/me") {
			if (!isAuthenticated) {
				sendJson(res, 401, {
					error: {
						code: "UNAUTHENTICATED",
						message: "Authentication required",
					},
				});
				return;
			}
			sendJson(res, 200, {
				id: 6,
				display_name: isAdmin ? "BTC Quản Trị" : "Nguyễn Tất Thủy",
				avatar_url: null,
				sex: "M",
				role: isAdmin ? "admin" : "member",
				scope_ok: true,
				consent_at: PILOT_TIMESTAMPS.consentAt,
				blocks: isBlocked
					? [
							{
								id: 77,
								scope: "event",
								event_slug: "pilot-2026",
								event_name: "50 năm ĐLPC vững bước và phát triển",
								reason_public: "Vi phạm thể lệ giải",
								expires_at: null,
								appeal_status: null,
							},
						]
					: [],
			});
			return;
		}

		if (pathname.startsWith("/api/")) {
			if (!isAuthenticated) {
				sendJson(res, 401, {
					error: {
						code: "UNAUTHENTICATED",
						message: "Authentication required",
					},
				});
				return;
			}

			if (pathname === "/api/events") {
				sendJson(res, 200, buildEventsListPayload(joined));
				return;
			}

			if (pathname === "/api/events/pilot-2026") {
				sendJson(res, 200, buildPilotDetailPayload(joined));
				return;
			}

			if (req.method === "POST" && pathname === "/api/events/pilot-2026/join") {
				if (isBlocked) {
					sendJson(res, 403, {
						error: {
							code: "BLOCKED",
							message: "You are blocked from joining this event",
						},
					});
					return;
				}
				sendJson(res, 200, {
					joined: true,
					event: "pilot-2026",
					team_id: 2,
					joined_at: PILOT_TIMESTAMPS.updatedAt,
				});
				return;
			}

			if (pathname === "/api/events/pilot-2026/leaderboard") {
				const type = reqUrl.searchParams.get("type") ?? "individual";
				if (type === "team") {
					const sort =
						reqUrl.searchParams.get("sort") === "avg" ? "avg" : "total";
					sendJson(res, 200, {
						event: "pilot-2026",
						type: "team",
						sort,
						version: 18,
						updated_at: PILOT_TIMESTAMPS.updatedAt,
						visibility: "members",
						total_km_event: 7975.4,
						rows: TEAM_ROWS,
					});
					return;
				}
				if (type === "daily") {
					const date = reqUrl.searchParams.get("date") ?? "2026-11-29";
					sendJson(res, 200, {
						event: "pilot-2026",
						type: "daily",
						date,
						version: 18,
						updated_at: PILOT_TIMESTAMPS.updatedAt,
						visibility: "members",
						total_km_event: 7975.4,
						rows: DAILY_ROWS,
					});
					return;
				}
				sendJson(res, 200, {
					event: "pilot-2026",
					type: "individual",
					version: 18,
					updated_at: PILOT_TIMESTAMPS.updatedAt,
					visibility: "members",
					total_km_event: 7975.4,
					rows: INDIVIDUAL_ROWS,
				});
				return;
			}

			if (pathname === "/api/events/pilot-2026/teams/1") {
				sendJson(res, 200, TEAM_1_DETAIL);
				return;
			}

			if (pathname === "/api/events/pilot-2026/me") {
				sendJson(
					res,
					200,
					joined
						? {
								...MY_PROGRESS_JOINED,
								rank: isBlocked ? null : MY_PROGRESS_JOINED.rank,
								blocked: blockedBanner,
							}
						: { joined: false, blocked: blockedBanner },
				);
				return;
			}

			if (pathname === "/api/events/pilot-2026/me/activities") {
				sendJson(res, 200, MY_ACTIVITIES_PAYLOAD);
				return;
			}

			if (pathname === "/api/stats/overview") {
				sendJson(res, 200, {
					events: { total: 5, live: 2, upcoming: 1, grace: 1, ended: 1 },
					participations: 431,
					unique_athletes: 112,
					total_km: 18420,
					activities: 2150,
					valid_activities: 2042,
					valid_rate: 0.95,
					km_14d: [
						{ date: "2026-11-16", km: 820, sunday: false },
						{ date: "2026-11-17", km: 760, sunday: false },
						{ date: "2026-11-18", km: 910, sunday: false },
						{ date: "2026-11-19", km: 680, sunday: false },
						{ date: "2026-11-20", km: 940, sunday: false },
						{ date: "2026-11-21", km: 1180, sunday: false },
						{ date: "2026-11-22", km: 1960, sunday: true },
						{ date: "2026-11-23", km: 850, sunday: false },
						{ date: "2026-11-24", km: 890, sunday: false },
						{ date: "2026-11-25", km: 1020, sunday: false },
						{ date: "2026-11-26", km: 790, sunday: false },
						{ date: "2026-11-27", km: 1120, sunday: false },
						{ date: "2026-11-28", km: 1340, sunday: false },
						{ date: "2026-11-29", km: 2240, sunday: true },
					],
					top_events: [
						{
							slug: "pilot-2026",
							name: "50 năm ĐLPC vững bước và phát triển",
							status: "running",
							total_km: 7975,
						},
						{
							slug: "nsn-23-vung-buoc-vuon-xa",
							name: "NSN 23 Vững bước vươn xa",
							status: "running",
							total_km: 5620,
						},
						{
							slug: "run-your-24-clb-ekiden",
							name: "CLB Ekiden 2026",
							status: "grace",
							total_km: 4825,
						},
					],
				});
				return;
			}

			if (pathname === "/api/events/pilot-2026/boards") {
				sendJson(res, 200, {
					event: "pilot-2026",
					sports: ["Run", "TrailRun"],
					boards: [
						{
							id: 1,
							slug: "bang-chung",
							name: "Bảng chung toàn CLB",
							format: "open",
							sex_filter: "all",
							goal_km: 72,
							goal_days: 12,
							is_goal_overridden: false,
							sort_order: 0,
							participant_count: 104,
						},
						{
							id: 2,
							slug: "ca-nhan-nu",
							name: "Cá nhân Nữ",
							format: "individual",
							sex_filter: "F",
							goal_km: 60,
							goal_days: 12,
							is_goal_overridden: true,
							sort_order: 1,
							participant_count: 42,
						},
						{
							id: 3,
							slug: "dong-doi",
							name: "Thi đấu Đồng đội",
							format: "team",
							sex_filter: "all",
							goal_km: 1200,
							goal_days: 12,
							is_goal_overridden: true,
							sort_order: 2,
							participant_count: 104,
						},
					],
				});
				return;
			}

			if (pathname === "/api/events/pilot-2026/activities") {
				sendJson(res, 200, {
					event: "pilot-2026",
					visibility: "summary",
					tier: isAdmin ? "admin" : "member",
					items: [
						{
							id: 901,
							user_id: 6,
							display_name: "Nguyễn Tất Thủy",
							avatar_url: null,
							team_id: 2,
							team_name: "Đội Tia Chớp",
							local_date: "2026-11-29",
							sport_type: "Run",
							is_private: false,
							distance_km: 12.5,
							moving_time_s: 3900,
							pace_s_per_km: 312,
							counted_km: 10,
							multiplier: 2,
							points_km: 20,
							status: "valid",
							...(isAdmin
								? {
										start_time: PILOT_TIMESTAMPS.updatedAt - 7200,
										name: "Long Run Chủ Nhật Hồ Tây",
										device_name: "Garmin Forerunner 265",
										final_status: "valid",
										risk_score: 0,
										reasons: [],
									}
								: {}),
						},
						{
							id: 902,
							user_id: 1,
							display_name: "Nguyễn Ngọc Uý",
							avatar_url: null,
							team_id: 1,
							team_name: "Đội Bình Minh",
							local_date: "2026-11-29",
							sport_type: "Run",
							is_private: true,
							distance_km: null,
							moving_time_s: null,
							pace_s_per_km: null,
							counted_km: 8,
							multiplier: 2,
							points_km: 16,
							status: "valid",
							...(isAdmin
								? {
										start_time: PILOT_TIMESTAMPS.updatedAt - 10800,
										name: "Chạy riêng tư buổi sáng",
										device_name: "COROS Pace 3",
										final_status: "valid",
										risk_score: 0,
										reasons: [],
									}
								: {}),
						},
					],
					next_cursor: null,
				});
				return;
			}

			if (pathname === "/api/activities/901") {
				sendJson(res, 200, {
					tier: "owner",
					id: 901,
					event_id: 1,
					event_slug: "pilot-2026",
					athlete: {
						id: 6,
						name: "Nguyễn Tất Thủy",
						avatar_url: null,
						team: "Đội Tia Chớp",
					},
					name: "Long Run Chủ Nhật Hồ Tây",
					date: "2026-11-29",
					start_time: PILOT_TIMESTAMPS.updatedAt - 7200,
					sport: "Run",
					is_private: false,
					device_name: "Garmin Forerunner 265",
					distance_km: 12.5,
					moving_time_s: 3900,
					elapsed_time_s: 3980,
					avg_pace_s_per_km: 312,
					elev_gain_m: 64,
					avg_hr: 154,
					max_hr: 173,
					avg_cadence: 176,
					splits: [
						{ d: 1000, t: 318 },
						{ d: 1000, t: 314 },
						{ d: 1000, t: 310 },
						{ d: 1000, t: 308 },
						{ d: 1000, t: 312 },
					],
					strava_url: "https://www.strava.com/activities/901",
					result: {
						auto_status: "valid",
						final_status: "valid",
						counted_km: 10,
						multiplier: 2,
						points_km: 20,
						reasons: [
							{
								code: "SUNDAY_BONUS",
								kind: "info",
								label: "Nhân đôi điểm Chủ nhật (×2)",
							},
							{
								code: "DAILY_CAP_APPLIED",
								kind: "info",
								label: "Áp trần 10 km/ngày",
							},
						],
						override_reason: null,
					},
					timeline: [
						{
							at: PILOT_TIMESTAMPS.updatedAt - 3100,
							kind: "synced",
							label: "Đã đồng bộ hoạt động từ Strava",
							reason: null,
						},
						{
							at: PILOT_TIMESTAMPS.updatedAt - 3090,
							kind: "evaluated",
							label: "Hệ thống chấm điểm tự động: Hợp lệ (20 km điểm)",
							reason: null,
						},
					],
				});
				return;
			}

			if (pathname === "/api/activities/901/streams") {
				sendJson(res, 200, {
					activity_id: 901,
					points: [
						{ x: 12, y: 78 },
						{ x: 24, y: 54 },
						{ x: 42, y: 28 },
						{ x: 66, y: 22 },
						{ x: 84, y: 44 },
						{ x: 76, y: 72 },
						{ x: 48, y: 84 },
						{ x: 18, y: 80 },
					],
					km_series: [
						{ km: 1, pace_s_per_km: 318, hr: 146, elev_m: 12 },
						{ km: 2, pace_s_per_km: 314, hr: 151, elev_m: 18 },
						{ km: 3, pace_s_per_km: 310, hr: 155, elev_m: 24 },
						{ km: 4, pace_s_per_km: 308, hr: 158, elev_m: 20 },
						{ km: 5, pace_s_per_km: 312, hr: 160, elev_m: 15 },
					],
					cached: true,
				});
				return;
			}

			if (pathname === "/api/admin/health") {
				sendJson(res, 200, {
					ok: true,
					checked_at: PILOT_TIMESTAMPS.updatedAt,
					webhooks: {
						pending: 1,
						failed: 0,
						oldest_pending_at: PILOT_TIMESTAMPS.updatedAt - 30,
					},
					backfills: { incomplete: 0, failed: 0 },
					strava_rate_limit: {
						limit_15m: 200,
						usage_15m: 28,
						limit_daily: 2000,
						usage_daily: 340,
						updated_at: PILOT_TIMESTAMPS.updatedAt - 60,
					},
					reauth_required_users: 1,
					crons: [
						{
							cron: "*/5 * * * *",
							last_run_at: PILOT_TIMESTAMPS.updatedAt - 120,
							expected_interval_sec: 300,
							stale: false,
							summary: null,
						},
						{
							cron: "0 */3 * * *",
							last_run_at: PILOT_TIMESTAMPS.updatedAt - 1800,
							expected_interval_sec: 10800,
							stale: false,
							summary: null,
						},
						{
							cron: "0 17 * * *",
							last_run_at: PILOT_TIMESTAMPS.updatedAt - 21600,
							expected_interval_sec: 86400,
							stale: false,
							summary: null,
						},
					],
					ops: {
						events_awaiting_finalize: 0,
						open_suspects: 2,
						open_appeals: 1,
					},
				});
				return;
			}

			if (pathname === "/api/admin/events") {
				sendJson(res, 200, {
					events: [
						{
							id: 1,
							slug: "pilot-2026-a1b2c3d4e",
							name: "50 năm ĐLPC vững bước và phát triển",
							category: "challenge",
							status: "running",
							display_status: "running",
							published: true,
							featured: true,
							timezone: "Asia/Ho_Chi_Minh",
							start_at: PILOT_TIMESTAMPS.startAt,
							end_at: PILOT_TIMESTAMPS.endAt,
							grace_hours: 72,
							has_teams: true,
							blocked_at: null,
							blocked_reason: null,
							ended_early_at: null,
							finalized_at: null,
							participant_count: 104,
							total_km: 7975.4,
							boards_count: 3,
							pending: { review: 2, suspects: 1, appeals: 1 },
						},
						{
							id: 2,
							slug: "thang-12-nhap-9z8y7x6w5",
							name: "Thử thách Giáng Sinh CLB 2026",
							category: "distance",
							status: "draft",
							display_status: "draft",
							published: false,
							featured: false,
							timezone: "Asia/Ho_Chi_Minh",
							start_at: epochAt("2026-12-15T00:00:00+07:00"),
							end_at: epochAt("2026-12-31T23:59:59+07:00"),
							grace_hours: 48,
							has_teams: false,
							blocked_at: null,
							blocked_reason: null,
							ended_early_at: null,
							finalized_at: null,
							participant_count: 0,
							total_km: 0,
							boards_count: 1,
							pending: { review: 0, suspects: 0, appeals: 0 },
						},
					],
					tab_counts: {
						all: 2,
						running: 1,
						upcoming: 0,
						grace: 0,
						ended: 0,
						draft: 1,
						blocked: 0,
					},
					pending_badge_total: 4,
				});
				return;
			}

			if (pathname === "/api/admin/events/1") {
				sendJson(res, 200, {
					id: 1,
					slug: "pilot-2026-a1b2c3d4e",
					name: "50 năm ĐLPC vững bước và phát triển",
					description: "Giải chạy bộ trực tuyến nội bộ CLB.",
					category: "challenge",
					status: "running",
					display_status: "running",
					published: true,
					featured: true,
					timezone: "Asia/Ho_Chi_Minh",
					registration_open_at: PILOT_TIMESTAMPS.registrationOpenAt,
					start_at: PILOT_TIMESTAMPS.startAt,
					end_at: PILOT_TIMESTAMPS.endAt,
					team_lock_at: PILOT_TIMESTAMPS.teamLockAt,
					start_date: "2026-11-21",
					end_date: "2027-02-28",
					registration_open_date: "2026-11-18",
					team_lock_date: "2027-02-15",
					grace_hours: 72,
					has_teams: true,
					blocked_at: null,
					blocked_reason: null,
					ended_early_at: null,
					finalized_at: null,
					created_at: PILOT_TIMESTAMPS.registrationOpenAt,
					participant_count: 104,
					total_km: 7975.4,
					rules: MOCK_DEFAULT_RULES,
					boards: [
						{
							id: 1,
							slug: "bang-chung",
							name: "Bảng chung toàn CLB",
							format: "open",
							sex_filter: "all",
							goal_km: null,
							goal_days: null,
							sort_order: 0,
							participant_count: 104,
						},
						{
							id: 2,
							slug: "dong-doi",
							name: "Thi đấu Đồng đội",
							format: "team",
							sex_filter: "all",
							goal_km: 1200,
							goal_days: 12,
							sort_order: 1,
							participant_count: 104,
						},
					],
					teams: PILOT_TEAMS,
					counts: {
						review: 2,
						suspects: 1,
						blocks: 1,
						appeals: 1,
						audit: 3,
					},
				});
				return;
			}

			if (pathname === "/api/admin/events/1/review-queue") {
				sendJson(res, 200, {
					items: [
						{
							activity_id: 951,
							user_id: 14,
							display_name: "Phạm Quốc Hưng",
							avatar_url: null,
							team_name: "Đội Cao Nguyên",
							sport_type: "Run",
							name: "Tempo tối công viên",
							start_at: PILOT_TIMESTAMPS.updatedAt - 3600,
							local_date: "2026-11-29",
							distance_km: 10.2,
							moving_time_s: 2520,
							pace_s_per_km: 247,
							device_name: "Apple Watch Ultra",
							auto_status: "review",
							final_status: "review",
							risk_score: 30,
							reasons: [
								{
									code: "SPLIT_TOO_FAST",
									kind: "review",
									label: "Có km nhanh bất thường (< 2:40/km)",
								},
							],
							strava_url: "https://www.strava.com/activities/951",
						},
					],
					next_cursor: null,
				});
				return;
			}

			if (pathname === "/api/admin/events/1/suspects") {
				sendJson(res, 200, {
					items: [
						{
							user_id: 19,
							display_name: "Đặng Hoàng Long",
							avatar_url: null,
							team_id: 4,
							team_name: "Đội Bứt Phá",
							score: 85,
							level: "suspect",
							top_reasons: [
								{ code: "COPIED_ROUTE", points: 50, activity_id: 960 },
								{ code: "SPEED_IMPOSSIBLE", points: 30, activity_id: 961 },
							],
							review_count: 2,
							rejected_count: 1,
							review_status: "open",
							admin_note: null,
							is_blocked: false,
							is_new: true,
							updated_at: PILOT_TIMESTAMPS.updatedAt - 300,
						},
					],
				});
				return;
			}

			if (pathname === "/api/admin/blocks") {
				sendJson(res, 200, {
					items: [
						{
							id: 77,
							user_id: 40,
							user_display_name: "Hoàng Văn Nam",
							user_avatar_url: null,
							event_id: 1,
							event_slug: "pilot-2026-a1b2c3d4e",
							event_name: "50 năm ĐLPC vững bước và phát triển",
							status: "active",
							reason_code: "COPIED_DATA",
							reason_public:
								"Tài khoản bị loại khỏi xếp hạng do dữ liệu hoạt động không hợp lệ.",
							reason_internal: "Trùng hoàn toàn mã tuyến đường với VĐV #12.",
							blocked_by: 1,
							blocked_by_name: "Admin Minh",
							blocked_at: PILOT_TIMESTAMPS.updatedAt - 7200,
							expires_at: null,
							lifted_by: null,
							lifted_by_name: null,
							lifted_at: null,
							lift_note: null,
							open_appeal_id: 11,
						},
					],
				});
				return;
			}

			if (pathname === "/api/admin/appeals") {
				sendJson(res, 200, {
					items: [
						{
							id: 11,
							block_id: 77,
							user_id: 40,
							user_display_name: "Hoàng Văn Nam",
							user_avatar_url: null,
							event_id: 1,
							event_slug: "pilot-2026-a1b2c3d4e",
							event_name: "50 năm ĐLPC vững bước và phát triển",
							block_reason_code: "COPIED_DATA",
							block_reason_public:
								"Tài khoản bị loại khỏi xếp hạng do dữ liệu hoạt động không hợp lệ.",
							block_reason_internal:
								"Trùng hoàn toàn mã tuyến đường với VĐV #12.",
							blocked_by: 1,
							blocked_by_name: "Admin Minh",
							blocked_at: PILOT_TIMESTAMPS.updatedAt - 7200,
							message:
								"Hôm đó nhóm em xuất phát cùng lúc tại công viên Thống Nhất, mong BTC đối chiếu nhịp tim gốc.",
							status: "open",
							created_at: PILOT_TIMESTAMPS.updatedAt - 1800,
							resolved_by: null,
							resolved_by_name: null,
							resolved_at: null,
							resolution_note: null,
						},
					],
				});
				return;
			}

			if (pathname === "/api/admin/events/1/reconciliation") {
				sendJson(res, 200, {
					event_id: 1,
					summary: {
						participants_count: 2,
						discrepancy_count: 1,
						unexplained_count: 0,
						total_strava_km: 215.3,
						total_valid_km: 210.3,
						total_points_km: 250.2,
					},
					items: [
						{
							user_id: 6,
							display_name: "Phạm Thu Trang",
							user_status: "active",
							team_id: 2,
							team_name: "Đội Tia Chớp",
							blocked: false,
							strava_km: 93.5,
							valid_km: 88.5,
							points_km: 106.0,
							delta_km: 5.0,
							unexplained_km: 0,
							unexplained: false,
							counts: {
								total: 10,
								valid: 9,
								review: 0,
								rejected: 1,
								duplicate: 0,
								unevaluated: 0,
							},
							breakdown: [{ code: "MANUAL", km: 5.0, count: 1 }],
						},
						{
							user_id: 1,
							display_name: "Nguyễn Ngọc Uý",
							user_status: "active",
							team_id: 1,
							team_name: "Đội Bình Minh",
							blocked: false,
							strava_km: 121.8,
							valid_km: 121.8,
							points_km: 144.2,
							delta_km: 0,
							unexplained_km: 0,
							unexplained: false,
							counts: {
								total: 14,
								valid: 14,
								review: 0,
								rejected: 0,
								duplicate: 0,
								unevaluated: 0,
							},
							breakdown: [],
						},
					],
				});
				return;
			}

			if (pathname === "/api/admin/events/1/audit-log") {
				sendJson(res, 200, {
					items: [
						{
							id: 301,
							event_id: 1,
							event_slug: "pilot-2026-a1b2c3d4e",
							event_name: "50 năm ĐLPC vững bước và phát triển",
							actor_user_id: 1,
							actor_display_name: "Admin Minh",
							actor_role: "admin",
							action: "block_user",
							target_type: "user",
							target_id: "40",
							target_label: "Hoàng Văn Nam",
							reason: "Trùng hoàn toàn mã tuyến đường với VĐV #12.",
							result: "blocked",
							payload: { scope: "event", reason_code: "COPIED_DATA" },
							created_at: PILOT_TIMESTAMPS.updatedAt - 7200,
						},
						{
							id: 300,
							event_id: 1,
							event_slug: "pilot-2026-a1b2c3d4e",
							event_name: "50 năm ĐLPC vững bước và phát triển",
							actor_user_id: null,
							actor_display_name: null,
							actor_role: "system",
							action: "auto_flag",
							target_type: "user",
							target_id: "19",
							target_label: "Đặng Hoàng Long",
							reason: null,
							result: "suspect",
							payload: { score: 85, level: "suspect" },
							created_at: PILOT_TIMESTAMPS.updatedAt - 9600,
						},
					],
					next_cursor: null,
				});
				return;
			}

			sendJson(res, 404, {
				error: { code: "NOT_FOUND", message: "Mock endpoint not found" },
			});
			return;
		}

		// Phục vụ file tĩnh trong `public/` kèm chặn path-traversal / URIError và SPA fallback về `public/index.html`
		let decoded;
		try {
			decoded = decodeURIComponent(pathname);
		} catch {
			res.writeHead(400, {
				"Content-Type": "text/plain; charset=utf-8",
				"Cache-Control": "no-store",
			});
			res.end("Bad Request");
			return;
		}

		if (decoded.includes("\0")) {
			res.writeHead(400, {
				"Content-Type": "text/plain; charset=utf-8",
				"Cache-Control": "no-store",
			});
			res.end("Bad Request");
			return;
		}

		const candidate = resolve(publicDir, decoded.replace(/^[/\\]+/, ""));
		const rel = relative(publicDir, candidate);
		let targetPath = indexHtmlPath;
		if (
			rel !== "" &&
			!rel.startsWith("..") &&
			!isAbsolute(rel) &&
			existsSync(candidate) &&
			lstatSync(candidate).isFile()
		) {
			targetPath = candidate;
		}

		const ext = extname(targetPath).toLowerCase();
		const contentType = MIME_TYPES[ext] ?? "application/octet-stream";
		const content = readFileSync(targetPath);
		res.writeHead(200, {
			"Content-Type": contentType,
			"Cache-Control": "no-store",
			"Content-Length": content.byteLength,
		});
		res.end(content);
	});

	server.on("connection", (socket) => {
		openSockets.add(socket);
		socket.on("error", () => socket.destroy());
		socket.on("close", () => openSockets.delete(socket));
	});

	// Handshake WebSocket RFC 6455 tối giản để `useLeaderboardLive` bật chỉ báo `LIVE · WS`
	server.on("upgrade", (req, socket) => {
		socket.on("error", () => socket.destroy());
		const key = req.headers["sec-websocket-key"];
		if (typeof key !== "string" || !req.url?.startsWith("/api/events/")) {
			socket.destroy();
			return;
		}
		openSockets.add(socket);
		socket.on("close", () => openSockets.delete(socket));

		const accept = createHash("sha1")
			.update(key + WS_MAGIC_GUID)
			.digest("base64");
		socket.write(
			[
				"HTTP/1.1 101 Switching Protocols",
				"Upgrade: websocket",
				"Connection: Upgrade",
				`Sec-WebSocket-Accept: ${accept}`,
				"\r\n",
			].join("\r\n"),
		);
		socket.write(
			encodeWsTextFrame(JSON.stringify({ type: "hello", version: 18 })),
		);
		socket.resume();
	});

	return new Promise((resolvePromise, rejectPromise) => {
		server.once("error", rejectPromise);
		server.listen(0, "127.0.0.1", () => {
			const address = server.address();
			if (!address || typeof address === "string") {
				rejectPromise(new Error("Failed to bind local screenshot HTTP server"));
				return;
			}
			const close = () =>
				new Promise((done) => {
					for (const sock of openSockets) {
						sock.destroy();
					}
					server.close(() => done());
				});
			resolvePromise({
				baseUrl: `http://127.0.0.1:${address.port}`,
				close,
			});
		});
	});
}

const VIEWPORTS = [
	{ label: "1280x800", width: 1280, height: 800 },
	{ label: "390x844", width: 390, height: 844 },
];

const REACT_ROUTES = [
	{
		slug: "home",
		path: "/",
		guest: true,
		joined: false,
		blocked: false,
		waitLiveWs: false,
		waitForText: "Giải chạy nội bộ CLB",
	},
	{
		slug: "events",
		path: "/events",
		guest: false,
		joined: true,
		blocked: false,
		waitLiveWs: false,
		waitForText: "50 năm ĐLPC vững bước và phát triển",
	},
	{
		slug: "event-overview",
		path: "/events/pilot-2026",
		guest: false,
		joined: true,
		blocked: false,
		waitLiveWs: false,
		waitForText: "Tóm tắt thể lệ tự động",
	},
	{
		slug: "event-blocked-banner",
		path: "/events/pilot-2026",
		guest: false,
		joined: true,
		blocked: true,
		waitLiveWs: false,
		waitForText: "Tài khoản của bạn đang bị loại khỏi xếp hạng giải",
	},
	{
		slug: "event-board-guest",
		path: "/events/pilot-2026?tab=board",
		guest: true,
		joined: false,
		blocked: false,
		waitLiveWs: false,
		waitForText: "Đăng nhập thành viên CLB để xem sự kiện & Bảng xếp hạng",
	},
	{
		slug: "event-board-individual",
		path: "/events/pilot-2026?tab=board",
		guest: false,
		joined: true,
		blocked: false,
		waitLiveWs: true,
		waitForText: "Nguyễn Ngọc Uý",
	},
	{
		slug: "event-board-team",
		path: "/events/pilot-2026?tab=board&mode=team",
		guest: false,
		joined: true,
		blocked: false,
		waitLiveWs: true,
		waitForText: "Đội Bình Minh",
	},
	{
		slug: "event-board-daily",
		path: "/events/pilot-2026?tab=board&mode=daily&date=2026-11-29",
		guest: false,
		joined: true,
		blocked: false,
		waitLiveWs: true,
		waitForText: "Nguyễn Ngọc Uý",
	},
	{
		slug: "event-leaderboard",
		path: "/events/pilot-2026/leaderboard",
		guest: false,
		joined: true,
		blocked: false,
		waitLiveWs: true,
		waitForText: "Nguyễn Ngọc Uý",
	},
	{
		slug: "event-me",
		path: "/events/pilot-2026?tab=me",
		guest: false,
		joined: true,
		blocked: false,
		waitLiveWs: false,
		waitForText: "Tiến độ hoàn thành của bạn",
	},
	{
		slug: "event-me-standalone",
		path: "/events/pilot-2026/me",
		guest: false,
		joined: true,
		blocked: false,
		waitLiveWs: false,
		waitForText: "Tiến độ hoàn thành của bạn",
	},
	{
		slug: "event-my-log",
		path: "/events/pilot-2026?tab=my-log",
		guest: false,
		joined: true,
		blocked: false,
		waitLiveWs: false,
		waitForText: "Garmin Forerunner 265",
	},
	{
		slug: "event-join",
		path: "/events/pilot-2026/join",
		guest: false,
		joined: false,
		blocked: false,
		waitLiveWs: false,
		waitForText: "Xác nhận tham gia & Đồng bộ Strava",
	},
	{
		slug: "event-join-joined",
		path: "/events/pilot-2026/join",
		guest: false,
		joined: true,
		blocked: false,
		waitLiveWs: false,
		waitForText: "Bạn đã là vận động viên chính thức của giải",
	},
	{
		slug: "event-join-blocked",
		path: "/events/pilot-2026/join",
		guest: false,
		joined: false,
		blocked: true,
		waitLiveWs: false,
		waitForText: "Tài khoản đang bị khoá quyền tham gia giải",
	},
	{
		slug: "event-team-1",
		path: "/events/pilot-2026/teams/1",
		guest: false,
		joined: true,
		blocked: false,
		waitLiveWs: false,
		waitForText: "Danh sách thành viên đội",
	},
	{
		slug: "me",
		path: "/me",
		guest: false,
		joined: true,
		blocked: false,
		waitLiveWs: false,
		waitForText: "Hồ sơ của bạn",
	},
	{
		slug: "activities",
		path: "/activities?event=pilot-2026",
		guest: false,
		joined: true,
		blocked: false,
		waitLiveWs: false,
		waitForText: "Nhật ký hoạt động CLB",
	},
	{
		slug: "activity-detail",
		path: "/activities/901?event=pilot-2026",
		guest: false,
		joined: true,
		blocked: false,
		waitLiveWs: false,
		waitForText: "Long Run Chủ Nhật Hồ Tây",
	},
	{
		slug: "admin-events",
		path: "/admin/events",
		guest: false,
		admin: true,
		joined: true,
		blocked: false,
		waitLiveWs: false,
		waitForText: "Thử thách Giáng Sinh CLB 2026",
	},
	{
		slug: "admin-event-new",
		path: "/admin/events/new",
		guest: false,
		admin: true,
		joined: true,
		blocked: false,
		waitLiveWs: false,
		waitForText: "Tạo sự kiện mới",
	},
	{
		slug: "admin-event-review",
		path: "/admin/events/1?tab=review",
		guest: false,
		admin: true,
		joined: true,
		blocked: false,
		waitLiveWs: false,
		waitForText: "Hàng chờ duyệt hoạt động",
	},
	{
		slug: "admin-event-reconciliation",
		path: "/admin/events/1?tab=reconciliation",
		guest: false,
		admin: true,
		joined: true,
		blocked: false,
		waitLiveWs: false,
		waitForText: "Đối soát quãng đường theo vận động viên",
	},
	{
		slug: "admin-event-suspects",
		path: "/admin/events/1?tab=suspects",
		guest: false,
		admin: true,
		joined: true,
		blocked: false,
		waitLiveWs: false,
		waitForText: "Giám sát điểm nghi vấn vận động viên",
	},
	{
		slug: "admin-event-blocks",
		path: "/admin/events/1?tab=blocks",
		guest: false,
		admin: true,
		joined: true,
		blocked: false,
		waitLiveWs: false,
		waitForText: "Hàng chờ đơn kháng nghị",
	},
	{
		slug: "admin-event-audit",
		path: "/admin/events/1?tab=audit",
		guest: false,
		admin: true,
		joined: true,
		blocked: false,
		waitLiveWs: false,
		waitForText: "Nhật ký quyết định",
	},
	{
		slug: "privacy",
		path: "/privacy",
		guest: false,
		joined: true,
		blocked: false,
		waitLiveWs: false,
		waitForText: "Chính sách quyền riêng tư & dữ liệu Strava",
	},
	{
		slug: "help",
		path: "/help",
		guest: false,
		joined: true,
		blocked: false,
		waitLiveWs: false,
		waitForText: "Hướng dẫn vận động viên & Câu hỏi thường gặp",
	},
];

const MOCKUP_VIEWS = [
	{
		slug: "events",
		setup: async (page) => {
			await page.locator('[data-action="go-events-list"]').click();
			await page.getByText("Tất cả sự kiện").waitFor();
		},
	},
	{
		slug: "event-overview",
		setup: async (page) => {
			await page.locator('[data-event-tab="overview"]').click();
			await page.getByText("Tóm tắt thể lệ tự động").waitFor();
		},
	},
	{
		slug: "event-blocked-banner",
		setup: async (page) => {
			await page.locator('[data-role-btn="blocked"]').click();
			await page.locator('[data-event-tab="overview"]').click();
			await page
				.getByText("Tài khoản của bạn đang bị loại khỏi xếp hạng giải")
				.waitFor();
		},
	},
	{
		slug: "event-board-guest",
		setup: async (page) => {
			await page.locator('[data-role-btn="guest"]').click();
			await page
				.getByText("Đăng nhập thành viên CLB để xem Bảng xếp hạng")
				.waitFor();
		},
	},
	{
		slug: "event-board-individual",
		setup: async (page) => {
			await page.locator(".podium-stage").waitFor();
		},
	},
	{
		slug: "event-board-team",
		setup: async (page) => {
			await page.locator('[data-bxh-mode="team"]').click();
			await page.getByText("Đội thi đấu (Bấm xem thành viên)").waitFor();
		},
	},
	{
		slug: "event-board-daily",
		setup: async (page) => {
			await page.locator('[data-bxh-mode="daily"]').click();
			await page.getByText("CN ×2").first().waitFor();
		},
	},
	{
		slug: "event-me",
		setup: async (page) => {
			await page.locator('[data-event-tab="me"]').click();
			await page.getByText("Tiến độ hoàn thành của bạn").waitFor();
		},
	},
	{
		slug: "event-my-log",
		setup: async (page) => {
			await page.locator('[data-event-tab="my-log"]').click();
			await page.getByText("Garmin Forerunner 265").first().waitFor();
		},
	},
	{
		slug: "event-join",
		setup: async (page) => {
			await page.locator('[data-action="go-join-screen"]').first().click();
			await page.locator(".stepper-bar").waitFor();
		},
	},
	{
		slug: "event-join-joined",
		setup: async (page) => {
			await page.locator('[data-action="go-join-screen"]').first().click();
			await page.locator("#chk-consent-ac").check();
			await page.locator('#join-event-form button[type="submit"]').click();
			await page
				.getByText("Bạn đã là vận động viên chính thức của giải")
				.waitFor();
			await page.evaluate(() => {
				document.getElementById("toast-stack")?.replaceChildren();
			});
		},
	},
	{
		slug: "event-join-blocked",
		setup: async (page) => {
			await page.locator('[data-role-btn="blocked"]').click();
			await page.locator('[data-action="go-join-screen"]').first().click();
			await page
				.getByText("Tài khoản đang bị khoá quyền tham gia giải")
				.waitFor();
		},
	},
	{
		slug: "event-team-1",
		setup: async (page) => {
			await page.locator('[data-bxh-mode="team"]').click();
			await page.locator('[data-open-team="t1"]').click();
			await page.locator("#modal-root h3").waitFor();
		},
	},
];

async function captureReactScreenshots(browser, baseUrl) {
	for (const colorScheme of ["light", "dark"]) {
		for (const vp of VIEWPORTS) {
			const context = await browser.newContext({
				viewport: { width: vp.width, height: vp.height },
				colorScheme,
				reducedMotion: "reduce",
			});
			await context.clock.setFixedTime(new Date("2026-11-29T19:00:00+07:00"));

			try {
				const page = await context.newPage();
				for (const item of REACT_ROUTES) {
					await context.clearCookies();
					if (!item.guest) {
						await context.addCookies([
							{ name: "sid", value: "mock-session", url: baseUrl },
							{
								name: "mock_joined",
								value: item.joined ? "1" : "0",
								url: baseUrl,
							},
							{
								name: "mock_blocked",
								value: item.blocked ? "1" : "0",
								url: baseUrl,
							},
							{
								name: "mock_admin",
								value: item.admin ? "1" : "0",
								url: baseUrl,
							},
						]);
					}

					await page.goto(`${baseUrl}${item.path}`, { waitUntil: "load" });
					await page.getByText(item.waitForText).first().waitFor({
						state: "visible",
						timeout: 15_000,
					});

					if (item.waitLiveWs) {
						await page.getByText("Trực tiếp", { exact: true }).waitFor({
							state: vp.width >= 640 ? "visible" : "attached",
							timeout: 15_000,
						});
					}

					const fileName = `react-${item.slug}-${vp.label}-${colorScheme}.png`;
					await page.screenshot({
						path: resolve(outDir, fileName),
						fullPage: true,
					});
				}
			} finally {
				await context.close();
			}
		}
	}
}

async function captureMockupScreenshots(browser) {
	const mockupFileUrl = pathToFileURL(mockupHtmlPath).href;

	for (const vp of VIEWPORTS) {
		const context = await browser.newContext({
			viewport: { width: vp.width, height: vp.height },
			colorScheme: "light",
			reducedMotion: "reduce",
		});

		// Chặn request Google Fonts bên ngoài để chụp tức thì, tất định cả khi offline.
		await context.route(
			/^https?:\/\/fonts\.(googleapis|gstatic)\.com\//,
			(route) => route.abort(),
		);

		try {
			const page = await context.newPage();
			for (const view of MOCKUP_VIEWS) {
				await page.goto(mockupFileUrl, { waitUntil: "domcontentloaded" });
				await page.locator("#app-root").waitFor({ state: "attached" });
				await view.setup(page);
				await page.evaluate(() => window.scrollTo(0, 0));

				const fileName = `mockup-${view.slug}-${vp.label}.png`;
				await page.screenshot({
					path: resolve(outDir, fileName),
					fullPage: view.slug !== "event-team-1",
				});
			}
		} finally {
			await context.close();
		}
	}
}

async function main() {
	ensureWebBuild();

	rmSync(outDir, { recursive: true, force: true });
	mkdirSync(outDir, { recursive: true });

	const { baseUrl, close } = await startLocalMockServer();
	try {
		const browser = await chromium.launch({ headless: true });
		try {
			await captureReactScreenshots(browser, baseUrl);
			await captureMockupScreenshots(browser);
		} finally {
			await browser.close();
		}
	} finally {
		await close();
	}

	const generatedFiles = readdirSync(outDir)
		.filter((name) => name.endsWith(".png"))
		.sort();

	console.log(
		`Generated ${generatedFiles.length} screenshots in test-results/mockup-compare/:`,
	);
	for (const name of generatedFiles) {
		console.log(` - ${name}`);
	}
}

await main();
