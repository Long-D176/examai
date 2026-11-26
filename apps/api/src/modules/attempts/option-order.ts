/**
 * Xáo phương án nhưng giữ nguyên chỗ các phương án `fixedPosition` (vd. "Tất cả các đáp án trên" luôn ở vị trí D).
 * Các phương án còn lại được xáo và lấp vào những vị trí trống, theo thứ tự vị trí gốc.
 */
export function shuffleKeepingFixed<T extends { position: number; fixedPosition?: boolean | null }>(
  options: readonly T[],
  shuffle: (items: T[]) => T[],
): T[] {
  const ordered = [...options].sort((a, b) => a.position - b.position);
  const movable = shuffle(ordered.filter((option) => !option.fixedPosition));
  let next = 0;
  return ordered.map((option) => (option.fixedPosition ? option : movable[next++]));
}
