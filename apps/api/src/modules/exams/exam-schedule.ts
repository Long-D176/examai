import { BadRequestException } from '@nestjs/common';
import { ExamMode } from '@prisma/client';

export type ExamSchedule = {
  mode: ExamMode;
  opensAt: Date;
  closesAt: Date;
  durationSeconds: number;
  maxAttempts?: number;
};

export function validateExamSchedule(schedule: ExamSchedule) {
  const { mode, opensAt, closesAt, durationSeconds, maxAttempts } = schedule;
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
