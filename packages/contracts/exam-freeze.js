/** Shared by API and worker; comparisons must use the clock read after locking. */
function isFrozen(exam) { return exam.frozenAt != null; }
function isExpired(deadline, exam, now) { return !isFrozen(exam) && deadline.getTime() <= now.getTime(); }
function openExamWhere(now) { return { OR: [{ frozenAt: { not: null } }, { closesAt: { gt: now } }] }; }
function overdueAttemptWhere(now) { return { status: 'IN_PROGRESS', deadlineAt: { lte: now }, exam: { frozenAt: null } }; }
module.exports = { isFrozen, isExpired, openExamWhere, overdueAttemptWhere };
