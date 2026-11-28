import type { AiJob } from '../../types';

export function shortDocumentWarning(result: { warnings?: string[]; suggestedCount?: number }, count: number) {
  return result.warnings?.includes('DOCUMENT_TOO_SHORT_FOR_COUNT')
    ? `Tài liệu ngắn, khó sinh đủ ${count} câu khác nhau; nên chọn khoảng ${result.suggestedCount ?? 0} câu`
    : '';
}
export function aiProgressText(job: AiJob) {
  return job.status === 'RUNNING' && job.stats?.progress
    ? `Đã xong ${job.stats.progress.done}/${job.stats.progress.total} câu` : '';
}
export function aiDuplicateWarning(job: AiJob) {
  return (job.stats?.failures?.duplicate_in_job ?? 0) > 0 && (job.stats?.missing ?? 0) > 0
    ? 'Không sinh đủ câu khác nhau từ tài liệu này' : '';
}
