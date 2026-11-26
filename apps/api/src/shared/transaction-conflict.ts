import { Prisma } from '@prisma/client';

// Mã SQLSTATE của PostgreSQL khi giao dịch Serializable bị hủy vì chạy đồng thời (40001) hoặc deadlock (40P01).
const RETRYABLE_SQLSTATES = ['40001', '40P01'];

/**
 * Lỗi do giao dịch đồng thời, có thể thử lại an toàn. Prisma báo P2034 cho truy vấn thường,
 * nhưng với `$queryRaw` (ví dụ SELECT ... FOR UPDATE) lại báo P2010 kèm SQLSTATE trong `meta.code`.
 */
export function isTransactionConflict(error: unknown): boolean {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError)) return false;
  if (error.code === 'P2034') return true;
  const sqlState = (error.meta as { code?: unknown } | undefined)?.code;
  return error.code === 'P2010' && typeof sqlState === 'string' && RETRYABLE_SQLSTATES.includes(sqlState);
}

/** Chạy lại giao dịch khi bị xung đột đồng thời; sau `attempts` lần vẫn lỗi thì ném lỗi cuối (bộ lọc trả 409). */
export async function retryOnTransactionConflict<T>(run: () => Promise<T>, attempts = 3): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await run();
    } catch (error) {
      if (attempt >= attempts || !isTransactionConflict(error)) throw error;
      await new Promise((resolve) => setTimeout(resolve, 20 * attempt + Math.floor(Math.random() * 20)));
    }
  }
}
