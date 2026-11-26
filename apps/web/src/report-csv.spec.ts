import { beforeEach, expect, it, vi } from 'vitest';
import { api } from './api';
import { downloadCsv } from './csv';
import { exportExamCsv, reportFilename } from './report-csv';
import type { Exam } from './types';

vi.mock('./api', () => ({ api: vi.fn() }));
vi.mock('./csv', async (original) => ({ ...await original<typeof import('./csv')>(), downloadCsv: vi.fn() }));
beforeEach(() => vi.clearAllMocks());
it('exports all pages in order and formats empty scores and dates', async () => {
  vi.mocked(api).mockResolvedValueOnce({ items: [{ student: { displayName: '=An', email: 'a@test' }, status: 'SUBMITTED', score: 7.5, totalTimeSeconds: 61, startedAt: '2026-11-17T00:00:00Z', submittedAt: '2026-11-17T00:01:01Z' }], pagination: { pageCount: 2 } })
    .mockResolvedValueOnce({ items: [{ student: { displayName: 'B', email: 'b@test' }, status: 'IN_PROGRESS', score: null }], pagination: { pageCount: 2 } });
  await exportExamCsv({ id: 'exam', title: 'Đề số 1' } as Exam, 'Lớp 1');
  expect(vi.mocked(api).mock.calls.map(([url]) => url)).toEqual(['/exams/exam/attempts?page=1&limit=100', '/exams/exam/attempts?page=2&limit=100']);
  const content = vi.mocked(downloadCsv).mock.calls[0][1];
  expect(content).toContain('"\'=An","a@test","Đã nộp","7.50","61","1 phút 1 giây"');
  expect(content).toContain('"2","B","b@test","Đang làm","","0","0 giây","",""');
});
it('does not download a partial export after a page fails', async () => {
  vi.mocked(api).mockResolvedValueOnce({ items: [], pagination: { pageCount: 2 } }).mockRejectedValueOnce(new Error('offline'));
  await expect(exportExamCsv({ id: 'exam', title: 'Đề' } as Exam, 'L1')).rejects.toThrow('offline');
  expect(downloadCsv).not.toHaveBeenCalled();
});
it('sanitizes filenames and uses the Vietnam calendar date', () => {
  expect(reportFilename('LỚP/01', 'Đề: tiếng Việt!', new Date('2026-11-17T18:00:00Z'))).toBe('ket-qua_lop-01_de-tieng-viet_20261118.csv');
});
