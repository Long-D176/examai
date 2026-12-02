import './exam-freeze.css';
import { FilterBar, FilterSearch, useUrlFilters } from './FilterBar';
import { useEffect, useId, useRef, useState } from 'react';
import { NavLink } from 'react-router-dom';
import { TimerOff, CircleCheck, CirclePause, CirclePlay, CircleX, DoorClosed, LoaderCircle, OctagonX, Pause, Play, ShieldCheck, Trash2, TriangleAlert, X, type LucideIcon } from 'lucide-react';
import { api } from './api';
import { scheduleModeLabel, formatDuration } from './format';
import { Hint } from './Hint';
import './exam-management.css';

export type ManagedExam = { id: string; title: string; status?: string; type?: string | null; mode?: string; admissionPaused?: boolean; frozenAt?: string | null; closesAt?: string; creator?: { displayName: string }; author?: { displayName: string } | null; _count?: { attempts?: number } };

/** Dòng phụ dưới tên kỳ thi: người tạo và, với kỳ thi tập trung, giảng viên ra đề. */
function examOwnerLine(exam: ManagedExam, admin: boolean) {
  const creator = exam.creator?.displayName ?? (admin ? '—' : 'Kỳ thi của bạn');
  if (exam.type !== 'CENTRALIZED') return creator;
  return `${creator} · ${exam.author ? `Ra đề: ${exam.author.displayName}` : 'Chưa giao người ra đề'}`;
}
type Action = 'DRAIN' | 'FORCE' | 'PAUSE' | 'RESUME' | 'DELETE' | 'FREEZE' | 'UNFREEZE';
/** Nhãn nút = tiêu đề hộp thoại; mô tả nói rõ ai bị ảnh hưởng và có quay lại được không. */
const ACTION_COPY: Record<Action, { title: string; text: string }> = {
  FREEZE: { title: 'Tạm dừng kỳ thi', text: 'Mọi thí sinh tạm dừng ngay: người đang làm không trả lời hay nộp được, người chưa vào chưa bắt đầu được. Đồng hồ dừng; khi tiếp tục, mọi bài đang làm và giờ đóng được cộng thêm đúng thời gian tạm dừng.' },
  UNFREEZE: { title: 'Tiếp tục kỳ thi', text: 'Thí sinh làm bài tiếp. Hạn bài và giờ đóng được cộng thêm {X}.' },
  PAUSE: { title: 'Tạm dừng cho vào thi', text: 'Thí sinh chưa vào phải chờ. Bài đang làm vẫn tiếp tục. Mở lại được trước giờ đóng.' },
  RESUME: { title: 'Mở lại cho vào thi', text: 'Thí sinh chưa vào được bắt đầu làm bài trở lại. Giờ đóng và thời gian làm bài giữ nguyên.' },
  DRAIN: { title: 'Đóng kỳ thi, chờ bài đang làm', text: 'Thí sinh chưa vào không thể bắt đầu nữa. Bài đang làm được tiếp tục tới hết giờ. Không mở lại được.' },
  FORCE: { title: 'Đóng ngay, nộp hộ bài đang làm', text: 'Hệ thống nộp hộ mọi bài đang làm và chấm phần đã lưu. Câu chưa lưu không được tính. Điểm chưa công bố. Không mở lại được.' },
  DELETE: { title: 'Xóa kỳ thi', text: 'Xóa kỳ thi cùng mọi bài làm, điểm và báo cáo.' },
};
/**
 * Tooltip cơ chế khi rê chuột vào nút: từng nhóm thí sinh bị ảnh hưởng ra sao, đồng hồ/giờ đóng thế nào, quay lại bằng cách nào.
 * Hai thao tác "tạm dừng" dễ nhầm nên mỗi bên nói rõ điểm khác bên kia.
 */
const ACTION_HINT: Record<Action, { rows: [string, string][]; foot: string }> = {
  FREEZE: { rows: [['Đang làm bài', 'Hiện thông báo tạm dừng; không trả lời hay nộp được. Đồng hồ đứng yên.'], ['Chưa vào thi', 'Chưa bắt đầu được cho tới khi tiếp tục.'], ['Thời hạn bài làm', 'Khi tiếp tục, hạn từng bài và giờ đóng kỳ được cộng đúng thời gian đã tạm dừng.']], foot: 'Khác "Tạm dừng cho vào thi": dừng cả người đang làm. Mở lại bằng "Tiếp tục kỳ thi".' },
  UNFREEZE: { rows: [['Đang làm bài', 'Làm tiếp từ chỗ dừng, đồng hồ chạy lại.'], ['Chưa vào thi', 'Bắt đầu được như trước khi tạm dừng.'], ['Thời hạn bài làm', 'Hạn từng bài và giờ đóng kỳ được cộng thêm {X}.']], foot: 'Thí sinh thấy thông báo "Kỳ thi đã tiếp tục" kèm thời gian được cộng.' },
  PAUSE: { rows: [['Đang làm bài', 'Không bị ảnh hưởng, đồng hồ vẫn chạy.'], ['Chưa vào thi', 'Phải chờ, chưa bắt đầu được.'], ['Thời hạn bài làm', 'Giờ đóng giữ nguyên; thời gian chờ không được bù.']], foot: 'Khác "Tạm dừng kỳ thi": người đang làm vẫn làm tiếp. Mở lại bằng "Mở lại cho vào thi".' },
  RESUME: { rows: [['Chưa vào thi', 'Bắt đầu làm bài được ngay.'], ['Đang làm bài', 'Không thay đổi.'], ['Thời hạn bài làm', 'Giờ đóng và thời gian làm bài giữ nguyên.']], foot: 'Có thể tạm dừng cho vào thi lại bất cứ lúc nào trước giờ đóng.' },
  DRAIN: { rows: [['Chưa vào thi', 'Không bắt đầu được nữa.'], ['Đang làm bài', 'Làm tiếp tới hết hạn của bài mình, rồi được nộp tự động.']], foot: 'Đóng vĩnh viễn, không mở lại được.' },
  FORCE: { rows: [['Đang làm bài', 'Hệ thống nộp hộ ngay và chấm phần đã lưu; câu chưa lưu không được tính.'], ['Chưa vào thi', 'Không bắt đầu được nữa.'], ['Điểm', 'Chưa công bố cho thí sinh.']], foot: 'Đóng vĩnh viễn, không mở lại được.' },
  DELETE: { rows: [['Bị xóa', 'Kỳ thi, mọi bài làm, điểm và báo cáo.'], ['Giữ lại', 'Ngân hàng câu hỏi, tài khoản, nhật ký thao tác.']], foot: 'Chỉ xóa được kỳ thi đã đóng. Không hoàn tác trên giao diện.' },
};
function ActionHintContent({ action, frozenFor }: { action: Action; frozenFor: string }) {
  const { rows, foot } = ACTION_HINT[action];
  return <>
    <span className="hint-title">{action === 'DELETE' ? 'Xóa kỳ thi' : ACTION_COPY[action].title} · cơ chế</span>
    <dl className="hint-rows">{rows.map(([who, what]) => <div key={who} style={{ display: 'contents' }}><dt>{who}</dt><dd>{what.replace('{X}', frozenFor)}</dd></div>)}</dl>
    <span className="hint-foot">{foot}</span>
  </>;
}
/** Thứ tự từ nhẹ đến nặng; dùng cho lựa chọn hàng loạt. */
const CLOSE_ACTIONS: Action[] = ['PAUSE', 'DRAIN', 'FORCE'];
const IRREVERSIBLE: Action[] = ['DRAIN', 'FORCE', 'DELETE'];
/** Kỳ thi đã công bố và chưa tới giờ đóng: thí sinh vẫn có thể đang làm bài. */
export function isExamOpen(exam: ManagedExam) {
  return exam.status === 'PUBLISHED' && (!!exam.frozenAt || !(exam.closesAt && Date.parse(exam.closesAt) <= Date.now()));
}
function eligible(exam: ManagedExam, action: Action) {
  // Không xóa kỳ thi đang mở: phải đóng trước để không mất bài đang làm (server cũng chặn).
  if (action === 'DELETE') return !isExamOpen(exam);
  // Kỳ thi đã đóng (trạng thái CLOSED hoặc đã quá giờ đóng) thì không còn thao tác đóng/tạm dừng/mở lại.
  if (!isExamOpen(exam)) return false;
  if (exam.frozenAt) return action === 'UNFREEZE' || action === 'FORCE';
  if (action === 'UNFREEZE') return false;
  if (action === 'RESUME') return !!exam.admissionPaused;
  if (action === 'PAUSE') return !exam.admissionPaused;
  return true;
}
function status(exam: ManagedExam) {
  if (exam.frozenAt) return 'Đang tạm dừng';
  if (exam.status === 'DRAFT') return 'Bản nháp';
  if (exam.status === 'CLOSED' || (exam.closesAt && Date.parse(exam.closesAt) <= Date.now())) return 'Đã đóng';
  return exam.admissionPaused ? 'Tạm dừng cho vào thi' : 'Đã công bố';
}
const STATE_TONE: Record<string, string> = { 'Đang tạm dừng': 'is-frozen', 'Bản nháp': 'is-draft', 'Đã công bố': 'is-published', 'Tạm dừng cho vào thi': 'is-paused', 'Đã đóng': 'is-closed' };
const ACTION_ICON: Record<Action, LucideIcon> = { FREEZE: TimerOff, UNFREEZE: CirclePlay, DRAIN: DoorClosed, FORCE: OctagonX, PAUSE: CirclePause, RESUME: CirclePlay, DELETE: Trash2 };
/** `choose`: chọn hàng loạt từ bảng — cho đổi giữa các cách dừng; mở từ một nút cụ thể thì chỉ đúng thao tác đó. */
function ActionDialog({ targets, initial, choose = false, onClose, onDone }: { targets: ManagedExam[]; initial: Action; choose?: boolean; onClose: () => void; onDone: (ids: string[]) => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const uid = useId();
  const [action, setAction] = useState<Action>(initial);
  const [reason, setReason] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [acknowledged, setAcknowledged] = useState(false);
  const [busy, setBusy] = useState(false);
  const [results, setResults] = useState<{ id: string; title: string; error?: string }[]>([]);
  useEffect(() => { const node = dialog.current!; node.showModal(); return () => node.close(); }, []);
  const deleting = initial === 'DELETE';
  const resuming = initial === 'RESUME' || initial === 'UNFREEZE';
  const tone = deleting || action === 'FORCE' ? 'danger' : resuming ? 'resume' : 'close';
  const irreversible = IRREVERSIBLE.includes(action);
  const expected = targets.length === 1 ? targets[0].title : `XÓA ${targets.length} KỲ THI`;
  const invalid = targets.filter((exam) => !eligible(exam, action));
  const attemptsKnown = targets.some((exam) => exam._count?.attempts !== undefined);
  const attemptTotal = targets.reduce((sum, exam) => sum + (exam._count?.attempts ?? 0), 0);
  const locked = busy || results.length > 0;
  const confirmed = confirmation === expected;
  const reasonOk = reason.trim().length >= 3;
  const ready = reasonOk && invalid.length === 0 && (!deleting || (confirmed && acknowledged));
  const failed = results.filter((r) => r.error).length;
  const HeadIcon = ACTION_ICON[deleting ? 'DELETE' : resuming ? 'RESUME' : action];
  async function execute() {
    setBusy(true);
    const outcomes: typeof results = [];
    // Each exam is its own API transaction; report partial success explicitly.
    for (const exam of targets) {
      try {
        await api(`/exams/${exam.id}${deleting ? '' : '/lifecycle'}`, { method: deleting ? 'DELETE' : 'POST', body: JSON.stringify(deleting ? { reason, confirmation: exam.title } : { reason, action }) });
        outcomes.push({ id: exam.id, title: exam.title });
      } catch (e) { outcomes.push({ id: exam.id, title: exam.title, error: (e as Error).message }); }
      setResults([...outcomes]);
    }
    setBusy(false); onDone(outcomes.filter((r) => !r.error).map((r) => r.id));
  }
  return <dialog ref={dialog} className={`exam-action-dialog tone-${tone}`} aria-labelledby={`${uid}-title`} aria-describedby={`${uid}-sub`} onCancel={(e) => { e.preventDefault(); if (!busy) onClose(); }}>
    <header>
      <span className="exam-action-glyph" aria-hidden="true"><HeadIcon size={22} /></span>
      <div className="exam-action-heading">
        <h2 id={`${uid}-title`}>{deleting ? 'Xóa vĩnh viễn' : choose ? 'Dừng hoặc đóng' : ACTION_COPY[action].title}{targets.length > 1 || deleting ? ` · ${targets.length} kỳ thi` : ''}</h2>
        <p id={`${uid}-sub`}>{deleting ? 'Không thể hoàn tác trên giao diện.' : choose ? 'Chọn một thao tác cho các kỳ đã chọn.' : ACTION_COPY[action].text.replace('{X}', formatDuration(Math.max(0, Math.ceil((Date.now() - Date.parse(targets[0].frozenAt ?? new Date().toISOString())) / 1000))))}</p>
      </div>
      <button type="button" className="icon-button" aria-label="Đóng hộp thoại" disabled={busy} onClick={onClose}><X size={18} /></button>
    </header>
    <div className="exam-action-body">
      <section className="exam-targets-box" aria-labelledby={`${uid}-targets`}>
        <div className="exam-targets-head">
          <h3 id={`${uid}-targets`}>Áp dụng cho</h3>
          <span>{targets.length} kỳ thi{attemptsKnown ? ` · ${attemptTotal} bài làm` : ''}</span>
        </div>
        <ul className="exam-targets">{targets.map((exam) => {
          const done = results.find((r) => r.id === exam.id);
          const bad = !eligible(exam, action);
          const mark = done ? (done.error ? <CircleX size={16} /> : <CircleCheck size={16} />) : bad ? <TriangleAlert size={16} /> : busy ? <LoaderCircle size={16} className="exam-spin" /> : null;
          return <li key={exam.id} className={done ? (done.error ? 'is-failed' : 'is-done') : bad ? 'is-invalid' : undefined}>
            {mark && <span className="exam-target-mark" aria-hidden="true">{mark}</span>}
            <span className="exam-target-title">{exam.title}{done?.error && <small>Không thành công — {done.error}</small>}{!done && bad && <small>{deleting ? 'Đang mở — đóng trước khi xóa' : 'Không áp dụng được thao tác này'}</small>}</span>
            <span className={`exam-state ${STATE_TONE[status(exam)]}`}>{status(exam)}</span>
            {exam._count?.attempts !== undefined && <span className="exam-target-count">{exam._count.attempts} bài</span>}
          </li>;
        })}</ul>
      </section>

      {choose && <fieldset className="exam-action-choices" disabled={locked}><legend>Chọn thao tác</legend>{CLOSE_ACTIONS.map((value) => { const Icon = ACTION_ICON[value]; return <label className={`exam-action-choice${value === 'FORCE' ? ' is-strong' : ''}`} key={value}><input type="radio" name="close-method" value={value} checked={action === value} onChange={() => setAction(value)} /><span className="exam-choice-icon" aria-hidden="true"><Icon size={18} /></span><span><strong>{ACTION_COPY[value].title}</strong><small>{ACTION_COPY[value].text}</small></span></label>; })}</fieldset>}
      {!choose && !deleting && irreversible && <p className="exam-action-callout is-warning" role="note"><TriangleAlert size={16} aria-hidden="true" />Kỳ thi sẽ đóng vĩnh viễn, không mở lại được.</p>}
      {deleting && <div className="exam-impact" role="note" aria-label="Phạm vi xóa">
        <div className="is-lost"><h3><Trash2 size={15} aria-hidden="true" />Sẽ bị xóa</h3><ul><li>Kỳ thi và đề đã tạo</li><li>{attemptsKnown ? `${attemptTotal} bài làm` : 'Mọi bài làm'} và câu trả lời</li><li>Điểm và báo cáo</li></ul></div>
        <div className="is-kept"><h3><ShieldCheck size={15} aria-hidden="true" />Được giữ lại</h3><ul><li>Ngân hàng câu hỏi</li><li>Tài khoản</li><li>Nhật ký thao tác</li></ul></div>
      </div>}
      {invalid.length > 0 && <p className="exam-action-alert" role="alert"><TriangleAlert size={16} aria-hidden="true" />Có {invalid.length} kỳ không phù hợp với thao tác này. {deleting ? 'Kỳ thi đang mở phải được đóng trước khi xóa.' : 'Hãy đổi thao tác hoặc quay lại điều chỉnh lựa chọn.'}</p>}

      <div className="exam-action-field">
        <label htmlFor={`${uid}-reason`}>Lý do</label>
        <input id={`${uid}-reason`} autoFocus value={reason} maxLength={1000} disabled={locked} onChange={(e) => setReason(e.target.value)} placeholder={deleting ? 'Ví dụ: Tạo nhầm kỳ thi thử nghiệm' : 'Ví dụ: Sự cố mạng phòng thi'} aria-describedby={`${uid}-reason-hint`} />
        <small id={`${uid}-reason-hint`} className={reasonOk ? 'is-ok' : undefined}>{reasonOk && <CircleCheck size={13} aria-hidden="true" />}Lưu vào nhật ký thao tác · tối thiểu 3 ký tự</small>
      </div>
      {deleting && <>
        <div className={`exam-action-field exam-confirm-field${confirmation ? (confirmed ? ' is-match' : ' is-mismatch') : ''}`}>
          <span className="exam-confirm-label" aria-hidden="true">Gõ <code>{expected}</code> để xác nhận</span>
          <div className="exam-confirm-input">
            <input aria-label={`Nhập ${expected}`} value={confirmation} disabled={locked} onChange={(e) => setConfirmation(e.target.value)} autoComplete="off" spellCheck={false} aria-describedby={`${uid}-confirm-hint`} />
            {confirmed && <CircleCheck size={18} aria-hidden="true" />}
          </div>
          <small id={`${uid}-confirm-hint`}>{confirmation && !confirmed ? 'Chưa khớp — kiểm tra chữ hoa và dấu.' : 'Phải khớp chính xác, kể cả chữ hoa và dấu.'}</small>
        </div>
        <label className="exam-ack"><input type="checkbox" checked={acknowledged} disabled={locked} onChange={(e) => setAcknowledged(e.target.checked)} /><span>Tôi hiểu bài làm và điểm của các kỳ đã chọn sẽ bị xóa.</span></label>
      </>}
      {results.length > 0 && <div className={`exam-action-progress${failed ? ' has-failed' : ''}`} role="status">
        <p><strong>{results.length - failed}/{targets.length} kỳ xử lý thành công{busy ? ' — đang tiếp tục…' : ''}</strong>{!busy && failed > 0 && <span>{failed} kỳ không thành công, xem lý do ở danh sách trên.</span>}</p>
        <progress max={targets.length} value={results.length} aria-hidden="true" />
        <ul className="sr-only">{results.map((r) => <li key={r.id}>{r.title}: {r.error ? `Không thành công — ${r.error}` : 'Thành công'}</li>)}</ul>
      </div>}
    </div>
    <footer>
      {!results.length && <span className="exam-action-footnote">{deleting ? <><TriangleAlert size={15} aria-hidden="true" />Không thể hoàn tác</> : invalid.length ? `${invalid.length}/${targets.length} kỳ không áp dụng được` : `${targets.length} kỳ thi sẽ được cập nhật`}</span>}
      <button className="button secondary" disabled={busy} onClick={onClose}>{results.length ? 'Đóng' : 'Hủy'}</button>
      {!results.length && <button className={`button ${tone === 'danger' ? 'exam-danger-button' : 'primary'}`} disabled={busy || !ready} onClick={() => void execute()}>{busy ? 'Đang xử lý…' : deleting ? `Xóa ${targets.length} kỳ thi` : 'Xác nhận thao tác'}</button>}
    </footer>
  </dialog>;
}
/** Nút xóa kỳ thi nháp cho người tạo; server chỉ chấp nhận kỳ thi DRAFT của chính họ. */
export function DeleteDraftExamButton({ exam, onDeleted, compact = false }: { exam: ManagedExam; onDeleted: () => void; compact?: boolean }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (exam.status !== 'DRAFT') return null;
  async function remove() {
    setBusy(true); setError('');
    try { await api(`/exams/${exam.id}/draft`, { method: 'DELETE' }); setOpen(false); onDeleted(); }
    catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }
  return <>
    <button type="button" className={`button ${compact ? 'ghost small' : 'secondary'} exam-danger-text`} aria-label={`Xóa bản nháp ${exam.title}`} onClick={() => { setError(''); setOpen(true); }}><Trash2 size={16} />{compact ? 'Xóa' : 'Xóa bản nháp'}</button>
    {open && <DraftDeleteDialog exam={exam} busy={busy} error={error} onClose={() => { if (!busy) setOpen(false); }} onConfirm={() => void remove()} />}
  </>;
}
/** Hộp xác nhận xóa bản nháp — cùng kiểu với hộp thao tác kỳ thi (tông đỏ), không cần gõ xác nhận vì bản nháp chưa có bài làm. */
function DraftDeleteDialog({ exam, busy, error, onClose, onConfirm }: { exam: ManagedExam; busy: boolean; error: string; onClose: () => void; onConfirm: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const uid = useId();
  useEffect(() => { const node = dialog.current!; node.showModal(); return () => node.close(); }, []);
  return <dialog ref={dialog} className="exam-action-dialog tone-danger is-compact" aria-labelledby={`${uid}-title`} aria-describedby={`${uid}-sub`} onCancel={(e) => { e.preventDefault(); onClose(); }}>
    <header>
      <span className="exam-action-glyph" aria-hidden="true"><Trash2 size={22} /></span>
      <div className="exam-action-heading">
        <h2 id={`${uid}-title`}>Xóa kỳ thi nháp</h2>
        <p id={`${uid}-sub`}>Bản nháp chưa công bố nên chưa có thí sinh hay bài làm.</p>
      </div>
      <button type="button" className="icon-button" aria-label="Đóng hộp thoại" disabled={busy} onClick={onClose}><X size={18} /></button>
    </header>
    <div className="exam-action-body">
      <div className="exam-draft-target">
        <span className="exam-state is-draft">Bản nháp</span>
        <strong>{exam.title}</strong>
      </div>
      <div className="exam-impact" role="note" aria-label="Phạm vi xóa">
        <div className="is-lost"><h3><Trash2 size={15} aria-hidden="true" />Sẽ bị xóa</h3><ul><li>Thông tin và lịch thi</li><li>Ma trận đề, câu hỏi đã chọn</li><li>Lớp dự thi đã gán</li></ul></div>
        <div className="is-kept"><h3><ShieldCheck size={15} aria-hidden="true" />Được giữ lại</h3><ul><li>Câu hỏi trong ngân hàng</li><li>Lớp học phần, thí sinh</li><li>Nhật ký thao tác</li></ul></div>
      </div>
      {error && <p className="exam-action-alert is-error" role="alert"><CircleX size={16} aria-hidden="true" />{error}</p>}
    </div>
    <footer>
      <span className="exam-action-footnote"><TriangleAlert size={15} aria-hidden="true" />Không thể khôi phục</span>
      <button type="button" className="button secondary" disabled={busy} onClick={onClose}>Hủy</button>
      <button type="button" className="button exam-danger-button" disabled={busy} onClick={onConfirm}>{busy ? 'Đang xóa…' : 'Xóa bản nháp'}</button>
    </footer>
  </dialog>;
}
/** Nhãn trạng thái hiển thị → mã trạng thái API `/admin/exam-management`. */
export const examStatusFilterCodes: Record<string, string> = { 'Đang tạm dừng': 'FROZEN', 'Bản nháp': 'DRAFT', 'Đã công bố': 'PUBLISHED', 'Tạm dừng cho vào thi': 'PAUSED', 'Đã đóng': 'CLOSED' };
/**
 * `remote`: server đã lọc và phân trang theo `search`, `status`, `page` trên URL;
 * bảng chỉ hiển thị `items` của trang hiện tại.
 */
export function ExamManagementTable({ items, admin, onChanged, basePath, remote }: { items: ManagedExam[]; admin: boolean; onChanged: () => void; basePath?: string; remote?: { total: number; totalPages: number } }) {
  const [selected, setSelected] = useState<string[]>([]);
  const { filters, update, active, clear, page: urlPage, setPage: setUrlPage } = useUrlFilters({ search: '', status: '' });
  const { search, status: filter } = filters;
  const page = urlPage - 1;
  const setPage = (next: number) => setUrlPage(next + 1);
  const [operation, setOperation] = useState<{ targets: ManagedExam[]; action: Action } | null>(null);
  const selectAll = useRef<HTMLInputElement>(null);
  const selectable = (exam: ManagedExam) => admin || exam.mode === 'ASYNCHRONOUS';
  const filtered = remote ? items : items.filter((exam) => (!filter || status(exam) === filter) && `${exam.title} ${exam.creator?.displayName ?? ''}`.toLocaleLowerCase('vi').includes(search.toLocaleLowerCase('vi')));
  const pageCount = remote ? Math.max(1, remote.totalPages) : Math.max(1, Math.ceil(filtered.length / 10));
  const currentPage = Math.min(page, pageCount - 1);
  const visible = remote ? items : filtered.slice(currentPage * 10, currentPage * 10 + 10);
  const totalCount = remote ? remote.total : filtered.length;
  const pageIds = visible.filter(selectable).map((exam) => exam.id);
  const selectedItems = items.filter((exam) => selected.includes(exam.id));
  const checked = pageIds.length > 0 && pageIds.every((id) => selected.includes(id));
  const indeterminate = !checked && pageIds.some((id) => selected.includes(id));
  useEffect(() => { if (selectAll.current) selectAll.current.indeterminate = indeterminate; }, [indeterminate]);
  useEffect(() => { setSelected((ids) => ids.filter((id) => items.some((exam) => exam.id === id))); }, [items]);
  function open(action: Action) { if (selectedItems.length) setOperation({ targets: [...selectedItems], action }); }
  return <section className="exam-management" aria-label="Bảng quản lý kỳ thi">
    <FilterBar className="exam-table-filters" active={active} onClear={() => { clear(); setSelected([]); }}><label>Tìm kỳ thi<FilterSearch type="search" placeholder="Tên kỳ thi hoặc người phụ trách" value={search} onValue={(search) => { update({ ...filters, search }); setSelected([]); }} /></label><label>Trạng thái<select value={filter} onChange={(e) => { update({ ...filters, status: e.target.value }); setSelected([]); }}><option value="">Tất cả trạng thái</option>{Object.keys(examStatusFilterCodes).map((state) => <option key={state}>{state}</option>)}</select></label></FilterBar>
    <div className="exam-selection-bar"><span aria-live="polite"><strong>{selectedItems.length}</strong> kỳ đã chọn</span><button className="button secondary" disabled={!selectedItems.length} onClick={() => open('PAUSE')}><Pause size={16} />Dừng hoặc đóng</button><button className="button secondary" disabled={!selectedItems.length || selectedItems.some((exam) => !eligible(exam, 'RESUME'))} onClick={() => open('RESUME')}><Play size={16} />Mở lại cho vào thi</button>{admin && <button className="button secondary exam-danger-text" disabled={!selectedItems.length} onClick={() => open('DELETE')}><Trash2 size={16} />Xóa</button>}{selectedItems.length > 0 && <button className="button ghost" onClick={() => setSelected([])}>Bỏ chọn</button>}</div>
    <div className="exam-table-scroll"><table className="exam-management-table"><caption className="sr-only">Chọn kỳ thi để đóng, tạm dừng hoặc xóa</caption><thead><tr><th className="exam-check-cell"><input ref={selectAll} type="checkbox" aria-label="Chọn tất cả kỳ thi trên trang này" checked={checked} disabled={!pageIds.length} onChange={(e) => setSelected((ids) => e.target.checked ? [...new Set([...ids, ...pageIds])] : ids.filter((id) => !pageIds.includes(id)))} /></th><th>Kỳ thi</th><th>Trạng thái</th><th>Lịch thi</th><th>Bài làm</th>{!admin && <th><span className="sr-only">Thao tác</span></th>}</tr></thead><tbody>{visible.map((exam) => <tr key={exam.id} className={selected.includes(exam.id) ? 'is-selected' : ''}><td className="exam-check-cell"><input type="checkbox" aria-label={`Chọn kỳ thi ${exam.title}`} checked={selected.includes(exam.id)} disabled={!selectable(exam)} onChange={(e) => setSelected((ids) => e.target.checked ? [...ids, exam.id] : ids.filter((id) => id !== exam.id))} /></td><td>{basePath ? <NavLink to={`${basePath}/${exam.id}`}>{exam.title}</NavLink> : <strong>{exam.title}</strong>}<small>{examOwnerLine(exam, admin)}</small></td><td><span className={`exam-state ${STATE_TONE[status(exam)]}`}>{status(exam)}</span></td><td>{scheduleModeLabel(exam.mode)}</td><td>{exam._count?.attempts ?? '—'}</td>{!admin && <td className="exam-row-actions">{exam.type !== 'CENTRALIZED' && <DeleteDraftExamButton exam={exam} compact onDeleted={() => { setSelected((ids) => ids.filter((id) => id !== exam.id)); onChanged(); }} />}</td>}</tr>)}{!visible.length && <tr><td colSpan={admin ? 5 : 6}>Không có kỳ thi phù hợp.</td></tr>}</tbody></table></div>
    <div className="exam-table-pagination"><span>{totalCount} kỳ thi · Trang {currentPage + 1}/{pageCount}</span><button className="button secondary" disabled={currentPage === 0} onClick={() => setPage(currentPage - 1)}>Trước</button><button className="button secondary" disabled={currentPage + 1 >= pageCount} onClick={() => setPage(currentPage + 1)}>Sau</button></div>
    <p className="exam-muted">Chọn tất cả chỉ áp dụng cho trang đang xem. Đổi bộ lọc sẽ bỏ lựa chọn.{!admin && ' Chỉ chọn được kỳ thi lịch "Thi linh hoạt" do bạn tạo.'}</p>
    {operation && <ActionDialog targets={operation.targets} initial={operation.action} choose={operation.action === 'PAUSE'} onClose={() => setOperation(null)} onDone={(ids) => { setSelected((current) => current.filter((id) => !ids.includes(id))); onChanged(); }} />}
  </section>;
}
/**
 * Thanh thao tác cho một kỳ thi. `showStatus=false` khi thẻ đã có trạng thái riêng (thẻ giám sát).
 * Thứ tự từ nhẹ đến nặng; thao tác đóng vĩnh viễn tách nhóm; xóa chỉ hiện khi kỳ thi không còn mở.
 */
export function ExamLifecycleActions({ exam, admin, onChanged, showStatus = true }: { exam: ManagedExam; admin: boolean; onChanged: () => void; showStatus?: boolean }) {
  const [operation, setOperation] = useState<Action | null>(null);
  const canManage = admin || exam.mode === 'ASYNCHRONOUS';
  const reversible = canManage ? (['PAUSE', 'RESUME', 'FREEZE', 'UNFREEZE'] as Action[]).filter((a) => eligible(exam, a)) : [];
  const closing = canManage ? (['DRAIN', 'FORCE'] as Action[]).filter((a) => eligible(exam, a)) : [];
  const canDelete = admin && eligible(exam, 'DELETE');
  if (!showStatus && !reversible.length && !closing.length && !canDelete) return null;
  const frozenFor = exam.frozenAt ? formatDuration(Math.max(0, Math.ceil((Date.now() - Date.parse(exam.frozenAt)) / 1000))) : '';
  const button = (value: Action, danger = false) => { const Icon = ACTION_ICON[value]; return <Hint key={value} content={<ActionHintContent action={value} frozenFor={frozenFor} />}><button type="button" className={`button ${value === 'UNFREEZE' ? 'primary' : 'secondary'}${danger ? ' exam-danger-text' : ''}`} onClick={() => setOperation(value)}><Icon size={16} aria-hidden="true" />{value === 'DELETE' ? 'Xóa' : ACTION_COPY[value].title}</button></Hint>; };
  return <section className="exam-selection-bar exam-lifecycle-bar" aria-label="Thao tác kỳ thi">
    {showStatus && <span className={`exam-state ${STATE_TONE[status(exam)]}`}>{status(exam)}</span>}
    {reversible.map((value) => button(value))}
    {closing.length > 0 && <div className="exam-lifecycle-group" role="group" aria-labelledby={`${exam.id}-close-label`}><span id={`${exam.id}-close-label`} className="exam-lifecycle-group-label">Đóng vĩnh viễn · không mở lại được</span>{closing.map((value) => button(value, value === 'FORCE'))}</div>}
    {canDelete && button('DELETE', true)}
    {operation && <ActionDialog targets={[exam]} initial={operation} onClose={() => setOperation(null)} onDone={(ids) => { if (ids.includes(exam.id)) { setOperation(null); onChanged(); } }} />}
  </section>;
}
