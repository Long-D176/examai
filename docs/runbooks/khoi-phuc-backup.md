# Khôi phục backup

Người trực xác nhận mốc cần phục hồi, RPO, người được quyền đọc dữ liệu và khóa restic ngoài repo. Không ghi đè host/DB đang phục vụ thi. `restic check` và checksum phải đạt trước khi chuyển traffic.

Drill local: `EXAMAI_COMPOSE_PROJECT=examai-staging EXAMAI_DATABASE=examai_staging_test EXAMAI_ENV_FILE=<env ngoài repo> RESTIC_REPOSITORY=<đường dẫn local tuyệt đối> RESTIC_PASSWORD_FILE=<tệp khóa> bash deploy/backup.sh`; sau đó `bash deploy/restore.sh`. Script chỉ tạo DB mới `examai_restore_test`, volume restore mới, so dòng bảng chính và checksum uploads, ghi RTO. Không có số RTO trước khi chạy thật.

Production: dựng host cô lập cùng PostgreSQL major/digest, restore snapshot và uploads vào volume mới. Kiểm User/Exam/ExamCandidate/Attempt/AttemptQuestion/AttemptAnswer, điểm và trạng thái công bố ở thời điểm backup; PITR theo `deploy/pitr/README.md` nếu cần. Không tự gửi email/thông báo thật trong host thử. Chỉ chuyển DNS/traffic sau khi người phụ trách xác nhận mất dữ liệu nằm trong RPO; giữ host gốc để điều tra.
