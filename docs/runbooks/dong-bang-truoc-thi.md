# Đóng băng trước ca thi

24h trước pilot: chốt SHA, cấu hình/người trực, danh sách ExamCandidate đã công bố, lịch theo giờ server, quy tắc công bố kết quả. Ngừng đổi dependency, schema và proxy trong ca thi. Tách AI/GPU khỏi tài nguyên thi nếu có.

Trước mở ca: backup và restore drill có RTO đã đo, archive WAL/đĩa/worker heartbeat tốt; TLS và cookie Secure/Host/HttpOnly đúng; ready 200; metrics không còn bài quá hạn. Chạy walkthrough ba vai trò trên staging bằng dữ liệu tổng hợp, không dùng tài khoản thí sinh thật để đo tải.

Kiểm cảnh báo từ máy khác, người trực nhận được tin TEST. Mật khẩu mới/admin đã đổi, không có tài khoản demo production. Nếu còn High/Critical chưa xử lý, restore chưa thử, hoặc các cổng bắt buộc chưa xanh thì chưa go-live. Trong ca, chỉ thay đổi khẩn cấp theo runbook và lưu biên bản; không tự deploy lại theo lịch.
