import { LimitedInput } from './ui';
import { FilterBar, FilterSearch, useUrlFilters } from './FilterBar';
import { FormEvent, useEffect, useRef, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { Plus, Search } from 'lucide-react';
import { api, ApiRequestError, isUnavailableResource } from './api';
import { AcademicDelete } from './AcademicDelete';

type Subject = { id: string; code: string; name: string };
type Semester = { id: string; code: string; name: string };
type Lecturer = {
  id: string;
  displayName: string;
  status: string;
  subjectAssignments?: { subject: Subject }[];
};
type Section = {
  id: string;
  updatedAt: string;
  code: string;
  name: string;
  subjectId: string;
  semesterId: string;
  lecturerId: string;
  subject: Subject;
  semester: Semester;
  lecturer: Lecturer | null;
  _count: { members: number };
};
type Student = {
  id: string;
  email: string;
  displayName: string;
  enrollmentStatus: 'ENROLLED' | 'WITHDRAWN' | 'COMPLETED';
  studentProfile?: { studentCode?: string };
};
type Filters = { search: string; subjectId: string; semesterId: string; lecturerId: string };
const listPath = (query: URLSearchParams) =>
  `/admin/course-sections${query.size ? `?${query}` : ''}`;

export function AdminCourseSectionsPage() {
  const { query, setQuery, filters: draft, update: setDraft, active, clear } = useUrlFilters<Filters>({ search: '', subjectId: '', semesterId: '', lecturerId: '' });
  const [subjects, setSubjects] = useState<Subject[]>([]);
  const [semesters, setSemesters] = useState<Semester[]>([]);
  const [lecturers, setLecturers] = useState<Lecturer[]>([]);
  const [items, setItems] = useState<Section[]>([]);
  const [total, setTotal] = useState(0);
  const [pageCount, setPageCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [catalogError, setCatalogError] = useState('');
  const [refresh, setRefresh] = useState(0);
  const [creating, setCreating] = useState(query.get('createClass') === '1');
  const [formSubject, setFormSubject] = useState(query.get('subjectId') ?? '');
  const assignedLecturers = lecturers.filter(
    (item) =>
      item.status === 'ACTIVE' &&
      item.subjectAssignments?.some((assignment) => assignment.subject.id === formSubject),
  );
  const [formSemester, setFormSemester] = useState(query.get('semesterId') ?? '');
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState('');
  const request = useRef(0);
  const page = Math.max(1, Number(query.get('page')) || 1);
  useEffect(() => {
    let active = true;
    Promise.all([
      api<{ items: Subject[] }>('/subjects'),
      api<{ items: Semester[] }>('/semesters'),
      api<{ items: Lecturer[]; pagination: { totalPages: number } }>(
        '/users?role=LECTURER&pageSize=100&page=1',
      ),
    ])
      .then(async ([s, t, first]) => {
        const users = [...first.items];
        for (let p = 2; p <= first.pagination.totalPages; p++)
          users.push(
            ...(await api<{ items: Lecturer[] }>(`/users?role=LECTURER&pageSize=100&page=${p}`))
              .items,
          );
        if (active) {
          setSubjects(s.items);
          setSemesters(t.items);
          setLecturers(users);
        }
      })
      .catch((cause) => {
        if (active) setCatalogError((cause as Error).message);
      });
    return () => {
      active = false;
    };
  }, [refresh]);
  useEffect(() => {
    const current = ++request.current;
    setLoading(true);
    setError('');
    const params = new URLSearchParams(query);
    params.delete('createClass');
    params.set('page', String(page));
    params.set('limit', '15');
    api<{ items: Section[]; pagination: { total: number; pageCount: number } }>(
      '/course-sections?' + params,
    )
      .then((result) => {
        if (current === request.current) {
          setItems(result.items);
          setTotal(result.pagination.total);
          setPageCount(result.pagination.pageCount);
        }
      })
      .catch((cause) => {
        if (current === request.current) setError((cause as Error).message);
      })
      .finally(() => {
        if (current === request.current) setLoading(false);
      });
    // Bộ đếm lượt tải: tăng khi effect dọn để phản hồi của lượt cũ bị bỏ qua.
    const requests = request;
    return () => {
      requests.current++;
    };
  }, [query, page, refresh]);
  function openCreate() {
    setFormSubject(query.get('subjectId') ?? '');
    setFormSemester(query.get('semesterId') ?? '');
    setFormError('');
    setCreating(true);
  }
  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setFormError('');
    try {
      const item = await api<Section>('/course-sections', {
        method: 'POST',
        body: JSON.stringify(Object.fromEntries(new FormData(event.currentTarget))),
      });
      setCreating(false);
      setRefresh((value) => value + 1);
      window.location.assign(`/admin/course-sections/${item.id}?${query}`);
    } catch (cause) {
      setFormError((cause as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="course-sections-page">
      <div className="admin-page-heading">
        <div>
          <h2>Lớp học phần</h2>
          <p>Quản lý lớp theo môn học, học kỳ và giảng viên.</p>
        </div>
        <button className="button primary" onClick={openCreate}>
          <Plus size={17} /> Tạo lớp học phần
        </button>
      </div>
      <FilterBar className="admin-surface course-filter" active={active} onClear={clear}>
        <label>
          Tìm mã hoặc tên lớp
          <div className="admin-search">
            <Search size={16} />
            <FilterSearch
              value={draft.search}
              onValue={(search) => setDraft({ ...draft, search })}
              placeholder="Tìm mã hoặc tên lớp"
            />
          </div>
        </label>
        <label>
          Môn học
          <select
            value={draft.subjectId}
            onChange={(e) => setDraft({ ...draft, subjectId: e.target.value })}
          >
            <option value="">Tất cả môn</option>
            {subjects.map((item) => (
              <option key={item.id} value={item.id}>
                {item.code} · {item.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Học kỳ
          <select
            value={draft.semesterId}
            onChange={(e) => setDraft({ ...draft, semesterId: e.target.value })}
          >
            <option value="">Tất cả học kỳ</option>
            {semesters.map((item) => (
              <option key={item.id} value={item.id}>
                {item.code} · {item.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Giảng viên
          <select
            value={draft.lecturerId}
            onChange={(e) => setDraft({ ...draft, lecturerId: e.target.value })}
          >
            <option value="">Tất cả giảng viên</option>
            {lecturers.map((item) => (
              <option key={item.id} value={item.id}>
                {item.displayName}
              </option>
            ))}
          </select>
        </label>
      </FilterBar>
      {catalogError && (
        <p role="alert">
          Không tải được danh mục: {catalogError}{' '}
          <button onClick={() => setRefresh((value) => value + 1)}>Thử lại</button>
        </p>
      )}
      <section className="admin-surface course-table">
        <header>
          <h3>Danh sách lớp học phần ({total})</h3>
        </header>
        {loading ? (
          <p role="status">Đang tải lớp học phần…</p>
        ) : error ? (
          <p role="alert">
            {error}{' '}
            <button className="button secondary" onClick={() => setRefresh((value) => value + 1)}>
              Thử lại
            </button>
          </p>
        ) : items.length ? (
          <div className="admin-table-wrap">
            <table className="admin-table">
              <thead>
                <tr>
                  <th>Mã lớp</th>
                  <th>Tên lớp</th>
                  <th>Môn học</th>
                  <th>Học kỳ</th>
                  <th>Giảng viên</th>
                  <th>SV đang học</th>
                  <th>Thao tác</th>
                </tr>
              </thead>
              <tbody>
                {items.map((item) => (
                  <tr key={item.id}>
                    <td>{item.code}</td>
                    <td>{item.name}</td>
                    <td>{item.subject.name}</td>
                    <td>{item.semester.name}</td>
                    <td>{item.lecturer?.displayName ?? 'Chưa phân công'}</td>
                    <td>{item._count.members}</td>
                    <td>
                      <Link
                        className="button secondary small"
                        to={`/admin/course-sections/${item.id}?${query}`}
                      >
                        Xem chi tiết
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="course-empty">
            <p>{active ? 'Không có lớp phù hợp bộ lọc.' : 'Chưa có lớp học phần.'}</p>
            {!active && <button className="button secondary" onClick={openCreate}>Tạo lớp học phần</button>}
          </div>
        )}
        {!loading && !error && pageCount > 1 && (
          <div className="section-pagination">
            <span>
              Hiển thị {items.length} trên {total} lớp
            </span>
            <div className="button-group">
              <button
                className="button secondary small"
                disabled={page <= 1}
                onClick={() => {
                  const next = new URLSearchParams(query);
                  next.set('page', String(page - 1));
                  setQuery(next);
                }}
              >
                Trước
              </button>
              <span>
                Trang {page}/{pageCount}
              </span>
              <button
                className="button secondary small"
                disabled={page >= pageCount}
                onClick={() => {
                  const next = new URLSearchParams(query);
                  next.set('page', String(page + 1));
                  setQuery(next);
                }}
              >
                Sau
              </button>
            </div>
          </div>
        )}
      </section>
      {creating && (
        <div
          className="modal-backdrop"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget && !busy) setCreating(false);
          }}
        >
          <section
            className="modal admin-dialog"
            role="dialog"
            aria-modal="true"
            aria-label="Tạo lớp học phần"
          >
            <h2>Tạo lớp học phần</h2>
            <form className="admin-form" onSubmit={(e) => void create(e)}>
              <label className="field">
                Mã lớp
                <LimitedInput maxLength={50} name="code" required minLength={2} />
              </label>
              <label className="field">
                Tên lớp
                <LimitedInput maxLength={200} name="name" required minLength={2} />
              </label>
              <label className="field">
                Môn học
                <select
                  name="subjectId"
                  required
                  value={formSubject}
                  onChange={(e) => setFormSubject(e.target.value)}
                >
                  <option value="">Chọn môn</option>
                  {subjects.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.code} · {item.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                Học kỳ
                <select
                  name="semesterId"
                  required
                  value={formSemester}
                  onChange={(e) => setFormSemester(e.target.value)}
                >
                  <option value="">Chọn học kỳ</option>
                  {semesters.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.code} · {item.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                Giảng viên
                <select
                  name="lecturerId"
                  required
                  key={formSubject}
                  defaultValue={
                    assignedLecturers.some((item) => item.id === query.get('lecturerId'))
                      ? query.get('lecturerId')!
                      : ''
                  }
                  disabled={!formSubject || !assignedLecturers.length}
                >
                  <option value="">
                    {!formSubject
                      ? 'Chọn môn học trước'
                      : assignedLecturers.length
                        ? 'Chọn giảng viên'
                        : 'Chưa có giảng viên được phân công'}
                  </option>
                  {assignedLecturers.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.displayName}
                    </option>
                  ))}
                </select>
              </label>
              <p className="admin-form-note">
                {formSubject && !assignedLecturers.length
                  ? 'Môn này chưa có giảng viên nào được phân công. Phân công môn cho giảng viên trước khi tạo lớp.'
                  : 'Giảng viên cần được phân công môn trước khi tạo lớp.'}
              </p>
              {formError && <p role="alert">{formError}</p>}
              <div className="admin-dialog-actions">
                <button
                  type="button"
                  className="button secondary"
                  disabled={busy}
                  onClick={() => setCreating(false)}
                >
                  Hủy
                </button>
                <button className="button primary" disabled={busy}>
                  {busy ? 'Đang tạo…' : 'Tạo lớp học phần'}
                </button>
              </div>
            </form>
          </section>
        </div>
      )}
    </div>
  );
}

export function AdminCourseSectionDetail() {
  const { id = '' } = useParams();
  const [query] = useSearchParams();
  const [item, setItem] = useState<Section | null>(null);
  const [students, setStudents] = useState<Student[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [unavailable, setUnavailable] = useState(false);
  const [tab, setTab] = useState<'info' | 'enrollments'>('info');
  const [search, setSearch] = useState('');
  const [appliedSearch, setAppliedSearch] = useState('');
  const [enrollmentStatus, setEnrollmentStatus] = useState('');
  const [enrollmentPage, setEnrollmentPage] = useState(1);
  const [enrollmentPages, setEnrollmentPages] = useState(0);
  const [enrollmentTotal, setEnrollmentTotal] = useState(0);
  const [enrollmentsLoading, setEnrollmentsLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState('');
  const [refresh, setRefresh] = useState(0);
  const [editing, setEditing] = useState<Section | null>(null);
  const [lecturers, setLecturers] = useState<Lecturer[]>([]);
  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    setUnavailable(false);
    api<Section>(`/course-sections/${id}`)
      .then((result) => {
        if (active) setItem(result);
      })
      .catch((cause) => {
        if (active) {
          setItem(null);
          if (isUnavailableResource(cause)) setUnavailable(true);
          else setError((cause as Error).message);
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [id, refresh]);
  useEffect(() => {
    if (!editing) return;
    let active = true;
    api<{ items: Lecturer[]; pagination: { totalPages: number } }>(
      '/users?role=LECTURER&pageSize=100&page=1',
    )
      .then(async (first) => {
        const users = [...first.items];
        for (let p = 2; p <= first.pagination.totalPages; p++)
          users.push(
            ...(await api<{ items: Lecturer[] }>(`/users?role=LECTURER&pageSize=100&page=${p}`))
              .items,
          );
        if (active) setLecturers(users);
      })
      .catch((cause) => {
        if (active) setFormError((cause as Error).message);
      });
    return () => {
      active = false;
    };
  }, [editing]);
  useEffect(() => {
    if (tab !== 'enrollments') return;
    let active = true;
    setEnrollmentsLoading(true);
    const params = new URLSearchParams({ page: String(enrollmentPage), limit: '25' });
    if (appliedSearch) params.set('search', appliedSearch);
    if (enrollmentStatus) params.set('status', enrollmentStatus);
    api<{ items: Student[]; pagination: { total: number; pageCount: number } }>(
      `/course-sections/${id}/enrollments?${params}`,
    )
      .then((result) => {
        if (active) {
          setStudents(result.items);
          setEnrollmentTotal(result.pagination.total);
          setEnrollmentPages(result.pagination.pageCount);
        }
      })
      .catch((cause) => {
        if (active) setFormError((cause as Error).message);
      })
      .finally(() => {
        if (active) setEnrollmentsLoading(false);
      });
    return () => {
      active = false;
    };
  }, [id, tab, refresh, appliedSearch, enrollmentStatus, enrollmentPage]);
  async function add(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setFormError('');
    try {
      await api(`/classes/${id}/members`, {
        method: 'POST',
        body: JSON.stringify(Object.fromEntries(new FormData(event.currentTarget))),
      });
      (event.target as HTMLFormElement).reset();
      setRefresh((value) => value + 1);
    } catch (cause) {
      setFormError((cause as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function status(student: Student, value: string) {
    if (busy) return;
    setBusy(true);
    setFormError('');
    try {
      await api(`/course-sections/${id}/enrollments`, {
        method: 'PUT',
        body: JSON.stringify({ studentId: student.id, status: value }),
      });
      setRefresh((current) => current + 1);
    } catch (cause) {
      setFormError((cause as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function update(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !editing) return;
    setBusy(true);
    setFormError('');
    try {
      await api(`/course-sections/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ ...Object.fromEntries(new FormData(event.currentTarget)), expectedUpdatedAt: editing.updatedAt }),
      });
      setEditing(null);
      setRefresh((value) => value + 1);
    } catch (cause) {
      setFormError((cause as Error).message);
      if (cause instanceof ApiRequestError && cause.code === 'RECORD_CHANGED') setRefresh((value) => value + 1);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="course-sections-page">
      <nav className="course-breadcrumb">
        <span>Đào tạo</span> / <Link to={listPath(query)}>Lớp học phần</Link>{' '}
        / {item?.code ?? 'Chi tiết'}
      </nav>
      <Link className="button secondary small" to={listPath(query)}>
        ← Quay lại danh sách
      </Link>
      {loading ? (
        <p role="status">Đang tải lớp…</p>
      ) : unavailable ? (
        <p>Không tìm thấy lớp học phần hoặc bạn không có quyền xem</p>
      ) : error ? (
        <div role="alert">
          <p>{error}</p>
          <button className="button secondary" onClick={() => setRefresh((value) => value + 1)}>
            Thử lại
          </button>
        </div>
      ) : (
        item && (
          <>
            <div className="admin-page-heading">
              <div>
                <h2>{item.name}</h2>
                <p>{item.code}</p>
              </div>
              <div className="button-group">
                <button
                  className="button secondary small"
                  onClick={() => {
                    setFormError('');
                    setEditing(item);
                  }}
                >
                  Chỉnh sửa
                </button>
                <AcademicDelete
                  label="lớp học phần"
                  path="/course-sections"
                  items={[item]}
                  onDeleted={() => window.location.assign(listPath(query))}
                />
              </div>
            </div>
            <div className="admin-surface">
              <div className="admin-tabs" role="tablist">
                <button
                  role="tab"
                  aria-selected={tab === 'info'}
                  className={tab === 'info' ? 'active' : ''}
                  onClick={() => setTab('info')}
                >
                  Thông tin
                </button>
                <button
                  role="tab"
                  aria-selected={tab === 'enrollments'}
                  className={tab === 'enrollments' ? 'active' : ''}
                  onClick={() => setTab('enrollments')}
                >
                  Đăng ký học
                </button>
              </div>
              {tab === 'info' ? (
                <div className="section-facts">
                  <div>
                    <span>Mã lớp</span>
                    <strong>{item.code}</strong>
                  </div>
                  <div>
                    <span>Tên lớp</span>
                    <strong>{item.name}</strong>
                  </div>
                  <div>
                    <span>Môn học</span>
                    <Link to={`/admin/subjects?subjectId=${item.subjectId}`}>
                      {item.subject.code} · {item.subject.name}
                    </Link>
                  </div>
                  <div>
                    <span>Học kỳ</span>
                    <strong>{item.semester.name}</strong>
                  </div>
                  <div>
                    <span>Giảng viên</span>
                    <strong>{item.lecturer?.displayName ?? 'Chưa phân công'}</strong>
                  </div>
                  <div>
                    <span>SV đang học</span>
                    <strong>{item._count.members}</strong>
                  </div>
                </div>
              ) : (
                <div className="course-enrollments">
                  <form
                    className="course-enrollment-controls"
                    onSubmit={(e) => {
                      e.preventDefault();
                      setEnrollmentPage(1);
                      setAppliedSearch(search.trim());
                    }}
                  >
                    <label>
                      Tìm sinh viên
                      <input
                        value={search}
                        onChange={(e) => setSearch(e.target.value)}
                        placeholder="Mã, tên hoặc email"
                      />
                    </label>
                    <label>
                      Trạng thái
                      <select
                        value={enrollmentStatus}
                        onChange={(e) => {
                          setEnrollmentStatus(e.target.value);
                          setEnrollmentPage(1);
                        }}
                      >
                        <option value="">Tất cả</option>
                        <option value="ENROLLED">Đang học</option>
                        <option value="WITHDRAWN">Đã rút học</option>
                        <option value="COMPLETED">Đã hoàn thành</option>
                      </select>
                    </label>
                    <button className="button secondary" type="submit">
                      Tìm
                    </button>
                  </form>
                  {enrollmentsLoading && <p role="status">Đang tải đăng ký học…</p>}
                  <div className="admin-table-wrap">
                    <table className="admin-table">
                      <thead>
                        <tr>
                          <th>Mã SV</th>
                          <th>Họ tên</th>
                          <th>Email</th>
                          <th>Trạng thái</th>
                        </tr>
                      </thead>
                      <tbody>
                        {students.map((student) => (
                          <tr key={student.id}>
                            <td>{student.studentProfile?.studentCode ?? '—'}</td>
                            <td>{student.displayName}</td>
                            <td>{student.email}</td>
                            <td>
                              <select
                                aria-label={`Trạng thái ${student.displayName}`}
                                disabled={busy}
                                value={student.enrollmentStatus}
                                onChange={(e) => void status(student, e.target.value)}
                              >
                                <option value="ENROLLED">Đang học</option>
                                <option value="WITHDRAWN">Đã rút học</option>
                                <option value="COMPLETED">Đã hoàn thành</option>
                              </select>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  {enrollmentPages > 1 && (
                    <div className="section-pagination">
                      <span>{enrollmentTotal} lượt đăng ký</span>
                      <div className="button-group">
                        <button
                          className="button secondary small"
                          disabled={enrollmentPage <= 1}
                          onClick={() => setEnrollmentPage((p) => p - 1)}
                        >
                          Trước
                        </button>
                        <span>
                          Trang {enrollmentPage}/{enrollmentPages}
                        </span>
                        <button
                          className="button secondary small"
                          disabled={enrollmentPage >= enrollmentPages}
                          onClick={() => setEnrollmentPage((p) => p + 1)}
                        >
                          Sau
                        </button>
                      </div>
                    </div>
                  )}
                  <form className="course-enrollment-controls" onSubmit={(e) => void add(e)}>
                    <label>
                      Thêm sinh viên theo email
                      <LimitedInput type="email" maxLength={254} name="email" required />
                    </label>
                    <button className="button primary" disabled={busy}>
                      Thêm sinh viên
                    </button>
                  </form>
                  {formError && <p role="alert">{formError}</p>}
                </div>
              )}
            </div>
          </>
        )
      )}
      {editing && (
        <div
          className="modal-backdrop"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget && !busy) setEditing(null);
          }}
        >
          <section
            className="modal admin-dialog"
            role="dialog"
            aria-modal="true"
            aria-label="Chỉnh sửa lớp học phần"
          >
            <h2>Chỉnh sửa {editing.code}</h2>
            <form className="admin-form" onSubmit={(e) => void update(e)}>
              <label className="field">
                Mã lớp
                <LimitedInput maxLength={50} name="code" defaultValue={editing.code} minLength={2} required />
              </label>
              <label className="field">
                Tên lớp
                <LimitedInput maxLength={200} name="name" defaultValue={editing.name} minLength={2} required />
              </label>
              <label className="field">
                Giảng viên
                <select
                  key={lecturers.length}
                  name="lecturerId"
                  defaultValue={editing.lecturerId}
                  required
                >
                  <option value="">Chọn giảng viên</option>
                  {lecturers
                    .filter(
                      (user) =>
                        user.status === 'ACTIVE' &&
                        user.subjectAssignments?.some(
                          (assignment) => assignment.subject.id === editing.subjectId,
                        ),
                    )
                    .map((user) => (
                      <option key={user.id} value={user.id}>
                        {user.displayName}
                      </option>
                    ))}
                </select>
              </label>
              <p className="admin-form-note">
                Môn học và học kỳ của lớp được giữ nguyên để bảo toàn đăng ký học và kỳ thi liên
                quan.
              </p>
              {formError && <p role="alert">{formError}</p>}
              <div className="admin-dialog-actions">
                <button
                  type="button"
                  className="button secondary"
                  disabled={busy}
                  onClick={() => setEditing(null)}
                >
                  Hủy
                </button>
                <button className="button primary" disabled={busy}>
                  {busy ? 'Đang lưu…' : 'Lưu thay đổi'}
                </button>
              </div>
            </form>
          </section>
        </div>
      )}
    </div>
  );
}
