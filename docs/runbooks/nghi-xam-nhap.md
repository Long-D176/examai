# Nghi bị xâm nhập

Ghi thời điểm UTC và dấu hiệu, hạn chế truy cập tại reverse proxy/firewall, giữ image SHA/log/audit ở nơi chỉ đọc. Không xóa dữ liệu hoặc git history; không bật debug body/SQL có đáp án. Chụp metadata container/process/network bằng tài khoản vận hành.

Thu hồi phiên trên **đúng DB được người phụ trách chọn**: `pnpm exec tsx scripts/revoke-all-sessions.ts --confirm-revoke-all-sessions`. Script vô hiệu mọi session chưa revoke, chỉ in số lượng; tác vụ này chưa được chạy trên DB thật trong nhiệm vụ. Phiên cũ phải nhận 401 ngay request kế tiếp. Không chỉ xóa cookie browser.

Xoay PostgreSQL password, restic/S3 credential, SSH/GHCR token hoặc khóa nhà cung cấp có khả năng bị lộ ở nguồn phát hành; lưu khóa mới ngoài repo. Session ExamAI là token ngẫu nhiên lưu hash, không có JWT signing secret để xoay thay cho revoke. Đổi mật khẩu admin, khóa user nghi ngờ và buộc đổi mật khẩu khi cấp lại. Secret từng vào git vẫn phải xoay kể cả đã xóa file.

Chỉ mở lại khi phạm vi xâm nhập đã được xác định, lỗ hổng được vá và test hồi quy đạt. Người phụ trách tổ chức quyết định nghĩa vụ thông báo/sự cố dữ liệu; không tự gửi thông tin thí sinh cho bên ngoài.
