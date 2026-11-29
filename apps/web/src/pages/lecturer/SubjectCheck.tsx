import { useEffect, useRef, useState } from 'react';
import { Check } from 'lucide-react';
import { api } from '../../api';

/**
 * Đưa khối cảnh báo ra khỏi phía sau thanh nút sinh câu (thanh dính đáy cột). Không dùng riêng scrollIntoView: khi khối
 * còn nằm trong cột nhưng bị thanh đè, một số bản Chromium coi là đã thấy và không cuộn (CI 2026-11-29).
 */
function reveal(element: HTMLElement) {
  const panel = element.closest<HTMLElement>('.panel');
  const bar = panel?.querySelector<HTMLElement>('.ai-submit-bar');
  // Màn hẹp: cột không cuộn riêng, cuộn cả trang.
  if (!panel || !bar || getComputedStyle(panel).overflowY !== 'auto') return element.scrollIntoView({ block: 'nearest' });
  const box = element.getBoundingClientRect();
  const covered = box.bottom + 8 - bar.getBoundingClientRect().top;
  // Không cuộn quá mức làm mất dòng tiêu đề của cảnh báo.
  if (covered > 0) panel.scrollTop += Math.min(covered, box.top - panel.getBoundingClientRect().top - 8);
}

type Result = { status: 'MATCH' | 'MISMATCH' | 'UNKNOWN'; suggested: { id: string; name: string } | null; reason: string; isMock: boolean };
export function SubjectCheck({ documentId, subjectId, disabled, onSwitch }: {
  documentId: string; subjectId: string; disabled: boolean; onSwitch: (id: string) => void;
}) {
  const cache = useRef(new Map<string, Result>());
  const dismissed = useRef(new Set<string>());
  const [state, setState] = useState<{ key: string; result?: Result; loading?: boolean }>();
  const key = JSON.stringify([documentId, subjectId]);
  const enabled = Boolean(documentId && subjectId && !disabled);
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    const saved = cache.current.get(key);
    if (saved) { setState({ key, result: saved }); return; }
    setState({ key, loading: true });
    api<Result>('/ai/subject-check', { method: 'POST', body: JSON.stringify({ documentId, subjectId }) })
      .then(result => {
        if (result.status === 'MATCH' || result.status === 'MISMATCH') cache.current.set(key, result);
        if (active) setState({ key, result });
      })
      .catch(() => { if (active) setState({ key }); });
    return () => { active = false; };
  }, [documentId, subjectId, key, enabled]);
  const current = enabled && state?.key === key ? state : undefined;
  const result = current?.result;
  const show = result?.status === 'MISMATCH' && !dismissed.current.has(key);
  const warning = useRef<HTMLDivElement>(null);
  // Cột cấu hình thấp hơn nội dung: không cuộn tới thì hai nút chọn nằm khuất sau thanh nút sinh câu.
  useEffect(() => {
    const element = warning.current;
    if (!show || !element) return;
    const update = () => reveal(element);
    update();
    // Ngay sau đó cột còn đổi chiều cao (useFitPanel, phông chữ, dải thông báo) nên cuộn lại trong giây đầu;
    // sau đó để yên cho người dùng tự cuộn.
    const observer = new ResizeObserver(update);
    for (const target of [element, element.closest('form'), element.closest('.panel')]) if (target) observer.observe(target);
    const timer = window.setTimeout(() => observer.disconnect(), 1000);
    return () => { window.clearTimeout(timer); observer.disconnect(); };
  }, [show, key]);
  return <div className="subject-check" role="status" aria-live="polite">
    {current?.loading && <p className="subject-check-note">Đang đối chiếu tài liệu với môn đã chọn…</p>}
    {result?.status === 'MATCH' && <p className="subject-check-note"><Check size={15} aria-hidden="true" /> Tài liệu phù hợp với môn đã chọn.{result.isMock && ' (demo)'}</p>}
    {show && <div className="subject-check-warning" ref={warning}>
      <strong>Tài liệu có vẻ không thuộc môn này{result.isMock && ' (demo)'}</strong>
      {result.reason && <p>{result.reason}</p>}
      {!result.suggested && <p>Không có môn nào bạn phụ trách khớp hơn. Hãy kiểm tra lại tài liệu.</p>}
      <div className="subject-check-actions">
        {result.suggested && <button type="button" className="button primary" onClick={() => onSwitch(result.suggested!.id)}>Chuyển sang {result.suggested.name}</button>}
        <button type="button" className="button secondary" onClick={() => { dismissed.current.add(key); setState({ key, result }); }}>{result.suggested ? 'Giữ môn đã chọn' : 'Vẫn dùng môn này'}</button>
      </div>
    </div>}
  </div>;
}
