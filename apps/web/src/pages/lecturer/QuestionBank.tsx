import { QuestionImport } from './QuestionImport';
import { SimilarQuestions } from '../../SimilarQuestions';
import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, Archive, CheckCircle2, ChevronLeft, ChevronRight, FileQuestion, Pencil, Plus, Search, Upload } from 'lucide-react';
import { splitEmbeddedOptions } from '../../question-format';
import { api } from '../../api';
import { difficultyLabel } from '../../format';
import type { ErrorProp, Question, Subject, User } from '../../types';
import { Badge, Empty, Modal, Notice, PageIntro, QuestionStemDetail, TableSkeleton } from '../../ui';
import { useLatest } from '../../hooks';
import { useNavigate } from 'react-router-dom';
import { Lock } from 'lucide-react';
import { RichContent } from '../../rich-text';

export function QuestionBank({ user, setError }: { user: User } & ErrorProp) {
  const navigate = useNavigate();
  const [subjectFilter, setSubjectFilter] = useState(() => new URLSearchParams(window.location.search).get('subjectId') ?? 'ALL');
  const [difficultyFilter, setDifficultyFilter] = useState('ALL');
  const [qualityFilter, setQualityFilter] = useState('ALL');
  const [qualityCounts, setQualityCounts] = useState<Record<string, number> | null>(null);
  const [sort, setSort] = useState('recent');
  const [questions, setQuestions] = useState<Question[]>([]);
  const [subjects, setSubjects] = useState<Subject[]>([]);
  const [filter, setFilter] = useState(() => new URLSearchParams(window.location.search).get('status') ?? 'ALL');
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  const [importOpen, setImportOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState('');
  const [pagination, setPagination] = useState({ page: 1, limit: 25, total: 0, pageCount: 1 });
  const [summary, setSummary] = useState<{ total: number; byStatus: Record<string, number> }>({ total: 0, byStatus: {} });
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [confirmApprove, setConfirmApprove] = useState(false);
  const [rejectTarget, setRejectTarget] = useState<Question | null>(null);
  const [focusedQuestionId, setFocusedQuestionId] = useState('');
  const [lastChangedQuestion, setLastChangedQuestion] = useState<Question | null>(null);
  const [actionBusyId, setActionBusyId] = useState('');
  const [rejectBusy, setRejectBusy] = useState(false);
  const requestSequence = useRef(0);
  const refresh = (showLoading = true) => {
    const sequence = ++requestSequence.current;
    if (showLoading) setLoading(true);
    return api<{ items: Question[]; pagination: typeof pagination; summary: typeof summary; subjects: Subject[]; qualityCounts?: Record<string, number> }>(`/questions?page=${page}&limit=25&sort=${sort === 'subject' ? 'subject' : 'recent'}&search=${encodeURIComponent(query)}${filter === 'ALL' ? '' : `&status=${filter}`}${subjectFilter === 'ALL' ? '' : `&subjectId=${subjectFilter}`}${difficultyFilter === 'ALL' ? '' : `&difficulty=${difficultyFilter}`}${qualityFilter === 'ALL' ? '' : `&quality=${qualityFilter}`}`)
      .then((q) => {
        if (sequence !== requestSequence.current) return;
        setQuestions(q.items);
        setPagination(q.pagination);
        setSummary(q.summary);
        setQualityCounts(q.qualityCounts ?? null);
        setSubjects(q.subjects ?? []);
      })
      .catch((e) => { if (sequence === requestSequence.current) setError(e.message); })
      .finally(() => { if (sequence === requestSequence.current) setLoading(false); });
  };
  const refreshRef = useLatest(refresh);
  useEffect(() => {
    void refreshRef.current();
  }, [page, query, filter, subjectFilter, difficultyFilter, qualityFilter, sort, refreshRef]);
  const visible = questions;
  const focusedQuestion = visible.find((question) => question.id === focusedQuestionId)
    ?? (lastChangedQuestion?.id === focusedQuestionId ? lastChangedQuestion : visible[0] ?? null);
  async function action(id: string, name: string) {
    setActionBusyId(id);
    try {
      // Duyệt kèm phiên bản đang hiển thị: server từ chối nếu câu đã bị sửa sau khi người duyệt đọc.
      const version = name === 'approve' ? visible.find((question) => question.id === id)?.version : undefined;
      setNotice('');
      const saved = await api<Partial<Question>>(`/questions/${id}/${name}`, { method: 'POST', ...(version === undefined ? {} : { body: JSON.stringify({ version }) }) });
      const existing = visible.find((question) => question.id === id);
      if (existing && saved.status) {
        const updated = { ...existing, ...saved };
        setQuestions((rows) => rows.map((row) => row.id === id ? updated : row));
        setFocusedQuestionId(id);
        setLastChangedQuestion(updated);
      }
      // Thay thông báo cũ (vd. "Đã tạo câu hỏi nháp") bằng kết quả của thao tác vừa làm.
      const done: Record<string, string> = {
        approve: 'Đã phê duyệt câu hỏi.',
        'submit-review': 'Đã gửi câu hỏi chờ duyệt.',
        archive: 'Đã lưu trữ câu hỏi.',
      };
      if (done[name]) setNotice(done[name]);
      await refresh(false);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setActionBusyId('');
    }
  }
  async function approveAll() {
    if (!selectedIds.length) return;
    try {
      const r = await api<{ approved: number; skipped: number; errors: { id: string; reason: string }[] }>('/questions/bulk-approve', {
        method: 'POST',
        body: JSON.stringify({
          ids: selectedIds,
          versions: Object.fromEntries(visible.flatMap((question) => (selectedIds.includes(question.id) && question.version !== undefined ? [[question.id, question.version]] : []))),
        }),
      });
      setNotice(`Đã phê duyệt ${r.approved} câu${r.skipped ? `, bỏ qua ${r.skipped} câu: ${r.errors.map((item) => item.reason).join('; ')}` : ''}.`);
      setSelectedIds([]);
      await refresh();
    } catch (e) {
      setError((e as Error).message);
    }
  }
  async function rejectQuestion(id: string, reason: string) {
    reason = reason.trim();
    if (!reason) return;
    setRejectBusy(true);
    try {
      await api(`/questions/${id}/reject`, {
        method: 'POST',
        body: JSON.stringify({ reason }),
      });
      setNotice('Đã trả câu hỏi về bản nháp để tác giả chỉnh sửa.');
      setRejectTarget(null);
      await refresh();
    } catch (error) {
      setError((error as Error).message);
    } finally {
      setRejectBusy(false);
    }
  }
  return (
    <>
      <PageIntro
        title="Ngân hàng câu hỏi"
        description="Câu đã duyệt được dùng chung giữa các giảng viên cùng được phân công môn học."
        action={
          <div className="button-group">
            <button className="button secondary" onClick={() => navigate(`/lecturer/questions/new${subjectFilter === 'ALL' ? '' : `?subjectId=${subjectFilter}`}`)}>
              <Plus size={18} /> Tạo câu hỏi
            </button>
            <button className="button secondary" onClick={() => setImportOpen(true)}>
              <Upload size={18} /> Tải tệp câu hỏi
            </button>
          </div>
        }
      />
      {notice && (
        <Notice tone="success" onClose={() => setNotice('')}>
          {notice}
        </Notice>
      )}
      {importOpen && <QuestionImport subjects={subjects} onClose={() => setImportOpen(false)} onImported={() => { void refresh(); }} />}
      {!importOpen && <>
      {confirmApprove && <Modal title="Xác nhận duyệt câu hỏi" onClose={() => setConfirmApprove(false)}><p>Bạn đã chọn {selectedIds.length} câu PENDING trong trang hiện tại. Server sẽ kiểm tra quyền môn học, trạng thái và điều kiện từng câu.</p><div className="form-actions"><button className="button secondary" onClick={() => setConfirmApprove(false)}>Hủy</button><button className="button primary" onClick={() => { setConfirmApprove(false); void approveAll(); }}>Duyệt {selectedIds.length} câu</button></div></Modal>}
      {rejectTarget && <Modal title="Từ chối câu hỏi" onClose={() => !rejectBusy && setRejectTarget(null)}><form className="form-grid" onSubmit={(event) => { event.preventDefault(); const form = event.currentTarget; const data = new FormData(form); void rejectQuestion(rejectTarget.id, String(data.get('reason') ?? '')); }}><label className="field"><span className="field-label">Lý do từ chối (bắt buộc)</span><textarea name="reason" maxLength={1000} required minLength={2} autoFocus placeholder="Nêu rõ nội dung cần sửa" /></label><div className="form-actions"><button type="button" className="button secondary" disabled={rejectBusy} onClick={() => setRejectTarget(null)}>Hủy</button><button className="button primary" disabled={rejectBusy}>{rejectBusy ? 'Đang gửi...' : 'Gửi về bản nháp'}</button></div></form></Modal>}
      {!loading && !subjects.length && summary.total === 0 && (
        <Notice tone="info">
          Bạn chưa được phân công môn học. Vui lòng liên hệ kỹ thuật viên để được cấp quyền.
        </Notice>
      )}
      <div className="filterbar question-filters">
        <div className="searchbox">
          <Search size={18} aria-hidden="true" />
          <input
            type="search"
            aria-label="Tìm câu hỏi theo nội dung"
            value={query}
            onChange={(e) => { setQuery(e.target.value); setPage(1); setSelectedIds([]); }}
            placeholder="Tìm theo nội dung"
          />
        </div>
        <select aria-label="Lọc theo môn" value={subjectFilter} onChange={(e) => { setSubjectFilter(e.target.value); setPage(1); setSelectedIds([]); }}>
          <option value="ALL">Tất cả môn học</option>
          {subjects.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
        <select aria-label="Lọc theo trạng thái" value={filter} onChange={(e) => { setFilter(e.target.value); setPage(1); setSelectedIds([]); }}>
          <option value="ALL">Tất cả trạng thái</option>
          <option value="PENDING">Chờ duyệt</option>
          <option value="APPROVED">Đã duyệt</option>
          <option value="DRAFT">Bản nháp</option>
          <option value="ARCHIVED">Lưu trữ</option>
        </select>
        <select aria-label="Lọc theo độ khó" value={difficultyFilter} onChange={(e) => { setDifficultyFilter(e.target.value); setPage(1); setSelectedIds([]); }}>
          <option value="ALL">Tất cả độ khó</option><option value="EASY">Dễ</option><option value="MEDIUM">Trung bình</option><option value="HARD">Khó</option><option value="UNKNOWN">Chưa phân loại</option>
        </select>
        <select aria-label="Lọc theo chất lượng" value={qualityFilter} onChange={(e) => { setQualityFilter(e.target.value); setPage(1); setSelectedIds([]); }}>
          <option value="ALL">Mọi chất lượng</option>
          {QUALITY_FILTERS.map(([value, label]) => <option key={value} value={value}>{label}{qualityCounts && value in qualityCounts ? ` (${qualityCounts[value]})` : ''}</option>)}
        </select>
        <select aria-label="Sắp xếp câu hỏi" value={sort} onChange={(e) => { setSort(e.target.value); setPage(1); setSelectedIds([]); }}>
          <option value="recent">Mới cập nhật</option><option value="subject">Theo môn (A-Z)</option>
        </select>
      </div>
      {loading ? (
        <TableSkeleton />
      ) : (
        <div className="question-master-detail">
          <section className="panel question-master">
            <header><div><h2>{pagination.total} câu hỏi</h2><p>{summary.total} câu trong phạm vi được giao</p></div></header>
            {user.canReviewQuestions && selectedIds.length > 0 && <div className="question-bulk-bar"><span>Đã chọn {selectedIds.length} câu</span><button className="button primary small" onClick={() => setConfirmApprove(true)}>Duyệt các câu đã chọn</button></div>}
            {visible.length ? <div className="question-stack">{visible.map((q) => <article className={`question-row${focusedQuestion?.id === q.id ? ' selected' : ''}`} key={q.id}>
              {user.canReviewQuestions && q.status === 'PENDING' && <label className="question-checkbox" onClick={(event) => event.stopPropagation()}><input type="checkbox" aria-label={`Chọn ${q.content} để duyệt`} checked={selectedIds.includes(q.id)} onChange={(e) => setSelectedIds((ids) => e.target.checked ? [...ids, q.id] : ids.filter((id) => id !== q.id))} /></label>}
              <button type="button" className="question-summary" aria-current={focusedQuestion?.id === q.id ? 'true' : undefined} onClick={() => setFocusedQuestionId(q.id)}><div className="row-meta"><Badge value={q.status} /><span>{subjects.find((s) => s.id === q.subjectId)?.name}</span><span>{difficultyLabel(q.difficulty)}</span>{q.difficultySource === 'AI' && <span className="qi-ai-label">AI đề xuất{q.aiAudit?.importDifficulty?.model === 'mock' ? ' · mock (demo)' : ''}</span>}</div><strong className="question-summary-text">{splitEmbeddedOptions(q.content, q.options).stem}</strong><small>{q.ownerId === user.id ? 'Của tôi' : `Chia sẻ bởi ${q.owner?.displayName ?? 'giảng viên khác'}`}</small></button>
            </article>)}</div> : <Empty icon={FileQuestion} title="Không tìm thấy câu hỏi" text="Thử thay đổi từ khóa hoặc bộ lọc." />}
            <div className="pagination question-pagination"><span>{pagination.total ? `${(page - 1) * pagination.limit + 1}–${Math.min(page * pagination.limit, pagination.total)}` : '0'} / {pagination.total}</span>{pagination.pageCount > 1 && <div className="button-group"><button className="icon-button" aria-label="Trang trước" disabled={page <= 1} onClick={() => { setSelectedIds([]); setPage((n) => n - 1); }}><ChevronLeft size={16}/></button><span>{page}/{pagination.pageCount}</span><button className="icon-button" aria-label="Trang sau" disabled={page >= pagination.pageCount} onClick={() => { setSelectedIds([]); setPage((n) => n + 1); }}><ChevronRight size={16}/></button></div>}</div>
          </section>
          <section className="panel question-detail-panel">
            {focusedQuestion ? <>
              <div className="question-detail-toolbar"><span>Chi tiết câu hỏi</span></div>
              <div className="question-detail-meta"><div><strong>{focusedQuestion.id.slice(0, 8).toUpperCase()}</strong><Badge value={focusedQuestion.status}/></div><span>Độ khó <b>{difficultyLabel(focusedQuestion.difficulty)}</b>{focusedQuestion.difficultySource === 'AI' && <span className="qi-ai-label">AI đề xuất{focusedQuestion.aiAudit?.importDifficulty?.model === 'mock' ? ' · mock (demo)' : ''}</span>}</span><span>Nguồn <b>{focusedQuestion.source ?? 'Tạo thủ công'}</b></span><span>Tác giả <b>{focusedQuestion.owner?.displayName ?? (focusedQuestion.ownerId === user.id ? user.displayName : 'Giảng viên')}</b></span></div>
              <QuestionStemDetail content={focusedQuestion.content} contentHtml={focusedQuestion.contentHtml} options={focusedQuestion.options} />
              {focusedQuestion.status === 'DRAFT' && focusedQuestion.reviewComment && <section aria-label="Lý do từ chối" className="notice warning question-review-comment"><AlertTriangle size={17} aria-hidden="true" /><div><strong>Câu hỏi bị từ chối</strong><p>{focusedQuestion.reviewComment}</p></div></section>}
              <SimilarQuestions key={`${focusedQuestion.id}:${focusedQuestion.version}`} endpoint={`/questions/${focusedQuestion.id}/similar`} />
              {focusedQuestion.context?.trim() && <section className="question-context" aria-label="Trích đoạn nguồn"><h3>Trích đoạn nguồn</h3><p>{focusedQuestion.context}</p></section>}
              {!!focusedQuestion.qualityIssues?.length && <section aria-label="Cảnh báo chất lượng câu hỏi" className="notice warning question-quality"><AlertTriangle size={17} aria-hidden="true" /><div><strong>Kiểm tra chất lượng câu hỏi</strong><ul>{focusedQuestion.qualityIssues.map((issue) => <li key={issue.code}>{issue.severity === 'ERROR' ? 'Lỗi chặn duyệt' : 'Cần kiểm tra'}: {issue.message}</li>)}</ul></div></section>}
              {focusedQuestion.source && focusedQuestion.source !== 'manual' && <p className="muted">Nguồn nhập gốc: {focusedQuestion.source} · ID {focusedQuestion.id}{/^https?:\/\//i.test(focusedQuestion.source) && <a href={focusedQuestion.source} target="_blank" rel="noreferrer"> Xem bản gốc</a>}</p>}
              <div className="question-detail-options">{focusedQuestion.options?.map((option, index) => <div className={option.isCorrect ? 'correct' : ''} key={option.id}><span className="readonly-radio" aria-hidden="true">{option.isCorrect ? '●' : ''}</span><span className="question-detail-option-text"><b>{String.fromCharCode(65 + index)}.</b> <RichContent html={option.contentHtml} text={option.content} /></span>{option.fixedPosition && <span className="option-fixed-tag" title="Giữ cố định vị trí khi xáo"><Lock size={12} /> Cố định</span>}</div>)}</div>
              {focusedQuestion.explanation && <section className="question-explanation"><h3>Giải thích</h3><RichContent html={focusedQuestion.explanationHtml} text={focusedQuestion.explanation} /></section>}
              {focusedQuestion.status === 'PENDING' && user.canReviewQuestions && <div className="question-review-bar"><div><CheckCircle2 size={19}/><span>Quyền duyệt trong môn được phân công.</span></div><div className="button-group"><button className="button danger-outline" disabled={actionBusyId === focusedQuestion.id} onClick={() => setRejectTarget(focusedQuestion)}>Từ chối</button><button className="button primary" disabled={actionBusyId === focusedQuestion.id} onClick={() => action(focusedQuestion.id, 'approve')}>{actionBusyId === focusedQuestion.id ? 'Đang duyệt...' : 'Phê duyệt'}</button></div></div>}
              {focusedQuestion.ownerId === user.id && <div className="question-detail-actions">{focusedQuestion.status === 'DRAFT' && <button className="button secondary" disabled={actionBusyId === focusedQuestion.id} onClick={() => action(focusedQuestion.id, 'submit-review')}>Gửi duyệt</button>}{focusedQuestion.status !== 'ARCHIVED' && <><button className="button secondary" onClick={() => navigate(`/lecturer/questions/${focusedQuestion.id}/edit`)}><Pencil size={16}/> Chỉnh sửa</button><button className="button ghost" disabled={actionBusyId === focusedQuestion.id} onClick={() => action(focusedQuestion.id, 'archive')}><Archive size={16}/> Lưu trữ</button></>}</div>}
            </> : <Empty icon={FileQuestion} title="Chọn một câu hỏi" text="Chọn câu trong danh sách để xem đáp án, giải thích và thao tác được cấp quyền."/>}
          </section>
        </div>
      )}
      </>}
    </>
  );
}

// Mã khớp QUALITY_CODES phía API; số đếm chỉ có khi đang lọc theo chất lượng.
export const QUALITY_FILTERS: [string, string][] = [
  ['issues', 'Câu cần sửa (mọi cảnh báo)'],
  ['errors', 'Lỗi chặn duyệt'],
  ['AI_ANSWER_MISMATCH', 'Rà soát AI: model giải ra đáp án khác'],
  ['AI_MULTIPLE_CORRECT', 'Rà soát AI: nghi nhiều đáp án đúng'],
  ['OPTIONS_MISMATCH', 'Phương án trong thân câu khác đã lưu'],
  ['OPTIONS_IN_STEM', 'Thân câu chứa phương án'],
  ['MISSING_IMAGE', 'Thiếu hình/sơ đồ'],
  ['MISSING_MATERIAL', 'Thiếu dữ liệu "như sau"'],
  ['NEXT_QUESTION_IN_OPTION', 'Phương án chứa câu kế tiếp'],
  ['DUPLICATE_OPTION', 'Phương án trùng nhau'],
  ['CORRECT_COUNT', 'Sai số đáp án đúng'],
  ['UNKNOWN_DIFFICULTY', 'Chưa phân loại độ khó'],
  ['SHORT_STEM', 'Thân câu quá ngắn'],
];
