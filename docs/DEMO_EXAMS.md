# Kỳ thi demo — 21/09/2026

Chạy `pnpm exec tsx scripts/prepare-academic-demo.ts` từ thư mục dự án với DATABASE_URL local. Script chỉ bổ sung, không dọn dữ liệu cũ, không đổi mật khẩu, không gia hạn kỳ thi đã công bố. Chạy lại giữ nguyên các kỳ demo đã tạo. Không chạy đồng thời hai bản script.

Đã sao lưu trước khi tạo: `backups/examai_before_demo_20260921.dump`.

## Bộ demo hiện có

| Kỳ thi | Tài khoản sở hữu | Lịch (giờ Việt Nam) | Cấu hình |
| --- | --- | --- | --- |
| [DEMO] Admin — thi toàn học phần, mở ngay | admin@examai.local | Đến 16:05 ngày 28/09/2026 | 5 câu, 20 phút, 1 lượt, toàn bộ 2 lớp học phần demo |
| [DEMO] Giảng viên — luyện tập 3 lượt, mở ngay | lecturer@examai.local | Đến 16:05 ngày 28/09/2026 | 5 câu, 15 phút/lượt, tối đa 3 lượt |
| [DEMO] Giảng viên — thi đồng thời, ngày mai | lecturer@examai.local | 16:05–16:50 ngày 22/09/2026 | 5 câu, chung cửa sổ 45 phút, 1 lượt |
| [DEMO] Admin — đề nháp để thực hành công bố | admin@examai.local | Dự kiến 22–28/09/2026 | Đã chọn 5 câu; chưa có snapshot/roster cho đến khi công bố |

Sinh viên có quyền thi: `student@examai.local`; dùng mật khẩu hiện có. Hai kỳ mở ngay có hạn bắt đầu lần lượt trước giờ đóng 20 phút và 15 phút. Các ngày là lịch demo giả lập, không xác nhận mapping học kỳ lịch sử.

## Bằng chứng

- Chạy thử thành công trên `examai_migration_test`, sau đó chạy local chính thành công.
- Công bố qua ExamsService hiện hành để chốt snapshot, scope, candidate và provenance.
- Kiểm tra mỗi kỳ đã công bố có 5 câu và 1 candidate; đăng ký cùng sinh viên ở 2 lớp không tạo trùng candidate của kỳ tập trung.
- Hash toàn bộ bản ghi attempts, answers và snapshot/options cũ trước/sau giống nhau: giữ 2 lượt thi, 5 câu trả lời, 19 snapshot cũ; thêm 15 snapshot demo.
- Chạy lại script thành công, không tạo thêm kỳ thi hay snapshot.
- Không tạo bài làm giả hay điểm giả; không xóa bản ghi nào. Dọn dữ liệu cũ chờ người dùng xác nhận phạm vi xóa.
