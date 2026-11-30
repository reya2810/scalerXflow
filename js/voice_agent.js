/**
 * Dukaan Dost — Siri-Style Real-Time Conversational Voice Agent
 * Single reliable FSM (IDLE -> LISTENING -> PROCESSING -> THINKING -> SPEAKING -> INTERRUPTED -> ERROR),
 * SSE streaming sentence queue with AbortController & requestId staleness gating,
 * and hands-free barge-in interruption + mic activity meter.
 */
(function (global) {
  'use strict';

  var VOICE_STATES = Object.freeze({
    IDLE: 'IDLE',
    LISTENING: 'LISTENING',
    PROCESSING: 'PROCESSING',
    THINKING: 'THINKING',
    SPEAKING: 'SPEAKING',
    INTERRUPTED: 'INTERRUPTED',
    ERROR: 'ERROR'
  });

  var STATE_MESSAGES = Object.freeze({
    IDLE: 'Ready — Tap Start Hands-Free or Speak',
    LISTENING: 'Listening for your voice...',
    PROCESSING: 'Understanding your request...',
    THINKING: 'Checking store records & planning...',
    SPEAKING: 'Speaking response (speak anytime to interrupt)',
    INTERRUPTED: 'Interrupted — Listening to you...',
    ERROR: 'Voice error — Tap Orb or try again'
  });

  function parseSseChunk(buffer, chunkText) {
    var combined = String(buffer || '') + String(chunkText || '');
    var blocks = combined.split(/\r?\n\r?\n/);
    var remainder = blocks.pop() || '';
    var events = [];
    for (var i = 0; i < blocks.length; i++) {
      var block = blocks[i];
      if (!block.trim()) continue;
      var eventName = 'message';
      var dataLines = [];
      var lines = block.split(/\r?\n/);
      for (var j = 0; j < lines.length; j++) {
        var line = lines[j];
        if (line.indexOf('event:') === 0) {
          eventName = line.slice(6).trim();
        } else if (line.indexOf('data:') === 0) {
          dataLines.push(line.slice(5).trim());
        }
      }
      if (dataLines.length > 0) {
        var raw = dataLines.join('\n');
        try {
          events.push({ event: eventName, data: JSON.parse(raw) });
        } catch (_e) {
          events.push({ event: eventName, data: { text: raw } });
        }
      }
    }
    return { events: events, remainder: remainder };
  }

  function SentenceTtsQueue(opts) {
    var cfg = opts || {};
    this.fetchFn = cfg.fetchFn || (typeof global.fetch === 'function' ? global.fetch.bind(global) : null);
    this.createAudioFn = cfg.createAudioFn || (typeof global.Audio === 'function' ? function (src) { return new global.Audio(src); } : null);
    this.createObjectUrlFn = cfg.createObjectUrlFn || (global.URL && typeof global.URL.createObjectURL === 'function' ? function (b) { return global.URL.createObjectURL(b); } : null);
    this.revokeObjectUrlFn = cfg.revokeObjectUrlFn || (global.URL && typeof global.URL.revokeObjectURL === 'function' ? function (u) { global.URL.revokeObjectURL(u); } : function () {});
    this.onStart = cfg.onStart || function () {};
    this.onDrain = cfg.onDrain || function () {};
    this.onError = cfg.onError || function () {};

    this.epoch = 0;
    this.activeRequestId = null;
    this.streamDone = false;
    this.queue = [];
    this.playing = false;
    this.muted = false;
    this.speed = 0.95;
    this.currentAudio = null;
    this.currentUrl = null;
    this.currentController = null;
  }

  SentenceTtsQueue.prototype.startTurn = function (requestId, speed) {
    this.cancelAll();
    this.activeRequestId = requestId;
    this.streamDone = false;
    if (speed) this.speed = Number(speed) || 0.95;
    this.epoch += 1;
    return this.epoch;
  };

  SentenceTtsQueue.prototype.setMuted = function (m) {
    this.muted = Boolean(m);
    if (this.currentAudio) {
      this.currentAudio.muted = this.muted;
    }
  };

  SentenceTtsQueue.prototype.cancelAll = function () {
    this.epoch += 1;
    this.activeRequestId = null;
    this.streamDone = true;
    for (var i = 0; i < this.queue.length; i++) {
      try { if (this.queue[i].controller) this.queue[i].controller.abort(); } catch (_e) {}
    }
    this.queue = [];
    if (this.currentController) {
      try { this.currentController.abort(); } catch (_e2) {}
      this.currentController = null;
    }
    if (this.currentAudio) {
      try {
        this.currentAudio.pause();
        this.currentAudio.src = '';
      } catch (_e3) {}
      this.currentAudio = null;
    }
    if (this.currentUrl) {
      try { this.revokeObjectUrlFn(this.currentUrl); } catch (_e4) {}
      this.currentUrl = null;
    }
    if (global.speechSynthesis && typeof global.speechSynthesis.cancel === 'function') {
      try { global.speechSynthesis.cancel(); } catch (_e5) {}
    }
    this.playing = false;
  };

  SentenceTtsQueue.prototype.enqueue = function (item) {
    var sentence = item && item.sentence ? String(item.sentence).trim() : '';
    if (!sentence) return false;
    if (this.activeRequestId && item.requestId && item.requestId !== this.activeRequestId) {
      return false;
    }
    var lang = item.language || 'en-IN';
    var turnEpoch = this.epoch;
    var controller = typeof global.AbortController === 'function' ? new global.AbortController() : null;
    var blobPromise = null;

    if (!this.muted && this.fetchFn && this.createAudioFn) {
      blobPromise = this.fetchFn('/api/voice/tts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller ? controller.signal : undefined,
        body: JSON.stringify({
          text: sentence,
          language: lang,
          lang_code: lang,
          selected_language: lang,
          response_language: lang,
          tts_language: lang,
          speed: this.speed,
          request_id: item.requestId || ''
        })
      }).then(function (res) {
        if (!res.ok) throw new Error('TTS HTTP ' + res.status);
        return res.blob();
      });
      blobPromise.catch(function () {});
    }

    this.queue.push({
      sentence: sentence,
      language: lang,
      epoch: turnEpoch,
      controller: controller,
      blobPromise: blobPromise
    });
    this._drain();
    return true;
  };

  SentenceTtsQueue.prototype.markStreamDone = function (requestId) {
    if (this.activeRequestId && requestId && requestId !== this.activeRequestId) return;
    this.streamDone = true;
    if (!this.playing && this.queue.length === 0) {
      this.onDrain(requestId);
    }
  };

  SentenceTtsQueue.prototype._playBlob = function (blob, expectedEpoch) {
    var self = this;
    return new Promise(function (resolve, reject) {
      if (expectedEpoch !== self.epoch) return resolve();
      var url = self.createObjectUrlFn(blob);
      self.currentUrl = url;
      var audio = self.createAudioFn(url);
      audio.muted = self.muted;
      self.currentAudio = audio;

      function cleanup() {
        if (self.currentAudio === audio) self.currentAudio = null;
        if (self.currentUrl === url) {
          self.revokeObjectUrlFn(url);
          self.currentUrl = null;
        }
      }

      audio.onended = function () { cleanup(); resolve(); };
      audio.onerror = function () { cleanup(); reject(new Error('Audio playback failed')); };
      var p = audio.play();
      if (p && typeof p.catch === 'function') {
        p.catch(function (err) { cleanup(); reject(err); });
      }
    });
  };

  SentenceTtsQueue.prototype._playSpeechFallback = function (text, language, expectedEpoch) {
    return new Promise(function (resolve) {
      if (!global.speechSynthesis || !global.SpeechSynthesisUtterance) return resolve();
      var utter = new global.SpeechSynthesisUtterance(text);
      utter.lang = language === 'tanglish' ? 'en-IN' : language;
      var settled = false;
      function done() {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve();
      }
      var timer = setTimeout(done, Math.max(2400, Math.min(8000, text.length * 85)));
      utter.onend = done;
      utter.onerror = done;
      if (expectedEpoch >= 0) {
        global.speechSynthesis.speak(utter);
      } else {
        done();
      }
    });
  };

  SentenceTtsQueue.prototype._drain = async function () {
    if (this.playing) return;
    var activeTurn = this.epoch;
    while (this.queue.length > 0) {
      if (this.epoch !== activeTurn) return;
      var next = this.queue.shift();
      if (!next || next.epoch !== this.epoch) continue;
      if (!this.playing) {
        this.playing = true;
        this.onStart(this.activeRequestId);
      }
      if (this.muted) continue;

      this.currentController = next.controller;
      try {
        if (next.blobPromise && this.createAudioFn && this.createObjectUrlFn) {
          var blob = await next.blobPromise;
          if (next.epoch !== this.epoch) return;
          await this._playBlob(blob, next.epoch);
        } else {
          await this._playSpeechFallback(next.sentence, next.language, next.epoch);
        }
      } catch (err) {
        if (next.epoch !== this.epoch || (err && err.name === 'AbortError')) return;
        try {
          await this._playSpeechFallback(next.sentence, next.language, next.epoch);
        } catch (err2) {
          this.onError(err2);
        }
      } finally {
        this.currentController = null;
      }
    }

    if (this.epoch === activeTurn) {
      this.playing = false;
      if (this.streamDone) {
        this.onDrain(this.activeRequestId);
      }
    }
  };

  function VoiceAgentController(opts) {
    var cfg = opts || {};
    this.state = VOICE_STATES.IDLE;
    this.continuousMode = false;
    this.muted = false;
    this.activeRequestId = null;
    this.activeAbort = null;
    this.history = [];
    this.fetchFn = cfg.fetchFn || (typeof global.fetch === 'function' ? global.fetch.bind(global) : null);
    this.onStateChange = cfg.onStateChange || function () {};
    this.onPlanUpdate = cfg.onPlanUpdate || function () {};
    this.onHistoryUpdate = cfg.onHistoryUpdate || function () {};
    this.onResult = cfg.onResult || function () {};
    this.onResumeListening = cfg.onResumeListening || function () {};
    this.onStopListening = cfg.onStopListening || function () {};

    var self = this;
    this.ttsQueue = cfg.ttsQueue || new SentenceTtsQueue({
      fetchFn: this.fetchFn,
      onStart: function () {
        if (self.state !== VOICE_STATES.INTERRUPTED) {
          self.transition(VOICE_STATES.SPEAKING);
        }
      },
      onDrain: function () {
        if (self.continuousMode && !self.muted && self.state === VOICE_STATES.SPEAKING && !self.awaitingConfirmation) {
          self.transition(VOICE_STATES.LISTENING);
          setTimeout(function () {
            if (self.continuousMode && !self.muted) self.onResumeListening();
          }, 240);
        } else if (self.state === VOICE_STATES.SPEAKING) {
          self.transition(VOICE_STATES.IDLE);
        }
      }
    });
    this.awaitingConfirmation = false;
  }

  VoiceAgentController.prototype.transition = function (nextState, detail) {
    if (!VOICE_STATES[nextState]) {
      throw new Error('Invalid state: ' + nextState);
    }
    this.state = nextState;
    this.onStateChange({
      state: nextState,
      detail: detail || STATE_MESSAGES[nextState],
      continuousMode: this.continuousMode,
      muted: this.muted
    });
    return nextState;
  };

  VoiceAgentController.prototype.startHandsFree = function () {
    this.continuousMode = true;
    this.awaitingConfirmation = false;
    this.transition(VOICE_STATES.LISTENING);
  };

  VoiceAgentController.prototype.stopHandsFree = function () {
    this.continuousMode = false;
    this.awaitingConfirmation = false;
    this.abortStream();
    this.ttsQueue.cancelAll();
    if (global.DukaanVoice && typeof global.DukaanVoice.stopSpeaking === 'function') {
      global.DukaanVoice.stopSpeaking();
    }
    this.onStopListening();
    this.transition(VOICE_STATES.IDLE, 'Voice mode ended');
  };

  VoiceAgentController.prototype.setMuted = function (muted) {
    this.muted = Boolean(muted);
    this.ttsQueue.setMuted(this.muted);
    if (this.muted && this.state === VOICE_STATES.LISTENING) {
      this.onStopListening();
      this.transition(VOICE_STATES.IDLE, 'Microphone muted');
    } else {
      this.onStateChange({
        state: this.state,
        detail: this.muted ? 'Microphone muted' : STATE_MESSAGES[this.state],
        continuousMode: this.continuousMode,
        muted: this.muted
      });
    }
  };

  VoiceAgentController.prototype.abortStream = function () {
    if (this.activeAbort) {
      try { this.activeAbort.abort(new Error('Barge-in interrupted')); } catch (_e) {}
      this.activeAbort = null;
    }
  };

  VoiceAgentController.prototype.handleBargeIn = function () {
    if (
      this.state !== VOICE_STATES.SPEAKING &&
      this.state !== VOICE_STATES.THINKING &&
      this.state !== VOICE_STATES.PROCESSING
    ) {
      return false;
    }
    this.activeRequestId = null;
    this.abortStream();
    this.ttsQueue.cancelAll();
    if (global.DukaanVoice && typeof global.DukaanVoice.stopSpeaking === 'function') {
      global.DukaanVoice.stopSpeaking();
    }
    this.transition(VOICE_STATES.INTERRUPTED);
    if (this.continuousMode && !this.muted) {
      this.transition(VOICE_STATES.LISTENING, 'Interrupted — listening now');
      this.onResumeListening();
    }
    return true;
  };

  VoiceAgentController.prototype.submitVoiceCommand = async function (payload) {
    var text = String((payload && payload.text) || '').trim();
    if (!text) return null;

    this.abortStream();
    this.ttsQueue.cancelAll();
    if (global.DukaanVoice && typeof global.DukaanVoice.stopSpeaking === 'function') {
      global.DukaanVoice.stopSpeaking();
    }

    var reqId = (payload && payload.request_id) || ('dd-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6));
    this.activeRequestId = reqId;
    var controller = typeof global.AbortController === 'function' ? new global.AbortController() : null;
    this.activeAbort = controller;

    this.history.push({ role: 'user', text: text, time: new Date().toLocaleTimeString() });
    if (this.history.length > 30) this.history = this.history.slice(-30);
    this.onHistoryUpdate(this.history.slice());

    this.transition(VOICE_STATES.PROCESSING);
    this.ttsQueue.startTurn(reqId, (payload && payload.speed) || 0.95);

    var bodyPayload = {
      text: text,
      lang: (payload && payload.lang) || 'en-IN',
      selected_language: (payload && payload.selected_language) || (payload && payload.lang) || 'en-IN',
      speech_recognition_language: (payload && payload.speech_recognition_language) || (payload && payload.lang) || 'en-IN',
      tts_language: (payload && payload.tts_language) || (payload && payload.lang) || 'en-IN',
      conversation_id: (payload && payload.conversation_id) || 'default',
      request_id: reqId,
      confidence: payload && payload.confidence !== undefined ? payload.confidence : 1.0,
      pending: (payload && payload.pending) || null,
      last_saved: (payload && payload.last_saved) || null
    };

    try {
      var res = await this.fetchFn('/api/voice/stream', {
        method: 'POST',
        headers: Object.assign({ 'Content-Type': 'application/json' }, (payload && payload.authHeaders) || {}),
        signal: controller ? controller.signal : undefined,
        body: JSON.stringify(bodyPayload)
      });

      if (!res.ok || !res.body || typeof res.body.getReader !== 'function') {
        throw new Error('Streaming unavailable (HTTP ' + res.status + ')');
      }

      var reader = res.body.getReader();
      var decoder = new global.TextDecoder();
      var sseBuffer = '';
      var finalResult = null;

      while (true) {
        var readRes = await reader.read();
        if (readRes.done) break;
        if (this.activeRequestId !== reqId) {
          try { await reader.cancel(); } catch (_e) {}
          return null;
        }
        var chunkStr = decoder.decode(readRes.value, { stream: true });
        var parsed = parseSseChunk(sseBuffer, chunkStr);
        sseBuffer = parsed.remainder;

        for (var i = 0; i < parsed.events.length; i++) {
          var ev = parsed.events[i];
          if (this.activeRequestId !== reqId) return null;

          if (ev.event === 'status' && ev.data && ev.data.stage === 'THINKING') {
            this.transition(VOICE_STATES.THINKING);
          } else if (ev.event === 'plan') {
            this.onPlanUpdate(ev.data);
          } else if (ev.event === 'sentence' && ev.data && ev.data.sentence) {
            if (!this.muted) this.transition(VOICE_STATES.SPEAKING);
            this.ttsQueue.enqueue({
              sentence: ev.data.sentence,
              requestId: reqId,
              language: ev.data.language || bodyPayload.selected_language
            });
          } else if (ev.event === 'final') {
            finalResult = ev.data;
          } else if (ev.event === 'error') {
            throw new Error((ev.data && ev.data.detail) || 'Voice stream failed');
          }
        }
      }

      if (this.activeRequestId !== reqId || !finalResult) return null;

      this.awaitingConfirmation = Boolean(finalResult.requires_confirmation);
      if (finalResult.speech_text) {
        this.history.push({
          role: 'assistant',
          text: finalResult.speech_text,
          intent: finalResult.intent,
          time: new Date().toLocaleTimeString()
        });
        this.onHistoryUpdate(this.history.slice());
      }

      this.onResult(finalResult);
      this.ttsQueue.markStreamDone(reqId);

      if (this.muted || (!this.ttsQueue.playing && this.ttsQueue.queue.length === 0)) {
        if (this.continuousMode && !this.muted && !this.awaitingConfirmation) {
          this.transition(VOICE_STATES.LISTENING);
          this.onResumeListening();
        } else {
          this.transition(VOICE_STATES.IDLE);
        }
      }
      return finalResult;
    } catch (err) {
      if ((err && err.name === 'AbortError') || this.activeRequestId !== reqId) {
        return null;
      }
      this.transition(VOICE_STATES.ERROR, err && err.message ? err.message : 'Stream failed');
      throw err;
    } finally {
      if (this.activeAbort === controller) {
        this.activeAbort = null;
      }
    }
  };

  global.DukaanVoiceAgent = {
    VOICE_STATES: VOICE_STATES,
    SentenceTtsQueue: SentenceTtsQueue,
    VoiceAgentController: VoiceAgentController,
    parseSseChunk: parseSseChunk
  };
})(typeof window !== 'undefined' ? window : globalThis);
