import { mkdtemp, readdir, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { looksLikePdf } from './knowledge.controller';
import { removeOrphanUploads } from './upload-retention';

describe('looksLikePdf', () => {
  it('chỉ nhận tệp có chữ ký %PDF-', () => {
    expect(looksLikePdf(Buffer.from('%PDF-1.7\n...'))).toBe(true);
    expect(looksLikePdf(Buffer.from('<html>đổi tên thành .pdf</html>'))).toBe(false);
    expect(looksLikePdf(Buffer.from('%PD'))).toBe(false);
    expect(looksLikePdf(undefined)).toBe(false);
  });
});

describe('removeOrphanUploads', () => {
  let root = '';
  const hour = 3_600_000;
  const now = Date.now();
  beforeEach(async () => { root = await mkdtemp(path.join(tmpdir(), 'examai-uploads-')); });
  afterEach(async () => { await rm(root, { recursive: true, force: true }); });

  async function file(name: string, ageHours: number) {
    const full = path.join(root, name);
    await writeFile(full, '%PDF-1.4');
    const time = new Date(now - ageHours * hour);
    await utimes(full, time, time);
    return full;
  }

  it('xóa học liệu cũ (PDF, Word…) không thuộc tài liệu nào, giữ file được tham chiếu, file mới và file khác loại', async () => {
    const referenced = await file('kept.pdf', 48);
    await file('orphan.pdf', 48);
    await file('fresh-orphan.pdf', 1);
    await file('notes.log', 48);
    await file('orphan.docx', 48);
    const store = { knowledgeDocument: { findMany: async ({ where }: { where: { storagePath: { in: string[] } } }) => where.storagePath.in.filter((p) => p === referenced).map((storagePath) => ({ storagePath })) } };
    const result = await removeOrphanUploads(store, root, 24 * hour, now);
    expect(result.removed).toBe(2);
    expect((await readdir(root)).sort()).toEqual(['fresh-orphan.pdf', 'kept.pdf', 'notes.log']);
  });

  it('không lỗi khi thư mục chưa tồn tại', async () => {
    const store = { knowledgeDocument: { findMany: async () => [] } };
    await expect(removeOrphanUploads(store, path.join(root, 'missing'), hour, now)).resolves.toEqual({ scanned: 0, removed: 0 });
  });
});
