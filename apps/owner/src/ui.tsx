import { useLayoutEffect, useRef, type ReactNode } from 'react';

export function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (dialog && !dialog.open) dialog.showModal();
    return () => {
      dialog?.close();
      if (opener?.isConnected) opener.focus();
    };
  }, []);
  return (
    <dialog ref={ref} className={wide ? 'modal wide' : 'modal'} aria-label={title} onCancel={(e) => { e.preventDefault(); onClose(); }}>
      <header className="modal-head"><h2>{title}</h2><button type="button" className="btn ghost icon" aria-label="Đóng" onClick={onClose}>×</button></header>
      <div className="modal-body">{children}</div>
    </dialog>
  );
}

export function TotpField({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  return (
    <label>Mã xác thực 2 bước
      <input name="totp" inputMode="numeric" autoComplete="one-time-code" pattern="\d{6}" maxLength={6} required value={value} onChange={(e) => onChange(e.target.value.replace(/\D/g, ''))} />
      <span className="hint">Thao tác nhạy cảm cần mã mới từ ứng dụng xác thực.</span>
    </label>
  );
}
