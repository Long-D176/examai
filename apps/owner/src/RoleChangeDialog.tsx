import { useState, type FormEvent } from 'react';
import { api, ApiError, errorText, MANAGED_ROLES, ROLE_LABEL, type Issue, type Lookups, type ManagedRole, type OwnerUser, type RoleChangePreview } from './api';
import { Modal, TotpField } from './ui';

type Step = 'choose' | 'preview' | 'confirm';

/** Hộp thoại 3 bước: chọn vai trò đích → xem trước → xác nhận (docs/ROLE_SPLIT_PLAN.md §10.5). */
export function RoleChangeDialog({ user, lookups, onClose, onDone }: { user: OwnerUser; lookups: Lookups; onClose: () => void; onDone: (role: ManagedRole) => void }) {
  const choices = MANAGED_ROLES.filter((r) => r !== user.role);
  const [step, setStep] = useState<Step>('choose');
  const [targetRole, setTarget] = useState<ManagedRole>(choices[0]);
  const [studentCode, setStudentCode] = useState(user.studentProfile?.studentCode ?? '');
  const [administrativeClassId, setClass] = useState(user.studentProfile?.administrativeClassId ?? '');
  const [subjectIds, setSubjects] = useState<string[]>([]);
  const [preview, setPreview] = useState<RoleChangePreview | null>(null);
  const [reason, setReason] = useState('');
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const payload = () => ({
    targetRole,
    ...(targetRole === 'STUDENT' && studentCode.trim() ? { studentCode: studentCode.trim() } : {}),
    ...(targetRole === 'STUDENT' && administrativeClassId ? { administrativeClassId } : {}),
    ...(targetRole === 'LECTURER' && subjectIds.length ? { subjectIds } : {}),
  });

  async function runPreview(event?: FormEvent) {
    event?.preventDefault();
    setBusy(true); setError('');
    try { setPreview(await api<RoleChangePreview>(`/users/${user.id}/role-change/preview`, { method: 'POST', body: payload() })); setStep('preview'); }
    catch (err) { setError(errorText(err)); } finally { setBusy(false); }
  }
  async function confirm(event: FormEvent) {
    event.preventDefault();
    if (!preview) return;
    setBusy(true); setError('');
    try {
      await api(`/users/${user.id}/role-change`, { method: 'POST', body: { ...payload(), reason: reason.trim(), expectedUpdatedAt: preview.user.updatedAt, totpCode: code } });
      onDone(targetRole);
    } catch (err) {
      setCode('');
      // 409 trả kèm kết quả xem trước mới: quay lại bước xem trước để người dùng thấy điều đã thay đổi.
      if (err instanceof ApiError && err.status === 409 && err.details) { setPreview(err.details as RoleChangePreview); setStep('preview'); }
      setError(errorText(err));
    } finally { setBusy(false); }
  }

  return (
    <Modal title={`Đổi vai trò — ${user.email}`} onClose={onClose} wide>
      <ol className="steps" aria-label="Các bước">
        {(['choose', 'preview', 'confirm'] as Step[]).map((s, i) => <li key={s} className={s === step ? 'active' : ''}>{i + 1}. {{ choose: 'Chọn vai trò', preview: 'Xem trước', confirm: 'Xác nhận' }[s]}</li>)}
      </ol>
      {step === 'choose' && (
        <form className="form" onSubmit={runPreview}>
          <p>Vai trò hiện tại: <strong>{ROLE_LABEL[user.role]}</strong></p>
          <fieldset className="segmented"><legend>Đổi thành</legend>
            {choices.map((r) => <label key={r} className={targetRole === r ? 'seg active' : 'seg'}><input type="radio" name="target" value={r} checked={targetRole === r} onChange={() => setTarget(r)} />{ROLE_LABEL[r]}</label>)}
          </fieldset>
          {targetRole === 'STUDENT' && <>
            <label>Mã sinh viên<input required={!user.studentProfile} maxLength={50} value={studentCode} onChange={(e) => setStudentCode(e.target.value)} />
              {user.studentProfile && <span className="hint">Tài khoản đã có hồ sơ sinh viên cũ; để nguyên để dùng lại.</span>}</label>
            <label>Lớp hành chính<select value={administrativeClassId} onChange={(e) => setClass(e.target.value)}>
              <option value="">Chưa gán</option>
              {lookups.administrativeClasses.map((c) => <option key={c.id} value={c.id}>{c.code} — {c.name}</option>)}
            </select></label>
          </>}
          {targetRole === 'LECTURER' && (
            <fieldset className="checklist"><legend>Phân công môn (tùy chọn)</legend>
              {lookups.subjects.length ? lookups.subjects.map((s) => (
                <label key={s.id} className="check"><input type="checkbox" checked={subjectIds.includes(s.id)} onChange={(e) => setSubjects((ids) => e.target.checked ? [...ids, s.id] : ids.filter((id) => id !== s.id))} />{s.code} — {s.name}</label>
              )) : <p className="muted small">Chưa có môn học.</p>}
            </fieldset>
          )}
          {error && <p className="alert error" role="alert">{error}</p>}
          <div className="row end"><button type="button" className="btn ghost" onClick={onClose}>Hủy</button><button className="btn primary" disabled={busy}>{busy ? 'Đang kiểm tra…' : 'Xem trước'}</button></div>
        </form>
      )}
      {step === 'preview' && preview && (
        <div className="form">
          <p><strong>{ROLE_LABEL[preview.user.role]}</strong> → <strong>{ROLE_LABEL[preview.targetRole]}</strong></p>
          {error && <p className="alert error" role="alert">{error}</p>}
          <IssueBlock tone="danger" title="Cần xử lý trước" issues={preview.blockers} />
          <IssueBlock tone="warn" title="Sẽ thay đổi" issues={preview.effects} />
          <IssueBlock tone="muted" title="Lưu ý" issues={preview.warnings} />
          <div className="issue muted-block"><h3>Giữ nguyên</h3><p className="small">Bài làm, điểm, kỳ thi đã đóng, câu hỏi và nhật ký vẫn gắn với tài khoản này.</p></div>
          <div className="row end">
            <button type="button" className="btn ghost" onClick={() => { setStep('choose'); setError(''); }}>Quay lại</button>
            <button type="button" className="btn" disabled={busy} onClick={() => runPreview()}>Kiểm tra lại</button>
            <button type="button" className="btn primary" disabled={!preview.canProceed} onClick={() => { setError(''); setStep('confirm'); }}>Tiếp tục</button>
          </div>
        </div>
      )}
      {step === 'confirm' && preview && (
        <form className="form" onSubmit={confirm}>
          <p>Đổi <strong>{user.email}</strong> từ {ROLE_LABEL[preview.user.role]} thành <strong>{ROLE_LABEL[preview.targetRole]}</strong>. Tài khoản sẽ bị đăng xuất khỏi mọi thiết bị.</p>
          <label>Lý do<textarea required minLength={5} maxLength={500} rows={3} value={reason} onChange={(e) => setReason(e.target.value)} /><span className="hint">Ghi vào nhật ký.</span></label>
          <TotpField value={code} onChange={setCode} />
          {error && <p className="alert error" role="alert">{error}</p>}
          <div className="row end"><button type="button" className="btn ghost" onClick={() => setStep('preview')}>Quay lại</button><button className="btn primary" disabled={busy}>{busy ? 'Đang đổi…' : 'Xác nhận đổi vai trò'}</button></div>
        </form>
      )}
    </Modal>
  );
}

function IssueBlock({ tone, title, issues }: { tone: 'danger' | 'warn' | 'muted'; title: string; issues: Issue[] }) {
  if (!issues.length) return null;
  return (
    <div className={`issue ${tone}-block`}>
      <h3>{title}</h3>
      <ul>
        {issues.map((issue) => (
          <li key={issue.code}>
            <span>{issue.message}{issue.count && issue.count > 1 ? ` (${issue.count})` : ''}</span>
            {issue.items?.length ? <ul className="sub">{issue.items.map((item) => <li key={item.id}>{item.label}</li>)}</ul> : null}
          </li>
        ))}
      </ul>
    </div>
  );
}
