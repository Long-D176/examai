import { SEVERITY_WEIGHT, signal, type Severity, type SignalCode } from './catalog';

/**
 * Phân tích liêm chính thuần (không đụng database) để kiểm thử độc lập.
 * Hệ thống chỉ gắn cờ kèm lý do cụ thể; quyết định vi phạm thuộc về giảng viên.
 */

export type QuestionInput = {
  attemptQuestionId: string;
  examQuestionId: string;
  displayOrder: number;
  baseOrder: number;
  wordCount: number;
  difficulty: string;
  correctOptionId: string | null;
  selectedOptionId: string | null;
  timeSpentSeconds: number;
};
export type AnswerLogInput = { attemptQuestionId: string; selectedOptionId: string | null; savedAt: Date };
export type EventInput = { type: string; clientTime: Date; receivedAt: Date; metadata?: Record<string, unknown> | null };
export type AttemptInput = {
  id: string;
  studentId: string;
  startedAt: Date;
  deadlineAt: Date;
  frozenSecondsTotal?: number;
  submittedAt: Date | null;
  score: number | null;
  startIp: string | null;
  shuffleQuestions: boolean;
  questions: QuestionInput[];
  answerLogs: AnswerLogInput[];
  events: EventInput[];
  /** số phiên đăng nhập còn hiệu lực chồng lên thời gian làm bài */
  overlappingSessions?: number;
  /** điểm các bài trước (thang 10) của thí sinh ở kỳ thi khác */
  priorScores?: number[];
};
export type ClassContext = {
  /** trung vị thời gian xem theo examQuestionId */
  medianTimeByQuestion: Map<string, number>;
  /** trung vị số lần sửa sai -> đúng mỗi bài */
  medianWrongToRight: number;
  /** số thí sinh dùng chung từng IP */
  ipGroupSize: Map<string, number>;
};
export type Flag = { code: SignalCode; label: string; severity: Severity; count: number; detail: string };
export type AttemptAnalysis = { flags: Flag[]; riskScore: number; riskLevel: 'LOW' | 'MEDIUM' | 'HIGH' };

const SEC = 1000;
const median = (values: number[]) => {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
};

/** Lệch đồng hồ client (ms) ước lượng bằng trung vị receivedAt - clientTime; gửi theo lô nên lấy trung vị thay vì trung bình. */
export function clockOffset(events: EventInput[]) {
  return median(events.map((event) => event.receivedAt.getTime() - event.clientTime.getTime()));
}
const toServer = (event: EventInput, offset: number) => event.clientTime.getTime() + offset;
const numberMeta = (event: EventInput, key: string) => {
  const value = event.metadata?.[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
};

function flag(code: SignalCode, count: number, detail: string): Flag {
  const entry = signal(code);
  return { code, label: entry.label, severity: entry.severity, count, detail };
}

/** Hệ số tương quan hạng (Spearman) giữa hai dãy cùng độ dài, không có giá trị trùng. */
export function spearman(a: number[], b: number[]) {
  const n = a.length;
  if (n < 3) return 0;
  const rank = (values: number[]) => {
    const order = values.map((value, index) => [value, index] as const).sort((x, y) => x[0] - y[0]);
    const ranks = new Array<number>(n);
    order.forEach(([, index], position) => { ranks[index] = position; });
    return ranks;
  };
  const ra = rank(a); const rb = rank(b);
  const d2 = ra.reduce((sum, value, index) => sum + (value - rb[index]) ** 2, 0);
  return 1 - (6 * d2) / (n * (n * n - 1));
}

type Transition = { attemptQuestionId: string; at: number; from: string | null; to: string | null };
function transitions(logs: AnswerLogInput[]): Transition[] {
  const last = new Map<string, string | null>();
  const result: Transition[] = [];
  for (const log of [...logs].sort((a, b) => a.savedAt.getTime() - b.savedAt.getTime())) {
    const from = last.has(log.attemptQuestionId) ? last.get(log.attemptQuestionId)! : null;
    if (from === log.selectedOptionId && last.has(log.attemptQuestionId)) continue; // chỉ đổi cờ đánh dấu
    result.push({ attemptQuestionId: log.attemptQuestionId, at: log.savedAt.getTime(), from, to: log.selectedOptionId });
    last.set(log.attemptQuestionId, log.selectedOptionId);
  }
  return result;
}

export function wrongToRightCount(attempt: Pick<AttemptInput, 'questions' | 'answerLogs'>) {
  const correct = new Map(attempt.questions.map((q) => [q.attemptQuestionId, q.correctOptionId]));
  return transitions(attempt.answerLogs).filter((t) => t.from && t.to && t.from !== correct.get(t.attemptQuestionId) && t.to === correct.get(t.attemptQuestionId)).length;
}

export function analyzeAttempt(attempt: AttemptInput, context: ClassContext): AttemptAnalysis {
  const flags: Flag[] = [];
  const offset = clockOffset(attempt.events);
  const correct = new Map(attempt.questions.map((q) => [q.attemptQuestionId, q.correctOptionId]));
  const byId = new Map(attempt.questions.map((q) => [q.attemptQuestionId, q]));
  const moves = transitions(attempt.answerLogs);
  const selections = moves.filter((move) => move.to);
  const end = (attempt.submittedAt ?? attempt.deadlineAt).getTime();

  // Sự kiện đã lưu: gom theo mã. Mức độ theo danh mục.
  const counts = new Map<string, number>();
  for (const event of attempt.events) counts.set(event.type, (counts.get(event.type) ?? 0) + 1);
  for (const [type, count] of counts) {
    const entry = signal(type);
    if (entry.severity === 'INFO' || entry.source === 'analysis') continue;
    let detail = `${count} lần`;
    if (type === 'LONG_AWAY' || type === 'INPUT_IDLE') {
      const total = attempt.events.filter((e) => e.type === type).reduce((sum, e) => sum + (numberMeta(e, type === 'LONG_AWAY' ? 'awayMs' : 'idleMs') ?? 0), 0);
      detail = `${count} lần, tổng ${Math.round(total / SEC)} giây`;
    }
    flags.push({ code: type as SignalCode, label: entry.label, severity: entry.severity, count, detail });
  }

  // E. Trả lời nhanh hơn tốc độ đọc (8 từ/giây, tối thiểu 3 giây)
  const answered = attempt.questions.filter((q) => q.selectedOptionId);
  const fast = answered.filter((q) => q.timeSpentSeconds < Math.max(3, q.wordCount / 8));
  if (fast.length >= Math.max(3, Math.ceil(answered.length * 0.2))) flags.push(flag('FAST_ANSWER', fast.length, `${fast.length}/${answered.length} câu trả lời nhanh hơn thời gian đọc đề`));

  // E. Nộp rất sớm mà điểm cao
  if (attempt.submittedAt && attempt.score !== null) {
    const allowed = attempt.deadlineAt.getTime() - attempt.startedAt.getTime() - (attempt.frozenSecondsTotal ?? 0) * SEC;
    const used = Math.max(0, attempt.submittedAt.getTime() - attempt.startedAt.getTime() - (attempt.frozenSecondsTotal ?? 0) * SEC);
    if (allowed > 0 && used < allowed * 0.2 && attempt.score >= 8) flags.push(flag('FAST_SUBMIT', 1, `Dùng ${Math.round((used / allowed) * 100)}% thời gian, đạt ${attempt.score} điểm`));
  }

  // E. Lưu dồn dập: nhiều câu khác nhau trong 30 giây (≥60% số câu, tối thiểu 5, tối đa 10 câu)
  const burstMin = Math.min(10, Math.max(5, Math.ceil(attempt.questions.length * 0.6)));
  let burst = 0;
  for (let left = 0, right = 0; right < selections.length; right++) {
    while (selections[right].at - selections[left].at > 30 * SEC) left++;
    burst = Math.max(burst, new Set(selections.slice(left, right + 1).map((m) => m.attemptQuestionId)).size);
  }
  if (burst >= burstMin) flags.push(flag('ANSWER_BURST', burst, `${burst} câu được trả lời trong vòng 30 giây`));

  // E. Ngồi yên ≥5 phút rồi trả lời ≥10 câu trong 2 phút
  for (let index = 1; index < selections.length; index++) {
    if (selections[index].at - selections[index - 1].at < 5 * 60 * SEC) continue;
    const after = selections.filter((m) => m.at >= selections[index].at && m.at - selections[index].at <= 2 * 60 * SEC);
    if (new Set(after.map((m) => m.attemptQuestionId)).size >= 10) {
      flags.push(flag('IDLE_THEN_ALL', 1, `Không trả lời ${Math.round((selections[index].at - selections[index - 1].at) / 60_000)} phút rồi trả lời ${after.length} câu trong 2 phút`));
      break;
    }
  }

  const isFix = (move: Transition) => move.to !== null && move.to === correct.get(move.attemptQuestionId) && move.from !== move.to;
  const isWrongToRight = (move: Transition) => isFix(move) && move.from !== null;

  // A. Rời bài liên tục: ≥4 lần rời (dù rất ngắn, vd. bấm phím Windows để liếc tài liệu) trong 60 giây
  const leaves = attempt.events.filter((e) => e.type === 'TAB_HIDDEN' || e.type === 'WINDOW_BLUR').map((e) => toServer(e, offset)).sort((a, b) => a - b);
  let leaveBurst = 0;
  for (let left = 0, right = 0; right < leaves.length; right++) {
    while (leaves[right] - leaves[left] > 60 * SEC) left++;
    leaveBurst = Math.max(leaveBurst, right - left + 1);
  }
  if (leaveBurst >= 4) flags.push(flag('LEAVE_BURST', leaveBurst, `${leaveBurst} lần rời bài trong vòng 60 giây`));

  // E. Quay lại tab và sửa sai/trống thành đúng trong 5 giây. Liếc tài liệu chỉ mất dưới 1 giây nên chỉ bỏ các lần mất focus thoáng qua (<300 ms).
  const returns = attempt.events.filter((e) => (e.type === 'TAB_VISIBLE' || e.type === 'WINDOW_FOCUS') && (numberMeta(e, 'awayMs') ?? 0) >= 300).map((e) => toServer(e, offset));
  const afterAway = moves.filter((move) => isFix(move) && returns.some((at) => move.at >= at - SEC && move.at - at <= 5 * SEC));
  if (afterAway.length) flags.push({ ...flag('ANSWER_AFTER_AWAY', afterAway.length, `${afterAway.length} lần sửa thành đúng ngay sau khi quay lại bài thi`), severity: afterAway.length >= 2 ? 'HIGH' : 'MEDIUM' });

  // E. Tỷ lệ sửa sai -> đúng so với lớp
  const w2r = moves.filter(isWrongToRight).length;
  if (w2r >= 3 && w2r > 3 * Math.max(1, context.medianWrongToRight)) flags.push(flag('WRONG_TO_RIGHT_RATE', w2r, `${w2r} lần sửa sai thành đúng (trung vị lớp ${context.medianWrongToRight})`));

  // E. Đúng câu khó, sai câu dễ
  const accuracy = (difficulty: string) => {
    const items = attempt.questions.filter((q) => q.difficulty === difficulty);
    return { n: items.length, rate: items.length ? items.filter((q) => q.selectedOptionId && q.selectedOptionId === q.correctOptionId).length / items.length : 0 };
  };
  const hard = accuracy('HARD'); const easy = accuracy('EASY');
  if (hard.n >= 3 && easy.n >= 3 && hard.rate - easy.rate >= 0.4) flags.push(flag('HARD_RIGHT_EASY_WRONG', 1, `Đúng ${Math.round(hard.rate * 100)}% câu khó nhưng chỉ ${Math.round(easy.rate * 100)}% câu dễ`));

  // E. Trả lời theo thứ tự đề gốc dù đề đã xáo trộn
  if (attempt.shuffleQuestions) {
    const first = new Map<string, number>();
    for (const move of selections) if (!first.has(move.attemptQuestionId)) first.set(move.attemptQuestionId, move.at);
    const items = [...first.entries()].map(([id, at]) => ({ at, q: byId.get(id)! })).filter((item) => item.q);
    if (items.length >= 8) {
      const times = items.map((item) => item.at);
      const base = spearman(times, items.map((item) => item.q.baseOrder));
      const shown = spearman(times, items.map((item) => item.q.displayOrder));
      if (base >= 0.8 && shown < 0.5) flags.push(flag('LINEAR_ORDER', 1, `Thứ tự trả lời khớp đề gốc (ρ=${base.toFixed(2)}), không khớp đề hiển thị (ρ=${shown.toFixed(2)})`));
    }
  }

  // E. Sửa nhiều đáp án trong 60 giây cuối
  const lastMinute = moves.filter((move) => move.from !== null && end - move.at <= 60 * SEC && end >= move.at).length;
  if (lastMinute >= 5) flags.push(flag('LAST_SECOND_CHANGES', lastMinute, `${lastMinute} lần đổi đáp án trong 60 giây cuối`));

  // A2. Đứng yên rồi trả lời: dùng mốc kết thúc idle (clientTime của INPUT_IDLE là lúc có thao tác lại)
  const idleEnds = attempt.events.filter((e) => e.type === 'INPUT_IDLE').map((e) => ({ at: toServer(e, offset), idleMs: numberMeta(e, 'idleMs') ?? 0, questionId: typeof e.metadata?.questionId === 'string' ? e.metadata.questionId : undefined }));
  const idleAnswers = idleEnds.filter((idle) => moves.some((move) => move.to !== null && move.at >= idle.at - SEC && move.at - idle.at <= 5 * SEC));
  if (idleAnswers.length >= 3) flags.push(flag('REPEATED_IDLE', idleAnswers.length, `${idleAnswers.length} lần đứng yên rồi trả lời ngay`));
  const idleFixes = moves.filter((move) => isFix(move) && idleEnds.some((idle) => move.at >= idle.at - SEC && move.at - idle.at <= 5 * SEC));
  if (idleFixes.length) flags.push(flag('IDLE_WRONG_TO_RIGHT', idleFixes.length, `${idleFixes.length} lần hết đứng yên là sửa thành đúng`));
  const idleByQuestion = new Map<string, number>();
  for (const idle of idleEnds) if (idle.questionId) idleByQuestion.set(idle.questionId, (idleByQuestion.get(idle.questionId) ?? 0) + idle.idleMs);
  const outliers = [...idleByQuestion.entries()].filter(([id, ms]) => {
    const q = byId.get(id);
    const typical = q ? context.medianTimeByQuestion.get(q.examQuestionId) ?? 0 : 0;
    return ms / SEC >= 60 && ms / SEC > 3 * Math.max(10, typical);
  });
  if (outliers.length) flags.push(flag('IDLE_OUTLIER', outliers.length, `${outliers.length} câu đứng yên lâu hơn 3 lần trung vị lớp`));

  // D. Phiên & IP
  if ((attempt.overlappingSessions ?? 0) >= 2) flags.push(flag('CONCURRENT_LOGIN', attempt.overlappingSessions!, `${attempt.overlappingSessions} phiên đăng nhập có hoạt động trong lúc thi`));
  const shared = attempt.startIp ? context.ipGroupSize.get(attempt.startIp) ?? 1 : 1;
  if (shared >= 2 && shared <= 3) flags.push(flag('SHARED_IP', shared, `Cùng IP với ${shared - 1} thí sinh khác`));

  // F. Điểm vượt xa lịch sử cá nhân
  const prior = attempt.priorScores ?? [];
  if (prior.length >= 3 && attempt.score !== null) {
    const mean = prior.reduce((a, b) => a + b, 0) / prior.length;
    const sd = Math.sqrt(prior.reduce((sum, value) => sum + (value - mean) ** 2, 0) / prior.length);
    if (attempt.score - mean >= 3 && attempt.score > mean + 2 * Math.max(sd, 0.5)) flags.push(flag('SCORE_JUMP', 1, `${attempt.score} điểm so với trung bình ${mean.toFixed(1)} các bài trước`));
  }

  return { flags, ...scoreFlags(flags) };
}

/** Mỗi mã cộng một lần theo mức độ, tăng nhẹ theo log số lần; trần 100. */
export function scoreFlags(flags: Pick<Flag, 'severity' | 'count'>[], collusionScore = 0) {
  let score = 0;
  for (const item of flags) score += SEVERITY_WEIGHT[item.severity] * Math.min(2, 1 + 0.5 * Math.log2(Math.max(1, item.count)));
  if (collusionScore >= 50) score += 40; else if (collusionScore >= 30) score += 20;
  const riskScore = Math.min(100, Math.round(score));
  return { riskScore, riskLevel: (riskScore >= 60 ? 'HIGH' : riskScore >= 25 ? 'MEDIUM' : 'LOW') as AttemptAnalysis['riskLevel'] };
}

export function countActiveSessions(sessions: { createdAt: Date; lastSeenAt: Date }[], start: Date, end: Date) {
  return sessions.filter(({ createdAt, lastSeenAt }) => lastSeenAt >= start && lastSeenAt <= end && lastSeenAt > createdAt).length;
}

export function classContext(attempts: AttemptInput[]): ClassContext {
  const times = new Map<string, number[]>();
  for (const attempt of attempts) for (const q of attempt.questions) times.set(q.examQuestionId, [...(times.get(q.examQuestionId) ?? []), q.timeSpentSeconds]);
  const ips = new Map<string, Set<string>>();
  for (const attempt of attempts) if (attempt.startIp) ips.set(attempt.startIp, (ips.get(attempt.startIp) ?? new Set()).add(attempt.studentId));
  return {
    medianTimeByQuestion: new Map([...times].map(([id, values]) => [id, median(values)])),
    medianWrongToRight: median(attempts.map(wrongToRightCount)),
    ipGroupSize: new Map([...ips].map(([ip, students]) => [ip, students.size])),
  };
}

// ---------- F. Thông đồng ----------

export type PairFlag = { code: SignalCode; label: string; detail: string };
export type CollusionPair = {
  attemptAId: string; attemptBId: string;
  common: number; sameWrong: number; expectedSameWrong: number; z: number; identicalRatio: number; syncedSaves: number; syncedAway: number; sameIp: boolean;
  score: number; flags: PairFlag[];
};

/** P(X ≥ k) với X ~ Poisson(λ). */
export function poissonTail(k: number, lambda: number) {
  if (k <= 0) return 1;
  if (lambda <= 0) return 0;
  let term = Math.exp(-lambda); let cumulative = term;
  for (let i = 1; i < k; i++) { term *= lambda / i; cumulative += term; }
  return Math.max(0, 1 - cumulative);
}

const pairFlag = (code: SignalCode, detail: string): PairFlag => ({ code, label: signal(code).label, detail });

export function analyzeCollusion(attempts: AttemptInput[], minScore = 30): CollusionPair[] {
  // So trên id phương án gốc (examOptionId) theo examQuestionId vì thứ tự câu/phương án được xáo theo từng bài.
  const answers = attempts.map((attempt) => {
    const map = new Map<string, { option: string; correct: boolean; savedAt?: number }>();
    const finalSave = new Map<string, number>();
    for (const log of attempt.answerLogs) if (log.selectedOptionId) finalSave.set(`${log.attemptQuestionId}:${log.selectedOptionId}`, log.savedAt.getTime());
    for (const q of attempt.questions) if (q.selectedOptionId) map.set(q.examQuestionId, { option: q.selectedOptionId, correct: q.selectedOptionId === q.correctOptionId, savedAt: finalSave.get(`${q.attemptQuestionId}:${q.selectedOptionId}`) });
    const offset = clockOffset(attempt.events);
    const away = attempt.events.filter((e) => e.type === 'TAB_HIDDEN' || e.type === 'WINDOW_BLUR').map((e) => toServer(e, offset));
    return { attempt, map, away };
  });
  // Tần suất chọn từng phương án trong lớp để ước lượng số câu sai trùng do ngẫu nhiên.
  const share = new Map<string, Map<string, number>>();
  const totals = new Map<string, number>();
  for (const { map } of answers) for (const [question, answer] of map) {
    const options = share.get(question) ?? new Map<string, number>();
    options.set(answer.option, (options.get(answer.option) ?? 0) + 1);
    share.set(question, options);
    totals.set(question, (totals.get(question) ?? 0) + 1);
  }
  const pairs: CollusionPair[] = [];
  const pairCount = Math.max(1, (answers.length * (answers.length - 1)) / 2);
  for (let i = 0; i < answers.length; i++) for (let j = i + 1; j < answers.length; j++) {
    const a = answers[i]; const b = answers[j];
    if (a.attempt.studentId === b.attempt.studentId) continue;
    let common = 0; let same = 0; let sameWrong = 0; let expected = 0; let variance = 0; let synced = 0;
    for (const [question, x] of a.map) {
      const y = b.map.get(question);
      if (!y) continue;
      common++;
      if (x.option === y.option) { same++; if (!x.correct) sameWrong++; }
      if (x.option === y.option && x.savedAt && y.savedAt && Math.abs(x.savedAt - y.savedAt) <= 10 * SEC) synced++;
      if (!x.correct) {
        // P(B chọn đúng phương án sai A đã chọn) theo phân phối lớp, loại chính hai bài đang so.
        const total = (totals.get(question) ?? 0) - 2;
        const count = (share.get(question)?.get(x.option) ?? 0) - 2;
        const p = total > 0 ? Math.max(0.01, count / total) : 0.25;
        expected += p; variance += p * (1 - p);
      }
    }
    if (common < 10) continue;
    const z = variance > 0 ? (sameWrong - expected) / Math.sqrt(variance) : 0;
    const identicalRatio = same / common;
    const syncedAway = a.away.filter((at) => b.away.some((other) => Math.abs(other - at) <= 5 * SEC)).length;
    const sameIp = Boolean(a.attempt.startIp && a.attempt.startIp === b.attempt.startIp);
    const flags: PairFlag[] = [];
    let score = 0;
    // Xác suất trùng ≥ sameWrong câu sai do ngẫu nhiên (Poisson), nhân số cặp đã so (hiệu chỉnh so sánh bội):
    // lớp 300 bài có ~45.000 cặp nên ngưỡng tự chặt hơn lớp 30 bài.
    const chance = poissonTail(sameWrong, expected) * pairCount;
    if (sameWrong >= 4 && chance < 0.01) { score += 40; flags.push(pairFlag('SAME_WRONG_ANSWERS', `${sameWrong} câu sai giống nhau (kỳ vọng ngẫu nhiên ${expected.toFixed(1)}, xác suất ngẫu nhiên ≈ ${chance.toExponential(1)})`)); }
    if (identicalRatio >= 0.9 && common >= 15 && sameWrong >= 2) { score += 30; flags.push(pairFlag('IDENTICAL_SEQUENCE', `${Math.round(identicalRatio * 100)}% đáp án giống nhau trên ${common} câu`)); }
    if (synced >= Math.max(5, Math.ceil(common * 0.3)) && sameWrong >= 2) { score += 30; flags.push(pairFlag('SYNCED_TIMING', `${synced} câu cùng đáp án được lưu cách nhau ≤ 10 giây`)); }
    if (syncedAway >= 3) { score += 10; flags.push(pairFlag('SYNCED_AWAY', `${syncedAway} lần rời bài thi cùng lúc (≤ 5 giây)`)); }
    if (sameIp && score > 0) { score += 15; flags.push(pairFlag('SAME_IP_PAIR', `Cùng IP ${a.attempt.startIp}`)); }
    score = Math.min(100, score);
    if (score >= minScore) pairs.push({ attemptAId: a.attempt.id, attemptBId: b.attempt.id, common, sameWrong, expectedSameWrong: Number(expected.toFixed(2)), z: Number(z.toFixed(2)), identicalRatio: Number(identicalRatio.toFixed(3)), syncedSaves: synced, syncedAway, sameIp, score, flags });
  }
  return pairs.sort((x, y) => y.score - x.score);
}
