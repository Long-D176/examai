import { Difficulty } from '@prisma/client';
import { normalizeRichField } from '../../shared/rich-text';
import { assessQuestionQuality, nearDuplicatePairs } from '../questions/question-quality';
import { questionRuleErrors } from '../questions/question-rules';
import { missingOptionsMessage, optionColumns } from './question-columns';
import {
  createSimilarityIndex,
  normalizeSimilarity,
  similarityMinScore,
  type SimilarityDocument,
} from '../questions/similarity';
export type RawQuestion = Record<string, unknown>;
export type NormalizedQuestion = {
  content: string;
  /** HTML đã lọc; chỉ có khi trường thật sự có định dạng, `content` luôn là bản chữ thuần của nó. */
  contentHtml?: string;
  options: { content: string; isCorrect: boolean; contentHtml?: string }[];
  explanation?: string;
  explanationHtml?: string;
  context?: string;
  difficulty: Difficulty;
  bloomLevel?: string;
  source: string;
  sourceType?: string;
  license?: string;
  externalId?: string;
};

/** Trường có thể kèm HTML: lọc HTML và suy chữ thuần từ nó. Không có HTML thì sửa khoảng cách chữ như trước. */
function richField(text: unknown, html: unknown, repair: (text: string) => string = (value) => value) {
  if (typeof html === 'string' && html) {
    const field = normalizeRichField(String(text ?? ''), html);
    return { text: field.text, html: field.html ?? undefined };
  }
  return { text: repair(String(text ?? '')).trim(), html: undefined };
}
const optionParts = (value: unknown): { content?: unknown; contentHtml?: unknown } =>
  value && typeof value === 'object' ? value : { content: value };

export function normalize(
  row: RawQuestion,
  repair: (text: string) => string = (text) => text,
): NormalizedQuestion {
  if (!row || typeof row !== 'object' || Array.isArray(row))
    throw new Error('invalid_row: Dòng phải là đối tượng');
  const stem = richField(row.question ?? row.content, row.contentHtml, repair);
  const content = stem.text;
  if (content.length > 20000) throw new Error('too_long: Nội dung quá dài');
  if (!content) throw new Error('empty_question: Nội dung câu hỏi trống');
  const rawOptions = Array.isArray(row.options) ? row.options : optionColumns.map((column) => row[column]);
  if (!Array.isArray(row.options)) {
    const missing = optionColumns.filter((column) => !Object.hasOwn(row, column));
    if (missing.length) throw new Error(`empty_option: ${missingOptionsMessage(missing)}`);
  }
  const fields = rawOptions.map((value) => {
    const part = optionParts(value);
    return richField(part.content, part.contentHtml, repair);
  });
  const options = fields.map((field) => field.text);
  if (options.length !== 4 || options.some((value) => !value))
    throw new Error('empty_option: Phải có đủ 4 phương án');
  const unique = new Set(options.map((value) => value.normalize('NFC').toLocaleLowerCase('vi')));
  if (unique.size !== 4) throw new Error('duplicate_options: Phương án bị trùng');
  // Number('') và Number(null) đều là 0: ô đáp án trống không được trở thành "đáp án A".
  const correct = Array.isArray(row.options)
    ? row.options.filter((o) => o && typeof o === 'object' && o.isCorrect === true)
    : [];
  const rawAnswer =
    row.correct_answer ??
    (correct.length === 1
      ? (row.options as { isCorrect: boolean }[]).findIndex((o) => o.isCorrect === true)
      : undefined);
  const answer =
    typeof rawAnswer === 'number'
      ? rawAnswer
      : typeof rawAnswer === 'string' && rawAnswer.trim()
        ? Number(rawAnswer)
        : Number.NaN;
  if (!Number.isInteger(answer) || answer < 0 || answer > 3)
    throw new Error('invalid_answer: Thiếu hoặc sai đáp án đúng (A–D, hoặc 0–3 trong Excel/CSV)');
  const difficultyKey = String(row.difficulty ?? 'UNKNOWN').toUpperCase();
  const difficulty = Object.values(Difficulty).includes(difficultyKey as Difficulty)
    ? (difficultyKey as Difficulty)
    : Difficulty.UNKNOWN;
  const explanation = richField(row.explanation, row.explanationHtml, repair);
  return {
    content,
    ...(stem.html ? { contentHtml: stem.html } : {}),
    options: fields.map((field, index) => ({
      content: field.text,
      isCorrect: index === answer,
      ...(field.html ? { contentHtml: field.html } : {}),
    })),
    explanation: explanation.text || undefined,
    ...(explanation.html ? { explanationHtml: explanation.html } : {}),
    context: repair(String(row.context ?? '')).trim() || undefined,
    difficulty,
    bloomLevel: String(row.bloomLevel ?? row.bloom_level ?? '').trim() || undefined,
    source: String(row.source ?? 'import').trim(),
    sourceType: String(row.sourceType ?? row.source_type ?? '').trim() || undefined,
    license: String(row.license ?? '').trim() || undefined,
    externalId: String(row.externalId ?? row.id ?? row.external_id ?? '').trim() || undefined,
  };
}

export type Hint = { code: string; message: string; rowNumbers?: number[] };
export type ImportRow = {
  rowNumber: number;
  status: 'VALID' | 'ERROR';
  data: NormalizedQuestion;
  raw: RawQuestion;
  errors: Hint[];
  hints: Hint[];
  excluded: boolean;
  difficultySource: 'FILE' | 'MANUAL' | null;
  suggestion?: { difficulty: 'EASY' | 'MEDIUM' | 'HARD'; reason: string; model: string };
  duplicate?: boolean;
};
export type Analysis = {
  rows: ImportRow[];
  columnHints?: Hint[];
  subjectId?: string;
  subjectSuggestion?: { subjectId: string; reason: string; method: 'ai' | 'mock' | 'lexical' | 'single' };
  hints: Hint[];
};

export function reviewRow(raw: RawQuestion, rowNumber: number, previous?: ImportRow): ImportRow {
  let data: NormalizedQuestion;
  const errors: Hint[] = [];
  try {
    data = normalize(raw);
    // Cùng bộ luật với lúc lưu câu (questions.create): dòng nào sẽ bị từ chối khi commit thì báo ngay ở bước xem trước.
    errors.push(...ruleHints(data));
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Dòng không hợp lệ';
    errors.push({ code: message.split(':')[0], message });
    const values = Array.isArray(raw?.options)
      ? raw.options
      : optionColumns.map((column) => raw?.[column]);
    const stem = richField(raw?.content ?? raw?.question, raw?.contentHtml);
    const explanation = richField(raw?.explanation, raw?.explanationHtml);
    data = {
      content: stem.text,
      ...(stem.html ? { contentHtml: stem.html } : {}),
      options: Array.from({ length: 4 }, (_, i) => {
        const part = optionParts(values[i]);
        const field = richField(part.content, part.contentHtml);
        return {
          content: field.text,
          ...(field.html ? { contentHtml: field.html } : {}),
          isCorrect:
            typeof values[i] === 'object'
              ? (values[i] as { isCorrect?: boolean })?.isCorrect === true
              : String(raw?.correct_answer) === String(i),
        };
      }),
      difficulty: Object.values(Difficulty).includes(
        String(raw?.difficulty).toUpperCase() as Difficulty,
      )
        ? (String(raw?.difficulty).toUpperCase() as Difficulty)
        : 'UNKNOWN',
      source: String(raw?.source ?? 'import'),
      externalId: String(raw?.externalId ?? raw?.id ?? raw?.external_id ?? '') || undefined,
      explanation: explanation.text,
      ...(explanation.html ? { explanationHtml: explanation.html } : {}),
      context: String(raw?.context ?? ''),
      license: String(raw?.license ?? '') || undefined,
      bloomLevel: String(raw?.bloomLevel ?? raw?.bloom_level ?? '') || undefined,
      sourceType: String(raw?.sourceType ?? raw?.source_type ?? '') || undefined,
    };
  }
  const difficultySource = previous
    ? data.difficulty !== previous.data.difficulty
      ? 'MANUAL'
      : previous.difficultySource
    : data.difficulty === 'UNKNOWN'
      ? null
      : 'FILE';
  const unchanged = previous && JSON.stringify(data) === JSON.stringify(previous.data);
  return {
    rowNumber,
    status: errors.length ? 'ERROR' : 'VALID',
    data,
    raw: previous?.raw ?? raw,
    errors,
    hints: rowHints(data),
    excluded: previous?.excluded ?? false,
    difficultySource,
    ...(unchanged && previous.suggestion ? { suggestion: previous.suggestion } : {}),
  };
}
const ruleHints = (data: NormalizedQuestion): Hint[] =>
  questionRuleErrors(data).map(({ code, message }) => ({ code, message: `${code}: ${message}` }));

/**
 * Lô đã lưu trước khi luật mới được thêm vẫn giữ trạng thái VALID cũ: kiểm lại theo luật hiện hành mỗi lần đọc,
 * để bảng xem trước và commit luôn thấy cùng một kết quả.
 */
export function recheckRules(analysis: Analysis): Analysis {
  for (const row of analysis.rows) {
    if (row.status !== 'VALID') continue;
    const errors = ruleHints(row.data);
    if (errors.length) Object.assign(row, { status: 'ERROR', errors });
  }
  return analysis;
}
export function rowHints(data: NormalizedQuestion): Hint[] {
  const hints: Hint[] = assessQuestionQuality(data).map(({ code, message }) => ({ code, message }));
  if (/^[=@]/u.test(data.content))
    hints.push({ code: 'FORMULA_PREFIX', message: 'Nội dung bắt đầu bằng ký tự công thức (=, +, -, @).' });
  if (!data.explanation?.trim())
    hints.push({ code: 'MISSING_EXPLANATION', message: 'Chưa có lời giải.' });
  const answer = data.options.find((o) => o.isCorrect)?.content.length ?? 0;
  const others = data.options.filter((o) => !o.isCorrect).map((o) => o.content.length);
  if (answer > 30 && answer > 2 * Math.max(...others, 1))
    hints.push({ code: 'LONG_CORRECT_ANSWER', message: 'Đáp án đúng dài hơn hẳn phương án khác.' });
  return hints;
}
export const asDocument = (row: ImportRow): SimilarityDocument => ({
  id: `row:${row.rowNumber}`,
  content: row.data.content,
  correctOption: row.data.options.find((o) => o.isCorrect)?.content ?? '',
});
type ExactQuestion = Pick<NormalizedQuestion, 'content' | 'options'>;

export function exactQuestionKey(question: ExactQuestion) {
  const fold = (value: string) => value.normalize('NFC').replace(/\s+/gu, ' ').trim().toLocaleLowerCase('vi');
  const options = question.options.map(({ content, isCorrect }) => JSON.stringify([fold(content), isCorrect])).sort();
  return JSON.stringify([fold(question.content), options]);
}

export function exactDuplicateHint(row: ImportRow, seen: Map<string, number | null>): Hint | undefined {
  const key = exactQuestionKey(row.data);
  const previous = seen.get(key);
  if (previous === undefined) {
    seen.set(key, row.rowNumber);
    return;
  }
  return previous === null
    ? { code: 'DUPLICATE_BANK', message: 'Trùng hoàn toàn với câu trong ngân hàng môn học; sẽ bỏ qua khi nhập.' }
    : { code: 'DUPLICATE_FILE', message: `Trùng hoàn toàn với dòng ${previous}; sẽ bỏ qua khi nhập.`, rowNumbers: [previous] };
}

export function enrichHints(
  analysis: Analysis,
  bank: SimilarityDocument[] = [],
  existingKeys = new Set<string>(),
  exactBank = new Map<string, number | null>(),
) {
  const valid = analysis.rows.filter((r) => r.status === 'VALID' && !r.excluded);
  const fileDocuments = valid.map(asDocument);
  const fileById = new Map(valid.map((row) => [`row:${row.rowNumber}`, row.data]));
  const inFile = createSimilarityIndex(fileDocuments);
  const inBank = createSimilarityIndex(bank);
  const seen = new Set(existingKeys);
  const exactSeen = new Map(exactBank);
  for (const row of analysis.rows) {
    row.hints = rowHints(row.data);
    row.duplicate = false;
    if (row.excluded || row.status !== 'VALID') continue;
    const key = `${row.data.source}\0${row.data.externalId}`;
    if (row.data.externalId) {
      row.duplicate = seen.has(key);
      seen.add(key);
    }
    if (row.duplicate)
      row.hints.push({
        code: 'DUPLICATE_EXTERNAL_ID',
        message: 'Mã nguồn đã có; sẽ bỏ qua khi nhập.',
      });
    const exact = exactDuplicateHint(row, exactSeen);
    if (exact) { row.duplicate = true; row.hints.push(exact); }
    if (row.duplicate) continue;
    const target = asDocument(row);
    const candidates = inFile(target, { limit: 20, minScore: 0, existenceOnly: true });
    // Bản sao y hệt của dòng này đã được đánh "Trùng hoàn toàn" và bỏ qua; không báo thêm "Gần trùng" ở dòng gốc.
    const rowKey = exactQuestionKey(row.data);
    if (candidates.some((hit) => {
      const candidate = fileById.get(hit.id);
      return candidate && exactQuestionKey(candidate) !== rowKey && nearDuplicatePairs([{ ...row.data, id: target.id }, { ...candidate, id: hit.id }]).length > 0;
    }))
      row.hints.push({ code: 'NEAR_DUPLICATE_FILE', message: 'Gần trùng câu khác trong tệp.' });
    if (
      inBank(asDocument(row), { limit: 1, minScore: similarityMinScore(), existenceOnly: true })
        .length
    )
      row.hints.push({ code: 'SIMILAR_BANK', message: 'Có câu tương tự trong ngân hàng môn học.' });
  }
  analysis.hints = [...(analysis.columnHints ?? []), ...batchHints(analysis.rows)];
  return analysis;
}
export function batchHints(rows: ImportRow[]): Hint[] {
  const valid = rows.filter((r) => r.status === 'VALID' && !r.excluded);
  const hints: Hint[] = [];
  const add = (code: string, message: string, selected: ImportRow[]) =>
    hints.push({ code, message, rowNumbers: selected.map((r) => r.rowNumber) });
  for (let i = 0; i < 4; i++) {
    const matches = valid.filter((r) => r.data.options[i]?.isCorrect);
    if (matches.length > valid.length / 2)
      add('ANSWER_SKEW', `Hơn 50% đáp án đúng là ${String.fromCharCode(65 + i)}.`, matches);
  }
  const missing = valid.filter((r) => !r.data.explanation?.trim());
  if (missing.length)
    add(
      'MISSING_EXPLANATION_RATE',
      `${missing.length}/${valid.length} câu chưa có lời giải.`,
      missing,
    );
  if (valid.length && !valid.some((r) => r.data.difficulty === 'HARD'))
    add('DIFFICULTY_SKEW', 'Chưa có câu được phân loại Khó.', valid);
  const duplicates = valid.filter((r) => r.duplicate);
  if (duplicates.length)
    add('DUPLICATE_ROWS', `${duplicates.length} câu trùng sẽ bỏ qua khi nhập.`, duplicates);
  add(
    'REVIEW_REQUIRED',
    `${valid.filter((r) => !r.duplicate).length} câu sẽ chờ người duyệt.`,
    valid,
  );
  return hints;
}
export function lexicalSubject(
  samples: string[],
  subjects: { id: string; name: string; contents: string[] }[],
) {
  const words = (s: string) =>
    new Set(
      normalizeSimilarity(s)
        .split(' ')
        .filter((w) => w.length > 2),
    );
  const query = words(samples.join(' '));
  const ranked = subjects
    .map((s) => {
      const tokens = words([s.name, ...s.contents].join(' '));
      return {
        ...s,
        score: [...query].filter((w) => tokens.has(w)).length / Math.sqrt(tokens.size || 1),
      };
    })
    .sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
  return ranked[0]
    ? {
        subjectId: ranked[0].id,
        reason: ranked[0].score
          ? 'Trùng từ với tên môn và câu trong ngân hàng.'
          : 'Chưa đủ từ trùng; hãy kiểm tra môn trước khi dùng.',
        method: 'lexical' as const,
      }
    : undefined;
}
export function mockDifficulty(content: string) {
  const difficulty = /tính|suy luận|tình huống|bao đóng|truy vấn/iu.test(content)
    ? 'HARD'
    : /so sánh|phân biệt|vì sao|giải thích/iu.test(content)
      ? 'MEDIUM'
      : 'EASY';
  return {
    difficulty: difficulty as 'EASY' | 'MEDIUM' | 'HARD',
    reason: 'Heuristic mock (demo), cần giảng viên kiểm tra.',
    model: 'mock',
  };
}
export function committedDifficulty(row: ImportRow, accept: boolean) {
  if (accept && row.data.difficulty === 'UNKNOWN' && row.suggestion)
    return { difficulty: row.suggestion.difficulty, difficultySource: 'AI' };
  return { difficulty: row.data.difficulty, difficultySource: row.difficultySource };
}
/** Bản sửa thay toàn bộ nội dung: HTML của bản cũ không được đè lên chữ mới. */
export function applyRowUpdate(previous: ImportRow, update: RawQuestion): ImportRow {
  const data: RawQuestion = { ...previous.data };
  delete data.contentHtml;
  delete data.explanationHtml;
  return reviewRow({ ...data, ...update }, previous.rowNumber, previous);
}
export function parseRowUpdate(value: unknown): RawQuestion | { excluded: boolean } {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error('Dữ liệu dòng không hợp lệ');
  const body = value as RawQuestion;
  if ('excluded' in body) {
    if (Object.keys(body).length !== 1 || typeof body.excluded !== 'boolean')
      throw new Error('excluded phải là boolean và đứng riêng');
    return { excluded: body.excluded };
  }
  if (
    typeof body.content !== 'string' ||
    !Array.isArray(body.options) ||
    body.options.length !== 4 ||
    body.options.some(
      (o) => !o || typeof o.content !== 'string' || typeof o.isCorrect !== 'boolean',
    ) ||
    !Object.values(Difficulty).includes(body.difficulty as Difficulty)
  )
    throw new Error('Cần nội dung, 4 phương án, đáp án và độ khó hợp lệ');
  const html: [unknown, number][] = [
    [body.contentHtml, 20000],
    [body.explanationHtml, 20000],
    ...body.options.map((o): [unknown, number] => [o.contentHtml, 8000]),
  ];
  if (html.some(([v, max]) => v !== undefined && (typeof v !== 'string' || v.length > max)))
    throw new Error('Nội dung định dạng không hợp lệ hoặc quá dài');
  // Giới hạn tính trên chữ; HTML đã có trần riêng ở trên.
  const plain = JSON.stringify(body, (key, v) => (key.endsWith('Html') ? undefined : v));
  if (plain.length > 60000) throw new Error('Dòng vượt giới hạn 60.000 ký tự');
  return body;
}
