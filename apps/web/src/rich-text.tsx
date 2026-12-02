import DOMPurify from 'dompurify';
/** Cùng danh sách thẻ với API (apps/api/src/shared/rich-text.ts). API là nơi lọc chính; lọc lại ở đây để phòng thủ nhiều lớp. */
export const RICH_TAGS = ['p', 'br', 'strong', 'em', 'u', 's', 'sub', 'sup', 'code', 'pre', 'ul', 'ol', 'li', 'blockquote'];

export function sanitizeRich(html: string) {
  return DOMPurify.sanitize(html, { ALLOWED_TAGS: RICH_TAGS, ALLOWED_ATTR: [] });
}

/** Câu chỉ có chữ thuần: dựng HTML đoạn văn để nạp vào trình soạn thảo. */
export function textToHtml(text?: string | null) {
  if (!text) return '';
  const escape = (value: string) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return text.split(/\n/).map((line) => `<p>${escape(line)}</p>`).join('');
}

/** Hiển thị nội dung câu hỏi: có HTML thì dùng bản rich text, không thì chữ thuần giữ xuống dòng. */
export function RichContent({ html, text, className = '' }: { html?: string | null; text: string; className?: string }) {
  if (html) return <div className={`rich-content ${className}`} dangerouslySetInnerHTML={{ __html: sanitizeRich(html) }} />;
  return <div className={`rich-content plain ${className}`}>{text}</div>;
}

