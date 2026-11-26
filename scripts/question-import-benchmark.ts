import { reviewRow, enrichHints } from '../apps/api/src/modules/imports/import-analysis';
const rows = Array.from({ length: Number(process.env.IMPORT_BENCH_ROWS ?? 5000) }, (_, i) =>
  reviewRow(
    {
      question: `Câu hỏi tổng hợp số ${i}: khái niệm học máy là gì?`,
      options: ['Học dữ liệu', 'Lưu tệp', 'In giấy', 'Gõ chữ'],
      correct_answer: 0,
    },
    i + 1,
  ),
);
const start = Date.now();
enrichHints({ rows, hints: [] });
console.log(JSON.stringify({ rows: rows.length, durationMs: Date.now() - start }));
