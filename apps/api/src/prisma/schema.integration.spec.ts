import { PrismaClient } from '@prisma/client';
import { afterAll, describe, expect, it } from 'vitest';

const prisma = new PrismaClient();

describe('database schema', () => {
  afterAll(() => prisma.$disconnect());

  it('stores time spent for every attempt question', async () => {
    const columns = await prisma.$queryRaw<
      { column_name: string; column_default: string | null }[]
    >`
      SELECT column_name, column_default
      FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name = 'AttemptQuestion'
        AND column_name = 'timeSpentSeconds'
    `;

    expect(columns).toEqual([
      expect.objectContaining({ column_name: 'timeSpentSeconds', column_default: '0' }),
    ]);
  });

  it('stores an explicit exam mode with a synchronous default', async () => {
    const columns = await prisma.$queryRaw<
      { column_name: string; column_default: string | null; udt_name: string }[]
    >`
      SELECT column_name, column_default, udt_name
      FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name = 'Exam'
        AND column_name = 'mode'
    `;

    expect(columns).toEqual([
      expect.objectContaining({
        column_name: 'mode',
        column_default: '\'SYNCHRONOUS\'::"ExamMode"',
        udt_name: 'ExamMode',
      }),
    ]);
  });

  it('stores configured attempt limits and attempt order', async () => {
    const columns = await prisma.$queryRaw<
      { table_name: string; column_name: string; column_default: string | null }[]
    >`
      SELECT table_name, column_name, column_default
      FROM information_schema.columns
      WHERE table_schema = 'public'
        AND (
          (table_name = 'Exam' AND column_name = 'maxAttempts')
          OR (table_name = 'Attempt' AND column_name = 'attemptNumber')
        )
      ORDER BY table_name, column_name
    `;

    expect(columns).toEqual([
      expect.objectContaining({
        table_name: 'Attempt',
        column_name: 'attemptNumber',
        column_default: '1',
      }),
      expect.objectContaining({
        table_name: 'Exam',
        column_name: 'maxAttempts',
        column_default: '1',
      }),
    ]);
  });

  it('separates exam type, schedule, semester and frozen candidates', async () => {
    const examColumns = await prisma.$queryRaw<{ column_name: string; is_nullable: string }[]>`
      SELECT column_name, is_nullable FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'Exam'
        AND column_name IN ('type', 'mode', 'semesterId') ORDER BY column_name
    `;
    expect(examColumns.map((item) => item.column_name)).toEqual(['mode', 'semesterId', 'type']);
    const tables = await prisma.$queryRaw<{ table_name: string }[]>`
      SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'
        AND table_name IN ('AdministrativeClass', 'StudentProfile', 'Semester', 'ExamCandidate', 'CandidateEnrollmentSource')
      ORDER BY table_name
    `;
    expect(tables.map((item) => item.table_name)).toEqual(['CandidateEnrollmentSource', 'ExamCandidate', 'Semester', 'StudentProfile']); // AdministrativeClass đã gỡ (202611280001)
  });
});
