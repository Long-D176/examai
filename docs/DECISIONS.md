# Nhật ký quyết định

## Hoàn tất bảo mật vòng 2 (2026-11-26)

- D125: Quyết định bắt buộc của người dùng thay D119/SEC-001: cho tác giả tự duyệt nếu có quyền reviewer và môn được phân công. Audit từng câu trong cùng transaction với duyệt, `diff.metadata.selfApproval` true/false, không nội dung/đáp án; Admin lọc API/UI hiện có. Giữ khóa dòng, version, chất lượng, phạm vi môn và bulk skip.
- D126: Import commit vào môn ngoài phạm vi trả 404 chống dò tồn tại, khôi phục hợp đồng acceptance; tạo câu ngoài môn vẫn 403 theo D119. Fixture tài khoản admin tạo đi qua change-password rồi đăng nhập lại, không gỡ cờ bằng SQL. Tài khoản chỉ được tạo để kiểm quản trị, không đăng nhập nghiệp vụ, được giữ cờ.
- D127: Production chỉ Caddy đặt HSTS max-age=31536000; helmet tắt HSTS ở production. Không includeSubDomains khi chưa xác minh toàn bộ tên miền con. Nginx chuyển Host cố định examai-api, không dùng Host client để dựng URL.
- D128: Giữ pnpm 10.17.1; minimumReleaseAge=1440 có từ 10.16. trustPolicy (10.21) và blockExoticSubdeps (10.26) chưa hỗ trợ nên không khai báo tùy chọn giả hiệu lực. Nguồn: https://github.com/pnpm/pnpm.io/blob/main/versioned_docs/version-10.x/settings.md. Đây là finding Semgrep chấp nhận theo giới hạn phiên bản, không bỏ kiểm chung.
- D129: Vitest 4.1.12 và Playwright 1.55.1 ghim chính xác; override minimatch@9.0.9→11.0.1 và uuid@8.3.2→11.1.1 để vá chuỗi dev/ExcelJS. Chạy audit cả dev và toàn bộ cổng. Nguồn advisory chính chủ: https://github.com/vitest-dev/vitest/security/advisories/GHSA-5xrq-8626-4rwp và https://github.com/advisories/GHSA-7mvr-c777-76hp.
- D130: Người dùng chọn Gemini API cho AI production (2026-11-26), chấp nhận gửi học liệu tới Google. Dùng endpoint OpenAI của Gemini (`https://generativelanguage.googleapis.com/v1beta/openai`), không thêm SDK. Worker chỉ gửi `chat_template_kwargs` cho máy cục bộ; `reasoning_effort` cấu hình qua AI_REASONING_EFFORT (mặc định none, `omit` để bỏ). 429/503 thử lại theo Retry-After hoặc lùi dần (AI_RATE_LIMIT_RETRIES, mặc định 3), chạy tuần tự (AI_SLOT_CONCURRENCY=1). Production từ chối AI ngoài nếu không HTTPS hoặc thiếu khóa. Mặc định trong .env.production.example vẫn disabled cho tới khi điền khóa. Gói free của Gemini cho phép Google dùng nội dung để cải tiến sản phẩm; nếu học liệu không được phép, bật billing.
- D131: Đưa repo lên GitHub private (2026-11-26) bằng một commit sạch; lịch sử cũ chỉ giữ ở máy (nhánh `history-local`). Người dùng duyệt bỏ 99 file .md quá trình làm việc (giao việc/nhật ký Codex, báo cáo đợt đã xong, STATUS.md) và `docs/design-refs/` (bên thứ ba, không phân phối lại) qua .gitignore. Học liệu `data/` không lên repo, trừ fixture 5 câu `data/derived/eval/20261113-user-trial/candidates.json` cho test golden; test cần ngân hàng câu hỏi tự bỏ qua khi thiếu file.
- D132: Deploy đầu tiên lên Oracle Cloud Always Free (ARM, Singapore), tên miền .id.vn, bắt đầu với dữ liệu trống, Gemini gói free bật ngay (2026-11-26). Workflow Deploy build ảnh amd64+arm64 qua QEMU. Staging online chỉ chạy khi biến repo STAGING_ENABLED=true vì một máy không chạy được hai Caddy trên 80/443; production chạy khi staging đạt hoặc bị bỏ qua. Lần đầu bootstrap build trên server theo docs/DEPLOY_ORACLE_STEP_BY_STEP.md; mã nguồn chép bằng git archive nên server không cần quyền GitHub.
- D130: Docker bị sandbox chặn; giữ bằng chứng Claude vòng 1, kết quả vòng 2 dùng thư mục output riêng. Scanner UTF-8 tách stderr, image ghim phiên bản; ZAP dùng network namespace Caddy + socat loopback, API scan schema đã bỏ auth mutation. Chỉ xác nhận ĐẠT khi thật sự chạy, các runtime đã đổi ghi CẦN CLAUDE CHẠY LẠI.
- D131: Netdata v2.13.0 mount socket Docker ro để nhận tên container. ro không giới hạn quyền gọi API Docker (có thể tương đương root host); chỉ dùng host tin cậy, loopback/SSH tunnel, không cloud/Internet. Cảnh báo ngoài host và deploy SSH/rollback thật CHỜ HẠ TẦNG.

## Hoàn tất bảo mật 2026-11-26

- D118: Thêm migration mới `mustChangePassword=false` mặc định. Bootstrap, admin tạo/reset/import tài khoản bật cờ; mọi API riêng tư bị guard chặn trừ me/logout/change-password. Cho phép ADMIN tự đổi mật khẩu tại endpoint chung; đổi thành công gỡ cờ và revoke mọi phiên. Demo mặc định false; không sửa migration cũ.
- D119: Theo T05 của brief mới, tác giả không tự duyệt câu dù có canReviewQuestions, gồm duyệt đơn/hàng loạt. Đây là thay đổi quyền có chủ đích thay cho hành vi cũ; test phiên bản dùng tác giả/người duyệt riêng. Không tự duyệt/normalize dữ liệu tham chiếu. Kỳ thi/câu riêng của người khác vẫn trả 404 chống dò tồn tại; không phân công môn trả 403. Câu ngoài snapshot của chính bài làm trả 400.
- D120: Production chuyển pdf-parse 1.1.1 sang unpdf 2.2.2, isEvalSupported=false, giới hạn ảnh 16 MP, giữ worker timeout/heap. Giữ pdf-parse chỉ dev làm baseline so sánh tiếng Việt/bảng/trang rỗng/hỏng. PDF.js mới có item trắng phủ khoảng cột, cần đổi thành tab khi cells=true; giữ số trang rỗng giúp citation đúng vị trí. Vá Effect chính xác 3.22.1 qua override vì advisory High mới.
- D121: T01 chờ lần rời tab đã được DB ghi và badge cập nhật; đồng hồ giả không đồng nghĩa I/O hoàn tất. Không retry/nới assertion. E2E hỗ trợ server test quản lý riêng qua E2E_EXTERNAL_SERVERS=true để tránh teardown Windows bị sandbox chặn. Giới hạn 2 file unit API song song vì parser có worker riêng; test XLSX đọc đúng và vượt dòng tách thành 2 ca độc lập, giữ nguyên assertion/timeout.
- D122: AI disabled là chế độ thật, không mock: API config + 409, worker fail AI_DISABLED cả job mock tồn đọng; việc chấm không phụ thuộc AI. Metrics chỉ ADMIN, số tổng hợp không ID/nội dung; login counter chỉ trong process và reset sau restart, worker heartbeat kiểm từ container chứ không giả API đọc được file worker.
- D123: Staging tách project/volume/cổng loopback, env ngẫu nhiên ngoài repo và cleanup đúng project. Deploy dùng SHA đã qua CI/Security cùng commit, GHCR/SSH, host key đã xác minh, backup trước migration, smoke và rollback image; DB không rollback tự động. Required reviewers cần cấu hình thật trên GitHub Environment, YAML không tự tạo bảo vệ này. Chưa chạy deploy/push/tạo secret.
- D124: Docker named pipe bị sandbox chặn: quét, staging, QA runner, restic/PITR, monitoring runtime và actionlint chưa nghiệm thu. Chỉ ghi ĐẠT cho phần có kết quả thực; checklist kèm lệnh chạy lại. Không dùng điểm QA100 cũ thay cho lượt mới, không công bố sẵn sàng go-live. Không tác động stack dev/DB thật hoặc dữ liệu tham chiếu.

## 2026-11-26 — Sửa kiểm thử sau thay đổi giao diện (D116)

- Giữ giới hạn hiện hành của `SelectionDto.weight` (0.0001–1000), không nới DTO để nhận fixture 1998. D99–D107 không yêu cầu trọng số tuyệt đối 1998; công thức điểm theo tỷ lệ không đổi. R01 dùng `[0.5, 0.5, 999]`, bằng một nửa bộ cũ `[1, 1, 1998]`: `10 × 0.5 / 1000 = 0.005`, vẫn buộc half-up thành `0.01`. Test DTO xác minh fixture cũ chỉ vi phạm `max`; không đổi mã chấm điểm.
- Assertion UI theo D113/D115 và thẻ tiến độ hiện hành: kiểm thông báo tiếng Việt theo dòng, số dòng trong `.qi-metrics`, số thí sinh đã nộp trong chú giải. Giữ kiểm tra mã lỗi API, preview chưa ghi DB, dedupe/PENDING, điểm và quyền công bố.
- Bộ dò lỗi mã hóa chỉ nhận `Ã` khi theo sau là ký tự của byte tiếp nối UTF-8 bị giải mã sai, thay cho `Ã.` vốn bắt cả chữ Việt hợp lệ “MÃ”, “ĐÃ”. Có mẫu dương/âm để giữ khả năng phát hiện lỗi.
- O03 xác định lỗi sản phẩm riêng: container watermark xoay vượt biên phòng thi 28 px tại 768 px. Chuyển phép xoay sang từng span, giữ container clip không xoay; không che tràn ngang toàn trang hoặc cắt nội dung/focus của khung câu hỏi.
- Helper đăng nhập E2E chờ URL trang mặc định trước khi trả về, vì `Shell` render trước effect `Navigate`. Không thêm retry hoặc thời gian chờ cố định. Guard integration thông báo chỉ nhận tên DB kết thúc `_test`, thống nhất CI và các bộ integration khác.

## 2026-11-18 — Wizard kỳ thi theo lớp (Claude)

- D96 (theo yêu cầu người dùng): Kỳ thi `CLASS_BASED` giao cho đúng một lớp học phần. Server từ chối khi lưu phạm vi và khi công bố nếu có hơn một lớp. Kỳ thi tập trung không đổi.
- D97 (theo yêu cầu người dùng): Wizard đổi thứ tự thành Thông tin → Lớp dự thi → Thiết lập đề → Kiểm tra; bước Thiết lập đề tự động hiển thị xem trước đề (kèm đáp án đúng) sau khi chọn tự động.
- D98 (theo yêu cầu người dùng): Người tạo được xóa kỳ thi nháp của mình qua `DELETE /exams/:id/draft`, chỉ cần xác nhận một bước (không nhập lý do/tên) vì nháp chưa có thí sinh hay bài làm. Endpoint từ chối nếu kỳ thi đã công bố hoặc đã có dữ liệu dự thi.

## 2026-11-18 — Danh mục học kỳ cố định (Claude)

- D93 (theo lựa chọn của người dùng): Học kỳ là danh mục cố định gồm HK1, HK2, học kỳ hè cho các năm học 2026-2027 → 2036-2037 (33 học kỳ), mã `HK1-/HK2-/HE-YYYY-YYYY`. Lịch mỗi năm học Y-(Y+1): HK1 01/09/Y–15/01/(Y+1), HK2 16/01–31/05/(Y+1), hè 01/06–31/08/(Y+1); liên tục, không chồng lấn. Nguồn duy nhất `prisma/fixed-semesters.ts`, dùng cho seed và `scripts/semesters-fixed.ts`.
- D94: Học kỳ cũ không xóa thẳng vì còn lớp/kỳ thi: script chuyển lớp học phần (cập nhật cả `term`) và kỳ thi sang học kỳ cố định chứa ngày mở kỳ thi sớm nhất (không có kỳ thi: ngày bắt đầu đã xác nhận; lịch placeholder: ngày chạy), rồi xóa học kỳ cũ trong một giao dịch, ghi một audit "Thay danh mục học kỳ cố định". Bài làm, điểm, đăng ký, danh sách thí sinh không đổi.
- D95: Trang Học kỳ không còn nút tạo/xóa; mã và năm học chỉ đọc, chỉ sửa tên và ngày. API `POST`/`DELETE /semesters` ban đầu vẫn giữ cho script và test fixture (người dùng chọn khóa ở giao diện); phần API được thay thế bởi D96.
- D96 (QA100, 18/11/2026): Theo yêu cầu mới tường minh D04, API `POST`/`DELETE /semesters` trả 403 kể cả Admin. Giữ kiểm tra auth/role/CSRF và chức năng PATCH hiện hành; danh mục được khởi tạo qua seed/script bảo trì. Test academic lấy học kỳ cố định thay vì tạo qua API. Không đổi quyền thi, snapshot, điểm hay đăng ký học.

## 2026-11-18 — Sắp xếp lại các tab Admin theo nguyên tắc "một nơi được sửa" (Claude)

- D88: Mỗi loại dữ liệu chỉ có một tab được sửa: hồ sơ SV (mã SV, lớp hành chính) và phân công môn ở **Tài khoản**; đăng ký học chỉ ở **Lớp học phần**; học kỳ, môn/chủ đề, lớp hành chính ở tab cùng tên. Tab khác chỉ hiển thị kèm link. Bỏ hộp "Quản lý lớp học phần" ở Tài khoản (`PUT /users/:id/classes` giữ lại, đánh dấu deprecated), bỏ bảng hồ sơ SV ở Lớp hành chính, bỏ nút "Tạo lớp học phần" trên từng dòng học kỳ.
- D89: Gộp "Giám sát thi" vào Kỳ thi thành chế độ xem "Đang diễn ra" (`/admin/exams?view=live`), có thao tác vận hành trên từng thẻ và tự làm mới 30 giây khi tab hiển thị. `/admin/live-exams` và `/admin/academics` chuyển hướng; `AcademicProfiles`, `AcademicCatalogEditor` và nhánh `AdminAcademics` bị xóa, thay bằng `AdminCatalogPages.tsx` (ba trang độc lập, mỗi trang chỉ tải dữ liệu cần dùng).
- D90: Kỳ thi `PUBLISHED` đang `admissionPaused` không tính là "đang diễn ra" ở Tổng quan; hiển thị riêng "tạm dừng". Chỉ số lỗi AI/tài liệu chỉ đếm 7 ngày gần nhất (job theo `updatedAt`, tài liệu theo `createdAt` vì bảng tài liệu không có `updatedAt`).
- D91: `/admin/exam-management` và `/audit` phân trang, lọc phía server. Trạng thái lọc kỳ thi dùng trạng thái hiển thị (`PAUSED`, và `CLOSED` gồm kỳ `PUBLISHED` đã quá giờ đóng). Nhật ký lọc theo ngày giờ Việt Nam, tìm cả theo tên kỳ thi và hiển thị `diff`. Chủ đề môn học xóa được trực tiếp vì `SubjectTopic` độc lập với câu hỏi/đề thi.
- D92: Báo cáo Admin chỉ tự chọn kỳ thi mới nhất ở lần tải đầu; đổi bộ lọc mà kỳ đang chọn không còn khớp thì để trống thay vì nhảy sang kỳ khác.

## 2026-11-18 — Cảnh báo học trùng môn khi xếp lớp (Claude)

- D87: Sinh viên học từ hai lớp học phần trở lên của cùng môn trong cùng học kỳ là **cảnh báo cần Admin xác nhận**, không phải lỗi cứng. API trả 409 `SUBJECT_ENROLLMENT_CONFLICT` kèm `details.conflicts`, gửi lại với `confirmConflicts: true` để lưu; kiểm tra ở service trong transaction Serializable, không thêm ràng buộc DB. Lý do: sinh viên không tự đăng ký, Admin xếp lớp nên kiểm tra nhằm bắt lỗi nhập liệu (sót tên khi dán danh sách, quên rút lớp cũ) mà vẫn để ngoại lệ hiếm như học ghép; audit ghi cặp lớp đã xác nhận.

## 2026-11-18 — Sửa trang chi tiết kỳ thi (Codex)

- D86: Tách `ExamLifecycleActions` cho một kỳ thi khỏi `ExamManagementTable`. Thanh chi tiết dùng lại `eligible`, trạng thái và `ActionDialog`, giữ nguyên lý do/xác nhận xóa; chỉ tải lại hoặc điều hướng khi thao tác thành công. Bảng quản lý nhiều kỳ thi giữ nguyên hành vi. Số câu ở tóm tắt ưu tiên `exam.questions.length` (kể cả snapshot rỗng), chỉ fallback `selections` khi không có snapshot; các số lớp, thời lượng, lượt tiếp tục dùng cấu hình kỳ thi đã lưu.

## 2026-11-18 — Giao diện kỳ thi thu gọn và báo cáo theo lớp học phần (Codex + Claude)

- D82: Trang kỳ thi đã công bố đặt "Đề thi đã chốt" và "Danh sách thí sinh dự thi" trong hộp thu gọn (`CollapsibleSection`), mặc định đóng; nội dung chỉ mount khi mở nên `ExamRoster` chỉ gọi API khi mở lần đầu.
- D83: Báo cáo của giảng viên (`LecturerReports`) đi theo lớp học phần → kỳ thi → chi tiết. Kỳ thi thuộc lớp xác định bằng `exam.scopes[].sectionId`; nhóm Đang/Sắp/Đã diễn ra theo `getExamDisplayStatus`; bỏ bản nháp. Trang admin giữ select + bộ lọc cũ, dùng chung `ExamReportDetail`.
- D84: Xuất CSV làm ở trình duyệt (gọi `/exams/:id/attempts` từng trang 100), có BOM UTF-8 và chặn CSV injection. File gồm toàn bộ bài làm của kỳ thi, chưa lọc theo lớp vì API bài làm chưa trả lớp học phần. Không đổi backend.
- D85: Kiểm chứng giao diện báo cáo được gắn vào E2E vòng đời bằng helper `tests/e2e/exam-reports-checks.ts`, dùng fixture tổng hợp trên DB `_test` và API thật, để có thể chạy lại cùng kiểm tra CSV/URL/theme. Khi `PageIntro` chuyển sang cột ở mobile, select dùng `flex-basis: auto`: giá trị 26rem dành cho chiều rộng desktop không được trở thành chiều cao mobile. Không đổi hành vi bộ lọc admin.

## 2026-11-17 — Gợi ý tương tự và tốc độ AI (Codex)

- D74: Module similarity thuần nằm ở API và một bản giống hệt ở worker, có test so nội dung file. Giữ Docker build/rootDir độc lập, không thêm gói runtime hay đổi pipeline deploy. Chỉ mục xây một lần/job, TF-IDF unigram+bigram (60%) và char 3-gram Jaccard (40%), không bỏ dấu tiếng Việt.
- D75: Endpoint tương tự giữ nguyên visibility ngân hàng bên cạnh ensureSubjectAccess: không lộ bản nháp riêng; reviewer thấy PENDING cùng môn. SubjectQuestionBank của admin chỉ là metadata nên không thêm panel đáp án ở đó. Cảnh báo worker là ảnh chụp; panel và xác nhận accept dùng kết quả live. Không đổi quy tắc duyệt hay điểm.
- D76: Embedding chỉ rerank top-30 lexical, điểm trung bình lexical/cosine. Không cấu hình/timeout/JSON hỏng/redirect thì lexical; timeout 5 giây, không log tài liệu. Mặc định ngưỡng hiển thị 0.65, override hợp lệ 0..1.
- D77: Batched mặc định 3 calls/câu; separate 5 calls nhưng ba kiểm phương án chạy đồng thời. Thiếu/sai schema kiểm phương án là lỗi cần sửa (không âm thầm coi là sai). Prompt gộp dùng chung prompt_spec.json; bộ đo Python cũ giữ separate để không đổi baseline. Chưa đánh giá chất lượng prompt gộp trên model thật.
- D78: Pool slot 1..4 dừng và drain trước trả job; giữ chỗ đồng bộ trước await, giải phóng retry. Fencing/unique slot/increment token trong DB giữ nguyên. stats.modelCalls của lượt xử lý hiện tại, gồm retry schema khi provider báo; không coi stats qua resume là tổng vòng đời. Giữ maxTokens=1024 khi sinh do chưa có bằng chứng giảm an toàn.
- D79 (thay phần ngưỡng/điểm của D76): Hiệu chỉnh trên ngân hàng 1.278 câu (`scripts/similarity-eval.ts`, 60 câu do model viết lại cùng ý + 150 câu đối chứng; số liệu ở `data/derived/eval/20261117-similarity/`). Lexical xếp đúng câu gốc lên đầu 55/60 nhưng điểm thấp: ngưỡng 0,65 cũ chỉ bắt 5/60, nên hạ ngưỡng hiển thị xuống **0,45** (37/60), gần trùng từ **0,80**. Embedding `qwen3-embedding:0.6b`: dùng **cosine thuần** (không trung bình với lexical), hiển thị từ **0,80** (56/60), gần trùng từ **0,90** hoặc khi lexical ≥ 0,80. Ứng viên cho embedding là top-30 lexical **không sàn điểm** (trước đây sàn 0,5 làm embedding không bao giờ thấy câu viết lại; câu gốc nằm trong top-30 ở 60/60 ca, embedding cứu thêm 20 câu lexical bỏ sót). Xem tay các cặp đối chứng có cosine ≥ 0,86: hầu hết là cùng điểm kiến thức có sẵn trong ngân hàng, nên số "báo nhầm" thô là cận trên. Độ trễ API khi bật embedding ~0,8 s (lần đầu nạp model ~2,7 s).
- D80 (thay D77): Mặc định `AI_DISTRACTOR_CHECK=separate` — tuần tự, còn lượt thì dừng ở phương án sai đầu tiên bị khẳng định, lượt cuối kiểm đủ để liệt kê. Đo `scripts/ai-distractor-eval.ts` trên 50 câu có nhãn (qwen3:4b-instruct): separate bắt 6/12, báo nhầm 1/38, 3,6 s/câu; batched bắt 6/12 nhưng **báo nhầm 12/38**, 2,9 s/câu — khớp D38/D47 (cách gộp đã bị loại). Đầu-cuối 15 câu: batched chỉ nhanh hơn 3% (7,3 so với 7,5 s/câu) vì 58% thời gian là lần sinh. `batched` và `parallel` giữ làm tùy chọn thử nghiệm.
- D81: Tăng tốc thật nằm ở xử lý song song phía Ollama: `OLLAMA_NUM_PARALLEL=2` + `AI_SLOT_CONCURRENCY=2` cho **4,3 s/câu so với 7,6** (12 câu, 12/12 hợp lệ, VRAM 3,8/6 GB trên RTX 4050); mức 3 cho 4,2 s/câu nên khuyến nghị 2. Khi Ollama chỉ chạy 1 yêu cầu (mặc định máy này), concurrency 2 chậm hơn một chút (7,9 s/câu) nên mặc định giữ 1. Số liệu ở `data/derived/eval/20261117-speed/`.

## 2026-11-14 — Sửa sau kiểm toán độc lập (`docs/audit/20261114/`)

- D64: Hạn nộp so bằng `clock_timestamp()` sau khi đã khóa dòng `Attempt`, không dùng `NOW()` (giờ mở giao dịch).
  Lượt lưu quá hạn chốt bài rồi commit, sau đó mới trả 409 — ném lỗi trong callback giao dịch từng rollback cả việc chốt bài.
- D65: Duyệt câu (đơn và hàng loạt) khóa dòng `Question`, kiểm chất lượng và chuyển `APPROVED` trong một giao dịch; `update`
  đọc lại trạng thái sau khi khóa. Client gửi `version` đang xem; lệch thì 409/bỏ qua. `version` để tùy chọn cho client cũ:
  không gửi thì chỉ được bảo vệ khỏi đua trong lúc duyệt, chưa bảo vệ khỏi duyệt bản chưa đọc.
- D66: `correct_answer` import chỉ nhận số hoặc chuỗi số không rỗng; `Number('')` = 0 từng biến ô trống thành đáp án A.
- D67: Sự kiện bài làm đếm và ghi dưới `pg_advisory_xact_lock(hashtext('events:<attempt>'))`, không dùng khóa dòng `Attempt`
  để không tranh chấp với lưu đáp án. Gửi lại sự kiện đã có vẫn được nhận khi đã đầy; `metadata` tối đa 2 KB.
- D68: ID sai định dạng (Prisma P2023, SQLSTATE 22P02) trả 400 ở bộ lọc lỗi chung thay vì thêm `ParseUUIDPipe` từng route.
- D69: `packages/contracts` chỉ chứa khai báo kiểu (`src/index.d.ts`), import bằng `import type`, không cần build trước
  typecheck (CI typecheck trước build). Dùng cho người dùng phiên, health, thân lỗi API và loại/lịch kỳ thi.
- D70: `App.tsx` tách theo tính năng (`api.ts`, `types.ts`, `format.ts`, `ui.tsx`, `Shell.tsx`, `pages/…`) bằng cách chuyển
  nguyên văn từng khai báo cấp cao; đã đối chiếu 96/96 khai báo còn nguyên. Token CSRF đổi qua `setCsrfToken` vì
  biến module không gán được từ module khác.
- D71: Effect cần gọi hàm/đọc giá trị mới nhất nhưng chỉ chạy lại theo một số phụ thuộc dùng `useLatest` (`hooks.ts`)
  thay vì bỏ phụ thuộc. Giữ đúng thời điểm chạy cũ; `setError` (setter `useState` ổn định) được thêm thẳng vào phụ thuộc.
- D72: Image API/worker chỉ chứa `pnpm deploy --prod` + `dist`; Prisma CLI là dependency của API vì `migrate deploy` chạy
  lúc khởi động. Worker mang thêm `ml/examai_ml/prompt_spec.json` (luật dùng chung với Python). Chạy bằng user `node`.
- D73: Bản vá dependency gián tiếp ghim bằng `overrides` trong `pnpm-workspace.yaml` (body-parser, qs, source-map-js,
  deepmerge-ts 8 — chỉ dùng trong CLI cấu hình của Prisma). `node_modules` cài lại bằng pnpm 10.17.1 theo `packageManager`.

## 2026-11-13 — Codex handoff

- D61: Ngoại lệ hẹp cho nhánh (a) `copy_corruption`: danh từ lặp sau dấu hai chấm trong phép liệt kê
  có số lượng (`hai pha: pha ...`), khi cặp số lượng–danh từ có trong nguồn. Giữ phát hiện `Truy: truy`,
  phần từ bị cắt và các nhánh (b/c/d). PDF thật xác nhận chỉ lời giải bị báo nhầm, không phải ngoặc hay gạch nối.
- D62: `truncated_option` yêu cầu phương án ít nhất 4 từ, là tiền tố theo ranh giới từ của ít nhất hai
  đoạn khác (thân câu/phương án), mỗi đoạn dài ít nhất gấp đôi. Luật chỉ cần một đoạn báo nhầm câu
  `ea4aa2e449107a24`, nên không dùng. Luật hai đoạn đo 0 cờ trên 1.084 bản ghi nguồn có context bằng TS;
  Python có test tương ứng nhưng chưa xác minh trong sandbox. Đây là cảnh báo cấu trúc, không chứng minh đúng kiến thức.
- D63: Nhập độ khó chỉ dùng `reviewer_decision` tường minh; khóa và kiểm tra `PENDING`/`UNKNOWN`
  trong một transaction toàn lô, thứ tự khóa theo UUID. Tăng version/updatedAt như chỉnh nhãn câu hỏi;
  giữ nguyên trạng thái, nội dung và snapshot. ID trùng từ chối cả file để không tự chọn quyết định xung đột.
  `--apply` bắt buộc `--backup-confirmed`; dry-run là mặc định. Không chạy apply trên DB thật trong handoff.

| ID  | Quyết định                                                | Lý do                                                                                                                      |
| --- | --------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| D01 | 4 phương án, 1 đáp án đúng                                | Khớp dữ liệu đầu vào                                                                                                       |
| D02 | 1 lượt thi, cùng tập câu cho lớp                          | Dễ kiểm soát công bằng và chấm điểm                                                                                        |
| D03 | Snapshot khi publish                                      | Bảo toàn bài thi/điểm lịch sử                                                                                              |
| D04 | NestJS/React/PostgreSQL/Prisma                            | Stack TypeScript thống nhất để bắt đầu                                                                                     |
| D05 | HTTP autosave, worker PostgreSQL                          | Chưa cần Redis/WebSocket cho v1                                                                                            |
| D06 | AI adapter + RAG, không bắt buộc fine-tune                | Tách vòng đời AI khỏi nghiệp vụ thi                                                                                        |
| D07 | Input PENDING, không auto-approve                         | Dữ liệu chưa kiểm duyệt nội dung                                                                                           |
| D08 | Công bố sau khi kỳ thi đóng                               | Hạn chế lộ đáp án khi lớp còn thi                                                                                          |
| D09 | Không đóng sớm/chỉnh điểm thủ công trong v1               | Tránh thêm quy tắc ảnh hưởng bài đang thi                                                                                  |
| D10 | Bỏ thực thể chủ đề; phân loại và tạo đề theo môn + độ khó | Giảm một lớp cấu hình khó hiểu và tập trung chất lượng ma trận vào ba mức Dễ/Trung bình/Khó                                |
| D11 | Admin phân môn; câu APPROVED dùng chung trong phạm vi môn | Giảng viên chỉ tiếp cận học liệu đúng chuyên môn được giao, đồng thời tránh nhân bản ngân hàng câu hỏi giữa các giảng viên |
| D12 | Quyền duyệt câu hỏi do admin cấp riêng                    | Tách quyền đóng góp khỏi quyền kiểm duyệt; người duyệt vẫn chỉ xử lý câu thuộc môn được phân công                          |
| D13 | Hai chế độ lịch thi đồng bộ và bất đồng bộ                | Hỗ trợ cửa sổ làm bài nhiều ngày nhưng vẫn bảo đảm mỗi sinh viên có đủ thời lượng và hạn nộp do server thực thi            |
| D14 | Kỳ thi đồng bộ được gọi là tập trung và chỉ Admin tạo     | Phân tách kỳ thi tổ chức tập trung khỏi bài bất đồng bộ; Admin và giảng viên đều có thể tạo kỳ thi bất đồng bộ             |

Agent thêm quyết định có ảnh hưởng kiến trúc, không âm thầm thay các quy tắc nghiệp vụ.

## 2026-09-24 — Kiểm tra chất lượng câu hỏi

- Lỗi cấu trúc chắc chắn (thiếu nội dung, sai số phương án, phương án rỗng/trùng, sai số đáp án đúng, chưa phân loại độ khó) chặn duyệt và công bố đề mới.
- Dấu vết lỗi import văn bản như `Câu n:` trong phương án, thiếu hình tham chiếu, thân câu ngắn hoặc chứa nhãn A/B/C là cảnh báo cần người duyệt đọc bản gốc; không tự suy ra đáp án. Duyệt hàng loạt bỏ qua câu có cảnh báo để buộc duyệt từng câu. Không triển khai xử lý OCR hoặc AI theo phạm vi mới của người dùng.
- Câu gần trùng trong cùng đề xác định bằng Jaccard trên tập từ đã chuẩn hóa, ngưỡng 0,85; chặn công bố để người tạo thay câu. Snapshot của đề đã công bố không bị sửa.

## 2026-09-24 — Phạm vi báo cáo Admin

- Admin được đọc báo cáo của mọi kỳ thi trong hệ thống, kể cả kỳ thi theo lớp do giảng viên tạo. Giảng viên chỉ được đọc kỳ thi mình tổ chức. Quyền công bố kết quả tiếp tục thuộc người tạo kỳ thi; quyền đọc toàn hệ thống của Admin không tự cấp quyền công bố.
- Danh sách kỳ thi cho báo cáo Admin dùng endpoint riêng có RBAC ADMIN và bộ lọc, không nới endpoint `/exams` của người tạo.

## 2026-09-24 — Ngưỡng phân tích câu hỏi

- Cần ít nhất 10 câu trả lời có chọn phương án cho mỗi câu để gắn `STABLE` hoặc `NEEDS_REVIEW`. Lượt bỏ qua không tính là câu trả lời hợp lệ; vẫn ghi số lượt gặp câu. Tỷ lệ đúng và độ khó thực nghiệm chỉ hiển thị khi đủ mẫu.
- Thời gian 0–1 giây là dữ liệu quan sát, không tự kết luận gian lận.

# 2026-09-23 - Căn chỉnh Admin theo bộ UI reference

- Giao diện sáng là mặc định khi chưa có lựa chọn theme lưu trước đó; lựa chọn sáng/tối người dùng đã lưu vẫn được tôn trọng.
- Điều hướng Admin tách Học kỳ, Môn học, Lớp hành chính và Lớp học phần thành trang con, nhưng vẫn giữ URL `/admin/academics` tương thích cho trang tổng hợp cũ.
- Trang tổng quan bỏ donut lớn, giữ dữ liệu hoạt động và phân vai trò từ API; kỳ thi sắp diễn ra đặt trước biểu đồ. Không tạo tác vụ hay dữ liệu mẫu để lấp trạng thái rỗng.
- Trang tài khoản dùng master-detail; phần hồ sơ chỉ hiển thị các trường API/schema hiện có, tách rõ lớp hành chính và lớp học phần. Không thêm thuộc tính chỉ xuất hiện trong ảnh tham chiếu.
- Ảnh PNG là hướng dẫn bố cục, không được dùng làm nền UI. Những modal/trạng thái nghiệp vụ chỉ được thể hiện khi luồng backend hiện có hỗ trợ.

# 2026-09-19 - Kỳ thi bất đồng bộ

- Kỳ thi tập trung (`SYNCHRONOUS`) giữ một deadline chung là thời điểm đóng; sinh viên bắt đầu muộn không được bù giờ.
- Kỳ thi bất đồng bộ cho sinh viên tự chọn thời điểm bắt đầu trong cửa sổ được giao và tạo deadline riêng bằng thời điểm bắt đầu cộng thời lượng.
- Hệ thống đóng quyền bắt đầu mới tại `closes_at - duration_seconds`, thay vì cắt ngắn bài của sinh viên bắt đầu sát hạn.
- Chế độ và lịch bị khóa sau khi công bố như các cấu hình đề thi khác.
- Kỳ thi bất đồng bộ dùng hai mốc tuyệt đối “Thời gian mở kỳ thi” và “Thời gian đóng kỳ thi”; không dùng trường số ngày hay khái niệm “khoảng thời gian hoàn thành”.
- Người tạo cấu hình số lượt làm của kỳ thi bất đồng bộ bằng một số nguyên dương, không đặt trần nghiệp vụ; mỗi lượt được lưu riêng bằng `attempt_number`. Kỳ thi tập trung luôn có một lượt.

# 2026-09-17 - Kiến trúc giao diện demo

## 2026-09-24 — Xem trước trước khi công bố

- Giữ enum vòng đời và cấu trúc đề hiện có. Mã xem trước SHA-256 tính từ thông tin kỳ thi, rule, câu hỏi và phương án, phạm vi lớp và danh sách ghi danh đủ điều kiện; publish tính lại bên trong giao dịch khóa kỳ thi rồi từ chối mã cũ. Mã là bằng chứng người tổ chức đã xem đúng cấu hình, không nhận candidate ID từ trình duyệt.
- Kỳ thi tập trung tính phạm vi từ toàn bộ lớp đúng môn/học kỳ như quy tắc cũ; UI chỉ gọi xác nhận phạm vi, không thêm quyền chọn lớp tùy ý. Lớp hành chính không tham gia quyền dự thi.
- Chọn câu tự động mặc định một dòng gợi ý Dễ; gợi ý được ghi rõ chưa lưu. Dòng Trung bình/Khó được thêm khi cần, tránh mặc định yêu cầu câu không tồn tại. Điểm bài = tổng trọng số câu đúng / tổng trọng số đề × 10, làm tròn 2 chữ số theo backend.

- Giữ React Router và CSS token hiện có thay vì thay toàn bộ stack trong lúc backend đã ổn định.
- Dùng `lucide-react` làm một họ icon duy nhất theo brief giao diện.
- Ngân hàng chỉ render tối đa 80 câu trong một lượt để tránh khóa trình duyệt với bộ dữ liệu hơn 1.200 câu; thao tác phê duyệt hàng loạt vẫn áp dụng cho toàn bộ câu `PENDING` đã tải.
- Phòng thi lấy đồng hồ từ `server_time` và `deadline_at`, chỉ báo đã lưu sau phản hồi backend, đồng thời dùng hộp thoại xác nhận riêng trước khi nộp.

# 2026-09-19 - Độ khó thay cho chủ đề

- Câu hỏi vẫn thuộc môn học nhưng không còn liên kết chủ đề.
- Câu import chưa có độ khó hợp lệ được giữ ở `UNKNOWN` để giảng viên sửa, nhưng không thể phê duyệt khi còn trạng thái này.
- Ma trận đề có tối đa một dòng cho mỗi mức Dễ/Trung bình/Khó; chọn tự động chỉ lấy câu đã duyệt của đúng môn và đúng độ khó.
- Migration xóa các rule của đề nháp hiện có để tránh âm thầm gộp các rule theo chủ đề có trọng số khác nhau. Snapshot đề đã công bố chỉ bỏ nhãn chủ đề, không đổi nội dung hay điểm.

# 2026-09-19 - Phân công môn và ngân hàng dùng chung

- Admin là vai trò duy nhất tạo danh mục môn và gán một hoặc nhiều môn cho giảng viên.
- Giảng viên chỉ được tạo/import câu hỏi, tạo lớp, tạo đề và sinh câu AI cho môn đang được phân công; API kiểm tra quyền ở server cho mọi thao tác ghi.
- Trong môn được phân công, giảng viên nhìn thấy câu `APPROVED` của mọi giảng viên và có thể đưa các câu này vào đề. Bản nháp/câu chờ duyệt chỉ chủ sở hữu nhìn thấy.
- Chỉ chủ sở hữu được sửa, gửi duyệt hoặc lưu trữ câu hỏi. Câu chia sẻ hiển thị tác giả để làm rõ nguồn và tránh ghi đè nội dung của đồng nghiệp.
- Khi nâng cấp dữ liệu cũ, migration tự gán các môn đã có bằng chứng qua lớp, câu hỏi hoặc kỳ thi để không làm mất quyền đang sử dụng.

# 2026-09-19 - Phân quyền kiểm duyệt câu hỏi

- Mỗi giảng viên có cờ quyền `canReviewQuestions` do admin bật/tắt trong màn hình sửa tài khoản.
- Giảng viên không có quyền duyệt vẫn tạo, sửa và gửi câu của mình để duyệt nhưng không thể tự phê duyệt.
- Giảng viên có quyền duyệt thấy các câu `PENDING` của đồng nghiệp trong môn được phân công, có thể phê duyệt hoặc từ chối kèm lý do; không được sửa nội dung câu của người khác.
- API kiểm tra đồng thời quyền duyệt và phân công môn, không dựa vào việc ẩn/hiện nút trên giao diện.

# 2026-09-24 - Quản lý môn trong học kỳ

- Quan hệ môn và học kỳ được thể hiện bằng lớp học phần hiện có. Trang Học kỳ hiển thị các môn theo lớp và mở biểu mẫu tạo lớp với học kỳ đã chọn. Học kỳ legacy chưa xác nhận có nút xác nhận lịch. Tab Lớp học phần ở trang Môn học được giữ lại; bỏ mục menu riêng bị trùng và chuyển URL cũ về Môn học.

# 2026-11-12 - AI sinh câu hỏi với model cục bộ

| ID | Quyết định | Lý do |
| --- | --- | --- |
| D15 | Provider thật là một adapter tương thích OpenAI (`AI_PROVIDER=openai_compatible`; chấp nhận cả `ollama`, `openai`) | Một adapter dùng được Ollama, llama.cpp, vLLM; cùng endpoint với bộ đo Python |
| D16 | `AI_BASE_URL` chỉ được trỏ tới máy cục bộ: `localhost`, `127.0.0.0/8`, `::1`, `host.docker.internal`, tên service `ollama`/`llm`, cộng danh sách `AI_LOCAL_HOSTS`. Địa chỉ khác bị từ chối (`REMOTE_ENDPOINT_NOT_ALLOWED`) trừ khi `AI_ALLOW_REMOTE=true` | AGENTS.md: không gửi học liệu ra ngoài khi chưa xác nhận quyền. Bật cờ là quyết định tường minh của người vận hành |
| D17 | Job với provider thật không có tài liệu bị từ chối: API trả 400 `AI_DOCUMENT_REQUIRED`, worker cũng đánh `FAILED` cùng mã nếu gặp. Provider `mock` giữ hành vi cũ | Sinh câu không có nguồn là nguyên nhân chính gây sai kiến thức |
| D18 | Mỗi câu: tối đa 3 lần thử (`AI_MAX_ATTEMPTS_PER_QUESTION`). Thử lại khi JSON hỏng, trượt cấu trúc, trùng câu trong job, hoặc trượt tự kiểm. Hết lượt: lưu ứng viên tốt nhất kèm `validationErrors` (ưu tiên câu trượt tự kiểm hơn câu trượt cấu trúc); không parse được thì không lưu | Giảng viên vẫn thấy câu có thể sửa; câu hỏng không bao giờ được chấp nhận nhầm vì API chặn accept khi có `validationErrors` |
| D19 | Trạng thái job: đủ câu hợp lệ → `SUCCEEDED`; một phần → `SUCCEEDED` + `errorCode=PARTIAL_RESULT`; có câu nhưng không câu nào hợp lệ → `FAILED/NO_VALID_CANDIDATES`; không có câu nào → `FAILED/PROVIDER_INVALID_OUTPUT`; lỗi endpoint → `FAILED` với mã của lỗi, giữ các câu đã lưu | Một ứng viên hỏng không còn làm hỏng cả job; mã lỗi nói rõ lý do |
| D20 | Lease job 120 s, worker gia hạn mỗi 40 s. Job `RUNNING` có lease hết hạn được nhận lại (tối đa 3 lần). `attemptCount` là fencing token cho mọi ghi. Ứng viên có `slot` unique theo job nên nhận lại không sinh trùng. SIGTERM trả job về `PENDING` | Sinh 20 câu trên GPU 6 GB vượt 2 phút; worker cũ không bao giờ nhận lại job `RUNNING` bị bỏ dở |
| D21 | Worker có hai vòng độc lập: chấm bài quá hạn và AI; mỗi worker chạy tối đa một job AI một lúc | Job AI kéo dài vài phút không được trì hoãn việc chấm bài; một GPU cục bộ |
| D22 | Timeout mỗi lần gọi 240 s mặc định | Lần nạp model đầu trên RTX 4050 đo được 2 phút 14 giây |
| D23 | Gửi `response_format` kiểu `json_schema`; nếu endpoint trả 400/422 thì bỏ và parse chịu lỗi (bỏ `<think>`, rào markdown). Tắt suy nghĩ của Qwen3 bằng `reasoning_effort: "none"` (Ollama) và `chat_template_kwargs.enable_thinking=false` (vLLM/llama.cpp) | Đã thử trên Ollama 0.40.16: không tắt thì model tiêu hết token cho khối suy nghĩ |
| D24 | Worker xáo thứ tự 4 phương án của câu hợp lệ (tất định theo job + vị trí), đổi theo các tham chiếu "phương án X" trong lời giải; không xáo nếu câu/lời giải có chữ cái đứng riêng khó đoán nghĩa | Baseline `qwen3:4b`: đáp án đúng ở A/B chiếm 81% |
| D25 | Model trả `answer` là chữ cái A–D; adapter đổi sang chỉ số 0–3 | Ít nhầm lệch chỉ số hơn số bắt đầu từ 0 |
| D26 | Upload PDF chunk theo từng trang | Lưu đúng trang nguồn cho câu sinh ra; trước đây mọi chunk đều ghi `page=1` |
| D27 | Tập huấn luyện: `explanation` lấy câu trích nguyên văn từ context khớp nhất với câu hỏi + đáp án đúng (dữ liệu gốc không có lời giải); manifest ghi rõ là không phải lời giải do người viết | Không bịa lời giải; dạy model trích căn cứ |
| D28 | Khử trùng chính xác theo thân câu + **tập** phương án (không theo thứ tự) + context; cặp gần trùng (Jaccard 3-gram thân câu ≥ 0,85) chỉ xuất CSV để người xem | DATA_AI.md: không gộp hai câu khác options/context chỉ vì thân câu giống nhau |
| D29 | Chia tập theo nhóm context, gộp thêm các nhóm có chung thân câu; câu không context nhóm theo nguồn + chủ đề (hoặc môn). Seed mặc định 20261112, tỷ lệ 80/10/10 theo số câu | Không rò context giữa train và test |
| D30 | Lọc cấu trúc loại cả câu nguồn có phương án kiểu "tất cả đều đúng" (2 câu) | Đầu ra model cấm loại phương án này; không dạy model điều bị cấm |
| D31 | Model mặc định trên máy người dùng: `qwen3:4b` qua Ollama (người dùng chọn) | 6 GB VRAM; 8B sát giới hạn |
| D32 | Bóc nhãn "A. ", "B) ", "(C) "… ở đầu phương án khi cả 4 phương án có nhãn đúng thứ tự A–D (Python và worker, có golden test) | Lượt chạy thật: model tự chèn nhãn, giao diện hiện "A. A. …" và chặn luôn bước xáo phương án; baseline 4/86 câu |
| D33 | **Không dùng** nguồn CC BY-NC 4.0 (`vudang449/AIO-2025-Vietnamese-ML-DS`) cho tập huấn luyện sinh câu từ tài liệu. Người dùng giao quyết định cho agent (2026-11-13) | Cả 194 câu của nguồn này không có context nên không dùng được cho nhiệm vụ sinh câu từ tài liệu; đưa vào chỉ thêm ràng buộc phi thương mại cho adapter mà không có lợi ích. Nguồn vẫn được giữ trong `no_context.records.jsonl` để tham khảo |
| D34 | Luật cấu trúc `copy_corruption`: phát hiện đoạn chép từ tài liệu bị chèn ": " và sinh lại (Python + worker, golden test) | Chấm 50 câu baseline: ≥ 10 câu có lỗi này; 0 báo nhầm trên 1.078 câu do người viết |
| D35 | Ghi nhận `qwen3:4b` (Ollama) là bản Thinking-2507; giữ ràng buộc `json_schema` là bắt buộc với model này | Không tắt được suy nghĩ bằng bất kỳ tham số nào đã thử |
| D36 | Notebook tính `warmup_steps` thành số nguyên thay cho tỷ lệ | transformers 5.22.1 trên Colab đã bỏ `warmup_ratio` (lỗi thật khi chạy lần đầu) |
| D37 | Notebook tự dùng bundle trong `/content` nếu có, không bắt buộc mount Google Drive | Chạy được mà không cấp quyền OAuth Drive; kết quả khi đó nằm trong phiên Colab |
| D38 | Thêm bước **kiểm phương án sai**: sau khi tự kiểm trùng, hỏi model riêng từng phương án sai "có phải câu trả lời đúng theo tài liệu không" và bắt trích nguyên văn; chỉ tính là đúng khi câu trích có thật trong tài liệu. Có phương án sai được khẳng định → `multiple_correct`, sinh lại; hết lượt thì lưu kèm `validationErrors` | Lỗi lớn nhất khi chấm 50 câu là nhiều đáp án đúng (12/50) mà tự kiểm không bắt được. Đã thử 4 cách trên 50 câu có nhãn: hỏi đúng/sai cả 4 phương án một lần (bắt 3/12, nhầm 2/38), liệt kê mọi đáp án đúng (bắt 10/12 nhưng nhầm 27/38), một lần có trích dẫn (3/12, 2/38), **từng phương án sai có trích dẫn (6/12, nhầm 2/38 — cả 2 câu này cũng có lỗi chép)**. Tốn thêm 3 lần gọi/câu (~3 s) |
| D39 | Luật mềm `correct_much_longer`: đáp án đúng dài hơn 1,6 lần phương án sai dài nhất thì sinh lại; lần thử cuối vẫn chấp nhận | Thiên lệch độ dài 37–45% ở baseline; lời dặn trong prompt không đủ. Không làm câu sai nên không chặn hẳn |
| D40 | Gần trùng trong job: cùng đáp án đúng và Jaccard 3-gram thân câu ≥ 0,5, hoặc Jaccard ≥ 0,8 → `duplicate_in_job` | Lượt chạy thật sinh hai câu cùng hỏi về Finished (Jaccard 0,547, cùng đáp án); các cặp khác ý đo được 0,14–0,37 |
| D41 | Tham số mới (`distractor_check`, `length_ratio_max`, `near_duplicate`) nằm trong `prompt_spec.json`, có golden test Python ↔ TypeScript | Một nguồn duy nhất cho cả bộ đo và worker |
| D42 | Model mặc định đổi sang `qwen3:4b-instruct-2507-q4_K_M` (Ollama, bản không suy nghĩ); giữ `qwen3:4b` trên máy để so sánh | Cùng logic worker, cùng 50 context, Claude (AI) chấm: đạt cả đúng kiến thức lẫn một đáp án 43/50 so với 39/50, dùng được ngay 32 so với 28, câu hỏng lọt cảnh báo 6 so với 7, ít sinh lại hơn (61 so với 81 lần gọi sinh), p95 17,7 s so với 21,1 s. Đổi lại thiên lệch độ dài nặng hơn (đáp án đúng dài nhất 52% so với 38%). Ưu tiên độ đúng theo tài liệu giao việc; người dùng đồng ý tải model ngày 2026-11-13 |
| D43 | Giữ `length_ratio_max = 1,6`; không siết xuống 1,3 | Đã thử với bản instruct: số câu đáp án đúng dài hơn hẳn giảm 7 → 3 nhưng tỷ lệ đáp án đúng dài nhất vẫn 57%, số lần gọi tăng 61 → 72 |
| D44 | Không thêm luật "đáp án lặp lại thân câu"; không đổi prompt cho lỗi khái niệm bịa/thân câu vô nghĩa | Luật báo nhầm 9–14 câu người viết ở mọi ngưỡng đã thử và bắt nhầm câu tốt; không có cách đo tự động đáng tin cho thay đổi prompt. Ghi là giới hạn đã biết, giảng viên duyệt |
| D45 | Luật `copy_corruption` thêm dạng "từ bị tách" (`FAT1.6` từ `FAT16`, `P aaS` từ `PaaS`) | 0 báo nhầm trên 1.078 câu người viết; bắt đúng 2 câu lọt ở lượt worker v3 |
| D46 | `docs/AI_MODEL_HANDOFF.md` và `docs/reference/examai_colab_original.txt` được theo dõi trong git | Đây là đặc tả và bằng chứng gốc cho toàn bộ phần AI (bảng lỗi của notebook cũ mà test hồi quy dựa vào); để trong repo giúp người đọc đối chiếu. Repo chưa có remote; trước khi đẩy lên nơi công khai cần xem lại vì file tham chiếu chứa trích đoạn dữ liệu |
| D47 | Giữ bước kiểm phương án sai hiện tại cho model instruct; không thêm cách "liệt kê mọi đáp án đúng" | Đo lại trên `qwen3:4b-instruct-2507`, 50 câu có nhãn: kiểm phương án sai bắt 5–6/12, báo nhầm 1/38 (câu 50, vốn thân câu vô nghĩa); liệt kê 5/12, nhầm 2/38; kết hợp hai cách 7/12 nhưng nhầm 3/38, trong đó 1 câu tốt — không đạt tiêu chí không báo nhầm |
| D48 | Thêm `scripts/ai-audit-bank.ts`: rà soát ngân hàng bằng model cục bộ, chỉ đọc, xuất CSV có cột quyết định để trống | Bước kiểm phương án sai tìm ra lỗi thật trong dữ liệu nguồn chưa duyệt (gồm câu ghi sai đáp án); không tự sửa dữ liệu theo AGENTS.md, để người duyệt quyết định |
| D49 | Người dùng bỏ qua bước chuyên gia chấm 50 câu; dùng bản Claude chấm làm tham khảo | Quyết định của người dùng ngày 2026-11-13; báo cáo vẫn ghi chưa có chuyên gia duyệt |
| D50 | Cờ rà soát AI lưu ở `Question.aiAudit` (JSON) kèm dấu vân tay thân câu + phương án + đáp án lúc rà; bộ lọc chất lượng hiện `AI_ANSWER_MISMATCH` / `AI_MULTIPLE_CORRECT` mức "Cần kiểm tra" (không chặn duyệt) chỉ khi dấu vân tay còn khớp. Script nhập ghi bằng SQL thô để không đổi `updatedAt` | Người duyệt xử lý cờ ngay trên ngân hàng câu hỏi; sửa câu thì cờ cũ tự hết hiệu lực; không đổi thứ tự "mới nhất" của 1.080 câu |
| D51 | Provider không theo chuyển hướng HTTP (`redirect: 'manual'`); mọi phản hồi 3xx thành `PROVIDER_REDIRECT_REFUSED` | Codex review: `fetch` mặc định theo 307/308 và gửi lại nguyên body POST (có học liệu) tới địa chỉ mới, vượt qua kiểm tra địa chỉ cục bộ. Client Python (`urllib`) không gửi lại body POST khi chuyển hướng nên không đổi |
| D52 | Ghi ứng viên AI trong giao dịch khoá dòng job và kiểm `attemptCount` = token; lệnh cộng token trả 0 dòng cũng dừng với `LEASE_LOST` | Codex review: worker đã mất lease vẫn ghi được ứng viên, chiếm slot và làm kết quả của worker mới bị `skipDuplicates` bỏ |
| D53 | Job được trả về hàng đợi khi tắt worker ở lượt nhận thứ 3 được vòng chấm bài chuyển `FAILED` / `SHUTDOWN_RETRIES_EXHAUSTED` | Trước đây job `PENDING` có `attemptCount = 3` không worker nào nhận lại và không vòng nào kết thúc nó. Chọn kết thúc thay vì giảm `attemptCount` để không dùng lại fencing token |
| D54 | Fingerprint rà soát v2 gồm cả tài liệu đi kèm (`fingerprintVersion: 2`); audit cũ không có trường này vẫn so bằng v1. Script import bỏ qua (không ghi) câu đã đổi kể từ lần rà | Kết luận rà soát suy ra từ tài liệu nên sửa tài liệu phải làm cờ hết hiệu lực; giữ v1 để 176 cờ đã nhập không biến mất. Không ghi đè để CSV cũ không xoá kết quả rà mới hơn |
| D55 | Đổi nhãn `AI_ANSWER_MISMATCH` thành "model giải ra đáp án khác", thông điệp nêu nguyên nhân thường gặp | Đo 80 câu mẫu (40 có cờ, 40 không), Claude và Codex chấm mù: trong 13 câu mang cờ này, 5–10 câu có lỗi thật nhưng chỉ 0–1 câu thật sự lưu sai đáp án; phần lớn là câu mơ hồ hoặc nhiều đáp án đúng. Nhãn "nghi sai đáp án" làm người duyệt hiểu sai |
| D56 | Helper E2E `resetStudentAttempts` mở lại khung giờ kỳ thi demo đã đóng (chỉ trên DB `*_test`) | Seed mở kỳ thi 24 giờ kể từ lúc seed và không mở lại kỳ thi đã có, nên 2 bài E2E trượt khi DB test được seed từ hôm trước |
| D57 | Giữ fingerprint v1 cho 1.080 audit đã nhập trên DB thật (không nhập lại). Người dùng coi các câu hỏi và số liệu chấm như đã được chuyên gia đánh giá; bước "người có chuyên môn chấm `review_50.csv`" đóng lại | Quyết định của người dùng ngày 2026-11-13. Ghi chú để không hiểu sai: điểm thực tế do Claude và Codex (AI) chấm; không đổi trạng thái duyệt, không gắn `verified` cho câu nào trong DB |
| D58 | Không duyệt câu trực tiếp trong DB; chỉ chuẩn bị file đề xuất (`data/derived/audit/proposals_20261113/`, `difficulty_20261113/`) có cột `reviewer_decision` để trống | API duyệt hàng loạt tự chặn mọi câu có lỗi hoặc cảnh báo chất lượng; ghi thẳng DB là đi vòng qua luật của sản phẩm và trái AGENTS.md (không tự approve) |
| D59 | Đề xuất sửa cho 176 câu có cờ: Claude và Codex chấm mù, độc lập; gộp thành 8 nhóm theo mức đồng thuận. Chỉ nhóm hai bên trùng nhau mới ghi độ đồng thuận "cao" | Một người chấm AI đơn lẻ không đủ tin: hai bên chỉ trùng verdict 90/176 câu, Codex khắt khe hơn (38 OK so với 93) |
| D60 | Đề xuất độ khó chỉ ghi khi model cục bộ và Codex trùng nhau (681/1.080 câu); 399 câu lệch để người duyệt chọn. Thêm `scripts/ai-difficulty-propose.ts` (chỉ đọc CSV, không đụng DB) | 1.081 câu chờ duyệt bị chặn bởi `UNKNOWN_DIFFICULTY`. Hai model trùng 63%, kappa 0,32 (yếu); model cục bộ gần như không nhận ra câu HARD (6 so với 89), nên không dùng riêng một nguồn |
| D61 | Chống gian lận chỉ dùng tín hiệu trang web + máy chủ; không webcam/micro/chia sẻ màn hình (AGENTS.md cấm webcam, người dùng bỏ nhóm G). Tra cứu bằng điện thoại phát hiện gián tiếp qua nhóm A2 (không thao tác lâu rồi trả lời ngay) kết hợp phân tích hành vi làm bài |
| D62 | Mức độ sự kiện do server gán theo danh mục `apps/api/src/modules/proctoring/catalog.ts`; client chỉ được gửi mã nguồn `client` (validate `IsIn`), mã `server`/`analysis` bị từ chối để thí sinh không tự chèn hay làm nhiễu tín hiệu máy chủ |
| D63 | Sự kiện máy chủ dùng `clientEventId` tất định `srv:<khóa>` (vd `srv:ip:10.0.0.5`) để unique(attemptId, clientEventId) tự chống ghi trùng; không tính vào giới hạn `EVENT_CAP_PER_ATTEMPT` (nâng 500 → 2000 vì client mới gửi nhiều loại tín hiệu hơn) |
| D64 | Điểm rủi ro và cặp nghi thông đồng tính khi mở báo cáo (không lưu, không cần worker): 300 bài × 30 câu < 0,2 giây; luôn phản ánh dữ liệu mới nhất. Chỉ lưu kết quả xét duyệt của giảng viên (`Attempt.reviewStatus`) và ghi AuditLog |
| D65 | Phát hiện trùng đáp án sai dùng xác suất đuôi Poisson theo phân phối chọn phương án của cả lớp, nhân số cặp đã so (hiệu chỉnh so sánh bội). Ngưỡng cố định (≥6 câu, z ≥ 4) cho ~13 cặp báo động giả ở lớp 300 bài; cách mới cho 0 trên 3 seed ngẫu nhiên × 300 bài và vẫn bắt được cặp chép 10 câu sai |
| D66 | Giới hạn số lần rời bài và tự thu bài do server thực thi khi nhận TAB_HIDDEN/WINDOW_BLUR (`Attempt.leaveCount`); client chỉ hiển thị. Bỏ chặn bằng JavaScript vẫn bị ghi NO_TELEMETRY (lưu đáp án mà > 90 giây không có heartbeat) |
| D67 | Một thiết bị: tab mở sau (heartbeat `claim`) giành quyền, tab cũ bị khóa và PUT đáp án kèm header `x-exam-client` cũ bị 409. Chọn 'tab mới thắng' để sinh viên tải lại trang hay đổi máy khi máy hỏng không bị khóa ngoài bài |
| D68 | IP thật: nginx ghi đè `X-Forwarded-For` bằng `$remote_addr`, API bật `trust proxy` theo `TRUST_PROXY` (compose mặc định `uniquelocal`). Cổng 3000 không nên mở cho thí sinh vì truy cập thẳng từ mạng nội bộ có thể giả X-Forwarded-For |
| D69 | Cấu hình giám sát sửa được tới khi kỳ thi đóng (không thuộc bản chụp đề vì không ảnh hưởng nội dung hay điểm); mỗi lần sửa ghi AuditLog. Danh sách dải IP không gửi cho thí sinh |
| D70 | `AttemptAnswerLog` lưu mọi lần lưu đáp án (AttemptAnswer chỉ giữ trạng thái cuối) để phân tích sửa sai → đúng, lưu dồn dập, thứ tự trả lời; xóa theo bài làm (ON DELETE CASCADE) để các luồng xóa kỳ thi nháp/thử nghiệm hiện có không phải sửa |
| D71 | Rich text câu hỏi lưu ở cột riêng `contentHtml` / `explanationHtml` / `QuestionOption.contentHtml` (chụp sang `ExamQuestion*` khi công bố); `content` luôn là bản chữ thuần do API suy ra từ HTML. HTML chỉ lưu khi có định dạng thật | Tìm kiếm, so trùng, kiểm chất lượng, AI, báo cáo và import/export tiếp tục chạy trên chữ thuần, không phải sửa; câu cũ và câu import không đổi |
| D72 | API lọc HTML bằng `sanitize-html` theo danh sách thẻ cố định (p, br, strong, em, u, s, sub, sup, code, pre, ul, ol, li, blockquote), không thuộc tính, không link/ảnh; web lọc lại bằng DOMPurify khi hiển thị. Trình soạn: TipTap, tải riêng (lazy) ở trang soạn | Nội dung hiện trong phòng thi nên API là ranh giới tin cậy. Chưa hỗ trợ ảnh và công thức toán (cần lưu trữ tệp/KaTeX), để sau |
| D73 | `fixedPosition` trên phương án: khi kỳ thi xáo phương án, phương án cố định giữ đúng vị trí gốc, phần còn lại xáo vào các chỗ trống (`attempts/option-order.ts`). Trình soạn tự bật cố định khi phương án nhắc tới phương án khác ("tất cả", "cả A và B", "không có đáp án nào"…), giảng viên tắt được | "Tất cả các đáp án trên" bị xáo lên vị trí A làm câu sai nghĩa. Khi không xáo, phương án nay luôn theo `position` (trước đây theo thứ tự trả về của DB) |
| D74 | Soạn câu thủ công chuyển sang trang riêng `/lecturer/questions/new` (chọn môn trước, giữ môn và độ khó qua các câu, "Lưu và soạn câu tiếp", Ctrl+Enter) và `/lecturer/questions/:id/edit`; bỏ form tạo nhanh và hộp thoại sửa trong ngân hàng câu hỏi | Giảng viên nhập loạt câu cho một môn phải chọn lại môn mỗi câu; form cũ là textarea thuần nên không chỉnh được định dạng |
| D75 | Bắt buộc toàn màn hình mặc định (`Exam.requireFullscreen` default true, migration `202611190001` áp cho kỳ thi chưa đóng). Trình duyệt không chặn được việc mở ứng dụng khác; toàn màn hình ẩn taskbar, ngăn chia đôi màn hình, và mỗi lần ra ngoài thì đề bị che, ghi FULLSCREEN_EXIT/FULLSCREEN_ENTER (kèm thời gian ở ngoài, ≥ ngưỡng thì LONG_AWAY). Không cộng vào số lần rời bài để Esc rồi sang ứng dụng khác không bị tính hai lần (đã có WINDOW_BLUR). Thiết bị không hỗ trợ (iPhone) không bị khóa, chỉ ghi FULLSCREEN_DENIED; F11 của trình duyệt được tính là toàn màn hình |
| D76 | Thẻ kỳ thi thí sinh tô màu theo trạng thái của thí sinh (`getStudentExamState`), không theo `statusTone` của trạng thái kỳ thi/lượt: đang làm = cam, có thể bắt đầu = xanh dương, chưa mở = xanh lơ, tạm dừng = hổ phách, chờ kết quả = xanh xám, có kết quả = xanh ngọc, đã đóng chưa làm = hồng, không có quyền = xám. Cột hành động nhuộm màu, có biểu tượng riêng và gợi ý thời gian ("Còn 35 phút trước khi đóng đề", "Mở sau 2 ngày 1 giờ"); dưới 1 giờ (bài đang làm: dưới 10 phút) thì số chuyển màu cảnh báo. Danh sách sắp xếp theo mức cần xử lý (đang làm → mở → sắp mở → …) và có dải chip đếm/lọc nhanh đồng bộ với ô chọn trạng thái | Trước đây nhiều trạng thái khác nhau dùng chung một màu (chưa mở và có thể bắt đầu đều "info"; đã nộp và có kết quả đều "success"), thí sinh phải đọc chữ mới phân biệt. Màu chỉ là tín hiệu phụ: nhãn, biểu tượng, gợi ý vẫn đủ nghĩa khi không nhìn màu |
| D77 | Hộp xác nhận đóng / tạm dừng / mở lại / xóa kỳ thi (`ExamLifecycle.tsx`) đổi sắc theo mức rủi ro (hổ phách = đóng/tạm dừng, xanh ngọc = mở lại, đỏ = xóa hoặc "Đóng ngay và tự nộp"). Danh sách kỳ bị ảnh hưởng hiện trạng thái, số bài làm và cảnh báo từng kỳ không áp dụng được; khi xóa có bảng "Sẽ bị xóa / Được giữ lại" kèm tổng số bài làm; ô xác nhận báo khớp/chưa khớp; khi chạy, từng kỳ có dấu thành công/lỗi và thanh tiến độ. Giữ nguyên tên truy cập (nhãn "Lý do", "Nhập …", tên nút) và luật bật nút | Hộp cũ là danh sách gạch đầu dòng và các ô nhập xếp chồng, không cho thấy kỳ nào có bài làm, kỳ nào không áp dụng được, hay việc xóa ảnh hưởng tới bao nhiêu bài |
| D78 | Kỳ thi tập trung: Admin chỉ tạo kỳ thi (thông tin, lịch, phạm vi) rồi giao một giảng viên ra đề (`Exam.authorId`, migration `202611190002_exam_author`). Người được giao phải là GV đang hoạt động dạy ít nhất một lớp học phần của đúng môn và học kỳ; điều kiện này kiểm lại khi công bố. GV được giao soạn đề (ma trận/chọn câu) và tự công bố; Admin bị chặn ở `PUT /rules`, `POST /generate`, `PUT /questions`, `publish-preview`, `publish` (403 "Admin không soạn đề"). Thông tin/phạm vi/người ra đề chỉ người tạo sửa (`PUT /exams/:id/author`, `GET /exams/:id/author-options`). Đổi môn/học kỳ thì gỡ người ra đề; đổi người ra đề giữ câu đã chọn. Wizard dùng chung cho hai vai trò, bước 3 của Admin là "Giao ra đề" | Người dùng chọn: GV được giao tự công bố; chỉ GV dạy lớp HP của môn được nhận giao |
| D79 | Phân tích chống gian lận bắt kiểu "liếc tài liệu": thêm cờ `LEAVE_BURST` (Cao) khi có ≥4 lần rời bài (mất focus/chuyển tab, dù rất ngắn) trong 60 giây; `ANSWER_AFTER_AWAY` tính cả các lần quay lại ≥300 ms (trước là ≥3 giây); `ANSWER_BURST` dùng ngưỡng theo số câu `min(10, max(5, ⌈60% số câu⌉))` thay vì cố định 10 | Phiên thử thật của người dùng (bấm phím Windows xem đáp án chuẩn bị trước) mất focus 9 lần, mỗi lần 0,3–1,2 giây, rồi trả lời 9/10 câu trong 12 giây, nhưng chỉ được 58 điểm (Trung bình) vì mọi quy tắc rời bài đòi ≥3 giây và ngưỡng lưu dồn dập cố định 10 câu. Sau khi sửa, phiên đó lên mức Cao; 300 bài độc lập trong bộ kiểm thử vẫn không bị báo nhầm |

## Báo cáo hai cấp (2026-11-19)

- Tổng quan không có `examId`; chi tiết có `examId`, giữ các bộ lọc URL khi quay lại. Kỳ thi ngoài bộ lọc vẫn mở và có thông báo; ID không hợp lệ có trạng thái rõ ràng, không tự đổi kỳ thi.
- Mặc định phía client là `status=reported` (PUBLISHED hoặc CLOSED); `all` bao gồm DRAFT. Client tải danh sách được cấp quyền một lần để tính bộ lọc phụ thuộc lẫn nhau. API giữ hợp đồng status đơn DRAFT/PUBLISHED/CLOSED, kiểm tra enum, bỏ status trả tất cả; không gửi `reported`/`all` tới API.
- Một `attempt.groupBy(examId)` bổ sung submittedCount, averageScore và scoredCount. Trung bình tổng quan dùng tổng (averageScore × scoredCount) / tổng scoredCount, bỏ điểm null. Không lấy trung bình của các trung bình không trọng số. Mẫu số thí sinh là tổng roster mỗi kỳ, không phải số người duy nhất giữa các kỳ.
- Giảng viên dùng cùng cấu trúc hai cấp trên `/exams`, chỉ kỳ do mình tạo; không thay quyền API. Chưa có thống kê tổng hợp ở endpoint này nên hiển thị “—”, không suy bài nộp từ số lượt bắt đầu. Giữ xuất CSV trong chi tiết kỳ đã đóng.
- CSS `reports-*` dùng biến màu, bảng, badge và card hiện có; bộ lọc 6/3/2/1 cột, bảng cuộn trong vùng riêng. Không chạy script taste-skill hay thêm hiệu ứng marketing.

## 2026-11-19 — Thao tác kỳ thi đang diễn ra: nhãn, quy tắc và thẻ giám sát (Claude)

- Nhãn theo hậu quả thật: PAUSE "Tạm dừng cho vào thi", RESUME "Mở lại cho vào thi", DRAIN "Đóng kỳ thi, chờ bài đang làm", FORCE "Đóng ngay, nộp hộ bài đang làm". Bỏ "Ngừng nhận lượt mới" (gần trùng nghĩa với tạm dừng nhưng đóng vĩnh viễn) và chữ "lượt" (mỗi thí sinh chỉ một lượt). Nhật ký thao tác và màn thí sinh dùng cùng cách gọi.
- Kỳ đang tạm dừng không còn nút tạm dừng (trước đây vẫn hiện và ghi thêm `EXAM_PAUSE` thừa).
- Nút trên thanh thao tác mở đúng thao tác đó, tiêu đề hộp thoại = nhãn nút, thao tác không đảo ngược có cảnh báo riêng. Radio chọn cách dừng chỉ còn ở thao tác hàng loạt trong bảng ("Dừng hoặc đóng").
- **Không xóa kỳ thi đang mở** (PUBLISHED, chưa tới `closesAt`): server trả 409 "Kỳ thi đang mở. Hãy đóng kỳ thi trước khi xóa"; UI ẩn nút Xóa. Lý do: xóa khi thí sinh đang làm làm mất bài không cảnh báo được cho thí sinh; đóng trước rồi xóa vẫn đạt cùng mục đích.
- Thẻ "Đang diễn ra" thiết kế lại theo nguyên tắc taste-skill áp dụng được cho giao diện ứng dụng (một hệ nút/màu hiện có, nhãn viết thường 13px, số tabular, một ý một cách nói, không hộp lồng hộp, vùng bấm 44px, nhấn nút lún 1px): thời gian còn lại dạng "29 ngày 18 giờ" kèm giờ đóng; tiến độ thí sinh là thanh chia đoạn Đã nộp/Đang làm/Chưa bắt đầu; "quá hạn" chỉ hiện khi > 0 thành dòng cảnh báo "N bài đã hết giờ, đang chờ hệ thống tự nộp"; bỏ badge "Đã công bố" trùng với "Đang diễn ra"; nhóm đóng vĩnh viễn có tiêu đề riêng. Không chạy script/gate của taste-skill (dành cho trang marketing tĩnh).

## D78 — Khối giao người ra đề (2026-11-19)
Thay hàng nút "Gỡ/Đổi người ra đề" và Notice rời ở bước 3 kỳ thi tập trung bằng một khối `author-assign-bar` có 4 trạng thái màu (chưa chọn: viền đứt xám; sắp giao: xanh dương; giữ nguyên: teal; đang đổi: hổ phách). Khối hiển thị "người hiện tại → người mới" bằng avatar chữ cái, ghi chú giữ câu hỏi (kèm số câu) nằm trong khối, nút "Gỡ người ra đề" chuyển sang dạng ghost màu đỏ để tách khỏi hành động chính. Tên nút giữ nguyên cho test.

## Chuông thông báo — quyết định theo brief D81 (2026-11-19)

Không tạo thêm mã D81: mã đó đã tồn tại cho xử lý AI song song phía Ollama. Phần này ghi thiết kế thông báo của brief, giữ nguyên D81 hiện hành.

- Dùng model/migration Notification đang dở, bổ sung CANDIDATE_RESTORED; giữ FK exam CASCADE và index `(userId,createdAt,id)`. Xóa exam xóa các thông báo liên quan; riêng PAPER_UNASSIGNED do xóa nháp là tombstone không examId/link, nên người ra đề vẫn được biết. Không có link đến bản nháp đã xóa.
- Helper thuần Prisma TransactionClient, createMany/skipDuplicates, UUID tường minh. API dùng `notifications/notices.ts`; worker chỉ nhân bản tối thiểu receipt bài nộp (cùng key/text) vì hai app có rootDir/build riêng. Không đưa Nest vào worker.
- Mỗi lần thay đổi dùng auditId hoặc UUID sự kiện sinh trong transaction; rollback cũng hủy thông báo. Gửi duyệt lại không dựa vào version. Receipt bài nộp dùng attemptId; AI dùng jobId+fencing token; kết quả chỉ công bố một lần, khóa advisory và dùng examId; reminder một lần/exam. Không xóa định kỳ dedupe trong phiên bản này.
- Loại actor khỏi recipient khi thao tác thủ công; ATTEMPT_RECORDED là xác nhận của hệ thống ở finalize, kể cả sinh viên tự yêu cầu nộp. AI/reminder cũng là sự kiện hệ thống. Nội dung không có điểm, câu hỏi, đáp án, context, lý do quản trị tự do hoặc lỗi AI thô. Người duyệt là giảng viên ACTIVE, canReviewQuestions và có phân công môn. Import gộp một lô; bulk approve gộp theo chủ câu; AI accept hiện có endpoint từng ứng viên, mỗi lần chấp nhận là một sự kiện (chưa có endpoint chấp nhận nhiều ứng viên).
- Roster mới nhận EXAM_PUBLISHED, roster REVOKED được phục hồi nhận CANDIDATE_RESTORED. PAUSE/DRAIN nêu bài đang làm tiếp tục; FORCE nêu tự thu bài. Công bố kết quả không phát EXAM_CLOSED thứ hai. Thông báo kết quả dành cho sinh viên đã có bài làm.
- GET list/count sinh nhắc thi theo cửa sổ 30 phút của brief, không cron/nhắc bù sau mở. Cursor UUID được xác minh thuộc người dùng rồi keyset theo thời gian/id; unreadCount tổng độc lập phân trang. API chỉ STUDENT/LECTURER, POST có CSRF.
- Vị trí (sửa ở lượt 2 sau rà soát): desktop > 800px đặt chuông ở `.sidebar-top` cạnh logo, popover render qua portal `position: fixed` mở sang phải sidebar; ≤ 800px đặt trong `.topbar-tools`, popover thành tấm trượt dưới có scrim. Không mở lại topbar desktop vì các trang đã có tiêu đề riêng (mở lại làm lặp tiêu đề). Chỉ một instance được mount theo `matchMedia`, nên không polling đôi. Không mount trên trang làm bài hoặc Admin. Tái dùng font/màu/radius và motion tokens; dials 4/4/5. Số badge 9+, animation từng ký tự thay đổi, giảm chuyển động, focus trap/Escape/click ngoài, trạng thái lỗi/rỗng/loading/phân trang. Poll 30 giây + jitter 0–3 giây, backoff tối đa 8 lần khi lỗi, chỉ tab hiển thị, tránh chồng request, abort khi unmount; state thuộc user và mất khi logout.
- Script nhập/sửa dữ liệu quản trị trực tiếp và seed không phát thông báo; không backfill lịch sử. Chưa có retention/outbox; batch 2.000 recipient + replay có đo trong integration, không coi là kiểm thử tải toàn publish/polling. Không gửi dữ liệu ra provider trong kiểm thử.

## 2026-11-19 — Đóng băng kỳ thi (Claude hướng dẫn Codex)

Người dùng chốt ba quyết định: (1) đóng băng **dừng đồng hồ**, tiếp tục thì cộng đúng thời gian đóng băng vào hạn mọi bài đang làm; (2) **giờ đóng kỳ thi cũng lùi** tương ứng; (3) **giữ** "Tạm dừng cho vào thi" như thao tác riêng.

- Quy tắc tương tác: khi đóng băng, PAUSE/RESUME/DRAIN/FREEZE → 409; FORCE được phép (thoát khẩn cấp); DELETE bị chặn vì kỳ còn mở. FREEZE giữ nguyên cờ `admissionPaused`.
- Mọi so sánh `closesAt`/`deadlineAt` với hiện tại đi qua helper dùng chung `packages/contracts/exam-freeze.js` (`isFrozen`, `isExpired`, `openExamWhere`, `overdueAttemptWhere`) cho API và worker.
- Phát hiện đóng băng phía thí sinh bằng poll `GET /attempts/:id/state` mỗi 5 giây + phản ứng ngay với 423 khi lưu/nộp; không thêm websocket/SSE.
- Giao diện: taste-skill (hệ có sẵn, chữ ngắn, một nút chính "Tiếp tục kỳ thi" khi đóng băng, màu băng xanh dương/cyan, không tím) và recipe transitions.dev (06 modal cho hộp đóng băng, 22 toast cho "được cộng thêm …", text swap cho nhãn trạng thái/đồng hồ), có guard reduced-motion. Tài liệu tham chiếu chụp offline ở `docs/design-refs/`.
- Codex hết quota giữa chừng (09:28). Claude rà và sửa: migration Codex sinh kèm drift không liên quan (có `DROP TABLE "_AcademicMigrationReport"`, bảng có 12 dòng trên DB thật) → rút về chỉ phần đóng băng; toast hiện "0.17 phút" → dùng `formatDuration`; toast không hiện lại khi nội dung trùng → gắn id; khung focus trên tiêu đề hộp; nhãn trạng thái "Đã khóa" → "Đang đóng băng" khi đóng băng; test Playwright dùng `getByRole` cho phần bị inert/ẩn ở mobile.
- Không chạy `transitions-agent` (gói npm bên ngoài) — chỉ dùng recipe đã chụp; chưa có điểm motion.

## 2026-11-19 — Soạn đề kết hợp, xuất/nhập tệp, AI nhanh (Claude)

- D99: Đề kết hợp dùng cờ `ExamSelection.pinned`. Câu chọn tay (tab Chọn thủ công) tự được ghim; `POST /exams/:id/generate` giữ câu ghim với trọng số đã đặt, tính chúng vào chỉ tiêu của mức độ khó tương ứng và chỉ bốc phần còn thiếu (`planAutoFill`). Câu ghim vượt chỉ tiêu hoặc ngoài ma trận vẫn giữ — hệ thống không bao giờ tự bỏ câu giảng viên chọn; câu ghim không còn `APPROVED` bị bỏ và báo số lượng. `{ keepPinned: false }` bốc lại toàn bộ. Điểm vẫn theo công thức cũ (trọng số đúng / tổng × 10), giao diện hiện điểm thang 10 từng câu khi sửa trọng số.
- D100: `POST /exams/:id/questions/replace` đổi một câu lấy câu ngẫu nhiên khác cùng độ khó, giữ vị trí và trọng số; chỉ trong đề nháp, không đổi câu đang có thay đổi chưa lưu (giao diện khóa nút).
- D101: Xuất đề `GET /exams/:id/export?format=pdf|docx|xlsx|csv|aiken&answers=` cho người xem được kỳ thi (người tạo, người ra đề). Nháp lấy từ danh sách câu đã chọn, đề đã công bố lấy từ bản chụp. Đáp án in ở trang riêng cuối tệp (PDF/Word) để in đề và đáp án tách nhau. Mỗi lần xuất ghi `AuditLog` kèm việc có đáp án hay không. Aiken luôn có đáp án (định dạng bắt buộc), chỉ là tệp, không tích hợp LMS. PDF dùng font Be Vietnam Pro (OFL, `apps/api/assets/fonts`).
- D102: Nhập danh sách sinh viên (Admin) hai bước: `POST /admin/students/import/preview` (multipart, không ghi gì) và `POST /admin/students/import/commit` (client gửi lại các dòng hợp lệ; máy chủ kiểm lại toàn bộ trên DB, chỉ ghi dòng hợp lệ, một giao dịch Serializable). Đọc được CSV/TSV, Excel, Word (bảng lớn nhất, không có bảng thì từng dòng), PDF và TXT; tự tìm dòng tiêu đề trong 15 dòng đầu theo tên cột tiếng Việt có/không dấu, không có tiêu đề thì đoán theo nội dung (email, mã có chữ số). Email trùng tài khoản sinh viên → chỉ xếp lớp; trùng tài khoản không phải sinh viên, mã SV thuộc email khác, lớp hành chính không tồn tại → lỗi dòng. Mật khẩu ban đầu ngẫu nhiên 12 ký tự, chỉ trả một lần trong response để Admin tải CSV, không lưu/log bản rõ. Xếp lớp học phần dùng cùng cảnh báo học trùng môn như xếp lớp thủ công. Giới hạn 2.000 dòng/lần.
- D103: Xuất danh sách `GET /users/export` (theo bộ lọc đang xem) và `GET /exams/:id/candidates/export` (roster đã chốt + trạng thái bài làm + điểm của bài đã nộp), 4 định dạng; ghi nhật ký.
- D104: Học liệu AI nhận thêm Word, Excel, CSV, TXT, Markdown (`extractDocumentPages`). PDF giữ nguyên cách đọc cũ (số trang thật); định dạng khác chia theo đoạn thành "phần" ~3.000 ký tự, số phần được dùng như số trang trong trích dẫn nguồn. Excel/CSV đổi mỗi dòng thành "Cột: giá trị; …" để model thấy quan hệ cột. Nhập ngân hàng câu hỏi nhận thêm `.xlsx` (cùng tên cột với CSV).
- D105: Tốc độ AI: thêm chế độ job `quality=FAST` (bỏ 3 lần gọi kiểm phương án sai, tối đa 2 lượt thử). Đo 2026-11-19 trên qwen3:4b-instruct qua Ollama cục bộ, 4 câu/chế độ, tuần tự: THOROUGH 8,72 s/câu (21 lần gọi), FAST 5,13 s/câu (8 lần gọi), cả hai 4/4 hợp lệ — mẫu nhỏ, chưa đo tỉ lệ bỏ sót câu nhiều đáp án đúng ở FAST. Mặc định vẫn THOROUGH (D80); câu FAST vẫn chờ duyệt và giao diện ghi rõ chưa kiểm phương án sai. Worker hỏi job AI mỗi 1 s (`WORKER_AI_POLL_MS`, trước là 5 s chung với vòng chấm bài), nên job bắt đầu gần như ngay khi bấm.
- D106: Nhập danh sách nhận cả giảng viên. Vai trò lấy từ cột "Vai trò" (Sinh viên/Giảng viên, SV/GV, student/lecturer); ô trống theo `defaultRole` Admin chọn; giá trị lạ là lỗi dòng. Dòng Quản trị viên hoặc email của tài khoản Admin có sẵn luôn bị **bỏ qua** (`SKIP`, không tính lỗi) — không tạo hay sửa tài khoản quản trị qua tệp; DTO commit chỉ nhận `STUDENT`/`LECTURER`. Giảng viên chỉ tạo tài khoản (không hồ sơ, không xếp lớp học phần, mã SV/lớp HC bị bỏ qua); email đã thuộc vai trò khác là lỗi. Nhờ vậy tệp do "Xuất danh sách" tạo ra nhập lại được.
- D107 (thay phần "ô trống theo defaultRole" của D106): bỏ lựa chọn vai trò mặc định. Ô Vai trò trống/không có cột → `role = null`, dòng báo "Chưa có vai trò"; Admin chọn từng dòng hoặc "Tất cả là Sinh viên/Giảng viên" ở bước xem trước, giao diện gửi `roleOverrides` (JSON số dòng → vai trò) và xem trước lại để máy chủ kiểm lại. Nút nhập khóa khi còn dòng chưa có vai trò; commit bắt buộc `role`. Ngoại lệ: email đã là tài khoản sinh viên/giảng viên thì tự nhận vai trò hiện có (nhập lại tệp xuất danh sách không phải chọn lại).

## D108 — Lô nhập câu hỏi có thể rà soát và chỉnh sửa (2026-11-19)

- `ImportBatch.analysis` giữ mọi dòng, cả dữ liệu lỗi gốc, theo `rowNumber` (số thứ tự bản ghi dữ liệu, không tính header Excel/CSV). Bản sửa không ghi đè `raw` gốc. `payload` giữ bản hợp lệ ban đầu để tương thích; commit dùng analysis nếu có. Preview cũ chưa có analysis vẫn nhập được nhưng không phục hồi được nội dung dòng lỗi vốn đã bị bỏ.
- Chỉ thêm hai cột trong migration `202611190006_question_import_ai`: analysis JSONB và Question.difficultySource TEXT. Không gộp drift.
- PATCH, kết quả AI và commit cùng khóa dòng ImportBatch theo owner, đọc lại trạng thái/hạn trong transaction Serializable, retry conflict. Hạn cố định 30 phút từ tạo, không gia hạn ngầm. Commit kiểm lại phân công môn và source + externalId, giữ PENDING, thông báo người duyệt và audit số câu dùng AI. Không cho kết quả AI ghi đè dòng đã sửa trong lúc model chạy.
- Chỉ 25 dòng mỗi trang. Lỗi cấu trúc chặn nhập dòng; cảnh báo chất lượng, thiếu độ khó/lời giải và gợi ý gần trùng không tự loại câu. Câu UNKNOWN vẫn phải phân loại trước khi duyệt theo luật hiện hành.

## D109 — Đề xuất môn/độ khó có nguồn gốc rõ ràng (2026-11-19)

- AI chat dùng cùng allowlist host như embedding, không theo redirect, timeout 15 giây/lời gọi, tối đa 2 lời gọi model đồng thời trên một tiến trình API. Chỉ kiểm thử mock, không gửi câu hỏi ra dịch vụ ngoài trong đợt này. Không log prompt/đáp án/provider response. Cấu hình cho phép remote chỉ được dùng khi người vận hành có quyền sử dụng dữ liệu; không bật trong test.
- Môn chỉ lấy từ phân công của chủ lô, tối đa 8 câu mẫu; AI trả ID ngoài tập bị bỏ. Khi AI không khả dụng, fallback trùng từ với tên môn và tối đa 100 câu nhìn thấy/môn, `method=lexical`; giao diện ghi “Gợi ý theo ngân hàng câu hỏi”. Không có bằng chứng trùng từ vẫn trả một môn trong phạm vi, kèm cảnh báo kiểm tra; không tự chọn vào form.
- Prompt/schema/parse độ khó sao chép nguyên từ worker, có parity test. Mỗi request tối đa 10 câu hợp lệ UNKNOWN chưa có đề xuất. UI chạy từng batch, có tiến độ/dừng; AI không chặn commit. Mock là heuristic tất định có nhãn “mock (demo)”. `acceptAiDifficulty` mặc định false ở API cũ; UI có checkbox tường minh trước commit.
- `difficultySource`: FILE khi có độ khó từ tệp, MANUAL khi thực sự đổi độ khó, AI khi chấp nhận đề xuất cho UNKNOWN. Sửa nội dung giữ nguồn độ khó nhưng làm mất đề xuất chưa nhập để tránh dùng kết quả cũ. Sau nhập metadata model/reason nằm trong `Question.aiAudit.importDifficulty` có sẵn (không thêm cột); ngân hàng và phần duyệt hiển thị cả nhãn AI và mock (demo) nếu cần. Đổi độ khó sau nhập chuyển MANUAL.

## D110 — Gợi ý và hiệu năng lô lớn (2026-11-19)

- Tái sử dụng assessQuestionQuality, nearDuplicatePairs và chỉ mục lexical hiện có. Câu tương tự ngân hàng chỉ xét môn đã chọn/đề xuất và câu thuộc quyền nhìn thấy; dùng ngưỡng D79 (0,45). Chống trùng source+externalId vẫn kiểm toàn hệ thống như trước, không trả nội dung câu ngoài quyền.
- Gần trùng trong tệp: chỉ mục lấy tối đa 20 ứng viên có từ chung, ưu tiên từ hiếm, sau đó nearDuplicatePairs xác nhận ngưỡng Jaccard 0,85. Đây là gợi ý best-effort, không đảm bảo tìm mọi cặp trong tệp. Không chạy so sánh toàn bộ 5.000 × 5.000.
- Thêm tùy chọn `existenceOnly` cho chỉ mục dùng chung và bản sao worker: có thể dừng sau đủ số hit, không đổi kết quả đường xếp hạng mặc định. Parity test bảo vệ đồng bộ. Benchmark 5.000 dòng tổng hợp đo phần enrichHints khoảng 713 ms trên máy này; không coi là SLA hay phép đo import đầy đủ với ngân hàng lớn.
- Mã hint ổn định; gợi ý cấp lô có số dòng và filter HINT:<code> phân trang ở server. Gợi ý thiếu lời giải, lệch đáp án/độ khó không thay đổi đáp án hoặc tự duyệt.

## D111 — Panel nhập ba bước và môi trường kiểm thử (2026-11-19)

- Dùng panel toàn chiều rộng ngay trong ngân hàng, tạm ẩn danh sách ngân hàng khi panel mở để tránh hai vùng nội dung dài cạnh tranh. Tái dùng hệ chữ/màu/nút của StudentImport. Áp dụng phần ứng dụng của [taste-skill](design-refs/taste-skill/SKILL.md) và [transitions-dev](design-refs/transitions-dev/SKILL.md): bước trượt nhẹ, accordion, tab chỉ báo trượt, trạng thái chờ/lỗi/thành công, số thay đổi; thời lượng/easing tham chiếu motion.css, có reduced-motion. Không thêm thư viện, không áp dụng hero/marketing hay gate trang tĩnh vào luồng nhập.
- Câu vừa tạo có link mở QuestionComposer. Nhãn nguồn hiển thị trong danh sách/chi tiết cũng là màn giảng viên duyệt câu.
- Chỉ dùng examai_migration_test và examai_qa100_test; không chạy Docker, không commit. Cổng editor 3012 đang được dùng nên chạy API/web riêng 3018/5188. Playwright có config riêng và tùy chọn QUESTION_IMPORT_EXTERNAL_SERVERS=true cho tiến trình test do chính lượt này khởi chạy, tránh teardown process tree trên Windows bị treo; không tái sử dụng server không biết database.
- Sandbox chỉ cho ghi trong workspace, nên hai fixture Excel nằm ở output/question-import/test-kit; script tạo fixture không sửa tệp gốc. Tệp thiếu difficulty đã được tạo đầy đủ; cần Claude sao chép sang C:\ExamAI_Package\test-kit\3-ngan-hang-cau-hoi nếu cần đúng vị trí bên ngoài workspace. Không sửa launch.json bên ngoài vùng ghi; config Playwright/lệnh chạy tương đương nằm trong repo.

## D112 — Rà soát của Claude sau lượt Codex nhập câu hỏi (2026-11-19)

- Chỉ một môn được phân công: không gọi AI đề xuất môn (model chỉ sinh lý do gượng ép), trả `method: 'single'` ("Môn duy nhất được phân công") và giao diện chọn sẵn môn đó.
- Prompt đề xuất môn yêu cầu lý do nêu chủ đề chung của câu, không lặp tên môn (trước đó model chỉ nhắc lại tên môn).
- Commit trả thêm `created` (id, thân câu, độ khó, nguồn độ khó) để màn Hoàn tất hiện nội dung câu và nhãn "AI đề xuất" thay vì "Câu vừa tạo 1…"; `createdIds` giữ nguyên cho tương thích.
- Đo AI thật (qwen3:4b-instruct qua Ollama cục bộ, DB test): đề xuất độ khó 6 câu trong 1,9 s; đề xuất môn ~5,5 s lần đầu, chọn đúng "Học máy và khoa học dữ liệu" trong 4 môn ở 3/3 lần.

## D113 — Bố cục gọn cho màn Upload câu hỏi (2026-11-19)

- Lý do: bản ba bước của Codex xếp mọi khối thành một cột rộng hết khung, nhiều khoảng trắng; người dùng yêu cầu thiết kế lại theo taste-skill.
- Áp dụng từ taste-skill (`docs/design-refs/taste-skill/system.md`): một thang khoảng cách 4/8/12/16/24, chữ đọc tối đa ~62 ký tự, một kiểu nút, viền mảnh, không chữ dưới 12px, nút có phản hồi nhấn. Phần trang landing (ảnh, hero, hiệu ứng) không áp dụng cho màn ứng dụng.
- Bước 1: hai cột (tải tệp + dải "Sau khi tải" | bảng cột trong tệp với nút tải mẫu). Bước 2: danh sách dòng bên trái, cột thao tác 340px dính khi cuộn (môn học, AI đề xuất, độ khó, gợi ý cả tệp, nút nhập). Bước 3: dải kết quả một dòng và danh sách câu dạng bảng gọn.
- Dưới 1024px gộp một cột: môn học/độ khó lên đầu, nút nhập dính đáy màn hình.
- Thông báo lỗi dòng bỏ mã kỹ thuật (vd `empty_option:`) khi hiển thị; API giữ nguyên.
- Sửa token `--primary-soft` không tồn tại (khung AI không có nền) bằng `--selected-bg`/`--surface-2` sẵn có, đúng cả sáng và tối.

## D114 — Tách 2 môn thu thập theo nội dung câu hỏi (2026-11-20)

- Lý do: 1.279 câu thu thập chỉ gắn 2 môn rất rộng. Phân tích nội dung: ViCS-MCQ chủ yếu là Cơ sở dữ liệu và Hệ điều hành; AIO-2025 gồm học máy cơ bản, học sâu/thị giác máy tính và NLP.
- Người dùng chọn đổi tên môn cũ thay vì chuyển hết, vì lớp học phần và kỳ thi gắn với môn và đề chỉ lấy câu trong môn của kỳ thi:
  - `COLLECTED-COMPUTER-SCIENCE` → `CSDL` "Cơ sở dữ liệu" (giữ 816 câu, 1 lớp, 1 kỳ thi); môn mới `HDH` "Hệ điều hành" (265 câu).
  - `COLLECTED-AI-MACHINE-LEARNING-DATA-SCIENCE` → `DL-CV` "Học sâu & Thị giác máy tính" (84 câu, 4 lớp, 11 kỳ thi); môn mới `ML-CB` "Học máy cơ bản" (66), `NLP` "Xử lý ngôn ngữ tự nhiên" (37).
- Phân loại bằng từ khóa trong thân câu và phương án (`scripts/split-collected-subjects.ts`); câu AIO không rõ dùng module gốc của dữ liệu. Câu không khớp từ khóa nào ở ViCS mặc định là CSDL (đã rà mẫu: hầu hết là hệ tiên đề Armstrong/phụ thuộc hàm).
- Không chuyển: 11 câu đã nằm trong đề (ExamSelection/ExamQuestion) và câu tự soạn/AI sinh. Giảng viên của môn cũ được phân công thêm môn mới.
- Đổi cả mã môn để chạy lại `import-collected-bank.ts` không đổi tên ngược. Hệ quả: chạy lại script đó sẽ tạo môn `COLLECTED-…` rỗng (câu đã có bị bỏ qua theo source+externalId). `demo-exam-flow.ts` dùng mã `DL-CV`.
- Phân loại tự động có thể lệch vài câu; giảng viên đổi môn từng câu ở trình soạn câu hỏi. Khôi phục: `backups/examai_before_subject_split_20261120.dump`.
- Chưa xóa môn rác `DSA-1`, `DUMMY1` (0 câu), `FLOW-1789745315501` (1 câu, 1 lớp).

## D115 — Nhập câu hỏi Word bằng parser xác định (2026-11-26)

- Dùng `mammoth.convertToHtml` cùng ánh xạ `u => u`, `detectKind`, `DocumentReadError` và `tablesFromHtml` có sẵn. Không thêm thư viện, gọi AI hay gửi học liệu ra ngoài. Parser xuất `RawQuestion`; `reviewRow`/`normalize` vẫn chịu trách nhiệm kiểm tra dữ liệu và sửa dấu cách như các định dạng cũ.
- Nếu có bảng nhận diện được cột `question`/`Câu hỏi`, đọc các bảng phù hợp theo thứ tự xuất hiện; bỏ bảng trang trí không có cột câu hỏi. Nếu có dữ liệu bảng phù hợp thì ưu tiên bảng, không ghép thêm câu văn bản trong cùng tệp để tránh nhập trùng. Nếu không có dữ liệu bảng phù hợp, đọc các đoạn văn ngoài bảng. Không chỉ chọn bảng lớn nhất vì bảng trang trí có thể lớn hơn bảng câu hỏi.
- Đáp án tường minh ưu tiên hơn dấu `*`, tiếp theo là đúng một phương án được in đậm hoặc gạch chân toàn bộ, kể cả nhãn A.–D. và các dòng tiếp nối. Nhiều dấu sao hoặc nhiều phương án cùng được định dạng sẽ để thiếu đáp án; không chọn ngẫu nhiên. Đáp án tường minh sai/rỗng được giữ để Rà soát báo lỗi, không lấy dấu hiệu cấp thấp hơn thay thế.
- Giữ nguyên câu thiếu phương án/đáp án và metadata nguồn; ô đáp án trống không chuyển thành A. Đáp án chữ A–D chuyển thành 0–3; số ngoài phạm vi giữ lại để luồng kiểm tra hiện tại xử lý. Độ khó tiếng Việt/Anh được ánh xạ EASY/MEDIUM/HARD, không tự đoán độ khó còn thiếu.
- Mẫu Word dùng builder riêng với `docx` đã có; không thay đổi builder bảng dùng chung hoặc mẫu Excel/CSV. Giữ nguyên giới hạn dung lượng, số câu, quyền giảng viên, CSRF và nhập PENDING. Cho nhóm nút tải mẫu xuống dòng vì có thêm nút Word.
- Fixture chỉ chứa câu mạng máy tính tổng hợp trong `output/question-import/docx/`; không sửa `data/mcq_unified.*`. Đánh số tự động bằng chức năng danh sách của Word chưa được tái tạo; mẫu dùng số viết trực tiếp để parser nhận đúng các dấu mở đầu đã đặc tả.
- **Claude bổ sung sau rà soát (2026-11-26):**
  - "1." trần chỉ mở câu mới khi phía sau có phương án A–D trước dòng mở câu kế tiếp; "Câu N"/"Question N" luôn mở câu. Tránh nhận mục đánh số trong học liệu hay các bước trong lời giải thành câu hỏi.
  - Không khối nào có phương án → coi là không phải tệp câu hỏi (báo "Không tìm thấy câu hỏi…") thay vì đưa toàn dòng lỗi vào Rà soát.
  - Dòng đáp án đọc chữ cái đầu: "B", "(B)", "b)", "B. 32".
  - Danh sách đánh số tự động của Word (mammoth trả `<ol>/<li>` không có chữ "Câu 1."/"A."): danh sách cấp 1 có danh sách con → câu (cấp 1) + phương án (cấp 2); danh sách phẳng đúng 4 mục → phương án; khác → câu. Nhãn chèn không tính khi xét in đậm/gạch chân, nên phương án in đậm vẫn là đáp án.
  - Thông báo lỗi đáp án đổi thành "Thiếu hoặc sai đáp án đúng (A–D, hoặc 0–3 trong Excel/CSV)" cho mọi định dạng.
  - Hạn chế còn lại: danh sách tự động phẳng gồm đúng 4 câu hỏi (không có phương án lồng) sẽ bị hiểu là phương án.

## D117 — Gia cố bảo mật và tách cấu hình production (2026-11-26)

- Production dùng Compose độc lập và volume riêng; chỉ Caddy mở 80/443, TRUST_PROXY=2 cho Caddy→nginx→API. Dev giữ nginx ghi đè XFF để không tin header từ client. Migrate job một lần là ngoại lệ restart=no; API không chạy migrate khi RUN_MIGRATIONS=false, dev mặc định giữ hành vi cũ.
- API fail-fast cấu hình production; Swagger opt-in, cookie Host khi Secure. Seed demo bị chặn production; bootstrap tạo một admin bằng mật khẩu ngẫu nhiên, không thêm schema buộc đổi lần đầu trong nhiệm vụ này.
- Parser chạy worker thay Promise.race vì timeout trên event loop không ngắt được parser treo. Production/test có giới hạn ZIP 50 MiB/100:1/10.000 entry, kiểm kích thước thực, timeout 30s/heap 192 MiB/tối đa hai worker; development không áp thêm giới hạn và giữ XLSX reader cũ. XLSX production/test đọc streaming, nạp metadata trước bằng hàm nội bộ ExcelJS 4.4.0 đang khóa; test lại khi nâng thư viện.
- Chưa thay pdf-parse 1.1.1 vì nguy cơ hồi quy text/trang/chunk; tắt eval ở engine hiện hành và ghi kế hoạch nâng riêng trong SECURITY_HARDENING_REPORT.md. Worker không phải sandbox OS.
- CSV/XLSX bảo vệ ô chữ nguy hiểm, giữ kiểu số. Test route guards quét metadata; XSS web chạy DOMPurify trong browser thật qua công cụ sẵn có (CI cài Chromium trước unit), không thêm dependency.
- CSP script self, theme tách tệp, style inline phục vụ style động; backup không chép .env rõ, restic mã hóa/retention theo tag. Chưa chạy production hoặc backup/restore thực, mọi giới hạn và bằng chứng tại docs/SECURITY_HARDENING_REPORT.md.
