export const VOICE_STATES = Object.freeze({
  IDLE: 'IDLE',
  LISTENING: 'LISTENING',
  PROCESSING: 'PROCESSING',
  THINKING: 'THINKING',
  SPEAKING: 'SPEAKING',
  INTERRUPTED: 'INTERRUPTED',
  ERROR: 'ERROR'
});

const STATE_LABELS = Object.freeze({
  IDLE: 'Tap to Talk',
  LISTENING: 'Listening...',
  PROCESSING: 'Understanding...',
  THINKING: 'Thinking...',
  SPEAKING: 'Speaking...',
  INTERRUPTED: 'Interrupted',
  ERROR: 'Error — Tap to Retry'
});

/**
 * Incrementally parse SSE text chunks across read() boundaries.
 */
export function parseSseEventsFromChunk(buffer, chunkText) {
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
      const rawData = dataLines.join('\n');
      try {
        events.push({ event: eventName, data: JSON.parse(rawData) });
      } catch {
        events.push({ event: eventName, data: { text: rawData } });
      }
    }
  }

  return { events, remainder };
}

/**
 * Ordered sentence-by-sentence audio playback queue with AbortController cancellation
 * and requestId staleness gating so partial or stale chunks never overlap.
 */
export class SentenceAudioQueue {
  constructor({
    ttsEndpoint = '/api/tts',
    fetchFn = typeof fetch === 'function' ? fetch.bind(globalThis) : null,
    createAudioFn = typeof Audio === 'function' ? (src) => new Audio(src) : null,
    createObjectUrlFn = typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function'
      ? (blob) => URL.createObjectURL(blob)
      : null,
    revokeObjectUrlFn = typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function'
      ? (url) => URL.revokeObjectURL(url)
      : () => {},
    speechSynthesisObj = typeof window !== 'undefined' ? window.speechSynthesis : null,
    SpeechUtteranceCtor = typeof window !== 'undefined' ? window.SpeechSynthesisUtterance : null,
    onSpeakingStart = () => {},
    onSpeakingEnd = () => {},
    onError = () => {}
  } = {}) {
    this.ttsEndpoint = ttsEndpoint;
    this.fetchFn = fetchFn;
    this.createAudioFn = createAudioFn;
    this.createObjectUrlFn = createObjectUrlFn;
    this.revokeObjectUrlFn = revokeObjectUrlFn;
    this.speechSynthesisObj = speechSynthesisObj;
    this.SpeechUtteranceCtor = SpeechUtteranceCtor;
    this.onSpeakingStart = onSpeakingStart;
    this.onSpeakingEnd = onSpeakingEnd;
    this.onError = onError;

    this.epoch = 0;
    this.activeRequestId = null;
    this.streamFinished = false;
    this.queue = [];
    this.isPlaying = false;
    this.currentAudio = null;
    this.currentUrl = null;
    this.currentController = null;
    this.muted = false;
  }

  startTurn(requestId) {
    this.cancelAll();
    this.activeRequestId = requestId;
    this.streamFinished = false;
    this.epoch += 1;
    return this.epoch;
  }

  setMuted(muted) {
    this.muted = Boolean(muted);
    if (this.currentAudio) {
      this.currentAudio.muted = this.muted;
    }
  }

  cancelAll() {
    this.epoch += 1;
    this.activeRequestId = null;
    this.streamFinished = true;
    for (const item of this.queue) {
      try {
        item.controller?.abort();
      } catch {}
    }
    this.queue = [];
    if (this.currentController) {
      try {
        this.currentController.abort();
      } catch {}
      this.currentController = null;
    }
    if (this.currentAudio) {
      try {
        this.currentAudio.pause();
        this.currentAudio.src = '';
      } catch {}
      this.currentAudio = null;
    }
    if (this.currentUrl) {
      try {
        this.revokeObjectUrlFn(this.currentUrl);
      } catch {}
      this.currentUrl = null;
    }
    if (this.speechSynthesisObj) {
      try {
        this.speechSynthesisObj.cancel();
      } catch {}
    }
    this.isPlaying = false;
  }

  enqueue({ sentence, requestId, language = 'en-IN' }) {
    if (!sentence || !String(sentence).trim()) return false;
    if (this.activeRequestId && requestId && requestId !== this.activeRequestId) {
      return false;
    }
    const turnEpoch = this.epoch;
    const controller = typeof AbortController === 'function' ? new AbortController() : null;

    let audioPromise = null;
    if (!this.muted && this.fetchFn && this.createAudioFn) {
      audioPromise = this.fetchFn(this.ttsEndpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: sentence, language }),
        signal: controller?.signal
      }).then(async (res) => {
        if (!res.ok) {
          throw new Error(`TTS HTTP ${res.status}`);
        }
        return res.blob();
      });
      // Prevent unhandled rejection if canceled early
      audioPromise.catch(() => {});
    }

    this.queue.push({
      sentence: String(sentence).trim(),
      language,
      epoch: turnEpoch,
      controller,
      audioPromise
    });
    this.#drain();
    return true;
  }

  markStreamComplete(requestId) {
    if (this.activeRequestId && requestId && requestId !== this.activeRequestId) return;
    this.streamFinished = true;
    if (!this.isPlaying && this.queue.length === 0) {
      this.onSpeakingEnd(requestId);
    }
  }

  async #drain() {
    if (this.isPlaying) return;
    const activeTurn = this.epoch;

    while (this.queue.length > 0) {
      if (this.epoch !== activeTurn) return;
      const item = this.queue.shift();
      if (!item || item.epoch !== this.epoch) continue;

      if (!this.isPlaying) {
        this.isPlaying = true;
        this.onSpeakingStart(this.activeRequestId);
      }

      if (this.muted) {
        continue;
      }

      this.currentController = item.controller;
      try {
        if (item.audioPromise && this.createAudioFn && this.createObjectUrlFn) {
          const blob = await item.audioPromise;
          if (item.epoch !== this.epoch) return;
          await this.#playBlob(blob, item.epoch);
        } else {
          await this.#playWithBrowserSpeech(item.sentence, item.language, item.epoch);
        }
      } catch (err) {
        if (item.epoch !== this.epoch || err?.name === 'AbortError') return;
        try {
          await this.#playWithBrowserSpeech(item.sentence, item.language, item.epoch);
        } catch (fallbackErr) {
          this.onError(fallbackErr);
        }
      } finally {
        this.currentController = null;
      }
    }

    if (this.epoch === activeTurn) {
      this.isPlaying = false;
      if (this.streamFinished) {
        this.onSpeakingEnd(this.activeRequestId);
      }
    }
  }

  #playBlob(blob, expectedEpoch) {
    return new Promise((resolve, reject) => {
      if (expectedEpoch !== this.epoch) return resolve();
      const url = this.createObjectUrlFn(blob);
      this.currentUrl = url;
      const audio = this.createAudioFn(url);
      audio.muted = this.muted;
      this.currentAudio = audio;

      const cleanup = () => {
        if (this.currentAudio === audio) this.currentAudio = null;
        if (this.currentUrl === url) {
          this.revokeObjectUrlFn(url);
          this.currentUrl = null;
        }
      };

      audio.onended = () => {
        cleanup();
        resolve();
      };
      audio.onerror = () => {
        cleanup();
        reject(new Error('Audio element playback error'));
      };

      const playPromise = audio.play();
      if (playPromise && typeof playPromise.catch === 'function') {
        playPromise.catch((err) => {
          cleanup();
          reject(err);
        });
      }
    });
  }

  #playWithBrowserSpeech(text, language, expectedEpoch) {
    return new Promise((resolve) => {
      if (expectedEpoch !== this.epoch || !this.speechSynthesisObj || !this.SpeechUtteranceCtor) {
        return resolve();
      }
      const utter = new this.SpeechUtteranceCtor(text);
      utter.lang = language === 'tamil' || language === 'ta-IN' ? 'ta-IN' : 'en-IN';
      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        clearTimeout(watchdog);
        resolve();
      };
      // Chrome macOS speechSynthesis watchdog so hung utterances never stall queue
      const watchdog = setTimeout(finish, Math.max(2400, Math.min(9000, text.length * 90)));
      utter.onend = finish;
      utter.onerror = finish;
      this.speechSynthesisObj.speak(utter);
    });
  }
}

/**
 * Unified Siri-style Voice Agent State Machine + streaming SSE + barge-in controller.
 */
export class VoiceAgentController {
  constructor({
    onStateChange = () => {},
    onTranscriptUpdate = () => {},
    onAiUpdate = () => {},
    onPlanUpdate = () => {},
    onTelemetry = () => {},
    onHistoryUpdate = () => {},
    onConfirmationRequired = () => {},
    onError = () => {},
    fetchFn = typeof fetch === 'function' ? fetch.bind(globalThis) : null,
    audioQueue = null
  } = {}) {
    this.state = VOICE_STATES.IDLE;
    this.continuousMode = false;
    this.muted = false;
    this.preferredLanguage = 'auto';
    this.conversationId = `voice-${Math.random().toString(36).slice(2, 10)}`;
    this.activeRequestId = null;
    this.activeAbortController = null;
    this.pendingConfirmationPrompt = null;
    this.history = [];
    this.fetchFn = fetchFn;

    this.onStateChange = onStateChange;
    this.onTranscriptUpdate = onTranscriptUpdate;
    this.onAiUpdate = onAiUpdate;
    this.onPlanUpdate = onPlanUpdate;
    this.onTelemetry = onTelemetry;
    this.onHistoryUpdate = onHistoryUpdate;
    this.onConfirmationRequired = onConfirmationRequired;
    this.onError = onError;

    this.audioQueue =
      audioQueue ||
      new SentenceAudioQueue({
        fetchFn: this.fetchFn,
        onSpeakingStart: () => {
          if (this.state !== VOICE_STATES.INTERRUPTED) {
            this.transition(VOICE_STATES.SPEAKING);
          }
        },
        onSpeakingEnd: () => {
          if (this.pendingConfirmationPrompt) {
            this.transition(VOICE_STATES.IDLE);
            return;
          }
          if (this.continuousMode && !this.muted && this.state === VOICE_STATES.SPEAKING) {
            this.transition(VOICE_STATES.LISTENING);
          } else if (this.state === VOICE_STATES.SPEAKING) {
            this.transition(VOICE_STATES.IDLE);
          }
        }
      });
  }

  transition(nextState, detail = '') {
    if (!VOICE_STATES[nextState]) {
      throw new Error(`Invalid voice agent state: ${nextState}`);
    }
    this.state = nextState;
    this.onStateChange({
      state: nextState,
      label: STATE_LABELS[nextState],
      detail,
      continuousMode: this.continuousMode,
      muted: this.muted
    });
    return this.state;
  }

  startContinuousMode() {
    this.continuousMode = true;
    this.audioQueue.setMuted(this.muted);
    this.transition(VOICE_STATES.LISTENING, 'Hands-free conversation active');
  }

  endVoiceMode() {
    this.continuousMode = false;
    this.pendingConfirmationPrompt = null;
    this.abortInFlight();
    this.audioQueue.cancelAll();
    this.transition(VOICE_STATES.IDLE, 'Voice mode ended');
  }

  setMuted(muted) {
    this.muted = Boolean(muted);
    this.audioQueue.setMuted(this.muted);
    if (this.muted && this.state === VOICE_STATES.LISTENING) {
      this.transition(VOICE_STATES.IDLE, 'Microphone muted');
    } else {
      this.onStateChange({
        state: this.state,
        label: STATE_LABELS[this.state],
        detail: this.muted ? 'Microphone muted' : 'Microphone active',
        continuousMode: this.continuousMode,
        muted: this.muted
      });
    }
  }

  abortInFlight() {
    if (this.activeAbortController) {
      try {
        this.activeAbortController.abort(new Error('Interrupted'));
      } catch {}
      this.activeAbortController = null;
    }
  }

  /**
   * Handle user barge-in while AI is thinking or speaking:
   * immediately stops playback, aborts SSE/TTS, discards stale requestId,
   * pulses INTERRUPTED, and transitions to LISTENING if hands-free mode is active.
   */
  handleBargeIn() {
    if (
      this.state !== VOICE_STATES.SPEAKING &&
      this.state !== VOICE_STATES.THINKING &&
      this.state !== VOICE_STATES.PROCESSING
    ) {
      return false;
    }
    this.activeRequestId = null;
    this.abortInFlight();
    this.audioQueue.cancelAll();
    this.transition(VOICE_STATES.INTERRUPTED, 'Barge-in detected; stopped playback');
    if (this.continuousMode && !this.muted) {
      this.transition(VOICE_STATES.LISTENING, 'Listening to interruption');
    }
    return true;
  }

  async submitUtterance(transcript, { confirmAction = false, sttMeta = undefined } = {}) {
    const clean = String(transcript || '').trim();
    if (!clean) return null;

    // Abort any earlier response cleanly before starting this turn
    this.abortInFlight();
    this.audioQueue.cancelAll();

    const requestId = `req-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
    this.activeRequestId = requestId;
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    this.activeAbortController = controller;

    this.onTranscriptUpdate({ text: clean, isFinal: true });
    this.history.push({ role: 'user', content: clean });
    this.onHistoryUpdate([...this.history]);

    this.transition(VOICE_STATES.PROCESSING, 'Inspecting transcript and intent');
    this.audioQueue.startTurn(requestId);

    try {
      this.transition(VOICE_STATES.THINKING, 'Streaming response');
      const res = await this.fetchFn('/api/chat/stream', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller?.signal,
        body: JSON.stringify({
          prompt: clean,
          conversationId: this.conversationId,
          preferredLanguage: this.preferredLanguage,
          sttMeta,
          confirmAction,
          useTools: true,
          requestId
        })
      });

      if (!res.ok || !res.body || typeof res.body.getReader !== 'function') {
        throw new Error(`Streaming request failed with HTTP ${res.status}`);
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let sseBuffer = '';
      let finalPayload = null;
      let latestText = '';
      let activeLang = this.preferredLanguage;

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        if (this.activeRequestId !== requestId) {
          try {
            await reader.cancel();
          } catch {}
          return null;
        }

        const chunkText = decoder.decode(value, { stream: true });
        const parsed = parseSseEventsFromChunk(sseBuffer, chunkText);
        sseBuffer = parsed.remainder;

        for (const { event, data } of parsed.events) {
          if (this.activeRequestId !== requestId) return null;

          if (event === 'meta') {
            if (data.detectedStyle) activeLang = data.detectedStyle;
            if (data.plan) this.onPlanUpdate(data.plan);
          } else if (event === 'plan') {
            if (data.steps) this.onPlanUpdate(data.steps);
          } else if (event === 'start') {
            this.onTelemetry({
              provider: data.provider,
              model: data.model,
              fallbackUsed: data.fallbackUsed,
              firstTokenLatencyMs: data.firstTokenLatencyMs
            });
          } else if (event === 'delta') {
            latestText = data.accumulated || `${latestText}${data.text || ''}`;
            this.onAiUpdate({ text: latestText, isFinal: false });
          } else if (event === 'sentence') {
            if (!this.muted) {
              this.transition(VOICE_STATES.SPEAKING, 'Speaking response');
            }
            this.audioQueue.enqueue({
              sentence: data.sentence,
              requestId,
              language: data.detectedStyle || activeLang || 'en-IN'
            });
          } else if (event === 'done') {
            finalPayload = data;
            latestText = data.text || latestText;
            this.onAiUpdate({ text: latestText, isFinal: true });
            if (data.plan) this.onPlanUpdate(data.plan);
            this.onTelemetry({
              provider: data.provider,
              model: data.model,
              fallbackUsed: data.fallbackUsed,
              firstTokenLatencyMs: data.firstTokenLatencyMs,
              totalResponseMs: data.totalResponseMs
            });
          } else if (event === 'error') {
            throw new Error(data?.error?.message || 'Streaming AI error');
          }
        }
      }

      if (this.activeRequestId !== requestId) return null;

      if (latestText) {
        this.history.push({ role: 'assistant', content: latestText, provider: finalPayload?.provider });
        this.onHistoryUpdate([...this.history]);
      }

      if (finalPayload?.requiresConfirmation) {
        this.pendingConfirmationPrompt = clean;
        this.onConfirmationRequired({
          message: latestText,
          pendingAction: finalPayload.pendingAction
        });
      } else {
        this.pendingConfirmationPrompt = null;
        this.onConfirmationRequired(null);
      }

      this.audioQueue.markStreamComplete(requestId);
      if (this.muted || (!this.audioQueue.isPlaying && this.audioQueue.queue.length === 0)) {
        if (this.continuousMode && !this.muted && !finalPayload?.requiresConfirmation) {
          this.transition(VOICE_STATES.LISTENING, 'Listening...');
        } else {
          this.transition(VOICE_STATES.IDLE, 'Done');
        }
      }

      return finalPayload;
    } catch (err) {
      if (err?.name === 'AbortError' || this.activeRequestId !== requestId) {
        return null;
      }
      this.transition(VOICE_STATES.ERROR, err?.message || 'Voice request failed');
      this.onError(err);
      return null;
    } finally {
      if (this.activeAbortController === controller) {
        this.activeAbortController = null;
      }
    }
  }
}

function bootRouterVoiceUI() {
  const els = {
    orb: document.getElementById('voiceOrb'),
    orbLabel: document.getElementById('orbLabel'),
    stateBadge: document.getElementById('stateBadge'),
    micPermissionLabel: document.getElementById('micPermissionLabel'),
    aiPill: document.getElementById('aiSubsystemPill'),
    toolPill: document.getElementById('toolSubsystemPill'),
    ttsPill: document.getElementById('ttsSubsystemPill'),
    sessionPill: document.getElementById('sessionSubsystemPill'),
    liveStatus: document.getElementById('liveStatusAnnouncement'),
    micLevelFill: document.getElementById('micLevelFill'),
    latencyChip: document.getElementById('latencyChip'),
    activeProviderBadge: document.getElementById('activeProviderBadge'),
    providerStrip: document.getElementById('providerStrip'),
    langSelect: document.getElementById('langSelect'),
    startBtn: document.getElementById('startVoiceBtn'),
    pttBtn: document.getElementById('pushToTalkBtn'),
    muteBtn: document.getElementById('muteBtn'),
    interruptBtn: document.getElementById('interruptBtn'),
    stopBtn: document.getElementById('stopVoiceBtn'),
    userTranscript: document.getElementById('liveUserTranscript'),
    aiResponse: document.getElementById('liveAiResponse'),
    planPanel: document.getElementById('agentPlanPanel'),
    planList: document.getElementById('agentPlanList'),
    confirmationBanner: document.getElementById('confirmationBanner'),
    confirmationMessage: document.getElementById('confirmationMessage'),
    confirmActionBtn: document.getElementById('confirmActionBtn'),
    cancelActionBtn: document.getElementById('cancelActionBtn'),
    textPromptForm: document.getElementById('textPromptForm'),
    textPromptInput: document.getElementById('textPromptInput'),
    historyList: document.getElementById('historyList'),
    clearHistoryBtn: document.getElementById('clearHistoryBtn')
  };

  if (!els.orb) return;

  let recognition = null;
  let micStream = null;
  let audioCtx = null;
  let analyser = null;
  let meterRaf = null;
  let bargeInCooldownUntil = 0;
  let consecutiveAborts = 0;

  function renderProviders() {
    fetch('/api/providers')
      .then((r) => r.json())
      .then((data) => {
        els.providerStrip.innerHTML = '';
        for (const p of data.providers || []) {
          const pill = document.createElement('span');
          pill.className = `provider-pill ${p.available ? 'ok' : ''}`;
          pill.textContent = `${p.name}: ${p.model || p.status}`;
          els.providerStrip.appendChild(pill);
        }
      })
      .catch(() => {});
  }

  function releaseAudioMeterOnly() {
    if (meterRaf) {
      cancelAnimationFrame(meterRaf);
      meterRaf = null;
    }
    if (micStream) {
      for (const track of micStream.getTracks()) {
        try {
          track.stop();
        } catch {}
      }
      micStream = null;
    }
    if (audioCtx) {
      try {
        audioCtx.close();
      } catch {}
      audioCtx = null;
    }
    analyser = null;
    els.micLevelFill.style.width = '0%';
  }

  function stopMicHardware() {
    consecutiveAborts = 0;
    releaseAudioMeterOnly();
    if (recognition) {
      try {
        recognition._callerStopped = true;
        recognition.onend = null;
        recognition.stop();
      } catch {}
      recognition = null;
    }
  }

  function startRecognitionLoop() {
    const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRec) {
      els.micPermissionLabel.textContent = 'SpeechRecognition unavailable — type below';
      return;
    }
    if (recognition) {
      try {
        recognition._callerStopped = true;
        recognition.onend = null;
        recognition.stop();
      } catch {}
    }

    const rec = new SpeechRec();
    rec.continuous = true;
    rec.interimResults = true;
    rec.lang = controller.preferredLanguage === 'tamil' ? 'ta-IN' : 'en-IN';
    rec._callerStopped = false;

    rec.onspeechstart = () => {
      consecutiveAborts = 0;
      if (
        controller.state === VOICE_STATES.SPEAKING ||
        controller.state === VOICE_STATES.THINKING
      ) {
        controller.handleBargeIn();
      }
    };

    rec.onresult = (event) => {
      consecutiveAborts = 0;
      let interim = '';
      let finalChunk = '';
      let confidence = undefined;
      for (let i = event.resultIndex; i < event.results.length; i += 1) {
        const res = event.results[i];
        const text = res[0]?.transcript || '';
        if (res.isFinal) {
          finalChunk += `${text} `;
          confidence = res[0]?.confidence;
        } else {
          interim += text;
        }
      }

      if (interim.trim()) {
        if (controller.state === VOICE_STATES.SPEAKING) {
          controller.handleBargeIn();
        }
        els.userTranscript.classList.remove('placeholder');
        els.userTranscript.textContent = interim.trim();
      }

      if (finalChunk.trim()) {
        controller.submitUtterance(finalChunk.trim(), {
          sttMeta: { confidence, isFinal: true, speechLang: rec.lang }
        });
      }
    };

    rec.onerror = (event) => {
      if (rec._callerStopped) return;
      const errCode = event?.error || '';
      if (errCode === 'not-allowed' || errCode === 'service-not-allowed') {
        els.micPermissionLabel.textContent = 'Mic: Permission Denied';
        controller.endVoiceMode();
        stopMicHardware();
        controller.transition(VOICE_STATES.ERROR, 'Microphone permission denied');
        return;
      }
      if (errCode === 'aborted' || errCode === 'audio-capture') {
        consecutiveAborts += 1;
        releaseAudioMeterOnly();
        if (consecutiveAborts > 2) {
          controller.endVoiceMode();
          stopMicHardware();
          controller.transition(VOICE_STATES.IDLE, 'Mic interrupted by browser — tap Start Voice Mode or type below');
        }
      }
    };

    rec.onend = () => {
      if (rec._callerStopped) return;
      if (controller.continuousMode && !controller.muted && consecutiveAborts <= 2) {
        setTimeout(() => {
          if (controller.continuousMode && !controller.muted && consecutiveAborts <= 2) {
            try {
              rec.start();
            } catch {}
          }
        }, 280);
      }
    };

    recognition = rec;
    try {
      rec.start();
    } catch {}
  }

  async function ensureMicActive() {
    if (navigator?.mediaDevices?.getUserMedia && !micStream) {
      micStream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }
      });
      els.micPermissionLabel.textContent = 'Mic: Active';
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (Ctx) {
        audioCtx = new Ctx();
        const src = audioCtx.createMediaStreamSource(micStream);
        analyser = audioCtx.createAnalyser();
        analyser.fftSize = 256;
        src.connect(analyser);
        const data = new Uint8Array(analyser.frequencyBinCount);

        const tick = () => {
          if (!analyser) return;
          analyser.getByteFrequencyData(data);
          let sum = 0;
          for (let i = 0; i < data.length; i += 1) sum += data[i];
          const avg = sum / data.length;
          const pct = Math.min(100, Math.round((avg / 96) * 100));
          els.micLevelFill.style.width = `${pct}%`;

          // Energy barge-in guard when speaking
          if (
            controller.state === VOICE_STATES.SPEAKING &&
            pct > 52 &&
            Date.now() > bargeInCooldownUntil
          ) {
            bargeInCooldownUntil = Date.now() + 900;
            controller.handleBargeIn();
          }
          meterRaf = requestAnimationFrame(tick);
        };
        tick();
      }
    }
    startRecognitionLoop();
  }

  const controller = new VoiceAgentController({
    onStateChange: ({ state, label, detail, continuousMode, muted }) => {
      els.orb.dataset.state = state;
      els.stateBadge.dataset.state = state;
      els.stateBadge.textContent = state;
      els.orbLabel.textContent = label;
      els.liveStatus.textContent = detail || label;
      els.stopBtn.disabled = !continuousMode && state === VOICE_STATES.IDLE;
      els.interruptBtn.disabled =
        state !== VOICE_STATES.SPEAKING &&
        state !== VOICE_STATES.THINKING &&
        state !== VOICE_STATES.PROCESSING;
      els.muteBtn.setAttribute('aria-pressed', String(muted));
      els.muteBtn.textContent = muted ? 'Unmute Mic' : 'Mute Mic';
      if (els.micPermissionLabel) {
        els.micPermissionLabel.textContent = state === VOICE_STATES.INTERRUPTED
          ? 'Mic: Interrupted'
          : (muted ? 'Mic: Inactive (Muted)' : (continuousMode || recognition ? 'Mic: Active' : 'Mic: Inactive'));
      }
      if (els.aiPill) {
        els.aiPill.textContent = state === VOICE_STATES.PROCESSING
          ? 'AI: Understanding'
          : (state === VOICE_STATES.THINKING
            ? 'AI: Thinking'
            : (state === VOICE_STATES.SPEAKING
              ? 'AI: Streaming'
              : (state === VOICE_STATES.ERROR ? 'AI: Failed' : 'AI: Completed')));
      }
      if (els.ttsPill) {
        els.ttsPill.textContent = muted
          ? 'TTS: Inactive'
          : (state === VOICE_STATES.PROCESSING || state === VOICE_STATES.THINKING
            ? 'TTS: Generating'
            : (state === VOICE_STATES.SPEAKING
              ? 'TTS: Playing'
              : (state === VOICE_STATES.INTERRUPTED ? 'TTS: Interrupted' : 'TTS: Completed')));
      }
      if (els.sessionPill) {
        els.sessionPill.textContent = continuousMode ? 'Session: Continuous' : (state === VOICE_STATES.IDLE ? 'Session: Inactive' : 'Session: Active');
      }
    },
    onTranscriptUpdate: ({ text }) => {
      els.userTranscript.classList.remove('placeholder');
      els.userTranscript.textContent = text;
    },
    onAiUpdate: ({ text }) => {
      els.aiResponse.classList.remove('placeholder');
      els.aiResponse.textContent = text;
    },
    onPlanUpdate: (steps) => {
      if (!Array.isArray(steps) || steps.length === 0) {
        els.planPanel.classList.add('hidden');
        if (els.toolPill) els.toolPill.textContent = 'Tool: Idle';
        return;
      }
      if (els.toolPill) {
        els.toolPill.textContent = `Tool: ${steps[steps.length - 1]?.step || 'Active'}`;
      }
      els.planPanel.classList.remove('hidden');
      els.planList.innerHTML = '';
      for (const st of steps) {
        const li = document.createElement('li');
        li.textContent = `[${String(st.status || 'done').toUpperCase()}] ${st.label || st.step}`;
        els.planList.appendChild(li);
      }
    },
    onTelemetry: ({ provider, model, firstTokenLatencyMs, totalResponseMs, fallbackUsed, fallbackReason }) => {
      if (provider) {
        const fbNote = fallbackUsed && fallbackReason ? ` • fallback: ${fallbackReason}` : '';
        els.activeProviderBadge.textContent = `Provider: ${provider} (${model || 'default'})${fbNote}`;
      }
      if (typeof firstTokenLatencyMs === 'number') {
        const total = typeof totalResponseMs === 'number' ? ` • Total: ${totalResponseMs} ms` : '';
        els.latencyChip.textContent = `First token: ${firstTokenLatencyMs} ms${total}`;
      }
    },
    onHistoryUpdate: (turns) => {
      els.historyList.innerHTML = '';
      for (const turn of turns) {
        const div = document.createElement('div');
        div.className = `history-item ${turn.role}`;
        const meta = document.createElement('div');
        meta.className = 'history-meta';
        meta.textContent = turn.role === 'user' ? 'You' : `Assistant (${turn.provider || 'AI'})`;
        const body = document.createElement('div');
        body.textContent = turn.content;
        div.appendChild(meta);
        div.appendChild(body);
        els.historyList.appendChild(div);
      }
      els.historyList.scrollTop = els.historyList.scrollHeight;
    },
    onConfirmationRequired: (info) => {
      if (!info) {
        els.confirmationBanner.classList.add('hidden');
        return;
      }
      els.confirmationMessage.textContent = info.message;
      els.confirmationBanner.classList.remove('hidden');
    }
  });

  async function activateVoiceMode() {
    try {
      controller.startContinuousMode();
      await ensureMicActive();
    } catch {
      els.micPermissionLabel.textContent = 'Mic: Permission Blocked';
      controller.transition(VOICE_STATES.ERROR, 'Allow microphone permission or type below');
      controller.continuousMode = false;
    }
  }

  els.startBtn.addEventListener('click', activateVoiceMode);
  if (els.pttBtn) {
    els.pttBtn.addEventListener('click', () => {
      stopMicHardware();
      controller.continuousMode = false;
      controller.transition(VOICE_STATES.LISTENING, 'Push-to-talk listening...');
      const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
      if (!SpeechRec) {
        if (els.micPermissionLabel) els.micPermissionLabel.textContent = 'Mic: Unsupported';
        return;
      }
      const pttRec = new SpeechRec();
      pttRec.continuous = false;
      pttRec.interimResults = true;
      pttRec.lang = controller.preferredLanguage === 'tamil' ? 'ta-IN' : 'en-IN';
      pttRec._callerStopped = false;
      let pttText = '';
      pttRec.onresult = (ev) => {
        let interim = '';
        for (let i = ev.resultIndex; i < ev.results.length; i += 1) {
          const r = ev.results[i];
          if (r.isFinal) pttText += `${r[0]?.transcript || ''} `;
          else interim += r[0]?.transcript || '';
        }
        if (interim.trim()) {
          els.userTranscript.classList.remove('placeholder');
          els.userTranscript.textContent = interim.trim();
        }
      };
      pttRec.onerror = (ev) => {
        if (pttRec._callerStopped) return;
        recognition = null;
        controller.transition(VOICE_STATES.IDLE, `Push-to-talk notice (${ev?.error || 'stopped'})`);
      };
      pttRec.onend = () => {
        if (recognition === pttRec) recognition = null;
        if (pttRec._callerStopped) return;
        if (pttText.trim()) controller.submitUtterance(pttText.trim());
        else controller.transition(VOICE_STATES.IDLE, 'Ready');
      };
      recognition = pttRec;
      try { pttRec.start(); } catch {}
    });
  }
  els.orb.addEventListener('click', () => {
    if (controller.state === VOICE_STATES.SPEAKING || controller.state === VOICE_STATES.THINKING) {
      controller.handleBargeIn();
    } else if (!controller.continuousMode) {
      activateVoiceMode();
    } else {
      controller.endVoiceMode();
      stopMicHardware();
    }
  });
  els.stopBtn.addEventListener('click', () => {
    controller.endVoiceMode();
    stopMicHardware();
    els.micPermissionLabel.textContent = 'Mic: Stopped';
  });
  els.muteBtn.addEventListener('click', () => {
    controller.setMuted(!controller.muted);
  });
  els.interruptBtn.addEventListener('click', () => {
    controller.handleBargeIn();
  });
  els.langSelect.addEventListener('change', () => {
    controller.preferredLanguage = els.langSelect.value;
    if (recognition && controller.continuousMode) {
      startRecognitionLoop();
    }
  });
  els.confirmActionBtn.addEventListener('click', () => {
    const prompt = controller.pendingConfirmationPrompt || 'Clear conversation history';
    els.confirmationBanner.classList.add('hidden');
    controller.submitUtterance(prompt, { confirmAction: true });
  });
  els.cancelActionBtn.addEventListener('click', () => {
    controller.pendingConfirmationPrompt = null;
    els.confirmationBanner.classList.add('hidden');
  });
  els.textPromptForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const val = els.textPromptInput.value.trim();
    if (!val) return;
    els.textPromptInput.value = '';
    controller.submitUtterance(val);
  });
  els.clearHistoryBtn.addEventListener('click', () => {
    controller.submitUtterance('Clear conversation history');
  });

  renderProviders();
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bootRouterVoiceUI);
  } else {
    bootRouterVoiceUI();
  }
}
