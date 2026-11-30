import { createRequire } from 'node:module';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config/env.js';
import { createLogger } from '../src/logger.js';
import { createAIRouter } from '../src/router/ai-router.js';

const require = createRequire(import.meta.url);
const SharedVoice = require('../../shared-voice-engine/index.cjs');

function makeSecuredTestApp() {
  const config = loadConfig({
    loadDotenv: false,
    env: {
      NODE_ENV: 'test',
      GEMINI_API_KEY: 'test-gem-sec-123456',
      GROQ_API_KEY: 'test-groq-sec-123456',
      SARVAM_API_KEY: 'test-sarvam-sec-123456',
      REQUEST_TIMEOUT_MS: '250',
      PROVIDER_COOLDOWN_MS: '0',
      LOG_LEVEL: 'silent'
    }
  });
  const logger = createLogger({ level: 'silent' });
  const providers = {
    gemini: {
      name: 'gemini',
      model: 'gemini-3.5-flash-lite',
      configured: true,
      generate: vi.fn(async () => ({ provider: 'gemini', model: 'gemini-3.5-flash-lite', text: 'Ok.' })),
      generateStream: vi.fn(async function* () {
        yield { provider: 'gemini', model: 'gemini-3.5-flash-lite', text: 'First sentence. Second sentence.' };
      })
    },
    groq: {
      name: 'groq',
      model: 'openai/gpt-oss-20b',
      configured: true,
      generate: vi.fn(async () => ({ provider: 'groq', model: 'openai/gpt-oss-20b', text: 'Groq ok.' }))
    },
    sarvam: {
      name: 'sarvam',
      model: 'sarvam-105b',
      configured: true,
      generate: vi.fn(async () => ({ provider: 'sarvam', model: 'sarvam-105b', text: 'Sarvam ok.' }))
    }
  };
  const router = createAIRouter({ config, providers, logger });
  const { app } = createApp({ config, router, logger });
  return { app, router };
}

describe('Router Security, Permissioned Tool Registry, Idempotency & Telemetry', () => {
  it('enforces authentication (401), argument validation (400), unknown tool blocking (404), confirmation, and idempotency on /api/tool', async () => {
    const { app } = makeSecuredTestApp();

    // Unauthenticated call must fail with 401
    const unauth = await request(app).post('/api/tool').send({ toolName: 'calculate_math', arguments: { expression: '2+2' } });
    expect(unauth.status).toBe(401);

    // Issue signed session token
    const authRes = await request(app).post('/api/auth/session').send({ role: 'owner', username: 'shop-owner' });
    expect(authRes.status).toBe(200);
    const token = authRes.body.token;

    // Unknown/unpermitted tool rejected
    const badTool = await request(app)
      .post('/api/tool')
      .set('Authorization', `Bearer ${token}`)
      .send({ toolName: 'exec_shell', arguments: {} });
    expect(badTool.status).toBe(404);

    // Code injection attempt in math expression rejected cleanly
    const unsafeMath = await request(app)
      .post('/api/tool')
      .set('Authorization', `Bearer ${token}`)
      .send({ toolName: 'calculate_math', arguments: { expression: 'process.exit(1)' } });
    expect(unsafeMath.status).toBe(400);

    // Valid safe math execution
    const mathOk = await request(app)
      .post('/api/tool')
      .set('Authorization', `Bearer ${token}`)
      .send({ toolName: 'calculate_math', arguments: { expression: '(12 + 8) * 3' } });
    expect(mathOk.status).toBe(200);
    expect(mathOk.body.verified).toBe(true);
    expect(mathOk.body.result.result).toBe(60);

    // Sensitive clear_conversation requires confirmation
    const unconfirmed = await request(app)
      .post('/api/tool')
      .set('Authorization', `Bearer ${token}`)
      .send({ toolName: 'clear_conversation', confirmed: false, idempotencyKey: 'clr-1' });
    expect(unconfirmed.status).toBe(200);
    expect(unconfirmed.body.requiresConfirmation).toBe(true);
    expect(unconfirmed.body.status).toBe('confirmation_required');

    // Confirmed + idempotent execution prevents duplicate runs
    const first = await request(app)
      .post('/api/tool')
      .set('Authorization', `Bearer ${token}`)
      .send({ toolName: 'clear_conversation', confirmed: true, idempotencyKey: 'clr-1' });
    expect(first.body.ok).toBe(true);
    expect(first.body.duplicate).toBe(false);

    const dup = await request(app)
      .post('/api/tool')
      .set('Authorization', `Bearer ${token}`)
      .send({ toolName: 'clear_conversation', confirmed: true, idempotencyKey: 'clr-1' });
    expect(dup.body.duplicate).toBe(true);
    expect(dup.body.status).toBe('duplicate_prevented');
  });

  it('attaches structured telemetry on /api/chat and sessionId/turnId across SSE events', async () => {
    const { app } = makeSecuredTestApp();
    const res = await request(app).post('/api/chat').send({ prompt: 'Vanakkam', conversationId: 'tele-conv-1' });
    expect(res.status).toBe(200);
    expect(res.body.telemetry).toMatchObject({
      provider: 'gemini',
      model: 'gemini-3.5-flash-lite',
      sessionId: 'tele-conv-1',
      completionStatus: 'completed',
      timeout: false
    });
    expect(typeof res.body.telemetry.firstTokenLatencyMs).toBe('number');
    expect(typeof res.body.telemetry.totalLatencyMs).toBe('number');
  });
});

describe('Shared Voice Engine: Centralized Mic Arbitration, Recovery, 14-State FSM & Interruption', () => {
  it('enforces single-owner mic locking, handles Chrome transient aborts without infinite retries, and releases on stop', async () => {
    const activeInstances = [];
    let attemptCount = 0;

    class FakeSpeechRecognition {
      constructor() {
        attemptCount += 1;
        this.id = attemptCount;
        this._stopped = false;
      }
      start() {
        activeInstances.push(this.id);
        if (this.id <= 2) {
          this.onerror?.({ error: 'aborted' });
        } else {
          this.onstart?.();
        }
      }
      stop() {
        this._stopped = true;
        this.onend?.();
      }
      abort() {
        this._stopped = true;
        this.onerror?.({ error: 'aborted' });
      }
    }

    const statuses = [];
    const errors = [];
    const mic = new SharedVoice.CentralMicrophoneController({
      speechRecognitionCtor: FakeSpeechRecognition,
      mediaDevices: null,
      onMicStatusChange: (s) => statuses.push(s.status),
      onError: (e) => errors.push(e)
    });

    await mic.startContinuous({ language: 'ta-IN', withMeter: false });
    await new Promise((r) => setTimeout(r, 600));

    // Attempt 1 & 2 aborted -> bounded recovery -> Attempt 3 succeeded!
    expect(statuses).toContain(SharedVoice.MIC_STATUS.RECOVERING);
    expect(statuses).toContain(SharedVoice.MIC_STATUS.LISTENING_CONTINUOUS);
    expect(errors.length).toBe(0);

    // Switching to Push-to-Talk stops continuous owner first before starting new owner
    await mic.startPushToTalk({ language: 'en-IN' });
    expect(statuses[statuses.length - 1]).toBe(SharedVoice.MIC_STATUS.LISTENING_PTT);

    await mic.stopAll();
    expect(statuses[statuses.length - 1]).toBe(SharedVoice.MIC_STATUS.STOPPED);
  });

  it('tracks all subsystem statuses separately and interrupts playback immediately on barge-in', async () => {
    const states = [];
    const subsystemsSeen = [];
    const pausedUrls = [];

    const audioManager = new SharedVoice.AudioPlaybackManager({
      fetchFn: vi.fn(async () => ({ ok: true, blob: async () => new Blob(['wav']) })),
      createAudioFn: (src) => ({
        src,
        muted: false,
        playbackRate: 1,
        play: () => new Promise(() => {}), // stays playing until interrupted
        pause: () => pausedUrls.push(src)
      }),
      createObjectUrlFn: () => 'blob:shared-1',
      revokeObjectUrlFn: vi.fn()
    });

    const fakeMic = {
      muted: false,
      ownerMode: 'continuous',
      setMuted: vi.fn(),
      startContinuous: vi.fn(async () => {}),
      startPushToTalk: vi.fn(async () => {}),
      stopAll: vi.fn(async () => {})
    };

    const orch = new SharedVoice.SiriVoiceOrchestrator({
      audioManager,
      micController: fakeMic,
      fetchFn: vi.fn(async () => ({
        ok: true,
        body: new ReadableStream({
          start(c) {
            c.enqueue(
              new TextEncoder().encode(
                'event: start\ndata: {"provider":"gemini","model":"gemini-3.5-flash-lite"}\n\n' +
                  'event: sentence\ndata: {"sentence":"Playing now.","language":"en-IN"}\n\n' +
                  'event: done\ndata: {"text":"Playing now.","provider":"gemini","telemetry":{"totalLatencyMs":20}}\n\n'
              )
            );
            c.close();
          }
        })
      })),
      onStateChange: (s) => states.push(s.state),
      onSubsystemsChange: (sub) => subsystemsSeen.push(sub)
    });

    await orch.startVoiceSession({ language: 'tanglish' });
    await orch.submitTurn('Inniki sales evlo?');
    await new Promise((r) => setTimeout(r, 30));

    expect(states).toContain(SharedVoice.ORCHESTRATOR_STATES.SPEAKING);
    const interrupted = orch.handleInterruption();
    expect(interrupted).toBe(true);
    expect(pausedUrls).toContain('blob:shared-1');
    expect(states).toContain(SharedVoice.ORCHESTRATOR_STATES.INTERRUPTED);

    const lastSub = subsystemsSeen[subsystemsSeen.length - 1];
    expect(lastSub.ttsStatus.status).toBe(SharedVoice.TTS_STATUS.CANCELLED);
    expect(lastSub.aiProviderStatus.status).toBe('INTERRUPTED');

    await orch.stopVoiceSession();
    expect(orch.state).toBe(SharedVoice.ORCHESTRATOR_STATES.STOPPED);
  });
});
