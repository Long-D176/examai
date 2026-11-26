import { useRef, useState } from 'react';
import type { ErrorProp, Exam } from '../../types';
import { Badge, PageIntro } from '../../ui';
import { exportExamCsv } from '../../report-csv';
import { getExamDisplayStatus } from '../../exam-status';
import { reportTypeLabels } from './report-filters';

export function ReportExamHeader({ exam, exams, select, disabled, admin, setError }: ErrorProp & {
  exam: Exam; exams: Exam[]; select: (id: string) => void; disabled: boolean; admin: boolean;
}) {
  const [search, setSearch] = useState('');
  const [exporting, setExporting] = useState(false);
  const exportLock = useRef(false);
  const matches = exams.filter((item) => item.title.toLocaleLowerCase('vi').includes(search.trim().toLocaleLowerCase('vi')));
  const options = matches.some((item) => item.id === exam.id) ? matches : [exam, ...matches];
  async function download() {
    if (exportLock.current) return;
    exportLock.current = true; setExporting(true);
    try { await exportExamCsv(exam, exam.scopes?.[0]?.section.code ?? 'ky-thi'); }
    catch (error) { setError((error as Error).message); }
    finally { exportLock.current = false; setExporting(false); }
  }
  return <header className="reports-context">
    <PageIntro title={exam.title} description={[
      exam.subject?.name, exam.semester?.name, reportTypeLabels[exam.type ?? ''], exam.creator?.displayName,
    ].filter(Boolean).join(' · ')} />
    <Badge value={exam.status ?? ''} />
    {!exams.some((item) => item.id === exam.id) && <p role="status">Kỳ thi này nằm ngoài bộ lọc hiện tại. Báo cáo vẫn được giữ nguyên.</p>}
    <div className="reports-switcher">
      <label className="reports-control"><span>Tìm kỳ thi để chuyển</span>
        <input type="search" value={search} disabled={disabled} onChange={(event) => setSearch(event.target.value)} />
      </label>
      <label className="reports-control"><span>Chọn kỳ thi</span>
        <select value={exam.id} disabled={disabled} onChange={(event) => select(event.target.value)}>
          {options.map((item) => <option key={item.id} value={item.id}>
            {item.title} · {item.subject?.name ?? '—'} · {item.semester?.name ?? '—'}
          </option>)}
        </select>
      </label>
    </div>
    {!admin && getExamDisplayStatus(exam, Date.now()) === 'CLOSED' &&
      <button type="button" className="button secondary" disabled={exporting || disabled} onClick={() => void download()}>
        {exporting ? 'Đang xuất...' : 'Xuất CSV'}
      </button>}
  </header>;
}
