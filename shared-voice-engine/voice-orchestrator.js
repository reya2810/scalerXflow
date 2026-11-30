/**
 * Shared Siri-Style Voice Agent Orchestrator
 * Implements full state machine, interruption manager, streaming SSE parser,
 * and 5 distinct subsystem status channels:
 * - microphoneStatus
 * - aiProviderStatus
 * - toolExecutionStatus
 * - ttsStatus
 * - sessionStatus
 */
(function (root, factory) {
  const sessionMod = typeof require === 'function' ? require('./voice-session-manager.js') : root.SharedVoiceEngine;
  const micMod = typeof require === 'function' ? require('./microphone-controller.js') : root.SharedVoiceEngine;
  const audioMod = typeof require === 'function' ? require('./audio-playback-manager.js') : root.SharedVoiceEngine;
  const api = factory(sessionMod, micMod, audioMod);
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  root.SharedVoiceEngine = Object.assign(root.SharedVoiceEngine || {}, api);
})(typeof globalThis !== 'undefined' ? globalThis : window, function (sessionMod, micMod, audioMod) {
  'use strict';

  const ORCHESTRATOR_STATES = Object.freeze({
    IDLE: 'IDLE',
    LISTENING: 'LISTENING',
    TRANSCRIBING: 'TRANSCRIBING',
    UNDERSTANDING: 'UNDERSTANDING',
    PROCESSING: 'UNDERSTANDING',
    THINKING: 'THINKING',
    EXECUTING_TOOLS: 'EXECUTING_TOOLS',
    VERIFYING: 'VERIFYING',
    SPEAKING: 'SPEAKING',
    INTERRUPTED: 'INTERRUPTED',
    WAITING_FOR_CONFIRMATION: 'WAITING_FOR_CONFIRMATION',
    RECOVERING: 'RECOVERING',
    ERROR: 'ERROR',
    STOPPED: 'STOPPED'
  });

  function parseSseChunk(buffer, chunkText) {
    const combined = `${buffer || ''}${chunkText || ''}`;
    const blocks = combined.split(/\r?\n\r?\n/);
    const remainder = blocks.pop() ?? '';
    const events = [];

    for (const block of blocks) {
      if (!block.trim()) continue;
      let eventName = 'message';
      const dataLines = [];
      for (const line of block.split(/\r?\n/)) {
        if (line.startsWith('event:')) {
          eventName = line.slice(6).trim();
        } else if (line.startsWith('data:')) {
          dataLines.push(line.slice(5).trim());
        }
      }
      if (dataLines.length > 0) {
        const raw = dataLines.join('\n');
        try {
          events.push({ event: eventName, data: JSON.parse(raw) });
        } catch {
          events.push({ event: eventName, data: { text: raw } });
        }
      }
    }
    return { events, remainder };
  }

  class SiriVoiceOrchestrator {
    constructor({
      streamEndpoint = '/api/chat/stream',
      ttsEndpoint = '/api/tts',
      buildStreamBody = null,
      buildTtsBody = null,
      fetchFn = typeof fetch === 'function' ? fetch.bind(globalThis) : null,
      micController = null,
      audioManager = null,
      onStateChange = () => {},
      onSubsystemsChange = () => {},
      onTranscript = () => {},
      onAiChunk = () => {},
      onPlanUpdate = () => {},
      onTelemetry = () => {},
      onHistoryChange = () => {},
      onConfirmationRequired = () => {},
      onFinalResult = () => {}
    } = {}) {
      this.streamEndpoint = streamEndpoint;
      this.buildStreamBody =
        buildStreamBody ||
        (({ transcript, turnMeta, preferredLanguage, confirmAction, extra }) => ({
          prompt: transcript,
          conversationId: turnMeta.conversationId,
          preferredLanguage,
          confirmAction: Boolean(confirmAction),
          useTools: true,
          requestId: turnMeta.requestId,
          ...extra
        }));
      this.fetchFn = fetchFn;

      this.onStateChange = onStateChange;
      this.onSubsystemsChange = onSubsystemsChange;
      this.onTranscript = onTranscript;
      this.onAiChunk = onAiChunk;
      this.onPlanUpdate = onPlanUpdate;
      this.onTelemetry = onTelemetry;
      this.onHistoryChange = onHistoryChange;
      this.onConfirmationRequired = onConfirmationRequired;
      this.onFinalResult = onFinalResult;

      this.session = new sessionMod.VoiceSessionManager();
      this.state = ORCHESTRATOR_STATES.IDLE;
      this.preferredLanguage = 'auto';
      this.activeAbort = null;
      this.activeTurn = null;
      this.awaitingConfirmation = false;
      this.history = [];

      this.subsystems = {
        microphoneStatus: { status: 'IDLE', detail: 'Ready' },
        aiProviderStatus: { status: 'IDLE', detail: 'Standby' },
        toolExecutionStatus: { status: 'IDLE', detail: 'Idle' },
        ttsStatus: { status: 'IDLE', detail: 'Ready' },
        sessionStatus: { status: 'IDLE', detail: 'Not started' }
      };

      this.audioManager =
        audioManager ||
        new audioMod.AudioPlaybackManager({
          ttsEndpoint,
          buildRequestBody: buildTtsBody || undefined,
          fetchFn: this.fetchFn
        });
      const prevTtsChange = this.audioManager.onTtsStatusChange;
      const prevSpeakStart = this.audioManager.onSpeakingStart;
      const prevSpeakEnd = this.audioManager.onSpeakingEnd;
      this.audioManager.onTtsStatusChange = (tts) => {
        if (typeof prevTtsChange === 'function') prevTtsChange(tts);
        this.#updateSubsystem('ttsStatus', tts.status, tts.detail);
      };
      this.audioManager.onSpeakingStart = (rid) => {
        if (typeof prevSpeakStart === 'function') prevSpeakStart(rid);
        if (this.state !== ORCHESTRATOR_STATES.INTERRUPTED && this.state !== ORCHESTRATOR_STATES.STOPPED) {
          this.transition(ORCHESTRATOR_STATES.SPEAKING, 'Speaking response');
        }
      };
      this.audioManager.onSpeakingEnd = (rid) => {
        if (typeof prevSpeakEnd === 'function') prevSpeakEnd(rid);
        if (this.session.stopped || !this.session.active) {
          if (this.state === ORCHESTRATOR_STATES.SPEAKING) {
            this.transition(
              this.awaitingConfirmation ? ORCHESTRATOR_STATES.WAITING_FOR_CONFIRMATION : ORCHESTRATOR_STATES.IDLE,
              this.awaitingConfirmation ? 'Awaiting confirmation' : 'Ready'
            );
          }
          return;
        }
        if (this.awaitingConfirmation) {
          this.transition(ORCHESTRATOR_STATES.WAITING_FOR_CONFIRMATION, 'Confirm action to proceed');
          return;
        }
        if (!this.micController.muted && this.micController.ownerMode === 'continuous') {
          this.transition(ORCHESTRATOR_STATES.LISTENING, 'Listening...');
          this.micController.startContinuous({ language: this.preferredLanguage }).catch(() => {});
        } else {
          this.transition(ORCHESTRATOR_STATES.IDLE, 'Ready');
        }
      };

      this.micController =
        micController ||
        new micMod.CentralMicrophoneController({
          onMicStatusChange: (m) => {
            this.#updateSubsystem('microphoneStatus', m.status, m.message);
            if (m.status === micMod.MIC_STATUS.RECOVERING) {
              this.transition(ORCHESTRATOR_STATES.RECOVERING, m.message);
            } else if (m.status === micMod.MIC_STATUS.DENIED) {
              this.transition(ORCHESTRATOR_STATES.ERROR, m.message);
            }
          },
          onInterim: (txt) => {
            this.transition(ORCHESTRATOR_STATES.TRANSCRIBING, 'Transcribing speech...');
            this.onTranscript({ text: txt, isFinal: false });
          },
          onFinalTranscript: ({ transcript, confidence, speechLang }) => {
            this.submitTurn(transcript, {
              sttMeta: { confidence, isFinal: true, speechLang }
            }).catch(() => {});
          },
          onBargeInDetected: () => {
            this.handleInterruption();
          }
        });
    }

    #updateSubsystem(key, status, detail) {
      this.subsystems[key] = { status, detail };
      this.onSubsystemsChange({ ...this.subsystems });
    }

    transition(nextState, detail = '') {
      if (!ORCHESTRATOR_STATES[nextState]) {
        throw new Error(`Invalid orchestrator state: ${nextState}`);
      }
      this.state = nextState;
      this.onStateChange({
        state: nextState,
        detail,
        sessionId: this.session.sessionId,
        active: this.session.active,
        muted: this.micController.muted,
        subsystems: { ...this.subsystems }
      });
      return this.state;
    }

    async startVoiceSession({ language = this.preferredLanguage } = {}) {
      this.preferredLanguage = language;
      const sid = this.session.startSession();
      this.#updateSubsystem('sessionStatus', 'ACTIVE', `Session ${sid}`);
      this.transition(ORCHESTRATOR_STATES.LISTENING, 'Hands-free voice session started');
      await this.micController.startContinuous({ language });
      return sid;
    }

    async startPushToTalk({ language = this.preferredLanguage } = {}) {
      this.preferredLanguage = language;
      const sid = this.session.startSession();
      this.#updateSubsystem('sessionStatus', 'PTT', `Push-to-talk (${sid})`);
      this.transition(ORCHESTRATOR_STATES.LISTENING, 'Push-to-talk listening...');
      await this.micController.startPushToTalk({ language });
      return sid;
    }

    async stopVoiceSession() {
      this.session.stopSession();
      this.awaitingConfirmation = false;
      this.abortActiveRequest();
      this.audioManager.cancelAll();
      await this.micController.stopAll();
      this.#updateSubsystem('sessionStatus', 'STOPPED', 'Voice session ended');
      this.#updateSubsystem('aiProviderStatus', 'IDLE', 'Cancelled/Stopped');
      this.transition(ORCHESTRATOR_STATES.STOPPED, 'Voice session stopped');
    }

    setMuted(muted) {
      this.micController.setMuted(muted);
      this.audioManager.setMuted(muted);
    }

    abortActiveRequest() {
      if (this.activeAbort) {
        try {
          this.activeAbort.abort(new Error('Interrupted by user'));
        } catch {}
        this.activeAbort = null;
      }
    }

    /**
     * Immediate barge-in interruption handler: stops TTS playback,
     * cancels pending chunks, aborts active stream, and marks turn interrupted.
     */
    handleInterruption() {
      const interruptible =
        this.state === ORCHESTRATOR_STATES.SPEAKING ||
        this.state === ORCHESTRATOR_STATES.THINKING ||
        this.state === ORCHESTRATOR_STATES.EXECUTING_TOOLS ||
        this.state === ORCHESTRATOR_STATES.VERIFYING ||
        this.state === ORCHESTRATOR_STATES.UNDERSTANDING;

      if (!interruptible) return false;

      if (this.activeTurn) {
        this.session.markInterrupted(this.activeTurn.turnId);
      }
      this.abortActiveRequest();
      this.audioManager.cancelAll();
      this.#updateSubsystem('aiProviderStatus', 'INTERRUPTED', 'Previous response aborted');
      this.transition(ORCHESTRATOR_STATES.INTERRUPTED, 'Interrupted — listening to new request');
      if (this.session.active && !this.micController.muted) {
        this.transition(ORCHESTRATOR_STATES.LISTENING, 'Listening after interruption');
      }
      return true;
    }

    async submitTurn(transcript, { confirmAction = false, sttMeta = null, extra = {} } = {}) {
      const clean = String(transcript || '').trim();
      if (!clean) return null;

      if (this.activeTurn) {
        this.session.markInterrupted(this.activeTurn.turnId);
      }
      this.abortActiveRequest();
      this.audioManager.cancelAll({ silent: true });

      const turnMeta = this.session.beginTurn(extra.requestId || null);
      this.activeTurn = turnMeta;
      const controller = typeof AbortController === 'function' ? new AbortController() : null;
      this.activeAbort = controller;

      this.onTranscript({ text: clean, isFinal: true, turnMeta });
      this.history.push({ role: 'user', content: clean, turnId: turnMeta.turnId });
      if (this.history.length > 40) this.history = this.history.slice(-40);
      this.onHistoryChange([...this.history]);

      this.transition(ORCHESTRATOR_STATES.UNDERSTANDING, 'Analyzing intent & language');
      this.#updateSubsystem('aiProviderStatus', 'CONNECTING', 'Dispatching to AI router');
      this.#updateSubsystem('toolExecutionStatus', 'PENDING', 'Planning steps');
      this.audioManager.startTurn(turnMeta.requestId);

      try {
        const res = await this.fetchFn(this.streamEndpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...(extra.authHeaders || {}) },
          signal: controller?.signal,
          body: JSON.stringify(
            this.buildStreamBody({
              transcript: clean,
              turnMeta,
              preferredLanguage: this.preferredLanguage,
              confirmAction,
              sttMeta,
              extra
            })
          )
        });

        if (!res.ok || !res.body || typeof res.body.getReader !== 'function') {
          this.#updateSubsystem('aiProviderStatus', 'ERROR', `HTTP ${res.status}`);
          throw new Error(`AI stream failed with HTTP ${res.status}`);
        }

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let sseBuf = '';
        let accumulated = '';
        let finalPayload = null;
        let activeLang = this.preferredLanguage;

        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          if (!this.session.isRequestCurrent(turnMeta.requestId, turnMeta.turnId)) {
            try {
              await reader.cancel();
            } catch {}
            return null;
          }

          const { events, remainder } = parseSseChunk(sseBuf, decoder.decode(value, { stream: true }));
          sseBuf = remainder;

          for (const { event, data } of events) {
            if (!this.session.isRequestCurrent(turnMeta.requestId, turnMeta.turnId)) return null;

            if (event === 'meta') {
              if (data.detectedStyle) activeLang = data.detectedStyle;
              if (data.plan) this.onPlanUpdate(data.plan);
            } else if (event === 'status' && data.stage) {
              if (ORCHESTRATOR_STATES[data.stage]) {
                this.transition(ORCHESTRATOR_STATES[data.stage], data.detail || data.stage);
              }
            } else if (event === 'plan') {
              this.transition(ORCHESTRATOR_STATES.EXECUTING_TOOLS, data.toolUsed || data.tool_used || 'Running tools');
              this.#updateSubsystem('toolExecutionStatus', 'RUNNING', data.toolUsed || data.tool_used || 'Planning');
              this.onPlanUpdate(data.steps || []);
            } else if (event === 'start') {
              this.transition(ORCHESTRATOR_STATES.THINKING, `Streaming via ${data.provider}`);
              this.#updateSubsystem(
                'aiProviderStatus',
                'STREAMING',
                `${data.provider} (${data.model || 'default'})`
              );
              this.onTelemetry(data);
            } else if (event === 'delta') {
              accumulated = data.accumulated || `${accumulated}${data.text || ''}`;
              this.onAiChunk({ text: accumulated, isFinal: false });
            } else if (event === 'sentence' && data.sentence) {
              this.transition(ORCHESTRATOR_STATES.SPEAKING, 'Speaking response');
              this.audioManager.enqueueSentence({
                sentence: data.sentence,
                requestId: turnMeta.requestId,
                language: data.detectedStyle || data.language || activeLang || 'en-IN'
              });
            } else if (event === 'final' || event === 'done') {
              finalPayload = data;
              accumulated = data.text || data.speech_text || accumulated;
              this.onAiChunk({ text: accumulated, isFinal: true });
              if (data.plan || data.plan_steps) this.onPlanUpdate(data.plan || data.plan_steps);
              if (data.telemetry || data.provider) this.onTelemetry(data.telemetry || data);
              this.#updateSubsystem(
                'toolExecutionStatus',
                data.verified ? 'VERIFIED' : 'DONE',
                data.toolUsed || data.tool_used || 'Completed'
              );
              this.#updateSubsystem(
                'aiProviderStatus',
                'COMPLETED',
                `${data.provider || 'sql_agent'} (${data.telemetry?.totalLatencyMs ?? data.totalResponseMs ?? 0}ms)`
              );
            } else if (event === 'error') {
              this.#updateSubsystem('aiProviderStatus', 'ERROR', data?.error?.message || data?.detail || 'Provider error');
              throw new Error(data?.error?.message || data?.detail || 'AI stream error');
            }
          }
        }

        if (!this.session.isRequestCurrent(turnMeta.requestId, turnMeta.turnId)) return null;

        if (accumulated) {
          this.history.push({ role: 'assistant', content: accumulated, turnId: turnMeta.turnId });
          this.onHistoryChange([...this.history]);
        }

        this.awaitingConfirmation = Boolean(finalPayload?.requiresConfirmation || finalPayload?.requires_confirmation);
        if (this.awaitingConfirmation) {
          this.onConfirmationRequired(finalPayload);
          this.transition(ORCHESTRATOR_STATES.WAITING_FOR_CONFIRMATION, 'Confirmation required before executing');
        } else {
          this.onConfirmationRequired(null);
        }

        this.onFinalResult(finalPayload);
        this.audioManager.markStreamComplete(turnMeta.requestId);
        return finalPayload;
      } catch (err) {
        if (err?.name === 'AbortError' || !this.session.isRequestCurrent(turnMeta.requestId, turnMeta.turnId)) {
          return null;
        }
        this.#updateSubsystem('aiProviderStatus', 'ERROR', err?.message || 'Request failed');
        this.transition(ORCHESTRATOR_STATES.ERROR, err?.message || 'Error processing turn');
        throw err;
      } finally {
        if (this.activeAbort === controller) {
          this.activeAbort = null;
        }
      }
    }
  }

  return { SiriVoiceOrchestrator, ORCHESTRATOR_STATES, parseSseChunk };
});
