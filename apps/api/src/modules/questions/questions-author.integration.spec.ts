import { PrismaClient } from '@prisma/client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { PrismaService } from '../../prisma/prisma.service';
import type { AuthUser } from '../../shared/auth.types';
import { QuestionsController } from './questions.controller';

const db = new PrismaClient();
const controller = new QuestionsController({} as never, db as PrismaService);
const suffix = Date.now();
const users: string[] = [];
const subjects: string[] = [];
let actor: AuthUser;
let approvedId = '';
let pendingId = '';
let ownId = '';
function list(author: string, canReviewQuestions = false, quality?: string) {
  return controller.list({ ...actor, canReviewQuestions }, undefined, undefined, '1', '10', undefined, undefined, undefined, undefined, quality, author);
}
describe('lọc tác giả trên database cô lập', () => {
  beforeAll(async () => {
    if (!new URL(process.env.DATABASE_URL ?? '').pathname.endsWith('_test')) throw new Error('Chỉ kiểm thử trên database có hậu tố _test');
    for (const [name, email] of [['Người xem', `viewer-${suffix}`], ['Nguyễn Kiểm Thử', `author-${suffix}`]]) {
      users.push((await db.user.create({ data: { displayName: name, email: `${email}@test.local`, role: 'LECTURER', passwordHash: 'test' } })).id);
    }
    actor = { id: users[0], role: 'LECTURER', canReviewQuestions: false } as AuthUser;
    for (const code of ['ASSIGNED', 'OUTSIDE']) {
      subjects.push((await db.subject.create({ data: { code: `AUTHOR-${code}-${suffix}`, name: code } })).id);
    }
    await db.lecturerSubject.create({ data: { lecturerId: actor.id, subjectId: subjects[0] } });
    for (const [subjectId, ownerId, status] of [
      [subjects[0], users[1], 'APPROVED'], [subjects[0], users[1], 'PENDING'],
      [subjects[0], users[1], 'DRAFT'], [subjects[0], users[1], 'ARCHIVED'],
      [subjects[1], users[1], 'APPROVED'], [subjects[0], users[0], 'DRAFT'],
    ] as const) {
      const q = await db.question.create({ data: { subjectId, ownerId, status, source: 'test-author-filter', difficulty: 'EASY', content: 'Quan sát hình sau và chọn kết quả phù hợp.', options: { create: [0, 1, 2, 3].map(position => ({ position, content: `Phương án ${position}`, isCorrect: position === 0 })) } } });
      if (subjectId === subjects[0] && ownerId === users[1] && status === 'APPROVED') approvedId = q.id;
      if (status === 'PENDING') pendingId = q.id;
      if (ownerId === actor.id) ownId = q.id;
    }
  });
  afterAll(async () => {
    if (subjects.length) {
      await db.question.deleteMany({ where: { subjectId: { in: subjects } } });
      await db.subject.deleteMany({ where: { id: { in: subjects } } });
    }
    if (users.length) await db.user.deleteMany({ where: { id: { in: users } } });
    await db.$disconnect();
  });
  it('tìm tên không phân biệt hoa thường nhưng không lộ nháp, lưu trữ hoặc môn ngoài phạm vi', async () => {
    const result = await list('  nGUYỄN kiểm THỬ  ');
    expect(result.items.map(q => q.id)).toEqual([approvedId]);
    expect(result.pagination.total).toBe(1);
    expect(result.items[0].owner.displayName).toBe('Nguyễn Kiểm Thử');
  });
  it('tìm email không phân biệt hoa thường và cho người duyệt thấy thêm câu chờ duyệt', async () => {
    const result = await list(`AUTHOR-${suffix}@TEST.LOCAL`, true);
    expect(result.items.map(q => q.id).sort()).toEqual([approvedId, pendingId].sort());
  });
  it('kết hợp chất lượng vẫn giữ phạm vi và phân trang', async () => {
    const result = await list(`author-${suffix}`, false, 'MISSING_IMAGE');
    expect(result.items.map(q => q.id)).toEqual([approvedId]);
    expect(result.pagination.total).toBe(1);
    expect(result.qualityCounts?.MISSING_IMAGE).toBe(1);
  });
  it('vẫn tìm được câu nháp của chính mình trong môn được giao', async () => {
    expect((await list(`viewer-${suffix}`)).items.map(q => q.id)).toEqual([ownId]);
  });
  it('không có tác giả phù hợp thì trả danh sách rỗng', async () => {
    const result = await list(`missing-${suffix}`);
    expect(result.items).toEqual([]);
    expect(result.pagination.total).toBe(0);
  });
});
