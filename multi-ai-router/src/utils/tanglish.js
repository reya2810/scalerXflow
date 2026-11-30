/**
 * Tanglish, Tamil & Mixed-Language Detection + Speech Transcript Inspection.
 * Supports conversational Tamil written in Latin letters (Tanglish), Chennai slang,
 * informal spellings, and Tamil-English mixed speech without corrupting user intent.
 */

const TAMIL_SCRIPT_RE = /[\u0B80-\u0BFF]/;

// Strong Tanglish lexical/colloquial markers (weighted to avoid false positives on pure English)
const TANGLISH_KEYWORDS = new Set([
  'inniki', 'iniki', 'innaiku', 'inaiku', 'innaikki',
  'naethu', 'nethu', 'neththu', 'naalaikku', 'nalaiku', 'naalai',
  'evlo', 'evalo', 'evvalavu', 'eththana', 'ethana', 'epdi', 'eppadi', 'eppo', 'epo',
  'enna', 'ena', 'yenna', 'edhu', 'ethu', 'idhu', 'ithu', 'adhu', 'athu',
  'irukku', 'iruku', 'irukka', 'iruka', 'irukkaa', 'irundha', 'iruntha', 'irukum', 'irukkum',
  'illa', 'illai', 'illainga', 'ille',
  'aachu', 'achu', 'aachaa', 'aagum', 'aaguthu', 'aagiduchu', 'aayiduchu', 'aiduchu',
  'sollu', 'sollunga', 'solren', 'solla',
  'pannu', 'pannunga', 'panren', 'pannalam', 'panrathu', 'pannitta', 'pannitten', 'panna',
  'venum', 'vendaam', 'vendam', 'venuma',
  'kudu', 'kudunga', 'kuduthan', 'kuduthen', 'kuduthachu',
  'vaangu', 'vaanginan', 'vanginan', 'vaanginen', 'vanginen', 'eduthan', 'eduthen',
  'podu', 'podunga', 'pottu', 'poda', 'kaattu', 'kattu', 'paaru', 'parunga',
  'machan', 'macha', 'machaa', 'nanba', 'thala', 'anna', 'akka', 'thambi',
  'seri', 'sari', 'aamam', 'aama', 'ama', 'romba', 'konjam', 'nalla', 'nallaa',
  'thaan', 'than', 'mattum', 'kooda', 'pathi', 'paathi', 'innum', 'ippove', 'ippo', 'ipo',
  'enga', 'inga', 'anga', 'yaaru', 'yaru', 'yaar',
  'kadan', 'baaki', 'kaasu', 'rooba', 'ruba', 'vilai', 'laabam', 'selavu', 'kanakku',
  'kammi', 'kammiya', 'theerndhu', 'mudinchu', 'mudinjiduchu', 'gaali', 'kali',
  'sarakku', 'porul', 'kadai', 'sarkarai', 'arisi', 'ennai', 'paruppu', 'uppu', 'maavu',
  'vanakkam', 'nandri', 'theriyala', 'puriyala', 'puriyuthu', 'varuthu', 'poguthu',
  'pesu', 'pesunga', 'kelu', 'kelunga', 'vaanga', 'ponga', 'vaa', 'vachirukken', 'vachiruken'
]);

const EXPLICIT_TAMIL_REQ_RE = /\b(in\s+tamil|tamil\s*(?:la|il|script|only)|தமிழில்)\b/i;
const EXPLICIT_ENGLISH_REQ_RE = /\b(in\s+english|english\s*(?:la|only|please)|speak\s+english)\b/i;
const EXPLICIT_TANGLISH_REQ_RE = /\b(in\s+tanglish|tanglish\s*(?:la|only))\b/i;

const INCOMPLETE_TRAILING_RE = /\b(?:and|or|to|for|with|from|la|ku|oda|nu|na|ah|eh)\s*$/i;
const NOISE_ONLY_RE = /^(?:(?:uh+|um+|ah+|eh+|hm+|hmm+|[.?!]+)(?:[.?!\s]+|$))+$/i;

export function detectExplicitLanguagePreference(text = '') {
  const s = String(text || '').trim();
  if (!s) return null;
  if (EXPLICIT_TAMIL_REQ_RE.test(s)) return 'tamil';
  if (EXPLICIT_ENGLISH_REQ_RE.test(s)) return 'english';
  if (EXPLICIT_TANGLISH_REQ_RE.test(s)) return 'tanglish';
  return null;
}

/**
 * Detect whether text is pure Tamil script, Tanglish, mixed Tamil-English, or English.
 */
export function detectInputLanguageAndStyle(text, sessionPreference = null) {
  const raw = String(text || '').trim();
  if (!raw) {
    return {
      language: sessionPreference || 'english',
      style: sessionPreference || 'english',
      hasTamilScript: false,
      hasLatinScript: false,
      tanglishHits: [],
      explicitPreference: null
    };
  }

  const hasTamilScript = TAMIL_SCRIPT_RE.test(raw);
  const hasLatinScript = /[A-Za-z]/.test(raw);
  const explicitPreference = detectExplicitLanguagePreference(raw);

  const tokens = raw
    .toLowerCase()
    .replace(/[^a-z0-9\s'-]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);

  const tanglishHits = [];
  for (const tok of tokens) {
    if (TANGLISH_KEYWORDS.has(tok) && !tanglishHits.includes(tok)) {
      tanglishHits.push(tok);
    }
  }

  let style = 'english';
  let language = 'en-IN';

  if (hasTamilScript && hasLatinScript) {
    style = tanglishHits.length > 0 ? 'tanglish' : 'mixed';
    language = explicitPreference === 'tanglish' ? 'tanglish' : 'ta-IN';
  } else if (hasTamilScript) {
    style = 'tamil';
    language = 'ta-IN';
  } else if (tanglishHits.length >= 2 || (tanglishHits.length === 1 && tokens.length <= 5)) {
    style = 'tanglish';
    language = 'tanglish';
  } else if (tanglishHits.length === 1) {
    style = 'tanglish';
    language = 'tanglish';
  } else if (sessionPreference && !explicitPreference) {
    // Follow-ups like "What about tomorrow?" or "2 packets?" preserve conversational Tanglish context if active
    style = sessionPreference === 'tamil' ? 'tamil' : sessionPreference === 'tanglish' ? 'tanglish' : 'english';
    language = style === 'tamil' ? 'ta-IN' : style === 'tanglish' ? 'tanglish' : 'en-IN';
  }

  if (explicitPreference === 'tamil') {
    style = 'tamil';
    language = 'ta-IN';
  } else if (explicitPreference === 'english') {
    style = 'english';
    language = 'en-IN';
  } else if (explicitPreference === 'tanglish') {
    style = 'tanglish';
    language = 'tanglish';
  }

  return {
    language,
    style,
    hasTamilScript,
    hasLatinScript,
    tanglishHits,
    explicitPreference
  };
}

/**
 * Inspect an STT or user transcript before sending it to the AI provider.
 * Preserves the original meaning; flags clipped/low-confidence transcripts honestly.
 */
export function inspectSpeechTranscript({ prompt, sttMeta = null } = {}) {
  const originalTranscript = String(prompt ?? '').trim();
  const confidence = typeof sttMeta?.confidence === 'number' ? sttMeta.confidence : null;
  const isFinal = sttMeta?.isFinal !== false;

  const issues = [];
  if (!originalTranscript) {
    issues.push('empty_transcript');
  } else if (NOISE_ONLY_RE.test(originalTranscript)) {
    issues.push('noise_only_transcript');
  }

  if (confidence !== null && confidence < 0.45) {
    issues.push('low_confidence_stt');
  }

  const wordCount = originalTranscript ? originalTranscript.split(/\s+/).length : 0;
  if (originalTranscript && wordCount === 1 && originalTranscript.length <= 2 && !/^ok$/i.test(originalTranscript)) {
    issues.push('too_short_fragment');
  }

  if (!isFinal || (wordCount >= 2 && INCOMPLETE_TRAILING_RE.test(originalTranscript) && confidence !== null && confidence < 0.6)) {
    issues.push('incomplete_transcript');
  }

  return {
    originalTranscript,
    isComplete: issues.length === 0,
    needsClarification: issues.includes('low_confidence_stt') || issues.includes('noise_only_transcript') || issues.includes('too_short_fragment') || issues.includes('incomplete_transcript'),
    issues,
    confidence,
    speechLang: sttMeta?.speechLang || null
  };
}
