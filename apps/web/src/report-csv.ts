import { api } from './api';
import { downloadCsv, toCsv } from './csv';
import { formatDate, formatDuration, statusLabel } from './format';
import type { Exam, ReportAttempt } from './types';

export function reportFilename(code: string, title: string, date = new Date()) {
  const slug = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-|-$/g, '').toLowerCase();
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit' }).format(date).replace(/-/g, '');
  return `ket-qua_${slug(code)}_${slug(title)}_${day}.csv`;
}

export async function exportExamCsv(exam: Exam, code: string) {
  const attempts: ReportAttempt[] = [];
  let page = 1;
  let pageCount = 1;
  do {
    const data = await api<{ items: ReportAttempt[]; pagination: { pageCount: number } }>(`/exams/${exam.id}/attempts?page=${page}&limit=100`);
    attempts.push(...data.items);
    pageCount = data.pagination.pageCount;
    page++;
  } while (page <= pageCount);
  downloadCsv(reportFilename(code, exam.title), toCsv(
    ['STT', 'Họ tên', 'Email', 'Trạng thái', 'Điểm', 'Thời gian làm bài (giây)', 'Thời gian làm bài', 'Bắt đầu', 'Nộp bài'],
    attempts.map((a, i) => [i + 1, a.student.displayName, a.student.email, statusLabel(a.status), a.score === null ? '' : Number(a.score).toFixed(2), a.totalTimeSeconds ?? 0, formatDuration(a.totalTimeSeconds ?? 0), a.startedAt ? formatDate(a.startedAt) : '', a.submittedAt ? formatDate(a.submittedAt) : '']),
  ));
}
