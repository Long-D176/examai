import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  batchHints,
  committedDifficulty,
  enrichHints,
  lexicalSubject,
  mockDifficulty,
  normalize,
  parseRowUpdate,
  reviewRow, applyRowUpdate } from './import-analysis';
const raw = {
  question: 'Khái niệm học máy là gì?',
  options: ['Học từ dữ liệu', 'Luôn lập trình tay', 'Không dùng dữ liệu', 'Chỉ lưu văn bản'],
  correct_answer: 0,
  source: 'test',
  id: '1',
};
describe('question import analysis', () => {
  it('retains invalid row numbers and repairs normalized edits', () => {
    const broken = reviewRow({ ...raw, correct_answer: '' }, 8);
    expect(broken.status).toBe('ERROR');
    expect(broken.rowNumber).toBe(8);
    const fixed = reviewRow(
      {
        ...broken.data,
        options: broken.data.options.map((o, i) => ({ ...o, isCorrect: i === 0 })),
      },
      8,
      broken,
    );
    expect(fixed.status).toBe('VALID');
    expect(fixed.data.externalId).toBe('1');
  });
  it('does not interpret missing answers, objects or null as valid answers', () => {
    for (const value of ['', null, false, [], {}, undefined])
      expect(() => normalize({ ...raw, correct_answer: value })).toThrow('invalid_answer');
    expect(reviewRow(null as never, 3).status).toBe('ERROR');
  });
  it('normalizes existing payload and preserves source fields', () => {
    const first = normalize({ ...raw, difficulty: 'HARD', bloom_level: 'APPLY', context: 'nguồn' });
    expect(normalize(first)).toEqual(first);
  });
  it('validates patch shape, boolean and limits without accepting provenance', () => {
    expect(parseRowUpdate({ excluded: true })).toEqual({ excluded: true });
    for (const value of [
      null,
      [],
      { excluded: 'false' },
      { excluded: false, content: 'x' },
      { content: 'x', options: [] },
    ])
      expect(() => parseRowUpdate(value)).toThrow();
    expect(() => parseRowUpdate({ ...normalize(raw), content: 'x'.repeat(61000) })).toThrow();
  });
  it('preserves FILE on content-only edit, sets MANUAL on difficulty edit, invalidates stale AI', () => {
    const first = reviewRow({ ...raw, difficulty: 'EASY' }, 1);
    expect(first.difficultySource).toBe('FILE');
    const edited = reviewRow({ ...first.data, content: 'Nội dung đã chỉnh' }, 1, first);
    expect(edited.difficultySource).toBe('FILE');
    expect(reviewRow({ ...first.data, difficulty: 'HARD' }, 1, first).difficultySource).toBe(
      'MANUAL',
    );
    const unknown = reviewRow(raw, 2);
    unknown.suggestion = mockDifficulty(raw.question);
    expect(committedDifficulty(unknown, true)).toEqual({
      difficulty: 'EASY',
      difficultySource: 'AI',
    });
    expect(committedDifficulty(unknown, false)).toEqual({
      difficulty: 'UNKNOWN',
      difficultySource: null,
    });
    expect(
      reviewRow({ ...unknown.data, content: 'Đã đổi câu' }, 2, unknown).suggestion,
    ).toBeUndefined();
    expect(committedDifficulty(first, true).difficultySource).toBe('FILE');
  });
  it('dòng gốc của bản sao y hệt không bị báo thêm "Gần trùng"; câu gần trùng thật vẫn được báo', () => {
    const exactOnly = [reviewRow(raw, 1), reviewRow({ ...raw, id: '2' }, 2)];
    enrichHints({ rows: exactOnly, hints: [] });
    expect(exactOnly[0].hints.map((h) => h.code)).not.toContain('NEAR_DUPLICATE_FILE');
    expect(exactOnly[1].duplicate).toBe(true);
    expect(exactOnly[1].hints.map((h) => h.code)).toContain('DUPLICATE_FILE');

    const withNear = [reviewRow(raw, 1), reviewRow({ ...raw, id: '2' }, 2), reviewRow({ ...raw, id: '3', question: `${raw.question}!` }, 3)];
    enrichHints({ rows: withNear, hints: [] });
    expect(withNear[0].hints.map((h) => h.code)).toContain('NEAR_DUPLICATE_FILE');
    expect(withNear[2].hints.map((h) => h.code)).toContain('NEAR_DUPLICATE_FILE');
  });
  it('generates stable row and batch hint codes, scoped duplicate and similarity hints', () => {
    const rows = [reviewRow(raw, 1), reviewRow({ ...raw, id: '2', question: `${raw.question}!` }, 2)];
    const analysis = enrichHints(
      { rows, hints: [] },
      [{ id: 'bank', content: raw.question, correctOption: raw.options[0] }],
      new Set(['test\0' + '1']),
    );
    expect(rows[0].hints.map((h) => h.code)).toEqual(
      expect.arrayContaining([
        'UNKNOWN_DIFFICULTY',
        'MISSING_EXPLANATION',
        'DUPLICATE_EXTERNAL_ID',
      ]),
    );
    expect(rows[1].hints.map((h) => h.code)).toEqual(expect.arrayContaining(['NEAR_DUPLICATE_FILE', 'SIMILAR_BANK']));
    expect(analysis.hints.map((h) => h.code)).toEqual(
      expect.arrayContaining([
        'ANSWER_SKEW',
        'MISSING_EXPLANATION_RATE',
        'DIFFICULTY_SKEW',
        'DUPLICATE_ROWS',
        'REVIEW_REQUIRED',
      ]),
    );
    rows[0].excluded = true;
    expect(batchHints(rows).find((h) => h.code === 'REVIEW_REQUIRED')?.message).toContain('1 câu');
  });
  it('warns when the correct option gives away its length', () => {
    const row = reviewRow(
      {
        ...raw,
        options: [
          'Đây là phương án đúng rất dài hơn tất cả các phương án khác ở trong câu hỏi này',
          'a',
          'b',
          'c',
        ],
      },
      1,
    );
    expect(row.hints.some((h) => h.code === 'LONG_CORRECT_ANSWER')).toBe(true);
  });
  it.each(['=', '@'])('cảnh báo ký tự công thức %s nhưng vẫn giữ nguyên nội dung nhập', (prefix) => {
    const row = reviewRow({ ...raw, question: `${prefix} Hai cộng hai bằng bao nhiêu?`, options: ['-3', '4', '5', '6'] }, 1);
    expect(row.status).toBe('VALID');
    expect(row.data.options[0].content).toBe('-3');
    expect(row.hints).toContainEqual(expect.objectContaining({ code: 'FORMULA_PREFIX' }));
  });
  it('lexical subject fallback ranks only supplied subjects and labels lack of evidence', () => {
    expect(
      lexicalSubject(
        ['học máy dữ liệu'],
        [
          { id: 'math', name: 'Toán', contents: ['hình học'] },
          { id: 'ml', name: 'Học máy', contents: ['mô hình dữ liệu'] },
        ],
      )?.subjectId,
    ).toBe('ml');
    expect(lexicalSubject(['zzz'], [{ id: 'x', name: 'ABC', contents: [] }])?.reason).toContain(
      'Chưa đủ',
    );
    expect(lexicalSubject([], [])).toBeUndefined();
  });
  it('mock is deterministic and explicit', () => {
    expect(mockDifficulty('Tính bao đóng')).toMatchObject({ difficulty: 'HARD', model: 'mock' });
    expect(mockDifficulty('So sánh mô hình')).toMatchObject({
      difficulty: 'MEDIUM',
      model: 'mock',
    });
    expect(mockDifficulty('Định nghĩa là gì?')).toEqual(mockDifficulty('Định nghĩa là gì?'));
  });
  it('keeps calibrated worker prompt identical', () => {
    const worker = readFileSync(resolve('../worker/src/difficulty.ts'), 'utf8').replace(
      /\r\n/g,
      '\n',
    );
    const api = readFileSync(resolve('src/modules/imports/difficulty.ts'), 'utf8').replace(
      /\r\n/g,
      '\n',
    );
    expect(api.slice(api.indexOf('\n') + 1)).toBe(worker);
  });
});

describe('rich text khi rà soát', () => {
  const raw = { question: 'Công thức của nước?', option_A: 'H2O', option_B: 'CO2', option_C: 'O2', option_D: 'N2', correct_answer: 0 };
  const options = (html?: string) =>
    ['H2O', 'CO2', 'O2', 'N2'].map((content, i) => ({ content, isCorrect: i === 0, ...(i === 0 && html ? { contentHtml: html } : {}) }));

  it('giữ định dạng, lọc HTML nguy hiểm và giữ qua lần chuẩn hoá lúc commit', () => {
    const row = applyRowUpdate(reviewRow(raw, 1), {
      content: 'bỏ qua',
      contentHtml: '<p>Công thức của <strong onclick="x()">nước</strong>?</p><script>alert(1)</script>',
      options: options('<p>H<sub>2</sub>O</p>'),
      difficulty: 'EASY',
    });
    expect(row.status).toBe('VALID');
    const data = normalize(row.data);
    expect(data.content).toBe('Công thức của nước?');
    expect(data.contentHtml).toBe('<p>Công thức của <strong>nước</strong>?</p>');
    expect(data.options[0]).toEqual({ content: 'H2O', contentHtml: '<p>H<sub>2</sub>O</p>', isCorrect: true });
  });

  it('bỏ định dạng thì HTML cũ không đè lên chữ mới', () => {
    const formatted = applyRowUpdate(reviewRow(raw, 1), {
      content: 'Cũ',
      contentHtml: '<p><em>Cũ</em></p>',
      options: options(),
      difficulty: 'EASY',
    });
    const plain = applyRowUpdate(formatted, { content: 'Câu mới', options: options(), difficulty: 'EASY' });
    expect(plain.data.content).toBe('Câu mới');
    expect(plain.data.contentHtml).toBeUndefined();
  });
});
