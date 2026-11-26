import { getDocumentProxy } from 'unpdf';

/** Giữ vị trí trang và khoảng cách cột; tắt eval, giới hạn ảnh dù chỉ trích chữ. */
export async function pdfPages(buffer, cells = false) {
  const document = await getDocumentProxy(new Uint8Array(buffer), { isEvalSupported: false, maxImageSize: 16777216 });
  try {
    const pages = [];
    for (let page = 1; page <= document.numPages; page++) {
      const content = await (await document.getPage(page)).getTextContent();
      let lastY, lastEnd, text = '';
      for (const item of content.items) {
        if (!('str' in item)) continue;
        const [size, x, y] = [Math.abs(item.transform[0]) || 10, item.transform[4], item.transform[5]];
        // PDF.js mới sinh thêm item khoảng trắng phủ khoảng cách giữa hai cột.
        if (cells && /^\s+$/.test(item.str) && item.width > size * 1.2) {
          text += '\t'; lastY = y; lastEnd = x + item.width; continue;
        }
        if (lastY === undefined) text += item.str;
        else if (Math.abs(lastY - y) < 1) {
          const gap = lastEnd === undefined ? 0 : x - lastEnd;
          const separated = /\s$/.test(text) || /^\s/.test(item.str);
          text += cells && gap > size * 1.2 ? '\t' + item.str.trimStart() : cells && gap > size * 0.15 && !separated ? ' ' + item.str : item.str;
        } else text += '\n' + item.str;
        lastY = y; lastEnd = x + (item.width ?? 0);
      }
      pages.push({ page, text: text.normalize('NFC').trim() });
    }
    return pages;
  } finally { await document.loadingTask.destroy(); }
}
