import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config/env.js';
import { createLogger } from '../src/logger.js';
import { createAIRouter } from '../src/router/ai-router.js';
import { ProviderError } from '../src/utils/errors.js';
import { MULTILINGUAL_TANGLISH_SYSTEM_INSTRUCTION } from '../src/utils/prompts.js';
import { detectInputLanguageAndStyle, inspectSpeechTranscript } from '../src/utils/tanglish.js';

function makeRouterConfig(overrides = {}) {
  return loadConfig({
    loadDotenv: false,
    env: {
      GEMINI_API_KEY: 'AQ.Ab8FAKEGEMINIKEY1234567890',
      GROQ_API_KEY: 'gsk_FAKEGROQKEY12345678901234',
      SARVAM_API_KEY: 'sk_FAKESARVAMKEY1234567890',
      GEMINI_MODEL: 'gemini-3.5-flash-lite',
      GROQ_MODEL: 'openai/gpt-oss-20b',
      SARVAM_MODEL: 'sarvam-105b',
      PROVIDER_COOLDOWN_MS: '0',
      LOG_LEVEL: 'silent',
      ...overrides
    }
  });
}

describe('Tanglish Recognition, Prompt Consistency & Conversation Context', () => {
  it('1. Detects pure Tanglish, Chennai colloquialisms, and Tamil-English mixed sentences', () => {
    const pureTanglish = detectInputLanguageAndStyle('Inniki evening weather epdi irukku machan?');
    expect(pureTanglish.style).toBe('tanglish');
    expect(pureTanglish.language).toBe('tanglish');
    expect(pureTanglish.tanglishHits).toEqual(expect.arrayContaining(['inniki', 'epdi', 'irukku', 'machan']));

    const mixed = detectInputLanguageAndStyle('Server 502 varuthu, என்ன பண்ணலாம்?');
    expect(['tanglish', 'mixed']).toContain(mixed.style);
    expect(mixed.hasTamilScript).toBe(true);
    expect(mixed.hasLatinScript).toBe(true);

    const pureEnglish = detectInputLanguageAndStyle('Explain how load balancers distribute traffic.');
    expect(pureEnglish.style).toBe('english');
    expect(pureEnglish.language).toBe('en-IN');
  });

  it('2. Sends exact required Tanglish system instruction consistently to Gemini, Groq, and Sarvam without altering prompt', async () => {
    const cfg = makeRouterConfig();
    const question = 'Machan Node.js server-la port 3000 EADDRINUSE varuthu, epdi fix panrathu?';

    const capture = [];
    const gemini = {
      name: 'gemini',
      model: cfg.GEMINI_MODEL,
      configured: true,
      generate: vi.fn(async (req) => {
        capture.push({ provider: 'gemini', ...req });
        throw new ProviderError('Rate limit', { provider: 'gemini', statusCode: 429, fallbackable: true });
      })
    };
    const groq = {
      name: 'groq',
      model: cfg.GROQ_MODEL,
      configured: true,
      generate: vi.fn(async (req) => {
        capture.push({ provider: 'groq', ...req });
        throw new ProviderError('Overload', { provider: 'groq', statusCode: 503, fallbackable: true });
      })
    };
    const sarvam = {
      name: 'sarvam',
      model: cfg.SARVAM_MODEL,
      configured: true,
      generate: vi.fn(async (req) => {
        capture.push({ provider: 'sarvam', ...req });
        return {
          provider: 'sarvam',
          model: cfg.SARVAM_MODEL,
          text: 'Machan port 3000-a already vera process use pannudhu. lsof -i :3000 pottu antha PID-a kill pannunga.'
        };
      })
    };

    const router = createAIRouter({ config: cfg, providers: { gemini, groq, sarvam }, logger: createLogger({ level: 'silent' }) });
    const res = await router.askAI({ prompt: question });

    expect(res.provider).toBe('sarvam');
    expect(res.fallbackUsed).toBe(true);
    expect(res.detectedStyle).toBe('tanglish');
    expect(capture).toHaveLength(3);

    // Every provider must receive the EXACT same user question & multilingual Tanglish instructions
    for (const call of capture) {
      expect(call.prompt).toBe(question);
      expect(call.systemInstruction).toContain(MULTILINGUAL_TANGLISH_SYSTEM_INSTRUCTION);
      expect(call.systemInstruction).toContain('Tanglish');
    }
    expect(capture[0].systemInstruction).toBe(capture[1].systemInstruction);
    expect(capture[1].systemInstruction).toBe(capture[2].systemInstruction);
  });

  it('3. Remembers Tanglish conversation context across turns, fallback, and language switches', async () => {
    const cfg = makeRouterConfig();
    let turnNum = 0;

    const gemini = {
      name: 'gemini',
      model: cfg.GEMINI_MODEL,
      configured: true,
      generate: vi.fn(async (req) => {
        turnNum += 1;
        if (turnNum === 2) {
          throw new ProviderError('Gemini timeout', { provider: 'gemini', statusCode: 408, fallbackable: true });
        }
        return {
          provider: 'gemini',
          model: cfg.GEMINI_MODEL,
          text: req.systemInstruction.includes('Tamil script') ? 'சரி, தமிழில் பேசுகிறேன்.' : 'Vanakkam Karthik! Chennai shop-ku stock track pannalam.'
        };
      })
    };
    const groq = {
      name: 'groq',
      model: cfg.GROQ_MODEL,
      configured: true,
      generate: vi.fn(async (req) => {
        return {
          provider: 'groq',
          model: cfg.GROQ_MODEL,
          text: `History count: ${req.history.length}`
        };
      })
    };
    const sarvam = { name: 'sarvam', model: cfg.SARVAM_MODEL, configured: true, generate: vi.fn() };

    const router = createAIRouter({ config: cfg, providers: { gemini, groq, sarvam }, logger: createLogger({ level: 'silent' }) });

    // Turn 1: Tanglish introduction on Gemini
    const r1 = await router.askAI({
      conversationId: 'conv-chennai-1',
      prompt: 'Vanakkam, en peru Karthik, Chennai-la kirana shop vachirukken.'
    });
    expect(r1.provider).toBe('gemini');
    expect(r1.detectedStyle).toBe('tanglish');

    // Turn 2: Follow-up in short wording ("What about GST billing?") when Gemini times out -> Groq gets Turn 1 history + Tanglish preference!
    const r2 = await router.askAI({
      conversationId: 'conv-chennai-1',
      prompt: 'What about GST billing?'
    });
    expect(r2.provider).toBe('groq');
    expect(r2.fallbackUsed).toBe(true);
    expect(r2.detectedStyle).toBe('tanglish');
    expect(groq.generate).toHaveBeenCalledTimes(1);
    const groqArgs = groq.generate.mock.calls[0][0];
    expect(groqArgs.history.length).toBe(2);
    expect(groqArgs.history[0].content).toContain('Karthik');

    // Turn 3: Switch explicitly to Tamil script -> Gemini recovers & responds in Tamil script
    const r3 = await router.askAI({
      conversationId: 'conv-chennai-1',
      prompt: 'Inimel in Tamil pesunga please'
    });
    expect(r3.provider).toBe('gemini');
    expect(r3.detectedStyle).toBe('tamil');
    expect(gemini.generate.mock.calls[2][0].history.length).toBe(4);
  });

  it('4. Detects imperfect / clipped / low-confidence STT transcripts cleanly via API and asks in simple Tanglish', async () => {
    const noisyCheck = inspectSpeechTranscript({ prompt: 'uh hmm...', sttMeta: { confidence: 0.25 } });
    expect(noisyCheck.isComplete).toBe(false);
    expect(noisyCheck.needsClarification).toBe(true);
    expect(noisyCheck.issues).toContain('low_confidence_stt');

    const cfg = makeRouterConfig();
    const gemini = { name: 'gemini', model: cfg.GEMINI_MODEL, configured: true, generate: vi.fn() };
    const router = createAIRouter({
      config: cfg,
      providers: {
        gemini,
        groq: { name: 'groq', model: cfg.GROQ_MODEL, configured: true, generate: vi.fn() },
        sarvam: { name: 'sarvam', model: cfg.SARVAM_MODEL, configured: true, generate: vi.fn() }
      },
      logger: createLogger({ level: 'silent' })
    });
    const { app } = createApp({ config: cfg, router, logger: createLogger({ level: 'silent' }) });

    const res = await request(app)
      .post('/api/chat')
      .send({
        prompt: 'iniki',
        preferredLanguage: 'tanglish',
        sttMeta: { confidence: 0.28, isFinal: false, speechLang: 'en-IN' }
      });

    expect(res.status).toBe(200);
    expect(res.body.clarificationRequired).toBe(true);
    expect(res.body.text).toContain('clear-a');
    expect(gemini.generate).not.toHaveBeenCalled();
  });
});
