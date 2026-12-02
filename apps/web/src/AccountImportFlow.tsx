import { SubjectCombobox } from './SubjectCombobox';
import { PageFileDrop, selectPageFile } from './PageFileDrop';
import { SubjectPicker, subjectCatalogHref, type SubjectOption } from './SubjectPicker';
import { Fragment, useRef, useState, type ComponentType, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { CheckCircle2, Download, FileUp, Loader2, Upload } from 'lucide-react';
import { downloadCsv, toCsv } from './csv';

type ImportRole = 'STUDENT' | 'LECTURER';
type Issue = { field?: string; message: string };
type SubjectIssue = { token: string; kind: 'unknown' | 'ambiguous'; candidates?: SubjectOption[] };
type Row = { subjects: SubjectOption[]; currentSubjects: SubjectOption[]; subjectIssues: SubjectIssue[]; rowNumber: number; studentCode: string; displayName: string; email: string; role: ImportRole | 'TECHNICIAN' | null; action: 'CREATE' | 'EXISTING' | 'SKIP' | 'ERROR'; issues: Issue[]; note?: string; alreadyEnrolled?: boolean };
type Preview = { hasSubjectColumn: boolean; fileName: string; headerFound: boolean; columns: string[]; section: { id: string; code: string; name: string } | null; summary: { subjectAssignments: number; lecturersWithoutSubjects: number; unknownSubjects: string[]; ambiguousSubjects: number; total: number; create: number; existing: number; skipped: number; errors: number; missingRole: number; students: number; lecturers: number }; rows: Row[]; conflicts: unknown[] };
type CommitResult = { assignedSubjects: number; lecturersWithSubjects: number; created: number; enrolled: number; existing: number; skipped: { rowNumber: number; issues: Issue[] }[]; credentials: { subjects: string[]; role: ImportRole; studentCode: string; displayName: string; email: string; password: string }[] };
type Section = { id: string; code?: string; name: string; term?: string };

export const ACCOUNT_IMPORT_ACCEPT = '.xlsx,.xlsm,.csv,.tsv,.docx,.pdf,.txt,.md,.json,.html,.htm';
const ACCEPT = ACCOUNT_IMPORT_ACCEPT;
const ACTION_LABEL = { CREATE: 'Tạo mới', EXISTING: 'Đã có tài khoản', SKIP: 'Bỏ qua', ERROR: 'Lỗi' } as const;
const ROLE_LABEL = { STUDENT: 'Sinh viên', LECTURER: 'Giảng viên', TECHNICIAN: 'Kỹ thuật viên / Admin' } as const;

function SubjectCell({ row }: { row: Row }) {
  const chips = [
    ...row.currentSubjects.map(subject => ({ key: subject.id, content: <><strong>{subject.code}</strong> {subject.name} · đã có</>, text: `${subject.code} ${subject.name} · đã có`, locked: true })),
    ...row.subjects.map(subject => ({ key: subject.id, content: <><strong>{subject.code}</strong> {subject.name}</>, text: `${subject.code} ${subject.name}`, locked: false })),
    ...row.subjectIssues.map((issue, index) => ({ key: `issue-${index}`, content: <>{issue.kind === 'ambiguous' ? '?' : '⚠'} {issue.token} · {issue.kind === 'ambiguous' ? 'chọn môn' : 'bỏ qua'}</>, text: issue.token, locked: false })),
  ];
  return <div className="subject-chips">{chips.slice(0, 3).map(chip => <span key={chip.key} className={`subject-chip${chip.locked ? ' is-locked' : ''}`}>{chip.content}</span>)}{chips.length > 3 && <span title={chips.slice(3).map(chip => chip.text).join('; ')}>+{chips.length - 3}</span>}{!chips.length && <span>Chưa có môn</span>}</div>;
}

function SubjectEditor({ subjects, value, locked, issues, busy, onApply, onCancel, label }: {
  subjects: SubjectOption[]; value: string[]; locked: SubjectOption[]; issues: SubjectIssue[]; busy: boolean;
  onApply: (ids: string[]) => void; onCancel: () => void; label: string;
}) {
  const [ids, setIds] = useState(value);
  const [choices, setChoices] = useState<Record<number, string>>({});
  const ambiguous = issues.filter(issue => issue.kind === 'ambiguous');
  const lockedIds = new Set(locked.map(subject => subject.id));
  const combined = [...new Set([...ids, ...Object.values(choices)])].filter(id => !lockedIds.has(id));
  return <>
    {ambiguous.map((issue, index) => <fieldset key={issue.token} className="subject-radios" disabled={busy}><legend>Chọn môn cho “{issue.token}”</legend><SubjectCombobox hideLabel ariaLabel={`Chọn môn cho “${issue.token}”`} subjects={issue.candidates ?? []} value={choices[index] ?? ''} disabled={busy} onChange={(id) => setChoices(current => ({ ...current, [index]: id }))} /></fieldset>)}
    <SubjectPicker subjects={subjects} value={ids} onChange={setIds} locked={locked} disabled={busy} compact label="Chỉnh môn phụ trách" hint="Chỉ thêm môn mới. Các môn đã có được giữ nguyên." />
    <div className="modal-actions"><button type="button" className="button secondary" disabled={busy} onClick={onCancel}>Hủy chỉnh môn</button><button type="button" className="button secondary" disabled={busy || ambiguous.some((_, index) => !choices[index]) || combined.length > 50} onClick={() => onApply(combined)}>{label}</button></div>
    {combined.length > 50 && <p className="transfer-error" role="alert">Chọn tối đa 50 môn mỗi giảng viên.</p>}
  </>;
}

/**
 * Nhập danh sách sinh viên và giảng viên từ Excel/CSV/Word/PDF: đọc và kiểm tra trên máy chủ (chưa ghi gì), Admin xem
 * từng dòng, rồi xác nhận. Vai trò lấy từ cột "Vai trò"; ô trống để "Chưa có vai trò" và Admin chọn từng dòng (hoặc
 * đặt cho tất cả) ở bước xem trước — máy chủ kiểm lại ngay. Dòng Quản trị viên bị bỏ qua.
 * Mật khẩu ban đầu của tài khoản mới chỉ hiện một lần ở bước cuối để tải về.
 */
export interface AccountImportTransport {
  preview: (body: FormData) => Promise<Preview>;
  commit: (body: { rows: (Pick<Row, 'rowNumber' | 'studentCode' | 'displayName' | 'email' | 'role'> & { subjectIds?: string[] })[]; sectionId?: string; confirmConflicts?: boolean }) => Promise<CommitResult>;
  template: (format: 'xlsx' | 'csv') => Promise<unknown>;
}
export function AccountImportFlow({ subjects, subjectsLoading, subjectsError, sections, onClose, onImported, transport, Modal, Field }: {
  subjects: SubjectOption[]; subjectsLoading?: boolean; subjectsError?: string; sections: Section[]; onClose: () => void; onImported: () => void; transport: AccountImportTransport;
  Modal: ComponentType<{ title: string; onClose: () => void; children: ReactNode }>;
  Field: ComponentType<{ label: string; children: ReactNode }>;
}) {
  const [file, setFile] = useState<File | null>(null);
  /** Vai trò Admin chọn tay ở bước xem trước, theo số dòng trong tệp; gửi kèm mỗi lần xem trước lại. */
  const [roleOverrides, setRoleOverrides] = useState<Record<number, ImportRole>>({});
  const [subjectOverrides, setSubjectOverrides] = useState<Record<number, string[]>>({});
  const [bulkSubjectIds, setBulkSubjectIds] = useState<string[]>([]);
  const [editingRow, setEditingRow] = useState<number | 'bulk' | null>(null);
  const [pendingRow, setPendingRow] = useState<number | 'bulk' | null>(null);
  const [sectionId, setSectionId] = useState('');
  const [emailDomain, setEmailDomain] = useState('');
  const [preview, setPreview] = useState<Preview | null>(null);
  const [result, setResult] = useState<CommitResult | null>(null);
  const [filter, setFilter] = useState<'ALL' | 'SUBJECT_ISSUES' | Row['action']>('ALL');
  const [busy, setBusy] = useState(false);
  const [previewValid, setPreviewValid] = useState(false);
  const [confirmConflicts, setConfirmConflicts] = useState(false);
  const [error, setError] = useState('');
  const [over, setOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  function pick(next: File | undefined | null) {
    if (!next || busy || preview || result) return;
    try { selectPageFile([next], ACCEPT); }
    catch (cause) { setError((cause as Error).message); return; }
    setFile(next);
    setRoleOverrides({});
    setSubjectOverrides({}); setBulkSubjectIds([]); setEditingRow(null);
    setPreview(null);
    setError('');
  }
  async function runPreview(overrides = roleOverrides, keepFilter = false, subjectChoices = subjectOverrides) {
    if (!file || busy) return;
    setPreviewValid(false);
    setConfirmConflicts(false);
    setBusy(true);
    setError('');
    try {
      const form = new FormData();
      form.append('file', file);
      if (Object.keys(overrides).length) form.append('roleOverrides', JSON.stringify(overrides));
      form.append('subjectOverrides', JSON.stringify(subjectChoices));
      form.append('bulkSubjectIds', JSON.stringify(bulkSubjectIds));
      if (sectionId) form.append('sectionId', sectionId);
      if (emailDomain.trim()) form.append('emailDomain', emailDomain.trim());
      const data = await transport.preview(form);
      setPreview(data);
      setPreviewValid(true);
      setEditingRow(null);
      if (!keepFilter) setFilter(data.summary.errors ? 'ERROR' : 'ALL');
    } catch (cause) { setError((cause as Error).message); }
    finally { setBusy(false); setPendingRow(null); }
  }
  async function commit() {
    if (!preview || !previewValid || busy || preview.summary.ambiguousSubjects > 0 || editingRow !== null) return;
    setBusy(true);
    setError('');
    try {
      const rows = preview.rows.filter((row) => row.action === 'CREATE' || row.action === 'EXISTING').map(({ rowNumber, studentCode, displayName, email, role, subjects: rowSubjects }) => ({ rowNumber, studentCode, displayName, email, role, ...(role === 'LECTURER' ? { subjectIds: rowSubjects.map(subject => subject.id) } : {}) }));
      const data = await transport.commit({ rows, ...(preview.section ? { sectionId: preview.section.id } : {}), ...(confirmConflicts ? { confirmConflicts: true } : {}) });
      setResult(data);
      onImported();
    } catch (cause) { setError((cause as Error).message); }
    finally { setBusy(false); }
  }
  function chooseRole(rowNumbers: number[], role: ImportRole) {
    const next = { ...roleOverrides };
    for (const rowNumber of rowNumbers) next[rowNumber] = role;
    const choices = { ...subjectOverrides };
    if (role !== 'LECTURER') for (const rowNumber of rowNumbers) delete choices[rowNumber];
    setSubjectOverrides(choices); setRoleOverrides(next);
    setPendingRow(rowNumbers.length === 1 ? rowNumbers[0] : 'bulk');
    void runPreview(next, true, choices);
  }
  function downloadCredentials() {
    if (!result) return;
    downloadCsv(`mat-khau-ban-dau-${new Date().toISOString().slice(0, 10)}.csv`, toCsv(['Vai trò', 'Mã SV', 'Họ và tên', 'Email', 'Mật khẩu ban đầu', 'Môn phụ trách'], result.credentials.map((c) => [ROLE_LABEL[c.role], c.studentCode, c.displayName, c.email, c.password, c.subjects.join('; ')])));
  }
  const rows = preview?.rows.filter((row) => filter === 'ALL' || (filter === 'SUBJECT_ISSUES' ? row.subjectIssues.length > 0 : row.action === filter)) ?? [];
  const importable = preview ? preview.summary.create + preview.summary.existing : 0;
  // Sinh viên chỉ thiếu email (có mã SV) sửa được ngay tại đây bằng tên miền: xem trước lại cùng tệp.
  const isFixable = (row: Row) => row.role === 'STUDENT' && Boolean(row.studentCode) && row.issues.some((issue) => issue.field === 'email' && issue.message.startsWith('Thiếu email'));
  const missingEmail = preview?.rows.filter(isFixable).length ?? 0;
  const importLabel = !preview ? '' : preview.summary.lecturers && preview.summary.students ? `${importable} tài khoản` : preview.summary.lecturers ? `${importable} giảng viên` : `${importable} sinh viên`;
  const skippedAdmins = (preview?.summary.skipped ?? 0) + (preview?.summary.errors ?? 0);
  const noRole = preview?.rows.filter((row) => row.role === null) ?? [];

  const showSubjects = preview && (preview.hasSubjectColumn || preview.rows.some(row => row.role === 'LECTURER'));
  const validLecturers = preview?.rows.filter(row => row.role === 'LECTURER' && (row.action === 'CREATE' || row.action === 'EXISTING')) ?? [];
  function applySubjects(ids: string[], row: Row | null) {
    const next = { ...subjectOverrides };
    if (row) next[row.rowNumber] = ids;
    else for (const lecturer of validLecturers) next[lecturer.rowNumber] = [...new Set([...lecturer.subjects.map(subject => subject.id), ...ids])];
    setSubjectOverrides(next); setPendingRow(row?.rowNumber ?? 'bulk');
    void runPreview(roleOverrides, true, next);
  }
  return createPortal(
    <Modal title="Nhập danh sách tài khoản" onClose={() => { if (!busy) onClose(); }}>
      <div className="import-dialog">
        <PageFileDrop enabled={!preview && !result && !busy} destination="danh sách tài khoản" accept={ACCEPT} onFile={pick} onError={setError} onDraggingChange={setOver} />
        {result ? (
          <div className="import-done" role="status">
            <CheckCircle2 size={36} className="import-done-icon" aria-hidden="true" />
            <p><strong>Đã tạo {result.created} tài khoản</strong>{result.existing ? `, ${result.existing} tài khoản đã có` : ''}{preview?.section ? `, xếp ${result.enrolled} sinh viên vào lớp ${preview.section.code}` : ''}{`, gán ${result.assignedSubjects} môn cho ${result.lecturersWithSubjects} giảng viên.`}{skippedAdmins ? ` Bỏ qua ${skippedAdmins} dòng.` : ''}{preview?.summary.unknownSubjects.length ? ` Bỏ qua ${preview.summary.unknownSubjects.length} môn không có trong danh mục.` : ''}</p>
            {result.credentials.length > 0 && <>
              <p className="transfer-error">Mật khẩu ban đầu chỉ hiển thị lần này và không lưu ở đâu khác. Hãy tải tệp và gửi riêng cho từng người.</p>
              <button type="button" className="button primary" onClick={downloadCredentials}><Download size={16} aria-hidden="true" /> Tải tệp mật khẩu ({result.credentials.length})</button>
            </>}
            <div className="modal-actions"><button type="button" className="button secondary" onClick={onClose}>Đóng</button></div>
          </div>
        ) : !preview ? (
          <>
            <label className={`file-pick dropzone${over ? ' is-over is-dragging' : ''}`} aria-disabled={busy}>
              <input ref={input} type="file" aria-label="Tệp danh sách" accept={ACCEPT} disabled={busy} onChange={(e) => { pick(e.target.files?.[0]); e.target.value = ''; }} />
              {file ? <FileUp size={28} aria-hidden="true" /> : <Upload size={28} aria-hidden="true" />}
              <strong>{file ? file.name : 'Kéo thả hoặc chọn tệp danh sách'}</strong>
              <small>{busy ? 'Đang đọc tệp…' : file ? `${Math.max(1, Math.round(file.size / 1024))} KB · bấm để chọn tệp khác` : 'Thả ở bất kỳ đâu · Excel (.xlsx/.xlsm), CSV/TSV, Word, PDF, TXT/MD, JSON, HTML · tối đa 2.000 dòng'}</small>
            </label>
            <div className="import-options">
              <Field label="Xếp sinh viên vào lớp học phần (tùy chọn)">
                <select value={sectionId} onChange={(e) => setSectionId(e.target.value)}>
                  <option value="">Chỉ tạo tài khoản</option>
                  {sections.map((section) => <option key={section.id} value={section.id}>{section.code ? `${section.code} · ` : ''}{section.name}</option>)}
                </select>
              </Field>
              <Field label="Tên miền email khi tệp thiếu email">
                <input maxLength={120} value={emailDomain} placeholder="vd: sv.truong.edu.vn" onChange={(e) => setEmailDomain(e.target.value)} />
              </Field>
            </div>
            <SubjectPicker loading={subjectsLoading} subjects={subjects} value={bulkSubjectIds} onChange={setBulkSubjectIds} disabled={busy} compact label="Gán thêm môn cho mọi giảng viên trong tệp" hint="Các môn được cộng thêm vào môn ghi trong tệp." />
            {subjectsError && <p className="transfer-error" role="alert">{subjectsError}</p>}
            <p className="transfer-lead">Cột <strong>Môn phụ trách</strong> (không bắt buộc, chỉ cho giảng viên): ghi mã hoặc tên môn, nhiều môn cách nhau bằng dấu ;.</p>
            <p className="transfer-lead">Cần cột <strong>Họ và tên</strong>, <strong>Email</strong>; sinh viên cần thêm <strong>Mã SV</strong>. Cột <strong>Vai trò</strong> (Sinh viên / Giảng viên) không bắt buộc: dòng không có vai trò sẽ chọn ở bước xem trước. Dòng Kỹ thuật viên / Admin luôn bị bỏ qua. Nhập lại tệp xuất từ "Xuất danh sách" cũng được. Tải tệp mẫu: <button type="button" className="link-button" onClick={() => void transport.template('xlsx').catch((e) => setError((e as Error).message))}>Excel</button> · <button type="button" className="link-button" onClick={() => void transport.template('csv').catch((e) => setError((e as Error).message))}>CSV</button></p>
            {error && <p className="transfer-error" role="alert">{error}</p>}
            <div className="modal-actions">
              <button type="button" className="button secondary" onClick={onClose} disabled={busy}>Hủy</button>
              <button type="button" className="button primary" disabled={!file || busy} onClick={() => void runPreview()}>{busy ? <Loader2 size={16} className="spin" aria-hidden="true" /> : null}{busy ? 'Đang đọc tệp…' : 'Xem trước'}</button>
            </div>
          </>
        ) : (
          <>
            <p className="transfer-lead">{preview.fileName}{preview.headerFound ? '' : ' · không thấy dòng tiêu đề, đã đoán cột theo nội dung. Hãy kiểm tra kỹ'}{preview.section ? ` · sinh viên sẽ được xếp vào lớp ${preview.section.code}` : ''}{` · ${preview.summary.students} sinh viên, ${preview.summary.lecturers} giảng viên hợp lệ`}</p>
            <div className="import-summary">
              <div><strong className="subject-text-swap" key={preview.summary.total}>{preview.summary.total}</strong><span>dòng đọc được</span></div>
              <div className="tone-create"><strong className="subject-text-swap" key={preview.summary.create}>{preview.summary.create}</strong><span>tài khoản mới</span></div>
              <div className="tone-existing"><strong className="subject-text-swap" key={preview.summary.existing}>{preview.summary.existing}</strong><span>đã có tài khoản</span></div>
              <div className="tone-skip"><strong className="subject-text-swap" key={preview.summary.skipped}>{preview.summary.skipped}</strong><span>bỏ qua (quản trị viên)</span></div>
              <div className="tone-error"><strong className="subject-text-swap" key={preview.summary.errors}>{preview.summary.errors}</strong><span>dòng lỗi</span></div>
            </div>
            {preview.summary.unknownSubjects.length > 0 && <div className="subject-reveal subject-issues" role="status">⚠ {preview.summary.unknownSubjects.length} môn không có trong danh mục: {preview.summary.unknownSubjects.join(', ')}. Các môn này sẽ bỏ qua. <a href={subjectCatalogHref()} target="_blank" rel="noreferrer">Mở trang Môn học</a></div>}
            {preview.summary.ambiguousSubjects > 0 && <p className="subject-reveal subject-issues" role="alert">⚠ {preview.summary.ambiguousSubjects} môn trùng tên, cần chọn đúng môn ở từng dòng.</p>}
            {validLecturers.length > 0 && <div className="subject-issues">{preview.summary.lecturersWithoutSubjects} giảng viên chưa có môn. <button type="button" className="link-button" disabled={busy} onClick={() => setEditingRow('bulk')}>Gán môn cho {validLecturers.length} giảng viên…</button></div>}
            {editingRow === 'bulk' && <div className="subject-edit subject-reveal" aria-busy={pendingRow === 'bulk'}><SubjectEditor key="bulk" subjects={subjects} value={[]} locked={[]} issues={[...new Map(validLecturers.flatMap(row => row.subjectIssues.filter(issue => issue.kind === 'ambiguous')).map(issue => [issue.token, issue])).values()]} busy={busy} onApply={ids => applySubjects(ids, null)} onCancel={() => setEditingRow(null)} label={`Áp dụng cho ${validLecturers.length} giảng viên`} /></div>}
            {noRole.length > 0 && <div className="role-fix" role="alert">
              <p><strong>{noRole.length} dòng chưa có vai trò.</strong> Chọn vai trò ở cột Vai trò cho từng dòng, hoặc đặt cho tất cả các dòng này:</p>
              <div className="role-fix-actions">
                <button type="button" className="button secondary small" disabled={busy} onClick={() => chooseRole(noRole.map((row) => row.rowNumber), 'STUDENT')}>Tất cả là Sinh viên</button>
                <button type="button" className="button secondary small" disabled={busy} onClick={() => chooseRole(noRole.map((row) => row.rowNumber), 'LECTURER')}>Tất cả là Giảng viên</button>
              </div>
            </div>}
            {missingEmail > 0 && <form className="email-fix" onSubmit={(e) => { e.preventDefault(); void runPreview(roleOverrides, true); }}>
              <p><strong>{missingEmail} sinh viên thiếu email.</strong> Tạo email từ mã SV theo tên miền, ví dụ <code>{(preview.rows.find(isFixable)?.studentCode ?? 'sv001').toLowerCase()}@{emailDomain.trim().replace(/^@/, '') || 'sv.truong.edu.vn'}</code></p>
              <div className="email-fix-input">
                <span aria-hidden="true">@</span>
                <input className="email-domain-field" aria-label="Tên miền email" maxLength={120} value={emailDomain} placeholder="sv.truong.edu.vn" autoFocus disabled={busy} onChange={(e) => { setEmailDomain(e.target.value); setPreviewValid(false); }} />
                <button type="submit" className="button secondary small" disabled={busy || !/^@?[^\s@]+\.[^\s@]+$/.test(emailDomain.trim())}>{busy ? <Loader2 size={15} className="spin" aria-hidden="true" /> : null}Áp dụng</button>
              </div>
            </form>}
            {preview.conflicts.length > 0 && <label className="check conflict-confirm"><input type="checkbox" checked={confirmConflicts} disabled={busy} onChange={(e) => setConfirmConflicts(e.target.checked)} />Xác nhận xếp lớp: có {preview.conflicts.length} đăng ký trùng môn trong học kỳ.</label>}
            {!previewValid && !busy && <p className="transfer-error" role="alert">Cần xem trước lại thành công trước khi nhập. <button type="button" className="link-button" onClick={() => void runPreview()}>Xem trước lại</button></p>}
            <div className="import-filter" role="group" aria-label="Lọc dòng">
              {(['ALL', 'CREATE', 'EXISTING', 'SKIP', 'ERROR', 'SUBJECT_ISSUES'] as const).map((value) => <button type="button" key={value} aria-pressed={filter === value} onClick={() => setFilter(value)}>{value === 'ALL' ? 'Tất cả' : value === 'SUBJECT_ISSUES' ? 'Có cảnh báo môn' : ACTION_LABEL[value]}</button>)}
            </div>
            <div className="import-table-wrap">
              <table className={`import-table${showSubjects ? ' has-subjects' : ''}`}>
                <thead><tr><th>Dòng</th><th>Vai trò</th><th>Mã SV</th><th>Họ và tên</th><th>Email</th>{showSubjects && <th>Môn phụ trách</th>}<th>Kết quả</th></tr></thead>
                <tbody>{rows.map((row) => <Fragment key={row.rowNumber}><tr aria-busy={pendingRow === row.rowNumber} className={row.action === 'ERROR' ? 'is-error' : row.action === 'SKIP' ? 'is-skip' : undefined}>
                  <td>{row.rowNumber}</td><td>{row.action === 'SKIP' || row.role === 'TECHNICIAN' ? ROLE_LABEL.TECHNICIAN : <select className={`role-select${row.role ? '' : ' is-empty'}`} aria-label={`Vai trò dòng ${row.rowNumber}`} aria-invalid={!row.role} disabled={busy} value={row.role ?? ''} onChange={(e) => { if (e.target.value) chooseRole([row.rowNumber], e.target.value as ImportRole); }}>
                    <option value="" disabled>Chưa chọn</option>
                    <option value="STUDENT">Sinh viên</option>
                    <option value="LECTURER">Giảng viên</option>
                  </select>}</td><td>{row.studentCode}</td><td>{row.displayName}</td><td>{row.email}</td>
                  {showSubjects && <td>{row.role === 'LECTURER' && (row.action === 'CREATE' || row.action === 'EXISTING') ? <><SubjectCell row={row} /><button type="button" className="link-button" disabled={busy} aria-label={`Sửa môn dòng ${row.rowNumber}`} onClick={() => setEditingRow(row.rowNumber)}>Sửa</button></> : '—'}</td>}
                  <td><span className={`import-pill ${row.action.toLowerCase()}`}>{ACTION_LABEL[row.action]}{row.action === 'EXISTING' && row.alreadyEnrolled ? ' · đã trong lớp' : ''}</span>{row.note && <span className="note">{row.note}</span>}{row.issues.map((issue, i) => <span key={i} className="issue">{issue.message}</span>)}</td>
                </tr>{editingRow === row.rowNumber && <tr><td colSpan={showSubjects ? 7 : 6}><div className="subject-edit subject-reveal" aria-busy={pendingRow === row.rowNumber}><SubjectEditor key={row.rowNumber} subjects={subjects} value={row.subjects.map(subject => subject.id)} locked={row.currentSubjects} issues={row.subjectIssues} busy={busy} onApply={ids => applySubjects(ids, row)} onCancel={() => setEditingRow(null)} label="Xong" /></div></td></tr>}</Fragment>)}</tbody>
              </table>
              {!rows.length && <p className="transfer-lead" style={{ padding: '0.75rem' }}>Không có dòng nào ở bộ lọc này.</p>}
            </div>
            {error && <p className="transfer-error" role="alert">{error}</p>}
            <div className="modal-actions">
              <button type="button" className="button secondary" disabled={busy} onClick={() => { setPreview(null); setRoleOverrides({}); setSubjectOverrides({}); setBulkSubjectIds([]); setEditingRow(null); }}>Chọn tệp khác</button>
              <button type="button" className="button primary" disabled={busy || editingRow !== null || preview.summary.ambiguousSubjects > 0 || !previewValid || !importable || noRole.length > 0 || (preview.conflicts.length > 0 && !confirmConflicts)} title={preview.summary.ambiguousSubjects ? `Còn ${preview.summary.ambiguousSubjects} môn cần chọn` : noRole.length ? 'Còn dòng chưa có vai trò' : undefined} onClick={() => void commit()}>{busy ? <Loader2 size={16} className="spin" aria-hidden="true" /> : null}{busy ? 'Đang xử lý…' : noRole.length ? `Còn ${noRole.length} dòng chưa có vai trò` : `Nhập ${importLabel}`}</button>
            </div>
          </>
        )}
      </div>
    </Modal>,
    document.body,
  );
}
