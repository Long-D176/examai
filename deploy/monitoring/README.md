# Giám sát vận hành

Claude đã chạy Netdata v2.13.0 ngoài sandbox: 979 chart hệ thống, chưa có tên container. Vòng 2 ghim `netdata/netdata:v2.13.0` và mount `/var/run/docker.sock:ro` để ánh xạ ID→tên; cần Claude kiểm lại tên container. Bật bằng `docker compose -p examai-staging --env-file <env-staging> -f compose.prod.yaml -f deploy/monitoring/compose.monitoring.yaml --profile monitoring up -d`. Chỉ bind loopback 19999, dùng SSH tunnel; không proxy Internet, không bật cloud/claim token. Socket ro **không** giới hạn phương thức API Docker: process bị chiếm quyền có thể điều khiển host tương đương root. Chỉ chấp nhận trên host tin cậy, image được rà; không cấp dashboard cho người không có quyền vận hành Docker. Có thể bỏ socket nếu chấp nhận chỉ số theo ID/cgroup.

Trên **máy khác**, chạy Uptime Kuma từ image chính thức `louislam/uptime-kuma:2` với volume riêng, UI bind `127.0.0.1:3001:3001`; truy cập qua SSH tunnel, tạo quản trị cục bộ. Cấu hình monitor HTTPS `https://<domain>/api/v1/health/ready` mỗi 30s, timeout 10s, báo sau 3 lần lỗi; thêm heartbeat backup 26h. Staging dùng CA nội bộ được nhập riêng trên máy monitor, không tắt xác minh TLS production.

ADMIN đọc `GET /api/v1/admin/operational-metrics` qua session/CSRF chuẩn. Endpoint không chứa ID thí sinh/đáp án/học liệu. Chỉ số: bài quá hạn chưa chấm (loại kỳ đang freeze), job AI FAILED tạo trong 24h, login thất bại 5 phút. Bộ đếm login là trong bộ nhớ của một process, reset khi restart và không gồm request bị throttler chặn; không dùng như số liệu kiểm toán toàn cụm. Không tạo tài khoản ADMIN tự động cho collector; người vận hành cấp tài khoản giám sát và chính sách session riêng hoặc thu thập SQL bằng tài khoản DB chỉ SELECT.

- Cảnh báo bài quá hạn >0 trong 60s; kiểm worker trước, không sửa điểm thủ công.
- Worker heartbeat: `docker compose ... exec -T worker node -e 'const f=require("fs");process.exit(Date.now()-f.statSync(process.env.WORKER_HEARTBEAT_FILE).mtimeMs>60000?1:0)'`; hoặc Docker inspect health. File nằm trong worker, API không đọc chéo filesystem.
- Login thất bại >30/5 phút, AI FAILED tăng >5/15 phút, disk >80%, PostgreSQL connections >80% max: cảnh báo vận hành, không kết luận thí sinh gian lận.
- Backup/PITR: restic last snapshot <26h; WAL archive lag <5 phút, failed_count không tăng. Kiểm scheduler còn chạy sau reboot.

Để xác nhận phần ngoài local cần: địa chỉ máy giám sát độc lập, người nhận trực, kênh email/webhook và credential lưu ngoài repo. Gửi thử cảnh báo có gắn nhãn TEST, không dùng dữ liệu thi. Chưa có các thông tin này, chưa xác nhận cảnh báo ngoài host hoạt động.
