import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const VOICE_MAP = Object.freeze({
  'en-in': { voice: 'Rishi', rate: '175' },
  english: { voice: 'Rishi', rate: '175' },
  tanglish: { voice: 'Rishi', rate: '172' },
  'ta-in': { voice: 'Vani', rate: '162' },
  tamil: { voice: 'Vani', rate: '162' },
  'hi-in': { voice: 'Lekha', rate: '170' },
  hindi: { voice: 'Lekha', rate: '170' }
});

function sanitizeTextForSpeech(text) {
  return String(text || '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/[*_`#>\[\]()]/g, ' ')
    .replace(/₹\s*([0-9]+(?:\.[0-9]+)?)/g, '$1 rupees ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 600);
}

/**
 * Synthesize spoken WAV audio on macOS using built-in `say` + `afconvert`.
 * Throws a structured error with statusCode 501 on unsupported platforms.
 */
export async function synthesizeTtsWav({ text, language = 'en-IN' } = {}) {
  const cleanText = sanitizeTextForSpeech(text);
  if (!cleanText) {
    const err = new Error('Text for TTS cannot be empty');
    err.statusCode = 400;
    throw err;
  }

  const key = String(language || 'en-IN').trim().toLowerCase();
  const profile = VOICE_MAP[key] || VOICE_MAP['en-in'];
  const id = crypto.randomUUID();
  const aiffPath = path.join(os.tmpdir(), `router-tts-${id}.aiff`);
  const wavPath = path.join(os.tmpdir(), `router-tts-${id}.wav`);

  try {
    await execFileAsync(
      '/usr/bin/say',
      ['-v', profile.voice, '-r', profile.rate, '-o', aiffPath, '--', cleanText],
      { timeout: 12000, maxBuffer: 1024 * 1024 }
    );
    await execFileAsync(
      '/usr/bin/afconvert',
      ['-f', 'WAVE', '-d', 'LEI16@22050', aiffPath, wavPath],
      { timeout: 12000, maxBuffer: 1024 * 1024 }
    );
    const audioBuffer = await fs.readFile(wavPath);
    return {
      audioBuffer,
      voice: profile.voice,
      contentType: 'audio/wav'
    };
  } catch (err) {
    if (err?.code === 'ENOENT') {
      const unsupported = new Error('Server TTS binary unavailable on this OS');
      unsupported.statusCode = 501;
      throw unsupported;
    }
    throw err;
  } finally {
    await fs.unlink(aiffPath).catch(() => {});
    await fs.unlink(wavPath).catch(() => {});
  }
}
