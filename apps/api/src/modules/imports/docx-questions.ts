import { BadRequestException } from '@nestjs/common';
import { parseInWorker } from '../../shared/documents/parse-safety';
import { detectKind, DocumentReadError, tablesFromHtml } from '../../shared/documents/read';
import type { RawQuestion } from './import-analysis';

export const NO_WORD_QUESTIONS =
  'Không tìm thấy câu hỏi trong tệp Word. Dùng bảng có cột như mẫu, hoặc viết theo dạng: Câu 1. … / A. … B. … C. … D. … / Đáp án: B';

const key = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/gi, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
const aliases: Record<string, string> = {
  question: 'question',
  content: 'question',
  cauhoi: 'question',
  noidungcauhoi: 'question',
  correctanswer: 'correct_answer',
  dapan: 'correct_answer',
  dapandung: 'correct_answer',
  difficulty: 'difficulty',
  dokho: 'difficulty',
  explanation: 'explanation',
  loigiai: 'explanation',
  giaithich: 'explanation',
  context: 'context',
  ngucanh: 'context',
  id: 'id',
  source: 'source',
  nguon: 'source',
  license: 'license',
  giayphep: 'license',
  bloomlevel: 'bloom_level',
};
for (const letter of ['A', 'B', 'C', 'D']) {
  for (const prefix of ['', 'option', 'phuongan'])
    aliases[prefix + letter.toLowerCase()] = `option_${letter}`;
}
const answerValue = (s: string) =>
  /^[a-d]$/i.test(s.trim())
    ? s.trim().toUpperCase().charCodeAt(0) - 65
    : /^[0-3]$/.test(s.trim())
      ? Number(s.trim())
      : s.trim();
const difficultyValue = (s: string) =>
  ({ de: 'EASY', easy: 'EASY', trungbinh: 'MEDIUM', medium: 'MEDIUM', kho: 'HARD', hard: 'HARD' })[
    key(s)
  ] ?? s.trim();

/** Chỉ ánh xạ cột; lỗi dữ liệu được giữ lại cho bước Rà soát. */
export function parseQuestionTable(table: string[][]): RawQuestion[] {
  const headers = (table[0] ?? []).map((s) => aliases[key(s)]);
  if (!headers.includes('question')) return [];
  return table
    .slice(1)
    .filter((row) => row.some((s) => s.trim()))
    .map((cells) => {
      const row: RawQuestion = {};
      headers.forEach((header, i) => {
        if (header)
          row[header] =
            header === 'correct_answer'
              ? answerValue(cells[i] ?? '')
              : header === 'difficulty'
                ? difficultyValue(cells[i] ?? '')
                : (cells[i] ?? '');
      });
      return row;
    });
}

/** `label`: nhãn do parser chèn cho danh sách tự động; không tính khi xét in đậm/gạch chân. */
type Character = { text: string; bold: boolean; underline: boolean; label?: boolean };
function decode(s: string) {
  return s.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi, (entity, value: string) => {
    if (value.startsWith('#')) {
      const code =
        value[1].toLowerCase() === 'x' ? parseInt(value.slice(2), 16) : Number(value.slice(1));
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : entity;
    }
    return (
      { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' } as Record<string, string>
    )[value.toLowerCase()];
  });
}

/** HTML sạch từ mammoth; giữ định dạng từng ký tự để không đoán từ chữ cái in đậm riêng lẻ. */
export function parseQuestionHtml(html: string): RawQuestion[] {
  const tableRows = tablesFromHtml(html).flatMap(parseQuestionTable);
  if (tableRows.length) return tableRows;
  const chars: Character[] = [];
  let bold = 0;
  let underline = 0;
  const tokens = html.replace(/<table\b[\s\S]*?<\/table>/gi, '').match(/<[^>]*>|[^<]+/g) ?? [];
  const labels = listLabels(tokens);
  for (const [index, token] of tokens.entries()) {
    const label = labels.get(index);
    if (label) {
      chars.push({ text: '\n', bold: false, underline: false });
      for (const text of label) chars.push({ text, bold: false, underline: false, label: true });
    }
    if (token.startsWith('<')) {
      if (/^<\/?(?:strong|b)(?:\s|>)/i.test(token)) bold += /^<\//.test(token) ? -1 : 1;
      if (/^<\/?u(?:\s|>)/i.test(token)) underline += /^<\//.test(token) ? -1 : 1;
      if (/^<br\b|^<\/(?:p|div|li|h[1-6])>/i.test(token))
        chars.push({ text: '\n', bold: false, underline: false });
    } else
      for (const text of decode(token).split(''))
        chars.push({ text, bold: bold > 0, underline: underline > 0 });
  }
  return parseCharacters(chars);
}

/**
 * Word đánh số tự động: mammoth trả về <ol>/<ul><li> mà không có chữ "Câu 1." hay "A.".
 * Gắn lại nhãn: danh sách cấp 1 có danh sách con → câu hỏi (cấp 1) và phương án (cấp 2);
 * danh sách phẳng đúng 4 mục → phương án; danh sách phẳng khác → câu hỏi.
 * Bỏ qua mục đã tự gõ nhãn ("Câu 3.", "B.").
 */
function listLabels(tokens: string[]): Map<number, string> {
  type List = { items: number[]; nested: boolean; depth: number };
  const lists: List[] = [];
  const stack: List[] = [];
  for (const [i, token] of tokens.entries()) {
    if (/^<(?:ol|ul)\b/i.test(token)) {
      if (stack.length) stack[stack.length - 1].nested = true;
      const list: List = { items: [], nested: false, depth: stack.length + 1 };
      lists.push(list);
      stack.push(list);
    } else if (/^<\/(?:ol|ul)>/i.test(token)) stack.pop();
    else if (/^<li\b/i.test(token) && stack.length) stack[stack.length - 1].items.push(i);
  }
  const labelled = (i: number) => {
    const next = tokens.slice(i + 1).find((t) => !t.startsWith('<') && t.trim()) ?? '';
    return /^\s*(?:(?:Câu|Question)\s+\d+|\d+[.:)]|\*?[A-Da-d][.)/])/iu.test(decode(next));
  };
  const labels = new Map<number, string>();
  let question = 0;
  for (const list of lists) {
    const asOptions = list.depth > 1 || (!list.nested && list.items.length === 4);
    list.items.forEach((i, n) => {
      if (labelled(i)) return;
      if (asOptions) {
        if (n < 4) labels.set(i, `${String.fromCharCode(65 + n)}. `);
      } else labels.set(i, `Câu ${++question}. `);
    });
  }
  return labels;
}

const OPTION_LINE = /^\s*\*?[A-Da-d][.)/]\s*\S/u;
const NAMED_START = /^\s*(?:Câu|Question)\s+\d+[.:)]\s*(.*)$/iu;
const BARE_START = /^\s*\d+[.:)]\s*(.*)$/u;

/** "B", "(B)", "B. 32", "b)" → 1; số 0–3 giữ quy ước của mẫu Excel. */
function explicitAnswer(value: string) {
  const letter = /^\s*\(?\s*([A-Da-d])\s*\)?(?=$|[\s.):,;-])/.exec(value);
  return letter ? letter[1].toUpperCase().charCodeAt(0) - 65 : answerValue(value);
}

export function parseQuestionText(text: string): RawQuestion[] {
  return parseCharacters(text.split('').map((text) => ({ text, bold: false, underline: false })));
}

function parseCharacters(chars: Character[]): RawQuestion[] {
  const rows: RawQuestion[] = [];
  let row: RawQuestion | undefined;
  let target = 'question';
  let explicit: string | undefined;
  let stars = new Set<number>();
  let optionChars = new Map<number, Character[]>();
  const finish = () => {
    if (!row) return;
    const formatted = [...optionChars.entries()]
      .filter(([, values]) => {
        const visible = values.filter((c) => c.text.trim() && !c.label);
        return (
          visible.length && (visible.every((c) => c.bold) || visible.every((c) => c.underline))
        );
      })
      .map(([i]) => i);
    if (explicit !== undefined) row.correct_answer = explicitAnswer(explicit);
    else if (stars.size) {
      if (stars.size === 1) row.correct_answer = [...stars][0];
    } else if (formatted.length === 1) row.correct_answer = formatted[0];
    rows.push(row);
  };
  const lines: Character[][] = [[]];
  for (const char of chars) {
    if (char.text === '\n') lines.push([]);
    else lines[lines.length - 1].push(char);
  }
  const texts = lines.map((line) => line.map((c) => c.text).join(''));
  // "1." trần chỉ mở câu mới khi phía sau có phương án trước dòng mở câu kế tiếp;
  // tránh nhầm mục đánh số trong học liệu hay các bước trong lời giải.
  const bareStartsQuestion = (from: number) => {
    for (let j = from + 1; j < texts.length; j++) {
      if (OPTION_LINE.test(texts[j])) return true;
      if (NAMED_START.test(texts[j]) || BARE_START.test(texts[j])) return false;
    }
    return false;
  };
  for (const [lineIndex, line] of lines.entries()) {
    const text = texts[lineIndex];
    const start =
      NAMED_START.exec(text) ?? (bareStartsQuestion(lineIndex) ? BARE_START.exec(text) : null);
    if (start) {
      finish();
      row = { question: start[1].trim() };
      target = 'question';
      explicit = undefined;
      stars = new Set();
      optionChars = new Map();
      continue;
    }
    if (!row || !text.trim()) continue;
    const answer = /^\s*(?:Đáp án(?: đúng)?|ĐA|Answer)\s*(?::|là)\s*(.*?)\s*$/iu.exec(text);
    if (answer) {
      explicit = answer[1];
      continue;
    }
    const difficulty = /^\s*Độ khó\s*:\s*(.*)$/iu.exec(text);
    if (difficulty) {
      row.difficulty = difficultyValue(difficulty[1]);
      continue;
    }
    const explanation = /^\s*(?:Giải thích|Lời giải|Explanation)\s*:\s*(.*)$/iu.exec(text);
    if (explanation) {
      target = 'explanation';
      row.explanation = explanation[1].trim();
      continue;
    }
    // Chỉ tách phương án cùng dòng khi có tab hoặc ít nhất hai dấu cách.
    const options =
      target === 'explanation'
        ? []
        : [...text.matchAll(/(?:^\s*|\t+| {2,})(\*)?([A-D])[.)/]\s*/gi)];
    if (options.length) {
      options.forEach((match, i) => {
        const index = match[2].toUpperCase().charCodeAt(0) - 65;
        const from = match.index! + match[0].length;
        const to = options[i + 1]?.index ?? line.length;
        target = `option_${match[2].toUpperCase()}`;
        row![target] = text.slice(from, to).trim();
        // Bao gồm nhãn A.–D. khi kiểm tra định dạng toàn bộ phương án.
        optionChars.set(index, line.slice(match.index! + match[0].indexOf(match[2]), to));
        if (match[1]) stars.add(index);
      });
    } else {
      row[target] = `${row[target] ?? ''}\n${text.trim()}`.trim();
      if (target.startsWith('option_')) optionChars.get(target.charCodeAt(7) - 65)?.push(...line);
    }
  }
  finish();
  // Không khối nào có phương án: đây không phải tệp câu hỏi (học liệu, danh sách…).
  return rows.some((r) => Object.keys(r).some((k) => k.startsWith('option_'))) ? rows : [];
}

export async function readDocxQuestions(filename: string, buffer: Buffer): Promise<RawQuestion[]> {
  let rows: RawQuestion[];
  try {
    if (detectKind(filename, buffer) !== 'docx')
      throw new DocumentReadError('Hãy chọn tệp Word (.docx)');
    const value = await parseInWorker<string>('docx-html', buffer);
    rows = parseQuestionHtml(value);
  } catch (error) {
    throw new BadRequestException(
      error instanceof DocumentReadError
        ? error.message
        : 'Không đọc được tệp Word (.docx). Tệp bị hỏng hoặc không đúng định dạng',
    );
  }
  if (!rows.length) throw new BadRequestException(NO_WORD_QUESTIONS);
  return rows;
}
