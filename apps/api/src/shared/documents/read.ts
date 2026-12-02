import { parse as parseCsv } from 'csv-parse/sync';
import { parseInWorker } from './parse-safety';

/** Định dạng tệp đọc được, nhận theo đuôi tệp và kiểm chữ ký nhị phân (không tin MIME trình duyệt gửi). */
export type DocumentKind = 'pdf' | 'docx' | 'xlsx' | 'csv' | 'txt' | 'json' | 'html';

export class DocumentReadError extends Error {}

export function csvReadError(error: unknown) {
  if (error && typeof error === 'object') {
    const { code, lines, record, columns } = error as { code?: string; lines?: number; record?: unknown[]; columns?: unknown[] | false };
    if ((code === 'CSV_RECORD_INCONSISTENT_COLUMNS' || code === 'CSV_RECORD_INCONSISTENT_FIELDS_LENGTH') && Array.isArray(record)) {
      const needed = Array.isArray(columns) ? columns.length : undefined;
      if (needed !== undefined && lines) return new DocumentReadError(`Dòng ${lines} có ${record.length} cột, cần ${needed} cột`);
    }
  }
  return new DocumentReadError('Không đọc được tệp CSV. Hãy kiểm tra dấu ngoặc kép và dấu phân cách.');
}

const ZIP_MAGIC = 'PK\u0003\u0004';
const INVALID_TEXT_FILE = 'Tệp không đúng định dạng hoặc bị hỏng. Hãy dùng tệp mẫu.';

export function decodeImportText(buffer: Buffer) {
  const head = buffer.subarray(0, 5).toString('latin1');
  if (buffer.includes(0) || ['MZ', '%PDF-', ZIP_MAGIC, 'PK\x05\x06', 'PK\x07\x08'].some((magic) => head.startsWith(magic))) {
    throw new DocumentReadError(INVALID_TEXT_FILE);
  }
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(buffer);
  } catch {
    throw new DocumentReadError(INVALID_TEXT_FILE);
  }
  let controls = 0;
  for (let index = 0; index < text.length; index++) {
    const code = text.charCodeAt(index);
    if ((code < 32 && code !== 9 && code !== 10 && code !== 13) || (code >= 127 && code <= 159)) controls++;
  }
  if (controls > text.length * 0.05) throw new DocumentReadError(INVALID_TEXT_FILE);
  return text;
}

export function detectKind(filename: string, buffer: Buffer): DocumentKind {
  const name = filename.toLowerCase();
  const head = buffer.subarray(0, 5).toString('latin1');
  if (name.endsWith('.pdf')) {
    if (head !== '%PDF-') throw new DocumentReadError('Tệp .pdf không đúng định dạng PDF');
    return 'pdf';
  }
  if (name.endsWith('.docx') || name.endsWith('.xlsx') || name.endsWith('.xlsm')) {
    if (!head.startsWith(ZIP_MAGIC)) throw new DocumentReadError(`Tệp ${name.slice(name.lastIndexOf('.'))} bị hỏng hoặc không đúng định dạng`);
    return name.endsWith('.docx') ? 'docx' : 'xlsx';
  }
  if (name.endsWith('.csv') || name.endsWith('.tsv')) return 'csv';
  if (name.endsWith('.txt') || name.endsWith('.md')) return 'txt';
  if (name.endsWith('.json')) return 'json';
  if (/\.html?$/.test(name)) return 'html';
  if (/\.od[st]$/.test(name)) throw new DocumentReadError('Định dạng OpenDocument (.ods/.odt) chưa hỗ trợ; hãy lưu lại thành .xlsx, .docx hoặc .csv');
  if (name.endsWith('.doc') || name.endsWith('.xls')) throw new DocumentReadError('Định dạng Office cũ (.doc/.xls) chưa hỗ trợ; hãy lưu lại thành .docx hoặc .xlsx');
  throw new DocumentReadError('Chỉ hỗ trợ tệp .pdf, .docx, .xlsx, .xlsm, .csv, .tsv, .txt, .md, .json, .html, .htm');
}

/** JSON bảng: hợp nhất tên cột theo thứ tự xuất hiện, không đoán/flatten object lồng. */
function jsonTable(text: string): string[][] {
  let value: unknown;
  try { value = JSON.parse(text); } catch { throw new DocumentReadError('Không đọc được JSON: cú pháp không hợp lệ'); }
  if (!Array.isArray(value)) throw new DocumentReadError('JSON phải là mảng object hoặc mảng các dòng dạng mảng');
  if (!value.length) return [];
  const cell = (v: unknown): string => {
    if (v === null || v === undefined) return '';
    if (typeof v === 'object') throw new DocumentReadError('Ô JSON chỉ được chứa chữ, số, boolean hoặc null');
    return String(v).normalize('NFC');
  };
  if (value.every(Array.isArray)) return value.map(row => row.map(cell));
  if (!value.every(row => row && typeof row === 'object' && !Array.isArray(row)))
    throw new DocumentReadError('JSON phải là mảng object hoặc mảng các dòng dạng mảng');
  const objects = value as Record<string, unknown>[];
  const keys = [...new Set(objects.flatMap(Object.keys))];
  return [keys, ...objects.map(row => keys.map(key => cell(row[key])))];
}

function decodeText(buffer: Buffer) {
  return buffer.toString('utf8').replace(/^\u{FEFF}/u, '').normalize('NFC');
}

/** PDF và Office được đọc trong worker có thể ngắt khi hết hạn. */
export async function extractPdfPages(buffer: Buffer, { cells = false } = {}): Promise<{ page: number; text: string }[]> {
  return parseInWorker('pdf', buffer, cells);
}
async function readXlsxSheets(buffer: Buffer): Promise<{ name: string; rows: string[][] }[]> {
  return parseInWorker('xlsx', buffer);
}

function decodeEntities(value: string) {
  return value
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Bảng đầu tiên có ít nhất 2 dòng trong tệp Word; mammoth xuất HTML sạch nên tách thẻ là đủ. */
export function tablesFromHtml(html: string): string[][][] {
  const tables: string[][][] = [];
  for (const table of html.match(/<table[\s\S]*?<\/table>/gi) ?? []) {
    const rows = (table.match(/<tr[\s\S]*?<\/tr>/gi) ?? []).map((row) => (row.match(/<t[dh][\s\S]*?<\/t[dh]>/gi) ?? []).map(decodeEntities));
    if (rows.length) tables.push(rows);
  }
  return tables;
}

/** Tách một dòng văn bản thường thành các ô: tab, dấu |, dấu ; hoặc , (khi có ít nhất 2), hoặc từ 2 khoảng trắng. */
export function splitLine(line: string): string[] {
  const trimmed = line.trim();
  if (trimmed.includes('\t')) return trimmed.split('\t').map((cell) => cell.trim());
  if (trimmed.includes('|')) return trimmed.replace(/^\||\|$/g, '').split('|').map((cell) => cell.trim());
  for (const delimiter of [';', ',']) if (trimmed.split(delimiter).length >= 3) return trimmed.split(delimiter).map((cell) => cell.trim());
  if (/\S\s{2,}\S/.test(trimmed)) return trimmed.split(/\s{2,}/).map((cell) => cell.trim());
  return [trimmed];
}

function parseDelimited(text: string): string[][] {
  const firstLine = text.split(/\r?\n/, 1)[0] ?? '';
  const counts = [',', ';', '\t'].map((delimiter) => [delimiter, firstLine.split(delimiter).length - 1] as const);
  const [delimiter] = counts.reduce((best, item) => (item[1] > best[1] ? item : best));
  let expected = 0;
  try {
    return parseCsv(text, {
      delimiter, relax_column_count: true, skip_empty_lines: true, trim: true, bom: true,
      on_record: (row: string[], { lines }: { lines: number }) => {
        expected ||= row.length;
        if (row.length !== expected) throw new DocumentReadError(`Dòng ${lines} có ${row.length} cột, cần ${expected} cột`);
        return row.map((cell) => cell.normalize('NFC'));
      },
    }) as string[][];
  } catch (error) {
    throw error instanceof DocumentReadError ? error : csvReadError(error);
  }
}

/**
 * Đọc dữ liệu dạng bảng từ bất kỳ định dạng hỗ trợ: CSV/TSV, Excel (sheet đầu có dữ liệu), Word (bảng đầu tiên,
 * không có bảng thì từng dòng), PDF và TXT (từng dòng, tách theo tab/|/;/, hoặc nhiều khoảng trắng).
 * Trả các dòng không rỗng; việc nhận diện dòng tiêu đề do nơi gọi làm.
 */
export async function readTable(filename: string, buffer: Buffer): Promise<string[][]> {
  const kind = detectKind(filename, buffer);
  let rows: string[][];
  if (kind === 'csv') rows = parseDelimited(decodeImportText(buffer).normalize('NFC'));
  else if (kind === 'json') rows = jsonTable(decodeImportText(buffer).normalize('NFC'));
  else if (kind === 'html') {
    // Stable sort: chọn bảng nhiều dòng nhất; nếu bằng nhau dùng bảng xuất hiện trước.
    rows = tablesFromHtml(decodeImportText(buffer).normalize('NFC').replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, '')).sort((a, b) => b.length - a.length)[0] ?? [];
    if (!rows.length) throw new DocumentReadError('Không tìm thấy bảng trong tệp HTML');
  }
  else if (kind === 'xlsx') rows = (await readXlsxSheets(buffer)).find((sheet) => sheet.rows.length)?.rows ?? [];
  else if (kind === 'docx') {
    const value = await parseInWorker<string>('docx-html', buffer);
    const table = tablesFromHtml(value).sort((a, b) => b.length - a.length)[0];
    rows = table ?? (await parseInWorker<string>('docx-text', buffer)).split(/\r?\n/).filter((line) => line.trim()).map(splitLine);
  } else if (kind === 'pdf') {
    const pages = await extractPdfPages(buffer, { cells: true }).catch(() => { throw new DocumentReadError('Không đọc được tệp PDF'); });
    rows = pages.flatMap((page) => page.text.split(/\r?\n/)).filter((line) => line.trim()).map(splitLine);
  } else {
    const text = decodeImportText(buffer).normalize('NFC');
    rows = /\t|;|,/.test(text.split(/\r?\n/, 1)[0] ?? '') ? parseDelimited(text) : text.split(/\r?\n/).filter((line) => line.trim()).map(splitLine);
  }
  return rows.map((row) => row.map((cell) => (cell ?? '').toString().trim())).filter((row) => row.some(Boolean));
}

/**
 * Text theo "trang" cho học liệu AI. PDF giữ số trang thật; định dạng khác chia theo đoạn văn thành các phần
 * khoảng `sectionChars` ký tự (số trang = số thứ tự phần) để trích dẫn nguồn vẫn trỏ được vị trí.
 */
export async function extractDocumentPages(filename: string, buffer: Buffer, sectionChars = 3000): Promise<{ kind: DocumentKind; pages: { page: number; text: string }[] }> {
  const kind = detectKind(filename, buffer);
  if (kind === 'pdf') return { kind, pages: await extractPdfPages(buffer) };
  let paragraphs: string[];
  if (kind === 'docx') {
    const value = await parseInWorker<string>('docx-text', buffer);
    paragraphs = value.normalize('NFC').split(/\n\s*\n|\r?\n/);
  } else if (kind === 'xlsx') {
    paragraphs = (await readXlsxSheets(buffer)).flatMap((sheet) => {
      const [header, ...body] = sheet.rows;
      if (!header) return [];
      // Mỗi dòng thành một câu "Cột: giá trị; ..." để model đọc được quan hệ giữa cột và giá trị.
      return [`Bảng ${sheet.name}`, ...body.map((row) => row.map((value, i) => (value ? `${header[i] || `Cột ${i + 1}`}: ${value}` : '')).filter(Boolean).join('; '))];
    });
  } else if (kind === 'csv' || kind === 'json' || kind === 'html') {
    const [header, ...body] = await readTable(filename, buffer);
    paragraphs = header ? body.map((row) => row.map((value, i) => (value ? `${header[i] || `Cột ${i + 1}`}: ${value}` : '')).filter(Boolean).join('; ')) : [];
  } else paragraphs = decodeText(buffer).split(/\n\s*\n|\r?\n/);
  const pages: { page: number; text: string }[] = [];
  let current = '';
  for (const paragraph of paragraphs.map((p) => p.replace(/[ \t]+/g, ' ').trim()).filter(Boolean)) {
    if (current && current.length + paragraph.length + 1 > sectionChars) {
      pages.push({ page: pages.length + 1, text: current });
      current = '';
    }
    current = current ? `${current}\n${paragraph}` : paragraph;
  }
  if (current) pages.push({ page: pages.length + 1, text: current });
  return { kind, pages };
}
