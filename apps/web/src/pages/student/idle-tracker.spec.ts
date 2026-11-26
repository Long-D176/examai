import { describe, expect, it } from 'vitest';
import { IdleTracker, READING_GRACE_MS } from './idle-tracker';

const S = 1000;
function run(tracker: IdleTracker, from: number, to: number) {
  const events = [];
  for (let t = from; t <= to; t += S) events.push(...tracker.tick(t));
  return events;
}

describe('IdleTracker', () => {
  it('reports INPUT_IDLE with its duration when input resumes after the threshold', () => {
    const tracker = new IdleTracker({ thresholdSec: 45, nudgeAfterSec: null }, 0);
    tracker.setQuestion('q1', 10, 0);
    run(tracker, 0, 70 * S);
    const events = tracker.input('mouse', 70 * S);
    // Đứng yên tính từ hết thời gian đọc đề (10 giây đầu không tính).
    expect(events).toEqual([{ type: 'INPUT_IDLE', idleMs: 70 * S - READING_GRACE_MS, questionId: 'q1' }]);
  });

  it('stays silent below the threshold and during the reading grace period', () => {
    const tracker = new IdleTracker({ thresholdSec: 45, nudgeAfterSec: null }, 0);
    tracker.setQuestion('q1', 10, 0);
    run(tracker, 0, 50 * S);
    expect(tracker.input('other', 50 * S)).toEqual([]);
  });

  it('scales the threshold with question length and for touch devices', () => {
    const tracker = new IdleTracker({ thresholdSec: 45, nudgeAfterSec: null }, 0);
    tracker.setQuestion('long', 300, 0); // 300 từ / 3 = 100 giây
    expect(tracker.thresholdMs()).toBe(100 * S);
    expect(new IdleTracker({ thresholdSec: 45, nudgeAfterSec: null, coarsePointer: true }, 0).thresholdMs()).toBe(67.5 * S);
  });

  it('does not count time while paused (tab hidden / window blurred)', () => {
    const tracker = new IdleTracker({ thresholdSec: 45, nudgeAfterSec: null }, 0);
    tracker.setPaused(true, 5 * S);
    run(tracker, 5 * S, 300 * S);
    tracker.setPaused(false, 300 * S);
    run(tracker, 300 * S, 320 * S);
    expect(tracker.input('other', 320 * S)).toEqual([]);
  });

  it('emits IDLE_THEN_ANSWER only for an answer within 5 seconds of the idle ending', () => {
    const tracker = new IdleTracker({ thresholdSec: 45, nudgeAfterSec: null }, 0);
    run(tracker, 0, 80 * S);
    tracker.input('mouse', 80 * S);
    expect(tracker.answered('q2', 83 * S)).toMatchObject([{ type: 'IDLE_THEN_ANSWER', questionId: 'q2' }]);
    expect(tracker.answered('q2', 84 * S)).toEqual([]); // chỉ một lần

    run(tracker, 81 * S, 200 * S);
    tracker.input('mouse', 200 * S);
    expect(tracker.answered('q3', 210 * S)).toEqual([]);
  });

  it('shows the nudge once per idle period', () => {
    const tracker = new IdleTracker({ thresholdSec: 45, nudgeAfterSec: 90 }, 0);
    const events = run(tracker, 0, 200 * S);
    expect(events.filter((e) => e.type === 'IDLE_NUDGE_SHOWN')).toHaveLength(1);
    expect(tracker.nudging).toBe(true);
    tracker.input('other', 201 * S);
    expect(tracker.nudging).toBe(false);
  });

  it('reports MOUSE_STILL when only the keyboard was used', () => {
    const tracker = new IdleTracker({ thresholdSec: 45, nudgeAfterSec: null }, 0);
    for (let t = 0; t <= 80 * S; t += 5 * S) { tracker.tick(t); tracker.input('other', t); }
    expect(tracker.input('mouse', 81 * S)).toMatchObject([{ type: 'MOUSE_STILL' }]);
  });
});
