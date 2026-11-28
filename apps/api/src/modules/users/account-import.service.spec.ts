import { describe, expect, it, vi } from 'vitest';
import type { PrismaService } from '../../prisma/prisma.service';
import { AccountImportService } from './account-import.service';
import { parseRoleOverrides } from './account-import.dto';

describe('shared account importer', () => {
  it('does not override privileged source rows and skips privileged existing accounts', async () => {
    const prisma = {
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
