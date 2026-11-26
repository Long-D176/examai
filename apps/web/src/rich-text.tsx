import DOMPurify from 'dompurify';
/** Cùng danh sách thẻ với API (apps/api/src/shared/rich-text.ts). API là nơi lọc chính; lọc lại ở đây để phòng thủ nhiều lớp. */
const RICH_TAGS = ['p', 'br', 'strong', 'em', 'u', 's', 'sub', 'sup', 'code', 'pre', 'ul', 'ol', 'li', 'blockquote'];

export function sanitizeRich(html: string) {
  return DOMPurify.sanitize(html, { ALLOWED_TAGS: RICH_TAGS, ALLOWED_ATTR: [] });
}

/** Hiển thị nội dung câu hỏi: có HTML thì dùng bản rich text, không thì chữ thuần giữ xuống dòng. */
export function RichContent({ html, text, className = '' }: { html?: string | null; text: string; className?: string }) {
  if (html) return <div className={`rich-content ${className}`} dangerouslySetInnerHTML={{ __html: sanitizeRich(html) }} />;
  return <div className={`rich-content plain ${className}`}>{text}</div>;
}

