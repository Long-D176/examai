import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { readdir, stat, unlink } from 'node:fs/promises';
import path from 'node:path';
import { PrismaService } from '../../prisma/prisma.service';

type DocumentStore = { knowledgeDocument: { findMany(args: { where: { storagePath: { in: string[] } }; select: { storagePath: true } }): Promise<{ storagePath: string }[]> } };

export function knowledgeUploadRoot() {
  return path.resolve(process.env.UPLOAD_DIR ?? './uploads', 'knowledge');
}

/**
 * Xóa file PDF trong thư mục tải lên không thuộc tài liệu nào (bản ghi DB không tạo được, hoặc tài liệu đã bị xóa) và
 * cũ hơn `olderThanMs`. Không bao giờ xóa file còn được `KnowledgeDocument` tham chiếu: đó là học liệu nguồn.
 */
export async function removeOrphanUploads(store: DocumentStore, root: string, olderThanMs: number, now = Date.now()) {
  let names: string[];
  try { names = await readdir(root); } catch { return { scanned: 0, removed: 0 }; }
  const candidates: string[] = [];
  for (const name of names) {
    if (!/\.(pdf|docx|xlsx|csv|txt|md)$/i.test(name)) continue;
    const file = path.join(root, name);
    const info = await stat(file).catch(() => undefined);
    if (info?.isFile() && now - info.mtimeMs > olderThanMs) candidates.push(file);
  }
  if (!candidates.length) return { scanned: names.length, removed: 0 };
  const referenced = new Set((await store.knowledgeDocument.findMany({ where: { storagePath: { in: candidates } }, select: { storagePath: true } })).map((row) => row.storagePath));
  let removed = 0;
  for (const file of candidates) {
    if (referenced.has(file)) continue;
    await unlink(file).then(() => { removed++; }, () => undefined);
  }
  return { scanned: names.length, removed };
}

/** Chạy dọn file mồ côi khi khởi động và mỗi giờ. `UPLOAD_ORPHAN_RETENTION_HOURS=0` tắt việc dọn. */
@Injectable()
export class UploadRetentionService implements OnModuleInit, OnModuleDestroy {
  private timer?: NodeJS.Timeout;
  constructor(private readonly prisma: PrismaService) {}

  onModuleInit() {
    const hours = Number(process.env.UPLOAD_ORPHAN_RETENTION_HOURS ?? 24);
    if (!Number.isFinite(hours) || hours <= 0) return;
    const run = () => void removeOrphanUploads(this.prisma, knowledgeUploadRoot(), hours * 3_600_000)
      .then(({ removed }) => { if (removed) console.info(JSON.stringify({ event: 'orphan_uploads_removed', removed })); })
      .catch((error) => console.error(JSON.stringify({ event: 'orphan_upload_cleanup_failed', error: String(error).slice(0, 200) })));
    run();
    this.timer = setInterval(run, 3_600_000);
    this.timer.unref();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }
}
