// Chỉ phục vụ hiển thị: không sửa nội dung câu hỏi đã lưu.

const LABELS = ['A', 'B', 'C', 'D'] as const;
const normalize = (value: string) => value.normalize('NFC').toLocaleLowerCase('vi').replace(/[\s.;,:]+/gu, ' ').trim();
const labelAt = (label: string) => new RegExp(`(?:^|\\s)${label}\\s*[.:)]\\s*`, 'u');

export type StemParts = {
  /** Phần thân câu trước nhãn "A." đầu tiên. */
  stem: string;
  /** Các phương án bị chép vào thân câu (A–D theo thứ tự xuất hiện), rỗng nếu không phát hiện. */
  embeddedOptions: { label: string; text: string }[];
};

/**
 * Tách các phương án A/B/C(/D) bị chép nối vào cuối thân câu. Chỉ tách khi các nhãn xuất hiện đúng
 * thứ tự A → B → C (cùng điều kiện với cảnh báo OPTIONS_IN_STEM phía API) và phần thân còn lại không rỗng.
 */
export function splitEmbeddedOptions(content: string, options?: { content: string }[]): StemParts {
  const text = content.trim();
  const positions: { label: string; start: number; end: number }[] = [];
  let cursor = 0;
  for (const label of LABELS) {
    const match = labelAt(label).exec(text.slice(cursor));
    if (!match) break;
    const start = cursor + match.index + (match[0].startsWith(label) ? 0 : 1);
    positions.push({ label, start, end: cursor + match.index + match[0].length });
    cursor = cursor + match.index + match[0].length;
  }
  if (positions.length < 3) return { stem: text, embeddedOptions: [] };
  const stem = text.slice(0, positions[0].start).trim();
  if (!stem) return { stem: text, embeddedOptions: [] };
  const embeddedOptions = positions.map((position, index) => ({
    label: position.label,
    text: text.slice(position.end, positions[index + 1]?.start ?? text.length).trim(),
  }));
  // Khi biết phương án thật, chỉ tách nếu mỗi đoạn bị chép trùng với một phương án; nếu không (ví dụ thân câu
  // liệt kê mệnh đề A/B/C rồi mới đặt câu hỏi) thì giữ nguyên để không làm mất nội dung đề.
  if (options) {
    const actual = options.map((option) => normalize(option.content)).filter(Boolean);
    // Cho phép phần đuôi thừa (ví dụ lời giải bị dính sau phương án D) — chính phần đó cũng phải được ẩn khỏi đề.
    const matches = (segment: string) => actual.some((option) => segment === option || segment.startsWith(`${option} `));
    if (!embeddedOptions.every((option) => matches(normalize(option.text)))) return { stem: text, embeddedOptions: [] };
  }
  return { stem, embeddedOptions };
}
