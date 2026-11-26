import { randomUUID } from 'node:crypto';
import type { NotificationType, Prisma } from '@prisma/client';

type ExamNotice = { id: string; title: string; creatorId?: string; authorId?: string | null };
type Notice = { userId: string; type: NotificationType; title: string; body: string; link?: string | null; examId?: string | null; dedupeKey: string };
const examLink = (exam: ExamNotice, lecturer = false) => `/${lecturer ? 'lecturer' : 'student'}/exams/${encodeURIComponent(exam.id)}`;
/** 125 → "2 phút 5 giây"; giống formatDuration phía web. */
const duration = (seconds: number) => { const s = Math.max(0, Math.round(seconds)), m = Math.floor(s / 60), r = s % 60; return m && r ? `${m} phút ${r} giây` : m ? `${m} phút` : `${r} giây`; };
const title = (exam: ExamNotice) => exam.title.replace(/<[^>]*>/g, '').slice(0, 160);

/** All callers must use the transaction that owns the event. No Nest dependency. */
export async function writeNotices(tx: Prisma.TransactionClient, notices: Notice[], actorId?: string) {
  const data = notices.filter(n => n.userId !== actorId).map(n => ({ ...n, id: randomUUID() }));
  if (data.length) await tx.notification.createMany({ data, skipDuplicates: true });
}

export async function notifyAttemptRecorded(tx: Prisma.TransactionClient, attempt: { id: string; examId: string; studentId: string; status: string; submittedAt: Date }, examTitle: string) {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit', hourCycle: 'h23' }).formatToParts(attempt.submittedAt);
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find(p => p.type === type)?.value;
  const body = `${examTitle.replace(/<[^>]*>/g, '').slice(0, 160)} · nộp lúc ${part('hour')}:${part('minute')} ${part('day')}/${part('month')}${attempt.status === 'AUTO_SUBMITTED' ? ' (hệ thống tự thu bài)' : ''}`;
  await writeNotices(tx, [{ userId: attempt.studentId, type: 'ATTEMPT_RECORDED', title: 'Bài làm đã được ghi nhận', body, link: '/student/history', examId: attempt.examId, dedupeKey: `attempt:${attempt.id}` }]);
}

export async function notifyAuthorChanged(tx: Prisma.TransactionClient, exam: ExamNotice, previous: string | null, next: string | null, reason?: 'deleted' | 'scope-changed', actorId?: string, eventId: string = randomUUID()) {
  if (previous === next) return;
  const notices: Notice[] = [];
  if (previous) notices.push({ userId: previous, type: 'PAPER_UNASSIGNED', title: 'Đã gỡ phân công ra đề', body: `${title(exam)}.${reason === 'deleted' ? ' Bản nháp đã được xóa.' : reason === 'scope-changed' ? ' Phạm vi kỳ thi đã thay đổi.' : ''}`, link: reason === 'deleted' ? null : examLink(exam, true), examId: reason === 'deleted' ? null : exam.id, dedupeKey: `author:${eventId}:removed` });
  if (next) notices.push({ userId: next, type: 'PAPER_ASSIGNED', title: 'Bạn được giao ra đề', body: title(exam), link: examLink(exam, true), examId: exam.id, dedupeKey: `author:${eventId}:assigned` });
  await writeNotices(tx, notices, actorId);
}

export async function notifyExamPublished(tx: Prisma.TransactionClient, exam: ExamNotice, students: string[], actorId?: string, eventId: string = randomUUID()) {
  await writeNotices(tx, students.map(userId => ({ userId, type: 'EXAM_PUBLISHED', title: 'Có kỳ thi mới', body: title(exam), link: examLink(exam), examId: exam.id, dedupeKey: `published:${eventId}` })), actorId);
}

export async function notifyLifecycle(tx: Prisma.TransactionClient, exam: ExamNotice & { status?: string; admissionPaused?: boolean }, action: string, actorId: string, eventId: string, freeze?: { frozenAt: Date; extendedSeconds: number }) {
  if ((action === 'PAUSE' && exam.admissionPaused) || (['DRAIN', 'FORCE'].includes(action) && exam.status === 'CLOSED')) return;
  if (action === 'FREEZE' || action === 'UNFREEZE') {
    const candidates = await tx.examCandidate.findMany({ where: { examId: exam.id, status: 'ELIGIBLE', student: { attempts: { none: { examId: exam.id } } } }, select: { studentId: true } });
    const active = await tx.attempt.findMany({ where: { examId: exam.id, status: 'IN_PROGRESS' }, select: { studentId: true } });
    const recipients = [...new Set([...candidates, ...active].map(r => r.studentId))];
    await writeNotices(tx, recipients.map(userId => ({ userId, type: action === 'FREEZE' ? 'EXAM_FROZEN' : 'EXAM_UNFROZEN', title: action === 'FREEZE' ? 'Kỳ thi đã tạm dừng' : 'Kỳ thi đã tiếp tục', body: title(exam) + (action === 'FREEZE' ? '. Đồng hồ đã dừng; bài đã lưu được giữ nguyên.' : ' · được cộng thêm ' + duration(freeze?.extendedSeconds ?? 0)), link: examLink(exam), examId: exam.id, dedupeKey: 'freeze:' + exam.id + ':' + freeze?.frozenAt.toISOString() + ':' + action })), actorId);
    return;
  }
  const type: NotificationType = action === 'RESUME' ? 'EXAM_ADMISSION_RESUMED' : action === 'PAUSE' ? 'EXAM_ADMISSION_PAUSED' : 'EXAM_CLOSED';
  const heading = action === 'RESUME' ? 'Kỳ thi mở nhận lượt trở lại' : action === 'PAUSE' ? 'Kỳ thi tạm ngừng nhận lượt' : 'Kỳ thi đã đóng';
  const detail = action === 'FORCE' ? ' Đã tự động thu bài đang làm.' : action === 'DRAIN' || action === 'PAUSE' ? ' Bài đang làm vẫn tiếp tục.' : '';
  const students = await tx.examCandidate.findMany({ where: { examId: exam.id, status: 'ELIGIBLE' }, select: { studentId: true } });
  const lecturers = await tx.user.findMany({ where: { id: { in: [exam.creatorId, exam.authorId].filter((id): id is string => !!id) }, role: 'LECTURER' }, select: { id: true } });
  await writeNotices(tx, [...students.map(s => ({ id: s.studentId, lecturer: false })), ...lecturers.map(l => ({ id: l.id, lecturer: true }))].map(r => ({ userId: r.id, type, title: heading, body: `${title(exam)}.${detail}`, link: examLink(exam, r.lecturer), examId: exam.id, dedupeKey: `lifecycle:${eventId}` })), actorId);
}

export async function notifyRosterChanged(tx: Prisma.TransactionClient, exam: ExamNotice, add: string[], revoke: string[], actorId?: string, eventId: string = randomUUID(), restored: string[] = add) {
  await writeNotices(tx, [...add.map(userId => ({ userId, type: restored.includes(userId) ? 'CANDIDATE_RESTORED' as const : 'EXAM_PUBLISHED' as const, title: restored.includes(userId) ? 'Đã khôi phục quyền thi' : 'Có kỳ thi mới' })), ...revoke.map(userId => ({ userId, type: 'CANDIDATE_REVOKED' as const, title: 'Đã gỡ quyền dự thi' }))].map(n => ({ ...n, body: title(exam), link: examLink(exam), examId: exam.id, dedupeKey: `roster:${eventId}:${n.type}` })), actorId);
}

export async function notifyResultsPublished(tx: Prisma.TransactionClient, exam: ExamNotice, actorId?: string) {
  const recipients = await tx.attempt.findMany({ where: { examId: exam.id }, distinct: ['studentId'], select: { studentId: true } });
  await writeNotices(tx, recipients.map(r => ({ userId: r.studentId, type: 'RESULTS_PUBLISHED', title: 'Đã có kết quả kỳ thi', body: title(exam), link: '/student/history', examId: exam.id, dedupeKey: `results:${exam.id}` })), actorId);
}

export async function notifyReviewRequested(tx: Prisma.TransactionClient, subjectId: string, count: number, actorId: string, eventId: string = randomUUID()) {
  if (!count) return;
  const reviewers = await tx.user.findMany({ where: { role: 'LECTURER', status: 'ACTIVE', canReviewQuestions: true, subjectAssignments: { some: { subjectId } } }, select: { id: true } });
  await writeNotices(tx, reviewers.map(r => ({ userId: r.id, type: 'QUESTION_REVIEW_REQUESTED', title: `${count} câu hỏi chờ duyệt`, body: 'Có câu hỏi mới cần bạn xem xét trong môn phụ trách.', link: `/lecturer/questions?status=PENDING&subjectId=${encodeURIComponent(subjectId)}`, dedupeKey: `review:${eventId}` })), actorId);
}

export async function notifyQuestionsReviewed(tx: Prisma.TransactionClient, questions: { ownerId: string }[], approved: boolean, actorId: string, eventId: string = randomUUID()) {
  const counts = new Map<string, number>();
  for (const q of questions) counts.set(q.ownerId, (counts.get(q.ownerId) ?? 0) + 1);
  await writeNotices(tx, [...counts].map(([userId, count]) => ({ userId, type: approved ? 'QUESTION_APPROVED' : 'QUESTION_REJECTED', title: `${count} câu hỏi ${approved ? 'đã được duyệt' : 'bị từ chối'}`, body: approved ? 'Câu hỏi đã sẵn sàng trong ngân hàng.' : 'Mở ngân hàng câu hỏi để xem lý do và chỉnh sửa.', link: `/lecturer/questions?status=${approved ? 'APPROVED' : 'DRAFT'}`, dedupeKey: `reviewed:${eventId}` })), actorId);
}
