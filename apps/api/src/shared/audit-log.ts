import type { Prisma } from '@prisma/client';
import { currentRequestId } from './request-id.middleware';

export function recordAudit(db: Pick<Prisma.TransactionClient, 'auditLog'>, entry: Prisma.AuditLogCreateArgs) {
  return db.auditLog.create({ ...entry, data: { ...entry.data, requestId: entry.data.requestId ?? currentRequestId() } });
}
