import { Parser } from 'htmlparser2';
import { RICH_TAGS } from './rich-text';

const tags = new Set([...RICH_TAGS, 'b', 'i', 'strike', 'del', 'div']);
const discarded = new Set(['script', 'style', 'template', 'svg', 'math']);
const escapeHtml = (value: string) => value.replace(/&/g, '&amp;')
  .replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Lọc trước khi ProseMirror đọc HTML. Chromium báo lỗi CSP ngay cả khi phân tích HTML thô trong DOM rời. */
export function sanitizeRichClipboard(html: string) {
  const parts: string[] = [];
  let discardDepth = 0;
  const parser = new Parser({
    onopentag(name, attributes) {
      if (discarded.has(name)) discardDepth++;
      if (discardDepth || !tags.has(name)) return;
      const slice = attributes['data-pm-slice'];
      parts.push(slice ? `<${name} data-pm-slice="${escapeHtml(slice)}">` : `<${name}>`);
    },
    ontext(value) {
      if (!discardDepth) parts.push(escapeHtml(value));
    },
    onclosetag(name) {
      if (discarded.has(name)) discardDepth--;
      else if (!discardDepth && name !== 'br' && tags.has(name)) parts.push(`</${name}>`);
    },
  });
  parser.end(html);
  return parts.join('');
}
