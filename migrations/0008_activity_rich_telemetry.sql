-- Migration 0008: Mở rộng dữ liệu chi tiết hoạt động kiểu Strava (Gói B — docs/04, docs/05 §4, docs/13 §4, §6)
-- Lưu thêm chỉ số tổng hợp từ GET /activities/{id}: đỉnh/đáy độ cao, công suất cực đại/chuẩn hoá, năng lượng (kJ, kcal),
-- danh sách vòng bấm đồng hồ (laps) và thành tích tốt nhất theo cự ly chuẩn (best_efforts).
-- Mọi cột đều cho phép NULL để tương thích ngược hoàn toàn với hoạt động đã đồng bộ trước đó.

ALTER TABLE activities ADD COLUMN elev_high_m REAL;
ALTER TABLE activities ADD COLUMN elev_low_m REAL;
ALTER TABLE activities ADD COLUMN max_watts REAL;
ALTER TABLE activities ADD COLUMN weighted_avg_watts REAL;
ALTER TABLE activities ADD COLUMN kilojoules REAL;
ALTER TABLE activities ADD COLUMN calories REAL;
ALTER TABLE activities ADD COLUMN laps_json TEXT;
ALTER TABLE activities ADD COLUMN best_efforts_json TEXT;
