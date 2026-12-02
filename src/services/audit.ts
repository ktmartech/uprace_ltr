import {
	type AuditAction,
	type AuditActorRole,
	type AuditTargetType,
	isReasonRequiredAction,
	REASON_MIN_LENGTH,
	reasonSchema,
} from "@shared/audit";
import { AppError } from "@shared/errors";

export interface AuditActor {
	readonly id: number | null;
	readonly role: AuditActorRole;
}

export interface PrepareAuditInsertParams {
	readonly eventId: number | null;
	readonly actor: AuditActor;
	readonly action: AuditAction;
	readonly targetType: AuditTargetType | null;
	readonly targetId: string | number | null;
	readonly reason?: string | null;
	readonly result?: string | null;
	/**
	 * Chỉ lưu trạng thái trước/sau, mã lý do, diff cấu hình (rule 07, Strava Policy §7.4).
	 * Tuyệt đối KHÔNG truyền dữ liệu Strava gốc (tên bài chạy, toạ độ, nhịp tim, token, strava_athlete_id).
	 */
	readonly payload?: Record<string, unknown> | null;
	readonly nowSec?: number;
}

const FORBIDDEN_STRAVA_PAYLOAD_KEYS: ReadonlySet<string> = new Set([
	"access_token",
	"refresh_token",
	"access_token_enc",
	"refresh_token_enc",
	"strava_athlete_id",
	"polyline",
	"summary_polyline",
	"latlng",
	"heartrate",
	"splits_metric",
]);

function assertNoStravaPayloadKeys(value: unknown): void {
	if (!value || typeof value !== "object") {
		return;
	}
	if (Array.isArray(value)) {
		for (const item of value) {
			assertNoStravaPayloadKeys(item);
		}
		return;
	}
	for (const [k, v] of Object.entries(value)) {
		if (FORBIDDEN_STRAVA_PAYLOAD_KEYS.has(k)) {
			throw new Error(
				`Forbidden Strava field '${k}' in audit_logs.payload_json`,
			);
		}
		assertNoStravaPayloadKeys(v);
	}
}

/**
 * Tạo `D1PreparedStatement` INSERT vào `audit_logs` để nối vào CÙNG `db.batch` với thao tác đổi trạng thái
 * (T4.2, rule 03 §7, rule 10, BR-29, BR-30).
 * Hàm này cố ý KHÔNG tự `.run()` để buộc mọi nơi gọi phải gom chung giao dịch.
 */
export function prepareAuditInsert(
	db: D1Database,
	params: PrepareAuditInsertParams,
): D1PreparedStatement {
	let normalizedReason: string | null = null;

	if (isReasonRequiredAction(params.action)) {
		const parsedReason = reasonSchema.safeParse(params.reason);
		if (!parsedReason.success) {
			throw new AppError(
				"REASON_REQUIRED",
				400,
				`Action '${params.action}' requires a reason of at least ${REASON_MIN_LENGTH} characters`,
			);
		}
		normalizedReason = parsedReason.data;
	} else if (typeof params.reason === "string") {
		const trimmed = params.reason.normalize("NFC").trim();
		normalizedReason = trimmed.length > 0 ? trimmed : null;
	}

	if (params.payload) {
		assertNoStravaPayloadKeys(params.payload);
	}

	const payloadJson = params.payload ? JSON.stringify(params.payload) : null;
	const targetIdText =
		params.targetId === null || params.targetId === undefined
			? null
			: String(params.targetId);
	const createdAt = params.nowSec ?? Math.floor(Date.now() / 1000);

	return db
		.prepare(
			`INSERT INTO audit_logs (
			   event_id, actor_user_id, actor_role, action,
			   target_type, target_id, reason, result, payload_json, created_at
			 ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)`,
		)
		.bind(
			params.eventId,
			params.actor.id,
			params.actor.role,
			params.action,
			params.targetType,
			targetIdText,
			normalizedReason,
			params.result ?? null,
			payloadJson,
			createdAt,
		);
}
