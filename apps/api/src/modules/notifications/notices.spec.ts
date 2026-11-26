import { describe, expect, it, vi } from 'vitest';
import type { Prisma } from '@prisma/client';
import { notifyAttemptRecorded, notifyAuthorChanged, notifyQuestionsReviewed, notifyReviewRequested, writeNotices } from './notices';

function fixture() {
  const createMany = vi.fn().mockResolvedValue({ count: 1 });
  const findMany = vi.fn().mockResolvedValue([{ id: 'reviewer' }, { id: 'actor' }]);
  const tx = { notification: { createMany }, user: { findMany } } as unknown as Prisma.TransactionClient;
  return { tx, createMany, findMany };
}
describe('notification event payloads', () => {
  it.each(['SUBMITTED', 'AUTO_SUBMITTED'])('formats receipt in Vietnam time for %s', async status => {
    const { tx, createMany } = fixture();
    await notifyAttemptRecorded(tx, { id: 'a', examId: 'e', studentId: 's', status, submittedAt: new Date('2026-11-19T17:05:00Z') }, 'Kỳ thi Toán');
    expect(createMany.mock.calls[0][0].data[0]).toMatchObject({
      title: 'Bài làm đã được ghi nhận',
      body: 'Kỳ thi Toán · nộp lúc 00:05 20/11' + (status === 'AUTO_SUBMITTED' ? ' (hệ thống tự thu bài)' : ''),
    });
  });
  it('uses stable attempt occurrence keys, explicit UUID and database deduplication without score', async () => {
    const { tx, createMany } = fixture();
    const attempt = { id: 'attempt', examId: 'exam', studentId: 'student', status: 'SUBMITTED', submittedAt: new Date(), score: '9.75', explanation: 'SECRET' };
    await notifyAttemptRecorded(tx, attempt, 'Kỳ thi Toán'); await notifyAttemptRecorded(tx, attempt, 'Kỳ thi Toán');
    const first = createMany.mock.calls[0][0], second = createMany.mock.calls[1][0];
    expect(first.skipDuplicates).toBe(true);
    expect(first.data[0].id).toMatch(/^[0-9a-f-]{36}$/);
    expect(first.data[0].dedupeKey).toBe(second.data[0].dedupeKey);
    expect(JSON.stringify(first)).not.toMatch(/9\.75|SECRET|score|explanation/);
  });
  it('suppresses self actions and groups review results by author', async () => {
    const { tx, createMany } = fixture();
    await notifyQuestionsReviewed(tx, [{ ownerId: 'actor' }, ...Array.from({ length: 12 }, () => ({ ownerId: 'owner' }))], true, 'actor', 'batch');
    expect(createMany.mock.calls[0][0].data).toMatchObject([{ userId: 'owner', title: '12 câu hỏi đã được duyệt', dedupeKey: 'reviewed:batch' }]);
    expect(createMany.mock.calls[0][0].data).toHaveLength(1);
  });
  it('sends one review request per eligible reviewer for an import batch', async () => {
    const { tx, createMany, findMany } = fixture();
    await notifyReviewRequested(tx, 'subject', 12, 'actor', 'import');
    expect(findMany.mock.calls[0][0].where).toMatchObject({ role: 'LECTURER', status: 'ACTIVE', canReviewQuestions: true, subjectAssignments: { some: { subjectId: 'subject' } } });
    expect(createMany.mock.calls[0][0].data).toHaveLength(1);
    expect(createMany.mock.calls[0][0].data[0].title).toBe('12 câu hỏi chờ duyệt');
  });
  it('reassignment gets distinct occurrence keys and a deleted draft has no stale link/FK', async () => {
    const { tx, createMany } = fixture();
    await notifyAuthorChanged(tx, { id: 'exam', title: 'Exam' }, null, 'lecturer');
    await notifyAuthorChanged(tx, { id: 'exam', title: 'Exam' }, null, 'lecturer');
    expect(createMany.mock.calls[0][0].data[0].dedupeKey).not.toBe(createMany.mock.calls[1][0].data[0].dedupeKey);
    await notifyAuthorChanged(tx, { id: 'exam', title: 'Exam' }, 'lecturer', null, 'deleted');
    expect(createMany.mock.calls[2][0].data[0]).toMatchObject({ examId: null, link: null });
  });
  it('does not write an empty/self-only event', async () => {
    const { tx, createMany } = fixture();
    await writeNotices(tx, [{ userId: 'actor', type: 'EXAM_CLOSED', title: 'Đóng', body: '', dedupeKey: 'one' }], 'actor');
    await notifyReviewRequested(tx, 'subject', 0, 'actor');
    expect(createMany).not.toHaveBeenCalled();
  });
});
