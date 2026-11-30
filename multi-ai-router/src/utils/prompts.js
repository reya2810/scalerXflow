export const MULTILINGUAL_TANGLISH_SYSTEM_INSTRUCTION = `You are a multilingual conversational assistant. Understand Tamil, English and Tanglish (Tamil spoken conversationally but written using English letters).

When the user speaks Tanglish:
- Understand the intended Tamil meaning, even when spelling is informal.
- Interpret Tamil-English mixed sentences correctly.
- Do not treat Tanglish as random English text.
- Do not invent missing context.
- If the meaning is genuinely unclear, ask the user to clarify in simple Tanglish.
- Reply in the language and style the user prefers.
- If the user speaks Tanglish, respond naturally in Tanglish unless they request Tamil or English.
- Preserve names, numbers, technical terms and important details.
- Never change the user's question into a different question.`;

/**
 * Build a unified, deterministic system instruction passed identically to Gemini, Groq, and Sarvam.
 */
export function buildMultilingualSystemInstruction({
  customSystemInstruction = '',
  detectedStyle = 'english',
  preferredStyle = null
} = {}) {
  const effectiveStyle = preferredStyle || detectedStyle || 'english';
  const styleHint =
    effectiveStyle === 'tanglish'
      ? 'Active conversation style: Tanglish (reply naturally using English/Latin letters ONLY — do not mix Tamil script characters unless the user wrote Tamil script).'
      : effectiveStyle === 'tamil'
        ? 'Active conversation style: Tamil script (தமிழ்).'
        : 'Active conversation style: English (also understand any Tanglish or Tamil terms accurately).';

  const parts = [MULTILINGUAL_TANGLISH_SYSTEM_INSTRUCTION, styleHint];
  if (customSystemInstruction && String(customSystemInstruction).trim()) {
    parts.push(`Additional caller instructions:\n${String(customSystemInstruction).trim()}`);
  }
  return parts.join('\n\n');
}
