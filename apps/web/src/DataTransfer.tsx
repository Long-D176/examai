import { useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Download, FileSpreadsheet, FileText, FileType2, ListChecks, Loader2, Table2 } from 'lucide-react';
import { apiDownload } from './api';
import { Modal } from './ui';

export type ExportFormat = 'pdf' | 'docx' | 'xlsx' | 'csv' | 'aiken';

const FORMAT_INFO: Record<ExportFormat, { label: string; hint: string; icon: typeof FileText }> = {
  pdf: { label: 'PDF', hint: 'In ấn, gửi đi', icon: FileText },
  docx: { label: 'Word', hint: 'Chỉnh sửa tiếp', icon: FileType2 },
  xlsx: { label: 'Excel', hint: 'Lọc, tính toán', icon: FileSpreadsheet },
  csv: { label: 'CSV', hint: 'Nhập hệ thống khác', icon: Table2 },
  aiken: { label: 'Aiken', hint: 'Nạp vào Moodle/LMS', icon: ListChecks },
};

/**
 * Hộp thoại xuất dữ liệu dùng chung: chọn định dạng (thẻ radio), tùy chọn thêm, rồi tải về.
 * `buildPath` nhận định dạng và trả đường dẫn API (đã gồm query khác).
 */
export function ExportDialog({ title, description, formats, buildPath, fallbackName, extra, onClose, onDone }: {
  title: string;
  description?: ReactNode;
  formats: ExportFormat[];
  buildPath: (format: ExportFormat) => string;
  fallbackName: string;
  extra?: (format: ExportFormat) => ReactNode;
  onClose: () => void;
  onDone?: (fileName: string) => void;
}) {
  const [format, setFormat] = useState<ExportFormat>(formats[0]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function download() {
    setBusy(true);
    setError('');
    try {
      const name = await apiDownload(buildPath(format), `${fallbackName}.${format === 'aiken' ? 'txt' : format}`);
      onDone?.(name);
      onClose();
    } catch (cause) {
      setError((cause as Error).message);
    } finally { setBusy(false); }
  }
  // Portal: nút xuất có thể nằm trong khối có transform/animation, làm modal fixed bị chìm dưới nội dung trang.
  return createPortal(
    <Modal title={title} onClose={onClose}>
      <div className="transfer-dialog">
        {description && <p className="transfer-lead">{description}</p>}
        <div className="format-grid" role="radiogroup" aria-label="Định dạng tệp">
          {formats.map((value) => {
            const info = FORMAT_INFO[value];
            const Icon = info.icon;
            return (
              <label key={value} className={`format-card${format === value ? ' is-selected' : ''}`} data-format={value}>
                <input type="radio" name="export-format" value={value} checked={format === value} onChange={() => setFormat(value)} />
                <Icon size={20} aria-hidden="true" />
                <strong>{info.label}</strong>
                <small>{info.hint}</small>
              </label>
            );
          })}
        </div>
        {extra?.(format)}
        {error && <p className="transfer-error" role="alert">{error}</p>}
        <div className="modal-actions">
          <button type="button" className="button secondary" onClick={onClose} disabled={busy}>Hủy</button>
          <button type="button" className="button primary" onClick={() => void download()} disabled={busy}>
            {busy ? <Loader2 size={16} className="spin" aria-hidden="true" /> : <Download size={16} aria-hidden="true" />}
            {busy ? 'Đang tạo tệp…' : `Tải ${FORMAT_INFO[format].label}`}
          </button>
        </div>
      </div>
    </Modal>,
    document.body,
  );
}

/** Nút mở hộp thoại xuất đề thi (kèm tùy chọn đáp án). */
export function ExamExportButton({ examId, examTitle, className = 'button secondary', label = 'Xuất đề' }: { examId: string; examTitle: string; className?: string; label?: string }) {
  const [open, setOpen] = useState(false);
  const [answers, setAnswers] = useState(false);
  return (
    <>
      <button type="button" className={className} onClick={() => setOpen(true)}><Download size={16} aria-hidden="true" /> {label}</button>
      {open && (
        <ExportDialog
          title="Xuất đề thi"
          description={<>Tệp gồm đúng các câu, thứ tự và điểm từng câu của đề hiện tại. Mỗi lần xuất được ghi vào nhật ký.</>}
          formats={['pdf', 'docx', 'xlsx', 'csv', 'aiken']}
          fallbackName={examTitle}
          buildPath={(format) => `/exams/${examId}/export?format=${format}&answers=${answers || format === 'aiken'}`}
          extra={(format) => (
            <label className={`transfer-toggle${format === 'aiken' ? ' is-locked' : ''}`}>
              <input type="checkbox" checked={answers || format === 'aiken'} disabled={format === 'aiken'} onChange={(event) => setAnswers(event.target.checked)} />
              <span><strong>Kèm đáp án và lời giải</strong><small>{format === 'aiken' ? 'Định dạng Aiken luôn có dòng ANSWER.' : format === 'pdf' || format === 'docx' ? 'Đáp án nằm ở trang riêng cuối tệp, dễ tách khi in.' : 'Thêm cột Đáp án và Lời giải.'}</small></span>
            </label>
          )}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}

/** Nút xuất một danh sách dạng bảng (PDF/Word/Excel/CSV). */
export function TableExportButton({ title, path, fallbackName, label = 'Xuất danh sách', className = 'button secondary' }: { title: string; path: (format: ExportFormat) => string; fallbackName: string; label?: string; className?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className={className} onClick={() => setOpen(true)}><Download size={16} aria-hidden="true" /> {label}</button>
      {open && <ExportDialog title={title} description="Xuất theo đúng bộ lọc đang xem, không phân trang." formats={['xlsx', 'pdf', 'docx', 'csv']} fallbackName={fallbackName} buildPath={path} onClose={() => setOpen(false)} />}
    </>
  );
}
