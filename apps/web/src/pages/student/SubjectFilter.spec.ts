import { describe, expect, it } from 'vitest';
import { filtersForSubject } from './SubjectFilter';

const enrollment = (subject: string, semester: string, status: string) => ({ status, section: { subject: { id: subject }, semester: { id: semester } } });
const items = [
  enrollment('dsa', 'hk1', 'ENROLLED'),
  enrollment('db', 'hk0', 'COMPLETED'),
  enrollment('net', 'hk0', 'WITHDRAWN'),
  enrollment('net', 'hk1', 'ENROLLED'),
];

describe('filtersForSubject', () => {
  it('keeps the other filters when they already show the subject', () => {
    expect(filtersForSubject(items, { semester: 'hk1', subject: '', status: 'ENROLLED' }, 'dsa')).toEqual({ semester: 'hk1', subject: 'dsa', status: 'ENROLLED' });
  });
  it('switches the status and keeps the semester when only the status hides the subject', () => {
    expect(filtersForSubject(items, { semester: 'hk1', subject: '', status: 'COMPLETED' }, 'dsa')).toEqual({ semester: 'hk1', subject: 'dsa', status: 'ENROLLED' });
  });
  it('clears a semester the subject was never taken in', () => {
    expect(filtersForSubject(items, { semester: 'hk1', subject: '', status: 'ENROLLED' }, 'db')).toEqual({ semester: '', subject: 'db', status: 'COMPLETED' });
    expect(filtersForSubject(items, { semester: 'hk0', subject: '', status: 'ENROLLED' }, 'dsa')).toEqual({ semester: '', subject: 'dsa', status: 'ENROLLED' });
  });
  it('prefers the current enrollment when neither status matches', () => {
    expect(filtersForSubject(items, { semester: '', subject: '', status: 'COMPLETED' }, 'net')).toEqual({ semester: '', subject: 'net', status: 'ENROLLED' });
  });
  it('only clears the subject when choosing all subjects', () => {
    expect(filtersForSubject(items, { semester: 'hk0', subject: 'db', status: 'COMPLETED' }, '')).toEqual({ semester: 'hk0', subject: '', status: 'COMPLETED' });
  });
});
