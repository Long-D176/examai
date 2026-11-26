import { BadRequestException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { attemptDeadlineAt, latestStartAt, validateExamSchedule } from './exam-schedule';

const opensAt = new Date('2026-09-19T01:00:00.000Z');

describe('exam schedules', () => {
  it('uses the shared closing time as the synchronous deadline', () => {
    const schedule = {
      mode: 'SYNCHRONOUS' as const,
      opensAt,
      closesAt: new Date('2026-09-19T02:00:00.000Z'),
      durationSeconds: 3_600,
    };
    validateExamSchedule(schedule);
    expect(attemptDeadlineAt(schedule, new Date('2026-09-19T01:15:00.000Z'))).toEqual(
      schedule.closesAt,
    );
  });

  it('gives each asynchronous attempt its full individual duration', () => {
    const schedule = {
      mode: 'ASYNCHRONOUS' as const,
      opensAt,
      closesAt: new Date('2026-09-21T01:00:00.000Z'),
      durationSeconds: 3_600,
    };
    validateExamSchedule(schedule);
    expect(latestStartAt(schedule)).toEqual(new Date('2026-09-21T00:00:00.000Z'));
    expect(attemptDeadlineAt(schedule, new Date('2026-09-20T08:30:00.000Z'))).toEqual(
      new Date('2026-09-20T09:30:00.000Z'),
    );
  });

  it('rejects an asynchronous window shorter than the attempt duration', () => {
    expect(() =>
      validateExamSchedule({
        mode: 'ASYNCHRONOUS',
        opensAt,
        closesAt: new Date('2026-09-19T01:30:00.000Z'),
        durationSeconds: 3_600,
      }),
    ).toThrow(BadRequestException);
  });

  it('rejects an asynchronous window with no real choice of start time', () => {
    expect(() =>
      validateExamSchedule({
        mode: 'ASYNCHRONOUS',
        opensAt,
        closesAt: new Date('2026-09-19T02:00:00.000Z'),
        durationSeconds: 3_600,
      }),
    ).toThrow(BadRequestException);
  });

  it('rejects a synchronous window that differs from its duration', () => {
    expect(() =>
      validateExamSchedule({
        mode: 'SYNCHRONOUS',
        opensAt,
        closesAt: new Date('2026-09-19T02:30:00.000Z'),
        durationSeconds: 3_600,
      }),
    ).toThrow(BadRequestException);
  });

  it('rejects multiple attempts for a synchronous exam', () => {
    expect(() =>
      validateExamSchedule({
        mode: 'SYNCHRONOUS',
        opensAt,
        closesAt: new Date('2026-09-19T02:00:00.000Z'),
        durationSeconds: 3_600,
        maxAttempts: 2,
      }),
    ).toThrow(BadRequestException);
  });
});
