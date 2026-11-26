# Ollama hoặc GPU mất kết nối

Kiểm số job AI FAILED và errorCode, tài nguyên GPU/Ollama tại host nội bộ; không gửi học liệu sang API ngoài để thử. Vòng thi và chấm quá hạn phải tiếp tục.

Khi chưa thể phục hồi, đặt `AI_PROVIDER=disabled` trong cấu hình API/worker của môi trường bị ảnh hưởng rồi rollout hai service theo quy trình vận hành. API trả config disabled, tạo job 409 AI_DISABLED; worker đánh FAILED cho job tồn đọng. Không đổi sang mock mà mô tả như model thật.

Khôi phục Ollama tại endpoint đã duyệt, kiểm timeout/model bằng dữ liệu tổng hợp trên staging. Bật lại provider sau khi người vận hành xác nhận; chỉ tạo job mới theo yêu cầu GV, không tự retry cả kho học liệu. Câu AI vẫn chờ người khác duyệt.
