import { RichContent } from '../../rich-text';
import { useEffect, useRef, useState } from 'react';
import { AlertCircle, AlertTriangle, ArrowRight, CheckCircle2, ChevronLeft, ChevronRight, FileQuestion, Layers3, Plus, RefreshCw, Save, Search, Send, ShieldCheck, UserMinus, UserRound, Users, X } from 'lucide-react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { ExamRoster } from '../../ExamRoster';
import { DeleteDraftExamButton, ExamLifecycleActions } from '../../ExamLifecycle';
import { ExamMonitoringPanel } from '../../AdminExams';
import { getExamDisplayStatus } from '../../exam-status';
import { api, ApiRequestError, isUnavailableResource, scheduleConflicts } from '../../api';
import { examCalendarError, examDateLimits } from './examCalendar';
import { difficultyLabel, formatDate, localDateTime, normalizeIntegerInput, scheduleModeLabel } from '../../format';
import { ExamWizardProgress } from './Exams';
import { IntegrityPanel, ProctoringPolicyEditor } from './IntegrityPanel';
import type { ClassRoom, ErrorProp, Exam, ExamRule, Question, Semester, Subject, User } from '../../types';
import { Badge, CollapsibleSection, DashboardSkeleton, Empty, Field, LimitedInput, Modal, Notice, Panel } from '../../ui';
import { useLatest } from '../../hooks';
import { ExamExportButton } from '../../DataTransfer';
import { PaperEditor, type PaperItem } from './PaperEditor';

const cleanDraft = { info: false, rules: false, questions: false, assignments: false, author: false, questionCount: false };

export function ExamDetail({ setError, user }: ErrorProp & { user: User }) {
  const { examId = '' } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const basePath = user.role === 'TECHNICIAN' ? '/admin/exams' : '/lecturer/exams';
  const [exam, setExam] = useState<Exam | null>(null);
  const [subjects, setSubjects] = useState<Subject[]>([]);
  const [classes, setClasses] = useState<ClassRoom[]>([]);
  const [questions, setQuestions] = useState<Question[]>([]);
  const [questionCache, setQuestionCache] = useState<Record<string, Question>>({});
  const [rules, setRules] = useState<ExamRule[]>([]);
  const [selectedQuestions, setSelectedQuestions] = useState<Record<string, number>>({});
  const [questionsPerAttempt, setQuestionsPerAttempt] = useState('');
  const [assignedClasses, setAssignedClasses] = useState<string[]>([]);
  const [authorOptions, setAuthorOptions] = useState<{ id: string; displayName: string; email: string; sections: string[] }[] | null>(null);
  const [authorDraft, setAuthorDraft] = useState('');
  const [scopePreview, setScopePreview] = useState<{ sectionCount: number; candidateCount: number; sections?: { id: string; code: string; name: string; _count: { enrollments: number } }[]; candidates: { id: string; name: string; code: string | null; email: string; sources: string[] }[] } | null>(null);
  const [candidateSearch, setCandidateSearch] = useState('');
  const [candidatePage, setCandidatePage] = useState(1);
  const [publishPreview, setPublishPreview] = useState<{ token: string; sectionCount: number; questionCount: number; candidateCount: number; candidates: { id: string; name: string; code: string | null; email: string }[] } | null>(null);
  const [publishQualityIssues, setPublishQualityIssues] = useState<{ questionId: string; message: string }[]>([]);
  const [showAllQualityIssues, setShowAllQualityIssues] = useState(false);
  const [qualityQuestion, setQualityQuestion] = useState<string | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewRevision, setPreviewRevision] = useState(0);
  const [dirty, setDirty] = useState(cleanDraft);
  const dirtyRef = useRef(dirty);
  const draftVersion = useRef('');
  const [draftChanged, setDraftChanged] = useState(false);
  const [step, setStep] = useState<number>(() => { const requested = Number(new URLSearchParams(location.search).get('step') ?? location.state?.wizardStart ?? 1); return requested >= 1 && requested <= 4 ? requested : 1; });
  const [selectionMode, setSelectionMode] = useState<'AUTO' | 'MANUAL'>('AUTO');
  const [availableByDifficulty, setAvailableByDifficulty] = useState<Record<string, number>>({});
  const [infoDraft, setInfoDraft] = useState({ title: '', subjectId: '', semesterId: '', opensAt: '', closesAt: '', durationMinutes: '60', maxAttempts: '1', mode: 'SYNCHRONOUS' as 'SYNCHRONOUS' | 'ASYNCHRONOUS' });
  const [generateConfirm, setGenerateConfirm] = useState(false);
  const [pinnedQuestions, setPinnedQuestions] = useState<Record<string, boolean>>({});
  const [publishConfirm, setPublishConfirm] = useState(false);
  const [publishConflict, setPublishConflict] = useState<ApiRequestError | null>(null);
  const [questionPage, setQuestionPage] = useState(1);
  const [questionSearch, setQuestionSearch] = useState('');
  const [questionDifficulty, setQuestionDifficulty] = useState('');
  const [selectedOnly, setSelectedOnly] = useState(false);
  const [questionPagination, setQuestionPagination] = useState({ page: 1, limit: 25, total: 0, pageCount: 1 });
  const [loading, setLoading] = useState(true);
  const [unavailable, setUnavailable] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const publishInFlight = useRef(false);
  const refreshSequence = useRef(0);
  function changeDirty(key: keyof typeof dirty, value: boolean) {
    const next = { ...dirtyRef.current, [key]: value };
    dirtyRef.current = next;
    setDirty(next);
  }
  function goStep(next: number) {
    if (Object.values(dirtyRef.current).some(Boolean)) { setError('Hãy lưu các thay đổi trước khi chuyển bước.'); return; }
    setStep(next);
    navigate(`${basePath}/${examId}?step=${next}`);
  }
  useEffect(() => { const requested = Number(new URLSearchParams(location.search).get('step')); if (requested >= 1 && requested <= 4) setStep(requested); }, [location.search]);
  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => { if (Object.values(dirtyRef.current).some(Boolean)) { event.preventDefault(); event.returnValue = ''; } };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, []);
  async function refresh() {
    const sequence = ++refreshSequence.current;
    let loadedDetail = false;
    try {
      const detail = await api<Exam>(`/exams/${examId}`);
      loadedDetail = true;
      const [subjectData, classData, questionData] = await Promise.all([
        api<{ items: Subject[] }>('/subjects'),
        api<{ items: ClassRoom[] }>('/classes'),
        // Kỹ thuật viên không soạn đề nên không tải ngân hàng câu hỏi.
        user.role === 'TECHNICIAN' ? Promise.resolve({ items: [] as Question[], pagination: undefined }) : api<{ items: Question[]; pagination?: typeof questionPagination }>(`/questions?limit=25&page=${questionPage}&status=APPROVED&subjectId=${detail.subjectId}&search=${encodeURIComponent(questionSearch)}&difficulty=${questionDifficulty}`),
      ]);
      if (sequence !== refreshSequence.current) return;
      if (exam?.id === examId && draftVersion.current && Date.parse(detail.updatedAt) < Date.parse(draftVersion.current)) return;
      setExam(detail);
      setUnavailable(false);
      if (!Object.values(dirtyRef.current).some(Boolean)) draftVersion.current = detail.updatedAt;
      if (!dirtyRef.current.info) setInfoDraft({ title: detail.title, subjectId: detail.subjectId ?? '', semesterId: detail.semesterId ?? '', opensAt: localDateTime(new Date(detail.opensAt)), closesAt: localDateTime(new Date(detail.closesAt)), durationMinutes: String(Math.round((detail.durationSeconds ?? 3600) / 60)), maxAttempts: String(detail.maxAttempts ?? 1), mode: detail.mode ?? 'SYNCHRONOUS' });
      setSubjects(subjectData.items);
      setClasses(classData.items);
      setQuestions(questionData.items);
      setQuestionCache((current) => Object.fromEntries([...Object.values(current), ...(detail.selections ?? []).map((item) => item.question), ...questionData.items].map((question) => [question.id, question])));
      setQuestionPagination(questionData.pagination ?? { page: 1, limit: 100, total: questionData.items.length, pageCount: 1 });
      if (!dirtyRef.current.rules) setRules(
        detail.rules?.length ? detail.rules.map((rule) => ({
          ...rule,
          count: Number(rule.count),
          weight: Number(rule.weight),
        })) : [{ difficulty: 'EASY', count: 1, weight: 1 }],
      );
      if (!dirtyRef.current.questions) {
        setSelectedQuestions(Object.fromEntries((detail.selections ?? []).map((item) => [item.questionId, Number(item.weight)])));
        setPinnedQuestions(Object.fromEntries((detail.selections ?? []).filter((item) => item.pinned).map((item) => [item.questionId, true])));
      }
      if (!dirtyRef.current.questionCount) setQuestionsPerAttempt(detail.questionsPerAttempt == null ? '' : String(detail.questionsPerAttempt));
      if (!dirtyRef.current.assignments) setAssignedClasses((detail.scopes ?? []).map((item) => item.sectionId));
      if (!dirtyRef.current.author) setAuthorDraft(detail.authorId ?? '');
      if (user.role === 'TECHNICIAN' && detail.type === 'CENTRALIZED' && detail.status === 'DRAFT') {
        try { const options = await api<{ items: { id: string; displayName: string; email: string; sections: string[] }[] }>(`/exams/${examId}/author-options`); if (sequence === refreshSequence.current) setAuthorOptions(options.items); }
        catch (error) { if (sequence === refreshSequence.current) { setAuthorOptions(null); setError(`Không tải được danh sách giảng viên: ${(error as Error).message}`); } }
      }
      if (detail.status === 'DRAFT' && detail.type && detail.semesterId && !dirtyRef.current.assignments) {
        try { const scope = await api<{ sectionCount: number; candidateCount: number; candidates: { id: string; name: string; code: string | null; email: string; sources: string[] }[] }>(`/exams/${examId}/scope-preview`); if (sequence === refreshSequence.current) setScopePreview(scope); }
        catch (error) { if (sequence === refreshSequence.current) { setScopePreview(null); setError(`Không tải được phạm vi kỳ thi: ${(error as Error).message}`); } }
      }
    } catch (error) {
      if (sequence === refreshSequence.current) {
        setExam(null);
        setUnavailable(!loadedDetail && isUnavailableResource(error));
      }
    } finally {
      if (sequence === refreshSequence.current) setLoading(false);
    }
  }
  useEffect(() => {
    setLoading(true);
    setExam(null);
    setScopePreview(null);
    setPublishPreview(null);
    setQuestionCache({});
    setAuthorOptions(null);
    dirtyRef.current = cleanDraft;
    setDirty(dirtyRef.current);
    setDraftChanged(false);
    draftVersion.current = '';
  }, [examId]);
  const refreshRef = useLatest(refresh);
  useEffect(() => {
    void refreshRef.current();
  }, [examId, questionPage, questionSearch, questionDifficulty, refreshRef]);
  useEffect(() => {
    if (step !== 4 || !exam || exam.status !== 'DRAFT' || !canEditPaperFor(exam, user) || dirty.rules || dirty.questions || dirty.questionCount || dirty.assignments) { setPublishPreview(null); return; }
    let cancelled = false;
    setPreviewLoading(true);
    setPublishQualityIssues([]);
    setShowAllQualityIssues(false);
    void api<typeof publishPreview>(`/exams/${examId}/publish-preview`)
      .then((data) => { if (!cancelled) setPublishPreview(data); })
      .catch((error: Error) => {
        if (cancelled) return;
        setPublishPreview(null);
        if (error instanceof ApiRequestError && error.code === 'EXAM_QUESTION_QUALITY') {
          const details = error.details as { issues: typeof publishQualityIssues };
          setPublishQualityIssues(details.issues);
        } else setError(`Chưa thể công bố: ${error.message}`);
      }).finally(() => { if (!cancelled) setPreviewLoading(false); });
    return () => { cancelled = true; };
  }, [step, exam, user, dirty.info, dirty.rules, dirty.questions, dirty.questionCount, dirty.assignments, examId, previewRevision, setError]);
  useEffect(() => {
    if (step !== 3 || !qualityQuestion) return;
    const row = document.getElementById(`selected-question-${qualityQuestion}`);
    row?.focus();
    row?.scrollIntoView({ block: 'center' });
    setQualityQuestion(null);
  }, [step, qualityQuestion]);
  useEffect(() => {
    if (!exam?.subjectId || user.role === 'TECHNICIAN') return;
    let cancelled = false;
    const base = `subjectId=${exam.subjectId}`;
    void Promise.all(['EASY', 'MEDIUM', 'HARD'].map((difficulty) => api<{ pagination: { total: number } }>(`/questions?${base}&status=APPROVED&difficulty=${difficulty}&limit=1`)))
      .then((responses) => { if (!cancelled) setAvailableByDifficulty(Object.fromEntries(['EASY', 'MEDIUM', 'HARD'].map((difficulty, index) => [difficulty, responses[index].pagination.total]))); })
      .catch(() => { if (!cancelled) setAvailableByDifficulty({}); });
    return () => { cancelled = true; };
  }, [exam?.subjectId, examId, user.role]);
  const subject = subjects.find((item) => item.id === exam?.subjectId);
  const approved = (selectedOnly ? Object.keys(selectedQuestions).map((id) => questionCache[id]).filter((item): item is Question => Boolean(item)) : questions).filter(
    (question) => question.subjectId === exam?.subjectId && question.status === 'APPROVED',
  );
  const eligibleClasses = classes.filter((item) => item.subjectId === exam?.subjectId && item.semesterId === exam?.semesterId);
  const infoPairs = classes.filter((item) => item.subjectId && item.semesterId && item.semester?.mappingVerified);
  const dateLimits = examDateLimits(infoPairs.find((item) => item.semesterId === infoDraft.semesterId)?.semester, true);
  async function saveDraft<T extends { updatedAt: string }>(path: string, method: 'PATCH' | 'PUT' | 'POST', body: object) {
    const saved = await api<T>(`/exams/${examId}${path}`, {
      method, body: JSON.stringify({ ...body, expectedUpdatedAt: draftVersion.current }),
    });
    draftVersion.current = saved.updatedAt;
    return saved;
  }
  function handleDraftError(error: unknown, message = (error as Error).message) {
    if (error instanceof ApiRequestError && error.code === 'EXAM_CHANGED') setDraftChanged(true);
    setError(message);
  }
  async function reloadDraft() {
    if (Object.values(dirtyRef.current).some(Boolean) && !window.confirm('Tải bản mới sẽ bỏ các thay đổi chưa lưu. Bạn có muốn tiếp tục?')) return;
    dirtyRef.current = cleanDraft;
    setDirty(cleanDraft);
    setDraftChanged(false);
    setError('');
    await refresh();
  }
  async function run(action: () => Promise<unknown>, message: string, savedKeys: (keyof typeof dirty)[] = []) {
    setBusy(true);
    setNotice('');
    try {
      await action();
      for (const key of savedKeys) changeDirty(key, false);
      await refresh();
      setPublishPreview(null);
      setNotice(message);
    } catch (error) {
      handleDraftError(error);
    } finally {
      setBusy(false);
    }
  }
  async function saveRules(generate = false, overwriteConfirmed = false) {
    if (!rules.length) return setError('Hãy thêm ít nhất một điều kiện cho ma trận đề');
    if (rules.some((rule) => Number(rule.count) > (availableByDifficulty[rule.difficulty] ?? 0))) return setError('Ma trận yêu cầu nhiều câu hơn số câu đã duyệt đang có. Hãy giảm số câu ở mức độ thiếu.');
    // Chỉ hỏi khi có câu không ghim sẽ bị bốc lại; câu ghim luôn được giữ.
    if (generate && Object.keys(selectedQuestions).some((id) => !pinnedQuestions[id]) && !overwriteConfirmed) { setGenerateConfirm(true); return; }
    setBusy(true);
    try {
      // Ghim/trọng số vừa sửa phải lưu trước để lần chọn tự động biết câu nào cần giữ.
      if (generate && dirtyRef.current.questions && Object.keys(selectedQuestions).length) {
        await saveDraft('/questions', 'PUT', { questions: Object.entries(selectedQuestions).map(([questionId, weight]) => ({ questionId, weight: Number(weight), pinned: Boolean(pinnedQuestions[questionId]) })) });
        changeDirty('questions', false);
      }
      const savedRules = rules.map(({ difficulty, count, weight }) => ({ difficulty, count: Number(count), weight: Number(weight) }));
      const saved = await saveDraft('/rules', 'PUT', { rules: savedRules });
      setExam((current) => current ? { ...current, rules: savedRules, updatedAt: saved.updatedAt } : current);
      changeDirty('rules', false);
      setError('');
      let kept = 0;
      if (generate) {
        try { const result = await saveDraft<{ count: number; pinned: number; droppedPinned: number; updatedAt: string }>('/generate', 'POST', {}); kept = result.pinned; changeDirty('questions', false); if (result.droppedPinned) setError(`${result.droppedPinned} câu ghim không còn được duyệt nên đã bị bỏ khỏi đề.`); }
        catch (error) {
          handleDraftError(error, `Đã lưu ma trận. Chưa chọn lại được câu hỏi. ${(error as Error).message}`);
          if (!(error instanceof ApiRequestError && error.code === 'EXAM_CHANGED')) await refresh();
          return;
        }
      }
      await refresh();
      setNotice(generate ? (kept ? `Đã giữ ${kept} câu ghim và chọn tự động phần còn lại.` : 'Đã lưu ma trận và chọn câu hỏi phù hợp.') : 'Đã lưu ma trận đề.');
    } catch (error) { handleDraftError(error); }
    finally { setBusy(false); }
  }
  async function saveQuestions() {
    const items = Object.entries(selectedQuestions).map(([questionId, weight]) => ({
      questionId,
      weight: Number(weight),
      pinned: Boolean(pinnedQuestions[questionId]),
    }));
    if (items.some((item) => !(item.weight > 0))) return setError('Trọng số mỗi câu phải lớn hơn 0');
    if (!items.length) return setError('Hãy chọn ít nhất một câu hỏi');
    await run(
      () => saveDraft('/questions', 'PUT', { questions: items }),
      'Đã lưu danh sách câu hỏi.',
      ['questions'],
    );
  }
  async function savePaperSize() {
    const count = questionsPerAttempt === '' ? null : Number(questionsPerAttempt);
    const poolSize = exam?.selections?.length ?? 0;
    if (count !== null && (!Number.isInteger(count) || count < 1 || count > poolSize))
      return setError(`Số câu mỗi đề phải từ 1 đến ${poolSize}.`);
    setError('');
    await run(() => saveDraft('/questions-per-attempt', 'PUT', { questionsPerAttempt: count }), 'Đã lưu số câu mỗi đề.', ['questionCount']);
  }
  async function replaceQuestion(questionId: string) {
    await run(() => saveDraft('/questions/replace', 'POST', { questionId }), 'Đã đổi sang câu khác cùng độ khó.');
  }
  function resetPaper() {
    const selections = exam?.selections ?? [];
    setSelectedQuestions(Object.fromEntries(selections.map((item) => [item.questionId, Number(item.weight)])));
    setPinnedQuestions(Object.fromEntries(selections.filter((item) => item.pinned).map((item) => [item.questionId, true])));
    changeDirty('questions', false);
  }
  function changePaper(next: PaperItem[]) {
    changeDirty('questions', true);
    setQuestionCache((current) => ({ ...current, ...Object.fromEntries(next.map((item) => [item.question.id, item.question])) }));
    setSelectedQuestions(Object.fromEntries(next.map((item) => [item.question.id, item.weight])));
    setPinnedQuestions(Object.fromEntries(next.filter((item) => item.pinned).map((item) => [item.question.id, true])));
  }
  async function saveAssignments() {
    if (exam?.type === 'CLASS_BASED' && assignedClasses.length !== 1) return setError('Hãy chọn đúng một lớp học phần cho kỳ thi');
    await run(
      () => saveDraft('/scope', 'PUT', { sectionIds: exam?.type === 'CENTRALIZED' ? [] : assignedClasses }),
      exam?.type === 'CENTRALIZED' ? 'Đã tính phạm vi tập trung tự động.' : 'Đã lưu lớp dự thi.',
      ['assignments'],
    );
  }
  async function saveAuthor(authorId: string | null) {
    await run(() => saveDraft('/author', 'PUT', { authorId }), authorId ? 'Đã giao giảng viên ra đề.' : 'Đã gỡ giảng viên ra đề.', ['author']);
  }
  async function saveInfo() {
    if (!exam) return;
    const semester = infoPairs.find((item) => item.semesterId === infoDraft.semesterId)?.semester;
    const changedSchedule = exam.mode !== infoDraft.mode || exam.semesterId !== infoDraft.semesterId
      || localDateTime(new Date(exam.opensAt)) !== infoDraft.opensAt || localDateTime(new Date(exam.closesAt)) !== infoDraft.closesAt
      || Number(infoDraft.durationMinutes) * 60 !== exam.durationSeconds;
    const calendarError = examCalendarError(infoDraft.opensAt, infoDraft.closesAt, infoDraft.durationMinutes, infoDraft.mode, semester, changedSchedule);
    if (calendarError) return setError(calendarError);
    await run(() => saveDraft('', 'PATCH', {
      subjectId: infoDraft.subjectId, semesterId: infoDraft.semesterId, type: exam.type,
      title: infoDraft.title.trim(),
      opensAt: localDateTime(new Date(exam.opensAt)) === infoDraft.opensAt ? exam.opensAt : new Date(infoDraft.opensAt).toISOString(),
      closesAt: localDateTime(new Date(exam.closesAt)) === infoDraft.closesAt ? exam.closesAt : new Date(infoDraft.closesAt).toISOString(),
      durationSeconds: Number(infoDraft.durationMinutes) * 60, mode: infoDraft.mode, maxAttempts: infoDraft.mode === 'SYNCHRONOUS' ? 1 : Number(infoDraft.maxAttempts),
      shuffleQuestions: exam.shuffleQuestions, shuffleOptions: exam.shuffleOptions,
    }), 'Đã lưu thông tin kỳ thi.', ['info']);
  }
  function updateInfoSchedule(patch: Partial<typeof infoDraft>) {
    const next = { ...infoDraft, ...patch };
    if (next.mode === 'SYNCHRONOUS' && next.opensAt && Number(next.durationMinutes) > 0) {
      const close = new Date(new Date(next.opensAt).getTime() + Number(next.durationMinutes) * 60000);
      if (Number.isFinite(close.getTime())) next.closesAt = localDateTime(close);
    }
    changeDirty('info', true);
    setInfoDraft(next);
  }
  async function confirmPublish(confirmedConflict = false) {
    if (publishInFlight.current || busy || !publishPreview || dirty.info || dirty.rules || dirty.questions || dirty.questionCount || dirty.assignments) return;
    publishInFlight.current = true;
    setError('');
    setBusy(true);
    try {
      await api(`/exams/${examId}/publish`, { method: 'POST', body: JSON.stringify({ previewToken: publishPreview.token, ...(confirmedConflict ? { confirmScheduleConflicts: true } : {}) }) });
      setPublishConfirm(false);
      setPublishConflict(null);
      await refresh();
      setNotice('Đã công bố kỳ thi và chốt danh sách dự thi.');
    } catch (error) {
      if (!confirmedConflict && error instanceof ApiRequestError && (error.code === 'EXAM_SCHEDULE_CONFLICT' || error.code === 'LECTURER_SCHEDULE_CONFLICT')) {
        setPublishConfirm(false);
        setPublishConflict(error);
        return;
      }
      setPublishConflict(null);
      try {
        const latest = await api<Exam>(`/exams/${examId}`);
        if (latest.status === 'PUBLISHED') { setPublishConfirm(false); await refresh(); setNotice('Kỳ thi đã được công bố.'); return; }
      } catch { /* Preserve the original publish error if status cannot be checked. */ }
      setPublishConfirm(false);
      setPublishPreview(null);
      setError(`Công bố chưa hoàn tất: ${(error as Error).message}. Hãy kiểm tra lại dữ liệu rồi xem trước lần nữa.`);
    } finally { publishInFlight.current = false; setBusy(false); }
  }
  function cancelConflictingPublish() {
    if (busy) return;
    setPublishConflict(null);
    setError('Chưa công bố vì trùng lịch thi');
  }
  if (loading || (exam && exam.id !== examId)) return <DashboardSkeleton />;
  if (unavailable) return <><Empty icon={AlertCircle} title="Không tìm thấy kỳ thi hoặc bạn không có quyền xem" /><Link className="button secondary" to={basePath}>Quay về danh sách kỳ thi</Link></>;
  if (!exam) return <><Empty icon={AlertCircle} title="Không tải được kỳ thi" text="Kiểm tra kết nối và tải lại trang để thử lại." /><button className="button secondary" onClick={() => { setLoading(true); void refresh(); }}>Tải lại</button></>;
  const locked = exam.status !== 'DRAFT';
  // Người tạo sửa thông tin/phạm vi; người soạn đề (GV tạo kỳ thi theo lớp hoặc GV được giao kỳ thi tập trung) soạn đề và công bố.
  const isOrganizer = exam.creatorId === user.id;
  const canEditPaper = canEditPaperFor(exam, user);
  const organizerAdmin = user.role === 'TECHNICIAN';
  const centralizedSections = scopePreview?.sections ?? [];
  const matrixQuestionCount = rules.reduce((sum, rule) => sum + Number(rule.count || 0), 0);
  const matrixWeightedPoints = rules.reduce((sum, rule) => sum + Number(rule.count || 0) * Number(rule.weight || 0), 0);
  const visibleCandidates = (scopePreview?.candidates ?? []).filter((candidate) => `${candidate.name} ${candidate.code ?? ''} ${candidate.email} ${candidate.sources.join(' ')}`.toLocaleLowerCase().includes(candidateSearch.toLocaleLowerCase()));
  return (
    <>
      <div className="exam-builder-page">
      <button type="button" className="exam-builder-back" onClick={() => { if (Object.values(dirtyRef.current).some(Boolean)) { setError('Hãy lưu các thay đổi trước khi rời kỳ thi.'); return; } navigate(basePath); }}><ChevronLeft size={17}/> Kỳ thi</button>
      <div className="exam-builder-title"><h1>{locked ? exam.title : exam.type === 'CENTRALIZED' ? (isOrganizer ? 'Tạo kỳ thi tập trung' : 'Ra đề kỳ thi tập trung') : 'Tạo kỳ thi theo lớp học phần'}</h1>{!locked && isOrganizer && <DeleteDraftExamButton exam={exam} onDeleted={() => { dirtyRef.current = cleanDraft; navigate(basePath); }} />}</div>
      {!locked && <ExamWizardProgress step={step} onStepChange={goStep} scopeLabel={exam.type === 'CENTRALIZED' ? 'Phạm vi dự thi' : 'Lớp dự thi'} paperLabel={organizerAdmin ? 'Giao ra đề' : 'Thiết lập đề'}/>}
      {!locked && exam.type === 'CENTRALIZED' && !isOrganizer && <Notice tone="info">Kỹ thuật viên {exam.creator?.displayName ?? ''} giao bạn ra đề kỳ thi tập trung này. Thông tin và phạm vi dự thi do Kỹ thuật viên quản lý; bạn thiết lập đề và công bố.</Notice>}
      {draftChanged && <Notice tone="warning">Kỳ thi đã thay đổi. Các chỉnh sửa chưa lưu vẫn còn. <button type="button" className="button secondary small" disabled={busy} onClick={() => void reloadDraft()}>Tải bản mới</button></Notice>}
      {notice && (
        <Notice tone="success" onClose={() => setNotice('')}>
          {notice}
        </Notice>
      )}
      {locked && <ExamLifecycleActions key={exam.id} exam={exam} admin={user.role === 'TECHNICIAN'} onChanged={() => { if (user.role === 'TECHNICIAN') navigate(basePath); else void refresh(); }} />}
      {locked && <div className="exam-detail-summary">
        <span>
          <strong>{exam.type === 'CENTRALIZED' ? 'Tập trung' : 'Theo lớp học phần'}</strong>
        </span>
        <span>
          <strong>{scheduleModeLabel(exam.mode)}</strong>
        </span>
        <span>
          <strong>{exam.questions?.length ?? exam.selections?.length ?? 0}</strong> câu hỏi
        </span>
        <span>
          <strong>{exam.scopes?.length ?? 0}</strong> lớp học phần
        </span>
        {exam.type === 'CENTRALIZED' && <span>Ra đề: <strong>{exam.author?.displayName ?? '—'}</strong></span>}
        <span>
          <strong>{Math.round((exam.durationSeconds ?? 0) / 60)}</strong> phút
        </span>
        {exam.mode === 'ASYNCHRONOUS' && (
          <span>
            <strong>{exam.maxAttempts ?? 1}</strong> lượt tối đa
          </span>
        )}
        {exam.status === 'PUBLISHED' ? <><span className="exam-published-label">Đã công bố</span><Badge value={getExamDisplayStatus(exam)} /></> : <Badge value={exam.status ?? 'DRAFT'} />}
        {exam.publishedAt && <span>Đã công bố {formatDate(exam.publishedAt)}</span>}
      </div>}
      {locked ? (
        <>
        <Notice tone="info">
          Kỳ thi đã công bố. Cấu hình đề được khóa để bảo toàn nội dung đã giao.
        </Notice>
        <CollapsibleSection title="Đề thi đã chốt" summary={`${exam.questions?.length ?? 0} câu · tổng trọng số ${(exam.questions ?? []).reduce((sum, q) => sum + Number(q.weight), 0)} · ${['EASY', 'MEDIUM', 'HARD'].map((d) => `${difficultyLabel(d)} ${(exam.questions ?? []).filter((q) => q.difficultySnapshot === d).length}`).join(' · ')}`}>
          <div className="exam-snapshot-head"><p className="muted">Cấu hình lấy từ bản chụp tại thời điểm công bố.</p>{!!exam.questions?.length && <ExamExportButton examId={exam.id} examTitle={exam.title} className="button secondary small" />}</div>
          <div className="exam-published-questions">{exam.questions?.map((question, index) => <article key={question.id}><strong className="exam-question-stem"><span>{index + 1}.</span> <RichContent html={question.contentHtml} text={question.content} /></strong><small>{difficultyLabel(question.difficultySnapshot)} · Trọng số {question.weight}</small>{question.options?.length > 0 && <ol type="A">{question.options.map((option) => <li key={option.id}><RichContent html={option.contentHtml} text={option.content} /></li>)}</ol>}</article>)}</div>
        </CollapsibleSection>
        <CollapsibleSection title="Danh sách thí sinh dự thi" summary={`${exam._count?.candidates ?? 0} thí sinh`}><ExamRoster examId={examId} opensAt={exam.opensAt} /></CollapsibleSection>
        {user.role === 'TECHNICIAN' && exam.status !== 'DRAFT' && <CollapsibleSection title="Tình trạng làm bài" summary="Số thí sinh chưa bắt đầu, đang làm, đã nộp" defaultOpen><ExamMonitoringPanel examId={examId} /></CollapsibleSection>}
        <CollapsibleSection title="Giám sát chống gian lận" summary="Theo dõi trực tiếp, cờ nghi vấn, cặp nghi thông đồng, xét duyệt" defaultOpen><IntegrityPanel examId={examId} setError={setError} /></CollapsibleSection>
        </>
      ) : (
        <>
{step === 1 && !isOrganizer && <div className="exam-builder-grid"><Panel title="Thông tin kỳ thi"><div className="exam-review-rows"><div><span>Tên kỳ thi</span><strong>{exam.title}</strong></div><div><span>Môn học</span><strong>{subject?.name}</strong></div><div><span>Học kỳ</span><strong>{exam.semester?.name}</strong></div><div><span>Loại kỳ thi</span><strong>Tập trung</strong></div><div><span>Lịch thi</span><strong>{scheduleModeLabel(exam.mode)}</strong></div><div><span>Giờ mở</span><strong>{formatDate(exam.opensAt)}</strong></div><div><span>Giờ đóng</span><strong>{formatDate(exam.closesAt)}</strong></div><div><span>Thời lượng</span><strong>{Math.round((exam.durationSeconds ?? 0) / 60)} phút</strong></div><div><span>Người tổ chức</span><strong>{exam.creator?.displayName ?? '—'}</strong></div></div><div className="form-actions"><button type="button" className="button primary" onClick={() => goStep(2)}>Tiếp tục <ChevronRight size={17}/></button></div></Panel></div>}
{step === 1 && isOrganizer && <div className="exam-builder-grid"><Panel title="Thông tin kỳ thi"><div className="form-grid columns exam-create-form"><Field label="Tên kỳ thi"><LimitedInput aria-label="Tên kỳ thi" maxLength={200} value={infoDraft.title} onChange={(event) => { changeDirty('info', true); setInfoDraft({ ...infoDraft, title: event.target.value }); }}/></Field><Field label="Môn học"><select value={infoDraft.subjectId} onChange={(event) => { const nextSubjectId = event.target.value; const first = infoPairs.find((item) => item.subjectId === nextSubjectId); changeDirty('info', true); setInfoDraft({ ...infoDraft, subjectId: nextSubjectId, semesterId: first?.semesterId ?? '' }); }}><option value="">Chọn môn học</option>{subjects.filter((item) => infoPairs.some((pair) => pair.subjectId === item.id)).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></Field><Field label="Học kỳ"><select value={infoDraft.semesterId} onChange={(event) => { changeDirty('info', true); setInfoDraft({ ...infoDraft, semesterId: event.target.value }); }}><option value="">Chọn học kỳ</option>{[...new Map(infoPairs.filter((item) => item.subjectId === infoDraft.subjectId).map((item) => [item.semesterId, item.semester])).values()].filter((item): item is Semester => Boolean(item)).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></Field><Field label="Loại kỳ thi"><input value={exam.type === 'CLASS_BASED' ? 'Theo lớp học phần' : 'Tập trung'} readOnly/></Field><Field label="Lịch thi"><select value={infoDraft.mode} onChange={(event) => { updateInfoSchedule({ mode: event.target.value as typeof infoDraft.mode }); }}><option value="SYNCHRONOUS">Thi đồng loạt</option><option value="ASYNCHRONOUS">Thi linh hoạt</option></select></Field><Field label="Thời lượng (phút)"><input type="number" min="1" max="480" value={infoDraft.durationMinutes} onChange={(event) => { updateInfoSchedule({ durationMinutes: normalizeIntegerInput(event.target.value) }); }}/></Field>{infoDraft.mode === 'ASYNCHRONOUS' && <Field label="Số lượt tối đa"><input type="number" min="1" value={infoDraft.maxAttempts} onChange={(event) => { changeDirty('info', true); setInfoDraft({ ...infoDraft, maxAttempts: normalizeIntegerInput(event.target.value) }); }}/></Field>}<Field label="Thời gian mở"><input type="datetime-local" {...dateLimits} value={infoDraft.opensAt} onChange={(event) => { updateInfoSchedule({ opensAt: event.target.value }); }}/></Field><Field label="Thời gian đóng"><input type="datetime-local" {...dateLimits} readOnly={infoDraft.mode === 'SYNCHRONOUS'} value={infoDraft.closesAt} onChange={(event) => { changeDirty('info', true); setInfoDraft({ ...infoDraft, closesAt: event.target.value }); }}/></Field>{(infoDraft.subjectId !== exam.subjectId || infoDraft.semesterId !== exam.semesterId) && <Notice tone="info">Đổi môn học hoặc học kỳ có thể làm câu hỏi và lớp dự thi không còn phù hợp. Khi đã chọn đề hoặc phạm vi, hãy xóa các lựa chọn đó trước khi đổi.</Notice>}<div className="form-actions"><button type="button" className="button secondary" disabled={!dirty.info || busy} onClick={() => void saveInfo()}>Lưu nháp</button><button type="button" className="button primary" disabled={dirty.info || busy} onClick={() => goStep(2)}>Tiếp tục <ChevronRight size={17}/></button></div></div></Panel><aside className="exam-builder-aside"><Panel title="Tóm tắt kỳ thi"><div className="exam-builder-summary-list"><div><span>Tên kỳ thi</span><strong>{exam.title}</strong></div><div><span>Môn học</span><strong>{subject?.name}</strong></div><div><span>Học kỳ</span><strong>{exam.semester?.name}</strong></div><div><span>Trạng thái</span><strong>{dirty.info ? 'Có thay đổi chưa lưu' : 'Đã lưu nháp'}</strong></div></div></Panel></aside></div>}
          {step === 3 && organizerAdmin && <div className="exam-builder-grid">
          <div className="exam-builder-main">
          <Panel title="Giao giảng viên ra đề">
            <p className="muted">Kỹ thuật viên không soạn đề. Chọn một giảng viên đang dạy lớp học phần của môn {subject?.name ?? 'đã chọn'} trong {exam.semester?.name ?? 'học kỳ này'}; giảng viên đó thiết lập đề từ ngân hàng câu đã duyệt và công bố kỳ thi.</p>
            {authorOptions === null ? <p role="status">Đang tải danh sách giảng viên…</p> : authorOptions.length ? <div className="assignment-grid" role="radiogroup" aria-label="Giảng viên ra đề">{authorOptions.map((option) => <label key={option.id} className={authorDraft === option.id ? 'assignment-option selected' : 'assignment-option'}><input type="radio" name="exam-author" checked={authorDraft === option.id} onChange={() => { changeDirty('author', option.id !== exam.authorId); setAuthorDraft(option.id); }} /><span><strong>{option.displayName}</strong><small>{option.email} · Dạy {option.sections.join(', ')}</small></span></label>)}</div> : <Empty icon={UserRound} title="Chưa có giảng viên phù hợp" text="Môn học này chưa có lớp học phần nào trong học kỳ có giảng viên đang hoạt động phụ trách." />}
            {(() => {
              const current = exam.author?.displayName ?? authorOptions?.find((o) => o.id === exam.authorId)?.displayName;
              const next = authorOptions?.find((o) => o.id === authorDraft)?.displayName;
              const changing = Boolean(exam.authorId && authorDraft && authorDraft !== exam.authorId);
              const mode = changing ? 'change' : exam.authorId ? 'current' : authorDraft ? 'ready' : 'empty';
              const kept = exam.selections?.length ?? 0;
              const initials = (name?: string) => (name ?? '?').trim().split(/\s+/).slice(-2).map((w) => w[0]).join('').toUpperCase();
              return <div className="author-assign-bar" data-mode={mode}>
                <div className="author-assign-flow" aria-live="polite">
                  {exam.authorId && <div className={`author-assign-person${changing ? ' is-outgoing' : ''}`}><span className="author-avatar" aria-hidden="true">{initials(current)}</span><span><small>{changing ? 'Đang ra đề' : 'Người ra đề'}</small><strong>{current ?? '—'}</strong></span></div>}
                  {changing && <ArrowRight className="author-assign-arrow" size={18} aria-label="chuyển sang" />}
                  {(changing || !exam.authorId) && (next
                    ? <div className="author-assign-person is-incoming"><span className="author-avatar" aria-hidden="true">{initials(next)}</span><span><small>{changing ? 'Chuyển cho' : 'Sẽ giao cho'}</small><strong>{next}</strong></span></div>
                    : <div className="author-assign-person is-placeholder"><span className="author-avatar" aria-hidden="true"><UserRound size={16} /></span><span><small>Chưa chọn</small><strong>Chọn một giảng viên ở danh sách trên</strong></span></div>)}
                </div>
                <div className="author-assign-actions">
                  {exam.authorId && <button type="button" className="button author-unassign" disabled={busy} onClick={() => void saveAuthor(null)}><UserMinus size={16} aria-hidden="true" />Gỡ người ra đề</button>}
                  <button type="button" className="button primary" disabled={busy || !authorDraft || authorDraft === exam.authorId} onClick={() => void saveAuthor(authorDraft)}><Send size={17} /> {exam.authorId ? 'Đổi người ra đề' : 'Giao ra đề'}</button>
                </div>
                {changing && <p className="author-assign-note"><ShieldCheck size={16} aria-hidden="true" /><span>Đổi người ra đề sẽ giữ nguyên {kept > 0 ? <strong>{kept} câu hỏi</strong> : 'câu hỏi'} đã chọn để giảng viên mới tiếp tục.</span></p>}
              </div>;
            })()}
          </Panel>
          </div>
          <aside className="exam-builder-aside"><Panel title="Tình trạng ra đề">
            <div className="exam-builder-counts"><div><UserRound size={22}/><span>{exam.author ? <><strong>{exam.author.displayName}</strong> đang ra đề</> : <strong>Chưa giao người ra đề</strong>}</span></div><div><FileQuestion size={22}/><span><strong>{exam.selections?.length ?? 0} câu</strong> giảng viên đã chọn</span></div><div><Users size={22}/><span><strong>{scopePreview?.candidateCount ?? exam._count?.candidates ?? 0} thí sinh</strong> dự kiến</span></div></div>
            <div className="exam-builder-aside-actions"><button type="button" className="button secondary" disabled={busy} onClick={() => goStep(2)}><ChevronLeft size={16}/> Phạm vi dự thi</button><button type="button" className="button primary" disabled={busy || !exam.authorId} onClick={() => goStep(4)}>Kiểm tra <ChevronRight size={17}/></button></div>
          </Panel></aside>
          </div>}
          {step === 3 && !organizerAdmin && !canEditPaper && <Notice tone="info">Bạn không phải người ra đề của kỳ thi này.</Notice>}
          {step === 3 && canEditPaper && <div className="exam-builder-grid">
          <div className="exam-builder-main">
          <Panel title="Thông tin kỳ thi"><div className="exam-info-facts">
            <div><span>Môn học</span><strong>{subject?.name ?? 'Môn học'}</strong></div>
            <div><span>Học kỳ</span><strong>{exam.semester?.name ?? 'Học kỳ'}</strong></div>
            <div><span>Loại kỳ thi</span><strong>{exam.type === 'CLASS_BASED' ? 'Theo lớp học phần' : 'Tập trung'}</strong></div>
            <div><span>Lịch thi</span><strong>{exam.mode === 'SYNCHRONOUS' ? 'Thi đồng loạt' : 'Thi linh hoạt'}</strong></div>
          </div></Panel>
          <section className="panel exam-setup-panel">
            <header><div><h2>Thiết lập đề thi</h2><p>Chọn tự động theo ma trận, chọn tay từng câu, hoặc kết hợp: câu chọn tay được ghim, phần còn lại bốc tự động. Sau đó chỉnh trọng số, đổi hoặc sắp xếp từng câu.</p></div>{!!exam.selections?.length && <ExamExportButton examId={exam.id} examTitle={exam.title} className="button secondary small" label={dirty.questions ? 'Xuất đề (bản đã lưu)' : 'Xuất đề'} />}</header>
            <div className="exam-setup-tabs" role="tablist" aria-label="Cách chọn câu hỏi"><button type="button" role="tab" aria-selected={selectionMode === 'AUTO'} className={selectionMode === 'AUTO' ? 'active' : ''} onClick={() => setSelectionMode('AUTO')}>Chọn tự động</button><button type="button" role="tab" aria-selected={selectionMode === 'MANUAL'} className={selectionMode === 'MANUAL' ? 'active' : ''} onClick={() => setSelectionMode('MANUAL')}>Chọn thủ công</button></div>
          <Panel title="Số câu phát cho mỗi thí sinh">
            <div className="form-grid">
              <Field label="Số câu mỗi đề"><input aria-label="Số câu mỗi đề" type="number" min="1" max={exam.selections?.length ?? 0}
                placeholder="Toàn bộ tập đề" value={questionsPerAttempt} disabled={busy || !exam.selections?.length}
                onChange={(event) => { setQuestionsPerAttempt(normalizeIntegerInput(event.target.value)); changeDirty('questionCount', true); }} /></Field>
              <p className="muted">Tập đề {exam.selections?.length ?? 0} câu · mỗi thí sinh nhận {questionsPerAttempt || exam.selections?.length || 0} câu. Để trống để phát toàn bộ tập đề.</p>
              <div className="form-actions"><button type="button" className="button secondary" disabled={busy || !dirty.questionCount || dirty.questions}
                onClick={() => void savePaperSize()}>Lưu số câu mỗi đề</button></div>
              {dirty.questions && <small className="field-help">Lưu danh sách câu hỏi trước khi lưu số câu mỗi đề.</small>}
            </div>
          </Panel>
          {selectionMode === 'AUTO' &&
          <Panel
            title="Ma trận câu hỏi"
            action={
              <button
                className="button secondary small"
                disabled={rules.length >= 3}
                onClick={() =>
                  { changeDirty('rules', true); setRules([
                    ...rules,
                    {
                      difficulty:
                        ['EASY', 'MEDIUM', 'HARD'].find(
                          (value) => !rules.some((rule) => rule.difficulty === value),
                        ) ?? 'MEDIUM',
                      count: 1,
                      weight: 1,
                    },
                  ]); }
                }
              >
                <Plus size={16} /> Thêm điều kiện
              </button>
            }
          >
            {!exam.rules?.length && <p className="muted">Dòng gợi ý chưa được lưu. Chọn số câu và lưu để tạo đề tự động.</p>}
            <div className="rule-list exam-matrix">
              <div className="exam-matrix-head"><span>Mức độ khó</span><span>Số câu hỏi</span><span>Trọng số mỗi câu</span><span>Số câu có sẵn</span><span></span></div>
              {rules.map((rule, index) => (
                <div className="rule-row" key={`${rule.id ?? 'new'}-${index}`}>
                  <Field label="Độ khó">
                    <select
                      value={rule.difficulty}
                      onChange={(event) => {
                        changeDirty('rules', true); setRules(
                          rules.map((item, i) =>
                            i === index ? { ...item, difficulty: event.target.value } : item,
                          ),
                        ); }}
                    >
                      <option value="EASY">Dễ</option>
                      <option value="MEDIUM">Trung bình</option>
                      <option value="HARD">Khó</option>
                    </select>
                  </Field>
                  <Field label="Số câu">
                    <input
                      type="number"
                      min="1"
                      value={rule.count}
                      onChange={(event) => {
                        changeDirty('rules', true); setRules(
                          rules.map((item, i) =>
                            i === index ? { ...item, count: Number(event.target.value) } : item,
                          ),
                        ); }}
                    />
                  </Field>
                  <Field label="Trọng số">
                    <input
                      type="number"
                      min="0.1"
                      step="0.1"
                      value={rule.weight}
                      onChange={(event) => {
                        changeDirty('rules', true); setRules(
                          rules.map((item, i) =>
                            i === index ? { ...item, weight: Number(event.target.value) } : item,
                          ),
                        ); }}
                    />
                  </Field>
                  <span className={Number(rule.count) > (availableByDifficulty[rule.difficulty] ?? 0) ? 'exam-matrix-available insufficient' : 'exam-matrix-available'}>{availableByDifficulty[rule.difficulty] ?? '—'}{Number(rule.count) > (availableByDifficulty[rule.difficulty] ?? 0) && <small> Thiếu {Number(rule.count) - (availableByDifficulty[rule.difficulty] ?? 0)}</small>}</span>
                  <button
                    className="icon-button rule-remove"
                    aria-label="Xóa điều kiện"
                    onClick={() => { changeDirty('rules', true); setRules(rules.filter((_, i) => i !== index)); }}
                  >
                    <X size={17} />
                  </button>
                </div>
              ))}
              {!rules.length && (
                <Empty
                  icon={Layers3}
                  title="Chưa có ma trận"
                  text="Phân bổ số câu và điểm theo từng mức độ khó."
                />
              )}
              {!!rules.length && <div className="exam-matrix-total"><strong>Tổng cộng</strong><strong>{matrixQuestionCount} câu</strong><strong>{matrixWeightedPoints}</strong><span>—</span><span></span></div>}
            </div>
            <div className="form-actions">
              <button
                className="button primary"
                disabled={busy || rules.some((rule) => Number(rule.count) > (availableByDifficulty[rule.difficulty] ?? 0))}
                onClick={() => void saveRules(true)}
              >
                <RefreshCw size={17} /> {Object.keys(selectedQuestions).some((id) => pinnedQuestions[id]) ? 'Lưu và chọn tự động phần còn lại' : 'Lưu và chọn tự động'}
              </button>
            </div>
          </Panel>
          }
          {selectionMode === 'AUTO' && (Object.keys(selectedQuestions).length > 0 || dirty.questions) && <div className="paper-editor-wrap">
            {dirty.rules && <Notice tone="info">Ma trận có thay đổi chưa lưu. Đề bên dưới là đề đã chọn lần trước.</Notice>}
            <PaperEditor
              items={Object.entries(selectedQuestions).map(([id, weight]) => ({ question: questionCache[id], weight, pinned: Boolean(pinnedQuestions[id]) })).filter((item): item is PaperItem => Boolean(item.question))}
              dirty={dirty.questions}
              busy={busy}
              onChange={changePaper}
              onSave={() => void saveQuestions()}
              onReset={resetPaper}
              onReplace={(id) => void replaceQuestion(id)}
            />
            <p className="muted paper-editor-foot">Điểm = tổng trọng số câu đúng / tổng trọng số × 10. Câu ghim được giữ nguyên khi bấm "Lưu và chọn tự động"; muốn chọn tay thêm câu, dùng tab Chọn thủ công (câu chọn tay tự được ghim).{exam.shuffleQuestions || exam.shuffleOptions ? ' Thứ tự câu và phương án vẫn được xáo cho từng thí sinh.' : ''}</p>
          </div>}
          {selectionMode === 'MANUAL' && <Panel title={`Chọn câu hỏi thủ công (${Object.keys(selectedQuestions).length})`}>
            <div className="exam-manual-filters"><div className="searchbox"><Search size={18} aria-hidden="true" /><input aria-label="Tìm câu hỏi đã duyệt" type="search" value={questionSearch} onChange={(event) => { setQuestionSearch(event.target.value); setQuestionPage(1); }} placeholder="Tìm trong câu đã duyệt của môn" /></div><select aria-label="Lọc độ khó" value={questionDifficulty} onChange={(event) => { setQuestionDifficulty(event.target.value); setQuestionPage(1); }}><option value="">Mọi độ khó</option><option value="EASY">Dễ</option><option value="MEDIUM">Trung bình</option><option value="HARD">Khó</option></select><label><input type="checkbox" checked={selectedOnly} onChange={(event) => setSelectedOnly(event.target.checked)}/> Chỉ xem câu đã chọn</label></div>
            <p className="muted">Đã chọn {Object.keys(selectedQuestions).length} câu · Tổng trọng số {Object.values(selectedQuestions).reduce((sum, weight) => sum + Number(weight || 0), 0)}. Điểm = trọng số trả lời đúng / tổng trọng số × 10, làm tròn 2 chữ số.</p>
            <div className="selection-list">
              {approved.map((question) => {
                const checked = selectedQuestions[question.id] !== undefined;
                return (
                  <label
                    className={checked ? 'selection-row selected' : 'selection-row'}
                    key={question.id}
                    id={`selected-question-${question.id}`}
                    tabIndex={-1}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={(event) => {
                        changeDirty('questions', true); setSelectedQuestions((current) => {
                          const next = { ...current };
                          if (event.target.checked) next[question.id] = 1;
                          else delete next[question.id];
                          return next;
                        });
                        // Câu chọn tay được ghim để lần chọn tự động phần còn lại không thay mất.
                        setPinnedQuestions((current) => { const next = { ...current }; if (event.target.checked) next[question.id] = true; else delete next[question.id]; return next; });
                        setQuestionCache((current) => ({ ...current, [question.id]: question })); }}
                    />
                    <span>
                      <strong>{question.content}</strong>
                      <small>{difficultyLabel(question.difficulty)}</small>
                        {question.options?.map((option, index) => <small key={option.id}>{String.fromCharCode(65 + index)}. {option.content}</small>)}
                        {question.explanation && <small>Lời giải: {question.explanation}</small>}
                    </span>
                    {checked && (
                      <input
                        aria-label={`Trọng số ${question.content}`}
                        type="number"
                        min="0.1"
                        step="0.1"
                        value={selectedQuestions[question.id]}
                        onChange={(event) => {
                          changeDirty('questions', true); setSelectedQuestions({
                            ...selectedQuestions,
                            [question.id]: Number(event.target.value),
                          }); }}
                      />
                    )}
                  </label>
                );
              })}
              {!approved.length && (
                <Empty
                  icon={FileQuestion}
                  title="Chưa có câu đã duyệt"
                  text="Duyệt câu hỏi của môn này trước khi tạo đề."
                />
              )}
            </div>
            {questionPagination.pageCount > 1 && <div className="admin-pagination"><span>{questionPagination.total} câu đã duyệt · trang {questionPage}/{questionPagination.pageCount}</span><div><button type="button" className="icon-button" aria-label="Trang câu hỏi trước" disabled={questionPage <= 1} onClick={() => setQuestionPage((page) => page - 1)}><ChevronLeft size={16} /></button><button type="button" className="icon-button" aria-label="Trang câu hỏi sau" disabled={questionPage >= questionPagination.pageCount} onClick={() => setQuestionPage((page) => page + 1)}><ChevronRight size={16} /></button></div></div>}
            {!!approved.length && (
              <button
                className="button primary"
                disabled={busy}
                onClick={() => void saveQuestions()}
              >
                <Save size={17} /> Lưu câu hỏi
              </button>
            )}
          </Panel>}
          </section>
          </div>
          <aside className="exam-builder-aside"><Panel title="Tóm tắt kỳ thi">
            <div className="exam-builder-counts"><div><FileQuestion size={22}/><span><strong>{exam.selections?.length ?? 0} câu</strong> đã lưu</span></div><div><Users size={22}/><span><strong>{exam.scopes?.length ?? 0} lớp</strong> đã lưu</span></div><div><UserRound size={22}/><span><strong>{scopePreview?.candidateCount ?? exam._count?.candidates ?? 0} thí sinh</strong> dự kiến</span></div><div className={dirty.rules || dirty.questions || dirty.questionCount || (selectionMode === 'AUTO' && !exam.rules?.length) ? 'unsaved' : 'saved'}>{dirty.rules || dirty.questions || dirty.questionCount || (selectionMode === 'AUTO' && !exam.rules?.length) ? <AlertCircle size={22}/> : <CheckCircle2 size={22}/>}<span>{dirty.rules || dirty.questions || dirty.questionCount ? 'Có thay đổi chưa lưu' : selectionMode === 'AUTO' && !exam.rules?.length ? 'Ma trận gợi ý chưa lưu' : 'Các thay đổi đã lưu'}</span></div></div>
            <div className="exam-builder-aside-actions"><button type="button" className="button secondary" disabled={busy} onClick={() => void (selectionMode === 'AUTO' ? saveRules() : saveQuestions())}><Save size={16}/> Lưu nháp</button><button type="button" className="button secondary" disabled={busy} onClick={() => goStep(2)}><ChevronLeft size={16}/> {exam.type === 'CENTRALIZED' ? 'Phạm vi dự thi' : 'Lớp dự thi'}</button><button type="button" className="button primary" disabled={busy || dirty.rules || dirty.questions || dirty.questionCount || !exam.selections?.length} onClick={() => goStep(4)}>Kiểm tra <ChevronRight size={17}/></button></div>
          </Panel></aside>
          </div>}
          {step === 2 && <>
          <Panel title={exam.type === 'CENTRALIZED' ? 'Phạm vi tập trung tự động' : 'Chọn lớp học phần'}>
            {scopePreview && <p role="status">Phạm vi đã lưu: {scopePreview.sectionCount} lớp học phần · {scopePreview.candidateCount} sinh viên phân biệt. Hệ thống kiểm tra lại khi công bố.</p>}
            {exam.type === 'CLASS_BASED' && (
              <p className="muted">Các lớp bạn phụ trách khớp với môn {subject?.name ?? 'đã chọn'} và {exam.semester?.name ?? 'học kỳ đã chọn'}. Mỗi kỳ thi chỉ giao cho một lớp học phần.</p>
            )}
            {exam.type === 'CENTRALIZED' && (
              <p className="muted">Hệ thống lấy toàn bộ lớp học phần của đúng môn và học kỳ; danh sách thí sinh được khử trùng lặp khi công bố.</p>
            )}
            {exam.type === 'CENTRALIZED' ? <div className="assignment-grid">
              {centralizedSections.map((item) => <label className="assignment-option selected" key={item.id}><input type="checkbox" disabled checked readOnly /><span><strong>{item.name}</strong><small>{item.code} · {exam.semester?.name ?? ''} - {item._count.enrollments} lượt đăng ký đang học</small></span></label>)}
              {!centralizedSections.length && <Empty icon={Users} title="Chưa có lớp học phần" text="Môn học này chưa có lớp học phần nào trong học kỳ đã chọn." />}
            </div> : <div className="assignment-grid">
              {eligibleClasses.map((item) => (
                <label
                  className={
                    assignedClasses.includes(item.id)
                      ? 'assignment-option selected'
                      : 'assignment-option'
                  }
                  key={item.id}
                >
                  <input
                    type={exam.type === 'CENTRALIZED' ? 'checkbox' : 'radio'}
                    name="exam-section"
                    disabled={exam.type === 'CENTRALIZED'}
                    checked={exam.type === 'CENTRALIZED' || assignedClasses.includes(item.id)}
                    onChange={(event) => {
                      if (!event.target.checked || assignedClasses[0] === item.id) return;
                      changeDirty('assignments', true); setScopePreview(null); setAssignedClasses([item.id]); }}
                  />
                  <span>
                    <strong>{item.name}</strong>
                    <small>
                      {item.term} - {item._count.members} lượt đăng ký đang học
                    </small>
                  </span>
                </label>
              ))}
              {!eligibleClasses.length && (
                <Empty
                  icon={Users}
                  title="Chưa có lớp phù hợp"
                  text="Bạn chưa có lớp học phần phù hợp; liên hệ kỹ thuật viên để được phân công."
                />
              )}
            </div>}
            {isOrganizer && (exam.type === 'CENTRALIZED' ? centralizedSections.length > 0 : eligibleClasses.length > 0) && (
              <button
                className="button primary"
                disabled={busy}
                onClick={() => void saveAssignments()}
              >
                <Save size={17} /> {exam.type === 'CENTRALIZED' ? 'Xác nhận phạm vi tự động' : 'Lưu lớp học phần'}
              </button>
            )}
          </Panel>
          <Panel title={`Xem trước thí sinh (${scopePreview?.candidateCount ?? 0})`}><p className="muted">Danh sách đã khử trùng lặp theo sinh viên và sẽ được kiểm tra lại khi công bố.</p><div className="searchbox"><Search size={17}/><input aria-label="Tìm thí sinh dự kiến" value={candidateSearch} onChange={(event) => { setCandidateSearch(event.target.value); setCandidatePage(1); }} placeholder="Tìm tên, mã SV hoặc lớp nguồn"/></div><div className="exam-candidate-preview">{visibleCandidates.slice((candidatePage - 1) * 20, candidatePage * 20).map((candidate) => <div key={candidate.id}><strong>{candidate.name}</strong><span>{candidate.code || candidate.email} · {candidate.sources.join(', ')}</span></div>)}</div><div className="admin-pagination"><span>{visibleCandidates.length} thí sinh · trang {candidatePage}/{Math.max(1, Math.ceil(visibleCandidates.length / 20))}</span><div><button type="button" className="icon-button" aria-label="Trang thí sinh trước" disabled={candidatePage <= 1} onClick={() => setCandidatePage((value) => value - 1)}><ChevronLeft size={16}/></button><button type="button" className="icon-button" aria-label="Trang thí sinh sau" disabled={candidatePage >= Math.ceil(visibleCandidates.length / 20)} onClick={() => setCandidatePage((value) => value + 1)}><ChevronRight size={16}/></button></div></div>{!scopePreview && <button type="button" className="button secondary" onClick={() => void refresh()}>Tải lại danh sách</button>}</Panel>
          <Notice tone={dirty.assignments || !exam.scopes?.length ? 'info' : 'success'}>{dirty.assignments ? 'Có thay đổi lớp dự thi chưa lưu. Hãy lưu để xem lại danh sách dự kiến.' : !exam.scopes?.length ? `Phạm vi dự kiến · ${scopePreview?.sectionCount ?? 0} lớp · ${scopePreview?.candidateCount ?? 0} thí sinh. Hãy xác nhận phạm vi.` : `Phạm vi đã lưu · ${scopePreview?.sectionCount ?? exam.scopes.length} lớp · ${scopePreview?.candidateCount ?? 0} thí sinh phân biệt.`}</Notice>
          <div className="form-actions"><button type="button" className="button secondary" onClick={() => goStep(1)}>Quay lại</button><button type="button" className="button primary" disabled={dirty.assignments || !scopePreview || !scopePreview.candidateCount || !exam.scopes?.length} onClick={() => goStep(3)}>{organizerAdmin ? 'Tiếp tục: giao ra đề' : 'Tiếp tục: thiết lập đề'} <ChevronRight size={17} /></button></div>
          </>}
          {step === 4 && <>
          <CollapsibleSection title="Giám sát chống gian lận" summary="Mặc định: mức Cơ bản, chặn sao chép, một thiết bị. Có thể đổi tới khi kỳ thi đóng."><ProctoringPolicyEditor examId={examId} setError={setError} onSaved={(previous, latest) => {
            if (draftVersion.current === previous) draftVersion.current = latest;
            void refresh();
          }} /></CollapsibleSection>
          <div className="exam-review-grid">
            <div className="exam-review-column">
              <Panel title="Thông tin kỳ thi"><div className="exam-review-rows"><div><span>Tên kỳ thi</span><strong>{exam.title}</strong></div><div><span>Môn học</span><strong>{subject?.name}</strong></div><div><span>Học kỳ</span><strong>{exam.semester?.name}</strong></div><div><span>Loại kỳ thi</span><strong>{exam.type === 'CLASS_BASED' ? 'Theo lớp học phần' : 'Tập trung'}</strong></div><div><span>Lịch thi</span><strong>{exam.mode === 'SYNCHRONOUS' ? 'Thi đồng loạt' : 'Thi linh hoạt'}</strong></div><div><span>Giờ mở</span><strong>{formatDate(exam.opensAt)}</strong></div><div><span>Giờ đóng</span><strong>{formatDate(exam.closesAt)}</strong></div><div><span>Thời lượng</span><strong>{Math.round((exam.durationSeconds ?? 0) / 60)} phút</strong></div>{exam.type === 'CENTRALIZED' && <div><span>Giảng viên ra đề</span><strong>{exam.author?.displayName ?? 'Chưa giao'}</strong></div>}</div></Panel>
              {!canEditPaper ? <Panel title="Trạng thái ra đề"><div className="exam-review-checks"><div className={exam.authorId ? 'ready' : 'pending'}>{exam.authorId ? <CheckCircle2 size={20}/> : <AlertCircle size={20}/>}<span>{exam.authorId ? `Đã giao ${exam.author?.displayName ?? 'giảng viên'} ra đề` : 'Chưa giao giảng viên ra đề'}</span></div><div className={exam.selections?.length ? 'ready' : 'pending'}>{exam.selections?.length ? <CheckCircle2 size={20}/> : <AlertCircle size={20}/>}<span>{exam.selections?.length ? `Giảng viên đã chọn ${exam.selections.length} câu` : 'Giảng viên chưa chọn câu hỏi'}</span></div><div className={exam.scopes?.length ? 'ready' : 'pending'}>{exam.scopes?.length ? <CheckCircle2 size={20}/> : <AlertCircle size={20}/>}<span>Phạm vi dự thi đã xác nhận</span></div></div></Panel> :
              <Panel title="Trạng thái kiểm tra"><div className="exam-review-checks">{['Thông tin và lịch thi hợp lệ', 'Quyền tổ chức và phạm vi hợp lệ', 'Câu hỏi và trọng số hợp lệ', 'Có thí sinh đủ điều kiện', 'Không có thay đổi chưa lưu'].map((label) => <div key={label} className={publishPreview && !dirty.info && !dirty.rules && !dirty.questions && !dirty.questionCount && !dirty.assignments ? 'ready' : 'pending'}>{publishPreview && !dirty.info && !dirty.rules && !dirty.questions && !dirty.questionCount && !dirty.assignments ? <CheckCircle2 size={20}/> : <AlertCircle size={20}/>}<span>{label}</span></div>)}</div>{publishQualityIssues.length > 0 && <div role="alert">
              <strong>Câu hỏi cần xử lý trước khi công bố</strong>
              <ul>{publishQualityIssues.slice(0, showAllQualityIssues ? undefined : 3).map((issue, index) => <li key={index}><button type="button" className="button secondary" onClick={() => { setSelectionMode('MANUAL'); setSelectedOnly(true); setQualityQuestion(issue.questionId); goStep(3); }}>{issue.message}</button></li>)}</ul>
              {publishQualityIssues.length > 3 && <button type="button" className="button secondary" onClick={() => setShowAllQualityIssues((current) => !current)}>{showAllQualityIssues ? 'Thu gọn' : `Xem thêm ${publishQualityIssues.length - 3} vấn đề`}</button>}
            </div>}{previewLoading && <p>Đang kiểm tra dữ liệu mới nhất...</p>}{!previewLoading && !publishPreview && <button type="button" className="button secondary" onClick={() => setPreviewRevision((value) => value + 1)}>Thử kiểm tra lại</button>}</Panel>}
            </div>
            <div className="exam-review-column">
              {canEditPaper && <><Panel title="Thông tin đề thi"><div className="exam-review-rows"><div><span>Số câu hỏi</span><strong>{exam.questionsPerAttempt ?? publishPreview?.questionCount ?? exam.selections?.length ?? 0} câu</strong></div><div><span>Phân bố độ khó</span><strong>{['EASY', 'MEDIUM', 'HARD'].map((difficulty) => `${difficultyLabel(difficulty)} ${(exam.selections ?? []).filter((selection) => selection.question.difficulty === difficulty).length}`).join(' · ')}</strong></div><div><span>Tổng trọng số</span><strong>{(exam.selections ?? []).reduce((sum, selection) => sum + Number(selection.weight), 0)}</strong></div><div><span>Xáo trộn câu</span><strong>{exam.shuffleQuestions ? 'Bật' : 'Tắt'}</strong></div><div><span>Xáo trộn phương án</span><strong>{exam.shuffleOptions ? 'Bật' : 'Tắt'}</strong></div></div><p className="muted">Điểm = trọng số trả lời đúng / tổng trọng số × 10, làm tròn 2 chữ số.</p></Panel>
              <Panel title="Thông tin thí sinh"><p>{publishPreview?.sectionCount ?? 0} lớp học phần · {publishPreview?.candidateCount ?? 0} thí sinh đủ điều kiện</p><div className="exam-candidate-preview">{publishPreview?.candidates.map((candidate) => <div key={candidate.id}><strong>{candidate.name}</strong><span>{candidate.code || candidate.email}</span></div>)}</div></Panel>
              <div className="exam-review-warning"><AlertTriangle size={21}/><span>Công bố sẽ chốt cấu hình đề và danh sách dự thi. Thay đổi đăng ký học sau đó không tự cập nhật danh sách này.</span></div></>}
              {!canEditPaper && <Panel title="Thông tin thí sinh"><p>{scopePreview?.sectionCount ?? exam.scopes?.length ?? 0} lớp học phần · {scopePreview?.candidateCount ?? 0} thí sinh dự kiến</p></Panel>}
            </div>
          </div>
          {!canEditPaper ? <div className="publish-strip"><div><strong>Giảng viên ra đề sẽ công bố</strong><span>{exam.authorId ? `${exam.author?.displayName ?? 'Giảng viên'} thiết lập đề và công bố kỳ thi. Bạn vẫn có thể sửa thông tin, phạm vi hoặc đổi người ra đề khi kỳ thi còn nháp.` : 'Hãy giao một giảng viên ra đề ở bước 3.'}</span></div><button type="button" className="button secondary" onClick={() => navigate(basePath)}>Về danh sách kỳ thi</button></div> :
          <div className="publish-strip">
            <div>
              <strong>Sẵn sàng công bố?</strong>
              <span>Đề cần có câu đã duyệt và ít nhất một thí sinh đủ điều kiện. Hãy lưu cấu hình trước khi công bố.</span>
            </div>
            <button
              className="button primary"
              disabled={busy || previewLoading || !publishPreview || dirty.info || dirty.rules || dirty.questions || dirty.questionCount || dirty.assignments}
              onClick={() => setPublishConfirm(true)}
            >
              <Send size={17} /> Công bố kỳ thi
            </button>
          </div>}
          <div className="form-actions"><button type="button" className="button secondary" onClick={() => goStep(3)}>{organizerAdmin ? 'Quay lại giao ra đề' : 'Quay lại thiết lập đề'}</button></div>
          </>}
          {publishConfirm && <Modal title="Xác nhận công bố kỳ thi" onClose={() => { if (!busy) setPublishConfirm(false); }}><p><strong>{exam.title}</strong> · {subject?.name} · {exam.semester?.name}</p><p>{publishPreview?.questionCount ?? 0} câu đã lưu · {publishPreview?.candidateCount ?? 0} thí sinh phân biệt.</p><p>{formatDate(exam.opensAt)} đến {formatDate(exam.closesAt)}</p><p>Công bố sẽ chốt cấu hình đề và danh sách dự thi. Thay đổi đăng ký học sau đó không tự cập nhật danh sách này.</p><div className="form-actions"><button className="button secondary" disabled={busy} onClick={() => setPublishConfirm(false)}>Quay lại</button><button className="button primary" disabled={busy || !publishPreview || dirty.info || dirty.rules || dirty.questions || dirty.questionCount || dirty.assignments} onClick={() => void confirmPublish()}>{busy ? 'Đang công bố...' : 'Xác nhận công bố'}</button></div></Modal>}
          {publishConflict && <Modal title="Trùng lịch thi" onClose={cancelConflictingPublish}>
            <p>{publishConflict.message}</p>
            <ul>{scheduleConflicts(publishConflict).map((item, index) => <li key={index}>{item}</li>)}</ul>
            <div className="form-actions">
              <button className="button secondary" disabled={busy} onClick={cancelConflictingPublish}>Huỷ</button>
              <button className="button primary" disabled={busy || !publishPreview} onClick={() => void confirmPublish(true)}>Vẫn công bố</button>
            </div>
          </Modal>}
        </>
      )}
      </div>
      {generateConfirm && exam && <Modal title="Tạo lại đề tự động" onClose={() => setGenerateConfirm(false)}><p>Tạo đề mới sẽ thay thế {Object.keys(selectedQuestions).length} câu đang chọn trong cấu hình nháp.</p><p>Đề đã công bố không thể thay đổi.</p><div className="form-actions"><button className="button secondary" onClick={() => setGenerateConfirm(false)}>Giữ nguyên đề</button><button className="button primary" disabled={busy} onClick={() => { setGenerateConfirm(false); void saveRules(true, true); }}>Lưu ma trận và thay danh sách</button></div></Modal>}
    </>
  );
}

/** Người soạn đề: GV tạo kỳ thi theo lớp, hoặc GV được Kỹ thuật viên giao kỳ thi tập trung. Kỹ thuật viên không soạn đề. */
function canEditPaperFor(exam: Exam, user: User) {
  if (user.role !== 'LECTURER') return false;
  return exam.type === 'CENTRALIZED' ? exam.authorId === user.id : exam.creatorId === user.id;
}
