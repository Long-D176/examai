import { Document, HeadingLevel, Packer, Paragraph } from 'docx';
import type { RenderedFile } from '../../shared/documents/write';

/** Mẫu tổng hợp, không chứa dữ liệu học liệu của người dùng. */
export async function questionDocxTemplate(): Promise<RenderedFile> {
  const doc = new Document({
    creator: 'ExamAI',
    styles: {
      default: {
        document: { run: { font: 'Arial', size: 22 }, paragraph: { spacing: { after: 100 } } },
      },
    },
    sections: [
      {
        children: [
          new Paragraph({ text: 'Mẫu nhập câu hỏi Word', heading: HeadingLevel.TITLE }),
          ...[
            'Mỗi câu bắt đầu bằng Câu 1. và có bốn phương án A. đến D.',
            'Ghi Đáp án: B hoặc đặt dấu * trước phương án đúng.',
            'Có thể thêm Lời giải: và Độ khó: Dễ, Trung bình hoặc Khó.',
            'Tải tệp lên để rà soát và sửa lỗi trước khi nhập câu chờ duyệt.',
            'Câu 1. Thiết bị nào chuyển tiếp gói tin giữa các mạng?',
            'A. Bộ định tuyến',
            'B. Bàn phím',
            'C. Màn hình',
            'D. Máy in',
            'Đáp án: A',
            'Câu 2. IPv4 có độ dài bao nhiêu bit?',
            'A. 16',
            '*B. 32',
            'C. 64',
            'D. 128',
            'Câu 3. Giao thức nào cung cấp truyền tin tin cậy?',
            'A. UDP',
            'B. IP',
            'C. TCP',
            'D. ICMP',
            'Đáp án: C',
            'Lời giải: TCP xác nhận dữ liệu và truyền lại khi cần.',
            'Độ khó: Dễ',
          ].map((text) => new Paragraph(text)),
        ],
      },
    ],
  });
  return {
    buffer: await Packer.toBuffer(doc),
    contentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    extension: 'docx',
  };
}
