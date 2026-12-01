/**
 * Nguồn hoạt động trừu tượng (rule 04): để có thể thêm Garmin/GPX nếu Strava từ chối app.
 * Sprint 1 chỉ định nghĩa kiểu; Strava cài đặt ở Sprint 2 (đồng bộ/backfill) dựa trên `StravaClient`.
 */

export type ActivitySourceName = "strava";

/** Hoạt động thô từ nguồn ngoài, chưa map sang bảng `activities` (mapper ở Sprint 2, docs/05 §4). */
export interface SourceActivity {
	source: ActivitySourceName;
	/** Id hoạt động phía nguồn (Strava activity id dạng chuỗi để tránh tràn số). */
	externalId: string;
	/** Payload gốc; chỉ mapper được đọc, không trả thẳng cho client (rule 04 §Tuân thủ). */
	raw: unknown;
}

export interface ListActivitiesOptions {
	/** Unix giây: chỉ lấy hoạt động bắt đầu sau mốc này (vd `event.start_at`). */
	after: number;
	page?: number;
	perPage?: number;
}

export interface ActivitySource {
	readonly name: ActivitySourceName;
	listActivities(
		userId: number,
		opts: ListActivitiesOptions,
	): Promise<SourceActivity[]>;
	/** `null` khi hoạt động không còn truy cập được (404/403 → đánh `deleted_at`). */
	getActivity(
		userId: number,
		externalId: string,
	): Promise<SourceActivity | null>;
}
