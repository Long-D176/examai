import { useEffect, useRef, useState } from 'react';
import { TimerOff } from 'lucide-react';
import { formatTime } from '../../format';
import '../../exam-freeze.css';

export function FreezeNotice({ frozen, seconds, toast }: { frozen: boolean; seconds: number; toast: { id: number; text: string } | null }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const [toastOpen, setToastOpen] = useState(false);
  useEffect(() => {
    const node = dialog.current;
    if (!frozen || !node) return;
    if (!node.open) node.showModal();
    heading.current?.focus();
    const frame = requestAnimationFrame(() => node.classList.add('is-open'));
    return () => cancelAnimationFrame(frame);
  }, [frozen]);
  useEffect(() => {
    if (!toast) return;
    setToastOpen(true);
    const timer = window.setTimeout(() => setToastOpen(false), 8000);
    return () => clearTimeout(timer);
  }, [toast]);
  return <>
    {frozen && <dialog ref={dialog} className="freeze-dialog" role="alertdialog" aria-labelledby="freeze-title" aria-describedby="freeze-description" onCancel={event => event.preventDefault()}>
      <TimerOff size={32} aria-hidden="true" />
      <h2 ref={heading} tabIndex={-1} id="freeze-title">Kỳ thi đang tạm dừng</h2>
      <p id="freeze-description" aria-live="assertive">Đồng hồ đã dừng ở {formatTime(seconds)}. Câu trả lời đã lưu được giữ nguyên. Bài làm sẽ tiếp tục khi giám thị mở lại; bạn không mất thời gian.</p>
    </dialog>}
    <div className={`freeze-toast${toastOpen ? ' is-open' : ''}`} role="status" aria-live="polite">{toastOpen && toast ? toast.text : ''}</div>
  </>;
}
