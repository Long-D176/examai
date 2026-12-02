import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, BookOpen, Check, CheckCircle2, ChevronRight, Eye, Lock, LockOpen, Save, Search, Sparkles } from 'lucide-react';
import { NavLink, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api, ApiRequestError, isUnavailableResource } from '../../api';
import { difficultyLabel } from '../../format';
import { RichContent, textToHtml } from '../../rich-text';
import { RichEditor, type RichValue } from '../../rich-editor';
import type { ErrorProp, Question, Subject } from '../../types';
import { Empty, Notice, PageIntro, PageLoading } from '../../ui';
import { fold } from '../../SubjectPicker';

const LAST_SUBJECT_KEY = 'examai-composer-subject';
const LETTERS = ['A', 'B', 'C', 'D'];
const DIFFICULTIES = ['EASY', 'MEDIUM', 'HARD'] as const;

/**
 * Phương án dạng "Tất cả các đáp án trên", "Cả A và B đều đúng", "Không có đáp án nào"… phụ thuộc vị trí các phương án
 * khác nên phải giữ cố định khi xáo. Chỉ là gợi ý: giảng viên bỏ tích được.
 */
const POSITION_DEPENDENT = /(tất cả|toàn bộ|cả (hai|ba|bốn|[a-d]\b)|đều (đúng|sai)|không (có )?(đáp án|phương án|câu|ý) nào|các (đáp án|phương án|ý) trên|all of the above|none of the above|both [a-d]\b)/i;

type OptionDraft = RichValue & { fixed: boolean; fixedTouched: boolean };
type Draft = { stem: RichValue; explanation: RichValue; options: OptionDraft[]; correct: number; difficulty: string };

const emptyOption = (): OptionDraft => ({ html: '', text: '', fixed: false, fixedTouched: false });
const emptyDraft = (difficulty = 'MEDIUM'): Draft => ({
  stem: { html: '', text: '' },
  explanation: { html: '', text: '' },
  options: [emptyOption(), emptyOption(), emptyOption(), emptyOption()],
  correct: -1,
  difficulty,
});

function draftFromQuestion(question: Question): Draft {
  const options = [...(question.options ?? [])].sort((a, b) => (a.position ?? 0) - (b.position ?? 0));
  return {
    stem: { html: question.contentHtml ?? textToHtml(question.content), text: question.content },
    explanation: { html: question.explanationHtml ?? textToHtml(question.explanation), text: question.explanation ?? '' },
    options: LETTERS.map((_, index) => {
      const option = options[index];
      return { html: option?.contentHtml ?? textToHtml(option?.content), text: option?.content ?? '', fixed: Boolean(option?.fixedPosition), fixedTouched: true };
    }),
    correct: options.findIndex((option) => option.isCorrect),
    difficulty: question.difficulty === 'UNKNOWN' ? 'MEDIUM' : question.difficulty,
  };
}

function validateDraft(draft: Draft) {
  const errors: Record<string, string> = {};
  if (draft.stem.text.trim().length < 2) errors.stem = 'Nhập nội dung câu hỏi (ít nhất 2 ký tự).';
  const seen = new Map<string, number>();
  draft.options.forEach((option, index) => {
    const key = option.text.normalize('NFC').trim().toLocaleLowerCase('vi');
    if (!key) errors[`option${index}`] = `Phương án ${LETTERS[index]} đang trống.`;
    else if (seen.has(key)) errors[`option${index}`] = `Trùng nội dung với phương án ${LETTERS[seen.get(key)!]}.`;
    else seen.set(key, index);
  });
  if (draft.correct < 0) errors.correct = 'Chọn một đáp án đúng bằng cách bấm vào chữ cái A–D.';
  return errors;
}

export function QuestionComposer({ setError }: ErrorProp) {
  const { id: editId } = useParams();
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const [subjects, setSubjects] = useState<Subject[] | null>(null);
  const [subjectQuery, setSubjectQuery] = useState('');
  const [editing, setEditing] = useState<Question | null>(null);
  const [editError, setEditError] = useState<{ id: string; unavailable: boolean } | null>(null);
  const [editRetry, setEditRetry] = useState(0);
  const [draft, setDraft] = useState<Draft>(() => emptyDraft());
  const [resetKey, setResetKey] = useState(0);
  const [showErrors, setShowErrors] = useState(false);
  const [saving, setSaving] = useState(false);
  const [changed, setChanged] = useState(false);
  const [saved, setSaved] = useState<{ id: string; text: string; difficulty: string }[]>([]);
  const [toast, setToast] = useState('');
  const [dirty, setDirty] = useState(false);
  const toastTimer = useRef<number | undefined>(undefined);

  const lastSubject = useMemo(() => { try { return localStorage.getItem(LAST_SUBJECT_KEY) ?? ''; } catch { return ''; } }, []);
  const subjectId = editing?.subjectId ?? params.get('subjectId') ?? '';
  const subject = subjects?.find((item) => item.id === subjectId);

  useEffect(() => {
    api<{ items: Subject[] }>('/subjects').then((data) => setSubjects(data.items)).catch((error) => { setSubjects([]); setError((error as Error).message); });
  }, [setError]);
  useEffect(() => {
    if (!editId) return;
    let active = true;
    api<Question>(`/questions/${editId}`)
      .then((question) => {
        if (!active) return;
        setEditing(question); setDraft(draftFromQuestion(question)); setResetKey((key) => key + 1); setChanged(false); setEditError(null);
      })
      .catch((error) => { if (active) setEditError({ id: editId, unavailable: isUnavailableResource(error) }); });
    return () => { active = false; };
  }, [editId, editRetry]);
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);
  useEffect(() => () => window.clearTimeout(toastTimer.current), []);

  const errors = validateDraft(draft);
  const visibleErrors = showErrors ? errors : {};
  const update = (change: (current: Draft) => Draft) => { setDraft(change); setDirty(true); };
  const setOption = (index: number, change: Partial<OptionDraft>) => update((current) => ({ ...current, options: current.options.map((option, i) => (i === index ? { ...option, ...change } : option)) }));
  function onOptionChange(index: number, value: RichValue) {
    const option = draft.options[index];
    // Gợi ý cố định chỉ khi giảng viên chưa tự bật/tắt.
    setOption(index, option.fixedTouched ? value : { ...value, fixed: POSITION_DEPENDENT.test(value.text) });
  }

  function chooseSubject(id: string) {
    if (dirty && !window.confirm('Câu đang soạn chưa lưu sẽ bị bỏ. Tiếp tục đổi môn?')) return;
    try { localStorage.setItem(LAST_SUBJECT_KEY, id); } catch { /* chỉ là tiện ích */ }
    setParams(id ? { subjectId: id } : {});
    setDraft((current) => emptyDraft(current.difficulty));
    setResetKey((key) => key + 1);
    setShowErrors(false);
    setDirty(false);
  }

  function flash(message: string) {
    setToast(message);
    window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(''), 3500);
  }

  async function save(next: 'continue' | 'bank') {
    setShowErrors(true);
    if (Object.keys(errors).length) {
      // Lỗi có thể nằm ngoài màn hình: cuộn tới để không giống như bấm mà không có gì xảy ra.
      requestAnimationFrame(() => document.querySelector('.composer-error')?.scrollIntoView({ block: 'center' }));
      return;
    }
    if (saving || changed || !subjectId) return;
    setSaving(true);
    try {
      const body = {
        subjectId,
        ...(editing ? { version: editing.version } : {}),
        content: draft.stem.text,
        contentHtml: draft.stem.html || undefined,
        difficulty: draft.difficulty,
        explanation: draft.explanation.text || undefined,
        explanationHtml: draft.explanation.html || undefined,
        options: draft.options.map((option, index) => ({
          content: option.text,
          contentHtml: option.html || undefined,
          isCorrect: draft.correct === index,
          fixedPosition: option.fixed,
        })),
      };
      const question = await api<Question>(editing ? `/questions/${editing.id}` : '/questions', { method: editing ? 'PATCH' : 'POST', body: JSON.stringify(body) });
      setDirty(false);
      if (editing || next === 'bank') {
        navigate(`/lecturer/questions?subjectId=${subjectId}`);
        return;
      }
      setSaved((items) => [{ id: question.id, text: question.content, difficulty: question.difficulty }, ...items]);
      flash(`Đã lưu câu ${saved.length + 1} vào bản nháp. Soạn tiếp câu sau.`);
      setDraft((current) => emptyDraft(current.difficulty));
      setResetKey((key) => key + 1);
      setShowErrors(false);
      window.scrollTo({ top: 0, behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    } catch (error) {
      if (editing && error instanceof ApiRequestError && error.status === 409) setChanged(true);
      setError((error as Error).message);
    } finally {
      setSaving(false);
    }
  }

  async function reloadQuestion() {
    if (!editing || !window.confirm('Tải bản mới sẽ thay phần nội dung đang soạn. Bạn có thể sao chép nội dung trước khi tiếp tục.')) return;
    setSaving(true);
    try {
      const latest = await api<Question>(`/questions/${editing.id}`);
      setEditing(latest);
      setDraft(draftFromQuestion(latest));
      setResetKey((key) => key + 1);
      setChanged(false);
      setDirty(false);
      setShowErrors(false);
      setError('');
    } catch (error) { setError((error as Error).message); }
    finally { setSaving(false); }
  }

  // Phím tắt ghi ở chân trang phải chạy cả khi con trỏ không nằm trong ô soạn (vừa bấm độ khó, đáp án, khoảng trống).
  // Trong ô soạn, RichEditor đã tự lưu và preventDefault nên ở đây bỏ qua để không lưu hai lần.
  useEffect(() => {
    if (editId ? editing?.id !== editId : !subject) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Enter' || !(event.ctrlKey || event.metaKey) || event.defaultPrevented || event.repeat) return;
      event.preventDefault();
      void save('continue');
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  if (editError && editError.id === editId) {
    if (editError.unavailable) return <><Empty icon={BookOpen} title="Không tìm thấy câu hỏi hoặc bạn không có quyền xem" /><NavLink className="button secondary" to="/lecturer/questions">Quay về ngân hàng câu hỏi</NavLink></>;
    return <Notice tone="error">Không tải được câu hỏi. Kiểm tra kết nối và thử lại. <button className="button secondary small" onClick={() => { setEditError(null); setEditRetry((value) => value + 1); }}>Thử lại</button></Notice>;
  }
  if (!subjects || (editId && editing?.id !== editId)) return <PageLoading />;

  // Bước 1: chọn môn. Chỉ hiện khi tạo mới và chưa có môn trên URL.
  if (!editing && !subject) {
    const key = fold(subjectQuery.trim());
    const ordered = [...subjects].sort((a, b) => Number(b.id === lastSubject) - Number(a.id === lastSubject))
      .filter((item) => !key || fold(`${item.name} ${item.code ?? ''}`).includes(key));
    return (
      <div className="composer-pick">
        <NavLink className="composer-back" to="/lecturer/questions"><ArrowLeft size={16} /> Ngân hàng câu hỏi</NavLink>
        <PageIntro hero kicker="Bước 1/2" title="Chọn môn để soạn câu hỏi" description="Môn được giữ nguyên trong suốt phiên soạn. Bạn có thể lưu nhiều câu liên tiếp mà không phải chọn lại." />
        {subjects.length > 0 && <div className="searchbox composer-subject-search"><Search size={18} aria-hidden="true" /><input type="search" aria-label="Tìm môn học" placeholder="Tìm theo tên hoặc mã môn" autoComplete="off" value={subjectQuery} onChange={(event) => setSubjectQuery(event.target.value)} /></div>}
        {subjects.length > 0 && key && <p className="sr-only" role="status" aria-live="polite">{ordered.length} môn học phù hợp.</p>}
        {subjects.length && !ordered.length ? (
          <Empty icon={Search} title="Không tìm thấy môn phù hợp" text="Thử tìm bằng tên khác hoặc mã môn." />
        ) : subjects.length ? (
          <div className="composer-subjects">
            {ordered.map((item) => (
              <button type="button" key={item.id} className={`composer-subject${item.id === lastSubject ? ' recent' : ''}`} onClick={() => chooseSubject(item.id)}>
                <span className="composer-subject-icon"><BookOpen size={20} /></span>
                <span className="composer-subject-body">
                  <small>{item.code}{item.id === lastSubject && <em>Dùng gần đây</em>}</small>
                  <strong>{item.name}</strong>
                </span>
                <ChevronRight size={18} className="composer-subject-go" />
              </button>
            ))}
          </div>
        ) : (
          <Empty icon={BookOpen} title="Bạn chưa được phân công môn học" text="Liên hệ kỹ thuật viên để được cấp quyền soạn câu hỏi cho môn." />
        )}
      </div>
    );
  }

  const fixedCount = draft.options.filter((option) => option.fixed).length;
  return (
    <div className="composer">
      <header className="composer-head">
        <div>
          <NavLink className="composer-back" to={`/lecturer/questions?subjectId=${subjectId}`}><ArrowLeft size={16} /> Ngân hàng câu hỏi</NavLink>
          <h2>{editing ? 'Chỉnh sửa câu hỏi' : 'Soạn câu hỏi'}</h2>
        </div>
        <div className="composer-context">
          <span className="composer-subject-chip"><BookOpen size={15} /> {subject?.name ?? 'Môn học'}</span>
          {!editing && <button type="button" className="button ghost small" onClick={() => chooseSubject('')}>Đổi môn</button>}
          {!editing && <span className="composer-count" aria-live="polite"><CheckCircle2 size={15} /> {saved.length} câu đã lưu</span>}
        </div>
      </header>
      {editing?.status === 'APPROVED' && <Notice tone="warning">Câu này đã được duyệt. Lưu thay đổi sẽ chuyển câu về trạng thái chờ duyệt.</Notice>}
      {changed && <Notice tone="warning">Câu hỏi đã thay đổi. Nội dung bạn đang soạn vẫn còn. <NavLink to={`/lecturer/questions/${editing?.id}/edit`} target="_blank" rel="noopener">Mở bản mới trong thẻ khác</NavLink> <button type="button" className="button secondary small" disabled={saving} onClick={() => void reloadQuestion()}>Tải bản mới</button></Notice>}
      {toast && <div className="composer-toast" role="status"><Check size={16} /> {toast}</div>}

      <div className="composer-grid">
        <form className="composer-main" onSubmit={(event) => { event.preventDefault(); void save('continue'); }} noValidate>
          <section className="composer-card">
            <header><span className="composer-step">1</span><div><h3>Đề bài</h3><p>Định dạng chữ, chỉ số, code và danh sách được giữ nguyên khi thí sinh làm bài.</p></div></header>
            <RichEditor id="composer-stem" label="Nội dung câu hỏi" initialHtml={draft.stem.html} resetKey={`stem-${resetKey}`} placeholder="Nhập nội dung câu hỏi…" autoFocus invalid={Boolean(visibleErrors.stem)} onChange={(value) => update((current) => ({ ...current, stem: value }))} onSubmitShortcut={() => void save('continue')} />
            {visibleErrors.stem && <p className="composer-error">{visibleErrors.stem}</p>}
          </section>

          <section className="composer-card">
            <header>
              <span className="composer-step">2</span>
              <div><h3>Phương án</h3><p>Bấm chữ cái để chọn đáp án đúng. Bật <Lock size={12} aria-hidden="true" /> để giữ phương án ở đúng vị trí khi xáo.</p></div>
            </header>
            <div className="composer-options" role="radiogroup" aria-label="Đáp án đúng">
              {draft.options.map((option, index) => {
                const correct = draft.correct === index;
                const suggested = option.fixed && !option.fixedTouched;
                return (
                  <div key={index} className={`composer-option${correct ? ' correct' : ''}${option.fixed ? ' is-fixed' : ''}${visibleErrors[`option${index}`] ? ' invalid' : ''}`}>
                    <button
                      type="button"
                      role="radio"
                      aria-checked={correct}
                      className="composer-letter"
                      title={correct ? 'Đáp án đúng' : `Chọn ${LETTERS[index]} là đáp án đúng`}
                      onClick={() => update((current) => ({ ...current, correct: index }))}
                    >
                      {correct ? <Check size={16} /> : LETTERS[index]}
                    </button>
                    <div className="composer-option-body">
                      <RichEditor id={`composer-option-${index}`} compact label={`Phương án ${LETTERS[index]}`} initialHtml={option.html} resetKey={`opt-${index}-${resetKey}`} placeholder={`Phương án ${LETTERS[index]}`} invalid={Boolean(visibleErrors[`option${index}`])} onChange={(value) => onOptionChange(index, value)} onSubmitShortcut={() => void save('continue')} />
                      {visibleErrors[`option${index}`] && <p className="composer-error">{visibleErrors[`option${index}`]}</p>}
                      {suggested && <p className="composer-hint"><Sparkles size={13} /> Tự giữ cố định vì phương án này nhắc tới các phương án khác.</p>}
                    </div>
                    <button
                      type="button"
                      className="composer-lock"
                      aria-pressed={option.fixed}
                      title={option.fixed ? 'Đang giữ cố định vị trí khi xáo' : 'Giữ cố định vị trí khi xáo'}
                      onClick={() => setOption(index, { fixed: !option.fixed, fixedTouched: true })}
                    >
                      {option.fixed ? <Lock size={15} /> : <LockOpen size={15} />}
                      <span>{option.fixed ? 'Đã cố định' : 'Giữ vị trí'}</span>
                    </button>
                  </div>
                );
              })}
            </div>
            {visibleErrors.correct && <p className="composer-error">{visibleErrors.correct}</p>}
            {fixedCount === 4 && <p className="composer-hint">Cả 4 phương án đều cố định nên câu này sẽ không bị xáo phương án.</p>}
          </section>

          <section className="composer-card">
            <header><span className="composer-step">3</span><div><h3>Độ khó và lời giải</h3><p>Độ khó được giữ cho câu tiếp theo trong phiên.</p></div></header>
            <div className="composer-difficulty" role="radiogroup" aria-label="Độ khó">
              {DIFFICULTIES.map((value) => (
                <button type="button" role="radio" aria-checked={draft.difficulty === value} key={value} className={`difficulty-${value.toLowerCase()}`} onClick={() => update((current) => ({ ...current, difficulty: value }))}>
                  {difficultyLabel(value)}
                </button>
              ))}
            </div>
            <label className="composer-label" htmlFor="composer-explanation">Lời giải <small>(không bắt buộc, chỉ hiện khi kết quả được công bố kèm lời giải)</small></label>
            <RichEditor id="composer-explanation" label="Lời giải" initialHtml={draft.explanation.html} resetKey={`exp-${resetKey}`} placeholder="Giải thích vì sao đáp án đúng…" onChange={(value) => update((current) => ({ ...current, explanation: value }))} onSubmitShortcut={() => void save('continue')} />
          </section>

          <footer className="composer-actions">
            <span className="composer-shortcut"><kbd>Ctrl</kbd> + <kbd>Enter</kbd> {editing ? 'để lưu' : 'để lưu và soạn câu tiếp'}</span>
            {editing ? (
              <button type="button" className="button primary" disabled={saving || changed} onClick={() => void save('bank')}><Save size={17} /> {saving ? 'Đang lưu…' : 'Lưu thay đổi'}</button>
            ) : (
              <>
                <button type="button" className="button secondary" disabled={saving} onClick={() => void save('bank')}>Lưu và về ngân hàng</button>
                <button type="submit" className="button primary" disabled={saving}><Save size={17} /> {saving ? 'Đang lưu…' : 'Lưu và soạn câu tiếp'}</button>
              </>
            )}
          </footer>
        </form>

        <aside className="composer-side">
          <section className="composer-preview" aria-label="Xem trước">
            <header><Eye size={16} /> <strong>Thí sinh sẽ thấy</strong><span className="composer-preview-meta">{difficultyLabel(draft.difficulty)}</span></header>
            {draft.stem.text ? <RichContent className="composer-preview-stem" html={draft.stem.html} text={draft.stem.text} /> : <p className="composer-preview-empty">Nội dung câu hỏi sẽ hiện ở đây.</p>}
            <ol className="composer-preview-options">
              {draft.options.map((option, index) => (
                <li key={index} className={draft.correct === index ? 'correct' : undefined}>
                  <span className="composer-preview-letter">{LETTERS[index]}</span>
                  {option.text ? <RichContent html={option.html} text={option.text} /> : <span className="composer-preview-empty">Phương án {LETTERS[index]}</span>}
                  {option.fixed && <Lock size={13} className="composer-preview-lock" aria-label="Cố định vị trí" />}
                </li>
              ))}
            </ol>
            <p className="composer-preview-note">Đáp án đúng chỉ hiện ở bản xem trước này. {fixedCount ? `${fixedCount} phương án giữ cố định khi xáo.` : 'Mọi phương án có thể bị xáo.'}</p>
          </section>
          {!editing && saved.length > 0 && (
            <section className="composer-session">
              <header><strong>Đã lưu trong phiên</strong><span>{saved.length}</span></header>
              <ol>
                {saved.map((item, index) => (
                  <li key={item.id}>
                    <NavLink to={`/lecturer/questions/${item.id}/edit`}>
                      <span className="composer-session-index">{saved.length - index}</span>
                      <span className="composer-session-text">{item.text}</span>
                      <small>{difficultyLabel(item.difficulty)}</small>
                    </NavLink>
                  </li>
                ))}
              </ol>
              <p>Câu mới ở trạng thái <strong>bản nháp</strong>. Gửi duyệt từ ngân hàng câu hỏi.</p>
            </section>
          )}
        </aside>
      </div>
    </div>
  );
}
