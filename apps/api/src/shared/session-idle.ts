import type { PrismaService } from '../prisma/prisma.service';

/** Phiên không có request nào quá chừng này phút thì hết hiệu lực. Trùng với `apps/web/src/idle-logout.ts`. */
export const SESSION_IDLE_MINUTES = { APP: 30, OWNER: 15 } as const;
/** Chỉ ghi lại mốc tối đa một lần mỗi phút để không thêm một lệnh UPDATE vào mọi request. */
const TOUCH_EVERY_MS = 60_000;

/** Phiên còn dùng được phải có `lastSeenAt` mới hơn mốc này. */
export function idleCutoff(audience: keyof typeof SESSION_IDLE_MINUTES) {
  return new Date(Date.now() - SESSION_IDLE_MINUTES[audience] * 60_000);
}

export async function touchSession(prisma: PrismaService, session: { id: string; lastSeenAt?: Date }) {
  if (!session.lastSeenAt || Date.now() - session.lastSeenAt.getTime() < TOUCH_EVERY_MS) return;
  await prisma.session.updateMany({ where: { id: session.id }, data: { lastSeenAt: new Date() } });
}
