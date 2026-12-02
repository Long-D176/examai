import { PageFileDrop, selectPageFile } from '../../PageFileDrop';
import { useEffect, useRef, useState, type CSSProperties } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Ban,
  Check,
  Download,
  FileSpreadsheet,
  FileUp,
  Lightbulb,
  Pencil,
  Sparkles,
  Undo2,
  Upload,
} from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { api, apiDownload, ApiRequestError } from '../../api';
import { difficultyLabel, formatFileSize } from '../../format';
import { RichContent, textToHtml } from '../../rich-text';
import { RichEditor } from '../../rich-editor';
import { Close, Field, Notice, Panel } from '../../ui';
import type { Subject } from '../../types';

type Hint = { code: string; message: string; rowNumbers?: number[] };
type Data = {
  content: string;
  contentHtml?: string;
  options: { content: string; contentHtml?: string; isCorrect: boolean }[];
  difficulty: string;
  explanation?: string;
  explanationHtml?: string;
  source: string;
  externalId?: string;
};
type Row = {
  rowNumber: number;
  status: 'VALID' | 'ERROR';
  data: Data;
  errors: Hint[];
  hints: Hint[];
  excluded: boolean;
  difficultySource: 'FILE' | 'MANUAL' | null;
  suggestion?: { difficulty: string; reason: string; model: string };
};
type Suggestion = {
  subjectId: string;
  reason: string;
  method: 'ai' | 'mock' | 'lexical' | 'single';
};
type Preview = {
  id: string;
  expiresAt: string;
  rows: Row[];
  hints: Hint[];
  subjectSuggestion?: Suggestion;
  pagination: { page: number; pageCount: number; total: number };
  summary: {
    total: number;
    valid: number;
    errors: number;
    duplicates: number;
    unknown: number;
    suggested: number;
    importable: number;
    excluded: number;
  };
};
type Result = {
  imported: number;
  skipped: number;
  rejected: number;
  createdIds: string[];
  created?: { id: string; content: string; difficulty: string; difficultySource: string | null }[];
};
const filters = [
  ['ALL', 'Tất cả'],
  ['VALID', 'Hợp lệ'],
  ['ERROR', 'Lỗi'],
  ['HINTS', 'Có gợi ý'],
  ['AI', 'AI đề xuất độ khó'],
];
const difficultyOptions = ['UNKNOWN', 'EASY', 'MEDIUM', 'HARD'];

function Count({ value }: { value: number }) {
  const old = useRef(value);
  const previous = old.current;
  useEffect(() => {
    old.current = value;
  }, [value]);
  const before = String(previous).padStart(String(value).length, ' ');
  return (
    <strong
      key={value}
      className="t-subtle-number is-animating"
      style={{ '--subtle-dir': value >= previous ? 1 : -1 } as CSSProperties}
      aria-label={String(value)}
    >
      {String(value)
        .split('')
        .map((digit, i) =>
          digit === before[i] ? (
            <span key={i}>{digit}</span>
          ) : (
            <span className="t-subtle-slot" key={i}>
              <span className="t-subtle-old" aria-hidden="true">
                {before[i]}
              </span>
              <span className="t-subtle-new" aria-hidden="true">
                {digit}
              </span>
            </span>
          ),
        )}
    </strong>
  );
}

function RowEditor({
  row,
  disabled,
  save,
}: {
  row: Row;
  disabled: boolean;
  save: (row: Row, body: unknown) => Promise<Row>;
}) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(row.data);
  // Trình soạn chỉ dựng từ lần mở đầu (25 dòng × 6 trường); đổi `resetKey` để nạp lại nội dung đã lưu.
  const [resetKey, setResetKey] = useState(0);
  function reset(data: Data) {
    setDraft(data);
    setResetKey((n) => n + 1);
  }
  const id = `qi-${row.rowNumber}`;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [shake, setShake] = useState(0);
  async function update(body: unknown) {
    setBusy(true);
    setError('');
    try {
      const result = await save(row, body);
      // Bỏ/lấy lại câu không đụng tới nội dung đang soạn dở.
      if (!('excluded' in (body as object))) reset(result.data);
      if (result.status === 'ERROR' && !('excluded' in (body as object))) {
        setError(result.errors.map((e) => plain(e.message)).join('; '));
        setShake((n) => n + 1);
      } else setOpen(false);
    } catch (cause) {
      setError((cause as Error).message);
      setShake((n) => n + 1);
    } finally {
      setBusy(false);
    }
  }
  const label =
    row.difficultySource === 'MANUAL'
      ? 'Đã chỉnh'
      : row.difficultySource === 'FILE'
        ? 'Từ tệp'
        : '';
  const state = row.excluded ? 'off' : row.status === 'VALID' ? 'ok' : 'err';
  return (
    <article
      className={`qi-row t-acc qi-row-${state}${row.excluded ? ' excluded' : ''}`}
      data-open={open}
      aria-label={`Dòng ${row.rowNumber}`}
    >
      <header>
        <span className="qi-row-no">Dòng {row.rowNumber}</span>
        <span className={`qi-pill qi-pill-${state}`}>
          {row.excluded ? 'Đã bỏ' : row.status === 'VALID' ? 'Hợp lệ' : 'Lỗi'}
        </span>
        <span className="qi-pill">
          {difficultyLabel(row.data.difficulty)}
          {label && <span className="qi-pill-note"> · {label}</span>}
        </span>
        {row.suggestion && (
          <span className="qi-ai" tabIndex={0} title={row.suggestion.reason}>
            <Sparkles size={12} aria-hidden="true" />
            AI đề xuất: {difficultyLabel(row.suggestion.difficulty)}
            {row.suggestion.model === 'mock' ? ' · mock (demo)' : ''}
            <small className="qi-sr">{row.suggestion.reason}</small>
          </span>
        )}
        <span className="qi-row-actions">
          <button
            className="button ghost qi-icon-button"
            disabled={disabled || busy}
            aria-expanded={open}
            aria-controls={`edit-row-${row.rowNumber}`}
            onClick={() => {
              reset(row.data);
              setError('');
              setOpen(!open);
            }}
          >
            <Pencil size={14} aria-hidden="true" />
            Sửa
          </button>
          <button
            className="button ghost qi-icon-button"
            disabled={disabled || busy}
            onClick={() => void update({ excluded: !row.excluded })}
          >
            {row.excluded ? (
              <Undo2 size={14} aria-hidden="true" />
            ) : (
              <Ban size={14} aria-hidden="true" />
            )}
            {row.excluded ? 'Lấy lại' : 'Bỏ câu hỏi'}
          </button>
        </span>
      </header>
      <RichContent
        className="qi-stem"
        html={row.data.contentHtml}
        text={row.data.content || 'Nội dung đang trống'}
      />
      <ol className="qi-options">
        {row.data.options.map((o, i) => (
          <li key={i} className={o.isCorrect ? 'correct' : ''}>
            <span className="qi-letter" aria-hidden="true">
              {o.isCorrect ? <Check size={12} /> : String.fromCharCode(65 + i)}
            </span>
            <div>
              <span className="qi-sr">{String.fromCharCode(65 + i)}. </span>
              {o.content ? (
                <RichContent html={o.contentHtml} text={o.content} />
              ) : (
                <em>Phương án đang trống</em>
              )}
              {o.isCorrect && <span className="qi-sr">, đáp án đúng</span>}
            </div>
          </li>
        ))}
      </ol>
      {(!!row.errors.length || !!row.hints.length) && (
        <ul className="qi-notes">
          {row.errors.map((e) => (
            <li className="qi-error" key={e.code}>
              <AlertCircle size={14} aria-hidden="true" />
              {plain(e.message)}
            </li>
          ))}
          {row.hints.map((h) => (
            <li className="qi-hint" key={h.code}>
              <Lightbulb size={14} aria-hidden="true" />
              {h.message}
            </li>
          ))}
        </ul>
      )}
      <div className="t-acc-panel" id={`edit-row-${row.rowNumber}`} inert={!open}>
        <div className="t-acc-panel-inner">
          {resetKey > 0 && (
          <form
            className="qi-edit"
            onSubmit={(e) => {
              e.preventDefault();
              void update(draft);
            }}
          >
            <div className="field">
              <span>Câu hỏi</span>
              <RichEditor
                id={`${id}-stem`}
                label="Câu hỏi"
                initialHtml={draft.contentHtml ?? textToHtml(draft.content)}
                resetKey={resetKey}
                onChange={({ html, text }) =>
                  setDraft((d) => ({ ...d, content: text, contentHtml: html || undefined }))
                }
                onSubmitShortcut={() => void update(draft)}
              />
            </div>
            <fieldset>
              <legend>Phương án · chọn đáp án đúng</legend>
              {draft.options.map((o, i) => (
                <div className={`qi-option-edit${o.isCorrect ? ' correct' : ''}`} key={i}>
                  <label>
                    <input
                      type="radio"
                      name={`answer-${row.rowNumber}`}
                      checked={o.isCorrect}
                      onChange={() =>
                        setDraft({
                          ...draft,
                          options: draft.options.map((x, j) => ({ ...x, isCorrect: i === j })),
                        })
                      }
                    />
                    {String.fromCharCode(65 + i)}
                  </label>
                  <RichEditor
                    id={`${id}-option-${i}`}
                    compact
                    label={`Phương án ${String.fromCharCode(65 + i)}`}
                    initialHtml={o.contentHtml ?? textToHtml(o.content)}
                    resetKey={resetKey}
                    onChange={({ html, text }) =>
                      setDraft((d) => ({
                        ...d,
                        options: d.options.map((x, j) =>
                          i === j ? { ...x, content: text, contentHtml: html || undefined } : x,
                        ),
                      }))
                    }
                    onSubmitShortcut={() => void update(draft)}
                  />
                </div>
              ))}
            </fieldset>
            <div className="qi-edit-meta">
              <Field label="Độ khó">
                <select
                  aria-label="Độ khó"
                  value={draft.difficulty}
                  onChange={(e) => setDraft({ ...draft, difficulty: e.target.value })}
                >
                  {difficultyOptions.map((d) => (
                    <option key={d} value={d}>
                      {difficultyLabel(d)}
                    </option>
                  ))}
                </select>
              </Field>
              <div className="field">
                <span>Lời giải</span>
                <RichEditor
                  id={`${id}-explanation`}
                  label="Lời giải"
                  initialHtml={draft.explanationHtml ?? textToHtml(draft.explanation)}
                  resetKey={resetKey}
                  onChange={({ html, text }) =>
                    setDraft((d) => ({ ...d, explanation: text, explanationHtml: html || undefined }))
                  }
                  onSubmitShortcut={() => void update(draft)}
                />
              </div>
            </div>
            {error && (
              <p key={shake} role="alert" className="qi-error qi-shake">
                {error}
              </p>
            )}
            <div className="qi-edit-actions">
              <button
                type="button"
                className="button ghost"
                disabled={busy}
                onClick={() => {
                  reset(row.data);
                  setError('');
                  setOpen(false);
                }}
              >
                Hủy
              </button>
              <button className="button primary" disabled={busy || disabled}>
                {busy ? 'Đang lưu...' : 'Lưu dòng'}
              </button>
            </div>
          </form>
          )}
        </div>
      </div>
    </article>
  );
}

export function QuestionImport({
  subjects,
  onClose,
  onImported,
}: {
  subjects: Subject[];
  onClose: () => void;
  onImported: () => void;
}) {
  const navigate = useNavigate();
  const [file, setFile] = useState<File | null>(null);
  const [fileInvalid, setFileInvalid] = useState(false);
  const [subjectId, setSubjectId] = useState('');
  const [preview, setPreview] = useState<Preview | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [filter, setFilter] = useState('ALL');
  const [page, setPage] = useState(1);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [thinking, setThinking] = useState(false);
  const [suggesting, setSuggesting] = useState(false);
  const [progress, setProgress] = useState(0);
  const [acceptAi, setAcceptAi] = useState(true);
  const [over, setOver] = useState(false);
  function pickFile(next: File) {
    if (busy || preview || result) return;
    setFile(next);
    setFileInvalid(false);
    try {
      selectPageFile([next], '.xlsx,.csv,.tsv,.docx,.json,.jsonl');
      if (!next.size) throw new Error('Tệp câu hỏi rỗng (0 B).');
      setError('');
    } catch (cause) { setFileInvalid(true); setError((cause as Error).message); }
  }
  const stop = useRef(false);
  const mounted = useRef(true);
  const committed = useRef(false);
  const latest = useRef({ page, filter, subjectId });
  latest.current = { page, filter, subjectId };
  const sequence = useRef(0);
  const input = useRef<HTMLInputElement>(null);
  const tabbar = useRef<HTMLDivElement>(null);
  const pill = useRef<HTMLSpanElement>(null);
  // Chỉ được phân công một môn: chọn sẵn môn đó, không cần AI đề xuất.
  useEffect(() => {
    if (subjects.length === 1 && !subjectId) setSubjectId(subjects[0].id);
  }, [subjects, subjectId]);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      stop.current = true;
    };
  }, []);
  useEffect(() => {
    const bar = tabbar.current,
      indicator = pill.current;
    if (!bar || !indicator) return;
    const position = (animate: boolean) => {
      const selected = bar.querySelector<HTMLElement>('[aria-pressed="true"]');
      if (!selected) return;
      indicator.style.transition = animate ? '' : 'none';
      indicator.style.width = `${selected.offsetWidth}px`;
      indicator.style.transform = `translateX(${selected.offsetLeft}px)`;
      if (!animate) {
        void indicator.offsetWidth;
        indicator.style.transition = '';
      }
    };
    position(false);
    const observer = new ResizeObserver(() => position(false));
    observer.observe(bar);
    return () => observer.disconnect();
  }, [preview?.id]);
  useEffect(() => {
    const selected = tabbar.current?.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (selected && pill.current) {
      pill.current.style.width = `${selected.offsetWidth}px`;
      pill.current.style.transform = `translateX(${selected.offsetLeft}px)`;
    }
  }, [filter]);
  async function refresh(id: string, next = latest.current) {
    const seq = ++sequence.current;
    setLoading(true);
    try {
      const data = await api<Preview>(
        `/imports/${id}?page=${next.page}&filter=${next.filter}${next.subjectId ? `&subjectId=${next.subjectId}` : ''}`,
      );
      if (mounted.current && seq === sequence.current && !committed.current) setPreview(data);
    } finally {
      if (mounted.current && seq === sequence.current) setLoading(false);
    }
  }
  async function suggestSubject(id: string) {
    setThinking(true);
    try {
      await api(`/imports/${id}/suggest-subject`, { method: 'POST' });
      if (mounted.current && !committed.current) await refresh(id);
    } catch {
      if (mounted.current && !committed.current)
        setError('Chưa đề xuất được môn. Bạn vẫn có thể chọn môn và nhập câu.');
    } finally {
      if (mounted.current) setThinking(false);
    }
  }
  async function previewFile() {
    if (!file || fileInvalid) return;
    setBusy(true);
    setError('');
    try {
      const form = new FormData();
      form.append('file', file);
      if (subjectId) form.append('subjectId', subjectId);
      const data = await api<Preview>('/imports/preview', { method: 'POST', body: form });
      setPreview(data);
      setPage(1);
      setFilter('ALL');
      if (!subjectId) void suggestSubject(data.id);
    } catch (cause) {
      if (cause instanceof ApiRequestError && [400, 413, 415].includes(cause.status)) setFileInvalid(true);
      setError((cause as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function suggestions() {
    if (!preview) return;
    stop.current = false;
    setSuggesting(true);
    setProgress(0);
    setError('');
    try {
      while (!stop.current && mounted.current && !committed.current) {
        const response = await api<{ rows: unknown[]; attempted: number; unavailable: number }>(
          `/imports/${preview.id}/suggest-difficulty`,
          { method: 'POST', body: '{}' },
        );
        if (!mounted.current || committed.current) break;
        setProgress((n) => n + response.rows.length);
        await refresh(preview.id);
        if (!response.attempted || response.unavailable) {
          if (response.unavailable)
            setError('AI chưa khả dụng. Câu thiếu độ khó vẫn nhập được với mức Chưa phân loại.');
          break;
        }
      }
    } catch (cause) {
      if (mounted.current && !committed.current) setError((cause as Error).message);
    } finally {
      if (mounted.current) setSuggesting(false);
    }
  }
  async function commit() {
    if (!preview || !subjectId) return;
    setBusy(true);
    setError('');
    stop.current = true;
    try {
      const data = await api<Result>(`/imports/${preview.id}/commit`, {
        method: 'POST',
        body: JSON.stringify({ subjectId, acceptAiDifficulty: acceptAi }),
      });
      committed.current = true;
      setResult(data);
      onImported();
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setBusy(false);
    }
  }
  function changeView(nextFilter: string, nextPage = 1, nextSubject = subjectId) {
    setFilter(nextFilter);
    setPage(nextPage);
    setSubjectId(nextSubject);
    latest.current = { page: nextPage, filter: nextFilter, subjectId: nextSubject };
    if (preview) void refresh(preview.id, latest.current).catch((cause) => setError(cause.message));
  }
  const step = result ? 3 : preview ? 2 : 1;
  const select = (
    <Field label="Môn học">
      <select
        aria-label="Môn học"
        value={subjectId}
        disabled={busy}
        onChange={(e) => changeView(filter, 1, e.target.value)}
      >
        <option value="">Để AI đề xuất</option>
        {subjects.map((s) => (
          <option key={s.id} value={s.id}>
            {s.name}
          </option>
        ))}
      </select>
    </Field>
  );
  const suggestion = !subjectId ? preview?.subjectSuggestion : undefined;
  const leftUnknown = preview
    ? Math.max(0, preview.summary.unknown - (acceptAi ? preview.summary.suggested : 0))
    : 0;
  const created =
    result?.created ??
    result?.createdIds.map((id) => ({
      id,
      content: '',
      difficulty: 'UNKNOWN',
      difficultySource: null,
    })) ??
    [];
  return (
    <Panel
      title="Tải tệp câu hỏi"
      action={
        <Close
          onClick={() => {
            stop.current = true;
            onClose();
          }}
        />
      }
    >
      <div className="question-import">
        <PageFileDrop enabled={!preview && !result && !busy} destination="câu hỏi" accept=".xlsx,.csv,.tsv,.docx,.json,.jsonl" onFile={pickFile} onError={(message) => { setFileInvalid(true); setError(message); }} onDraggingChange={setOver} />
        <ol className="qi-steps" aria-label="Các bước nhập câu hỏi">
          {['Tải tệp', 'Rà soát', 'Hoàn tất'].map((name, i) => (
            <li
              key={name}
              aria-current={step === i + 1 ? 'step' : undefined}
              className={step > i + 1 ? 'done' : undefined}
            >
              <span aria-hidden="true">{step > i + 1 ? <Check size={13} /> : i + 1}</span>
              {name}
            </li>
          ))}
        </ol>
        {error && (
          <div role="alert">
            <Notice tone="warning">{error}</Notice>
          </div>
        )}
        <div className="qi-page" key={step}>
          {step === 1 && (
            <div className="qi-upload">
              <div className="qi-upload-main">
                {select}
                <div
                  className={`file-pick qi-drop${over ? ' over' : ''}${file ? ' has-file' : ''}`}
                  aria-disabled={busy}
                  onClick={(event) => {
                    if (!busy && !(event.target as HTMLElement).closest('label, input')) input.current?.click();
                  }}
                >
                  <span className="qi-drop-icon" aria-hidden="true">
                    {file ? <FileSpreadsheet size={22} /> : <FileUp size={22} />}
                  </span>
                  <span className="qi-drop-text">
                    <strong>{file?.name ?? 'Kéo tệp câu hỏi vào đây'}</strong>
                    <small>
                      {busy ? 'Đang kiểm tra tệp…' : file
                        ? `${formatFileSize(file.size)} · ${fileInvalid ? 'Tệp lỗi, hãy chọn lại' : 'sẵn sàng kiểm tra'}`
                        : 'Excel, CSV, TSV, Word, JSON hoặc JSONL · tối đa 5.000 dòng'}
                    </small>
                  </span>
                  <label className="button secondary">
                    {file ? 'Đổi tệp' : 'Chọn tệp'}
                    <input
                      ref={input}
                      name="file"
                      aria-label="Tệp câu hỏi"
                      type="file"
                      accept=".xlsx,.csv,.tsv,.docx,.json,.jsonl"
                      disabled={busy}
                      onChange={(e) => { const next = e.target.files?.[0]; e.target.value = ''; if (next) pickFile(next); }}
                    />
                  </label>
                </div>
                <div className="qi-upload-submit">
                  <p>Có thể thả tệp ở bất kỳ đâu trên trang. Bạn sẽ rà soát và sửa từng dòng trước khi nhập.</p>
                  <button
                    className="button primary"
                    disabled={!file || fileInvalid || busy}
                    onClick={() => void previewFile()}
                  >
                    <Upload size={16} aria-hidden="true" />
                    {busy ? 'Đang kiểm tra...' : 'Xem trước khi nhập'}
                  </button>
                </div>
              </div>
              <aside className="qi-format" aria-labelledby="qi-format-title">
                <header>
                  <h3 id="qi-format-title">Cột trong tệp</h3>
                  <span className="qi-template">
                    {(['xlsx', 'csv', 'docx'] as const).map((format) => (
                      <button
                        key={format}
                        type="button"
                        className="button ghost qi-icon-button"
                        onClick={() =>
                          void apiDownload(`/imports/template?format=${format}`).catch((cause) =>
                            setError(cause.message),
                          )
                        }
                      >
                        <Download size={14} aria-hidden="true" />
                        Tải mẫu {format === 'xlsx' ? 'Excel' : format === 'docx' ? 'Word' : 'CSV'}
                      </button>
                    ))}
                  </span>
                </header>
                <dl>
                  {(
                    [
                      ['question', 'Nội dung câu hỏi', true],
                      ['option_A … option_D', 'Bốn phương án khác nhau', true],
                      ['correct_answer', 'Đáp án đúng: 0=A, 1=B, 2=C, 3=D', true],
                      ['difficulty', 'EASY, MEDIUM, HARD. Để trống thì AI đề xuất', false],
                      ['explanation', 'Lời giải', false],
                      ['id, source, license', 'Mã nguồn, nguồn, giấy phép', false],
                      ['context, bloom_level', 'Ngữ cảnh, mức Bloom', false],
                      ['Word', 'Bảng như trên, hoặc Câu 1. / A.–D. / Đáp án: B', false],
                    ] as const
                  ).map(([column, description, required]) => (
                    <div key={column}>
                      <dt>
                        <code>{column}</code>
                        {required && <span className="qi-required">bắt buộc</span>}
                      </dt>
                      <dd>{description}</dd>
                    </div>
                  ))}
                </dl>
              </aside>
            </div>
          )}
          {step === 2 && preview && (
            <div className="qi-review">
              <section className="qi-list" aria-label="Các dòng trong tệp">
                <div className="qi-metrics">
                  {(
                    [
                      ['total', 'dòng', ''],
                      ['valid', 'hợp lệ', 'ok'],
                      ['errors', 'lỗi', 'err'],
                      ['duplicates', 'trùng mã', ''],
                      ['unknown', 'thiếu độ khó', 'warn'],
                    ] as const
                  ).map(([key, label, tone]) => (
                    <div key={key} className={tone ? `qi-metric-${tone}` : undefined}>
                      <Count value={preview.summary[key]} />
                      <span>{label}</span>
                    </div>
                  ))}
                </div>
                <div className="qi-tabs" ref={tabbar} role="group" aria-label="Lọc dòng">
                  <span ref={pill} className="qi-tab-pill" aria-hidden="true" />
                  {filters.map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      aria-pressed={filter === key}
                      onClick={() => changeView(key)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                {filter.startsWith('HINT:') && (
                  <p className="qi-filter-note">
                    Đang lọc theo một gợi ý.
                    <button
                      className="button ghost qi-icon-button"
                      onClick={() => changeView('ALL')}
                    >
                      Xem tất cả
                    </button>
                  </p>
                )}
                {loading && (
                  <div className="qi-skeleton" role="status">
                    Đang tải dòng...
                  </div>
                )}
                <div className="qi-rows" aria-busy={loading}>
                  {preview.rows.map((row) => (
                    <RowEditor
                      key={`${preview.id}:${row.rowNumber}`}
                      row={row}
                      disabled={busy || loading}
                      save={async (r, body) => {
                        const updated = await api<Row>(
                          `/imports/${preview.id}/rows/${r.rowNumber}`,
                          { method: 'PATCH', body: JSON.stringify(body) },
                        );
                        await refresh(preview.id);
                        return updated;
                      }}
                    />
                  ))}
                </div>
                {!preview.rows.length && <p className="qi-empty">Không có dòng khớp bộ lọc.</p>}
                {preview.pagination.pageCount > 1 && (
                  <div className="qi-pagination">
                    <button
                      className="button secondary qi-icon-button"
                      disabled={loading || page <= 1}
                      onClick={() => changeView(filter, page - 1)}
                    >
                      Trang trước
                    </button>
                    <span>
                      Trang {preview.pagination.page}/{preview.pagination.pageCount} ·{' '}
                      {preview.pagination.total} dòng
                    </span>
                    <button
                      className="button secondary qi-icon-button"
                      disabled={loading || page >= preview.pagination.pageCount}
                      onClick={() => changeView(filter, page + 1)}
                    >
                      Trang sau
                    </button>
                  </div>
                )}
              </section>
              <aside className="qi-side">
                <section className="qi-card qi-setup" aria-label="Môn học và độ khó">
                  {select}
                  {thinking && (
                    <p role="status" className="qi-thinking qi-muted">
                      <Sparkles size={14} aria-hidden="true" /> Đang đề xuất môn...
                    </p>
                  )}
                  {suggestion && (
                    <div className="qi-ai qi-suggest">
                      <strong>
                        <Sparkles size={13} aria-hidden="true" />
                        {suggestion.method === 'single'
                          ? 'Môn duy nhất được phân công'
                          : suggestion.method === 'lexical'
                            ? 'Gợi ý theo ngân hàng câu hỏi'
                            : `AI đề xuất${suggestion.method === 'mock' ? ' · mock (demo)' : ''}`}
                      </strong>
                      <p>{subjects.find((s) => s.id === suggestion.subjectId)?.name}</p>
                      <small>{suggestion.reason}</small>
                      <button
                        className="button secondary qi-icon-button"
                        disabled={busy}
                        onClick={() => changeView(filter, 1, suggestion.subjectId)}
                      >
                        Dùng môn này
                      </button>
                    </div>
                  )}
                  <div className="qi-divider" />
                  <div className="qi-difficulty">
                    <div className="qi-difficulty-head">
                      <strong>Độ khó</strong>
                      <span role="status" className={suggesting ? 'qi-thinking' : ''}>
                        {suggesting
                          ? `Đang đề xuất · ${progress} câu xong`
                          : preview.summary.suggested
                            ? `${preview.summary.suggested} câu có đề xuất`
                            : preview.summary.unknown
                              ? `${preview.summary.unknown} câu chưa có`
                              : 'Đủ cho mọi câu'}
                      </span>
                    </div>
                    <div className="qi-difficulty-actions">
                      <button
                        className="button secondary qi-icon-button"
                        disabled={suggesting || busy || !preview.summary.unknown}
                        onClick={() => void suggestions()}
                      >
                        <Sparkles size={14} aria-hidden="true" />
                        Đề xuất độ khó
                      </button>
                      {suggesting && (
                        <button
                          className="button ghost qi-icon-button"
                          onClick={() => {
                            stop.current = true;
                          }}
                        >
                          Dừng đề xuất
                        </button>
                      )}
                    </div>
                    <label className="qi-check">
                      <input
                        type="checkbox"
                        checked={acceptAi}
                        onChange={(e) => setAcceptAi(e.target.checked)}
                      />
                      Dùng độ khó AI đề xuất khi nhập
                    </label>
                  </div>
                </section>
                <section className="qi-card qi-finish" aria-label="Gợi ý và nhập">
                  {!!preview.hints.length && (
                    <div className="qi-batch-hints">
                      <h3>Gợi ý cho cả tệp</h3>
                      <ul>
                        {preview.hints.map((h) => (
                          <li key={h.code}>
                            <Lightbulb size={14} aria-hidden="true" />
                            <span>{h.message}</span>
                            {!!h.rowNumbers?.length && h.code !== 'REVIEW_REQUIRED' && (
                              <button
                                className="qi-link"
                                onClick={() => changeView(`HINT:${h.code}`)}
                              >
                                Lọc
                              </button>
                            )}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                  <footer className="qi-footer">
                    <p>
                      Câu mới luôn chờ duyệt.
                      {leftUnknown > 0 &&
                        ` ${leftUnknown} câu sẽ nhập với độ khó Chưa phân loại.`}{' '}
                      Bản xem trước hết hạn lúc{' '}
                      {new Date(preview.expiresAt).toLocaleTimeString('vi-VN')}.
                    </p>
                    {!subjectId && <p className="qi-need">Chọn môn học để nhập.</p>}
                    <button
                      className="button primary"
                      disabled={
                        busy ||
                        !subjectId ||
                        !preview.summary.valid ||
                        Date.now() >= Date.parse(preview.expiresAt)
                      }
                      onClick={() => void commit()}
                    >
                      {busy ? 'Đang nhập...' : `Nhập ${preview.summary.importable} câu (chờ duyệt)`}
                    </button>
                  </footer>
                </section>
              </aside>
            </div>
          )}
          {step === 3 && result && (
            <div className="qi-complete">
              <header className="qi-done-head">
                <span className="qi-success" aria-hidden="true">
                  <Check size={22} />
                </span>
                <div>
                  <h3>Nhập câu hỏi hoàn tất</h3>
                  <p role="status">
                    Đã tạo {result.imported} câu chờ duyệt · Trùng bỏ qua {result.skipped} · Bị loại{' '}
                    {result.rejected}
                  </p>
                </div>
                <button className="button primary" onClick={onClose}>
                  Xem trong ngân hàng câu hỏi
                  <ArrowRight size={16} aria-hidden="true" />
                </button>
              </header>
              {!!created.length && (
                <ol className="qi-done-list" aria-label="Câu vừa tạo">
                  {created.map(({ id, content, difficulty, difficultySource }, i) => (
                    <li key={id} style={{ '--i': i } as CSSProperties}>
                      <span className="qi-done-no" aria-hidden="true">
                        {i + 1}
                      </span>
                      <span className="qi-created">
                        <strong>{content || `Câu vừa tạo ${i + 1}`}</strong>
                        <small>
                          {difficultyLabel(difficulty)}
                          {difficultySource === 'AI' && (
                            <span className="qi-ai-label">AI đề xuất</span>
                          )}
                        </small>
                      </span>
                      <button
                        className="button ghost qi-icon-button"
                        onClick={() => navigate(`/lecturer/questions/${id}/edit`)}
                      >
                        <Pencil size={14} aria-hidden="true" />
                        Chỉnh sửa
                      </button>
                    </li>
                  ))}
                </ol>
              )}
            </div>
          )}
        </div>
      </div>
    </Panel>
  );
}

// Bỏ mã lỗi kỹ thuật ở đầu (vd "empty_option: ") khi hiển thị cho giảng viên.
function plain(message: string) {
  return message.replace(/^[a-z_]+:\s*/, '');
}
