import { useEffect, useState } from 'react';
import { AlertCircle, CheckCircle2, ChevronRight, ClipboardCheck, Clock3, FileQuestion, GraduationCap, Plus, Users } from 'lucide-react';
import { NavLink } from 'react-router-dom';
import { api } from '../../api';
import type { ClassRoom, ErrorProp, Exam, Semester, User } from '../../types';
import { DashboardSkeleton, Empty, ExamTable, PageIntro, Panel, Stats } from '../../ui';
import { useLatest } from '../../hooks';

export function LecturerDashboard({ setError, user }: ErrorProp & { user: User }) {
  const [data, setData] = useState({
    exams: [] as Exam[],
    questionCounts: { APPROVED: 0, PENDING: 0, DRAFT: 0 } as Record<string, number>,
    classes: [] as ClassRoom[],
  });
  const [semesters, setSemesters] = useState<Semester[]>([]);
  const [semesterFilter, setSemesterFilter] = useState('ALL');
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  function loadDashboard() {
    setLoading(true); setLoadError(false);
    Promise.all([
      api<{ items: Exam[] }>('/exams'),
      api<{ summary: { byStatus: Record<string, number> } }>('/questions?limit=1'),
      api<{ items: ClassRoom[] }>('/classes'),
      api<{ items: Semester[] }>('/semesters'),
    ])
      .then(([e, q, c, s]) => { setData({ exams: e.items, questionCounts: q.summary.byStatus, classes: c.items }); setSemesters(s.items); })
      .catch((e) => { setLoadError(true); setError(e.message); })
      .finally(() => setLoading(false));
  }
  const loadDashboardRef = useLatest(loadDashboard);
  useEffect(() => {
    loadDashboardRef.current();
  }, [loadDashboardRef]);
  if (loading) return <DashboardSkeleton />;
  if (loadError) return <Empty icon={AlertCircle} title="Không tải được tổng quan" text="Dữ liệu chưa sẵn sàng. Hãy thử tải lại." action={<button className="button secondary" onClick={loadDashboard}>Tải lại</button>} />;
  const pending = data.questionCounts.PENDING ?? 0;
  const semesterClasses = semesterFilter === 'ALL' ? data.classes : data.classes.filter((section) => section.semesterId === semesterFilter);
  const semesterExams = (semesterFilter === 'ALL' ? data.exams : data.exams.filter((exam) => exam.semesterId === semesterFilter)).slice(0, 6);
  return (
    <div className="lecturer-dashboard">
      <PageIntro
        hero
        kicker={`Xin chào, ${user.displayName}`}
        title="Tổng quan giảng dạy"
        description="Tổng hợp hoạt động giảng dạy và các công việc cần xử lý."
        action={
          <>
            <div className="dashboard-header-actions">
              {user.canReviewQuestions && <span className="review-permission"><CheckCircle2 size={16} /> Có quyền duyệt</span>}
              <NavLink className="button primary" to="/lecturer/exams?create=1"><Plus size={18} /> Tạo kỳ thi</NavLink>
            </div>
            <div className="dashboard-semester hero-semester"><label htmlFor="dashboard-semester">Học kỳ</label><select id="dashboard-semester" aria-label="Lọc tổng quan theo học kỳ" value={semesterFilter} onChange={(event) => setSemesterFilter(event.target.value)}><option value="ALL">Tất cả học kỳ</option>{semesters.map((semester) => <option key={semester.id} value={semester.id}>{semester.name}</option>)}</select></div>
          </>
        }
      />
      <Stats
        items={[
          [semesterClasses.length, 'Lớp phụ trách', Users],
          [semesterClasses.reduce((sum, section) => sum + section._count.members, 0), 'Lượt đăng ký học · tính theo học kỳ', GraduationCap],
          [pending, 'Câu chờ duyệt', Clock3],
        ]}
      />
      <div className="dashboard-grid lecturer-dashboard-grid">
        <Panel title="Kỳ thi của tôi" action={<NavLink className="button ghost small" to="/lecturer/exams">Tất cả kỳ thi <ChevronRight size={15}/></NavLink>}>
          {semesterExams.length ? <ExamTable exams={semesterExams} /> : <Empty icon={ClipboardCheck} title="Chưa có kỳ thi trong học kỳ này" text="Tạo kỳ thi từ một lớp học phần bạn phụ trách." />}
        </Panel>
        <Panel title="Việc cần xử lý">
          <div className="task-list">
            <NavLink to="/lecturer/questions?status=PENDING">
              <span>
                <FileQuestion size={19} /> Câu hỏi chờ duyệt
              </span>
              <strong>{pending}</strong>
            </NavLink>
            <NavLink to="/lecturer/exams?status=DRAFT">
              <span>
                <ClipboardCheck size={19} /> Đề thi bản nháp
              </span>
              <strong>{data.exams.filter((e) => e.status === 'DRAFT').length}</strong>
            </NavLink>
            <NavLink to="/lecturer/classes">
              <span>
                <Users size={19} /> Lớp phụ trách
              </span>
              <strong>{data.classes.length}</strong>
            </NavLink>
            <NavLink to="/lecturer/exams?create=1">
              <span><Plus size={19} /> Tạo kỳ thi</span><ChevronRight size={17}/>
            </NavLink>
          </div>
        </Panel>
      </div>
    </div>
  );
}
