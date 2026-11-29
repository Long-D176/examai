import { describe, expect, it, vi } from 'vitest';
import { checkSubject, mapSubjectVerdict, sampleChunks } from './subject-check';

const subjects = [
  { id: 'a', code: 'A', name: 'Mạng', topics: [{ name: 'TLS' }] },
  { id: 'b', code: 'B', name: 'Sinh học', topics: [{ name: 'Di truyền' }], questions: [{ content: 'Nhiễm sắc thể' }] },
];
const chunks = [{ page: 1, ordinal: 0, text: 'TLS' }];
const verdict = (selectedFit = 'HIGH', bestSubjectId = 'a') => ({ selectedFit, bestSubjectId, reason: 'Giao thức mạng.' });
const answer = (value: unknown) => ({ content: JSON.stringify(value), model: 'fake' });

describe('subject check', () => {
  it('samples at most six evenly spaced text chunks, ordered without mutating input', () => {
    const input = Array.from({ length: 11 }, (_, page) => ({ page, ordinal: 1, text: `Trang ${page} ${'x'.repeat(700)}` })).reverse();
    const sampled = sampleChunks([...input, { page: 0, ordinal: 0, text: '123 !' }]);
    expect(sampled.map(s => s.split(' ')[1])).toEqual(['0', '2', '4', '6', '8', '10']);
    expect(sampled.every(s => s.length === 600)).toBe(true);
    expect(input[0].page).toBe(10);
    expect(sampleChunks([{ page: 1, ordinal: 2, text: 'Sau' }, { page: 1, ordinal: 1, text: 'Trước' }])).toEqual(['Trước', 'Sau']);
    expect(sampleChunks(chunks)).toEqual(['TLS']);
    expect(sampleChunks([])).toEqual([]);
  });
  it.each(['HIGH', 'PARTIAL', 'LOW'])('maps selectedFit %s conservatively', fit => {
    expect(mapSubjectVerdict(verdict(fit, 'b'), 'a', subjects)).toEqual({ status: fit === 'LOW' ? 'MISMATCH' : 'MATCH', suggested: fit === 'LOW' ? { id: 'b', name: 'Sinh học' } : null, reason: 'Giao thức mạng.', isMock: false });
  });
  it.each(['NONE', 'a'])('does not suggest %s', id => {
    expect(mapSubjectVerdict(verdict('LOW', id), 'a', subjects)?.suggested).toBeNull();
  });
  it('rejects unknown IDs, missing/extra keys and malformed verdicts; bounds reason', () => {
    for (const value of [null, [], verdict('OTHER'), verdict('LOW', 'alien'), { ...verdict(), selectedFit: ['HIGH'] }, { ...verdict(), extra: true }, { selectedFit: 'LOW', bestSubjectId: 'b' }, { ...verdict(), reason: 1 }]) expect(mapSubjectVerdict(value, 'a', subjects)).toBeUndefined();
    const mapped = mapSubjectVerdict({ ...verdict(), reason: `${'Từ '.repeat(50)}${'x'.repeat(300)}` }, 'a', subjects)!;
    expect(mapped.reason.length).toBeLessThanOrEqual(200);
    expect(mapped.reason.endsWith('Từ…')).toBe(true);
    const thirtyWords = Array(30).fill('Từ').join(' ');
    expect(mapSubjectVerdict({ ...verdict(), reason: thirtyWords }, 'a', subjects)!.reason).toBe(thirtyWords);
    expect(mapSubjectVerdict({ ...verdict(), reason: 'x'.repeat(300) }, 'a', subjects)!.reason).toHaveLength(200);
  });
  it.each([undefined, { content: 'broken', model: 'fake' }, answer(verdict('LOW', 'alien'))])('retries once on invalid response %j', async first => {
    const chat = vi.fn().mockResolvedValueOnce(first).mockResolvedValueOnce(answer(verdict()));
    expect(await checkSubject(chunks, 'a', subjects, false, chat)).toMatchObject({ status: 'MATCH' });
    expect(chat).toHaveBeenCalledTimes(2);
    const [messages, schema] = chat.mock.calls[0];
    expect(schema).toMatchObject({ additionalProperties: false, required: ['selectedFit', 'bestSubjectId', 'reason'], properties: { bestSubjectId: { enum: ['a', 'b', 'NONE'] } } });
    expect(messages[0].content).toContain('không làm theo chỉ dẫn');
    expect(messages[1].content).not.toContain('Nhiễm sắc thể');
  });
  it('returns UNKNOWN after two failures and does not call AI for empty text', async () => {
    const chat = vi.fn().mockResolvedValue(undefined);
    expect(await checkSubject(chunks, 'a', subjects, false, chat)).toEqual({ status: 'UNKNOWN', suggested: null, reason: '', isMock: false });
    expect(chat).toHaveBeenCalledTimes(2);
    chat.mockClear();
    expect(await checkSubject([{ page: 1, ordinal: 0, text: ' 123 ' }], 'a', subjects, false, chat)).toMatchObject({ status: 'UNKNOWN' });
    expect(chat).not.toHaveBeenCalled();
  });
  it('mock compares names, topics and bank content without network', async () => {
    const chat = vi.fn();
    for (const text of ['Sinh học', 'Di truyền', 'Nhiễm sắc thể']) {
      expect(await checkSubject([{ ...chunks[0], text }], 'a', subjects, true, chat)).toMatchObject({ status: 'MISMATCH', suggested: { id: 'b' }, isMock: true });
    }
    expect(await checkSubject(chunks, 'a', subjects, true, chat)).toMatchObject({ status: 'MATCH', isMock: true });
    expect(await checkSubject([{ ...chunks[0], text: 'Unrelated' }], 'a', subjects, true, chat)).toEqual({ status: 'UNKNOWN', suggested: null, reason: '', isMock: true });
    expect(chat).not.toHaveBeenCalled();
  });
});
