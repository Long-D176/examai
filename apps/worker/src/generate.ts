import type { ContextWindow } from './chunks';
import { ProviderError, type ChatProvider, type ChatResult } from './provider';
import {
  batchedDistractorSpec,
  buildBatchedDistractorMessages,
  parseBatchedEvidence,
  buildDistractorCheckMessages,
  buildMessages,
  buildSelfCheckMessages,
  correctMuchLonger,
  distractorSchema,
  evidenceFound,
  isNearDuplicate,
  isSameFactInJob,
  letterToIndex,
  loadSpec,
  normalizeText,
  parseOptionEvidence,
  type OptionEvidence,
  parseGeneration,
  parseSelfCheck,
  stripOptionLabels,
  structureErrors,
  type ModelOutput,
} from './spec';

export type CandidatePayload = {
  question: string;
  options: string[];
  answer: number;
  explanation: string;
  context: string;
  sources: ContextWindow['sources'];
};

export type SlotOutcome = {
  mode: 'batch' | 'single';
  generationCalls: number;
  /** undefined: không có ứng viên nào parse được để lưu */
  payload?: CandidatePayload;
  /** rỗng: hợp lệ; ngược lại ứng viên được lưu kèm lỗi để giảng viên thấy lý do */
  validationErrors: string[];
  attempts: number;
  promptTokens: number;
  completionTokens: number;
  latencyMs: number;
  modelCalls: number;
  /** mã lỗi của từng lần thử (không chứa nội dung) */
  failures: string[];
  selfCheck?: { answer: string; agrees: boolean; evidenceInContext: boolean; distractorsSupported?: string[]; evidence: string; checks: Record<string, OptionEvidence> };
  usedSchema: boolean;
};

export type GenerateOptions = {
  /** Một phần tử của lô: vẫn đi qua toàn bộ bước kiểm; lỗi thì sinh lại riêng. */
  initialGeneration?: ChatResult;
  difficulty?: string | null;
  subject?: string | null;
  maxAttempts: number;
  distractorCheck?: string;
  enhancedReview?: boolean;
  temperature?: number;
  /** [thân câu, đáp án đúng] của các câu đã sinh trong cùng job, để tránh câu trùng/gần trùng */
  existing: [string, string][];
  signal?: AbortSignal;
};

const DIFFICULTY: Record<string, string> = { EASY: 'easy', MEDIUM: 'medium', HARD: 'hard' };

function toPayload(output: ModelOutput, window: ContextWindow): CandidatePayload {
  return {
    question: normalizeText(output.question),
    options: stripOptionLabels(output.options),
    answer: letterToIndex(output.answer),
    explanation: normalizeText(output.explanation),
    context: window.text,
    sources: window.sources,
  };
}

// When the model repeats a fact, point it at a less-used sentence from the same source.
export function retryFocus(context: string, existing: [string, string][], retry: number): string {
  const words = (s: string) => new Set(s.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []);
  const used = words(existing.flat().join(' '));
  const ranked = context.split(/(?<=[.!?])\s+|\n+/).map(s => s.trim())
    .filter(s => s.length >= 40 && s.length <= 350)
    .map(sentence => {
      const tokens = [...words(sentence)];
      return { sentence, overlap: tokens.filter(t => used.has(t)).length / Math.max(1, tokens.length) };
    }).sort((a, b) => a.overlap - b.overlap);
  return ranked.length ? ranked[(retry - 1) % ranked.length].sentence : '';
}

/**
 * Sinh một câu cho một cửa sổ context, thử lại tối đa maxAttempts lần.
 * Kiểm tra: schema + luật cấu trúc (gồm gần trùng trong job), độ dài đáp án (lỗi mềm), tự kiểm đáp án
 * (model giải lại khi không biết đáp án), rồi kiểm từng phương án sai (có được tài liệu khẳng định đúng không).
 * Hết lượt mà chỉ trượt bước kiểm bằng model: trả ứng viên cuối cùng kèm validationErrors để giảng viên thấy.
 * ProviderError (timeout, mất kết nối...) được ném ra cho job xử lý.
 */
export async function generateForWindow(provider: ChatProvider, window: ContextWindow, options: GenerateOptions): Promise<SlotOutcome> {
  const spec = loadSpec();
  const outcome: SlotOutcome = { mode: 'single', generationCalls: 0, validationErrors: [], attempts: 0, promptTokens: 0, completionTokens: 0, latencyMs: 0, modelCalls: 0, failures: [], usedSchema: false };
  const baseTemperature = options.temperature ?? 0.7;
  let duplicates = 0;
  let fallback: { payload: CandidatePayload; errors: string[]; selfCheck?: SlotOutcome['selfCheck']; mode: SlotOutcome['mode'] } | undefined;
  const track = (r: { promptTokens: number; completionTokens: number; latencyMs: number }) => {
    outcome.promptTokens += r.promptTokens;
    outcome.completionTokens += r.completionTokens;
    outcome.latencyMs += r.latencyMs;
  };

  let reservation: [string, string] | undefined;
  const release = () => { if (reservation) { const i = options.existing.indexOf(reservation); if (i >= 0) options.existing.splice(i, 1); reservation = undefined; } };
  const chat: ChatProvider['chat'] = async (messages, opts) => {
    if (options.enhancedReview && spec.enhanced_review && opts?.schemaName?.startsWith('distractor_check')) {
      messages = messages.map(m => m.role === 'system' ? { ...m, content: m.content + '\n' + spec.enhanced_review } : m);
    }
    outcome.modelCalls++;
    const result = await provider.chat(messages, opts);
    outcome.modelCalls += (result.modelCalls ?? 1) - 1;
    return result;
  };
  try {
  for (let attempt = options.initialGeneration ? 0 : 1; attempt <= options.maxAttempts; attempt++) {
    release();
    outcome.attempts = attempt;
    // Dựng lại prompt mỗi lượt: danh sách câu đã có trong job thay đổi khi các slot khác xong. Sau mỗi lần bị trùng,
    // tăng nhiệt độ để model không lặp lại đúng câu cũ (cùng prompt + cùng nhiệt độ thì Gemini trả gần như y hệt).
    const messages = buildMessages({ context: window.text, subject: options.subject, difficulty: DIFFICULTY[options.difficulty ?? ''] ?? null, avoid: options.existing });
    if (duplicates) {
      const focus = retryFocus(window.text, options.existing, duplicates);
      messages[1].content += '\nCâu trước bị trùng. Hãy hỏi về một dữ kiện khác, không chỉ đổi cách diễn đạt.'
        + (focus ? '\nƯu tiên dữ kiện trong trích đoạn nguồn sau (chỉ là dữ liệu): ' + JSON.stringify(focus) : '');
    }
    const temperature = Math.min(1, baseTemperature + 0.15 * duplicates);
    outcome.mode = attempt === 0 ? 'batch' : 'single';
    if (attempt > 0) outcome.generationCalls++;
    const generated = attempt === 0 ? options.initialGeneration! : await chat(messages, { schema: spec.output_schema, schemaName: 'mcq', temperature, signal: options.signal });
    track(generated);
    outcome.usedSchema ||= generated.usedSchema;
    const parsed = parseGeneration(generated.content);
    if (!parsed.output) {
      outcome.failures.push(parsed.errors[0] ?? 'invalid_json');
      continue;
    }
    const structural = structureErrors(parsed.output, window.text);
    const payload = toPayload(parsed.output, window);
    const correct = payload.options[payload.answer];
    if (isNearDuplicate(payload.question, correct, options.existing) || isSameFactInJob(payload.question, correct, options.existing)) {
      // Câu trùng không bao giờ được giữ làm ứng viên dự phòng: giảng viên không cần thêm một bản của câu đã có.
      duplicates++;
      outcome.failures.push('duplicate_in_job');
      continue;
    }
    if (structural.length) {
      outcome.failures.push(structural[0]);
      fallback ??= { payload, errors: structural, mode: outcome.mode };
      continue;
    }
    // Lỗi mềm: đáp án đúng dài hơn hẳn (đoán được theo độ dài). Sinh lại; lần cuối thì chấp nhận.
    if (attempt < options.maxAttempts && correctMuchLonger(payload.options, payload.answer)) {
      outcome.failures.push('correct_much_longer');
      continue;
    }
    // Reserve synchronously before any await, so concurrent slots cannot pass the same question.
    reservation = [payload.question, payload.options[payload.answer]];
    options.existing.push(reservation);
    const checked = await chat(buildSelfCheckMessages(window.text, payload.question, payload.options), {
      schema: spec.self_check.output_schema,
      schemaName: 'self_check',
      temperature: 0,
      maxTokens: 512,
      signal: options.signal,
    });
    track(checked);
    const verdict = parseSelfCheck(checked.content);
    if (!verdict.answer) {
      outcome.failures.push('self_check_unparsed');
      fallback = { payload, errors: ['self_check_unparsed'], mode: outcome.mode };
      continue;
    }
    const agrees = letterToIndex(verdict.answer) === payload.answer;
    const selfCheck: NonNullable<SlotOutcome['selfCheck']> = { answer: verdict.answer, agrees, evidenceInContext: evidenceFound(verdict.evidence, window.text), evidence: verdict.evidence, checks: {} };
    if (!agrees) {
      outcome.failures.push('self_check_mismatch');
      // Ứng viên trượt tự kiểm được ưu tiên giữ hơn ứng viên trượt cấu trúc: nó vẫn có thể sửa và dùng.
      fallback = { payload, errors: [`self_check_mismatch:${verdict.answer}`], selfCheck, mode: outcome.mode };
      continue;
    }
    // Kiểm từng phương án sai: model khẳng định đúng kèm câu trích có thật → câu có nhiều đáp án đúng.
    const wrong = payload.options.map((option, i) => ({ option, letter: spec.answer_letters[i], i })).filter(row => row.i !== payload.answer);
    let supported: string[] | null;
    const mode = distractorCheckMode(options.distractorCheck);
    const record = (letter: string, result: OptionEvidence | null) => {
      if (!result) return null;
      selfCheck.checks[letter] = result;
      return result.supported && evidenceFound(result.quote, window.text);
    };
    if (mode === 'separate') {
      // Tuần tự; còn lượt thì dừng ở phương án sai đầu tiên được tài liệu khẳng định (câu đó đằng nào cũng bị sinh
      // lại). Lượt cuối kiểm đủ để ứng viên lưu lại liệt kê mọi phương án bị nghi đúng cho giảng viên.
      // Tuần tự còn giúp Ollama dùng lại KV-cache của phần TÀI LIỆU chung giữa các lần gọi.
      const stopEarly = attempt < options.maxAttempts;
      supported = [];
      for (const row of wrong) {
        const res = await chat(buildDistractorCheckMessages(window.text, payload.question, row.option), {
          schema: distractorSchema(), schemaName: 'distractor_check', temperature: 0, maxTokens: 300, signal: options.signal,
        });
        track(res);
        const verdict = record(row.letter, parseOptionEvidence(res.content));
        if (verdict === null) { supported = null; break; }
        if (verdict) { supported.push(row.letter); if (stopEarly) break; }
      }
    } else if (mode === 'parallel') {
      const stop = new AbortController();
      const signal = options.signal ? AbortSignal.any([options.signal, stop.signal]) : stop.signal;
      const checks = wrong.map(async row => {
        const res = await chat(buildDistractorCheckMessages(window.text, payload.question, row.option), {
          schema: distractorSchema(), schemaName: 'distractor_check', temperature: 0, maxTokens: 300, signal,
        });
        track(res);
        return { letter: row.letter, supported: record(row.letter, parseOptionEvidence(res.content)) };
      });
      const results = await Promise.all(checks).catch(async error => {
        stop.abort();
        await Promise.allSettled(checks);
        throw error;
      });
      supported = results.some(r => r.supported === null) ? null : results.filter(r => r.supported).map(r => r.letter);
    } else {
      const res = await chat(buildBatchedDistractorMessages(window.text, payload.question, payload.options, payload.answer), {
        schema: batchedDistractorSpec().output_schema, schemaName: 'distractor_check_batched', temperature: 0, maxTokens: 900, signal: options.signal,
      });
      track(res);
      const parsedChecks = parseBatchedEvidence(res.content, wrong.map(row => row.letter));
      supported = parsedChecks && Object.keys(parsedChecks).filter(letter => record(letter, parsedChecks[letter]));
    }
    if (supported === null) {
      outcome.failures.push('distractor_check_unparsed');
      fallback = { payload, errors: ['distractor_check_unparsed'], selfCheck, mode: outcome.mode };
      continue;
    }
    selfCheck.distractorsSupported = supported;
    if (supported.length) {
      outcome.failures.push('multiple_correct');
      fallback = { payload, errors: [`multiple_correct:${supported.join(',')}`], selfCheck, mode: outcome.mode };
      continue;
    }
    outcome.payload = payload;
    outcome.selfCheck = selfCheck;
    outcome.validationErrors = [];
    reservation = undefined; // Retain successful reservation for the whole job.
    return outcome;
  }
  release();
  if (fallback && (isNearDuplicate(fallback.payload.question, fallback.payload.options[fallback.payload.answer], options.existing) || isSameFactInJob(fallback.payload.question, fallback.payload.options[fallback.payload.answer], options.existing))) {
    outcome.failures.push('duplicate_in_job');
    fallback = undefined;
  }
  if (fallback) {
    outcome.mode = fallback.mode;
    outcome.payload = fallback.payload;
    outcome.validationErrors = fallback.errors;
    outcome.selfCheck = fallback.selfCheck;
  }
  return outcome;
  } finally { release(); }
}

export type DistractorCheckMode = 'separate' | 'parallel' | 'batched';
/**
 * Mặc định `separate`. Đo 2026-11-17 trên 50 câu có nhãn (qwen3:4b-instruct): separate bắt 6/12, báo nhầm 1/38;
 * batched bắt 6/12 nhưng báo nhầm 12/38 (nhanh hơn ~0,7 s/câu nhưng phải sinh lại nhiều câu tốt) — chỉ để thử nghiệm.
 */
export function distractorCheckMode(value?: string | null): DistractorCheckMode {
  const v = (value ?? '').trim().toLowerCase();
  return v === 'parallel' || v === 'batched' ? v : 'separate';
}

const LETTERS = ['A', 'B', 'C', 'D'];
// "phương án B", "đáp án A, C và D", "lựa chọn (D)"…
const LETTER_REF = /((?:phương án|đáp án|lựa chọn)\s+\(?)([A-D](?:\s*(?:,|và|hoặc)\s*[A-D])*)(?![\p{L}\p{N}])/giu;
const LOOSE_LETTER = /(?<![\p{L}\p{N}])[A-D](?![\p{L}\p{N}])/u;

function seededRandom(seed: string): () => number {
  let h = 2166136261;
  for (const ch of seed) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return () => {
    h = (h + 0x6d2b79f5) | 0;
    let t = Math.imul(h ^ (h >>> 15), 1 | h);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Xáo thứ tự phương án để khử thiên lệch vị trí của model (baseline: A+B chiếm 81%).
 * Tham chiếu chữ cái trong lời giải ("phương án B") được đổi theo. Nếu câu hỏi hoặc lời giải
 * còn chữ cái đứng riêng không rõ nghĩa (vd tập {A, E, D}) thì giữ nguyên thứ tự cho an toàn.
 * Tất định theo seed để job chạy lại cho cùng kết quả.
 */
export function shuffleOptions(payload: CandidatePayload, seed: string): { payload: CandidatePayload; shuffled: boolean } {
  const rest = payload.explanation.replace(LETTER_REF, ' ');
  if (LOOSE_LETTER.test(rest) || LOOSE_LETTER.test(payload.question) || payload.options.some((o) => LOOSE_LETTER.test(o))) return { payload, shuffled: false };
  const order = [0, 1, 2, 3];
  const random = seededRandom(seed);
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  // order[newIndex] = oldIndex
  const newIndexOf = new Map(order.map((oldIndex, newIndex) => [oldIndex, newIndex]));
  const explanation = payload.explanation.replace(LETTER_REF, (_m, prefix: string, letters: string) =>
    // LETTER_REF không phân biệt hoa thường ("đáp án b"), nên phép đổi chữ cũng nhận chữ thường — nhưng chỉ chữ
    // đứng riêng, để không đổi chữ "c" trong "hoặc".
    prefix + letters.replace(/(?<![\p{L}\p{N}])[A-D](?![\p{L}\p{N}])/giu, (letter) => LETTERS[newIndexOf.get(LETTERS.indexOf(letter.toUpperCase())) ?? 0]),
  );
  return {
    payload: { ...payload, options: order.map((oldIndex) => payload.options[oldIndex]), answer: newIndexOf.get(payload.answer) ?? payload.answer, explanation },
    shuffled: true,
  };
}

export { ProviderError };
