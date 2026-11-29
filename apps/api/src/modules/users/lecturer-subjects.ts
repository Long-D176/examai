import { BadRequestException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type { PrismaService } from '../../prisma/prisma.service';

export async function assertSubjectsExist(tx: Prisma.TransactionClient | PrismaService, ids: string[]): Promise<string[]> {
  const unique = [...new Set(ids)];
  if (unique.length && await tx.subject.count({ where: { id: { in: unique } } }) !== unique.length)
    throw new BadRequestException('Danh sách có môn học không hợp lệ');
  return unique;
}

/** Chỉ thêm môn; số trả về không tính phân công đã có hoặc được tạo đồng thời. */
export async function addLecturerSubjects(tx: Prisma.TransactionClient, lecturerId: string, subjectIds: string[]): Promise<number> {
  if (!subjectIds.length) return 0;
  const existing = new Set((await tx.lecturerSubject.findMany({ where: { lecturerId }, select: { subjectId: true } })).map(item => item.subjectId));
  const missing = [...new Set(subjectIds)].filter(id => !existing.has(id));
  if (!missing.length) return 0;
  const result = await tx.lecturerSubject.createMany({ data: missing.map(subjectId => ({ lecturerId, subjectId })), skipDuplicates: true });
  return result.count;
}
