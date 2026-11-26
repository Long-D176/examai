import { describe, expect, it } from 'vitest';
import { mockCandidates, validateCandidate } from './ai';
describe('AI candidate contract', () => {
  it('accepts mock success payloads', () => expect(validateCandidate(mockCandidates(1)[0]).errors).toBeUndefined());
  it('rejects malformed payloads', () => expect(validateCandidate({ wrong: true }).errors).toContain('empty_question'));
  it('rejects duplicate options', () => expect(validateCandidate({ question: 'Q', options: ['A', 'A', 'C', 'D'], answer: 0 }).errors).toContain('duplicate_options'));
});
