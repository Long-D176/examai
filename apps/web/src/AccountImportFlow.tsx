import { useRef, useState, type DragEvent, type ComponentType, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { CheckCircle2, Download, FileUp, Loader2, Upload } from 'lucide-react';
import { downloadCsv, toCsv } from './csv';

type ImportRole = 'STUDENT' | 'LECTURER';
type Issue = { field?: string; message: string };
type Row = { rowNumber: number; studentCode: string; displayName: string; email: string; classCode: string; role: ImportRole | 'TECHNICIAN' | null; action: 'CREATE' | 'EXISTING' | 'SKIP' | 'ERROR'; issues: Issue[]; note?: string; alreadyEnrolled?: boolean };
type Preview = { fileName: string; headerFound: boolean; columns: string[]; section: { id: string; code: string; name: string } | null; summary: { total: number; create: number; existing: number; skipped: number; errors: number; missingRole: number; students: number; lecturers: number }; rows: Row[]; conflicts: unknown[] };
type CommitResult = { created: number; enrolled: number; existing: number; skipped: { rowNumber: number; issues: Issue[] }[]; credentials: { role: ImportRole; studentCode: string; displayName: string; email: string; password: string }[] };
type Section = { id: string; code?: string; name: string; term?: string };

export const ACCOUNT_IMPORT_ACCEPT = '.xlsx,.xlsm,.csv,.tsv,.docx,.pdf,.txt,.md,.json,.html,.htm';
const ACCEPT = ACCOUNT_IMPORT_ACCEPT;
const ACTION_LABEL = { CREATE: 'Tạo mới', EXISTING: 'Đã có tài khoản', SKIP: 'Bỏ qua', ERROR: 'Lỗi' } as const;
const ROLE_LABEL = { STUDENT: 'Sinh viên', LECTURER: 'Giảng viên', TECHNICIAN: 'Kỹ thuật viên / Admin' } as const;

/**
 * Nhập danh sách sinh viên và giảng viên từ Excel/CSV/Word/PDF: đọc và kiểm tra trên máy chủ (chưa ghi gì), Admin xem
 * từng dòng, rồi xác nhận. Vai trò lấy từ cột "Vai trò"; ô trống để "Chưa có vai trò" và Admin chọn từng dòng (hoặc
 * đặt cho tất cả) ở bước xem trước — máy chủ kiểm lại ngay. Dòng Quản trị viên bị bỏ qua.
 * Mật khẩu ban đầu của tài khoản mới chỉ hiện một lần ở bước cuối để tải về.
 */
export interface AccountImportTransport {
  preview: (body: FormData) => Promise<Preview>;
  commit: (body: { rows: Pick<Row, 'rowNumber' | 'studentCode' | 'displayName' | 'email' | 'classCode' | 'role'>[]; sectionId?: string; confirmConflicts?: boolean }) => Promise<CommitResult>;
  template: (format: 'xlsx' | 'csv') => Promise<unknown>;
}
export function AccountImportFlow({ sections, onClose, onImported, transport, Modal, Field }: {
  sections: Section[]; onClose: () => void; onImported: () => void; transport: AccountImportTransport;
  Modal: ComponentType<{ title: string; onClose: () => void; children: ReactNode }>;
  Field: ComponentType<{ label: string; children: ReactNode }>;
}) {
  const [file, setFile] = useState<File | null>(null);
  /** Vai trò Admin chọn tay ở bước xem trước, theo số dòng trong tệp; gửi kèm mỗi lần xem trước lại. */
  const [roleOverrides, setRoleOverrides] = useState<Record<number, ImportRole>>({});
  const [sectionId, setSectionId] = useState('');
  const [emailDomain, setEmailDomain] = useState('');
  const [preview, setPreview] = useState<Preview | null>(null);
  const [result, setResult] = useState<CommitResult | null>(null);
  const [filter, setFilter] = useState<'ALL' | Row['action']>('ALL');
  const [busy, setBusy] = useState(false);
  const [previewValid, setPreviewValid] = useState(false);
  const [confirmConflicts, setConfirmConflicts] = useState(false);
  const [error, setError] = useState('');
  const [over, setOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  function pick(next: File | undefined | null) {
    if (!next) return;
    setFile(next);
    setRoleOverrides({});
    setPreview(null);
    setError('');
  }
  function drop(event: DragEvent) {
    event.preventDefault();
    setOver(false);
    pick(event.dataTransfer.files?.[0]);
  }
  async function runPreview(overrides = roleOverrides, keepFilter = false) {
    if (!file || busy) return;
    setPreviewValid(false);
    setConfirmConflicts(false);
    setBusy(true);
    setError('');
    try {
      const form = new FormData();
      form.append('file', file);
      if (Object.keys(overrides).length) form.append('roleOverrides', JSON.stringify(overrides));
      if (sectionId) form.append('sectionId', sectionId);
      if (emailDomain.trim()) form.append('emailDomain', emailDomain.trim());
      const data = await transport.preview(form);
      setPreview(data);
      setPreviewValid(true);
      if (!keepFilter) setFilter(data.summary.errors ? 'ERROR' : 'ALL');
    } catch (cause) { setError((cause as Error).message); }
    finally { setBusy(false); }
  }
  async function commit() {
    if (!preview || !previewValid || busy) return;
    setBusy(true);
    setError('');
    try {
      const rows = preview.rows.filter((row) => row.action === 'CREATE' || row.action === 'EXISTING').map(({ rowNumber, studentCode, displayName, email, classCode, role }) => ({ rowNumber, studentCode, displayName, email, classCode, role }));
      const data = await transport.commit({ rows, ...(preview.section ? { sectionId: preview.section.id } : {}), ...(confirmConflicts ? { confirmConflicts: true } : {}) });
      setResult(data);
      onImported();
    } catch (cause) { setError((cause as Error).message); }
    finally { setBusy(false); }
  }
  function chooseRole(rowNumbers: number[], role: ImportRole) {
    const next = { ...roleOverrides };
    for (const rowNumber of rowNumbers) next[rowNumber] = role;
    setRoleOverrides(next);
    void runPreview(next, true);
  }
  function downloadCredentials() {
    if (!result) return;
    downloadCsv(`mat-khau-ban-dau-${new Date().toISOString().slice(0, 10)}.csv`, toCsv(['Vai trò', 'Mã SV', 'Họ và tên', 'Email', 'Mật khẩu ban đầu'], result.credentials.map((c) => [ROLE_LABEL[c.role], c.studentCode, c.displayName, c.email, c.password])));
  }
  const rows = preview?.rows.filter((row) => filter === 'ALL' || row.action === filter) ?? [];
  const importable = preview ? preview.summary.create + preview.summary.existing : 0;
  // Sinh viên chỉ thiếu email (có mã SV) sửa được ngay tại đây bằng tên miền: xem trước lại cùng tệp.
  const isFixable = (row: Row) => row.role === 'STUDENT' && Boolean(row.studentCode) && row.issues.some((issue) => issue.field === 'email' && issue.message.startsWith('Thiếu email'));
  const missingEmail = preview?.rows.filter(isFixable).length ?? 0;
  const importLabel = !preview ? '' : preview.summary.lecturers && preview.summary.students ? `${importable} tài khoản` : preview.summary.lecturers ? `${importable} giảng viên` : `${importable} sinh viên`;
  const skippedAdmins = (preview?.summary.skipped ?? 0) + (preview?.summary.errors ?? 0);
  const noRole = preview?.rows.filter((row) => row.role === null) ?? [];

  return createPortal(
    <Modal title="Nhập danh sách tài khoản" onClose={() => { if (!busy) onClose(); }}>
      <div className="import-dialog">
        {result ? (
          <div className="import-done" role="status">
            <CheckCircle2 size={36} className="import-done-icon" aria-hidden="true" />
            <p><strong>Đã tạo {result.created} tài khoản</strong>{result.existing ? `, ${result.existing} tài khoản đã có` : ''}{preview?.section ? `, xếp ${result.enrolled} sinh viên vào lớp ${preview.section.code}` : ''}{skippedAdmins ? `. Bỏ qua ${skippedAdmins} dòng.` : '.'}</p>
            {result.credentials.length > 0 && <>
              <p className="transfer-error">Mật khẩu ban đầu chỉ hiển thị lần này và không lưu ở đâu khác. Hãy tải tệp và gửi riêng cho từng người.</p>
              <button type="button" className="button primary" onClick={downloadCredentials}><Download size={16} aria-hidden="true" /> Tải tệp mật khẩu ({result.credentials.length})</button>
            </>}
            <div className="modal-actions"><button type="button" className="button secondary" onClick={onClose}>Đóng</button></div>
          </div>
        ) : !preview ? (
          <>
            <label className={`dropzone${over ? ' is-over' : ''}`} onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={drop}>
              <input ref={input} type="file" aria-label="Tệp danh sách" accept={ACCEPT} disabled={busy} onChange={(e) => pick(e.target.files?.[0])} />
              {file ? <FileUp size={28} aria-hidden="true" /> : <Upload size={28} aria-hidden="true" />}
              <strong>{file ? file.name : 'Kéo thả hoặc chọn tệp danh sách'}</strong>
              <small>{file ? `${(file.size / 1024).toFixed(0)} KB · bấm để chọn tệp khác` : 'Excel (.xlsx/.xlsm), CSV/TSV, Word, PDF, TXT/MD, JSON, HTML · tối đa 2.000 dòng'}</small>
            </label>
            <div className="import-options">
              <Field label="Xếp sinh viên vào lớp học phần (tùy chọn)">
                <select value={sectionId} onChange={(e) => setSectionId(e.target.value)}>
                  <option value="">Chỉ tạo tài khoản</option>
                  {sections.map((section) => <option key={section.id} value={section.id}>{section.code ? `${section.code} · ` : ''}{section.name}</option>)}
                </select>
              </Field>
              <Field label="Tên miền email khi tệp thiếu email">
                <input value={emailDomain} placeholder="vd: sv.truong.edu.vn" onChange={(e) => setEmailDomain(e.target.value)} />
              </Field>
            </div>
            <p className="transfer-lead">Cần cột <strong>Họ và tên</strong>, <strong>Email</strong>; sinh viên cần thêm <strong>Mã SV</strong>. Cột <strong>Vai trò</strong> (Sinh viên / Giảng viên) không bắt buộc: dòng không có vai trò sẽ chọn ở bước xem trước. <strong>Lớp HC</strong> không bắt buộc. Dòng Kỹ thuật viên / Admin luôn bị bỏ qua. Nhập lại tệp xuất từ "Xuất danh sách" cũng được. Tải tệp mẫu: <button type="button" className="link-button" onClick={() => void transport.template('xlsx').catch((e) => setError((e as Error).message))}>Excel</button> · <button type="button" className="link-button" onClick={() => void transport.template('csv').catch((e) => setError((e as Error).message))}>CSV</button></p>
            {error && <p className="transfer-error" role="alert">{error}</p>}
            <div className="modal-actions">
              <button type="button" className="button secondary" onClick={onClose} disabled={busy}>Hủy</button>
              <button type="button" className="button primary" disabled={!file || busy} onClick={() => void runPreview()}>{busy ? <Loader2 size={16} className="spin" aria-hidden="true" /> : null}{busy ? 'Đang đọc tệp…' : 'Xem trước'}</button>
            </div>
          </>
        ) : (
          <>
            <p className="transfer-lead">{preview.fileName}{preview.headerFound ? '' : ' · không thấy dòng tiêu đề, đã đoán cột theo nội dung — hãy kiểm tra kỹ'}{preview.section ? ` · sinh viên sẽ được xếp vào lớp ${preview.section.code}` : ''}{` · ${preview.summary.students} sinh viên, ${preview.summary.lecturers} giảng viên hợp lệ`}</p>
            <div className="import-summary">
              <div><strong>{preview.summary.total}</strong><span>dòng đọc được</span></div>
              <div className="tone-create"><strong>{preview.summary.create}</strong><span>tài khoản mới</span></div>
              <div className="tone-existing"><strong>{preview.summary.existing}</strong><span>đã có tài khoản</span></div>
              <div className="tone-skip"><strong>{preview.summary.skipped}</strong><span>bỏ qua (quản trị viên)</span></div>
              <div className="tone-error"><strong>{preview.summary.errors}</strong><span>dòng lỗi</span></div>
            </div>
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
                <input className="email-domain-field" aria-label="Tên miền email" value={emailDomain} placeholder="sv.truong.edu.vn" autoFocus disabled={busy} onChange={(e) => { setEmailDomain(e.target.value); setPreviewValid(false); }} />
                <button type="submit" className="button primary small" disabled={busy || !/^@?[^\s@]+\.[^\s@]+$/.test(emailDomain.trim())}>{busy ? <Loader2 size={15} className="spin" aria-hidden="true" /> : null}Áp dụng</button>
              </div>
            </form>}
            {preview.conflicts.length > 0 && <label className="check conflict-confirm"><input type="checkbox" checked={confirmConflicts} disabled={busy} onChange={(e) => setConfirmConflicts(e.target.checked)} />Xác nhận xếp lớp: có {preview.conflicts.length} đăng ký trùng môn trong học kỳ.</label>}
            {!previewValid && !busy && <p className="transfer-error" role="alert">Cần xem trước lại thành công trước khi nhập. <button type="button" className="link-button" onClick={() => void runPreview()}>Xem trước lại</button></p>}
            <div className="import-filter" role="group" aria-label="Lọc dòng">
              {(['ALL', 'CREATE', 'EXISTING', 'SKIP', 'ERROR'] as const).map((value) => <button type="button" key={value} aria-pressed={filter === value} onClick={() => setFilter(value)}>{value === 'ALL' ? 'Tất cả' : ACTION_LABEL[value]}</button>)}
            </div>
            <div className="import-table-wrap">
              <table className="import-table">
                <thead><tr><th>Dòng</th><th>Vai trò</th><th>Mã SV</th><th>Họ và tên</th><th>Email</th><th>Lớp HC</th><th>Kết quả</th></tr></thead>
                <tbody>{rows.map((row) => <tr key={row.rowNumber} className={row.action === 'ERROR' ? 'is-error' : row.action === 'SKIP' ? 'is-skip' : undefined}>
                  <td>{row.rowNumber}</td><td>{row.action === 'SKIP' || row.role === 'TECHNICIAN' ? ROLE_LABEL.TECHNICIAN : <select className={`role-select${row.role ? '' : ' is-empty'}`} aria-label={`Vai trò dòng ${row.rowNumber}`} aria-invalid={!row.role} disabled={busy} value={row.role ?? ''} onChange={(e) => { if (e.target.value) chooseRole([row.rowNumber], e.target.value as ImportRole); }}>
                    <option value="" disabled>Chưa chọn</option>
                    <option value="STUDENT">Sinh viên</option>
                    <option value="LECTURER">Giảng viên</option>
                  </select>}</td><td>{row.studentCode}</td><td>{row.displayName}</td><td>{row.email}</td><td>{row.classCode}</td>
                  <td><span className={`import-pill ${row.action.toLowerCase()}`}>{ACTION_LABEL[row.action]}{row.action === 'EXISTING' && row.alreadyEnrolled ? ' · đã trong lớp' : ''}</span>{row.note && <span className="note">{row.note}</span>}{row.issues.map((issue, i) => <span key={i} className="issue">{issue.message}</span>)}</td>
                </tr>)}</tbody>
              </table>
              {!rows.length && <p className="transfer-lead" style={{ padding: '0.75rem' }}>Không có dòng nào ở bộ lọc này.</p>}
            </div>
            {error && <p className="transfer-error" role="alert">{error}</p>}
            <div className="modal-actions">
              <button type="button" className="button secondary" disabled={busy} onClick={() => { setPreview(null); setRoleOverrides({}); }}>Chọn tệp khác</button>
              <button type="button" className="button primary" disabled={busy || !previewValid || !importable || noRole.length > 0 || (preview.conflicts.length > 0 && !confirmConflicts)} title={noRole.length ? 'Còn dòng chưa có vai trò' : undefined} onClick={() => void commit()}>{busy ? <Loader2 size={16} className="spin" aria-hidden="true" /> : null}{busy ? 'Đang xử lý…' : noRole.length ? `Còn ${noRole.length} dòng chưa có vai trò` : `Nhập ${importLabel}`}</button>
            </div>
          </>
        )}
      </div>
    </Modal>,
    document.body,
  );
}
