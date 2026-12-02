import { useEffect, useState } from 'react';
import { BookOpen } from 'lucide-react';
import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import { getStudentExamState, studentExamStateLabel } from '../../exam-status';
import { api } from '../../api';
import type { Exam } from '../../types';
import { Empty, Notice, PageIntro, PageLoading } from '../../ui';
import { filtersForSubject } from './SubjectFilter';
import { SubjectCombobox } from '../../SubjectCombobox';

export type MySection = { status: string; section: { id: string; code: string; name: string; subject: { id: string; name: string; code?: string }; semester: { id: string; name: string }; lecturer: { displayName: string } } };

export const enrollmentLabel = (status: string) => status === 'ENROLLED' ? 'Đang học' : status === 'WITHDRAWN' ? 'Đã rút' : status === 'COMPLETED' ? 'Đã hoàn thành' : status;

export function MyCourseSections() {
  const navigate = useNavigate();
  const location = useLocation();
  const params = new URLSearchParams(location.search);
  const [items, setItems] = useState<MySection[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [draft, setDraft] = useState({ semester: params.get('semester') ?? '', subject: params.get('subject') ?? '', status: params.get('status') ?? 'ENROLLED' });
  const [mobileDetail, setMobileDetail] = useState(false);
  useEffect(() => { const next = new URLSearchParams(location.search); setDraft({ semester: next.get('semester') ?? '', subject: next.get('subject') ?? '', status: next.get('status') ?? 'ENROLLED' }); }, [location.search]);
  const [exams, setExams] = useState<Exam[]>([]);
  const [examsLoading, setExamsLoading] = useState(false);
  const [examsError, setExamsError] = useState('');
  const [examRetry, setExamRetry] = useState(0);
  function refresh() { setLoading(true); setError(''); api<{ items: MySection[] }>('/my/course-sections').then((data) => setItems(data.items)).catch((cause) => setError(cause.message)).finally(() => setLoading(false)); }
  useEffect(() => { refresh(); }, []);
  const semesters = [...new Map(items.map((item) => [item.section.semester.id, item.section.semester])).values()];
  const subjects = [...new Map(items.map((item) => [item.section.subject.id, item.section.subject])).values()];
  // Đường dẫn cũ có thể giữ môn / học kỳ không còn trong đăng ký: bỏ qua, coi như "Tất cả".
  const known = (list: { id: string }[], id: string | null) => (list.some((entry) => entry.id === id) ? id : null);
  const semesterFilter = known(semesters, params.get('semester'));
  const subjectFilter = known(subjects, params.get('subject'));
  const filtered = items.filter((item) => (!semesterFilter || item.section.semester.id === semesterFilter) && (!subjectFilter || item.section.subject.id === subjectFilter) && (params.get('status') ?? 'ENROLLED') === (item.status === 'ENROLLED' ? 'ENROLLED' : item.status));
  const selected = filtered.find((item) => item.section.id === params.get('selected')) ?? filtered[0];
  const selectedSectionId = selected?.section.id;
  useEffect(() => {
    if (!selectedSectionId) { setExams([]); return; }
    let current = true;
    setExamsLoading(true); setExamsError(''); setExams([]);
    api<{ items: typeof exams }>(`/my/course-sections/${selectedSectionId}/exams`).then((data) => { if (current) setExams(data.items); }).catch((cause) => { if (current) setExamsError(cause.message); }).finally(() => { if (current) setExamsLoading(false); });
    return () => { current = false; };
  }, [selectedSectionId, examRetry]);
  function update(values: { semester: string; subject: string; status: string }, selectedId?: string) {
    const next = new URLSearchParams();
    if (values.semester) next.set('semester', values.semester);
    if (values.subject) next.set('subject', values.subject);
    if (values.status !== 'ENROLLED') next.set('status', values.status);
    if (selectedId) next.set('selected', selectedId);
    navigate(`/student/classes${next.size ? `?${next}` : ''}`);
  }
  // Bộ lọc áp dụng ngay khi đổi lựa chọn (không cần nút "Áp dụng").
  function applyFilter(patch: Partial<typeof draft>) {
    const values = { ...draft, ...patch };
    setDraft(values);
    update(values);
    setMobileDetail(false);
  }
  return <>
    <PageIntro title="Lớp học phần của tôi" description="Xem lớp đang đăng ký và thông tin giảng dạy" />
    <div className="panel my-section-filters" role="group" aria-label="Lọc lớp học phần">
      <label>Học kỳ<select value={draft.semester} onChange={(event) => applyFilter({ semester: event.target.value })}><option value="">Tất cả học kỳ</option>{semesters.map((semester) => <option key={semester.id} value={semester.id}>{semester.name}</option>)}</select></label>
      <SubjectCombobox allLabel="Tất cả" subjects={subjects} value={draft.subject} onChange={(subject) => applyFilter(filtersForSubject(items, draft, subject))} />
      <label>Trạng thái<select value={draft.status} onChange={(event) => applyFilter({ status: event.target.value })}><option value="ENROLLED">Đang học</option><option value="COMPLETED">Đã hoàn thành</option><option value="WITHDRAWN">Đã rút</option></select></label>
    </div>
    {loading ? <PageLoading compact /> : error ? <Notice tone="error">Không tải được lớp học phần: {error} <button className="button secondary small" onClick={refresh}>Thử lại</button></Notice> : !items.length ? <Empty icon={BookOpen} title="Chưa có lớp học phần" text="Bạn chưa có lớp học phần. Liên hệ kỹ thuật viên để kiểm tra đăng ký học." /> : !filtered.length ? <Notice tone="info">Không có lớp học phần phù hợp. <button className="button secondary small" onClick={() => { const defaults = { semester: '', subject: '', status: 'ENROLLED' }; setDraft(defaults); update(defaults); }}>Xóa lọc</button></Notice> : <div className={`my-section-layout${mobileDetail ? ' showing-detail' : ''}`}>
      <section className="panel my-section-list" aria-label="Danh sách lớp học phần">{filtered.map((item) => <button type="button" key={item.section.id} className={`my-section-item${selected?.section.id === item.section.id ? ' selected' : ''}`} onClick={() => { update({ semester: params.get('semester') ?? '', subject: params.get('subject') ?? '', status: params.get('status') ?? 'ENROLLED' }, item.section.id); setMobileDetail(true); }}><span><strong>{item.section.code}</strong><small>{item.section.subject.name}</small></span><span className="my-section-status">{enrollmentLabel(item.status)}</span></button>)}</section>
      {selected && <section className="panel my-section-detail"><button className="button secondary my-section-back" onClick={() => setMobileDetail(false)}>← Quay lại danh sách</button><h2>{selected.section.code} <span className="my-section-status">{enrollmentLabel(selected.status)}</span></h2><dl className="profile-facts"><dt>Môn học</dt><dd>{selected.section.subject.name}</dd><dt>Giảng viên</dt><dd>{selected.section.lecturer?.displayName ?? 'Chưa cập nhật'}</dd><dt>Học kỳ</dt><dd>{selected.section.semester.name}</dd></dl><div className="my-section-exams"><h3>Kỳ thi được phép xem</h3>{examsLoading ? <p>Đang tải kỳ thi...</p> : examsError ? <Notice tone="error">Không tải được kỳ thi: {examsError} <button className="button secondary small" onClick={() => setExamRetry((value) => value + 1)}>Thử lại</button></Notice> : exams.length ? <div className="my-section-exam-table"><table><thead><tr><th>Tên kỳ thi</th><th>Loại kỳ thi</th><th>Trạng thái</th><th>Hành động</th></tr></thead><tbody>{exams.map((exam) => { const state = getStudentExamState(exam); const attempt = exam.attempts?.find((item) => item.status === 'IN_PROGRESS') ?? exam.attempts?.[0]; return <tr key={exam.id}><td>{exam.title}</td><td>{exam.type === 'CENTRALIZED' ? 'Tập trung' : 'Theo lớp học phần'}</td><td>{studentExamStateLabel(state)}</td><td><NavLink to={attempt && ['IN_PROGRESS', 'SUBMITTED', 'RESULT_AVAILABLE'].includes(state) ? `/student/attempts/${attempt.id}` : `/student/exams/${exam.id}`}>{state === 'RESULT_AVAILABLE' ? 'Xem kết quả' : state === 'SUBMITTED' ? 'Xem bài làm' : state === 'IN_PROGRESS' ? 'Tiếp tục làm bài' : 'Xem thông tin'}</NavLink></td></tr>; })}</tbody></table></div> : <p>Chưa có kỳ thi được phép xem cho lớp này.</p>}<NavLink className="button secondary" to="/student/exams">Xem tất cả kỳ thi của tôi</NavLink></div></section>}
    </div>}
    <Notice tone="info">Liên hệ kỹ thuật viên nếu thông tin đăng ký học chưa chính xác.</Notice>
  </>;
}
