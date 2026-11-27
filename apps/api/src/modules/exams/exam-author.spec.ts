import { ForbiddenException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import type { AuthUser } from '../../shared/auth.types';
import { ExamsService } from './exams.service';

const user = (id: string, role: AuthUser['role']): AuthUser => ({ id, role, email: `${id}@example.com`, displayName: id, canReviewQuestions: false });
const admin = user('admin-1', 'TECHNICIAN');
const author = user('lecturer-author', 'LECTURER');
const other = user('lecturer-other', 'LECTURER');

describe('Phân quyền ra đề', () => {
  const centralized = { type: 'CENTRALIZED', creatorId: admin.id, authorId: author.id };
  const classBased = { type: 'CLASS_BASED', creatorId: other.id, authorId: null };

  it('Admin không bao giờ soạn đề, kể cả kỳ thi mình tạo', () => {
    expect(() => ExamsService.assertPaperEditor(centralized, admin)).toThrow(ForbiddenException);
    expect(() => ExamsService.assertPaperEditor({ ...centralized, authorId: null }, admin)).toThrow(/Admin không soạn đề/);
  });

  it('Kỳ thi tập trung chỉ giảng viên được giao soạn đề', () => {
    expect(() => ExamsService.assertPaperEditor(centralized, author)).not.toThrow();
    expect(() => ExamsService.assertPaperEditor(centralized, other)).toThrow(/không phải giảng viên được giao/);
    expect(() => ExamsService.assertPaperEditor({ ...centralized, authorId: null }, author)).toThrow(ForbiddenException);
  });

  it('Kỳ thi theo lớp do giảng viên tạo soạn đề', () => {
    expect(() => ExamsService.assertPaperEditor(classBased, other)).not.toThrow();
    expect(() => ExamsService.assertPaperEditor(classBased, author)).toThrow(ForbiddenException);
  });

  it('Thông tin và phạm vi chỉ người tạo sửa; giảng viên ra đề chỉ xem', () => {
    expect(() => ExamsService.assertOrganizer(centralized, admin)).not.toThrow();
    expect(() => ExamsService.assertOrganizer(centralized, author)).toThrow(/Chỉ người tạo kỳ thi/);
  });

  it('Người tạo hoặc người ra đề đều xem được kỳ thi', () => {
    expect(ExamsService.accessWhere(author.id)).toEqual({ OR: [{ creatorId: author.id }, { authorId: author.id }] });
  });
});
