import { describe, expect, it } from 'vitest';
import { changedFilters } from './FilterBar';

describe('changedFilters', () => {
  it('chỉ trả bộ lọc vừa đổi, không mang giá trị cũ của bộ lọc khác', () => {
    const snapshot = { search: 'D06', role: '', status: '' };
    // Sự kiện thứ hai dựng từ snapshot cũ (role chưa kịp cập nhật): không được ghi đè role về rỗng.
    expect(changedFilters({ ...snapshot, status: 'ACTIVE' }, snapshot)).toEqual({ status: 'ACTIVE' });
  });

  it('nhận cả việc xóa một bộ lọc về rỗng', () => {
    const snapshot = { search: 'abc', role: 'STUDENT' };
    expect(changedFilters({ ...snapshot, role: '' }, snapshot)).toEqual({ role: '' });
  });

  it('không có thay đổi thì không ghi gì', () => {
    const snapshot = { search: 'abc', role: 'STUDENT' };
    expect(changedFilters({ ...snapshot }, snapshot)).toEqual({});
  });
});
