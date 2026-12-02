import { BadRequestException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { isUUID } from 'class-validator';

export function lecturerFilters(role = '', review = '', subjectId = ''): Prisma.UserWhereInput {
  if (review && !['on', 'off', 'nosubj'].includes(review))
    throw new BadRequestException('Bộ lọc quyền duyệt không hợp lệ');
  if (subjectId && (typeof subjectId !== 'string' || !isUUID(subjectId, '4')))
    throw new BadRequestException('Môn phụ trách không hợp lệ');
  if (!review && !subjectId) return {};
  if (role && role !== 'LECTURER')
    throw new BadRequestException('Quyền duyệt và môn phụ trách chỉ áp dụng cho giảng viên');
  return {
    role: 'LECTURER',
    ...(review === 'on' || review === 'off' ? { canReviewQuestions: review === 'on' } : {}),
    ...(review === 'nosubj' || review === 'off' || subjectId ? { subjectAssignments: {
      ...(review === 'nosubj' ? { none: {} } : {}),
      ...(review === 'off' || subjectId ? { some: subjectId ? { subjectId } : {} } : {}),
    } } : {}),
  };
}
