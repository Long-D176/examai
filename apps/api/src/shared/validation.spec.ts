import type { ArgumentMetadata } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { CreateSubjectDto } from '../modules/academics/dto';
import { CreateAiJobDto } from '../modules/ai/dto';
import { CreateExamDto, SetRulesDto } from '../modules/exams/dto';
import { CreateQuestionDto } from '../modules/questions/dto';
import { OwnerCreateUserDto } from '../modules/owner/dto';
import { TechnicianCreateUserDto } from '../modules/users/dto';
import { vietnameseValidationPipe } from './validation';

describe('Thông báo lỗi DTO', () => {
  it.each([
    [CreateExamDto, { title: 'a'.repeat(201) }, 'Tên kỳ thi không được dài quá 200 ký tự'],
    [TechnicianCreateUserDto, { displayName: 'a'.repeat(121) }, 'Họ tên không được dài quá 120 ký tự'],
    [OwnerCreateUserDto, { email: 'abc' }, 'Email không đúng định dạng email'],
    [CreateSubjectDto, { code: 'a'.repeat(51) }, 'Mã không được dài quá 50 ký tự'],
    [SetRulesDto, { rules: [{ weight: 0, count: 1, difficulty: 'EASY' }] }, 'Trọng số (mục 1) phải lớn hơn hoặc bằng 0.0001'],
    [CreateQuestionDto, { content: 'a'.repeat(5001) }, 'Nội dung không được dài quá 5000 ký tự'],
    [CreateAiJobDto, { count: 999 }, 'Số câu từ 1 đến 20'],
  ] as const)('trả 400 tiếng Việt cho %s', async (metatype, body, expected) => {
    const error = await vietnameseValidationPipe().transform(body, { type: 'body', metatype } as ArgumentMetadata).catch((cause) => cause);
    expect(error.getStatus()).toBe(400);
    const { message } = error.getResponse();
    expect(message).toContain(expected);
    expect(message.join(' ')).not.toMatch(/\b(?:must|should|shorter than|property .* should)\b/u);
  });
});
