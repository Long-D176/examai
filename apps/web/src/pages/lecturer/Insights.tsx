import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../api';
import { difficultyLabel, formatDate } from '../../format';
import { Modal, type Stats } from '../../ui';
import './insights.css';

type Prediction = { difficulty: string; reason: string };
type Revision = { content: string; options: { content: string; isCorrect: boolean }[]; explanation?: string };
type Task<T> = { id: string; isMock: boolean; status: string; result: T | null; draftId?: string; rejectedAt?: string; reason?: string };
type Change = { action: string; reason?: string; revision: number; createdAt: string;
  before: { payload: { question: string; options: string[]; answer: number; explanation?: string } } };
type Bank = { candidateId?: string; prediction: Task<Prediction> | null; version: number; history: (Revision & { version: number; createdAt: string; difficulty: string; reviewComment?: string })[] };
type Review = { version: number; difficulty: string; hasSource: boolean; prediction: Prediction | null;
  options: { id: string; content: string; correct: boolean }[]; explanation?: string;
  suggestion: Task<{ question: string; options: string[]; answer: number; reason: string; quote: string; explanation: string }> | null };
const pending = (task?: { status: string } | null) => task?.status === 'PENDING' || task?.status === 'RUNNING';
const pct = (v?: number | null) => v == null ? '—' : Math.round(v * 100) + '%';

function useDetail<T>(url: string, wait?: (data: T) => boolean) {
  const [data, setData] = useState<T>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [tick, setTick] = useState(0);
  const polling = Boolean(data && wait?.(data));
  useEffect(() => {
    if (!url) return;
    let active = true;
    api<T>(url).then(value => { if (active) { setData(value); setError(''); } })
      .catch(e => { if (active) setError(e.message); });
    return () => { active = false; };
  }, [url, tick]);
  useEffect(() => {
    if (!url || !polling || error) return;
    const timer = window.setInterval(() => setTick(v => v + 1), 3000);
    return () => clearInterval(timer);
  }, [url, polling, error]);
  async function post(path: string, reason?: string) {
    setBusy(true);
    setError('');
    try {
      await api(path, { method: 'POST', body: JSON.stringify({ reason }) });
      setData(undefined);
      setTick(v => v + 1);
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }
  const notice = error ? <p role="alert">{error} <button className="button small" onClick={() => { setError(''); setTick(v => v + 1); }}>Tải lại</button></p>
    : !data || polling ? <p role="status">{polling ? 'Đang chờ AI xử lý…' : 'Đang tải…'}</p> : null;
  return { data, post, notice, busy };
}

function Snapshot({ item }: { item: Revision }) {
  return <><strong>{item.content}</strong><ol type="A">{item.options.map((o,i) => <li key={i}>{o.content}{o.isCorrect && <b> · Đáp án</b>}</li>)}</ol><p>{item.explanation}</p></>;
}

export function CandidateHistory({ id }: { id: string }) {
  const [open, setOpen] = useState(false);
  const { data, notice } = useDetail<Change[]>(open ? '/ai/candidates/' + id + '/history' : '');
  return <details className="insight" onToggle={e => setOpen(e.currentTarget.open)}><summary>Lịch sử xử lý câu AI</summary>
    {notice}{data?.map(row => <details key={row.revision}><summary>V{row.revision} · {row.action === 'EDIT' ? 'Trước khi sửa' : row.action === 'ACCEPT' ? 'Đưa vào ngân hàng' : 'Từ chối'} · {formatDate(row.createdAt)}</summary>
      {row.reason && <p>Phản hồi · {row.reason}</p>}
      <Snapshot item={{ content: row.before.payload.question, explanation: row.before.payload.explanation,
        options: row.before.payload.options.map((content,i) => ({ content, isCorrect: i === row.before.payload.answer })) }} />
    </details>)}</details>;
}

export function BankInsights({ id }: { id: string }) {
  const [open, setOpen] = useState(false);
  const path = '/ai/questions/' + id;
  const { data, notice, post, busy } = useDetail<Bank>(open ? path + '/insights' : '', d => pending(d.prediction));
  const prediction = data?.prediction;
  return <details className="insight" onToggle={e => setOpen(e.currentTarget.open)}>
    <summary>Độ khó dự đoán và lịch sử phiên bản</summary>
    {notice}
    {data && <>
      <p>Phiên bản {data.version} · Dự đoán không thay đổi mức độ khó do giảng viên chọn.</p>
      {prediction?.status === 'SUCCEEDED' && prediction.result && <p><b>{prediction.isMock ? 'Minh họa' : 'AI dự đoán'} · {difficultyLabel(prediction.result.difficulty)}</b> — {prediction.result.reason}</p>}
      {prediction?.status === 'FAILED' && <p role="alert">Chưa dự đoán được độ khó.</p>}
      {(!prediction || prediction.status === 'FAILED' || prediction.isMock && !pending(prediction)) &&
        <button className="button secondary small" disabled={busy} onClick={() => post(path + '/difficulty')}>Dự đoán độ khó bằng AI</button>}
      {data.candidateId && <CandidateHistory id={data.candidateId} />}
      {!data.history.length && <p>Chưa có phiên bản trước được lưu.</p>}
      {data.history.map(h => <details key={h.version}><summary>V{h.version} · {difficultyLabel(h.difficulty)} · {formatDate(h.createdAt)}</summary>
        <Snapshot item={h} />{h.reviewComment && <p>Nhận xét · {h.reviewComment}</p>}</details>)}
    </>}
  </details>;
}

type Stat = Stats['questionStats'][number];
export function ExamInsight({ examId, row, counts, close }: { examId: string; row: Stat; counts: Record<string, number>; close: () => void }) {
  const path = '/exams/' + examId + '/questions/' + row.questionId + '/insight';
  const { data, notice, post, busy } = useDetail<Review>(path, d => pending(d.suggestion));
  const [reason, setReason] = useState('');
  const task = data?.suggestion;
  const result = task?.status === 'SUCCEEDED' ? task.result : null;
  const perf = row.performance;
  const mismatch = data?.prediction && perf?.observed && perf.observed !== data.prediction.difficulty;
  return <Modal title="Phân tích sau thi" onClose={close}><div className="insight report-insight">
    <strong>{row.content}</strong>
    <p>{row.encounteredCount} lượt nhận · {row.correctCount} đúng · {row.encounteredCount - row.answeredCount} bỏ trống</p>
    <p>Đúng trên lượt nhận {pct(perf?.rate)} · Đúng trên lượt trả lời {pct(perf?.answeredRate)} · Bỏ trống {pct(perf?.skipRate)}</p>
    {notice}
    {data && <>
      <ol type="A">{data.options.map(o => <li key={o.id}>{o.content}{o.correct && <b> · Đáp án</b>} · {counts[o.id] ?? 0} lượt chọn</li>)}</ol>
      <p>{data.explanation}</p>
      <h3>Độ khó · Phiên bản {data.version}</h3>
      <p>Giảng viên chọn {difficultyLabel(data.difficulty)} · Thực nghiệm {perf?.observed ? difficultyLabel(perf.observed) : 'chưa đủ 10 mẫu'}</p>
      <p>{data.prediction ? 'AI trước thi · ' + difficultyLabel(data.prediction.difficulty) + ' — ' + data.prediction.reason : 'Không có dự đoán AI thật cho phiên bản này trước khi chốt đề.'}</p>
      <small>Tỷ lệ đúng trên lượt nhận từ 80% là dễ, dưới 40% là khó. Các mức còn lại là trung bình. Dưới 30 mẫu chỉ tham khảo.</small>
      {mismatch && <p className="notice warning">Dự đoán khác kết quả của nhóm thi. Hãy xem xét mức độ phù hợp với lớp.</p>}
      <h3>Đề xuất cải tiến</h3>
      {!data.hasSource ? <p>Đề đã chốt thiếu học liệu nguồn để kiểm chứng.</p> : row.encounteredCount < 10 ? <p>Cần ít nhất 10 lượt nhận câu đã nộp.</p> :
        (!task || task.status === 'FAILED') && <>
          {task && <p role="alert">Chưa nhận được đề xuất có căn cứ. Kiểm tra nguồn hoặc thử lại.</p>}
          <p>AI sẽ nhận câu hỏi, học liệu và số liệu tổng hợp, không kèm danh tính thí sinh.</p>
          <button className="button primary small" disabled={busy} onClick={() => post(path)}>Đề xuất sửa bằng AI</button>
        </>}
      {task && result && <>
        {task.isMock && <p className="notice warning">Minh họa bằng dữ liệu giả lập</p>}
        <p>{result.reason}</p><blockquote>{result.quote}</blockquote>
        <Snapshot item={{ content: result.question, explanation: result.explanation, options: result.options.map((content,i) => ({ content, isCorrect: i === result.answer })) }} />
        {task.draftId ? <Link to={'/lecturer/questions/' + task.draftId + '/edit'}>Mở bản nháp mới</Link> :
          task.rejectedAt ? <p>Đã từ chối. {task.reason}</p> : <>
            <p>Bản nháp mới cần được duyệt riêng. Đề và điểm đã chốt được giữ nguyên.</p>
            <label>Phản hồi (tùy chọn)<textarea maxLength={500} value={reason} onChange={e => setReason(e.target.value)} /></label>
            <div className="form-actions"><button className="button secondary" disabled={busy} onClick={() => post('/ai/insights/' + task.id + '/reject', reason)}>Từ chối</button>
              <button className="button primary" disabled={busy} onClick={() => post('/ai/insights/' + task.id + '/draft', reason)}>Tạo bản nháp mới</button></div>
          </>}
      </>}
    </>}
  </div></Modal>;
}
