import { randomUUID } from 'node:crypto';
import type { Prisma } from '@prisma/client';

// Minimal worker copy: keep attempt key/text aligned with API notifications/notices.ts.
export async function notifyAttemptRecorded(tx: Prisma.TransactionClient, attempt: { id: string; examId: string; studentId: string; status: string; submittedAt: Date }, examTitle: string) {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit', hourCycle: 'h23' }).formatToParts(attempt.submittedAt);
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find(p => p.type === type)?.value;
  const body = `${examTitle.replace(/<[^>]*>/g, '').slice(0, 160)} · nộp lúc ${part('hour')}:${part('minute')} ${part('day')}/${part('month')}${attempt.status === 'AUTO_SUBMITTED' ? ' (hệ thống tự thu bài)' : ''}`;
  await tx.notification.createMany({ skipDuplicates: true, data: [{ id: randomUUID(), userId: attempt.studentId, type: 'ATTEMPT_RECORDED', title: 'Bài làm đã được ghi nhận', body, link: '/student/history', examId: attempt.examId, dedupeKey: `attempt:${attempt.id}` }] });
}

export async function notifyAiFinished(tx: Prisma.TransactionClient, id: string) {
  const job = await tx.aiGenerationJob.findUniqueOrThrow({ where: { id }, select: { ownerId: true, provider: true, status: true, errorCode: true, attemptCount: true } });
  const body = job.status === 'FAILED' ? 'Không thể hoàn thành yêu cầu sinh câu hỏi. Bạn có thể thử lại.' : job.errorCode === 'PARTIAL_RESULT' ? 'Đã sinh thành công một phần câu hỏi. Hãy kiểm tra các câu được tạo.' : 'Đã hoàn thành sinh câu hỏi. Hãy kiểm tra trước khi gửi duyệt.';
  await tx.notification.createMany({ skipDuplicates: true, data: [{ id: randomUUID(), userId: job.ownerId, type: 'AI_JOB_FINISHED', title: 'Tác vụ sinh câu hỏi đã kết thúc', body: `${body}${job.provider === 'mock' ? ' Đây là kết quả mock dùng cho demo.' : ''}`, link: '/lecturer/ai-questions', dedupeKey: `ai:${id}:${job.attemptCount}` }] });
}
