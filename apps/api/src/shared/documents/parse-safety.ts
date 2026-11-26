import { Worker } from 'node:worker_threads';
import path from 'node:path';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { BadRequestException, HttpException, PayloadTooLargeException } from '@nestjs/common';

let activeParsers = 0;

export function positiveLimit(value: string | undefined, fallback: number) {
  const number = Number(value);
  return Number.isSafeInteger(number) && number > 0 ? number : fallback;
}
/** Đọc directory trước khi gọi thư viện Office; không hỗ trợ ZIP64/multi-disk/mã hóa. */
export function checkOfficeZip(buffer: Buffer) {
  const fail = () => { throw new BadRequestException('Tệp Office ZIP bị hỏng hoặc không được hỗ trợ'); };
  let end = -1;
  for (let i = buffer.length - 22; i >= Math.max(0, buffer.length - 65557); i--) {
    if (buffer.readUInt32LE(i) === 0x06054b50 && i + 22 + buffer.readUInt16LE(i + 20) === buffer.length) { end = i; break; }
  }
  if (end < 0) return fail();
  const count = buffer.readUInt16LE(end + 10);
  const start = buffer.readUInt32LE(end + 16);
  const size = buffer.readUInt32LE(end + 12);
  if (buffer.readUInt32LE(end + 4) !== 0 || buffer.readUInt16LE(end + 8) !== count || count === 65535 || start + size !== end) return fail();
  if (count > 10000) throw new PayloadTooLargeException('Tệp Office vượt 10.000 mục ZIP');
  const limit = positiveLimit(process.env.MAX_UNCOMPRESSED_BYTES, 50 * 1024 * 1024);
  let cursor = start, total = 0;
  for (let i = 0; i < count; i++) {
    if (cursor + 46 > end || buffer.readUInt32LE(cursor) !== 0x02014b50) return fail();
    const compressed = buffer.readUInt32LE(cursor + 20), expanded = buffer.readUInt32LE(cursor + 24);
    if (buffer.readUInt16LE(cursor + 8) & 1 || compressed === 0xffffffff || expanded === 0xffffffff) return fail();
    total += expanded;
    if (total > limit || expanded / Math.max(1, compressed) > 100) throw new PayloadTooLargeException('Tệp Office vượt giới hạn giải nén hoặc tỷ lệ nén 100:1');
    cursor += 46 + buffer.readUInt16LE(cursor + 28) + buffer.readUInt16LE(cursor + 30) + buffer.readUInt16LE(cursor + 32);
  }
  if (cursor !== end) return fail();
}

/** Parser chạy trong worker có giới hạn heap và bị terminate khi hết hạn, không khóa event loop thi. */
export function parseInWorker<T>(operation: 'pdf' | 'docx-html' | 'docx-text' | 'xlsx', buffer: Buffer, cells = false): Promise<T> {
  const hardened = process.env.NODE_ENV === 'production' || process.env.NODE_ENV === 'test';
  if (hardened && operation !== 'pdf') checkOfficeZip(buffer);
  if (hardened && activeParsers >= 2) return Promise.reject(new HttpException('Máy chủ đang đọc tệp khác, vui lòng thử lại', 429));
  return new Promise((resolve, reject) => {
    const temporary = mkdtempSync(path.join(tmpdir(), 'examai-parser-'));
    const worker = new Worker(path.resolve(__dirname, '../../../assets/parser-worker.mjs'), {
      workerData: { operation, buffer, cells, hardened, maxRows: hardened ? positiveLimit(process.env.MAX_IMPORT_ROWS, 5000) : Infinity },
      env: { ...process.env, TMPDIR: temporary, TMP: temporary, TEMP: temporary },
      resourceLimits: hardened ? { maxOldGenerationSizeMb: 192 } : undefined,
    });
    activeParsers++;
    const timer = hardened ? setTimeout(() => finish(new BadRequestException('Đọc tệp quá thời gian cho phép')), positiveLimit(process.env.PARSE_TIMEOUT_MS, 30000)) : undefined;
    let settled = false;
    function finish(error?: Error, value?: T) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      void worker.terminate().catch(() => undefined).then(() => {
        activeParsers--;
        try { rmSync(temporary, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }); } catch { /* Dọn lại qua retention của host nếu tệp còn bị khóa. */ }
        if (error) reject(error); else resolve(value as T);
      });
    }
    worker.once('message', (message) => message.error ? finish(new BadRequestException(message.error)) : finish(undefined, message.value));
    worker.once('error', () => finish(new BadRequestException('Không đọc được tệp hoặc parser vượt giới hạn bộ nhớ')));
    worker.once('exit', () => { if (!settled) finish(new BadRequestException('Tiến trình đọc tệp đã dừng')); });
  });
}
