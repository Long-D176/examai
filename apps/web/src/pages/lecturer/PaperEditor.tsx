import { ArrowDown, ArrowUp, Pin, PinOff, RotateCcw, Save, Shuffle, Trash2 } from 'lucide-react';
import { difficultyLabel } from '../../format';
import { RichContent } from '../../rich-text';
import type { Question } from '../../types';

export type PaperItem = { question: Question; weight: number; pinned: boolean };

const fmt = (value: number) => Number(value.toFixed(2)).toLocaleString('vi-VN');

/**
 * Đề đang soạn: chỉnh trọng số từng câu (thấy ngay điểm thang 10), ghim câu muốn giữ khi chọn tự động lại,
 * đổi một câu lấy câu khác cùng độ khó, bỏ câu, đổi thứ tự. Thay đổi chỉ lưu khi bấm "Lưu đề".
 */
export function PaperEditor({ items, dirty, busy, onChange, onSave, onReset, onReplace }: {
  items: PaperItem[];
  dirty: boolean;
  busy: boolean;
  onChange: (next: PaperItem[]) => void;
  onSave: () => void;
  onReset: () => void;
  onReplace: (questionId: string) => void;
}) {
  const total = items.reduce((sum, item) => sum + (Number(item.weight) || 0), 0);
  const pinnedCount = items.filter((item) => item.pinned).length;
  const counts = ['EASY', 'MEDIUM', 'HARD'].map((d) => `${difficultyLabel(d)} ${items.filter((item) => item.question.difficulty === d).length}`).join(' · ');
  const update = (index: number, patch: Partial<PaperItem>) => onChange(items.map((item, i) => (i === index ? { ...item, ...patch } : item)));
  const move = (index: number, delta: number) => {
    const next = [...items];
    const [moved] = next.splice(index, 1);
    next.splice(index + delta, 0, moved);
    onChange(next);
  };
  const invalid = items.some((item) => !(Number(item.weight) > 0));
  return (
    <section className="paper-editor" aria-label="Đề thi đang soạn">
      <header className="paper-editor-head">
        <div>
          <h3>Đề thi hiện tại <span>{items.length} câu</span></h3>
          <p>{counts} · Tổng trọng số {fmt(total)}{pinnedCount ? ` · ${pinnedCount} câu ghim` : ''}</p>
        </div>
        <div className="paper-editor-tools">
          <button type="button" className="button secondary small" disabled={busy || !items.length} onClick={() => onChange(items.map((item) => ({ ...item, weight: 1 })))} title="Mọi câu cùng trọng số 1 (điểm chia đều)">Chia đều điểm</button>
          {dirty && <button type="button" className="button secondary small" disabled={busy} onClick={onReset}><RotateCcw size={15} aria-hidden="true" /> Hoàn tác</button>}
          <button type="button" className="button primary small" disabled={busy || !dirty || invalid || !items.length} onClick={onSave}><Save size={15} aria-hidden="true" /> Lưu đề</button>
        </div>
      </header>
      {dirty && <p className="paper-editor-dirty" role="status">Có thay đổi chưa lưu. Lưu đề trước khi đổi câu hoặc chọn tự động lại.</p>}
      <ol className="paper-list">
        {items.map((item, index) => {
          const points = total > 0 ? (Number(item.weight) / total) * 10 : 0;
          return (
            <li key={item.question.id} className={`paper-row${item.pinned ? ' is-pinned' : ''}`} style={{ ['--i' as string]: Math.min(index, 12) }}>
              <span className="paper-index" aria-hidden="true">{index + 1}</span>
              <div className="paper-body">
                <div className="paper-stem"><RichContent html={item.question.contentHtml} text={item.question.content} /></div>
                <div className="paper-meta">
                  <span className={`paper-chip d-${item.question.difficulty.toLowerCase()}`}>{difficultyLabel(item.question.difficulty)}</span>
                  {item.pinned && <span className="paper-chip pinned"><Pin size={12} aria-hidden="true" /> Ghim</span>}
                  {!!item.question.options?.length && <span className="paper-answer">Đáp án: {String.fromCharCode(65 + Math.max(0, item.question.options.findIndex((o) => o.isCorrect)))}</span>}
                </div>
              </div>
              <label className="paper-weight">
                <span>Trọng số</span>
                <input type="number" min="0.1" max="1000" step="0.1" inputMode="decimal" value={item.weight} aria-invalid={!(Number(item.weight) > 0)} aria-label={`Trọng số câu ${index + 1}`} onChange={(event) => update(index, { weight: event.target.value === '' ? 0 : Number(event.target.value) })} />
                <small>{fmt(points)} điểm</small>
              </label>
              <div className="paper-actions">
                <button type="button" className={`icon-button${item.pinned ? ' is-active' : ''}`} aria-pressed={item.pinned} aria-label={item.pinned ? `Bỏ ghim câu ${index + 1}` : `Ghim câu ${index + 1}`} title={item.pinned ? 'Bỏ ghim: lần chọn tự động sau có thể thay câu này' : 'Ghim: giữ câu này khi chọn tự động lại'} disabled={busy} onClick={() => update(index, { pinned: !item.pinned })}>{item.pinned ? <PinOff size={16} /> : <Pin size={16} />}</button>
                <button type="button" className="icon-button" aria-label={`Đổi câu ${index + 1}`} title={dirty ? 'Lưu đề trước khi đổi câu' : 'Đổi lấy câu khác cùng độ khó'} disabled={busy || dirty || item.pinned} onClick={() => onReplace(item.question.id)}><Shuffle size={16} /></button>
                <button type="button" className="icon-button" aria-label={`Đưa câu ${index + 1} lên`} disabled={busy || index === 0} onClick={() => move(index, -1)}><ArrowUp size={16} /></button>
                <button type="button" className="icon-button" aria-label={`Đưa câu ${index + 1} xuống`} disabled={busy || index === items.length - 1} onClick={() => move(index, 1)}><ArrowDown size={16} /></button>
                <button type="button" className="icon-button danger" aria-label={`Bỏ câu ${index + 1} khỏi đề`} disabled={busy} onClick={() => onChange(items.filter((_, i) => i !== index))}><Trash2 size={16} /></button>
              </div>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
