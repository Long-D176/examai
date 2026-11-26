import { parse } from 'csv-parse/sync';

export type DifficultyDecision = { questionId: string; difficulty: 'EASY' | 'MEDIUM' | 'HARD' };

export function parseDifficultyImportArgs(args: string[]): { file: string; apply: boolean } {
  const files = args.filter((a) => !a.startsWith('--'));
  if (files.length !== 1 || args.some((a) => a.startsWith('--') && !['--apply', '--backup-confirmed'].includes(a)))
    throw new Error('USAGE: difficulty-import.ts <csv> [--apply --backup-confirmed]');
  const apply = args.includes('--apply');
  if (apply && !args.includes('--backup-confirmed')) throw new Error('BACKUP_REQUIRED');
  return { file: files[0], apply };
}

export function parseDifficultyDecisions(csv: string) {
  const rows = parse(csv, { bom: true, skip_empty_lines: true, record_delimiter: ['\r\n', '\n', '\r'], columns: (header: string[]) => {
    if (new Set(header).size !== header.length || !header.includes('question_id') || !header.includes('reviewer_decision'))
      throw new Error('INVALID_HEADER');
    return header;
  } }) as Record<string, string>[];
  if (!csv.trim()) throw new Error('EMPTY_CSV');
  const seen = new Set<string>();
  const result = { rows: rows.length, blank: 0, invalid: 0, decisions: [] as DifficultyDecision[] };
  for (const row of rows) {
    const questionId = row.question_id.trim().toLowerCase();
    // Duplicate ids are ambiguous even if one row has no decision. Reject before any write.
    if (seen.has(questionId)) throw new Error('DUPLICATE_QUESTION_ID');
    seen.add(questionId);
    const difficulty = row.reviewer_decision.trim();
    if (!difficulty) { result.blank++; continue; }
    if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(questionId) || !['EASY', 'MEDIUM', 'HARD'].includes(difficulty)) {
      result.invalid++; continue;
    }
    result.decisions.push({ questionId, difficulty: difficulty as DifficultyDecision['difficulty'] });
  }
  return result;
}
