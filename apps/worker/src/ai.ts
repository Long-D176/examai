export type GeneratedPayload = { question: string; options: string[]; answer: number; explanation?: string; context?: string };

export function validateCandidate(value: unknown): { payload?: GeneratedPayload; errors?: string[] } {
  const errors: string[] = [];
  if (!value || typeof value !== 'object') return { errors: ['payload_not_object'] };
  const payload = value as Partial<GeneratedPayload>;
  if (typeof payload.question !== 'string' || !payload.question.trim()) errors.push('empty_question');
  if (!Array.isArray(payload.options) || payload.options.length !== 4 || payload.options.some((option) => typeof option !== 'string' || !option.trim())) errors.push('invalid_options');
  if (Array.isArray(payload.options) && new Set(payload.options.map((option) => String(option).normalize('NFC').trim().toLocaleLowerCase('vi'))).size !== payload.options.length) errors.push('duplicate_options');
  if (!Number.isInteger(payload.answer) || Number(payload.answer) < 0 || Number(payload.answer) > 3) errors.push('invalid_answer');
  return errors.length ? { errors } : { payload: payload as GeneratedPayload };
}

export function mockCandidates(count: number, context = '', mode = process.env.MOCK_AI_MODE ?? 'success'): unknown[] {
  if (mode === 'malformed') return [{ wrong: true }];
  if (mode === 'duplicate') return [{ question: 'Câu hỏi mock?', options: ['A', 'A', 'C', 'D'], answer: 0 }];
  return Array.from({ length: count }, (_, index) => ({
    question: `Câu hỏi AI mô phỏng số ${index + 1}?`,
    options: [`Phương án A${index + 1}`, `Phương án B${index + 1}`, `Phương án C${index + 1}`, `Phương án D${index + 1}`],
    answer: index % 4,
    explanation: 'Nội dung do provider mock tạo, cần giảng viên kiểm duyệt.',
    context: context.slice(0, 800) || undefined,
  }));
}
