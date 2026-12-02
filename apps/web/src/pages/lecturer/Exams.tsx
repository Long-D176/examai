import { FormEvent, useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronLeft, ChevronRight, Plus } from 'lucide-react';
import { useLocation, useNavigate } from 'react-router-dom';
import { ExamManagementTable } from '../../ExamLifecycle';
import { AdminExamManagement } from '../../AdminExams';
import { api } from '../../api';
import { localDateTime, normalizeIntegerInput } from '../../format';
import type { ClassRoom, ErrorProp, Exam, Semester, Subject, User } from '../../types';
import { Field, LimitedInput, Notice, PageIntro, Panel, TableSkeleton } from '../../ui';
import { useLatest } from '../../hooks';
import { examCalendarError, examDateLimits } from './examCalendar';

export function ExamWizardProgress({ step, onStepChange, scopeLabel = 'Lớp dự thi', paperLabel = 'Thiết lập đề' }: { step: number; onStepChange?: (step: number) => void; scopeLabel?: string; paperLabel?: string }) {
  return <nav className="exam-wizard-progress" aria-label="Các bước tạo kỳ thi">
    {['Thông tin', scopeLabel, paperLabel, 'Kiểm tra'].map((label, index) => {
      const number = index + 1;
      return <button key={label} type="button" disabled={!onStepChange} className={`${number === step ? 'active' : ''} ${number < step ? 'completed' : ''}`} aria-current={number === step ? 'step' : undefined} onClick={() => onStepChange?.(number)}><span>{number < step ? <Check size={16} /> : number}</span>{label}</button>;
    })}
  </nav>;
}

export function Exams({ setError, user }: ErrorProp & { user: User }) {
  const navigate = useNavigate();
  const basePath = user.role === 'TECHNICIAN' ? '/admin/exams' : '/lecturer/exams';
  const [mode, setMode] = useState<'SYNCHRONOUS' | 'ASYNCHRONOUS'>(
    'SYNCHRONOUS',
  );
  const [opensAt, setOpensAt] = useState('');
  const [duration, setDuration] = useState('60');
  const [closesAt, setClosesAt] = useState('');
  const [maxAttempts, setMaxAttempts] = useState('1');
  function defaultAsynchronousClose(start: string, minutes: string) {
    const startTime = new Date(start).getTime();
    const windowMilliseconds = Math.max(24 * 60, Number(minutes) + 60) * 60000;
    const end = new Date(startTime + windowMilliseconds);
    return start && Number(minutes) > 0 && Number.isFinite(end.getTime()) ? localDateTime(end) : '';
  }
  function updateSchedule(start: string, minutes: string, nextMode = mode) {
    setOpensAt(start);
    setDuration(minutes);
    if (nextMode === 'ASYNCHRONOUS') {
      const startTime = new Date(start).getTime();
      const closeTime = new Date(closesAt).getTime();
      const durationMilliseconds = Number(minutes) * 60000;
      if (start && (!Number.isFinite(closeTime) || closeTime - startTime <= durationMilliseconds)) {
        setClosesAt(defaultAsynchronousClose(start, minutes));
      }
      return;
    }
    const end = new Date(new Date(start).getTime() + Number(minutes) * 60000);
    setClosesAt(
      start && Number(minutes) > 0 && Number.isFinite(end.getTime()) ? localDateTime(end) : '',
    );
  }
  function changeMode(nextMode: 'SYNCHRONOUS' | 'ASYNCHRONOUS') {
    setMode(nextMode);
    if (nextMode === 'ASYNCHRONOUS') {
      setClosesAt(defaultAsynchronousClose(opensAt, duration));
      return;
    }
    updateSchedule(opensAt, duration, nextMode);
  }
  const [exams, setExams] = useState<Exam[]>([]);
  const [subjects, setSubjects] = useState<Subject[]>([]);
  const [semesters, setSemesters] = useState<Semester[]>([]);
  const [courseSections, setCourseSections] = useState<ClassRoom[]>([]);
  const location = useLocation();
  const statusFilter = new URLSearchParams(location.search).get('status');
  const [createSubjectId, setCreateSubjectId] = useState('');
  const [createSemesterId, setCreateSemesterId] = useState('');
  const [createTitle, setCreateTitle] = useState('');
  const [create, setCreate] = useState(false);
  const [prefillApplied, setPrefillApplied] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const missing = [!createTitle.trim() && 'tên kỳ thi', !createSubjectId && 'môn học',
    !createSemesterId && 'học kỳ', !opensAt && 'giờ mở', !closesAt && 'giờ đóng',
    !duration && 'thời lượng', mode === 'ASYNCHRONOUS' && !maxAttempts && 'số lượt làm bài'].filter(Boolean);
  const dateLimits = examDateLimits(semesters.find((semester) => semester.id === createSemesterId));
  const createInFlight = useRef(false);
  const refreshSequence = useRef(0);
  const refresh = async () => {
    const sequence = ++refreshSequence.current;
    try {
      const [e, s, semesterData, sectionData] = await Promise.all([
        user.role === 'TECHNICIAN'
          ? Promise.resolve({ items: [] as Exam[] })
          : api<{ items: Exam[] }>('/exams'),
        api<{ items: Subject[] }>('/subjects'),
        api<{ items: Semester[] }>('/semesters'),
        api<{ items: ClassRoom[] }>('/course-sections'),
      ]);
      if (sequence === refreshSequence.current) {
        setExams(e.items);
        setSubjects(s.items);
        setSemesters(semesterData.items);
        setCourseSections(sectionData.items);
      }
    } catch (error) {
      if (sequence === refreshSequence.current) setError((error as Error).message);
    } finally {
      if (sequence === refreshSequence.current) setLoading(false);
    }
  };
  useEffect(() => {
    if (new URLSearchParams(location.search).get('create') === '1') setCreate(true);
  }, [location.search]);
  const validPairs = useMemo(() => [...new Map(courseSections.filter((section) => section.subjectId && section.semesterId && semesters.some((semester) => semester.id === section.semesterId && semester.mappingVerified)).map((section) => [`${section.subjectId}:${section.semesterId}`, { subjectId: section.subjectId!, semesterId: section.semesterId! }])).values()], [courseSections, semesters]);
  const unverifiedSectionCount = courseSections.filter((section) => section.semesterId && semesters.some((semester) => semester.id === section.semesterId && !semester.mappingVerified)).length;
  const requestedSubjectId = new URLSearchParams(location.search).get('subjectId');
  const requestedSemesterId = new URLSearchParams(location.search).get('semesterId');
  const requestedUnverified = Boolean(requestedSubjectId && requestedSemesterId && courseSections.some((section) => section.subjectId === requestedSubjectId && section.semesterId === requestedSemesterId) && !validPairs.some((pair) => pair.subjectId === requestedSubjectId && pair.semesterId === requestedSemesterId));
  useEffect(() => {
    if (!validPairs.length || prefillApplied) return;
    const params = new URLSearchParams(location.search);
    const requested = validPairs.find((pair) => pair.subjectId === params.get('subjectId') && pair.semesterId === params.get('semesterId'));
    if (params.get('subjectId') && params.get('semesterId') && !requested) { setCreateSubjectId(''); setCreateSemesterId(''); setPrefillApplied(true); return; }
    const chosen = requested ?? validPairs[0];
    setCreateSubjectId(chosen.subjectId); setCreateSemesterId(chosen.semesterId); setPrefillApplied(true);
  }, [validPairs, location.search, prefillApplied]);
  const refreshRef = useLatest(refresh);
  useEffect(() => {
    void refreshRef.current();
  }, [refreshRef]);
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (createInFlight.current) return;
    if (missing.length) return setError(`Hãy điền các mục còn thiếu gồm ${missing.join(', ')}.`);
    if (createTitle.trim().length < 2) return setError('Tên kỳ thi phải có ít nhất 2 ký tự.');
    if (mode === 'ASYNCHRONOUS' && (!Number.isInteger(Number(maxAttempts)) || Number(maxAttempts) < 1))
      return setError('Số lượt làm bài phải là số nguyên từ 1 trở lên.');
    if (!validPairs.some((pair) => pair.subjectId === createSubjectId && pair.semesterId === createSemesterId)) {
      setError('Chọn môn học và học kỳ đã được kỹ thuật viên xác nhận trước khi tạo kỳ thi.');
      return;
    }
    const form = e.currentTarget;
    const data = Object.fromEntries(new FormData(form));
    const calendarError = examCalendarError(opensAt, closesAt, duration, mode, semesters.find((semester) => semester.id === createSemesterId));
    if (calendarError) return setError(calendarError);
    createInFlight.current = true;
    setSaving(true);
    try {
      const exam = await api<{ id: string; updatedAt: string }>('/exams', {
        method: 'POST',
        body: JSON.stringify({
          subjectId: createSubjectId,
          semesterId: createSemesterId,
          type: user.role === 'TECHNICIAN' ? 'CENTRALIZED' : 'CLASS_BASED',
          title: data.title,
          opensAt: new Date(opensAt).toISOString(),
          closesAt: new Date(closesAt).toISOString(),
          durationSeconds: Number(duration) * 60,
          mode,
          maxAttempts: mode === 'SYNCHRONOUS' ? 1 : Number(maxAttempts),
          shuffleQuestions: true,
          shuffleOptions: true,
        }),
      });
      const sectionId = new URLSearchParams(location.search).get('sectionId');
      if (user.role === 'LECTURER' && sectionId) {
        if (!courseSections.some((section) => section.id === sectionId && section.subjectId === createSubjectId && section.semesterId === createSemesterId)) {
          setError('Lớp học phần từ liên kết không còn phù hợp; kỳ thi đã được lưu nháp để bạn chọn lại lớp.');
          navigate(`${basePath}/${exam.id}?step=2`, { state: { wizardStart: 2 } }); return;
        }
        try { await api(`/exams/${exam.id}/scope`, { method: 'PUT', body: JSON.stringify({ sectionIds: [sectionId], expectedUpdatedAt: exam.updatedAt }) }); }
        // Chuyển trang trước: thông báo lỗi gắn với trang đang mở nên phải đặt sau khi đã sang trang chi tiết.
        catch (error) { navigate(`${basePath}/${exam.id}?step=2`, { state: { wizardStart: 2 } }); setError(`Kỳ thi đã được lưu nháp nhưng chưa giao lớp: ${(error as Error).message}`); return; }
        navigate(`${basePath}/${exam.id}?step=3`, { state: { wizardStart: 3 } }); return;
      }
      navigate(`${basePath}/${exam.id}?step=2`, { state: { wizardStart: 2 } });
    } catch (err) {
      setError((err as Error).message);
    } finally {
      createInFlight.current = false;
      setSaving(false);
    }
  }
  return (
    <>
      {!create && <PageIntro
        title="Kỳ thi"
        description="Tạo lịch thi, thiết lập đề, giao lớp và công bố. Kỳ thi tập trung được Kỹ thuật viên giao cho bạn ra đề cũng nằm ở đây."
        action={
          <button className="button primary" onClick={() => { setPrefillApplied(false); setCreate(true); }}>
            <Plus size={18} /> Tạo kỳ thi
          </button>
        }
      />}
      {create && (
        <div className="exam-builder-page">
          <button type="button" className="exam-builder-back" onClick={() => { setCreate(false); navigate(basePath); }}><ChevronLeft size={17}/> Kỳ thi</button>
          <h1>{user.role === 'TECHNICIAN' ? 'Tạo kỳ thi tập trung' : 'Tạo kỳ thi theo lớp học phần'}</h1>
          <ExamWizardProgress step={1} scopeLabel={user.role === 'TECHNICIAN' ? 'Phạm vi dự thi' : 'Lớp dự thi'} paperLabel={user.role === 'TECHNICIAN' ? 'Giao ra đề' : 'Thiết lập đề'}/>
          <div className="exam-builder-grid">
        <Panel title="Thông tin kỳ thi">
          <form className="form-grid columns exam-create-form" onSubmit={submit} noValidate>
            <div className="exam-mode-field">
              <span className="field-label">Lịch thi</span>
              <div className="exam-mode-picker" role="radiogroup" aria-label="Lịch thi">
                  <label className={mode === 'SYNCHRONOUS' ? 'selected' : ''}>
                    <input
                      type="radio"
                      name="mode"
                      value="SYNCHRONOUS"
                      checked={mode === 'SYNCHRONOUS'}
                      onChange={() => changeMode('SYNCHRONOUS')}
                    />
                    <strong>Thi đồng loạt</strong>
                  </label>
                <label className={mode === 'ASYNCHRONOUS' ? 'selected' : ''}>
                  <input
                    type="radio"
                    name="mode"
                    value="ASYNCHRONOUS"
                    checked={mode === 'ASYNCHRONOUS'}
                    onChange={() => changeMode('ASYNCHRONOUS')}
                  />
                  <strong>Thi linh hoạt</strong>
                </label>
              </div>
            </div>
            <Field label="Tên kỳ thi">
              <LimitedInput aria-label="Tên kỳ thi" name="title" required maxLength={200} value={createTitle} onChange={(event) => setCreateTitle(event.target.value)} />
            </Field>
            <Field label="Môn học">
              <select name="subjectId" required value={createSubjectId} onChange={(event) => { setCreateSubjectId(event.target.value); const first = validPairs.find((pair) => pair.subjectId === event.target.value); setCreateSemesterId(first?.semesterId ?? ''); }}>
                <option value="">Chọn môn học</option>
                {subjects.filter((s) => validPairs.some((pair) => pair.subjectId === s.id)).map((s) => (
                  <option value={s.id} key={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </Field>
            {requestedUnverified ? <Notice tone="info">Lớp học phần này thuộc học kỳ chưa được xác nhận. Vui lòng liên hệ kỹ thuật viên để xác nhận học kỳ trước khi tạo kỳ thi cho lớp.</Notice> : unverifiedSectionCount > 0 ? <Notice tone="info">Có {unverifiedSectionCount} lớp thuộc học kỳ chưa được xác nhận. Kỹ thuật viên cần xác nhận học kỳ trước khi có thể tạo kỳ thi cho các lớp đó.</Notice> : null}
            {!validPairs.length && !unverifiedSectionCount && !loading && <Notice tone="info">Chưa có lớp học phần thuộc học kỳ đã được kỹ thuật viên xác nhận để tạo kỳ thi.</Notice>}
            <Field label="Học kỳ">
              <select name="semesterId" required value={createSemesterId} onChange={(event) => setCreateSemesterId(event.target.value)}>
                <option value="">Chọn học kỳ</option>
                {semesters.filter((semester) => validPairs.some((pair) => pair.subjectId === createSubjectId && pair.semesterId === semester.id)).map((semester) => (
                  <option value={semester.id} key={semester.id}>{semester.code} · {semester.name}</option>
                ))}
              </select>
            </Field>
            {mode === 'SYNCHRONOUS' ? (
              <>
                <Field label="Mở lúc">
                  <input
                    type="datetime-local" {...dateLimits}
                    value={opensAt}
                    onChange={(e) => updateSchedule(e.target.value, duration)}
                    required
                  />
                </Field>
                <Field label="Đóng lúc">
                  <input type="datetime-local" {...dateLimits} value={closesAt} readOnly required />
                  <small className="field-help">Tự tính theo giờ mở và thời lượng.</small>
                </Field>
                <Field label="Thời lượng (phút)">
                  <input
                    type="number"
                    min="1"
                    max="480"
                    value={duration}
                    onChange={(e) => updateSchedule(opensAt, normalizeIntegerInput(e.target.value))}
                    required
                  />
                </Field>
              </>
            ) : (
              <>
                <Field label="Thời lượng làm bài (phút)">
                  <input
                    type="number"
                    min="1"
                    max="480"
                    value={duration}
                    onChange={(e) => updateSchedule(opensAt, normalizeIntegerInput(e.target.value))}
                    required
                  />
                  <small className="field-help">
                    Thời gian mỗi sinh viên có sau khi bắt đầu làm bài.
                  </small>
                </Field>
                <Field label="Số lượt làm bài tối đa">
                  <input
                    type="number"
                    min="1"
                    step="1"
                    value={maxAttempts}
                    onChange={(e) => setMaxAttempts(normalizeIntegerInput(e.target.value))}
                    required
                  />
                  <small className="field-help">Nhập số nguyên từ 1 trở lên.</small>
                </Field>
                <Field label="Thời gian mở kỳ thi">
                  <input
                    type="datetime-local" {...dateLimits}
                    value={opensAt}
                    onChange={(e) => updateSchedule(e.target.value, duration)}
                    required
                  />
                </Field>
                <Field label="Thời gian đóng kỳ thi">
                  <input
                    type="datetime-local" {...dateLimits}
                    value={closesAt}
                    onChange={(e) => setClosesAt(e.target.value)}
                    required
                  />
                  <small className="field-help">
                    Sinh viên có thể bắt đầu bất cứ lúc nào trong khoảng này, miễn còn đủ thời lượng
                    làm bài.
                  </small>
                </Field>
              </>
            )}
            {loading ? <small className="field-help">Đang tải môn học và học kỳ…</small>
              : missing.length > 0 && <small className="field-help">Còn thiếu {missing.join(', ')}.</small>}
            <button className="button primary" disabled={saving || loading || (!prefillApplied && validPairs.length > 0)}>
              {saving ? 'Đang tạo kỳ thi...' : 'Lưu nháp và tiếp tục'}
              {!saving && <ChevronRight size={18} />}
            </button>
          </form>
        </Panel>
        <aside className="exam-builder-aside"><Panel title="Tóm tắt kỳ thi">
          <div className="exam-builder-summary-list">
            <div><span>Tên kỳ thi</span><strong>{createTitle.trim() || 'Chưa nhập'}</strong></div>
            <div><span>Môn học</span><strong>{subjects.find((subject) => subject.id === createSubjectId)?.name ?? 'Chưa chọn'}</strong></div>
            <div><span>Học kỳ</span><strong>{semesters.find((semester) => semester.id === createSemesterId)?.name ?? 'Chưa chọn'}</strong></div>
            <div><span>Loại kỳ thi</span><strong>{user.role === 'TECHNICIAN' ? 'Tập trung' : 'Theo lớp học phần'}</strong></div>
            <div><span>Lịch thi</span><strong>{mode === 'SYNCHRONOUS' ? 'Thi đồng loạt' : 'Thi linh hoạt'}</strong></div>
            <div><span>Thời lượng</span><strong>{duration || '—'} phút</strong></div>
          </div>
          <p className="exam-builder-summary-note">{user.role === 'TECHNICIAN' ? 'Bước tiếp theo: xác nhận phạm vi dự thi, sau đó giao một giảng viên dạy môn này ra đề và công bố.' : 'Bước tiếp theo: chọn một lớp học phần của môn đã chọn, sau đó thiết lập đề.'}</p>
        </Panel></aside>
          </div>
        </div>
      )}
      {!create && (user.role === 'TECHNICIAN' ? <AdminExamManagement /> : loading ? (
        <TableSkeleton />
      ) : (
        <Panel title={`${statusFilter ? exams.filter((exam) => exam.status === statusFilter).length : exams.length} kỳ thi`}>
          <ExamManagementTable items={statusFilter ? exams.filter((exam) => exam.status === statusFilter) : exams} admin={false} onChanged={() => void refresh()} basePath={basePath} />
        </Panel>
      ))}
    </>
  );
}
