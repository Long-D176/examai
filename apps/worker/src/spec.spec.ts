import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  buildDistractorCheckMessages,
  buildMessages,
  buildSelfCheckMessages,
  correctMuchLonger,
  hasCatchAll,
  hasCopyCorruption,
  isNearDuplicate,
  normalizeText,
  parseDistractorCheck,
  parseGeneration,
  stripOptionLabels,
  structureErrors,
} from './spec';

type Golden = {
  prompts: { input: { context: string; subject: string | null; topic: string | null; difficulty: string | null }; messages: unknown }[];
  self_check: { input: { context: string; question: string; options: string[] }; messages: unknown };
  normalize: { input: string; output: string }[];
  catch_all: { input: string; output: boolean }[];
  parse: { input: string; schema_errors: string[]; structure_errors: string[] | null }[];
  option_labels: { input: string[]; output: string[] }[];
  copy_corruption: { text: string; context: string; output: boolean }[];
  truncated_options: { question: string; options: string[]; output: boolean }[];
  distractor_check: { input: { context: string; question: string; option: string }; messages: unknown; parse: { text: string; output: boolean | null }[] };
  near_duplicate: { question: string; answer: string; existing: [string, string][]; output: boolean }[];
  correct_much_longer: { options: string[]; answer: number; output: boolean }[];
};

// File golden do ml/tests/test_golden.py sinh ra từ gói Python: hai phía phải cho kết quả giống hệt.
const golden = JSON.parse(readFileSync(resolve(__dirname, '../../../ml/tests/golden/prompt_cases.json'), 'utf8')) as Golden;

describe('prompt parity with ml/ (Python)', () => {
  it.each(golden.prompts)('builds identical generation messages %#', ({ input, messages }) => {
    expect(buildMessages(input)).toEqual(messages);
  });
  it('builds identical self-check messages without the answer', () => {
    const { context, question, options } = golden.self_check.input;
    expect(buildSelfCheckMessages(context, question, options)).toEqual(golden.self_check.messages);
  });
  it.each(golden.normalize)('normalizes like Python: %j', ({ input, output }) => expect(normalizeText(input)).toBe(output));
  it.each(golden.catch_all)('catch-all detection: %j', ({ input, output }) => expect(hasCatchAll(input)).toBe(output));
  it.each(golden.parse)('parses like Python %#', ({ input, schema_errors, structure_errors }) => {
    const parsed = parseGeneration(input);
    expect(parsed.errors).toEqual(schema_errors);
    expect(parsed.output ? structureErrors(parsed.output) : null).toEqual(structure_errors);
  });
  it.each(golden.copy_corruption)('detects copy corruption like Python %#', ({ text, context, output }) => expect(hasCopyCorruption(text, context)).toBe(output));
  it.each(golden.truncated_options)('detects truncated options %#', ({ question, options, output }) =>
    expect(structureErrors({ question, options, answer: 'A', explanation: 'Evidence' }).includes('truncated_option')).toBe(output));
  it('builds identical distractor-check messages', () => {
    const { context, question, option } = golden.distractor_check.input;
    expect(buildDistractorCheckMessages(context, question, option)).toEqual(golden.distractor_check.messages);
  });
  it.each(golden.distractor_check.parse)('parses distractor check like Python %#', ({ text, output }) =>
    expect(parseDistractorCheck(text, golden.distractor_check.input.context)).toBe(output));
  it.each(golden.near_duplicate)('near-duplicate like Python %#', ({ question, answer, existing, output }) =>
    expect(isNearDuplicate(question, answer, existing)).toBe(output));
  it.each(golden.correct_much_longer)('length rule like Python %#', ({ options, answer, output }) =>
    expect(correctMuchLonger(options, answer)).toBe(output));
  it.each(golden.option_labels)('strips option labels like Python %#', ({ input, output }) => expect(stripOptionLabels(input)).toEqual(output));
});
