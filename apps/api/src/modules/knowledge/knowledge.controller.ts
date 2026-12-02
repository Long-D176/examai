import { BadRequestException, HttpException, Controller, Get, NotFoundException, Param, Post, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiConsumes, ApiTags } from '@nestjs/swagger';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { extractPdfPages } from '../../shared/documents/read';
import { PrismaService } from '../../prisma/prisma.service';
import { CurrentUser, Roles } from '../../shared/auth.decorators';
import { AuthGuard } from '../../shared/auth.guard';
import type { AuthUser } from '../../shared/auth.types';
import { CsrfGuard } from '../../shared/csrf.guard';
import { RolesGuard } from '../../shared/roles.guard';
import { knowledgeUploadRoot } from './upload-retention';
import { detectKind, DocumentReadError, extractDocumentPages, type DocumentKind } from '../../shared/documents/read';

/** Tệp PDF thật bắt đầu bằng chữ ký `%PDF-`; chỉ tin đuôi tệp hay MIME do trình duyệt gửi thì nhận được tệp đổi tên. */
export function looksLikePdf(buffer: Buffer | undefined) {
  return Boolean(buffer && buffer.length >= 5 && buffer.subarray(0, 5).toString('latin1') === '%PDF-');
}

/** PDF được đọc trong worker giới hạn thời gian và bộ nhớ. */
export const extractPages = extractPdfPages;

@ApiTags('knowledge')
@Controller('knowledge/documents')
@UseGuards(AuthGuard, RolesGuard)
@Roles('LECTURER')
export class KnowledgeController {
  constructor(private readonly prisma: PrismaService) {}
  @Post() @UseGuards(CsrfGuard) @UseInterceptors(FileInterceptor('file', { limits: { fileSize: Number(process.env.MAX_UPLOAD_BYTES ?? 10_485_760) } })) @ApiConsumes('multipart/form-data')
  async upload(@UploadedFile() file: Express.Multer.File, @CurrentUser() user: AuthUser) {
    if (!file) throw new BadRequestException('Thiếu tệp tài liệu');
    if (!file.buffer.length) throw new BadRequestException('Tệp tài liệu rỗng (0 B)');
    // PDF giữ đúng cách đọc cũ (số trang thật); Word/Excel/CSV/TXT chia theo đoạn thành các "phần" ~3000 ký tự.
    let kind: DocumentKind;
    try { kind = detectKind(file.originalname, file.buffer); } catch (error) {
      if (error instanceof DocumentReadError) throw new BadRequestException(error.message);
      throw error;
    }
    if (kind === 'pdf' && !looksLikePdf(file.buffer)) throw new BadRequestException('Tệp PDF không hợp lệ');
    const hash = createHash('sha256').update(file.buffer).digest('hex');
    const existing = await this.prisma.knowledgeDocument.findUnique({ where: { ownerId_contentHash: { ownerId: user.id, contentHash: hash } } });
    if (existing) return existing;
    let pages: { page: number; text: string }[] = [];
    try { pages = kind === 'pdf' ? await extractPages(file.buffer) : (await extractDocumentPages(file.originalname, file.buffer)).pages; } catch (error) {
      if (error instanceof DocumentReadError) throw new BadRequestException(error.message);
      if (error instanceof HttpException) throw error;
      pages = [];
    }
    const root = knowledgeUploadRoot();
    await mkdir(root, { recursive: true });
    const extension = path.extname(file.originalname).toLowerCase().replace(/[^.a-z]/g, '') || `.${kind}`;
    const storagePath = path.join(root, `${randomUUID()}${extension}`);
    await writeFile(storagePath, file.buffer, { flag: 'wx' });
    const rows = this.chunkPages(pages, 1600, 200);
    const status = rows.length ? 'READY' : 'NEEDS_OCR';
    let document;
    try {
      // Tài liệu và các chunk cùng một giao dịch: không có tài liệu READY thiếu chunk.
      document = await this.prisma.$transaction(async (tx) => {
        const created = await tx.knowledgeDocument.create({
          data: { ownerId: user.id, sourceName: file.originalname, contentHash: hash, storagePath, status },
        });
        if (rows.length) await tx.knowledgeChunk.createMany({ data: rows.map((row) => ({ documentId: created.id, ...row })) });
        return created;
      });
    } catch (error) {
      // Không để lại file mồ côi. Hai lần tải cùng tệp đồng thời: lần thua dùng tài liệu đã có.
      await unlink(storagePath).catch(() => undefined);
      const raced = await this.prisma.knowledgeDocument.findUnique({ where: { ownerId_contentHash: { ownerId: user.id, contentHash: hash } } });
      if (raced) return raced;
      throw error;
    }
    return { ...document, chunkCount: rows.length, pageCount: pages.length, message: rows.length ? undefined : kind === 'pdf' ? 'PDF không có text; cần OCR ngoài phạm vi v1' : 'Tệp không có nội dung chữ để sinh câu hỏi' };
  }
  /** Chunk từng trang riêng để mỗi chunk mang đúng số trang; ordinal đếm lại từ 0 trong mỗi trang. */
  chunkPages(pages: { page: number; text: string }[], size: number, overlap: number) {
    return pages.flatMap(({ page, text }) => this.chunk(text, size, overlap).filter((chunk) => chunk.trim()).map((chunk, ordinal) => ({ page, ordinal, text: chunk })));
  }
  @Get(':id')
  async get(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    const document = await this.prisma.knowledgeDocument.findFirst({ where: { id, ownerId: user.id }, include: { _count: { select: { chunks: true } } } });
    if (!document) throw new NotFoundException('Không tìm thấy tài liệu');
    return document;
  }
  chunk(text: string, size: number, overlap: number) {
    if (size <= overlap || overlap < 0) throw new Error('Cấu hình chunk không hợp lệ');
    const chunks: string[] = [];
    let start = 0;
    while (start < text.length) {
      const end = Math.min(start + size, text.length);
      chunks.push(text.slice(start, end));
      if (end >= text.length) break;
      start = end - overlap;
    }
    return chunks;
  }
}
