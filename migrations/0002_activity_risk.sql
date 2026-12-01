-- Migration 0002_activity_risk — lưu điểm rủi ro chống gian lận của từng hoạt động (docs/04 §2.8, docs/18 §8.3)
ALTER TABLE activity_results ADD COLUMN risk_score INTEGER NOT NULL DEFAULT 0;
