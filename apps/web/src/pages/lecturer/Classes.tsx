import { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Plus, Search, Users } from 'lucide-react';
import { NavLink } from 'react-router-dom';
import { api } from '../../api';
import type { ClassRoom, ErrorProp, Semester, Subject } from '../../types';
import { Empty, Notice, PageIntro, Rows, TableSkeleton } from '../../ui';
import { useLatest } from '../../hooks';

export function Classes({ setError }: ErrorProp) {
  const [subjects, setSubjects] = useState<Subject[]>([]);
  const [semesters, setSemesters] = useState<Semester[]>([]);
  const [search, setSearch] = useState('');
  const [subjectFilter, setSubjectFilter] = useState('ALL');
  const [semesterFilter, setSemesterFilter] = useState('ALL');
  const [page, setPage] = useState(1);
  const [pagination, setPagination] = useState({ page: 1, limit: 10, total: 0, pageCount: 1 });
  const [selected, setSelected] = useState('');
  const [members, setMembers] = useState<{ id: string; displayName: string; email: string; studentProfile?: { studentCode?: string | null }; enrollmentStatus: string }[]>([]);
  const [memberSearch, setMemberSearch] = useState('');
  const [memberPage, setMemberPage] = useState(1);
  const [memberPagination, setMemberPagination] = useState({ page: 1, limit: 25, total: 0, pageCount: 1 });
  const [notice, setNotice] = useState('');
  const [items, setItems] = useState<ClassRoom[]>([]);
  const requestSequence = useRef(0);
  const [membersLoading, setMembersLoading] = useState(false);
  const listSequence = useRef(0);
  async function refresh() {
    const sequence = ++listSequence.current;
    const [c, s] = await Promise.all([
      api<{ items: ClassRoom[]; pagination?: typeof pagination }>(`/classes?includeEnrollmentHistory=true&page=${page}&limit=10&search=${encodeURIComponent(search)}${subjectFilter === 'ALL' ? '' : `&subjectId=${subjectFilter}`}${semesterFilter === 'ALL' ? '' : `&semesterId=${semesterFilter}`}`),
      api<{ items: Subject[] }>('/subjects'),
    ]);
    if (sequence !== listSequence.current) return;
    setItems(c.items);
    setSelected((current) => c.items.some((section) => section.id === current) ? current : c.items[0]?.id ?? '');
    if (c.pagination) setPagination(c.pagination);
    setSubjects(s.items);
  }
  async function loadMembers(id: string) {
    const sequence = ++requestSequence.current;
    setSelected(id);
    setMembers([]);
    setMembersLoading(true);
    try {
      const d = await api<{ items: typeof members; pagination?: typeof memberPagination }>(`/classes/${id}/members?page=${memberPage}&limit=25&search=${encodeURIComponent(memberSearch)}`);
      if (sequence === requestSequence.current) {
        setMembers(d.items);
        if (d.pagination) setMemberPagination(d.pagination);
      }
    } catch (e) {
      if (sequence === requestSequence.current) setError((e as Error).message);
    } finally {
      if (sequence === requestSequence.current) setMembersLoading(false);
    }
  }
  const refreshRef = useLatest(refresh);
  const loadMembersRef = useLatest(loadMembers);
  useEffect(() => {
    refreshRef.current().catch((e) => setError(e.message));
    api<{ items: Semester[] }>('/semesters').then((data) => setSemesters(data.items)).catch((e) => setError(e.message));
  }, [page, search, subjectFilter, semesterFilter, refreshRef, setError]);
  useEffect(() => {
    if (selected) loadMembersRef.current(selected);
  }, [selected, memberPage, memberSearch, loadMembersRef]);
  return (
    <>
      <PageIntro title="Lớp của tôi" description="Các lớp học phần bạn được phân công giảng dạy và đăng ký học của từng lớp (chỉ đọc)." />
      <div className="filterbar"><div className="searchbox"><Search size={18} aria-hidden="true"/><input aria-label="Tìm lớp học phần" type="search" value={search} onChange={(event) => { setSearch(event.target.value); setPage(1); }} placeholder="Tìm theo mã hoặc tên lớp"/></div><select aria-label="Lọc lớp theo môn" value={subjectFilter} onChange={(event) => { setSubjectFilter(event.target.value); setPage(1); }}><option value="ALL">Tất cả môn</option>{subjects.map((subject) => <option key={subject.id} value={subject.id}>{subject.name}</option>)}</select><select aria-label="Lọc lớp theo học kỳ" value={semesterFilter} onChange={(event) => { setSemesterFilter(event.target.value); setPage(1); }}><option value="ALL">Tất cả học kỳ</option>{semesters.map((semester) => <option key={semester.id} value={semester.id}>{semester.name}</option>)}</select></div>
      {notice && (
        <Notice tone="success" onClose={() => setNotice('')}>
          {notice}
        </Notice>
      )}
      {items.length ? <div className="class-master-detail">
        <section className="panel class-master"><header><div><h2>Lớp được phân công</h2><p>{pagination.total} lớp học phần</p></div></header><div className="class-entry-list">{items.map((c) => <article className={`class-card class-entry${selected === c.id ? ' selected' : ''}`} key={c.id}>
          <button className="class-entry-select" aria-current={selected === c.id ? 'true' : undefined} onClick={() => { setSelected(c.id); setMemberSearch(''); setMemberPage(1); }}><strong>{c.name}</strong><span>{c.subject.name}</span><small>{c._count.members} lượt đăng ký</small></button>
          <NavLink aria-label={`Tạo kỳ thi cho lớp ${c.code}`} className="class-entry-create" to={`/lecturer/exams?create=1&subjectId=${c.subjectId ?? ''}&semesterId=${c.semesterId ?? ''}&sectionId=${c.id}`}><Plus size={15}/>Tạo kỳ thi</NavLink>
        </article>)}</div>{pagination.pageCount > 1 && <div className="admin-pagination"><span>{pagination.total} lớp · trang {page}/{pagination.pageCount}</span><div><button className="icon-button" aria-label="Trang lớp trước" disabled={page <= 1} onClick={() => setPage((value) => value - 1)}><ChevronLeft size={16}/></button><button className="icon-button" aria-label="Trang lớp sau" disabled={page >= pagination.pageCount} onClick={() => setPage((value) => value + 1)}><ChevronRight size={16}/></button></div></div>}</section>
        {(() => { const selectedSection = items.find((section) => section.id === selected); return <section className="panel class-detail-panel">{selectedSection ? <>
          <div className="class-detail-head"><div><span className="class-monogram">{(selectedSection.code ?? selectedSection.name).slice(0, 2)}</span><div><h2>{selectedSection.name}</h2><p>{selectedSection.subject.name}{selectedSection.lecturer?.displayName ? ` · ${selectedSection.lecturer.displayName}` : ''}</p><small>{selectedSection.semester?.name ?? selectedSection.term}</small></div></div><NavLink className="button primary" to={`/lecturer/exams?create=1&subjectId=${selectedSection.subjectId ?? ''}&semesterId=${selectedSection.semesterId ?? ''}&sectionId=${selectedSection.id}`}><Plus size={17}/>Tạo kỳ thi cho lớp</NavLink></div>
          <div className="class-enrollments-heading"><div><h3>Đăng ký học</h3><p>{selectedSection._count.members} lượt đăng ký · có thể gồm sinh viên đã rút</p></div><div className="searchbox"><Search size={17}/><input aria-label="Tìm sinh viên đăng ký" type="search" value={memberSearch} onChange={(event) => { setMemberSearch(event.target.value); setMemberPage(1); }} placeholder="Tìm mã SV, tên hoặc email"/></div></div>
          {membersLoading ? <TableSkeleton /> : members.length ? <Rows headings={['Mã SV', 'Họ và tên', 'Email', 'Trạng thái']} rows={members.map((member) => [member.studentProfile?.studentCode ?? '—', member.displayName, member.email, member.enrollmentStatus === 'ENROLLED' ? 'Đang học' : member.enrollmentStatus === 'WITHDRAWN' ? 'Đã rút' : member.enrollmentStatus])} /> : <Empty icon={Users} title={memberSearch ? 'Không tìm thấy đăng ký phù hợp' : 'Chưa có đăng ký học'} text={memberSearch ? 'Thử mã sinh viên, tên hoặc email khác.' : 'Lớp học phần hiện chưa có sinh viên đăng ký.'} />}
          <div className="class-enrollment-footer"><span>{memberPagination.total} lượt đăng ký · trang {memberPage}/{memberPagination.pageCount}</span><div><button className="icon-button" aria-label="Trang đăng ký trước" disabled={memberPage <= 1} onClick={() => setMemberPage((value) => value - 1)}><ChevronLeft size={16}/></button><button className="icon-button" aria-label="Trang đăng ký sau" disabled={memberPage >= memberPagination.pageCount} onClick={() => setMemberPage((value) => value + 1)}><ChevronRight size={16}/></button></div><Notice tone="info">Liên hệ kỹ thuật viên để cập nhật đăng ký học.</Notice></div>
        </> : <Empty icon={Users} title="Chọn lớp học phần" text="Chọn lớp trong danh sách để xem đăng ký và kỳ thi."/>}</section>; })()}
      </div> : (
        <Empty
          icon={Users}
          title="Chưa có lớp được phân công"
          text="Hiện bạn chưa được phân công lớp học phần. Vui lòng liên hệ kỹ thuật viên để được phân công."
        />
      )}
    </>
  );
}
