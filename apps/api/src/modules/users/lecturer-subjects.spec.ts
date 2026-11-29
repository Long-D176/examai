import { describe, expect, it, vi } from 'vitest';
import type { Prisma } from '@prisma/client';
import { addLecturerSubjects, assertSubjectsExist } from './lecturer-subjects';

function mock(existing: string[] = []) {
  const db = { subject: { count: vi.fn().mockResolvedValue(2) }, lecturerSubject: {
    findMany: vi.fn().mockResolvedValue(existing.map(subjectId => ({ subjectId }))),
    createMany: vi.fn().mockImplementation(async ({ data }) => ({ count: data.length })),
  } };
  return { db, tx: db as unknown as Prisma.TransactionClient };
}
describe('lecturer subjects', () => {
  it('validates distinct subjects and rejects missing subjects', async () => {
    const { db, tx } = mock();
    expect(await assertSubjectsExist(tx, ['a', 'a', 'b'])).toEqual(['a', 'b']);
    db.subject.count.mockResolvedValue(1);
    await expect(assertSubjectsExist(tx, ['a', 'b'])).rejects.toThrow('Danh sách có môn học không hợp lệ');
  });
  it('does not query empty lists', async () => {
    const { db, tx } = mock();
    expect(await assertSubjectsExist(tx, [])).toEqual([]);
    expect(await addLecturerSubjects(tx, 'lecturer', [])).toBe(0);
    expect(db.subject.count).not.toHaveBeenCalled();
    expect(db.lecturerSubject.findMany).not.toHaveBeenCalled();
  });
  it('only adds missing subjects and repeated imports are idempotent', async () => {
    const { db, tx } = mock(['a']);
    expect(await addLecturerSubjects(tx, 'lecturer', ['a', 'b', 'b'])).toBe(1);
    expect(db.lecturerSubject.createMany).toHaveBeenCalledWith({ data: [{ lecturerId: 'lecturer', subjectId: 'b' }], skipDuplicates: true });
    db.lecturerSubject.findMany.mockResolvedValue([{ subjectId: 'a' }, { subjectId: 'b' }]);
    expect(await addLecturerSubjects(tx, 'lecturer', ['a', 'b'])).toBe(0);
  });
  it('counts actual inserts when a concurrent assignment wins', async () => {
    const { db, tx } = mock();
    db.lecturerSubject.createMany.mockResolvedValue({ count: 0 });
    expect(await addLecturerSubjects(tx, 'lecturer', ['b'])).toBe(0);
  });
});
