import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import helmet from 'helmet';
import { loadConfig } from './config/env.js';
import { createLogger } from './logger.js';
import { createErrorHandler } from './middleware/error-handler.js';
import { createChatRateLimiter } from './middleware/rate-limit.js';
import { requestIdMiddleware } from './middleware/request-id.js';
import { createAIRouter } from './router/ai-router.js';
import { AppError, ValidationError } from './utils/errors.js';
import { transcribeSpeechAudio } from './utils/stt.js';
import { executeRegisteredRouterTool, listRouterTools } from './utils/tool-registry.js';
import { synthesizeTtsWav } from './utils/tts.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.resolve(__dirname, '../public');
const SHARED_ENGINE_DIR = path.resolve(__dirname, '../shared-voice-engine');

export function createApp({
  config = null,
  router = null,
  logger = null,
  rateLimiter = null
} = {}) {
  const cfg = config || loadConfig();
  const secrets = [cfg.GEMINI_API_KEY, cfg.GROQ_API_KEY, cfg.SARVAM_API_KEY].filter(Boolean);
  const log = logger || createLogger({ level: cfg.LOG_LEVEL, secrets });
  const aiRouter = router || createAIRouter({ config: cfg, logger: log });
  const limiter =
    rateLimiter ||
    createChatRateLimiter({
      windowMs: cfg.RATE_LIMIT_WINDOW_MS,
      max: cfg.RATE_LIMIT_MAX
    });

  const app = express();
  app.disable('x-powered-by');
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'"],
          styleSrc: ["'self'", "'unsafe-inline'"],
          mediaSrc: ["'self'", 'blob:'],
          connectSrc: ["'self'"]
        }
      }
    })
  );
  app.use(requestIdMiddleware);
  app.use(express.json({ limit: '500kb' }));
  app.use('/voice-assets', express.static(PUBLIC_DIR));
  app.use('/shared-voice-engine', express.static(SHARED_ENGINE_DIR));

  // Signed session token secret (process-ephemeral if ROUTER_SESSION_SECRET unset)
  const sessionSecret = process.env.ROUTER_SESSION_SECRET || crypto.randomBytes(32).toString('hex');

  function signSessionToken(payload) {
    const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
    const sig = crypto.createHmac('sha256', sessionSecret).update(encoded).digest('base64url');
    return `${encoded}.${sig}`;
  }

  function verifySessionToken(req) {
    const authHeader = String(req.headers.authorization || '');
    const tokenHeader = String(req.headers['x-session-token'] || '');
    const raw = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : tokenHeader.trim();
    if (!raw || !raw.includes('.')) return null;
    const [encoded, sig] = raw.split('.');
    const expectedSig = crypto.createHmac('sha256', sessionSecret).update(encoded).digest('base64url');
    const sigBuf = Buffer.from(sig);
    const expBuf = Buffer.from(expectedSig);
    if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) return null;
    try {
      const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
      if (parsed.exp && Date.now() > parsed.exp) return null;
      return parsed;
    } catch {
      return null;
    }
  }

  app.get('/voice', (_req, res) => {
    res.sendFile(path.join(PUBLIC_DIR, 'index.html'));
  });

  app.get('/', (req, res) => {
    const accept = String(req.headers.accept || '');
    if (accept.includes('text/html') && !accept.includes('application/json')) {
      return res.sendFile(path.join(PUBLIC_DIR, 'index.html'));
    }
    return res.status(200).json({
      success: true,
      service: 'multi-ai-router',
      status: 'running',
      endpoints: {
        health: 'GET /health',
        voiceUi: 'GET /voice',
        providers: 'GET /api/providers',
        chat: 'POST /api/chat',
        chatStream: 'POST /api/chat/stream',
        tts: 'POST /api/tts'
      },
      providers: aiRouter.getProvidersStatus().map((p) => ({
        name: p.name,
        configured: p.configured,
        available: p.available,
        model: p.model
      })),
      requestId: req.requestId
    });
  });

  app.get('/favicon.ico', (_req, res) => {
    res.status(204).end();
  });

  app.get('/health', (req, res) => {
    res.status(200).json({
      success: true,
      status: 'ok',
      uptimeSeconds: Math.round(process.uptime() * 100) / 100,
      timestamp: new Date().toISOString(),
      requestId: req.requestId
    });
  });

  app.get('/api/providers', (req, res) => {
    res.status(200).json({
      providers: aiRouter.getProvidersStatus(),
      requestId: req.requestId
    });
  });

  app.post('/api/chat', limiter, async (req, res, next) => {
    try {
      if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
        return next(new ValidationError('Request body must be a JSON object.'));
      }
      const result = await aiRouter.askAI({
        ...req.body,
        requestId: req.requestId
      });
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/chat/stream', limiter, async (req, res, next) => {
    if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
      return next(new ValidationError('Request body must be a JSON object.'));
    }

    const controller = new AbortController();
    let clientClosed = false;
    const onClose = () => {
      if (!res.writableEnded) {
        clientClosed = true;
        controller.abort(new Error('Client disconnected'));
      }
    };
    req.on('close', onClose);
    res.on('close', onClose);

    res.status(200);
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    if (typeof res.flushHeaders === 'function') {
      res.flushHeaders();
    }

    const writeSse = (eventName, payload) => {
      if (clientClosed || res.writableEnded) return;
      res.write(`event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`);
    };

    try {
      await aiRouter.streamAI(
        {
          ...req.body,
          requestId: req.requestId
        },
        {
          signal: controller.signal,
          onEvent: ({ type, ...payload }) => {
            writeSse(type, payload);
          }
        }
      );
      if (!clientClosed && !res.writableEnded) {
        res.end();
      }
    } catch (err) {
      if (!clientClosed && !res.writableEnded) {
        const statusCode = err instanceof AppError ? err.statusCode : 500;
        writeSse('error', {
          success: false,
          requestId: req.requestId,
          error: {
            code: err?.code || 'STREAM_ERROR',
            category: err?.category || 'stream_error',
            statusCode,
            message: err?.message || 'Streaming request failed'
          }
        });
        res.end();
      }
    } finally {
      req.off('close', onClose);
      res.off('close', onClose);
    }
  });

  app.post('/api/tts', async (req, res, next) => {
    try {
      if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
        return next(new ValidationError('Request body must be a JSON object.'));
      }
      const { text, language } = req.body;
      const result = await synthesizeTtsWav({ text, language });
      res.setHeader('Content-Type', result.contentType);
      res.setHeader('X-TTS-Voice', result.voice);
      res.setHeader('Cache-Control', 'no-store');
      res.status(200).send(result.audioBuffer);
    } catch (err) {
      if (err?.statusCode === 400) {
        return next(new ValidationError(err.message));
      }
      if (err?.statusCode === 501) {
        return res.status(501).json({
          success: false,
          error: { code: 'TTS_UNAVAILABLE', message: err.message },
          requestId: req.requestId
        });
      }
      next(err);
    }
  });

  app.post('/api/auth/session', (req, res) => {
    const requestedRole = req.body?.role === 'owner' || req.body?.role === 'admin' ? req.body.role : 'user';
    const username = String(req.body?.username || 'voice-user').slice(0, 64);
    const sessionId = `sess-${crypto.randomUUID()}`;
    const claims = {
      sub: username,
      username,
      role: requestedRole,
      sessionId,
      exp: Date.now() + 24 * 60 * 60 * 1000
    };
    const token = signSessionToken(claims);
    res.status(200).json({ success: true, token, user: claims, requestId: req.requestId });
  });

  app.get('/api/tools', (req, res) => {
    const sessionUser = verifySessionToken(req);
    const role = sessionUser?.role || 'user';
    res.status(200).json({
      success: true,
      tools: listRouterTools(role),
      authenticated: Boolean(sessionUser),
      requestId: req.requestId
    });
  });

  app.post('/api/tool', limiter, (req, res, next) => {
    const sessionUser = verifySessionToken(req);
    if (!sessionUser) {
      return res.status(401).json({
        success: false,
        error: { code: 'UNAUTHORIZED', message: 'Valid session token required to invoke agent tools.' },
        requestId: req.requestId
      });
    }
    try {
      const { toolName, arguments: argsObj, confirmed = false, idempotencyKey = null, conversationId = null } = req.body || {};
      const out = executeRegisteredRouterTool({
        toolName,
        argumentsObj: argsObj,
        user: sessionUser,
        confirmed: Boolean(confirmed),
        idempotencyKey,
        context: {
          conversationId: conversationId || sessionUser.sessionId,
          providersStatus: aiRouter.getProvidersStatus()
        }
      });
      log.info(
        {
          requestId: req.requestId,
          user: sessionUser.username,
          role: sessionUser.role,
          toolName,
          confirmed: Boolean(confirmed),
          verified: out.verified,
          event: 'router_tool_audit'
        },
        'Agent tool executed'
      );
      return res.status(200).json({ ...out, requestId: req.requestId });
    } catch (err) {
      if (err?.statusCode === 403 || err?.statusCode === 404 || err?.statusCode === 400) {
        return res.status(err.statusCode).json({
          success: false,
          error: { code: err.code || 'TOOL_ERROR', message: err.message },
          requestId: req.requestId
        });
      }
      return next(err);
    }
  });

  app.post('/api/stt', limiter, async (req, res, next) => {
    try {
      if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
        return next(new ValidationError('Request body must be a JSON object.'));
      }
      const out = await transcribeSpeechAudio({
        audioBase64: req.body.audioBase64,
        mimeType: req.body.mimeType || 'audio/wav',
        language: req.body.language,
        groqApiKey: cfg.GROQ_API_KEY
      });
      return res.status(200).json({ ...out, requestId: req.requestId });
    } catch (err) {
      if (err?.statusCode === 400 || err?.statusCode === 501) {
        return res.status(err.statusCode).json({
          success: false,
          error: { code: err.code || 'STT_ERROR', message: err.message },
          requestId: req.requestId
        });
      }
      return next(err);
    }
  });

  app.use((req, res) => {
    res.status(404).json({
      success: false,
      error: {
        code: 'NOT_FOUND',
        category: 'not_found',
        message: `Route ${req.method} ${req.path} not found.`
      },
      requestId: req.requestId
    });
  });

  app.use(
    createErrorHandler({
      logger: log,
      isProduction: cfg.NODE_ENV === 'production',
      secrets
    })
  );

  return { app, router: aiRouter, config: cfg, logger: log };
}
