# REST API contract v1

## Bổ sung hoàn tất bảo mật (2026-11-26)

- `auth/login` và `auth/me` trả thêm `user.mustChangePassword`. Khi true, các API riêng tư ngoài `auth/me`,
  `auth/logout`, `auth/change-password` trả 403 `PASSWORD_CHANGE_REQUIRED`. ADMIN cũng dùng được change-password;
  đổi thành công gỡ cờ và thu hồi mọi session. Client phải đăng nhập lại. Login chuẩn hóa trim/lowercase trước validate.
- `GET /ai/config` trả thêm `disabled`. Với AI_PROVIDER=disabled, model=null, requiresDocument=false;
  `POST /ai/jobs` trả 409 `AI_DISABLED`, thông báo tiếng Việt. Job tồn đọng được worker đánh FAILED/AI_DISABLED.
- Theo quyết định SEC-001 vòng 2, tác giả có quyền duyệt và được phân công môn được tự duyệt (đơn/bulk). Audit cùng transaction ghi `diff.metadata.selfApproval`; Admin lọc `GET /audit?selfApproval=true` (hoặc false cho người khác duyệt). Không log nội dung/đáp án.
- `PUT /attempts/:id/answers/:questionId`: câu ngoài snapshot của chính bài làm trả 400; bài của người khác vẫn 404.
- `GET /admin/operational-metrics`: chỉ ADMIN; trả số bài quá hạn, job FAILED tạo trong 24h, login sai 5 phút và
  `loginCounterScope=PROCESS_SINCE_RESTART`. Không chứa user/attempt ID hoặc nội dung thi. Khách 401, vai trò khác 403.

Swagger phát sinh từ controller; production mặc định không công bố `/api/docs`.

Prefix /api/v1. JSON; pagination page/limit (limit tối đa 100), lỗi {code,message,details,requestId}.

## Thông báo trong ứng dụng (2026-11-19)

Chỉ STUDENT/LECTURER, AuthGuard + RolesGuard; ADMIN trả 403. POST yêu cầu CSRF. Mọi truy vấn giới hạn theo phiên đăng nhập, ID hoặc cursor của người khác trả 404. Swagger runtime `/api/docs` có nhóm `notifications` và schema response.

| Endpoint | Hợp đồng |
|---|---|
| `GET /notifications?cursor=&limit=&unread=1` | `{ items, nextCursor, unreadCount }`; limit mặc định 20, 1–50 (ngoài khoảng trả 400); `unread` chỉ nhận `1`. Cursor là UUID thông báo cuối trang trước, thứ tự `(createdAt DESC, id DESC)`, trang cuối trả null. |
| `GET /notifications/unread-count` | `{ count }` |
| `POST /notifications/:id/read` | `{ success: true }`; idempotent, giữ readAt lần đầu. |
| `POST /notifications/read-all` | `{ success: true }`; chỉ các thông báo của người gọi đang chưa đọc. |

Item chỉ có `id`, `type`, `title`, `body`, `link`, `readAt`, `createdAt`; ngày ISO, `link/readAt` nullable. Không trả userId/dedupeKey, điểm, đáp án, lời giải, context, seed hay lỗi AI. Title/body là text thuần; link chỉ từ route cố định student exams/history hoặc lecturer exams/questions/ai-questions. Endpoint đích vẫn kiểm quyền hiện tại.

Hai GET tạo nhắc thi idempotent `reminder:<examId>`: thí sinh ELIGIBLE, exam PUBLISHED, chưa tạm dừng, giờ mở trong `(now, now+30 phút]`, chưa có attempt. Không có cron và không nhắc bù sau giờ mở. `unreadCount` luôn là tổng chưa đọc, không phải số mục trang hiện tại.

Các type: EXAM_PUBLISHED, EXAM_REMINDER, EXAM_ADMISSION_PAUSED, EXAM_ADMISSION_RESUMED, EXAM_CLOSED, ATTEMPT_RECORDED, RESULTS_PUBLISHED, CANDIDATE_REVOKED, CANDIDATE_RESTORED, PAPER_ASSIGNED, PAPER_UNASSIGNED, QUESTION_REVIEW_REQUESTED, QUESTION_APPROVED, QUESTION_REJECTED, AI_JOB_FINISHED. PAUSE/DRAIN nói rõ bài đang làm tiếp tục; FORCE nói đã tự động thu bài. Công bố kết quả không phát thêm EXAM_CLOSED. Bài nộp được hệ thống xác nhận một lần theo attemptId ở finalize chung/API hoặc worker.

Danh mục 33 học kỳ cố định: `POST /semesters` và `DELETE /semesters/:id` trả 403 kể cả Admin (D96, QA100). `GET` và `PATCH` giữ quyền hiện hành; không dùng API tạo học kỳ làm fixture nữa.

Đóng/tạm dừng cho vào thi/tạm dừng kỳ thi (freeze)/mở lại và xóa kỳ thi: xem `EXAM_LIFECYCLE.md` (action `FREEZE`/`UNFREEZE`, mã lỗi 423 `EXAM_FROZEN`, `GET /attempts/:id/state`). `POST /exams/:id/lifecycle` nhận action + reason; `DELETE /exams/:id` chỉ Admin, nhận reason + confirmation bằng tên kỳ thi. Quyền này không mở rộng quyền đọc nội dung đề/bài làm của người khác.
Validation 400/422; chưa login 401; thiếu quyền 403 hoặc 404 theo chính sách thống nhất; conflict 409; quá tải 429.
Tạo OpenAPI từ code và ghi ví dụ request/response. Bảng dưới là phạm vi, chưa là API đã triển khai.

## API mô hình đào tạo và phạm vi thi

### Ngân hàng câu hỏi theo môn — chỉ metadata

`GET /admin/subjects/:id/question-bank` chỉ Admin. Query tùy chọn `status` (DRAFT/PENDING/APPROVED/ARCHIVED), `difficulty` (EASY/MEDIUM/HARD/UNKNOWN), `page` số nguyên >= 1. Trang cố định 25 câu, sắp xếp updatedAt/id, trang vượt giới hạn được đưa về trang cuối.

Response: `items` chỉ gồm id/status/difficulty/version/createdAt/updatedAt/owner.displayName; `summary` tổng số và số lượng theo trạng thái/độ khó của toàn môn; `pagination` đếm riêng kết quả đã lọc. Không trả content/options/explanation/context/reviewComment/source/externalId. Đọc bằng allowlist, không mở quyền CRUD/duyệt/ngân hàng chi tiết của Admin. Môn không có câu trả items rỗng và tổng 0; môn không tồn tại trả 404. Query không hợp lệ trả 400, không phải Admin trả 403.

UI ở Quản lý đào tạo → chọn môn → tab Ngân hàng câu hỏi. Chỉ đọc, có lọc, phân trang và tải lại; không có nút sửa/duyệt/xóa hoặc liên kết đến nội dung câu.

### Xóa danh mục chưa sử dụng

`POST /users/:id/course-sections` chỉ Admin, có CSRF. Body `{ sectionIds: uuid[] }` (không rỗng). Chuyển các lớp học phần sang giảng viên `:id` (phải ACTIVE) phụ trách trong một transaction, mỗi lớp đổi người ghi audit "Phân công lớp học phần". 400 nếu giảng viên chưa được phân công môn của lớp; 409 nếu lớp đã gắn vào kỳ thi (cùng quy tắc với `PATCH /course-sections/:id`). Lớp đã thuộc giảng viên này được bỏ qua; trả `{ success, count }` với số lớp thực sự đổi.

Chỉ Admin, có CSRF: `DELETE /subjects/:id`, `/semesters/:id`, `/admin/administrative-classes/:id`, `/course-sections/:id` (alias `/classes/:id`). Body `{ confirmation: <mã chính xác>, reason: <ít nhất 3 ký tự không trắng> }`. Xóa mục và ghi audit trong cùng transaction. Không có migration mới.

API khóa bản ghi cha trước khi đếm liên kết/xóa để ngăn đăng ký/phân công đồng thời bị xóa dây chuyền. Nếu còn liên kết trả 409 kèm số lượng và loại liên kết; không sửa/xóa chúng. Môn học chặn khi còn câu hỏi, kỳ thi, lớp học phần, chủ đề hoặc phân công giảng viên. Học kỳ chặn khi còn lớp học phần/kỳ thi. Lớp hành chính chặn khi có hồ sơ sinh viên. Lớp học phần chặn khi có đăng ký bất kỳ trạng thái hoặc phạm vi kỳ thi. Xác nhận sai mã trả 400; mục không tồn tại trả 404.

UI: cặp nút Tạo/Thêm và Xóa trong từng ô danh mục; hộp thoại Xóa cho chọn mục, nhập mã và lý do. Xóa thành công tải lại toàn trang đào tạo; nếu còn liên kết, lý do từ chối hiển thị trong hộp thoại.

- `GET/POST/PATCH /semesters`: đọc/tạo/sửa học kỳ; mutation chỉ Admin.
- `GET/POST/PATCH /admin/administrative-classes`: quản lý lớp hành chính; `PUT /admin/students/:id/profile` gán mã SV/lớp hành chính.
- `GET/POST /course-sections`: lọc bằng `subjectId`, `semesterId`; Admin tạo, giảng viên chỉ thấy lớp mình phụ trách.
- `GET/PUT /course-sections/:id/enrollments`: giảng viên đọc, Admin upsert trạng thái `ENROLLED/WITHDRAWN/COMPLETED`.
- Xếp lớp (`PUT /course-sections/:id/enrollments`, `POST/PUT /classes/:id/members`, `PUT /users/:id/classes`): nếu sinh viên sẽ học từ hai lớp học phần trở lên của cùng môn trong cùng học kỳ, API trả 409 `SUBJECT_ENROLLMENT_CONFLICT` kèm `details.conflicts` và không ghi gì. Gửi lại với `confirmConflicts: true` để lưu; audit ghi các cặp lớp đã xác nhận.
- `POST/PATCH /exams`: bắt buộc `type`, `semesterId`; `mode` chỉ là lịch.
- `GET /exams/:id/scope-preview`, `PUT /exams/:id/scope`: CENTRALIZED tự tính; CLASS_BASED nhận `sectionIds` và server kiểm tra ownership/môn/học kỳ.
- `GET /exams/:id/candidates`, `POST /exams/:id/candidates/reconcile`: xem roster và preview/thực thi diff có lý do trước `opensAt`.
  Preview trả `previewToken`; xác nhận phải gửi token này. Nếu đăng ký, candidate hoặc attempt thay đổi, server trả 409 và yêu cầu preview lại.
- `GET /my/academic-profile`: mã SV, lớp hành chính và đăng ký lớp học phần của sinh viên.

Publish chạy transaction serializable với advisory lock, kiểm tra lại quyền/scope/câu hỏi, tạo snapshot và candidate phân biệt. `/my/exams` và start attempt dùng candidate `ELIGIBLE`; lịch sử attempt của chính sinh viên không phụ thuộc enrollment.

| Nhóm          | Endpoint                                                                                                                                                             | Quyền                                              |
| ------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------- |
| Auth          | POST /auth/login, /auth/logout; GET /auth/me                                                                                                                         | Người dùng                                         |
| Users         | GET/POST /users; PATCH /users/:id; PUT /users/:id/subjects; POST /users/:id/course-sections                                                                                                           | Admin                                              |
| Academic      | CRUD /subjects, /classes; /classes/:id/members                                                                                                                       | Admin; lecturer read lớp mình                      |
| Questions     | GET/POST /questions; GET/PATCH /questions/:id; POST /questions/:id/{submit-review,approve,reject,archive}                                                            | Môn được phân công; approve/reject cần quyền duyệt |
| Import        | POST /imports/preview (multipart); GET /imports/:id; POST /imports/:id/commit                                                                                        | Lecturer ownership                                 |
| Exams         | GET/POST /exams; GET/PATCH /exams/:id; PUT /exams/:id/rules; POST /exams/:id/generate; PUT /exams/:id/questions; PUT /exams/:id/assignments; POST /exams/:id/publish | Lecturer ownership                                 |
| Student exams | GET /my/exams; GET /my/exams/:id                                                                                                                                     | Student eligibility                                |
| Attempts      | POST /exams/:id/attempts; GET /attempts/:id                                                                                                                          | Student own                                        |
| Save          | PUT /attempts/:id/answers/:attemptQuestionId                                                                                                                         | Student own active                                 |
| Question time | POST /attempts/:id/questions/:attemptQuestionId/time                                                                                                                 | Student own active                                 |
| Submit        | POST /attempts/:id/submit                                                                                                                                            | Student own                                        |
| Results       | GET /attempts/:id/result                                                                                                                                             | Student own + publication gate                     |
| Reports       | GET /exams/:id/{attempts,statistics,question-times}; POST /exams/:id/publish-results                                                                                 | Lecturer ownership                                 |
| Proctoring    | POST /attempts/:id/events (1 sự kiện), POST /attempts/:id/events/batch (≤50), POST /attempts/:id/heartbeat; GET/PUT /exams/:id/proctoring; GET /exams/:id/integrity, GET /exams/:id/integrity/attempts/:attemptId, GET /exams/:id/integrity/pair?a=&b=, PUT /exams/:id/integrity/attempts/:attemptId/review; GET /exams/:id/events | Student gửi của mình (CSRF) / Lecturer kỳ thi mình tạo, Admin mọi kỳ thi |
| Knowledge     | POST /knowledge/documents; GET /knowledge/documents/:id                                                                                                              | Lecturer ownership                                 |
| AI            | POST /ai/jobs; GET /ai/jobs/:id; PATCH /ai/candidates/:id; POST /ai/candidates/:id/{accept,reject}                                                                   | Lecturer ownership                                 |
| Health        | GET /health/live, /health/ready                                                                                                                                      | Không lộ secrets                                   |

## Lịch kỳ thi

Request tạo/cập nhật exam có `mode` là `SYNCHRONOUS` hoặc `ASYNCHRONOUS` và `maxAttempts` là số nguyên từ 1 trở lên.

`mode` chỉ là lịch thi, độc lập với `type` (ai tổ chức): chỉ Admin tạo được `type=CENTRALIZED`; giảng viên tạo `CLASS_BASED` cho lớp học phần mình phụ trách và được chọn cả hai lịch (`docs/PRODUCT.md`). Quyền đóng/xóa theo `docs/EXAM_LIFECYCLE.md`.

- Cùng giờ (`SYNCHRONOUS`): `durationSeconds` phải bằng số giây từ `opensAt` đến `closesAt`, `maxAttempts` phải bằng 1; mọi attempt dùng `closesAt` làm deadline.
- Trong khoảng thời gian (`ASYNCHRONOUS`): chọn `opensAt`, `closesAt` làm cửa sổ nhận bài, cửa sổ phải dài hơn thời lượng. Mỗi attempt nhận đủ thời lượng từ lúc bắt đầu. API từ chối tạo attempt khi hết lượt hoặc tại/sau `closesAt - durationSeconds`.

Hạn nộp so bằng giờ của database tại thời điểm đã khóa dòng bài làm (`clock_timestamp()`): lượt lưu gửi trước hạn nhưng phải chờ khóa tới sau hạn sẽ bị từ chối. Lượt lưu đến sau hạn trả 409 và đồng thời chốt bài `AUTO_SUBMITTED`, không chờ worker.

## Duyệt câu hỏi

`POST /questions/:id/approve` nhận body tùy chọn `{ "version": 3 }` là phiên bản người duyệt đang xem; nếu câu đã được sửa (version khác) thì trả 409 và câu vẫn `PENDING`.
`POST /questions/bulk-approve` nhận `{ "ids": [...], "versions": { "<id>": 3 } }`; câu lệch phiên bản bị bỏ qua với lý do trong `errors`.
Đọc, kiểm tra chất lượng và chuyển `APPROVED` nằm trong một giao dịch có khóa dòng, nên lượt sửa chạy xen giữa luôn để câu ở `PENDING` với phiên bản mới.

## Import

`correct_answer` phải là số nguyên 0–3 (số hoặc chuỗi số). Ô trống, `null`, boolean hay chữ cái báo lỗi dòng `invalid_answer`.

## Save request

{ "selected_option_id": "uuid-or-null", "revision": 3, "flagged": false }
Response ack có revision, saved_at; không có is_correct/earned_score.
revision trên server khởi tạo 0; client gửi 1 cho lần đầu. Resume trả revision gần nhất.

## Start/resume response

attempt_id, status, server_time, deadline_at, questions[{attempt_question_id,content,display_order,options[{id,content,display_order}],selected_option_id,revision,flagged,time_spent_seconds}].
Không đưa snapshot nội bộ trực tiếp vào response.
Retry start trả attempt hiện có, không xáo trộn lại.

## Import

preview trả tổng, hợp lệ, lỗi, trùng ID, nghi trùng nội dung. Commit chỉ nhập các dòng hợp lệ đã preview, bảo vệ thay đổi file bằng hash.
Không auto-approve hoặc auto-map môn học mơ hồ. Preview cho phép cấu hình môn rõ ràng; trường topic trong tệp nguồn được bỏ qua.

## AI

Job trả 202 + job_id, polling đến SUCCEEDED/FAILED. Accept tạo QUESTION PENDING, không APPROVED.
Job mock phải trả provider=mock để UI hiển thị rõ.

`GET /ai/config` (Lecturer): `{ provider, model, isMock, requiresDocument }` để giao diện biết có bắt
buộc tài liệu không. Không trả URL hay khoá.

`POST /ai/jobs` với provider thật (khác `mock`) mà không có `documentIds` → 400, `code: AI_DOCUMENT_REQUIRED`.
Lỗi nghiệp vụ có thể đặt `code` riêng; mặc định vẫn là `HTTP_<status>`.

`GET /ai/jobs/:id` trả thêm `promptTokens`, `completionTokens`, `stats` (số câu yêu cầu/hợp lệ/có lỗi/thiếu,
số lần gọi, lỗi theo mã, thời gian). Trạng thái:

| status | errorCode | Ý nghĩa |
|---|---|---|
| SUCCEEDED | null | Đủ số câu hợp lệ |
| SUCCEEDED | PARTIAL_RESULT | Có ít nhất một câu hợp lệ nhưng chưa đủ; câu có `validationErrors` vẫn hiển thị để sửa |
| FAILED | NO_VALID_CANDIDATES | Mọi câu lưu được đều có `validationErrors` (thường là trượt tự kiểm) |
| FAILED | PROVIDER_INVALID_OUTPUT | Model không trả được JSON hợp lệ sau số lần thử cho phép |
| FAILED | PROVIDER_TIMEOUT / PROVIDER_UNREACHABLE / PROVIDER_BAD_RESPONSE / PROVIDER_HTTP_<n> | Lỗi endpoint |
| FAILED | AI_DOCUMENT_REQUIRED / DOCUMENT_HAS_NO_TEXT | Thiếu nguồn |
| FAILED | REMOTE_ENDPOINT_NOT_ALLOWED / AI_BASE_URL_NOT_CONFIGURED / AI_MODEL_NOT_CONFIGURED / UNKNOWN_PROVIDER | Cấu hình |
| FAILED | LEASE_EXPIRED_RETRIES_EXHAUSTED | Worker dừng giữa chừng quá 3 lần |
| FAILED | SHUTDOWN_RETRIES_EXHAUSTED | Worker được tắt có kiểm soát ở lượt nhận thứ 3 |
| FAILED | PROVIDER_REDIRECT_REFUSED | Endpoint trả chuyển hướng (3xx); worker không theo để học liệu không bị gửi tới địa chỉ khác |

Payload ứng viên (provider thật): `{ question, options[4], answer 0..3, explanation, context, sources[] }`, trong đó
`sources[]` là `{ chunkId, documentId, sourceName, page, ordinal }` của các chunk đã dùng làm context. `validationErrors`
có thể chứa `self_check_mismatch:<chữ cái model chọn>`, `multiple_correct:<các chữ cái phương án sai bị nghi cũng đúng>`,
`copy_corruption`, `truncated_option` (phương án bị cắt cụt), `catch_all_option`, `duplicate_options`, `duplicate_in_job` (trùng hoặc gần trùng)…
Accept vẫn bị chặn khi `validationErrors` khác null; PATCH sửa câu xoá `validationErrors`.

`GET /questions?quality=AI_ANSWER_MISMATCH|AI_MULTIPLE_CORRECT` lọc theo cờ rà soát AI (cảnh báo, không chặn duyệt); `qualityIssues` của mỗi câu chứa thông điệp tương ứng khi cờ còn hiệu lực.
# Gợi ý câu tương tự (2026-11-17)

- `GET /ai/candidates/:id/similar`: ứng viên thuộc job của giảng viên; dùng payload hiện tại sau PATCH, loại `acceptedQuestionId`.
- `GET /questions/:id/similar`: dùng nội dung và đáp án đúng hiện tại, loại chính câu đang xem.
- Cả hai nằm dưới tiền tố API hiện có, chỉ `LECTURER`; `ensureSubjectAccess` kiểm phân công môn, không có quyền trả 404. Corpus cùng môn, không `ARCHIVED`, giữ quy tắc xem: câu của mình, câu `APPROVED`, thêm `PENDING` nếu có quyền duyệt. Không mở nội dung bản nháp riêng cho đồng nghiệp; không dùng cho thí sinh/admin.
- Response: `{ method: 'lexical' | 'embedding', items: [{ questionId, score, level, content, status, difficulty, correctOption }] }`, tối đa 5 câu, giảm dần theo điểm 0..1. `correctOption` là nội dung phương án đúng. Không trả context hay lời giải. Lexical: hiển thị từ 0.45 (`SIMILARITY_MIN_SCORE`), `NEAR_DUPLICATE` từ 0.80. Embedding: `score` là cosine, hiển thị từ 0.80, `NEAR_DUPLICATE` từ 0.90 hoặc khi lexical ≥ 0.80. Hai thang không so trực tiếp; xem D79. Không có kết quả trả `items: []`.
- `generationMeta.similar` là ảnh chụp top-3 lúc sinh, `warnings: ['near_duplicate_in_bank']` là cảnh báo mềm, không chặn accept. Panel đọc endpoint live; khi accept, web đọc lại và hỏi xác nhận nếu có gần trùng. Điểm gợi ý không tự duyệt/loại câu.

## Tổng quan báo cáo Admin

`GET /admin/reports/exams` chỉ ADMIN; giảng viên và thí sinh nhận 403. Giữ các query `subjectId`, `semesterId`, `type`, `creatorId`, `status`; type/status không thuộc enum trả 400. `status` nhận một giá trị DRAFT/PUBLISHED/CLOSED; bỏ trống trả cả nháp. UI mặc định lọc PUBLISHED/CLOSED ở client, chọn “Tất cả trạng thái” để xem nháp.

Mỗi phần tử `items` giữ nguyên các trường kỳ thi, subject, semester, creator và `_count.attempts/candidates`; bổ sung:
- `submittedCount: number`: số lượt SUBMITTED hoặc AUTO_SUBMITTED (bao gồm lượt có score null).
- `scoredCount: number`: số lượt đã nộp có score khác null, dùng làm trọng số khi tổng hợp nhiều kỳ.
- `averageScore: number | null`: trung bình score khác null của các lượt trên; null nếu chưa có điểm.

Các thống kê được tính bằng một truy vấn `attempt.groupBy` theo examId trong danh sách kết quả, không truy vấn từng kỳ. `_count.attempts` vẫn đếm mọi trạng thái. `/exams` của giảng viên giữ nguyên hợp đồng và phạm vi quyền.

## Nhập câu hỏi có rà soát (D108–D111)

Tất cả route dưới đây chỉ cho LECTURER; lô chỉ chủ sở hữu truy cập được. POST/PATCH cần CSRF. Dòng câu hỏi/đáp án chỉ trả trong API giảng viên, không thay đổi API bài thi.

| Route | Hợp đồng |
| --- | --- |
| GET `/imports/template?format=xlsx|csv` | Tệp mẫu được tạo bằng renderTable; các cột giống parser. |
| POST `/imports/preview` | Multipart `file`, `subjectId` tùy chọn. Giữ `id,total,valid,errors,duplicateExternalIds,sample,expiresAt`; thêm rows (25 dòng đầu), pagination, summary, hints, subjectSuggestion. |
| GET `/imports/:id?page=1&filter=ALL&subjectId=...` | Filter ALL/VALID/ERROR/HINTS/AI hoặc HINT:<mã>. subjectId tùy chọn để tính lại gợi ý trong môn có quyền; không ghi môn vào lô bằng GET. |
| PATCH `/imports/:id/rows/:rowNumber` | NormalizedQuestion (`content`, bốn `options:{content,isCorrect}`, `difficulty`, `explanation`…) hoặc riêng `{excluded:boolean}`. Trả dòng đã kiểm lại. Dòng vẫn lỗi được lưu để tiếp tục sửa; lỗi hình dạng body trả 400. |
| POST `/imports/:id/suggest-subject` | `{subjectId,reason,method:'ai'|'mock'|'lexical'}`; lưu trong analysis, không tự chọn môn khi commit. |
| POST `/imports/:id/suggest-difficulty` | `{rowNumbers?:number[]}`, tối đa 10; mặc định lấy 10 dòng hợp lệ UNKNOWN chưa có đề xuất. Trả `{rows:[{rowNumber,difficulty,reason,model}],attempted,unavailable}`. |
| POST `/imports/:id/commit` | `{subjectId,acceptAiDifficulty?:boolean}`. Trả `{imported,skipped,rejected,createdIds,status:'COMMITTED'}`. Bỏ dòng lỗi/bị loại, giữ PENDING. |

`rows[]`: rowNumber, status VALID/ERROR, data, raw (nguồn ban đầu), errors, hints, excluded, difficultySource FILE/MANUAL/null, suggestion tùy chọn. Giá trị đề xuất chưa sửa `data.difficulty` cho tới commit được chấp nhận. `Question.difficultySource` trong list/detail có thể là AI; thông tin mock/lý do ở aiAudit.importDifficulty. Không đưa thông tin này vào student exam payload.

Lô đã commit/hết 30 phút không được sửa, đề xuất hoặc commit lại; GET vẫn cho chủ lô đọc. Commit khóa lô và kiểm lại phân công, dùng Serializable và audit trong cùng giao dịch. Chỉ mã nguồn trùng bị tự bỏ; gợi ý giống nội dung không tự loại.
