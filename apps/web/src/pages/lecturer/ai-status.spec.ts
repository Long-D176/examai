import { expect, it, vi } from 'vitest';
import { aiDuplicateWarning, aiProgressText, shortDocumentWarning } from './ai-status';
import type { AiJob } from '../../types';
import { aiJobErrorText } from './AiQuestions';
vi.mock('../../api', () => ({ api: vi.fn() }));

it('quota ngày hiển thị số giờ làm tròn lên và không đoán khi thiếu thời gian', () => {
  expect(aiJobErrorText('PROVIDER_QUOTA_EXHAUSTED', 49945)).toBe('Đã hết hạn mức AI miễn phí trong ngày. Có thể thử lại sau khoảng 14 giờ.');
  expect(aiJobErrorText('PROVIDER_QUOTA_EXHAUSTED')).toBe('Đã hết hạn mức AI miễn phí trong ngày.');
});

const job: AiJob = { id: 'job', status: 'RUNNING', provider: 'fake', candidates: [], stats: { progress: { done: 2, failed: 1, total: 5 } } };
it('hiển thị tiến độ tiếng Việt chỉ khi đang chạy', () => {
  expect(aiProgressText(job)).toBe('Đã xong 2/5 câu');
  expect(aiProgressText({ ...job, status: 'SUCCEEDED' })).toBe('');
  expect(aiProgressText({ ...job, stats: null })).toBe('');
});
it('cảnh báo ngắn khi API trả mã, không cảnh báo khi đủ chunk', () => {
  expect(shortDocumentWarning({ warnings: ['DOCUMENT_TOO_SHORT_FOR_COUNT'], suggestedCount: 3 }, 5)).toBe('Tài liệu ngắn, khó sinh đủ 5 câu khác nhau; nên chọn khoảng 3 câu');
  expect(shortDocumentWarning({ warnings: [] }, 5)).toBe('');
});
it('chỉ báo thiếu do trùng khi còn slot trống', () => {
  expect(aiDuplicateWarning({ ...job, stats: { missing: 1, failures: { duplicate_in_job: 2 } } })).toBe('Không sinh đủ câu khác nhau từ tài liệu này');
  expect(aiDuplicateWarning({ ...job, stats: { missing: 0, failures: { duplicate_in_job: 2 } } })).toBe('');
  expect(aiDuplicateWarning(job)).toBe('');
});
