// Giữ đồng bộ với worker: apps/worker/src/difficulty.ts (parity test).
/** Đề xuất độ khó câu hỏi bằng model: dựng prompt, schema và parse. Dùng bởi scripts/ai-difficulty-propose.ts. */
export const DIFFICULTIES = ['EASY', 'MEDIUM', 'HARD'] as const;
export type ProposedDifficulty = (typeof DIFFICULTIES)[number];

const SYSTEM = [
  'Bạn là giảng viên phân loại độ khó câu hỏi trắc nghiệm đại học. Sinh viên KHÔNG được xem tài liệu khi làm bài.',
  'EASY: chỉ cần nhớ lại một định nghĩa, thuật ngữ hoặc sự kiện.',
  'MEDIUM: cần hiểu khái niệm để so sánh, phân biệt, giải thích nguyên nhân hoặc chọn phát biểu đúng trong các phát biểu gần giống nhau.',
  'HARD: cần suy luận nhiều bước, tính toán, hoặc áp dụng vào tình huống cụ thể (ví dụ tính bao đóng, tìm khóa, viết truy vấn).',
  'Trả lời bằng JSON: {"do_kho": "EASY" | "MEDIUM" | "HARD", "ly_do": "tối đa 15 từ"}.',
].join('\n');

export function buildDifficultyMessages(question: string, options: string[], answer: string) {
  const letters = ['A', 'B', 'C', 'D'];
  const user = [`Câu hỏi: ${question}`, ...options.map((option, i) => `${letters[i]}. ${option}`), `Đáp án: ${answer}`].join('\n');
  return [{ role: 'system' as const, content: SYSTEM }, { role: 'user' as const, content: user }];
}

export const difficultySchema = {
  type: 'object',
  additionalProperties: false,
  required: ['do_kho', 'ly_do'],
  properties: { do_kho: { type: 'string', enum: [...DIFFICULTIES] }, ly_do: { type: 'string' } },
};

/** Trả undefined khi model không trả một trong ba mức hợp lệ (không đoán thay model). */
export function parseDifficulty(content: string): { difficulty: ProposedDifficulty; reason: string } | undefined {
  try {
    const cleaned = content.replace(/<think>[\s\S]*?<\/think>/g, '').replace(/^```(?:json)?\s*|\s*```$/g, '').trim();
    const value = JSON.parse(cleaned) as { do_kho?: unknown; ly_do?: unknown };
    const difficulty = String(value.do_kho ?? '').toUpperCase() as ProposedDifficulty;
    if (!DIFFICULTIES.includes(difficulty)) return undefined;
    return { difficulty, reason: String(value.ly_do ?? '').slice(0, 200) };
  } catch {
    return undefined;
  }
}
