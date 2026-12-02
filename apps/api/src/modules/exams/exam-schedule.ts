import { BadRequestException } from '@nestjs/common';
import { ExamMode } from '@prisma/client';

export type ExamSchedule = {
  mode: ExamMode;
  opensAt: Date;
  closesAt: Date;
  durationSeconds: number;
  maxAttempts?: number;
};

export const MAX_EXAM_DURATION_SECONDS = 480 * 60;
export const EXAM_OPEN_GRACE_MS = 5 * 60_000;
type SemesterDates = { name: string; startsAt: Date; endsAt: Date };

export function validateExamCalendar(schedule: ExamSchedule, semester: SemesterDates, requireFutureStart: boolean) {
  validateExamSchedule(schedule);
  if (requireFutureStart && schedule.opensAt.getTime() < Date.now() - EXAM_OPEN_GRACE_MS)
    throw new BadRequestException('Thời gian mở kỳ thi đã qua. Hãy chọn thời gian mở mới');
  const calendarDate = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Ho_Chi_Minh', dateStyle: 'short' });
  const start = calendarDate.format(semester.startsAt);
  const end = calendarDate.format(semester.endsAt);
  if (calendarDate.format(schedule.opensAt) < start || calendarDate.format(schedule.closesAt) > end) {
    const display = (value: string) => value.split('-').reverse().join('/');
    throw new BadRequestException(`Kỳ thi phải nằm trong ${semester.name} (${display(start)} – ${display(end)})`);
  }
}

export function validateExamSchedule(schedule: ExamSchedule) {
  const { mode, opensAt, closesAt, durationSeconds, maxAttempts } = schedule;
  if (!Number.isInteger(durationSeconds) || durationSeconds < 60 || durationSeconds > MAX_EXAM_DURATION_SECONDS)
    throw new BadRequestException('Thời lượng làm bài phải từ 1 đến 480 phút');
  if (!Number.isFinite(opensAt.getTime()) || !Number.isFinite(closesAt.getTime()))
    throw new BadRequestException('Thời gian mở và đóng kỳ thi phải hợp lệ');
  if (opensAt >= closesAt) throw new BadRequestException('Thời gian đóng phải sau thời gian mở');

  const windowSeconds = Math.floor((closesAt.getTime() - opensAt.getTime()) / 1000);
  if (mode === ExamMode.SYNCHRONOUS && windowSeconds !== durationSeconds) {
    throw new BadRequestException(
      'Lịch thi đồng bộ phải có thời lượng bằng khoảng thời gian từ lúc mở đến lúc đóng',
    );
  }
  if (mode === ExamMode.SYNCHRONOUS && maxAttempts !== undefined && maxAttempts !== 1) {
    throw new BadRequestException('Lịch thi đồng bộ chỉ cho phép một lượt làm bài');
  }
  if (mode === ExamMode.ASYNCHRONOUS && windowSeconds <= durationSeconds) {
    throw new BadRequestException('Cửa sổ làm bài bất đồng bộ phải dài hơn thời lượng bài thi');
  }
}

export function latestStartAt(schedule: ExamSchedule) {
  if (schedule.mode === ExamMode.SYNCHRONOUS) return schedule.closesAt;
  return new Date(schedule.closesAt.getTime() - schedule.durationSeconds * 1000);
}

export function attemptDeadlineAt(schedule: ExamSchedule, startedAt: Date) {
  if (schedule.mode === ExamMode.SYNCHRONOUS) return schedule.closesAt;
  return new Date(startedAt.getTime() + schedule.durationSeconds * 1000);
}
