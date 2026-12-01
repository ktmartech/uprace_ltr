/**
 * Nguồn hoạt động trừu tượng (rule 04): mọi truy cập hoạt động đi qua interface này
 * để có thể thêm Garmin/GPX nếu Strava từ chối app review.
 */

import type { RateLimitInfo } from "../strava/client";
import type { ActivityRow } from "../strava/mapper";

export type ActivitySourceName = "strava";

export interface SourceActivity {
	readonly source: ActivitySourceName;
	/** Id hoạt động phía nguồn (Strava activity id dạng chuỗi). */
	readonly externalId: string;
	/** Id chủ hoạt động phía nguồn (Strava `athlete.id` dạng chuỗi) để đối chiếu `owner_id`. */
	readonly ownerExternalId: string;
	/** Hàng đã chuẩn hoá cho bảng `activities` (không chứa polyline thô hay trường thừa). */
	readonly row: ActivityRow;
}

export interface SummarySourceActivity extends SourceActivity {
	/** Bản tóm tắt thiếu `splits_metric` (đánh dấu để backfill quyết định gọi chi tiết). */
	readonly needsDetailFetch: boolean;
}

export interface GetActivityOptions {
	/** Thời điểm phát hiện lần đầu (vd `webhook.event_time`); mặc định = `now`. */
	readonly firstSeenAt?: number;
	/** Thời điểm đồng bộ hiện tại (Unix giây UTC). */
	readonly now?: number;
}

export interface GetActivityResult {
	/** `null` khi hoạt động bị xoá hoặc không còn quyền truy cập (404 / 403). */
	readonly activity: SourceActivity | null;
	readonly rateLimit: RateLimitInfo | null;
}

export interface ListActivitiesOptions {
	/** Unix giây UTC: chỉ lấy hoạt động bắt đầu sau mốc này (vd `min(event.start_at)`). */
	readonly after: number;
	/** Unix giây UTC: chỉ lấy hoạt động bắt đầu trước mốc này. */
	readonly before?: number;
	/** Trang bắt đầu từ `1`. */
	readonly page?: number;
	/** Số phần tử mỗi trang (`1..200`, mặc định `100`). */
	readonly perPage?: number;
	/** Thời điểm đồng bộ hiện tại (Unix giây UTC). */
	readonly now?: number;
}

export interface ListActivitiesResult {
	readonly activities: SummarySourceActivity[];
	readonly rateLimit: RateLimitInfo | null;
}

export interface PaginateActivitiesOptions {
	readonly after: number;
	readonly before?: number;
	readonly startPage?: number;
	readonly perPage?: number;
	readonly now?: number;
	/** Callback kiểm tra sau mỗi trang không rỗng (vd `isNearLimit(rateLimit)`) để tạm dừng và lưu `nextPage`. */
	readonly shouldStopAfterPage?: (ctx: {
		readonly page: number;
		readonly rateLimit: RateLimitInfo | null;
		readonly totalFetched: number;
	}) => boolean;
}

export interface PaginateActivitiesResult {
	readonly activities: SummarySourceActivity[];
	/** `null` khi đã gặp trang rỗng (hết dữ liệu); số trang tiếp theo nếu tạm dừng sớm theo `shouldStopAfterPage`. */
	readonly nextPage: number | null;
	readonly stoppedEarly: boolean;
	readonly rateLimit: RateLimitInfo | null;
}

export interface ActivitySource {
	readonly name: ActivitySourceName;
	getActivity(
		userId: number,
		externalId: string,
		opts?: GetActivityOptions,
	): Promise<GetActivityResult>;
	listActivities(
		userId: number,
		opts: ListActivitiesOptions,
	): Promise<ListActivitiesResult>;
	listAllActivities(
		userId: number,
		opts: PaginateActivitiesOptions,
	): Promise<PaginateActivitiesResult>;
}
