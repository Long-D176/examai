/**
 * Chọn context cho từng câu: mỗi câu lấy một "cửa sổ" gồm một hoặc vài chunk liền nhau
 * của cùng tài liệu, các cửa sổ trải đều trên toàn bộ tài liệu (không nối 8 chunk đầu).
 */
export type SourceChunk = { id: string; documentId: string; sourceName: string; page: number; ordinal: number; text: string };

export type ChunkRef = { chunkId: string; documentId: string; sourceName: string; page: number; ordinal: number };

export type ContextWindow = { text: string; sources: ChunkRef[] };

/** Ghép hai chunk, bỏ phần chồng lấn (overlap) đã lặp lại ở đầu chunk sau. */
export function joinOverlapping(a: string, b: string, maxOverlap = 400): string {
  const limit = Math.min(maxOverlap, a.length, b.length);
  for (let n = limit; n >= 20; n--) {
    if (a.endsWith(b.slice(0, n))) return a + b.slice(n);
  }
  return `${a}\n${b}`;
}

function isAdjacent(prev: SourceChunk, next: SourceChunk): boolean {
  return prev.documentId === next.documentId && (next.page === prev.page ? next.ordinal === prev.ordinal + 1 : next.page === prev.page + 1 && next.ordinal === 0);
}

/**
 * @param chunks đã sắp theo tài liệu, trang, thứ tự
 * @param count số câu cần sinh
 * @param minChars cửa sổ được nối thêm chunk kế tiếp cho tới khi đủ độ dài này
 * @param maxChars không vượt quá độ dài này (chunk đầu luôn được giữ nguyên)
 */
export function selectContextWindows(chunks: SourceChunk[], count: number, minChars = 1200, maxChars = 3000): ContextWindow[] {
  const usable = chunks.filter((chunk) => chunk.text.trim().length > 0);
  if (!usable.length || count <= 0) return [];
  const windows: ContextWindow[] = [];
  for (let slot = 0; slot < count; slot++) {
    // Điểm bắt đầu trải đều: giữa của đoạn thứ slot khi chia tài liệu thành count đoạn bằng nhau.
    const start = Math.min(usable.length - 1, Math.floor(((slot + 0.5) * usable.length) / count));
    const first = usable[start];
    let text = first.text.trim();
    const sources: ChunkRef[] = [ref(first)];
    for (let i = start + 1; i < usable.length && text.length < minChars; i++) {
      if (!isAdjacent(usable[i - 1], usable[i])) break;
      const joined = joinOverlapping(text, usable[i].text.trim());
      if (joined.length > maxChars) break;
      text = joined;
      sources.push(ref(usable[i]));
    }
    windows.push({ text, sources });
  }
  return windows;
}

function ref(chunk: SourceChunk): ChunkRef {
  return { chunkId: chunk.id, documentId: chunk.documentId, sourceName: chunk.sourceName, page: chunk.page, ordinal: chunk.ordinal };
}
