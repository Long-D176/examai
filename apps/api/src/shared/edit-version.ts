export function nextUpdatedAt(previous: Date) {
  // Prisma lưu timestamp đến mili giây. Hai lần ghi trong cùng một mili giây vẫn phải có token khác nhau.
  return new Date(Math.max(Date.now(), previous.getTime() + 1));
}
