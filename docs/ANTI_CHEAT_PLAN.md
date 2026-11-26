# Kế hoạch theo dõi gian lận (Anti-cheat / Proctoring)

> Ngày lập: 2026-11-18. Phạm vi: phòng thi trắc nghiệm trên web (`AttemptRoom.tsx`), API NestJS, Postgres/Prisma.

## 0. Hiện trạng

| Thành phần | Đã có | Còn thiếu |
|---|---|---|
| Bảng `ProctoringEvent` | `type` (chuỗi tự do ≤50), `clientTime`, `receivedAt`, `metadata` ≤2 KB, chống trùng theo `clientEventId`, giới hạn 500 sự kiện/bài | Không có `severity`, không có enum loại, không có điểm rủi ro tổng hợp |
| `POST /attempts/:id/events` | Nhận sự kiện của sinh viên, khóa advisory chống vượt giới hạn | Chưa kiểm tra bài còn `IN_PROGRESS`, chưa ghi IP/User-Agent phía server |
| `GET /exams/:id/events` | Giảng viên đọc tối đa 1000 sự kiện thô | Không có tổng hợp theo sinh viên, không có giao diện |
| `AttemptRoom.tsx` | Chỉ dùng `visibilitychange`/`focus` để đồng bộ đáp án, `beforeunload` để cảnh báo | **Chưa gửi bất kỳ sự kiện gian lận nào** |
| `AttemptQuestion.timeSpentSeconds` | Có cộng dồn thời gian theo câu | Chưa dùng để phát hiện bất thường |
| `Session` | Token, hạn | Không lưu IP / thiết bị → không phát hiện đăng nhập song song |

Kết luận: hạ tầng ghi nhận đã có, cần (1) bộ thu sự kiện phía client, (2) tín hiệu phía server, (3) phân tích sau thi, (4) màn hình cho giảng viên.

---

## 1. Danh mục hành vi cần theo dõi

Mức độ: **L** = thấp (thông tin), **M** = trung bình (đáng chú ý), **H** = cao (gần như chắc chắn vi phạm hoặc cần xem ngay).

### A. Rời khỏi phòng thi (client)

| Mã | Hành vi | Cách bắt | Mức | Metadata |
|---|---|---|---|---|
| `TAB_HIDDEN` | Chuyển tab / thu nhỏ cửa sổ | `visibilitychange` → `hidden` | M | — |
| `TAB_VISIBLE` | Quay lại | `visibilitychange` → `visible` | L | `awayMs` |
| `WINDOW_BLUR` | Mất focus (click sang app khác, cửa sổ nổi, chia màn hình) | `window.blur` không kèm `hidden` | M | — |
| `WINDOW_FOCUS` | Có focus lại | `window.focus` | L | `awayMs` |
| `LONG_AWAY` | Rời đi > N giây (mặc định 15 s) | Tính từ cặp hidden/visible | H | `awayMs` |
| `FULLSCREEN_EXIT` | Thoát toàn màn hình (nếu đề bắt buộc) | `fullscreenchange` | M | — |
| `FULLSCREEN_DENIED` | Từ chối vào toàn màn hình | lỗi `requestFullscreen()` | M | — |
| `MOUSE_LEAVE` | Chuột ra khỏi trang (hướng lên thanh tab) | `mouseleave` trên `document` | L | `edge` |
| `PAGE_UNLOAD` | Đóng tab / tải lại trang | `pagehide` + `sendBeacon` | M | — |
| `PAGE_RELOAD` | Vào lại bài đang làm | Khi mount mà bài đã có câu trả lời | L | `count` |

### A2. Không tương tác lâu – nghi tra cứu bằng điện thoại / thiết bị khác (client + server)

Khi sinh viên tra cứu bằng điện thoại, trang thi vẫn **hiển thị và có focus** (nên `TAB_HIDDEN`/`WINDOW_BLUR` không bắt được), nhưng chuột và bàn phím đứng yên lâu. Đây là tín hiệu chính để bù cho việc web không thấy được điện thoại.

| Mã | Hành vi | Cách bắt | Mức | Metadata |
|---|---|---|---|---|
| `INPUT_IDLE` | Không có `mousemove`/`wheel`/`scroll`/`keydown`/`pointerdown`/`touchstart` trong ≥ N giây (mặc định 45 s) **trong khi** trang `visible` và `hasFocus()` | Lưu `lastInputAt`, kiểm tra mỗi 1 s; ghi khi có thao tác trở lại | M | `idleMs`, `questionId`, `pointerX/Y` lúc dừng |
| `MOUSE_STILL` | Chuột đứng yên tuyệt đối ≥ N giây (có thể vẫn cuộn bằng bàn phím) | Chỉ theo `mousemove` | L | `idleMs` |
| `IDLE_THEN_ANSWER` | Trong ≤ 5 s sau khi hết `INPUT_IDLE`, sinh viên chọn/đổi đáp án câu đang xem | Ghép sự kiện với thời điểm lưu đáp án | H | `idleMs`, `questionId`, `changedFrom` |
| `IDLE_WRONG_TO_RIGHT` | Như trên nhưng đổi từ sai → đúng (tính sau khi nộp) | Worker | H | — |
| `REPEATED_IDLE` | ≥ 3 lần `INPUT_IDLE` trong một bài, mỗi lần đều kết thúc bằng một lần trả lời | Worker | H | `count` |
| `IDLE_OUTLIER` | Thời gian đứng yên trên một câu > 3× trung vị cả lớp cho **cùng câu đó** | Worker, dùng `timeSpentSeconds` + idle | M | `ratio` |

Lưu ý giảm báo động giả:
- Suy nghĩ lâu là bình thường → không dùng `INPUT_IDLE` đơn lẻ để kết luận; trọng số chỉ cao khi **idle + trả lời ngay sau đó**, lặp lại nhiều lần, hoặc vượt xa trung vị lớp.
- Ngưỡng N tự điều chỉnh theo độ dài câu: `N = max(45 s, số từ của câu / 3 từ/s)`.
- Không tính idle trong 10 s đầu sau khi chuyển câu (đang đọc) và khi đang mở hộp thoại xác nhận nộp bài.
- Thiết bị cảm ứng (không có chuột): chỉ dùng `touchstart`/`scroll`, nâng ngưỡng lên.
- Có thể hiện nhắc nhẹ "Bạn còn đang làm bài?" sau 90 s không tương tác — vừa răn đe, vừa đo thời gian phản hồi.

### B. Sao chép / trích xuất đề (client)

| Mã | Hành vi | Cách bắt | Mức |
|---|---|---|---|
| `COPY` | Sao chép | `copy` (+ chặn tùy cấu hình) | H |
| `CUT` | Cắt | `cut` | H |
| `PASTE` | Dán | `paste` | M |
| `CONTEXT_MENU` | Chuột phải | `contextmenu` | L |
| `TEXT_SELECT` | Bôi đen nội dung câu hỏi | `selectionchange`, độ dài > 20 ký tự | L |
| `DRAG_TEXT` | Kéo nội dung ra ngoài | `dragstart` | M |
| `PRINT_ATTEMPT` | In / Ctrl+P | `beforeprint`, phím | H |
| `SAVE_ATTEMPT` | Ctrl+S | `keydown` | M |
| `SCREENSHOT_KEY` | Phím PrintScreen / Win+Shift+S / Cmd+Shift+3-5 | `keyup` (chỉ bắt được một phần) | M |

### C. Công cụ & môi trường trình duyệt (client)

| Mã | Hành vi | Cách bắt | Mức |
|---|---|---|---|
| `DEVTOOLS_KEY` | F12, Ctrl+Shift+I/J/C, Ctrl+U | `keydown` | H |
| `DEVTOOLS_OPEN` | DevTools đang mở (ước lượng) | Chênh `outerWidth-innerWidth` > 160 px, đo định kỳ | M |
| `SHORTCUT` | Alt+Tab, Ctrl+T/N/W, Win, Cmd+Tab | `keydown` (một số phím OS không bắt được) | L |
| `RESIZE_SMALL` | Thu cửa sổ nhỏ (chia đôi màn hình) | `resize`, tỷ lệ so với `screen.availWidth` < 0.7 | M |
| `MULTI_MONITOR` | Có nhiều màn hình | `screen.isExtended` (Chromium) | M |
| `ZOOM_CHANGE` | Đổi zoom bất thường | `devicePixelRatio` thay đổi | L |
| `AUTOMATION` | Trình duyệt tự động | `navigator.webdriver === true` | H |
| `EXTENSION_DOM` | Tiện ích chèn phần tử lạ (dịch, AI helper) | `MutationObserver` trên vùng câu hỏi, phát hiện node không thuộc React | M |
| `TRANSLATE_USED` | Google Dịch trang | Thuộc tính `class="translated-*"` trên `<html>` | M |
| `IFRAME_EMBED` | Trang bị nhúng vào iframe khác | `window.top !== window.self` | H |
| `CLIENT_FINGERPRINT` | Dấu vân tay thiết bị (UA, ngôn ngữ, múi giờ, kích thước màn hình, số nhân CPU) | Gửi 1 lần lúc bắt đầu | L |

### D. Mạng & phiên (server)

| Mã | Hành vi | Cách bắt | Mức |
|---|---|---|---|
| `NETWORK_OFFLINE` / `NETWORK_ONLINE` | Mất mạng (có thể cố ý ngắt để tra cứu) | `offline`/`online` + khoảng trống heartbeat | M |
| `HEARTBEAT_GAP` | Không có heartbeat > 60 s khi bài còn mở | Server so sánh heartbeat 15 s/lần | M |
| `IP_CHANGE` | IP đổi giữa chừng bài | Server ghi IP mỗi request lưu đáp án / heartbeat | M |
| `UA_CHANGE` | Trình duyệt / thiết bị đổi giữa chừng | So `User-Agent` | H |
| `CONCURRENT_CLIENT` | Hai tab/thiết bị cùng làm 1 bài | Mỗi lần mở phòng thi sinh `clientInstanceId`; server thấy 2 id cùng gửi trong 30 s | H |
| `CONCURRENT_LOGIN` | Cùng tài khoản có ≥2 session hoạt động trong lúc thi | Bảng `Session` + IP | H |
| `SHARED_IP` | Nhiều sinh viên cùng IP lạ (không phải IP phòng máy) | Tổng hợp theo đề | M |
| `IP_OUTSIDE_ALLOWLIST` | IP ngoài dải cho phép (thi tại phòng máy) | Cấu hình đề `allowedCidrs` | H |
| `CLOCK_SKEW` | `clientTime` lệch `receivedAt` > 2 phút | Server | L |
| `EVENT_SUPPRESSED` | Client ngừng gửi sự kiện nhưng vẫn lưu đáp án (chặn script) | Có save mà không có heartbeat | H |

### E. Hành vi làm bài (server, phân tích theo thời gian)

| Mã | Hành vi | Cách tính | Mức |
|---|---|---|---|
| `FAST_ANSWER` | Trả lời quá nhanh so với độ dài câu (đọc chưa xong) | `timeSpent < max(3 s, số từ / 8 từ/s)` | M |
| `FAST_SUBMIT` | Nộp bài < 20% thời gian mà điểm cao | `submittedAt - startedAt`, điểm ≥ 80% | H |
| `ANSWER_BURST` | Lưu ≥ 10 đáp án trong < 30 s (chép từ nguồn có sẵn) | Dãy `savedAt` | H |
| `ANSWER_AFTER_AWAY` | Đổi đáp án ngay sau khi quay lại tab (≤5 s) và đổi từ sai → đúng | Ghép sự kiện + revision | H |
| `WRONG_TO_RIGHT_RATE` | Tỷ lệ sửa sai → đúng cao bất thường | So trung vị lớp | M |
| `HARD_RIGHT_EASY_WRONG` | Đúng câu khó, sai câu dễ (bất thường IRT) | Dùng độ khó câu sẵn có, chỉ số person-fit (lz) | M |
| `LINEAR_ORDER` | Làm đúng theo thứ tự đề gốc dù đề đã xáo trộn (đang nhìn đề người khác) | So thứ tự trả lời với `ExamQuestion.order` vs `displayOrder` | H |
| `IDLE_THEN_ALL` | Không làm gì lâu rồi trả lời hàng loạt | Khoảng trống + burst | M |
| `LAST_SECOND_CHANGES` | Sửa nhiều đáp án trong 60 s cuối | revision theo thời điểm | L |

### F. Thông đồng giữa các sinh viên (server, sau khi thi)

| Mã | Hành vi | Cách tính | Mức |
|---|---|---|---|
| `SAME_WRONG_ANSWERS` | Hai bài trùng nhiều **đáp án sai giống nhau** | Đếm cặp sai-giống; chỉ số kiểu *g2 / ω* hoặc ngưỡng z-score so phân phối lớp | H |
| `IDENTICAL_SEQUENCE` | Chuỗi đáp án (đã ánh xạ về đề gốc) gần như giống hệt | Hamming / Jaccard ≥ 0.9 | H |
| `SYNCED_TIMING` | Hai bài lưu cùng câu cách nhau < 10 s nhiều lần | So dòng thời gian `savedAt` | H |
| `SYNCED_AWAY` | Hai sinh viên rời tab cùng thời điểm lặp lại | So `TAB_HIDDEN` | M |
| `SAME_IP_PAIR` | Cặp nghi ngờ trên cùng IP / fingerprint | Kết hợp D | H |
| `SCORE_JUMP` | Điểm vượt xa lịch sử cá nhân (> 2σ) | So các kỳ trước trong `Attempt` | L |

> Lưu ý: thứ tự câu và đáp án đã xáo trộn theo bài (`AttemptOptionOrder`), nên phải so sánh trên **id đáp án gốc** (`examOptionId`), không phải vị trí A/B/C/D.

> **Ngoài phạm vi:** không dùng webcam, micro hay chia sẻ màn hình. Việc tra cứu bằng điện thoại được phát hiện gián tiếp qua nhóm A2 (không tương tác lâu) kết hợp nhóm E.

---

## 2. Thiết kế dữ liệu

```prisma
enum ProctoringSeverity { LOW MEDIUM HIGH }

model ProctoringEvent {            // mở rộng bảng hiện có
  ...
  severity      ProctoringSeverity @default(LOW)
  source        String   @default("client") // client | server | analysis
  ip            String?                     // server ghi, không tin client
  userAgent     String?
  @@index([attemptId, type])
}

model Attempt {
  ...
  riskScore     Int?      // 0–100, tính lại khi có sự kiện / khi nộp
  riskFlags     String[]  // các mã nổi bật
  reviewStatus  IntegrityReview @default(NONE) // NONE | FLAGGED | CLEARED | CONFIRMED
  reviewNote    String?
  reviewedById  String?   @db.Uuid
  lastHeartbeatAt DateTime?
  clientInstanceId String?
}

model ExamProctoringPolicy {       // 1-1 với Exam
  examId            String  @id @db.Uuid
  level             String  // OFF | BASIC | STRICT
  requireFullscreen Boolean @default(false)
  blockCopyPaste    Boolean @default(true)
  blockContextMenu  Boolean @default(true)
  maxTabSwitches    Int?    // vượt → cảnh báo / tự nộp
  autoSubmitOnLimit Boolean @default(false)
  awayThresholdSec  Int     @default(15)
  idleThresholdSec  Int     @default(45)   // nhóm A2
  idleNudge         Boolean @default(true) // nhắc "Bạn còn đang làm bài?"
  allowedCidrs      String[]
  singleDevice      Boolean @default(true)
}

model CollusionPair {              // kết quả phân tích sau thi
  examId, attemptAId, attemptBId, sameWrong, identicalRatio, syncedSaves, sameIp, score
}
```

- `type` chuyển sang danh sách mã cố định (validate bằng `IsIn` ở DTO, giữ cột `String` để không phải migrate dữ liệu cũ).
- Nâng `EVENT_CAP_PER_ATTEMPT` lên ~2000, và **gộp** sự kiện lặp phía client (ví dụ `TEXT_SELECT` tối đa 1 lần/10 s).

---

## 3. Thay đổi theo tầng

### 3.1 Client – `apps/web/src/pages/student/proctor/`
1. `useProctor(attemptId, policy)` hook: đăng ký tất cả listener nhóm A, A2, B, C, trả về `violations` để hiện cảnh báo. Bộ đo idle dùng một listener `passive` chung cho mọi loại thao tác, chỉ cập nhật `lastInputAt` (không gửi sự kiện cho từng lần di chuột).
2. Hàng đợi sự kiện dùng `clientEventId = crypto.randomUUID()`, gửi theo lô (`POST /attempts/:id/events/batch`, ≤ 50 sự kiện), thử lại khi online, `sendBeacon` khi `pagehide`. Tái dùng cơ chế queue đang có trong `AttemptRoom.tsx`.
3. Heartbeat 15 s kèm `clientInstanceId`, `visibilityState`, `hasFocus()`.
4. UI: banner cảnh báo "Bạn đã rời khỏi bài thi 2/3 lần", màn hình xin vào toàn màn hình, overlay che đề khi `hidden` (giảm chụp màn hình qua alt-tab).
5. Chặn theo policy: `copy/cut/contextmenu/selectstart` → `preventDefault` + ghi sự kiện; CSS `user-select: none` cho vùng đề.
6. Watermark mờ trên đề: mã SV + thời gian (răn đe chụp màn hình và truy nguồn ảnh bị lộ).

### 3.2 API – `apps/api/src/modules/proctoring/`
1. Gộp `events` thành module `proctoring`: endpoint batch, heartbeat, validate mã, chỉ nhận khi bài `IN_PROGRESS` (sau khi nộp chỉ nhận `PAGE_UNLOAD` trễ ≤ 30 s).
2. Interceptor trên các route bài làm (`save answer`, `heartbeat`, `submit`) ghi IP/UA → sinh `IP_CHANGE`, `UA_CHANGE`, `CONCURRENT_CLIENT`.
3. Kiểm tra `allowedCidrs` khi **bắt đầu** bài (chặn) và mỗi request (ghi sự kiện).
4. Áp `maxTabSwitches`/`autoSubmitOnLimit` **phía server** (client chỉ hiển thị), để không bị vô hiệu bằng cách sửa JS.
5. Không bao giờ trả về cho sinh viên chi tiết điểm rủi ro.

### 3.3 Worker – `apps/worker`
1. Job `integrity.scoreAttempt` chạy khi nộp bài: tính nhóm E, `IDLE_WRONG_TO_RIGHT`, `REPEATED_IDLE`, `IDLE_OUTLIER` + `riskScore`.
2. Job `integrity.analyzeExam` chạy khi đề đóng: nhóm F, ghi `CollusionPair` (O(n²) trên số bài của 1 đề — vài trăm bài là ổn; lọc trước theo cặp có ≥ k sai-giống).
3. Gợi ý công thức `riskScore` (cộng có trần, mỗi loại tối đa một mức):
   - H: +25 mỗi loại khác nhau, M: +10, L: +2; nhân theo số lần dạng log.
   - Collusion score ≥ ngưỡng → +40.
   - Cắt về 0–100; ≥ 60 → `reviewStatus = FLAGGED`.
   - Lưu bảng trọng số trong config để chỉnh mà không phải deploy.

### 3.4 Giao diện giảng viên
1. **Giám sát trực tiếp**: danh sách SV đang thi, chấm màu theo mức rủi ro, sự kiện mới nhất, nút "dừng tiếp nhận" / "thu bài" (đã có `admissionPaused`).
2. **Báo cáo bài làm**: dòng thời gian sự kiện xen với dòng thời gian lưu đáp án (thấy rõ "rời tab 40 s → quay lại → sửa 5 câu").
3. **Tab Thông đồng**: bảng các cặp nghi ngờ, so sánh đáp án hai bài cạnh nhau.
4. **Xét duyệt**: Xác nhận vi phạm / Bỏ qua + ghi chú → ghi `AuditLog`.
5. Xuất CSV (tái dùng `report-csv.ts`).
6. Cấu hình policy trong wizard tạo đề (mặc định BASIC).

### 3.5 Phía sinh viên
- Trước khi thi: hiển thị rõ những gì được theo dõi, nút "Tôi đồng ý".
- Sau khi thi: không hiện điểm rủi ro; nếu bị xác nhận vi phạm thì thông báo qua kênh khiếu nại.

---

## 4. Lộ trình

| Giai đoạn | Nội dung | Ước lượng |
|---|---|---|
| **P1 – Cơ bản** | Nhóm A + A2 (idle) + B trên client, endpoint batch, validate mã, severity, timeline trong báo cáo bài làm | 2–3 ngày |
| **P2 – Phiên & mạng** | Heartbeat, IP/UA, `CONCURRENT_CLIENT`, policy trên đề, tự nộp khi vượt ngưỡng (server-side), fullscreen | 2–3 ngày |
| **P3 – Phân tích** | Worker tính nhóm E + `riskScore`, trang giám sát trực tiếp, xét duyệt | 3 ngày |
| **P4 – Thông đồng** | Nhóm F, `CollusionPair`, so sánh hai bài | 2–3 ngày |
| **P5 – Mở rộng** | Nhóm C nâng cao (devtools, extension, translate), watermark | 2–3 ngày |

---

## 5. Kiểm thử

- Idle: dùng `page.clock` của Playwright tua nhanh 60 s không thao tác → có `INPUT_IDLE`; tua 60 s rồi click đáp án ngay → có `IDLE_THEN_ANSWER`; tua 60 s khi tab ẩn → **không** sinh `INPUT_IDLE` (đã tính là `TAB_HIDDEN`).
- Playwright (`playwright.qa100.config.ts`): mở tab mới, `page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))`, giả lập copy/paste, offline (`context.setOffline`), hai context cùng một bài → kiểm tra sự kiện ghi đúng và `riskScore` tăng.
- Spec tích hợp API: sự kiện cho bài đã nộp bị từ chối, IP đổi sinh `IP_CHANGE`, batch idempotent.
- Dữ liệu giả cho worker: tạo 2 bài sao chép đáp án sai → phải ra cặp `CollusionPair` điểm cao; 30 bài ngẫu nhiên → không có cặp nào vượt ngưỡng (đo tỷ lệ báo động giả).

## 6. Giới hạn & nguyên tắc

- Mọi tín hiệu client đều **có thể bị giả mạo/tắt** → coi là bằng chứng phụ; quyết định dựa trên tổng hợp + phân tích server (nhóm D–F) + người duyệt.
- Không tự động kết luận gian lận; hệ thống chỉ **gắn cờ**, giảng viên quyết định.
- Ngưỡng phải có cách giải thích (mỗi cờ kèm lý do cụ thể) để xử lý khiếu nại.
- Một số hành vi không bắt được trực tiếp trên web: Alt+Tab trên OS, chụp màn hình bằng điện thoại, máy thứ hai. Tra cứu bằng điện thoại chỉ phát hiện **gián tiếp** qua nhóm A2 + E. Thi nghiêm ngặt cần phòng máy + `allowedCidrs` hoặc Safe Exam Browser.
- Quyền riêng tư: không dùng webcam/micro; chỉ thu dữ liệu cần thiết (không lưu tọa độ chuột liên tục, chỉ điểm dừng), thời hạn lưu sự kiện ví dụ 1 học kỳ.
