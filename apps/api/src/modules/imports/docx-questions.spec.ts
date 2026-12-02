import { describe, expect, it, vi } from 'vitest';
import { Document, LevelFormat, Packer, Paragraph, Table, TableCell, TableRow, TextRun } from 'docx';
import {
  parseQuestionHtml,
  parseQuestionTable,
  parseQuestionText,
  readDocxQuestions,
  NO_WORD_QUESTIONS,
} from './docx-questions';
import { normalize, reviewRow } from './import-analysis';
import { questionDocxTemplate } from './docx-template';
import { ImportsController } from './imports.controller';
import type { Response } from 'express';

const options = 'A. Một\nB. Hai\nC. Ba\nD. Bốn';
const pack = (children: (Paragraph | Table)[]) =>
  Packer.toBuffer(new Document({ sections: [{ children }] }));

describe('Đọc câu hỏi Word', () => {
  it.each(['Câu 1.', 'Câu 1:', 'Câu 1)', 'Question 1.', '1.', '1)'])(
    'nhận mở đầu %s và bỏ tiêu đề',
    (prefix) => {
      expect(
        parseQuestionText(`ĐỀ THI\nHướng dẫn làm bài\n${prefix} Chọn số?\n${options}\nĐáp án: B`),
      ).toEqual([
        {
          question: 'Chọn số?',
          option_A: 'Một',
          option_B: 'Hai',
          option_C: 'Ba',
          option_D: 'Bốn',
          correct_answer: 1,
        },
      ]);
    },
  );

  it('giữ câu và phương án nhiều dòng, tách phương án cùng dòng bằng tab/khoảng trắng', () => {
    const rows = parseQuestionText(
      'Câu 1. Dòng đầu\nDòng sau\na) Một\nphần tiếp\nb. Hai\nC/ Ba\nD) Bốn\nĐA: B\n2) IPv4 có bao nhiêu bit?\nA. 16\tB. 32    C. 64  D. 128\nAnswer: B',
    );
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      question: 'Dòng đầu\nDòng sau',
      option_A: 'Một\nphần tiếp',
      correct_answer: 1,
    });
    expect(rows[1]).toMatchObject({
      option_A: '16',
      option_B: '32',
      option_C: '64',
      option_D: '128',
      correct_answer: 1,
    });
  });

  it.each(['Đáp án: B', 'ĐA: B', 'Answer: B', 'Đáp án đúng là B'])(
    'ưu tiên đáp án tường minh %s trước dấu sao và in đậm',
    (answer) => {
      const [row] = parseQuestionHtml(
        `<p>Câu 1. Chọn?</p><p><strong>*A. Một</strong></p><p>B. Hai</p><p>C. Ba</p><p>D. Bốn</p><p>${answer}</p>`,
      );
      expect(row.correct_answer).toBe(1);
    },
  );

  it('ưu tiên dấu sao, chỉ nhận đúng một phương án in đậm hoặc gạch chân toàn bộ', () => {
    const [star] = parseQuestionHtml('<p>1. Chọn?</p><p><b>A. Một</b></p><p>*C. Ba</p>');
    expect(star.correct_answer).toBe(2);
    for (const tag of ['strong', 'u']) {
      const [row] = parseQuestionHtml(
        `<p>1. Chọn?</p><p>A. Một</p><p><${tag}>B. Hai</${tag}></p><p>C. Ba</p><p>D. Bốn</p>`,
      );
      expect(row.correct_answer).toBe(1);
    }
    for (const html of [
      '<p><b>A.</b> Một</p><p>B. Hai</p>',
      '<p><b>A. Một</b></p><p><b>B. Hai</b></p>',
      '<p>*A. Một</p><p>*B. Hai</p><p><b>C. Ba</b></p>',
      '<p><b>A. Một</b></p><p>tiếp không in đậm</p>',
    ])
      expect(parseQuestionHtml(`<p>1. Chọn?</p>${html}`)[0]).not.toHaveProperty('correct_answer');
  });

  it('giữ thiếu/sai đáp án để bước Rà soát báo lỗi, không đoán A', () => {
    const [missing] = parseQuestionText(`1. Chọn?\n${options}`);
    expect(missing).not.toHaveProperty('correct_answer');
    expect(reviewRow(missing, 1).errors[0].message).toContain('Thiếu hoặc sai đáp án đúng');
    const [invalid] = parseQuestionText(`1. Chọn?\n${options}\nĐáp án: E`);
    expect(reviewRow(invalid, 1).status).toBe('ERROR');
  });

  it('giữ chỉ số ký tự khi có emoji và không coi ký hiệu phương án giữa câu là lựa chọn mới', () => {
    const [row] = parseQuestionHtml(
      '<p>1. Chọn?</p><p>A. 📚 nội dung B. vẫn ở A  <b>B. Hai &amp; ba</b>  C. Bốn  D. Năm</p>',
    );
    expect(row).toMatchObject({
      option_A: '📚 nội dung B. vẫn ở A',
      option_B: 'Hai & ba',
      correct_answer: 1,
    });
  });

  it.each(['Giải thích', 'Lời giải', 'Explanation'])(
    'giữ %s nhiều dòng và độ khó trước/sau lời giải',
    (label) => {
      const rows = parseQuestionText(
        `1. Chọn?\n${options}\nĐáp án: B\nĐộ khó: Trung bình\n${label}: Vì hai.\nPhần tiếp.\n2. Chọn tiếp?\n${options}\n${label}: Dòng giải\nĐộ khó: Hard\nAnswer: A`,
      );
      expect(rows[0]).toMatchObject({ explanation: 'Vì hai.\nPhần tiếp.', difficulty: 'MEDIUM' });
      expect(rows[1]).toMatchObject({
        explanation: 'Dòng giải',
        difficulty: 'HARD',
        correct_answer: 0,
      });
    },
  );

  it('nhận cột tiếng Việt, cột Excel và chuyển đáp án/độ khó', () => {
    const [row] = parseQuestionTable([
      [
        'Câu hỏi',
        'Phương án A',
        'B',
        'Phương án C',
        'D',
        'Đáp án',
        'Độ khó',
        'Lời giải',
        'source',
        'license',
        'id',
        'context',
      ],
      [
        'Chọn?',
        'Một',
        'Hai',
        'Ba',
        'Bốn',
        'B',
        'Dễ',
        'Hai đúng',
        'demo',
        'CC0',
        'word-1',
        'Ngữ cảnh',
      ],
    ]);
    expect(row).toMatchObject({
      correct_answer: 1,
      difficulty: 'EASY',
      source: 'demo',
      license: 'CC0',
      id: 'word-1',
      context: 'Ngữ cảnh',
    });
    expect(normalize(row).options[1].isCorrect).toBe(true);
    expect(
      parseQuestionTable([
        ['question', 'option_A', 'correct_answer'],
        ['Thiếu phương án', 'Một', '0'],
      ])[0],
    ).toEqual({ question: 'Thiếu phương án', option_A: 'Một', correct_answer: 0 });
    expect(
      parseQuestionTable([
        ['Câu hỏi', 'Đáp án'],
        ['Chọn?', ''],
      ])[0].correct_answer,
    ).toBe('');
    expect(
      parseQuestionTable([
        ['Tên', 'Tuổi'],
        ['Lan', '20'],
      ]),
    ).toEqual([]);
  });

  it('không tìm câu trong văn xuôi', async () => {
    expect(
      parseQuestionText('Mạng máy tính\nCác thiết bị kết nối với nhau để trao đổi dữ liệu.'),
    ).toEqual([]);
    const buffer = await pack([new Paragraph('Học liệu về mạng máy tính')]);
    await expect(readDocxQuestions('hoc-lieu.docx', buffer)).rejects.toThrow(NO_WORD_QUESTIONS);
  });

  it('đọc docx thật có in đậm, gạch chân, tab, xuống dòng và bảng tiếng Việt', async () => {
    const buffer = await pack([
      new Paragraph('Tiêu đề'),
      new Paragraph('Câu 1. Chọn?'),
      new Paragraph({
        children: [
          new TextRun('A. Một\t'),
          new TextRun({ text: 'B. Hai', bold: true }),
          new TextRun('\tC. Ba\tD. Bốn'),
        ],
      }),
      new Paragraph('2) Chọn tiếp?'),
      new Paragraph('A. Một'),
      new Paragraph({ children: [new TextRun({ text: 'B. Hai', underline: {} })] }),
      new Paragraph('C. Ba'),
      new Paragraph('D. Bốn'),
    ]);
    const rows = await readDocxQuestions('text.DOCX', buffer);
    expect(rows).toHaveLength(2);
    expect(rows.map((r) => r.correct_answer)).toEqual([1, 1]);
    expect(normalize(rows[0], (s) => s.replace('Một', 'MỘT')).options[0].content).toBe('MỘT');
    const table = new Table({
      rows: [
        ['Câu hỏi', 'A', 'B', 'C', 'D', 'Đáp án', 'Độ khó'],
        ['Chọn?', 'Một', 'Hai', 'Ba', 'Bốn', 'C', 'Khó'],
      ].map(
        (cells) =>
          new TableRow({
            children: cells.map((text) => new TableCell({ children: [new Paragraph(text)] })),
          }),
      ),
    });
    const tableBuffer = await pack([
      new Table({
        rows: [
          new TableRow({
            children: [new TableCell({ children: [new Paragraph('Bảng trang trí')] })],
          }),
        ],
      }),
      table,
    ]);
    expect((await readDocxQuestions('table.docx', tableBuffer))[0]).toMatchObject({
      correct_answer: 2,
      difficulty: 'HARD',
    });
  });

  it('tệp hỏng hoặc đổi đuôi trả 400, không đưa nội dung vào lỗi', async () => {
    for (const buffer of [Buffer.from('bí mật'), Buffer.from('PK\x03\x04not-a-docx')]) {
      await expect(readDocxQuestions('bad.docx', buffer)).rejects.toMatchObject({ status: 400 });
      await expect(readDocxQuestions('bad.docx', buffer)).rejects.toThrow(/hỏng|định dạng/);
    }
  });

  it('mẫu Word tải xuống có đúng ba câu và qua Rà soát', async () => {
    const file = await questionDocxTemplate();
    expect(file.extension).toBe('docx');
    const rows = await readDocxQuestions('template.docx', file.buffer);
    expect(rows).toHaveLength(3);
    expect(rows.every((r, i) => reviewRow(r, i + 1).status === 'VALID')).toBe(true);
    const controller = new ImportsController(null!, null!);
    const response = { setHeader: vi.fn(), send: vi.fn() };
    await controller.template('docx', response as unknown as Response);
    expect(response.setHeader).toHaveBeenCalledWith('Content-Type', file.contentType);
    expect(response.setHeader).toHaveBeenCalledWith(
      'Content-Disposition',
      expect.stringContaining('mau-cau-hoi.docx'),
    );
    await expect(controller.template('pdf', response as unknown as Response)).rejects.toThrow(
      'Chọn Excel hoặc CSV',
    );
  });

  it('controller chọn parser Word và giữ các trường chữ cho sửa dấu cách', async () => {
    const controller = new ImportsController(null!, null!) as unknown as {
      parseAny(file: Express.Multer.File): Promise<{ rows: Record<string, unknown>[] }>;
      textFields(rows: Record<string, unknown>[]): unknown[];
    };
    const template = await questionDocxTemplate();
    const { rows } = await controller.parseAny({
      originalname: 'test.DOCX',
      buffer: template.buffer,
    } as Express.Multer.File);
    expect(rows).toHaveLength(3);
    expect(controller.textFields(rows)).toContain(rows[0].question);
    expect(controller.textFields(rows)).toContain(rows[0].option_A);
    expect(controller.textFields(rows)).toContain(rows[2].explanation);
    await expect(
      controller.parseAny({
        originalname: 'test.doc',
        buffer: Buffer.from('test'),
      } as Express.Multer.File),
    ).rejects.toThrow('Chỉ hỗ trợ CSV, TSV, Excel (.xlsx), Word (.docx), JSON hoặc JSONL');
  });
});

describe('Đọc câu hỏi Word — các trường hợp Claude bổ sung (D115)', () => {
  it('mục đánh số trong học liệu không thành câu hỏi', () => {
    expect(
      parseQuestionText('Học máy\n1. Giới thiệu\nHọc máy là...\n2. Các loại học\nCó giám sát.'),
    ).toEqual([]);
  });

  it('đọc đáp án kèm nội dung hoặc trong ngoặc', () => {
    for (const line of ['Đáp án: B. 32', 'Đáp án: (B)', 'ĐA: b)', 'Đáp án đúng là B'])
      expect(parseQuestionText(`Câu 1. IPv4?\n${options}\n${line}`)[0].correct_answer).toBe(1);
  });

  it('các bước đánh số trong lời giải không tách thành câu mới', () => {
    const rows = parseQuestionText(
      `Câu 1. 2+2?\n${options}\nĐáp án: B\nLời giải:\n1. Cộng\n2. Ra 4\nCâu 2. 3+3?\n${options}\nĐáp án: A`,
    );
    expect(rows).toHaveLength(2);
    expect(rows[0].explanation).toBe('1. Cộng\n2. Ra 4');
  });

  it('danh sách đánh số tự động của Word (HTML mammoth) thành câu và phương án', () => {
    const rows = parseQuestionHtml(
      '<ol><li>IPv4?<ol><li>16</li><li><strong>32</strong></li><li>64</li><li>128</li></ol></li>' +
        '<li>HTTPS?<ol><li>80</li><li>443</li><li>21</li><li>25</li></ol></li></ol>',
    );
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ question: 'IPv4?', option_B: '32', correct_answer: 1 });
    expect(rows[1].correct_answer).toBeUndefined();
  });

  it('danh sách phẳng 4 mục sau câu gõ tay là phương án', () => {
    const rows = parseQuestionHtml(
      '<p>Câu 1. IPv4?</p><ol><li>16</li><li>32</li><li>64</li><li>128</li></ol><p>Đáp án: B</p>',
    );
    expect(rows[0]).toMatchObject({ option_A: '16', option_D: '128', correct_answer: 1 });
  });

  it('đọc tệp docx thật dùng đánh số tự động hai cấp', async () => {
    const numbered = (text: string, level: number, bold = false) =>
      new Paragraph({ numbering: { reference: 'q', level }, children: [new TextRun({ text, bold })] });
    const buffer = await Packer.toBuffer(
      new Document({
        numbering: {
          config: [
            {
              reference: 'q',
              levels: [
                { level: 0, format: LevelFormat.DECIMAL, text: 'Câu %1.' },
                { level: 1, format: LevelFormat.UPPER_LETTER, text: '%2.' },
              ],
            },
          ],
        },
        sections: [
          {
            children: [
              new Paragraph('Đề kiểm tra mạng máy tính'),
              numbered('Cổng mặc định của HTTPS?', 0),
              numbered('80', 1),
              numbered('443', 1, true),
              numbered('21', 1),
              numbered('25', 1),
              numbered('Giao thức tầng giao vận tin cậy?', 0),
              numbered('UDP', 1),
              numbered('TCP', 1, true),
              numbered('IP', 1),
              numbered('ARP', 1),
            ],
          },
        ],
      }),
    );
    const rows = await readDocxQuestions('de.docx', buffer);
    expect(rows.map((r) => [r.question, r.correct_answer])).toEqual([
      ['Cổng mặc định của HTTPS?', 1],
      ['Giao thức tầng giao vận tin cậy?', 1],
    ]);
    expect(rows.map((r, i) => reviewRow(r, i + 1).status)).toEqual(['VALID', 'VALID']);
  });
});
