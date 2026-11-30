import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config/env.js';
import { createLogger } from '../src/logger.js';
import { createAIRouter } from '../src/router/ai-router.js';
import { extractCompleteSentences } from '../src/utils/sentence-stream.js';
import {
  parseSseEventsFromChunk,
  SentenceAudioQueue,
  VOICE_STATES,
  VoiceAgentController
} from '../public/voice-agent.js';

function buildStreamTestApp({ providerOverrides = {}, envOverrides = {} } = {}) {
  const config = loadConfig({
    loadDotenv: false,
    env: {
      NODE_ENV: 'test',
      GEMINI_API_KEY: 'test-gem-key-123456',
      GROQ_API_KEY: 'test-groq-key-123456',
      SARVAM_API_KEY: 'test-sarvam-key-123456',
      GEMINI_MODEL: 'gemini-3.5-flash-lite',
      GROQ_MODEL: 'openai/gpt-oss-20b',
      SARVAM_MODEL: 'sarvam-105b',
      REQUEST_TIMEOUT_MS: '200',
      PROVIDER_COOLDOWN_MS: '0',
      LOG_LEVEL: 'silent',
      ...envOverrides
    }
  });
  const logger = createLogger({ level: 'silent' });
  const makeProvider = (name, model, overrides = {}) => ({
    name,
    model,
    configured: true,
    generate: vi.fn(async () => ({ provider: name, model, text: `${name} ok.` })),
    generateStream: vi.fn(async function* () {
      yield { provider: name, model, text: `Hello from ${name}. ` };
      yield { provider: name, model, text: 'Price is ₹49.50 today! All set.' };
    }),
    ...overrides
  });

  const providers = {
    gemini: makeProvider('gemini', config.GEMINI_MODEL, providerOverrides.gemini),
    groq: makeProvider('groq', config.GROQ_MODEL, providerOverrides.groq),
    sarvam: makeProvider('sarvam', config.SARVAM_MODEL, providerOverrides.sarvam)
  };
  const router = createAIRouter({ config, providers, logger });
  const { app } = createApp({ config, router, logger });
  return { app, router, providers };
}

describe('Sentence extraction and streaming SSE endpoint', () => {
  it('preserves currency decimals and extracts complete sentences incrementally', () => {
    const first = extractCompleteSentences('Vanakkam! Price is ₹49.');
    expect(first.sentences).toEqual(['Vanakkam!']);
    expect(first.remainder).toBe('Price is ₹49.');

    const second = extractCompleteSentences(`${first.remainder}50 today. Next?`);
    expect(second.sentences).toEqual(['Price is ₹49.50 today.']);
    expect(second.remainder).toBe('Next?');
  });

  it('streams SSE meta, plan, start latency, deltas, sentences, and done events', async () => {
    const { app } = buildStreamTestApp();
    const res = await request(app)
      .post('/api/chat/stream')
      .send({ prompt: 'Hello voice assistant', conversationId: 'sse-conv-1' });

    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('text/event-stream');
    const parsed = parseSseEventsFromChunk('', res.text);
    const names = parsed.events.map((e) => e.event);
    expect(names).toContain('meta');
    expect(names).toContain('plan');
    expect(names).toContain('start');
    expect(names).toContain('delta');
    expect(names).toContain('sentence');
    expect(names).toContain('done');

    const sentences = parsed.events.filter((e) => e.event === 'sentence').map((e) => e.data.sentence);
    expect(sentences).toEqual(['Hello from gemini.', 'Price is ₹49.50 today!', 'All set.']);

    const doneEvt = parsed.events.find((e) => e.event === 'done');
    expect(doneEvt.data.provider).toBe('gemini');
    expect(typeof doneEvt.data.firstTokenLatencyMs).toBe('number');
    expect(typeof doneEvt.data.totalResponseMs).toBe('number');
  });

  it('serves Siri Voice UI on GET /voice while keeping JSON GET / for API clients', async () => {
    const { app } = buildStreamTestApp();
    const apiRes = await request(app).get('/').set('Accept', 'application/json');
    expect(apiRes.status).toBe(200);
    expect(apiRes.body.service).toBe('multi-ai-router');

    const uiRes = await request(app).get('/voice');
    expect(uiRes.status).toBe(200);
    expect(uiRes.text).toContain('Multi-AI Voice Agent');
    expect(uiRes.text).toContain('voiceOrb');
  });
});

describe('Streaming fallback lock, timeouts, abort, multilingual context, and agent confirmation', () => {
  it('falls back to Groq when Gemini fails or times out before the first token', async () => {
    const { router, providers } = buildStreamTestApp({
      providerOverrides: {
        gemini: {
          generateStream: vi.fn(async function* ({ signal }) {
            await new Promise((resolve, reject) => {
              const t = setTimeout(resolve, 500);
              signal?.addEventListener('abort', () => {
                clearTimeout(t);
                const err = new Error('Timed out');
                err.name = 'AbortError';
                reject(err);
              });
            });
            yield { text: 'Too late' };
          })
        }
      },
      envOverrides: { REQUEST_TIMEOUT_MS: '110' }
    });

    const events = [];
    const done = await router.streamAI(
      { prompt: 'Inniki rate enna?' },
      { onEvent: (e) => events.push(e) }
    );
    expect(done.provider).toBe('groq');
    expect(done.fallbackUsed).toBe(true);
    expect(providers.groq.generateStream).toHaveBeenCalledTimes(1);
    expect(events.some((e) => e.type === 'sentence')).toBe(true);
  });

  it('NEVER switches providers or concatenates partial answers once first token is delivered', async () => {
    const { router, providers } = buildStreamTestApp({
      providerOverrides: {
        gemini: {
          generateStream: vi.fn(async function* () {
            yield { provider: 'gemini', model: 'gemini-3.5-flash-lite', text: 'Vanakkam! ' };
            const err = new Error('Connection reset mid-stream');
            err.status = 503;
            throw err;
          })
        }
      }
    });

    await expect(router.streamAI({ prompt: 'Vanakkam sir' })).rejects.toMatchObject({
      code: 'MIDSTREAM_INTERRUPTED'
    });
    expect(providers.groq.generateStream).not.toHaveBeenCalled();
    expect(providers.sarvam.generateStream).not.toHaveBeenCalled();
  });

  it('cancels active stream immediately via AbortController without falling back', async () => {
    const controller = new AbortController();
    const { router, providers } = buildStreamTestApp({
      providerOverrides: {
        gemini: {
          generateStream: vi.fn(async function* ({ signal }) {
            yield { text: 'First chunk. ' };
            controller.abort(new Error('Barge-in'));
            if (signal?.aborted) {
              const e = new Error('Aborted');
              e.name = 'AbortError';
              throw e;
            }
          })
        }
      }
    });

    await expect(
      router.streamAI({ prompt: 'Explain today sales' }, { signal: controller.signal })
    ).rejects.toMatchObject({ code: 'REQUEST_ABORTED' });
    expect(providers.groq.generateStream).not.toHaveBeenCalled();
  });

  it('preserves Tamil/Tanglish context across conversation turns and gates sensitive memory clearing behind confirmation', async () => {
    const seenPrompts = [];
    const { router } = buildStreamTestApp({
      providerOverrides: {
        gemini: {
          generateStream: vi.fn(async function* ({ prompt, systemInstruction }) {
            seenPrompts.push({ prompt, systemInstruction });
            yield { text: 'Seri, 2 packet biscuit add panniten.' };
          })
        }
      }
    });

    const convId = 'tanglish-ctx-99';
    await router.streamAI({ prompt: 'Inniki rate romba kammiya irukka?', conversationId: convId });
    await router.streamAI({ prompt: 'Adhula 2 packet kodu', conversationId: convId });
    expect(seenPrompts[1].systemInstruction).toContain('Tanglish');

    // Sensitive clear memory requires confirmation first
    const confirmPrompt = await router.streamAI({
      prompt: 'Clear my conversation history',
      conversationId: convId
    });
    expect(confirmPrompt.requiresConfirmation).toBe(true);
    expect(confirmPrompt.provider).toBe('agent_tool');

    // Execute once confirmed and verify verified:true
    const cleared = await router.streamAI({
      prompt: 'Clear my conversation history',
      conversationId: convId,
      confirmAction: true
    });
    expect(cleared.requiresConfirmation).toBe(false);
    expect(cleared.verified).toBe(true);
  });
});

describe('Frontend VoiceAgentController FSM, ordered TTS queue, barge-in, and cleanup', () => {
  it('plays multi-chunk sentences sequentially without overlap and resumes hands-free listening', async () => {
    const playLog = [];
    const activeAudio = [];
    const fakeCreateAudio = (url) => {
      const audioObj = {
        url,
        muted: false,
        paused: false,
        play: () => {
          playLog.push(`start:${url}`);
          activeAudio.push(audioObj);
          setTimeout(() => {
            if (!audioObj.paused && audioObj.onended) {
              playLog.push(`end:${url}`);
              audioObj.onended();
            }
          }, 15);
          return Promise.resolve();
        },
        pause: () => {
          audioObj.paused = true;
        }
      };
      return audioObj;
    };

    let urlCounter = 0;
    const states = [];
    const queue = new SentenceAudioQueue({
      fetchFn: vi.fn(async () => ({ ok: true, blob: async () => new Blob(['wav']) })),
      createAudioFn: fakeCreateAudio,
      createObjectUrlFn: () => `blob:chunk-${++urlCounter}`,
      revokeObjectUrlFn: (u) => playLog.push(`revoke:${u}`)
    });

    const sseBody = new ReadableStream({
      start(controller) {
        const enc = new TextEncoder();
        controller.enqueue(
          enc.encode(
            'event: start\ndata: {"provider":"gemini","model":"gemini-3.5-flash-lite","firstTokenLatencyMs":12}\n\n' +
              'event: sentence\ndata: {"sentence":"Sentence one.","index":0,"detectedStyle":"english"}\n\n' +
              'event: sentence\ndata: {"sentence":"Sentence two.","index":1,"detectedStyle":"english"}\n\n' +
              'event: done\ndata: {"text":"Sentence one. Sentence two.","provider":"gemini","firstTokenLatencyMs":12,"totalResponseMs":35}\n\n'
          )
        );
        controller.close();
      }
    });

    const agent = new VoiceAgentController({
      audioQueue: queue,
      fetchFn: vi.fn(async () => ({ ok: true, status: 200, body: sseBody })),
      onStateChange: (s) => states.push(s.state)
    });
    queue.onSpeakingStart = () => agent.transition(VOICE_STATES.SPEAKING);
    queue.onSpeakingEnd = () => {
      if (agent.continuousMode && !agent.muted) agent.transition(VOICE_STATES.LISTENING);
    };

    agent.startContinuousMode();
    await agent.submitUtterance('How is today going?');
    await new Promise((r) => setTimeout(r, 80));

    expect(playLog).toEqual([
      'start:blob:chunk-1',
      'end:blob:chunk-1',
      'revoke:blob:chunk-1',
      'start:blob:chunk-2',
      'end:blob:chunk-2',
      'revoke:blob:chunk-2'
    ]);
    expect(states[0]).toBe(VOICE_STATES.LISTENING);
    expect(states).toContain(VOICE_STATES.PROCESSING);
    expect(states).toContain(VOICE_STATES.THINKING);
    expect(states).toContain(VOICE_STATES.SPEAKING);
    expect(states[states.length - 1]).toBe(VOICE_STATES.LISTENING);
  });

  it('handles barge-in interruption immediately: stops audio, cancels queue & abort controllers, and cleans up on endVoiceMode', () => {
    const canceledUrls = [];
    const pausedFlags = [];
    const queue = new SentenceAudioQueue({
      fetchFn: vi.fn(() => new Promise(() => {})),
      createAudioFn: (src) => ({
        src,
        play: () => Promise.resolve(),
        pause: () => pausedFlags.push(src)
      }),
      createObjectUrlFn: () => 'blob:active-audio',
      revokeObjectUrlFn: (u) => canceledUrls.push(u)
    });

    const states = [];
    const agent = new VoiceAgentController({
      audioQueue: queue,
      fetchFn: vi.fn(() => new Promise(() => {})),
      onStateChange: (s) => states.push(s.state)
    });

    agent.startContinuousMode();
    agent.transition(VOICE_STATES.SPEAKING);
    queue.activeRequestId = 'req-active';
    queue.currentAudio = { pause: () => pausedFlags.push('stopped'), src: 'x' };
    queue.currentUrl = 'blob:active-audio';
    queue.queue.push({ sentence: 'Remaining chunk', epoch: queue.epoch, controller: new AbortController() });

    const interrupted = agent.handleBargeIn();
    expect(interrupted).toBe(true);
    expect(pausedFlags).toContain('stopped');
    expect(canceledUrls).toContain('blob:active-audio');
    expect(queue.queue.length).toBe(0);
    expect(states).toContain(VOICE_STATES.INTERRUPTED);
    expect(states[states.length - 1]).toBe(VOICE_STATES.LISTENING);

    agent.endVoiceMode();
    expect(agent.continuousMode).toBe(false);
    expect(agent.state).toBe(VOICE_STATES.IDLE);
  });
});
