import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { BarChart3 } from 'lucide-react';
import { api } from '../../api';
import { getExamDisplayStatus } from '../../exam-status';
import { formatDate, formatDuration, scheduleModeLabel } from '../../format';
import { exportExamCsv } from '../../report-csv';
import type { ClassRoom, ErrorProp, Exam, User } from '../../types';
import { Badge, CollapsibleSection, DashboardSkeleton, Empty, PageIntro } from '../../ui';
import { ExamReportDetail } from './ExamReportDetail';

export function LecturerReports({ user, setError }: ErrorProp & { user: User }) {
  const [query, setQuery] = useSearchParams();
  const [sections, setSections] = useState<ClassRoom[]>([]);
  const [exams, setExams] = useState<Exam[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [search, setSearch] = useState('');
  const [exporting, setExporting] = useState('');
  const exportLock = useRef(false);
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);
  useEffect(() => {
    let active = true;
    Promise.all([api<{ items: ClassRoom[] }>('/course-sections'), api<{ items: Exam[] }>('/exams')])
      .then(([s, e]) => { if (active) { setSections(s.items); setExams(e.items); } })
      .catch((e) => { if (active) { setFailed(true); setError(e.message); } })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [setError]);
  const sectionId = query.get('sectionId');
  const examId = query.get('examId');
  const section = sections.find((s) => s.id === sectionId);
  const sectionExams = exams.filter((e) => e.status !== 'DRAFT' && e.scopes?.some((s) => s.sectionId === sectionId));
  const selected = sectionExams.find((e) => e.id === examId && ['PUBLISHED', 'PAUSED', 'CLOSED'].includes(getExamDisplayStatus(e, now)));
  function navigate(sectionId?: string, examId?: string) {
    setQuery((current) => {
      const next = new URLSearchParams(current);
      for (const key of ['sectionId', 'examId', 'page']) next.delete(key);
      if (sectionId) next.set('sectionId', sectionId);
      if (examId) next.set('examId', examId);
      return next;
    });
  }
  async function download(exam: Exam) {
    if (exportLock.current || !section) return;
    exportLock.current = true; setExporting(exam.id);
    try { await exportExamCsv(exam, section.code ?? section.name); }
    catch (e) { setError((e as Error).message); }
    finally { exportLock.current = false; setExporting(''); }
  }
  function csvButton(exam: Exam) {
    return <div className="report-export"><button className="button secondary" disabled={Boolean(exporting)} onClick={() => void download(exam)}>{exporting === exam.id ? 'Đang xuất...' : 'Xuất CSV'}</button><small>File gồm toàn bộ bài làm của kỳ thi.</small></div>;
  }
  if (loading) return <DashboardSkeleton />;
  if (failed) return <Empty icon={BarChart3} title="Chưa tải được báo cáo" text="Vui lòng tải lại trang để thử lại." />;
  if (!section) {
    const filtered = sections.filter((s) => `${s.subject.name} ${s.code ?? ''}`.toLocaleLowerCase('vi').includes(search.toLocaleLowerCase('vi')));
    const groups = [...new Map(filtered.map((s) => [s.semester?.id ?? s.term, s.semester])).entries()].sort((a, b) => (b[1]?.startsAt ?? `${b[1]?.academicYear ?? ''} ${b[1]?.code ?? b[0]}`).localeCompare(a[1]?.startsAt ?? `${a[1]?.academicYear ?? ''} ${a[1]?.code ?? a[0]}`, 'vi', { numeric: true }));
    return <>
      <PageIntro title="Báo cáo kỳ thi của tôi" description="Chọn lớp học phần bạn phụ trách để xem các kỳ thi." />
      {sectionId && <p role="status">Lớp học phần không có trong danh sách bạn phụ trách.</p>}
      <label className="field report-search"><span>Tìm môn học / mã lớp</span><input type="search" value={search} onChange={(e) => setSearch(e.target.value)} /></label>
      {!sections.length ? <Empty icon={BarChart3} title="Bạn chưa được phân công lớp học phần nào." text="Các lớp được phân công sẽ xuất hiện tại đây." /> : !filtered.length ? <p className="muted">Không tìm thấy lớp phù hợp.</p> : groups.map(([id, semester]) => <section className="report-semester" key={id}>
        <h2>{semester?.name ?? id}</h2>
        <div className="report-section-grid">{filtered.filter((s) => (s.semester?.id ?? s.term) === id).map((s) => <button type="button" className="report-section-card" key={s.id} onClick={() => navigate(s.id)}>
          <strong>{s.subject.name}</strong><span>{s.code} · {s.name}</span><small>{s.semester?.name ?? s.term}</small><span>{s._count.members} sinh viên · {exams.filter((e) => e.status !== 'DRAFT' && e.scopes?.some((scope) => scope.sectionId === s.id)).length} kỳ thi</span>
        </button>)}</div>
      </section>)}
    </>;
  }
  if (selected) return <>
    <button className="button ghost" onClick={() => navigate(section.id)}>‹ Danh sách kỳ thi</button>
    <PageIntro title={selected.title} description={`${section.subject.name} · ${section.code ?? section.name}`} action={getExamDisplayStatus(selected, now) === 'CLOSED' ? csvButton(selected) : undefined} />
    <ExamReportDetail key={selected.id} exam={selected} user={user} setError={setError} onExamUpdated={(updated) => setExams((items) => items.map((e) => e.id === updated.id ? { ...e, ...updated } : e))} />
  </>;
  const groups = [
    { id: 'active', title: 'Đang diễn ra', statuses: ['PUBLISHED', 'PAUSED'] },
    { id: 'scheduled', title: 'Sắp diễn ra', statuses: ['SCHEDULED'] },
    { id: 'closed', title: 'Đã diễn ra', statuses: ['CLOSED'] },
  ];
  const hasActive = sectionExams.some((e) => ['PUBLISHED', 'PAUSED'].includes(getExamDisplayStatus(e, now)));
  return <>
    <button className="button ghost" onClick={() => navigate()}>‹ Chọn lớp khác</button>
    <PageIntro title={`${section.subject.name} · ${section.code ?? section.name}`} description="Chọn kỳ thi để theo dõi hoặc xem kết quả." />
    {examId && <p role="status">Kỳ thi chưa có báo cáo hoặc không thuộc lớp đã chọn.</p>}
    {groups.map((group) => {
      const items = sectionExams.filter((e) => group.statuses.includes(getExamDisplayStatus(e, now))).sort((a, b) => group.id === 'closed' ? Date.parse(b.closesAt) - Date.parse(a.closesAt) : Date.parse(a.opensAt) - Date.parse(b.opensAt));
      return <CollapsibleSection key={`${section.id}-${group.id}`} title={group.title} summary={`${items.length} kỳ thi`} defaultOpen={hasActive ? group.id === 'active' : group.id === 'closed'}>
        {!items.length ? <p className="muted">Không có kỳ thi nào.</p> : items.map((exam) => <article className="report-exam-row" key={exam.id}>
          <div><h3>{exam.title}</h3><p>{formatDate(exam.opensAt)} – {formatDate(exam.closesAt)}</p><p>{scheduleModeLabel(exam.mode)} · {formatDuration(exam.durationSeconds ?? 0)}</p><p>{exam._count?.candidates ?? 0} thí sinh · {exam._count?.attempts ?? 0} bài đã nộp</p><Badge value={getExamDisplayStatus(exam, now)} /> {exam.resultsPublishedAt && <span className="status-badge success">Đã công bố kết quả</span>}</div>
          <div className="report-exam-actions">{group.id === 'scheduled' ? <Link className="button secondary" to={`/lecturer/exams/${exam.id}`}>Xem kỳ thi</Link> : <button className="button primary" onClick={() => navigate(section.id, exam.id)}>{group.id === 'closed' ? 'Xem kết quả' : 'Theo dõi'}</button>}{group.id === 'closed' && csvButton(exam)}</div>
        </article>)}
      </CollapsibleSection>;
    })}
  </>;
}
