import { AlignmentType, BorderStyle, Document, HeadingLevel, Packer, Paragraph, Table, TableCell, TableRow, TextRun, WidthType } from 'docx';
import ExcelJS from 'exceljs';
import { existsSync } from 'node:fs';
import path from 'node:path';
import PDFDocument from 'pdfkit';
import { spreadsheetCell } from '@examai/contracts/spreadsheet';
export { spreadsheetCell } from '@examai/contracts/spreadsheet';

export type TableFormat = 'csv' | 'xlsx' | 'pdf' | 'docx';
export type ExamFormat = TableFormat | 'aiken';
export const TABLE_FORMATS: TableFormat[] = ['csv', 'xlsx', 'pdf', 'docx'];
export const EXAM_FORMATS: ExamFormat[] = ['pdf', 'docx', 'csv', 'xlsx', 'aiken'];

export type RenderedFile = { buffer: Buffer; contentType: string; extension: string };

const CONTENT_TYPES: Record<ExamFormat, string> = {
  csv: 'text/csv; charset=utf-8',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  aiken: 'text/plain; charset=utf-8',
};

type Cell = string | number | null | undefined;

export function csvCell(value: Cell) {
  const safe = String(spreadsheetCell(value) ?? '');
  return `"${safe.replace(/"/g, '""')}"`;
}

export function toCsv(headers: string[], rows: Cell[][]): Buffer {
  return Buffer.from(`${String.fromCharCode(0xfeff)}${[headers, ...rows].map((row) => row.map(csvCell).join(',')).join('\r\n')}\r\n`, 'utf8');
}

/** Tên tệp an toàn cho Content-Disposition (ASCII) và bản UTF-8 đầy đủ. */
export function contentDisposition(baseName: string, extension: string) {
  const full = `${baseName}.${extension}`;
  const ascii = full.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').replace(/[^\w.\- ]+/g, '').replace(/\s+/g, '_') || `export.${extension}`;
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(full)}`;
}

let fontDir: string | undefined;
function fonts() {
  if (fontDir) return fontDir;
  const candidates = [path.resolve(__dirname, '../../../assets/fonts'), path.resolve(__dirname, '../../assets/fonts'), path.resolve(process.cwd(), 'assets/fonts'), path.resolve(process.cwd(), 'apps/api/assets/fonts')];
  fontDir = candidates.find((dir) => existsSync(path.join(dir, 'BeVietnamPro_400Regular.ttf')));
  if (!fontDir) throw new Error('Thiếu font tiếng Việt cho PDF (assets/fonts)');
  return fontDir;
}

function createPdf(title: string) {
  const doc = new PDFDocument({ size: 'A4', margins: { top: 48, bottom: 56, left: 52, right: 52 }, bufferPages: true, info: { Title: title, Producer: 'ExamAI' } });
  const dir = fonts();
  doc.registerFont('regular', path.join(dir, 'BeVietnamPro_400Regular.ttf'));
  doc.registerFont('bold', path.join(dir, 'BeVietnamPro_700Bold.ttf'));
  doc.registerFont('italic', path.join(dir, 'BeVietnamPro_400Regular_Italic.ttf'));
  doc.font('regular');
  const chunks: Buffer[] = [];
  doc.on('data', (chunk: Buffer) => chunks.push(chunk));
  const done = new Promise<Buffer>((resolve, reject) => { doc.on('end', () => resolve(Buffer.concat(chunks))); doc.on('error', reject); });
  return { doc, finish: async () => {
    // Đánh số trang ở chân trang sau khi đã biết tổng số trang.
    const range = doc.bufferedPageRange();
    for (let i = range.start; i < range.start + range.count; i++) {
      doc.switchToPage(i);
      const bottom = doc.page.margins.bottom;
      doc.page.margins.bottom = 0;
      doc.font('regular').fontSize(8).fillColor('#6b7280').text(`Trang ${i + 1}/${range.count}`, doc.page.margins.left, doc.page.height - 32, { width: doc.page.width - doc.page.margins.left - doc.page.margins.right, align: 'right' });
      doc.page.margins.bottom = bottom;
    }
    doc.end();
    return done;
  } };
}

/** Bảng PDF tự vẽ: cột theo tỉ lệ, dòng cao theo nội dung, lặp tiêu đề khi sang trang. */
function pdfTable(doc: PDFKit.PDFDocument, headers: string[], rows: Cell[][], widths?: number[]) {
  const left = doc.page.margins.left;
  const total = doc.page.width - left - doc.page.margins.right;
  const ratios = widths ?? headers.map(() => 1);
  const sum = ratios.reduce((a, b) => a + b, 0);
  const cols = ratios.map((ratio) => (ratio / sum) * total);
  const pad = 4;
  const drawRow = (cells: Cell[], header: boolean) => {
    doc.font(header ? 'bold' : 'regular').fontSize(header ? 8.5 : 8.5);
    const heights = cells.map((cell, i) => doc.heightOfString(String(cell ?? ''), { width: cols[i] - pad * 2 }));
    const height = Math.max(...heights, 10) + pad * 2;
    if (doc.y + height > doc.page.height - doc.page.margins.bottom) {
      doc.addPage();
      if (!header) drawRow(headers, true);
    }
    const top = doc.y;
    let x = left;
    if (header) doc.rect(left, top, total, height).fill('#eef2f7');
    cells.forEach((cell, i) => {
      doc.fillColor('#111827').font(header ? 'bold' : 'regular').fontSize(8.5).text(String(cell ?? ''), x + pad, top + pad, { width: cols[i] - pad * 2 });
      x += cols[i];
    });
    doc.moveTo(left, top + height).lineTo(left + total, top + height).lineWidth(0.5).strokeColor('#d1d5db').stroke();
    doc.x = left;
    doc.y = top + height;
  };
  drawRow(headers, true);
  for (const row of rows) drawRow(row, false);
}

function docxCell(text: Cell, bold = false, shade = false) {
  return new TableCell({
    children: [new Paragraph({ children: [new TextRun({ text: String(text ?? ''), bold, size: 20 })] })],
    shading: shade ? { fill: 'EEF2F7' } : undefined,
    margins: { top: 60, bottom: 60, left: 80, right: 80 },
  });
}

function docxTable(headers: string[], rows: Cell[][]) {
  const border = { style: BorderStyle.SINGLE, size: 4, color: 'D1D5DB' };
  return new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    borders: { top: border, bottom: border, left: border, right: border, insideHorizontal: border, insideVertical: border },
    rows: [new TableRow({ tableHeader: true, children: headers.map((h) => docxCell(h, true, true)) }), ...rows.map((row) => new TableRow({ children: row.map((cell) => docxCell(cell)) }))],
  });
}

async function xlsxBuffer(workbook: ExcelJS.Workbook) {
  workbook.eachSheet((sheet) => sheet.eachRow((row) => row.eachCell((cell) => {
    if (typeof cell.value === 'string') cell.value = spreadsheetCell(cell.value) as string;
  })));
  return Buffer.from(await workbook.xlsx.writeBuffer());
}

function styleSheet(sheet: ExcelJS.Worksheet, headers: string[], rows: Cell[][]) {
  sheet.addRow(headers).font = { bold: true };
  sheet.getRow(sheet.rowCount).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFEEF2F7' } };
  for (const row of rows) sheet.addRow(row.map((cell) => (cell === null || cell === undefined ? '' : cell)));
  sheet.views = [{ state: 'frozen', ySplit: sheet.rowCount - rows.length }];
  headers.forEach((header, i) => {
    const longest = Math.max(header.length, ...rows.map((row) => String(row[i] ?? '').length));
    sheet.getColumn(i + 1).width = Math.min(60, Math.max(8, longest + 2));
    sheet.getColumn(i + 1).alignment = { vertical: 'top', wrapText: longest > 60 };
  });
}

export type TableDocument = { title: string; subtitle?: string; sheetName?: string; headers: string[]; rows: Cell[][]; widths?: number[] };

/** Xuất một danh sách dạng bảng ra CSV, Excel, PDF hoặc Word với cùng cột và thứ tự dòng. */
export async function renderTable(format: TableFormat, input: TableDocument): Promise<RenderedFile> {
  let buffer: Buffer;
  if (format === 'csv') buffer = toCsv(input.headers, input.rows);
  else if (format === 'xlsx') {
    const workbook = new ExcelJS.Workbook();
    workbook.creator = 'ExamAI';
    const sheet = workbook.addWorksheet((input.sheetName ?? 'Danh sách').slice(0, 31));
    sheet.addRow([input.title]).font = { bold: true, size: 14 };
    if (input.subtitle) sheet.addRow([input.subtitle]).font = { italic: true, color: { argb: 'FF6B7280' } };
    sheet.addRow([]);
    styleSheet(sheet, input.headers, input.rows);
    buffer = await xlsxBuffer(workbook);
  } else if (format === 'docx') {
    const doc = new Document({
      creator: 'ExamAI',
      title: input.title,
      styles: { default: { document: { run: { font: 'Times New Roman', size: 22 } } } },
      sections: [{ properties: input.headers.length > 6 ? { page: { size: { orientation: 'landscape' as never } } } : {}, children: [
        new Paragraph({ heading: HeadingLevel.HEADING_1, children: [new TextRun({ text: input.title, bold: true })] }),
        ...(input.subtitle ? [new Paragraph({ children: [new TextRun({ text: input.subtitle, italics: true, color: '6B7280' })] })] : []),
        new Paragraph({ text: '' }),
        docxTable(input.headers, input.rows),
      ] }],
    });
    buffer = await Packer.toBuffer(doc);
  } else {
    const { doc, finish } = createPdf(input.title);
    doc.font('bold').fontSize(15).fillColor('#111827').text(input.title);
    if (input.subtitle) doc.moveDown(0.2).font('regular').fontSize(9).fillColor('#6b7280').text(input.subtitle);
    doc.moveDown(0.8);
    pdfTable(doc, input.headers, input.rows, input.widths);
    buffer = await finish();
  }
  return { buffer, contentType: CONTENT_TYPES[format], extension: format };
}

export type ExportQuestion = { content: string; options: { content: string; isCorrect: boolean }[]; difficulty: string; weight: number; explanation?: string | null };
export type ExamDocument = {
  title: string;
  subject?: string;
  semester?: string;
  durationMinutes: number;
  /** Ghi chú trạng thái: "Bản nháp" hoặc "Đã công bố …" */
  status?: string;
  questions: ExportQuestion[];
  questionsPerAttempt?: number | null;
  includeAnswers: boolean;
};

const LETTERS = 'ABCDEFGHIJ';
const DIFFICULTY_LABEL: Record<string, string> = { EASY: 'Dễ', MEDIUM: 'Trung bình', HARD: 'Khó', UNKNOWN: 'Chưa rõ' };
const fmtNumber = (value: number) => Number(value.toFixed(2)).toString().replace('.', ',');
const sampledPaper = (input: ExamDocument) => input.questionsPerAttempt != null && input.questionsPerAttempt < input.questions.length;
const poolNote = (input: ExamDocument) => sampledPaper(input) ? `Mỗi thí sinh nhận ${input.questionsPerAttempt} câu ngẫu nhiên` : '';

/** Điểm từng câu trên thang 10 theo đúng công thức chấm: trọng số / tổng trọng số × 10. */
export function questionPoints(questions: { weight: number }[]) {
  const total = questions.reduce((sum, q) => sum + q.weight, 0);
  return questions.map((q) => (total > 0 ? (q.weight / total) * 10 : 0));
}

function examRows(input: ExamDocument) {
  const maxOptions = Math.max(4, ...input.questions.map((q) => q.options.length));
  const points = questionPoints(input.questions);
  const headers = ['STT', 'Câu hỏi', ...Array.from({ length: maxOptions }, (_, i) => `Phương án ${LETTERS[i]}`), ...(input.includeAnswers ? ['Đáp án'] : []), 'Độ khó', 'Trọng số', 'Điểm (thang 10)', ...(input.includeAnswers ? ['Lời giải'] : [])];
  const rows = input.questions.map((q, i) => [
    i + 1,
    q.content,
    ...Array.from({ length: maxOptions }, (_, j) => q.options[j]?.content ?? ''),
    ...(input.includeAnswers ? [q.options.map((o, j) => (o.isCorrect ? LETTERS[j] : '')).join('')] : []),
    DIFFICULTY_LABEL[q.difficulty] ?? q.difficulty,
    q.weight,
    sampledPaper(input) ? null : Number(points[i].toFixed(2)),
    ...(input.includeAnswers ? [q.explanation ?? ''] : []),
  ]);
  return { headers, rows };
}

/** Định dạng Aiken (Moodle, nhiều LMS): câu hỏi, các dòng "A. …", rồi "ANSWER: X". Một dòng mỗi phần nên xuống dòng bị gộp. */
export function toAiken(questions: ExportQuestion[]) {
  const line = (text: string) => text.replace(/\s*\r?\n\s*/g, ' ').trim();
  return questions.map((q) => {
    const correct = q.options.findIndex((o) => o.isCorrect);
    return [line(q.content), ...q.options.map((o, i) => `${LETTERS[i]}. ${line(o.content)}`), `ANSWER: ${LETTERS[correct] ?? 'A'}`].join('\n');
  }).join('\n\n') + '\n';
}

function examMeta(input: ExamDocument) {
  return [input.subject && `Môn: ${input.subject}`, input.semester && `Học kỳ: ${input.semester}`, `Thời gian: ${input.durationMinutes} phút`, `Số câu trong tập đề: ${input.questions.length}`, poolNote(input)].filter(Boolean).join('   ·   ');
}

/** Đề thi: PDF/Word để in (đề, tùy chọn kèm đáp án + lời giải ở phần riêng), CSV/Excel để xử lý, Aiken để nạp vào LMS. */
export async function renderExam(format: ExamFormat, input: ExamDocument): Promise<RenderedFile> {
  if (format === 'aiken') return { buffer: Buffer.from(toAiken(input.questions), 'utf8'), contentType: CONTENT_TYPES.aiken, extension: 'txt' };
  if (format === 'csv' || format === 'xlsx') {
    const { headers, rows } = examRows(input);
    if (format === 'csv') return { buffer: toCsv(headers, rows), contentType: CONTENT_TYPES.csv, extension: 'csv' };
    const workbook = new ExcelJS.Workbook();
    workbook.creator = 'ExamAI';
    const info = workbook.addWorksheet('Thông tin');
    info.addRows([['Kỳ thi', input.title], ['Môn học', input.subject ?? ''], ['Học kỳ', input.semester ?? ''], ['Thời gian (phút)', input.durationMinutes], ['Số câu', input.questions.length], ['Tổng trọng số', input.questions.reduce((s, q) => s + q.weight, 0)], ['Kèm đáp án', input.includeAnswers ? 'Có' : 'Không'], ['Trạng thái', input.status ?? '']]);
    if (sampledPaper(input)) info.addRow(['Cách phát đề', poolNote(input)]);
    info.getColumn(1).font = { bold: true };
    info.getColumn(1).width = 20;
    info.getColumn(2).width = 60;
    styleSheet(workbook.addWorksheet('Câu hỏi'), headers, rows);
    return { buffer: await xlsxBuffer(workbook), contentType: CONTENT_TYPES.xlsx, extension: 'xlsx' };
  }
  const points = questionPoints(input.questions);
  const marks = (index: number) => sampledPaper(input) ? `trọng số ${fmtNumber(input.questions[index].weight)}` : `${fmtNumber(points[index])} điểm`;
  const marksColumn = sampledPaper(input) ? 'Trọng số' : 'Điểm';
  const answerMarks = (index: number) => fmtNumber(sampledPaper(input) ? input.questions[index].weight : points[index]);
  if (format === 'docx') {
    const children: (Paragraph | Table)[] = [
      new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: input.title.toUpperCase(), bold: true, size: 30 })] }),
      new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: examMeta(input), size: 21, color: '4B5563' })] }),
      new Paragraph({ text: '' }),
      new Paragraph({ children: [new TextRun({ text: 'Họ và tên: ....................................................   Mã sinh viên: ....................   Lớp: ..............', size: 22 })] }),
      new Paragraph({ text: '' }),
    ];
    input.questions.forEach((q, i) => {
      children.push(new Paragraph({ spacing: { before: 160, after: 60 }, keepNext: true, children: [new TextRun({ text: `Câu ${i + 1}. `, bold: true }), new TextRun({ text: `(${marks(i)}) `, italics: true, color: '6B7280' }), new TextRun({ text: q.content })] }));
      q.options.forEach((o, j) => children.push(new Paragraph({ indent: { left: 400 }, keepNext: j < q.options.length - 1, children: [new TextRun({ text: `${LETTERS[j]}. `, bold: true }), new TextRun({ text: o.content })] })));
    });
    if (input.includeAnswers) {
      children.push(new Paragraph({ pageBreakBefore: true, heading: HeadingLevel.HEADING_1, children: [new TextRun({ text: 'ĐÁP ÁN VÀ LỜI GIẢI', bold: true })] }));
      children.push(docxTable(['Câu', 'Đáp án', 'Độ khó', marksColumn, 'Lời giải'], input.questions.map((q, i) => [i + 1, q.options.map((o, j) => (o.isCorrect ? LETTERS[j] : '')).join(''), DIFFICULTY_LABEL[q.difficulty] ?? q.difficulty, answerMarks(i), q.explanation ?? ''])));
    }
    const doc = new Document({ creator: 'ExamAI', title: input.title, styles: { default: { document: { run: { font: 'Times New Roman', size: 24 } } } }, sections: [{ children }] });
    return { buffer: await Packer.toBuffer(doc), contentType: CONTENT_TYPES.docx, extension: 'docx' };
  }
  const { doc, finish } = createPdf(input.title);
  const width = doc.page.width - doc.page.margins.left - doc.page.margins.right;
  doc.font('bold').fontSize(14).fillColor('#111827').text(input.title.toUpperCase(), { align: 'center' });
  doc.moveDown(0.3).font('regular').fontSize(9).fillColor('#4b5563').text(examMeta(input), { align: 'center' });
  if (input.status) doc.moveDown(0.2).font('italic').fontSize(8).fillColor('#9ca3af').text(input.status, { align: 'center' });
  doc.moveDown(1).font('regular').fontSize(10).fillColor('#111827').text('Họ và tên: ..................................................................     Mã sinh viên: ........................     Lớp: ................');
  doc.moveDown(1);
  input.questions.forEach((q, i) => {
    // Giữ câu và các phương án trên cùng trang khi đủ chỗ.
    doc.font('regular').fontSize(10.5);
    const needed = doc.heightOfString(`Câu ${i + 1}. ${q.content}`, { width }) + q.options.reduce((h, o) => h + doc.heightOfString(`A. ${o.content}`, { width: width - 18 }) + 2, 0) + 12;
    if (doc.y + needed > doc.page.height - doc.page.margins.bottom && needed < doc.page.height / 2) doc.addPage();
    doc.font('bold').fillColor('#111827').text(`Câu ${i + 1}. `, { continued: true }).font('italic').fillColor('#6b7280').text(`(${marks(i)}) `, { continued: true }).font('regular').fillColor('#111827').text(q.content, { width });
    doc.moveDown(0.2);
    q.options.forEach((o, j) => doc.font('bold').text(`${LETTERS[j]}. `, doc.page.margins.left + 18, doc.y, { continued: true, width: width - 18 }).font('regular').text(o.content));
    doc.x = doc.page.margins.left;
    doc.moveDown(0.6);
  });
  if (input.includeAnswers) {
    doc.addPage();
    doc.font('bold').fontSize(13).fillColor('#111827').text('ĐÁP ÁN VÀ LỜI GIẢI');
    doc.moveDown(0.6);
    pdfTable(doc, ['Câu', 'Đáp án', 'Độ khó', marksColumn, 'Lời giải'], input.questions.map((q, i) => [i + 1, q.options.map((o, j) => (o.isCorrect ? LETTERS[j] : '')).join(''), DIFFICULTY_LABEL[q.difficulty] ?? q.difficulty, answerMarks(i), q.explanation ?? '']), [0.6, 0.8, 1.1, 0.8, 6]);
  }
  return { buffer: await finish(), contentType: CONTENT_TYPES.pdf, extension: 'pdf' };
}

/** Header tải về (dùng với `@Res({ passthrough: true })` và trả `StreamableFile`). */
export function downloadHeaders(file: RenderedFile, baseName: string) {
  return { 'Content-Type': file.contentType, 'Content-Disposition': contentDisposition(baseName, file.extension), 'Content-Length': String(file.buffer.length), 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };
}
