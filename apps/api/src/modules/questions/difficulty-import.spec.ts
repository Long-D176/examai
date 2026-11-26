import { describe, expect, it } from 'vitest';
import { parseDifficultyDecisions, parseDifficultyImportArgs } from './difficulty-import-logic';

const id = '00000000-0000-4000-8000-000000000001';
describe('reviewer difficulty import', () => {
  it('uses only explicit reviewer decisions, supports BOM, quotes and multiline CSV', () => {
    const result = parseDifficultyDecisions('\ufeffquestion_id,de_xuat_do_kho,reviewer_decision,note\r\n' +
      `${id},HARD,EASY,"first, line\nsecond ""line"""\r\n` +
      '00000000-0000-4000-8000-000000000002,HARD,,ignored\n' +
      '00000000-0000-4000-8000-000000000003,EASY,unknown,ignored\n');
    expect(result).toEqual({ rows: 3, blank: 1, invalid: 1, decisions: [{ questionId: id, difficulty: 'EASY' }] });
  });
  it.each(['question_id,de_xuat_do_kho\n', 'question_id,reviewer_decision,reviewer_decision\n',
    `question_id,reviewer_decision\n${id},EASY\n${id},HARD`, 'question_id,reviewer_decision\n"unfinished'])('rejects unsafe CSV %s', (csv) => {
    expect(() => parseDifficultyDecisions(csv)).toThrow();
  });
  it('skips invalid ids and does not normalize unapproved labels', () => {
    expect(parseDifficultyDecisions(`question_id,reviewer_decision\ninvalid,EASY\n${id},easy`).invalid).toBe(2);
  });
  it('defaults to dry run and requires backup confirmation before apply', () => {
    expect(parseDifficultyImportArgs(['input.csv'])).toEqual({ file: 'input.csv', apply: false });
    expect(() => parseDifficultyImportArgs(['input.csv', '--apply'])).toThrow('BACKUP_REQUIRED');
    expect(parseDifficultyImportArgs(['input.csv', '--apply', '--backup-confirmed']).apply).toBe(true);
    expect(() => parseDifficultyImportArgs(['input.csv', '--typo'])).toThrow();
  });
});
