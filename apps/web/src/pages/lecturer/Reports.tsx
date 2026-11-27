import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { BarChart3 } from 'lucide-react';
import { api } from '../../api';
import { useUrlFilters } from '../../FilterBar';
import type { ErrorProp, Exam, User } from '../../types';
import { DashboardSkeleton, Empty, PageIntro } from '../../ui';
import { ExamReportDetail } from './ExamReportDetail';
import { ReportExamHeader } from './ReportExamHeader';
import { ReportFilters } from './ReportFilters';
import { ReportsOverview } from './ReportsOverview';
import { matchesReport, reportDefaults } from './report-filters';

export function Reports({ user, setError }: ErrorProp & { user: User }) {
  const admin = user.role === 'TECHNICIAN';
  const [availableExams, setAvailableExams] = useState<Exam[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const { filters, update, active, clear, query, setQuery } = useUrlFilters(reportDefaults);
  const selected = query.get('examId');
  const effectiveFilters = admin ? filters : {
    ...reportDefaults, search: filters.search, status: filters.status,
  };
  const exams = availableExams.filter((exam) => matchesReport(exam, effectiveFilters));
  const current = availableExams.find((exam) => exam.id === selected);
  const title = admin ? 'Báo cáo toàn hệ thống' : 'Báo cáo kỳ thi của tôi';
  function href(id?: string) {
    const next = new URLSearchParams(query);
    next.delete('page');
    if (id) next.set('examId', id); else next.delete('examId');
    return `?${next}`;
  }
  useEffect(() => {
    let live = true;
    setLoading(true); setFailed(false);
    api<{ items: Exam[] }>(admin ? '/admin/reports/exams' : '/exams')
      .then(({ items }) => {
        if (live) setAvailableExams(admin ? items : items.filter((exam) => exam.creatorId === user.id));
      })
      .catch((error) => { if (live) { setFailed(true); setError(error.message); } })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [admin, user.id, setError]);
  if (loading) return <DashboardSkeleton />;
  if (failed) return <Empty icon={BarChart3} title="Chưa tải được báo cáo" text="Vui lòng tải lại trang để thử lại." />;
  return <div className="reports-page">
    {selected ? <>
      <Link className="reports-back" to={href()} aria-disabled={publishing}
        onClick={(event) => { if (publishing) event.preventDefault(); }}>← {title}</Link>
      {current ? <>
        <ReportExamHeader key={`header-${current.id}`} exam={current} exams={exams} admin={admin}
          disabled={publishing} select={(id) => setQuery(href(id).slice(1))} setError={setError} />
        <ExamReportDetail key={`detail-${current.id}`} exam={current} user={user} setError={setError}
          onPublishingChange={setPublishing}
          onExamUpdated={(updated) => setAvailableExams((items) => items.map((item) =>
            item.id === updated.id ? { ...item, ...updated } : item))} />
      </> : <Empty icon={BarChart3} title="Không tìm thấy kỳ thi trong phạm vi báo cáo"
        text="Kỳ thi không còn tồn tại hoặc bạn không có quyền xem. Quay lại danh sách báo cáo để chọn kỳ thi khác." />}
    </> : <>
      <PageIntro title={title} description="Danh sách kỳ thi và số liệu tổng hợp của các kỳ thi khớp bộ lọc." />
      <ReportFilters exams={availableExams} filters={effectiveFilters} update={update}
        active={active} clear={clear} admin={admin} count={exams.length} />
      <ReportsOverview exams={exams} admin={admin} href={href} />
    </>}
  </div>;
}
