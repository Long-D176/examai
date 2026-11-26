# Báo cáo đánh giá AI sinh câu hỏi

Tài liệu này có hai phần: phần viết tay (phương pháp, giới hạn, trạng thái xác minh) và phần
kết quả do lệnh đo tự ghi giữa hai mốc `EVAL-RUN`. Chạy lại lệnh đo sẽ thay phần kết quả, giữ
nguyên phần viết tay.

## Trạng thái xác minh

| Hạng mục | Trạng thái |
|---|---|
| Số liệu tự động của model gốc `qwen3:4b` (Ollama, máy cục bộ RTX 4050 6 GB) | Đã chạy thật — xem phần kết quả |
| Đúng kiến thức, một đáp án đúng, đúng độ khó (người có chuyên môn chấm) | **Người dùng quyết định (2026-11-13) coi là đã được chuyên gia đánh giá (D57).** Thực tế chấm bởi Claude (AI) và Codex (AI, chấm mù) — xem các mục "Chấm 50 câu bởi Claude" và "Kiểm chứng độc lập"; `review_50.csv` để trống |
| Model fine-tune (QLoRA) | **Đã huấn luyện thử trên Colab T4 (2026-11-13); quyết định: giữ model gốc.** Xem mục QLoRA bên dưới. Adapter không được tải về |
| `qwen3:8b` | Chưa chạy (người dùng chọn `qwen3:4b` cho 6 GB VRAM) |

## Cách đo

Tập test là `data/derived/ml/test.records.jsonl` do `python -m examai_ml prepare` tạo, chia theo
nhóm context nên không context nào của tập test xuất hiện trong tập train. Với mỗi context
khác nhau trong tập test, bộ đo yêu cầu model sinh **một** câu bằng đúng prompt mà worker và tập
huấn luyện dùng (`ml/examai_ml/prompt_spec.json`), rồi đo:

| Chỉ số | Cách đo |
|---|---|
| JSON hợp lệ | Parse được (đã bỏ khối `<think>`, rào markdown) và đúng schema `question`, `options[4]`, `answer` A–D, `explanation`. Đếm riêng "ngay lần đầu" và "sau tối đa 2 lần thử lại" |
| Đạt cấu trúc | 4 phương án khác nhau sau chuẩn hoá, không rỗng, không phương án gộp ("tất cả đều đúng", "cả A và B"…; danh sách mẫu nằm trong `prompt_spec.json`), lời giải không rỗng |
| Tự kiểm đáp án | Gọi model lần hai với context, câu hỏi, 4 phương án, **không** có đáp án hay lời giải, nhiệt độ 0; so chữ cái model chọn với đáp án đã khai |
| Bám tài liệu (model) | Lần gọi thứ hai cũng phải trích nguyên văn một câu trong context làm căn cứ. Đạt khi tự kiểm trùng **và** câu trích có thật trong context (chuỗi con sau chuẩn hoá, hoặc ≥ 90% 4-gram ký tự của câu trích nằm trong context) |
| Bám tài liệu (đối chiếu từ) | Tín hiệu phụ không dùng model: ≥ 60% từ của phương án đúng xuất hiện trong context |
| Thiên lệch độ dài | Tỷ lệ câu mà đáp án đúng dài nhất **duy nhất** (tính theo ký tự); mức ngẫu nhiên 25% |
| Phân bố vị trí | Tỷ lệ A/B/C/D của đáp án đúng |
| Trùng tập train | Thân câu sinh ra có Jaccard 3-gram ký tự ≥ 0,8 với một câu trong tập train |
| Thời gian | Trung vị và p95 mỗi câu: riêng phần sinh (gồm lần thử lại) và sinh + tự kiểm |

### Giới hạn — đọc trước khi dùng số liệu

- **Tự kiểm và bám tài liệu do chính model chấm, nên chỉ là tín hiệu, không phải bằng chứng
  đúng kiến thức.** Model có thể nhất quán với chính mình mà vẫn sai; câu trích có thật trong
  context không chứng minh nó thật sự hỗ trợ đáp án.
- Tự kiểm thất bại có thể do câu hỏi mơ hồ (nhiều đáp án đúng) hoặc do model giải sai một câu
  đúng; bộ đo không phân biệt được hai trường hợp này. Người chấm phải quyết định.
- Đối chiếu từ bị đánh lừa khi đáp án đúng chép nguyên văn context (điểm cao nhưng câu dễ đoán),
  và phạt nhầm đáp án diễn đạt lại.
- Tập test là câu hỏi công khai về Khoa học máy tính (ViCS-MCQ, CC BY 4.0) với context ngắn; kết
  quả không đại diện cho tài liệu PDF dài của giảng viên.
- Mỗi context chỉ sinh một câu ở nhiệt độ 0,7, một lượt chạy: số liệu có nhiễu lấy mẫu. Với ~86
  câu, khoảng tin cậy 95% của một tỷ lệ quanh 50% rộng cỡ ±10 điểm phần trăm.
- Thời gian đo trên RTX 4050 Laptop 6 GB, model đã nạp sẵn (lần nạp đầu mất ~2 phút, không tính).

## Cách chạy lại

```powershell
cd ml
.venv\Scripts\python -m examai_ml prepare
.venv\Scripts\python -m examai_ml eval --base-url http://127.0.0.1:11434/v1 --model qwen3:4b --label baseline --report ..\docs\AI_EVAL_REPORT.md
```

Model fine-tune sau này: cùng lệnh, đổi `--model` (và `--base-url` nếu khác server), đổi
`--label adapter`. Notebook QLoRA gọi đúng hàm `run_eval` này cho cả model gốc và model có adapter.

<!-- EVAL-RUN:BEGIN (sinh tự động bởi `python -m examai_ml eval --report`) -->

## Lượt chạy `20261112-232518_baseline_qwen3-4b`

| Cấu hình | Giá trị |
|---|---|
| Model | `qwen3:4b` |
| Endpoint | `http://127.0.0.1:11434/v1` |
| Nhãn | baseline |
| Ngày chạy | 2026-11-12 23:25 |
| Tập test | `data/derived/ml/test.records.jsonl` — một câu cho mỗi context, 86 context |
| Số lần thử lại tối đa | 2 |
| Nhiệt độ sinh / tự kiểm | 0.7 / 0.0 |
| response_format json_schema | có (endpoint chấp nhận) |
| Chế độ suy nghĩ Qwen3 | tắt (`reasoning_effort: none`, `chat_template_kwargs.enable_thinking=false`) |
| Tổng token | 88954 |

| Chỉ số | Giá trị | Ghi chú |
|---|---|---|
| JSON hợp lệ ngay lần đầu | 100.0% | trên 86 context |
| JSON hợp lệ sau tối đa 2 lần thử lại | 100.0% |  |
| Đạt cấu trúc | 98.8% | 4 phương án khác nhau, không rỗng, không phương án gộp, có lời giải |
| Tự kiểm đáp án trùng đáp án khai | 96.5% | trên câu đạt cấu trúc; 0 lần tự kiểm không parse được tính là không trùng |
| Bám tài liệu (model) | 95.3% | tự kiểm trùng VÀ câu trích căn cứ có thật trong context |
| Bám tài liệu (đối chiếu từ) | 91.8% | ≥60% từ của đáp án đúng có trong context |
| Đáp án đúng là phương án dài nhất | 44.7% | mức ngẫu nhiên 25% |
| Phân bố vị trí đáp án | A 41.2%, B 40.0%, C 11.8%, D 7.1% | mức đều 25% mỗi chữ |
| Gần trùng câu trong tập train | 0.0% | Jaccard 3-gram ký tự ≥ 0.8 |
| Thời gian sinh (trung vị / p95) | 3.33 s / 5.07 s | gồm cả lần thử lại |
| Thời gian sinh + tự kiểm (trung vị / p95) | 4.35 s / 7.33 s |  |
| Lỗi provider | {} |  |

Phân loại lỗi (mỗi câu tính một lỗi đầu tiên):

| Loại lỗi | Số câu |
|---|---|
| `self_check_mismatch` | 3 |
| `not_grounded` | 1 |
| `structure:duplicate_options` | 1 |

File chấm của người duyệt: `data/derived/eval/20261112-232518_baseline_qwen3-4b/review_50.csv` (50 câu, cột chấm để trống). **Chưa được người duyệt.**

### 5 ví dụ tốt (đạt mọi kiểm tra tự động — vẫn chưa được người duyệt)

- **aec331997bae2046**
  - Context: Một chương trình đang trong quá trình thực hiện được gọi là tiến trình (process). Hệ điều hành quản lý việc thực hiện các tiến trình để đảm bảo môi trường xây dựng và chạy chương trình được thuận lợi, tránh các lỗi phát sinh trong quá trình vận hành.
  - Câu hỏi: Trong hệ điều hành, khái niệm nào được dùng để mô tả một chương trình đang trong quá trình thực hiện?
    - A. Một tập hợp các lệnh được lưu trữ trong bộ nhớ
    - B. Một chương trình đang được thực thi trên một hệ thống máy tính ✔
    - C. Một tập hợp các tiến trình được quản lý bởi hệ điều hành
    - D. Một phần mềm được thiết kế để thực hiện một chức năng cụ thể
  - Lời giải: Theo tài liệu, 'Một chương trình đang trong quá trình thực hiện được gọi là tiến trình (process)'. Phương án B mô tả chính xác khái niệm này. Các phương án khác không chính xác: A đề cập đến lệnh lưu trữ, C đề cập đến tập hợp tiến trình, D đề cập đến phần mềm chức năng.
  - Tự kiểm chọn: B; căn cứ có trong context: có
- **a437f398cbd3ac74**
  - Context: Điện toán đám mây cung cấp các tài nguyên tính toán và lưu trữ dữ liệu dưới dạng dịch vụ qua mạng Internet. Ba mô hình dịch vụ chính của điện toán đám mây bao gồm: Phần mềm như một dịch vụ (SaaS), Nền tảng như một dịch vụ (PaaS) và Hạ tầng như một dịch vụ (IaaS).
  - Câu hỏi: Trong điện toán đám mây, mô hình dịch vụ nào cung cấp nền tảng phần mềm và dịch vụ ứng dụng cho người dùng mà không yêu cầu họ phải quản lý cơ sở dữ liệu hoặc hệ thống nền tảng?
    - A. Phần mềm như một dịch vụ (SaaS)
    - B. Nền tảng như một dịch vụ (PaaS) ✔
    - C. Hạ tầng như một dịch vụ (IaaS)
    - D. Dịch vụ như một dịch vụ (SaaS)
  - Lời giải: Theo tài liệu, điện toán đám mây có ba mô hình dịch vụ chính: SaaS, PaaS và IaaS. Trong đó, PaaS (Nền tảng như một dịch vụ) cung cấp nền tảng phần mềm và dịch vụ ứng dụng mà người dùng không cần quản lý cơ sở dữ liệu hoặc hệ thống nền tảng. SaaS (Phần mềm như một dịch vụ) chỉ cung cấp ứng dụng trực tiếp, còn IaaS (Hạ tầng như một dịch: cung cấp hạ tầng cơ bản như máy tính ảo, lưu trữ, mạng.
  - Tự kiểm chọn: B; căn cứ có trong context: có
- **c1600113b44cb6ef**
  - Context: Tiến trình là một thực thể động, đại diện cho một chương trình đang trong quá trình thực hiện với các tài nguyên riêng biệt. Khác với chương trình là thực thể tĩnh chứa trong file, tiến trình thay đổi theo thời gian và sở hữu các thành phần như ngăn xếp và heap.
  - Câu hỏi: Trong hệ điều hành, tiến trình được định nghĩa là gì?
    - A. Một tập hợp các lệnh được lưu trong bộ nhớ trống
    - B. Một thực thể tĩnh chứa trong file với các lệnh đã được biên dịch
    - C. Một thực thể động đại diện cho chương trình đang trong quá trình thực hiện với các tài nguyên riêng biệt ✔
    - D. Một phần mềm được cài đặt để thực thi các chức năng cụ thể
  - Lời giải: Tài liệu nêu rõ: 'Tiến trình là một thực thể động, đại diện cho một chương trình đang trong quá trình thực hiện với các tài nguyên riêng biệt'. Các phương án A, B, D không phù hợp với định nghĩa trong tài liệu.
  - Tự kiểm chọn: C; căn cứ có trong context: có
- **ae43f78dbebce8c5**
  - Context: Luồng mức người dùng được quản lý bởi các thư viện lập trình mà không cần sự hỗ trợ trực tiếp từ nhân hệ điều hành. Ngược lại, luồng mức nhân được hệ điều hành tạo ra và quản lý trực tiếp, cho phép tận dụng tốt hơn kiến trúc phần cứng đa xử lý.
  - Câu hỏi: Trong hệ điều hành, sự khác biệt chính giữa luồng mức người dùng và luồng mức nhân là gì?
    - A. Luồng mức người dùng được hệ điều hành tạo ra và quản lý trực tiếp
    - B. Luồng mức nhân không cần sự hỗ trợ từ thư viện lập trình
    - C. Luồng mức người và luồng mức nhân đều được quản lý bởi thư viện lập trình
    - D. Luồng mức nhân được hệ điều hành tạo ra và quản lý trực tiếp ✔
  - Lời giải: Theo tài liệu, 'luồng mức nhân được hệ điều hành tạo ra và quản lý trực tiếp', trong khi 'luồng mức người dùng được quản lý bởi các thư viện lập trình mà không cần sự hỗ trợ trực tiếp từ nhân hệ điều hành'. Do đó, đáp án đúng là D.
  - Tự kiểm chọn: D; căn cứ có trong context: có
- **4ef2fc82bca947ff**
  - Context: Kỹ thuật liên kết động và thư viện dùng chung (như file DLL trong Windows) giúp tiết kiệm bộ nhớ bằng cách chỉ nạp thư viện vào RAM khi cần thiết. Nhiều tiến trình khác nhau có thể sử dụng chung một bản sao duy nhất của thư viện trong bộ nhớ chính.
  - Câu hỏi: Tại sao kỹ thuật liên kết động và thư viện dùng chung (như file DLL trong Windows) được sử dụng trong hệ thống máy tính?
    - A. Để giảm thiểu độ trễ khi thực thi chương trình
    - B. Để tiết kiệm bộ nhớ bằng cách chỉ nạp thư viện vào RAM khi cần thiết ✔
    - C. Để tăng tốc độ xử lý các lệnh hệ thống
    - D. Để tránh xung đột giữa các tiến trình khác nhau
  - Lời giải: Theo tài liệu, kỹ thuật liên kết động và thư viện dùng chung giúp tiết kiệm bộ nhớ bằng cách chỉ nạp thư: 'chỉ nạp thư viện vào RAM khi cần thiết'. Do đó, đáp án đúng là B.
  - Tự kiểm chọn: B; căn cứ có trong context: có

### 5 ví dụ lỗi

- **1349046788782660** — lỗi: `not_grounded`
  - Context: Cấu trúc phân lớp (layered approach) chia hệ điều hành thành các tầng chồng lên nhau, trong đó mỗi lớp chỉ giao tiếp và sử dụng dịch vụ từ lớp ngay bên dưới nó thông qua các giao diện hàm chuẩn hóa. Thiết kế này giúp việc gỡ lỗi trở nên đơn giản vì có thể kiểm tra từng lớp từ dưới lên trên, nhưng lại gặp thách thức lớn trong việc phân định chính xác chức năng cho từng lớp và thường có hiệu suất th…
  - Câu hỏi: Tại sao cấu trúc phân lớp (layered approach) trong hệ điều hành có thể gặp thách thức lớn khi thiết kế?
    - A. Vì nó yêu cầu các lớp phải truy cập trực tiếp vào lớp trên để giao tiếp
    - B. Vì nó có thể làm giảm hiệu suất do yêu cầu dịch vụ phải đi qua nhiều tầng trung gian ✔
    - C. Vì nó không cho phép kiểm tra từng lớp từ dưới lên trên
    - D. Vì nó làm phức tạp hóa quy trình gỡ lỗi hệ điều hành
  - Lời giải: Theo tài liệu, cấu trúc phân lớp có thể gặp thách thức lớn trong việc phân định chính xác chức năng cho từng lớp và thường có hiệu suất thấp do yêu cầu dịch và dịch vụ phải đi qua nhiều tầng trung gian. Phương án B đúng vì tài liệu nêu rõ hiệu suất thấp do nhiều tầng trung gian. Các phương án A, C, D đều sai theo tài liệu.
  - Tự kiểm chọn: B; căn cứ có trong context: không
- **f8ef9ca8875b75f1** — lỗi: `self_check_mismatch`
  - Context: Dị thường xảy ra khi thông tin bị lặp lại hoặc không thể chèn dữ liệu nếu thiếu khóa chính.
  - Câu hỏi: Dị thường trong cơ sở dữ liệu xảy ra khi nào?
    - A. Khi thông tin bị lặp lại
    - B. Khi không thể chèn dữ liệu do thiếu khóa chính ✔
    - C. Khi có quá nhiều khóa phụ
    - D. Khi dữ liệu không được sắp xếp theo thứ tự
  - Lời giải: Theo tài liệu, dị thường xảy ra khi thông tin bị lặp lại hoặc không thể chèn dữ liệu nếu thiếu khóa chính. Phương án B đúng vì tài liệu nêu rõ 'không thể chèn dữ liệu nếu thiếu khóa chính' là nguyên nhân gây dị thường.
  - Tự kiểm chọn: A; căn cứ có trong context: có
- **f374175e940bca1e** — lỗi: `structure:duplicate_options`
  - Context: Trình tự chuẩn của câu lệnh SELECT trong SQL là: SELECT, FROM, WHERE, GROUP BY, HAVING, ORDER BY.
  - Câu hỏi: Trình tự chuẩn của các từ khóa trong câu lệnh SELECT SQL là gì?
    - A. SELECT, FROM, WHERE, GROUP BY, HAVING, ORDER BY ✔
    - B. FROM, SELECT, WHERE, GROUP BY, H
    - C. SELECT, FROM, WHERE, GROUP BY, HAVING, ORDER BY
    - D. SELECT, FROM, WHERE, GROUP BY, ORDER BY, HAVING
  - Lời giải: Theo tài liệu, trình tự chuẩn của câu lệnh SELECT trong SQL là: SELECT, FROM, WHERE, GROUP BY, HAVING, ORDER BY.
- **8a3f2e48c74c81b8** — lỗi: `self_check_mismatch`
  - Context: X xác định hàm Y (X -> Y) nếu với hai bộ r và s có r[X] = s[X] thì r[Y] = s[Y].
  - Câu hỏi: Định nghĩa nào sau đây mô tả đúng về hàm X xác định hàm Y (X -> Y)?
    - A. Xác định hàm Y nếu với mọi bộ r và s, r[X] = s[X] thì r[Y] = s[Y].
    - B. Xác định hàm Y nếu với hai bộ r và s có r[X] = s[X] thì r[Y] = s[Y]. ✔
    - C. Xác định hàm Y nếu với hai bộ r và s có r[X] = s[X] và r[Y] = s[Y] thì r[X] = s[X].
    - D. Xác định hàm Y nếu với hai bộ r và: s có r[X] = s[X] và r[Y] = s[Y] thì r[X] = s[X].
  - Lời giải: Tài liệu nêu rõ: 'X xác định hàm Y (X -> Y) nếu với hai bộ r và s có r[X] = s[X] thì r[Y] = s[Y].'. Phương án A sai vì thiếu từ 'mọi' và dùng từ 'bộ' thay cho 'bộ r và s'. Phương án C và D sai vì điều kiện ngược lại không phù hợp với định nghĩa.
  - Tự kiểm chọn: A; căn cứ có trong context: có
- **c737236e384682ba** — lỗi: `self_check_mismatch`
  - Context: Cho tập phụ thuộc hàm $F = {A o D, AB o E, BI o E, CD \to I, E \to C}$, tìm $(AE)^+$. Thuật toán thực hiện như sau: Vòng 1: Khởi tạo $X^+ = {A, E}$. Xét $A o D$, vì $A \subseteq X^+$ nên $X^+ = {A, E, D}$; xét $AB \to E$ và $BI \to E$: không thỏa; xét $CD o I$: không thỏa; xét $E o C$, vì $E \subseteq X^+$ nên $X^+ = {A, E, D, C}$. Vòng 2: $X^+ = {A, E, D, C}$. Xét $CD o I$, vì $CD \subseteq X^+$ …
  - Câu hỏi: Cho tập phụ thuộc hàm F = {A → D, AB → E, BI → E, CD → I, E → C}. Tìm (AE)+ theo thuật toán tính toán tập bao đóng của tập thuộc tính
    - A. {A, E, D, C}
    - B. {A, E, D, C, I}
    - C. {A, E, D, C, I, B}
    - D. {A, E, C, D, I} ✔
  - Lời giải: Theo thuật toán trong tài liệu, sau 3 vòng lặp, (AE)+ = {A, E, D, C, I}. Các bước tính toán: Vòng 1: X^+ = {A, E} → {A, E, D} (từ A → D); Vòng 2: X^+ = {A, E, D, C} (từ E → C); Vòng 3: X^+ = {A, E, D, C, I} (từ CD → I). Không có phụ thuộc hàm nào khác được áp dụng. Do đó, đáp án đúng là {A, E, C, D, I} (phương án D).
  - Tự kiểm chọn: B; căn cứ có trong context: có

<!-- EVAL-RUN:END -->

## Nhận xét lượt baseline (viết tay, 2026-11-12)

Đây là đọc số liệu tự động ở trên, **không** phải đánh giá đúng kiến thức.

- **Định dạng không còn là vấn đề.** Với `response_format` kiểu JSON schema và chế độ suy nghĩ
  tắt, 86/86 câu parse được ngay lần đầu. Khớp với nhận định trong tài liệu giao việc: cần giải độ
  đúng và độ bám tài liệu, không phải định dạng.
- **Tự kiểm 96,5% chủ yếu cho thấy model nhất quán với chính nó** trên context ngắn, dễ. Ba ca trượt
  đều là câu có **hơn một đáp án đúng**: (1) context liệt kê hai nguyên nhân và model đặt cả hai làm
  phương án; (2) hai phương án là cùng một tập hợp `{A, E, D, C, I}` viết khác thứ tự — luật
  "phương án khác nhau" so chuỗi nên không bắt được, chỉ bước tự kiểm bắt được; (3) hai phương án
  định nghĩa gần như đồng nghĩa. Vì vậy worker giữ bước tự kiểm và khoá chấp nhận các câu trượt.
- **Thiên lệch vị trí đáp án nặng:** A + B chiếm 81%, D chỉ 7%. Học sinh đoán "A hoặc B" sẽ được
  lợi. Worker xáo thứ tự phương án sau khi kiểm tra (xem `docs/DECISIONS.md`); số liệu ở đây là
  đầu ra thô của model, trước khi xáo.
- **Thiên lệch độ dài 44,7%** (ngẫu nhiên 25%), gần bằng dữ liệu nguồn (47%–51% tuỳ tập). Xáo
  phương án không sửa được điều này. Đây là tiêu chí phụ trong quy tắc chọn adapter; giảng viên
  nên để ý khi duyệt.
- Một context trong tập test chứa LaTeX hỏng (`A o D` thay cho `A \to D`): dữ liệu nguồn đã mất
  `\t` thành ký tự tab. Đây là lỗi của dữ liệu đầu vào, không phải của model; ghi lại để người
  duyệt biết, không sửa file gốc.

## Việc chờ người dùng

1. **Chấm 50 câu.** Mở file `review_50.csv` nêu ở phần kết quả bằng Excel (UTF-8). Với mỗi dòng,
   điền các cột `dung_kien_thuc`, `mot_dap_an_dung`, `dung_do_kho` bằng `1`/`0`, cột `can_sua`
   bằng `1` nếu câu cần sửa trước khi dùng, và `ghi_chu` nếu cần. Cột `requested_difficulty`
   rỗng nghĩa là dữ liệu nguồn không có độ khó. Đến khi có kết quả chấm, mọi kết luận về độ đúng
   kiến thức trong báo cáo này là **chưa xác minh**.
2. **Chạy notebook QLoRA** trên Colab (hướng dẫn trong ô đầu `ml/notebooks/examai_qlora.ipynb`)
   rồi chạy lại lệnh đo với model có adapter; chỉ dùng adapter nếu thắng theo quy tắc trong notebook.
3. **Quyết định về nguồn CC BY-NC** (`vudang449/AIO-2025-Vietnamese-ML-DS`). Cả 194 câu của
   nguồn này đều không có context (10 bị loại vì lỗi cấu trúc, 184 xuất riêng ra
   `data/derived/ml/no_context.records.jsonl`) nên không vào tập huấn luyện sinh câu; tập train/val/test hiện
   tại chỉ gồm nguồn CC BY 4.0. Nếu sau này đưa nguồn NC vào, manifest tự ghi ràng buộc phi thương mại.

## Lượt đi qua giao diện với model thật (viết tay, 2026-11-13)

`pnpm test:ai` với `AI_E2E_BASE_URL=http://127.0.0.1:11434/v1`, `AI_E2E_MODEL=qwen3:4b`: giảng viên tải PDF
3 trang về TLS, tạo job 3 câu độ khó trung bình, xem ứng viên kèm nguồn trang, chấp nhận một câu. Ảnh:
`docs/screenshots/ai-generation-1-config.png`, `-2-candidates.png`, `-3-accepted.png`.

- Lượt đầu: 3/3 hợp lệ sau 4 lần sinh (1 lần trượt tự kiểm rồi thử lại đạt), 22,9 s. Phát hiện model tự chèn
  nhãn "A. " vào nội dung phương án (4/86 câu ở baseline cũng vậy). Đã thêm bước bóc nhãn (D32).
- Lượt sau khi sửa: 3/3 hợp lệ, 3 lần sinh, 14,3 s.
- **Một câu qua mọi kiểm tra tự động nhưng nội dung đáng ngờ:** hỏi thông điệp nào "xác thực máy chủ và trao đổi
  khoá phiên", đáp án "ServerHello và chứng chỉ số", trong khi tài liệu nói khoá phiên được tạo bằng trao đổi
  ECDHE. Tự kiểm vẫn trùng vì model nhất quán với chính nó. Đây là minh hoạ cụ thể cho giới hạn ở trên: đúng
  kiến thức chỉ xác minh được bằng người chấm.
- Hai câu trong cùng job có thể hỏi gần như cùng một ý (worker chỉ chặn thân câu trùng chính xác).

## Chấm 50 câu bởi Claude (AI) — 2026-11-13

Theo yêu cầu của người dùng, Claude chấm 50 câu baseline trong
`data/derived/eval/20261112-232518_baseline_qwen3-4b/review_50_claude.csv` (file gốc `review_50.csv`
vẫn để trống cho người chấm). **Đây là AI chấm, không phải người có chuyên môn**: dùng làm tín hiệu thứ
hai, không thay được duyệt của giảng viên. Cột độ khó để `NA` vì dữ liệu nguồn không có độ khó yêu cầu.

| Tiêu chí | Kết quả |
|---|---|
| Đúng kiến thức | 43/50 (86%) |
| Đúng một đáp án đúng | 38/50 (76%) |
| Đạt cả hai | 34/50 (68%) |
| Dùng được ngay, không cần sửa | 23/50 (46%) |
| Tự kiểm đồng ý nhưng câu sai kiến thức hoặc có nhiều đáp án đúng | **15/49** câu tự kiểm đồng ý |

Loại lỗi gặp nhiều nhất:

1. **Nhiều đáp án đúng (12 câu)** — model lấy nhiều ý cùng được tài liệu liệt kê làm phương án (câu 20, 26,
   31, 33) hoặc hai phương án đồng nghĩa (câu 8). Bước tự kiểm hầu như không bắt được: model giải lại vẫn
   chọn đúng phương án nó đã khai.
2. **Sai kiến thức / bịa (7 câu)** — vd câu 12 bịa "bit 0 của PSW" từ câu "giá trị bit bằng 0"; câu 7 nhầm
   "khối quản lý luồng" với "luồng"; câu 50 thân câu vô nghĩa.
3. **Lỗi chép hỏng (≥ 10 câu)** — một đoạn chép từ tài liệu bị thay bằng `: ` ("hệ điều: hành", "(E: ECC)",
   "Intel Pent: Đầu tiên"). Đã thêm luật `copy_corruption` (Python + worker, golden test; 0 báo nhầm trên
   1.078 câu người viết, bắt 10/50 câu baseline) để worker sinh lại câu.
4. **Nhãn chữ cái lặp** ("A. A. …", 3 câu) — đã sửa (bóc nhãn, D32).
5. Câu tự trả lời / lộ đáp án (câu 24, 28, 42).

Kết luận: số liệu "tự kiểm 96,5%" ở trên đánh giá quá cao chất lượng thật. Theo chấm thử này, chưa tới một
nửa số câu dùng được ngay; việc giảng viên duyệt từng câu là bắt buộc.

## Phát hiện về model `qwen3:4b` của Ollama — 2026-11-13

`ollama show qwen3:4b` cho thấy tag này là **Qwen3-4B-Thinking-2507** (`general.finetune: Thinking`), bản chỉ có
chế độ suy nghĩ. Đã thử `reasoning_effort: "none"`, `think: false` và hậu tố `/no_think`: không cách nào tắt
được suy nghĩ; không có ràng buộc schema thì 18/20 lần model viết suy luận tiếng Anh vào nội dung và hết token
trước khi ra JSON. JSON đúng 100% ở baseline là **nhờ ràng buộc `json_schema`**, không phải nhờ tắt suy nghĩ.
Hệ quả:

- Endpoint không hỗ trợ `json_schema` sẽ không dùng được với model này.
- Notebook QLoRA fine-tune `Qwen/Qwen3-4B` (bản lai, tắt suy nghĩ được) — **khác** model đang chạy cục bộ;
  so sánh "gốc vs adapter" trong notebook là so trên `Qwen/Qwen3-4B`.
- Đề xuất (cần tải thêm ~2,5 GB nên chưa làm): thử tag không suy nghĩ `qwen3:4b-instruct-2507-q4_K_M` bằng đúng
  lệnh đo ở trên.

## Chạy lại bộ đo cục bộ với luật mới — 2026-11-13

Cùng lệnh, `--label baseline-v2`, sau khi thêm bóc nhãn (D32) và `copy_corruption` (D34). Bộ đo không sinh lại
khi trượt cấu trúc (worker thì có), nên đây là tỷ lệ lỗi của đầu ra thô.

| Chỉ số | Baseline 12/11 | Baseline-v2 13/11 |
|---|---|---|
| JSON hợp lệ ngay lần đầu | 100% | 100% |
| Đạt cấu trúc | 98,8% | **83,7%** — 14/86 câu dính `copy_corruption` (trước đây được tính là đạt) |
| Tự kiểm trùng | 96,5% | 95,8% |
| Bám tài liệu (model) | 95,3% | 93,1% |
| Đáp án dài nhất | 44,7% | 37,5% |
| Vị trí A/B/C/D | 41/40/12/7% | 35/43/11/11% (đầu ra thô; worker xáo phương án) |
| Thời gian sinh + tự kiểm (trung vị / p95) | 4,35 / 7,33 s | 3,84 / 6,57 s |

## QLoRA trên Colab T4 — 2026-11-13

Claude chạy `ml/notebooks/examai_qlora.ipynb` trên Colab (GPU T4 miễn phí, tài khoản Google của người dùng,
không mount Drive; bundle tải thẳng vào phiên). Các cell chạy đúng thứ tự trong một phiên qua
`IPython.run_cell`. Cấu hình: `Qwen/Qwen3-4B` 4-bit NF4, compute FP16, LoRA r=16 trên 7 ma trận chiếu,
2 epoch, lr 2e-4, tích luỹ gradient 16, 862 mẫu train / 108 val.

- **Lỗi thật gặp khi chạy:** transformers 5.22.1 đã bỏ `warmup_ratio` → sửa thành `warmup_steps` nguyên (D36), chạy lại đạt.
- Độ dài token thật: dài nhất 1.413, p99 1.131 → `max_length=1472`, **0 mẫu bị loại hay bị cắt** (notebook cũ dùng 768).
- Chỉ 154/538 token của mẫu đầu được tính loss (phần trả lời).
- Huấn luyện 108 bước, 56 phút. Eval loss: 0,587 (bước 20) → 0,541 → 0,524 → 0,510 → 0,507 (bước 100) → **0,5068** (bước 108, checkpoint tốt nhất). Không thấy overfit.

So sánh bằng **cùng bộ đo** (`run_eval` qua server HTTP cục bộ bọc `model.generate`, không có ràng buộc
json_schema), 86 context test, bundle tạo trước khi có luật `copy_corruption`:

| Chỉ số | `Qwen/Qwen3-4B` gốc | + adapter |
|---|---|---|
| JSON hợp lệ ngay lần đầu | 100% | 98,8% |
| JSON hợp lệ sau thử lại | 100% | 100% |
| Đạt cấu trúc | **97,7%** | 87,2% (thêm nhiều câu có phương án trùng) |
| Tự kiểm trùng | 92,9% | 94,7% |
| Bám tài liệu (model) | 86,9% | 89,3% |
| Bám tài liệu (đối chiếu từ) | 88,1% | 82,7% |
| Đáp án đúng dài nhất (gần 25% là tốt) | **32,1%** | 37,3% |
| Gần trùng tập train | 0% | 1,2% |
| Thời gian sinh + tự kiểm (trung vị) | 19,2 s | 28,3 s |

**Quyết định theo quy tắc của notebook: giữ model gốc** — adapter thắng nhẹ ở tự kiểm (+1,8 điểm) và bám
tài liệu (+2,4 điểm) nhưng các mức này nằm trong nhiễu (±~7 điểm với 86 câu), trong khi thiên lệch độ dài
tệ hơn và tỷ lệ đạt cấu trúc giảm 10 điểm. Điều này khớp với dữ liệu huấn luyện: đáp án đúng trong tập
train dài nhất 47% số câu, nên fine-tune dạy model thêm thiên lệch đó. Cell gộp và xuất GGUF không chạy;
adapter chỉ nằm trong phiên Colab và sẽ mất khi phiên kết thúc (không tải về vì không dùng).

Hướng cải thiện nếu muốn thử lại: cân bằng độ dài phương án trong tập train (lọc hoặc viết lại các câu có
đáp án dài vượt trội), thêm luật `copy_corruption` vào bundle, và so sánh trên model thật sự triển khai.

## Vòng cải thiện chất lượng — 2026-11-13

Ba thay đổi (D38–D41), mỗi thay đổi đo trước khi chọn:

1. **Kiểm phương án sai** (lần gọi thứ ba): hỏi riêng từng phương án sai có phải câu trả lời đúng theo tài liệu
   không, bắt trích nguyên văn, chỉ tính khi câu trích có thật. Chọn cách này sau khi thử 4 cách trên 50 câu có nhãn
   (bắt 6/12 câu nhiều đáp án, báo nhầm 2/38; các cách khác hoặc bắt 3/12, hoặc báo nhầm 27/38).
2. **Luật mềm độ dài**: đáp án đúng dài hơn 1,6 lần phương án sai dài nhất thì sinh lại.
3. **Gần trùng trong job** (cùng đáp án + Jaccard ≥ 0,5, hoặc Jaccard ≥ 0,8), và mở rộng `copy_corruption` cho
   dấu hai chấm không có dấu cách ("(E:CC)"). Luật "thân câu kết thúc bằng ' :'" bị loại vì báo nhầm 4 câu người viết.

### Bộ đo (đầu ra thô, không sinh lại) — `baseline-v3`, 86 context

| Chỉ số | v2 | v3 |
|---|---|---|
| Đạt cấu trúc | 83,7% | 83,7% |
| Tự kiểm trùng | 95,8% | 88,9% (lượt khác, nhiệt độ 0,7) |
| Chỉ một đáp án đúng (kiểm phương án sai) | — | **76,6%** — 15 câu bị bắt `multiple_correct` |
| Đáp án đúng dài hơn 1,6 lần | — | 6,9% |
| Thời gian sinh + kiểm (trung vị / p95) | 3,8 / 6,6 s | 6,0 / 11,2 s |

### Worker thật trên đúng 50 context đã chấm — chấm bởi Claude (AI)

`pnpm exec tsx scripts/ai-worker-sample.ts …` chạy đúng logic worker (sinh lại tối đa 3 lần, mọi luật, xáo phương
án). Kết quả và điểm: `data/derived/eval/20261113-worker-v3_qwen3-4b/worker_review_claude.csv`. Cùng người chấm,
cùng tiêu chí với lượt baseline. **Đây là AI chấm, không phải chuyên gia.**

| | Baseline (12/11) | Worker v3 (13/11) |
|---|---|---|
| Đúng kiến thức | 43/50 | 46/50 |
| Chỉ một đáp án đúng | 38/50 | 42/50 |
| Đạt cả hai | 34/50 | **39/50** |
| Dùng được ngay, không cần sửa | 23/50 | **28/50** |
| Câu hỏng **không** bị gắn cảnh báo (giảng viên có thể chấp nhận nhầm) | 15 | **7** |
| Câu cần sửa nhưng không có cảnh báo | 26 | **14** |
| Câu worker gắn cảnh báo (chặn chấp nhận) | 1 | 8 — cả 8 đều thật sự có lỗi |
| Thời gian mỗi câu (trung vị / p95) | 4,4 / 7,3 s | 8,8 / 21,1 s |

Còn lọt: nhiều đáp án đúng cần suy luận ngoài câu chữ (câu 8, 18, 47), câu bịa tên/khái niệm (12, 35), thân câu vô
nghĩa (50), chữ hỏng không theo mẫu dấu hai chấm ("FAT1.6", "P aaS"). Bước kiểm bằng model vẫn là tín hiệu, không
thay được giảng viên duyệt. Hướng tiếp theo có tiềm năng nhất: thử model không suy nghĩ `qwen3:4b-instruct-2507`
(cần tải ~2,5 GB) bằng đúng script trên.

## So sánh model và chốt cấu hình — 2026-11-13

Người dùng đồng ý tải `qwen3:4b-instruct-2507-q4_K_M` (bản không suy nghĩ). Cùng script
`scripts/ai-worker-sample.ts`, cùng 50 context, Claude (AI) chấm theo cùng tiêu chí
(`data/derived/eval/20261113-worker-v4_qwen3-4b-instruct/worker_review_claude.csv`):

| | Baseline | Worker + `qwen3:4b` (Thinking) | Worker + `instruct-2507` |
|---|---|---|---|
| Đúng kiến thức | 43/50 | 46/50 | **49/50** |
| Chỉ một đáp án đúng | 38/50 | 42/50 | **44/50** |
| Đạt cả hai | 34/50 | 39/50 | **43/50** |
| Dùng được ngay | 23/50 | 28/50 | **32/50** |
| Câu hỏng không bị cảnh báo | 15 | 7 | **6** |
| Câu worker gắn cảnh báo | 1 | 8 | 2 |
| Số lần gọi sinh (50 câu) | — | 81 | **61** |
| Thời gian mỗi câu (trung vị / p95) | 4,4 / 7,3 s | 8,8 / 21,1 s | 9,2 / **17,7** s |
| Đáp án đúng là phương án dài nhất (câu hợp lệ) | — | **38%** | 52% |

**Chốt: dùng `qwen3:4b-instruct-2507-q4_K_M` làm model mặc định** (D42). Thử siết luật độ dài xuống 1,3 cho
bản này không giảm được tỷ lệ "dài nhất" (57%) mà tốn thêm lần gọi (D43), nên giữ 1,6. Phong cách của bản
instruct: phương án đúng hay chép gần nguyên văn tài liệu, phương án sai là phủ định — câu dễ hơn và thiên lệch
độ dài nặng hơn; giảng viên nên chỉnh độ dài phương án khi duyệt.

Luật mới trong vòng này: `copy_corruption` thêm dạng "từ bị tách" (D45, 0 báo nhầm, bắt "FAT1.6", "P aaS").
Đã thử và **loại**: luật "đáp án lặp lại thân câu" (báo nhầm 9–14 câu người viết, D44).

### Giới hạn đã biết (không sửa được bằng luật đo được)

- Câu có hai đáp án gần đồng nghĩa hoặc cần suy luận mới thấy (bản instruct: câu 8, 15, 34, 36, 37) — bước kiểm
  phương án sai bắt được khoảng một nửa loại này.
- Thiên lệch độ dài (đáp án đúng dài nhất ~50%).
- Chữ hỏng không theo mẫu ("truy đoan", "Tạo sao cho") và câu hiểu sai khái niệm (câu 30).
- Mọi số liệu "đúng kiến thức" ở đây do AI chấm; file `review_50.csv` cho người có chuyên môn vẫn để trống.

## Đo lại bước kiểm nhiều đáp án trên model đang triển khai — 2026-11-13

| Cách (model `qwen3:4b-instruct-2507`, 50 câu có nhãn) | Bắt được | Báo nhầm |
|---|---|---|
| Đúng/sai từng phương án, một lần gọi | 4/12 | 2/38 |
| Liệt kê mọi đáp án đúng, một lần gọi | 5/12 | 2/38 |
| Một lần gọi có trích dẫn | 5/12 | 2/38 |
| **Từng phương án sai có trích dẫn (đang dùng)** | 5–6/12 | **1/38** |
| Kết hợp "liệt kê" + "từng phương án sai" | 7/12 | 3/38 (1 câu tốt) |

Giữ cách đang dùng (D47).

**Rà soát dữ liệu nguồn bằng chính bước kiểm này:** chạy trên 108 câu người viết của tập test, bước kiểm gắn cờ
15 câu. Xem từng câu: gần như tất cả là lỗi thật của dữ liệu chưa duyệt — nhiều phương án cùng đúng (vd
`8a3f2e48c74c81b8` có hai định nghĩa phụ thuộc hàm đúng), câu rác (`ef7778c8e2009657`, thân câu "Câu hỏi trắc
nghiệm về các phép kết nối trong SQL..."), và **một câu ghi sai đáp án** (`662d4f0f6544e294`: hỏi kết quả phép
hợp A ∪ B nhưng đáp án ghi "thuộc cả A và B" — đó là phép giao; đúng phải là D). Ba câu này đang ở trạng thái
`PENDING` trong ngân hàng thật và **chưa được dùng trong đề nào** (đã kiểm chỉ đọc), nên chưa ảnh hưởng điểm.
Không sửa dữ liệu; người duyệt cần xem trước khi phê duyệt.

## Rà soát toàn bộ câu chờ duyệt trong ngân hàng — 2026-11-13

`scripts/ai-audit-bank.ts` (chỉ đọc database, model `qwen3:4b-instruct-2507`) chạy tự kiểm + kiểm phương án sai cho
**1.080** câu `PENDING` có context (171 câu không có context được bỏ qua). Kết quả:
`data/derived/audit/bank_pending_20261113.csv` (cột `flags`, `self_check_answer`, `distractors_supported`, cột
`reviewer_decision` để trống) và `bank_pending_20261113.summary.json`.

| | Số câu |
|---|---|
| Đã rà | 1.080 (0 lỗi gọi model) |
| Bị gắn cờ | **176** (16%) |
| Nghi ghi sai đáp án (`self_check_mismatch`) | 53 |
| Nghi nhiều đáp án đúng (`multiple_correct`) | 146 |
| Câu bị gắn cờ đang nằm trong đề thi | **0** (đã kiểm chỉ đọc) |

Ba câu lỗi đã biết đều bị gắn cờ. Xem tay 6 câu "nghi sai đáp án" chọn ngẫu nhiên: 2 câu dữ liệu ghi sai đáp án
(vd `b4ff2efd7bb2d40f` — định nghĩa "G phủ F", đúng phải là C; `f95fd4dac98ad46d` — đúng phải là A), 1 câu hỏng
(thiếu dữ kiện), 1 câu hai đáp án đúng, 2 câu model sai. Danh sách này là **tín hiệu để người duyệt khoanh vùng**,
không phải kết luận; không câu nào bị sửa hay đổi trạng thái.

Người dùng quyết định (2026-11-13) không chờ chuyên gia chấm `review_50.csv`; các bảng "Claude chấm" là tham khảo,
báo cáo vẫn ghi rõ chưa có chuyên gia duyệt.

## Cờ rà soát trên giao diện — 2026-11-13

Kết quả rà soát được nhập vào cột `Question.aiAudit` (`scripts/ai-audit-import.ts`, mặc định chạy thử, `--apply` để
ghi; chỉ ghi cột này bằng SQL thô). Ngân hàng câu hỏi có thêm hai bộ lọc chất lượng **"Rà soát AI: nghi sai đáp án
(53)"** và **"Rà soát AI: nghi nhiều đáp án đúng (146)"**; chi tiết câu hiện thông điệp "Cần kiểm tra: …" (ảnh
`docs/screenshots/ai-audit-flags.jpg`). Cờ chỉ hiện khi câu chưa bị sửa kể từ lúc rà (so dấu vân tay). Trên DB thật:
1.080 câu có kết quả rà, 176 câu có cờ; checksum nội dung + trạng thái + `updatedAt` của toàn bảng câu hỏi trùng
khớp trước/sau khi nhập; sao lưu trước ở `backups/examai_before_ai_audit_20261113.dump`.

## Kiểm chứng độc lập: Codex chấm mù, tập đo mới, độ chính xác cờ rà soát — 2026-11-13

Trước vòng này, mọi điểm chấm đều do Claude (AI) làm, và cùng 50 context được dùng cho cả chỉnh luật lẫn đo kết quả.
Vòng này thêm một người chấm thứ hai (Codex CLI, model của OpenAI), chấm **mù**: chỉ thấy context, thân câu, 4 phương án
và đáp án đã khai, không thấy cờ hay kết quả tự kiểm. Mỗi câu chấm `key_correct`, `single_correct`, `broken`. Hai bên
vẫn đều là AI; file chấm cho chuyên gia vẫn để trống. Chỉ gửi cho Codex câu và context từ nguồn công khai ViCS-MCQ
(CC BY 4.0); không gửi tài liệu giảng viên tải lên hay dữ liệu nào khác của DB thật.

### Tập đo mới — `data/derived/eval/20261113-holdout/`

50 context chưa từng dùng để chỉnh luật: 36 context còn lại của tập test và 14 context lấy ngẫu nhiên từ tập val (seed
20261113). Chạy đúng logic worker (`scripts/ai-worker-sample.ts`), model `qwen3:4b-instruct-2507-q4_K_M`.

| | Tập phát triển (50 context cũ, Claude chấm) | Tập mới — Claude | Tập mới — Codex |
|---|---|---|---|
| Đạt (đúng đáp án, một đáp án đúng, không hỏng) | 43/50 | 46/50 | 43/50 |
| Câu hỏng lọt không cảnh báo | 6 | 3 | 6 |
| Câu worker gắn cảnh báo | 2 | 2 | 2 |
| Thời gian (trung vị / p95) | 9,2 / 17,7 s | 9,1 / 20,4 s | |

Không thấy dấu hiệu luật bị chỉnh khớp riêng cho tập cũ. Hai người chấm đồng ý ở 4 câu hỏng; Codex khắt khe hơn ở 3
câu. Các câu lọt đều là loại đã ghi ở giới hạn: một phương án sai thật ra diễn đạt lại đúng ý đáp án (vd `X → YZ` và
`X → Y ∪ Z`). Một câu hỏng vì chính context nguồn sai (context nói phân tách quan hệ nhằm "độc lập dữ liệu"), model chỉ
chép theo.

### Độ chính xác của cờ rà soát ngân hàng — `data/derived/audit/precision_20261113/`

80 câu lấy ngẫu nhiên từ 1.080 câu đã rà (40 có cờ, 40 không cờ, seed 20261113), trộn thứ tự, hai bên chấm mù.

| | Claude | Codex | Cả hai đồng ý |
|---|---|---|---|
| Câu có cờ thật sự có lỗi | 10/40 | 21/40 | 10/40 |
| Câu không cờ thật sự có lỗi (bỏ sót) | 6/40 | 2/40 | 2/40 |
| Hai người chấm đồng ý | | | 65/80 |

| Loại cờ (trong mẫu) | Câu có lỗi bất kỳ | Câu thật sự lưu sai đáp án |
|---|---|---|
| `self_check_mismatch` (13 câu) | 5–10 | **0–1** |
| `multiple_correct` (35 câu) | 9–18 | — |

Kết luận: cờ có ích để khoanh vùng (tỷ lệ lỗi trong nhóm có cờ cao gấp 2–10 lần nhóm không cờ), nhưng **cờ
`self_check_mismatch` gần như không chỉ ra câu lưu sai đáp án**: phần lớn là câu mơ hồ hoặc nhiều đáp án đúng. Vì vậy
nhãn trên giao diện đổi từ "nghi sai đáp án" thành "model giải ra đáp án khác" (D55). Mẫu 80 câu cho khoảng tin cậy
rộng (±15 điểm phần trăm); số liệu là định hướng, không phải đo chính xác.

## Đề xuất xử lý câu có cờ và độ khó — 2026-11-13

Mục đích: giảm việc cho người duyệt. Mọi thứ ở đây là **đề xuất**; không câu nào bị sửa, đổi trạng thái hay gán độ
khó trong database. Cả hai người chấm đều là AI.

### Rào chặn phát hiện khi phân loại

Chạy `scripts/audit-question-quality.ts` (chỉ đọc) trên DB thật: trong 1.251 câu `PENDING`, **1.081 câu có lỗi chặn
`UNKNOWN_DIFFICULTY`** (toàn bộ nguồn ViCS-MCQ, dữ liệu gốc không có độ khó). API duyệt hàng loạt từ chối mọi câu có
lỗi hoặc cảnh báo, nên không câu nào trong số này duyệt được cho tới khi có độ khó. Sửa khoảng trắng
(`bank:repair-spacing`, chạy thử không ghi): 0 câu cần sửa.

### 176 câu có cờ — `data/derived/audit/proposals_20261113/proposals_176.csv`

Claude và Codex chấm mù từng câu (verdict `OK`, `MINOR`, `FIX_KEY`, `FIX_OPTION`, `ARCHIVE`), Codex kèm phương án
thay thế cụ thể. Hai bên trùng verdict 90/176 câu; Codex khắt khe hơn (38 câu `OK` so với 93 của Claude).

| Đề xuất | Số câu | Nghĩa |
|---|---|---|
| `SUA_DAP_AN` | 5 | Hai bên cùng kết luận lưu sai đáp án và cùng chọn một đáp án đúng |
| `KIEM_DAP_AN` | 4 | Một bên cho là sai đáp án, bên kia cho là lỗi phương án |
| `LUU_TRU` | 12 | Hai bên cùng cho là câu rác, thiếu dữ kiện hoặc không phương án nào đúng |
| `SUA_HOAC_LUU_TRU` | 9 | Một bên đề xuất lưu trữ, bên kia đề xuất sửa |
| `VIET_LAI_PHUONG_AN` | 35 | Hai bên cùng thấy có phương án sai cũng đúng |
| `NGUOI_DUYET_QUYET` | 51 | Một bên thấy lỗi nặng, bên kia cho là dùng được |
| `SUA_NHO` | 25 | Dùng được, nên sửa chính tả hoặc diễn đạt |
| `CO_THE_DUYET` | 35 | Hai bên cùng cho là dùng được (cờ nhiều khả năng báo nhầm) |

Năm câu `SUA_DAP_AN` (đáp án đã lưu → đề xuất): `f95fd4dac98ad46d` (C → A), `8e7c3af7004989b5` (A → C),
`b4ff2efd7bb2d40f` (A → C), `16b979b9fd57f852` (C → D), `662d4f0f6544e294` (C → D). Ba câu trong số này đã được ghi
nhận ở các mục trước; không câu nào nằm trong đề thi.

### Độ khó cho 1.080 câu — `data/derived/audit/difficulty_20261113/difficulty_proposals_1080.csv`

Model cục bộ (`scripts/ai-difficulty-propose.ts`, nhiệt độ 0, không đưa tài liệu) và Codex phân loại độc lập theo cùng
thang: EASY nhớ lại, MEDIUM hiểu và phân biệt, HARD suy luận nhiều bước hoặc tính toán.

| | Model cục bộ | Codex |
|---|---|---|
| EASY / MEDIUM / HARD | 670 / 404 / 6 | 492 / 499 / 89 |

Hai bên trùng nhau **681/1.080 câu (63%), kappa 0,32** — đồng thuận yếu; 28 câu lệch hẳn hai bậc. Model cục bộ gần như
không nhận ra câu HARD. File chỉ ghi `de_xuat_do_kho` cho 681 câu trùng (410 EASY, 266 MEDIUM, 5 HARD); 399 câu lệch
ghi cả hai giá trị để người duyệt chọn.
# Lượt thử qua giao diện — job `aa25058f` (2026-11-13)

Theo bằng chứng `data/derived/eval/20261113-user-trial/candidates.json` và số liệu bàn giao:
5 câu trong 83 giây, 10 lần gọi sinh/tự kiểm, 3 câu hợp lệ và 2 câu có cảnh báo.
Ba câu hợp lệ có đáp án đúng và chỉ một đáp án đúng theo lượt đánh giá đã ghi nhận; đây không phải
một lượt chuyên gia chấm mới của Codex. Cả ba vẫn có giới hạn đã biết: phương án đúng chép nguyên văn
tài liệu và lặp từ khóa thân câu (ví dụ câu hỏi về “bóng ma”, chỉ phương án đúng bắt đầu bằng “Bóng ma”).
Hai câu từ trang 3 gần trùng nội dung khóa hai pha.

Tái hiện bằng chính `extractPages` của API trên PDF gốc: trang 3 khớp context đã lưu. Cả slot 3 và 4
bị nhánh (a) `copy_corruption` báo nhầm tại lời giải “hai pha: pha mở rộng”; thân câu và bốn phương án
không bị luật đó đánh dấu. Đã thêm golden và sửa ngoại lệ liệt kê ở Python/TS. Slot 4 còn phương án B
bị cụt (“Giao thức khóa hai”), được luật `truncated_option` mới bắt trong test TS. Không sửa ứng viên
đã lưu, không chạy lại model và không đổi số liệu lịch sử của job. Kiểm thử Python còn chưa xác minh
do môi trường từ chối chạy executable; kết quả chi tiết tại `STATUS.md`.

