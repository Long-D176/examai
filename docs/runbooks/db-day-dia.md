# DB đầy đĩa hoặc hết kết nối

Kiểm disk/inode, `pg_stat_activity`, `max_connections`, `pg_stat_archiver` qua tài khoản chỉ đọc; chỉ lưu số lượng/trạng thái, không lưu query có dữ liệu nhạy cảm. Hết đĩa WAL có thể khiến backup cũng thất bại.

1. Tạm dừng admission, tránh mở thêm tác vụ import/AI. Giữ phiên thi hiện hữu nếu DB vẫn ghi được.
2. Không xóa `pg_wal`, file PGDATA hay volume. Dọn log đã hết retention bằng cơ chế logrotate hoặc tăng dung lượng filesystem; kiểm restic/PITR trước khi prune backup.
3. Với hết kết nối: tìm ứng dụng rò pool hoặc transaction treo, giảm concurrency AI/import. Chỉ terminate session đã xác định không phải transaction bài thi và được người trực duyệt.
4. Xác minh ready 200, disk <80%, WAL tiếp tục archive, không có bài quá hạn tồn. Nếu hỏng dữ liệu, phục hồi sang host mới theo runbook; không restore đè.
