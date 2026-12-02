import { createHash } from 'node:crypto';

/** Kết quả rà soát bằng model cục bộ, lưu ở Question.aiAudit (xem scripts/ai-audit-bank.ts). */
export type AiAudit = {
  flags: string[];
  selfCheckAnswer?: string | null;
  distractorsSupported?: string[];
  model?: string;
  auditedAt?: string;
  /** Dấu vân tay nội dung + phương án + đáp án (v2: thêm tài liệu đi kèm) lúc rà; sửa câu thì cờ cũ hết hiệu lực. */
  fingerprint: string;
  /** 2 = fingerprint gồm cả context. Không có = bản rà đầu tiên (2026-11-13), chỉ gồm thân câu và phương án. */
  fingerprintVersion?: 2;
};

export type QualityQuestion = {
  content: string;
  context?: string | null;
  source?: string | null;
  difficulty?: string;
  options: { content: string; isCorrect: boolean }[];
  aiAudit?: unknown;
};

const fingerprintNorm = (value: string) => value.normalize('NFC').replace(/\s+/gu, ' ').trim();

/** Bản v1 (chỉ thân câu, phương án, đáp án) — giữ để đọc kết quả rà đã nhập trước khi có v2. */
export function legacyQuestionFingerprint(question: Pick<QualityQuestion, 'content' | 'options'>): string {
  const body = [fingerprintNorm(question.content), ...question.options.map((option) => `${option.isCorrect ? '*' : '-'}${fingerprintNorm(option.content)}`)].join(String.fromCharCode(31));
  return createHash('sha256').update(body).digest('hex').slice(0, 32);
}

/**
 * Dấu vân tay v2: thân câu, phương án, đáp án đúng và tài liệu đi kèm (sau chuẩn hoá khoảng trắng).
 * Kết luận rà soát suy ra từ tài liệu, nên sửa tài liệu cũng làm cờ cũ hết hiệu lực.
 */
export function questionFingerprint(question: Pick<QualityQuestion, 'content' | 'options' | 'context'>): string {
  const body = [legacyQuestionFingerprint(question), fingerprintNorm(question.context ?? '')].join(String.fromCharCode(31));
  return createHash('sha256').update(body).digest('hex').slice(0, 32);
}

function validAudit(question: QualityQuestion): AiAudit | undefined {
  const audit = question.aiAudit as AiAudit | null | undefined;
  if (!audit || typeof audit !== 'object' || !Array.isArray(audit.flags) || typeof audit.fingerprint !== 'string') return undefined;
  const current = audit.fingerprintVersion === 2 ? questionFingerprint(question) : legacyQuestionFingerprint(question);
  return audit.fingerprint === current ? audit : undefined;
}

export type QualityIssue = { code: string; severity: 'ERROR' | 'WARNING'; message: string };

export const QUALITY_CODES = ['EMPTY_STEM', 'OPTION_COUNT', 'EMPTY_OPTION', 'DUPLICATE_OPTION', 'CORRECT_COUNT', 'UNKNOWN_DIFFICULTY', 'NEXT_QUESTION_IN_OPTION', 'MISSING_IMAGE', 'MISSING_MATERIAL', 'SHORT_STEM', 'OPTIONS_IN_STEM', 'OPTIONS_MISMATCH', 'AI_ANSWER_MISMATCH', 'AI_MULTIPLE_CORRECT'] as const;

/** Bộ lọc ngân hàng câu hỏi theo chất lượng: mọi vấn đề, chỉ lỗi chặn duyệt, hoặc một mã cụ thể. */
export function matchesQualityFilter(issues: QualityIssue[], filter: string) {
  if (filter === 'issues') return issues.length > 0;
  if (filter === 'errors') return issues.some((issue) => issue.severity === 'ERROR');
  return issues.some((issue) => issue.code === filter);
}

const normalize = (value: string) => value.normalize('NFC').replace(/\s+/gu, ' ').trim().toLocaleLowerCase('vi');

export function assessQuestionQuality(question: QualityQuestion): QualityIssue[] {
  const issues: QualityIssue[] = [];
  const add = (code: string, severity: QualityIssue['severity'], message: string) => issues.push({ code, severity, message });
  const content = normalize(question.content);
  const options = question.options.map((option) => normalize(option.content));
  if (!content) add('EMPTY_STEM', 'ERROR', 'Nội dung câu hỏi rỗng');
  if (options.length !== 4) add('OPTION_COUNT', 'ERROR', 'Cần đúng 4 phương án');
  if (options.some((option) => !option)) add('EMPTY_OPTION', 'ERROR', 'Có phương án rỗng');
  const filledOptions = options.filter(Boolean);
  if (new Set(filledOptions).size !== filledOptions.length) add('DUPLICATE_OPTION', 'ERROR', 'Có phương án trùng nhau sau khi chuẩn hóa khoảng trắng');
  if (question.options.filter((option) => option.isCorrect).length !== 1) add('CORRECT_COUNT', 'ERROR', 'Cần đúng một phương án đúng');
  if (question.difficulty === 'UNKNOWN') add('UNKNOWN_DIFFICULTY', 'ERROR', 'Chưa phân loại độ khó');
  if (options.some((option) => /(?:^|\s)câu\s*\d+\s*[:.)]/iu.test(option))) add('NEXT_QUESTION_IN_OPTION', 'WARNING', 'Phương án có dấu hiệu chứa câu hỏi kế tiếp');
  if (/(?:hình\s+(?:sau|bên|dưới)|sơ\s*đồ\s+(?:sau|bên|dưới))/iu.test(content) && !/(?:https?:\/\/[^\s]+\.(?:png|jpe?g|gif|svg|webp)|<img\b|!\[[^\]]*\]\(|data:image\/)/iu.test(`${question.content} ${question.context ?? ''} ${question.source ?? ''}`)) add('MISSING_IMAGE', 'WARNING', 'Câu hỏi nhắc tới hình/sơ đồ nhưng không có hình hoặc nguồn hình');
  if (/(?:như\s+sau|sau\s+đây|dưới\s+đây)\s*:?\s*$/iu.test(content) && !question.context?.trim()) add('MISSING_MATERIAL', 'WARNING', 'Câu hỏi dẫn tới dữ liệu/mã "như sau" nhưng không có nội dung đi kèm');
  if (content && content.length < 12) add('SHORT_STEM', 'WARNING', 'Nội dung câu hỏi quá ngắn, cần kiểm tra thủ công');
  if (/(?:^|\s)a\s*[.:)]\s*.+\s+b\s*[.:)]\s*.+\s+c\s*[.:)]/iu.test(question.content)) add('OPTIONS_IN_STEM', 'WARNING', 'Thân câu có dấu hiệu chứa nhãn phương án A/B/C');
  const copied = copiedOptions(question.content);
  if (copied.length >= 3 && options.length) {
    const fold = (value: string) => normalize(value).replace(/[.;,:]+/gu, ' ').replace(/\s+/gu, ' ').trim();
    const stored = question.options.map((option) => fold(option.content)).filter(Boolean);
    const unmatched = copied.filter((segment) => { const text = fold(segment); return !stored.some((option) => text === option || text.startsWith(`${option} `)); });
    if (unmatched.length) add('OPTIONS_MISMATCH', 'WARNING', `Phương án chép trong thân câu khác phương án đã lưu (${unmatched.length}/${copied.length}); có thể bị trộn với câu khác, cần kiểm tra lại đáp án`);
  }
  // Cờ rà soát AI chỉ còn hiệu lực khi câu chưa bị sửa kể từ lúc rà (so dấu vân tay).
  const audit = validAudit(question);
  if (audit?.flags.includes('self_check_mismatch'))
    add('AI_ANSWER_MISMATCH', 'WARNING', `Rà soát AI: khi giải lại mà không biết đáp án, model chọn ${audit.selfCheckAnswer ?? '?'} — khác đáp án đã lưu. Thường do câu mơ hồ hoặc có nhiều đáp án đúng, đôi khi do lưu sai đáp án; kiểm tra lại câu`);
  if (audit?.flags.includes('multiple_correct'))
    add('AI_MULTIPLE_CORRECT', 'WARNING', `Rà soát AI: phương án ${(audit.distractorsSupported ?? []).join(', ') || '?'} có thể cũng đúng theo tài liệu đi kèm; kiểm tra câu có nhiều đáp án đúng`);
  return issues;
}

/** Các đoạn sau nhãn A./B./C./D. (đúng thứ tự) trong thân câu; rỗng nếu không có ít nhất A→B→C. */
function copiedOptions(content: string) {
  const text = content.trim();
  const marks: { start: number; end: number }[] = [];
  let cursor = 0;
  for (const label of ['A', 'B', 'C', 'D']) {
    const match = new RegExp(`(?:^|\\s)${label}\\s*[.:)]\\s*`, 'u').exec(text.slice(cursor));
    if (!match) break;
    marks.push({ start: cursor + match.index, end: cursor + match.index + match[0].length });
    cursor = cursor + match.index + match[0].length;
  }
  if (marks.length < 3 || !text.slice(0, marks[0].start).trim()) return [];
  return marks.map((mark, index) => text.slice(mark.end, marks[index + 1]?.start ?? text.length).trim());
}

const comparisonText = (value: string) => normalize(value)
  .replace(/[^\p{L}\p{N}\p{M}\s+*/=<>-]/gu, ' ')
  .replace(/\s*([+*/=<>-])\s*/gu, '$1')
  .replace(/\s+/gu, ' ').trim();

export function nearDuplicatePairs(questions: { id: string; content: string; options?: { content: string }[] }[]) {
  const prepared = questions.map(({ id, content, options }) => {
    const text = comparisonText(content);
    return {
      id, text,
      tokens: new Set(text.match(/[\p{L}\p{M}]{3,}|\p{N}+|[+*/=<>-]/gu) ?? []),
      options: options && new Set(options.map((option) => comparisonText(option.content)).filter(Boolean)),
    };
  });
  const pairs: { firstId: string; secondId: string; similarity: number }[] = [];
  for (let i = 0; i < prepared.length; i++) for (let j = i + 1; j < prepared.length; j++) {
    const a = prepared[i]; const b = prepared[j];
    const secondOptions = b.options;
    if (a.options?.size && secondOptions?.size && ![...a.options].some((option) => secondOptions.has(option))) continue;
    const exactOnly = Math.min(a.tokens.size, b.tokens.size) < 4
      || !/[\p{L}\p{M}]{3,}/u.test(a.text) || !/[\p{L}\p{M}]{3,}/u.test(b.text);
    const similarity = exactOnly
      ? Number(Boolean(a.text) && a.text === b.text)
      : [...a.tokens].filter((token) => b.tokens.has(token)).length / new Set([...a.tokens, ...b.tokens]).size;
    if (similarity >= 0.85) pairs.push({ firstId: a.id, secondId: b.id, similarity });
  }
  return pairs;
}
