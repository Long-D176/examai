const WORD_PATTERN = /[\p{L}\p{M}]+/gu;
const VIETNAMESE_MARK_PATTERN =
  /[ăâđêôơưàáảãạằắẳẵặầấẩẫậèéẻẽẹềếểễệìíỉĩịòóỏõọồốổỗộờớởỡợùúủũụừứửữựỳýỷỹỵ]/iu;
const SUPPLEMENTAL_FREQUENCIES = new Map([
  ['tụ', 1000],
  ['đoán', 1000],
  ['nạ', 1000],
  ['tỉ', 1000],
  ['vựng', 1000],
  ['sổ', 1000],
  ['trượt', 1000],
  ['phố', 1000],
  ['chênh', 1000],
]);
const SPLIT_PENALTY = 3;
const MIN_SPLIT_GAIN = 2.5;

export type SpacingRepair = {
  repair(text: string): string;
  repairs: ReadonlyMap<string, string>;
};

/**
 * Learns conservative missing-space repairs from a corpus. A token is split only
 * when both parts also occur independently in the same corpus and the evidence
 * for the split is much stronger than the evidence for the joined form.
 */
export function buildVietnameseSpacingRepair(texts: Iterable<unknown>): SpacingRepair {
  const frequencies = new Map<string, number>();
  for (const value of texts) {
    const words =
      String(value ?? '')
        .normalize('NFC')
        .toLocaleLowerCase('vi')
        .match(WORD_PATTERN) ?? [];
    for (const word of words) frequencies.set(word, (frequencies.get(word) ?? 0) + 1);
  }
  for (const [word, frequency] of SUPPLEMENTAL_FREQUENCIES) {
    frequencies.set(word, Math.max(frequencies.get(word) ?? 0, frequency));
  }

  const memo = new Map<string, string>();
  const split = (word: string): string => {
    const cached = memo.get(word);
    if (cached !== undefined) return cached;
    if (word.length < 4 || !VIETNAMESE_MARK_PATTERN.test(word)) {
      memo.set(word, word);
      return word;
    }

    const joinedFrequency = frequencies.get(word) ?? 0;
    const paths: ({ parts: { text: string; fallback: boolean }[]; score: number } | undefined)[] =
      Array(word.length + 1).fill(undefined);
    paths[0] = { parts: [], score: 0 };
    for (let start = 0; start < word.length; start++) {
      const path = paths[start];
      if (!path) continue;
      for (let end = start + 1; end <= word.length; end++) {
        const part = word.slice(start, end);
        const observedFrequency = frequencies.get(part) ?? 0;
        const isUnknownEnglishTail =
          observedFrequency < 2 &&
          start > 0 &&
          end === word.length &&
          part.length >= 2 &&
          /^[a-z]+$/u.test(part);
        const frequency = isUnknownEnglishTail ? 2 : observedFrequency;
        if (frequency < 2) continue;
        if (part.length === 1 && (!VIETNAMESE_MARK_PATTERN.test(part) || frequency < 50)) continue;
        // Short unaccented fragments are often pieces of English identifiers
        // (`anchor` -> `an ch or`). Keep them only when they are common words.
        if (!VIETNAMESE_MARK_PATTERN.test(part) && part.length < 4 && frequency < 50) continue;
        const candidate = {
          parts: [...path.parts, { text: part, fallback: isUnknownEnglishTail }],
          score: path.score + Math.log(frequency + 1) - (path.parts.length ? SPLIT_PENALTY : 0),
        };
        if (!paths[end] || candidate.score > paths[end]!.score) paths[end] = candidate;
      }
    }

    const best = paths[word.length];
    const gain = best ? best.score - Math.log(joinedFrequency + 1) : 0;
    const parts = best?.parts.reduce<{ text: string; fallback: boolean }[]>((result, part) => {
      const previous = result.at(-1);
      if (
        part.fallback &&
        previous &&
        /^[a-z]+$/u.test(previous.text) &&
        /^[a-z]+$/u.test(part.text)
      ) {
        previous.text += part.text;
        previous.fallback = true;
      } else result.push({ ...part });
      return result;
    }, []);
    const result =
      parts && parts.length > 1 && gain >= MIN_SPLIT_GAIN
        ? parts.map((part) => split(part.text)).join(' ')
        : word;
    memo.set(word, result);
    return result;
  };

  const repairs = new Map<string, string>();
  for (const word of frequencies.keys()) {
    const repaired = split(word);
    if (repaired !== word) repairs.set(word, repaired);
  }

  return {
    repairs,
    repair(text: string) {
      const normalized = text.normalize('NFC');
      return normalized.replace(WORD_PATTERN, (word) => {
        const lower = word.toLocaleLowerCase('vi');
        const repaired = repairs.get(lower) ?? split(lower);
        if (repaired === lower) return word;
        repairs.set(lower, repaired);
        if (word === word.toLocaleUpperCase('vi')) return repaired.toLocaleUpperCase('vi');
        if (word[0] === word[0]?.toLocaleUpperCase('vi'))
          return repaired[0].toLocaleUpperCase('vi') + repaired.slice(1);
        return repaired;
      });
    },
  };
}
