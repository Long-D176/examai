import { describe, expect, it } from 'vitest';
import { analyzeAttempt, analyzeCollusion, classContext, scoreFlags, spearman, type AttemptInput, type EventInput, type QuestionInput } from './integrity';
import { deviceFamily, ipAllowed, parseCidrs, requestMeta } from './net';
import { CLIENT_EVENT_TYPES, SIGNALS } from './catalog';

const T0 = new Date('2026-11-18T08:00:00.000Z').getTime();
const at = (seconds: number) => new Date(T0 + seconds * 1000);
const OPTIONS = ['a', 'b', 'c', 'd'];

/** n câu; đáp án đúng của câu i là `q{i}-a`. Thứ tự hiển thị là đảo ngược thứ tự gốc (đề đã xáo). */
function questions(n: number, pick: (i: number) => string | null, extra: Partial<QuestionInput> = {}): QuestionInput[] {
  return Array.from({ length: n }, (_, i) => ({
    attemptQuestionId: `aq${i}`, examQuestionId: `q${i}`, displayOrder: n - 1 - i, baseOrder: i, wordCount: 16, difficulty: 'MEDIUM',
    correctOptionId: `q${i}-a`, selectedOptionId: pick(i), timeSpentSeconds: 40, ...extra,
  }));
}
function attempt(id: string, overrides: Partial<AttemptInput> = {}): AttemptInput {
  const qs = overrides.questions ?? questions(20, (i) => `q${i}-a`);
  return {
    id, studentId: `s-${id}`, startedAt: at(0), deadlineAt: at(3600), submittedAt: at(3000), score: 7, startIp: null, shuffleQuestions: true,
    questions: qs,
    // Mặc định trả lời theo thứ tự hiển thị, như một thí sinh bình thường.
    answerLogs: overrides.answerLogs ?? qs.filter((q) => q.selectedOptionId).map((q) => ({ attemptQuestionId: q.attemptQuestionId, selectedOptionId: q.selectedOptionId, savedAt: at(60 + q.displayOrder * 120) })),
    events: [],
    ...overrides,
  };
}
const ev = (type: string, seconds: number, metadata?: Record<string, unknown>): EventInput => ({ type, clientTime: at(seconds), receivedAt: at(seconds), metadata });
const codes = (input: AttemptInput, others: AttemptInput[] = []) => analyzeAttempt(input, classContext([input, ...others])).flags.map((f) => f.code);

describe('catalog', () => {
  it('client may only send client-sourced codes', () => {
    expect(CLIENT_EVENT_TYPES).toContain('TAB_HIDDEN');
    expect(CLIENT_EVENT_TYPES).toContain('INPUT_IDLE');
    expect(CLIENT_EVENT_TYPES).not.toContain('IP_CHANGE');
    expect(CLIENT_EVENT_TYPES).not.toContain('SAME_WRONG_ANSWERS');
    expect(Object.keys(SIGNALS).length).toBeGreaterThanOrEqual(60);
  });
});

describe('analyzeAttempt', () => {
  it('a calm attempt has no flags and low risk', () => {
    const result = analyzeAttempt(attempt('calm'), classContext([attempt('calm')]));
    expect(result.flags).toEqual([]);
    expect(result.riskLevel).toBe('LOW');
  });

  it('aggregates stored events by catalog severity and ignores INFO', () => {
    const input = attempt('ev', { events: [ev('TAB_HIDDEN', 100), ev('TAB_VISIBLE', 110, { awayMs: 10_000 }), ev('TAB_HIDDEN', 200), ev('COPY', 300)] });
    const flags = analyzeAttempt(input, classContext([input])).flags;
    expect(flags.find((f) => f.code === 'TAB_HIDDEN')).toMatchObject({ count: 2, severity: 'MEDIUM' });
    expect(flags.find((f) => f.code === 'COPY')).toMatchObject({ severity: 'HIGH' });
    expect(flags.some((f) => f.code === 'TAB_VISIBLE')).toBe(false);
  });

  it('flags fast answers, answer bursts and fast high-score submits', () => {
    const qs = questions(20, (i) => `q${i}-a`, { timeSpentSeconds: 1 });
    const input = attempt('fast', { questions: qs, submittedAt: at(300), score: 10, answerLogs: qs.map((q, i) => ({ attemptQuestionId: q.attemptQuestionId, selectedOptionId: q.selectedOptionId, savedAt: at(200 + i * 2) })) });
    expect(codes(input)).toEqual(expect.arrayContaining(['FAST_ANSWER', 'ANSWER_BURST', 'FAST_SUBMIT']));
  });

  it('flags answering in the original order although the exam was shuffled', () => {
    // Thời điểm trả lời tăng theo baseOrder (0..19) trong khi displayOrder đảo ngược.
    const qs = questions(20, (i) => `q${i}-a`);
    const logs = qs.map((q) => ({ attemptQuestionId: q.attemptQuestionId, selectedOptionId: q.selectedOptionId, savedAt: at(60 + q.baseOrder * 120) }));
    expect(codes(attempt('linear', { questions: qs, answerLogs: logs }))).toContain('LINEAR_ORDER');
    expect(codes(attempt('linear', { questions: qs, answerLogs: logs, shuffleQuestions: false }))).not.toContain('LINEAR_ORDER');
    expect(codes(attempt('normal'))).not.toContain('LINEAR_ORDER');
  });

  it('flags fixing an answer right after returning to the tab', () => {
    const qs = questions(20, (i) => `q${i}-a`);
    const logs = [
      ...qs.map((q, i) => ({ attemptQuestionId: q.attemptQuestionId, selectedOptionId: i < 2 ? `q${i}-b` : q.selectedOptionId, savedAt: at(60 + (19 - i) * 100) })),
      { attemptQuestionId: 'aq0', selectedOptionId: 'q0-a', savedAt: at(2502) },
      { attemptQuestionId: 'aq1', selectedOptionId: 'q1-a', savedAt: at(2703) },
    ];
    const input = attempt('away', { questions: qs, answerLogs: logs, events: [ev('TAB_HIDDEN', 2470), ev('TAB_VISIBLE', 2500, { awayMs: 30_000 }), ev('TAB_HIDDEN', 2680), ev('TAB_VISIBLE', 2700, { awayMs: 20_000 })] });
    const flag = analyzeAttempt(input, classContext([input])).flags.find((f) => f.code === 'ANSWER_AFTER_AWAY');
    expect(flag).toMatchObject({ count: 2, severity: 'HIGH' });
  });

  it('flags many brief peeks (Windows key) followed by a fast answer run, like a real cheating attempt', () => {
    // Tái hiện phiên thật: 9 lần mất focus 0,3–1,2 giây trong 25 giây, quay lại là trả lời 9/10 câu trong 12 giây.
    const qs = questions(10, (i) => `q${i}-a`, { timeSpentSeconds: 2 });
    const peeks = [7, 13, 19, 25, 28, 31, 31.5, 32].flatMap((s) => [ev('WINDOW_BLUR', 100 + s), ev('WINDOW_FOCUS', 100 + s + 0.5, { awayMs: 500 })]);
    const logs = [
      { attemptQuestionId: 'aq0', selectedOptionId: 'q0-a', savedAt: at(101) },
      { attemptQuestionId: 'aq1', selectedOptionId: 'q1-b', savedAt: at(110) },
      ...qs.slice(1).map((q, i) => ({ attemptQuestionId: q.attemptQuestionId, selectedOptionId: q.selectedOptionId, savedAt: at(135 + i * 1.4) })),
    ];
    const input = attempt('peek', { questions: qs, answerLogs: logs, submittedAt: at(150), score: 4, events: [...peeks, ev('TAB_HIDDEN', 133), ev('TAB_VISIBLE', 134.5, { awayMs: 540 })] });
    const result = analyzeAttempt(input, classContext([input]));
    expect(result.flags.find((f) => f.code === 'LEAVE_BURST')).toMatchObject({ severity: 'HIGH' });
    expect(result.flags.map((f) => f.code)).toEqual(expect.arrayContaining(['ANSWER_BURST', 'ANSWER_AFTER_AWAY']));
    expect(result.riskLevel).toBe('HIGH');
  });

  it('a few scattered leaves are not a burst, and a sub-300 ms focus blip is not a return', () => {
    const qs = questions(20, (i) => (i === 0 ? 'q0-b' : `q${i}-a`));
    const logs = [...attempt('x', { questions: qs }).answerLogs, { attemptQuestionId: 'aq0', selectedOptionId: 'q0-a', savedAt: at(2501) }];
    const events = [ev('WINDOW_BLUR', 500), ev('WINDOW_FOCUS', 510, { awayMs: 5000 }), ev('TAB_HIDDEN', 1200), ev('TAB_VISIBLE', 1205, { awayMs: 5000 }), ev('WINDOW_BLUR', 2000), ev('WINDOW_BLUR', 2500), ev('WINDOW_FOCUS', 2500.2, { awayMs: 200 })];
    const found = codes(attempt('scattered', { questions: qs, answerLogs: logs, events }));
    expect(found).not.toContain('LEAVE_BURST');
    expect(found).not.toContain('ANSWER_AFTER_AWAY');
  });

  it('corrects for client clock skew using receivedAt', () => {
    const qs = questions(20, (i) => `q${i}-a`);
    const logs = [
      ...qs.map((q, i) => ({ attemptQuestionId: q.attemptQuestionId, selectedOptionId: i === 0 ? 'q0-b' : q.selectedOptionId, savedAt: at(60 + (19 - i) * 100) })),
      { attemptQuestionId: 'aq0', selectedOptionId: 'q0-a', savedAt: at(2502) },
    ];
    // Đồng hồ máy thí sinh chậm 10 phút.
    const skewed = (type: string, seconds: number, metadata?: Record<string, unknown>): EventInput => ({ type, clientTime: at(seconds - 600), receivedAt: at(seconds + 1), metadata });
    const input = attempt('skew', { questions: qs, answerLogs: logs, events: [skewed('TAB_HIDDEN', 2470), skewed('TAB_VISIBLE', 2500, { awayMs: 30_000 })] });
    expect(codes(input)).toContain('ANSWER_AFTER_AWAY');
  });

  it('flags repeated idle-then-answer (phone lookup pattern) and idle fixes', () => {
    const qs = questions(20, (i) => `q${i}-a`);
    const logs = qs.map((q, i) => ({ attemptQuestionId: q.attemptQuestionId, selectedOptionId: q.selectedOptionId, savedAt: at(100 + (19 - i) * 120 + 2) }));
    const idles = [0, 1, 2, 3].map((k) => ev('INPUT_IDLE', 100 + (19 - k) * 120, { idleMs: 150_000, questionId: `aq${k}` }));
    const input = attempt('idle', { questions: qs, answerLogs: logs, events: idles });
    const found = codes(input);
    expect(found).toEqual(expect.arrayContaining(['INPUT_IDLE', 'REPEATED_IDLE', 'IDLE_WRONG_TO_RIGHT', 'IDLE_OUTLIER']));
  });

  it('a single long idle without an answer right after is only a medium signal', () => {
    const input = attempt('think', { events: [ev('INPUT_IDLE', 500, { idleMs: 50_000, questionId: 'aq3' })] });
    const flags = analyzeAttempt(input, classContext([input])).flags;
    expect(flags.map((f) => f.code)).toEqual(['INPUT_IDLE']);
    expect(scoreFlags(flags).riskLevel).toBe('LOW');
  });

  it('flags hard-right/easy-wrong, last-minute changes, concurrent logins and score jumps', () => {
    const qs = questions(12, (i) => (i < 6 ? `q${i}-b` : `q${i}-a`)).map((q, i) => ({ ...q, difficulty: i < 6 ? 'EASY' : 'HARD' }));
    const logs = [
      ...qs.map((q, i) => ({ attemptQuestionId: q.attemptQuestionId, selectedOptionId: q.selectedOptionId === 'q0-b' ? 'q0-c' : q.selectedOptionId, savedAt: at(60 + i * 200) })),
      ...[1, 2, 3, 4, 5].map((i) => ({ attemptQuestionId: `aq${i}`, selectedOptionId: `q${i}-c`, savedAt: at(2970 + i) })),
    ];
    const input = attempt('misc', { questions: qs, answerLogs: logs, overlappingSessions: 2, priorScores: [3, 4, 3.5], score: 9 });
    expect(codes(input)).toEqual(expect.arrayContaining(['HARD_RIGHT_EASY_WRONG', 'LAST_SECOND_CHANGES', 'CONCURRENT_LOGIN', 'SCORE_JUMP']));
  });

  it('risk score is capped and rises with severity', () => {
    expect(scoreFlags([{ severity: 'LOW', count: 1 }]).riskLevel).toBe('LOW');
    expect(scoreFlags([{ severity: 'HIGH', count: 1 }]).riskLevel).toBe('MEDIUM');
    expect(scoreFlags([{ severity: 'HIGH', count: 4 }, { severity: 'HIGH', count: 1 }]).riskLevel).toBe('HIGH');
    expect(scoreFlags(Array.from({ length: 20 }, () => ({ severity: 'HIGH' as const, count: 9 }))).riskScore).toBe(100);
    expect(scoreFlags([], 60).riskScore).toBe(40);
  });
});

describe('analyzeCollusion', () => {
  // 30 thí sinh làm độc lập: mỗi người sai ngẫu nhiên vài câu, chọn phương án sai rải đều.
  function independent(count: number, seed = 7) {
    let state = seed;
    // mulberry32: LCG đơn giản lặp chu kỳ ngắn và sinh ra các bài giống hệt nhau.
    const rand = () => { state = (state + 0x6d2b79f5) | 0; let t = Math.imul(state ^ (state >>> 15), 1 | state); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32; };
    return Array.from({ length: count }, (_, k) => {
      const qs = questions(30, (i) => (rand() < 0.3 ? `q${i}-${OPTIONS[1 + Math.floor(rand() * 3)]}` : `q${i}-a`));
      return attempt(`p${k}`, { questions: qs, answerLogs: qs.map((q, i) => ({ attemptQuestionId: q.attemptQuestionId, selectedOptionId: q.selectedOptionId, savedAt: at(k * 37 + i * 90) })) });
    });
  }

  it('raises no pairs among independent attempts (false-positive check)', () => {
    expect(analyzeCollusion(independent(30))).toEqual([]);
  });

  it('detects two attempts sharing many identical wrong answers saved at the same time', () => {
    const crowd = independent(30);
    const source = crowd[0];
    const wrong = (i: number) => (i % 3 === 0 ? `q${i}-c` : `q${i}-a`); // 10 câu sai giống nhau
    const qs = questions(30, wrong);
    const logs = (offset: number) => qs.map((q, i) => ({ attemptQuestionId: q.attemptQuestionId, selectedOptionId: q.selectedOptionId, savedAt: at(100 + i * 60 + offset) }));
    const a = attempt('copyA', { questions: qs, answerLogs: logs(0), startIp: '10.0.0.5' });
    const b = attempt('copyB', { questions: qs, answerLogs: logs(4), startIp: '10.0.0.5' });
    const pairs = analyzeCollusion([...crowd.slice(1), source, a, b]);
    expect(pairs).toHaveLength(1);
    expect(pairs[0]).toMatchObject({ attemptAId: 'copyA', attemptBId: 'copyB', sameIp: true, score: 100 });
    expect(pairs[0].flags.map((f) => f.code)).toEqual(expect.arrayContaining(['SAME_WRONG_ANSWERS', 'IDENTICAL_SEQUENCE', 'SYNCED_TIMING', 'SAME_IP_PAIR']));
  });

  it('stays quiet on 300 independent attempts across seeds and runs fast', () => {
    for (const seed of [1, 42, 2026]) {
      const started = performance.now();
      expect(analyzeCollusion(independent(300, seed))).toEqual([]);
      expect(performance.now() - started).toBeLessThan(5_000);
    }
  });

  it('still finds a copying pair hidden in a 300-student exam', () => {
    const wrong = (i: number) => (i % 3 === 0 ? `q${i}-d` : `q${i}-a`);
    const qs = questions(30, wrong);
    const logs = (offset: number) => qs.map((q, i) => ({ attemptQuestionId: q.attemptQuestionId, selectedOptionId: q.selectedOptionId, savedAt: at(5000 + i * 61 + offset) }));
    const pairs = analyzeCollusion([...independent(300, 9), attempt('hidA', { questions: qs, answerLogs: logs(0) }), attempt('hidB', { questions: qs, answerLogs: logs(300) })]);
    expect(pairs.map((p) => [p.attemptAId, p.attemptBId])).toEqual([['hidA', 'hidB']]);
    expect(pairs[0].flags.map((f) => f.code)).toEqual(expect.arrayContaining(['SAME_WRONG_ANSWERS', 'IDENTICAL_SEQUENCE']));
  });

  it('two perfect scores are not collusion', () => {
    expect(analyzeCollusion([attempt('x'), attempt('y'), ...independent(10)])).toEqual([]);
  });
});

describe('helpers', () => {
  it('spearman', () => {
    expect(spearman([1, 2, 3, 4], [10, 20, 30, 40])).toBeCloseTo(1);
    expect(spearman([1, 2, 3, 4], [40, 30, 20, 10])).toBeCloseTo(-1);
  });
  it('cidr parsing and matching', () => {
    expect(parseCidrs(['10.0.0.0/8', ' 192.168.1.10 ', '2001:db8::/32'])).toEqual({ cidrs: ['10.0.0.0/8', '192.168.1.10/32', '2001:db8::/32'] });
    expect(parseCidrs(['10.0.0.0/33']).error).toMatch(/không hợp lệ/);
    expect(parseCidrs(['abc']).error).toBeTruthy();
    expect(ipAllowed('10.2.3.4', ['10.0.0.0/8'])).toBe(true);
    expect(ipAllowed('11.2.3.4', ['10.0.0.0/8'])).toBe(false);
    expect(ipAllowed(null, ['10.0.0.0/8'])).toBe(false);
    expect(ipAllowed('11.2.3.4', [])).toBe(true);
  });
  it('request meta strips IPv4-mapped prefix and device family ignores version bumps', () => {
    expect(requestMeta({ ip: '::ffff:10.1.2.3', headers: { 'user-agent': 'x' } })).toEqual({ ip: '10.1.2.3', userAgent: 'x' });
    const chrome = (v: string) => `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${v} Safari/537.36`;
    expect(deviceFamily(chrome('120.0'))).toBe(deviceFamily(chrome('131.0')));
    expect(deviceFamily(chrome('120.0'))).not.toBe(deviceFamily('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1'));
  });
});
