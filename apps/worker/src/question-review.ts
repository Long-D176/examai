import type { CandidatePayload, SlotOutcome } from './generate';
import { correctMuchLonger, normalizeText } from './spec';

// A quote is shown only for an exact match after whitespace normalization.
// The existing retry policy deliberately has a more permissive fuzzy match.
function sourceQuote(value: string, context: string) {
  const quote = normalizeText(value);
  return Array.from(quote).length >= 8 && context.includes(quote)
    ? quote.length > 350 ? quote.slice(0, 350) + '…' : quote
    : null;
}

function comparable(text: string) {
  return normalizeText(text).replace(/→|⇒/gu, '->').replace(/\s*->\s*/gu, '->')
    .replace(/(\d)\s*%/gu, '$1%').replace(/[.!]$/u, '');
}

// Only flag union notation in the context of functional dependencies.
function equivalent(a: string, b: string, question: string) {
  const x = comparable(a), y = comparable(b);
  if (x === y) return true;
  if (!/phụ thuộc hàm|functional dependenc/iu.test(question)) return false;
  const compact = (s: string) => s.replace(/^([A-Z]+)->([A-Z])\s*∪\s*([A-Z])$/u, '$1->$2$3');
  return compact(x) === compact(y);
}

export function questionReview(original: CandidatePayload, shown: CandidatePayload,
  check: SlotOutcome['selfCheck'], enhanced: boolean) {
  const context = normalizeText(original.context);
  const rows = shown.options.map((option, i) => {
    const letter = String.fromCharCode(65 + original.options.indexOf(option));
    const other = check?.checks[letter];
    const chosen = check?.answer === letter;
    const quote = sourceQuote(chosen ? check.evidence : other?.quote ?? '', context);
    const status = chosen ? (check.agrees ? 'KEY' : 'MISMATCH')
      : !other ? 'UNCHECKED' : other.supported ? 'ALTERNATIVE'
      : enhanced && quote ? 'COUNTEREVIDENCE' : 'NOT_CONFIRMED';
    const similar = shown.options.findIndex((candidate, j) => j !== i && equivalent(option, candidate, shown.question));
    return { status, quote, similar: similar < 0 ? null : similar };
  });
  const longKey = correctMuchLonger(shown.options, shown.answer);
  const attention = longKey || rows.some(row => row.similar !== null || row.status === 'UNCHECKED'
    || row.status === 'MISMATCH' || row.status === 'ALTERNATIVE' || (row.status === 'KEY' && !row.quote));
  return { version: 1, enhanced, attention, longKey, rows };
}
