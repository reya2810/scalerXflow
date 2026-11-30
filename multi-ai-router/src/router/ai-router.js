import crypto from 'node:crypto';
import { z } from 'zod';
import { loadConfig } from '../config/env.js';
import { createLogger } from '../logger.js';
import { createGeminiProvider } from '../providers/gemini.js';
import { createGroqProvider } from '../providers/groq.js';
import { createSarvamProvider } from '../providers/sarvam.js';
import { AllProvidersFailedError, normalizeProviderError, ProviderError, ValidationError } from '../utils/errors.js';
import { buildMultilingualSystemInstruction } from '../utils/prompts.js';
import { withRetry } from '../utils/retry.js';
import { planAndPrepareAgentExecution } from '../utils/agent-tools.js';
import { extractCompleteSentences } from '../utils/sentence-stream.js';
import { detectInputLanguageAndStyle, inspectSpeechTranscript } from '../utils/tanglish.js';
import { withTimeout } from '../utils/timeout.js';

export const DEFAULT_PRIORITY = Object.freeze(['gemini', 'groq', 'sarvam']);

export function createChatInputSchema(maxPromptLength = 20000) {
  const turnSchema = z.object({
    role: z.enum(['user', 'assistant']),
    content: z.string().trim().min(1).max(maxPromptLength)
  });

  return z
    .object({
      prompt: z
        .string({ required_error: 'prompt must be a non-empty string' })
        .trim()
        .min(1, 'prompt cannot be empty')
        .max(maxPromptLength, `prompt exceeds maximum length of ${maxPromptLength} characters`),
      systemInstruction: z
        .string()
        .trim()
        .max(maxPromptLength, `systemInstruction exceeds maximum length of ${maxPromptLength} characters`)
        .optional(),
      conversationId: z.string().trim().min(1).max(128).optional(),
      history: z.array(turnSchema).max(30).optional(),
      preferredLanguage: z.enum(['auto', 'tamil', 'tanglish', 'english']).optional(),
      sttMeta: z
        .object({
          confidence: z.number().min(0).max(1).optional(),
          isFinal: z.boolean().optional(),
          speechLang: z.string().trim().max(32).optional(),
          alternatives: z.array(z.string().max(maxPromptLength)).max(5).optional()
        })
        .optional(),
      temperature: z.number().min(0).max(2).optional(),
      maxOutputTokens: z.number().int().min(1).max(32768).optional(),
      confirmAction: z.boolean().optional(),
      useTools: z.boolean().optional(),
      requestId: z.string().trim().min(1).max(128).optional()
    })
    .strict();
}

export function createAIRouter({
  config = null,
  providers = null,
  logger = null,
  nowFn = () => Date.now()
} = {}) {
  const cfg = config || loadConfig();
  const secrets = [cfg.GEMINI_API_KEY, cfg.GROQ_API_KEY, cfg.SARVAM_API_KEY].filter(Boolean);
  const log = logger || createLogger({ level: cfg.LOG_LEVEL, secrets });
  const inputSchema = createChatInputSchema(cfg.MAX_PROMPT_LENGTH);

  const registry = providers || {
    gemini: createGeminiProvider({ apiKey: cfg.GEMINI_API_KEY, model: cfg.GEMINI_MODEL, timeoutMs: cfg.REQUEST_TIMEOUT_MS }),
    groq: createGroqProvider({ apiKey: cfg.GROQ_API_KEY, model: cfg.GROQ_MODEL, timeoutMs: cfg.REQUEST_TIMEOUT_MS }),
    sarvam: createSarvamProvider({ apiKey: cfg.SARVAM_API_KEY, model: cfg.SARVAM_MODEL, timeoutMs: cfg.REQUEST_TIMEOUT_MS })
  };

  const conversations = new Map();

  function getOrCreateSession(conversationId) {
    if (!conversationId) return null;
    if (!conversations.has(conversationId)) {
      if (conversations.size >= 200) {
        const oldestKey = conversations.keys().next().value;
        conversations.delete(oldestKey);
      }
      conversations.set(conversationId, { preferredStyle: null, turns: [] });
    }
    return conversations.get(conversationId);
  }

  const healthState = new Map();
  for (const name of DEFAULT_PRIORITY) {
    const prov = registry[name];
    healthState.set(name, {
      name,
      configured: Boolean(prov?.configured),
      model: prov?.model || '',
      cooldownUntil: 0,
      verified: null,
      status: prov?.configured ? 'unverified_configured' : 'not_configured',
      lastErrorCategory: null,
      lastCheckedAt: null
    });
  }

  function isInCooldown(name, currentTime) {
    const st = healthState.get(name);
    return Boolean(st && st.cooldownUntil > currentTime);
  }

  function markSuccess(name, currentTime) {
    const st = healthState.get(name);
    if (!st) return;
    st.cooldownUntil = 0;
    st.verified = true;
    st.status = 'operational';
    st.lastErrorCategory = null;
    st.lastCheckedAt = new Date(currentTime).toISOString();
  }

  function markFailure(name, err, currentTime) {
    const st = healthState.get(name);
    if (!st) return;
    st.verified = false;
    st.lastErrorCategory = err.category || 'provider_error';
    st.lastCheckedAt = new Date(currentTime).toISOString();

    if (!err.fallbackable) {
      st.status = err.category === 'authentication_failed' || err.category === 'permission_denied' ? 'auth_error' : 'config_error';
      return;
    }

    if (cfg.PROVIDER_COOLDOWN_MS > 0) {
      st.cooldownUntil = currentTime + cfg.PROVIDER_COOLDOWN_MS;
      st.status = 'degraded_cooldown';
    } else {
      st.cooldownUntil = 0;
      st.status = 'temporary_error';
    }
  }

  function getProvidersStatus() {
    const now = nowFn();
    return DEFAULT_PRIORITY.map((name) => {
      const st = healthState.get(name);
      const inCooldown = isInCooldown(name, now);
      const cooldownRemainingMs = inCooldown ? Math.max(0, st.cooldownUntil - now) : 0;
      const permanentFailure = st.status === 'auth_error' || st.status === 'config_error';
      const available = Boolean(st.configured && !inCooldown && !permanentFailure);
      const effectiveStatus = !st.configured
        ? 'not_configured'
        : inCooldown
          ? 'degraded_cooldown'
          : st.verified === true
            ? 'operational'
            : st.status;

      return {
        name: st.name,
        model: st.model,
        configured: st.configured,
        available,
        verified: st.verified,
        status: effectiveStatus,
        cooldownRemainingMs,
        lastErrorCategory: st.lastErrorCategory,
        lastCheckedAt: st.lastCheckedAt
      };
    });
  }

  async function prepareChatContext(rawInput) {
    const parsed = inputSchema.safeParse(rawInput ?? {});
    if (!parsed.success) {
      const issues = parsed.error.issues.map((i) => ({
        field: i.path.join('.') || 'body',
        message: i.message
      }));
      throw new ValidationError(`Invalid chat request: ${issues.map((x) => `${x.field}: ${x.message}`).join('; ')}`, issues);
    }

    const {
      prompt,
      systemInstruction,
      conversationId,
      history,
      preferredLanguage,
      sttMeta,
      temperature,
      maxOutputTokens,
      confirmAction = false,
      useTools = true
    } = parsed.data;
    const requestId = parsed.data.requestId || crypto.randomUUID();
    const requestStart = nowFn();

    const session = getOrCreateSession(conversationId);
    const transcriptCheck = inspectSpeechTranscript({ prompt, sttMeta });
    const detection = detectInputLanguageAndStyle(prompt, session?.preferredStyle || null);

    let effectiveStyle = detection.style;
    if (preferredLanguage && preferredLanguage !== 'auto') {
      effectiveStyle = preferredLanguage;
    }
    if (session && (detection.explicitPreference || detection.hasTamilScript || detection.tanglishHits.length > 0 || !session.preferredStyle)) {
      session.preferredStyle = effectiveStyle;
    }

    log.info(
      {
        requestId,
        conversationId: conversationId || null,
        detectedLanguage: detection.language,
        detectedStyle: effectiveStyle,
        tanglishTokenCount: detection.tanglishHits.length,
        transcriptComplete: transcriptCheck.isComplete,
        sttConfidence: transcriptCheck.confidence,
        event: 'transcript_analyzed'
      },
      'Analyzed input language and transcript completeness'
    );
    log.debug(
      {
        requestId,
        originalTranscript: transcriptCheck.originalTranscript,
        detectedLanguage: detection.language,
        tanglishHits: detection.tanglishHits,
        transcriptIssues: transcriptCheck.issues
      },
      'Debug transcript inspection'
    );

    const agentPlan = planAndPrepareAgentExecution({
      prompt: transcriptCheck.originalTranscript,
      detectedStyle: effectiveStyle,
      conversationId,
      session,
      providersStatus: getProvidersStatus(),
      confirmAction,
      useTools
    });

    const activeHistory = Array.isArray(history) && history.length > 0
      ? history
      : session
        ? session.turns.slice(-16)
        : [];

    const combinedCustomInstruction = [systemInstruction || '', agentPlan.toolContext || '']
      .filter(Boolean)
      .join('\n\n');

    const composedSystemInstruction = buildMultilingualSystemInstruction({
      customSystemInstruction: combinedCustomInstruction,
      detectedStyle: detection.style,
      preferredStyle: session?.preferredStyle || effectiveStyle
    });

    return {
      requestId,
      requestStart,
      conversationId,
      session,
      transcriptCheck,
      detection,
      effectiveStyle,
      agentPlan,
      activeHistory,
      composedSystemInstruction,
      temperature,
      maxOutputTokens
    };
  }

  function recordConversationTurns(session, userPrompt, assistantText) {
    if (!session || !assistantText) return;
    session.turns.push({ role: 'user', content: userPrompt });
    session.turns.push({ role: 'assistant', content: assistantText });
    if (session.turns.length > 20) {
      session.turns = session.turns.slice(-20);
    }
  }

  async function askAI(rawInput) {
    const ctx = await prepareChatContext(rawInput);
    const {
      requestId,
      requestStart,
      conversationId,
      session,
      transcriptCheck,
      detection,
      effectiveStyle,
      agentPlan,
      activeHistory,
      composedSystemInstruction,
      temperature,
      maxOutputTokens
    } = ctx;

    if (transcriptCheck.needsClarification) {
      return {
        success: true,
        text: 'Konjam clear-a solla mudiyuma? Neenga sonnadhu sariya kekkala.',
        provider: 'transcript_guard',
        model: 'stt-inspector',
        fallbackUsed: false,
        clarificationRequired: true,
        transcriptIssues: transcriptCheck.issues,
        detectedLanguage: detection.language,
        detectedStyle: effectiveStyle,
        conversationId: conversationId || undefined,
        requestId
      };
    }

    if (agentPlan.directReply) {
      if (!agentPlan.requiresConfirmation) {
        recordConversationTurns(session, transcriptCheck.originalTranscript, agentPlan.directReply);
      }
      return {
        success: true,
        text: agentPlan.directReply,
        provider: 'agent_tool',
        model: agentPlan.toolUsed || 'agent',
        fallbackUsed: false,
        requiresConfirmation: Boolean(agentPlan.requiresConfirmation),
        pendingAction: agentPlan.pendingAction || null,
        toolUsed: agentPlan.toolUsed,
        verified: Boolean(agentPlan.verified),
        plan: agentPlan.plan,
        detectedLanguage: detection.language,
        detectedStyle: effectiveStyle,
        conversationId: conversationId || undefined,
        requestId
      };
    }

    const attemptLog = [];
    const configuredOrder = DEFAULT_PRIORITY.filter((name) => registry[name]?.configured);

    if (configuredOrder.length === 0) {
      throw new AllProvidersFailedError('No configured AI providers available.', []);
    }

    const primaryProvider = configuredOrder[0];

    for (const name of configuredOrder) {
      const now = nowFn();
      if (isInCooldown(name, now)) {
        const remainingMs = Math.max(0, healthState.get(name).cooldownUntil - now);
        log.warn({ requestId, provider: name, cooldownRemainingMs: remainingMs, event: 'provider_skipped_cooldown' }, 'Skipping provider in active cooldown');
        attemptLog.push({
          provider: name,
          skipped: true,
          category: 'cooldown_active',
          statusCode: 503
        });
        continue;
      }

      const provider = registry[name];
      const attemptStart = nowFn();

      log.info({ requestId, provider: name, event: 'provider_attempt' }, 'Attempting AI provider');

      try {
        const result = await withRetry(
          async () =>
            withTimeout(
              ({ signal }) =>
                provider.generate({
                  prompt: transcriptCheck.originalTranscript,
                  history: activeHistory,
                  systemInstruction: composedSystemInstruction,
                  temperature,
                  maxOutputTokens,
                  signal
                }),
              cfg.REQUEST_TIMEOUT_MS,
              { provider: name }
            ),
          {
            maxRetries: cfg.PROVIDER_RETRY_COUNT,
            shouldRetry: (err) => Boolean(err?.fallbackable && err?.retryable)
          }
        );

        const doneTime = nowFn();
        markSuccess(name, doneTime);

        recordConversationTurns(session, transcriptCheck.originalTranscript, result.text);

        const fallbackUsed = name !== primaryProvider;
        const durationMs = Math.max(0, doneTime - requestStart);
        const fallbackReason = attemptLog.length > 0 ? `${attemptLog[0].provider}:${attemptLog[0].category}` : null;

        log.info(
          {
            requestId,
            sessionId: conversationId || null,
            provider: name,
            finalProvider: result.provider,
            model: result.model,
            detectedLanguage: detection.language,
            detectedStyle: effectiveStyle,
            fallbackUsed,
            fallbackReason,
            totalLatencyMs: durationMs,
            completionStatus: 'completed',
            durationMs,
            event: 'provider_success'
          },
          'AI request completed'
        );

        return {
          success: true,
          text: result.text,
          provider: result.provider,
          model: result.model,
          fallbackUsed,
          toolUsed: agentPlan.toolUsed,
          verified: Boolean(agentPlan.verified || true),
          plan: agentPlan.plan.map((s) => ({ ...s, status: 'done' })),
          telemetry: {
            provider: result.provider,
            model: result.model,
            requestId,
            sessionId: conversationId || null,
            firstTokenLatencyMs: durationMs,
            totalLatencyMs: durationMs,
            timeout: false,
            failureReason: null,
            fallbackReason,
            completionStatus: 'completed',
            attempts: attemptLog
          },
          detectedLanguage: detection.language,
          detectedStyle: effectiveStyle,
          ...(conversationId ? { conversationId } : {}),
          requestId
        };
      } catch (err) {
        const normalized = err instanceof ProviderError ? err : normalizeProviderError(name, err);
        const failTime = nowFn();
        markFailure(name, normalized, failTime);

        attemptLog.push({
          provider: name,
          statusCode: normalized.statusCode,
          category: normalized.category,
          fallbackable: normalized.fallbackable
        });

        const failFields = {
          requestId,
          provider: name,
          statusCode: normalized.statusCode,
          errorCategory: normalized.category,
          fallbackable: normalized.fallbackable,
          durationMs: Math.max(0, failTime - attemptStart),
          event: 'provider_failure'
        };

        if (!normalized.fallbackable) {
          log.error(failFields, 'Non-retryable provider error; aborting fallback chain');
          normalized.requestId = requestId;
          throw normalized;
        }

        log.warn({ ...failFields, event: 'provider_fallback' }, 'Temporary provider failure; falling back to next provider');
      }
    }

    const totalDurationMs = Math.max(0, nowFn() - requestStart);
    log.error(
      {
        requestId,
        durationMs: totalDurationMs,
        attempts: attemptLog,
        event: 'all_providers_failed'
      },
      'All configured AI providers failed'
    );

    const err = new AllProvidersFailedError(
      'All configured AI providers failed or are temporarily unavailable. Please try again shortly.',
      attemptLog
    );
    err.requestId = requestId;
    throw err;
  }

  /**
   * Stream AI tokens and incremental sentences over SSE / callbacks with strict
   * first-token fallback lock (never switches providers or concatenates partial
   * responses once any token has started streaming).
   */
  async function streamAI(rawInput, { onEvent = () => {}, signal = undefined } = {}) {
    const ctx = await prepareChatContext(rawInput);
    const {
      requestId,
      requestStart,
      conversationId,
      session,
      transcriptCheck,
      detection,
      effectiveStyle,
      agentPlan,
      activeHistory,
      composedSystemInstruction,
      temperature,
      maxOutputTokens
    } = ctx;

    const sessionId = conversationId || requestId;
    const turnId = `${sessionId}:${requestId}`;
    const emit = (type, payload) => {
      onEvent({ type, sessionId, turnId, ...payload });
    };

    emit('meta', {
      requestId,
      conversationId: conversationId || null,
      detectedLanguage: detection.language,
      detectedStyle: effectiveStyle,
      toolUsed: agentPlan.toolUsed,
      plan: agentPlan.plan
    });

    if (agentPlan.plan?.length) {
      emit('plan', {
        requestId,
        toolUsed: agentPlan.toolUsed,
        verified: Boolean(agentPlan.verified),
        requiresConfirmation: Boolean(agentPlan.requiresConfirmation),
        steps: agentPlan.plan
      });
    }

    const emitImmediateReply = (payload) => {
      const firstTokenLatencyMs = Math.max(0, nowFn() - requestStart);
      emit('start', {
        requestId,
        provider: payload.provider,
        model: payload.model,
        fallbackUsed: false,
        firstTokenLatencyMs
      });
      emit('delta', {
        requestId,
        text: payload.text,
        accumulated: payload.text,
        provider: payload.provider
      });
      emit('sentence', {
        requestId,
        sentence: payload.text,
        index: 0,
        detectedLanguage: detection.language,
        detectedStyle: effectiveStyle
      });
      const totalResponseMs = Math.max(0, nowFn() - requestStart);
      const donePayload = {
        success: true,
        ...payload,
        firstTokenLatencyMs,
        totalResponseMs,
        detectedLanguage: detection.language,
        detectedStyle: effectiveStyle,
        ...(conversationId ? { conversationId } : {}),
        requestId
      };
      emit('done', donePayload);
      return donePayload;
    };

    if (transcriptCheck.needsClarification) {
      return emitImmediateReply({
        text: 'Konjam clear-a solla mudiyuma? Neenga sonnadhu sariya kekkala.',
        provider: 'transcript_guard',
        model: 'stt-inspector',
        fallbackUsed: false,
        clarificationRequired: true,
        transcriptIssues: transcriptCheck.issues
      });
    }

    if (agentPlan.directReply) {
      if (!agentPlan.requiresConfirmation) {
        recordConversationTurns(session, transcriptCheck.originalTranscript, agentPlan.directReply);
      }
      return emitImmediateReply({
        text: agentPlan.directReply,
        provider: 'agent_tool',
        model: agentPlan.toolUsed || 'agent',
        fallbackUsed: false,
        requiresConfirmation: Boolean(agentPlan.requiresConfirmation),
        pendingAction: agentPlan.pendingAction || null,
        toolUsed: agentPlan.toolUsed,
        verified: Boolean(agentPlan.verified),
        plan: agentPlan.plan
      });
    }

    const attemptLog = [];
    const configuredOrder = DEFAULT_PRIORITY.filter((name) => registry[name]?.configured);

    if (configuredOrder.length === 0) {
      throw new AllProvidersFailedError('No configured AI providers available.', []);
    }

    const primaryProvider = configuredOrder[0];

    for (const name of configuredOrder) {
      if (signal?.aborted) {
        const abortErr = new ProviderError('Streaming request aborted by caller', {
          provider: name,
          statusCode: 499,
          category: 'aborted',
          fallbackable: false,
          retryable: false,
          code: 'REQUEST_ABORTED'
        });
        abortErr.requestId = requestId;
        throw abortErr;
      }

      if (isInCooldown(name, nowFn())) {
        attemptLog.push({ provider: name, skipped: true, reason: 'cooldown' });
        continue;
      }

      const provider = registry[name];
      const attemptStart = nowFn();
      let firstTokenYielded = false;
      let firstTokenLatencyMs = null;
      let fullText = '';
      let sentenceBuffer = '';
      let sentenceIndex = 0;
      let activeModel = provider.model;

      try {
        await withTimeout(
          async ({ signal: timeoutSignal }) => {
            if (typeof provider.generateStream === 'function') {
              const stream = provider.generateStream({
                prompt: transcriptCheck.originalTranscript,
                history: activeHistory,
                systemInstruction: composedSystemInstruction,
                temperature,
                maxOutputTokens,
                signal: timeoutSignal
              });

              for await (const chunk of stream) {
                if (signal?.aborted || timeoutSignal.aborted) {
                  if (signal?.aborted) {
                    const abortErr = new Error('Stream aborted');
                    abortErr.name = 'AbortError';
                    throw abortErr;
                  }
                  break;
                }
                const delta = String(chunk?.text || '');
                if (!delta) continue;
                if (chunk?.model) activeModel = chunk.model;

                if (!firstTokenYielded) {
                  firstTokenYielded = true;
                  firstTokenLatencyMs = Math.max(0, nowFn() - requestStart);
                  emit('start', {
                    requestId,
                    provider: name,
                    model: activeModel,
                    fallbackUsed: name !== primaryProvider,
                    firstTokenLatencyMs
                  });
                }

                fullText += delta;
                sentenceBuffer += delta;
                emit('delta', {
                  requestId,
                  text: delta,
                  accumulated: fullText,
                  provider: name
                });

                const { sentences, remainder } = extractCompleteSentences(sentenceBuffer);
                sentenceBuffer = remainder;
                for (const sentence of sentences) {
                  emit('sentence', {
                    requestId,
                    sentence,
                    index: sentenceIndex,
                    detectedLanguage: detection.language,
                    detectedStyle: effectiveStyle
                  });
                  sentenceIndex += 1;
                }
              }
            } else {
              const single = await provider.generate({
                prompt: transcriptCheck.originalTranscript,
                history: activeHistory,
                systemInstruction: composedSystemInstruction,
                temperature,
                maxOutputTokens,
                signal: timeoutSignal
              });
              activeModel = single.model || activeModel;
              const text = String(single.text || '');
              if (text) {
                firstTokenYielded = true;
                firstTokenLatencyMs = Math.max(0, nowFn() - requestStart);
                emit('start', {
                  requestId,
                  provider: name,
                  model: activeModel,
                  fallbackUsed: name !== primaryProvider,
                  firstTokenLatencyMs
                });
                fullText = text;
                sentenceBuffer = text;
                emit('delta', {
                  requestId,
                  text,
                  accumulated: fullText,
                  provider: name
                });
                const { sentences, remainder } = extractCompleteSentences(sentenceBuffer);
                sentenceBuffer = remainder;
                for (const sentence of sentences) {
                  emit('sentence', {
                    requestId,
                    sentence,
                    index: sentenceIndex,
                    detectedLanguage: detection.language,
                    detectedStyle: effectiveStyle
                  });
                  sentenceIndex += 1;
                }
              }
            }
          },
          cfg.REQUEST_TIMEOUT_MS,
          { provider: name, parentSignal: signal }
        );

        const trailing = sentenceBuffer.trim();
        if (trailing) {
          emit('sentence', {
            requestId,
            sentence: trailing,
            index: sentenceIndex,
            detectedLanguage: detection.language,
            detectedStyle: effectiveStyle
          });
          sentenceIndex += 1;
        }

        const finalText = fullText.trim();
        if (!finalText) {
          throw new ProviderError(`${name} returned an empty stream`, {
            provider: name,
            statusCode: 502,
            category: 'empty_response',
            fallbackable: !firstTokenYielded,
            retryable: false,
            code: 'EMPTY_RESPONSE'
          });
        }

        const doneTime = nowFn();
        markSuccess(name, doneTime);
        recordConversationTurns(session, transcriptCheck.originalTranscript, finalText);

        const fallbackUsed = name !== primaryProvider;
        const totalResponseMs = Math.max(0, doneTime - requestStart);
        const fallbackReason = attemptLog.length > 0 ? `${attemptLog[0].provider}:${attemptLog[0].category}` : null;
        const telemetry = {
          provider: name,
          model: activeModel,
          requestId,
          sessionId,
          turnId,
          firstTokenLatencyMs,
          totalLatencyMs: totalResponseMs,
          timeout: false,
          failureReason: null,
          fallbackReason,
          completionStatus: 'completed',
          attempts: attemptLog
        };

        log.info(
          {
            requestId,
            sessionId,
            turnId,
            provider: name,
            finalProvider: name,
            model: activeModel,
            detectedLanguage: detection.language,
            detectedStyle: effectiveStyle,
            fallbackUsed,
            fallbackReason,
            firstTokenLatencyMs,
            totalResponseMs,
            completionStatus: 'completed',
            event: 'provider_stream_success'
          },
          'AI streaming request completed'
        );

        const donePayload = {
          success: true,
          text: finalText,
          provider: name,
          model: activeModel,
          fallbackUsed,
          firstTokenLatencyMs,
          totalResponseMs,
          telemetry,
          toolUsed: agentPlan.toolUsed,
          verified: true,
          plan: agentPlan.plan.map((s) => ({ ...s, status: 'done' })),
          detectedLanguage: detection.language,
          detectedStyle: effectiveStyle,
          ...(conversationId ? { conversationId } : {}),
          requestId
        };
        emit('done', donePayload);
        return donePayload;
      } catch (err) {
        if (signal?.aborted) {
          const abortErr = new ProviderError('Streaming request aborted by caller', {
            provider: name,
            statusCode: 499,
            category: 'aborted',
            fallbackable: false,
            retryable: false,
            code: 'REQUEST_ABORTED'
          });
          abortErr.requestId = requestId;
          throw abortErr;
        }

        const normalized = err instanceof ProviderError ? err : normalizeProviderError(name, err);
        const failTime = nowFn();
        markFailure(name, normalized, failTime);

        attemptLog.push({
          provider: name,
          statusCode: normalized.statusCode,
          category: normalized.category,
          fallbackable: normalized.fallbackable,
          midStream: firstTokenYielded
        });

        // Strict mid-answer consistency lock: NEVER switch providers or concatenate
        // partial answers from another provider once any token has been delivered.
        if (firstTokenYielded) {
          log.error(
            {
              requestId,
              provider: name,
              statusCode: normalized.statusCode,
              errorCategory: normalized.category,
              durationMs: Math.max(0, failTime - attemptStart),
              event: 'provider_midstream_failure'
            },
            'Mid-stream provider failure after first token; halting without cross-provider concatenation'
          );
          const lockedErr = new ProviderError(
            `${name} stream interrupted after partial response delivery; retrying cleanly from the start is required.`,
            {
              provider: name,
              statusCode: normalized.statusCode || 502,
              category: normalized.category || 'stream_interrupted',
              fallbackable: false,
              retryable: true,
              code: 'MIDSTREAM_INTERRUPTED'
            }
          );
          lockedErr.requestId = requestId;
          throw lockedErr;
        }

        if (!normalized.fallbackable) {
          normalized.requestId = requestId;
          throw normalized;
        }

        log.warn(
          {
            requestId,
            provider: name,
            statusCode: normalized.statusCode,
            errorCategory: normalized.category,
            event: 'provider_stream_fallback'
          },
          'Pre-token provider failure; falling back before first token'
        );
      }
    }

    const allFailedErr = new AllProvidersFailedError(
      'All configured AI providers failed or are temporarily unavailable. Please try again shortly.',
      attemptLog
    );
    allFailedErr.requestId = requestId;
    throw allFailedErr;
  }

  return {
    askAI,
    streamAI,
    getProvidersStatus,
    config: cfg
  };
}

let defaultRouterInstance = null;

export function askAI(input) {
  if (!defaultRouterInstance) {
    defaultRouterInstance = createAIRouter();
  }
  return defaultRouterInstance.askAI(input);
}

export function resetDefaultRouter() {
  defaultRouterInstance = null;
}
