# 24 — Quản lý VĐV trong sự kiện, mời qua link/QR, bổ nhiệm admin (nghiên cứu & đề xuất)

> **Trạng thái: ĐÃ CHỐT phạm vi, P1 đã viết code (2026-12-03).** Phần dưới §1–§11 là bản nghiên cứu gốc; chỗ nào khác với mục "Quyết định" thì theo mục "Quyết định". P2 và P3 **không làm**.
>
> Khảo sát code ngày 2026-12-03 (nhánh `main`, sau `8ba38c7`).

## 0. Quyết định đã chốt

| Câu hỏi §10 | Chốt |
|-------------|------|
| Chế độ tham gia | Mọi sự kiện mở cho cả CLB. Không có `invite` / `approval` / sự kiện không liệt kê |
| BTC theo sự kiện | Không cần. Bỏ P3 |
| Thư viện QR | `uqr` |
| Admin thêm VĐV | Không thêm thủ công. Link/QR của giải là lời mời; VĐV tự tham gia (BR-40). Không có bảng `event_invites` |
| Ai bổ nhiệm admin | Chỉ người có trong `ADMIN_ATHLETE_IDS` (BR-38) |
| Gỡ VĐV có override | Chặn cứng khi sự kiện đã bắt đầu (BR-39) |
| Phạm vi | Chỉ P1; không đổi schema |

Mã luật chính thức ở [02](02-phan-tich-nghiep-vu.md) là BR-37..40 (số BR trong bản nghiên cứu §9 là nháp cũ). Chưa làm: `STRAVA_ATHLETE_CAP` (§5.4), thẻ OG khi dán link (§5.1), thêm VĐV thủ công (§4).

## 1. Hiện trạng

| Mảng | Đã có | Còn thiếu |
|------|-------|-----------|
| VĐV tự tham gia | `POST /api/events/:slug/join` `{team_id?}`, `leave` (trước `start_at`), `PUT /team` (trước `team_lock_at`) — [src/routes/events.ts](../src/routes/events.ts) | Không có khái niệm "mời", "duyệt tham gia", "nguồn tham gia" |
| Admin quản lý VĐV | `PUT /api/admin/events/:id/participants/:userId` (đổi đội / gỡ khỏi giải, có `reason`, audit `admin_change_team` / `remove_participant`); chặn VĐV; tab Đối soát liệt kê VĐV | **Không có tab "Thành viên"** và không có `GET` danh sách VĐV cho admin; không thêm VĐV thủ công được |
| Chia sẻ link | Route `/events/:slug/join` có sẵn | Khách chưa đăng nhập không xem được gì (route cần `requireAuth` + consent); **OAuth callback luôn về `/`** ([src/auth/oauth.ts](../src/auth/oauth.ts) `c.redirect("/")`) nên khách bấm link → đăng nhập → mất ngữ cảnh sự kiện |
| Sự kiện riêng tư | `published = 0` chỉ admin thấy | Không có sự kiện "chỉ người có link" / "cần duyệt" |
| QR | — | Chưa có. Chưa có thư viện QR trong `package.json` |
| Vai trò | `users.role ∈ {member, admin}` toàn hệ thống. Cấp qua env `ADMIN_ATHLETE_IDS` (tự nâng khi login) hoặc CLI `pnpm user:role` (audit `grant_admin`/`revoke_admin`, `actor_role='system'`) | Không cấp/thu hồi admin trên giao diện; không có vai trò theo sự kiện; `teams.captain_user_id` có nhưng **đội trưởng chưa có quyền gì** (docs/02 §2 có nêu "duyệt thành viên vào đội — tuỳ chọn") |

Ba điểm kỹ thuật cần biết trước khi thiết kế:

1. **Quyền admin đọc theo từng request** (session join `users.role`, [src/auth/session.ts](../src/auth/session.ts)) → thu hồi admin có hiệu lực ngay với HTTP. **Nhưng WebSocket BXH gắn tag `role:admin` lúc kết nối** ([src/do/leaderboard-room.ts](../src/do/leaderboard-room.ts)) → người vừa bị thu hồi vẫn nhận bản chiếu admin cho đến khi kết nối lại.
2. **`ADMIN_ATHLETE_IDS` thắng mọi thao tác khác**: `oauth.ts` đặt `role = 'admin'` mỗi lần login nếu athlete nằm trong env. Thu hồi bằng CLI/UI một người trong env sẽ bị nâng lại ở lần login sau.
3. **Gỡ VĐV khỏi giải làm mất quyết định override**: override nằm trong `activity_results` (`override_status/reason/by/at`); `evaluateUser` xoá `activity_results` khi không còn participant ([18 T2.x ca 15](18-roadmap-buoc-2-du-lieu-va-luat.md)). Thêm lại VĐV → chấm lại tự động, override cũ chỉ còn trong `audit_logs`. Trái tinh thần bất biến #5.

## 2. Tham chiếu các nền tảng tương tự

Quan sát chung (không phải đặc tả chính thức, kiểm lại nếu cần bám sát):

| Nền tảng | Cách làm đáng học |
|----------|-------------------|
| UpRace | Sự kiện công khai hoặc riêng tư (vào bằng mã/mật khẩu); BTC tạo đội, VĐV chọn đội khi đăng ký; BTC sự kiện tách khỏi quản trị nền tảng |
| Strava Club | Club riêng tư → yêu cầu tham gia, admin duyệt; link mời; phân "owner" và "admin"; owner không bị admin khác gỡ |
| Garmin / Zalo nhóm | Link mời có thể tắt/làm mới; QR in poster tại buổi chạy |

Rút ra cho CLB ~100 VĐV: **link + QR là kênh chính** (dán vào nhóm Zalo, in poster buổi chạy cuối tuần); duyệt từng người chỉ cần cho giải giới hạn; phân "chủ hệ thống" (không bị gỡ) khác "admin".

## 3. Phạm vi & thứ tự đề xuất

| Mức | Nội dung | Ghi chú |
|-----|----------|---------|
| **P1** (nên làm ngay, ít rủi ro) | (a) Đăng nhập xong **quay về đúng trang** (`next`); (b) trang xem trước sự kiện cho khách; (c) nút **Chia sẻ** + **QR** cho link `/events/:slug/join`; (d) **tab Thành viên** trong trang sự kiện admin; (e) **bổ nhiệm/thu hồi admin trên giao diện** | Không đổi mô hình quyền; schema gần như không đổi |
| **P2** | **Link mời có mã** (`event_invites`): gắn đội, hạn dùng, số lượt, thu hồi, thống kê nguồn; chế độ tham gia `open / invite / approval`; sự kiện không liệt kê (unlisted) | Migration mới, API mới |
| **P3** (chỉ khi thực sự cần) | Vai trò **theo sự kiện** (BTC sự kiện, trọng tài); quyền **đội trưởng** | Đụng toàn bộ kiểm tra quyền và projection riêng tư → rủi ro bất biến #1 |

## 4. Tab "Thành viên" (admin, trong trang sự kiện)

Thêm tab thứ 7 vào trang sự kiện ([12 §0](12-quan-ly-su-kien.md)): **Thông tin · Bảng thi đấu · Cấu hình luật · Thành viên (n) · Duyệt hoạt động · …** Với P2 có thêm nhóm con **Link mời** và **Yêu cầu tham gia (n)** trong cùng tab.

**Danh sách** (`GET /api/admin/events/:id/participants`, phân trang cursor):

| Cột | Nguồn |
|-----|-------|
| VĐV (ảnh, tên, giới tính) | `users` |
| Đội | `event_participants.team_id` |
| Tham gia lúc · Nguồn | `joined_at`; P2: `invite_id` → nhãn link ("Nhóm Zalo", "Poster CN") / "Tự đăng ký" / "BTC thêm" |
| Km điểm · Ngày hợp lệ · Hoàn thành | `user_event_stats` |
| Trạng thái | Bình thường / Đang bị chặn / Đã ngắt Strava / Đã rời (ẩn danh) |

Lọc: đội, trạng thái, nguồn; tìm theo tên. Đầu tab: tổng VĐV, phân bố theo đội (để cân đội trước giờ khoá).

**Thao tác mỗi dòng** (tái dùng cái đã có, chỉ gom về một chỗ):

| Thao tác | Endpoint | Lý do ≥ 10 ký tự |
|----------|----------|:---:|
| Đổi đội | `PUT …/participants/:userId {team_id, reason}` (đã có) | ✓ (đã có) |
| Gỡ khỏi giải | `PUT …/participants/:userId {remove: true, reason}` (đã có) | ✓ (đã có) |
| Chặn | `BlockUserDialog` (đã có) | ✓ |
| Xem đối soát / đồng bộ lại | tab Đối soát (đã có) | — |
| **Thêm VĐV** (mới) | `POST …/participants {user_id, team_id?, reason}` — chỉ chọn trong user đã đăng nhập CLB, `status='active'`, đã consent bản hiện hành, không bị chặn | ✓ đề xuất (xem §10 câu 4) |

**Sửa lỗi mất override khi gỡ VĐV** (§1 ý 3): trước khi gỡ, nếu VĐV có `override_status IS NOT NULL` trong sự kiện → hộp thoại cảnh báo "N quyết định duyệt tay sẽ mất". Đề xuất chặn cứng (`409 HAS_OVERRIDES`) trừ khi sự kiện chưa bắt đầu. Phương án triệt để (tách override sang bảng riêng không bị xoá theo participant) để ngỏ.

## 5. Mời qua link & QR

### 5.1 P1 — Link chia sẻ cho sự kiện công khai

Luồng mục tiêu:

```mermaid
sequenceDiagram
  participant K as Khách (điện thoại)
  participant W as Web/Worker
  participant S as Strava
  K->>W: Quét QR → /events/pilot-dec-2026-xxxx/join
  W-->>K: Trang xem trước (tên, ngày, bộ môn, số VĐV) + nút Connect with Strava
  K->>W: GET /auth/strava?next=/events/…/join
  W->>W: Lưu next (đã kiểm tra) cạnh cookie state
  W->>S: authorize
  S-->>W: callback (code, state)
  W-->>K: 302 → next (thay vì "/")
  K->>W: Consent (nếu chưa) → chọn đội → POST /api/events/:slug/join
```

- **`next` chống open-redirect**: chỉ nhận đường dẫn tương đối khớp `^/(events|i)/[A-Za-z0-9-]+(/join)?$`; mọi giá trị khác → `/`. Lưu trong cookie riêng `HttpOnly; Secure; SameSite=Lax`, TTL như cookie `state`, xoá ngay ở callback. Không đặt `next` vào `redirect_uri` của Strava (redirect URI phải cố định).
- **Trang xem trước cho khách**: `GET /api/public/events/:slug/preview` không cần đăng nhập, chỉ trả **siêu dữ liệu sự kiện** (tên, mô tả, thời gian, thể loại, bộ môn, số VĐV, danh sách tên đội). **Không** trả tên/ảnh VĐV, BXH hay km cá nhân (điều khoản Strava — khách không xem BXH, [02 §2](02-phan-tich-nghiep-vu.md)). Sự kiện nháp/khoá/không công khai → `404`.
- **Preview khi dán link vào Zalo/Facebook** (tuỳ chọn): Worker dùng `HTMLRewriter` (có sẵn trong Workers, không thêm thư viện) chèn `og:title`/`og:description` vào `index.html` cho `/events/:slug*` và `/i/:code`.

### 5.2 P2 — Link mời có mã

**Chế độ tham gia** — thêm vào `events`:

| Cột | Giá trị | Ý nghĩa |
|-----|---------|---------|
| `join_policy` | `open` (mặc định, như hiện nay) | Ai trong CLB cũng tự tham gia |
| | `invite` | Phải có mã mời hợp lệ |
| | `approval` | Ai cũng gửi yêu cầu; BTC duyệt (mã mời có thể đặt `auto_approve`) |
| `listed` | `1` (mặc định) / `0` | `0` = không hiện trong danh sách Sự kiện; chỉ người đã tham gia, người cầm link và admin thấy |

**Mã mời** (`event_invites`, nháp schema ở §7):

- Mỗi sự kiện có nhiều link, mỗi link có **nhãn** ("Nhóm Zalo CLB", "Poster CN 7/12"), tuỳ chọn **gắn đội** (đội trưởng phát link cho đội mình; khi `team_lock_at` đã qua thì bỏ qua đội gắn sẵn), **hạn dùng**, **số lượt tối đa**, **tự duyệt** (cho `approval`).
- Thu hồi một link không ảnh hưởng VĐV đã vào qua link đó. Có nút **Làm mới** = thu hồi + tạo link mới cùng cấu hình.
- Đường dẫn ngắn `/i/<code>` để QR thưa, dễ quét: `https://<APP_URL>/i/` + 22 ký tự ≈ 50 ký tự → QR version 3–4, mức sửa lỗi M.
- `event_participants.invite_id` ghi nguồn → thống kê "link nào kéo được bao nhiêu VĐV" trên tab Thành viên.

**Bảo mật mã**:

| Yêu cầu | Cách làm |
|---------|----------|
| Không đoán được | 16 byte ngẫu nhiên (`crypto.getRandomValues`), base64url → 22 ký tự (128 bit) |
| DB lộ không lộ mã | Tra cứu qua `token_hash = SHA-256(code)` (Web Crypto); **không** lưu mã dạng rõ |
| Admin in lại QR được | Lưu thêm `token_enc` mã hoá AES-GCM bằng helper sẵn có ở `src/auth/crypto`. **Runbook xoay `TOKEN_ENC_KEY` ([22](22-runbook-van-hanh.md)) phải mã hoá lại cả bảng này** — hoặc dùng khoá riêng `INVITE_ENC_KEY` |
| Chống dò | Mã 128 bit đã đủ; thêm giới hạn theo IP cho `GET /api/invites/:code` bằng binding Rate Limiting của Workers (`rate_limits` hiện tại theo `user_id`, không dùng được cho khách) |
| Thông báo lỗi | Mã không tồn tại → `404`; mã đúng nhưng hết hạn/thu hồi/hết lượt → `410 INVITE_EXPIRED` / `INVITE_REVOKED` / `INVITE_EXHAUSTED` (người cầm mã đúng mới thấy) |
| Không vượt rào chặn | VĐV bị chặn (BR-19) vẫn `403 BLOCKED` dù có mã |

**Đếm lượt nguyên tử** (D1 ghi tuần tự trong một `batch`): (1) `INSERT INTO event_participants … SELECT … FROM event_invites WHERE id=? AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at > ?now) AND (max_uses IS NULL OR use_count < max_uses)`; (2) `UPDATE event_invites SET use_count = use_count + 1 WHERE id=? AND EXISTS (participant vừa chèn với invite_id = ?)`; (3) enqueue backfill. Lệnh (1) không chèn → trả `INVITE_EXHAUSTED`.

**Duyệt tham gia** (`approval`): dùng bảng riêng `event_join_requests` thay vì thêm `status` vào `event_participants`. Lý do: mọi truy vấn chấm điểm/BXH/đối soát đang coi "có dòng participant = đang thi đấu"; giữ nguyên ngữ nghĩa đó thì không phải sửa rule engine và BXH. Duyệt = `INSERT participant` + `UPDATE request` + `audit_logs` trong **cùng `db.batch`** (bất biến #2).

### 5.3 QR

- **Sinh ở trình duyệt**, không tốn CPU Worker; mã QR chỉ chứa URL.
- Giao diện: hộp thoại **Chia sẻ** có (1) ô link + nút Sao chép, (2) QR hiển thị lớn, (3) **Tải PNG** (vẽ SVG lên `canvas` → `toBlob`), (4) **In poster** — trang in A4/A5 có tên sự kiện, QR, link ngắn và 3 bước "Quét → Connect with Strava → Tham gia" (CSS `@media print`).
- CSP hiện tại ([web/public/_headers](../web/public/_headers)) cho `img-src 'self' data:` → hiển thị QR dưới dạng `data:image/svg+xml` là được; **không** cần mở `blob:`. Không dùng `dangerouslySetInnerHTML`.
- **Cần thêm 1 thư viện** (ngoài danh sách stack → phải được duyệt, rule 01):

| Thư viện | Ưu | Nhược |
|----------|----|-------|
| `uqr` (unjs) — **đề xuất** | Không phụ thuộc, nhỏ, xuất SVG chuỗi | Ít phổ biến hơn; kiểm API khi cài |
| `qrcode` | Rất phổ biến, có `toDataURL`/canvas | Nặng hơn, kéo theo mã cho Node |
| `react-qr-code` | Component React SVG sẵn | Thêm phụ thuộc `qr.js` cũ |
| Tự viết encoder | Không thêm thư viện | Reed–Solomon + mask phức tạp, dễ sai — không nên |

### 5.4 Giới hạn số VĐV kết nối của Strava

Mời thêm người làm tăng số athlete kết nối app Strava. Khi app chưa được Strava duyệt nâng hạn mức ([17](17-roadmap-buoc-1-nen-tang.md), [21](21-roadmap-buoc-5-pilot-va-go-live.md)), người thứ N+1 quét QR sẽ **lỗi ở bước OAuth** — trải nghiệm rất tệ ngay tại buổi chạy. Đề xuất: biến `STRAVA_ATHLETE_CAP`; trang xem trước và hộp thoại Chia sẻ của admin hiện "Đã kết nối X/Y"; khi đầy, trang xem trước báo "CLB đang chờ Strava nâng hạn mức" thay vì đưa người dùng sang Strava.

## 6. Bổ nhiệm admin

### 6.1 P1 — Admin toàn hệ thống qua giao diện

Trang **Quản trị viên** (menu tổ chức): danh sách admin, nút **Bổ nhiệm** (tìm trong thành viên đã đăng nhập, `status='active'`) và **Thu hồi**.

| Quy tắc đề xuất | Lý do |
|-----------------|-------|
| Có 2 cấp: **Chủ hệ thống** = athlete trong `ADMIN_ATHLETE_IDS` (không gỡ được trên UI, hiện nhãn "Chủ hệ thống") và **Admin** = cấp qua UI | Khớp hành vi thật của `oauth.ts` (§1 ý 2); tránh admin bị gỡ rồi tự nâng lại khi login |
| Bổ nhiệm/thu hồi: chỉ Chủ hệ thống (đề xuất) — hoặc mọi admin (xem §10 câu 5) | Admin là quyền xem dữ liệu riêng tư của cả CLB |
| Không tự thu hồi chính mình; **luôn giữ ≥ 2 admin** | BR-20: người xử lý kháng nghị phải khác người chặn → 1 admin là kẹt kháng nghị |
| Lý do ≥ 10 ký tự; audit `grant_admin` / `revoke_admin` với `actor_user_id` thật (thay vì `'system'` như CLI) trong cùng batch với `UPDATE users.role` | Bất biến #2, #3 |
| Thu hồi → đóng kết nối WebSocket của người đó (DO đóng socket theo tag `user:<id>`) để không còn nhận bản chiếu admin | §1 ý 1 |
| Hộp thoại nêu rõ hệ quả: "Người này sẽ thấy dữ liệu riêng tư của mọi VĐV (giờ chạy, bản đồ, điểm rủi ro), duyệt/loại hoạt động, chặn VĐV, chốt giải" | BR-31 |

### 6.2 P3 — Vai trò theo sự kiện

Chỉ cần khi CLB có **người tổ chức một giải nhưng không nên thấy dữ liệu của giải khác**. Nháp:

| Quyền | Admin toàn hệ thống | BTC sự kiện (`organizer`) | Trọng tài (`moderator`) | Đội trưởng |
|-------|:-:|:-:|:-:|:-:|
| Tạo sự kiện mới | ✓ | — | — | — |
| Sửa thông tin/bảng/luật sự kiện mình | ✓ | ✓ | — | — |
| Quản lý thành viên, link mời, duyệt tham gia | ✓ | ✓ | — | Đội mình: phát link đội |
| Duyệt hoạt động, giám sát nghi vấn | ✓ | ✓ | ✓ | — |
| Chặn VĐV (trong sự kiện) | ✓ | ✓ | — | — |
| Chặn toàn hệ thống, chốt/mở khoá giải, bổ nhiệm vai trò | ✓ | — | — | — |

Chi phí: thay `requireAdmin` cấp router ở `/api/admin/events/:id/*` bằng `requireEventPermission(perm)`; sửa `loadVisibleEvent`; rà mọi chỗ `user.role === "admin"` trong projection riêng tư (`src/routes/activities.ts`, `event-activities.ts`, `leaderboard.ts`, DO) — mỗi chỗ sót là lộ dữ liệu cho người không có quyền (bất biến #1). Nếu làm, cần test ma trận quyền đầy đủ cho từng endpoint.

## 7. Thay đổi schema (nháp, migration `0009`)

```sql
-- P1: không bắt buộc đổi schema.

-- P2
ALTER TABLE events ADD COLUMN join_policy TEXT NOT NULL DEFAULT 'open'
  CHECK (join_policy IN ('open','invite','approval'));
ALTER TABLE events ADD COLUMN listed INTEGER NOT NULL DEFAULT 1;

CREATE TABLE event_invites (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  event_id      INTEGER NOT NULL REFERENCES events(id),
  token_hash    TEXT NOT NULL UNIQUE,        -- SHA-256(code), hex
  token_enc     TEXT NOT NULL,               -- AES-GCM(code) để admin in lại QR
  label         TEXT NOT NULL,
  team_id       INTEGER REFERENCES teams(id) ON DELETE SET NULL,
  auto_approve  INTEGER NOT NULL DEFAULT 1,
  max_uses      INTEGER,                     -- NULL = không giới hạn
  use_count     INTEGER NOT NULL DEFAULT 0,
  expires_at    INTEGER,
  created_by    INTEGER NOT NULL REFERENCES users(id),
  created_at    INTEGER NOT NULL DEFAULT (unixepoch()),
  revoked_at    INTEGER,
  revoked_by    INTEGER REFERENCES users(id)
);
CREATE INDEX idx_invites_event ON event_invites(event_id, revoked_at);

ALTER TABLE event_participants ADD COLUMN invite_id INTEGER REFERENCES event_invites(id);

CREATE TABLE event_join_requests (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  event_id        INTEGER NOT NULL REFERENCES events(id),
  user_id         INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  invite_id       INTEGER REFERENCES event_invites(id),
  team_id         INTEGER REFERENCES teams(id) ON DELETE SET NULL,
  status          TEXT NOT NULL DEFAULT 'pending'
                  CHECK (status IN ('pending','approved','rejected','cancelled')),
  created_at      INTEGER NOT NULL DEFAULT (unixepoch()),
  decided_by      INTEGER REFERENCES users(id),
  decided_at      INTEGER
);
CREATE UNIQUE INDEX uq_join_request_pending ON event_join_requests(event_id, user_id) WHERE status = 'pending';

-- P3
CREATE TABLE event_staff (
  event_id    INTEGER NOT NULL REFERENCES events(id),
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role        TEXT NOT NULL CHECK (role IN ('organizer','moderator')),
  granted_by  INTEGER NOT NULL REFERENCES users(id),
  granted_at  INTEGER NOT NULL DEFAULT (unixepoch()),
  PRIMARY KEY (event_id, user_id)
);
```

Ghi chú:
- `event_invites.event_id` không cần `ON DELETE CASCADE` vì sự kiện không bao giờ bị xoá (BR-21).
- Khi VĐV ngắt Strava hoặc bị admin xoá tài khoản, dòng `users` **không bị xoá mà bị ẩn danh** (rule 07), nên `ON DELETE CASCADE` không chạy → phải thêm `DELETE FROM event_join_requests WHERE user_id = ?` vào batch ẩn danh.
- Lý do từ chối không lưu ở `event_join_requests` mà ở `audit_logs.reason`.

## 8. API (nháp)

| Method | Path | Mức | Ghi chú |
|--------|------|:--:|---------|
| GET | `/auth/strava?next=` | P1 | `next` theo whitelist §5.1 |
| GET | `/api/public/events/:slug/preview` | P1 | Không đăng nhập; siêu dữ liệu sự kiện |
| GET | `/api/admin/events/:id/participants?cursor&team&status&q` | P1 | Danh sách tab Thành viên |
| POST | `/api/admin/events/:id/participants` | P1 | `{user_id, team_id?, reason}` — audit `admin_add_participant` |
| GET | `/api/admin/users?role=admin` · `/api/admin/users/search?q=` | P1 | Danh sách admin; tìm thành viên để bổ nhiệm/thêm |
| POST | `/api/admin/users/:id/role` | P1 | `{role, reason}` — audit `grant_admin`/`revoke_admin` |
| GET | `/api/invites/:code` | P2 | Không đăng nhập; trả preview sự kiện + đội gắn sẵn; giới hạn theo IP |
| POST | `/api/events/:slug/join` | P2 | Mở rộng `joinEventSchema` thêm `invite_code?`; `join_policy='approval'` → tạo request, trả `{status:'pending'}` |
| GET/POST | `/api/admin/events/:id/invites` | P2 | Liệt kê (kèm mã giải mã để hiện QR) / tạo |
| POST | `/api/admin/events/:id/invites/:inviteId/revoke` | P2 | Audit `revoke_invite` |
| GET | `/api/admin/events/:id/join-requests?status=pending` | P2 | |
| POST | `/api/admin/events/:id/join-requests/decide` | P2 | `{ids[], decision, reason}` — duyệt hàng loạt, **mỗi VĐV một dòng audit**, cùng batch |
| DELETE | `/api/events/:slug/join-request` | P2 | VĐV huỷ yêu cầu đang chờ |

Mã lỗi mới (`shared/errors.ts`): `INVITE_REQUIRED` (403), `INVITE_EXPIRED` / `INVITE_REVOKED` / `INVITE_EXHAUSTED` (410), `JOIN_PENDING` (409), `HAS_OVERRIDES` (409), `LAST_ADMIN` (409), `OWNER_PROTECTED` (403).

Audit mới (`shared/audit.ts`): `admin_add_participant`, `create_invite`, `revoke_invite`, `approve_join_request`, `reject_join_request`; P3: `grant_event_role`, `revoke_event_role`. Bổ sung vào `REASON_REQUIRED_ACTIONS`: `admin_add_participant`, `approve_join_request`, `reject_join_request`, `grant_admin`, `revoke_admin` (+ P3 role). VĐV tự tham gia qua link **không** ghi audit (hành động của chính VĐV), nguồn đã nằm ở `invite_id`.

## 9. Quy tắc nghiệp vụ mới (nháp, nối tiếp BR-36)

| BR | Nội dung |
|----|----------|
| BR-37 | Link mời chỉ cho phép **tham gia**, không vượt qua chặn (BR-19), thời gian đăng ký, hay khoá đội (BR-01). |
| BR-38 | Thu hồi/hết hạn link không ảnh hưởng VĐV đã tham gia qua link đó. |
| BR-39 | Trang xem trước cho khách chỉ hiện siêu dữ liệu sự kiện và số liệu tổng hợp; không hiện thông tin VĐV. |
| BR-40 | Sự kiện `approval`: chỉ VĐV đã duyệt có dòng `event_participants` và được chấm điểm; duyệt/từ chối bắt buộc lý do ≥ 10 ký tự. |
| BR-41 | Hệ thống luôn có ≥ 2 admin; Chủ hệ thống (`ADMIN_ATHLETE_IDS`) không bị thu hồi trên giao diện; không ai tự thu hồi quyền của mình. |
| BR-42 | Không gỡ VĐV có quyết định override khỏi sự kiện đã bắt đầu (bảo toàn bất biến #5). |

## 10. Câu hỏi cần chốt

1. **Có cần sự kiện "chỉ người có link" hoặc "phải duyệt" không**, hay mọi sự kiện đều mở cho cả CLB? Nếu chỉ mở → bỏ P2 phần `join_policy`/`approval`, chỉ giữ link + QR (P1) và có thể thêm `event_invites` để theo dõi nguồn.
2. **Có cần BTC theo từng sự kiện** (người không phải admin toàn hệ thống) không? Nếu không → bỏ P3, tiết kiệm phần rủi ro nhất.
3. **Duyệt thêm thư viện QR** — đề xuất `uqr`.
4. **Admin thêm VĐV thủ công** (VĐV không tự bấm tham gia) có chấp nhận không? VĐV đã consent chia sẻ trong CLB nhưng chưa đồng ý vào giải cụ thể này.
5. **Ai được bổ nhiệm admin**: chỉ Chủ hệ thống (đề xuất) hay mọi admin?
6. Gỡ VĐV có override: chặn cứng (đề xuất) hay chỉ cảnh báo?

## 11. Ước lượng thô

| Mức | Phần việc chính | Công |
|-----|-----------------|------|
| P1 | `next` OAuth + test open-redirect; API preview; tab Thành viên (GET + thêm VĐV + chặn gỡ khi có override); trang Quản trị viên + đóng WS khi thu hồi; hộp thoại Chia sẻ + QR + in poster | ~3–4 ngày |
| P2 | Migration 0009; `event_invites` + mã hoá/hash; mở rộng join; join requests + duyệt hàng loạt; `listed`; rate limit IP; OG tags | ~4–6 ngày |
| P3 | `event_staff`, middleware quyền theo sự kiện, rà projection riêng tư, test ma trận quyền | ~5–8 ngày |

## 12. Bổ sung: trang Người dùng

Vấn đề: có chức năng chặn (BR-18, BR-19) nhưng nút Chặn chỉ nằm ở tab Giám sát nghi vấn và tab Thành viên của từng giải; không có danh sách toàn bộ người dùng để chặn toàn CLB.

Giải pháp: trang `/admin/users` đổi từ "Quản trị viên" thành **Người dùng** (thay hai API nháp `/api/admin/admins*` bằng `GET /api/admin/users`).

| Thao tác trên mỗi người | Ai | API (đã có từ trước) |
|---|---|---|
| Chặn toàn CLB (không áp cho chính mình, admin, chủ hệ thống — BR-41) | Admin | `POST /api/admin/users/:id/block` với `event_id: null` |
| Gỡ từng lệnh chặn (toàn CLB hoặc theo giải) | Admin | `POST /api/admin/blocks/:id/unblock` |
| Xoá và ẩn danh tài khoản (không áp cho admin) | Admin | `DELETE /api/admin/users/:id` |
| Bổ nhiệm / thu hồi admin | Chủ hệ thống | `POST /api/admin/users/:id/role` |

BR-41 kiểm tra ở server nên áp dụng cho mọi nơi có nút Chặn (cả theo giải). Lệnh chặn có sẵn trên một admin vẫn gỡ được.

BR-42: bổ nhiệm bị từ chối (`409 TARGET_BLOCKED`) khi còn lệnh chặn gỡ được. Lệnh CLI `pnpm user:role` dành cho khởi tạo hệ thống, ghi thẳng D1 và không áp quy tắc này.

Chặn không chặn đăng nhập: người bị chặn vẫn xem trang cá nhân và gửi kháng nghị (BR-19).

