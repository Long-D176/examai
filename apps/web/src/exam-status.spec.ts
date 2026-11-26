import { describe, expect, it } from 'vitest';
import { getExamDisplayStatus, getExamStartStatus, getStudentExamState } from './exam-status';

const exam = {
  status: 'PUBLISHED',
  opensAt: '2026-09-19T01:00:00.000Z',
  closesAt: '2026-09-19T02:55:00.000Z',
};

describe('getExamDisplayStatus', () => {
  it('keeps a frozen exam open beyond its old close and allows returning to an active attempt', () => {
    const frozen = { ...exam, frozenAt: exam.opensAt };
    const now = Date.parse('2026-09-20T00:00:00Z');
    expect(getExamDisplayStatus(frozen, now)).toBe('FROZEN');
    expect(getExamStartStatus(frozen, now)).toBe('FROZEN');
    expect(getStudentExamState(frozen, now)).toBe('FROZEN');
    expect(getStudentExamState({ ...frozen, attempts: [{ status: 'IN_PROGRESS' }] }, now)).toBe('IN_PROGRESS');
  });
  it('blocks new starts while paused and after a permanent early close', () => {
    const now = Date.parse('2026-09-19T01:30:00Z');
    expect(getExamStartStatus({ ...exam, admissionPaused: true }, now)).toBe('PAUSED');
    expect(getExamStartStatus({ ...exam, status: 'CLOSED' }, now)).toBe('CLOSED');
  });
  it('shows a published exam as scheduled before it opens', () => {
    expect(getExamDisplayStatus(exam, Date.parse('2026-09-19T00:59:59.000Z'))).toBe('SCHEDULED');
  });

  it('shows a published exam as open during its availability window', () => {
    expect(getExamDisplayStatus(exam, Date.parse('2026-09-19T02:54:59.000Z'))).toBe('PUBLISHED');
  });

  it('closes the exam exactly at its closing timestamp', () => {
    expect(getExamDisplayStatus(exam, Date.parse('2026-09-19T02:55:00.000Z'))).toBe('CLOSED');
  });

  it('preserves workflow statuses that are not published', () => {
    expect(getExamDisplayStatus({ ...exam, status: 'DRAFT' }, Date.parse('2026-09-20'))).toBe(
      'DRAFT',
    );
  });

  it('stops new asynchronous attempts when a full duration no longer fits', () => {
    const asynchronous = {
      ...exam,
      mode: 'ASYNCHRONOUS' as const,
      durationSeconds: 3_600,
    };
    expect(getExamStartStatus(asynchronous, Date.parse('2026-09-19T01:54:59.000Z'))).toBe(
      'PUBLISHED',
    );
    expect(getExamStartStatus(asynchronous, Date.parse('2026-09-19T01:55:00.000Z'))).toBe(
      'CLOSED',
    );
  });
});

describe('getStudentExamState', () => {
  const eligible = { ...exam, candidates: [{ status: 'ELIGIBLE' }] };
  it('distinguishes before, during and after the window', () => {
    expect(getStudentExamState(eligible, Date.parse('2026-09-19T00:59:59Z'))).toBe('SCHEDULED');
    expect(getStudentExamState(eligible, Date.parse('2026-09-19T01:30:00Z'))).toBe('AVAILABLE');
    expect(getStudentExamState(eligible, Date.parse('2026-09-19T02:55:00Z'))).toBe('CLOSED_UNTAKEN');
  });
  it('prioritizes own attempt and result publication', () => {
    const now = Date.parse('2026-09-19T03:00:00Z');
    expect(getStudentExamState({ ...eligible, attempts: [{ status: 'IN_PROGRESS' }] }, now)).toBe('IN_PROGRESS');
    expect(getStudentExamState({ ...eligible, attempts: [{ status: 'SUBMITTED' }] }, now)).toBe('SUBMITTED');
    expect(getStudentExamState({ ...eligible, attempts: [{ status: 'AUTO_SUBMITTED' }], resultsPublishedAt: '2026-09-19T03:00:00Z' }, now)).toBe('RESULT_AVAILABLE');
  });
  it('shows revoked eligibility without enabling a start', () => {
    expect(getStudentExamState({ ...exam, candidates: [{ status: 'REVOKED' }] }, Date.parse('2026-09-19T01:30:00Z'))).toBe('NOT_ELIGIBLE');
  });
});
