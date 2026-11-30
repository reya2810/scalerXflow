const ABBREVIATIONS = new Set([
  'dr',
  'mr',
  'mrs',
  'ms',
  'prof',
  'sr',
  'jr',
  'st',
  'no',
  'rs',
  'vs',
  'etc',
  'e.g',
  'i.e',
  'a.m',
  'p.m'
]);

/**
 * Incrementally extract complete spoken sentences from a streaming text buffer.
 * Preserves decimals (12.5, ₹49.99), abbreviations (Dr., Rs.), and numbered bullets (1. )
 * until a genuine sentence boundary followed by whitespace/newline occurs.
 */
export function extractCompleteSentences(buffer = '') {
  const input = String(buffer || '');
  if (!input) {
    return { sentences: [], remainder: '' };
  }

  const sentences = [];
  let start = 0;

  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];

    if (ch === '\n') {
      const candidate = input.slice(start, i).trim();
      if (candidate) {
        sentences.push(candidate);
      }
      start = i + 1;
      continue;
    }

    if (ch !== '.' && ch !== '!' && ch !== '?' && ch !== '।' && ch !== '॥') {
      continue;
    }

    const prev = i > 0 ? input[i - 1] : '';
    const next = i + 1 < input.length ? input[i + 1] : '';

    // Never split decimals like 12.50 or ₹45.99
    if (ch === '.' && /\d/.test(prev) && /\d/.test(next)) {
      continue;
    }

    // Wait for lookahead if '.' is currently the last buffered character
    if (i === input.length - 1) {
      continue;
    }

    // Consume trailing quotes/brackets attached to sentence punctuation
    let endIdx = i + 1;
    while (endIdx < input.length && /["')\]}]/.test(input[endIdx])) {
      endIdx += 1;
    }

    // Require whitespace or end-of-line after punctuation before finalizing sentence
    if (endIdx < input.length && !/\s/.test(input[endIdx])) {
      continue;
    }

    // Skip numbered list markers like "1. " or "2. " right after boundary
    const slice = input.slice(start, endIdx).trim();
    if (ch === '.' && /^(?:\d{1,2})\.$/.test(slice)) {
      continue;
    }

    // Skip known short abbreviations like "Dr." or "Rs."
    if (ch === '.') {
      const wordMatch = input.slice(start, i).match(/([A-Za-z.]+)$/);
      const token = wordMatch ? wordMatch[1].toLowerCase() : '';
      if (ABBREVIATIONS.has(token)) {
        continue;
      }
    }

    if (slice) {
      sentences.push(slice);
      start = endIdx;
      while (start < input.length && input[start] === ' ') {
        start += 1;
      }
      i = start - 1;
    }
  }

  return {
    sentences,
    remainder: input.slice(start)
  };
}
