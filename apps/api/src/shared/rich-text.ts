import sanitizeHtml from 'sanitize-html';

/**
 * Rich text cho câu hỏi: chỉ nhận định dạng chữ, danh sách và code. Không thuộc tính, không link, không ảnh,
 * không style — nội dung này hiển thị cho thí sinh trong phòng thi nên lọc ở API là ranh giới tin cậy.
 */
const RICH_TAGS = ['p', 'br', 'strong', 'em', 'u', 's', 'sub', 'sup', 'code', 'pre', 'ul', 'ol', 'li', 'blockquote'];

const RICH_OPTIONS: sanitizeHtml.IOptions = {
  allowedTags: RICH_TAGS,
  allowedAttributes: {},
  // Chuẩn hoá thẻ tương đương do trình soạn thảo/clipboard sinh ra.
  transformTags: { b: 'strong', i: 'em', strike: 's', del: 's', div: 'p', h1: 'p', h2: 'p', h3: 'p', h4: 'p' },
  disallowedTagsMode: 'discard',
};

export function sanitizeRichHtml(html: string) {
  return sanitizeHtml(html, RICH_OPTIONS)
    .replace(/<p>\s*<\/p>/g, '')
    .trim();
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", apos: "'", nbsp: ' ' };

/** Bản chữ thuần của HTML đã lọc: giữ xuống dòng giữa đoạn/mục để tìm kiếm, so trùng, AI và báo cáo đọc được. */
export function richHtmlToText(html: string) {
  const withBreaks = html
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|li|pre|blockquote)>/gi, '\n');
  const stripped = sanitizeHtml(withBreaks, { allowedTags: [], allowedAttributes: {} });
  return stripped
    .replace(/&(amp|lt|gt|quot|#39|apos|nbsp);/g, (_, name: string) => ENTITIES[name])
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** HTML chỉ gồm đoạn văn thuần (không định dạng) thì không cần lưu — bản chữ thuần hiển thị y hệt. */
export function hasRichFormatting(html: string) {
  return /<(strong|em|u|s|sub|sup|code|pre|ul|ol|blockquote)\b/.test(html);
}

/**
 * Chuẩn hoá một trường rich text: trả về HTML đã lọc (hoặc null nếu không có định dạng) và bản chữ thuần tương ứng.
 * Không có HTML thì giữ nguyên chữ thuần client gửi.
 */
export function normalizeRichField(text: string | undefined, html: string | undefined | null) {
  if (!html) return { text: text?.trim() ?? '', html: null as string | null };
  const clean = sanitizeRichHtml(html);
  const plain = richHtmlToText(clean);
  return { text: plain, html: hasRichFormatting(clean) ? clean : null };
}
