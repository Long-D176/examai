import { randomInt } from 'node:crypto';

export function drawAttemptQuestions<T extends { difficultySnapshot: string }>(
  pool: T[], count: number | null | undefined, draw: (exclusiveMax: number) => number = randomInt,
): T[] {
  if (count == null || count === pool.length) return pool;
  const groups = new Map<string, T[]>();
  for (const question of pool) {
    const group = groups.get(question.difficultySnapshot) ?? [];
    group.push(question);
    groups.set(question.difficultySnapshot, group);
  }
  // Phân bổ phần lẻ bằng một mốc ngẫu nhiên. Tử số nguyên giữ tổng hạn ngạch chính xác.
  let carry = draw(pool.length);
  const picked = new Set<T>();
  for (const group of groups.values()) {
    const target = count * group.length + carry;
    const quota = Math.floor(target / pool.length);
    carry = target % pool.length;
    for (let index = 0; index < quota; index++) {
      const swap = index + draw(group.length - index);
      [group[index], group[swap]] = [group[swap], group[index]];
      picked.add(group[index]);
    }
  }
  return pool.filter((question) => picked.has(question));
}
