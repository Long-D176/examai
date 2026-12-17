import { Files } from 'lucide-react';
import { useEffect, useState } from 'react';
import { api } from './api';
import { Badge } from './ui';
import { similarityLabel } from './similarity-label';
export { similarityLabel } from './similarity-label';

export type SimilarResult = { method: 'lexical' | 'embedding'; items: { questionId: string; score: number; level: string; content: string; correctOption: string; status: string; difficulty: string }[] };
export function SimilarQuestions({ endpoint, showIcon }: { endpoint: string; showIcon?: boolean }) {
  const [open, setOpen] = useState(false);
  const [result, setResult] = useState<SimilarResult | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!open) return;
    let active = true;
    setResult(null); setError('');
    api<SimilarResult>(endpoint).then(data => { if (active) setResult(data); }).catch(e => { if (active) setError(e.message); });
    return () => { active = false; };
  }, [endpoint, open]);
  return <section className="question-similar" aria-label="Câu tương tự">
    <button type="button" className="button secondary small" aria-expanded={open} onClick={() => setOpen(value => !value)}>{showIcon && <Files size={16} aria-hidden="true" />}{open ? 'Ẩn câu tương tự' : 'Xem câu tương tự'}</button>
    {open && <div className="question-similar-results">
      {error ? <p role="alert">Không tải được câu tương tự: {error}. Đóng rồi mở lại để thử lại.</p> : !result ? <p role="status">Đang tải câu tương tự…</p> : !result.items.length ? <p>Chưa tìm thấy câu tương tự trong phạm vi bạn được xem.</p> : <>
        <p className="muted">Gợi ý để đối chiếu, không tự loại hay duyệt câu hỏi.</p>
        {result.items.map(item => <article key={item.questionId}>
          <strong>{similarityLabel(item)}</strong> <Badge value={item.status} />
          <p>{item.content}</p><p><b>Đáp án đúng:</b> {item.correctOption}</p>
        </article>)}
      </>}
    </div>}
  </section>;
}
