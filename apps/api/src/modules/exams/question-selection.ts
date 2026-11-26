import { createHash } from 'node:crypto';

export function selectRandomQuestions<T extends { id: string }>(candidates: T[], count: number, seed: string): T[] {
  return [...candidates]
    .sort((a, b) => {
      const score = (id: string) => createHash('sha256').update(`${seed}:${id}`).digest('hex');
      return score(a.id).localeCompare(score(b.id)) || a.id.localeCompare(b.id);
    })
    .slice(0, count);
}

export type FillRule = { difficulty: string; count: number; weight: number };
export type PinnedPick = { questionId: string; difficulty: string; weight: number };
export type PlannedPick = { questionId: string; weight: number; pinned: boolean };

/**
 * Đề kết hợp: câu ghim (giảng viên chọn tay) luôn được giữ với trọng số đã đặt và tính vào chỉ tiêu
 * của mức độ khó tương ứng; phần còn thiếu của từng mức được bốc ngẫu nhiên từ kho, không trùng câu ghim.
 * Câu ghim vượt chỉ tiêu hoặc thuộc mức không có trong ma trận vẫn được giữ (không bao giờ tự bỏ câu ghim).
 * Thứ tự: theo thứ tự mức trong ma trận, trong mỗi mức câu ghim trước, câu tự động sau; câu ghim ngoài ma trận ở cuối.
 */
export function planAutoFill(rules: FillRule[], pinned: PinnedPick[], pool: Record<string, { id: string }[]>, seed: string) {
  const picks: PlannedPick[] = [];
  const shortages: { difficulty: string; requested: number; available: number; pinned: number }[] = [];
  const pinnedIds = new Set(pinned.map((item) => item.questionId));
  for (const rule of rules) {
    const own = pinned.filter((item) => item.difficulty === rule.difficulty);
    picks.push(...own.map((item) => ({ questionId: item.questionId, weight: item.weight, pinned: true })));
    const need = Math.max(0, rule.count - own.length);
    const candidates = (pool[rule.difficulty] ?? []).filter((question) => !pinnedIds.has(question.id));
    if (candidates.length < need) shortages.push({ difficulty: rule.difficulty, requested: rule.count, available: candidates.length + own.length, pinned: own.length });
    else picks.push(...selectRandomQuestions(candidates, need, `${seed}:${rule.difficulty}`).map((question) => ({ questionId: question.id, weight: rule.weight, pinned: false })));
  }
  const ruled = new Set(rules.map((rule) => rule.difficulty));
  picks.push(...pinned.filter((item) => !ruled.has(item.difficulty)).map((item) => ({ questionId: item.questionId, weight: item.weight, pinned: true })));
  return { picks, shortages };
}
