import { Writable } from 'node:stream';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config/env.js';
import { createLogger } from '../src/logger.js';
import { createAIRouter } from '../src/router/ai-router.js';
import { ProviderError } from '../src/utils/errors.js';

function buildTestApp({ providerMocks = {}, envOverrides = {}, captureLogs = false } = {}) {
  const config = loadConfig({
    loadDotenv: false,
    env: {
      NODE_ENV: 'production',
      GEMINI_API_KEY: 'AQ.Ab8SECRET_GEMINI_TEST_KEY_999',
      GROQ_API_KEY: 'gsk_SECRET_GROQ_TEST_KEY_99999',
      SARVAM_API_KEY: 'sk_SECRET_SARVAM_TEST_KEY_9999',
      GEMINI_MODEL: 'gemini-2.5-flash',
      GROQ_MODEL: 'llama-3.3-70b-versatile',
      SARVAM_MODEL: 'sarvam-105b',
      MAX_PROMPT_LENGTH: '500',
      REQUEST_TIMEOUT_MS: '150',
      PROVIDER_COOLDOWN_MS: '0',
      LOG_LEVEL: 'info',
      ...envOverrides
    }
  });

  const logChunks = [];
  const sink = new Writable({
    write(chunk, _enc, cb) {
      logChunks.push(chunk.toString('utf8'));
      cb();
    }
  });
  const secrets = [config.GEMINI_API_KEY, config.GROQ_API_KEY, config.SARVAM_API_KEY].filter(Boolean);
  const logger = captureLogs
    ? createLogger({ level: 'info', destination: sink, secrets })
    : createLogger({ level: 'silent', secrets });

  const providers = {
    gemini: {
      name: 'gemini',
      model: config.GEMINI_MODEL,
      configured: Boolean(config.GEMINI_API_KEY),
      generate: vi.fn(providerMocks.gemini || (async () => ({ provider: 'gemini', model: config.GEMINI_MODEL, text: 'Gemini API OK' })))
    },
    groq: {
      name: 'groq',
      model: config.GROQ_MODEL,
      configured: Boolean(config.GROQ_API_KEY),
      generate: vi.fn(providerMocks.groq || (async () => ({ provider: 'groq', model: config.GROQ_MODEL, text: 'Groq API OK' })))
    },
    sarvam: {
      name: 'sarvam',
      model: config.SARVAM_MODEL,
      configured: Boolean(config.SARVAM_API_KEY),
      generate: vi.fn(providerMocks.sarvam || (async () => ({ provider: 'sarvam', model: config.SARVAM_MODEL, text: 'Sarvam API OK' })))
    }
  };

  const router = createAIRouter({ config, providers, logger });
  const { app } = createApp({ config, router, logger });
  return { app, config, providers, logChunks };
}

describe('Multi-AI Router HTTP API', () => {
  it('GET / returns router metadata and GET /health returns uptime and requestId with security headers', async () => {
    const { app } = buildTestApp();
    const rootRes = await request(app).get('/');
    expect(rootRes.status).toBe(200);
    expect(rootRes.body.success).toBe(true);
    expect(rootRes.body.service).toBe('multi-ai-router');
    expect(rootRes.body.endpoints.chat).toBe('POST /api/chat');

    const res = await request(app).get('/health');
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.status).toBe('ok');
    expect(typeof res.body.uptimeSeconds).toBe('number');
    expect(res.headers['x-request-id']).toBeTruthy();
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-powered-by']).toBeUndefined();
  });

  it('19. GET /api/providers distinguishes configured vs verified availability and exposes zero secrets', async () => {
    const { app, config } = buildTestApp({
      envOverrides: { SARVAM_API_KEY: '' }
    });
    const resBefore = await request(app).get('/api/providers');
    expect(resBefore.status).toBe(200);
    const byName = Object.fromEntries(resBefore.body.providers.map((p) => [p.name, p]));
    expect(byName.gemini.configured).toBe(true);
    expect(byName.gemini.verified).toBeNull();
    expect(byName.gemini.status).toBe('unverified_configured');
    expect(byName.sarvam.configured).toBe(false);
    expect(byName.sarvam.available).toBe(false);

    // Perform a chat call so gemini becomes verified: true
    await request(app).post('/api/chat').send({ prompt: 'Hello' });
    const resAfter = await request(app).get('/api/providers');
    const serialized = JSON.stringify(resAfter.body);
    expect(resAfter.body.providers.find((p) => p.name === 'gemini').verified).toBe(true);
    expect(resAfter.body.providers.find((p) => p.name === 'gemini').status).toBe('operational');
    expect(serialized).not.toContain(config.GEMINI_API_KEY);
    expect(serialized).not.toContain(config.GROQ_API_KEY);
  });

  it('POST /api/chat returns unified format when fallback occurs', async () => {
    const { app } = buildTestApp({
      providerMocks: {
        gemini: async () => {
          throw new ProviderError('429', { provider: 'gemini', statusCode: 429, fallbackable: true });
        },
        groq: async () => ({
          provider: 'groq',
          model: 'llama-3.3-70b-versatile',
          text: 'Unified Groq fallback answer'
        })
      }
    });

    const res = await request(app)
      .post('/api/chat')
      .send({ prompt: 'Explain AI', systemInstruction: 'Be helpful', temperature: 0.7, maxOutputTokens: 200 });

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      success: true,
      text: 'Unified Groq fallback answer',
      provider: 'groq',
      model: 'llama-3.3-70b-versatile',
      fallbackUsed: true
    });
    expect(typeof res.body.requestId).toBe('string');
  });

  it('14. Invalid request body returns HTTP 400 validation error', async () => {
    const { app } = buildTestApp();
    const emptyRes = await request(app).post('/api/chat').send({ prompt: '   ' });
    expect(emptyRes.status).toBe(400);
    expect(emptyRes.body.success).toBe(false);
    expect(emptyRes.body.error.code).toBe('VALIDATION_ERROR');

    const badFieldRes = await request(app).post('/api/chat').send({ prompt: 'ok', unknownField: 123 });
    expect(badFieldRes.status).toBe(400);
  });

  it('15. Prompt exceeding maximum length via API returns HTTP 400', async () => {
    const { app } = buildTestApp({ envOverrides: { MAX_PROMPT_LENGTH: '100' } });
    const res = await request(app).post('/api/chat').send({ prompt: 'A'.repeat(101) });
    expect(res.status).toBe(400);
    expect(res.body.error.category).toBe('invalid_input');
  });

  it('20. API keys never leak in error responses or structured logs', async () => {
    const { app, config, logChunks } = buildTestApp({
      captureLogs: true,
      providerMocks: {
        gemini: async () => {
          throw new Error(`Upstream failed for key ${config.GEMINI_API_KEY}`);
        },
        groq: async () => {
          throw new Error(`Upstream failed for key ${config.GROQ_API_KEY}`);
        },
        sarvam: async () => {
          throw new Error(`Upstream failed for key ${config.SARVAM_API_KEY}`);
        }
      }
    });

    const res = await request(app).post('/api/chat').send({ prompt: 'Trigger failure log check' });
    expect(res.status).toBe(503);
    const respStr = JSON.stringify(res.body);
    const logsStr = logChunks.join('');
    for (const secret of [config.GEMINI_API_KEY, config.GROQ_API_KEY, config.SARVAM_API_KEY]) {
      expect(respStr).not.toContain(secret);
      expect(logsStr).not.toContain(secret);
    }
    expect(respStr).not.toContain('at ');
  });
});
