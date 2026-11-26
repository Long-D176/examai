-- Lịch sử lưu đáp án đi theo bài làm: các luồng xóa bài làm hiện có (xóa kỳ thi nháp/thử nghiệm) không phải xóa riêng.
ALTER TABLE "AttemptAnswerLog" DROP CONSTRAINT "AttemptAnswerLog_attemptId_fkey";
ALTER TABLE "AttemptAnswerLog" ADD CONSTRAINT "AttemptAnswerLog_attemptId_fkey" FOREIGN KEY ("attemptId") REFERENCES "Attempt"("id") ON DELETE CASCADE ON UPDATE CASCADE;
