import { useEffect, useState } from 'react';
import type { AiJob } from '../../types';
import { aiProgressText } from './ai-status';

/** Quá mức này thì nói thẳng là đang lâu hơn bình thường (đo 2026-11-29: 5 câu mất khoảng 50 s). */
export const SLOW_AFTER_SECONDS = 90;
/** Quá hạn tổng của một lượt sinh: cho phép đóng để tạo lượt khác thay vì khoá trang mãi. */
export const STUCK_AFTER_SECONDS = 600;

export function elapsedSeconds(createdAt: string | undefined, now: number): number {
  const started = createdAt ? Date.parse(createdAt) : Number.NaN;
  return Number.isFinite(started) ? Math.max(0, Math.floor((now - started) / 1000)) : 0;
}

export function useElapsed(createdAt: string | undefined, active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [active, createdAt]);
  return elapsedSeconds(createdAt, now);
}

const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;

/** Hoạt ảnh chờ AI: tiến độ lấy từ số liệu thật của tác vụ, không chạy phần trăm giả. */
export function AiLoading({ job, elapsed }: { job: AiJob; elapsed: number }) {
  const total = job.stats?.progress?.total ?? job.stats?.requested ?? job.requestedCount ?? 0;
  const done = Math.min(total, job.stats?.progress?.done ?? job.candidates.length);
  const stage = job.status !== 'RUNNING'
    ? 'Đang chờ đến lượt…'
    : done > 0 ? `${aiProgressText(job) || `Đã xong ${done}/${total} câu`}, đang soạn tiếp…` : 'Đang đọc tài liệu và soạn câu đầu tiên…';
  return (
    <div className="ai-loading">
      <div role="status">
        <h3>Đang tạo câu hỏi</h3>
        <p>{stage}</p>
      </div>
      <div className="ai-scene" aria-hidden="true">
        <div className="ai-doc"><i /><i /><i /><i /><i /><i /><span /></div>
        <div className="ai-flow"><b /><b /><b /></div>
        <div className="ai-card">
          <em />
          {[0, 1, 2, 3].map((i) => <div className={`ai-opt${i === 1 ? ' is-right' : ''}`} key={i}><s /><u /></div>)}
        </div>
      </div>
      {total > 0 && (
        <div className="ai-bar" role="progressbar" aria-label="Tiến độ sinh câu" aria-valuemin={0} aria-valuemax={total} aria-valuenow={done}>
          {Array.from({ length: total }, (_, i) => <span key={i} className={i < done ? 'is-done' : i === done ? 'is-now' : undefined} />)}
        </div>
      )}
      <div className="ai-loading-meta">
        <span>{total > 0 ? `${done}/${total} câu` : ''}</span>
        <span>Đã chạy {clock(elapsed)}</span>
      </div>
      <p className="ai-loading-note">{elapsed >= SLOW_AFTER_SECONDS ? 'Đang lâu hơn bình thường. ' : ''}Bạn có thể sang mục khác, tác vụ vẫn chạy và sẽ có thông báo khi xong.</p>
    </div>
  );
}

export function AiCandidateSkeleton() {
  return <div className="candidate-card ai-skeleton-card" aria-hidden="true"><div /><div /><div /></div>;
}
