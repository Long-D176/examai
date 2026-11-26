import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, it } from 'vitest';
import { hasCopyCorruption, hasTruncatedOption } from './spec';

// Ngân hàng câu hỏi chỉ có ở máy phát triển (D131); bản clone từ GitHub bỏ qua test này.
const BANK = resolve(__dirname, '../../../data/mcq_unified.jsonl');
it.skipIf(!existsSync(BANK))('does not flag any of the 1084 source records with context (including unfiltered records)', () => {
  const rows = readFileSync(BANK, 'utf8').trim().split('\n')
    .map((line) => JSON.parse(line) as { id: string; question: string; options: string[]; context: string })
    .filter((row) => row.context);
  expect(rows).toHaveLength(1084);
  expect(rows.filter((r) => hasTruncatedOption(r.question, r.options)).map((r) => r.id)).toEqual([]);
  expect(rows.filter((r) => [r.question, ...r.options].some((t) => hasCopyCorruption(t, r.context))).map((r) => r.id)).toEqual([]);
}, 30_000);
