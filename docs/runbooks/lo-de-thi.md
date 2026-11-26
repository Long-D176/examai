# Nghi lộ đề thi

Ghi exam ID và dấu hiệu ở kênh hạn chế quyền, không đưa nguyên đề/đáp án vào log hoặc ticket công khai. Đóng admission hoặc freeze kỳ thi bằng chức năng quản trị phù hợp; giữ snapshot/bài làm/audit.

Không sửa câu ngân hàng để mong đổi đề đã công bố: snapshot phải bất biến. Người phụ trách thi quyết định hủy/đổi lịch hoặc tổ chức kỳ thi mới với bộ câu thay thế; không tự sửa điểm hay xóa lượt. Thu hồi phiên/tài khoản có dấu hiệu truy cập trái phép theo runbook xâm nhập.

Kiểm API thí sinh không có isCorrect/explanation/context/seed, điều tra quyền GV và file xuất/backup. Sau vá, chạy `pnpm test:security` trên `_test` và kiểm publication/review gate. Chỉ công bố kết luận sau đối chiếu bằng chứng, không kết tội dựa riêng sự kiện giám sát client.
