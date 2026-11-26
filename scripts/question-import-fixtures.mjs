/** Generates test-only copies within the workspace; never changes reference data or source workbook. */
import fs from 'node:fs';
import path from 'node:path';
import ExcelJS from '../apps/api/node_modules/exceljs/excel.js';
async function main() {
  const source =
    process.argv[2] || 'C:/ExamAI_Package/test-kit/3-ngan-hang-cau-hoi/cau-hoi-hoc-may.xlsx';
  const destination = path.resolve(process.argv[3] || 'tests/fixtures/question-import');
  fs.mkdirSync(destination, { recursive: true });
  const book = new ExcelJS.Workbook();
  await book.xlsx.readFile(source);
  await book.xlsx.writeFile(path.join(destination, 'cau-hoi-hoc-may.xlsx'));
  for (const sheet of book.worksheets) {
    const headers = sheet.getRow(1).values;
    const index = headers.findIndex((value) => String(value).trim() === 'difficulty');
    if (index > 0) sheet.spliceColumns(index, 1);
  }
  await book.xlsx.writeFile(path.join(destination, 'cau-hoi-chua-co-do-kho.xlsx'));
  console.log('Created two local test fixtures in ' + destination);
}
main().catch(() => {
  console.error(
    'Cannot create question import fixtures; check source path and destination permissions.',
  );
  process.exitCode = 1;
});
