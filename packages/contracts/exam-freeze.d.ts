type FreezeState = { frozenAt?: Date | null };
export function isFrozen(exam: FreezeState): boolean;
export function isExpired(deadline: Date, exam: FreezeState, now: Date): boolean;
export function openExamWhere(now: Date): { OR: [{ frozenAt: { not: null } }, { closesAt: { gt: Date } }] };
export function overdueAttemptWhere(now: Date): { status: 'IN_PROGRESS'; deadlineAt: { lte: Date }; exam: { frozenAt: null } };
