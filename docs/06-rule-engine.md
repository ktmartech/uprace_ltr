# 06 — Rule engine (chấm hoạt động hợp lệ)

## 1. Nguyên tắc

- **Hàm thuần** `evaluate(event, rules, activities, overrides, participant) → {results, stats}`: không I/O → dễ unit test, chạy được cả trong Worker lẫn script.
- **Chấm lại toàn bộ hoạt động của 1 VĐV trong 1 sự kiện** mỗi khi có thay đổi. Lý do: dedupe, giới hạn km/ngày, xoá hoạt động đều có hiệu ứng lan sang hoạt động khác cùng ngày → chấm tăng dần rất dễ sai. Một VĐV ≤ ~100 hoạt động/giải → < 2 ms CPU.
- Luật lấy từ `events.rules_json`. Đổi luật → nút "Chấm lại toàn giải".

## 2. Cấu hình luật (`rules_json`)

```jsonc
{
  "sports": {
    "run":  { "sport_types": ["Run", "TrailRun"], "enabled": true,
              "pace_min_s": 210, "pace_max_s": 900, "min_distance_km": 1 },
    "walk": { "sport_types": ["Walk", "Hike"], "enabled": false,
              "pace_min_s": 360, "pace_max_s": 1200, "min_distance_km": 1 }
  },
  "pace_basis": "moving_time",          // hoặc "elapsed_time"
  "reject_manual": true,
  "require_gps": true,
  "allow_trainer": false,               // máy chạy bộ
  "sync_deadline_hours": 72,
  "dedupe": {
    "enabled": true,
    "overlap_ratio": 0.5,               // chồng ≥ 50% thời lượng hoạt động ngắn hơn
    "device_priority": ["garmin", "coros", "suunto", "polar", "apple watch", "amazfit", "wahoo", "huawei"]
  },
  "split_check": {
    "enabled": true,
    "fastest_split_pace_s": 180,        // có km nào nhanh hơn 3:00 → review
    "max_speed_kmh": 32,                // tốc độ tức thời > 32 km/h → review
    "min_split_distance_m": 500         // bỏ qua split cuối ngắn
  },
  "review_counts": false,               // hoạt động 'review' có được tính tạm không
  "multipliers": {
    "weekday": { "0": 2 },              // 0 = Chủ nhật ×2
    "dates": { }                        // "2026-12-24": 1.5
  },
  "daily_cap_km": null,                 // vd 42.195; áp trước hệ số
  "finish": {
    "min_days": 12,
    "min_km": { "M": 60, "F": 60, "default": 60 },
    "km_basis": "total_km"              // hoặc "points_km" (có nhân hệ số)
  },
  "wearable_required_above_km": null,    // vd 500: vượt ngưỡng thì hoạt động không phải đồng hồ → review
  "count_before_join": true,             // VĐV đăng ký muộn vẫn tính hoạt động từ đầu sự kiện
  "activity_log": {
    "visibility": "summary",             // off | summary | full (xem docs/13)
    "map_hr_cadence": "owner_and_admin"
  },
  "leaderboard": {
    "visibility": "members"              // members | self_only (xem docs/05 §7, docs/19 §8 ý 1)
  },
  "anti_cheat": { /* xem docs/09-chong-gian-lan.md §10 */ },
  "suspicion": { /* xem docs/10-giam-sat.md §2 */ }
}
```

Giá trị mặc định lấy theo UpRace mùa gần nhất (xem [01](01-nghien-cuu-uprace.md)). Pace `s/km`: 3:30 = 210, 15:00 = 900.

> **Hiệu chỉnh ngưỡng (chốt [21 §8 ý 7](21-roadmap-buoc-5-pilot-va-go-live.md)):** giữa pilot chỉ đổi `rules_json` của sự kiện pilot qua giao diện admin (audit `update_event` + chấm lại), và chỉ khi lỗi P0 hoặc BTC quyết. `DEFAULT_RULES` chỉ đổi **sau pilot** qua PR kèm số liệu đối soát (tỷ lệ BTC lật lại theo mã lý do) và cập nhật mục này, [09 §10](09-chong-gian-lan-va-truong-du-lieu.md), [10 §2](10-giam-sat-va-chan-user.md); giữ nguyên ca test "người chạy nhanh thật không bị loại".

## 3. Mã lý do

| Mã | Loại | Ý nghĩa (hiển thị cho VĐV) |
|----|------|------|
| `SPORT_NOT_ALLOWED` | loại | Môn không thuộc sự kiện |
| `MANUAL` | loại | Hoạt động nhập tay |
| `NO_GPS` | loại | Không có dữ liệu GPS |
| `TREADMILL` | loại | Máy chạy bộ không được tính |
| `TOO_SHORT` | loại | Dưới cự ly tối thiểu |
| `PACE_TOO_FAST` | loại | Pace trung bình nhanh hơn ngưỡng |
| `PACE_TOO_SLOW` | loại | Pace trung bình chậm hơn ngưỡng |
| `LATE_SYNC` | loại | Đồng bộ quá 72h hoặc sau khi giải kết thúc (hoạt động tìm thấy bằng backfill khi kết nối/tham gia có `first_seen_at = start_at + elapsed_time`, không bị mã này — [04 §2](04-thiet-ke-du-lieu.md)). Webhook `update` cho bài chưa lưu dùng giờ của webhook `create` đã nhận, không có thì `start_at + elapsed_time` |
| `SPLIT_TOO_FAST` | review | Có km nhanh bất thường |
| `MAX_SPEED` | review | Tốc độ tối đa bất thường |
| `NO_WEARABLE` | review | Vượt ngưỡng km cần đồng hồ |
| `DUPLICATE_OF:<id>` | trùng | Trùng thời gian với hoạt động khác (đã được tính) |
| `DAILY_CAP` | thông tin | Một phần km vượt giới hạn ngày |
| `OVERRIDE` | thông tin | Admin đã quyết định |
| `MULTIPLIER` | thông tin | Ngày có hệ số ≠ 1; giá trị ở cột `multiplier`, nhãn sinh tự động (vd "Chủ nhật ×2"). Thay cho `SUNDAY_X2` trong mockup |
| `PENDING_CHECKS` | thông tin | Đang chờ kiểm tra streams; được tính tạm, có thể bị rút lại ([09 §4](09-chong-gian-lan-va-truong-du-lieu.md)) |

> Các mã chống gian lận bổ sung (`RETYPED`, `GEAR_IS_BIKE`, `POWER_METER`, `SPEED_IMPOSSIBLE`, `COPIED_ROUTE`, điểm rủi ro…) và cấu hình `anti_cheat` nằm ở [09](09-chong-gian-lan-va-truong-du-lieu.md). Trong thuật toán, chúng thêm bước B1b sau B1: luật cứng → `rejected`, điểm rủi ro ≥ ngưỡng → `review`.

## 4. Thuật toán

```
evaluate(event, rules, acts, overrides, participant):
  if !participant: return {results: [], stats: null}      // xoá kết quả cũ

  candidates = acts where deleted_at null
                     and event.start_at <= start_at <= event.end_at

  B1. Kiểm tra từng hoạt động  → auto_status ∈ {valid, review, rejected}, reasons
  B2. Dedupe trên các hoạt động valid/review:
        sắp theo start_at; mỗi cặp chồng lấn ≥ overlap_ratio → giữ "tốt hơn"
        tốt hơn = (đồng hồ > app) → distance lớn hơn → id nhỏ hơn
        bên thua: auto_status = duplicate
  B3. final_status = override ?? auto_status
        (review: tính như valid nếu rules.review_counts, ngược lại không tính)
  B4. Nhóm theo local_date (TZ sự kiện), theo start_at tăng dần:
        counted = min(distance, cap - đã_dùng)    // nếu có daily_cap
        multiplier = dates[local_date] ?? weekday[dow] ?? 1
        points = counted * multiplier
  B5. Stats: total_km, points_km, valid_days (ngày có counted > 0),
             reached_at = start_at của hoạt động được tính cuối cùng,
             finished = valid_days >= min_days && km_basis >= min_km[sex]
  B6. wearable_required_above_km: nếu total_km > ngưỡng → hoạt động được tính
        mà không phải đồng hồ chuyển review → chạy lại B3–B5 (tối đa 1 lần)
```

## 5. Mã tham chiếu (TypeScript)

```ts
// src/rules/evaluate.ts
export type Status = 'valid' | 'review' | 'rejected' | 'duplicate';

export interface Activity {
  id: number; sport_type: string; distance_m: number;
  moving_time_s: number; elapsed_time_s: number; start_at: number;
  manual: boolean; trainer: boolean; has_gps: boolean;
  device_name: string | null; max_speed: number | null;
  splits: { d: number; t: number }[] | null;
  first_seen_at: number; deleted_at: number | null;
}

export interface Result {
  activity_id: number; auto_status: Status; final_status: Status;
  reasons: string[]; local_date: string; distance_km: number;
  counted_km: number; multiplier: number; points_km: number;
}

const HARD = new Set(['SPORT_NOT_ALLOWED','MANUAL','NO_GPS','TREADMILL','TOO_SHORT',
  'PACE_TOO_FAST','PACE_TOO_SLOW','LATE_SYNC']);

export function localDate(epoch: number, tz: string): string {
  // en-CA cho định dạng YYYY-MM-DD; Intl có sẵn trong Workers
  return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' })
    .format(new Date(epoch * 1000));
}
const weekday = (d: string) => new Date(d + 'T00:00:00Z').getUTCDay();

const isWearable = (a: Activity, prio: string[]) =>
  !!a.device_name && prio.some(p => a.device_name!.toLowerCase().includes(p));

function checkOne(a: Activity, ev: EventRow, r: Rules): { status: Status; reasons: string[] } {
  const reasons: string[] = [];
  const sport = Object.values(r.sports).find(s => s.enabled && s.sport_types.includes(a.sport_type));
  if (!sport) return { status: 'rejected', reasons: ['SPORT_NOT_ALLOWED'] };

  const km = a.distance_m / 1000;
  const time = r.pace_basis === 'elapsed_time' ? a.elapsed_time_s : a.moving_time_s;
  const pace = km > 0 ? time / km : Infinity;

  if (r.reject_manual && a.manual) reasons.push('MANUAL');
  if (r.require_gps && !a.has_gps) reasons.push('NO_GPS');
  if (!r.allow_trainer && a.trainer) reasons.push('TREADMILL');
  if (km < sport.min_distance_km) reasons.push('TOO_SHORT');
  if (pace < sport.pace_min_s) reasons.push('PACE_TOO_FAST');
  if (pace > sport.pace_max_s) reasons.push('PACE_TOO_SLOW');
  if (a.first_seen_at - a.start_at > r.sync_deadline_hours * 3600
      || a.first_seen_at > ev.end_at + ev.grace_hours * 3600) reasons.push('LATE_SYNC');

  if (r.split_check.enabled) {
    const fast = (a.splits ?? []).some(s =>
      s.d >= r.split_check.min_split_distance_m && s.t / (s.d / 1000) < r.split_check.fastest_split_pace_s);
    if (fast) reasons.push('SPLIT_TOO_FAST');
    if (a.max_speed != null && a.max_speed * 3.6 > r.split_check.max_speed_kmh) reasons.push('MAX_SPEED');
  }
  const status: Status = reasons.some(x => HARD.has(x)) ? 'rejected' : reasons.length ? 'review' : 'valid';
  return { status, reasons };
}

export function evaluate(ev: EventRow, r: Rules, acts: Activity[],
                         overrides: Map<number, 'valid' | 'rejected'>, sex: 'M' | 'F' | null) {
  const list = acts
    .filter(a => !a.deleted_at && a.start_at >= ev.start_at && a.start_at <= ev.end_at)
    .sort((a, b) => a.start_at - b.start_at || a.id - b.id);

  const res = new Map<number, Result>();
  for (const a of list) {
    const { status, reasons } = checkOne(a, ev, r);
    res.set(a.id, { activity_id: a.id, auto_status: status, final_status: status, reasons,
      local_date: localDate(a.start_at, ev.timezone), distance_km: a.distance_m / 1000,
      counted_km: 0, multiplier: 1, points_km: 0 });
  }

  // B2. Dedupe
  if (r.dedupe.enabled) {
    const better = (x: Activity, y: Activity) => {
      const wx = isWearable(x, r.dedupe.device_priority), wy = isWearable(y, r.dedupe.device_priority);
      if (wx !== wy) return wx;
      if (x.distance_m !== y.distance_m) return x.distance_m > y.distance_m;
      return x.id < y.id;
    };
    const live = () => list.filter(a => ['valid', 'review'].includes(res.get(a.id)!.auto_status));
    for (const a of live()) for (const b of live()) {
      if (a.id >= b.id) continue;
      const ra = res.get(a.id)!, rb = res.get(b.id)!;
      if (ra.auto_status === 'duplicate' || rb.auto_status === 'duplicate') continue;
      const aEnd = a.start_at + a.elapsed_time_s, bEnd = b.start_at + b.elapsed_time_s;
      const overlap = Math.min(aEnd, bEnd) - Math.max(a.start_at, b.start_at);
      const shorter = Math.min(a.elapsed_time_s, b.elapsed_time_s);
      if (overlap > 0 && shorter > 0 && overlap / shorter >= r.dedupe.overlap_ratio) {
        const [win, lose] = better(a, b) ? [a, b] : [b, a];
        const rl = res.get(lose.id)!;
        rl.auto_status = 'duplicate'; rl.final_status = 'duplicate';
        rl.reasons = [...rl.reasons, `DUPLICATE_OF:${win.id}`];
      }
    }
  }

  // B3–B5
  const settle = () => {
    for (const x of res.values()) {
      const o = overrides.get(x.activity_id);
      x.final_status = o ?? x.auto_status;
      if (o) x.reasons = [...x.reasons.filter(s => s !== 'OVERRIDE'), 'OVERRIDE'];
      x.counted_km = 0; x.points_km = 0; x.multiplier = 1;
    }
    const counts = (x: Result) => x.final_status === 'valid' || (x.final_status === 'review' && r.review_counts);
    const used = new Map<string, number>();
    for (const a of list) {
      const x = res.get(a.id)!;
      if (!counts(x)) continue;
      const u = used.get(x.local_date) ?? 0;
      const counted = r.daily_cap_km == null ? x.distance_km : Math.max(0, Math.min(x.distance_km, r.daily_cap_km - u));
      if (counted < x.distance_km) x.reasons.push('DAILY_CAP');
      used.set(x.local_date, u + counted);
      x.multiplier = r.multipliers.dates[x.local_date] ?? r.multipliers.weekday[String(weekday(x.local_date))] ?? 1;
      x.counted_km = counted; x.points_km = counted * x.multiplier;
    }
    const counted = [...res.values()].filter(x => x.counted_km > 0);
    const total_km = counted.reduce((s, x) => s + x.counted_km, 0);
    const points_km = counted.reduce((s, x) => s + x.points_km, 0);
    const valid_days = new Set(counted.map(x => x.local_date)).size;
    const minKm = r.finish.min_km[sex ?? 'default'] ?? r.finish.min_km.default;
    const basis = r.finish.km_basis === 'points_km' ? points_km : total_km;
    const lastId = counted.length ? counted[counted.length - 1].activity_id : null;
    return {
      total_km, points_km, valid_days, valid_activities: counted.length,
      finished: valid_days >= r.finish.min_days && basis >= minKm,
      reached_at: lastId ? list.find(a => a.id === lastId)!.start_at : null,
    };
  };

  let stats = settle();
  // B6
  if (r.wearable_required_above_km != null && stats.total_km > r.wearable_required_above_km) {
    for (const a of list) {
      const x = res.get(a.id)!;
      if (x.auto_status === 'valid' && !isWearable(a, r.dedupe.device_priority)) {
        x.auto_status = 'review'; x.reasons.push('NO_WEARABLE');
      }
    }
    stats = settle();
  }
  return { results: [...res.values()], stats };
}
```

> Ghi chú: `Map` duy trì thứ tự chèn theo `list` (đã sắp theo `start_at`) nên `counted` cuối mảng là hoạt động muộn nhất. `EventRow`, `Rules` là kiểu tương ứng bảng `events` và JSON ở §2 — nên validate bằng `zod` khi admin lưu luật.

## 6. Ca kiểm thử bắt buộc (unit test)

| # | Đầu vào | Kỳ vọng |
|---|---------|---------|
| 1 | Run 5 km, 30 phút, GPS | valid, 5 km |
| 2 | Run 0,8 km | rejected `TOO_SHORT` |
| 3 | Run 10 km trong 30 phút (3:00/km) | rejected `PACE_TOO_FAST` |
| 4 | Walk khi walk.enabled=false | rejected `SPORT_NOT_ALLOWED` |
| 5 | manual=true | rejected `MANUAL` |
| 6 | Pace TB 6:00 nhưng 1 split 2:30 | review `SPLIT_TOO_FAST`, không tính nếu `review_counts=false` |
| 7 | Đồng hồ Garmin 10 km + app Strava 9,8 km cùng giờ | Garmin valid, app duplicate |
| 8 | Xoá hoạt động Garmin ở ca 7 | app trở thành valid (chứng minh chấm lại toàn bộ) |
| 9 | Hoạt động 23:30 giờ VN Chủ nhật (16:30 UTC) | local_date là Chủ nhật, ×2 |
| 10 | first_seen_at = start + 80h | rejected `LATE_SYNC` |
| 11 | daily_cap 20, hai hoạt động 15 + 10 cùng ngày | counted 15 + 5, cờ `DAILY_CAP` |
| 12 | Admin override rejected → valid | final valid, tính km, chấm lại không mất override |
| 13 | 12 ngày, 59,9 km | finished=false |
| 14 | Hoạt động bắt đầu 23:59:59 ngày cuối | thuộc sự kiện |
| 15 | VĐV rời sự kiện (không còn participant) | xoá kết quả + stats |
