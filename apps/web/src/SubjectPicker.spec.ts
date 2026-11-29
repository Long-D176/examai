import { describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { filterSubjects, fold, selectOnEnter, SubjectPicker } from './SubjectPicker';
const subjects = [{ id: 'a', code: 'CS101', name: 'Cơ sở dữ liệu' }, { id: 'b', code: 'DB201', name: 'Đồ thị' }];
describe('SubjectPicker', () => {
  it('folds accents, punctuation and đ consistently', () => {
    expect(fold(' ĐỒ THỊ, Cơ sở! ')).toBe('do thi co so');
    expect(filterSubjects(subjects, 'CO SO')).toEqual([subjects[0]]);
    expect(filterSubjects(subjects, 'db201')).toEqual([subjects[1]]);
    expect(filterSubjects(subjects, 'không có')).toEqual([]);
  });
  it('prevents Enter submitting the parent form and selects only a single result', () => {
    const event = { key: 'Enter', preventDefault: vi.fn() }, select = vi.fn();
    selectOnEnter(event, subjects, select);
    expect(event.preventDefault).toHaveBeenCalledOnce(); expect(select).not.toHaveBeenCalled();
    selectOnEnter(event, [subjects[0]], select); expect(select).toHaveBeenCalledWith('a');
    select.mockClear(); selectOnEnter(event, [], select); expect(select).not.toHaveBeenCalled();
  });
  it('submits each selected ID once and keeps locked assignments out of the payload', () => {
    const html = renderToStaticMarkup(createElement(SubjectPicker, { subjects, value: ['a', 'b', 'b'], locked: [subjects[0]], onChange: vi.fn(), name: 'subjectIds', label: 'Môn phụ trách' }));
    expect(html.match(/type="hidden"/g)).toHaveLength(1);
    expect(html).toContain('name="subjectIds" value="b"');
    expect(html).toContain('aria-label="Bỏ môn DB201"');
    expect(html).not.toContain('aria-label="Bỏ môn CS101"');
    expect(html).toContain('đã có');
  });
  it('shows loading and empty states with readable names', () => {
    const props = { subjects: [], value: [], onChange: vi.fn(), label: 'Môn phụ trách' };
    const loading = renderToStaticMarkup(createElement(SubjectPicker, { ...props, loading: true }));
    expect(loading).toContain('aria-label="Đang tải môn học"');
    expect(loading).toContain('<span></span><span></span><span></span>');
    const empty = renderToStaticMarkup(createElement(SubjectPicker, props));
    expect(empty).toContain('Chưa có môn học nào.');
    expect(empty).toContain('href="/admin/subjects"');
  });
});
