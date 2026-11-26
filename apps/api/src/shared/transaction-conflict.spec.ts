import { HttpStatus } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { describe, expect, it, vi } from 'vitest';
import { ApiExceptionFilter } from './api-exception.filter';
import { isTransactionConflict, retryOnTransactionConflict } from './transaction-conflict';

const prismaError = (code: string, meta?: Record<string, unknown>) =>
  new Prisma.PrismaClientKnownRequestError('db error', { code, clientVersion: 'test', meta });
const serialization = () => prismaError('P2010', { code: '40001', message: 'could not serialize access due to concurrent update' });

function statusOf(error: unknown) {
  let status = 0;
  const response = { locals: {}, status(code: number) { status = code; return this; }, json() { return this; } };
  new ApiExceptionFilter().catch(error, { switchToHttp: () => ({ getResponse: () => response, getRequest: () => ({ path: '/x' }) }) } as never);
  return status;
}

describe('transaction conflicts', () => {
  it('recognises serialization failures from raw queries and transactions', () => {
    expect(isTransactionConflict(serialization())).toBe(true);
    expect(isTransactionConflict(prismaError('P2010', { code: '40P01' }))).toBe(true);
    expect(isTransactionConflict(prismaError('P2034'))).toBe(true);
    expect(isTransactionConflict(prismaError('P2010', { code: '42601' }))).toBe(false);
    expect(isTransactionConflict(new Error('boom'))).toBe(false);
  });

  it('maps a raw-query serialization failure to 409 instead of 500', () => {
    expect(statusOf(serialization())).toBe(HttpStatus.CONFLICT);
    expect(statusOf(prismaError('P2010', { code: '42601' }))).toBe(HttpStatus.INTERNAL_SERVER_ERROR);
  });

  it('retries conflicts but not other errors', async () => {
    const flaky = vi.fn().mockRejectedValueOnce(serialization()).mockResolvedValue('ok');
    await expect(retryOnTransactionConflict(flaky)).resolves.toBe('ok');
    expect(flaky).toHaveBeenCalledTimes(2);
    const broken = vi.fn().mockRejectedValue(new Error('boom'));
    await expect(retryOnTransactionConflict(broken)).rejects.toThrow('boom');
    expect(broken).toHaveBeenCalledTimes(1);
    const busy = vi.fn().mockRejectedValue(serialization());
    const failure = await retryOnTransactionConflict(busy, 3).catch((error: unknown) => error);
    expect(isTransactionConflict(failure)).toBe(true);
    expect(busy).toHaveBeenCalledTimes(3);
  });
});
