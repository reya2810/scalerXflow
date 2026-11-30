import Groq, { toFile } from 'groq-sdk';

/**
 * Backend Speech-to-Text abstraction supporting Groq Whisper audio transcription
 * when browser Web Speech API is unavailable or disabled.
 */
export async function transcribeSpeechAudio({
  audioBase64,
  mimeType = 'audio/wav',
  language = undefined,
  groqApiKey = ''
} = {}) {
  if (!groqApiKey) {
    const err = new Error('Backend STT requires GROQ_API_KEY configuration');
    err.statusCode = 501;
    err.code = 'STT_NOT_CONFIGURED';
    throw err;
  }

  const cleanB64 = String(audioBase64 || '').replace(/^data:audio\/[\w.+-]+;base64,/, '').trim();
  if (!cleanB64) {
    const err = new Error('audioBase64 must be a non-empty base64 string');
    err.statusCode = 400;
    err.code = 'INVALID_AUDIO';
    throw err;
  }

  const buf = Buffer.from(cleanB64, 'base64');
  if (buf.length === 0 || buf.length > 5 * 1024 * 1024) {
    const err = new Error('Audio payload must be between 1 byte and 5MB');
    err.statusCode = 400;
    err.code = 'INVALID_AUDIO_SIZE';
    throw err;
  }

  const ext = mimeType.includes('webm') ? 'webm' : mimeType.includes('mp3') ? 'mp3' : 'wav';
  const groq = new Groq({ apiKey: groqApiKey, maxRetries: 0 });
  const file = await toFile(buf, `utterance.${ext}`, { type: mimeType });

  const langHint =
    language && String(language).startsWith('ta')
      ? 'ta'
      : language && String(language).startsWith('en')
        ? 'en'
        : undefined;

  const res = await groq.audio.transcriptions.create({
    file,
    model: 'whisper-large-v3-turbo',
    ...(langHint ? { language: langHint } : {}),
    response_format: 'verbose_json'
  });

  return {
    success: true,
    provider: 'groq_whisper',
    model: 'whisper-large-v3-turbo',
    transcript: String(res?.text || '').trim(),
    language: res?.language || langHint || 'auto',
    durationSeconds: res?.duration ?? null
  };
}
