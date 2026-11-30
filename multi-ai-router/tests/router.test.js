import { Writable } from 'node:stream';
import { describe, expect, it, vi } from 'vitest';
import { loadConfig } from '../src/config/env.js';
import { createLogger } from '../src/logger.js';
import { createAIRouter } from '../src/router/ai-router.js';
import { AllProvidersFailedError, ConfigurationError, ProviderError, ValidationError } from '../src/utils/errors.js';

function makeConfig(overrides = {}) {
  return loadConfig({
    loadDotenv: false,
    env: {
      GEMINI_API_KEY: 'AQ.Ab8FAKEGEMINIKEY1234567890',
      GROQ_API_KEY: 'gsk_FAKEGROQKEY12345678901234',
      SARVAM_API_KEY: 'sk_FAKESARVAMKEY1234567890',
      GEMINI_MODEL: 'gemini-2.5-flash',
      GROQ_MODEL: 'llama-3.3-70b-versatile',
      SARVAM_MODEL: 'sarvam-105b',
      REQUEST_TIMEOUT_MS: '150',
      MAX_PROMPT_LENGTH: '200',
      PROVIDER_COOLDOWN_MS: '0',
      PROVIDER_RETRY_COUNT: '0',
      LOG_LEVEL: 'info',
      ...overrides
    }
  });
}

function makeFakeProvider(name, model, impl, configured = true) {
  return {
    name,
    model,
    configured,
    generate: vi.fn(impl)
  };
}

describe('Multi-Provider AI Router', () => {
  it('1. Gemini succeeds without fallback', async () => {
    const cfg = makeConfig();
    const gemini = makeFakeProvider('gemini', cfg.GEMINI_MODEL, async () => ({ provider: 'gemini', model: cfg.GEMINI_MODEL, text: 'Hello from Gemini' }));
    const groq = makeFakeProvider('groq', cfg.GROQ_MODEL, async () => ({ provider: 'groq', model: cfg.GROQ_MODEL, text: 'Hello from Groq' }));
    const sarvam = makeFakeProvider('sarvam', cfg.SARVAM_MODEL, async () => ({ provider: 'sarvam', model: cfg.SARVAM_MODEL, text: 'Hello from Sarvam' }));

    const router = createAIRouter({ config: cfg, providers: { gemini, groq, sarvam } });
    const res = await router.askAI({ prompt: 'Hello' });

    expect(res.success).toBe(true);
    expect(res.provider).toBe('gemini');
    expect(res.fallbackUsed).toBe(false);
    expect(res.text).toBe('Hello from Gemini');
    expect(groq.generate).not.toHaveBeenCalled();
    expect(sarvam.generate).not.toHaveBeenCalled();
  });

  it('2. Gemini returns HTTP 429 and Groq succeeds', async () => {
    const cfg = makeConfig();
    const gemini = makeFakeProvider('gemini', cfg.GEMINI_MODEL, async () => {
      throw new ProviderError('Rate limit', { provider: 'gemini', statusCode: 429, category: 'rate_limit', fallbackable: true });
    });
    const groq = makeFakeProvider('groq', cfg.GROQ_MODEL, async () => ({ provider: 'groq', model: cfg.GROQ_MODEL, text: 'Groq fallback ok' }));
    const sarvam = makeFakeProvider('sarvam', cfg.SARVAM_MODEL, async () => ({ provider: 'sarvam', model: cfg.SARVAM_MODEL, text: 'Sarvam' }));

    const router = createAIRouter({ config: cfg, providers: { gemini, groq, sarvam } });
    const res = await router.askAI({ prompt: 'Test 429' });

    expect(res.provider).toBe('groq');
    expect(res.fallbackUsed).toBe(true);
    expect(res.text).toBe('Groq fallback ok');
    expect(sarvam.generate).not.toHaveBeenCalled();
  });

  it('3. Gemini returns HTTP 503 and Groq succeeds', async () => {
    const cfg = makeConfig();
    const gemini = makeFakeProvider('gemini', cfg.GEMINI_MODEL, async () => {
      throw new ProviderError('Service unavailable', { provider: 'gemini', statusCode: 503, category: 'service_unavailable', fallbackable: true });
    });
    const groq = makeFakeProvider('groq', cfg.GROQ_MODEL, async () => ({ provider: 'groq', model: cfg.GROQ_MODEL, text: 'Groq recovered 503' }));
    const sarvam = makeFakeProvider('sarvam', cfg.SARVAM_MODEL, async () => ({ provider: 'sarvam', model: cfg.SARVAM_MODEL, text: 'Sarvam' }));

    const router = createAIRouter({ config: cfg, providers: { gemini, groq, sarvam } });
    const res = await router.askAI({ prompt: 'Test 503' });

    expect(res.provider).toBe('groq');
    expect(res.fallbackUsed).toBe(true);
  });

  it('4 & 16. Gemini times out, aborts via signal, and Groq succeeds', async () => {
    const cfg = makeConfig({ REQUEST_TIMEOUT_MS: '100' });
    let capturedAborted = false;
    const gemini = makeFakeProvider('gemini', cfg.GEMINI_MODEL, ({ signal }) => {
      return new Promise((_, reject) => {
        signal.addEventListener('abort', () => {
          capturedAborted = true;
          reject(Object.assign(new Error('Aborted'), { name: 'AbortError' }));
        });
      });
    });
    const groq = makeFakeProvider('groq', cfg.GROQ_MODEL, async () => ({ provider: 'groq', model: cfg.GROQ_MODEL, text: 'Groq after timeout' }));
    const sarvam = makeFakeProvider('sarvam', cfg.SARVAM_MODEL, async () => ({ provider: 'sarvam', model: cfg.SARVAM_MODEL, text: 'Sarvam' }));

    const router = createAIRouter({ config: cfg, providers: { gemini, groq, sarvam } });
    const res = await router.askAI({ prompt: 'Slow Gemini prompt' });

    expect(capturedAborted).toBe(true);
    expect(res.provider).toBe('groq');
    expect(res.fallbackUsed).toBe(true);
  });

  it('5. Gemini and Groq fail temporarily and Sarvam succeeds', async () => {
    const cfg = makeConfig();
    const gemini = makeFakeProvider('gemini', cfg.GEMINI_MODEL, async () => {
      throw new ProviderError('Gemini 500', { provider: 'gemini', statusCode: 500, category: 'internal_server_error', fallbackable: true });
    });
    const groq = makeFakeProvider('groq', cfg.GROQ_MODEL, async () => {
      throw new ProviderError('Groq 504', { provider: 'groq', statusCode: 504, category: 'gateway_timeout', fallbackable: true });
    });
    const sarvam = makeFakeProvider('sarvam', cfg.SARVAM_MODEL, async () => ({ provider: 'sarvam', model: cfg.SARVAM_MODEL, text: 'Sarvam third-tier response' }));

    const router = createAIRouter({ config: cfg, providers: { gemini, groq, sarvam } });
    const res = await router.askAI({ prompt: 'Need Sarvam fallback' });

    expect(res.provider).toBe('sarvam');
    expect(res.fallbackUsed).toBe(true);
    expect(res.text).toBe('Sarvam third-tier response');
  });

  it('6. All providers fail -> throws structured AllProvidersFailedError', async () => {
    const cfg = makeConfig();
    const gemini = makeFakeProvider('gemini', cfg.GEMINI_MODEL, async () => {
      throw new ProviderError('Gemini 503', { provider: 'gemini', statusCode: 503, fallbackable: true });
    });
    const groq = makeFakeProvider('groq', cfg.GROQ_MODEL, async () => {
      throw new ProviderError('Groq 429', { provider: 'groq', statusCode: 429, fallbackable: true });
    });
    const sarvam = makeFakeProvider('sarvam', cfg.SARVAM_MODEL, async () => {
      throw new ProviderError('Sarvam 502', { provider: 'sarvam', statusCode: 502, fallbackable: true });
    });

    const router = createAIRouter({ config: cfg, providers: { gemini, groq, sarvam } });
    await expect(router.askAI({ prompt: 'All fail' })).rejects.toBeInstanceOf(AllProvidersFailedError);
  });

  it('7. Gemini returns HTTP 401 -> no fallback happens', async () => {
    const cfg = makeConfig();
    const gemini = makeFakeProvider('gemini', cfg.GEMINI_MODEL, async () => {
      throw new ProviderError('Invalid API key', { provider: 'gemini', statusCode: 401, category: 'authentication_failed', fallbackable: false });
    });
    const groq = makeFakeProvider('groq', cfg.GROQ_MODEL, async () => ({ provider: 'groq', model: cfg.GROQ_MODEL, text: 'Should not run' }));
    const sarvam = makeFakeProvider('sarvam', cfg.SARVAM_MODEL, async () => ({ provider: 'sarvam', model: cfg.SARVAM_MODEL, text: 'Should not run' }));

    const router = createAIRouter({ config: cfg, providers: { gemini, groq, sarvam } });
    await expect(router.askAI({ prompt: 'Bad auth' })).rejects.toMatchObject({ statusCode: 401, fallbackable: false });
    expect(groq.generate).not.toHaveBeenCalled();
    expect(sarvam.generate).not.toHaveBeenCalled();
  });

  it('8. Gemini returns HTTP 400 -> no fallback happens', async () => {
    const cfg = makeConfig();
    const gemini = makeFakeProvider('gemini', cfg.GEMINI_MODEL, async () => {
      throw new ProviderError('Bad request', { provider: 'gemini', statusCode: 400, category: 'invalid_request', fallbackable: false });
    });
    const groq = makeFakeProvider('groq', cfg.GROQ_MODEL, async () => ({ provider: 'groq', model: cfg.GROQ_MODEL, text: 'Should not run' }));
    const sarvam = makeFakeProvider('sarvam', cfg.SARVAM_MODEL, async () => ({ provider: 'sarvam', model: cfg.SARVAM_MODEL, text: 'Should not run' }));

    const router = createAIRouter({ config: cfg, providers: { gemini, groq, sarvam } });
    await expect(router.askAI({ prompt: 'Bad request' })).rejects.toMatchObject({ statusCode: 400, fallbackable: false });
    expect(groq.generate).not.toHaveBeenCalled();
    expect(sarvam.generate).not.toHaveBeenCalled();
  });

  it('9. Groq returns HTTP 429 and Sarvam succeeds', async () => {
    const cfg = makeConfig({ GEMINI_API_KEY: '' });
    const gemini = makeFakeProvider('gemini', cfg.GEMINI_MODEL, async () => ({}), false);
    const groq = makeFakeProvider('groq', cfg.GROQ_MODEL, async () => {
      throw new ProviderError('Groq 429', { provider: 'groq', statusCode: 429, category: 'rate_limit', fallbackable: true });
    });
    const sarvam = makeFakeProvider('sarvam', cfg.SARVAM_MODEL, async () => ({ provider: 'sarvam', model: cfg.SARVAM_MODEL, text: 'Sarvam handled Groq 429' }));

    const router = createAIRouter({ config: cfg, providers: { gemini, groq, sarvam } });
    const res = await router.askAI({ prompt: 'Groq limited' });
    expect(res.provider).toBe('sarvam');
    expect(res.fallbackUsed).toBe(true);
  });

  it('10. Missing Gemini key uses Groq seamlessly', async () => {
    const cfg = makeConfig({ GEMINI_API_KEY: '' });
    const gemini = makeFakeProvider('gemini', cfg.GEMINI_MODEL, async () => ({}), false);
    const groq = makeFakeProvider('groq', cfg.GROQ_MODEL, async () => ({ provider: 'groq', model: cfg.GROQ_MODEL, text: 'Primary configured is Groq' }));
    const sarvam = makeFakeProvider('sarvam', cfg.SARVAM_MODEL, async () => ({}));

    const router = createAIRouter({ config: cfg, providers: { gemini, groq, sarvam } });
    const res = await router.askAI({ prompt: 'Hello' });
    expect(res.provider).toBe('groq');
    expect(res.fallbackUsed).toBe(false);
    expect(gemini.generate).not.toHaveBeenCalled();
  });

  it('11. Missing Groq key skips straight from Gemini to Sarvam', async () => {
    const cfg = makeConfig({ GROQ_API_KEY: '' });
    const gemini = makeFakeProvider('gemini', cfg.GEMINI_MODEL, async () => {
      throw new ProviderError('Gemini down', { provider: 'gemini', statusCode: 503, fallbackable: true });
    });
    const groq = makeFakeProvider('groq', cfg.GROQ_MODEL, async () => ({}), false);
    const sarvam = makeFakeProvider('sarvam', cfg.SARVAM_MODEL, async () => ({ provider: 'sarvam', model: cfg.SARVAM_MODEL, text: 'Sarvam picked up' }));

    const router = createAIRouter({ config: cfg, providers: { gemini, groq, sarvam } });
    const res = await router.askAI({ prompt: 'No groq' });
    expect(res.provider).toBe('sarvam');
    expect(res.fallbackUsed).toBe(true);
    expect(groq.generate).not.toHaveBeenCalled();
  });

  it('12. Missing Sarvam key stops cleanly if Gemini and Groq both fail', async () => {
    const cfg = makeConfig({ SARVAM_API_KEY: '' });
    const gemini = makeFakeProvider('gemini', cfg.GEMINI_MODEL, async () => {
      throw new ProviderError('Gemini down', { provider: 'gemini', statusCode: 503, fallbackable: true });
    });
    const groq = makeFakeProvider('groq', cfg.GROQ_MODEL, async () => {
      throw new ProviderError('Groq down', { provider: 'groq', statusCode: 503, fallbackable: true });
    });
    const sarvam = makeFakeProvider('sarvam', cfg.SARVAM_MODEL, async () => ({}), false);

    const router = createAIRouter({ config: cfg, providers: { gemini, groq, sarvam } });
    await expect(router.askAI({ prompt: 'No sarvam' })).rejects.toBeInstanceOf(AllProvidersFailedError);
    expect(sarvam.generate).not.toHaveBeenCalled();
  });

  it('13. All keys missing throws helpful startup ConfigurationError', () => {
    expect(() =>
      loadConfig({
        loadDotenv: false,
        env: { GEMINI_API_KEY: '', GROQ_API_KEY: '', SARVAM_API_KEY: '' }
      })
    ).toThrow(ConfigurationError);
  });

  it('15. Prompt exceeding MAX_PROMPT_LENGTH throws ValidationError', async () => {
    const cfg = makeConfig({ MAX_PROMPT_LENGTH: '120' });
    const gemini = makeFakeProvider('gemini', cfg.GEMINI_MODEL, async () => ({ provider: 'gemini', model: cfg.GEMINI_MODEL, text: 'ok' }));
    const groq = makeFakeProvider('groq', cfg.GROQ_MODEL, async () => ({}));
    const sarvam = makeFakeProvider('sarvam', cfg.SARVAM_MODEL, async () => ({}));

    const router = createAIRouter({ config: cfg, providers: { gemini, groq, sarvam } });
    await expect(router.askAI({ prompt: 'x'.repeat(121) })).rejects.toBeInstanceOf(ValidationError);
    expect(gemini.generate).not.toHaveBeenCalled();
  });

  it('17. Provider recovery on next request: Gemini recovers automatically after a failure', async () => {
    const cfg = makeConfig({ PROVIDER_COOLDOWN_MS: '0' });
    let callNum = 0;
    const gemini = makeFakeProvider('gemini', cfg.GEMINI_MODEL, async () => {
      callNum += 1;
      if (callNum === 1) {
        throw new ProviderError('Transient spike', { provider: 'gemini', statusCode: 503, fallbackable: true });
      }
      return { provider: 'gemini', model: cfg.GEMINI_MODEL, text: 'Gemini recovered!' };
    });
    const groq = makeFakeProvider('groq', cfg.GROQ_MODEL, async () => ({ provider: 'groq', model: cfg.GROQ_MODEL, text: 'Groq served req 1' }));
    const sarvam = makeFakeProvider('sarvam', cfg.SARVAM_MODEL, async () => ({}));

    const router = createAIRouter({ config: cfg, providers: { gemini, groq, sarvam } });
    const r1 = await router.askAI({ prompt: 'Request 1' });
    const r2 = await router.askAI({ prompt: 'Request 2' });

    expect(r1.provider).toBe('groq');
    expect(r1.fallbackUsed).toBe(true);
    expect(r2.provider).toBe('gemini');
    expect(r2.fallbackUsed).toBe(false);
    expect(r2.text).toBe('Gemini recovered!');
  });

  it('18. Circuit breaker cooldown skips failing provider during cooldown and retries cleanly after expiry', async () => {
    const cfg = makeConfig({ PROVIDER_COOLDOWN_MS: '5000' });
    let fakeNow = 100_000;
    let geminiCalls = 0;
    const gemini = makeFakeProvider('gemini', cfg.GEMINI_MODEL, async () => {
      geminiCalls += 1;
      if (geminiCalls === 1) {
        throw new ProviderError('Rate limit', { provider: 'gemini', statusCode: 429, fallbackable: true });
      }
      return { provider: 'gemini', model: cfg.GEMINI_MODEL, text: 'Gemini back online' };
    });
    const groq = makeFakeProvider('groq', cfg.GROQ_MODEL, async () => ({ provider: 'groq', model: cfg.GROQ_MODEL, text: 'Groq active' }));
    const sarvam = makeFakeProvider('sarvam', cfg.SARVAM_MODEL, async () => ({}));

    const router = createAIRouter({
      config: cfg,
      providers: { gemini, groq, sarvam },
      nowFn: () => fakeNow
    });

    // Request 1: Gemini fails -> enters 5000ms cooldown -> Groq answers
    const r1 = await router.askAI({ prompt: 'Req 1' });
    expect(r1.provider).toBe('groq');
    expect(geminiCalls).toBe(1);

    // Request 2 (2000ms later, still in cooldown): Gemini skipped, Groq answers immediately
    fakeNow += 2000;
    const r2 = await router.askAI({ prompt: 'Req 2' });
    expect(r2.provider).toBe('groq');
    expect(geminiCalls).toBe(1);
    expect(router.getProvidersStatus().find((p) => p.name === 'gemini').available).toBe(false);

    // Request 3 (after cooldown expires): Gemini retried and recovers!
    fakeNow += 4000;
    const r3 = await router.askAI({ prompt: 'Req 3' });
    expect(r3.provider).toBe('gemini');
    expect(r3.fallbackUsed).toBe(false);
    expect(geminiCalls).toBe(2);
    expect(router.getProvidersStatus().find((p) => p.name === 'gemini').available).toBe(true);
  });

  it('20. API keys and raw prompts never appear in Pino logs', async () => {
    const cfg = makeConfig();
    const chunks = [];
    const sink = new Writable({
      write(chunk, _enc, cb) {
        chunks.push(chunk.toString('utf8'));
        cb();
      }
    });
    const secrets = [cfg.GEMINI_API_KEY, cfg.GROQ_API_KEY, cfg.SARVAM_API_KEY];
    const logger = createLogger({ level: 'info', destination: sink, secrets });

    const gemini = makeFakeProvider('gemini', cfg.GEMINI_MODEL, async () => {
      throw new ProviderError(`Leak test ${cfg.GEMINI_API_KEY}`, { provider: 'gemini', statusCode: 401, fallbackable: false });
    });
    const router = createAIRouter({
      config: cfg,
      providers: {
        gemini,
        groq: makeFakeProvider('groq', cfg.GROQ_MODEL, async () => ({})),
        sarvam: makeFakeProvider('sarvam', cfg.SARVAM_MODEL, async () => ({}))
      },
      logger
    });

    await expect(router.askAI({ prompt: 'SECRET_USER_PROMPT_DO_NOT_LOG' })).rejects.toThrow();
    const logOutput = chunks.join('');
    expect(logOutput).not.toContain(cfg.GEMINI_API_KEY);
    expect(logOutput).not.toContain(cfg.GROQ_API_KEY);
    expect(logOutput).not.toContain(cfg.SARVAM_API_KEY);
    expect(logOutput).not.toContain('SECRET_USER_PROMPT_DO_NOT_LOG');
  });
});
