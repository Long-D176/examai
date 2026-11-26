import { parentPort, workerData } from 'node:worker_threads';
import { Readable } from 'node:stream';
import { inflateRawSync } from 'node:zlib';
const { operation, cells, maxRows, hardened } = workerData;
const buffer = Buffer.from(workerData.buffer);
async function parse() {
  const metadata = new Map();
  if (operation !== 'pdf' && hardened) {
    // Không chỉ tin kích thước directory: kiểm cả dữ liệu thực với giới hạn đầu ra zlib.
    let end = buffer.length - 22;
    while (buffer.readUInt32LE(end) !== 0x06054b50 || end + 22 + buffer.readUInt16LE(end + 20) !== buffer.length) end--;
    let cursor = buffer.readUInt32LE(end + 16);
    for (let i = 0; i < buffer.readUInt16LE(end + 10); i++) {
      const method = buffer.readUInt16LE(cursor + 10);
      const compressed = buffer.readUInt32LE(cursor + 20), expanded = buffer.readUInt32LE(cursor + 24);
      const local = buffer.readUInt32LE(cursor + 42);
      if (local + 30 > cursor || buffer.readUInt32LE(local) !== 0x04034b50 || buffer.readUInt16LE(local + 8) !== method) throw new Error('ZIP');
      const offset = local + 30 + buffer.readUInt16LE(local + 26) + buffer.readUInt16LE(local + 28);
      if (offset + compressed > buffer.readUInt32LE(end + 16)) throw new Error('ZIP');
      const data = buffer.subarray(offset, offset + compressed);
      const decoded = method === 0 ? data : method === 8 ? inflateRawSync(data, { maxOutputLength: Math.max(1, expanded) }) : undefined;
      if (!decoded || decoded.length !== expanded) throw new Error('ZIP');
      const name = buffer.subarray(cursor + 46, cursor + 46 + buffer.readUInt16LE(cursor + 28)).toString('utf8');
      if (operation === 'xlsx' && ['xl/workbook.xml', 'xl/_rels/workbook.xml.rels', 'xl/sharedStrings.xml', 'xl/styles.xml'].includes(name)) metadata.set(name, decoded);
      cursor += 46 + buffer.readUInt16LE(cursor + 28) + buffer.readUInt16LE(cursor + 30) + buffer.readUInt16LE(cursor + 32);
    }
  }
  if (operation === 'docx-html' || operation === 'docx-text') {
    const { default: mammoth } = await import('mammoth');
    return operation === 'docx-html' ? (await mammoth.convertToHtml({ buffer }, { styleMap: ['u => u'] })).value : (await mammoth.extractRawText({ buffer })).value;
  }
  if (operation === 'xlsx') {
    const { default: ExcelJS } = await import('exceljs');
    // Development giữ reader cũ, không áp thêm giới hạn production.
    if (!hardened) {
      const workbook = new ExcelJS.Workbook();
      await workbook.xlsx.load(buffer);
      return workbook.worksheets.map((sheet) => {
        const rows = [];
        sheet.eachRow((row) => {
          const values = [];
          row.eachCell({ includeEmpty: true }, (cell, col) => { values[col - 1] = cell.text.toString().normalize('NFC').trim(); });
          rows.push(Array.from(values, (value) => value ?? ''));
        });
        return { name: sheet.name, rows };
      });
    }
    const sheets = [];
    let count = 0;
    const reader = new ExcelJS.stream.xlsx.WorkbookReader(Readable.from([buffer]), { sharedStrings: 'cache', hyperlinks: 'ignore', styles: 'cache', worksheets: 'emit' });
    // Nạp metadata trước: thứ tự entry ZIP tùy ý, ExcelJS 4.4.0 đọc sheet sớm sẽ mất shared strings.
    // Các hàm nội bộ này được khóa theo phiên bản exceljs hiện tại và có test XLSX thật.
    reader.model = { sheets: [] };
    if (metadata.has('xl/workbook.xml')) await reader._parseWorkbook(Readable.from([metadata.get('xl/workbook.xml')]));
    if (metadata.has('xl/_rels/workbook.xml.rels')) await reader._parseRels(Readable.from([metadata.get('xl/_rels/workbook.xml.rels')]));
    if (metadata.has('xl/styles.xml')) await reader._parseStyles(Readable.from([metadata.get('xl/styles.xml')]));
    if (metadata.has('xl/sharedStrings.xml')) {
      for await (const event of reader._parseSharedStrings(Readable.from([metadata.get('xl/sharedStrings.xml')]))) { void event; }
    }
    for await (const sheet of reader) {
      const rows = [];
      for await (const row of sheet) {
        if (++count > maxRows + 1 || row.number > maxRows + 1) throw new Error('Tệp Excel vượt MAX_IMPORT_ROWS');
        const values = [];
        row.eachCell({ includeEmpty: true }, (cell, col) => { values[col - 1] = cell.text.toString().normalize('NFC').trim(); });
        rows.push(Array.from(values, (value) => value ?? ''));
      }
      sheets.push({ name: sheet.name, rows });
    }
    return sheets;
  }
  return (await import('./pdf-pages.mjs')).pdfPages(buffer, cells);
}
parse().then((value) => parentPort.postMessage({ value })).catch(() => parentPort.postMessage({ error: operation === 'xlsx' ? 'Không đọc được Excel hoặc vượt MAX_IMPORT_ROWS' : 'Không đọc được tệp PDF/Word' }));
