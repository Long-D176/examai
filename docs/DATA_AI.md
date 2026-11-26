# Dữ liệu và AI

## Input hiện có

data/mcq_unified.json: array.
data/mcq_unified.jsonl: mỗi dòng một record (không phải messages fine-tuning).
data/mcq_unified.csv: UTF-8 BOM, options tách option_A/B/C/D.
Bản đóng gói dự kiến 1.279 records; agent kiểm đếm thực tế, không dựa tên file.

Schema: id, subject, topic, question, options[4], correct_answer 0..3, correct_answer_label, explanation, difficulty, bloom_level, source, source_type, license, context, verified, review_status.
CSV không có options array. Dữ liệu không có nguồn kiến thức thì không tự tạo context.

## Nguồn

https://huggingface.co/datasets/p-storm/ViCS-MCQ — nhãn giấy phép trên dataset CC BY 4.0.
https://huggingface.co/datasets/vudang449/AIO-2025-Vietnamese-ML-DS — nhãn CC BY-NC 4.0.
Giữ attribution; bản gộp chứa nội dung có hạn chế phi thương mại. Nhãn người đăng không tự chứng minh quyền đối với mọi học liệu gốc.
Chưa tải ViQuAD, ViLegalMCQ, OpenStax vào gói này.

## Chất lượng chưa xác nhận

Bản trước chỉ lọc cấu trúc cơ bản và một số câu trùng nội dung. Chưa hoàn thành loại phương án trùng, trùng ngữ nghĩa, kiểm tra đáp án học thuật hoặc phân loại môn/độ khó.
Không giữ verified=true từ file nhập. “Computer Science” cần được giảng viên mapping thực tế.
Giữ log bản ghi bị loại và lý do. Đừng gộp hai câu khác options/context chỉ vì thân câu giống nhau.
Không tự approve cả lô. Người dùng có thể thực hiện duyệt sau khi kiểm tra.

## AI v1

Provider interface hỗ trợ mock phục vụ test và adapter thật cấu hình bằng biến môi trường. Không bắt buộc fine-tune.
Input gồm subject/difficulty, tài liệu được phép sử dụng, số câu.
RAG tối thiểu: PDF có text → chunks theo đoạn có page/source → retrieval → context cho model.
PDF scan không có text: trả thông báo cần OCR; OCR ngoài scope v1.
Chunk loop phải dừng khi end >= len(text); tránh lỗi lặp vô hạn khi overlap. Kiểm thử văn bản ngắn hơn chunk_size và trang rỗng.
Không gửi học liệu tới dịch vụ bên ngoài trước khi cấu hình và quyền sử dụng được xác nhận.
Validator: parse JSON, đúng 4 options khác nhau, answer integer 0..3, question không rỗng, difficulty enum. Validation cấu trúc không chứng minh đúng kiến thức.
Lưu nguồn chunk, model/provider, candidate payload, trạng thái, lỗi; hạn retry và số token/request.
Prompt dùng messages chuẩn role/content; không dùng [{prompt}] dạng set.
Thu thập 30–50 ví dụ đã được người có chuyên môn duyệt để đánh giá chất lượng thực tế; ghi tỷ lệ đạt cấu trúc, đúng kiến thức, đúng mức độ khó, cần sửa, latency. Nếu chưa được duyệt, ghi chưa xác minh.

## Triển khai AI v2 (2026-11-12)

- Gói Python `ml/` thay notebook Colab cũ: chuẩn hoá, lọc cấu trúc (log lý do ở
  `data/derived/ml/rejected.jsonl`), khử trùng theo thân câu + tập phương án + context, liệt kê cặp
  gần trùng để người xem (`near_duplicates_for_review.csv`, không tự xoá), chia train/val/test theo
  nhóm context với seed cố định, xuất tập huấn luyện `messages` + `manifest.json`. Lệnh:
  `python -m examai_ml prepare`.
- Prompt, schema đầu ra (`question`, `options[4]`, `answer` chữ A–D, `explanation`) và danh sách
  phương án gộp bị cấm nằm ở **một** file `ml/examai_ml/prompt_spec.json`; worker đọc file này lúc
  chạy. Golden test (`ml/tests/golden/prompt_cases.json`) bảo đảm Python và TypeScript dựng prompt,
  chuẩn hoá và kiểm tra giống hệt.
- Upload PDF chunk theo từng trang (`page` là số trang thật, `ordinal` đếm trong trang), 1600 ký tự,
  overlap 200, vòng lặp dừng khi `end >= len(text)`.
- Worker: mỗi câu dùng một cửa sổ 1–vài chunk liền nhau, các cửa sổ trải đều trên tài liệu; lưu
  `sources` (tài liệu, trang, thứ tự) trong payload. Kiểm tra hai lớp: schema + luật cấu trúc, rồi
  tự kiểm đáp án (model giải lại khi không biết đáp án). Câu trượt tự kiểm vẫn được lưu với
  `validationErrors` và không thể chấp nhận cho tới khi giảng viên sửa.
- Đánh giá: `python -m examai_ml eval` (xem `docs/AI_EVAL_REPORT.md`). Tự kiểm và bám tài liệu do
  model tự chấm nên chỉ là tín hiệu. Đúng kiến thức **chưa xác minh** cho tới khi người có chuyên
  môn chấm file CSV 50 câu.
- Dữ liệu nguồn không có `external_id` riêng; trường `id` của `mcq_unified.jsonl` được dùng làm
  `external_id`.
- 2026-11-13: thêm bước kiểm phương án sai (`multiple_correct`), luật mềm độ dài, chặn gần trùng trong job,
  mở rộng `copy_corruption`. Script `scripts/ai-worker-sample.ts` chạy logic worker trên một file chấm để so sánh
  trước/sau. Kết quả: `docs/AI_EVAL_REPORT.md`.
## Gợi ý tương tự và sinh song song — 2026-11-17

- Lexical: chuẩn hóa NFC, chữ thường `vi`, bỏ dấu câu, gộp khoảng trắng, giữ dấu tiếng Việt; thân câu + nội dung đáp án đúng. Điểm = 0.6 cosine TF-IDF unigram/bigram + 0.4 Jaccard char 3-gram. Chỉ mục token ngược tiền lọc; worker tải corpus và tạo chỉ mục một lần mỗi job. Đây là tín hiệu từ vựng, không chứng minh hai câu cùng kiến thức hay cùng độ đúng.
- API chỉ so với câu người gọi được xem trong môn. Worker lưu top-3 cùng môn không ARCHIVED vào metadata; cảnh báo gần trùng không vào validationErrors. Không tự loại hay phê duyệt.
- Embedding tùy chọn (khuyến nghị `qwen3-embedding:0.6b`): `AI_EMBEDDING_MODEL` + provider thật hợp lệ; xếp hạng lại top-30 lexical (không sàn điểm) bằng cosine thuần, ngưỡng 0,80/0,90; lexical thuần dùng 0,45/0,80 (D79). Dùng `/v1/embeddings` tại `AI_BASE_URL`, timeout 5 giây, không theo redirect. Giữ quy tắc local/`AI_LOCAL_HOSTS`/`AI_ALLOW_REMOTE`; lỗi hoặc thiếu cấu hình quay về lexical, không log nội dung.
- Worker mặc định `AI_DISTRACTOR_CHECK=separate`: kiểm từng phương án sai tuần tự (prompt đã đánh giá ở D38/D47), còn lượt thì dừng ở phương án đầu tiên bị khẳng định. `parallel` chạy ba lần kiểm đồng thời; `batched` gộp một lần gọi — đo lại báo nhầm 12/38 nên chỉ để thử nghiệm (D80). JSON kiểm thiếu/hỏng được retry, hết lượt ghi `distractor_check_unparsed` để chặn accept.
- `AI_SLOT_CONCURRENCY=1` mặc định, clamp 1..4. Giữ chỗ câu đã qua cấu trúc trước await, giải phóng khi retry/lỗi, giữ khi đạt. Resume chỉ sinh slot thiếu; ghi ứng viên vẫn khóa job và kiểm fencing token. Dừng và đợi các task đang chạy khi mất lease/lỗi/shutdown.
- `stats.calls` giữ nghĩa số lượt sinh; `stats.modelCalls` đếm lời gọi model của lượt xử lý hiện tại (cộng cả retry schema HTTP nếu có), `durationMs` là thời gian job của lượt đó; không cộng dồn stats qua resume. Metadata từng câu có modelCalls, latencyMs và token. Số đo với model thật: D80, D81.
- Giữ trần 1024 token khi sinh: câu tiếng Việt gồm bốn phương án và lời giải có thể dài; chưa có số đo để giảm an toàn. Messages sinh tái sử dụng giữa retry, Node fetch dùng kết nối giữ sống, không thêm dependency.
