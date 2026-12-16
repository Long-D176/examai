import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * Prompt, schema đầu ra và luật cấu trúc đọc từ ml/examai_ml/prompt_spec.json — cùng
 * một file với gói Python (huấn luyện, bộ đo). Không chép nội dung prompt vào đây.
 * Golden test (ml/tests/golden/prompt_cases.json) bảo đảm hai phía dựng prompt giống hệt.
 */
export type PromptSpec = {
  enhanced_review?: string;
  version: number;
  system_prompt: string;
  user_fields: { subject: string; topic: string; difficulty: string };
  difficulty_labels: Record<string, string>;
  difficulty_instructions: Record<string, string>;
  context_header: string;
  instruction: string;
  batch_instruction: string;
  batch_system_prompt: string;
  batch_output_schema: Record<string, unknown>;
  output_schema: Record<string, unknown> & { properties: Record<string, unknown>; required: string[] };
  answer_letters: string[];
  catch_all_patterns: string[];
  self_check: { system_prompt: string; instruction: string; output_schema: Record<string, unknown> };
};

export type ChatMessage = { role: 'system' | 'user' | 'assistant'; content: string };

const candidates = [
  process.env.AI_PROMPT_SPEC_PATH,
  resolve(__dirname, '../../../ml/examai_ml/prompt_spec.json'),
  resolve(process.cwd(), 'ml/examai_ml/prompt_spec.json'),
  resolve(process.cwd(), '../../ml/examai_ml/prompt_spec.json'),
].filter((value): value is string => Boolean(value));

let cached: PromptSpec | undefined;
export function loadSpec(): PromptSpec {
  if (cached) return cached;
  for (const path of candidates) {
    try {
      cached = JSON.parse(readFileSync(path, 'utf8')) as PromptSpec;
      return cached;
    } catch {
      /* thử đường dẫn tiếp theo */
    }
  }
  throw new Error('PROMPT_SPEC_NOT_FOUND');
}

const UNKNOWN = new Set(['', 'unknown', 'none', 'null', 'n/a', 'na']);

/** Tương đương examai_ml.text.normalize_text: NFC, bỏ ký tự điều khiển/định dạng, gộp khoảng trắng. */
export function normalizeText(value: unknown, keepNewlines = false): string {
  if (value === null || value === undefined) return '';
  let text = String(value).normalize('NFC').replace(/\r\n?/g, '\n');
  text = text.replace(/[\p{Cc}\p{Cf}]/gu, (ch) => (ch === '\n' || ch === '\t' ? ch : ''));
  if (!keepNewlines) return text.replace(/\s+/gu, ' ').trim();
  const lines = text.split('\n').map((line) => line.replace(/[^\S\n]+/gu, ' ').trim());
  return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

export function comparisonKey(value: unknown): string {
  return normalizeText(value).toLocaleLowerCase('vi');
}

function present(value: unknown): string | undefined {
  const text = normalizeText(value);
  return UNKNOWN.has(text.toLowerCase()) ? undefined : text;
}

/** avoid: [thân câu, đáp án đúng] đã sinh trong cùng job. Rỗng/thiếu thì prompt giống hệt gói Python (golden test). */
export type PromptInput = { context: string; subject?: string | null; topic?: string | null; difficulty?: string | null; avoid?: [string, string][] };

/** Số câu đã có tối đa được nhắc lại trong prompt (câu gần nhất trước). */
const AVOID_LIMIT = 12;

export function buildUserPrompt(input: PromptInput): string {
  const spec = loadSpec();
  const lines: string[] = [];
  const subject = present(input.subject);
  if (subject) lines.push(`${spec.user_fields.subject}: ${subject}`);
  const topic = present(input.topic);
  if (topic) lines.push(`${spec.user_fields.topic}: ${topic}`);
  const difficulty = present(input.difficulty);
  const label = difficulty ? spec.difficulty_labels[difficulty.toLowerCase()] : undefined;
  if (label) lines.push(`${spec.user_fields.difficulty}: ${label}`);
  const context = normalizeText(input.context, true);
  if (!context) throw new Error('CONTEXT_REQUIRED');
  const parts: string[] = [];
  if (lines.length) parts.push(lines.join('\n'));
  const guidance = difficulty ? spec.difficulty_instructions[difficulty.toLowerCase()] : undefined;
  if (guidance) parts.push(guidance);
  parts.push(`${spec.context_header}\n${context}`);
  const avoid = (input.avoid ?? []).filter(([q]) => normalizeText(q)).slice(-AVOID_LIMIT);
  const avoidHeader = (spec as PromptSpec & { avoid_header?: string }).avoid_header;
  if (avoid.length && avoidHeader) parts.push(`${avoidHeader}\n${avoid.map(([q, a]) => `- ${normalizeText(q)} (đáp án: ${normalizeText(a)})`).join('\n')}`);
  parts.push(spec.instruction);
  return parts.join('\n\n');
}

export function buildMessages(input: PromptInput): ChatMessage[] {
  return [
    { role: 'system', content: loadSpec().system_prompt },
    { role: 'user', content: buildUserPrompt(input) },
  ];
}

export function buildBatchMessages(input: PromptInput, count: number): ChatMessage[] {
  const spec = loadSpec();
  const single = buildUserPrompt(input);
  return [
    { role: 'system', content: spec.batch_system_prompt },
    { role: 'user', content: single.slice(0, -spec.instruction.length) + spec.batch_instruction.replace('{count}', String(count)) },
  ];
}

export function batchSchema(count: number): Record<string, unknown> {
  const spec = loadSpec();
  return { ...spec.batch_output_schema, properties: { questions: { type: 'array', items: spec.output_schema, minItems: count, maxItems: count } } };
}

export function buildSelfCheckMessages(context: string, question: string, options: string[]): ChatMessage[] {
  const spec = loadSpec();
  const letters = spec.answer_letters;
  const opts = options.map((option, i) => `${letters[i]}. ${normalizeText(option)}`).join('\n');
  const user = `${spec.context_header}\n${normalizeText(context, true)}\n\nCÂU HỎI: ${normalizeText(question)}\n${opts}\n\n${spec.self_check.instruction}`;
  return [
    { role: 'system', content: spec.self_check.system_prompt },
    { role: 'user', content: user },
  ];
}

let catchAll: RegExp[] | undefined;
export function hasCatchAll(option: string): boolean {
  catchAll ??= loadSpec().catch_all_patterns.map((pattern) => new RegExp(pattern, 'iu'));
  // \b của JS chỉ hiểu ký tự ASCII; thêm khoảng trắng cuối để "\b" sau từ tiếng Việt vẫn khớp như Python.
  const key = comparisonKey(option).replace(/[.!]+$/, '');
  return catchAll.some((re) => re.test(key) || re.test(`${key} `));
}

/** Bỏ khối <think> và rào markdown (đầu ra của Qwen3 khi chế độ suy nghĩ chưa tắt). */
export function stripWrappers(text: string): string {
  let out = text.replace(/<think>[\s\S]*?<\/think>/gi, '');
  const open = out.toLowerCase().indexOf('<think>');
  if (open >= 0) out = out.slice(0, open);
  const fence = /```(?:json|JSON)?\s*([\s\S]*?)```/.exec(out);
  if (fence) out = fence[1];
  return out.trim();
}

/** Tìm đối tượng JSON đầu tiên parse được (quét dấu ngoặc có tính chuỗi). */
export function extractJsonObject(text: string): unknown {
  const body = stripWrappers(text);
  for (let start = body.indexOf('{'); start >= 0; start = body.indexOf('{', start + 1)) {
    let depth = 0;
    let inString = false;
    let escaped = false;
    for (let i = start; i < body.length; i++) {
      const ch = body[i];
      if (inString) {
        if (escaped) escaped = false;
        else if (ch === '\\') escaped = true;
        else if (ch === '"') inString = false;
        continue;
      }
      if (ch === '"') inString = true;
      else if (ch === '{') depth++;
      else if (ch === '}' && --depth === 0) {
        try {
          return JSON.parse(body.slice(start, i + 1));
        } catch {
          break;
        }
      }
    }
  }
  throw new Error('no_json_object');
}

export type ModelOutput = { question: string; options: string[]; answer: string; explanation: string };

export function schemaErrors(value: unknown): string[] {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return ['not_object'];
  const spec = loadSpec();
  const obj = value as Record<string, unknown>;
  const errors: string[] = [];
  for (const key of spec.output_schema.required) if (!(key in obj)) errors.push(`missing_${key}`);
  if (Object.keys(obj).some((key) => !(key in spec.output_schema.properties))) errors.push('extra_keys');
  if ('question' in obj && typeof obj.question !== 'string') errors.push('question_not_string');
  if ('options' in obj && (!Array.isArray(obj.options) || obj.options.length !== 4 || obj.options.some((o) => typeof o !== 'string')))
    errors.push('options_not_4_strings');
  if ('answer' in obj && (typeof obj.answer !== 'string' || !spec.answer_letters.includes(obj.answer.trim().toUpperCase())))
    errors.push('answer_not_letter');
  if ('explanation' in obj && typeof obj.explanation !== 'string') errors.push('explanation_not_string');
  return errors;
}

const OPTION_LABEL = /^\(?([A-Da-d])\s*[.):]\s*/;

/** Tương đương examai_ml.schema.strip_option_labels: bỏ nhãn "A. "… khi cả 4 phương án có nhãn đúng thứ tự. */
export function stripOptionLabels(options: string[]): string[] {
  const normalized = options.map((option) => normalizeText(option));
  const letters = loadSpec().answer_letters;
  const matches = normalized.map((option) => OPTION_LABEL.exec(option));
  if (normalized.length === 4 && matches.every((m, i) => m && m[1].toUpperCase() === letters[i]))
    return normalized.map((option, i) => option.slice(matches[i]![0].length).trim());
  return normalized;
}

// \w của Python (Unicode) = chữ cái, chữ số, "_"; JS cần lớp Unicode tường minh.
const W = String.raw`[\p{L}\p{N}\p{M}_]`;
const NW = String.raw`[^\p{L}\p{N}\p{M}_]`;
const COLON_PAIR = new RegExp(String.raw`(${W}+)${NW}{0,2}:\s+${NW}{0,2}(${W}+)`, 'gu');
const WORDS = new RegExp(`${W}+`, 'gu');
const COLON_INWORD = new RegExp(`(${W}+):(${W}+)`, 'gu');
const SPLIT_SEPARATORS = new Set([' ', '.', '-', ' .', '. ']);
const escapeRe = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Tương đương examai_ml.schema.has_copy_corruption: đoạn chép từ tài liệu bị chèn ": " (vd "hệ điều: hành"). */
export function hasCopyCorruption(text: string, context: string): boolean {
  const ctx = comparisonKey(context);
  if (!ctx) return false;
  const words = ctx.match(WORDS) ?? [];
  const vocab = new Set(words);
  for (const m of comparisonKey(text).matchAll(COLON_PAIR)) {
    const [, left, right] = m;
    if (/^\p{Nd}+$/u.test(left) || [...right].length < 2) continue;
    if (new RegExp(`${escapeRe(left)}${NW}{0,2}:`, 'u').test(ctx)) continue;
    // A counted enumeration repeats its noun: "hai pha: pha mở rộng ...".
    // Keep unqualified repetitions ("Truy: truy") and partial-word matches flagged.
    const before = comparisonKey(text).slice(0, m.index).match(WORDS) ?? [];
    const count = before.at(-1);
    if (left === right && count && /^(?:hai|ba|bốn|năm|sáu|bảy|tám|chín|mười|[2-9][0-9]*)$/u.test(count)
      && words.some((w, k) => w === count && words[k + 1] === left)) continue;
    for (let k = 0; k < words.length; k++) if (words[k].startsWith(left) && words.slice(k, k + 4).includes(right)) return true;
    if ([...left].length >= 2 && !vocab.has(left) && [...vocab].some((w) => w.startsWith(left))) return true;
  }
  // (c) Dấu hai chấm chèn giữa một từ, không có dấu cách: "(E:CC)" từ "(ECC)".
  for (const m of comparisonKey(text).matchAll(COLON_INWORD)) {
    const [, left, right] = m;
    if (!/^\p{Nd}+$/u.test(left) && !ctx.includes(`${left}:${right}`) && vocab.has(left + right)) return true;
  }
  // (d) Một từ của tài liệu bị tách bằng dấu cách/chấm/gạch: "FAT1.6" từ "FAT16", "P aaS" từ "PaaS".
  const t = comparisonKey(text);
  const tokens = [...t.matchAll(WORDS)];
  for (let i = 0; i + 1 < tokens.length; i++) {
    const [a, b] = [tokens[i], tokens[i + 1]];
    const aEnd = a.index! + a[0].length;
    if (!SPLIT_SEPARATORS.has(t.slice(aEnd, b.index!))) continue;
    const joined = a[0] + b[0];
    if (vocab.has(joined) && !ctx.includes(t.slice(a.index!, b.index! + b[0].length)) && (!vocab.has(a[0]) || !vocab.has(b[0]))) return true;
  }
  return false;
}

export function hasTruncatedOption(question: string, options: string[]): boolean {
  const keys = options.map(comparisonKey);
  return keys.some((option, i) => option.split(' ').length >= 4 &&
    [comparisonKey(question), ...keys.filter((_, j) => i !== j)]
      .filter((text) => text.startsWith(option + ' ') && [...text].length >= 2 * [...option].length).length >= 2);
}

export function structureErrors(obj: ModelOutput, context?: string): string[] {
  const errors: string[] = [];
  if (!normalizeText(obj.question)) errors.push('empty_question');
  const options = stripOptionLabels(obj.options);
  if (options.some((option) => !option)) errors.push('empty_option');
  else if (new Set(options.map(comparisonKey)).size !== 4) errors.push('duplicate_options');
  if (options.some(hasCatchAll)) errors.push('catch_all_option');
  if (!normalizeText(obj.explanation)) errors.push('empty_explanation');
  if (context && [obj.question, ...obj.options, obj.explanation].some((t) => hasCopyCorruption(t, context))) errors.push('copy_corruption');
  if (hasTruncatedOption(obj.question, stripOptionLabels(obj.options))) errors.push('truncated_option');
  return errors;
}

export function parseGeneration(text: string): { output?: ModelOutput; errors: string[] } {
  let value: unknown;
  try {
    value = extractJsonObject(text);
  } catch {
    return { errors: ['invalid_json'] };
  }
  const errors = schemaErrors(value);
  return errors.length ? { errors } : { output: value as ModelOutput, errors: [] };
}

export function parseSelfCheck(text: string): { answer?: string; evidence: string; errors: string[] } {
  let value: unknown;
  try {
    value = extractJsonObject(text);
  } catch {
    return { evidence: '', errors: ['invalid_json'] };
  }
  const obj = (value ?? {}) as Record<string, unknown>;
  const answer = typeof obj.answer === 'string' ? obj.answer.trim().toUpperCase() : '';
  if (!loadSpec().answer_letters.includes(answer)) return { evidence: '', errors: ['answer_not_letter'] };
  return { answer, evidence: typeof obj.evidence === 'string' ? obj.evidence : '', errors: [] };
}

export function letterToIndex(letter: string): number {
  return loadSpec().answer_letters.indexOf(letter.trim().toUpperCase());
}

// ---- Kiểm phương án sai, độ dài, gần trùng: tương đương examai_ml.schema / examai_ml.text ----

type SpecExtras = {
  distractor_check: { system_prompt: string; instruction: string; output_schema: Record<string, unknown> };
  length_ratio_max: number;
  near_duplicate: { same_answer_jaccard: number; any_jaccard: number };
};
const extras = () => loadSpec() as unknown as PromptSpec & SpecExtras;

/** Tương đương examai_ml.text.char_ngrams (theo code point). */
export function charNgrams(text: string, n = 3): Set<string> {
  const key = [...comparisonKey(text)];
  if (key.length <= n) return new Set(key.length ? [key.join('')] : []);
  const out = new Set<string>();
  for (let i = 0; i + n <= key.length; i++) out.add(key.slice(i, i + n).join(''));
  return out;
}

export function jaccard(a: Set<string>, b: Set<string>): number {
  if (!a.size && !b.size) return 1;
  let inter = 0;
  a.forEach((g) => { if (b.has(g)) inter++; });
  return inter ? inter / (a.size + b.size - inter) : 0;
}

/** Tương đương examai_ml.schema.evidence_found: câu trích có thật trong context (chịu sai khác nhỏ). */
export function evidenceFound(evidence: string, context: string): boolean {
  const ev = normalizeText(evidence);
  if ([...ev].length < 8) return false;
  if (comparisonKey(context).includes(comparisonKey(ev))) return true;
  const evGrams = charNgrams(ev, 4);
  const ctxGrams = charNgrams(context, 4);
  let hit = 0;
  evGrams.forEach((g) => { if (ctxGrams.has(g)) hit++; });
  return evGrams.size > 0 && hit / evGrams.size >= 0.9;
}

export function buildDistractorCheckMessages(context: string, question: string, option: string): ChatMessage[] {
  const spec = extras();
  const instruction = spec.distractor_check.instruction.replace('{question}', normalizeText(question)).replace('{option}', normalizeText(option));
  return [
    { role: 'system', content: spec.distractor_check.system_prompt },
    { role: 'user', content: `${spec.context_header}\n${normalizeText(context, true)}\n\n${instruction}` },
  ];
}

export function distractorSchema(): Record<string, unknown> {
  return extras().distractor_check.output_schema;
}

export function batchedDistractorSpec() {
  return (loadSpec() as PromptSpec & { distractor_check_batched: { system_prompt: string; instruction: string; output_schema: Record<string, unknown> } }).distractor_check_batched;
}
export function buildBatchedDistractorMessages(context: string, question: string, options: string[], answer: number): ChatMessage[] {
  const spec = batchedDistractorSpec();
  return [{ role: 'system', content: spec.system_prompt }, { role: 'user', content: `${loadSpec().context_header}\n${normalizeText(context, true)}\nCÂU HỎI: ${normalizeText(question)}\n${options.map((o, i) => i === answer ? '' : `${loadSpec().answer_letters[i]}. ${normalizeText(o)}`).filter(Boolean).join('\n')}\n${spec.instruction}` }];
}
export type OptionEvidence = { supported: boolean; quote: string };

export function parseBatchedEvidence(text: string, letters: string[]): Record<string, OptionEvidence> | null {
  try {
    const clean = text.replace(/<think>[\s\S]*?<\/think>/g, '').replace(/```(?:json)?/g, '').trim();
    const rows: unknown = JSON.parse(clean);
    if (!Array.isArray(rows) || rows.length !== letters.length) return null;
    const seen = new Set<string>(); const results: Record<string, OptionEvidence> = {};
    for (const row of rows) {
      if (!row || !letters.includes(row.letter) || seen.has(row.letter) || typeof row.supported !== 'boolean' || typeof row.quote !== 'string') return null;
      seen.add(row.letter);
      results[row.letter] = { supported: row.supported, quote: row.quote };
    }
    return results;
  } catch { return null; }
}

export function parseBatchedDistractorCheck(text: string, context: string, letters: string[]): string[] | null {
  const rows = parseBatchedEvidence(text, letters);
  return rows && Object.keys(rows).filter(key => rows[key].supported && evidenceFound(rows[key].quote, context));
}

/** true: phương án sai được khẳng định đúng VÀ câu trích có thật; null: không parse được. */
export function parseDistractorCheck(text: string, context: string): boolean | null {
  const row = parseOptionEvidence(text);
  return row && row.supported && evidenceFound(row.quote, context);
}

export function parseOptionEvidence(text: string): OptionEvidence | null {
  let value: unknown;
  try {
    value = extractJsonObject(text);
  } catch {
    return null;
  }
  const obj = (value ?? {}) as Record<string, unknown>;
  if (typeof obj.dung !== 'boolean') return null;
  const trich = typeof obj.trich === 'string' ? obj.trich : '';
  return { supported: obj.dung, quote: trich };
}

/** Đáp án đúng dài hơn length_ratio_max lần phương án sai dài nhất. */
export function correctMuchLonger(options: string[], answer: number): boolean {
  const lengths = options.map((o) => [...normalizeText(o)].length);
  const others = lengths.filter((_, i) => i !== answer);
  return others.length > 0 && lengths[answer] > extras().length_ratio_max * Math.max(...others);
}

/** Gần trùng một câu đã sinh trong job (cùng đáp án + Jaccard >= ngưỡng thấp, hoặc Jaccard >= ngưỡng cao). */
export function isNearDuplicate(question: string, answerText: string, existing: [string, string][]): boolean {
  const cfg = extras().near_duplicate;
  const grams = charNgrams(question);
  const key = comparisonKey(answerText);
  return existing.some(([q, a]) => {
    const sim = jaccard(grams, charNgrams(q));
    return sim >= cfg.any_jaccard || (sim >= cfg.same_answer_jaccard && comparisonKey(a) === key);
  });
}

const FACT_STOPWORDS = new Set(['là', 'các', 'của', 'những', 'một', 'và', 'có', 'được', 'cho', 'trong', 'với', 'thì', 'này', 'đó', 'nào', 'sau', 'đây', 'bài', 'toán']);
const factWords = (text: string) => (comparisonKey(text).match(WORDS) ?? []).filter((w) => !FACT_STOPWORDS.has(w));
/** Tỷ lệ từ (bỏ hư từ) của `part` có mặt trong `whole`. */
function coverage(part: string, whole: string): number {
  const words = factWords(part);
  if (!words.length) return 0;
  const pool = new Set(factWords(whole));
  return words.filter((w) => pool.has(w)).length / words.length;
}

/**
 * Hai câu trong cùng job hỏi cùng một điểm kiến thức, dù diễn đạt khác — điều trigram (isNearDuplicate) bỏ sót.
 * Hiệu chỉnh trên 15 câu production 2026-11-28 (tài liệu 1 chunk, 3–5/5 câu cùng hỏi "đầu ra liên tục → hồi quy"):
 * - cùng đáp án (một đáp án chứa trọn từ của đáp án kia, vd "Hồi quy" ⊂ "Bài toán hồi quy") và thân câu Jaccard ≥ 0,4; hoặc
 * - câu hỏi ngược: ≥ 75% từ của đáp án câu này nằm trong thân câu kia, và ngược lại.
 */
export function isSameFactInJob(question: string, answerText: string, existing: [string, string][]): boolean {
  const grams = charNgrams(question);
  return existing.some(([q, a]) => {
    const sameAnswer = factWords(answerText).length > 0 && factWords(a).length > 0 && (coverage(answerText, a) === 1 || coverage(a, answerText) === 1);
    if (sameAnswer && jaccard(grams, charNgrams(q)) >= 0.4) return true;
    return coverage(answerText, q) >= 0.75 && coverage(a, question) >= 0.75;
  });
}
