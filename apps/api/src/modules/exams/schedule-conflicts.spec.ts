import { describe, expect, it } from 'vitest';
import { overlappingWindow, responsibleLecturers } from './schedule-conflicts';

const date = (minutes: number) => new Date(minutes * 60_000);
const windowAt = (start: number, end: number) => ({ opensAt: date(start), closesAt: date(end) });

describe('khung giờ thi [mở, đóng)', () => {
  const filter = overlappingWindow(windowAt(10, 20));
  const matches = (start: number, end: number) => {
    const other = windowAt(start, end);
    return other.opensAt < filter.opensAt.lt && other.closesAt > filter.closesAt.gt;
  };

  it.each([[0, 10], [20, 30], [0, 9], [21, 30]])('không trùng khung %i–%i', (start, end) => {
    expect(matches(start, end)).toBe(false);
  });
  it.each([[0, 11], [19, 30], [10, 20], [11, 19], [0, 30]])('trùng khung %i–%i', (start, end) => {
    expect(matches(start, end)).toBe(true);
  });
});

describe('giảng viên phụ trách kỳ thi', () => {
  it('lấy người ra đề của kỳ thi tập trung', () => {
    expect(responsibleLecturers({ type: 'CENTRALIZED', authorId: 'author', creatorId: 'admin' }, [{ lecturerId: 'teacher' }])).toEqual(['author']);
  });
  it('lấy người tạo và giảng viên của phạm vi kỳ thi theo lớp, mỗi người một lần', () => {
    expect(responsibleLecturers({ type: 'CLASS_BASED', authorId: null, creatorId: 'teacher' }, [{ lecturerId: 'teacher' }, { lecturerId: 'other' }])).toEqual(['teacher', 'other']);
  });
});
