/** Fixture tổng hợp cục bộ; không đọc DB hay học liệu tham chiếu. */
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
  Document,
  HeadingLevel,
  Packer,
  Paragraph,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
} from '../apps/api/node_modules/docx';
import {
  readDocxQuestions,
  NO_WORD_QUESTIONS,
} from '../apps/api/src/modules/imports/docx-questions';
import { reviewRow } from '../apps/api/src/modules/imports/import-analysis';
import { questionDocxTemplate } from '../apps/api/src/modules/imports/docx-template';

const samples = [
  { question: 'IPv4 có độ dài bao nhiêu bit?', options: ['16', '32', '64', '128'], answer: 1 },
  {
    question: 'Thiết bị nào chuyển tiếp gói tin giữa các mạng?',
    options: ['Bàn phím', 'Máy in', 'Bộ định tuyến', 'Màn hình'],
    answer: 2,
  },
  {
    question: 'Giao thức nào truyền tin tin cậy?',
    options: ['TCP', 'UDP', 'IP', 'ICMP'],
    answer: 0,
  },
  {
    question: 'DNS thường dùng để làm gì?',
    options: ['Nén ảnh', 'Mã hóa ổ đĩa', 'In tài liệu', 'Phân giải tên miền'],
    answer: 3,
  },
  {
    question: 'Địa chỉ MAC gắn với thành phần nào?',
    options: ['Card mạng', 'Màn hình', 'Bàn phím', 'Loa'],
    answer: 0,
  },
  {
    question: 'HTTP thuộc tầng nào trong mô hình TCP/IP?',
    options: ['Liên kết', 'Internet', 'Ứng dụng', 'Vật lý'],
    answer: 2,
  },
  {
    question: 'Mạng LAN thường có phạm vi nào?',
    options: ['Một tòa nhà', 'Toàn cầu', 'Liên hành tinh', 'Toàn bộ Internet'],
    answer: 0,
  },
  {
    question: 'Giao thức nào cấp địa chỉ IP tự động?',
    options: ['HTTP', 'DNS', 'FTP', 'DHCP'],
    answer: 3,
  },
];

async function main() {
  const destination = path.resolve('output/question-import/docx');
  await mkdir(destination, { recursive: true });
  const title = (text: string) => new Paragraph({ text, heading: HeadingLevel.TITLE });
  const text: Paragraph[] = [
    title('Câu hỏi mạng máy tính'),
    new Paragraph(
      'Dữ liệu tổng hợp để thử nhập Word. Câu cuối cố ý thiếu đáp án để sửa ở bước Rà soát.',
    ),
  ];
  samples.forEach((sample, i) => {
    text.push(
      new Paragraph(
        `${['Câu', 'Question', 'Câu'][i % 3]} ${i + 1}${i % 2 ? ')' : '.'} ${sample.question}`,
      ),
    );
    sample.options.forEach((option, j) =>
      text.push(
        new Paragraph({
          children: [
            new TextRun({
              text: `${i === 1 && j === sample.answer ? '*' : ''}${'ABCD'[j]}. ${option}`,
              bold: i === 2 && j === sample.answer,
              underline: i === 3 && j === sample.answer ? {} : undefined,
            }),
          ],
        }),
      ),
    );
    if (![1, 2, 3, 7].includes(i)) text.push(new Paragraph(`Đáp án: ${'ABCD'[sample.answer]}`));
    if (i === 0 || i === 2)
      text.push(
        new Paragraph(
          i === 0
            ? 'Lời giải: Địa chỉ IPv4 gồm 32 bit.'
            : 'Lời giải: TCP dùng xác nhận và truyền lại để cung cấp truyền tin tin cậy.',
        ),
      );
    if (i < 3) text.push(new Paragraph(`Độ khó: ${['Dễ', 'Trung bình', 'Khó'][i]}`));
  });
  const cell = (value: string) =>
    new TableCell({
      margins: { top: 80, bottom: 80, left: 80, right: 80 },
      children: [new Paragraph(value)],
    });
  const table = new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    rows: [
      new TableRow({
        tableHeader: true,
        children: [
          'Câu hỏi',
          'Phương án A',
          'Phương án B',
          'Phương án C',
          'Phương án D',
          'Đáp án',
          'Độ khó',
        ].map(cell),
      }),
      ...samples
        .slice(0, 6)
        .map(
          (s) =>
            new TableRow({
              children: [s.question, ...s.options, 'ABCD'[s.answer], 'Dễ'].map(cell),
            }),
        ),
    ],
  });
  const fixtures: [string, (Paragraph | Table)[], number][] = [
    ['cau-hoi-word-van-ban.docx', text, 8],
    [
      'cau-hoi-word-bang.docx',
      [
        title('Câu hỏi mạng máy tính dạng bảng'),
        new Paragraph('Mỗi dòng là một câu hỏi tổng hợp để kiểm tra nhập bảng Word.'),
        table,
      ],
      6,
    ],
    [
      'hoc-lieu-khong-phai-cau-hoi.docx',
      [
        title('Học liệu mạng máy tính'),
        new Paragraph(
          'Mạng máy tính kết nối các thiết bị để trao đổi dữ liệu. Bộ định tuyến chuyển tiếp gói tin giữa các mạng. DNS phân giải tên miền thành địa chỉ IP. Tài liệu này là văn xuôi, không có khối câu hỏi trắc nghiệm.',
        ),
      ],
      0,
    ],
  ];
  for (const [filename, children, expected] of fixtures) {
    const buffer = await Packer.toBuffer(
      new Document({
        creator: 'ExamAI',
        styles: {
          default: {
            document: { run: { font: 'Arial', size: 22 }, paragraph: { spacing: { after: 100 } } },
          },
        },
        sections: [
          {
            properties: filename.includes('-bang')
              ? { page: { size: { orientation: 'landscape' } } }
              : {},
            children,
          },
        ],
      }),
    );
    await writeFile(path.join(destination, filename), buffer);
    let count = 0;
    let errors = 0;
    try {
      const rows = await readDocxQuestions(filename, buffer);
      count = rows.length;
      errors = rows.filter((row, i) => reviewRow(row, i + 1).status === 'ERROR').length;
    } catch (error) {
      if (expected !== 0 || !(error instanceof Error) || error.message !== NO_WORD_QUESTIONS)
        throw error;
    }
    if (count !== expected || (expected === 8 && errors !== 1))
      throw new Error('Số câu hoặc lỗi fixture không đúng kỳ vọng');
    console.log(
      `${filename}: ${count} câu, ${errors} dòng lỗi${expected === 0 ? ', HTTP 400 đúng kỳ vọng' : ''}`,
    );
  }
  // Bản mẫu endpoint để kiểm tra hiển thị bằng cùng một builder.
  await writeFile(
    path.join(destination, 'mau-cau-hoi.docx'),
    (await questionDocxTemplate()).buffer,
  );
}
main().catch(() => {
  console.error('Không tạo hoặc kiểm tra được mẫu Word');
  process.exitCode = 1;
});
