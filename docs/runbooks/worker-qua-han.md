# Worker không chấm bài quá hạn

ADMIN đọc `/api/v1/admin/operational-metrics`; overdue >0 quá 60s thì kiểm health worker, heartbeat file (60s), kết nối DB và log `worker_grade_tick_failed`. Loại kỳ đang freeze khỏi số quá hạn.

Không cập nhật status/score bằng SQL. Vòng chấm và AI độc lập; sự cố Ollama không phải lý do dừng API. Khởi động lại riêng worker nếu heartbeat cũ và đã xác định lỗi tiến trình, không restart DB hoặc project thi. Worker sẽ tìm lại bài quá hạn và chốt bằng transaction/row lock.

Kiểm số quá hạn về 0, điểm không đổi khi gửi lại submit, thông báo chỉ có một bản. Nếu DB lỗi, chuyển runbook DB; giữ requestId, số bài và UTC trong biên bản, không chép đáp án.
