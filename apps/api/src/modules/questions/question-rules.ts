/**
 * Bộ luật duy nhất một câu hỏi phải qua trước khi vào ngân hàng, dùng chung cho soạn tay, nhận câu AI và import
 * (cả bước xem trước lẫn commit). Thêm luật mới ở đây thì mọi nguồn đều áp dụng.
 *
 * Giới hạn độ dài khớp `CreateQuestionDto`/`OptionDto`: luồng AI và import không qua class-validator của HTTP nên
 * phải kiểm lại ở đây. Hàm chạy trên bản chữ thuần (sau khi `normalizeRichField` đã lọc HTML).
 */
export type QuestionRuleInput = {
  content: string;
  options: { content: string; isCorrect: boolean }[];
  explanation?: string | null;
  context?: string | null;
  bloomLevel?: string | null;
  source?: string | null;
  sourceType?: string | null;
  license?: string | null;
  externalId?: string | null;
};
export type QuestionRuleError = { code: string; message: string };

export const QUESTION_LIMITS = {
  contentMin: 2,
  content: 5000,
  explanation: 5000,
  context: 20000,
  option: 2000,
  meta: 500,
} as const;

const META_FIELDS = [
  ['bloomLevel', 'Mức Bloom'],
  ['source', 'Nguồn'],
  ['sourceType', 'Loại nguồn'],
  ['license', 'Giấy phép'],
  ['externalId', 'Mã nguồn'],
] as const;

export function questionRuleErrors(q: QuestionRuleInput): QuestionRuleError[] {
  const errors: QuestionRuleError[] = [];
  const add = (code: string, message: string) => errors.push({ code, message });
  const content = q.content.trim();
  if (content.length < QUESTION_LIMITS.contentMin) add('content_too_short', 'Nội dung câu hỏi quá ngắn');
  if (content.length > QUESTION_LIMITS.content)
    add('content_too_long', `Nội dung câu hỏi vượt ${QUESTION_LIMITS.content} ký tự`);
  if ((q.explanation?.trim().length ?? 0) > QUESTION_LIMITS.explanation)
    add('explanation_too_long', `Lời giải vượt ${QUESTION_LIMITS.explanation} ký tự`);
  if ((q.context?.trim().length ?? 0) > QUESTION_LIMITS.context)
    add('context_too_long', `Ngữ cảnh vượt ${QUESTION_LIMITS.context} ký tự`);
  for (const [field, label] of META_FIELDS)
    if ((q[field]?.length ?? 0) > QUESTION_LIMITS.meta)
      add('meta_too_long', `${label} vượt ${QUESTION_LIMITS.meta} ký tự`);

  if (q.options.length !== 4) {
    add('option_count', 'Câu hỏi phải có đúng 4 phương án');
    return errors;
  }
  const normalized = q.options.map((o) => o.content.normalize('NFC').trim().toLocaleLowerCase('vi'));
  if (normalized.some((value) => !value)) add('empty_option', 'Phương án không được để trống');
  else if (new Set(normalized).size !== 4) add('duplicate_options', 'Các phương án không được trùng nhau');
  if (q.options.some((o) => o.content.trim().length > QUESTION_LIMITS.option))
    add('option_too_long', `Phương án vượt ${QUESTION_LIMITS.option} ký tự`);
  if (q.options.filter((o) => o.isCorrect).length !== 1)
    add('invalid_answer', 'Phải có đúng một đáp án đúng');
  return errors;
}
