import { LimitedInput } from './ui';
import { FormEvent, useCallback, useEffect, useState } from 'react';
import { BookOpen, ChevronRight, Pencil, Plus, Search, Trash2, UserRoundCog, Users } from 'lucide-react';
import { NavLink, useSearchParams } from 'react-router-dom';
import { api, ApiRequestError } from './api';
import { AcademicDelete } from './AcademicDelete';
import { SubjectQuestionBank } from './SubjectQuestionBank';
import { formatDay } from './format';
import {
  AdminLoading,
  Dialog,
  DialogActions,
  Empty,
  Field,
  LoadError,
  PageHeading,
  Surface,
  loadLecturers,
  type Classroom,
  type ErrorProp,
  type Semester,
  type Subject,
  type User,
} from './admin-ui';

/** Gửi form danh mục; trả lỗi để hiển thị trong hộp thoại thay vì banner chung. */
function useCatalogForm(reload: () => Promise<void> | void) {
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState('');
  const submit = async (path: string, method: 'POST' | 'PATCH' | 'DELETE', body?: object) => {
    if (busy) return false;
    setBusy(true);
    setFormError('');
    try {
      await api(path, { method, ...(body ? { body: JSON.stringify(body) } : {}) });
      await reload();
      return true;
    } catch (error) {
      setFormError((error as Error).message);
      if (error instanceof ApiRequestError && error.code === 'RECORD_CHANGED') await reload();
      return false;
    } finally {
      setBusy(false);
    }
  };
  return { busy, formError, setFormError, submit };
}

const formData = (event: FormEvent<HTMLFormElement>) => Object.fromEntries(new FormData(event.currentTarget));

function FormError({ message }: { message: string }) {
  return message ? (
    <p className="admin-form-error-inline" role="alert">
      {message}
    </p>
  ) : null;
}

/* ───────────── Học kỳ ───────────── */

export function AdminSemesters({ setError }: ErrorProp) {
  const [semesters, setSemesters] = useState<Semester[]>([]);
  const [classes, setClasses] = useState<Classroom[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  // Danh mục học kỳ cố định (HK1, HK2, hè 2026-2027 → 2036-2037): không thêm/xóa trên giao diện, chỉ sửa lịch.
  const [editing, setEditing] = useState<Semester | null>(null);
  const load = useCallback(async () => {
    setLoadError('');
    try {
      const [s, c] = await Promise.all([api<{ items: Semester[] }>('/semesters'), api<{ items: Classroom[] }>('/classes')]);
      setSemesters([...s.items].sort((a, b) => a.startsAt.localeCompare(b.startsAt)));
      setClasses(c.items);
    } catch (error) {
      setLoadError((error as Error).message);
      setError((error as Error).message);
    } finally {
      setLoading(false);
    }
  }, [setError]);
  useEffect(() => {
    void load();
  }, [load]);
  const { busy, formError, setFormError, submit } = useCatalogForm(load);
  if (loading) return <AdminLoading />;
  if (loadError) return <LoadError message={loadError} retry={() => void load()} />;
  const today = new Date().toISOString().slice(0, 10);
  const currentId = semesters.find((item) => item.startsAt.slice(0, 10) <= today && today <= item.endsAt.slice(0, 10))?.id;
  return (
    <div className="admin-academics-page view-semesters">
      <PageHeading title="Học kỳ" description="Danh mục học kỳ cố định: Học kỳ 1, Học kỳ 2 và học kỳ hè từ năm học 2026-2027 đến 2036-2037. Chỉ sửa được lịch; lớp học phần tạo tại trang Lớp học phần." />
      <Surface title="Học kỳ">
        {semesters.length ? (
          <div className="admin-table-wrap">
            <table className="admin-table">
              <thead>
                <tr>
                  <th>Mã học kỳ</th>
                  <th>Tên học kỳ</th>
                  <th>Năm học</th>
                  <th>Bắt đầu</th>
                  <th>Kết thúc</th>
                  <th>Lớp học phần</th>
                  <th>Môn học</th>
                  <th>Thao tác</th>
                </tr>
              </thead>
              <tbody>
                {semesters.map((item) => {
                  const sections = classes.filter((section) => section.semesterId === item.id);
                  const subjects = [...new Map(sections.map((section) => [section.subject.id, section.subject])).values()];
                  const unverified = item.mappingVerified === false;
                  return (
                    <tr key={item.id} className={item.id === currentId ? 'is-current' : undefined}>
                      <td>
                        <strong>{item.code}</strong>
                        {item.id === currentId && <span className="admin-status success">Hiện tại</span>}
                        {unverified && <small>Chờ xác nhận lịch chính thức</small>}
                      </td>
                      <td>{item.name}</td>
                      <td>{item.academicYear}</td>
                      <td>{unverified ? 'Chưa xác nhận' : formatDay(item.startsAt)}</td>
                      <td>{unverified ? 'Chưa xác nhận' : formatDay(item.endsAt)}</td>
                      <td>
                        <NavLink to={`/admin/course-sections?semesterId=${item.id}`}>{sections.length} lớp</NavLink>
                      </td>
                      <td>{subjects.length ? subjects.map((subject) => subject.name).join(', ') : 'Chưa có môn'}</td>
                      <td>
                        <button className="button secondary small" onClick={() => { setFormError(''); setEditing(item); }}>
                          <Pencil size={15} /> {unverified ? 'Xác nhận lịch' : 'Sửa'}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="admin-form-note">Chưa có học kỳ.</p>
        )}
        <p className="admin-form-note academic-semester-hint">
          Thêm môn vào học kỳ bằng cách tạo lớp học phần cho môn đó tại trang <NavLink to="/admin/course-sections">Lớp học phần</NavLink>. Sau khi có lớp,
          môn sẽ xuất hiện khi tạo kỳ thi; cần có sinh viên đăng ký lớp để công bố kỳ thi.
        </p>
      </Surface>
      {editing && (
        <Dialog title={editing.mappingVerified === false ? `Xác nhận lịch ${editing.code}` : `Sửa lịch ${editing.code}`} onClose={() => setEditing(null)}>
          <form
            className="admin-form"
            key={editing.id}
            onSubmit={(event) => {
              event.preventDefault();
              void submit(`/semesters/${editing.id}`, 'PATCH', { ...formData(event), expectedUpdatedAt: editing.updatedAt }).then((ok) => ok && setEditing(null));
            }}
          >
            {editing.mappingVerified === false && (
              <p className="admin-form-note">Kiểm tra lịch học kỳ chính thức trước khi xác nhận để môn học trong học kỳ có thể dùng khi tạo kỳ thi.</p>
            )}
            <Field label="Mã học kỳ"><LimitedInput maxLength={50} name="code" defaultValue={editing.code} readOnly /></Field>
            <Field label="Tên học kỳ"><LimitedInput maxLength={200} name="name" defaultValue={editing.name} required minLength={2} /></Field>
            <Field label="Năm học"><input name="academicYear" defaultValue={editing.academicYear} readOnly /></Field>
            <Field label="Ngày bắt đầu"><input name="startsAt" type="date" defaultValue={editing.startsAt.slice(0, 10)} required /></Field>
            <Field label="Ngày kết thúc"><input name="endsAt" type="date" defaultValue={editing.endsAt.slice(0, 10)} required /></Field>
            <FormError message={formError} />
            <DialogActions onCancel={() => setEditing(null)} submit={busy ? 'Đang lưu…' : editing.mappingVerified === false ? 'Xác nhận lịch học kỳ' : 'Lưu lịch học kỳ'} disabled={busy} />
          </form>
        </Dialog>
      )}
    </div>
  );
}

/* ───────────── Môn học ───────────── */

type SubjectTab = 'info' | 'topics' | 'lecturers' | 'questions';

export function AdminSubjects({ setError }: ErrorProp) {
  const [searchParams] = useSearchParams();
  const linkedSubjectId = searchParams.get('subjectId') ?? '';
  const [subjects, setSubjects] = useState<Subject[]>([]);
  const [classes, setClasses] = useState<Classroom[]>([]);
  const [lecturers, setLecturers] = useState<User[]>([]);
  const [selectedId, setSelectedId] = useState(linkedSubjectId);
  const [search, setSearch] = useState('');
  const [tab, setTab] = useState<SubjectTab>('info');
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [modal, setModal] = useState<{ kind: 'subject'; subject: Subject | null } | { kind: 'topic'; topic: NonNullable<Subject['topics']>[number] | null } | { kind: 'deleteTopic'; topic: { id: string; name: string } } | null>(null);
  const load = useCallback(async () => {
    setLoadError('');
    try {
      const [s, c, l] = await Promise.all([api<{ items: Subject[] }>('/subjects'), api<{ items: Classroom[] }>('/classes'), loadLecturers()]);
      setSubjects(s.items);
      setClasses(c.items);
      setLecturers(l.items);
      setSelectedId((current) => (s.items.some((item) => item.id === current) ? current : s.items[0]?.id ?? ''));
    } catch (error) {
      setLoadError((error as Error).message);
      setError((error as Error).message);
    } finally {
      setLoading(false);
    }
  }, [setError]);
  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => {
    if (linkedSubjectId) setSelectedId(linkedSubjectId);
  }, [linkedSubjectId]);
  const { busy, formError, setFormError, submit } = useCatalogForm(load);
  if (loading) return <AdminLoading />;
  if (loadError) return <LoadError message={loadError} retry={() => void load()} />;
  const normalizedSearch = search.trim().toLocaleLowerCase('vi');
  const filteredSubjects = subjects.filter((subject) => `${subject.code} ${subject.name}`.toLocaleLowerCase('vi').includes(normalizedSearch));
  const selected = filteredSubjects.find((item) => item.id === selectedId) ?? filteredSubjects[0];
  const subjectLecturers = lecturers.filter((item) => item.subjectAssignments?.some((assignment) => assignment.subject.id === selected?.id));
  const sectionCount = (subjectId: string) => classes.filter((item) => item.subject.id === subjectId).length;
  const openModal = (next: typeof modal) => {
    setFormError('');
    setModal(next);
  };
  return (
    <div className="admin-academics-page view-subjects">
      <PageHeading title="Môn học" description="Quản lý mã môn, chủ đề và xem ngân hàng câu hỏi theo môn. Phân công giảng viên thực hiện tại trang Tài khoản." />
      <div className="academics-layout">
        <Surface
          title="Môn học"
          className="subject-master"
          action={
            <div className="button-group">
              <button className="button secondary small" onClick={() => openModal({ kind: 'subject', subject: null })}>
                <Plus size={16} /> Thêm môn học
              </button>
              <AcademicDelete label="môn học" path="/subjects" items={subjects} preferredId={selected?.id} onDeleted={() => void load()} />
            </div>
          }
        >
          <label className="admin-search">
            <Search size={16} />
            <input aria-label="Tìm môn học" placeholder="Tìm theo tên hoặc mã môn" value={search} onChange={(event) => setSearch(event.target.value)} />
          </label>
          <div className="subject-list">
            {!filteredSubjects.length && (
              <div className="admin-form-note">
                <p>{subjects.length ? 'Không tìm thấy môn học phù hợp.' : 'Chưa có môn học.'}</p>
                {normalizedSearch && (
                  <button className="button secondary small" onClick={() => setSearch('')}>
                    Xóa tìm kiếm
                  </button>
                )}
              </div>
            )}
            {filteredSubjects.map((subject) => (
              <button className={selected?.id === subject.id ? 'active' : ''} onClick={() => setSelectedId(subject.id)} key={subject.id}>
                <span className="subject-code">{subject.code}</span>
                <span>
                  <strong>{subject.name}</strong>
                  <small>
                    {sectionCount(subject.id)} lớp học phần · {subject.topics?.length || 0} chủ đề
                  </small>
                </span>
                <ChevronRight size={16} />
              </button>
            ))}
          </div>
        </Surface>
        <Surface className="subject-detail">
          {selected ? (
            <>
              <div className="subject-detail-head">
                <div>
                  <span className="subject-code">{selected.code}</span>
                  <h3>{selected.name}</h3>
                  <p>
                    {sectionCount(selected.id)} lớp học phần · {subjectLecturers.length} giảng viên được phân công môn
                  </p>
                </div>
                <button className="button secondary small" onClick={() => openModal({ kind: 'subject', subject: selected })}>
                  <Pencil size={16} /> Chỉnh sửa
                </button>
              </div>
              <div className="admin-tabs" role="tablist">
                {([
                  ['info', 'Thông tin'],
                  ['topics', 'Chủ đề'],
                  ['lecturers', 'Giảng viên'],
                  ['questions', 'Ngân hàng câu hỏi'],
                ] as const).map(([key, label]) => (
                  <button key={key} role="tab" aria-selected={tab === key} className={tab === key ? 'active' : ''} onClick={() => setTab(key)}>
                    {label}
                    {key === 'lecturers' && <span>{subjectLecturers.length}</span>}
                  </button>
                ))}
              </div>
              {tab === 'info' && (
                <div className="subject-info-panels">
                  <section className="admin-surface">
                    <h4>Thông tin chung</h4>
                    <div className="section-facts">
                      <div><span>Mã môn</span><strong>{selected.code}</strong></div>
                      <div><span>Tên môn</span><strong>{selected.name}</strong></div>
                    </div>
                  </section>
                  <section className="admin-surface">
                    <h4>Lớp học phần liên quan</h4>
                    <p>{sectionCount(selected.id)} lớp học phần</p>
                    <NavLink className="button secondary small" to={`/admin/course-sections?subjectId=${selected.id}`}>
                      Xem các lớp của môn này
                    </NavLink>
                  </section>
                </div>
              )}
              {tab === 'questions' && <SubjectQuestionBank key={selected.id} subjectId={selected.id} />}
              {tab === 'topics' && (
                <div className="admin-topic-list">
                  <button className="button secondary small" onClick={() => openModal({ kind: 'topic', topic: null })}>
                    <Plus size={15} /> Thêm chủ đề
                  </button>
                  {selected.topics?.length ? (
                    selected.topics.map((topic) => (
                      <div className="admin-check topic-row" key={topic.id}>
                        <BookOpen size={17} />
                        <strong>{topic.name}</strong>
                        <span className="button-group">
                          <button className="button secondary small" aria-label={`Sửa chủ đề ${topic.name}`} onClick={() => openModal({ kind: 'topic', topic })}>
                            <Pencil size={14} /> Sửa
                          </button>
                          <button className="button secondary small exam-danger-text" aria-label={`Xóa chủ đề ${topic.name}`} onClick={() => openModal({ kind: 'deleteTopic', topic })}>
                            <Trash2 size={14} /> Xóa
                          </button>
                        </span>
                      </div>
                    ))
                  ) : (
                    <Empty icon={BookOpen} title="Chưa có chủ đề" description="Thêm chủ đề để tổ chức nội dung của môn học." />
                  )}
                </div>
              )}
              {tab === 'lecturers' && (
                <>
                  <p className="admin-form-note">
                    Sửa môn phụ trách tại <NavLink to="/admin/users?role=LECTURER&tab=training">Tài khoản</NavLink> → chọn giảng viên → tab Đào tạo.
                  </p>
                  {subjectLecturers.length ? (
                    <div className="lecturer-grid">
                      {subjectLecturers.map((lecturer) => (
                        <article key={lecturer.id}>
                          <span>
                            <UserRoundCog size={19} />
                          </span>
                          <div>
                            <NavLink to={`/admin/users?${new URLSearchParams({ role: 'LECTURER', search: lecturer.email, tab: 'training' })}`}>
                              <strong>{lecturer.displayName}</strong>
                            </NavLink>
                            <small>{lecturer.email}</small>
                          </div>
                          <span className={`admin-status ${lecturer.status === 'LOCKED' ? 'danger' : 'success'}`}>{lecturer.status === 'LOCKED' ? 'Đã khóa' : 'Hoạt động'}</span>
                        </article>
                      ))}
                    </div>
                  ) : (
                    <Empty icon={Users} title="Chưa phân công giảng viên" description="Phân môn từ trang Tài khoản để giảng viên có quyền truy cập." />
                  )}
                </>
              )}
            </>
          ) : (
            <Empty
              icon={BookOpen}
              title={normalizedSearch ? 'Không tìm thấy môn học' : 'Chưa có môn học'}
              description={normalizedSearch ? 'Thử tên hoặc mã môn khác.' : 'Thêm môn học đầu tiên để tạo chủ đề và phân công giảng viên.'}
            />
          )}
        </Surface>
      </div>
      {modal?.kind === 'subject' && (
        <Dialog title={modal.subject ? `Chỉnh sửa ${modal.subject.code}` : 'Thêm môn học'} onClose={() => setModal(null)}>
          <form
            className="admin-form"
            onSubmit={(event) => {
              event.preventDefault();
              const body = formData(event);
              const editing = modal.subject;
              if (editing) {
                void submit(`/subjects/${editing.id}`, 'PATCH', { ...body, expectedUpdatedAt: editing.updatedAt }).then((ok) => ok && setModal(null));
                return;
              }
              // Chọn môn vừa tạo sau khi tải lại danh sách.
              void (async () => {
                try {
                  const created = await api<{ id: string }>('/subjects', { method: 'POST', body: JSON.stringify(body) });
                  setSelectedId(created.id);
                  setModal(null);
                  await load();
                } catch (error) {
                  setFormError((error as Error).message);
                }
              })();
            }}
          >
            <Field label="Mã môn"><LimitedInput maxLength={50} name="code" defaultValue={modal.subject?.code} minLength={2} required /></Field>
            <Field label="Tên môn"><LimitedInput maxLength={200} name="name" defaultValue={modal.subject?.name} minLength={2} required /></Field>
            <FormError message={formError} />
            <DialogActions onCancel={() => setModal(null)} submit={busy ? 'Đang lưu…' : modal.subject ? 'Lưu thay đổi' : 'Tạo môn học'} disabled={busy} />
          </form>
        </Dialog>
      )}
      {modal?.kind === 'topic' && selected && (
        <Dialog title={modal.topic ? `Sửa chủ đề của ${selected.code}` : `Thêm chủ đề cho ${selected.code}`} onClose={() => setModal(null)}>
          <form
            className="admin-form"
            onSubmit={(event) => {
              event.preventDefault();
              const body = formData(event);
              const path = modal.topic ? `/subjects/${selected.id}/topics/${modal.topic.id}` : `/subjects/${selected.id}/topics`;
              void submit(path, modal.topic ? 'PATCH' : 'POST', { ...body, ...(modal.topic ? { expectedUpdatedAt: modal.topic.updatedAt } : {}) }).then((ok) => ok && setModal(null));
            }}
          >
            <Field label="Tên chủ đề"><LimitedInput maxLength={200} name="name" defaultValue={modal.topic?.name} minLength={2} required /></Field>
            <FormError message={formError} />
            <DialogActions onCancel={() => setModal(null)} submit={busy ? 'Đang lưu…' : 'Lưu chủ đề'} disabled={busy} />
          </form>
        </Dialog>
      )}
      {modal?.kind === 'deleteTopic' && selected && (
        <Dialog title="Xóa chủ đề" onClose={() => setModal(null)}>
          <p className="admin-form-note">
            Xóa chủ đề <strong>{modal.topic.name}</strong> khỏi môn {selected.code}. Chủ đề chỉ là danh mục cấu trúc môn học, không ảnh hưởng câu hỏi, đề thi hay điểm.
          </p>
          <FormError message={formError} />
          <div className="admin-dialog-actions">
            <button className="button secondary" onClick={() => setModal(null)}>Hủy</button>
            <button
              className="button danger"
              disabled={busy}
              onClick={() => void submit(`/subjects/${selected.id}/topics/${modal.topic.id}`, 'DELETE').then((ok) => ok && setModal(null))}
            >
              Xóa chủ đề
            </button>
          </div>
        </Dialog>
      )}
    </div>
  );
}
