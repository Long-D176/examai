# ExamAI

Hệ thống thi trắc nghiệm có giao diện tiếng Việt cho kỹ thuật viên, giảng viên và thí sinh, cùng site Admin riêng cho chủ hệ thống (đăng nhập có TOTP): ngân hàng câu hỏi có duyệt, kỳ thi có chống gian lận, chấm điểm, báo cáo, và AI sinh câu hỏi chờ duyệt. Kỹ thuật viên quản lý tài khoản theo vai trò: với giảng viên là môn phụ trách, lớp học phần và quyền duyệt câu hỏi; với sinh viên là mã SV và lớp; có lọc và thao tác hàng loạt (cấp/thu quyền duyệt, thêm môn, thêm vào lớp). Gồm NestJS API, worker, hai React SPA (`apps/web` cho ứng dụng, `apps/owner` cho site Admin), PostgreSQL; chạy bằng Docker Compose.

Tài liệu chi tiết (sản phẩm, kiến trúc, cơ sở dữ liệu, API, vận hành, quyết định, hướng dẫn deploy) nằm trong `docs/`, chỉ giữ ở máy phát triển và không đưa lên GitHub. Trên repo có [hướng dẫn deploy](deploy/README.md) và API mô tả bằng Swagger tại `/api/docs` khi chạy.

## Bắt đầu chạy local

Yêu cầu Node 22+ (`.nvmrc`), pnpm và Docker Desktop đang chạy. Dùng đúng pnpm trong `packageManager` (10.17.1, cũng là bản CI dùng), cài bằng `corepack enable` (đi kèm Node). pnpm 11 cũng tự chuyển về bản này. `node_modules` cài bằng phiên bản pnpm khác sẽ làm pnpm đòi cài lại toàn bộ: chạy `pnpm install --config.confirmModulesPurge=false` một lần.

```powershell
Copy-Item .env.example .env
pnpm install
docker compose up -d --build
pnpm db:migrate
pnpm db:seed
```

Mở http://localhost:5173 hoặc Swagger tại http://localhost:3000/api/docs. Tài khoản demo (chỉ development): `admin@examai.local` (kỹ thuật viên), `lecturer@examai.local`, `student@examai.local`; mật khẩu `Demo123!`. Tài khoản Admin demo `owner@examai.local` chỉ được seed khi đặt `OWNER_TOTP_KEY`.

Các lệnh kiểm tra: `pnpm lint` (tsc + ESLint), `pnpm typecheck`, `pnpm test`, `pnpm build`.

### Kiểm thử cần database riêng

Integration, Playwright và đo tải chỉ chạy trên database có tên kết thúc bằng `_test` (script tự từ chối nếu không), không đụng dữ liệu ở cổng 5173.

```powershell
docker compose exec db psql -U examai -d postgres -c "create database examai_e2e_test"
$env:DATABASE_URL = 'postgresql://examai:examai@localhost:5432/examai_e2e_test?schema=public'
pnpm db:migrate; pnpm db:seed
pnpm test:integration
pnpm exec playwright install chromium   # hoặc đặt $env:PLAYWRIGHT_CHANNEL = 'chrome' để dùng Chrome đã cài
pnpm test:academic; pnpm test:e2e
```

Đo tải không cần k6: chạy một API riêng trên database test rồi `pnpm test:load:node` (`LOAD_STUDENTS`, `LOAD_DURATION_S`, `LOAD_SAVE_INTERVAL_MS`).

```powershell
$env:PORT = '3001'; pnpm --filter @examai/api dev          # cửa sổ 1, cùng DATABASE_URL ở trên
$env:API_ORIGIN = 'http://127.0.0.1:3001'; pnpm test:load:node   # cửa sổ 2
```

Ảnh chụp trong quá trình test được ghi vào `test-results/screenshots/`; ảnh tài liệu nằm trong `docs/screenshots/` (chỉ ở máy phát triển).

Sao lưu: `scripts/backup.ps1` tạo `backups/examai.dump` (kèm `.sha256`, đã kiểm bằng `pg_restore --list`) và `backups/examai.uploads.tar` (PDF gốc trong volume `examai_uploads`). Khôi phục thử vào database tạm, không bao giờ đè dữ liệu đang dùng: `scripts/restore-test.ps1 -BackupFile backups/examai.dump -SourceDatabase examai`. Script so số dòng với database gốc, kiểm bài làm/điểm/snapshot và dừng với exit khác 0 ở bất kỳ bước lỗi nào. Database đích phải có đuôi `_test`.

## Kiểm chứng câu hỏi AI

Với câu mới do worker sinh từ học liệu, giảng viên mở **Kiểm chứng AI** dưới trích đoạn nguồn để xem kết quả theo thứ tự A–D đang hiển thị. Bảng này dùng lại lượt tự giải và kiểm tra phương án nhiễu. Các câu cũ và câu demo thiếu dữ liệu vẫn dùng được. Không cần migration.

Chỉ hiển thị trích dẫn tìm thấy trong học liệu sau chuẩn hóa khoảng trắng và Unicode. Trích dẫn khớp chưa chứng minh suy luận đúng. Cảnh báo bổ sung về phương án có thể tương đương, độ dài và trích dẫn không thay đổi điều kiện duyệt. Sau khi sửa, giảng viên cần đối chiếu thủ công vì hệ thống chưa chạy lại AI trên bản sửa.

Biến worker `AI_ENHANCED_REVIEW=true` bổ sung hướng dẫn xét phủ định, điều kiện, đơn vị, cách diễn đạt tương đương và bằng chứng bác bỏ. Mặc định là `false` để giữ prompt cũ. Tạo lại worker sau khi đổi cấu hình. Số bước kiểm tra giữ nguyên nhưng thay đổi phán đoán có thể làm thay đổi số lần sinh lại. Để đối chứng, chạy `scripts/ai-worker-sample.ts` với cùng dữ liệu được phép sử dụng và cùng model cục bộ, hai giá trị của biến trên và hai thư mục đầu ra khác nhau. So sánh lỗi lọt và cảnh báo nhầm qua chấm mù trước khi bật trên production.

## Phiên bản, dự đoán và cải tiến sau thi

Áp dụng migration `202612160001_ai_insights` trước khi chạy API và worker mới. Tạo lại Prisma Client bằng `pnpm exec prisma generate`. Migration chỉ bổ sung bảng và số phiên bản mặc định 1 cho ứng viên. Lịch sử bắt đầu từ lần sửa hoặc quyết định đầu tiên sau nâng cấp, không khôi phục nội dung đã bị ghi đè trước đó.

1. Trong **Sinh câu hỏi AI**, nhập phản hồi nếu cần trước khi sửa, nhận hoặc từ chối. Mở **Lịch sử xử lý câu AI** để xem lại từng bản. Bản nhận đi vào vùng chờ duyệt như trước.
2. Trong **Ngân hàng câu hỏi**, mở câu của mình rồi chọn **Độ khó dự đoán và lịch sử phiên bản**. Nhấn dự đoán trước khi công bố đề. AI đánh giá theo nội dung, lựa chọn và đáp án của đúng phiên bản, không tự đổi nhãn giảng viên. Khi sửa nội dung cần dự đoán lại cho phiên bản mới.
3. Giảng viên tạo đề hoặc được giao ra đề mở **Báo cáo → Phân tích chất lượng câu hỏi → Phân tích sau thi** khi kỳ thi kết thúc. So sánh chỉ dùng dự đoán thật hoàn thành trước khi đề được công bố và trước giờ mở. Câu cũ thiếu dự đoán không được điền nhãn hồi tố.
4. Trong hộp thoại, tỷ lệ chính dùng số lượt nhận câu ở bài đã nộp, gồm cả bỏ trống. Tỷ lệ trên số đã trả lời được trình bày riêng. Bảng thống kê cũ vẫn giữ công thức trước nâng cấp để tương thích. Ngưỡng thăm dò từ 80% đúng là dễ, dưới 40% là khó, còn lại trung bình. Dưới 10 lượt không phân loại. Từ 10 đến 29 chỉ tham khảo, không tự sửa ngân hàng.
5. Với ít nhất 10 lượt và học liệu đi kèm, chọn **Đề xuất sửa bằng AI**. Chỉ dùng nguồn được phép xử lý với nhà cung cấp đã cấu hình. Worker nhận nội dung, phương án, khóa, học liệu và số liệu tổng hợp, không truyền nhật ký hay danh tính thí sinh. Trích dẫn phải khớp học liệu. Giảng viên xác nhận chuyên môn trước khi dùng. Chọn **Tạo bản nháp mới** hoặc **Từ chối**. Bản nháp là câu độc lập gắn với đề xuất và phiên bản gốc, không cập nhật điểm hay đề cũ.

Worker xử lý hàng đợi này sau tác vụ sinh đề, riêng với vòng chấm điểm. Mỗi phiên bản có một dự đoán, mỗi người ra đề có một đề xuất cho từng câu trong đề đã chốt. Khi nhà cung cấp lỗi, người dùng có thể thử lại. Chế độ mock dùng minh họa có nhãn, không đưa vào so sánh thực nghiệm.

## Chấm mù ngoại tuyến

Chạy bằng Python 3 với hai CSV theo định dạng worker_review.csv có cùng tập external_id và context. Dùng thư mục đầu ra mới. Đảm bảo được phép phân phối học liệu cho người chấm.

```shell
python scripts/blind-review.py prepare A.csv B.csv output/blind
python scripts/blind-review.py score output/blind/private-key.json GV1.json GV2.json
python scripts/test_blind_review.py
```

Mỗi người chỉ nhận một tệp HTML riêng. Giữ private-key.json cho người tổng hợp. Phiếu chạy ngoại tuyến, dùng bộ nhớ trình duyệt và xuất JSON không kèm học liệu. Tự chọn đáp án và mức độ khó trước khi mở khóa đáp án. Chấm sáu tiêu chí theo thứ tự kiến thức, duy nhất, căn cứ, diễn đạt, nhiễu, lời giải. Đánh giá dùng ngay yêu cầu đủ sáu mục. Ba mục đầu xác định lỗi nghiêm trọng. Không xem lựa chọn của người kia trước khi nộp.

Lệnh score yêu cầu hai phiếu hoàn chỉnh cùng bộ câu, xuất kết quả từng người, bất đồng, tỷ lệ đồng thuận và Cohen’s kappa cho quyết định dùng ngay. Ghép cặp theo nguồn, tính số cặp mỗi bên thắng và hòa. Chỉ số lỗi lọt dựa trên validation_errors của CSV đầu vào. Đây là chất lượng trên các câu đã sinh thành công. Để đánh giá hiệu suất theo yêu cầu phải báo cáo thêm lượt thất bại và chi phí từ nhật ký đầy đủ. Bộ cũ so sánh hai mô hình không chứng minh tác dụng của prompt mới. Muốn đo riêng hiệu quả nâng cấp, dùng cùng mô hình, dữ liệu mới và hai giá trị AI_ENHANCED_REVIEW.

## Production
Bản production chạy tại **https://examai.id.vn**:
- Máy chủ: AWS EC2 t4g.small (ARM, 2 GB RAM, Ubuntu 24.04), `compose.prod.yaml` với Caddy cấp HTTPS Let's Encrypt. `www.examai.id.vn` chuyển hướng 308 về tên miền chính.
- Site Admin: **https://admin.examai.id.vn** (đăng nhập có TOTP, `X-Robots-Tag: noindex, nofollow`). Cả hai site có `robots.txt` riêng; CSP không dùng `unsafe-inline`.
- AI: Gemini qua endpoint tương thích OpenAI (`AI_MODEL=gemini-3.1-flash-lite`); worker tự thử lại khi gặp 429/503.
- Sao lưu: restic lên Backblaze B2, chạy hằng ngày lúc 02:00 giờ Việt Nam.
- Bí mật chỉ nằm trên server trong `/etc/examai/` (không có trong repo).

Hướng dẫn dựng lại từ đầu và kế hoạch chi phí nằm ở `docs/DEPLOY_ORACLE_STEP_BY_STEP.md` và `docs/DEPLOY_LOW_COST_PLAN.md` (máy phát triển); script cài server ở `deploy/server-setup.sh`. Auto-deploy qua GitHub Actions đã bật (`DEPLOY_ENABLED=true`): mỗi lần push lên `main` qua CI và Security, workflow Deploy build image ARM64 lên GHCR rồi trên server sao lưu, migrate, khởi động bản mới, chạy smoke test đăng nhập, và tự quay về bản cũ nếu lỗi.

Các tài liệu dùng đường dẫn tương đối để có thể chuyển cả thư mục sang workspace khác. Khi bắt đầu, dùng thư mục này làm project root.
