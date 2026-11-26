# API không phản hồi

Dấu hiệu: `/api/v1/health/ready` lỗi ba lần liên tiếp hoặc p95 vượt 2s. Người trực ghi UTC, SHA và requestId, không ghi cookie/body. Dùng project production/staging đúng host; không thao tác project dev `examai_agent_handoff` trong nhiệm vụ này.

1. Kiểm HTTPS `/api/v1/health/live` và `/health/ready` với tiền tố `/api/v1` cho cả hai; live tốt/ready lỗi thì chuyển runbook DB. Kiểm Caddy/nginx upstream và `docker compose ... ps`.
2. Xem `docker compose ... logs --since 10m --tail 200 api web caddy` trong nơi lưu hạn chế quyền. Không bật log body/token để điều tra. Kiểm memory/OOM/restart count và disk.
3. Nếu nhiều bài đang thi, dừng nhận lượt mới qua admin; giữ PostgreSQL/uploads. Khởi động lại riêng service lỗi chỉ sau khi người trực xác nhận ảnh hưởng và có backup, không `down -v`.
4. Sau xử lý, ready phải 200, thử đăng nhập bằng tài khoản kiểm thử và tiếp tục bài test trên staging; kiểm bài quá hạn đã được worker chấm. Nếu không hồi phục, rollback image theo runbook; ghi timeline và thông báo vận hành.
