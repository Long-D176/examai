# Rollback phiên bản

Điều kiện: smoke hoặc tỷ lệ lỗi tăng sau release. Lưu SHA trước/sau, backup trước migration và trạng thái bài thi. Tạm dừng admission nếu lỗi ảnh hưởng nộp/chấm.

`deploy/remote-deploy.sh` tự trả api/worker/web về tag SHA trước nếu smoke lỗi. Không rollback DB tự động: migration phải tương thích ngược (cột mới nullable/default); cấm drop/rename trong đợt thi. Nếu migration phá tương thích, dừng rollout và quyết định forward fix hoặc restore sang host mới với người phụ trách dữ liệu.

Thủ công: đặt `IMAGE_TAG=<SHA trước>` và `IMAGE_PREFIX=<ghcr prefix>` rồi dùng cùng project/env/compose.release.yaml chạy `pull`, `up -d --no-build --no-deps api worker web`. Không chạy migrate từ image cũ và không xóa volume. Kiểm ready, login, tiếp tục/lưu/nộp bài staging; cập nhật chỉ dấu current-tag chỉ sau xác minh.
