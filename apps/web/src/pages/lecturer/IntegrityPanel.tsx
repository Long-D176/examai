import { useCallback, useEffect, useState } from 'react';
import { Download, RefreshCw, Save, ShieldAlert } from 'lucide-react';
import { api, ApiRequestError } from '../../api';
import { downloadCsv, toCsv } from '../../csv';
import { formatDate } from '../../format';
import type { IntegrityItem, IntegrityPair, IntegrityReport, IntegrityTimeline, ProctoringPolicy, Severity } from '../../types';
import { Empty, Field, Modal, Notice } from '../../ui';

const RISK_LABEL: Record<string, string> = { HIGH: 'Cao', MEDIUM: 'Trung bình', LOW: 'Thấp', INFO: 'Thông tin' };
const REVIEW_LABEL: Record<string, string> = { NONE: 'Chưa xét', CLEARED: 'Không vi phạm', CONFIRMED: 'Xác nhận vi phạm' };
const STATUS_LABEL: Record<string, string> = { IN_PROGRESS: 'Đang làm', SUBMITTED: 'Đã nộp', AUTO_SUBMITTED: 'Tự động nộp' };
const LEVEL_LABEL: Record<string, string> = { OFF: 'Tắt giám sát', BASIC: 'Cơ bản (ghi nhận, cảnh báo)', STRICT: 'Nghiêm ngặt (khuyên dùng cho thi tập trung)' };

function Pill({ level, children }: { level: Severity | 'HIGH' | 'MEDIUM' | 'LOW'; children: React.ReactNode }) {
  return <span className={`risk-pill ${level}`}>{children}</span>;
}
const time = (iso: string) => new Date(iso).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
const seconds = (ms: unknown) => (typeof ms === 'number' ? `${Math.round(ms / 1000)} giây` : '');

/** Cấu hình giám sát theo kỳ thi. Sửa được tới khi kỳ thi đóng (không ảnh hưởng điểm hay nội dung đề). */
export function ProctoringPolicyEditor({ examId, setError, onSaved }: { examId: string; setError: (message: string) => void; onSaved?: (previous: string, updated: string) => void }) {
  const [policy, setPolicy] = useState<ProctoringPolicy | null>(null);
  const [draft, setDraft] = useState<ProctoringPolicy | null>(null);
  const [cidrText, setCidrText] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [changed, setChanged] = useState(false);
  const [reload, setReload] = useState(0);
  useEffect(() => {
    let live = true;
    api<ProctoringPolicy>(`/exams/${examId}/proctoring`).then((data) => { if (!live) return; setPolicy(data); setDraft(data); setCidrText(data.allowedCidrs.join('\n')); setChanged(false); }).catch((e) => setError(e.message));
    return () => { live = false; };
  }, [examId, setError, reload]);
  if (!draft || !policy) return <p className="muted">Đang tải cấu hình giám sát…</p>;
  const set = <K extends keyof ProctoringPolicy>(key: K, value: ProctoringPolicy[K]) => setDraft({ ...draft, [key]: value });
  const disabled = !policy.editable || busy;
  const off = draft.level === 'OFF';
  async function save() {
    if (!draft || changed) return;
    setBusy(true); setNotice('');
    try {
      const saved = await api<ProctoringPolicy>(`/exams/${examId}/proctoring`, { method: 'PUT', body: JSON.stringify({
        expectedUpdatedAt: policy?.updatedAt,
        level: draft.level, requireFullscreen: draft.requireFullscreen, blockCopyPaste: draft.blockCopyPaste, maxTabSwitches: draft.maxTabSwitches ?? 0,
        autoSubmitOnLimit: draft.autoSubmitOnLimit, awayThresholdSec: draft.awayThresholdSec, idleThresholdSec: draft.idleThresholdSec, idleNudge: draft.idleNudge,
        singleDevice: draft.singleDevice, allowedCidrs: cidrText.split(/[\s,;]+/).filter(Boolean),
      }) });
      if (policy) onSaved?.(policy.updatedAt, saved.updatedAt);
      setPolicy(saved); setDraft(saved); setCidrText(saved.allowedCidrs.join('\n')); setNotice('Đã lưu cấu hình giám sát.');
    } catch (e) {
      if (e instanceof ApiRequestError && e.code === 'EXAM_CHANGED') setChanged(true);
      setError((e as Error).message);
    } finally { setBusy(false); }
  }
  return <div className="policy-editor">
    {!policy.editable && <Notice tone="info">Kỳ thi đã đóng; cấu hình giám sát chỉ còn để xem.</Notice>}
    {notice && <Notice tone="success" onClose={() => setNotice('')}>{notice}</Notice>}
    {changed && <Notice tone="warning">Kỳ thi đã thay đổi. <button type="button" className="button secondary small" onClick={() => { if (window.confirm('Tải bản mới sẽ bỏ cấu hình chưa lưu. Bạn có muốn tiếp tục?')) setReload((value) => value + 1); }}>Tải bản mới</button></Notice>}
    <div className="policy-grid">
      <Field label="Mức giám sát"><select value={draft.level} disabled={disabled} onChange={(e) => set('level', e.target.value as ProctoringPolicy['level'])}>{Object.entries(LEVEL_LABEL).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></Field>
      <Field label="Số lần rời bài tối đa (0 = không giới hạn)"><input type="number" min={0} max={100} disabled={disabled || off} value={draft.maxTabSwitches ?? 0} onChange={(e) => set('maxTabSwitches', Number(e.target.value) || null)} /></Field>
      <Field label="Rời bài bao lâu thì tính là lâu (giây)"><input type="number" min={3} max={600} disabled={disabled || off} value={draft.awayThresholdSec} onChange={(e) => set('awayThresholdSec', Number(e.target.value))} /></Field>
      <Field label="Không thao tác bao lâu thì ghi nhận (giây)"><input type="number" min={15} max={1800} disabled={disabled || off} value={draft.idleThresholdSec} onChange={(e) => set('idleThresholdSec', Number(e.target.value))} /></Field>
      <label className="check"><input type="checkbox" disabled={disabled || off || !draft.maxTabSwitches} checked={draft.autoSubmitOnLimit} onChange={(e) => set('autoSubmitOnLimit', e.target.checked)} /><span>Tự động thu bài khi vượt số lần rời bài</span></label>
      <label className="check"><input type="checkbox" disabled={disabled || off} checked={draft.blockCopyPaste} onChange={(e) => set('blockCopyPaste', e.target.checked)} /><span>Chặn sao chép, dán, chuột phải, bôi đen đề</span></label>
      <label className="check"><input type="checkbox" disabled={disabled || off} checked={draft.requireFullscreen} onChange={(e) => set('requireFullscreen', e.target.checked)} /><span>Bắt buộc toàn màn hình</span></label>
      <label className="check"><input type="checkbox" disabled={disabled || off} checked={draft.singleDevice} onChange={(e) => set('singleDevice', e.target.checked)} /><span>Chỉ cho làm trên một tab/thiết bị</span></label>
      <label className="check"><input type="checkbox" disabled={disabled || off} checked={draft.idleNudge} onChange={(e) => set('idleNudge', e.target.checked)} /><span>Nhắc "Bạn còn đang làm bài?" khi không thao tác lâu</span></label>
    </div>
    <Field label="Chỉ cho thi từ dải IP (mỗi dòng một dải, ví dụ 192.168.10.0/24; để trống = mọi mạng)"><textarea rows={3} disabled={disabled} value={cidrText} onChange={(e) => setCidrText(e.target.value)} placeholder="192.168.10.0/24" /></Field>
    <div className="form-actions"><button type="button" className="button primary" disabled={disabled} onClick={() => void save()}><Save size={16} /> Lưu cấu hình giám sát</button></div>
  </div>;
}

function TimelineModal({ examId, item, onClose, onReviewed, setError }: { examId: string; item: IntegrityItem; onClose: () => void; onReviewed: () => void; setError: (m: string) => void }) {
  const [data, setData] = useState<IntegrityTimeline | null>(null);
  const [note, setNote] = useState(item.review.note ?? '');
  const [showAnswers, setShowAnswers] = useState(true);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    api<IntegrityTimeline>(`/exams/${examId}/integrity/attempts/${item.attemptId}`).then(setData).catch((e) => setError(e.message));
  }, [examId, item.attemptId, setError]);
  async function review(status: 'NONE' | 'CLEARED' | 'CONFIRMED') {
    setBusy(true);
    try { await api(`/exams/${examId}/integrity/attempts/${item.attemptId}/review`, { method: 'PUT', body: JSON.stringify({ status, note }) }); onReviewed(); onClose(); }
    catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }
  const entries = (data?.entries ?? []).filter((entry) => showAnswers || entry.kind === 'event');
  return <Modal title={`Nhật ký giám sát · ${item.student.name}`} onClose={onClose}>
    <div className="integrity-detail">
      <p className="muted">{item.student.code ?? item.student.email} · {STATUS_LABEL[item.status] ?? item.status} · Điểm rủi ro <Pill level={item.riskLevel}>{item.riskScore} · {RISK_LABEL[item.riskLevel]}</Pill>{data?.startIp && ` · IP lúc bắt đầu ${data.startIp}`}{data && Math.abs(data.clockOffsetMs) > 60_000 && ` · Đồng hồ máy lệch ${Math.round(data.clockOffsetMs / 1000)} giây (đã hiệu chỉnh)`}</p>
      <h3>Cờ nghi vấn</h3>
      {item.flags.length ? <ul className="flag-list">{item.flags.map((flag) => <li key={flag.code}><Pill level={flag.severity}>{RISK_LABEL[flag.severity]}</Pill> <strong>{flag.label}</strong> — {flag.detail}</li>)}</ul> : <p className="muted">Không có cờ nghi vấn.</p>}
      <h3>Dòng thời gian <label className="check inline"><input type="checkbox" checked={showAnswers} onChange={(e) => setShowAnswers(e.target.checked)} /> Hiện các lần lưu đáp án</label></h3>
      {!data ? <p className="muted">Đang tải…</p> : entries.length === 0 ? <p className="muted">Chưa có sự kiện.</p> : <ol className="timeline-list">{entries.map((entry, index) => entry.kind === 'event'
        ? <li key={index}><time>{time(entry.at)}</time><div><Pill level={entry.severity}>{RISK_LABEL[entry.severity] ?? entry.severity}</Pill> {entry.label} {entry.source === 'server' && <span className="meta">(máy chủ ghi)</span>}{entry.metadata && <span className="meta"> {[seconds(entry.metadata.awayMs ?? entry.metadata.idleMs ?? entry.metadata.gapMs), entry.metadata.key, entry.metadata.from && entry.metadata.to ? `${String(entry.metadata.from)} → ${String(entry.metadata.to)}` : ''].filter(Boolean).join(' · ')}</span>}</div></li>
        : <li key={index} className={entry.correct === true ? 'answer is-correct' : entry.correct === false ? 'answer is-wrong' : 'answer'}><time>{time(entry.at)}</time><div>Câu {entry.question}: {entry.option ? `chọn ${entry.option}` : 'bỏ chọn'} {typeof entry.correct === 'boolean' && <span className="answer-verdict">{entry.correct ? '✓ đúng' : '✗ sai'}</span>} {entry.ip && <span className="meta">· {entry.ip}</span>}</div></li>)}</ol>}
      <h3>Xét duyệt</h3>
      <p className="muted">Trạng thái: <strong>{REVIEW_LABEL[item.review.status]}</strong>{item.review.reviewedAt && ` · ${formatDate(item.review.reviewedAt)}`}. Hệ thống chỉ gắn cờ; kết luận vi phạm do giảng viên quyết định và được ghi nhật ký.</p>
      <div className="review-actions">
        <textarea placeholder="Ghi chú (lý do, bằng chứng, trao đổi với thí sinh)…" value={note} maxLength={1000} onChange={(e) => setNote(e.target.value)} />
        <button type="button" className="button danger" disabled={busy} onClick={() => void review('CONFIRMED')}>Xác nhận vi phạm</button>
        <button type="button" className="button secondary" disabled={busy} onClick={() => void review('CLEARED')}>Không vi phạm</button>
        {item.review.status !== 'NONE' && <button type="button" className="button secondary" disabled={busy} onClick={() => void review('NONE')}>Đặt lại</button>}
      </div>
    </div>
  </Modal>;
}

type PairView = { a: { name: string; score: string | number | null }; b: { name: string; score: string | number | null }; rows: { question: number; a: { option: string | null; correct: boolean | null; savedAt: string | null }; b: { option: string | null; correct: boolean | null; savedAt: string | null } }[] };
function PairModal({ examId, pair, onClose, setError }: { examId: string; pair: IntegrityPair; onClose: () => void; setError: (m: string) => void }) {
  const [data, setData] = useState<PairView | null>(null);
  useEffect(() => { api<PairView>(`/exams/${examId}/integrity/pair?a=${pair.attemptAId}&b=${pair.attemptBId}`).then(setData).catch((e) => setError(e.message)); }, [examId, pair, setError]);
  const cell = (side: PairView['rows'][number]['a']) => side.option ? `${side.option}${side.correct ? ' ✓' : ' ✗'}` : '—';
  return <Modal title={`So sánh ${pair.a.name} và ${pair.b.name}`} onClose={onClose}>
    <div className="integrity-detail">
      <ul className="flag-list">{pair.flags.map((flag) => <li key={flag.code}><strong>{flag.label}</strong> — {flag.detail}</li>)}</ul>
      <p className="muted">Phương án ghi theo thứ tự gốc của đề (A–D trước khi xáo), nên hai bài so được với nhau. Ô đỏ: cùng chọn một phương án sai.</p>
      {!data ? <p className="muted">Đang tải…</p> : <div className="integrity-scroll"><table className="integrity-table pair-compare"><thead><tr><th>Câu</th><th>{data.a.name}</th><th>{data.b.name}</th><th>Lệch thời điểm lưu</th></tr></thead><tbody>{data.rows.map((row) => {
        const sameWrong = row.a.option && row.a.option === row.b.option && row.a.correct === false;
        const gap = row.a.savedAt && row.b.savedAt ? Math.round(Math.abs(Date.parse(row.a.savedAt) - Date.parse(row.b.savedAt)) / 1000) : null;
        return <tr key={row.question}><td>{row.question}</td><td className={sameWrong ? 'same-wrong' : ''}>{cell(row.a)}</td><td className={sameWrong ? 'same-wrong' : ''}>{cell(row.b)}</td><td>{gap === null ? '—' : `${gap} giây`}</td></tr>;
      })}</tbody></table></div>}
    </div>
  </Modal>;
}

/** Báo cáo liêm chính của một kỳ thi: giám sát trực tiếp, cờ nghi vấn, cặp nghi thông đồng, xét duyệt. */
export function IntegrityPanel({ examId, setError }: { examId: string; setError: (message: string) => void }) {
  const [report, setReport] = useState<IntegrityReport | null>(null);
  const [tab, setTab] = useState<'attempts' | 'pairs' | 'policy'>('attempts');
  const [filter, setFilter] = useState<'all' | 'risky' | 'live' | 'unreviewed'>('all');
  const [selected, setSelected] = useState<IntegrityItem | null>(null);
  const [pair, setPair] = useState<IntegrityPair | null>(null);
  const [loading, setLoading] = useState(false);
  const load = useCallback(async () => {
    setLoading(true);
    try { setReport(await api<IntegrityReport>(`/exams/${examId}/integrity`)); }
    catch (e) { setError((e as Error).message); } finally { setLoading(false); }
  }, [examId, setError]);
  useEffect(() => { void load(); }, [load]);
  // Đang có bài làm: tự làm mới mỗi 15 giây để theo dõi trực tiếp.
  const live = Boolean(report?.summary.inProgress);
  useEffect(() => {
    if (!live) return;
    const timer = window.setInterval(() => { if (!selected && !pair) void load(); }, 15_000);
    return () => window.clearInterval(timer);
  }, [live, load, selected, pair]);
  const items = (report?.items ?? []).filter((item) => filter === 'all' || (filter === 'risky' && item.riskLevel !== 'LOW') || (filter === 'live' && item.status === 'IN_PROGRESS') || (filter === 'unreviewed' && item.riskLevel !== 'LOW' && item.review.status === 'NONE'));
  const names = new Map((report?.items ?? []).map((item) => [item.attemptId, item.student.name]));
  function exportCsv() {
    if (!report) return;
    downloadCsv(`giam-sat-${examId.slice(0, 8)}.csv`, toCsv(
      ['Thí sinh', 'Mã SV', 'Email', 'Trạng thái', 'Điểm', 'Điểm rủi ro', 'Mức rủi ro', 'Số lần rời bài', 'IP lúc bắt đầu', 'Cờ nghi vấn', 'Nghi thông đồng với', 'Xét duyệt', 'Ghi chú'],
      report.items.map((item) => [item.student.name, item.student.code, item.student.email, STATUS_LABEL[item.status] ?? item.status, item.score === null ? null : Number(item.score), item.riskScore, RISK_LABEL[item.riskLevel], item.leaveCount, item.startIp,
        item.flags.map((flag) => `${flag.label} (${flag.detail})`).join('; '), item.collusion.map((c) => `${names.get(c.otherAttemptId) ?? c.otherAttemptId} [${c.score}]`).join('; '), REVIEW_LABEL[item.review.status], item.review.note]),
    ));
  }
  return <div className="integrity-panel">
    <div className="integrity-tabs" role="tablist">
      <button type="button" role="tab" aria-selected={tab === 'attempts'} onClick={() => setTab('attempts')}>Thí sinh</button>
      <button type="button" role="tab" aria-selected={tab === 'pairs'} onClick={() => setTab('pairs')}>Nghi thông đồng{report?.summary.pairs ? ` (${report.summary.pairs})` : ''}</button>
      <button type="button" role="tab" aria-selected={tab === 'policy'} onClick={() => setTab('policy')}>Cấu hình giám sát</button>
      <span style={{ flex: 1 }} />
      <button type="button" onClick={() => void load()} disabled={loading}><RefreshCw size={15} /> {loading ? 'Đang tải…' : 'Làm mới'}</button>
      <button type="button" onClick={exportCsv} disabled={!report?.items.length}><Download size={15} /> Xuất CSV</button>
    </div>
    {tab === 'policy' ? <ProctoringPolicyEditor examId={examId} setError={setError} /> : !report ? <p className="muted">Đang phân tích bài làm…</p> : <>
      <div className="integrity-summary">
        <div><span>Bài làm</span><strong>{report.summary.attempts}</strong></div>
        <div><span>Đang làm / trực tuyến</span><strong>{report.summary.inProgress} / {report.summary.online}</strong></div>
        <div className="high"><span>Rủi ro cao</span><strong>{report.summary.high}</strong></div>
        <div className="medium"><span>Rủi ro trung bình</span><strong>{report.summary.medium}</strong></div>
        <div className="high"><span>Cặp nghi thông đồng</span><strong>{report.summary.pairs}</strong></div>
        <div><span>Đã xác nhận vi phạm</span><strong>{report.summary.confirmed}</strong></div>
      </div>
      <p className="muted">Phân tích lúc {time(report.generatedAt)}{live ? ' · tự làm mới mỗi 15 giây khi còn bài đang làm' : ''}. Cờ là gợi ý để xem xét, không phải kết luận.</p>
      {tab === 'attempts' && <>
        <div className="integrity-tabs" role="group" aria-label="Lọc thí sinh">
          {([['all', 'Tất cả'], ['risky', 'Có rủi ro'], ['unreviewed', 'Rủi ro chưa xét'], ['live', 'Đang làm']] as const).map(([key, label]) => <button key={key} type="button" aria-selected={filter === key} onClick={() => setFilter(key)}>{label}</button>)}
        </div>
        {items.length === 0 ? <Empty icon={ShieldAlert} title="Không có bài làm phù hợp" text="Thay đổi bộ lọc hoặc chờ thí sinh bắt đầu làm bài." /> : <div className="integrity-scroll"><table className="integrity-table">
          <thead><tr><th>Thí sinh</th><th>Trạng thái</th><th>Rủi ro</th><th>Rời bài</th><th>Cờ nghi vấn</th><th>Xét duyệt</th></tr></thead>
          <tbody>{items.map((item) => <tr key={item.attemptId} className="clickable" onClick={() => setSelected(item)} tabIndex={0} onKeyDown={(e) => { if (e.key === 'Enter') setSelected(item); }}>
            <td><strong>{item.student.name}</strong><div className="muted">{item.student.code ?? item.student.email}</div></td>
            <td>{item.live && <span className={`live-dot ${item.live.online ? 'on' : ''}`} title={item.live.online ? 'Đang trực tuyến' : 'Mất tín hiệu'} />}{STATUS_LABEL[item.status] ?? item.status}{item.score !== null && <div className="muted">{Number(item.score)} điểm</div>}</td>
            <td><Pill level={item.riskLevel}>{item.riskScore} · {RISK_LABEL[item.riskLevel]}</Pill></td>
            <td>{item.leaveCount}</td>
            <td><div className="flag-chips">{item.flags.slice().sort((a, b) => ['HIGH', 'MEDIUM', 'LOW'].indexOf(a.severity) - ['HIGH', 'MEDIUM', 'LOW'].indexOf(b.severity)).slice(0, 5).map((flag) => <Pill key={flag.code} level={flag.severity}>{flag.label}{flag.count > 1 ? ` ×${flag.count}` : ''}</Pill>)}{item.flags.length > 5 && <span className="muted">+{item.flags.length - 5}</span>}{item.collusion.length > 0 && <Pill level="HIGH">Nghi thông đồng ×{item.collusion.length}</Pill>}</div></td>
            <td>{REVIEW_LABEL[item.review.status]}</td>
          </tr>)}</tbody>
        </table></div>}
      </>}
      {tab === 'pairs' && (report.pairs.length === 0 ? <Empty icon={ShieldAlert} title="Không phát hiện cặp nghi thông đồng" text="Chỉ phân tích các bài đã nộp; so trùng đáp án sai, chuỗi đáp án, thời điểm lưu, thời điểm rời bài và IP." /> : <div className="integrity-scroll"><table className="integrity-table">
        <thead><tr><th>Cặp thí sinh</th><th>Điểm nghi vấn</th><th>Sai giống nhau</th><th>Giống nhau</th><th>Lưu cùng lúc</th><th>Lý do</th></tr></thead>
        <tbody>{report.pairs.map((item) => <tr key={`${item.attemptAId}-${item.attemptBId}`} className="clickable" onClick={() => setPair(item)} tabIndex={0} onKeyDown={(e) => { if (e.key === 'Enter') setPair(item); }}>
          <td><strong>{item.a.name}</strong> · <strong>{item.b.name}</strong>{item.sameIp && <div className="muted">Cùng IP</div>}</td>
          <td><Pill level={item.score >= 50 ? 'HIGH' : 'MEDIUM'}>{item.score}</Pill></td>
          <td>{item.sameWrong} <span className="muted">(kỳ vọng {item.expectedSameWrong})</span></td>
          <td>{Math.round(item.identicalRatio * 100)}%</td>
          <td>{item.syncedSaves}</td>
          <td>{item.flags.map((flag) => flag.label).join('; ')}</td>
        </tr>)}</tbody>
      </table></div>)}
    </>}
    {selected && <TimelineModal examId={examId} item={selected} onClose={() => setSelected(null)} onReviewed={() => void load()} setError={setError} />}
    {pair && <PairModal examId={examId} pair={pair} onClose={() => setPair(null)} setError={setError} />}
  </div>;
}
