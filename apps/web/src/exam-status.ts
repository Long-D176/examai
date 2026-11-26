export type ExamTiming = {
  status?: string;
  admissionPaused?: boolean;
  frozenAt?: string | null;
  opensAt: string;
  closesAt: string;
  mode?: 'SYNCHRONOUS' | 'ASYNCHRONOUS';
  durationSeconds?: number;
};

/**
 * Returns the status a user should see for an exam.
 * PUBLISHED is a persisted workflow status; its visible availability still
 * depends on the configured opening and closing timestamps.
 */
export function getExamDisplayStatus(exam: ExamTiming, now = Date.now()) {
  const persistedStatus = exam.status?.toUpperCase() ?? 'PUBLISHED';
  if (persistedStatus !== 'PUBLISHED') return persistedStatus;

  if (exam.frozenAt) return 'FROZEN';
  const opensAt = new Date(exam.opensAt).getTime();
  const closesAt = new Date(exam.closesAt).getTime();
  if (!Number.isFinite(opensAt) || !Number.isFinite(closesAt)) return persistedStatus;
  if (now < opensAt) return 'SCHEDULED';
  if (now >= closesAt) return 'CLOSED';
  if (exam.admissionPaused) return 'PAUSED';
  return 'PUBLISHED';
}

/** Returns whether a student without an attempt may start now. */
export function getExamStartStatus(exam: ExamTiming, now = Date.now()) {
  const displayStatus = getExamDisplayStatus(exam, now);
  if (displayStatus !== 'PUBLISHED') return displayStatus;
  if (exam.mode !== 'ASYNCHRONOUS' || !exam.durationSeconds) return displayStatus;

  const latestStart = new Date(exam.closesAt).getTime() - exam.durationSeconds * 1000;
  return now >= latestStart ? 'CLOSED' : displayStatus;
}

export type StudentExamState = 'SCHEDULED' | 'AVAILABLE' | 'IN_PROGRESS' | 'SUBMITTED' | 'RESULT_AVAILABLE' | 'CLOSED_UNTAKEN' | 'NOT_ELIGIBLE' | 'PAUSED' | 'FROZEN';

export function getStudentExamState(exam: ExamTiming & { candidates?: { status: string }[]; attempts?: { status: string }[]; resultsPublishedAt?: string | null }, now = Date.now()): StudentExamState {
  const attempts = exam.attempts ?? [];
  if (attempts.some((attempt) => attempt.status === 'IN_PROGRESS')) return 'IN_PROGRESS';
  if (attempts.length) return exam.resultsPublishedAt ? 'RESULT_AVAILABLE' : 'SUBMITTED';
  if (exam.candidates && !exam.candidates.some((candidate) => candidate.status === 'ELIGIBLE')) return 'NOT_ELIGIBLE';
  const availability = getExamStartStatus(exam, now);
  if (availability === 'SCHEDULED') return 'SCHEDULED';
  if (availability === 'FROZEN') return 'FROZEN';
  if (availability === 'PAUSED') return 'PAUSED';
  if (availability === 'PUBLISHED') return 'AVAILABLE';
  return 'CLOSED_UNTAKEN';
}

export function studentExamStateLabel(state: StudentExamState) {
  return ({ FROZEN: 'Đang tạm dừng · chưa thể bắt đầu', SCHEDULED: 'Chưa mở', AVAILABLE: 'Có thể bắt đầu', IN_PROGRESS: 'Đang làm', SUBMITTED: 'Đã nộp · Chờ kết quả', RESULT_AVAILABLE: 'Đã có kết quả', CLOSED_UNTAKEN: 'Đã đóng · Chưa làm', NOT_ELIGIBLE: 'Không có quyền dự thi', PAUSED: 'Tạm dừng cho vào thi' } as const)[state];
}
