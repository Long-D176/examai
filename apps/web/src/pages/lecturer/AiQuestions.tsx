import { SubjectCombobox } from '../../SubjectCombobox';
import { RichEditor } from '../../rich-editor';
import { RichContent, textToHtml } from '../../rich-text';
import { PageFileDrop } from '../../PageFileDrop';
import { SimilarQuestions, similarityLabel, type SimilarResult } from '../../SimilarQuestions';
import { FormEvent, useEffect, useRef, useState } from 'react';
import { isPdfFile, KNOWLEDGE_ACCEPT, PDF_FILE_ERROR, SINGLE_FILE_ERROR } from '../../pdf-upload';
import { Bot, Check, ChevronDown, FileText, MessageSquareText, Lightbulb, Pencil, Plus, Save, Send, Sparkles, Upload, X } from 'lucide-react';
import { SubjectCheck } from './SubjectCheck';
import { QuestionReviewPanel } from './QuestionReviewPanel';
import { CandidateHistory } from './Insights';
import { NavLink } from 'react-router-dom';
import { api } from '../../api';
import { formatFileSize, normalizeIntegerInput, statusLabel } from '../../format';
import type { AiCandidate, AiConfig, AiJob, ErrorProp, Subject } from '../../types';
import { Badge, Empty, Field, Notice, PageIntro, Panel } from '../../ui';
import { forgetJobId, rememberedJobId, rememberJobId } from './ai-last-job';
import { AiCandidateSkeleton, AiLoading, STUCK_AFTER_SECONDS, useElapsed } from './AiLoading';
import { aiDuplicateWarning, shortDocumentWarning } from './ai-status';
import './ai-questions.css';
import { useFitPanel } from './useFitPanel';

// Mã lỗi do worker/API ghi; giữ mã gốc trong ngoặc để tra cứu docs/API.md.
export const AI_JOB_ERRORS: Record<string, string> = {
  AI_DOCUMENT_REQUIRED: 'Cần chọn ít nhất một tài liệu nguồn đã sẵn sàng.',
  DOCUMENT_HAS_NO_TEXT: 'Tài liệu không có văn bản để sinh câu hỏi (PDF scan cần OCR).',
  PROVIDER_TIMEOUT: 'AI không phản hồi kịp thời gian chờ. Hãy thử lại.',
  JOB_BUDGET_EXCEEDED: 'Tác vụ AI đã hết thời gian cho phép. Hãy thử lại với ít câu hơn.',
  PROVIDER_UNREACHABLE: 'Không kết nối được tới dịch vụ AI. Thử lại sau hoặc báo quản trị viên.',
  PROVIDER_BAD_RESPONSE: 'Dịch vụ AI trả về dữ liệu không đọc được.',
  PROVIDER_INVALID_OUTPUT: 'AI không tạo được câu hỏi đúng định dạng sau số lần thử cho phép.',
  NO_VALID_CANDIDATES: 'Không có câu nào vượt qua bước tự kiểm đáp án. Các câu bên dưới cần sửa trước khi dùng.',
  REMOTE_ENDPOINT_NOT_ALLOWED: 'Cấu hình AI của hệ thống không cho phép gửi học liệu đi. Hãy báo quản trị viên.',
  AI_BASE_URL_NOT_CONFIGURED: 'Dịch vụ AI chưa được cấu hình. Hãy báo quản trị viên.',
  AI_MODEL_NOT_CONFIGURED: 'Dịch vụ AI chưa được cấu hình. Hãy báo quản trị viên.',
  UNKNOWN_PROVIDER: 'Dịch vụ AI chưa được cấu hình đúng. Hãy báo quản trị viên.',
  LEASE_EXPIRED_RETRIES_EXHAUSTED: 'Worker dừng giữa chừng quá số lần cho phép.',
  VALIDATION_FAILED: 'Có câu không hợp lệ về cấu trúc.',
};

export const AI_CANDIDATE_ERRORS: Record<string, string> = {
  self_check_mismatch: 'Tự kiểm đáp án không khớp: khi giải lại mà không biết đáp án, AI chọn phương án khác. Câu có thể sai hoặc có nhiều đáp án đúng.',
  self_check_unparsed: 'Không đọc được kết quả tự kiểm đáp án.',
  catch_all_option: 'Có phương án kiểu "tất cả đều đúng" hoặc "cả A và B".',
  duplicate_options: 'Có phương án trùng nhau.',
  empty_option: 'Có phương án rỗng.',
  empty_question: 'Thân câu rỗng.',
  empty_explanation: 'Thiếu lời giải.',
  duplicate_in_job: 'Trùng hoặc gần trùng một câu khác trong cùng lượt sinh.',
  copy_corruption: 'Đoạn chép từ tài liệu bị hỏng (chữ bị cắt và chèn dấu hai chấm).',
  truncated_option: 'Có phương án bị cắt cụt giữa chừng.',
  distractor_check_unparsed: 'Không đọc được kết quả kiểm phương án sai.',
  multiple_correct: 'Có phương án khác cũng được tài liệu khẳng định là đúng (câu có nhiều đáp án đúng).',
};

export function aiJobErrorText(code?: string | null, retryAfterSeconds?: number) {
  if (code === 'PROVIDER_QUOTA_EXHAUSTED') return `Đã hết hạn mức AI miễn phí trong ngày.${retryAfterSeconds !== undefined ? ` Có thể thử lại sau khoảng ${Math.ceil(retryAfterSeconds / 3600)} giờ.` : ''}`;
  if (!code) return 'Tác vụ AI thất bại.';
  return `${AI_JOB_ERRORS[code] ?? (code.startsWith('PROVIDER_HTTP_') ? 'Dịch vụ AI đang báo lỗi.' : 'Tác vụ AI thất bại.')} Mã hỗ trợ: ${code}`;
}

export function aiCandidateErrorText(item: unknown) {
  if (typeof item !== 'string') return JSON.stringify(item);
  const [code, detail] = item.split(':');
  const text = AI_CANDIDATE_ERRORS[code] ?? item;
  if (code === 'self_check_mismatch' && detail) return `${text} AI chọn ${detail}.`;
  if (code === 'multiple_correct' && detail) return `${text} Phương án bị nghi cũng đúng: ${detail}.`;
  return text;
}

type CandidateDraft = Pick<AiCandidate['payload'], 'question' | 'questionHtml' | 'options' | 'optionsHtml' | 'answer' | 'explanation' | 'explanationHtml'> & { reason?: string };

function hasErrors(c: AiCandidate) { return Array.isArray(c.validationErrors) ? c.validationErrors.length > 0 : Boolean(c.validationErrors); }

function CandidateEditor({ candidate, busy, onCancel, onSave }: {
  candidate: AiCandidate; busy: boolean; onCancel: () => void; onSave: (body: CandidateDraft) => Promise<void>;
}) {
  // Chỉ trường đã sửa mới thay chữ gốc; mở trình soạn không chuẩn hóa các trường còn lại.
  const [draft, setDraft] = useState<CandidateDraft>(() => {
    const { question, questionHtml, options, optionsHtml, answer, explanation, explanationHtml } = candidate.payload;
    return { question, questionHtml, options, optionsHtml, answer, explanation, explanationHtml };
  });
  const fieldId = (name: string) => `candidate-${candidate.id}-${name}`;
  return <form className="form-grid candidate-editor" onSubmit={(event) => { event.preventDefault(); void onSave(draft); }}>
    <div className="field"><span>Nội dung</span>
      <RichEditor id={fieldId('question')} label="Nội dung" resetKey={candidate.id} initialHtml={candidate.payload.questionHtml || textToHtml(candidate.payload.question)}
        onChange={(value) => setDraft((d) => ({ ...d, question: value.text, questionHtml: value.html }))} />
    </div>
    {candidate.payload.options.map((option, index) => {
      const label = `Phương án ${String.fromCharCode(65 + index)}`;
      return <div className="field" key={index}><span>{label}</span>
        <RichEditor compact id={fieldId(`option${index}`)} label={label} resetKey={candidate.id} initialHtml={candidate.payload.optionsHtml?.[index] || textToHtml(option)}
          onChange={(value) => setDraft((d) => ({ ...d, options: d.options.map((text, i) => i === index ? value.text : text), optionsHtml: d.options.map((_, i) => i === index ? value.html : d.optionsHtml?.[i] ?? '') }))} />
      </div>;
    })}
    <Field label="Đáp án đúng"><select name="answer" value={draft.answer} onChange={(event) => setDraft((d) => ({ ...d, answer: Number(event.target.value) }))}>
      {[0, 1, 2, 3].map((index) => <option key={index} value={index}>{String.fromCharCode(65 + index)}</option>)}
    </select></Field>
    <div className="field"><span>Lời giải</span>
      <RichEditor id={fieldId('explanation')} label="Lời giải" resetKey={candidate.id} initialHtml={candidate.payload.explanationHtml || textToHtml(candidate.payload.explanation)}
        onChange={(value) => setDraft((d) => ({ ...d, explanation: value.text, explanationHtml: value.html }))} />
    </div>
    <label className="candidate-feedback">Lý do sửa (tùy chọn)<input maxLength={500} value={draft.reason ?? ''} onChange={e => setDraft({ ...draft, reason: e.target.value })} /></label>
    <div className="form-actions">
      <button type="button" className="button secondary" disabled={busy} onClick={onCancel}>Hủy</button>
      <button className="button primary" disabled={busy}><Save size={16} /> Lưu câu AI</button>
    </div>
  </form>;
}

/** Mất kết nối chớp nhoáng (vd đang triển khai bản mới) thì chưa báo; 3 lần liên tiếp (khoảng 13 giây) mới báo. */
const POLL_FAILURES_BEFORE_WARNING = 3;

export function AiQuestions({ setError }: ErrorProp) {
  const [warning, setWarning] = useState('');
  const [subjects, setSubjects] = useState<Subject[]>([]);
  const [subjectId, setSubjectId] = useState('');
  const subjectSelect = useRef<HTMLButtonElement>(null);
  const [job, setJob] = useState<AiJob | null>(null);
  const [jobId, setJobId] = useState(() => new URLSearchParams(window.location.search).get('job') ?? rememberedJobId());
  const [doc, setDoc] = useState('');
  const [docName, setDocName] = useState('');
  const [documentStatus, setDocumentStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const [draggingPdf, setDraggingPdf] = useState(false);
  const [fileFeedback, setFileFeedback] = useState('');
  const [docSize, setDocSize] = useState(0);
  const uploadingPdf = useRef(false);
  const [editingCandidate, setEditingCandidate] = useState<string | null>(null);
  const [reasons, setReasons] = useState<Record<string,string>>({});
  const pollSequence = useRef(0);
  // Thông báo mất kết nối do chính vòng hỏi trạng thái đặt: phải tự tắt khi có mạng lại.
  const pollErrorShown = useRef(false);
  const layout = useRef<HTMLDivElement>(null);
  useFitPanel(layout);
  // Báo nhận tệp thành công chỉ hiện vài giây để không che form; đang tải và lỗi thì giữ nguyên.
  useEffect(() => {
    if (!fileFeedback.startsWith('Đã nhận')) return;
    const timer = window.setTimeout(() => setFileFeedback(''), 5000);
    return () => window.clearTimeout(timer);
  }, [fileFeedback]);
  const submitButton = useRef<HTMLButtonElement>(null);
  const [aiConfig, setAiConfig] = useState<AiConfig | null>(null);
  useEffect(() => {
    api<AiConfig>('/ai/config').then(setAiConfig).catch(() => setAiConfig(null));
  }, []);
  useEffect(() => {
    api<{ items: Subject[] }>('/subjects')
      .then((d) => {
        setSubjects(d.items);
        setSubjectId(d.items[0]?.id ?? '');
      })
      .catch((e) => setError(e.message));
  }, [setError]);
  useEffect(() => {
    if (!jobId) return;
    const sequence = ++pollSequence.current;
    api<AiJob>(`/ai/jobs/${jobId}`).then((loaded) => { if (sequence === pollSequence.current) { setJob(loaded); rememberJobId(loaded.id); } }).catch((e) => {
      // Mã đã nhớ không còn xem được (đổi tài khoản, đã xoá): bỏ đi, không báo lỗi cho người không hề mở nó.
      if (!new URLSearchParams(window.location.search).get('job') && rememberedJobId() === jobId) forgetJobId();
      else setError((e as Error).message);
    });
    return () => { pollSequence.current += 1; };
  }, [jobId, setError]);
  const activeJobId = job?.id;
  const activeJobStatus = job?.status;
  useEffect(() => {
    if (!activeJobId || !activeJobStatus || !['PENDING', 'QUEUED', 'RUNNING'].includes(activeJobStatus)) return;
    let stopped = false;
    let timer = 0;
    let delay = 1800;
    let failures = 0;
    const sequence = ++pollSequence.current;
    const poll = async () => {
      try { const updated = await api<AiJob>(`/ai/jobs/${activeJobId}`); if (stopped || sequence !== pollSequence.current) return; setJob(updated); delay = 1800; failures = 0; if (pollErrorShown.current) { pollErrorShown.current = false; setError(''); } }
      catch (e) { if (!stopped && sequence === pollSequence.current) { delay = Math.min(delay * 2, 15000); if (++failures >= POLL_FAILURES_BEFORE_WARNING) { pollErrorShown.current = true; setError(`Không thể cập nhật trạng thái AI. Đang thử lại: ${(e as Error).message}`); } } }
      if (!stopped) timer = window.setTimeout(poll, delay);
    };
    timer = window.setTimeout(poll, delay);
    return () => { stopped = true; pollSequence.current += 1; window.clearTimeout(timer); };
  }, [activeJobId, activeJobStatus, setError]);
  useEffect(() => {
    if (!doc || ['READY', 'FAILED'].includes(documentStatus)) return;
    let stopped = false; let timer = 0; let delay = 2000;
    const pollDocument = async () => {
      try { const updated = await api<{ status: string }>(`/knowledge/documents/${doc}`); if (stopped) return; setDocumentStatus(updated.status); setDocName((name) => `${name.split(' - ')[0]} - ${updated.status}`); delay = 2000; }
      catch (error) { if (!stopped) { setError(`Không thể cập nhật trạng thái tài liệu: ${(error as Error).message}`); delay = Math.min(delay * 2, 15000); } }
      if (!stopped && !['READY', 'FAILED'].includes(documentStatus)) timer = window.setTimeout(pollDocument, delay);
    };
    timer = window.setTimeout(pollDocument, delay);
    return () => { stopped = true; window.clearTimeout(timer); };
  }, [doc, documentStatus, setError]);
  async function upload(file?: File) {
    if (!file || busy || uploadingPdf.current) return;
    if (!isPdfFile(file)) { setError(PDF_FILE_ERROR); return; }
    if (!file.size) {
      setFileFeedback(`${file.name} · ${formatFileSize(0)} · Tệp tài liệu rỗng.`);
      setError('Tệp tài liệu rỗng (0 B).');
      return;
    }
    const form = new FormData();
    form.append('file', file);
    uploadingPdf.current = true;
    setError('');
    setBusy(true);
    setFileFeedback(`Đang tải tài liệu: ${file.name}`);
    try {
      const d = await api<{ id: string; status: string; message?: string }>(
        '/knowledge/documents',
        { method: 'POST', body: form },
      );
      setDoc(d.id);
      setDocSize(file.size);
      setFileFeedback(`Đã nhận ${file.name}. Trạng thái: ${statusLabel(d.status)}.`);
      setDocName(file.name);
      setDocumentStatus(d.status);
      if (d.message) setError(d.message);
    } catch (err) {
      setFileFeedback('Chưa tải được tài liệu. Xem thông báo lỗi trên trang.');
      setError((err as Error).message);
    } finally {
      uploadingPdf.current = false;
      setBusy(false);
    }
  }
  async function generate(e: FormEvent<HTMLFormElement>) {
    if (aiConfig?.disabled) { e.preventDefault(); return; }
    e.preventDefault();
    const d = new FormData(e.currentTarget);
    const count = Number(d.get('count'));
    if (!Number.isInteger(count) || count < 1 || count > 20) { setError('Số câu từ 1 đến 20.'); return; }
    setBusy(true);
    try {
      const j = await api<{ id: string; status: string; isMock?: boolean; createdAt?: string; warnings?: string[]; suggestedCount?: number }>('/ai/jobs', {
        method: 'POST',
        body: JSON.stringify({
          subjectId,
          difficulty: d.get('difficulty'),
          count,
          documentIds: doc && documentStatus === 'READY' ? [doc] : [],
        }),
      });
      setJob({ ...j, requestedCount: count, candidates: [] } as typeof job & object);
      setEditingCandidate(null);
      setWarning(shortDocumentWarning(j, count));
      setJobId(j.id);
      rememberJobId(j.id);
      const params = new URLSearchParams(window.location.search); params.set('job', j.id); window.history.replaceState(window.history.state, '', `${window.location.pathname}?${params.toString()}`);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }
  /** Đóng tác vụ đang xem để sinh lượt khác. Giữ môn, độ khó, số câu và tài liệu đã chọn. */
  function startNewRun() {
    const unhandled = job?.candidates.filter((c) => c.status === 'DRAFT').length ?? 0;
    if (unhandled && !window.confirm(`Còn ${unhandled} câu chưa đưa vào ngân hàng. Tạo lượt mới sẽ đóng danh sách này. Tiếp tục?`)) return;
    setJob(null);
    setJobId('');
    setWarning('');
    setEditingCandidate(null);
    setError('');
    forgetJobId();
    const params = new URLSearchParams(window.location.search);
    params.delete('job');
    window.history.replaceState(window.history.state, '', `${window.location.pathname}${params.size ? `?${params.toString()}` : ''}`);
    window.scrollTo({ top: 0 });
    // Đợi vẽ lại để nút hết bị khoá rồi mới đưa con trỏ vào.
    window.setTimeout(() => submitButton.current?.focus(), 0);
  }
  async function accept(id: string) {
    setBusy(true);
    try {
      // Không chặn việc chấp nhận khi không tải được gợi ý: dùng kết quả worker đã ghi lúc sinh câu.
      const stored = job?.candidates.find((c) => c.id === id)?.generationMeta?.similar ?? [];
      const similar = await api<SimilarResult>(`/ai/candidates/${id}/similar`).catch(() => ({ items: stored }));
      if (similar.items.some(item => item.level === 'NEAR_DUPLICATE') && !window.confirm('Câu này gần trùng ngân hàng. Bạn vẫn muốn đưa vào ngân hàng chờ duyệt?')) return;
      const question = await api<{ id: string }>(`/ai/candidates/${id}/accept`, { method: 'POST', body: JSON.stringify({ revision: job?.candidates.find(c => c.id === id)?.revision, reason: reasons[id] }) });
      if (job)
        setJob({
          ...job,
          candidates: job.candidates.map((c) => (c.id === id ? { ...c, revision: (c.revision ?? 1) + 1, status: 'ACCEPTED', acceptedQuestionId: question.id } : c)),
        });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function saveCandidate(candidate: AiCandidate, body: CandidateDraft) {
    setBusy(true);
    try {
      await api(`/ai/candidates/${candidate.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ ...body, revision: candidate.revision }),
      });
      if (job) setJob(await api<AiJob>(`/ai/jobs/${job.id}`));
      setEditingCandidate(null);
    } catch (error) {
      setError((error as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function rejectCandidate(id: string) {
    try {
      await api(`/ai/candidates/${id}/reject`, { method: 'POST', body: JSON.stringify({ revision: job?.candidates.find(c => c.id === id)?.revision, reason: reasons[id] }) });
      if (job) setJob(await api<AiJob>(`/ai/jobs/${job.id}`));
    } catch (error) {
      setError((error as Error).message);
    }
  }
  const selected = subjects.find((s) => s.id === subjectId);
  const documentRequired = Boolean(aiConfig?.requiresDocument);
  const running = Boolean(job && ['PENDING', 'QUEUED', 'RUNNING'].includes(job.status));
  const elapsed = useElapsed(job?.createdAt, running);
  // Đang chạy thì không cho gửi chồng; quá hạn tổng (worker kẹt) thì mở lại để trang không bị khoá mãi.
  const locked = running && elapsed < STUCK_AFTER_SECONDS;
  const canRestart = Boolean(job) && !locked;
  const isDemo = job?.isMock ?? aiConfig?.isMock ?? false;
  return (
    <>
      <PageFileDrop enabled={!busy} destination="tài liệu nguồn" accept={KNOWLEDGE_ACCEPT} singleError={SINGLE_FILE_ERROR} typeError={PDF_FILE_ERROR} onFile={(file) => void upload(file)} onError={(message) => { setError(message); setFileFeedback('Chưa nhận được tài liệu. Kiểm tra định dạng và chỉ thả một tệp.'); }} onDraggingChange={setDraggingPdf} />
      {fileFeedback && <div className="file-drop-feedback" role="status">{fileFeedback} <button type="button" className="button ghost small" aria-label="Ẩn thông báo tệp" onClick={() => setFileFeedback('')}><X size={16} aria-hidden="true" /></button></div>}
      <PageIntro
        title="Sinh câu hỏi bằng AI"
        description="Tạo câu nháp từ tài liệu và kiểm tra trước khi đưa vào ngân hàng."
      />
      <div className="ai-layout" ref={layout}>
        {aiConfig?.disabled && <Notice tone="info">Chức năng AI đang tắt trên máy chủ này</Notice>}
        <Panel title="Cấu hình tạo câu hỏi">
          <form className="form-grid" onSubmit={generate} noValidate>
            <Field label="Tài liệu nguồn">
              <label
                className={`file-pick upload-box pdf-upload${draggingPdf && !busy ? ' is-dragging' : ''}`}
                aria-disabled={busy}
              >
                <Upload size={20} />
                <span>{docName || (documentRequired ? 'Chọn tài liệu nguồn (bắt buộc)' : 'Không dùng tài liệu (chế độ demo có thể sinh câu không kèm nguồn)')}</span>
                <small>{busy ? 'Đang xử lý…' : docName ? `${formatFileSize(docSize)} · bấm để chọn tệp khác` : 'PDF, DOCX, XLSX, CSV, TXT, MD'}</small>
                <input type="file" accept={KNOWLEDGE_ACCEPT} disabled={busy} onChange={(event) => {
                  const file = event.currentTarget.files?.[0];
                  event.currentTarget.value = '';
                  void upload(file);
                }} />
              </label>
              {doc && !documentRequired && <button type="button" className="button ghost small" onClick={() => { setDoc(''); setDocName(''); setDocumentStatus(''); }}>Bỏ tài liệu, tiếp tục không dùng nguồn</button>}
              <small className="field-help">Bấm để chọn hoặc thả một tệp ở bất kỳ đâu trên trang: PDF, Word (.docx), Excel (.xlsx), CSV, TXT hoặc Markdown.</small>
              {docName && <small className="field-help">Trạng thái tài liệu: {statusLabel(documentStatus)}. Tài liệu phải sẵn sàng trước khi chọn làm nguồn.</small>}
            </Field>
            <Field label="Môn học">
              <SubjectCombobox hideLabel ariaLabel="Môn học" triggerRef={subjectSelect} subjects={subjects} value={subjectId} onChange={setSubjectId} />
            </Field>
            <SubjectCheck documentId={documentStatus === 'READY' ? doc : ''} subjectId={subjectId} disabled={!aiConfig || aiConfig.disabled}
              onSwitch={(id) => { setSubjectId(id); subjectSelect.current?.focus(); }} />
            <div className="field-row">
              <Field label="Độ khó">
                <select name="difficulty">
                  <option value="EASY">Dễ</option>
                  <option value="MEDIUM">Trung bình</option>
                  <option value="HARD">Khó</option>
                </select>
              </Field>
              <Field label="Số câu">
                <input name="count" type="number" min="1" max="20" defaultValue="5" onBlur={(event) => { event.currentTarget.value = normalizeIntegerInput(event.currentTarget.value); }} />
              </Field>
            </div>
            <div className="ai-submit-bar">
              <button ref={submitButton} className="button primary wide ai-submit" disabled={!aiConfig || aiConfig.disabled || busy || locked || !selected || (Boolean(doc) && documentStatus !== 'READY') || (documentRequired && !(doc && documentStatus === 'READY'))}>
                <Sparkles size={18} /> {busy ? 'Đang xử lý...' : locked ? 'Đang tạo…' : 'Tạo câu hỏi bằng AI'}
              </button>
            </div>
          </form>
        </Panel>
        <section>
          {warning && <Notice tone="info">{warning}</Notice>}
          {job && aiDuplicateWarning(job) && <Notice tone="info">{aiDuplicateWarning(job)}</Notice>}
          <div className="section-heading">
            <div>
              <h2>Kết quả sinh câu hỏi</h2>
              <p>Câu AI luôn cần giảng viên kiểm duyệt.</p>
            </div>
            {job && <div className="ai-run-actions">
              <Badge value={job.status} />
              {isDemo && <Badge value="DEMO · MOCK" />}
              {canRestart && <button type="button" className="button secondary small" onClick={startNewRun}><Plus size={15} /> Tạo lượt mới</button>}
            </div>}
          </div>
          {!job ? (
            <Empty
              icon={Bot}
              title="Chưa có tác vụ AI"
              text={documentRequired ? 'Tải lên tài liệu nguồn (PDF, Word, Excel, CSV, TXT), chọn môn, độ khó và số câu.' : 'Chọn tài liệu nếu cần nguồn trích dẫn, hoặc tiếp tục mà không dùng tài liệu.'}
            />
          ) : job.status === 'FAILED' && !job.candidates.length ? (
              <Notice tone="error">{aiJobErrorText(job.errorCode, job.stats?.retryAfterSeconds)}</Notice>
          ) : (
            <div className="candidate-list">
              {running && <AiLoading job={job} elapsed={elapsed} />}
              {job.status === 'FAILED' && <Notice tone="error">{aiJobErrorText(job.errorCode, job.stats?.retryAfterSeconds)}</Notice>}
              {job.errorCode === 'PARTIAL_RESULT' && job.stats?.quotaExhausted && <Notice tone="info">{aiJobErrorText('PROVIDER_QUOTA_EXHAUSTED', job.stats.retryAfterSeconds)}</Notice>}
              {job.errorCode === 'PARTIAL_RESULT' && <Notice tone="info">Chỉ {job.stats?.valid ?? 0}/{job.stats?.requested ?? job.candidates.length} câu vượt qua mọi bước kiểm tra tự động. Câu có cảnh báo cần sửa trước khi đưa vào ngân hàng.</Notice>}
              {job.candidates.map((c, i) => (
                <article className={`candidate-card${hasErrors(c) ? ' has-errors' : ''}`} key={c.id} data-status={c.status}>
                  <div className="candidate-head">
                    <h3>Câu {i + 1}</h3>
                    {(c.revision ?? 1) > 1 && <small>Phiên bản {c.revision}</small>}
                    <div className="candidate-head-tags">
                      {c.generationMeta?.similar?.[0] && <span className={`status-badge ${c.generationMeta.similar[0].level === 'NEAR_DUPLICATE' ? 'warning' : 'neutral'}`}>{similarityLabel(c.generationMeta.similar[0])}</span>}
                      <Badge value={c.status} />
                    </div>
                  </div>
                  {editingCandidate === c.id ? (
                    <CandidateEditor candidate={c} busy={busy} onCancel={() => setEditingCandidate(null)} onSave={(body) => saveCandidate(c, body)} />
                  ) : (
                    <>
                      <RichContent className="candidate-question" text={c.payload.question} html={c.payload.questionHtml} />
                      <ol className="candidate-options" aria-label="Phương án">
                        {c.payload.options.map((o, oi) => (
                          <li
                            className={`candidate-option${c.payload.answer === oi ? ' correct' : ''}`}
                            key={`${oi}-${o}`}
                          >
                            <b className="candidate-letter">{String.fromCharCode(65 + oi)}</b>
                            <RichContent text={o} html={c.payload.optionsHtml?.[oi]} />
                            {c.payload.answer === oi && <span className="candidate-correct-tag"><Check size={18} strokeWidth={3} aria-hidden="true" /><span>Đáp án đúng</span></span>}
                          </li>
                        ))}
                      </ol>
                      {(c.payload.explanation || c.payload.sources?.length || c.payload.context) ? <div className="candidate-notes">
                        {c.payload.explanation && (
                          <div className="candidate-explanation">
                            <Lightbulb size={16} aria-hidden="true" />
                            <div><strong>Lời giải</strong><RichContent text={c.payload.explanation} html={c.payload.explanationHtml} /></div>
                          </div>
                        )}
                        {(c.payload.sources?.length || c.payload.context) ? <div className="candidate-source">
                          {c.payload.sources?.length ? <p className="candidate-source-line"><FileText size={14} aria-hidden="true" /><span>Nguồn: {Array.from(c.payload.sources.reduce((byDoc, s) => byDoc.set(s.sourceName, [...new Set([...(byDoc.get(s.sourceName) ?? []), s.page])]), new Map<string, number[]>())).map(([name, pages]) => `${name}, trang ${pages.join(', ')}`).join('; ')}</span></p> : null}
                          {c.payload.context && <details><summary>Trích đoạn nguồn <ChevronDown size={14} aria-hidden="true" /></summary><blockquote tabIndex={0} aria-label="Trích đoạn nguồn">{c.payload.context.replace(/\n{3,}/g, '\n\n').trim()}</blockquote></details>}
                        </div> : null}
                      </div> : null}
                      <div className="candidate-tools">
                        <QuestionReviewPanel review={c.generationMeta?.questionReview} />
                        <SimilarQuestions showIcon key={JSON.stringify(c.payload)} endpoint={`/ai/candidates/${c.id}/similar`} />
                        {c.status === 'DRAFT' && <details className="candidate-comment">
                          <summary><MessageSquareText size={16} aria-hidden="true" />{reasons[c.id]?.trim() ? 'Đã nhập phản hồi' : 'Thêm phản hồi'}<ChevronDown size={14} aria-hidden="true" /></summary>
                          <label className="candidate-feedback">Phản hồi khi nhận hoặc từ chối (tùy chọn)
                            <input maxLength={500} placeholder="Ví dụ: Hai phương án cùng đúng" value={reasons[c.id] ?? ''} onChange={e => setReasons({ ...reasons, [c.id]: e.target.value })} />
                          </label>
                        </details>}
                      </div>
                      {(c.revision ?? 1) > 1 && <CandidateHistory key={c.revision} id={c.id} />}
                      {Array.isArray(c.validationErrors) && c.validationErrors.length > 0 && <Notice tone="error">{c.validationErrors.map(aiCandidateErrorText).join(' · ')} Sửa câu rồi lưu để có thể đưa vào ngân hàng.</Notice>}
                      {c.validationErrors && !Array.isArray(c.validationErrors) && <Notice tone="error">{typeof c.validationErrors === 'string' ? c.validationErrors : JSON.stringify(c.validationErrors)}</Notice>}
                      {c.status === 'DRAFT' && (
                        <div className="row-actions candidate-actions">
                          <button
                            className="button secondary small"
                            onClick={() => setEditingCandidate(c.id)}
                          >
                            <Pencil size={15} /> Chỉnh sửa
                          </button>
                          <button
                            className="button small candidate-reject"
                            onClick={() => void rejectCandidate(c.id)}
                          >
                            <X size={15} /> Từ chối
                          </button>
                          {!hasErrors(c) && (
                            <button className="button primary small candidate-accept" disabled={busy} onClick={() => accept(c.id)}>
                              <Send size={15} /> Đưa vào ngân hàng chờ duyệt
                            </button>
                          )}
                        </div>
                      )}
                      {c.status === 'ACCEPTED' && <div className="row-meta"><Badge value="PENDING" /><span>Câu đang chờ duyệt trong ngân hàng.</span><NavLink to="/lecturer/questions?status=PENDING">Mở câu chờ duyệt</NavLink></div>}
                    </>
                  )}
                </article>
              ))}
              {running && <AiCandidateSkeleton />}
              {canRestart && job.candidates.length > 0 && <button type="button" className="button secondary" onClick={startNewRun}><Plus size={16} /> Tạo lượt mới</button>}
            </div>
          )}
        </section>
      </div>
    </>
  );
}
