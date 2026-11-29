import { describe, expect, it, vi } from 'vitest';
import type { PrismaService } from '../../prisma/prisma.service';
import { AccountImportService } from './account-import.service';
import { parseRoleOverrides, parseSubjectOverrides, parseBulkSubjectIds } from './account-import.dto';

describe('shared account importer', () => {
  it('does not override privileged source rows and skips privileged existing accounts', async () => {
    const prisma = {
      subject: { findMany: vi.fn().mockResolvedValue([]) },
      user: { findMany: vi.fn().mockResolvedValue([{ id: 'owner', email: 'owner@test.local', role: 'OWNER', status: 'ACTIVE' }]) },
      studentProfile: { findMany: vi.fn().mockResolvedValue([]) },
    } as unknown as PrismaService;
    const service = new AccountImportService(prisma);
    const file = { originalname: 'users.csv', buffer: Buffer.from('Họ tên,Email,Vai trò\nAdmin A,a@test.local,OWNER\nTech B,b@test.local,TECHNICIAN\nOwner C,owner@test.local,LECTURER\nTeacher D,d@test.local,LECTURER') } as Express.Multer.File;
    const result = await service.preview(file, { roleOverrides: '{"2":"LECTURER","3":"LECTURER"}' });
    expect(result.rows.map(row => row.action)).toEqual(['SKIP', 'SKIP', 'SKIP', 'CREATE']);
    expect(result.summary).toMatchObject({ skipped: 3, create: 1 });
    expect(JSON.stringify(result)).not.toContain('password');
  });
  it.each(['{"2":"OWNER"}', '{"2":"TECHNICIAN"}', '{"0":"STUDENT"}', '[]', '{'])('rejects role override %s', value => {
    expect(() => parseRoleOverrides(value)).toThrow('Danh sách vai trò không hợp lệ');
  });
  it('enforces the 2000 row cap before querying the database', async () => {
    const service = new AccountImportService({} as PrismaService);
    const file = { originalname: 'users.csv', buffer: Buffer.from('Họ tên,Email,Vai trò\n' + Array.from({ length: 2001 }, (_, i) => `Teacher ${i},t${i}@test.local,LECTURER`).join('\n')) } as Express.Multer.File;
    await expect(service.preview(file, {})).rejects.toThrow('2000');
  });
});

const catalog = [
  { id: '10000000-0000-4000-8000-000000000001', code: 'CS101', name: 'Cơ sở dữ liệu' },
  { id: '10000000-0000-4000-8000-000000000002', code: 'DB201', name: 'Toán rời rạc' },
  { id: '10000000-0000-4000-8000-000000000003', code: 'DB202', name: 'Toán rời rạc' },
  { id: '10000000-0000-4000-8000-000000000004', code: 'COMMA', name: 'Toán, Tin' },
];
function subjectService(existing = false) {
  const prisma = {
    subject: { findMany: vi.fn().mockResolvedValue(catalog), count: vi.fn().mockImplementation(async ({where}) => catalog.filter(s => where.id.in.includes(s.id)).length) },
    user: { findMany: vi.fn().mockResolvedValue(existing ? [{ id: 'lecturer', email: 'one@test.local', role: 'LECTURER', status: 'ACTIVE', subjectAssignments: [{ subject: catalog[0] }] }] : []) },
    studentProfile: { findMany: vi.fn().mockResolvedValue([]) },
  };
  return { prisma, service: new AccountImportService(prisma as unknown as PrismaService) };
}
function subjectFile(cell: string) {
  return { originalname: 'users.csv', buffer: Buffer.from('Họ tên,Email,Vai trò,Môn phụ trách\nTeacher One,one@test.local,LECTURER,"' + cell.replaceAll('"', '""') + '"') } as Express.Multer.File;
}
describe('subject preview', () => {
  it('matches code, folded name, ambiguous and unknown without changing action', async () => {
    const { service, prisma } = subjectService();
    const result = await service.preview(subjectFile('CS101; co so du lieu; Toán rời rạc; Không có'), {});
    expect(result.rows[0].subjects.map(s => s.code)).toEqual(['CS101']);
    expect(result.rows[0].action).toBe('CREATE');
    expect(result.rows[0].subjectIssues).toEqual([{ token: 'Toán rời rạc', kind: 'ambiguous', candidates: catalog.slice(1, 3) }, { token: 'Không có', kind: 'unknown' }]);
    expect(result.summary).toMatchObject({ subjectAssignments: 1, ambiguousSubjects: 1, unknownSubjects: ['Không có'] });
    expect(prisma.subject.findMany).toHaveBeenCalledOnce();
  });
  it('prefers whole comma names, splits only when every part matches', async () => {
    const { service } = subjectService();
    expect((await service.preview(subjectFile('Toán, Tin; CS101, DB201; CS101, Missing'), {})).rows[0]).toMatchObject({ subjects: [ {code: 'COMMA'}, {code: 'CS101'}, {code: 'DB201'} ], subjectIssues: [{ token: 'CS101, Missing', kind: 'unknown' }] });
  });
  it('honors an empty override and clears issues even with bulk', async () => {
    const { service } = subjectService();
    const result = await service.preview(subjectFile('Toán rời rạc; Missing'), { subjectOverrides: '{"2":[]}', bulkSubjectIds: JSON.stringify([catalog[0].id]) });
    expect(result.rows[0].subjects).toEqual([]); expect(result.rows[0].subjectIssues).toEqual([]);
    expect(result.summary.lecturersWithoutSubjects).toBe(1);
  });
  it('unions bulk with file subjects and separates existing assignments', async () => {
    const { service } = subjectService(true);
    const result = await service.preview(subjectFile('CS101'), { bulkSubjectIds: JSON.stringify([catalog[1].id]) });
    expect(result.rows[0]).toMatchObject({ action: 'EXISTING', currentSubjects: [catalog[0]], subjects: [{ ...catalog[1], source: 'bulk' }] });
    expect(result.summary.subjectAssignments).toBe(1);
  });
  it('manual overrides replace file and bulk and validate all IDs', async () => {
    const { service } = subjectService();
    expect((await service.preview(subjectFile('Missing'), { subjectOverrides: JSON.stringify({2:[catalog[1].id]}), bulkSubjectIds: JSON.stringify([catalog[0].id]) })).rows[0].subjects).toEqual([{ ...catalog[1], source:'manual' }]);
    await expect(service.preview(subjectFile('CS101'), { bulkSubjectIds: '["10000000-0000-4000-8000-000000000099"]' })).rejects.toThrow('Danh sách có môn học không hợp lệ');
  });
  it.each(['[]', '{', 'null', '{"0":[]}', '{"1.5":[]}', '{"2":"bad"}', '{"2":["bad"]}', '{"9007199254740992":[]}'])('rejects malformed overrides %s', value => expect(() => parseSubjectOverrides(value)).toThrow('Danh sách môn không hợp lệ'));
  it('rejects oversized and duplicate lists and malformed bulk', () => {
    expect(() => parseSubjectOverrides(JSON.stringify({2: Array(51).fill(catalog[0].id)}))).toThrow();
    expect(() => parseBulkSubjectIds(JSON.stringify([catalog[0].id,catalog[0].id]))).toThrow();
    expect(() => parseBulkSubjectIds('{}')).toThrow();
    expect(() => parseSubjectOverrides(' '.repeat(100001))).toThrow();
  });
});
