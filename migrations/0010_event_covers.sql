-- Migration 0010: ảnh bìa sự kiện lưu trong D1.

-- Ảnh bìa sự kiện (do admin tải lên, đã cắt 16:9 ở trình duyệt). Dữ liệu base64 chia mảnh ≤ 40.000 ký tự
-- để `d1 export` (bản backup) không sinh câu lệnh vượt giới hạn ~100 KB khi khôi phục.
CREATE TABLE event_covers (
  event_id     INTEGER PRIMARY KEY REFERENCES events(id),
  content_type TEXT NOT NULL CHECK (content_type IN ('image/jpeg','image/webp')),
  byte_size    INTEGER NOT NULL,
  version      INTEGER NOT NULL,   -- đổi mỗi lần tải ảnh mới, dùng phá cache
  updated_by   INTEGER REFERENCES users(id)
);

CREATE TABLE event_cover_chunks (
  event_id INTEGER NOT NULL REFERENCES events(id),
  seq      INTEGER NOT NULL,
  data     TEXT NOT NULL,
  PRIMARY KEY (event_id, seq)
);
